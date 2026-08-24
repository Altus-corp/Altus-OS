import "server-only";
import PDFDocument from "pdfkit";
import { existsSync } from "node:fs";
import path from "node:path";
import { formatInvoiceDate } from "./fy";
import { amountInWords, numericToPaise, toRupees } from "./totals";
import type { BillingInvoice, BillingInvoiceLine } from "@/db/schema";

/**
 * A4 invoice PDF — the printed Proforma / Tax Invoice.
 *
 * Same stack and branding as the payslip (`app/(app)/salary/payslip/[runId]`)
 * and the weekly-goals report: pdfkit, embedded Altus logo, faint centred
 * watermark, full-page border. Purely a renderer — it takes an already-loaded
 * invoice + lines and returns the Buffer. Every value it prints comes from the
 * invoice's OWN snapshot columns, never from a join, so reprinting a
 * two-year-old invoice reproduces it exactly as it was sent.
 */

const COLORS = {
  ink: "#0A0A0A",
  inkMuted: "#525252",
  inkSoft: "#737373",
  inkFaint: "#A3A3A3",
  hairline: "#E5E5E5",
  hairlineStrong: "#D4D4D4",
  brand: "#7E22CE",       // Billing purple — the module's identity
  brandDeep: "#581C87",
  brandTint: "#F6EEFE",
  zebra: "#FAFAFA",
} as const;

const LOGO_PATH = path.join(process.cwd(), "public", "logo.png");
const MARK_PATH = path.join(process.cwd(), "public", "logo-mark.png");

const M = 40;                 // page margin
const PAGE_W = 595.28;        // A4 portrait
const PAGE_H = 841.89;
const CONTENT_W = PAGE_W - M * 2;

const money = (v: string | number | null | undefined): string =>
  toRupees(numericToPaise(v)).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const qty = (v: string | number | null | undefined): string => {
  const n = toRupees(numericToPaise(v));
  // 1 not "1.000", but 1.5 stays 1.5 — quantities are often whole.
  return Number.isInteger(n) ? String(n) : String(n);
};

export interface InvoicePdfInput {
  invoice: BillingInvoice;
  lines: BillingInvoiceLine[];
}

export function renderInvoicePdf({ invoice, lines }: InvoicePdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: M, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    try {
      draw(doc, invoice, lines);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

function draw(doc: PDFKit.PDFDocument, inv: BillingInvoice, lines: BillingInvoiceLine[]): void {
  const isTax = inv.docType === "tax";
  const title = isTax ? "TAX INVOICE" : "PROFORMA INVOICE";

  watermark(doc);

  /* ── Header: logo · entity block · document title ─────────────────────── */
  let y = M;

  if (existsSync(LOGO_PATH)) {
    doc.image(LOGO_PATH, M, y, { height: 40 });
  }

  // Document title, right-aligned, on a brand pill.
  const pillW = 168;
  const pillX = PAGE_W - M - pillW;
  doc.roundedRect(pillX, y + 2, pillW, 26, 13).fill(COLORS.brand);
  doc
    .fillColor("#FFFFFF")
    .font("Helvetica-Bold")
    .fontSize(12)
    .text(title, pillX, y + 10, { width: pillW, align: "center" });

  // A proforma is NOT a tax document. Saying so on the page is a compliance
  // requirement, not decoration — without it a proforma can be mistaken for a
  // claimable tax invoice.
  if (!isTax) {
    doc
      .fillColor(COLORS.inkSoft)
      .font("Helvetica-Oblique")
      .fontSize(7)
      .text("Not a tax invoice — no input credit", pillX, y + 31, {
        width: pillW,
        align: "center",
      });
  }

  y += 52;

  doc
    .fillColor(COLORS.ink)
    .font("Helvetica-Bold")
    .fontSize(15)
    .text(inv.entityName ?? "Altus Corp", M, y);
  y = doc.y + 2;

  const entityBits = [
    inv.entityAddress,
    inv.entityGstin ? `GSTIN: ${inv.entityGstin}` : null,
    inv.entityPan ? `PAN: ${inv.entityPan}` : null,
  ].filter(Boolean) as string[];

  doc.font("Helvetica").fontSize(8.5).fillColor(COLORS.inkMuted);
  for (const bit of entityBits) {
    doc.text(bit, M, y, { width: CONTENT_W * 0.6 });
    y = doc.y;
  }

  y += 10;
  rule(doc, y);
  y += 12;

  /* ── Bill-to (left) · invoice meta (right) ───────────────────────────── */
  const colW = (CONTENT_W - 24) / 2;
  const rightX = M + colW + 24;
  const blockTop = y;

  doc.font("Helvetica-Bold").fontSize(8).fillColor(COLORS.brand).text("BILL TO", M, y);
  y = doc.y + 3;
  doc.font("Helvetica-Bold").fontSize(11).fillColor(COLORS.ink).text(inv.customerName, M, y, { width: colW });
  y = doc.y + 1;

  doc.font("Helvetica").fontSize(8.5).fillColor(COLORS.inkMuted);
  const custBits = [
    inv.kindAttn ? `Kind Attn.: ${inv.kindAttn}` : null,
    inv.billingAddress,
    inv.contactNo ? `Contact: ${inv.contactNo}` : null,
    inv.customerGstin ? `GSTIN: ${inv.customerGstin}` : null,
    inv.customerState ? `Place of supply: ${inv.customerState}${inv.customerStateCode ? ` (${inv.customerStateCode})` : ""}` : null,
  ].filter(Boolean) as string[];
  for (const bit of custBits) {
    doc.text(bit, M, y, { width: colW });
    y = doc.y + 1;
  }
  const leftBottom = y;

  // Right: the meta table.
  let ry = blockTop;
  const metaRows: [string, string][] = [
    [isTax ? "Invoice no." : "Proforma no.", inv.invoiceNo],
    ["Date", formatInvoiceDate(inv.invoiceDate)],
  ];
  if (inv.dueDate) metaRows.push(["Payment due", formatInvoiceDate(inv.dueDate)]);
  metaRows.push(["Financial year", inv.fy]);

  doc.roundedRect(rightX, ry, colW, metaRows.length * 16 + 12, 8).fill(COLORS.brandTint);
  ry += 8;
  for (const [label, value] of metaRows) {
    doc.font("Helvetica").fontSize(8.5).fillColor(COLORS.inkMuted).text(label, rightX + 10, ry, { width: colW * 0.5 });
    doc
      .font("Helvetica-Bold")
      .fontSize(9)
      .fillColor(COLORS.ink)
      .text(value, rightX + colW * 0.5, ry, { width: colW * 0.5 - 10, align: "right" });
    ry += 16;
  }

  y = Math.max(leftBottom, ry) + 16;

  /* ── Line items ──────────────────────────────────────────────────────── */
  // Columns: #, Description, SAC, Qty, Rate, Amount
  const cols = [
    { key: "n", w: 22, align: "left" as const },
    { key: "desc", w: CONTENT_W - 22 - 56 - 44 - 74 - 82, align: "left" as const },
    { key: "sac", w: 56, align: "left" as const },
    { key: "qty", w: 44, align: "right" as const },
    { key: "rate", w: 74, align: "right" as const },
    { key: "amt", w: 82, align: "right" as const },
  ];
  const xAt = (i: number) => M + cols.slice(0, i).reduce((s, c) => s + c.w, 0);

  // Header band
  doc.rect(M, y, CONTENT_W, 20).fill(COLORS.brand);
  doc.font("Helvetica-Bold").fontSize(8).fillColor("#FFFFFF");
  const heads = ["#", "Description of service", "SAC", "Qty", "Rate", "Amount"];
  heads.forEach((h, i) => {
    doc.text(h, xAt(i) + 6, y + 6.5, { width: cols[i]!.w - 12, align: cols[i]!.align });
  });
  y += 20;

  doc.font("Helvetica").fontSize(8.5);
  lines.forEach((line, i) => {
    // Measure first so a long description never overruns the footer.
    const descH = doc.heightOfString(line.description, { width: cols[1]!.w - 12 });
    const rowH = Math.max(20, descH + 10);

    if (y + rowH > PAGE_H - 300) {
      doc.addPage();
      watermark(doc);
      y = M;
    }

    if (i % 2 === 1) doc.rect(M, y, CONTENT_W, rowH).fill(COLORS.zebra);

    doc.fillColor(COLORS.inkMuted).text(String(i + 1), xAt(0) + 6, y + 5, { width: cols[0]!.w - 12 });
    doc.fillColor(COLORS.ink).text(line.description, xAt(1) + 6, y + 5, { width: cols[1]!.w - 12 });
    doc.fillColor(COLORS.inkMuted).text(line.sacCode ?? "—", xAt(2) + 6, y + 5, { width: cols[2]!.w - 12 });
    doc.text(qty(line.quantity), xAt(3) + 6, y + 5, { width: cols[3]!.w - 12, align: "right" });
    doc.text(money(line.rate), xAt(4) + 6, y + 5, { width: cols[4]!.w - 12, align: "right" });
    doc
      .font("Helvetica-Bold")
      .fillColor(COLORS.ink)
      .text(money(line.amount), xAt(5) + 6, y + 5, { width: cols[5]!.w - 12, align: "right" })
      .font("Helvetica");

    y += rowH;
    rule(doc, y, COLORS.hairline);
  });

  /* ── Totals ──────────────────────────────────────────────────────────── */
  y += 10;
  const totalsW = 236;
  const totalsX = PAGE_W - M - totalsW;

  const totalRows: [string, string][] = [["Taxable value", money(inv.subtotal)]];
  if (inv.taxMode === "cgst_sgst") {
    totalRows.push([`CGST @ ${Number(inv.cgstRate)}%`, money(inv.cgstAmount)]);
    totalRows.push([`SGST @ ${Number(inv.sgstRate)}%`, money(inv.sgstAmount)]);
  } else if (inv.taxMode === "igst") {
    totalRows.push([`IGST @ ${Number(inv.igstRate)}%`, money(inv.igstAmount)]);
  } else {
    totalRows.push(["GST", "Exempt / Nil"]);
  }
  if (numericToPaise(inv.roundOff) !== 0) totalRows.push(["Round off", money(inv.roundOff)]);

  doc.fontSize(9);
  for (const [label, value] of totalRows) {
    doc.font("Helvetica").fillColor(COLORS.inkMuted).text(label, totalsX, y, { width: totalsW * 0.55 });
    doc
      .font("Helvetica-Bold")
      .fillColor(COLORS.ink)
      .text(value, totalsX + totalsW * 0.55, y, { width: totalsW * 0.45, align: "right" });
    y += 15;
  }

  doc.roundedRect(totalsX, y + 2, totalsW, 28, 7).fill(COLORS.brand);
  doc.font("Helvetica-Bold").fontSize(10).fillColor("#FFFFFF").text("TOTAL", totalsX + 12, y + 11);
  doc
    .fontSize(12)
    .text(`INR ${money(inv.total)}`, totalsX + totalsW * 0.4, y + 9, {
      width: totalsW * 0.6 - 12,
      align: "right",
    });
  y += 40;

  // Amount in words spans the full width under the totals.
  doc
    .font("Helvetica")
    .fontSize(8.5)
    .fillColor(COLORS.inkMuted)
    .text("Amount in words: ", M, y, { continued: true })
    .font("Helvetica-Bold")
    .fillColor(COLORS.ink)
    .text(inv.amountInWords ?? amountInWords(numericToPaise(inv.total)), { width: CONTENT_W });
  y = doc.y + 12;

  if (inv.notes) {
    doc.font("Helvetica-Bold").fontSize(8).fillColor(COLORS.brand).text("NOTES", M, y);
    y = doc.y + 2;
    doc.font("Helvetica").fontSize(8.5).fillColor(COLORS.inkMuted).text(inv.notes, M, y, { width: CONTENT_W });
    y = doc.y + 10;
  }

  drawFooter(doc, inv);
}

/**
 * The legally-required footer: bank details, PAN, interest terms, TDS note and
 * the signature block. Pinned to the BOTTOM of the last page rather than
 * flowing after the totals, so it lands in the same place on every invoice.
 */
function drawFooter(doc: PDFKit.PDFDocument, inv: BillingInvoice): void {
  const footTop = PAGE_H - M - 190;
  let y = footTop;

  rule(doc, y, COLORS.hairlineStrong);
  y += 12;

  const colW = (CONTENT_W - 20) / 2;

  // Left: bank details + PAN.
  doc.font("Helvetica-Bold").fontSize(8).fillColor(COLORS.brand).text("BANK DETAILS", M, y);
  let ly = doc.y + 3;
  doc.font("Helvetica").fontSize(8.5).fillColor(COLORS.inkMuted);
  const bank: [string, string | null][] = [
    ["Bank", inv.bankName],
    ["A/C No.", inv.bankAccountNo],
    ["IFSC", inv.bankIfsc],
    ["Branch", inv.bankBranch],
    ["PAN", inv.entityPan],
  ];
  for (const [label, value] of bank) {
    if (!value) continue;
    doc.font("Helvetica").fillColor(COLORS.inkSoft).text(`${label}: `, M, ly, { continued: true });
    doc.font("Helvetica-Bold").fillColor(COLORS.ink).text(value);
    ly = doc.y + 1;
  }

  // Right: signature block.
  const sigX = M + colW + 20;
  doc
    .font("Helvetica-Bold")
    .fontSize(8.5)
    .fillColor(COLORS.ink)
    .text(inv.signatureLabel ?? `For ${inv.entityName ?? "Altus Corp"}`, sigX, y + 4, {
      width: colW,
      align: "right",
    });

  // The box the authorised signatory signs in.
  const boxY = y + 24;
  doc
    .roundedRect(sigX + colW - 168, boxY, 168, 56, 6)
    .lineWidth(0.8)
    .strokeColor(COLORS.hairlineStrong)
    .stroke();
  doc
    .font("Helvetica")
    .fontSize(7.5)
    .fillColor(COLORS.inkFaint)
    .text("Authorised Signatory", sigX + colW - 168, boxY + 42, { width: 168, align: "center" });

  // Terms band across the bottom.
  let ty = Math.max(ly, boxY + 62) + 8;
  doc.font("Helvetica").fontSize(7.5).fillColor(COLORS.inkSoft);
  const terms = [inv.interestTerms, inv.tdsNote].filter(Boolean) as string[];
  for (const t of terms) {
    doc.text(`• ${t}`, M, ty, { width: CONTENT_W });
    ty = doc.y + 2;
  }

  doc
    .fontSize(7)
    .fillColor(COLORS.inkFaint)
    .text(
      "This is a computer-generated document from the Altus Corp billing system.",
      M,
      PAGE_H - M - 14,
      { width: CONTENT_W, align: "center" },
    );

  // Full-page border, drawn last so nothing paints over it.
  doc
    .rect(M - 12, M - 12, PAGE_W - (M - 12) * 2, PAGE_H - (M - 12) * 2)
    .lineWidth(0.8)
    .strokeColor(COLORS.hairlineStrong)
    .stroke();
}

function rule(doc: PDFKit.PDFDocument, y: number, color: string = COLORS.hairlineStrong): void {
  doc.moveTo(M, y).lineTo(PAGE_W - M, y).lineWidth(0.7).strokeColor(color).stroke();
}

/** Faint centred Altus mark behind the content. Guarded — a missing asset must
 *  never break an invoice. */
function watermark(doc: PDFKit.PDFDocument): void {
  if (!existsSync(MARK_PATH)) return;
  const size = 320;
  doc.save().opacity(0.04).image(MARK_PATH, (PAGE_W - size) / 2, (PAGE_H - size) / 2, { width: size }).restore();
}
