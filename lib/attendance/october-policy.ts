/**
 * Attendance policy effective 15 October 2026.  The functions in this module
 * are deliberately pure: screens, reports and payroll consume the same final
 * result instead of reconstructing the policy independently.
 */

export const OCTOBER_ATTENDANCE_POLICY_DATE = "2026-10-15";
export const OCTOBER_FULL_DAY_MINUTES = 9 * 60;
export const OCTOBER_HALF_DAY_MINUTES = 5 * 60;
/** Only 7h30m--under 9h half-days are recoverable (approved policy text). */
export const OCTOBER_RECOVERABLE_MINUTES = 7.5 * 60;
export const OCTOBER_LATE_AT = "10:45";
export const OCTOBER_MISSING_CHECKOUT_CUTOFF = 14 * 60 + 30;
export const OCTOBER_LATE_GRACE_MARKS = 3;

export function isOctoberAttendancePolicyDate(date: string): boolean {
  return date >= OCTOBER_ATTENDANCE_POLICY_DATE;
}

export function octoberMissingCheckoutCode(inAt: string): "H/D" | "A" {
  const [h, m] = inAt.split(":").map(Number);
  return ((h || 0) * 60 + (m || 0)) < OCTOBER_MISSING_CHECKOUT_CUTOFF ? "H/D" : "A";
}

export interface OctoberPolicyDay {
  date: string;
  code: string;
  dayValue: number;
  workedMinutes: number;
  late: boolean;
  /** Not a scheduled/ordinary attendance day (weekly off, holiday, leave). */
  offDay: boolean;
  /** The day is complete and its punches/corrections are finalized. */
  finalized: boolean;
}

export interface OctoberDayOutcome {
  code: string;
  dayValue: number;
  recovered: boolean;
  latePenalty: boolean;
}

export interface OctoberPolicyResult {
  outcomes: Map<string, OctoberDayOutcome>;
  recoveredDates: string[];
  latePenaltyDates: string[];
  longAbsenceUnpaidDates: string[];
  /** Half-day deductions already represented by the final daily outcomes. */
  latePenaltyDays: number;
}

function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function isOrdinary(day: OctoberPolicyDay): boolean {
  return !day.offDay && ["P", "H/D", "A"].includes(day.code);
}

/** Codes that are never a scheduled working day: weekly off, holiday (worked
 *  or not) and the before-joining sentinel. */
const NON_WORKING_CODES = new Set(["W/O", "H", "HP", "H-H/D", "–"]);

/**
 * A scheduled working day on the company calendar — the unit the recovery
 * window is counted in. Unlike `isOrdinary` this is TRUE for an absence and for
 * a day on leave: the window is the next three working days, strictly, whether
 * or not the employee turned up for them.
 */
function isWorkingDay(day: OctoberPolicyDay): boolean {
  return !day.offDay && !NON_WORKING_CODES.has(day.code);
}

/** How many working days after a short day may repay it. */
export const OCTOBER_RECOVERY_WINDOW_DAYS = 3;

/**
 * Allocate surplus only once, oldest shortage first.
 *
 * THE WINDOW IS STRICT: a short day may be repaid only from the next three
 * scheduled WORKING days (weekly offs and holidays are skipped). An absence or
 * a leave day inside the window still uses up one of the three — it simply has
 * no surplus to give.
 *
 * THE WINDOW CROSSES MONTH END. `lookahead` carries the first working days of
 * the FOLLOWING month, so a short 31 October is repaid from 2–4 November exactly
 * as a short 10 October is repaid from 11–13 October. Lookahead days are only
 * ever surplus SOURCES: they are never themselves recovered here (that is the
 * next month's own grading), and lending surplus to this month leaves their own
 * month's hours untouched.
 *
 * A window that has not fully elapsed yet only sees its finalized days, so a
 * shortage stays unrecovered until enough surplus has actually been worked —
 * and once the three days are past, the outcome no longer changes.
 */
export function octoberBalanceRecovery(
  days: readonly OctoberPolicyDay[],
  lookahead: readonly OctoberPolicyDay[] = [],
): Set<string> {
  const own = new Set(days.map((d) => d.date));
  const rows = [...days, ...lookahead.filter((d) => !own.has(d.date))]
    .filter((d) => d.finalized)
    .sort((a, b) => a.date.localeCompare(b.date));
  const recovered = new Set<string>();
  const surplus = new Map<string, number>();

  // A day produces surplus in two ways:
  // 1. A full day worked overtime (> 9h / OCTOBER_FULL_DAY_MINUTES)
  // 2. A half day where the person worked more than the 5h baseline (e.g. 6.5h worked has 1.5h surplus above 5h)
  for (const day of rows) {
    if (!isOrdinary(day)) {
      surplus.set(day.date, 0);
      continue;
    }
    if (day.workedMinutes >= OCTOBER_FULL_DAY_MINUTES) {
      surplus.set(day.date, day.workedMinutes - OCTOBER_FULL_DAY_MINUTES);
    } else if (day.workedMinutes > OCTOBER_HALF_DAY_MINUTES) {
      surplus.set(day.date, day.workedMinutes - OCTOBER_HALF_DAY_MINUTES);
    } else {
      surplus.set(day.date, 0);
    }
  }

  for (let i = 0; i < rows.length; i += 1) {
    const short = rows[i]!;
    // Lookahead days belong to next month: they lend surplus, never borrow it.
    if (!own.has(short.date)) continue;
    // Any ordinary day with at least 7.5h (OCTOBER_RECOVERABLE_MINUTES) and under 9h (540m) is eligible for 3-day recovery
    const isRecoverableShortage = isOrdinary(short) &&
      short.workedMinutes >= OCTOBER_RECOVERABLE_MINUTES &&
      short.workedMinutes < OCTOBER_FULL_DAY_MINUTES;
    if (!isRecoverableShortage) continue;
    let remaining = OCTOBER_FULL_DAY_MINUTES - short.workedMinutes;
    let opportunities = 0;
    const allocations: Array<{ date: string; minutes: number }> = [];
    for (
      let j = i + 1;
      j < rows.length && opportunities < OCTOBER_RECOVERY_WINDOW_DAYS && remaining > 0;
      j += 1
    ) {
      const candidate = rows[j]!;
      if (!isWorkingDay(candidate)) continue;
      opportunities += 1;
      const available = surplus.get(candidate.date) ?? 0;
      const used = Math.min(remaining, available);
      remaining -= used;
      if (used > 0) allocations.push({ date: candidate.date, minutes: used });
    }
    if (remaining <= 0) {
      recovered.add(short.date);
      for (const allocation of allocations) {
        surplus.set(allocation.date, (surplus.get(allocation.date) ?? 0) - allocation.minutes);
      }
    }
  }
  return recovered;
}

/** Sundays/holidays become unpaid only inside a truly consecutive 10+ day spell. */
export function octoberLongAbsenceUnpaidDates(days: readonly OctoberPolicyDay[]): Set<string> {
  const rows = [...days].filter((d) => d.finalized).sort((a, b) => a.date.localeCompare(b.date));
  const unpaid = new Set<string>();
  let run: OctoberPolicyDay[] = [];
  const flush = () => {
    if (run.length >= 10 && run.some((d) => d.code === "A")) {
      for (const d of run) if (d.offDay) unpaid.add(d.date);
    }
    run = [];
  };
  for (const day of rows) {
    const continuous = run.length === 0 || day.date === addDays(run[run.length - 1]!.date, 1);
    const absentSpellDay = day.offDay || day.code === "A";
    if (!continuous || !absentSpellDay) flush();
    if (absentSpellDay) run.push(day);
  }
  flush();
  return unpaid;
}

/**
 * `lookahead` = the following month's first days (see `octoberBalanceRecovery`).
 * They only help repay this month's short days; no outcome, late mark or
 * absence spell is ever produced for them here.
 */
export function octoberPolicyForDays(
  days: readonly OctoberPolicyDay[],
  lookahead: readonly OctoberPolicyDay[] = [],
): OctoberPolicyResult {
  const ordered = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const recovered = octoberBalanceRecovery(ordered, lookahead);
  const longAbsence = octoberLongAbsenceUnpaidDates(ordered);
  const outcomes = new Map<string, OctoberDayOutcome>();
  const latePenaltyDates: string[] = [];
  let lateMarks = 0;

  for (const day of ordered) {
    let code = day.code;
    let dayValue = day.dayValue;
    const recoveredDay = recovered.has(day.date);
    if (recoveredDay) { code = "P"; dayValue = 1; }
    let latePenalty = false;
    if (day.finalized && isOrdinary(day) && day.late) {
      lateMarks += 1;
      if (lateMarks > OCTOBER_LATE_GRACE_MARKS && code === "P") {
        code = "H/D";
        dayValue = 0.5;
        latePenalty = true;
        latePenaltyDates.push(day.date);
      }
    }
    if (longAbsence.has(day.date)) { code = "A"; dayValue = 0; }
    outcomes.set(day.date, { code, dayValue, recovered: recoveredDay, latePenalty });
  }
  return { outcomes, recoveredDates: [...recovered], latePenaltyDates, longAbsenceUnpaidDates: [...longAbsence], latePenaltyDays: latePenaltyDates.length * 0.5 };
}
