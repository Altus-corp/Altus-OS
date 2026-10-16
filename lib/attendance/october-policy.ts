/**
 * Attendance policy effective 1 October 2026.
 *
 * This module is deliberately pure.  It is the date-aware policy boundary used
 * by attendance and payroll; older dates continue to use the historical rules.
 */

export const OCTOBER_ATTENDANCE_POLICY_DATE = "2026-10-01";
export const OCTOBER_FULL_DAY_MINUTES = 9 * 60;
export const OCTOBER_HALF_DAY_MINUTES = 5 * 60;
export const OCTOBER_RECOVERABLE_MINUTES = 7.5 * 60;
export const OCTOBER_LATE_AFTER = "10:45";
export const OCTOBER_MISSING_CHECKOUT_CUTOFF = 14 * 60 + 30;
export const OCTOBER_LATE_GRACE_MARKS = 3;
export const OCTOBER_LATE_PENALTY_DAYS = 0.5;

export function isOctoberAttendancePolicyDate(date: string): boolean {
  return date >= OCTOBER_ATTENDANCE_POLICY_DATE;
}

export function octoberLatePenaltyDays(lateMarks: number): number {
  return Math.max(0, Math.floor(Math.max(0, lateMarks) - OCTOBER_LATE_GRACE_MARKS)) * OCTOBER_LATE_PENALTY_DAYS;
}

export function octoberMissingCheckoutCode(inAt: string): "H/D" | "A" {
  const [hours, minutes] = inAt.split(":").map(Number);
  const at = (hours || 0) * 60 + (minutes || 0);
  return at < OCTOBER_MISSING_CHECKOUT_CUTOFF ? "H/D" : "A";
}

export interface OctoberPolicyDay {
  date: string;
  code: string;
  dayValue: number;
  workedMinutes: number;
  late: boolean;
  offDay: boolean;
  elapsed: boolean;
}

export interface OctoberPolicyResult {
  payableDays: number;
  recoveredDates: string[];
  longAbsenceUnpaidDates: string[];
  latePenaltyDays: number;
}

function isOrdinary(day: OctoberPolicyDay): boolean {
  return !day.offDay && ["P", "H/D", "A"].includes(day.code);
}

/**
 * Apply the three-working-day balance rule. A 7.5–<9 hour day starts as a
 * half-day; extra time above nine hours on one of the next three working days
 * can recover its shortfall. Extra time is never carried beyond that window.
 */
export function octoberBalanceRecovery(days: readonly OctoberPolicyDay[]): Set<string> {
  const elapsed = days
    .filter((d) => d.elapsed && isOrdinary(d))
    .sort((a, b) => a.date.localeCompare(b.date));
  const recovered = new Set<string>();

  for (let i = 0; i < elapsed.length; i += 1) {
    const day = elapsed[i];
    if (!day) continue;
    if (day.workedMinutes < OCTOBER_RECOVERABLE_MINUTES || day.workedMinutes >= OCTOBER_FULL_DAY_MINUTES) continue;
    let remaining = OCTOBER_FULL_DAY_MINUTES - day.workedMinutes;
    let opportunities = 0;
    for (let j = i + 1; j < elapsed.length && opportunities < 3 && remaining > 0; j += 1) {
      opportunities += 1;
      const opportunity = elapsed[j];
      if (opportunity) remaining -= Math.max(0, opportunity.workedMinutes - OCTOBER_FULL_DAY_MINUTES);
    }
    if (remaining <= 0) recovered.add(day.date);
  }
  return recovered;
}

/**
 * Sundays/holidays inside an uninterrupted ten-calendar-day absence become
 * unpaid. The caller supplies off days, so this does not invent holidays.
 */
export function octoberLongAbsenceUnpaidDates(days: readonly OctoberPolicyDay[]): Set<string> {
  const sorted = days.filter((d) => d.elapsed).sort((a, b) => a.date.localeCompare(b.date));
  const unpaid = new Set<string>();
  let run: OctoberPolicyDay[] = [];

  const flush = () => {
    if (run.length >= 10 && run.some((d) => d.code === "A")) {
      for (const d of run) if (d.offDay) unpaid.add(d.date);
    }
    run = [];
  };

  for (const day of sorted) {
    const absentLike = day.offDay || day.code === "A";
    if (absentLike) run.push(day);
    else flush();
  }
  flush();
  return unpaid;
}

export function octoberPolicyForDays(
  days: readonly OctoberPolicyDay[],
  lateMarks: number,
): OctoberPolicyResult {
  const recovered = octoberBalanceRecovery(days);
  const longAbsence = octoberLongAbsenceUnpaidDates(days);
  let payableDays = 0;

  for (const day of days) {
    if (!day.elapsed) continue;
    if (longAbsence.has(day.date)) continue;
    if (recovered.has(day.date)) payableDays += 1;
    else if (isOrdinary(day)) payableDays += day.code === "P" ? 1 : day.code === "H/D" ? 0.5 : 0;
    else payableDays += Math.max(0, day.dayValue);
  }

  return {
    payableDays: Math.round(payableDays * 2) / 2,
    recoveredDates: [...recovered].sort(),
    longAbsenceUnpaidDates: [...longAbsence].sort(),
    latePenaltyDays: octoberLatePenaltyDays(lateMarks),
  };
}
