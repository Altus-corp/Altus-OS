import "server-only";
import ExcelJS from "exceljs";
import { listBillingEntities } from "@/lib/billing/entities";
import { listBillableProducts, listBillingCustomers } from "@/lib/queries/billing-documents";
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
 * Document type, place of supply, TDS rate and Tax are fixed lists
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
    "CGST Rate %": 11,
    "SGST Rate %": 11,
    "IGST Rate %": 11,
    "Amount (With GST)": 16,
    "TDS %": 9,
    Notes: 28,
    "Customer Email": 24,
    "Customer WhatsApp": 16,
    Tax: 20,
    "Row Check": 34,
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
    { col: "H", name: "BillingProducts", title: "Product/Service", values: products.map((p) => p.name) },
    {
      col: "I",
      name: "BillingProductCodes",
      title: "Code",
      values: products.map((p) => billingCodeFor(p.billingCode)),
    },
    { col: "J", name: "BillingTdsRates", title: "TDS %", values: TDS_RATES.map(String) },
    { col: "K", name: "BillingTaxOptions", title: "Tax", values: [...BILLING_TAX_OPTIONS] },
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
    cgst: col("CGST Rate %"),
    sgst: col("SGST Rate %"),
    igst: col("IGST Rate %"),
    amountGst: col("Amount (With GST)"),
    tds: col("TDS %"),
    tax: col("Tax"),
    rowCheck: col("Row Check"),
  };
  const autoCols = new Set([C.address, C.code, C.amount, C.amountGst, C.rowCheck]);

  /**
   * PASTE GUARD. Excel cannot refuse a paste: a paste REPLACES the cell's
   * dropdown along with its value. So every rule the dropdowns and number
   * checks enforce is ALSO written as a formula, which a paste cannot remove
   * (the formulas live in conditional formatting and in the locked Row Check
   * column). A cell whose value breaks its rule turns red, and Row Check names
   * it. The upload rejects the same rows server-side.
   *
   * Each rule is `bad(r)` → an Excel condition that is TRUE when row r's cell
   * holds a value that is not allowed. Blank is always allowed here; required
   * fields are checked by the upload.
   */
  const inList = (letter: string, list: string, label: string) => ({
    letter,
    label,
    bad: (r: number) => `AND(${letter}${r}<>"",COUNTIF(${list},${letter}${r})=0)`,
  });
  const numberRule = (letter: string, label: string, outOfRange: (ref: string) => string) => ({
    letter,
    label,
    bad: (r: number) => `AND(${letter}${r}<>"",OR(NOT(ISNUMBER(${letter}${r})),${outOfRange(`${letter}${r}`)}))`,
  });
  const PASTE_RULES = [
    inList(C.docType, "BillingDocTypes", "Document Type"),
    inList(C.entity, "BillingEntities", "Issuing Entity"),
    inList(C.customer, "BillingCustomers", "Customer"),
    inList(C.pos, "BillingStates", "Place of Supply"),
    inList(C.product, "BillingProducts", "Product/Service"),
    inList(C.unit, "BillingUnits", "Unit"),
    inList(C.tds, "BillingTdsRates", "TDS %"),
    inList(C.tax, "BillingTaxOptions", "Tax"),
    numberRule(C.docDate, "Document Date", () => "FALSE"),
    numberRule(C.dueDate, "Due Date", () => "FALSE"),
    numberRule(C.qty, "Quantity", (x) => `${x}<=0`),
    numberRule(C.rate, "Rate", (x) => `${x}<0`),
    numberRule(C.discount, "Discount %", (x) => `OR(${x}<0,${x}>100)`),
    numberRule(C.cgst, "CGST %", (x) => `OR(${x}<0,${x}>28)`),
    numberRule(C.sgst, "SGST %", (x) => `OR(${x}<0,${x}>28)`),
    numberRule(C.igst, "IGST %", (x) => `OR(${x}<0,${x}>28)`),
    {
      letter: C.pan,
      label: "Customer PAN",
      bad: (r: number) => `AND(${C.pan}${r}<>"",LEN(${C.pan}${r})<>10)`,
    },
  ];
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
    // GST split — TYPED by hand (0273). The upload checks it against the
    // place of supply and rejects a row whose split is wrong.
    for (const [letter, label] of [
      [C.cgst, "CGST"],
      [C.sgst, "SGST"],
      [C.igst, "IGST"],
    ] as const) {
      const cell = at(letter);
      cell.numFmt = 'General"%"';
      cell.alignment = { horizontal: "center", vertical: "middle" };
      cell.dataValidation = {
        type: "decimal",
        operator: "between",
        formulae: [0, 28],
        allowBlank: true,
        showErrorMessage: true,
        errorStyle: "stop",
        errorTitle: `Invalid ${label} Rate`,
        error: `${label} rate must be a number between 0 and 28.`,
        showInputMessage: true,
        promptTitle: `${label} Rate %`,
        prompt: "Same state: CGST + SGST (half each). Other state: IGST only.",
      };
    }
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
    // ROW CHECK — names every field in this row that breaks its rule.
    {
      const parts = PASTE_RULES.map((rule) => `IF(${rule.bad(r)},"${rule.label}; ","")`).join("&");
      const blankRow = `AND(${C.docType}${r}="",${C.entity}${r}="",${C.customer}${r}="",${C.product}${r}="")`;
      auto(C.rowCheck, `IF(${blankRow},"",IF((${parts})="","✓ OK","✗ "&${parts}))`);
      at(C.rowCheck).alignment = { horizontal: "left", vertical: "middle", wrapText: true };
    }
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
  note("CGST Rate %", "Type it. Same state as the issuing company: CGST + SGST, half the GST rate each (e.g. 9 + 9).");
  note("SGST Rate %", "Type it. Same state as the issuing company: CGST + SGST, half the GST rate each (e.g. 9 + 9).");
  note("IGST Rate %", "Type it. Another state: IGST only, the full GST rate (e.g. 18).");
  note("Amount (With GST)", "Amount (Without GST) plus CGST + SGST + IGST. Locked; recalculated on upload.");
  note(
    "Invoice Number",
    "Use the same value on several rows to put them on ONE invoice (e.g. 1, 1, 2). The real invoice number is assigned automatically.",
  );

  // Red cells: one conditional-format rule per checked column, written for
  // the first data row with relative references (Excel shifts them per row).
  const RED: Partial<ExcelJS.Style> = {
    fill: { type: "pattern", pattern: "solid", bgColor: { argb: "FFFECACA" } },
    font: { color: { argb: "FF991B1B" }, bold: true },
  };
  PASTE_RULES.forEach((rule, i) => {
    sheet.addConditionalFormatting({
      ref: `${rule.letter}${DATA_START}:${rule.letter}${DATA_END}`,
      rules: [{ type: "expression", priority: i + 1, formulae: [rule.bad(DATA_START)], style: RED }],
    });
  });
  sheet.addConditionalFormatting({
    ref: `${C.rowCheck}${DATA_START}:${C.rowCheck}${DATA_END}`,
    rules: [
      {
        type: "expression",
        priority: PASTE_RULES.length + 1,
        formulae: [`LEFT(${C.rowCheck}${DATA_START},1)="✗"`],
        style: RED,
      },
    ],
  });
  note("Row Check", "✓ OK, or ✗ and the fields holding a value that is not allowed (e.g. pasted text that is not in the dropdown). Rows with ✗ are rejected on upload.");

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
