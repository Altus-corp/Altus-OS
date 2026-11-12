/**
 * PUNCH ORDER — one rule for "which punch came last".
 *
 * Punches are ordered by time. On an exact tie the CHECK-OUT is the later one.
 * The nightly forgotten-logout job (app/api/cron/attendance-autoout) stamps its
 * check-out at the check-in's own time, so an auto-closed day is an in and an
 * out with identical timestamps. Without the tie-break, the in could sort last
 * and the day would read as still open — the punch screen then offered Check Out
 * ("Checked in · since null") the next morning and never offered Check In.
 */
export interface OrderablePunch {
  at: Date;
  kind: "in" | "out";
}

/** Ascending comparator: earlier first; on a tie, check-in before check-out. */
export function comparePunches(left: OrderablePunch, right: OrderablePunch): number {
  const diff = left.at.getTime() - right.at.getTime();
  if (diff !== 0) return diff;
  if (left.kind === right.kind) return 0;
  return left.kind === "in" ? -1 : 1;
}

/** The latest punch, or null for an empty list. */
export function latestPunch<T extends OrderablePunch>(punches: readonly T[]): T | null {
  let latest: T | null = null;
  for (const punch of punches) {
    if (!latest || comparePunches(punch, latest) > 0) latest = punch;
  }
  return latest;
}
