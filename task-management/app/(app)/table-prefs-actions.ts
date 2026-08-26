"use server";

/**
 * Save ONE user's column arrangement for ONE table.
 *
 * Scoping is not a parameter: the row is always written for `requireUser()`, so
 * a caller cannot save a layout onto somebody else's account — which is what
 * keeps "do not apply one user's arrangement to other users" true at the data
 * layer rather than by convention in ~100 components.
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { tableColumnPrefs } from "@/db/schema";
import { requireUser } from "@/lib/auth/current";
import { rateLimitOrError } from "@/lib/rate-limit";

/** Guards against a wedged client looping writes, and against junk ids. */
const MAX_COLUMNS = 200;
const MAX_ID_LEN = 120;
const MAX_TABLE_KEY_LEN = 160;

export async function saveColumnOrder(
  tableKey: string,
  columnOrder: string[],
): Promise<{ ok: true } | { ok: false; error: string }> {
  const me = await requireUser();
  const limited = rateLimitOrError(me.id, "write");
  if (limited) return { ok: false, error: limited.error };

  const key = (tableKey ?? "").trim();
  if (!key || key.length > MAX_TABLE_KEY_LEN) {
    return { ok: false, error: "Bad table key." };
  }
  if (!Array.isArray(columnOrder) || columnOrder.length > MAX_COLUMNS) {
    return { ok: false, error: "Bad column order." };
  }
  // Dedupe + drop junk. The client already reconciles against the columns that
  // exist; this is the server refusing to persist anything malformed.
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const raw of columnOrder) {
    if (typeof raw !== "string") continue;
    const id = raw.trim();
    if (!id || id.length > MAX_ID_LEN || seen.has(id)) continue;
    seen.add(id);
    clean.push(id);
  }

  try {
    await db
      .insert(tableColumnPrefs)
      .values({ employeeId: me.id, tableKey: key, columnOrder: clean })
      // The unique (employee_id, table_key) index is the conflict target, so a
      // fast drag-drop-drag updates one row instead of racing itself into two.
      .onConflictDoUpdate({
        target: [tableColumnPrefs.employeeId, tableColumnPrefs.tableKey],
        set: { columnOrder: clean, updatedAt: new Date() },
      });
    return { ok: true };
  } catch {
    // The arrangement is already applied on screen and cached locally, so a
    // failed write degrades to "this device remembers, the server doesn't yet"
    // rather than snapping the user's columns back mid-interaction.
    return { ok: false, error: "Could not save the column order." };
  }
}

/** Restore ONE table to its code-declared default order for the current user. */
export async function resetColumnOrder(
  tableKey: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const me = await requireUser();
  const limited = rateLimitOrError(me.id, "write");
  if (limited) return { ok: false, error: limited.error };
  try {
    await db
      .delete(tableColumnPrefs)
      .where(
        and(
          eq(tableColumnPrefs.employeeId, me.id),
          eq(tableColumnPrefs.tableKey, tableKey),
        ),
      );
    return { ok: true };
  } catch {
    return { ok: false, error: "Could not reset the column order." };
  }
}
