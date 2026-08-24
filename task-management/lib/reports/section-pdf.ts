import "server-only";
import PDFDocument from "pdfkit";
import { existsSync } from "node:fs";
import path from "node:path";
import type { SectionReport } from "./section-report";

/**
 * ONE RENDERER FOR EVERY DASHBOARD SECTION.
 *
 * pdfkit, not a client-side canvas — the same stack the payslip and the weekly
 * goals report already use, so a reader gets the same paper from every corner
 * of this app. See the header of section-report.ts for why the section sends
 * its rows rather than a screenshot.
 *
 * The renderer knows nothing about goals, tasks or managers. It lays out a
 * title, a filter block, a table and a footer — which is exactly why one
 * function can serve nine sections that share no data shape at all.
 */

const LOGO_PATH = path.join(process.cwd(), "public", "logo.png");
const MARK_PATH = path.join(process.cwd(), "public", "logo-mark.png");

const COLORS = {
  brand: "#E10600",
  brandDeep: "#A80400",
  ink: "#0f172a",
  inkSoft: "#475569",
  inkFaint: "#94a3b8",
  rule: "#e2e8f0",
  zebra: "#f8fafc",
  headBg: "#f1f5f9",
};

type Doc = InstanceType<typeof PDFDocument>;

function fmtStamp(d: Date): string {
  // IST, because every other date on this dashboard is IST and a report that
  // disagrees with the screen about what day it is looks like stale data.
  return d.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
}

/** Column x-offsets and widths, in proportion to each column's weight. */
function layout(report: SectionReport, width: number): { x: number[]; w: number[] } {
  const weights = report.columns.map((c) => c.weight ?? 1);
  const total = weights.reduce((s, n) => s + n, 0) || 1;
  const w = weights.map((n) => (n / total) * width);
  const x: number[] = [];
  let cursor = 0;
  for (const cw of w) {
    x.push(cursor);
    cursor += cw;
  }
  return { x, w };
}

function masthead(doc: Doc, report: SectionReport, left: number, width: number, now: Date): void {
  if (existsSync(MARK_PATH)) {
    try {
      const wm = 300;
      doc.save().opacity(0.04);
      doc.image(MARK_PATH, doc.page.width / 2 - wm / 2, doc.page.height / 2 - wm / 2, {
        width: wm,
      });
      doc.opacity(1).restore();
    } catch {
      /* missing/corrupt asset — the report is still readable without it */
    }
  }

  doc.save().rect(0, 0, doc.page.width, 5).fill(COLORS.brand).restore();
  doc.save().rect(0, 5, doc.page.width, 1.2).fill(COLORS.brandDeep).restore();

  const top = doc.page.margins.top + 2;
  let textX = left;
  if (existsSync(LOGO_PATH)) {
    try {
      doc.image(LOGO_PATH, left, top, { width: 108 });
      textX = left + 108 + 16;
    } catch {
      /* text-only masthead */
    }
  }

  doc
    .font("Helvetica-Bold")
    .fontSize(16)
    .fillColor(COLORS.ink)
    .text(report.title.toUpperCase(), textX, top + 2, {
      characterSpacing: 0.5,
      lineBreak: false,
    });
  if (report.subtitle) {
    doc
      .font("Helvetica")
      .fontSize(9)
      .fillColor(COLORS.inkSoft)
      .text(report.subtitle, textX, doc.y + 2, { width: width - (textX - left), height: 22 });
  }
  doc
    .font("Helvetica")
    .fontSize(8.5)
    .fillColor(COLORS.inkFaint)
    .text(`Generated ${fmtStamp(now)}`, left, top + 4, {
      width,
      align: "right",
      lineBreak: false,
    });

  doc.y = Math.max(doc.y, top + 44) + 10;

  // The filter block — what the reader had applied when they exported. Without
  // it a printed table is a set of numbers with no stated scope, which is worse
  // than no export at all.
  if (report.meta.length > 0) {
    const line = report.meta.map((m) => `${m.label}: ${m.value}`).join("   ·   ");
    doc.font("Helvetica").fontSize(9).fillColor(COLORS.inkSoft).text(line, left, doc.y, { width });
    doc.y += 4;
  }
  if (report.summary) {
    doc
      .font("Helvetica-Bold")
      .fontSize(9)
      .fillColor(COLORS.ink)
      .text(report.summary, left, doc.y + 2, { width });
  }
  doc.y += 8;
  doc.save().moveTo(left, doc.y).lineTo(left + width, doc.y).lineWidth(1).stroke(COLORS.rule).restore();
  doc.y += 8;
}

function tableHead(
  doc: Doc,
  report: SectionReport,
  left: number,
  width: number,
  cols: { x: number[]; w: number[] },
): void {
  const y = doc.y;
  const h = 20;
  doc.save().rect(left, y, width, h).fill(COLORS.headBg).restore();
  doc.font("Helvetica-Bold").fontSize(8).fillColor(COLORS.ink);
  report.columns.forEach((c, i) => {
    doc.text(c.label.toUpperCase(), left + cols.x[i]! + 4, y + 6, {
      width: cols.w[i]! - 8,
      align: c.align ?? (i === 0 ? "left" : "right"),
      lineBreak: false,
      characterSpacing: 0.3,
    });
  });
  doc.y = y + h;
}

/**
 * Assemble the PDF. Resolves with the finished buffer rather than streaming,
 * because both callers need the whole thing in hand: one to attach it to an
 * email, the other to hand it to the browser as a download.
 */
export function renderSectionPdf(report: SectionReport, now: Date = new Date()): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      // Landscape: these are wide tables — eleven columns on the delegation
      // board — and portrait would either clip them or shrink the type past
      // reading size.
      layout: "landscape",
      margins: { top: 36, bottom: 44, left: 36, right: 36 },
      // REQUIRED for the footer pass below: without it pdfkit flushes each page
      // as it is finished and `switchToPage` throws, so "Page 1 of N" — which
      // cannot be known until the body is laid out — would be unwritable.
      bufferPages: true,
      info: { Title: report.title, Author: "Altus Corp Dashboard" },
    });

    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const left = doc.page.margins.left;
    const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const bottom = doc.page.height - doc.page.margins.bottom;
    const cols = layout(report, width);

    masthead(doc, report, left, width, now);
    tableHead(doc, report, left, width, cols);

    if (report.rows.length === 0) {
      doc
        .font("Helvetica-Oblique")
        .fontSize(10)
        .fillColor(COLORS.inkFaint)
        .text("No rows matched the filters in force when this was exported.", left, doc.y + 14, {
          width,
          align: "center",
        });
    }

    report.rows.forEach((row, r) => {
      const depth = report.depth?.[r] ?? 0;
      const rowH = depth > 0 ? 15 : 17;
      // Page break BEFORE drawing, and the header is redrawn on the new page —
      // a continuation sheet of bare numbers under no column labels is not a
      // report, it is a puzzle.
      if (doc.y + rowH > bottom) {
        doc.addPage();
        masthead(doc, report, left, width, now);
        tableHead(doc, report, left, width, cols);
      }
      const y = doc.y;
      if (depth > 0) {
        doc.save().rect(left, y, width, rowH).fill(COLORS.zebra).restore();
      } else if (r % 2 === 1) {
        doc.save().rect(left, y, width, rowH).fill("#fcfdfe").restore();
      }

      row.forEach((cell, i) => {
        if (i >= report.columns.length) return;
        const col = report.columns[i]!;
        const indent = i === 0 ? depth * 12 : 0;
        doc
          .font(depth === 0 && i === 0 ? "Helvetica-Bold" : "Helvetica")
          .fontSize(depth > 0 ? 7.5 : 8.5)
          .fillColor(depth > 0 ? COLORS.inkSoft : COLORS.ink)
          .text(cell, left + cols.x[i]! + 4 + indent, y + (rowH - 9) / 2, {
            width: cols.w[i]! - 8 - indent,
            align: col.align ?? (i === 0 ? "left" : "right"),
            lineBreak: false,
            ellipsis: true,
          });
      });

      doc.y = y + rowH;
      doc
        .save()
        .moveTo(left, doc.y)
        .lineTo(left + width, doc.y)
        .lineWidth(0.4)
        .stroke(COLORS.rule)
        .restore();
    });

    // Footers LAST, over every page: pdfkit only knows the page count once the
    // body is done, so "Page 2 of 5" cannot be written on the way through.
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i += 1) {
      doc.switchToPage(range.start + i);
      const y = doc.page.height - doc.page.margins.bottom + 12;
      doc
        .font("Helvetica")
        .fontSize(7.5)
        .fillColor(COLORS.inkFaint)
        .text(`Altus Corp  ·  Private & Confidential  ·  ${fmtStamp(now)}`, left, y, {
          width,
          align: "left",
          lineBreak: false,
        });
      doc.text(`Page ${i + 1} of ${range.count}`, left, y, {
        width,
        align: "right",
        lineBreak: false,
      });
    }

    doc.end();
  });
}
