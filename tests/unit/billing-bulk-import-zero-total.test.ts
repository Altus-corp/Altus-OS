import { describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";

vi.mock("server-only", () => ({}));

const CUSTOMERS = [
  { id: "11111111-1111-4111-8111-111111111111", name: "Test Customer A", gstin: null, pan: null, stateCode: "27", email: null, phone: null, whatsapp: null, contactName: null },
  { id: "22222222-2222-4222-8222-222222222222", name: "Test Customer B", gstin: null, pan: null, stateCode: "27", email: null, phone: null, whatsapp: null, contactName: null },
];

vi.mock("@/lib/db", () => ({
  db: { select: () => ({ from: () => ({ where: async () => CUSTOMERS }) }) },
}));
vi.mock("@/lib/billing/entities", () => ({
  listBillingEntities: async () => [{ id: "altus-corp", displayName: "Altus Corp", logo: null, isCustom: false }],
}));
vi.mock("@/lib/queries/billing-documents", () => ({
  listBillableProducts: async () => [
    { id: "33333333-3333-4333-8333-333333333333", name: "BSS", code: "BSS", billingCode: "WKS", itemType: "product" },
  ],
  resolveAllSellerSnapshots: async () => ({ "altus-corp": { gstin: "27AAAAA0000A1Z5", stateCode: "27" } }),
}));
vi.mock("@/lib/billing/documents", () => ({
  saveBillingDocument: vi.fn(),
  generateBillingDocument: vi.fn(),
}));

function sheet(rows: Record<string, unknown>[]): Buffer {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Billing Documents");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

const base = {
  "Document Type": "Tax Invoice",
  "Issuing Entity": "Altus Corp",
  "Place of Supply": "27 - Maharashtra",
  "Document Date": "2026-11-06",
  "Product/Service Name": "BSS",
  Quantity: 1,
  "CGST Rate %": 9,
  "SGST Rate %": 9,
  "IGST Rate %": 0,
};

describe("bulk upload — invoice-level checks", () => {
  it("rejects an invoice that totals Rs. 0 before anything is created", async () => {
    const { parseBillingDocumentsWorkbook } = await import("@/lib/billing/bulk-import");
    const preview = await parseBillingDocumentsWorkbook(
      sheet([
        { ...base, "Customer Name": "Test Customer A", "Invoice Number": "1", Rate: 1000 },
        { ...base, "Customer Name": "Test Customer B", "Invoice Number": "2", Rate: 0 },
      ]),
    );
    expect(preview.fatal).toBeUndefined();
    const [good, zero] = preview.rows;
    expect(good?.ok).toBe(true);
    expect(zero?.ok).toBe(false);
    expect(zero?.errors.join(" ")).toMatch(/totals Rs\. 0/);
    expect(preview.validCount).toBe(1);
    expect(preview.groupedDocumentsCount).toBe(1);
    expect(preview.totalAmount).toBe(1000);
  });

  it("holds back the whole invoice when one of its rows has an error", async () => {
    const { parseBillingDocumentsWorkbook } = await import("@/lib/billing/bulk-import");
    const preview = await parseBillingDocumentsWorkbook(
      sheet([
        { ...base, "Customer Name": "Test Customer A", "Invoice Number": "7", Rate: 1000 },
        { ...base, "Customer Name": "Test Customer A", "Invoice Number": "7", Rate: 500, "Product/Service Name": "Not In Master" },
      ]),
    );
    expect(preview.rows.every((r) => !r.ok)).toBe(true);
    expect(preview.rows[0]?.errors.join(" ")).toMatch(/Held back: row 3/);
    expect(preview.groupedDocumentsCount).toBe(0);
  });

  it("keeps creating the other invoices when one fails, and reports both", async () => {
    const docs = await import("@/lib/billing/documents");
    const save = vi.mocked(docs.saveBillingDocument);
    const gen = vi.mocked(docs.generateBillingDocument);
    save.mockReset().mockResolvedValue({ ok: true, id: "44444444-4444-4444-8444-444444444444" });
    gen
      .mockReset()
      .mockResolvedValueOnce({ ok: false, error: "The document total must be greater than zero" } as never)
      .mockResolvedValueOnce({ ok: true, docNo: "10002-26-27" } as never);

    const { parseBillingDocumentsWorkbook, commitBillingDocumentsImport } = await import("@/lib/billing/bulk-import");
    const preview = await parseBillingDocumentsWorkbook(
      sheet([
        { ...base, "Customer Name": "Test Customer A", "Invoice Number": "1", Rate: 1000 },
        { ...base, "Customer Name": "Test Customer B", "Invoice Number": "2", Rate: 2000 },
      ]),
    );
    const result = await commitBillingDocumentsImport(preview.rows, { id: "55555555-5555-4555-8555-555555555555" });
    expect(result.ok).toBe(false);
    expect(result.documentsCreated).toBe(1);
    expect(result.allocatedDocNumbers).toEqual(["10002-26-27"]);
    expect(result.failed).toEqual([{ rows: [2], error: "The document total must be greater than zero (kept as a draft)" }]);
    expect(result.error).toMatch(/1 created \(10002-26-27\)/);
  });
});
