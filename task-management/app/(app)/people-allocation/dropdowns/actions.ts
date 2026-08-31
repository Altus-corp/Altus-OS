"use server";

import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { hhOptions } from "@/db/schema";
import { requireUser } from "@/lib/auth/current";
import { rateLimitOrError } from "@/lib/rate-limit";
import { canEditPerson } from "@/lib/hh/access";
import { HH_OPTION_SET_KEYS, defaultsFor } from "@/lib/queries/hh-options";

/**
 * Writes for the managed dropdown lists.
 *
 * Every write MATERIALISES the set first: while a list has no stored rows it is
 * still reading the code defaults, so adding one option without copying the
 * others in would leave a dropdown containing exactly that one option. Copy
 * first, then edit — see materialise().
 */

type Result<T = unknown> = ({ ok: true } & T) | { ok: false; error: string };

const fail = (e: unknown): string => (e as Error)?.message ?? "Something went wrong";

/** Editing the lists is Admin and Ruchita, as with everything else here. */
async function guard() {
  const me = await requireUser();
  const limited = rateLimitOrError(me.id);
  if (limited) return { limited, me };
  if (!canEditPerson(me)) {
    return { limited: { ok: false as const, error: "Only Admin or Ruchita can change these lists" }, me };
  }
  return { limited: null, me };
}

/** Copy the code defaults in, once, so an edit has something to edit. */
async function materialise(setKey: string, createdById: string) {
  // `?? 0` because an aggregate's row is typed as possibly-absent here: a
  // missing count means nothing is stored, which is exactly the copy-in case.
  const counted = (await db
    .select({ n: sql<number>`count(*)::int` })
    .from(hhOptions)
    .where(eq(hhOptions.setKey, setKey))) as { n: number }[];
  if ((counted[0]?.n ?? 0) > 0) return;
  const defaults = defaultsFor(setKey);
  if (defaults.length === 0) return;
  await db.insert(hhOptions).values(
    defaults.map((o, i) => ({
      setKey,
      code: o.code,
      label: o.label,
      sortOrder: i,
      isActive: true,
      createdById,
    })),
  );
}

function knownSet(setKey: string) {
  return HH_OPTION_SET_KEYS.includes(setKey);
}

export async function addOption(setKey: string, label: string): Promise<Result> {
  const { limited, me } = await guard();
  if (limited) return limited;
  if (!knownSet(setKey)) return { ok: false, error: "Unknown list" };

  const text = (label ?? "").trim();
  if (!text) return { ok: false, error: "Enter a name for the option" };

  try {
    await materialise(setKey, me.id);
    // The code is derived from the label ONCE, at creation: it is what rows
    // store, so it must not follow later renames.
    const code = text.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || text;
    const tail = (await db
      .select({ next: sql<number>`coalesce(max(${hhOptions.sortOrder}), -1) + 1` })
      .from(hhOptions)
      .where(eq(hhOptions.setKey, setKey))) as { next: number }[];
    const sortOrder = tail[0]?.next ?? 0;

    await db
      .insert(hhOptions)
      .values({ setKey, code, label: text, sortOrder, createdById: me.id })
      .onConflictDoNothing();
    revalidatePath("/people-allocation", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: fail(e) };
  }
}

export async function renameOption(setKey: string, code: string, label: string): Promise<Result> {
  const { limited, me } = await guard();
  if (limited) return limited;
  if (!knownSet(setKey)) return { ok: false, error: "Unknown list" };
  const text = (label ?? "").trim();
  if (!text) return { ok: false, error: "A name is required" };

  try {
    await materialise(setKey, me.id);
    // Only the LABEL moves; the code stays, so stored rows keep resolving.
    await db
      .update(hhOptions)
      .set({ label: text, updatedAt: new Date() })
      .where(and(eq(hhOptions.setKey, setKey), eq(hhOptions.code, code)));
    revalidatePath("/people-allocation", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: fail(e) };
  }
}

/**
 * Retire or restore an option.
 *
 * RETIRED, not deleted: rows already storing this value must still be able to
 * show it. A retired option leaves the pickers and stays readable.
 */
export async function setOptionActive(setKey: string, code: string, isActive: boolean): Promise<Result> {
  const { limited, me } = await guard();
  if (limited) return limited;
  if (!knownSet(setKey)) return { ok: false, error: "Unknown list" };

  try {
    await materialise(setKey, me.id);
    await db
      .update(hhOptions)
      .set({ isActive, updatedAt: new Date() })
      .where(and(eq(hhOptions.setKey, setKey), eq(hhOptions.code, code)));
    revalidatePath("/people-allocation", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: fail(e) };
  }
}

/** Put a list back to the shipped defaults by clearing what was stored. */
export async function resetOptionSet(setKey: string): Promise<Result> {
  const { limited } = await guard();
  if (limited) return limited;
  if (!knownSet(setKey)) return { ok: false, error: "Unknown list" };
  try {
    await db.delete(hhOptions).where(eq(hhOptions.setKey, setKey));
    revalidatePath("/people-allocation", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: fail(e) };
  }
}
