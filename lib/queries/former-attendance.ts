import "server-only";

import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { employees, salaryRuns } from "@/db/schema";
import { localDateString } from "@/lib/format";
import { getOrgSettings } from "@/lib/queries/org-settings";
import { getSalaryProfileFor } from "@/lib/queries/salary";
import {
  employeeEffectiveConfig,
  getEmployeeMonthStatus,
  NOT_JOINED_CODE,
} from "@/lib/queries/attendance-status";
import {
  isHoursPayrollMonth,
  payrollMonthFor,
  PAYROLL_HOURS_FROM,
  type EmployeePayrollMonth,
} from "@/lib/attendance/payroll-month";
import { asWorkerType, hourlyMonthlyAnchor, payBasisFor, WORKER_TYPE_LABELS } from "@/lib/attendance/worker-type";
import { buildMonthInputRow, computeForRow, toRowPayroll } from "@/lib/salary/generate";
import {
  summarizeFormerDays,
  type FormerAttendanceMonth,
  type FormerSalaryMonth,
} from "@/lib/attendance/former-month";

/**
 * ATTENDANCE + FINAL PAY FOR A FORMER EMPLOYEE — Admin → Employees → Previous
 * employees → View more, under Activity. Built for a leaver's final salary.
 *
 * Read-only. Attendance comes from the same grader (`getEmployeeMonthStatus`)
 * and payroll pass (`payrollMonthFor`) as the attendance dashboard; pay comes
 * from the same row builder and pricing (`buildMonthInputRow` + `computeForRow`)
 * as Generate Salary. Nothing here prices a day its own way.
 *
 * The one difference is WHERE THE MONTH STOPS. For someone who has left, the
 * days after their last working day are not absences — they were not employed.
 * So "today" for the grader is their last working day (or the real today, if
 * that is earlier). Later days come back as `future`, are excluded from every
 * count, from the payable figure and therefore from the pay.
 *
 * (Leavers are not in Generate Salary at all — `listSalaryProfiles` is
 * active-only — which is why this panel prices their month itself.)
 */

const DEFAULT_TZ = "Asia/Kolkata";

export async function getFormerEmployeeAttendance(
  employeeId: string,
  year: number,
  month: number,
  opts: { includeSalary: boolean },
): Promise<FormerAttendanceMonth | null> {
  const [emp, org] = await Promise.all([
    db
      .select({
        id: employees.id,
        employmentStatus: employees.employmentStatus,
        lastWorkingDay: employees.lastWorkingDay,
        workerType: employees.workerType,
        weeklyOff: employees.weeklyOff,
        attOfficialStart: employees.attOfficialStart,
        attOfficialEnd: employees.attOfficialEnd,
        attLateAfter: employees.attLateAfter,
        attEarlyBefore: employees.attEarlyBefore,
        attFullDayMinutes: employees.attFullDayMinutes,
        attHalfDayMinutes: employees.attHalfDayMinutes,
        weeklyTargetMinutes: employees.weeklyTargetMinutes,
        attendanceApplicable: employees.attendanceApplicable,
        sat1Working: employees.sat1Working,
        sat2Working: employees.sat2Working,
        sat3Working: employees.sat3Working,
        sat4Working: employees.sat4Working,
        sat5Working: employees.sat5Working,
        satOfficialStart: employees.satOfficialStart,
        satOfficialEnd: employees.satOfficialEnd,
      })
      .from(employees)
      .where(eq(employees.id, employeeId))
      .limit(1)
      .then((r) => r[0] ?? null),
    getOrgSettings(),
  ]);

  // Scoped to people who have actually left: this panel is not a back door to
  // a current employee's attendance or pay.
  if (!emp || (emp.employmentStatus !== "former" && emp.employmentStatus !== "anonymised")) {
    return null;
  }

  const today = localDateString(DEFAULT_TZ);
  const lwd = emp.lastWorkingDay ?? null;
  const countedThrough = lwd && lwd < today ? lwd : today;
  const monthKey = `${year}-${String(month).padStart(2, "0")}`;

  const cfg = employeeEffectiveConfig(emp, org);
  const status = await getEmployeeMonthStatus(employeeId, year, month, countedThrough);
  const { payroll } = payrollMonthFor(status.days, { month: monthKey, cfg, refTodayISO: countedThrough });

  /**
   * The WHOLE month's eligible hours target, for pricing an hourly hour.
   *
   * `payroll.targetHours` stops at the last working day, and the hourly engine
   * divides the monthly pay by it — so someone who left on the 20th and worked
   * every hour until then would be paid the full month. The rate must come from
   * the full month (graded up to its last day, or today if the month is still
   * running); only the HOURS stop at the last working day.
   */
  const fullMonthTargetHours = async (): Promise<number> => {
    const lastOfMonth = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    const ref = lastOfMonth < today ? lastOfMonth : today;
    if (ref <= countedThrough) return payroll.targetHours;
    const whole = await getEmployeeMonthStatus(employeeId, year, month, ref);
    return payrollMonthFor(whole.days, { month: monthKey, cfg, refTodayISO: ref }).payroll.targetHours;
  };

  const result = summarizeFormerDays({
    year,
    month,
    lastWorkingDay: lwd,
    countedThrough,
    days: status.days.map((d) => ({
      logDate: d.logDate,
      weekday: d.weekday,
      inAt: d.inAt,
      outAt: d.outAt,
      code: d.code === NOT_JOINED_CODE ? null : d.code,
      dayValue: d.dayValue,
      workedMinutes: d.workedMinutes,
      late: d.late,
      leftEarly: d.leftEarly,
      afterExit: d.future,
    })),
    payableDayValue: payroll.payableDayValue,
    elapsedGradedDays: payroll.elapsedGradedDays,
  });

  if (!opts.includeSalary) return { ...result, salary: null };
  return {
    ...result,
    salary: await priceFormerMonth(employeeId, monthKey, status.summary, payroll, fullMonthTargetHours),
  };
}

async function priceFormerMonth(
  employeeId: string,
  monthKey: string,
  summary: { payableDays: number; totalWorkedMinutes: number },
  payroll: EmployeePayrollMonth,
  fullMonthTargetHours: () => Promise<number>,
): Promise<FormerSalaryMonth> {
  const [profile, run] = await Promise.all([
    getSalaryProfileFor(employeeId),
    db
      .select({
        netPayable: salaryRuns.netPayable,
        disbursed: salaryRuns.disbursed,
        disbursedAmount: salaryRuns.disbursedAmount,
      })
      .from(salaryRuns)
      .where(and(eq(salaryRuns.employeeId, employeeId), eq(salaryRuns.month, monthKey)))
      .limit(1)
      .then((r) => r[0] ?? null),
  ]);

  const storedRun = run
    ? {
        netPayable: Number(run.netPayable) || 0,
        disbursed: run.disbursed,
        disbursedAmount: run.disbursedAmount == null ? null : Number(run.disbursedAmount),
      }
    : null;

  const workerType = asWorkerType(profile?.workerType);
  const empty: FormerSalaryMonth = {
    available: false,
    note: null,
    workerTypeLabel: WORKER_TYPE_LABELS[workerType],
    basis: payBasisFor(workerType),
    monthlyAmount: 0,
    rate: null,
    paidUnits: null,
    gross: 0,
    overtimeAmount: 0,
    pt: 0,
    tds: 0,
    advances: 0,
    pendingBalanceIn: 0,
    net: 0,
    run: storedRun,
  };

  if (!profile) return { ...empty, note: "No salary profile on file." };
  // Earlier months were paid from the frozen HR sheet and are never re-priced.
  if (!isHoursPayrollMonth(monthKey)) {
    return {
      ...empty,
      note: `Months before ${PAYROLL_HOURS_FROM} were paid from the HR sheet — see the Salary module for that month.`,
    };
  }

  const rowPayroll = toRowPayroll(payroll);
  if (payBasisFor(workerType) === "hourly") {
    // Hourly: rate from the whole month's target (see fullMonthTargetHours).
    rowPayroll.monthlyTargetHours = await fullMonthTargetHours();
  }
  // This panel already prices from its own whole-month figure above; keep it
  // the only divisor so a former employee's figures are unchanged.
  delete rowPayroll.fullMonthRateTargetHours;
  const row = await buildMonthInputRow(profile, monthKey, {
    payableDays: summary.payableDays,
    workedMinutes: summary.totalWorkedMinutes,
    // Late marks are not charged on top of hours (see assembleMonthInputs).
    lateMarksInMonth: 0,
    payroll: rowPayroll,
    overtimeThresholdHours: payroll.requiredElapsedMinutes / 60,
  });
  if (!row.hasProfile) {
    return { ...empty, basis: row.payBasis, note: "The salary profile has no pay amount set for this payment term." };
  }

  const b = computeForRow(row);
  const monthlyAmount =
    row.payBasis === "hourly"
      ? hourlyMonthlyAnchor({ annualCtc: profile.annualCtc, monthlyPayAtTarget: profile.monthlyPayAtTargetRaw ?? 0 })
      : row.payBasis === "fixed_fee"
        ? profile.monthlyFee
        : b.monthlyCtc;

  return {
    ...empty,
    available: true,
    basis: row.payBasis,
    monthlyAmount,
    rate: row.payBasis === "hourly" ? (b.hourlyRate ?? null) : row.payBasis === "fixed_fee" ? null : b.perDay,
    paidUnits: row.payBasis === "hourly" ? (b.workedHours ?? null) : row.payBasis === "fixed_fee" ? null : b.effectiveDays,
    gross: b.gross,
    overtimeAmount: b.overtimeAmount ?? 0,
    pt: b.pt,
    tds: b.tds,
    advances: b.advances,
    pendingBalanceIn: b.pendingBalanceIn,
    net: b.net,
  };
}
