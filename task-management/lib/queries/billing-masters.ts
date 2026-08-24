import "server-only";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  billingCodes,
  billingCustomers,
  billingIssuers,
  billingInvoices,
  billingSacCodes,
  billingServiceSacCodes,
  billingServices,
} from "@/db/schema";

/**
 * Reads for the Billing MASTERS — entities, customers, codes, SAC codes and the
 * service catalogue. Kept apart from `billing-invoices.ts` (the document reads)
 * because the invoice editor loads all of these once, on every open, and they
 * are small, stable and cacheable in a way invoice lists are not.
 */

export interface EntityOption {
  id: string;
  name: string;
  legalName: string;
  isGstRegistered: boolean;
  gstin: string | null;
  pan: string | null;
  address: string | null;
  state: string | null;
  stateCode: string | null;
  bankName: string | null;
  bankAccountNo: string | null;
  bankIfsc: string | null;
  bankBranch: string | null;
  interestTerms: string | null;
  tdsNote: string | null;
  signatureLabel: string | null;
}

export async function listBillingEntities(includeInactive = false): Promise<EntityOption[]> {
  const rows = await db
    .select({
      id: billingIssuers.id,
      name: billingIssuers.name,
      legalName: billingIssuers.legalName,
      isGstRegistered: billingIssuers.isGstRegistered,
      gstin: billingIssuers.gstin,
      pan: billingIssuers.pan,
      address: billingIssuers.address,
      state: billingIssuers.state,
      stateCode: billingIssuers.stateCode,
      bankName: billingIssuers.bankName,
      bankAccountNo: billingIssuers.bankAccountNo,
      bankIfsc: billingIssuers.bankIfsc,
      bankBranch: billingIssuers.bankBranch,
      interestTerms: billingIssuers.interestTerms,
      tdsNote: billingIssuers.tdsNote,
      signatureLabel: billingIssuers.signatureLabel,
      isActive: billingIssuers.isActive,
    })
    .from(billingIssuers)
    .orderBy(asc(billingIssuers.sortOrder), asc(billingIssuers.name));

  return rows.filter((r) => includeInactive || r.isActive);
}

export interface CustomerRow {
  id: string;
  name: string;
  kindAttn: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  stateCode: string | null;
  pincode: string | null;
  gstin: string | null;
  pan: string | null;
  contactPerson: string | null;
  contactNo: string | null;
  email: string | null;
  notes: string | null;
  isActive: boolean;
  /** Billing history rollup — how the master doubles as a customer ledger. */
  invoiceCount: number;
  billedTotal: string;
  lastInvoiceDate: string | null;
}

/**
 * The Customer Master list, WITH each customer's billing history rolled up in
 * the same round-trip. The rollup counts only tax invoices that were actually
 * issued: drafts and cancellations are not revenue, and proformas would
 * double-count a converted pair.
 */
export async function listBillingCustomers(includeInactive = true): Promise<CustomerRow[]> {
  const billed = db
    .select({
      customerId: billingInvoices.customerId,
      invoiceCount: sql<number>`count(*)::int`.as("invoice_count"),
      billedTotal: sql<string>`coalesce(sum(${billingInvoices.total}), 0)::text`.as("billed_total"),
      lastInvoiceDate: sql<string | null>`max(${billingInvoices.invoiceDate})::text`.as(
        "last_invoice_date",
      ),
    })
    .from(billingInvoices)
    .where(
      and(
        eq(billingInvoices.docType, "tax"),
        sql`${billingInvoices.status} NOT IN ('draft', 'cancelled')`,
      ),
    )
    .groupBy(billingInvoices.customerId)
    .as("billed");

  const rows = await db
    .select({
      id: billingCustomers.id,
      name: billingCustomers.name,
      kindAttn: billingCustomers.kindAttn,
      address: billingCustomers.address,
      city: billingCustomers.city,
      state: billingCustomers.state,
      stateCode: billingCustomers.stateCode,
      pincode: billingCustomers.pincode,
      gstin: billingCustomers.gstin,
      pan: billingCustomers.pan,
      contactPerson: billingCustomers.contactPerson,
      contactNo: billingCustomers.contactNo,
      email: billingCustomers.email,
      notes: billingCustomers.notes,
      isActive: billingCustomers.isActive,
      invoiceCount: billed.invoiceCount,
      billedTotal: billed.billedTotal,
      lastInvoiceDate: billed.lastInvoiceDate,
    })
    .from(billingCustomers)
    .leftJoin(billed, eq(billed.customerId, billingCustomers.id))
    .orderBy(asc(billingCustomers.name));

  return rows
    .filter((r) => includeInactive || r.isActive)
    .map((r) => ({
      ...r,
      invoiceCount: r.invoiceCount ?? 0,
      billedTotal: r.billedTotal ?? "0",
    }));
}

export async function getBillingCustomer(id: string): Promise<CustomerRow | null> {
  const all = await listBillingCustomers(true);
  return all.find((c) => c.id === id) ?? null;
}

export interface CodeRow {
  id: string;
  key: string;
  label: string;
  proformaCode: string;
  taxCode: string;
  isActive: boolean;
  sortOrder: number;
}

export async function listBillingCodes(includeInactive = false): Promise<CodeRow[]> {
  const rows = await db
    .select()
    .from(billingCodes)
    .orderBy(asc(billingCodes.sortOrder), asc(billingCodes.key));
  return rows
    .filter((r) => includeInactive || r.isActive)
    .map((r) => ({
      id: r.id,
      key: r.key,
      label: r.label,
      proformaCode: r.proformaCode,
      taxCode: r.taxCode,
      isActive: r.isActive,
      sortOrder: r.sortOrder,
    }));
}

export interface SacRow {
  id: string;
  code: string;
  description: string;
  isActive: boolean;
  sortOrder: number;
}

export async function listSacCodes(includeInactive = false): Promise<SacRow[]> {
  const rows = await db
    .select()
    .from(billingSacCodes)
    .orderBy(asc(billingSacCodes.sortOrder), asc(billingSacCodes.code));
  return rows
    .filter((r) => includeInactive || r.isActive)
    .map((r) => ({
      id: r.id,
      code: r.code,
      description: r.description,
      isActive: r.isActive,
      sortOrder: r.sortOrder,
    }));
}

export interface ServiceNode {
  id: string;
  name: string;
  description: string | null;
  sacCodeId: string | null;
  sacCode: string | null;
  /** SACs this service offers. Empty ⇒ the UI offers every active SAC. */
  sacCodeIds: string[];
  isActive: boolean;
  sortOrder: number;
  children: ServiceNode[];
}

/**
 * The service catalogue as a ONE-LEVEL tree: parents ("Fees for WMS") each
 * holding their module sub-items (M1…M5). Assembled in memory from two flat
 * reads rather than a recursive CTE — the catalogue is a few dozen rows, and a
 * plain sort is far easier to reason about than `WITH RECURSIVE`.
 */
export async function listServiceCatalogue(includeInactive = false): Promise<ServiceNode[]> {
  const [rows, links] = await Promise.all([
    db
      .select({
        id: billingServices.id,
        parentId: billingServices.parentId,
        name: billingServices.name,
        description: billingServices.description,
        sacCodeId: billingServices.sacCodeId,
        sacCode: billingSacCodes.code,
        isActive: billingServices.isActive,
        sortOrder: billingServices.sortOrder,
      })
      .from(billingServices)
      .leftJoin(billingSacCodes, eq(billingSacCodes.id, billingServices.sacCodeId))
      .orderBy(asc(billingServices.sortOrder), asc(billingServices.name)),
    db.select().from(billingServiceSacCodes),
  ]);

  const sacsByService = new Map<string, string[]>();
  for (const l of links) {
    const list = sacsByService.get(l.serviceId) ?? [];
    list.push(l.sacCodeId);
    sacsByService.set(l.serviceId, list);
  }

  const visible = rows.filter((r) => includeInactive || r.isActive);
  const toNode = (r: (typeof visible)[number]): ServiceNode => ({
    id: r.id,
    name: r.name,
    description: r.description,
    sacCodeId: r.sacCodeId,
    sacCode: r.sacCode,
    sacCodeIds: sacsByService.get(r.id) ?? [],
    isActive: r.isActive,
    sortOrder: r.sortOrder,
    children: [],
  });

  const parents = visible.filter((r) => r.parentId === null).map(toNode);
  const byId = new Map(parents.map((p) => [p.id, p]));
  for (const r of visible) {
    if (!r.parentId) continue;
    byId.get(r.parentId)?.children.push(toNode(r));
  }
  return parents;
}

/** Only the parents, for the admin "parent service" picker. */
export async function listParentServices(): Promise<{ id: string; name: string }[]> {
  return db
    .select({ id: billingServices.id, name: billingServices.name })
    .from(billingServices)
    .where(isNull(billingServices.parentId))
    .orderBy(asc(billingServices.sortOrder), asc(billingServices.name));
}

/** Everything the invoice editor needs, in one parallel load. */
export async function loadInvoiceFormData() {
  const [entities, customers, codes, services, sacCodes] = await Promise.all([
    listBillingEntities(),
    listBillingCustomers(false),
    listBillingCodes(),
    listServiceCatalogue(),
    listSacCodes(),
  ]);
  return { entities, customers, codes, services, sacCodes };
}
