"use server";

import { revalidatePath } from "next/cache";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  billingCodes,
  billingIssuers,
  billingSacCodes,
  billingServiceSacCodes,
  billingServices,
} from "@/db/schema";
import { requireAdmin } from "@/lib/auth/current";
import { rateLimitOrError } from "@/lib/rate-limit";
import {
  BillingCodeSchema,
  EntitySchema,
  SacCodeSchema,
  ServiceSchema,
} from "@/lib/validators/billing";

/**
 * Admin Panel → Billing settings.
 *
 * Owns the four configurable lists the billing module reads:
 *   • Code Settings   — the fixed number prefix per service line, PI and TI.
 *   • Billing Entities— who issues the invoice, and the whole printed footer.
 *   • SAC Codes       — the SAC roster.
 *   • Services        — the service-description tree (parents + module sub-items).
 *
 * Nothing here HARD-DELETES. Every one of these rows is referenced by issued
 * invoices (by snapshot, or by a SET NULL soft pointer), so removal is always
 * deactivation — the historical document must keep rendering.
 */

export type ActionResult<T = unknown> = ({ ok: true } & T) | { ok: false; error: string };

const PATHS = ["/admin/billing-settings", "/billing"];
function revalidate(): void {
  for (const p of PATHS) revalidatePath(p);
}

function fail(error: string): ActionResult<never> {
  return { ok: false, error };
}
function firstIssue(err: { issues: { message: string }[] }): string {
  return err.issues[0]?.message ?? "Those details aren't valid.";
}

async function guard(): Promise<{ error: string } | null> {
  const me = await requireAdmin();
  return rateLimitOrError(me.id, "write");
}

/* ── Code settings ───────────────────────────────────────────────────────── */

export async function upsertBillingCode(
  id: string | null,
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const limited = await guard();
  if (limited) return fail(limited.error);

  const parsed = BillingCodeSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const values = parsed.data;

  // Two service lines sharing a prefix within the same document series would
  // make two different invoices claim the same number. Caught here rather than
  // by the invoice unique index, where the error arrives far too late.
  const clash = await db
    .select({ id: billingCodes.id, key: billingCodes.key })
    .from(billingCodes)
    .where(
      and(
        sql`${billingCodes.isActive}`,
        sql`(${billingCodes.proformaCode} = ${values.proformaCode} OR ${billingCodes.taxCode} = ${values.taxCode})`,
        id ? sql`${billingCodes.id} <> ${id}` : sql`true`,
      ),
    );
  if (clash.length) {
    return fail(`Code ${values.proformaCode}/${values.taxCode} is already used by ${clash[0]!.key}.`);
  }

  try {
    if (id) {
      await db.update(billingCodes).set({ ...values, updatedAt: new Date() }).where(eq(billingCodes.id, id));
      revalidate();
      return { ok: true, id };
    }
    const [row] = await db.insert(billingCodes).values(values).returning({ id: billingCodes.id });
    if (!row) return fail("The code could not be saved.");
    revalidate();
    return { ok: true, id: row.id };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("billing_codes_key_unique") || msg.includes("duplicate key")) {
      return fail(`A code with the key "${values.key}" already exists.`);
    }
    return fail("The code could not be saved.");
  }
}

export async function setBillingCodeActive(id: string, isActive: boolean): Promise<ActionResult> {
  const limited = await guard();
  if (limited) return fail(limited.error);
  await db.update(billingCodes).set({ isActive, updatedAt: new Date() }).where(eq(billingCodes.id, id));
  revalidate();
  return { ok: true };
}

/* ── Billing entities ────────────────────────────────────────────────────── */

export async function upsertBillingEntity(
  id: string | null,
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const limited = await guard();
  if (limited) return fail(limited.error);

  const parsed = EntitySchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const values = parsed.data;

  // A GST-registered issuer without a GSTIN would produce tax invoices with an
  // empty GSTIN box — invalid, and rejected by any buyer's accounts team.
  if (values.isGstRegistered && !values.gstin) {
    return fail("A GST-registered entity needs a GSTIN.");
  }

  try {
    if (id) {
      await db.update(billingIssuers).set({ ...values, updatedAt: new Date() }).where(eq(billingIssuers.id, id));
      revalidate();
      return { ok: true, id };
    }
    const [row] = await db.insert(billingIssuers).values(values).returning({ id: billingIssuers.id });
    if (!row) return fail("The entity could not be saved.");
    revalidate();
    return { ok: true, id: row.id };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("duplicate key")) return fail(`An entity named "${values.name}" already exists.`);
    return fail("The entity could not be saved.");
  }
}

/* ── SAC codes ───────────────────────────────────────────────────────────── */

export async function upsertSacCode(
  id: string | null,
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const limited = await guard();
  if (limited) return fail(limited.error);

  const parsed = SacCodeSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));

  try {
    if (id) {
      await db.update(billingSacCodes).set({ ...parsed.data, updatedAt: new Date() }).where(eq(billingSacCodes.id, id));
      revalidate();
      return { ok: true, id };
    }
    const [row] = await db.insert(billingSacCodes).values(parsed.data).returning({ id: billingSacCodes.id });
    if (!row) return fail("The SAC code could not be saved.");
    revalidate();
    return { ok: true, id: row.id };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("duplicate key")) return fail(`SAC ${parsed.data.code} already exists.`);
    return fail("The SAC code could not be saved.");
  }
}

export async function setSacCodeActive(id: string, isActive: boolean): Promise<ActionResult> {
  const limited = await guard();
  if (limited) return fail(limited.error);
  await db.update(billingSacCodes).set({ isActive, updatedAt: new Date() }).where(eq(billingSacCodes.id, id));
  revalidate();
  return { ok: true };
}

/* ── Service catalogue ───────────────────────────────────────────────────── */

export async function upsertService(
  id: string | null,
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const limited = await guard();
  if (limited) return fail(limited.error);

  const parsed = ServiceSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { sacCodeIds, ...values } = parsed.data;

  // Depth cap: a sub-item may not itself become a parent. The invoice editor
  // renders exactly one service dropdown plus one sub-dropdown, so a third
  // level would be invisible in the UI and silently unusable.
  if (values.parentId) {
    const [parent] = await db
      .select({ parentId: billingServices.parentId })
      .from(billingServices)
      .where(eq(billingServices.id, values.parentId));
    if (!parent) return fail("That parent service no longer exists.");
    if (parent.parentId) return fail("Services nest one level only — pick a top-level parent.");
  }
  if (id && values.parentId === id) return fail("A service cannot be its own parent.");
  if (id && values.parentId) {
    // Nesting a service that ALREADY has sub-items would create a third level,
    // which the editor cannot render — its children would become unreachable.
    const [child] = await db
      .select({ id: billingServices.id })
      .from(billingServices)
      .where(eq(billingServices.parentId, id))
      .limit(1);
    if (child) return fail("This service has sub-items — move them out before nesting it.");
  }

  try {
    const savedId = await db.transaction(async (tx) => {
      let rowId = id;
      if (rowId) {
        await tx.update(billingServices).set({ ...values, updatedAt: new Date() }).where(eq(billingServices.id, rowId));
      } else {
        const [row] = await tx.insert(billingServices).values(values).returning({ id: billingServices.id });
        if (!row) throw new Error("The service could not be saved.");
        rowId = row.id;
      }

      // Replace the SAC allow-list wholesale — simpler and safer than diffing,
      // and the set is at most a handful of rows.
      await tx.delete(billingServiceSacCodes).where(eq(billingServiceSacCodes.serviceId, rowId));
      if (sacCodeIds.length) {
        await tx
          .insert(billingServiceSacCodes)
          .values(sacCodeIds.map((sacCodeId) => ({ serviceId: rowId!, sacCodeId })));
      }
      return rowId;
    });

    revalidate();
    return { ok: true, id: savedId };
  } catch (err) {
    return fail(err instanceof Error ? err.message : "The service could not be saved.");
  }
}

export async function setServiceActive(id: string, isActive: boolean): Promise<ActionResult> {
  const limited = await guard();
  if (limited) return fail(limited.error);

  await db.transaction(async (tx) => {
    await tx.update(billingServices).set({ isActive, updatedAt: new Date() }).where(eq(billingServices.id, id));
    // Deactivating a parent must take its modules with it, or the sub-dropdown
    // would still offer children of a service nobody can pick.
    if (!isActive) {
      await tx.update(billingServices).set({ isActive, updatedAt: new Date() }).where(eq(billingServices.parentId, id));
    }
  });

  revalidate();
  return { ok: true };
}

/** Parents only, for the admin form's "nest under" picker. */
export async function listServiceParents() {
  await requireAdmin();
  return db
    .select({ id: billingServices.id, name: billingServices.name })
    .from(billingServices)
    .where(isNull(billingServices.parentId));
}
