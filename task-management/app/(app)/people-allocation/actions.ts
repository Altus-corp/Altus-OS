"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  paPeople,
  paEntries,
  paCalls,
  paAmbassadors,
  hhAccessGrants,
  hhAccessActivity,
} from "@/db/schema";
import { and, lt, eq as eqOp } from "drizzle-orm";
import { canAddPerson, canEditPerson, canDeleteParticipant } from "@/lib/hh/access";
import { requireUser } from "@/lib/auth/current";
import { rateLimitOrError } from "@/lib/rate-limit";
import {
  ALLOCATION_CATEGORIES,
  HH_BATCHED_SECTIONS,
  HH_DAYS,
  hhAccessRole,
  hhAccessSections,
  HH_ACCESS_SECTIONS,
  HH_ACCESS_MODULES,
} from "@/db/enums";

/** Hand-holding writes. Each action does one small, independent thing. */

type Result<T = unknown> = ({ ok: true } & T) | { ok: false; error: string };

const fail = (e: unknown): string => (e as Error)?.message ?? "Something went wrong";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SECTIONS: readonly string[] = ALLOCATION_CATEGORIES.map((c) => c.code);

async function guard() {
  const me = await requireUser();
  return rateLimitOrError(me.id) ?? null;
}

/**
 * Add a person to a roster by name. `kind` decides which tab they land on, and
 * therefore which sections they can hold.
 */
export async function addPerson(input: { name: string; kind: string }): Promise<Result<{ id: string }>> {
  const me = await requireUser();
  const limited = rateLimitOrError(me.id);
  if (limited) return limited;
  if (!(await canAddPerson(me))) return { ok: false, error: "Only Admin, HR or Ruchita can add a person" };
  const name = (input.name ?? "").trim();
  if (!name) return { ok: false, error: "Enter a name" };
  const kind = input.kind === "intern" ? "intern" : "employee";
  try {
    const [row] = await db.insert(paPeople).values({ name, kind }).returning({ id: paPeople.id });
    revalidatePath("/people-allocation");
    return { ok: true, id: row!.id };
  } catch (e) {
    return { ok: false, error: fail(e) };
  }
}

/**
 * Remove a person from a roster. Admin only, because Postgres cascades the
 * delete through their entries and calls — this is not an undo-able tidy-up.
 */
export async function removePerson(id: string): Promise<Result> {
  const me = await requireUser();
  const limited = rateLimitOrError(me.id);
  if (limited) return limited;
  if (!canEditPerson(me)) return { ok: false, error: "Only Admin or Ruchita can delete a person" };
  try {
    await db.delete(paPeople).where(eq(paPeople.id, id));
    revalidatePath("/people-allocation");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: fail(e) };
  }
}

/** Add one row under a person's section. */
export interface WeeklyCallInput {
  callType: string;
  day: string;
  durationMin: number;
}

/**
 * `personId` when the row is added under an already-open person; otherwise
 * `personName` + `personKind`, which the Add dialog sends because it now names
 * the person itself. A name not yet on the roster is CREATED rather than
 * refused — the Add flow has to stand on its own, without a prior selection.
 */
export async function addEntry(input: {
  personId?: string;
  personName?: string;
  personKind?: string;
  section: string;
  name: string;
  batchNo?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  calls?: WeeklyCallInput[];
}): Promise<Result<{ id: string }>> {
  const limited = await guard();
  if (limited) return limited;

  const name = (input.name ?? "").trim();
  if (!name) return { ok: false, error: "Name is required" };
  if (!SECTIONS.includes(input.section)) return { ok: false, error: "Unknown section" };

  try {
    let personId = input.personId ?? "";
    if (personId) {
      const [person] = await db.select().from(paPeople).where(eq(paPeople.id, personId)).limit(1);
      if (!person) return { ok: false, error: "That person is no longer on the roster" };
    } else {
      // Resolve the dialog's own Employee/Intern pick: reuse the roster row if
      // this name is already there, and add it if not. Matching on name AND
      // kind means an employee and an intern may share a first name without
      // one being filed under the other.
      const pName = (input.personName ?? "").trim();
      if (!pName) return { ok: false, error: "Select an employee or intern" };
      const kind = input.personKind === "intern" ? "intern" : "employee";
      const [existing] = await db
        .select()
        .from(paPeople)
        .where(and(eqOp(paPeople.name, pName), eqOp(paPeople.kind, kind)))
        .limit(1);
      if (existing) personId = existing.id;
      else {
        const [created] = await db
          .insert(paPeople)
          .values({ name: pName, kind })
          .returning({ id: paPeople.id });
        personId = created!.id;
      }
    }

    for (const [label, v] of [["Start Date", input.startDate], ["End Date", input.endDate]] as const) {
      if (v && !DATE_RE.test(v)) return { ok: false, error: `${label} must be a full date` };
    }

    const [row] = await db
      .insert(paEntries)
      .values({
        personId,
        section: input.section,
        name,
        // Batch No. belongs to PS and BSS only; ignored elsewhere rather than
        // stored against a product that has no batches.
        batchNo: HH_BATCHED_SECTIONS.includes(input.section) ? input.batchNo?.trim() || null : null,
        startDate: input.startDate || null,
        endDate: input.endDate || null,
      })
      .returning({ id: paEntries.id });

    const calls = (input.calls ?? []).filter((c) => c.callType && c.day);
    if (calls.length > 0) {
      await db.insert(paCalls).values(
        calls.map((c, i) => ({
          entryId: row!.id,
          seq: i + 1,
          callType: c.callType,
          day: c.day,
          durationMin: Number.isFinite(c.durationMin) ? Math.max(0, Math.trunc(c.durationMin)) : 0,
        })),
      );
    }
    revalidatePath("/people-allocation");
    return { ok: true, id: row!.id };
  } catch (e) {
    return { ok: false, error: fail(e) };
  }
}

/** Put a row on hold, or take it off. On-hold rows leave the counts and hours. */
export async function setEntryHold(id: string, onHold: boolean): Promise<Result> {
  const limited = await guard();
  if (limited) return limited;
  try {
    await db.update(paEntries).set({ onHold, updatedAt: new Date() }).where(eq(paEntries.id, id));
    revalidatePath("/people-allocation");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: fail(e) };
  }
}

/**
 * Remove entries whose batch is over — an End Date strictly in the past.
 *
 * Run on page load rather than by cron: the module is the only reader, so the
 * sweep is cheap and there is nowhere for a stale row to be seen first.
 */
export async function sweepExpiredEntries(): Promise<Result<{ removed: number }>> {
  await requireUser();
  try {
    const today = new Date().toISOString().slice(0, 10);
    const gone = await db
      .delete(paEntries)
      .where(and(lt(paEntries.endDate, today), eqOp(paEntries.onHold, false)))
      .returning({ id: paEntries.id });
    if (gone.length) revalidatePath("/people-allocation");
    return { ok: true, removed: gone.length };
  } catch (e) {
    return { ok: false, error: fail(e) };
  }
}

export async function removeEntry(id: string): Promise<Result> {
  const limited = await guard();
  if (limited) return limited;
  try {
    await db.delete(paEntries).where(eq(paEntries.id, id));
    revalidatePath("/people-allocation");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: fail(e) };
  }
}

// ── Ambassadors (their own list) ───────────────────────────────────────────

/**
 * Ambassadors take the same Add form as participants — Product Name is the one
 * difference, being a multi-select here. Their weekly calls live in the same
 * pa_calls table, hung off ambassador_id instead of entry_id.
 */
export async function upsertAmbassador(input: {
  id?: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  notes?: string | null;
  products?: string[];
  batchNo?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  calls?: WeeklyCallInput[];
}): Promise<Result<{ id: string }>> {
  const limited = await guard();
  if (limited) return limited;
  const name = (input.name ?? "").trim();
  if (!name) return { ok: false, error: "Ambassador name is required" };

  const products = (input.products ?? []).filter((c) => SECTIONS.includes(c));
  for (const [label, v] of [["Start Date", input.startDate], ["End Date", input.endDate]] as const) {
    if (v && !DATE_RE.test(v)) return { ok: false, error: `${label} must be a full date` };
  }

  const values = {
    name,
    email: input.email?.trim() || null,
    phone: input.phone?.trim() || null,
    notes: input.notes?.trim() || null,
    products,
    // Batch No. only means something for PS and BSS, as everywhere else.
    batchNo: products.some((c) => HH_BATCHED_SECTIONS.includes(c)) ? input.batchNo?.trim() || null : null,
    startDate: input.startDate || null,
    endDate: input.endDate || null,
  };

  try {
    let id = input.id ?? "";
    if (id) {
      await db.update(paAmbassadors).set({ ...values, updatedAt: new Date() }).where(eq(paAmbassadors.id, id));
    } else {
      const [row] = await db.insert(paAmbassadors).values(values).returning({ id: paAmbassadors.id });
      id = row!.id;
    }

    // Calls are replaced wholesale — the form always submits the full set.
    if (input.calls) {
      await db.delete(paCalls).where(eq(paCalls.ambassadorId, id));
      const calls = input.calls.filter((c) => c.callType && c.day);
      if (calls.length > 0) {
        await db.insert(paCalls).values(
          calls.map((c, i) => ({
            ambassadorId: id,
            seq: i + 1,
            callType: c.callType,
            day: c.day,
            durationMin: Number.isFinite(c.durationMin) ? Math.max(0, Math.trunc(c.durationMin)) : 0,
          })),
        );
      }
    }

    revalidatePath("/people-allocation/ambassadors");
    revalidatePath("/people-allocation");
    return { ok: true, id };
  } catch (e) {
    return { ok: false, error: fail(e) };
  }
}

/** Put an ambassador on hold, or take them off it. */
export async function setAmbassadorHold(id: string, onHold: boolean): Promise<Result> {
  const limited = await guard();
  if (limited) return limited;
  try {
    await db.update(paAmbassadors).set({ onHold, updatedAt: new Date() }).where(eq(paAmbassadors.id, id));
    revalidatePath("/people-allocation/ambassadors");
    revalidatePath("/people-allocation");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: fail(e) };
  }
}

export async function removeAmbassador(id: string): Promise<Result> {
  const limited = await guard();
  if (limited) return limited;
  try {
    await db.delete(paAmbassadors).where(eq(paAmbassadors.id, id));
    revalidatePath("/people-allocation/ambassadors");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: fail(e) };
  }
}

// ── Access / Permissions ───────────────────────────────────────────────────

/**
 * Record a grant from the Access dialog.
 *
 * Admin only — changing who may do what is itself an admin act. The role matrix
 * is not negotiable here either: an action the role does not carry is refused,
 * so no save can hand HR the delete button.
 */
export async function saveAccessGrant(input: {
  role: string;
  module: string;
  section: string;
  action: string;
  description?: string | null;
}): Promise<Result> {
  const me = await requireUser();
  const limited = rateLimitOrError(me.id);
  if (limited) return limited;
  if (!canEditPerson(me)) return { ok: false, error: "Only Admin or Ruchita can change access" };

  const role = hhAccessRole(input.role);
  if (role.code !== input.role) return { ok: false, error: "Unknown role" };
  if (!hhAccessSections(input.module).some((sec) => sec.code === input.section)) {
    return { ok: false, error: "Pick a module and a section" };
  }
  if (!role.actions.includes(input.action)) {
    return { ok: false, error: `${role.label} cannot be granted ${input.action}` };
  }

  const description = (input.description ?? "").trim().slice(0, 250) || null;
  try {
    await db
      .insert(hhAccessGrants)
      .values({ role: role.code, module: input.module, section: input.section, action: input.action, description, createdBy: me.id })
      .onConflictDoUpdate({
        target: [hhAccessGrants.role, hhAccessGrants.module, hhAccessGrants.section, hhAccessGrants.action],
        set: { description, updatedAt: new Date() },
      });
    revalidatePath("/people-allocation");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: fail(e) };
  }
}

/**
 * Append rows to the Access Activity log.
 *
 * Admin only, and the role matrix still holds: an action a role does not carry
 * cannot be logged against it, so the log can never claim HR deleted someone.
 */
export async function addAccessActivity(
  rows: {
    role: string;
    module: string;
    section: string;
    personName: string;
    action: string;
    description?: string | null;
  }[],
): Promise<Result<{ added: number }>> {
  const me = await requireUser();
  const limited = rateLimitOrError(me.id);
  if (limited) return limited;
  if (!canEditPerson(me)) return { ok: false, error: "Only Admin or Ruchita can change access" };
  if (rows.length === 0) return { ok: true, added: 0 };

  for (const r of rows) {
    const role = hhAccessRole(r.role);
    if (role.code !== r.role) return { ok: false, error: "Unknown role" };
    // Module and section are independent choices, so they are checked apart.
    if (!HH_ACCESS_MODULES.some((m) => m.code === r.module)) return { ok: false, error: "Pick a module" };
    if (!HH_ACCESS_SECTIONS.some((sec) => sec.code === r.section)) return { ok: false, error: "Pick a section" };
    if (!role.actions.includes(r.action)) {
      return { ok: false, error: `${role.label} cannot be granted ${r.action}` };
    }
    if (!r.personName.trim()) return { ok: false, error: "Select a person" };
  }

  // The form no longer asks for a Date or a Day, so the row is stamped with
  // when it was actually saved — one source of truth instead of a typed date
  // that could disagree with the timestamp beside it.
  const now = new Date();
  const occurredOn = now.toISOString().slice(0, 10);
  const day = HH_DAYS[now.getDay() === 0 ? 6 : now.getDay() - 1]!.code;

  try {
    await db.insert(hhAccessActivity).values(
      rows.map((r) => ({
        role: r.role,
        module: r.module,
        section: r.section,
        personName: r.personName.trim(),
        action: r.action,
        occurredOn,
        day,
        description: (r.description ?? "").trim().slice(0, 250) || null,
        createdBy: me.id,
      })),
    );
    revalidatePath("/people-allocation");
    return { ok: true, added: rows.length };
  } catch (e) {
    return { ok: false, error: fail(e) };
  }
}

/** The Manage column's only action. */
export async function removeAccessActivity(id: string): Promise<Result> {
  const me = await requireUser();
  const limited = rateLimitOrError(me.id);
  if (limited) return limited;
  if (!canEditPerson(me)) return { ok: false, error: "Only Admin or Ruchita can change access" };
  try {
    await db.delete(hhAccessActivity).where(eq(hhAccessActivity.id, id));
    revalidatePath("/people-allocation");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: fail(e) };
  }
}

/**
 * Set the weekday a participant sits on, from the All Participants list.
 * Editing the day is ordinary working use, so it is not gated the way deleting
 * is — only the value is checked.
 */
export async function setParticipantDay(id: string, day: string): Promise<Result> {
  const limited = await guard();
  if (limited) return limited;
  if (day && !HH_DAYS.some((d) => d.code === day)) return { ok: false, error: "Pick a day" };
  try {
    await db
      .update(paEntries)
      .set({ day: day || null, updatedAt: new Date() })
      .where(eq(paEntries.id, id));
    revalidatePath("/people-allocation/participants");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: fail(e) };
  }
}

/**
 * Set the Product a participant sits under, from the All Participants list.
 * "" clears it back to unassigned rather than guessing on the user's behalf.
 */
export async function setParticipantProduct(id: string, section: string): Promise<Result> {
  const limited = await guard();
  if (limited) return limited;
  if (section && !SECTIONS.includes(section)) return { ok: false, error: "Unknown product" };
  try {
    await db
      .update(paEntries)
      .set({ section: section || null, updatedAt: new Date() })
      .where(eq(paEntries.id, id));
    revalidatePath("/people-allocation/participants");
    revalidatePath("/people-allocation");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: fail(e) };
  }
}

/**
 * Delete a participant — Manan and Ruchita only, PS and BSS included.
 *
 * Enforced here and not merely hidden in the UI: a hidden button is a courtesy,
 * and this action is reachable without one.
 */
export async function deleteParticipant(id: string): Promise<Result> {
  const me = await requireUser();
  const limited = rateLimitOrError(me.id);
  if (limited) return limited;
  if (!canDeleteParticipant(me)) {
    return { ok: false, error: "Only Manan and Ruchita can delete participants" };
  }
  try {
    await db.delete(paEntries).where(eq(paEntries.id, id));
    revalidatePath("/people-allocation/participants");
    revalidatePath("/people-allocation");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: fail(e) };
  }
}
