import "server-only";
import PDFDocument from "pdfkit";
import type { EmployeeScorecard } from "@/lib/queries/employee-scorecard";

/**
 * One employee's open-work report as a PDF, built the same way the Vasa balance
 * chart is (lib/accounts/vasa-pdf): a pdfkit document streamed into a Buffer so
 * the caller can attach it to mail or serve it as a download without ever
 * writing a temp file.
 *
 * PORTRAIT here, unlike the Vasa chart's landscape: this is a LIST, and a
 * narrow column of many rows reads better tall than wide.
 */

const MARGIN = 44;
const PAGE_W = 595.28; // A4 portrait
const PAGE_H = 841.89;

const RED = "#e10600";
const INK = "#0f172a";
const MUTED = "#64748b";
const LINE = "#e2e8f0";

function fmtGeneratedAt(d: Date): string {
  return d.toLocaleString("en-IN", {
    day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata",
  });
}

/** "6d overdue" / "Due today" / the date. Same vocabulary as the dashboard. */
function slaLabel(t: EmployeeScorecard["tasks"][number]): string {
  if (t.overdueDays === null) return t.dueLabel;
  if (t.overdueDays > 0) return `${t.overdueDays}d overdue`;
  if (t.overdueDays === 0) return "Due today";
  return t.dueLabel;
}

export async function renderScorecardPdf(card: EmployeeScorecard): Promise<Buffer> {
  const doc = new PDFDocument({
    size: "A4",
    margin: MARGIN,
    info: {
      Title: `Open work — ${card.employeeName}`,
      Author: "Altus Corp Dashboard",
      Subject: "Pending and overdue task report",
    },
  });

  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
  });

  const left = MARGIN;
  const width = PAGE_W - MARGIN * 2;

  // ── Masthead ───────────────────────────────────────────────────────────
  doc.fillColor(RED).fontSize(9).font("Helvetica-Bold")
    .text("ALTUS CORP · WMS", left, MARGIN, { characterSpacing: 1.2 });
  doc.fillColor(INK).fontSize(20).font("Helvetica-Bold")
    .text(card.employeeName, left, doc.y + 4);
  doc.fillColor(MUTED).fontSize(9.5).font("Helvetica")
    .text(
      [card.department, card.employeeEmail].filter(Boolean).join("  ·  ") ||
        "Open work report",
      left,
      doc.y + 2,
    );
  doc.fillColor(MUTED).fontSize(8.5)
    .text(`Generated ${fmtGeneratedAt(card.generatedAt)} IST`, left, doc.y + 2);

  // ── Summary band ───────────────────────────────────────────────────────
  const bandY = doc.y + 14;
  doc.roundedRect(left, bandY, width, 46, 6).fillColor("#f8fafc").fill();

  const stats: [string, number][] = [
    ["Pending", card.pendingCount],
    ["Overdue", card.overdueCount],
    ["Due today", card.dueTodayCount],
    ["Critical", card.criticalCount],
  ];
  const colW = width / stats.length;
  stats.forEach(([label, value], i) => {
    const x = left + i * colW;
    doc.fillColor(label === "Overdue" && value > 0 ? RED : INK)
      .fontSize(17).font("Helvetica-Bold")
      .text(String(value), x + 12, bandY + 8, { width: colW - 24 });
    doc.fillColor(MUTED).fontSize(8).font("Helvetica")
      .text(label.toUpperCase(), x + 12, bandY + 29, {
        width: colW - 24, characterSpacing: 0.8,
      });
  });

  // ── Table ──────────────────────────────────────────────────────────────
  // Column geometry: the description takes everything the fixed columns do
  // not, because it is the only field whose length varies.
  const COL_NO = 34;
  const COL_PRIO = 68;
  const COL_SLA = 84;
  const COL_DESC = width - COL_NO - COL_PRIO - COL_SLA;

  let y = bandY + 64;

  const header = () => {
    doc.fillColor(MUTED).fontSize(7.5).font("Helvetica-Bold");
    doc.text("#", left, y, { width: COL_NO });
    doc.text("TASK", left + COL_NO, y, { width: COL_DESC });
    doc.text("PRIORITY", left + COL_NO + COL_DESC, y, { width: COL_PRIO });
    doc.text("DUE", left + COL_NO + COL_DESC + COL_PRIO, y, { width: COL_SLA });
    y += 12;
    doc.moveTo(left, y).lineTo(left + width, y).strokeColor(LINE).lineWidth(0.8).stroke();
    y += 8;
  };
  header();

  if (card.tasks.length === 0) {
    doc.fillColor(MUTED).fontSize(10).font("Helvetica")
      .text("No pending tasks. Nothing outstanding.", left, y + 6, { width });
  }

  for (const t of card.tasks) {
    // Measure first: a two-line description must not be split across a page
    // break, so the row is placed only if it fits whole.
    doc.fontSize(9).font("Helvetica");
    const descH = doc.heightOfString(t.description, { width: COL_DESC - 10 });
    const rowH = Math.max(descH, 11) + 10;

    if (y + rowH > PAGE_H - MARGIN) {
      doc.addPage();
      y = MARGIN;
      header();
    }

    doc.fillColor(MUTED).fontSize(8).font("Helvetica")
      .text(t.taskNo != null ? `#${t.taskNo}` : "—", left, y + 1, { width: COL_NO });

    doc.fillColor(INK).fontSize(9).font("Helvetica-Bold")
      .text(t.description, left + COL_NO, y, { width: COL_DESC - 10 });

    doc.fillColor(t.priority === "Critical" ? RED : MUTED).fontSize(8).font("Helvetica")
      .text(t.priority, left + COL_NO + COL_DESC, y + 1, { width: COL_PRIO });

    const late = (t.overdueDays ?? 0) > 0;
    doc.fillColor(late ? RED : MUTED).fontSize(8).font(late ? "Helvetica-Bold" : "Helvetica")
      .text(slaLabel(t), left + COL_NO + COL_DESC + COL_PRIO, y + 1, { width: COL_SLA });

    y += rowH;
    doc.moveTo(left, y - 4).lineTo(left + width, y - 4)
      .strokeColor(LINE).lineWidth(0.5).stroke();
  }

  doc.end();
  return done;
}
