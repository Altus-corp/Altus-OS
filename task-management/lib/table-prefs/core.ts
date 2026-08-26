/**
 * Per-user table column ORDER — the pure half.
 *
 * PURE + CLIENT-SAFE: no server imports, no React. Everything here is a plain
 * function over arrays of column ids, so the reconcile rules can be unit-tested
 * without a DB or a DOM (see tests/table-column-order.test.ts).
 *
 * The house rules this file encodes:
 *   · A saved order is a HINT, never gospel — see `reconcileOrder`.
 *   · A user's arrangement is keyed by employee id, so two people sharing a
 *     browser profile never inherit each other's layout.
 *   · Some columns refuse to move (selection checkboxes, the trailing actions
 *     cell) — callers declare those and `reconcileOrder` re-pins them.
 */

/** localStorage key. Employee-scoped FIRST so one user's keys are easy to spot. */
export function localOrderKey(employeeId: string, tableKey: string): string {
  return `altus.cols.v1:${employeeId}:${tableKey}`;
}

/**
 * Merge a saved order with the columns that actually exist right now.
 *
 * A stored order names the columns that existed when it was written. Trusting
 * it wholesale is a silent data-loss bug: ship a new column and it would be
 * invisible to every user who had ever dragged that table. So:
 *   1. drop saved ids that no longer exist,
 *   2. append current columns the saved order never mentioned, in their
 *      code-declared positions relative to each other,
 *   3. re-pin unmovable columns to their declared slots.
 *
 * `defaults` is the code-declared order and is the sole source of truth for
 * WHICH columns exist.
 */
export function reconcileOrder(
  saved: readonly string[] | null | undefined,
  defaults: readonly string[],
  pinned: readonly string[] = [],
): string[] {
  if (!saved || saved.length === 0) return [...defaults];

  const exists = new Set(defaults);
  const pinnedSet = new Set(pinned);

  // 1 + 3 — keep saved ids that still exist and are free to move. Deduped: a
  // corrupted/hand-edited entry listing an id twice must not duplicate a column.
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const id of saved) {
    if (!exists.has(id) || pinnedSet.has(id) || seen.has(id)) continue;
    seen.add(id);
    kept.push(id);
  }

  // 2 — columns added since the order was saved. They keep their declared
  // order among themselves and land at the end, where they're visible rather
  // than buried mid-table.
  for (const id of defaults) {
    if (pinnedSet.has(id) || seen.has(id)) continue;
    seen.add(id);
    kept.push(id);
  }

  // 3 — splice the pinned columns back into their code-declared indexes. Done
  // last so a leading checkbox stays leading and a trailing actions cell stays
  // trailing no matter what the user dragged.
  const out = kept;
  for (const id of defaults) {
    if (!pinnedSet.has(id)) continue;
    const at = defaults.indexOf(id);
    out.splice(Math.min(at, out.length), 0, id);
  }
  return out;
}

/**
 * Move column `from` so it sits where `to` currently is, keeping every other
 * column's relative order. Returns the SAME array reference when nothing would
 * change, so callers can skip a no-op save.
 */
export function moveColumn(
  order: readonly string[],
  from: string,
  to: string,
): string[] {
  if (from === to) return order as string[];
  const next = order.filter((id) => id !== from);
  const at = next.indexOf(to);
  if (at < 0 || !order.includes(from)) return order as string[];
  next.splice(at, 0, from);
  return next;
}

/** Reorder `items` to match `order`, by each item's id. Items whose id is absent
 *  from `order` keep their declared position at the end — the render-side twin
 *  of `reconcileOrder`, for tables that hold real column objects. */
export function applyOrder<T>(
  items: readonly T[],
  order: readonly string[],
  idOf: (item: T) => string,
): T[] {
  const rank = new Map<string, number>();
  order.forEach((id, i) => rank.set(id, i));
  return [...items].sort((a, b) => {
    const ra = rank.get(idOf(a)) ?? Number.MAX_SAFE_INTEGER;
    const rb = rank.get(idOf(b)) ?? Number.MAX_SAFE_INTEGER;
    return ra - rb;
  });
}

/** True when two orders are the same sequence — used to skip pointless writes. */
export function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
