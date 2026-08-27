import "server-only";
import {
  type SalaryInput,
  type SalaryBreakdown,
  computeSalary,
  computeHourlySalary,
  computeFixedFeeSalary,
  computeScheduleHourlySalary,
} from "@/lib/salary/compute";
import {
  type WorkerType,
  type PayBasis,
  earnsOvertime,
  payBasisFor,
} from "@/lib/salary/worker-type";
import { daysInMonth, fyForMonth } from "@/lib/salary/period";
import {
  listSalaryProfiles,
  sumAdvances,
  lastDisbursedRemainder,
} from "@/lib/queries/salary";
import { isPtExempt } from "@/lib/salary/pt-policy";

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
  annualCtc: number;
  hasProfile: boolean; // false → no pay config for this basis; caller flags "attendance-only"
  input: SalaryInput; // ready for computeSalary (monthly_ctc path)
  // Worker types (0177) — which pay basis to compute + the basis-specific inputs.
  workerType: WorkerType;
  payBasis: PayBasis;
  workedMinutes: number; // actual worked minutes this month (hourly basis)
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
    monthlyTargetHours: number;
    payableHoursRaw: number;
    dailyTargetHours: number;
    chargeableHalfDays: number;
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
  // ── HOUR-BASED PAY (spec §14) ────────────────────────────────────────────
  // The primary method for anyone whose pay tracks attendance. Applies only
  // when the month carries a schedule-derived payroll view — i.e. app-graded
  // months. Fixed-fee (project/remote) is excluded on purpose: a retainer is
  // not hours. Frozen historical months fall through to the legacy paths
  // below and are never re-derived.
  if (r.payroll && r.payBasis !== "fixed_fee" && r.payroll.monthlyTargetHours > 0) {
    const monthlySalary =
      r.payBasis === "hourly" ? r.hourlyProfile.monthlyPayAtTarget : r.annualCtc / 12;
    return computeScheduleHourlySalary({
      monthlySalary,
      monthlyTargetHours: r.payroll.monthlyTargetHours,
      payableHoursRaw: r.payroll.payableHoursRaw,
      chargeableHalfDays: r.payroll.chargeableHalfDays,
      dailyTargetHours: r.payroll.dailyTargetHours,
      // THE overtime gate. Interns (part-time + afternoon/college shift) are
      // paid the leftover surplus at their normal hourly rate; everyone else
      // gets 0, so their surplus stays what it always was — credit against a
      // short week inside the same month, never cash.
      overtimeHours: earnsOvertime(r.workerType) ? r.payroll.netSurplusHours : 0,
      ptExempt: r.input.ptExempt,
      tdsMonthly: r.input.tdsMonthly,
      advances: r.input.advances,
      pendingBalanceIn: r.input.pendingBalanceIn,
    });
  }

  if (r.payBasis === "hourly") {
    return computeHourlySalary({
      monthlyPayAtTarget: r.hourlyProfile.monthlyPayAtTarget,
      weeklyTargetHours: r.hourlyProfile.weeklyTargetHours,
      daysInMonth: r.daysInMonth,
      workedMinutes: r.workedMinutes,
      ptExempt: r.input.ptExempt,
      tdsMonthly: r.input.tdsMonthly,
      advances: r.input.advances,
      pendingBalanceIn: r.input.pendingBalanceIn,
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

/** Assemble per-employee salary-compute inputs for a YYYY-MM month from each
 *  employee's profile + advances + carry-forward. DB reads only — no writes. */
export async function assembleMonthInputs(month: string): Promise<MonthInputRow[]> {
  const dim = daysInMonth(month);
  const fy = fyForMonth(month);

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
  const profiles = await listSalaryProfiles();

  // Payable days are the full calendar month for everyone: with attendance gone
  // there is no per-day presence record to reduce them by. Join-date and
  // free-training proration still apply downstream (lib/salary/proration.ts).
  const payableDays = dim;

  const rows: MonthInputRow[] = [];
  for (const p of profiles) {
    const payBasis = payBasisFor(p.workerType);
    // Hourly (part-time / afternoon) pay bills at the contracted weekly target.
    const workedMinutes =
      payBasis === "hourly" ? Math.round(p.weeklyTargetHours * (dim / 7) * 60) : 0;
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
      payBasis === "hourly" ? p.monthlyPayAtTarget > 0
      : payBasis === "fixed_fee" ? p.monthlyFee > 0
      : p.annualCtc > 0;
    rows.push({
      employeeId: p.employeeId,
      name: p.name,
      fy,
      month,
      daysInMonth: dim,
      annualCtc: p.annualCtc,
      hasProfile,
      input: {
        annualCtc: p.annualCtc,
        payableDays,
        daysInMonth: dim,
        ptExempt,
        tdsMonthly: p.tdsMonthly,
        advances,
        pendingBalanceIn,
      },
      workerType: p.workerType,
      payBasis,
      workedMinutes,
      hourlyProfile: { monthlyPayAtTarget: p.monthlyPayAtTarget, weeklyTargetHours: p.weeklyTargetHours },
      feeProfile: { monthlyFee: p.monthlyFee },
    });
  }
  return rows;
}
