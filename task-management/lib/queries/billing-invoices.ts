import "server-only";
import { and, asc, desc, eq, gte, inArray, lte, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  billingInvoiceLines,
  billingInvoiceShares,
  billingInvoices,
  employees,
  type BillingDocType,
  type BillingInvoiceStatus,
  type BillingTaxMode,
} from "@/db/schema";
import { fyRange } from "@/lib/billing/fy";

/**
 * Document reads for the Billing dashboard and the invoice detail/PDF paths.
 *
 * The dashboard is a LIST + METRICS page. Both halves derive from the same
 * filter set, so `buildWhere` is shared: the KPI band can never disagree with
 * the rows underneath it, which is the usual failure when totals are computed
 * by a separate hand-written query.
 */

export interface InvoiceFilters {
  docType: BillingDocType;
  /** FY label, e.g. "25-26". Omit for all time. */
  fy?: string | null;
  status?: BillingInvoiceStatus | "all" | null;
  customerId?: string | null;
  code?: string | null;
  /** Free text over invoice number and customer name. */
  q?: string | null;
  from?: string | null;
  to?: string | null;
}

function buildWhere(f: InvoiceFilters): SQL | undefined {
  const parts: (SQL | undefined)[] = [eq(billingInvoices.docType, f.docType)];

  if (f.fy) parts.push(eq(billingInvoices.fy, f.fy));
  if (f.status && f.status !== "all") parts.push(eq(billingInvoices.status, f.status));
  if (f.customerId) parts.push(eq(billingInvoices.customerId, f.customerId));
  if (f.code) parts.push(eq(billingInvoices.code, f.code));
  if (f.from) parts.push(gte(billingInvoices.invoiceDate, f.from));
  if (f.to) parts.push(lte(billingInvoices.invoiceDate, f.to));

  const q = f.q?.trim();
  if (q) {
    const like = `%${q.replace(/[%_]/g, (m) => `\\${m}`)}%`;
    parts.push(
      or(
        sql`${billingInvoices.invoiceNo} ILIKE ${like}`,
        sql`${billingInvoices.customerName} ILIKE ${like}`,
        sql`${billingInvoices.customerGstin} ILIKE ${like}`,
      ),
    );
  }

  return and(...parts.filter(Boolean));
}

export interface InvoiceListRow {
  id: string;
  docType: BillingDocType;
  invoiceNo: string;
  code: string;
  seq: number;
  fy: string;
  invoiceDate: string;
  dueDate: string | null;
  customerId: string | null;
  customerName: string;
  customerGstin: string | null;
  entityName: string | null;
  taxMode: BillingTaxMode;
  subtotal: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  total: string;
  status: BillingInvoiceStatus;
  /** Set on a proforma once it has become a tax invoice. */
  convertedToId: string | null;
  convertedToNo: string | null;
  /** Set on a tax invoice that came from a proforma. */
  convertedFromId: string | null;
  createdByName: string | null;
  createdAt: Date;
}

/**
 * One page of invoices. The self-join resolves the conversion link in BOTH
 * directions in a single query, so the dashboard can show "→ TI 52/48/25-26"
 * on a proforma row without an N+1 per row.
 */
export async function listInvoices(
  f: InvoiceFilters,
  limit = 500,
): Promise<InvoiceListRow[]> {
  const converted = db
    .select({
      fromId: billingInvoices.convertedFromId,
      toId: billingInvoices.id,
      toNo: billingInvoices.invoiceNo,
    })
    .from(billingInvoices)
    .where(sql`${billingInvoices.convertedFromId} IS NOT NULL`)
    .as("converted");

  const rows = await db
    .select({
      id: billingInvoices.id,
      docType: billingInvoices.docType,
      invoiceNo: billingInvoices.invoiceNo,
      code: billingInvoices.code,
      seq: billingInvoices.seq,
      fy: billingInvoices.fy,
      invoiceDate: billingInvoices.invoiceDate,
      dueDate: billingInvoices.dueDate,
      customerId: billingInvoices.customerId,
      customerName: billingInvoices.customerName,
      customerGstin: billingInvoices.customerGstin,
      entityName: billingInvoices.entityName,
      taxMode: billingInvoices.taxMode,
      subtotal: billingInvoices.subtotal,
      cgstAmount: billingInvoices.cgstAmount,
      sgstAmount: billingInvoices.sgstAmount,
      igstAmount: billingInvoices.igstAmount,
      total: billingInvoices.total,
      status: billingInvoices.status,
      convertedToId: converted.toId,
      convertedToNo: converted.toNo,
      convertedFromId: billingInvoices.convertedFromId,
      createdByName: employees.name,
      createdAt: billingInvoices.createdAt,
    })
    .from(billingInvoices)
    .leftJoin(converted, eq(converted.fromId, billingInvoices.id))
    .leftJoin(employees, eq(employees.id, billingInvoices.createdById))
    .where(buildWhere(f))
    .orderBy(desc(billingInvoices.invoiceDate), desc(billingInvoices.seq))
    .limit(limit);

  return rows;
}

export interface InvoiceMetrics {
  count: number;
  /** Rupee strings, summed in Postgres so they never drift from the rows. */
  taxableValue: string;
  taxTotal: string;
  grandTotal: string;
  /** Status split, for the dashboard chips. */
  byStatus: { status: BillingInvoiceStatus; count: number; total: string }[];
  /** Proforma-only: how many are still waiting to become tax invoices. */
  pendingConversion: number;
}

export async function invoiceMetrics(f: InvoiceFilters): Promise<InvoiceMetrics> {
  const where = buildWhere(f);

  // Cancelled documents are excluded from money, but still counted in
  // `byStatus` so the dashboard can show that they exist.
  const money = sql`CASE WHEN ${billingInvoices.status} = 'cancelled' THEN 0 ELSE 1 END`;

  const [totals] = await db
    .select({
      count: sql<number>`count(*)::int`,
      taxableValue: sql<string>`coalesce(sum(${billingInvoices.subtotal} * ${money}), 0)::text`,
      taxTotal: sql<string>`coalesce(sum((${billingInvoices.cgstAmount} + ${billingInvoices.sgstAmount} + ${billingInvoices.igstAmount}) * ${money}), 0)::text`,
      grandTotal: sql<string>`coalesce(sum(${billingInvoices.total} * ${money}), 0)::text`,
    })
    .from(billingInvoices)
    .where(where);

  const byStatus = await db
    .select({
      status: billingInvoices.status,
      count: sql<number>`count(*)::int`,
      total: sql<string>`coalesce(sum(${billingInvoices.total}), 0)::text`,
    })
    .from(billingInvoices)
    .where(where)
    .groupBy(billingInvoices.status);

  let pendingConversion = 0;
  if (f.docType === "proforma") {
    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(billingInvoices)
      .where(
        and(
          where,
          sql`${billingInvoices.status} NOT IN ('converted', 'cancelled')`,
          sql`NOT EXISTS (SELECT 1 FROM ${billingInvoices} AS ti WHERE ti.converted_from_id = ${billingInvoices.id})`,
        ),
      );
    pendingConversion = row?.n ?? 0;
  }

  return {
    count: totals?.count ?? 0,
    taxableValue: totals?.taxableValue ?? "0",
    taxTotal: totals?.taxTotal ?? "0",
    grandTotal: totals?.grandTotal ?? "0",
    byStatus: byStatus.map((s) => ({ status: s.status, count: s.count, total: s.total })),
    pendingConversion,
  };
}

export interface InvoiceDetail {
  invoice: typeof billingInvoices.$inferSelect;
  lines: (typeof billingInvoiceLines.$inferSelect)[];
  shares: {
    id: string;
    channel: string;
    target: string | null;
    ok: boolean;
    error: string | null;
    sentByName: string | null;
    createdAt: Date;
  }[];
  createdByName: string | null;
  /** The counterpart document, when this one is half of a PI→TI pair. */
  linked: { id: string; invoiceNo: string; docType: BillingDocType } | null;
}

export async function getInvoice(id: string): Promise<InvoiceDetail | null> {
  const [invoice] = await db.select().from(billingInvoices).where(eq(billingInvoices.id, id));
  if (!invoice) return null;

  const [lines, shares, creator] = await Promise.all([
    db
      .select()
      .from(billingInvoiceLines)
      .where(eq(billingInvoiceLines.invoiceId, id))
      .orderBy(asc(billingInvoiceLines.sortOrder)),
    db
      .select({
        id: billingInvoiceShares.id,
        channel: billingInvoiceShares.channel,
        target: billingInvoiceShares.target,
        ok: billingInvoiceShares.ok,
        error: billingInvoiceShares.error,
        sentByName: employees.name,
        createdAt: billingInvoiceShares.createdAt,
      })
      .from(billingInvoiceShares)
      .leftJoin(employees, eq(employees.id, billingInvoiceShares.sentById))
      .where(eq(billingInvoiceShares.invoiceId, id))
      .orderBy(desc(billingInvoiceShares.createdAt)),
    invoice.createdById
      ? db.select({ name: employees.name }).from(employees).where(eq(employees.id, invoice.createdById))
      : Promise.resolve([]),
  ]);

  // Look both ways: this row's source proforma, or the tax invoice minted from it.
  let linked: InvoiceDetail["linked"] = null;
  if (invoice.convertedFromId) {
    const [src] = await db
      .select({ id: billingInvoices.id, invoiceNo: billingInvoices.invoiceNo, docType: billingInvoices.docType })
      .from(billingInvoices)
      .where(eq(billingInvoices.id, invoice.convertedFromId));
    linked = src ?? null;
  } else {
    const [dst] = await db
      .select({ id: billingInvoices.id, invoiceNo: billingInvoices.invoiceNo, docType: billingInvoices.docType })
      .from(billingInvoices)
      .where(eq(billingInvoices.convertedFromId, id));
    linked = dst ?? null;
  }

  return {
    invoice,
    lines,
    shares,
    createdByName: creator[0]?.name ?? null,
    linked,
  };
}

/** Invoices + lines for a Tally bulk export. Ordered so the file is stable. */
export async function getInvoicesForTally(ids: string[]) {
  if (!ids.length) return [];

  const invoices = await db
    .select()
    .from(billingInvoices)
    .where(and(inArray(billingInvoices.id, ids), eq(billingInvoices.docType, "tax")))
    .orderBy(asc(billingInvoices.invoiceDate), asc(billingInvoices.seq));

  if (!invoices.length) return [];

  const lines = await db
    .select()
    .from(billingInvoiceLines)
    .where(inArray(billingInvoiceLines.invoiceId, invoices.map((i) => i.id)))
    .orderBy(asc(billingInvoiceLines.sortOrder));

  const byInvoice = new Map<string, typeof lines>();
  for (const l of lines) {
    const list = byInvoice.get(l.invoiceId) ?? [];
    list.push(l);
    byInvoice.set(l.invoiceId, list);
  }

  return invoices.map((inv) => ({ ...inv, lines: byInvoice.get(inv.id) ?? [] }));
}

/** A customer's full document history, both series, newest first. */
export async function listInvoicesForCustomer(customerId: string, limit = 200) {
  return db
    .select({
      id: billingInvoices.id,
      docType: billingInvoices.docType,
      invoiceNo: billingInvoices.invoiceNo,
      invoiceDate: billingInvoices.invoiceDate,
      total: billingInvoices.total,
      status: billingInvoices.status,
    })
    .from(billingInvoices)
    .where(eq(billingInvoices.customerId, customerId))
    .orderBy(desc(billingInvoices.invoiceDate), desc(billingInvoices.createdAt))
    .limit(limit);
}

/**
 * Month-by-month billed totals for the dashboard chart, over one FY.
 * Grouped in Postgres; returns 12 rows Apr→Mar with zero-fill so the chart has
 * no gaps for months that happened not to be billed.
 */
export async function monthlyBilled(docType: BillingDocType, fy: string) {
  const anchorYear = 2000 + Number(fy.slice(0, 2));
  const { start, end } = fyRange(`${anchorYear}-04-01`);

  const rows = await db
    .select({
      month: sql<string>`to_char(${billingInvoices.invoiceDate}, 'YYYY-MM')`,
      total: sql<string>`coalesce(sum(${billingInvoices.total}), 0)::text`,
      count: sql<number>`count(*)::int`,
    })
    .from(billingInvoices)
    .where(
      and(
        eq(billingInvoices.docType, docType),
        gte(billingInvoices.invoiceDate, start),
        lte(billingInvoices.invoiceDate, end),
        sql`${billingInvoices.status} <> 'cancelled'`,
      ),
    )
    .groupBy(sql`to_char(${billingInvoices.invoiceDate}, 'YYYY-MM')`);

  const found = new Map(rows.map((r) => [r.month, r]));
  const out: { month: string; label: string; total: string; count: number }[] = [];
  const LABELS = ["Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec","Jan","Feb","Mar"];
  for (let i = 0; i < 12; i++) {
    const d = new Date(anchorYear, 3 + i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const hit = found.get(key);
    out.push({ month: key, label: LABELS[i]!, total: hit?.total ?? "0", count: hit?.count ?? 0 });
  }
  return out;
}
