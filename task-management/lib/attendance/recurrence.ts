import type { RecurrenceMode } from "@/db/enums";

/**
 * REPEATING REQUESTS, expanded to a list of dates (0209).
 *
 * A remote-work request repeats the way a calendar event does — daily, every
 * weekday, weekly, or a custom set of weekdays until a chosen date. What gets
 * STORED is never the rule: it is one ordinary row per date, because
 *
 *   · approval is per-day (a manager must be able to allow Tuesday and refuse
 *     Thursday, which one rule row cannot express);
 *   · the 0205 trigger on `attendance_logs` looks up an approved row FOR THAT
 *     DATE, and teaching it to evaluate recurrence in plpgsql would give us two
 *     implementations to keep in agreement — the second of which decides
 *     whether a punch is legal.
 *
 * PURE — no DB, no clock. The dates a request will occupy are decided by a
 * function you can test, not discovered by reading what it wrote.
 */

/**
 * Hard ceiling on how many days one submission may claim.
 *
 * Not a performance limit — a limit on blast radius. Every generated date is a
 * row somebody has to approve or reject, and "weekly until next December" is
 * fifty of them landing in one queue from one click. Sixty working days is
 * roughly a quarter, which is as far ahead as anyone can honestly commit to
 * being at a client site.
 */
export const MAX_SERIES_DATES = 60;

/** How far ahead `repeatUntil` may reach. Beyond this it is a plan, not a request. */
export const MAX_HORIZON_DAYS = 180;

const DAY_MS = 86_400_000;

function parse(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}
function fmt(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}
/** 0 = Sunday … 6 = Saturday, matching `Date.getUTCDay()` and the UI's chips. */
export function weekdayOf(iso: string): number {
  return new Date(parse(iso)).getUTCDay();
}

export interface RecurrenceSpec {
  /** First date of the series. Always included, whatever the pattern says. */
  anchor: string;
  mode: RecurrenceMode;
  /** Last date the series may reach. Ignored when `mode` is "none". */
  repeatUntil?: string | null;
  /** Weekdays (0–6) for `mode: "custom"`. Ignored otherwise. */
  weekdays?: readonly number[] | null;
}

export type ExpandResult =
  | { ok: true; dates: string[] }
  | { ok: false; error: string };

/**
 * The dates a repeating request covers, ascending, `anchor` first.
 *
 * The ANCHOR IS ALWAYS INCLUDED, even when it does not match the pattern — a
 * custom "Mondays and Wednesdays" starting on a Friday still books that Friday.
 * The alternative is a form that silently drops the date the person actually
 * typed, which reads as the request having failed.
 *
 * All arithmetic is UTC (mirroring lib/attendance/leave-cycle), so a series
 * cannot gain or lose a day to a timezone.
 */
export function expandRecurrence(spec: RecurrenceSpec): ExpandResult {
  const anchor = spec.anchor;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(anchor)) return { ok: false, error: "Pick a start date." };
  if (spec.mode === "none") return { ok: true, dates: [anchor] };

  const until = spec.repeatUntil;
  if (!until || !/^\d{4}-\d{2}-\d{2}$/.test(until)) {
    return { ok: false, error: "Choose the date this repeat should end on." };
  }
  if (until < anchor) return { ok: false, error: "The repeat must end on or after the start date." };

  const start = parse(anchor);
  const end = parse(until);
  if ((end - start) / DAY_MS > MAX_HORIZON_DAYS) {
    return {
      ok: false,
      error: `A repeat can reach ${MAX_HORIZON_DAYS} days ahead at most — split it into shorter runs.`,
    };
  }

  const wanted = new Set<number>();
  if (spec.mode === "weekdays") [1, 2, 3, 4, 5].forEach((d) => wanted.add(d));
  else if (spec.mode === "weekly") wanted.add(weekdayOf(anchor));
  else if (spec.mode === "custom") {
    for (const d of spec.weekdays ?? []) {
      if (Number.isInteger(d) && d >= 0 && d <= 6) wanted.add(d);
    }
    if (wanted.size === 0) return { ok: false, error: "Pick at least one day of the week." };
  }

  const dates: string[] = [];
  for (let ms = start; ms <= end; ms += DAY_MS) {
    const iso = fmt(ms);
    // The anchor is unconditional; everything after it must match the pattern.
    if (iso !== anchor && spec.mode !== "daily" && !wanted.has(new Date(ms).getUTCDay())) continue;
    dates.push(iso);
    if (dates.length > MAX_SERIES_DATES) {
      return {
        ok: false,
        error: `That repeat covers more than ${MAX_SERIES_DATES} days — shorten it, or split it up.`,
      };
    }
  }
  return { ok: true, dates };
}

/** "Mon, Wed, Fri" — for the confirmation line under the repeat picker. */
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function weekdayLabels(days: readonly number[]): string {
  return [...days]
    .filter((d) => d >= 0 && d <= 6)
    .sort((a, b) => a - b)
    .map((d) => DAY_NAMES[d])
    .join(", ");
}
