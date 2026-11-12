/**
 * BILLING BULK UPLOAD — the template's columns and the preview shapes.
 *
 * Client-safe (no server imports): the upload modal renders the preview.
 *
 * The columns mirror the New Billing form field for field (0273). Columns marked
 * AUTO are formulas in the template, locked so they cannot be typed over, and
 * are IGNORED on upload — the server recomputes them (address from the
 * customer, code from the product master, amounts from quantity × rate).
 */
export const BILLING_DOCUMENT_TEMPLATE_HEADERS = [
  "Document Type", //            A  dropdown
  "Issuing Entity", //           B  dropdown (Billing Profiles)
  "Customer Name", //            C  dropdown (Customer Master)
  "Kind Attention", //           D
  "Place of Supply", //          E  dropdown
  "Address", //                  F  AUTO from customer
  "Contact No", //               G
  "Customer GSTIN", //           H
  "Customer PAN", //             I
  "Code", //                     J  AUTO from product (billing code)
  "Invoice Number", //           K  groups rows into one document; real number is automatic
  "Document Date", //            L
  "Due Date", //                 M
  "Product/Service Name", //     N  dropdown (Products master)
  "Product/Service Description", // O
  "SAC/HSN Code", //             P
  "Quantity", //                 Q
  "Rate", //                     R
  "Unit", //                     S  dropdown
  "Discount %", //               T
  "Amount (Without GST)", //     U  AUTO
  "CGST Rate %", //              V  typed (same state: half the GST rate)
  "SGST Rate %", //              W  typed (same state: half the GST rate)
  "IGST Rate %", //              X  typed (other state: the full GST rate)
  "Amount (With GST)", //        Y  AUTO
  "TDS %", //                    Z  dropdown
  "Notes", //                    AA
  "Customer Email", //           AB
  "Customer WhatsApp", //        AC
  "Tax", //                      AD dropdown
  "Row Check", //                AE AUTO — ✓ OK, or ✗ and the fields whose value is not allowed
] as const;

export type BillingTemplateHeader = (typeof BILLING_DOCUMENT_TEMPLATE_HEADERS)[number];

/** Headers whose cells are formulas — read-only in the sheet, ignored on upload. */
export const BILLING_TEMPLATE_AUTO_HEADERS: readonly BillingTemplateHeader[] = [
  "Address",
  "Code",
  "Amount (Without GST)",
  "Amount (With GST)",
  "Row Check",
];

/**
 * The "Tax" column. Same choices as the form's tax switches; inter-state vs
 * intra-state (IGST vs CGST + SGST) is NOT a choice — it follows from the
 * place of supply, exactly as on the form.
 */
export const BILLING_TAX_OPTIONS = [
  "GST applicable",
  "Reverse charge",
  "Exempt / zero-rated",
  "No GST",
] as const;
export type BillingTaxOption = (typeof BILLING_TAX_OPTIONS)[number];

export function taxFlags(option: BillingTaxOption): {
  gstApplicable: boolean;
  isReverseCharge: boolean;
  isExempt: boolean;
} {
  switch (option) {
    case "Reverse charge":
      return { gstApplicable: true, isReverseCharge: true, isExempt: false };
    case "Exempt / zero-rated":
      return { gstApplicable: true, isReverseCharge: false, isExempt: true };
    case "No GST":
      return { gstApplicable: false, isReverseCharge: false, isExempt: false };
    default:
      return { gstApplicable: true, isReverseCharge: false, isExempt: false };
  }
}

export interface BillingImportRowPreview {
  rowNumber: number;
  docType: "tax_invoice" | "proforma_invoice" | "quotation";
  entityId: string;
  entityName: string;
  customerName: string;
  customerId: string | null;
  /** The "Invoice Number" cell — only used to group rows into one document. */
  invoiceRef: string | null;
  docDate: string;
  dueDate: string | null;
  customerContact: string | null;
  customerPhone: string | null;
  customerPan: string | null;
  customerEmail: string | null;
  customerWhatsapp: string | null;
  customerGstin: string | null;
  placeOfSupply: string | null;
  productId: string | null;
  productCode: string | null;
  billingCode: string;
  itemName: string;
  description: string | null;
  sacCode: string | null;
  quantity: number;
  unit: string | null;
  rate: number;
  discountPct: number;
  gstRate: number;
  tdsRate: number;
  tax: BillingTaxOption;
  remarks: string | null;
  lineTotal: number;
  /** Taxable amount and tax of the line — for the valid-rows totals. */
  amount: number;
  taxAmount: number;
  errors: string[];
  ok: boolean;
}

export interface BillingImportPreview {
  rows: BillingImportRowPreview[];
  groupedDocumentsCount: number;
  totalAmount: number;
  totalTax: number;
  validCount: number;
  errorCount: number;
  fatal?: string;
}
