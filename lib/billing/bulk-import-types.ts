export const BILLING_DOCUMENT_TEMPLATE_HEADERS = [
  "Document Type",
  "Issuing Entity",
  "Customer Name",
  "Document Date",
  "Due Date",
  "Customer Contact",
  "Customer Email",
  "Customer WhatsApp",
  "Customer GSTIN",
  "Place of Supply",
  "Item/Service Name",
  "SAC/HSN Code",
  "Quantity",
  "Unit",
  "Rate",
  "Discount %",
  "GST Rate %",
  "Remarks",
] as const;

export interface BillingImportRowPreview {
  rowNumber: number;
  docType: "tax_invoice" | "proforma_invoice" | "quotation";
  entityId: string;
  entityName: string;
  customerName: string;
  customerId: string | null;
  docDate: string;
  dueDate: string | null;
  customerContact: string | null;
  customerEmail: string | null;
  customerWhatsapp: string | null;
  customerGstin: string | null;
  placeOfSupply: string | null;
  itemName: string;
  sacCode: string | null;
  quantity: number;
  unit: string | null;
  rate: number;
  discountPct: number;
  gstRate: number;
  remarks: string | null;
  lineTotal: number;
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

