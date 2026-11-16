import "server-only";

import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { employees } from "@/db/schema";
import { localDateString } from "@/lib/format";
import { getOrgSettings } from "@/lib/queries/org-settings";
import {
  employeeEffectiveConfig,
  getEmployeeMonthStatus,
  NOT_JOINED_CODE,
} from "@/lib/queries/attendance-status";
import { payrollMonthFor } from "@/lib/attendance/payroll-month";
import { summarizeFormerDays, type FormerAttendanceMonth } from "@/lib/attendance/former-month";

/**
 * ATTENDANCE FOR A FORMER EMPLOYEE — Admin → Employees → Previous employees →
 * View more, under Activity. Built for the final salary of someone who has left.
 *
 * Read-only. It reuses the same grader (`getEmployeeMonthStatus`) and the same
 * payroll pass (`payrollMonthFor`) as the attendance dashboard, so the figures
 * agree with what payroll reads; nothing here grades a day its own way.
 *
 * The one difference is WHERE THE MONTH STOPS. For someone who has left, the
 * days after their last working day are not absences — they were not employed.
 * So "today" for the grader is their last working day (or the real today, if
 * that is earlier). Later days come back as `future`, are excluded from every
 * count and from the payable figure, and show as "After exit" in the list.
 */

const DEFAULT_TZ = "Asia/Kolkata";

export async function getFormerEmployeeAttendance(
  employeeId: string,
  year: number,
  month: number,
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
  // a current employee's attendance (that lives on the attendance dashboard).
  if (!emp || (emp.employmentStatus !== "former" && emp.employmentStatus !== "anonymised")) {
    return null;
  }

  const today = localDateString(DEFAULT_TZ);
  const lwd = emp.lastWorkingDay ?? null;
  const countedThrough = lwd && lwd < today ? lwd : today;

  const status = await getEmployeeMonthStatus(employeeId, year, month, countedThrough);
  const mm = String(month).padStart(2, "0");
  const { payroll } = payrollMonthFor(status.days, {
    month: `${year}-${mm}`,
    cfg: employeeEffectiveConfig(emp, org),
    refTodayISO: countedThrough,
  });

  return summarizeFormerDays({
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
}
