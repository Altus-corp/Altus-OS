import { describe, it, expect } from "vitest";
import { buildInvoiceViewModel } from "@/lib/billing/view-model";

/**
 * The "<noun> Description" caption: Product when every line is a product,
 * Service when every line is a service, "Product / Service" when mixed. A
 * line is a service when it has no product, or its product is Type = Service
 * in Admin › Products. Synthetic data only.
 */

const doc = {
  docType: "tax_invoice",
  docNo: "1/26-27",
  docDate: "2026-11-01",
  dueDate: null,
  status: "draft",
  sellerSnapshot: { entityId: "altus-corp", legalName: "Test Seller", pan: null, gstin: null },
  customerSnapshot: { name: "Test Customer" },
  gstMode: "none",
  cgstAmount: "0",
  sgstAmount: "0",
  igstAmount: "0",
  amountInWords: "Rupees One Hundred Only",
  sacCode: null,
  paymentTermsLabel: null,
} as never;

function line(productId: string | null) {
  return {
    name: "Test Item",
    description: null,
    code: null,
    sacCode: null,
    quantity: 1,
    unit: null,
    rate: "100.00",
    amount: "100.00",
    discountAmount: "0",
    gstRate: "0",
    productId,
  } as never;
}

const SERVICE_ID = "00000000-0000-4000-8000-000000000001";
const PRODUCT_ID = "00000000-0000-4000-8000-000000000002";
const services = new Set([SERVICE_ID]);

describe("description caption noun", () => {
  it("is Product when every line is a product", () => {
    expect(buildInvoiceViewModel(doc, [line(PRODUCT_ID)], services).descriptionNoun).toBe("Product");
  });

  it("is Service for a product marked Type = Service", () => {
    expect(buildInvoiceViewModel(doc, [line(SERVICE_ID)], services).descriptionNoun).toBe("Service");
  });

  it("is Service for a typed-in line with no product", () => {
    expect(buildInvoiceViewModel(doc, [line(null)], services).descriptionNoun).toBe("Service");
  });

  it("is Product / Service when both are on the document", () => {
    expect(
      buildInvoiceViewModel(doc, [line(PRODUCT_ID), line(SERVICE_ID)], services).descriptionNoun,
    ).toBe("Product / Service");
  });
});
