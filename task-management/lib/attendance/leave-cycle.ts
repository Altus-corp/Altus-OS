// Pure leave-cycle calculator (Phase B; re-anchored 2026-08). Paid leave runs in
// two fixed CALENDAR half-years — January–June and July–December — and nothing
// crosses between them: the allowance is granted per period and whatever is left
// at 30 Jun / 31 Dec simply lapses. The first half grants 3 leaves, the second 4.
//
// This used to be anchored at each employee's probation-END anniversary, which
// gave every person their own private six-month window (probation 15 Mar → a
// Mar–Aug period). Two people sitting beside each other were then measured
// against different calendars, and neither matched the payroll year. The
// probation date has NOT lost its job — it still gates ACCRUAL, via
// `balanceWindow` below: leave taken before probation-end never counts against
// the allowance. It just no longer decides where the period boundaries fall.
//
// All date math is in UTC (mirrors lib/outstanding/schedule.ts) so it is
// timezone-stable.

export interface LeaveCycle {
  allowance: number;
  /** 1 = January–June, 2 = July–December. */
  half: 1 | 2;
  cycleStart: string;
  cycleEnd: string;
  beforeProbation: boolean;
}

/** Paid leaves granted in Jan–Jun. */
export const H1_ALLOWANCE = 3;
/** Paid leaves granted in Jul–Dec. */
export const H2_ALLOWANCE = 4;

function parse(iso: string): [number, number, number] {
  return iso.split("-").map(Number) as [number, number, number];
}

/**
 * The paid-leave period `date` falls in — a fixed calendar half-year.
 *
 * `probationEnd` no longer moves the boundaries; it only answers "has this
 * person started accruing at all". A date before probation-end returns the real
 * period bounds with a 0 allowance and `beforeProbation: true`, so the UI can
 * still name the period it is refusing.
 */
export function leaveCycleFor(probationEnd: string, date: string): LeaveCycle {
  const [year, month] = parse(date);
  const half: 1 | 2 = month <= 6 ? 1 : 2;
  const cycleStart = half === 1 ? `${year}-01-01` : `${year}-07-01`;
  const cycleEnd = half === 1 ? `${year}-06-30` : `${year}-12-31`;

  if (date < probationEnd) {
    return { allowance: 0, half, cycleStart, cycleEnd, beforeProbation: true };
  }
  return {
    allowance: half === 1 ? H1_ALLOWANCE : H2_ALLOWANCE,
    half,
    cycleStart,
    cycleEnd,
    beforeProbation: false,
  };
}

/** Human label for a period, e.g. "Jan–Jun 2026". */
export function leaveCycleLabel(cycle: Pick<LeaveCycle, "half" | "cycleStart">): string {
  const [year] = parse(cycle.cycleStart);
  return cycle.half === 1 ? `Jan–Jun ${year}` : `Jul–Dec ${year}`;
}

/** The period immediately before the one starting at `cycleStart` — used to
 *  surface (read-only) what lapsed. Returns its last day, YYYY-MM-DD. */
export function previousCycleEnd(cycleStart: string): string {
  const [year, month] = parse(cycleStart);
  return month === 1 ? `${year - 1}-12-31` : `${year}-06-30`;
}

/** Inclusive day count between two ISO dates (UTC), e.g. 03-01..03-03 → 3. */
export function daysInDateRange(start: string, end: string): number {
  const [ys, ms, ds] = parse(start);
  const [ye, me, de] = parse(end);
  const a = Date.UTC(ys, ms - 1, ds);
  const b = Date.UTC(ye, me - 1, de);
  return Math.floor((b - a) / 86_400_000) + 1;
}

/**
 * The window over which approved paid-leave days count against this cycle's
 * allowance: [max(cycleStart, probationEnd), cycleEnd]. Clamping the lower
 * bound to probation-end means a mid-period hire's pre-probation days never
 * eat into the allowance. Returns null when the window is empty (probationEnd
 * after cycleEnd, which shouldn't happen for the current cycle but is guarded).
 */
export function balanceWindow(
  probationEnd: string,
  cycleStart: string,
  cycleEnd: string,
): { from: string; to: string } | null {
  const from = probationEnd > cycleStart ? probationEnd : cycleStart;
  if (from > cycleEnd) return null;
  return { from, to: cycleEnd };
}

/**
 * Inclusive overlap (in calendar days) between a leave's [start,end] and the
 * balance window [from,to]. Pure; used to count approved paid-leave days that
 * actually fall inside the clamped cycle window. 0 when they don't overlap.
 */
export function overlapDays(
  leaveStart: string,
  leaveEnd: string,
  from: string,
  to: string,
): number {
  const lo = leaveStart > from ? leaveStart : from;
  const hi = leaveEnd < to ? leaveEnd : to;
  if (lo > hi) return 0;
  return daysInDateRange(lo, hi);
}
