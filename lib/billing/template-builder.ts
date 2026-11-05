import "server-only";
import ExcelJS from "exceljs";
import { listBillingEntities } from "@/lib/billing/entities";
import {
  listBillableProducts,
  listBillingCustomers,
  resolveAllSellerSnapshots,
} from "@/lib/queries/billing-documents";
import { entityChargesGst } from "@/lib/billing/gst-entities";
import { GST_STATES } from "@/lib/billing/states";
import { TDS_RATES } from "@/lib/billing/tax";
import { billingCodeFor, DEFAULT_BILLING_CODE } from "@/lib/billing/billing-codes";
import {
  BILLING_DOCUMENT_TEMPLATE_HEADERS,
  BILLING_TAX_OPTIONS,
  type BillingTemplateHeader,
} from "./bulk-import-types";

/**
 * THE BULK-UPLOAD TEMPLATE, built from the masters at download time.
 *
 * Every dropdown is read from the master that owns it when the file is
 * downloaded, so the sheet never drifts from the application:
 *
 *   Issuing Entity   ← Billing Profiles (the companies an invoice is issued from)
 *   Customer Name    ← Customer Master (KYC'd billing customers)
 *   Product/Service  ← Products master (active, billable)
 *   Code             ← each product's Billing code (blank → MISC)
 *
 * Document type, place of supply, GST rate, TDS rate and Tax are fixed lists
 * (statutory or system values), the same ones the form offers.
 *
 * The sheet is PROTECTED without a password: the header row and the AUTO
 * columns (Address, Code, both Amounts) are locked; every input cell is not.
 * The upload never trusts the AUTO columns — it recomputes them.
 */

const DATA_START = 2;
const DATA_END = 500;
const DATE_FMT = "dd-mmm-yyyy";
const fill = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const border = { bottom: { style: "hair" as const, color: { argb: "FFE2E8F0" } } };

const UNITS = ["nos", "hrs", "days", "months", "units", "sets"];
const GST_RATES = ["0", "5", "12", "18", "28"];
const DOC_TYPES = ["Tax Invoice", "Proforma Invoice", "Quotation"];

/** Column letter for a template header (A, B, … AB). */
function col(header: BillingTemplateHeader): string {
  let n = BILLING_DOCUMENT_TEMPLATE_HEADERS.indexOf(header) + 1;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function addressOf(c: {
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  stateName?: string | null;
  pincode?: string | null;
}): string {
  return [c.addressLine1, c.addressLine2, [c.city, c.stateName, c.pincode].filter(Boolean).join(", ")]
    .map((x) => x?.trim())
    .filter(Boolean)
    .join(", ");
}

const listRule = (name: string, title: string, error: string): ExcelJS.DataValidation => ({
  type: "list",
  allowBlank: true,
  formulae: [name],
  showErrorMessage: true,
  errorStyle: "stop",
  errorTitle: title,
  error,
});

const dateRule = (title: string): ExcelJS.DataValidation => ({
  type: "date",
  operator: "between",
  formulae: [new Date(2000, 0, 1), new Date(2099, 11, 31)],
  allowBlank: true,
  showErrorMessage: true,
  errorStyle: "stop",
  errorTitle: title,
  error: "Please enter a valid date in dd-mmm-yyyy format (e.g. 15-Nov-2026).",
  showInputMessage: true,
  promptTitle: "Date Format",
  prompt: "Format: dd-mmm-yyyy (e.g. 15-Nov-2026)",
});

export async function buildBillingDocumentTemplate(): Promise<ArrayBuffer> {
  const [entities, customers, products] = await Promise.all([
    listBillingEntities(),
    listBillingCustomers(),
    listBillableProducts(),
  ]);
  const sellers = await resolveAllSellerSnapshots(entities.map((e) => e.id));
  // Each issuing company's GST state code, or "" when it cannot charge GST
  // (not a GST issuer, or no GSTIN on its billing profile) — the same two
  // checks the form and the server apply. Drives the CGST/SGST/IGST columns.
  const entityGstStates = entities.map((e) => {
    const seller = sellers[e.id];
    return entityChargesGst(e.id, e.displayName) && seller?.gstin?.trim() ? (seller.stateCode ?? "").trim() || "00" : "";
  });

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Altus Corp";
  workbook.created = new Date();
  // Formulas are written without cached results; recalc when opened.
  workbook.calcProperties.fullCalcOnLoad = true;

  const sheet = workbook.addWorksheet("Billing Documents", {
    views: [{ state: "frozen", ySplit: 1, showGridLines: true }],
  });
  const lists = workbook.addWorksheet("_lists", { state: "veryHidden" });

  const widths: Record<BillingTemplateHeader, number> = {
    "Document Type": 18,
    "Issuing Entity": 24,
    "Customer Name": 28,
    "Kind Attention": 22,
    "Place of Supply": 22,
    Address: 36,
    "Contact No": 16,
    "Customer GSTIN": 18,
    "Customer PAN": 14,
    Code: 9,
    "Invoice Number": 14,
    "Document Date": 14,
    "Due Date": 14,
    "Product/Service Name": 28,
    "Product/Service Description": 32,
    "SAC/HSN Code": 12,
    Quantity: 10,
    Rate: 14,
    Unit: 10,
    "Discount %": 11,
    "Amount (Without GST)": 16,
    "GST Rate %": 11,
    "CGST Rate %": 11,
    "SGST Rate %": 11,
    "IGST Rate %": 11,
    "Amount (With GST)": 16,
    "TDS %": 9,
    Notes: 28,
    "Customer Email": 24,
    "Customer WhatsApp": 16,
    Tax: 20,
  };
  BILLING_DOCUMENT_TEMPLATE_HEADERS.forEach((h, i) => {
    sheet.getColumn(i + 1).width = widths[h];
  });

  // Header row
  const header = sheet.addRow([...BILLING_DOCUMENT_TEMPLATE_HEADERS]);
  header.height = 30;
  header.eachCell((cell) => {
    cell.font = { name: "Calibri", size: 10.5, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = fill("FF1E3A8A");
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    cell.border = border;
  });
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: BILLING_DOCUMENT_TEMPLATE_HEADERS.length } };

  // ── Hidden lists, from the masters ──────────────────────────────────────
  const customerNames = customers.map((c) => c.name);
  const lookups: { col: string; name: string; title: string; values: string[] }[] = [
    { col: "A", name: "BillingDocTypes", title: "Doc Type", values: DOC_TYPES },
    { col: "B", name: "BillingEntities", title: "Entity", values: entities.map((e) => e.displayName) },
    { col: "C", name: "BillingCustomers", title: "Customer", values: customerNames },
    { col: "D", name: "BillingCustomerAddresses", title: "Address", values: customers.map(addressOf) },
    { col: "E", name: "BillingStates", title: "State", values: GST_STATES.map((s) => `${s.code} - ${s.name}`) },
    { col: "F", name: "BillingUnits", title: "Unit", values: UNITS },
    { col: "G", name: "BillingGstRates", title: "GST Rate", values: GST_RATES },
    { col: "H", name: "BillingProducts", title: "Product/Service", values: products.map((p) => p.name) },
    {
      col: "I",
      name: "BillingProductCodes",
      title: "Code",
      values: products.map((p) => billingCodeFor(p.billingCode)),
    },
    { col: "J", name: "BillingTdsRates", title: "TDS %", values: TDS_RATES.map(String) },
    { col: "K", name: "BillingTaxOptions", title: "Tax", values: [...BILLING_TAX_OPTIONS] },
    // Aligned row-for-row with column B (BillingEntities).
    { col: "L", name: "BillingEntityGstStates", title: "Entity GST State", values: entityGstStates },
  ];
  for (const l of lookups) {
    lists.getColumn(l.col).values = [l.title, ...l.values];
    // At least one data row so the name is always a valid range.
    const end = Math.max(l.values.length + 1, 2);
    workbook.definedNames.add(`'_lists'!$${l.col}$2:$${l.col}$${end}`, l.name);
  }

  // ── Data rows ───────────────────────────────────────────────────────────
  const C = {
    docType: col("Document Type"),
    entity: col("Issuing Entity"),
    customer: col("Customer Name"),
    pos: col("Place of Supply"),
    address: col("Address"),
    pan: col("Customer PAN"),
    code: col("Code"),
    docDate: col("Document Date"),
    dueDate: col("Due Date"),
    product: col("Product/Service Name"),
    qty: col("Quantity"),
    rate: col("Rate"),
    unit: col("Unit"),
    discount: col("Discount %"),
    amount: col("Amount (Without GST)"),
    gstRate: col("GST Rate %"),
    cgst: col("CGST Rate %"),
    sgst: col("SGST Rate %"),
    igst: col("IGST Rate %"),
    amountGst: col("Amount (With GST)"),
    tds: col("TDS %"),
    tax: col("Tax"),
  };
  const autoCols = new Set([C.address, C.code, C.amount, C.cgst, C.sgst, C.igst, C.amountGst]);
  const lastCol = BILLING_DOCUMENT_TEMPLATE_HEADERS.length;

  for (let r = DATA_START; r <= DATA_END; r++) {
    const row = sheet.getRow(r);
    row.height = 22;

    // Every input cell is unlocked; the AUTO cells stay locked.
    for (let c = 1; c <= lastCol; c++) {
      const cell = row.getCell(c);
      const letter = sheet.getColumn(c).letter;
      if (!autoCols.has(letter)) cell.protection = { locked: false };
    }

    const at = (letter: string) => sheet.getCell(`${letter}${r}`);

    at(C.docType).dataValidation = listRule("BillingDocTypes", "Invalid Document Type", "Please select a document type from the dropdown.");
    at(C.entity).dataValidation = listRule("BillingEntities", "Invalid Issuing Entity", "Please select an issuing company from the dropdown.");
    at(C.customer).dataValidation = listRule("BillingCustomers", "Invalid Customer", "Please select a customer from the dropdown. New customers are added through New Customer KYC.");
    at(C.pos).dataValidation = listRule("BillingStates", "Invalid Place of Supply", "Please select a state from the dropdown.");
    at(C.product).dataValidation = listRule("BillingProducts", "Invalid Product/Service", "Please select a product or service from the dropdown.");
    at(C.unit).dataValidation = listRule("BillingUnits", "Invalid Unit", "Please select a unit from the dropdown.");
    at(C.gstRate).dataValidation = listRule("BillingGstRates", "Invalid GST Rate", "Please select a GST rate (0, 5, 12, 18, 28).");
    at(C.tds).dataValidation = listRule("BillingTdsRates", "Invalid TDS %", "Please select a TDS rate (0, 1, 2, 5, 10).");
    at(C.tax).dataValidation = listRule("BillingTaxOptions", "Invalid Tax", "Please select the tax treatment from the dropdown.");

    at(C.docDate).numFmt = DATE_FMT;
    at(C.docDate).alignment = { horizontal: "center", vertical: "middle" };
    at(C.docDate).dataValidation = dateRule("Invalid Date");
    at(C.dueDate).numFmt = DATE_FMT;
    at(C.dueDate).alignment = { horizontal: "center", vertical: "middle" };
    at(C.dueDate).dataValidation = dateRule("Invalid Due Date");

    at(C.pan).dataValidation = {
      type: "textLength",
      operator: "equal",
      formulae: [10],
      allowBlank: true,
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Invalid PAN",
      error: "PAN has 10 characters, e.g. ABCDE1234F.",
    };

    at(C.qty).numFmt = "#,##0.###";
    at(C.qty).alignment = { horizontal: "right", vertical: "middle" };
    at(C.qty).dataValidation = {
      type: "decimal",
      operator: "greaterThan",
      formulae: [0],
      allowBlank: true,
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Invalid Quantity",
      error: "Quantity must be greater than zero.",
    };

    at(C.rate).numFmt = '"Rs. "#,##0.00';
    at(C.rate).alignment = { horizontal: "right", vertical: "middle" };
    at(C.rate).dataValidation = {
      type: "decimal",
      operator: "greaterThanOrEqual",
      formulae: [0],
      allowBlank: true,
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Invalid Rate",
      error: "Rate cannot be negative.",
    };

    at(C.discount).numFmt = 'General"%"';
    at(C.discount).alignment = { horizontal: "right", vertical: "middle" };
    at(C.discount).dataValidation = {
      type: "decimal",
      operator: "between",
      formulae: [0, 100],
      allowBlank: true,
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Invalid Discount",
      error: "Discount must be between 0% and 100%.",
    };

    at(C.unit).alignment = { horizontal: "center", vertical: "middle" };
    at(C.gstRate).alignment = { horizontal: "center", vertical: "middle" };
    at(C.tds).alignment = { horizontal: "center", vertical: "middle" };

    // AUTO cells — formulas, locked, shaded so they read as "not for typing".
    const auto = (letter: string, formula: string, numFmt?: string) => {
      const cell = at(letter);
      cell.value = { formula, date1904: false } as ExcelJS.CellFormulaValue;
      cell.fill = fill("FFF1F5F9");
      cell.alignment = { vertical: "middle", horizontal: numFmt ? "right" : "left", wrapText: false };
      if (numFmt) cell.numFmt = numFmt;
    };
    auto(
      C.address,
      `IF(${C.customer}${r}="","",IFERROR(INDEX(BillingCustomerAddresses,MATCH(${C.customer}${r},BillingCustomers,0)),""))`,
    );
    auto(
      C.code,
      `IF(${C.product}${r}="","",IFERROR(INDEX(BillingProductCodes,MATCH(${C.product}${r},BillingProducts,0)),"${DEFAULT_BILLING_CODE}"))`,
    );
    at(C.code).alignment = { horizontal: "center", vertical: "middle" };
    at(C.code).font = { bold: true };
    auto(
      C.amount,
      `IF(OR(${C.qty}${r}="",${C.rate}${r}=""),"",ROUND(${C.qty}${r}*${C.rate}${r}*(1-N(${C.discount}${r})/100),2))`,
      '"Rs. "#,##0.00',
    );
    // GST SPLIT — derived exactly as the app derives it (resolveGstMode):
    // no GST for a non-GST company, "No GST" or "Exempt"; CGST + SGST (half
    // each) when the place of supply is the company's own state; otherwise
    // IGST at the full rate. Unknown place of supply → IGST, the safe default.
    const seller = `IFERROR(INDEX(BillingEntityGstStates,MATCH(${C.entity}${r},BillingEntities,0)),"")`;
    const noGst = `OR(${seller}="",${C.tax}${r}="No GST",${C.tax}${r}="Exempt / zero-rated")`;
    const blank = `OR(${C.product}${r}="",${C.gstRate}${r}="")`;
    const sameState = `LEFT(${C.pos}${r},2)=${seller}`;
    auto(C.cgst, `IF(${blank},"",IF(${noGst},0,IF(${sameState},${C.gstRate}${r}/2,0)))`, 'General"%"');
    auto(C.sgst, `IF(${blank},"",IF(${noGst},0,IF(${sameState},${C.gstRate}${r}/2,0)))`, 'General"%"');
    auto(C.igst, `IF(${blank},"",IF(${noGst},0,IF(${sameState},0,${C.gstRate}${r})))`, 'General"%"');
    // Recalculated by the server on upload; shown here so the sheet adds up.
    auto(
      C.amountGst,
      `IF(${C.amount}${r}="","",ROUND(${C.amount}${r}*(1+(N(${C.cgst}${r})+N(${C.sgst}${r})+N(${C.igst}${r}))/100),2))`,
      '"Rs. "#,##0.00',
    );
  }

  // Header notes on the AUTO columns and Invoice Number.
  const note = (h: BillingTemplateHeader, text: string) => {
    sheet.getCell(`${col(h)}1`).note = text;
  };
  note("Address", "Filled automatically from the customer. Locked.");
  note("Code", "Filled automatically from the product's Billing code (Admin › Products). Locked.");
  note("Amount (Without GST)", "Quantity × Rate − Discount. Locked; recalculated on upload.");
  note("CGST Rate %", "Half the GST rate when the place of supply is the issuing company's own state. Locked.");
  note("SGST Rate %", "Half the GST rate when the place of supply is the issuing company's own state. Locked.");
  note("IGST Rate %", "Full GST rate when the place of supply is another state. Locked.");
  note("Amount (With GST)", "Amount (Without GST) plus CGST + SGST + IGST. Locked; recalculated on upload.");
  note(
    "Invoice Number",
    "Use the same value on several rows to put them on ONE invoice (e.g. 1, 1, 2). The real invoice number is assigned automatically.",
  );

  await sheet.protect("", {
    selectLockedCells: true,
    selectUnlockedCells: true,
    formatColumns: true,
    formatRows: true,
    autoFilter: true,
    sort: true,
  });

  return (await workbook.xlsx.writeBuffer()) as ArrayBuffer;
}
