import "server-only";
import { cache } from "react";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { tableColumnPrefs } from "@/db/schema";

/** Every saved arrangement for one user: { tableKey → ordered column ids }. */
export type ColumnPrefMap = Record<string, string[]>;

/**
 * Load ALL of this employee's saved column arrangements in ONE indexed query.
 *
 * Loaded once by the app layout and handed to the client provider, so a table
 * anywhere in the app can render in the user's own order on the FIRST paint —
 * no per-table fetch, no prop-threading through ~100 components, and no flash
 * of the default order before a client effect corrects it.
 *
 * The payload is tiny (a short string array per table the user has actually
 * dragged; users who never drag get zero rows), and it's React-`cache()`d so
 * the layout and any page that wants it share a single read per request.
 *
 * FAIL-OPEN: on any error every table simply renders in its default order.
 * A preference must never be able to take down a page.
 */
export const getColumnPrefs = cache(
  async (employeeId: string): Promise<ColumnPrefMap> => {
    try {
      const rows = await db
        .select({
          tableKey: tableColumnPrefs.tableKey,
          columnOrder: tableColumnPrefs.columnOrder,
        })
        .from(tableColumnPrefs)
        .where(eq(tableColumnPrefs.employeeId, employeeId));

      const out: ColumnPrefMap = {};
      for (const r of rows) {
        // Defend the render path against a hand-edited / half-migrated row.
        if (Array.isArray(r.columnOrder)) {
          out[r.tableKey] = r.columnOrder.filter((v): v is string => typeof v === "string");
        }
      }
      return out;
    } catch {
      return {};
    }
  },
);
