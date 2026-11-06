import "server-only";
import * as XLSX from "xlsx";
import { db } from "@/lib/db";
import { billingCustomers } from "@/db/schema";
import { eq, and, isNull } from "drizzle-orm";
import type { BillingDocType } from "@/db/enums";
import { listBillingEntities } from "@/lib/billing/entities";
import { entityChargesGst } from "@/lib/billing/gst-entities";
import { checkGstSplit, computeLine, resolveGstMode, TDS_RATES } from "@/lib/billing/tax";
import { todayISO } from "@/lib/billing/numbering";
import { billingCodeFor } from "@/lib/billing/billing-codes";
import { productFullName } from "@/lib/billing/product-names";
import { listBillableProducts, resolveAllSellerSnapshots } from "@/lib/queries/billing-documents";
import { generateBillingDocument, saveBillingDocument, type BillingActor } from "@/lib/billing/documents";
import { PAN_RE, type BillingDocumentParsed } from "@/lib/validators/billing";
import {
  BILLING_DOCUMENT_TEMPLATE_HEADERS,
  BILLING_TAX_OPTIONS,
  taxFlags,
  type BillingImportPreview,
  type BillingImportRowPreview,
  type BillingTaxOption,
  type BillingTemplateHeader,
} from "./bulk-import-types";

export { BILLING_DOCUMENT_TEMPLATE_HEADERS, type BillingImportPreview, type BillingImportRowPreview };

export const MAX_BILLING_IMPORT_ROWS = 500;

/**
 * BILLING BULK UPLOAD.
 *
 * Reads the template built by `template-builder.ts`, whose columns mirror the
 * New Billing form. Every dropdown column must hold a value from its master:
 * an unknown issuing entity, customer or product is a ROW ERROR, never a silent
 * fallback — a pasted or typed value that the sheet's dropdown would have
 * rejected is rejected here too. The AUTO columns (Address, Code, Amounts) are
 * ignored and recomputed by the same save path the form uses.
 */

function normalizeHeader(h: unknown): string {
  return String(h ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function parseExcelDate(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  const ddMmmYyyy = s.match(/^(\d{1,2})[-/\s]([A-Za-z]{3})[-/\s](\d{4})$/);
  if (ddMmmYyyy && ddMmmYyyy[1] && ddMmmYyyy[2] && ddMmmYyyy[3]) {
    const [, d, mStr, y] = ddMmmYyyy;
    const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const mIndex = months.indexOf(mStr.toLowerCase());
    if (mIndex !== -1) {
      const m = String(mIndex + 1).padStart(2, "0");
      return `${y}-${m}-${d.padStart(2, "0")}`;
    }
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const ddmmyyyy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (ddmmyyyy && ddmmyyyy[1] && ddmmyyyy[2] && ddmmyyyy[3]) {
    const [, d, m, y] = ddmmyyyy;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }
  const parsed = Date.parse(s);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return null;
}

/** Older template headers still accepted, so a sheet filled before 0273 reads. */
const HEADER_ALIASES: Partial<Record<BillingTemplateHeader, string[]>> = {
  "Kind Attention": ["Customer Contact", "Contact Person"],
  "Product/Service Name": ["Item/Service Name", "Item", "Product", "Service"],
  Notes: ["Remarks", "Narration"],
};

const empty = (): BillingImportPreview => ({
  rows: [],
  groupedDocumentsCount: 0,
  totalAmount: 0,
  totalTax: 0,
  validCount: 0,
  errorCount: 0,
});

/** Rows with the same key become ONE document. */
function groupKeyOf(r: Pick<BillingImportRowPreview, "invoiceRef" | "docType" | "entityId" | "customerName" | "docDate">): string {
  if (r.invoiceRef) return `ref|${r.invoiceRef.toLowerCase()}`;
  return `${r.docType}|${r.entityId}|${r.customerName.toLowerCase()}|${r.docDate}`;
}

export async function parseBillingDocumentsWorkbook(
  buffer: ArrayBuffer | Buffer,
): Promise<BillingImportPreview> {
  const wb = XLSX.read(buffer, { type: "buffer", cellDates: true });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) return { ...empty(), fatal: "The uploaded workbook has no sheets." };
  const ws = wb.Sheets[sheetName];
  if (!ws) return { ...empty(), fatal: "Could not read sheet from workbook." };
  const matrix = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" }) as unknown[][];
  if (matrix.length < 2) return { ...empty(), fatal: "The uploaded sheet is empty or contains only headers." };

  // Header row: the first of the top 5 rows that has a "Customer Name" cell.
  let headerRowIndex = -1;
  for (let i = 0; i < Math.min(matrix.length, 5); i++) {
    const normalized = (matrix[i] ?? []).map(normalizeHeader);
    if (normalized.includes("customername")) {
      headerRowIndex = i;
      break;
    }
  }
  if (headerRowIndex === -1) {
    return { ...empty(), fatal: "Could not find the header row. Download a fresh template and fill that in." };
  }

  const rawHeaders = (matrix[headerRowIndex] ?? []).map(normalizeHeader);
  /** EXACT header match (case/space-insensitive), then the old aliases. */
  const idx = (h: BillingTemplateHeader): number => {
    for (const name of [h, ...(HEADER_ALIASES[h] ?? [])]) {
      const i = rawHeaders.indexOf(normalizeHeader(name));
      if (i !== -1) return i;
    }
    return -1;
  };
  const required: BillingTemplateHeader[] = ["Issuing Entity", "Customer Name", "Product/Service Name", "Quantity", "Rate"];
  const missing = required.filter((h) => idx(h) === -1);
  if (missing.length > 0) {
    return { ...empty(), fatal: `Missing column(s): ${missing.join(", ")}. Download a fresh template and fill that in.` };
  }

  const [entitiesList, existingCustomers, products] = await Promise.all([
    listBillingEntities(),
    db
      .select({
        id: billingCustomers.id,
        name: billingCustomers.name,
        gstin: billingCustomers.gstin,
        pan: billingCustomers.pan,
        stateCode: billingCustomers.stateCode,
        email: billingCustomers.email,
        phone: billingCustomers.phone,
        whatsapp: billingCustomers.whatsapp,
        contactName: billingCustomers.contactName,
      })
      .from(billingCustomers)
      .where(and(eq(billingCustomers.isActive, true), isNull(billingCustomers.deletedAt))),
    listBillableProducts(),
  ]);
  const sellers = await resolveAllSellerSnapshots(entitiesList.map((e) => e.id));

  const customerByName = new Map(existingCustomers.map((c) => [c.name.trim().toLowerCase(), c]));
  // A product is found by its master name, its code or its full billing name.
  const productByKey = new Map<string, (typeof products)[number]>();
  for (const p of products) {
    for (const k of [p.name, p.code, productFullName(p)]) {
      const key = k?.trim().toLowerCase();
      if (key && !productByKey.has(key)) productByKey.set(key, p);
    }
  }

  const cell = (row: unknown[], h: BillingTemplateHeader): string => {
    const i = idx(h);
    return i === -1 ? "" : String(row[i] ?? "").trim();
  };
  const raw = (row: unknown[], h: BillingTemplateHeader): unknown => {
    const i = idx(h);
    return i === -1 ? "" : row[i];
  };
  const num = (v: string): number | null => {
    if (v === "") return null;
    const n = Number(v.replace(/[,%\s]|Rs\.?/gi, ""));
    return Number.isFinite(n) ? n : NaN;
  };

  const rows: BillingImportRowPreview[] = [];

  for (let r = headerRowIndex + 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!row || row.every((c) => String(c ?? "").trim() === "")) continue;
    if (rows.length >= MAX_BILLING_IMPORT_ROWS) break;

    const errors: string[] = [];

    // Document type
    const rawType = cell(row, "Document Type").toLowerCase().replace(/[\s_-]+/g, "");
    let docType: BillingDocType = "tax_invoice";
    if (rawType.includes("proforma")) docType = "proforma_invoice";
    else if (rawType.includes("quotation") || rawType.includes("quote")) docType = "quotation";
    else if (rawType && !rawType.includes("tax") && !rawType.includes("invoice")) {
      errors.push(`Invalid document type "${cell(row, "Document Type")}". Use Tax Invoice, Proforma Invoice or Quotation.`);
    }

    // Issuing entity — must be a billing company. No silent default.
    const rawEntity = cell(row, "Issuing Entity");
    const entity = entitiesList.find(
      (e) => e.id.toLowerCase() === rawEntity.toLowerCase() || e.displayName.toLowerCase() === rawEntity.toLowerCase(),
    );
    if (!rawEntity) errors.push("Issuing Entity is required.");
    else if (!entity) errors.push(`Issuing Entity "${rawEntity}" is not in Billing Profiles.`);

    // Customer — must already be in the Customer Master (same rule as the form).
    const customerName = cell(row, "Customer Name");
    const customer = customerByName.get(customerName.toLowerCase()) ?? null;
    if (!customerName) errors.push("Customer Name is required.");
    else if (!customer) errors.push(`Customer "${customerName}" is not in the Customer Master. Onboard them in New Customer KYC first.`);

    // Dates
    const docDate = parseExcelDate(raw(row, "Document Date")) ?? todayISO();
    const dueDate = parseExcelDate(raw(row, "Due Date"));
    if (dueDate && dueDate < docDate) errors.push("Due Date is before the Document Date.");

    // Customer details: the sheet wins, the customer record fills blanks.
    const customerContact = cell(row, "Kind Attention") || customer?.contactName || null;
    const customerPhone = cell(row, "Contact No") || customer?.phone || null;
    const customerEmail = cell(row, "Customer Email") || customer?.email || null;
    const customerWhatsapp = cell(row, "Customer WhatsApp") || customer?.whatsapp || null;
    const customerGstin = cell(row, "Customer GSTIN").toUpperCase() || customer?.gstin || null;
    const customerPan = cell(row, "Customer PAN").toUpperCase() || customer?.pan || null;
    if (customerPan && !PAN_RE.test(customerPan)) errors.push(`Customer PAN "${customerPan}" is not valid (e.g. ABCDE1234F).`);
    const rawPos = cell(row, "Place of Supply");
    const posMatch = rawPos.match(/^(\d{2})/);
    const placeOfSupply = posMatch?.[1] ?? customer?.stateCode ?? (customerGstin ? customerGstin.slice(0, 2) : null);

    // Product / service — must be in the Products master.
    const rawProduct = cell(row, "Product/Service Name");
    const product = productByKey.get(rawProduct.toLowerCase()) ?? null;
    if (!rawProduct) errors.push("Product/Service Name is required.");
    else if (!product) errors.push(`Product/Service "${rawProduct}" is not in the Products master.`);

    const description = cell(row, "Product/Service Description") || product?.description || null;
    const sacCode = cell(row, "SAC/HSN Code") || product?.sacCode || null;

    const qty = num(cell(row, "Quantity"));
    const quantity = qty ?? 1;
    if (qty !== null && !(qty > 0)) errors.push("Quantity must be a number greater than zero.");

    const rateN = num(cell(row, "Rate"));
    const rate = rateN ?? Number(product?.defaultRate ?? 0);
    if (rateN === null && !product?.defaultRate) errors.push("Rate is required.");
    if (rateN !== null && !(rateN >= 0)) errors.push("Rate must be a number of zero or more.");

    const unit = cell(row, "Unit") || "nos";

    const disc = num(cell(row, "Discount %"));
    const discountPct = disc ?? 0;
    if (disc !== null && !(disc >= 0 && disc <= 100)) errors.push("Discount % must be between 0 and 100.");

    // GST split, typed by hand. Blank = 0. Checked against the mode below.
    const split = (["CGST Rate %", "SGST Rate %", "IGST Rate %"] as const).map((h) => {
      const v = num(cell(row, h));
      if (v !== null && !(v >= 0 && v <= 28)) errors.push(`${h} must be a number between 0 and 28.`);
      return v !== null && v >= 0 ? v : 0;
    });

    const tdsN = num(cell(row, "TDS %"));
    const tdsRate = tdsN ?? 0;
    if (tdsN !== null && !(TDS_RATES as readonly number[]).includes(tdsN)) errors.push("TDS % must be 0, 1, 2, 5 or 10.");

    const rawTax = cell(row, "Tax");
    const tax = (BILLING_TAX_OPTIONS.find((o) => o.toLowerCase() === rawTax.toLowerCase()) ?? "GST applicable") as BillingTaxOption;
    if (rawTax && !BILLING_TAX_OPTIONS.some((o) => o.toLowerCase() === rawTax.toLowerCase())) {
      errors.push(`Tax "${rawTax}" is not valid. Use ${BILLING_TAX_OPTIONS.join(", ")}.`);
    }

    const invoiceRef = cell(row, "Invoice Number") || null;
    const remarks = cell(row, "Notes") || null;

    // Preview figures, worked out the way the form works them out.
    const entityId = entity?.id ?? "";
    const seller = entity ? sellers[entity.id] : undefined;
    const flags = taxFlags(tax);
    const gstAllowed = entity ? entityChargesGst(entity.id, entity.displayName) : false;
    const mode = resolveGstMode({
      sellerGstin: seller?.gstin ?? null,
      sellerStateCode: seller?.stateCode ?? null,
      customerStateCode: placeOfSupply,
      gstApplicable: gstAllowed && flags.gstApplicable,
      exempt: gstAllowed && flags.isExempt,
    });
    const gstCheck = checkGstSplit(mode, split[0]!, split[1]!, split[2]!);
    if (gstCheck.error) errors.push(gstCheck.error);
    const gstRate = gstCheck.gstRate;
    const computed = computeLine({ quantity, rate, discountPct: discountPct || null, gstRate }, mode);

    const preview: BillingImportRowPreview = {
      rowNumber: r + 1,
      docType,
      entityId,
      entityName: entity?.displayName ?? rawEntity,
      customerName,
      customerId: customer?.id ?? null,
      invoiceRef,
      docDate,
      dueDate,
      customerContact,
      customerPhone,
      customerPan,
      customerEmail,
      customerWhatsapp,
      customerGstin,
      placeOfSupply,
      productId: product?.id ?? null,
      productCode: product?.code ?? null,
      billingCode: billingCodeFor(product?.billingCode),
      itemName: product ? productFullName(product) : rawProduct,
      description,
      sacCode,
      quantity,
      unit,
      rate,
      discountPct,
      gstRate,
      tdsRate,
      tax,
      remarks,
      lineTotal: computed.lineTotal,
      amount: computed.amount,
      taxAmount: computed.cgstAmount + computed.sgstAmount + computed.igstAmount,
      errors,
      ok: errors.length === 0,
    };
    rows.push(preview);
  }

  // ── Invoice-level checks ─────────────────────────────────────────────
  // Rows sharing a group key become ONE document, so two rules apply to the
  // group, not the row:
  //   1. A document must total more than zero (generate refuses it otherwise —
  //      e.g. a "(cancelled)" row at Rs. 0 from an exported register).
  //   2. If any row of an invoice has an error, the whole invoice is held back,
  //      rather than issuing it with lines missing.
  const groups = new Map<string, BillingImportRowPreview[]>();
  for (const r of rows) {
    const k = groupKeyOf(r);
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }
  for (const g of groups.values()) {
    const total = g.reduce((sum, r) => sum + r.lineTotal, 0);
    if (g.every((r) => r.ok) && total <= 0) {
      for (const r of g) {
        r.errors.push("This invoice totals Rs. 0. A document must be more than zero — remove the row or fix the rate.");
      }
    }
    const bad = g.filter((r) => r.errors.length > 0);
    if (bad.length > 0) {
      for (const r of g) {
        if (r.errors.length === 0) {
          r.errors.push(`Held back: row ${bad.map((b) => b.rowNumber).join(", ")} of the same invoice has an error.`);
        }
      }
    }
    for (const r of g) r.ok = r.errors.length === 0;
  }

  const valid = rows.filter((x) => x.ok);
  return {
    rows,
    groupedDocumentsCount: new Set(valid.map(groupKeyOf)).size,
    totalAmount: valid.reduce((sum, r) => sum + r.amount, 0),
    totalTax: valid.reduce((sum, r) => sum + r.taxAmount, 0),
    validCount: valid.length,
    errorCount: rows.length - valid.length,
  };
}

export interface CommitBillingImportResult {
  /** True only when EVERY invoice in the file was created. */
  ok: boolean;
  documentsCreated: number;
  linesCreated: number;
  allocatedDocNumbers: string[];
  /** Invoices that could not be created, by their sheet rows. */
  failed?: { rows: number[]; error: string }[];
  error?: string;
}

export async function commitBillingDocumentsImport(
  rows: BillingImportRowPreview[],
  actor: BillingActor,
): Promise<CommitBillingImportResult> {
  const valid = rows.filter((r) => r.ok && r.customerId && r.entityId);
  if (valid.length === 0) {
    return { ok: false, documentsCreated: 0, linesCreated: 0, allocatedDocNumbers: [], error: "No valid rows to import." };
  }

  // Rows sharing an Invoice Number (or, without one, the same type, entity,
  // customer and date) become one document. Header fields come from the
  // group's first row.
  const groups = new Map<string, BillingImportRowPreview[]>();
  for (const row of valid) {
    const key = groupKeyOf(row);
    const g = groups.get(key);
    if (g) g.push(row);
    else groups.set(key, [row]);
  }

  const allocatedDocNumbers: string[] = [];
  const failed: { rows: number[]; error: string }[] = [];
  let totalLinesCreated = 0;
  let documentsCreated = 0;

  // ONE INVOICE AT A TIME, and one failure does not stop the rest. Each
  // invoice is saved and generated on its own, so anything created before a
  // failure is real and numbered — it is reported, never hidden behind a
  // "0 created" message that invites a second upload and duplicates.
  for (const lines of groups.values()) {
    const head = lines[0]!;
    const rowNumbers = lines.map((l) => l.rowNumber);
    try {
      const flags = taxFlags(head.tax);
      const input: BillingDocumentParsed = {
        id: null,
        sourceDocumentId: null,
        docType: head.docType,
        entityId: head.entityId,
        docDate: head.docDate,
        dueDate: head.dueDate,
        customerId: head.customerId,
        customerName: head.customerName,
        customerContactName: head.customerContact,
        customerEmail: head.customerEmail,
        customerWhatsapp: head.customerWhatsapp,
        customerPhone: head.customerPhone,
        customerPan: head.customerPan,
        customerGstin: head.customerGstin,
        placeOfSupplyCode: head.placeOfSupply,
        placeOfSupplyState: null,
        serviceDescription: null,
        sacCode: head.sacCode,
        paymentTermsId: null,
        paymentTermsLabel: null,
        remarks: lines.map((l) => l.remarks).filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join("\n") || null,
        gstApplicable: flags.gstApplicable,
        isReverseCharge: flags.isReverseCharge,
        isExempt: flags.isExempt,
        tdsRate: head.tdsRate,
        lines: lines.map((l) => ({
          id: null,
          productId: l.productId,
          code: l.productCode,
          name: l.itemName,
          description: l.description,
          sacCode: l.sacCode,
          hsnCode: null,
          quantity: String(l.quantity),
          unit: l.unit,
          rate: String(l.rate),
          discountPct: l.discountPct ? String(l.discountPct) : null,
          discountAmount: "0",
          gstRate: String(l.gstRate),
        })),
      };

      const saveRes = await saveBillingDocument(input, actor);
      if (!saveRes.ok) {
        failed.push({ rows: rowNumbers, error: saveRes.error });
        continue;
      }
      const genRes = await generateBillingDocument(saveRes.id, actor);
      if (!genRes.ok) {
        // Saved but not numbered: it stays as a DRAFT the user can open.
        failed.push({ rows: rowNumbers, error: `${genRes.error} (kept as a draft)` });
        continue;
      }
      documentsCreated++;
      totalLinesCreated += lines.length;
      allocatedDocNumbers.push(genRes.docNo);
    } catch (err) {
      failed.push({ rows: rowNumbers, error: err instanceof Error ? err.message : "Could not create this invoice." });
    }
  }

  const summary = failed
    .map((f) => `Row${f.rows.length > 1 ? "s" : ""} ${f.rows.join(", ")}: ${f.error}`)
    .join("; ");
  return {
    ok: failed.length === 0,
    documentsCreated,
    linesCreated: totalLinesCreated,
    allocatedDocNumbers,
    failed,
    error:
      failed.length === 0
        ? undefined
        : documentsCreated > 0
          ? `${documentsCreated} created (${allocatedDocNumbers.join(", ")}). ${failed.length} not created — ${summary}. Upload only those rows again.`
          : `Nothing was created — ${summary}`,
  };
}
