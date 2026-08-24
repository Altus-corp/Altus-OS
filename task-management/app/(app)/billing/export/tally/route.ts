import { db } from "@/lib/db";
import { billingInvoiceShares } from "@/db/schema";
import { requireWorkspace } from "@/lib/auth/workspace-access";
import { getInvoicesForTally } from "@/lib/queries/billing-invoices";
import {
  TALLY_CSV_HEADERS,
  buildTallyCsvRows,
  buildTallyXml,
  type TallyInvoice,
} from "@/lib/billing/tally";
import { csvResponse, exportFilename } from "@/lib/exports/csv";

/**
 * GET /billing/export/tally?ids=a,b,c&format=xml|csv
 *
 * Bulk Tally Sales-voucher export for the invoices ticked on the Tax Invoice
 * dashboard. TAX INVOICES ONLY — `getInvoicesForTally` filters proformas out at
 * the query, because a proforma is not a sale and must never reach the books.
 * If the selection was all proformas the response says so rather than handing
 * back a silently empty file.
 *
 * The Tally company name comes from `TALLY_COMPANY_NAME`; it must match the
 * target company in Tally exactly or the import lands in whichever company
 * happens to be open.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const me = await requireWorkspace("billing");
  const url = new URL(req.url);

  const ids = (url.searchParams.get("ids") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!ids.length) {
    return Response.json({ error: "Select at least one invoice to export." }, { status: 400 });
  }
  if (ids.length > 500) {
    return Response.json({ error: "Export up to 500 invoices at a time." }, { status: 422 });
  }

  const format = url.searchParams.get("format") === "csv" ? "csv" : "xml";
  const rows = await getInvoicesForTally(ids);

  if (!rows.length) {
    return Response.json(
      { error: "Nothing to export — Tally takes tax invoices only, and none of the selected rows are tax invoices." },
      { status: 422 },
    );
  }

  const invoices: TallyInvoice[] = rows.map((r) => ({
    invoiceNo: r.invoiceNo,
    invoiceDate: r.invoiceDate,
    customerName: r.customerName,
    customerGstin: r.customerGstin,
    customerState: r.customerState,
    customerStateCode: r.customerStateCode,
    taxMode: r.taxMode,
    subtotal: r.subtotal,
    cgstAmount: r.cgstAmount,
    sgstAmount: r.sgstAmount,
    igstAmount: r.igstAmount,
    roundOff: r.roundOff,
    total: r.total,
    lines: r.lines.map((l) => ({
      description: l.description,
      sacCode: l.sacCode,
      quantity: l.quantity,
      rate: l.rate,
      amount: l.amount,
    })),
  }));

  // Best-effort audit: one row per invoice actually exported.
  await db
    .insert(billingInvoiceShares)
    .values(
      rows.map((r) => ({
        invoiceId: r.id,
        channel: "tally" as const,
        target: format.toUpperCase(),
        ok: true,
        sentById: me.id,
      })),
    )
    .catch(() => {});

  if (format === "csv") {
    return csvResponse({
      filename: exportFilename("tally-sales"),
      headers: [...TALLY_CSV_HEADERS],
      rows: buildTallyCsvRows(invoices),
    });
  }

  const company = process.env.TALLY_COMPANY_NAME || "Altus Corp";
  const xml = buildTallyXml(invoices, company);
  return new Response(xml, {
    status: 200,
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "content-disposition": `attachment; filename="${exportFilename("tally-sales").replace(/\.csv$/, "")}.xml"`,
      "cache-control": "no-store",
    },
  });
}
