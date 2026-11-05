import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: {} }));
import { computeTds, computeTotals, TDS_RATES } from "@/lib/billing/tax";
import { billingCodeFor, BILLING_CODES, DEFAULT_BILLING_CODE } from "@/lib/billing/billing-codes";
import {
  BILLING_DOCUMENT_TEMPLATE_HEADERS,
  BILLING_TAX_OPTIONS,
  taxFlags,
} from "@/lib/billing/bulk-import-types";

describe("computeTds (0273)", () => {
  it("is charged on the taxable value, not the GST-inclusive total", () => {
    const totals = computeTotals([{ quantity: 1, rate: 10000, discountPct: null, gstRate: 18 }], "cgst_sgst");
    expect(totals.taxableValue).toBe(10000);
    expect(totals.total).toBe(11800);
    const tds = computeTds(totals, 10);
    expect(tds.tdsAmount).toBe(1000);
    expect(tds.netReceivable).toBe(10800);
  });

  it("is zero when no rate is chosen", () => {
    const tds = computeTds({ taxableValue: 5000, total: 5900 }, "0");
    expect(tds).toEqual({ tdsRate: 0, tdsAmount: 0, netReceivable: 5900 });
    expect(computeTds({ taxableValue: 5000, total: 5900 }, null).tdsAmount).toBe(0);
  });

  it("rounds to paise", () => {
    expect(computeTds({ taxableValue: 333.33, total: 393.33 }, 2).tdsAmount).toBe(6.67);
  });

  it("offers exactly 0, 1, 2, 5 and 10%", () => {
    expect([...TDS_RATES]).toEqual([0, 1, 2, 5, 10]);
  });
});

describe("billingCodeFor (0273)", () => {
  it("uses the product's billing code", () => {
    expect(billingCodeFor("WKS")).toBe("WKS");
    expect(billingCodeFor(" rent ")).toBe("RENT");
  });

  it("falls back to MISC for a product with no code or a free-text line", () => {
    expect(billingCodeFor(null)).toBe(DEFAULT_BILLING_CODE);
    expect(billingCodeFor(undefined)).toBe("MISC");
    expect(billingCodeFor("  ")).toBe("MISC");
  });

  it("knows the agreed codes", () => {
    expect([...BILLING_CODES]).toEqual(["WKS", "OS", "RENT", "COM", "RET", "BLL", "MISC"]);
  });
});

describe("bulk-upload Tax column (0273)", () => {
  it("maps each option to the form's tax switches", () => {
    expect(taxFlags("GST applicable")).toEqual({ gstApplicable: true, isReverseCharge: false, isExempt: false });
    expect(taxFlags("Reverse charge")).toEqual({ gstApplicable: true, isReverseCharge: true, isExempt: false });
    expect(taxFlags("Exempt / zero-rated")).toEqual({ gstApplicable: true, isReverseCharge: false, isExempt: true });
    expect(taxFlags("No GST")).toEqual({ gstApplicable: false, isReverseCharge: false, isExempt: false });
    expect(BILLING_TAX_OPTIONS).toHaveLength(4);
  });
});

describe("bulk-upload template columns (0273)", () => {
  it("carries the form's new fields", () => {
    for (const h of [
      "Contact No",
      "Customer PAN",
      "Code",
      "TDS %",
      "Tax",
      "Notes",
      "Invoice Number",
      "CGST Rate %",
      "SGST Rate %",
      "IGST Rate %",
    ]) {
      expect(BILLING_DOCUMENT_TEMPLATE_HEADERS).toContain(h);
    }
  });

  it("has unique headers", () => {
    expect(new Set(BILLING_DOCUMENT_TEMPLATE_HEADERS).size).toBe(BILLING_DOCUMENT_TEMPLATE_HEADERS.length);
  });
});

describe("panFromGstin", () => {
  it("reads the PAN out of a complete GSTIN", async () => {
    const { panFromGstin } = await import("@/lib/billing/states");
    expect(panFromGstin("27ABCDE1234F1Z5")).toBe("ABCDE1234F");
    expect(panFromGstin(" 27abcde1234f1z5 ")).toBe("ABCDE1234F");
  });

  it("returns null while the GSTIN is incomplete or malformed", async () => {
    const { panFromGstin } = await import("@/lib/billing/states");
    expect(panFromGstin("27ABCDE12")).toBeNull();
    expect(panFromGstin("")).toBeNull();
    expect(panFromGstin(null)).toBeNull();
    expect(panFromGstin("2712345ABCDE1Z5")).toBeNull();
  });
});

describe("checkGstSplit (bulk upload)", () => {
  it("accepts a correct split and returns the GST rate", async () => {
    const { checkGstSplit } = await import("@/lib/billing/tax");
    expect(checkGstSplit("cgst_sgst", 9, 9, 0)).toEqual({ gstRate: 18, error: null });
    expect(checkGstSplit("cgst_sgst", 2.5, 2.5, 0)).toEqual({ gstRate: 5, error: null });
    expect(checkGstSplit("igst", 0, 0, 18)).toEqual({ gstRate: 18, error: null });
    expect(checkGstSplit("none", 0, 0, 0)).toEqual({ gstRate: 0, error: null });
    expect(checkGstSplit("igst", 0, 0, 0)).toEqual({ gstRate: 0, error: null });
  });

  it("rejects a split that does not match the place of supply", async () => {
    const { checkGstSplit } = await import("@/lib/billing/tax");
    expect(checkGstSplit("cgst_sgst", 0, 0, 18).error).toMatch(/CGST \+ SGST/);
    expect(checkGstSplit("igst", 9, 9, 0).error).toMatch(/IGST only/);
    expect(checkGstSplit("cgst_sgst", 9, 6, 0).error).toMatch(/must be equal/);
    expect(checkGstSplit("cgst_sgst", 7, 7, 0).error).toMatch(/not a GST rate/);
    expect(checkGstSplit("igst", 0, 0, 17).error).toMatch(/not a GST rate/);
    expect(checkGstSplit("none", 9, 9, 0).error).toMatch(/must all be 0/);
    expect(checkGstSplit("exempt", 0, 0, 18).error).toMatch(/Exempt/);
  });
});

describe("billing profile legal name and logo reference", () => {
  it("titles a built-in entity by the legal name entered on its profile", async () => {
    const { billingEntitiesFrom } = await import("@/lib/billing/entities");
    const list = billingEntitiesFrom([{ entityId: "gainmakers", legalName: "Test Legal Name HUF" }]);
    expect(list.find((e) => e.id === "gainmakers")?.displayName).toBe("Test Legal Name HUF");
    // No legal name → the registry name stays.
    expect(list.find((e) => e.id === "unleashed")?.displayName).toBe("Unleashed");
  });

  it("only accepts uploaded logos from the billing-profiles folder", async () => {
    const { storedLogoPath, isStoredLogoRef } = await import("@/lib/billing/logo-ref");
    expect(storedLogoPath("storage:billing-profiles/ijv/logo/abc.png")).toBe("billing-profiles/ijv/logo/abc.png");
    expect(storedLogoPath("storage:hr/secret.pdf")).toBeNull();
    expect(storedLogoPath("storage:billing-profiles/../hr/secret.pdf")).toBeNull();
    expect(isStoredLogoRef("/logos/altus-corp.png")).toBe(false);
    expect(isStoredLogoRef(null)).toBe(false);
  });
});
