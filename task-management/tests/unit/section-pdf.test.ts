import { describe, expect, it, vi } from "vitest";

// The renderer is `server-only`, which throws on import outside a server
// component. Same shim every other server-module test in this suite uses.
vi.mock("server-only", () => ({}));

import { renderSectionPdf } from "@/lib/reports/section-pdf";
import {
  isSectionReport,
  reportFilename,
  whatsappShareUrl,
  whatsappMessage,
  type SectionReport,
} from "@/lib/reports/section-report";

/**
 * The renderer has no visual test, so these pin the things that would fail
 * silently: a payload that is not a PDF at all, a single page where the rows
 * plainly need several, and a filename or share URL that a device rejects.
 */

const wide: SectionReport = {
  title: "Who is delegating, and how much",
  subtitle: "Targets for this window: 3 goals · 30 tasks · 30 commitments",
  meta: [
    { label: "Date Range", value: "Last 7 Days" },
    { label: "Search", value: "bharambe" },
  ],
  summary: "14 managers",
  columns: [
    { label: "Manager / Member", weight: 3, align: "left" },
    { label: "Self", weight: 1, align: "right" },
    { label: "Delegated Out", weight: 1, align: "right" },
    { label: "Total", weight: 1, align: "right" },
    { label: "Grand Total", weight: 1, align: "right" },
  ],
  rows: Array.from({ length: 90 }, (_, i) => [
    `Person ${i + 1}`,
    `${i} / 30`,
    `${i * 2} / 210`,
    String(i * 3),
    String(i * 4),
  ]),
  depth: Array.from({ length: 90 }, (_, i) => (i % 3 === 0 ? 0 : 1)),
};

const AT = new Date("2026-08-24T09:00:00Z");

describe("renderSectionPdf", () => {
  it("produces a real PDF", async () => {
    const pdf = await renderSectionPdf(wide, AT);
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(2000);
  });

  it("paginates rather than clipping — 90 rows do not fit one sheet", async () => {
    const pdf = await renderSectionPdf(wide, AT);
    const pages = pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? [];
    expect(pages.length).toBeGreaterThan(1);
  });

  it("renders an empty result without throwing", async () => {
    const pdf = await renderSectionPdf({ ...wide, rows: [], depth: [] }, AT);
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });
});

describe("payload guard", () => {
  it("accepts a well-formed report and rejects malformed ones", () => {
    expect(isSectionReport(wide)).toBe(true);
    expect(isSectionReport(null)).toBe(false);
    expect(isSectionReport({ ...wide, title: "" })).toBe(false);
    expect(isSectionReport({ ...wide, columns: [] })).toBe(false);
    // Numbers, not strings — the renderer formats nothing, so a raw number
    // would reach pdfkit and throw mid-document.
    expect(isSectionReport({ ...wide, rows: [[1, 2]] })).toBe(false);
  });
});

describe("filename and share link", () => {
  it("names the file the way the spec asks", () => {
    expect(reportFilename("Delegation Scorecard", AT)).toBe(
      "Altus_Delegation_Scorecard_24Aug2026.pdf",
    );
  });

  it("strips punctuation a filesystem would reject", () => {
    expect(reportFilename("Who is delegating, and how much?", AT)).toBe(
      "Altus_Who_is_delegating_and_how_much_24Aug2026.pdf",
    );
  });

  it("strips the phone to digits — the API rejects '+' and spacing", () => {
    const url = whatsappShareUrl("+91 98200 12345", whatsappMessage("Danyal", "Tasks"));
    expect(url.startsWith("https://api.whatsapp.com/send?phone=919820012345&text=")).toBe(true);
    expect(decodeURIComponent(url.split("&text=")[1]!)).toBe(
      "Hi Danyal, attached is your Tasks report snapshot from Altus Corp Dashboard.",
    );
  });
});
