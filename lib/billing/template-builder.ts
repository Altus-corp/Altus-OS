import "server-only";
import ExcelJS from "exceljs";
import { listBillingEntities } from "@/lib/billing/entities";
import { listBillingCustomers } from "@/lib/queries/billing-documents";
import { GST_STATES } from "@/lib/billing/states";
import { BILLING_DOCUMENT_TEMPLATE_HEADERS } from "./bulk-import-types";

const DATA_START = 2;
const DATA_END = 500;
const DATE_FMT = "dd-mmm-yyyy";
const fill = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const border = { bottom: { style: "hair" as const, color: { argb: "FFE2E8F0" } } };

export async function buildBillingDocumentTemplate(): Promise<ArrayBuffer> {
  const [entities, customers] = await Promise.all([
    listBillingEntities(),
    listBillingCustomers(),
  ]);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Altus Corp";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet("Billing Documents", {
    views: [{ state: "frozen", ySplit: 1, showGridLines: true }],
  });

  const lists = workbook.addWorksheet("_lists", { state: "veryHidden" });

  // Column widths
  // 1: Doc Type, 2: Entity, 3: Customer, 4: Doc Date, 5: Due Date, 6: Contact, 7: Email, 8: Whatsapp, 9: GSTIN, 10: POS, 11: Item, 12: SAC, 13: Qty, 14: Unit, 15: Rate, 16: Discount, 17: GST%, 18: Remarks
  const widths = [18, 24, 28, 16, 16, 20, 24, 18, 18, 20, 32, 14, 10, 10, 14, 12, 12, 28];
  widths.forEach((w, i) => {
    sheet.getColumn(i + 1).width = w;
  });

  // Header Row
  const header = sheet.addRow([...BILLING_DOCUMENT_TEMPLATE_HEADERS]);
  header.height = 28;
  header.eachCell((cell) => {
    cell.font = { name: "Calibri", size: 10.5, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = fill("FF1E3A8A"); // Navy Blue (FF1E3A8A)
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    cell.border = border;
  });
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: BILLING_DOCUMENT_TEMPLATE_HEADERS.length } };

  // Setup Hidden Lookup Lists
  // Col A: Document Types
  const docTypes = ["Tax Invoice", "Proforma Invoice", "Quotation"];
  lists.getColumn(1).values = ["Doc Type", ...docTypes];

  // Col B: Issuing Entities
  const entityNames = entities.map((e) => e.displayName);
  lists.getColumn(2).values = ["Entity", ...entityNames];

  // Col C: Customer Names
  const customerNames = customers.map((c) => c.name);
  lists.getColumn(3).values = ["Customer", ...customerNames];

  // Col D: GST States
  const stateLabels = GST_STATES.map((s) => `${s.code} - ${s.name}`);
  lists.getColumn(4).values = ["State", ...stateLabels];

  // Col E: Units
  const units = ["nos", "hrs", "days", "months", "units", "sets"];
  lists.getColumn(5).values = ["Unit", ...units];

  // Col F: GST Rates
  const gstRates = ["0", "5", "12", "18", "28"];
  lists.getColumn(6).values = ["GST Rate", ...gstRates];

  const docTypeEnd = Math.max(docTypes.length + 1, 2);
  const entityEnd = Math.max(entityNames.length + 1, 2);
  const customerEnd = Math.max(customerNames.length + 1, 2);
  const stateEnd = Math.max(stateLabels.length + 1, 2);
  const unitEnd = Math.max(units.length + 1, 2);
  const gstRateEnd = Math.max(gstRates.length + 1, 2);

  workbook.definedNames.add("'_lists'!$A$2:$A$" + docTypeEnd, "BillingDocTypes");
  workbook.definedNames.add("'_lists'!$B$2:$B$" + entityEnd, "BillingEntities");
  workbook.definedNames.add("'_lists'!$C$2:$C$" + customerEnd, "BillingCustomers");
  workbook.definedNames.add("'_lists'!$D$2:$D$" + stateEnd, "BillingStates");
  workbook.definedNames.add("'_lists'!$E$2:$E$" + unitEnd, "BillingUnits");
  workbook.definedNames.add("'_lists'!$F$2:$F$" + gstRateEnd, "BillingGstRates");

  // Format and validate data rows (NO sample data, strictly empty rows with validation)
  for (let r = DATA_START; r <= DATA_END; r++) {
    const row = sheet.getRow(r);
    row.height = 22;

    const cDocType = sheet.getCell(`A${r}`);
    const cEntity = sheet.getCell(`B${r}`);
    const cCustomer = sheet.getCell(`C${r}`);
    const cDocDate = sheet.getCell(`D${r}`);
    const cDueDate = sheet.getCell(`E${r}`);
    const cContact = sheet.getCell(`F${r}`);
    const cEmail = sheet.getCell(`G${r}`);
    const cPhone = sheet.getCell(`H${r}`);
    const cGstin = sheet.getCell(`I${r}`);
    const cPos = sheet.getCell(`J${r}`);
    const cItem = sheet.getCell(`K${r}`);
    const cSac = sheet.getCell(`L${r}`);
    const cQty = sheet.getCell(`M${r}`);
    const cUnit = sheet.getCell(`N${r}`);
    const cRate = sheet.getCell(`O${r}`);
    const cDiscount = sheet.getCell(`P${r}`);
    const cGstRate = sheet.getCell(`Q${r}`);
    const cRemarks = sheet.getCell(`R${r}`);

    // Dropdown validation: Document Type (Strict: errorStyle 'stop')
    cDocType.dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: ["BillingDocTypes"],
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Invalid Document Type",
      error: "Please select a valid document type from the dropdown.",
    };

    // Dropdown validation: Issuing Entity
    cEntity.dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: ["BillingEntities"],
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Invalid Issuing Entity",
      error: "Please select an issuing company from the dropdown.",
    };

    // Dropdown validation: Customer Name (Select from existing master)
    cCustomer.dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: ["BillingCustomers"],
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Invalid Customer",
      error: "Please select a customer from the dropdown list.",
    };

    // Date validation: Document Date (dd-mmm-yyyy format, strict date check)
    cDocDate.numFmt = DATE_FMT;
    cDocDate.alignment = { horizontal: "center", vertical: "middle" };
    cDocDate.dataValidation = {
      type: "date",
      operator: "between",
      formulae: [new Date(2000, 0, 1), new Date(2099, 11, 31)],
      allowBlank: true,
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Invalid Date",
      error: "Please enter a valid date in dd-mmm-yyyy format (e.g. 15-Nov-2026).",
      showInputMessage: true,
      promptTitle: "Date Format",
      prompt: "Format: dd-mmm-yyyy (e.g. 15-Nov-2026)",
    };

    // Date validation: Due Date
    cDueDate.numFmt = DATE_FMT;
    cDueDate.alignment = { horizontal: "center", vertical: "middle" };
    cDueDate.dataValidation = {
      type: "date",
      operator: "between",
      formulae: [new Date(2000, 0, 1), new Date(2099, 11, 31)],
      allowBlank: true,
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Invalid Due Date",
      error: "Please enter a valid due date in dd-mmm-yyyy format.",
      showInputMessage: true,
      promptTitle: "Date Format",
      prompt: "Format: dd-mmm-yyyy",
    };

    // Place of Supply Dropdown
    cPos.dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: ["BillingStates"],
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Invalid Place of Supply",
      error: "Please select a state from the dropdown.",
    };

    // Number validation: Quantity (positive number)
    cQty.numFmt = "#,##0";
    cQty.alignment = { horizontal: "right", vertical: "middle" };
    cQty.dataValidation = {
      type: "decimal",
      operator: "greaterThan",
      formulae: [0],
      allowBlank: true,
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Invalid Quantity",
      error: "Quantity must be greater than zero.",
    };

    // Unit Dropdown
    cUnit.alignment = { horizontal: "center", vertical: "middle" };
    cUnit.dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: ["BillingUnits"],
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Invalid Unit",
      error: "Please select a unit from the dropdown.",
    };

    // Currency/Rate validation: Rate (non-negative)
    cRate.numFmt = '"Rs. "#,##0.00';
    cRate.alignment = { horizontal: "right", vertical: "middle" };
    cRate.dataValidation = {
      type: "decimal",
      operator: "greaterThanOrEqual",
      formulae: [0],
      allowBlank: true,
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Invalid Rate",
      error: "Rate cannot be negative.",
    };

    // Discount % validation: between 0 and 100
    cDiscount.numFmt = '0"%"';
    cDiscount.alignment = { horizontal: "right", vertical: "middle" };
    cDiscount.dataValidation = {
      type: "decimal",
      operator: "between",
      formulae: [0, 100],
      allowBlank: true,
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Invalid Discount",
      error: "Discount must be between 0% and 100%.",
    };

    // GST Rate % dropdown
    cGstRate.alignment = { horizontal: "center", vertical: "middle" };
    cGstRate.dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: ["BillingGstRates"],
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Invalid GST Rate",
      error: "Please select a valid GST rate (0, 5, 12, 18, 28).",
    };
  }

  return (await workbook.xlsx.writeBuffer()) as ArrayBuffer;
}

