import "server-only";
import { asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { hhOptions } from "@/db/schema";

/**
 * The room's dropdown lists, as managed values.
 *
 * NO LISTS ARE DECLARED. `SETS` is empty, so the DropDown page offers nothing
 * to manage and hh_options holds nothing: the module's own pickers read their
 * values straight from db/enums.ts, exactly as they did before this page
 * existed. Declaring a set below is what puts a list back on the page.
 */

export interface OptionItem {
  code: string;
  label: string;
  /** False once retired: hidden from pickers, still resolvable on old rows. */
  isActive: boolean;
}

export interface OptionSet {
  key: string;
  title: string;
  /** What this list feeds, so the page can say where an edit lands. */
  usedBy: string;
  /** True while the set is still the code default — nothing stored yet. */
  isDefault: boolean;
  items: OptionItem[];
}

/**
 * The sets on offer — none.
 *
 * Call Type was declared here briefly so an Add dialog's "+" could extend it.
 * It is NOT managed: that picker offers exactly the three call types
 * db/enums.ts ships, and nothing may add a fourth to it. A "+" attaches an
 * extra type to ONE row; it does not change what anybody else is offered.
 */
const SETS: { key: string; title: string; usedBy: string; fallback: OptionItem[] }[] = [];

export const HH_OPTION_SET_KEYS: readonly string[] = SETS.map((s) => s.key);

export async function listOptionSets(): Promise<OptionSet[]> {
  const rows = await db
    .select({
      setKey: hhOptions.setKey,
      code: hhOptions.code,
      label: hhOptions.label,
      isActive: hhOptions.isActive,
      sortOrder: hhOptions.sortOrder,
    })
    .from(hhOptions)
    .orderBy(asc(hhOptions.setKey), asc(hhOptions.sortOrder), asc(hhOptions.label));

  const bySet = new Map<string, OptionItem[]>();
  for (const r of rows) {
    const list = bySet.get(r.setKey) ?? [];
    list.push({ code: r.code, label: r.label, isActive: r.isActive });
    bySet.set(r.setKey, list);
  }

  return SETS.map((s) => {
    const stored = bySet.get(s.key);
    return {
      key: s.key,
      title: s.title,
      usedBy: s.usedBy,
      isDefault: !stored || stored.length === 0,
      items: stored && stored.length > 0 ? stored : s.fallback,
    };
  });
}

/** One set, active options only — what a dropdown should offer. */
export async function optionsFor(setKey: string): Promise<OptionItem[]> {
  const set = SETS.find((s) => s.key === setKey);
  if (!set) return [];
  const stored = await db
    .select({ code: hhOptions.code, label: hhOptions.label, isActive: hhOptions.isActive })
    .from(hhOptions)
    .where(eq(hhOptions.setKey, setKey))
    .orderBy(asc(hhOptions.sortOrder), asc(hhOptions.label));
  const list = stored.length > 0 ? stored : set.fallback;
  return list.filter((o) => o.isActive);
}

/** The shipped list for a set — empty, since nothing is seeded. */
export function defaultsFor(setKey: string): OptionItem[] {
  return SETS.find((s) => s.key === setKey)?.fallback ?? [];
}
