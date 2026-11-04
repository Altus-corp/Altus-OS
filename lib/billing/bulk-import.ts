import "server-only";
import * as XLSX from "xlsx";
import { db } from "@/lib/db";
import { billingCustomers } from "@/db/schema";
import { eq, and, isNull } from "drizzle-orm";
import { BILLING_DOC_TYPES, type BillingDocType } from "@/db/enums";
import { DEFAULT_ENTITY_ID } from "@/lib/hr/entities";
import { listBillingEntities } from "@/lib/billing/entities";
import { computeLine, resolveGstMode } from "@/lib/billing/tax";
import { todayISO } from "@/lib/billing/numbering";
import { generateBillingDocument, saveBillingDocument, type BillingActor } from "@/lib/billing/documents";
import type { BillingDocumentParsed } from "@/lib/validators/billing";

export const MAX_BILLING_IMPORT_ROWS = 500;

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
  docType: BillingDocType;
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

function normalizeHeader(h: unknown): string {
  return String(h ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function parseExcelDate(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const ddmmyyyy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (ddmmyyyy && ddmmyyyy[1] && ddmmyyyy[2] && ddmmyyyy[3]) {
    const [, d, m, y] = ddmmyyyy;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }
  const parsed = Date.parse(s);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return null;
}

export async function parseBillingDocumentsWorkbook(
  buffer: ArrayBuffer | Buffer,
): Promise<BillingImportPreview> {
  const wb = XLSX.read(buffer, { type: "buffer", cellDates: true });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    return { rows: [], groupedDocumentsCount: 0, totalAmount: 0, totalTax: 0, validCount: 0, errorCount: 0, fatal: "The uploaded workbook has no sheets." };
  }
  const ws = wb.Sheets[sheetName];
  if (!ws) {
    return { rows: [], groupedDocumentsCount: 0, totalAmount: 0, totalTax: 0, validCount: 0, errorCount: 0, fatal: "Could not read sheet from workbook." };
  }
  const matrix = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" }) as unknown[][];
  if (matrix.length < 2) {
    return { rows: [], groupedDocumentsCount: 0, totalAmount: 0, totalTax: 0, validCount: 0, errorCount: 0, fatal: "The uploaded sheet is empty or contains only headers." };
  }

  // Find header row (check top 5 rows)
  let headerRowIndex = -1;
  for (let i = 0; i < Math.min(matrix.length, 5); i++) {
    const row = matrix[i] ?? [];
    const normalized = row.map(normalizeHeader);
    if (normalized.some((h) => h.includes("customer") || h.includes("doctype") || h.includes("item"))) {
      headerRowIndex = i;
      break;
    }
  }

  if (headerRowIndex === -1) {
    return { rows: [], groupedDocumentsCount: 0, totalAmount: 0, totalTax: 0, validCount: 0, errorCount: 0, fatal: "Could not identify the header row in the spreadsheet." };
  }

  const rawHeaders = (matrix[headerRowIndex] ?? []).map(normalizeHeader);
  const colIndex = {
    docType: rawHeaders.findIndex((h) => h.includes("doctype") || h.includes("type")),
    entity: rawHeaders.findIndex((h) => h.includes("entity") || h.includes("issuing") || h.includes("company")),
    customer: rawHeaders.findIndex((h) => h.includes("customer") || h.includes("client") || h.includes("billto")),
    docDate: rawHeaders.findIndex((h) => h.includes("docdate") || h.includes("invoicedate") || h.includes("date")),
    dueDate: rawHeaders.findIndex((h) => h.includes("due")),
    contact: rawHeaders.findIndex((h) => h.includes("contact") || h.includes("attention")),
    email: rawHeaders.findIndex((h) => h.includes("email")),
    whatsapp: rawHeaders.findIndex((h) => h.includes("whatsapp") || h.includes("phone") || h.includes("mobile")),
    gstin: rawHeaders.findIndex((h) => h.includes("gstin") || h.includes("gstno")),
    placeOfSupply: rawHeaders.findIndex((h) => h.includes("place") || h.includes("pos") || h.includes("state")),
    item: rawHeaders.findIndex((h) => h.includes("item") || h.includes("service") || h.includes("description") || h.includes("product")),
    sac: rawHeaders.findIndex((h) => h.includes("sac") || h.includes("hsn")),
    qty: rawHeaders.findIndex((h) => h.includes("qty") || h.includes("quantity")),
    unit: rawHeaders.findIndex((h) => h.includes("unit")),
    rate: rawHeaders.findIndex((h) => h.includes("rate") || h.includes("price") || h.includes("amount")),
    discount: rawHeaders.findIndex((h) => h.includes("discount")),
    gstRate: rawHeaders.findIndex((h) => h.includes("gstrate") || h.includes("gst%")),
    remarks: rawHeaders.findIndex((h) => h.includes("remark") || h.includes("note")),
  };

  const [entitiesList, existingCustomers] = await Promise.all([
    listBillingEntities(),
    db
      .select({
        id: billingCustomers.id,
        name: billingCustomers.name,
        gstin: billingCustomers.gstin,
        stateName: billingCustomers.stateName,
        stateCode: billingCustomers.stateCode,
        email: billingCustomers.email,
        phone: billingCustomers.phone,
        contactName: billingCustomers.contactName,
      })
      .from(billingCustomers)
      .where(and(eq(billingCustomers.isActive, true), isNull(billingCustomers.deletedAt))),
  ]);

  const customerMapByName = new Map<string, typeof existingCustomers[0]>();
  for (const c of existingCustomers) {
    customerMapByName.set(c.name.trim().toLowerCase(), c);
  }

  const rows: BillingImportRowPreview[] = [];
  let totalAmount = 0;
  let totalTax = 0;
  const docGroupKeys = new Set<string>();

  for (let r = headerRowIndex + 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!row || row.every((c) => String(c ?? "").trim() === "")) continue;
    if (rows.length >= MAX_BILLING_IMPORT_ROWS) break;

    const rowNumber = r + 1;
    const errors: string[] = [];

    // Document Type: tax_invoice | proforma_invoice | quotation
    const rawType = String(row[colIndex.docType] ?? "").trim().toLowerCase().replace(/[\s-_]+/g, "");
    let docType: BillingDocType = "tax_invoice";
    if (rawType.includes("proforma")) docType = "proforma_invoice";
    else if (rawType.includes("quotation") || rawType.includes("quote")) docType = "quotation";
    else if (rawType && !rawType.includes("tax") && !rawType.includes("invoice")) {
      errors.push(`Invalid document type: "${row[colIndex.docType]}". Use Tax Invoice, Proforma Invoice, or Quotation.`);
    }

    // Entity
    const rawEntity = String(row[colIndex.entity] ?? "").trim();
    let matchedEntity = entitiesList.find(
      (e) =>
        e.id.toLowerCase() === rawEntity.toLowerCase() ||
        e.displayName.toLowerCase() === rawEntity.toLowerCase(),
    );
    if (!matchedEntity) {
      matchedEntity = entitiesList.find((e) => e.id === DEFAULT_ENTITY_ID) ?? entitiesList[0];
    }
    const entityId = matchedEntity ? matchedEntity.id : DEFAULT_ENTITY_ID;
    const entityName = matchedEntity ? matchedEntity.displayName : "Default Entity";

    // Customer
    const customerName = String(row[colIndex.customer] ?? "").trim();
    if (!customerName) {
      errors.push("Customer Name is required.");
    }
    const matchedCustomer = customerMapByName.get(customerName.toLowerCase());
    const customerId = matchedCustomer ? matchedCustomer.id : null;

    // Date
    const rawDocDate = row[colIndex.docDate];
    const docDate = parseExcelDate(rawDocDate) ?? todayISO();
    const rawDueDate = row[colIndex.dueDate];
    const dueDate = parseExcelDate(rawDueDate);

    // Customer details
    const customerContact = String(row[colIndex.contact] ?? "").trim() || (matchedCustomer?.contactName ?? null);
    const customerEmail = String(row[colIndex.email] ?? "").trim() || (matchedCustomer?.email ?? null);
    const customerWhatsapp = String(row[colIndex.whatsapp] ?? "").trim() || (matchedCustomer?.phone ?? null);
    const customerGstin = String(row[colIndex.gstin] ?? "").trim().toUpperCase() || (matchedCustomer?.gstin ?? null);
    const placeOfSupply = String(row[colIndex.placeOfSupply] ?? "").trim() || (matchedCustomer?.stateCode ?? null);

    // Item details
    const itemName = String(row[colIndex.item] ?? "").trim();
    if (!itemName) {
      errors.push("Item / Service name is required.");
    }
    const sacCode = String(row[colIndex.sac] ?? "").trim() || null;
    const qtyVal = Number(row[colIndex.qty]);
    const quantity = Number.isFinite(qtyVal) && qtyVal > 0 ? qtyVal : 1;
    const unit = String(row[colIndex.unit] ?? "").trim() || "nos";
    const rateVal = Number(row[colIndex.rate]);
    const rate = Number.isFinite(rateVal) && rateVal >= 0 ? rateVal : 0;
    if (rateVal < 0) errors.push("Rate cannot be negative.");

    const discountVal = Number(row[colIndex.discount]);
    const discountPct = Number.isFinite(discountVal) && discountVal >= 0 ? discountVal : 0;

    const gstVal = Number(row[colIndex.gstRate]);
    const gstRate = Number.isFinite(gstVal) && gstVal >= 0 ? gstVal : 18;

    const remarks = String(row[colIndex.remarks] ?? "").trim() || null;

    // Calculate line amounts
    const mode = resolveGstMode({
      sellerGstin: "27ACPPV1393L1ZQ",
      sellerStateCode: "27",
      customerStateCode: placeOfSupply || "27",
      gstApplicable: true,
    });
    const computed = computeLine(
      { quantity, rate, discountPct: discountPct || null, gstRate },
      mode,
    );

    const lineTotal = computed.lineTotal;
    const taxOnLine = computed.cgstAmount + computed.sgstAmount + computed.igstAmount;
    totalAmount += computed.amount;
    totalTax += taxOnLine;

    const groupKey = `${docType}|${entityId}|${customerName.toLowerCase()}|${docDate}`;
    docGroupKeys.add(groupKey);

    rows.push({
      rowNumber,
      docType,
      entityId,
      entityName,
      customerName,
      customerId,
      docDate,
      dueDate,
      customerContact,
      customerEmail,
      customerWhatsapp,
      customerGstin,
      placeOfSupply,
      itemName,
      sacCode,
      quantity,
      unit,
      rate,
      discountPct,
      gstRate,
      remarks,
      lineTotal,
      errors,
      ok: errors.length === 0,
    });
  }

  const validCount = rows.filter((r) => r.ok).length;
  const errorCount = rows.length - validCount;

  return {
    rows,
    groupedDocumentsCount: docGroupKeys.size,
    totalAmount,
    totalTax,
    validCount,
    errorCount,
  };
}

export interface CommitBillingImportResult {
  ok: boolean;
  documentsCreated: number;
  linesCreated: number;
  allocatedDocNumbers: string[];
  error?: string;
}

export async function commitBillingDocumentsImport(
  rows: BillingImportRowPreview[],
  actor: BillingActor,
): Promise<CommitBillingImportResult> {
  const valid = rows.filter((r) => r.ok);
  if (valid.length === 0) {
    return { ok: false, documentsCreated: 0, linesCreated: 0, allocatedDocNumbers: [], error: "No valid rows to import." };
  }

  // Pre-fetch or create customers if needed
  const uniqueCustomerNames = Array.from(new Set(valid.map((r) => r.customerName.trim())));
  const existingCustomers = await db
    .select()
    .from(billingCustomers)
    .where(and(eq(billingCustomers.isActive, true), isNull(billingCustomers.deletedAt)));
  const custMap = new Map<string, string>();
  for (const c of existingCustomers) {
    custMap.set(c.name.trim().toLowerCase(), c.id);
  }

  for (const name of uniqueCustomerNames) {
    const key = name.toLowerCase();
    if (!custMap.has(key)) {
      const sampleRow = valid.find((r) => r.customerName.trim().toLowerCase() === key);
      const [newCust] = await db
        .insert(billingCustomers)
        .values({
          name,
          contactName: sampleRow?.customerContact ?? null,
          email: sampleRow?.customerEmail ?? null,
          phone: sampleRow?.customerWhatsapp ?? null,
          whatsapp: sampleRow?.customerWhatsapp ?? null,
          gstin: sampleRow?.customerGstin ?? null,
          stateCode: sampleRow?.placeOfSupply ?? null,
          isActive: true,
        })
        .returning({ id: billingCustomers.id });
      if (newCust) {
        custMap.set(key, newCust.id);
      }
    }
  }

  type DocGroup = {
    docType: BillingDocType;
    entityId: string;
    customerName: string;
    customerId: string;
    docDate: string;
    dueDate: string | null;
    customerContact: string | null;
    customerEmail: string | null;
    customerWhatsapp: string | null;
    customerGstin: string | null;
    placeOfSupply: string | null;
    remarks: string | null;
    lines: BillingImportRowPreview[];
  };

  const groups = new Map<string, DocGroup>();
  for (const row of valid) {
    const key = `${row.docType}|${row.entityId}|${row.customerName.trim().toLowerCase()}|${row.docDate}`;
    let g = groups.get(key);
    if (!g) {
      const customerId = custMap.get(row.customerName.trim().toLowerCase())!;
      g = {
        docType: row.docType,
        entityId: row.entityId,
        customerName: row.customerName.trim(),
        customerId,
        docDate: row.docDate,
        dueDate: row.dueDate,
        customerContact: row.customerContact,
        customerEmail: row.customerEmail,
        customerWhatsapp: row.customerWhatsapp,
        customerGstin: row.customerGstin,
        placeOfSupply: row.placeOfSupply,
        remarks: row.remarks,
        lines: [],
      };
      groups.set(key, g);
    }
    g.lines.push(row);
  }

  const allocatedDocNumbers: string[] = [];
  let totalLinesCreated = 0;

  try {
    for (const group of groups.values()) {
      const lineInputs = group.lines.map((l) => ({
        id: null,
        productId: null,
        code: null,
        name: l.itemName,
        description: null,
        sacCode: l.sacCode,
        hsnCode: null,
        quantity: String(l.quantity),
        unit: l.unit,
        rate: String(l.rate),
        discountPct: l.discountPct ? String(l.discountPct) : null,
        discountAmount: "0",
        gstRate: String(l.gstRate),
      }));

      const input: BillingDocumentParsed = {
        id: null,
        sourceDocumentId: null,
        docType: group.docType,
        entityId: group.entityId,
        docDate: group.docDate,
        dueDate: group.dueDate,
        customerId: group.customerId,
        customerName: group.customerName,
        customerContactName: group.customerContact,
        customerEmail: group.customerEmail,
        customerWhatsapp: group.customerWhatsapp,
        customerGstin: group.customerGstin,
        placeOfSupplyCode: group.placeOfSupply,
        placeOfSupplyState: null,
        serviceDescription: group.lines[0]?.itemName ?? null,
        sacCode: group.lines[0]?.sacCode ?? null,
        paymentTermsId: null,
        paymentTermsLabel: null,
        remarks: group.remarks,
        gstApplicable: true,
        isReverseCharge: false,
        isExempt: false,
        lines: lineInputs,
      };

      const saveRes = await saveBillingDocument(input, actor);
      if (!saveRes.ok) {
        throw new Error(saveRes.error);
      }

      totalLinesCreated += lineInputs.length;

      // Immediately generate (allocate document number)
      const genRes = await generateBillingDocument(saveRes.id, actor);
      if (!genRes.ok) {
        throw new Error(genRes.error);
      }
      allocatedDocNumbers.push(genRes.docNo);
    }

    return {
      ok: true,
      documentsCreated: groups.size,
      linesCreated: totalLinesCreated,
      allocatedDocNumbers,
    };
  } catch (err) {
    return {
      ok: false,
      documentsCreated: 0,
      linesCreated: 0,
      allocatedDocNumbers: [],
      error: err instanceof Error ? err.message : "Failed to import billing documents.",
    };
  }
}
