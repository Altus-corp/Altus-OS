import "server-only";
import {
  type SalaryInput,
  type SalaryBreakdown,
  computeSalary,
  computeHourlySalary,
  computeFixedFeeSalary,
  computeDailySalary,
} from "@/lib/salary/compute";
import {
  type WorkerType,
  type PayBasis,
  earnsOvertime,
  payBasisFor,
  hourlyMonthlyAnchor,
} from "@/lib/attendance/worker-type";
import { daysInMonth, fyForMonth, todayKeyOf } from "@/lib/salary/period";
import {
  listSalaryProfiles,
  type SalaryProfileRow,
  getAttendanceSheetPayableMap,
  sumAdvances,
  lastDisbursedRemainder,
} from "@/lib/queries/salary";
import { getMonthDashboard } from "@/lib/queries/attendance-status";
import { getMonthDashboardMerged } from "@/lib/queries/attendance-sheet-report";

import { isPtExempt } from "@/lib/salary/pt-policy";
import { isHoursPayrollMonth, type EmployeePayrollMonth } from "@/lib/attendance/payroll-month";

/**
 * Attendance-source cutover. Months on/after this use the app's own PUNCH
 * attendance (attendance_logs → the grader), integrating the sheet-imported
 * history (synthetic 10:30/19:30 punches through 2026-07-10) with real punches
 * from 2026-07-11 onward. Earlier months keep computing from the frozen,
 * already-paid HR sheet mirror — never re-derived, so historical pay is stable.
 */
export const SALARY_PUNCH_CUTOVER = "2026-07";

export interface MonthInputRow {
  employeeId: string;
  name: string;
  fy: string;
  month: string; // YYYY-MM
  daysInMonth: number;
  /** Employee Master schedule target. This is salary's only daily-hours input. */
  workingHoursPerDay: number;
  annualCtc: number;
  hasProfile: boolean; // false → no pay config for this basis; caller flags "attendance-only"
  input: SalaryInput; // ready for computeSalary (monthly_ctc path)
  // Worker types (0177) — which pay basis to compute + the basis-specific inputs.
  workerType: WorkerType;
  payBasis: PayBasis;
  workedMinutes: number; // actual worked minutes this month (hourly basis)
  /**
   * Expected hours = elapsed working days × daily target (holidays/offs excluded)
   * — the SAME "required hours" the Attendance page measures overtime against.
   * Overtime pay is worked beyond this. Present only for app-graded months (it
   * comes from the live grader); absent months fall back to the calendar target.
   */
  overtimeThresholdHours?: number;
  hourlyProfile: { monthlyPayAtTarget: number; weeklyTargetHours: number };
  feeProfile: { monthlyFee: number };
  /**
   * SCHEDULE-BASED HOURLY PAYROLL (spec §1/§13/§14).
   *
   * Present only for app-graded months (SALARY_PUNCH_CUTOVER onward). When set,
   * pay is `floor(payableHours) × (monthlySalary ÷ monthlyTargetHours)` instead
   * of the old `per-day rate × payable days`. Absent on frozen historical
   * months, which deliberately keep computing exactly as they were paid.
   */
  payroll?: {
    /**
     * Σ day-values over the ELAPSED days of the month — the full-timer's whole
     * pay input (spec §4). `computeDailySalary` multiplies it by
     * `monthlySalary ÷ daysInMonth`; nothing else about a full-timer's month
     * touches the money.
     */
    payableDayValue: number;
    monthlyTargetHours: number;
    /** Whole month's target incl. upcoming days (+ unpaid leave): the FIXED
     *  divisor of an hourly shift's rate. Optional so older rows still price. */
    fullMonthRateTargetHours?: number;
    payableHoursRaw: number;
    dailyTargetHours: number;
    chargeableHalfDays: number;
    latePenaltyHalfDays: number;
    /**
     * Days of approved UNPAID leave. The target already excludes them (nobody
     * is asked to work an approved day off back), so without this the month
     * reads as complete and unpaid leave costs nothing — see
     * `ScheduleHourlyInput.unpaidLeaveDays`.
     */
    unpaidLeaveDays: number;
    /**
     * Month-end surplus that survived covering every short week, in hours.
     * Raw and worker-type-blind: whether it becomes MONEY is decided below by
     * `earnsOvertime`. A full-timer accrues exactly the same surplus and simply
     * is not paid for it.
     */
    netSurplusHours: number;
  };
}

/** Route a MonthInputRow to the correct pure pay function by its basis. */
export function computeForRow(r: MonthInputRow): SalaryBreakdown {
  // ── HOURLY PAY — everyone but a full-timer (Sir, 2026-08) ─────────────────
  // The rate divides by the month's ELIGIBLE target (holidays and weekly offs
  // removed — the same figure the full-time engine divides by), so an hourly
  // shift that clears every eligible hour of a holiday-shortened month is paid
  // the FULL monthly figure, with surplus beyond that target paid on top at
  // the same rate. computeHourlySalary itself guards the degenerate case
  // (a sparsely-graded month falls back to the calendar target so the rate
  // cannot explode) — see the guard inside it.
  if (r.payBasis === "hourly") {
    return computeHourlySalary({
      monthlyPayAtTarget: hourlyMonthlyAnchor({
        annualCtc: r.annualCtc,
        monthlyPayAtTarget: r.hourlyProfile.monthlyPayAtTarget,
      }),
      weeklyTargetHours: r.hourlyProfile.weeklyTargetHours,
      daysInMonth: r.daysInMonth,
      workingHoursPerDay: r.workingHoursPerDay,
      workedMinutes: r.workedMinutes,
      // Interns / hourly shifts are paid for hours worked beyond the eligible
      // target too — the same requirement attendance graded for the month.
      overtimeEligible: earnsOvertime(r.workerType),
      eligibleTargetHours:
        r.payroll && r.payroll.monthlyTargetHours > 0 ? r.payroll.monthlyTargetHours : null,
      unpaidLeaveDays: r.payroll?.unpaidLeaveDays ?? 0,
      // The rate is fixed for the month — see computeHourlySalary.
      fullMonthRateTargetHours: r.payroll?.fullMonthRateTargetHours ?? null,
      overtimeThresholdHours: r.overtimeThresholdHours,
      ptExempt: r.input.ptExempt,
      tdsMonthly: r.input.tdsMonthly,
      advances: r.input.advances,
      pendingBalanceIn: r.input.pendingBalanceIn,
    });
  }

  // ── DAILY PAY for the salaried full-timer (spec §4) ───────────────────────
  // Only monthly-CTC staff reach here. Applies when the month carries a graded
  // payroll view (app-graded months); frozen historical months fall through to
  // the legacy path below and are never re-derived.
  //
  // `monthlySalary ÷ daysInMonth × Σ day-values`. The hours the month produced
  // are carried onto the breakdown for DISPLAY, and play no part in the money —
  // see the header of computeDailySalary. A full-timer's weekly surplus is
  // absent from this call entirely, which is how it can never become cash.
  if (r.payroll && r.payBasis === "monthly_ctc") {
    return computeDailySalary({
      monthlySalary: r.annualCtc / 12,
      daysInMonth: r.daysInMonth,
      workingHoursPerDay: r.workingHoursPerDay,
      payableDayValue: r.payroll.payableDayValue,
      latePenaltyHalfDays: r.payroll.latePenaltyHalfDays,
      ptExempt: r.input.ptExempt,
      tdsMonthly: r.input.tdsMonthly,
      advances: r.input.advances,
      pendingBalanceIn: r.input.pendingBalanceIn,
      // Reported beside the money, never multiplied into it.
      workedHours: r.payroll.payableHoursRaw,
      targetHours: r.payroll.monthlyTargetHours,
    });
  }
  if (r.payBasis === "fixed_fee") {
    return computeFixedFeeSalary({
      monthlyFee: r.feeProfile.monthlyFee,
      tdsMonthly: r.input.tdsMonthly,
      advances: r.input.advances,
      pendingBalanceIn: r.input.pendingBalanceIn,
    });
  }
  return computeSalary(r.input);
}

/** Assemble per-employee salary-compute inputs for a YYYY-MM month from the
 *  attendance summary + each employee's profile + advances + carry-forward.
 *  DB reads only — no writes. */
export async function assembleMonthInputs(
  month: string,
  /**
   * "Now", for the elapsed-day bound (spec §3). Injectable so a recalculation
   * is DETERMINISTIC and testable rather than reading the wall clock from
   * inside the engine — and so idempotence (spec §13) is a property that can be
   * asserted. For a closed month every day has already elapsed, so this stops
   * affecting the result entirely.
   */
  now: Date = new Date(),
): Promise<MonthInputRow[]> {
  const today = todayKeyOf(now);
  const [y, m] = month.split("-").map(Number) as [number, number];

  // Resolve payableDays (+ late marks) per employee from the ACTIVE source, so
  // salary always matches what the attendance report shows for that month:
  //  • August 2026 onward → the app punch grader (attendance_logs): live
  //    attendance, late-mark deductions apply.
  //  • July 2026 (the transition month) → the MERGED view (getMonthDashboardMerged
  //    = the report's own source: LOCKED sheet counts for sheet people + app-native
  //    graded joiners). This makes July salary == the July attendance report.
  //  • earlier → the frozen HR sheet mirror (totalDaysWorked), never re-derived,
  //    so already-paid historical pay is stable.
  // Resolve payableDays (+ late) per employee so salary always matches what the
  // ATTENDANCE REPORT shows for the month:
  //  • August 2026 onward → the app punch grader (real attendance_logs).
  //  • July 2026 → the MERGED view (`getMonthDashboardMerged` = the report's own
  //    source: locked sheet days for sheet people + app-graded joiners). Sir's
  //    call: July salary follows the July attendance report's PAYABLE column
  //    (not the old salary sheet), even though it's higher.
  //  • earlier → the frozen HR sheet mirror, never re-derived (paid history stable).
  // Late-mark payable deductions apply ONLY from the app-native era (Aug 2026+).
  // July is the transition month: its payable comes from the MERGED report, whose
  // grader already reflects lateness by grading late arrivals as half-days — so a
  // second late deduction here would double-count and push FINAL DAYS below the
  // attendance PAYABLE the user compares against. For July, FINAL DAYS == PAYABLE.
  // SUPERSEDED by Sir's HOURS RULE (2026-08): payable days are now earned from
  // WORKED HOURS (9h = 1 day, 54h = a full week — lib/attendance/hours-rule.ts).
  // A late arrival or an early exit already lands as fewer worked hours and
  // therefore fewer payable days, so charging the old "every 3 marks = ½ day"
  // cut on top would deduct twice for the same event. Late marks are still
  // COUNTED and shown on the attendance surfaces as information.
  const applyLate = false;
  const profiles = await listSalaryProfiles();
  // payableDays + late for day-based pay, plus workedMinutes for hourly (part-
  // time) pay — both come from the same attendance summary.
  let payableFor: (id: string) => { payableDays: number; late: number; workedMinutes: number };
  /**
   * Schedule-derived payroll view, per employee (spec §13). Populated ONLY for
   * app-graded months — the frozen sheet era keeps its day-based figures so
   * already-paid history never moves.
   */
  let payrollFor: (id: string) => MonthInputRow["payroll"] = () => undefined;
  // Expected (required) hours per employee — elapsed working days × daily target,
  // the SAME figure the Attendance page's plus-minus/overtime reads. Overtime pay
  // is worked beyond this, so My Salary and Attendance report one number.
  let otThresholdFor: (id: string) => number | undefined = () => undefined;
  if (isHoursPayrollMonth(month)) {
    const dash = await getMonthDashboard(y, m, today);
    const byId = new Map(dash.map((r) => [r.employeeId, r.summary]));
    const payrollById = new Map(dash.map((r) => [r.employeeId, r.payroll]));
    payableFor = (id) => ({ payableDays: byId.get(id)?.payableDays ?? 0, late: byId.get(id)?.late ?? 0, workedMinutes: byId.get(id)?.totalWorkedMinutes ?? 0 });
    otThresholdFor = (id) => {
      const pr = payrollById.get(id);
      if (!pr) return undefined;
      return pr.requiredElapsedMinutes / 60;
    };
    payrollFor = (id) => {
      const pr = payrollById.get(id);
      return pr ? toRowPayroll(pr) : undefined;
    };
  } else if (month === "2026-07") {
    const dash = await getMonthDashboardMerged(y, m, today);
    const byId = new Map(dash.map((r) => [r.employeeId, r.summary]));
    payableFor = (id) => ({ payableDays: byId.get(id)?.payableDays ?? 0, late: byId.get(id)?.late ?? 0, workedMinutes: byId.get(id)?.totalWorkedMinutes ?? 0 });
  } else {
    const sheet = await getAttendanceSheetPayableMap(month);
    payableFor = (id) => ({ payableDays: sheet.get(id)?.totalDaysWorked ?? 0, late: 0, workedMinutes: 0 });
  }

  const rows: MonthInputRow[] = [];
  for (const p of profiles) {
    const { payableDays, late, workedMinutes } = payableFor(p.employeeId);
    rows.push(
      await buildMonthInputRow(p, month, {
        payableDays,
        workedMinutes,
        lateMarksInMonth: applyLate ? late : 0,
        payroll: payrollFor(p.employeeId),
        overtimeThresholdHours: otThresholdFor(p.employeeId),
      }),
    );
  }
  return rows;
}

/** Attendance figures one employee's month contributes to a pay row. */
export interface MonthAttendanceForPay {
  payableDays: number;
  workedMinutes: number;
  lateMarksInMonth: number;
  payroll: MonthInputRow["payroll"];
  overtimeThresholdHours: number | undefined;
}

/** The payroll view's figures in the shape a pay row carries (spec §13). */
export function toRowPayroll(pr: EmployeePayrollMonth): NonNullable<MonthInputRow["payroll"]> {
  return {
    // THE full-timer's pay input (spec §4) — Σ elapsed day-values.
    payableDayValue: pr.payableDayValue,
    monthlyTargetHours: pr.targetHours,
    fullMonthRateTargetHours: pr.fullMonthRateTargetMinutes / 60,
    // Precise hours, kept for reporting beside the money (spec §2).
    payableHoursRaw: pr.payableMinutesRaw / 60,
    dailyTargetHours: pr.dailyTargetMinutes / 60,
    chargeableHalfDays: pr.chargeableHalfDays,
    latePenaltyHalfDays: pr.latePenaltyHalfDays,
    unpaidLeaveDays: pr.unpaidLeaveDays,
    // Before September 2026 this is netted across the month. From September,
    // `payableHoursForMonth` settles every week separately: long-week hours
    // never cover a later short week.
    netSurplusHours: pr.netSurplusMinutes / 60,
  };
}

/**
 * Build ONE employee's pay row for a month from their profile and attendance.
 * `assembleMonthInputs` calls this for every active profile; the Previous
 * employees panel calls it for one leaver, so both price a month identically.
 * DB reads only (advances, carried-in remainder) — no writes.
 */
export async function buildMonthInputRow(
  p: SalaryProfileRow,
  month: string,
  att: MonthAttendanceForPay,
): Promise<MonthInputRow> {
  const dim = daysInMonth(month);
  const fy = fyForMonth(month);
  const { payableDays, workedMinutes, payroll } = att;
  const payBasis = payBasisFor(p.workerType);
  // part-timers are hourly and earn below the PT threshold → PT-exempt.
  const ptExempt = payBasis === "hourly" ? true : isPtExempt({
    employeeId: p.employeeId,
    designationName: p.designationName,
  });
  const [advances, pendingBalanceIn] = await Promise.all([
    sumAdvances(p.employeeId, month),
    lastDisbursedRemainder(p.employeeId, month),
  ]);
  // "hasProfile" = there's enough pay config to compute for THIS basis.
  const hasProfile =
    payBasis === "hourly" ? hourlyMonthlyAnchor({ annualCtc: p.annualCtc, monthlyPayAtTarget: p.monthlyPayAtTargetRaw ?? 0 }) > 0
    : payBasis === "fixed_fee" ? p.monthlyFee > 0
    : p.annualCtc > 0;
  return {
    employeeId: p.employeeId,
    name: p.name,
    fy,
    month,
    daysInMonth: dim,
    workingHoursPerDay: p.workingHoursPerDay,
    annualCtc: p.annualCtc,
    hasProfile,
    payroll,
    input: {
      annualCtc: p.annualCtc,
      payableDays,
      daysInMonth: dim,
      workingHoursPerDay: p.workingHoursPerDay,
      ptExempt,
      tdsMonthly: p.tdsMonthly,
      lateMarksInMonth: att.lateMarksInMonth,
      advances,
      pendingBalanceIn,
    },
    workerType: p.workerType,
    payBasis,
    workedMinutes,
    overtimeThresholdHours: att.overtimeThresholdHours,
    // RAW pay-at-target (null → 0) so the anchor can fall back to CTC/12 only
    // when it is genuinely unset — the admin's set value always wins.
    hourlyProfile: { monthlyPayAtTarget: p.monthlyPayAtTargetRaw ?? 0, weeklyTargetHours: p.weeklyTargetHours },
    feeProfile: { monthlyFee: p.monthlyFee },
  };
}
