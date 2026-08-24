"use server";

import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  billingCodes,
  billingCustomers,
  billingIssuers,
  billingInvoiceLines,
  billingInvoiceShares,
  billingInvoices,
  billingSequences,
  type BillingDocType,
} from "@/db/schema";
import { requireWorkspace } from "@/lib/auth/workspace-access";
import { rateLimitOrError } from "@/lib/rate-limit";
import {
  ConvertSchema,
  CustomerSchema,
  InvoiceSchema,
  InvoiceStatusSchema,
  ShareSchema,
  type CustomerInput,
  type InvoiceInput,
} from "@/lib/validators/billing";
import { codeForDocType, formatInvoiceNo, fyForInvoiceDate } from "@/lib/billing/numbering";
import { decideTax, gstinDetails } from "@/lib/billing/gst";
import {
  amountInWords,
  computeTotals,
  formatInvoiceAmount,
  numericToPaise,
  paiseToNumericString,
  toRupees,
} from "@/lib/billing/totals";
import { formatInvoiceDate } from "@/lib/billing/fy";
import { renderInvoicePdf } from "@/lib/billing/pdf";
import { sendInvoiceEmail } from "@/lib/email/invoice-email";
import { sendTemplate } from "@/lib/whatsapp/client";

export type ActionResult<T = unknown> = ({ ok: true } & T) | { ok: false; error: string };

const PATHS = ["/billing", "/billing/customers"];
function revalidate(extra: string[] = []): void {
  for (const p of [...PATHS, ...extra]) revalidatePath(p);
}

function fail(error: string): ActionResult<never> {
  return { ok: false, error };
}

/** Turn a ZodError into the first human message, which is what the form shows. */
function firstIssue(err: { issues: { message: string }[] }): string {
  return err.issues[0]?.message ?? "Those details aren't valid.";
}

/* ═══════════════════════════════════════════════════════════════════════════
 * NUMBER ALLOCATION
 * ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Take the next sequence number for (code, docType, fy), atomically.
 *
 * `INSERT … ON CONFLICT DO UPDATE … RETURNING` is a SINGLE statement, so two
 * concurrent invoices can never read the same counter: Postgres serialises them
 * on the unique index. On a fresh row we pre-set `next_seq = 2` and consume 1;
 * on an existing row we bump and consume `next_seq - 1`.
 *
 * Must be called with a transaction handle so the number and the invoice row
 * commit together — allocating outside the transaction would burn a number
 * every time an insert later failed validation.
 */
/** The transaction handle drizzle hands to `db.transaction` — house convention. */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function allocateSeq(
  tx: Tx,
  code: string,
  docType: BillingDocType,
  fy: string,
): Promise<number> {
  const [row] = await tx
    .insert(billingSequences)
    .values({ code, docType, fy, nextSeq: 2 })
    .onConflictDoUpdate({
      target: [billingSequences.code, billingSequences.docType, billingSequences.fy],
      set: { nextSeq: sql`${billingSequences.nextSeq} + 1`, updatedAt: new Date() },
    })
    .returning({ nextSeq: billingSequences.nextSeq });

  if (!row) throw new Error("Could not allocate an invoice number.");
  return row.nextSeq - 1;
}

/**
 * Allocate a number that is genuinely FREE.
 *
 * The counter can fall behind reality — imported historical invoices, a manual
 * edit, a restored backup. Rather than trust it blindly and hit the unique
 * index, we allocate and then verify; a collision just takes the next number.
 * Bounded at 25 attempts so a corrupted counter surfaces as an error instead of
 * spinning forever.
 */
async function allocateInvoiceNo(
  tx: Tx,
  code: string,
  docType: BillingDocType,
  fy: string,
): Promise<{ seq: number; invoiceNo: string }> {
  for (let attempt = 0; attempt < 25; attempt++) {
    const seq = await allocateSeq(tx, code, docType, fy);
    const invoiceNo = formatInvoiceNo({ code, seq, fy });
    const [clash] = await tx
      .select({ id: billingInvoices.id })
      .from(billingInvoices)
      .where(and(eq(billingInvoices.docType, docType), eq(billingInvoices.invoiceNo, invoiceNo)))
      .limit(1);
    if (!clash) return { seq, invoiceNo };
  }
  throw new Error(
    `Could not find a free number for ${code}/${fy}. Check Admin → Code Settings for a stale counter.`,
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
 * INVOICE WRITE PATH
 * ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Build the full persisted shape from validated input.
 *
 * Everything derived — tax mode, rates, all money, the words line — is computed
 * HERE, on the server, from the entity and customer as they are right now. The
 * client's numbers are never trusted; it only sends what was chosen (customer,
 * lines, dates), not what those choices add up to.
 */
async function buildInvoiceRow(values: ReturnType<typeof InvoiceSchema.parse>) {
  const [entity] = await db
    .select()
    .from(billingIssuers)
    .where(eq(billingIssuers.id, values.entityId));
  if (!entity) throw new Error("That billing entity no longer exists.");

  const [customer] = await db
    .select()
    .from(billingCustomers)
    .where(eq(billingCustomers.id, values.customerId));
  if (!customer) throw new Error("That customer no longer exists.");

  const [codeRow] = await db.select().from(billingCodes).where(eq(billingCodes.key, values.codeKey));
  if (!codeRow) throw new Error("That service-line code no longer exists.");
  if (!codeRow.isActive) throw new Error(`Code ${codeRow.key} is inactive — reactivate it in Admin → Code Settings.`);

  // Per-invoice overrides win over the master, so finance can correct one
  // document without editing the customer record.
  const gstin = values.customerGstin ?? customer.gstin ?? null;
  const details = gstinDetails(gstin);
  const stateCode = details.stateCode ?? customer.stateCode ?? null;

  const decision = decideTax({
    entityGstRegistered: entity.isGstRegistered,
    entityStateCode: entity.stateCode,
    customerGstin: gstin,
    customerStateCode: stateCode,
  });

  const totals = computeTotals(
    values.lines.map((l) => ({
      description: l.description,
      sacCode: l.sacCode,
      quantity: l.quantity,
      rate: l.rate,
    })),
    decision,
  );

  return {
    entity,
    customer,
    codeRow,
    decision,
    totals,
    snapshot: {
      entityId: entity.id,
      customerId: customer.id,
      invoiceDate: values.invoiceDate,
      dueDate: values.dueDate ?? null,

      customerName: customer.name,
      kindAttn: values.kindAttn ?? customer.kindAttn ?? null,
      billingAddress:
        values.billingAddress ??
        [customer.address, customer.city, customer.state, customer.pincode].filter(Boolean).join(", ") ??
        null,
      contactNo: values.contactNo ?? customer.contactNo ?? null,
      customerGstin: gstin,
      customerState: details.state ?? customer.state ?? null,
      customerStateCode: stateCode,

      entityName: entity.legalName,
      entityGstin: entity.gstin,
      entityPan: entity.pan,
      entityAddress: entity.address,
      bankName: entity.bankName,
      bankAccountNo: entity.bankAccountNo,
      bankIfsc: entity.bankIfsc,
      bankBranch: entity.bankBranch,
      interestTerms: entity.interestTerms,
      tdsNote: entity.tdsNote,
      signatureLabel: entity.signatureLabel,

      taxMode: decision.mode,
      cgstRate: String(decision.cgstRate),
      sgstRate: String(decision.sgstRate),
      igstRate: String(decision.igstRate),

      subtotal: paiseToNumericString(totals.subtotalPaise),
      cgstAmount: paiseToNumericString(totals.cgstPaise),
      sgstAmount: paiseToNumericString(totals.sgstPaise),
      igstAmount: paiseToNumericString(totals.igstPaise),
      roundOff: paiseToNumericString(totals.roundOffPaise),
      total: paiseToNumericString(totals.totalPaise),
      amountInWords: amountInWords(totals.totalPaise),

      notes: values.notes ?? null,
    },
  };
}

function lineRows(invoiceId: string, values: ReturnType<typeof InvoiceSchema.parse>) {
  const totals = computeTotals(
    values.lines.map((l) => ({
      description: l.description,
      sacCode: l.sacCode,
      quantity: l.quantity,
      rate: l.rate,
    })),
    // Rates are irrelevant to line amounts; pass exempt so this call is cheap
    // and can never disagree with the header (the header owns the tax).
    { mode: "exempt", cgstRate: 0, sgstRate: 0, igstRate: 0, reason: "" },
  );

  return values.lines.map((l, i) => ({
    invoiceId,
    sortOrder: i,
    serviceId: l.serviceId ?? null,
    subServiceId: l.subServiceId ?? null,
    description: l.description,
    sacCode: l.sacCode ?? null,
    quantity: String(l.quantity),
    rate: paiseToNumericString(Math.round(l.rate * 100)),
    amount: paiseToNumericString(Math.round(totals.lines[i]!.amount * 100)),
  }));
}

export async function createInvoice(input: InvoiceInput): Promise<ActionResult<{ id: string; invoiceNo: string }>> {
  const me = await requireWorkspace("billing");
  const limited = rateLimitOrError(me.id, "write");
  if (limited) return fail(limited.error);

  const parsed = InvoiceSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const values = parsed.data;

  try {
    const built = await buildInvoiceRow(values);
    const fy = fyForInvoiceDate(values.invoiceDate);
    const code = codeForDocType(built.codeRow, values.docType);

    const result = await db.transaction(async (tx) => {
      const { seq, invoiceNo } = await allocateInvoiceNo(tx,code, values.docType, fy);

      const [invoice] = await tx
        .insert(billingInvoices)
        .values({
          ...built.snapshot,
          docType: values.docType,
          invoiceNo,
          code,
          seq,
          fy,
          status: "issued",
          createdById: me.id,
        })
        .returning({ id: billingInvoices.id, invoiceNo: billingInvoices.invoiceNo });

      if (!invoice) throw new Error("The invoice could not be saved.");
      await tx.insert(billingInvoiceLines).values(lineRows(invoice.id, values));
      return invoice;
    });

    revalidate([`/billing/${result.id}`]);
    return { ok: true, id: result.id, invoiceNo: result.invoiceNo };
  } catch (err) {
    return fail(err instanceof Error ? err.message : "The invoice could not be saved.");
  }
}

/**
 * Edit an existing invoice.
 *
 * The NUMBER never changes — an issued document's identity is fixed, and
 * re-numbering on edit would break every reference to it (email already sent,
 * Tally already imported). Only content and the customer/entity snapshot are
 * rewritten. A `paid` or `cancelled` invoice is closed to edits entirely.
 */
export async function updateInvoice(id: string, input: InvoiceInput): Promise<ActionResult> {
  const me = await requireWorkspace("billing");
  const limited = rateLimitOrError(me.id, "write");
  if (limited) return fail(limited.error);

  const parsed = InvoiceSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const values = parsed.data;

  const [existing] = await db.select().from(billingInvoices).where(eq(billingInvoices.id, id));
  if (!existing) return fail("That invoice no longer exists.");
  if (existing.status === "paid" || existing.status === "cancelled") {
    return fail(`A ${existing.status} invoice can no longer be edited.`);
  }
  if (existing.status === "converted") {
    return fail("This proforma has already been converted to a tax invoice and is now locked.");
  }
  if (existing.docType !== values.docType) {
    return fail("An invoice cannot change document type — convert the proforma instead.");
  }

  try {
    const built = await buildInvoiceRow(values);

    await db.transaction(async (tx) => {
      await tx
        .update(billingInvoices)
        .set({ ...built.snapshot, updatedAt: new Date() })
        .where(eq(billingInvoices.id, id));
      await tx.delete(billingInvoiceLines).where(eq(billingInvoiceLines.invoiceId, id));
      await tx.insert(billingInvoiceLines).values(lineRows(id, values));
    });

    revalidate([`/billing/${id}`]);
    return { ok: true };
  } catch (err) {
    return fail(err instanceof Error ? err.message : "The invoice could not be updated.");
  }
}

export async function setInvoiceStatus(
  input: { id: string; status: string },
): Promise<ActionResult> {
  const me = await requireWorkspace("billing");
  const parsed = InvoiceStatusSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const [existing] = await db
    .select({ status: billingInvoices.status })
    .from(billingInvoices)
    .where(eq(billingInvoices.id, parsed.data.id));
  if (!existing) return fail("That invoice no longer exists.");
  if (existing.status === "converted") {
    return fail("A converted proforma's status is owned by its tax invoice.");
  }

  await db
    .update(billingInvoices)
    .set({ status: parsed.data.status, updatedAt: new Date() })
    .where(eq(billingInvoices.id, parsed.data.id));

  revalidate([`/billing/${parsed.data.id}`]);
  return { ok: true };
}

/* ═══════════════════════════════════════════════════════════════════════════
 * PROFORMA → TAX INVOICE
 * ═══════════════════════════════════════════════════════════════════════════ */

/**
 * One click: mint a Tax Invoice from a Proforma.
 *
 * Copies every field and line verbatim, then takes a NEW number from the TAX
 * series (a different counter, and possibly a different code — see
 * `billing_codes.tax_code`). The proforma is marked `converted` and locked.
 *
 * Tax is RE-DECIDED, not copied: if the invoice is re-dated into a period where
 * the customer's GSTIN has changed, or the entity's registration differs, the
 * tax invoice must reflect the law at ITS date, not the proforma's.
 *
 * The whole thing is one transaction, and `billing_invoices_converted_from_uidx`
 * makes a double-click physically unable to produce two tax invoices.
 */
export async function convertProformaToTax(
  input: { proformaId: string; invoiceDate?: string | null },
): Promise<ActionResult<{ id: string; invoiceNo: string }>> {
  const me = await requireWorkspace("billing");
  const limited = rateLimitOrError(me.id, "write");
  if (limited) return fail(limited.error);

  const parsed = ConvertSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const [proforma] = await db
    .select()
    .from(billingInvoices)
    .where(eq(billingInvoices.id, parsed.data.proformaId));
  if (!proforma) return fail("That proforma no longer exists.");
  if (proforma.docType !== "proforma") return fail("Only a proforma invoice can be converted.");
  if (proforma.status === "cancelled") return fail("A cancelled proforma cannot be converted.");

  const [already] = await db
    .select({ id: billingInvoices.id, invoiceNo: billingInvoices.invoiceNo })
    .from(billingInvoices)
    .where(eq(billingInvoices.convertedFromId, proforma.id));
  if (already) {
    return fail(`This proforma was already converted — tax invoice ${already.invoiceNo}.`);
  }

  const lines = await db
    .select()
    .from(billingInvoiceLines)
    .where(eq(billingInvoiceLines.invoiceId, proforma.id))
    .orderBy(billingInvoiceLines.sortOrder);
  if (!lines.length) return fail("That proforma has no line items to carry over.");

  const invoiceDate = parsed.data.invoiceDate ?? proforma.invoiceDate;
  const fy = fyForInvoiceDate(invoiceDate);

  // The proforma stored the PROFORMA prefix; look the row up by its key so the
  // tax invoice takes the TAX prefix from the same service line.
  const [codeRow] = await db
    .select()
    .from(billingCodes)
    .where(eq(billingCodes.proformaCode, proforma.code));
  const taxCode = codeRow?.taxCode ?? proforma.code;

  try {
    // Entity may have changed registration since the proforma was raised.
    const [entity] = proforma.entityId
      ? await db.select().from(billingIssuers).where(eq(billingIssuers.id, proforma.entityId))
      : [];

    const decision = decideTax({
      entityGstRegistered: entity?.isGstRegistered ?? proforma.taxMode !== "exempt",
      entityStateCode: entity?.stateCode ?? null,
      customerGstin: proforma.customerGstin,
      customerStateCode: proforma.customerStateCode,
    });

    const totals = computeTotals(
      lines.map((l) => ({
        description: l.description,
        sacCode: l.sacCode,
        quantity: toRupees(numericToPaise(l.quantity)),
        rate: toRupees(numericToPaise(l.rate)),
      })),
      decision,
    );

    const created = await db.transaction(async (tx) => {
      const { seq, invoiceNo } = await allocateInvoiceNo(tx,taxCode, "tax", fy);

      const [tax] = await tx
        .insert(billingInvoices)
        .values({
          docType: "tax",
          invoiceNo,
          code: taxCode,
          seq,
          fy,
          entityId: proforma.entityId,
          customerId: proforma.customerId,
          invoiceDate,
          dueDate: proforma.dueDate,

          customerName: proforma.customerName,
          kindAttn: proforma.kindAttn,
          billingAddress: proforma.billingAddress,
          contactNo: proforma.contactNo,
          customerGstin: proforma.customerGstin,
          customerState: proforma.customerState,
          customerStateCode: proforma.customerStateCode,

          entityName: proforma.entityName,
          entityGstin: proforma.entityGstin,
          entityPan: proforma.entityPan,
          entityAddress: proforma.entityAddress,
          bankName: proforma.bankName,
          bankAccountNo: proforma.bankAccountNo,
          bankIfsc: proforma.bankIfsc,
          bankBranch: proforma.bankBranch,
          interestTerms: proforma.interestTerms,
          tdsNote: proforma.tdsNote,
          signatureLabel: proforma.signatureLabel,

          taxMode: decision.mode,
          cgstRate: String(decision.cgstRate),
          sgstRate: String(decision.sgstRate),
          igstRate: String(decision.igstRate),
          subtotal: paiseToNumericString(totals.subtotalPaise),
          cgstAmount: paiseToNumericString(totals.cgstPaise),
          sgstAmount: paiseToNumericString(totals.sgstPaise),
          igstAmount: paiseToNumericString(totals.igstPaise),
          roundOff: paiseToNumericString(totals.roundOffPaise),
          total: paiseToNumericString(totals.totalPaise),
          amountInWords: amountInWords(totals.totalPaise),

          status: "issued",
          convertedFromId: proforma.id,
          convertedAt: new Date(),
          notes: proforma.notes,
          createdById: me.id,
        })
        .returning({ id: billingInvoices.id, invoiceNo: billingInvoices.invoiceNo });

      if (!tax) throw new Error("The tax invoice could not be created.");

      await tx.insert(billingInvoiceLines).values(
        lines.map((l, i) => ({
          invoiceId: tax.id,
          sortOrder: i,
          serviceId: l.serviceId,
          subServiceId: l.subServiceId,
          description: l.description,
          sacCode: l.sacCode,
          quantity: l.quantity,
          rate: l.rate,
          amount: l.amount,
        })),
      );

      await tx
        .update(billingInvoices)
        .set({ status: "converted", convertedAt: new Date(), updatedAt: new Date() })
        .where(eq(billingInvoices.id, proforma.id));

      return tax;
    });

    revalidate([`/billing/${proforma.id}`, `/billing/${created.id}`]);
    return { ok: true, id: created.id, invoiceNo: created.invoiceNo };
  } catch (err) {
    return fail(err instanceof Error ? err.message : "The conversion failed.");
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
 * SHARING — email / WhatsApp
 * ═══════════════════════════════════════════════════════════════════════════ */

async function logShare(args: {
  invoiceId: string;
  channel: "email" | "whatsapp" | "pdf" | "tally";
  target: string | null;
  ok: boolean;
  error?: string | null;
  sentById: string;
}): Promise<void> {
  await db.insert(billingInvoiceShares).values({
    invoiceId: args.invoiceId,
    channel: args.channel,
    target: args.target,
    ok: args.ok,
    error: args.error ?? null,
    sentById: args.sentById,
  });
}

/**
 * Send an invoice by email or WhatsApp.
 *
 * The send NEVER throws to the caller and never rolls anything back: the
 * outcome — success or the provider's own error text — is written to
 * `billing_invoice_shares` either way, so the invoice detail page can show
 * "WhatsApp failed: template not approved" months later instead of silence.
 *
 * On the first successful send an `issued` invoice moves to `sent`. A `paid`
 * invoice is deliberately left alone — re-sending a receipt must not un-pay it.
 */
export async function shareInvoice(
  input: { invoiceId: string; channel: "email" | "whatsapp"; target?: string | null; message?: string | null },
): Promise<ActionResult<{ skipped?: boolean }>> {
  const me = await requireWorkspace("billing");
  const limited = rateLimitOrError(me.id, "write");
  if (limited) return fail(limited.error);

  const parsed = ShareSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { invoiceId, channel, target, message } = parsed.data;

  const [invoice] = await db.select().from(billingInvoices).where(eq(billingInvoices.id, invoiceId));
  if (!invoice) return fail("That invoice no longer exists.");

  const customer = invoice.customerId
    ? (await db.select().from(billingCustomers).where(eq(billingCustomers.id, invoice.customerId)))[0]
    : undefined;

  const docLabel = invoice.docType === "tax" ? "Tax Invoice" : "Proforma Invoice";
  const amount = formatInvoiceAmount(toRupees(numericToPaise(invoice.total)));

  if (channel === "email") {
    const to = target ?? customer?.email ?? null;
    if (!to) return fail("No email address on file for this customer — add one, or type one in.");

    const lines = await db
      .select()
      .from(billingInvoiceLines)
      .where(eq(billingInvoiceLines.invoiceId, invoiceId))
      .orderBy(billingInvoiceLines.sortOrder);

    const pdf = await renderInvoicePdf({ invoice, lines });
    const res = await sendInvoiceEmail({
      to,
      docLabel,
      invoiceNo: invoice.invoiceNo,
      customerName: invoice.customerName,
      entityName: invoice.entityName ?? "Altus Corp",
      amount,
      invoiceDate: formatInvoiceDate(invoice.invoiceDate),
      dueDate: invoice.dueDate ? formatInvoiceDate(invoice.dueDate) : null,
      note: message,
      pdf,
      filename: `${docLabel.replace(/\s+/g, "-")}-${invoice.invoiceNo.replace(/\//g, "-")}.pdf`,
    });

    await logShare({
      invoiceId,
      channel: "email",
      target: to,
      ok: res.ok,
      error: res.error ?? null,
      sentById: me.id,
    });

    if (!res.ok) {
      revalidate([`/billing/${invoiceId}`]);
      return res.skipped
        ? fail("Email is not configured on this environment (RESEND_API_KEY is missing).")
        : fail(res.error ?? "The email could not be sent.");
    }
  } else {
    const to = target ?? customer?.contactNo ?? invoice.contactNo ?? null;
    if (!to) return fail("No WhatsApp number on file for this customer — add one, or type one in.");

    // WhatsApp business messaging is TEMPLATE-only outside a 24-hour customer
    // service window, so this sends an approved template with the invoice
    // details as parameters. The PDF itself goes by email; WhatsApp carries the
    // notification. `BILLING_WHATSAPP_TEMPLATE` names the approved template.
    const templateName = process.env.BILLING_WHATSAPP_TEMPLATE || "invoice_notification";
    const res = await sendTemplate({
      toPhone: to.replace(/[^\d]/g, ""),
      templateName,
      components: [
        {
          type: "body",
          parameters: [
            { type: "text", text: invoice.customerName },
            { type: "text", text: `${docLabel} ${invoice.invoiceNo}` },
            { type: "text", text: amount },
            { type: "text", text: formatInvoiceDate(invoice.invoiceDate) },
          ],
        },
      ],
    });

    await logShare({
      invoiceId,
      channel: "whatsapp",
      target: to,
      ok: res.ok,
      error: res.ok ? null : res.error,
      sentById: me.id,
    });

    if (!res.ok) {
      revalidate([`/billing/${invoiceId}`]);
      return fail(res.error);
    }
  }

  if (invoice.status === "issued") {
    await db
      .update(billingInvoices)
      .set({ status: "sent", updatedAt: new Date() })
      .where(eq(billingInvoices.id, invoiceId));
  }

  revalidate([`/billing/${invoiceId}`]);
  return { ok: true };
}

/* ═══════════════════════════════════════════════════════════════════════════
 * CUSTOMER MASTER
 * ═══════════════════════════════════════════════════════════════════════════ */

export async function createCustomer(input: CustomerInput): Promise<ActionResult<{ id: string }>> {
  const me = await requireWorkspace("billing");
  const limited = rateLimitOrError(me.id, "write");
  if (limited) return fail(limited.error);

  const parsed = CustomerSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));

  // A GSTIN carries its own state; trust it over anything typed into the state
  // fields, because the two disagreeing is what produces wrong-tax invoices.
  const details = gstinDetails(parsed.data.gstin);
  const values = {
    ...parsed.data,
    stateCode: details.stateCode ?? parsed.data.stateCode,
    state: details.state ?? parsed.data.state,
    pan: parsed.data.pan ?? details.pan,
  };

  try {
    const [row] = await db
      .insert(billingCustomers)
      .values({ ...values, createdById: me.id })
      .returning({ id: billingCustomers.id });
    if (!row) return fail("The customer could not be saved.");
    revalidate();
    return { ok: true, id: row.id };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("billing_customers_gstin_uidx")) {
      return fail("A live customer with that GSTIN already exists.");
    }
    return fail("The customer could not be saved.");
  }
}

export async function updateCustomer(id: string, input: CustomerInput): Promise<ActionResult> {
  const me = await requireWorkspace("billing");
  const limited = rateLimitOrError(me.id, "write");
  if (limited) return fail(limited.error);

  const parsed = CustomerSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const details = gstinDetails(parsed.data.gstin);
  const values = {
    ...parsed.data,
    stateCode: details.stateCode ?? parsed.data.stateCode,
    state: details.state ?? parsed.data.state,
    pan: parsed.data.pan ?? details.pan,
  };

  try {
    await db
      .update(billingCustomers)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(billingCustomers.id, id));
    revalidate([`/billing/customers/${id}`]);
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("billing_customers_gstin_uidx")) {
      return fail("A live customer with that GSTIN already exists.");
    }
    return fail("The customer could not be updated.");
  }
}

/**
 * Look a GSTIN up without saving anything — powers the "type a GSTIN, get the
 * state back" behaviour in both the customer form and the invoice editor.
 * Everything it returns is derived from the number itself (see lib/billing/gst).
 */
export async function lookupGstin(gstin: string) {
  await requireWorkspace("billing");
  return gstinDetails(gstin);
}
