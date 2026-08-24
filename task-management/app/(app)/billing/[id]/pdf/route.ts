import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { billingInvoiceLines, billingInvoiceShares, billingInvoices } from "@/db/schema";
import { requireWorkspace } from "@/lib/auth/workspace-access";
import { renderInvoicePdf } from "@/lib/billing/pdf";

/**
 * GET /billing/[id]/pdf  → the invoice as a PDF.
 *
 * `?download=1` forces a file save; without it the browser previews inline,
 * which is what the "Preview" action on the detail page wants.
 *
 * Every fetch is appended to `billing_invoice_shares` so the document's history
 * shows who pulled a copy and when — the same audit trail as an email send.
 * The log write is best-effort: a logging failure must never deny the PDF.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const me = await requireWorkspace("billing");
  const { id } = await ctx.params;

  const [invoice] = await db.select().from(billingInvoices).where(eq(billingInvoices.id, id));
  if (!invoice) return new Response("Invoice not found", { status: 404 });

  const lines = await db
    .select()
    .from(billingInvoiceLines)
    .where(eq(billingInvoiceLines.invoiceId, id))
    .orderBy(billingInvoiceLines.sortOrder);

  const pdf = await renderInvoicePdf({ invoice, lines });

  await db
    .insert(billingInvoiceShares)
    .values({ invoiceId: id, channel: "pdf", target: null, ok: true, sentById: me.id })
    .catch(() => {});

  const label = invoice.docType === "tax" ? "Tax-Invoice" : "Proforma-Invoice";
  const filename = `${label}-${invoice.invoiceNo.replace(/\//g, "-")}.pdf`;
  const download = new URL(req.url).searchParams.get("download") === "1";

  return new Response(new Uint8Array(pdf), {
    status: 200,
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`,
      "cache-control": "no-store",
    },
  });
}
