import "server-only";
import { getResend, FROM, clampSubject, companyBcc } from "./resend";

/**
 * Email an invoice PDF to the customer.
 *
 * Mirrors `sendLetterPdfEmail`: same Resend client, same FROM, same company
 * BCC (so every outbound invoice is archived), and the same never-throws
 * contract — a mail failure must not roll back the invoice that was already
 * saved. Returns `{ ok, skipped }` so the caller can log the real reason into
 * `billing_invoice_shares` instead of a generic "failed".
 */

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function shell(title: string, inner: string): string {
  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f6f7f9;padding:28px">
    <div style="max-width:600px;margin:0 auto;background:#fff;border-radius:14px;padding:28px;border:1px solid #e5e7eb">
      <div style="font-size:11px;font-weight:700;letter-spacing:.18em;text-transform:uppercase;color:#9333ea">Altus Corp · Billing</div>
      <h1 style="font-size:20px;margin:8px 0 18px;color:#0a0a0a">${esc(title)}</h1>
      ${inner}
      <hr style="border:none;border-top:1px solid #e5e7eb;margin:22px 0" />
      <p style="font-size:11.5px;color:#8a8a8a;margin:0">This is a system-generated email from the Altus Corp billing desk.</p>
    </div>
  </div>`;
}

export async function sendInvoiceEmail(args: {
  to: string;
  docLabel: string;          // "Tax Invoice" | "Proforma Invoice"
  invoiceNo: string;
  customerName: string;
  entityName: string;
  amount: string;            // pre-formatted, e.g. "₹1,18,000.00"
  invoiceDate: string;       // pre-formatted, e.g. "12 Aug 2026"
  dueDate?: string | null;
  note?: string | null;
  pdf: Buffer;
  filename: string;
}): Promise<{ ok: boolean; skipped?: boolean; error?: string }> {
  try {
    const resend = getResend();
    if (!resend) return { ok: false, skipped: true, error: "Resend is not configured." };

    const due = args.dueDate
      ? `<tr><td style="padding:4px 0;color:#666">Payment due</td><td style="padding:4px 0;text-align:right;font-weight:600">${esc(args.dueDate)}</td></tr>`
      : "";

    const custom = args.note
      ? `<p style="font-size:14px;margin:0 0 14px;white-space:pre-wrap">${esc(args.note)}</p>`
      : "";

    const inner = `
      <p style="font-size:14px;margin:0 0 14px">Dear ${esc(args.customerName)},</p>
      <p style="font-size:14px;margin:0 0 14px">Please find attached <b>${esc(args.docLabel)} ${esc(args.invoiceNo)}</b> from <b>${esc(args.entityName)}</b>.</p>
      ${custom}
      <table style="width:100%;font-size:13.5px;border-collapse:collapse;margin:16px 0;background:#faf5ff;border-radius:10px">
        <tr><td style="padding:10px 12px 4px;color:#666">Invoice no.</td><td style="padding:10px 12px 4px;text-align:right;font-weight:700">${esc(args.invoiceNo)}</td></tr>
        <tr><td style="padding:4px 12px;color:#666">Invoice date</td><td style="padding:4px 12px;text-align:right;font-weight:600">${esc(args.invoiceDate)}</td></tr>
        ${due ? due.replace(/padding:4px 0/g, "padding:4px 12px") : ""}
        <tr><td style="padding:4px 12px 10px;color:#666">Amount payable</td><td style="padding:4px 12px 10px;text-align:right;font-weight:800;font-size:16px;color:#7e22ce">${esc(args.amount)}</td></tr>
      </table>
      <p style="font-size:12.5px;color:#666;margin-top:10px">Do reach out to the billing desk if anything on the invoice needs correcting.</p>`;

    const { error } = await resend.emails.send({
      from: FROM,
      to: args.to,
      subject: clampSubject(`${args.docLabel} ${args.invoiceNo} — ${args.entityName}`),
      html: shell(`${args.docLabel} ${args.invoiceNo}`, inner),
      attachments: [{ filename: args.filename, content: args.pdf }],
      ...companyBcc(),
    });
    if (error) return { ok: false, error: String(error.message ?? error) };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
