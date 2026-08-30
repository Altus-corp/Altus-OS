import type { AttendanceCode } from "@/db/enums";
import type { AttendanceSchedule } from "./schedule";

/** Parse a "HH:mm" clock string into minutes-since-midnight.
 *  A malformed or empty value reads 0 rather than NaN — a NaN here propagates
 *  into worked minutes, then into payable hours, then into money. */
export function toMin(hhmm: string): number {
  const [h, m] = (hhmm ?? "").split(":");
  const hh = parseInt(h ?? "0", 10);
  const mm = parseInt(m ?? "0", 10);
  return (Number.isFinite(hh) ? hh : 0) * 60 + (Number.isFinite(mm) ? mm : 0);
}

/**
 * The LONGEST shift we are willing to read out of a check-out that lands before
 * its check-in. Anything longer is a data error, not a night shift.
 *
 * 16h is deliberately generous (the longest configured window in this build is
 * the hourly shifts' 03:00–20:00 = 17h attendance WINDOW, but nobody works a
 * 17-hour day) and it is what separates the two cases below.
 */
const MAX_OVERNIGHT_SHIFT_MINUTES = 16 * 60;

/**
 * WORKED MINUTES for one in/out pair — THE one place this subtraction happens.
 *
 * Three things it guarantees, because each of them has cost real money before:
 *
 *   1. NEVER NaN. A malformed clock string reads 0, not NaN. `toMin` handles
 *      the parse; this function handles the arithmetic.
 *   2. NEVER NEGATIVE. A check-out earlier in the clock than its check-in is
 *      either an overnight shift or a bad record, and neither may produce a
 *      negative duration that then subtracts real hours from a month's total.
 *   3. CROSSES MIDNIGHT. 22:00 → 02:00 is 4 hours, not −20. The wrap is applied
 *      only when the wrapped span is a plausible shift
 *      (≤ MAX_OVERNIGHT_SHIFT_MINUTES); a 19:00 → 18:00 pair would wrap to 23h,
 *      which is not a shift, so it reads 0 and stays visible as a bad record
 *      rather than quietly paying for a day nobody worked.
 *
 * NOTE ON SCOPE — this grades ONE calendar day's folded punches. Punch rows are
 * stamped with `log_date` at insert time (lib/attendance/record-punch.ts), so a
 * check-out at 02:00 is filed against the NEW day. The wrap therefore matters
 * for the records where both times sit on one day: admin manual corrections and
 * the imported attendance sheet. Re-filing a past-midnight punch onto the
 * previous day is deliberately NOT done here — it would rewrite the log_date
 * every other surface (exports, freezes, the sheet sync) already agrees on.
 */
export function workedMinutesBetween(inAt: string, outAt: string): number {
  const start = toMin(inAt);
  const end = toMin(outAt);
  const direct = end - start;
  if (direct >= 0) return direct;
  const wrapped = direct + 24 * 60;
  return wrapped > 0 && wrapped <= MAX_OVERNIGHT_SHIFT_MINUTES ? wrapped : 0;
}

/** Per-day context the engine needs. The query layer resolves whether the day
 *  is a weekly-off / holiday and whether an approved leave or redeemed comp-off
 *  applies, then passes the flags in. All Phase-B fields are optional so
 *  Phase-A callers are unaffected. */
export interface DayContext {
  isWeeklyOff: boolean;
  isHoliday?: boolean;
  leave?: "paid" | "unpaid" | null;
  compOffRedeemed?: boolean;
}

export interface DayCodeResult {
  code: AttendanceCode;
  dayValue: number;
  late: boolean;
  leftEarly: boolean;
  lateWaived: boolean;
  workedMinutes: number;
}

/**
 * Pure day-code rules engine. Given a check-in/check-out pair, the resolved
 * schedule, the day context, and a reference "now" (HH:mm) used to compute
 * worked minutes when the person hasn't checked out yet, return the day code.
 */
export function computeDayCode(
  punch: { inAt: string | null; outAt: string | null },
  sched: AttendanceSchedule,
  ctx: DayContext,
  refNow: string,
): DayCodeResult {
  const { inAt, outAt } = punch;

  // ── Phase-B precedence (runs before the Phase-A work logic) ──────────────
  // 1. Approved leave wins outright — paid grants a full day, unpaid is unpaid.
  if (ctx.leave === "paid") {
    return { code: "PL", dayValue: 1, late: false, leftEarly: false, lateWaived: false, workedMinutes: 0 };
  }
  if (ctx.leave === "unpaid") {
    return { code: "LWP", dayValue: 0, late: false, leftEarly: false, lateWaived: false, workedMinutes: 0 };
  }
  // 2. Redeemed comp-off — full-day credit, no work expected.
  if (ctx.compOffRedeemed) {
    return { code: "CO", dayValue: 1, late: false, leftEarly: false, lateWaived: false, workedMinutes: 0 };
  }
  // 3. Holiday or weekly-off. Working on one earns holiday-pay (HP, 2×) or a
  //    holiday half-day (H-H/D, 1.5×); not working credits a plain H / W/O day.
  if (ctx.isHoliday || ctx.isWeeklyOff) {
    if (inAt) {
      const worked = workedMinutesBetween(inAt, outAt ?? refNow);
      const late = toMin(inAt) > toMin(sched.lateAfter);
      // Strict `<`, matching the ordinary-day rule below: leaving exactly AT the
      // cutoff is on time, never early.
      const leftEarly = outAt != null && toMin(outAt) < toMin(sched.earlyBefore);
      if (worked >= sched.halfDayMinutes) {
        return { code: "HP", dayValue: 2, late, leftEarly, lateWaived: false, workedMinutes: worked };
      }
      if (worked > 0) {
        return { code: "H-H/D", dayValue: 1.5, late, leftEarly, lateWaived: false, workedMinutes: worked };
      }
    }
    return ctx.isHoliday
      ? { code: "H", dayValue: 1, late: false, leftEarly: false, lateWaived: false, workedMinutes: 0 }
      : { code: "W/O", dayValue: 1, late: false, leftEarly: false, lateWaived: false, workedMinutes: 0 };
  }

  // No check-in at all: weekly off => W/O (full credit), otherwise absent.
  if (!inAt) {
    if (ctx.isWeeklyOff) {
      return { code: "W/O", dayValue: 1, late: false, leftEarly: false, lateWaived: false, workedMinutes: 0 };
    }
    // FORGOTTEN PUNCH-IN — checked OUT with no check-in. The mirror of the
    // forgotten punch-out below, and it is graded the same way: a HALF DAY, not
    // an absence. The person demonstrably finished the day; only the record is
    // incomplete, and a missing punch must not zero someone out.
    //
    // Worked minutes stay 0 because there is no start time to measure from —
    // inventing one would be inventing hours. The half-day VALUE is what the
    // rule credits; the hours stay honest, and the day is flagged incomplete.
    if (outAt) {
      return { code: "H/D", dayValue: 0.5, late: false, leftEarly: false, lateWaived: false, workedMinutes: 0 };
    }
    return { code: "A", dayValue: 0, late: false, leftEarly: false, lateWaived: false, workedMinutes: 0 };
  }

  const worked = workedMinutesBetween(inAt, outAt ?? refNow);
  const late = toMin(inAt) > toMin(sched.lateAfter);
  // Early = left strictly BEFORE the early-before time (7:30 pm). At exactly the
  // cutoff it is NOT early (Sir: "7:30 ke pehle logout = early").
  const leftEarly = outAt != null && toMin(outAt) < toMin(sched.earlyBefore);

  // Checked in but NEVER checked out (Sir #12): credit a HALF-DAY, not the old
  // "incomplete/0". The person came in; a missing punch-out shouldn't zero them.
  if (!outAt) {
    return { code: "H/D", dayValue: 0.5, late, leftEarly: false, lateWaived: false, workedMinutes: worked };
  }

  // THREE-TIER day rule. The cutoffs come from the employee's own resolved
  // config (lib/attendance/effective-config.ts), which derives them as ratios of
  // that person's daily target — so a full-timer grades at 7h/5h against a 9h
  // day and a part-timer at 3.5h/2.5h against a 4.5h day. Neither can ever
  // inherit the other's absolute hours.
  //
  //   ≥ fullDayMinutes → Full Day (P)
  //   ≥ halfDayMinutes → Half Day (H/D)
  //   below            → Absent   (A)  ← present but under the floor
  //
  // A late arrival / early exit that STILL lands a full day is forgiven
  // (lateWaived) — the hours were made up, so the mark should not also bite.
  if (worked >= sched.fullDayMinutes) {
    const lateWaived = late || leftEarly;
    return { code: "P", dayValue: 1, late, leftEarly, lateWaived, workedMinutes: worked };
  }
  if (worked >= sched.halfDayMinutes) {
    return { code: "H/D", dayValue: 0.5, late, leftEarly, lateWaived: false, workedMinutes: worked };
  }
  // Under the half-day floor. The person punched in, so the marks stay visible
  // and auditable (spec §5) even though the day itself credits nothing.
  return { code: "A", dayValue: 0, late, leftEarly, lateWaived: false, workedMinutes: worked };
}

/**
 * (Task B8) Did recording one more late arrival cross a multiple-of-3 boundary?
 *
 * The org deducts a ½-day's salary for every 3rd late in a pay period. This
 * pure predicate answers "should we fire the deduction alert now?" given the
 * employee's un-waived late count BEFORE and AFTER this punch added a late.
 * It fires only when the NEW count lands exactly on a multiple of 3 AND it
 * actually increased — so a re-punch that leaves the count unchanged (3→3) or
 * a non-boundary increment (3→4) stays silent, while 2→3, 5→6 and 0→3 fire.
 */
export function lateDeductionCrossed(
  prevLateCount: number,
  newLateCount: number,
): boolean {
  return newLateCount % 3 === 0 && newLateCount > prevLateCount;
}

/** Which attendance kind a finalized in+out day should email about (Task A8).
 *  Pure so it can be unit-tested alongside `computeDayCode`. Returns null when
 *  no email is warranted (clean day, or the day isn't finalized yet). */
export type CheckoutNotifyKind =
  | "attendance_late_waived"
  | "attendance_half_day";

export function decideCheckoutNotification(input: {
  inAt: string | null;
  outAt: string | null;
  sched: AttendanceSchedule;
}): CheckoutNotifyKind | null {
  const { inAt, outAt, sched } = input;
  if (!inAt || !outAt) return null;
  const worked = workedMinutesBetween(inAt, outAt);
  const late = toMin(inAt) > toMin(sched.lateAfter);
  // Strict `<` — must agree with `computeDayCode`, or the notification would
  // announce an early checkout the grader never recorded.
  const leftEarly = toMin(outAt) < toMin(sched.earlyBefore);
  if (worked < sched.halfDayMinutes) return "attendance_half_day";
  if ((late || leftEarly) && worked >= sched.fullDayMinutes) {
    return "attendance_late_waived";
  }
  return null;
}
