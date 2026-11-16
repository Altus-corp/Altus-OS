/**
 * The month view shown for a FORMER employee in Previous employees → View more.
 *
 * Pure and client-safe: the server (lib/queries/former-attendance.ts) grades
 * the month with the normal attendance engine and hands the days here; this
 * only counts them. Days after the person's last working day (`afterExit`) and
 * days before they joined (`code: null`) are listed but never counted.
 */

export interface FormerAttendanceDay {
  /** YYYY-MM-DD */
  logDate: string;
  /** 0=Sun..6=Sat */
  weekday: number;
  inAt: string | null;
  outAt: string | null;
  /** Attendance code (P, A, H/D, W/O, PL, …); null before the joining date. */
  code: string | null;
  dayValue: number;
  workedMinutes: number;
  late: boolean;
  leftEarly: boolean;
  /** After the last working day (or after today): not employed, not counted. */
  afterExit: boolean;
}

export interface FormerAttendanceCounts {
  present: number;
  halfDay: number;
  absent: number;
  weeklyOff: number;
  holiday: number;
  holidayWorked: number;
  paidLeave: number;
  unpaidLeave: number;
  compOff: number;
  incomplete: number;
  late: number;
  leftEarly: number;
  workedMinutes: number;
}

/** How this person is paid — decided by their worker type (lib/attendance/worker-type.ts). */
export type FormerPayBasis = "monthly_ctc" | "hourly" | "fixed_fee";

export const PAYMENT_TERM_LABEL: Record<FormerPayBasis, string> = {
  monthly_ctc: "Per day",
  hourly: "Hourly",
  fixed_fee: "Fixed monthly fee",
};

/**
 * The month's pay, priced by the same engine as Generate Salary
 * (`buildMonthInputRow` + `computeForRow`). Rupees.
 */
export interface FormerSalaryMonth {
  /** False when the month cannot be priced here — see `note`. */
  available: boolean;
  note: string | null;
  /** "Full Time", "First Half", … */
  workerTypeLabel: string;
  basis: FormerPayBasis;
  /** Monthly salary (CTC ÷ 12), hourly pay-at-target, or monthly fee. */
  monthlyAmount: number;
  /** ₹ per day (per-day basis) or per hour (hourly basis); null for a fixed fee. */
  rate: number | null;
  /** Payable days (per day) or paid hours (hourly); null for a fixed fee. */
  paidUnits: number | null;
  gross: number;
  overtimeAmount: number;
  pt: number;
  tds: number;
  advances: number;
  pendingBalanceIn: number;
  /** Salary to be paid for this month. */
  net: number;
  /** A salary run already generated for this month, if any. */
  run: { netPayable: number; disbursed: boolean; disbursedAmount: number | null } | null;
}

export interface FormerAttendanceMonth {
  year: number;
  month: number;
  lastWorkingDay: string | null;
  /** The last day counted: the last working day, or today if that is earlier. */
  countedThrough: string;
  days: FormerAttendanceDay[];
  counts: FormerAttendanceCounts;
  /** Payable day-value from the payroll pass (same figure payroll reads). */
  payableDayValue: number;
  /** Days of the month that were counted (joined and not after exit). */
  elapsedGradedDays: number;
  /** Null when the viewer may not see salaries. */
  salary?: FormerSalaryMonth | null;
}

export function emptyFormerCounts(): FormerAttendanceCounts {
  return {
    present: 0,
    halfDay: 0,
    absent: 0,
    weeklyOff: 0,
    holiday: 0,
    holidayWorked: 0,
    paidLeave: 0,
    unpaidLeave: 0,
    compOff: 0,
    incomplete: 0,
    late: 0,
    leftEarly: 0,
    workedMinutes: 0,
  };
}

export function summarizeFormerDays(input: {
  year: number;
  month: number;
  lastWorkingDay: string | null;
  countedThrough: string;
  days: FormerAttendanceDay[];
  payableDayValue: number;
  elapsedGradedDays: number;
}): FormerAttendanceMonth {
  const counts = emptyFormerCounts();
  for (const d of input.days) {
    if (d.afterExit || d.code === null) continue;
    counts.workedMinutes += d.workedMinutes;
    if (d.late) counts.late += 1;
    if (d.leftEarly) counts.leftEarly += 1;
    switch (d.code) {
      case "P":
        counts.present += 1;
        break;
      case "H/D":
        counts.halfDay += 1;
        break;
      case "A":
        counts.absent += 1;
        break;
      case "W/O":
        counts.weeklyOff += 1;
        break;
      case "H":
        counts.holiday += 1;
        break;
      case "HP":
      case "H-H/D":
        counts.holidayWorked += 1;
        break;
      case "PL":
        counts.paidLeave += 1;
        break;
      case "LWP":
        counts.unpaidLeave += 1;
        break;
      case "CO":
        counts.compOff += 1;
        break;
      case "incomplete":
        counts.incomplete += 1;
        break;
    }
  }
  return { ...input, counts };
}

/**
 * The months worth offering in the picker: from the joining month to the month
 * of the last working day (or `fallbackEnd` when no last working day is on
 * file), newest first, capped so a very long tenure stays a short list.
 */
export function formerAttendanceMonths(
  joinedAt: string | null,
  lastWorkingDay: string | null,
  fallbackEnd: string,
  max = 24,
): { year: number; month: number }[] {
  const end = (lastWorkingDay ?? fallbackEnd).slice(0, 7);
  const start = joinedAt ? joinedAt.slice(0, 7) : end;
  let y = Number(end.slice(0, 4));
  let m = Number(end.slice(5, 7));
  const out: { year: number; month: number }[] = [];
  if (!Number.isInteger(y) || !Number.isInteger(m)) return out;
  while (out.length < max) {
    out.push({ year: y, month: m });
    const key = `${y}-${String(m).padStart(2, "0")}`;
    if (key <= start) break;
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}
