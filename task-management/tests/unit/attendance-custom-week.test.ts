import { describe, it, expect } from "vitest";
import {
  resolveEffectiveConfig,
  PART_TIME_DAILY_MINUTES,
} from "@/lib/attendance/effective-config";
import {
  profileWeeklyMinutes,
  weeklyTargetMinutesFor,
  payableDaysByHours,
  weekKeyOf,
} from "@/lib/attendance/hours-rule";
import { summarize, type SummaryDay } from "@/lib/attendance/summary";
import {
  reconcileMonth,
  payableHoursForMonth,
  type GradedDayInput,
} from "@/lib/attendance/hour-balance";
import { computeScheduleHourlySalary } from "@/lib/salary/compute";
import { computeDayCode, type DayCodeResult } from "@/lib/attendance/status";
import { toAttendanceSchedule } from "@/lib/attendance/effective-config";

/**
 * A CUSTOM PART-TIME WEEK — e.g. 30h rather than the standard 27h.
 *
 * The number lives in two columns: `employees.weekly_target_minutes` (written
 * by the Employee editor) and `salary_profiles.weekly_target_hours` (written by
 * the Salary Profile dialog). Attendance used to read only the first and fall
 * back to 27h; payroll used to read only the second and fall back to 27h. So a
 * custom 30h week reached whichever surface happened to hold the column that
 * was set, and the other one silently priced 27h.
 *
 * These tests pin ONE precedence — employee column, then pay-side column, then
 * the worker-type default — and then check that a 30h week produces the same
 * answer on the attendance page and in payroll.
 */

const BASE = {
  workerType: "part_time",
  attOfficialStart: "10:00",
  attOfficialEnd: "20:00", // a WINDOW, not a 10h day — hourly shifts go week-first
  attLateAfter: null,
  attEarlyBefore: null,
};

const THIRTY_H = 30 * 60;

describe("precedence — one weekly target, three possible sources", () => {
  it("the EMPLOYEE column wins when it is set", () => {
    const cfg = resolveEffectiveConfig({
      ...BASE,
      weeklyTargetMinutes: THIRTY_H,
      profileWeeklyTargetMinutes: 27 * 60,
    });
    expect(cfg.weeklyTargetMinutes).toBe(THIRTY_H);
  });

  it("the PAY-SIDE column is used when the employee column is unset", () => {
    // This is the case that was broken: 30h recorded only against the salary
    // profile, and attendance graded the person against 27h.
    const cfg = resolveEffectiveConfig({
      ...BASE,
      weeklyTargetMinutes: null,
      profileWeeklyTargetMinutes: THIRTY_H,
    });
    expect(cfg.weeklyTargetMinutes).toBe(THIRTY_H);
  });

  it("the worker-type default applies only when NEITHER is set", () => {
    const cfg = resolveEffectiveConfig({ ...BASE });
    expect(cfg.weeklyTargetMinutes).toBe(27 * 60);
    expect(cfg.dailyTargetMinutes).toBe(PART_TIME_DAILY_MINUTES);
  });

  it("a zero or negative stored target never becomes the target", () => {
    // A 0h week would make the hourly rate divide by zero.
    for (const bad of [0, -60]) {
      const cfg = resolveEffectiveConfig({
        ...BASE,
        weeklyTargetMinutes: bad,
        profileWeeklyTargetMinutes: null,
      });
      expect(cfg.weeklyTargetMinutes).toBe(27 * 60);
    }
  });
});

describe("profileWeeklyMinutes — the numeric-string boundary", () => {
  it("converts what Postgres actually hands back", () => {
    expect(profileWeeklyMinutes("30.00")).toBe(THIRTY_H);
    expect(profileWeeklyMinutes("27")).toBe(27 * 60);
    expect(profileWeeklyMinutes(30)).toBe(THIRTY_H);
  });

  it("returns null — not zero — for absent or unusable values", () => {
    expect(profileWeeklyMinutes(null)).toBeNull();
    expect(profileWeeklyMinutes(undefined)).toBeNull();
    expect(profileWeeklyMinutes("")).toBeNull();
    expect(profileWeeklyMinutes("0")).toBeNull();
    expect(profileWeeklyMinutes("not-a-number")).toBeNull();
  });

  it("composes with weeklyTargetMinutesFor the way the query layer uses it", () => {
    // Exactly the expression lib/queries/salary.ts evaluates: the employee
    // column, then the pay-side column, then the default. Typed as the query
    // layer types them so the coalescing is a real branch, not a literal.
    const resolve = (
      employeeMinutes: number | null,
      profileHours: string | null,
    ): number => weeklyTargetMinutesFor(employeeMinutes ?? profileWeeklyMinutes(profileHours));

    expect(resolve(null, "30")).toBe(THIRTY_H); // pay-side column supplies it
    expect(resolve(THIRTY_H, "27")).toBe(THIRTY_H); // employee column wins
    expect(resolve(null, null)).toBe(27 * 60); // neither set → the default
  });
});

describe("a 30h week produces a 5h DAY, and everything scales to it", () => {
  const cfg = resolveEffectiveConfig({ ...BASE, weeklyTargetMinutes: THIRTY_H });

  it("30h ÷ 6 working days = a 5h day", () => {
    expect(cfg.dailyTargetMinutes).toBe(5 * 60);
  });

  it("the grading cutoffs scale to that day, not to 4.5h or 9h", () => {
    // Same 7/9 and 5/9 ratios the full-timer gets, against a 5h day.
    expect(cfg.fullDayMinutes).toBe(Math.round(5 * 60 * (7 / 9)));
    expect(cfg.halfDayMinutes).toBe(Math.round(5 * 60 * (5 / 9)));
  });

  it("the waiver bar is the employee's OWN 30h, never 27h and never 54h", () => {
    expect(cfg.waiverThresholdMinutes).toBe(THIRTY_H);
  });

  it("a full 5h day grades P; the 4.5h that used to be full now grades H/D", () => {
    const grade = (inAt: string, outAt: string) =>
      computeDayCode({ inAt, outAt }, toAttendanceSchedule(cfg), { isWeeklyOff: false }, "23:59");
    expect(grade("10:00", "15:00").code).toBe("P"); // 5h
    expect(grade("10:00", "13:54").code).toBe("P"); // 3h54 ≈ the 3.89h full bar
    expect(grade("10:00", "13:00").code).toBe("H/D"); // 3h
    expect(grade("10:00", "12:00").code).toBe("A"); // 2h, under the floor
  });
});

/* ────────────────────────────────────────────────────────────────────────── */

function week(mondayYmd: string, minutes: number[], code = "P") {
  const [y, m, d] = mondayYmd.split("-").map(Number) as [number, number, number];
  return minutes.map((mins, i) => {
    const date = new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10);
    return { date, weekKey: weekKeyOf(date), code, workedMinutes: mins, dayValue: 1 };
  });
}
const asSummaryDays = (rows: ReturnType<typeof week>): SummaryDay[] =>
  rows.map((r) => ({
    date: r.date,
    weekKey: r.weekKey,
    offDay: false,
    elapsed: true,
    result: {
      code: r.code,
      dayValue: r.dayValue,
      late: false,
      leftEarly: false,
      lateWaived: false,
      workedMinutes: r.workedMinutes,
    } as DayCodeResult,
  }));
const asGraded = (rows: ReturnType<typeof week>): GradedDayInput[] =>
  rows.map((r) => ({ ...r, late: false, leftEarly: false }));

describe("cross-module — the custom week means the same thing everywhere", () => {
  const cfg = resolveEffectiveConfig({ ...BASE, weeklyTargetMinutes: THIRTY_H });
  // Six 5h days = a complete 30h week.
  const rows = week("2026-08-03", [300, 300, 300, 300, 300, 300]);

  it("Attendance page: a complete 30h week is 6 full days, no shortfall", () => {
    const page = summarize(asSummaryDays(rows), 1000, cfg.dailyTargetMinutes);
    expect(page.presentDays).toBe(6);
    expect(page.deductionDays).toBe(0);
    expect(page.salaryReduced).toBe(0);
  });

  it("Month status: the payable-days rule agrees with the page", () => {
    const status = payableDaysByHours(
      rows.map((r) => ({
        weekKey: r.weekKey,
        code: r.code,
        dayValue: r.dayValue,
        workedMinutes: r.workedMinutes,
      })),
      cfg.dailyTargetMinutes,
    );
    expect(status).toBe(6);
  });

  it("Payroll: the week's target is 30h and it is fully met", () => {
    const recon = reconcileMonth(asGraded(rows), {
      month: "2026-08",
      weeklyTargetMinutes: cfg.weeklyTargetMinutes,
      waiverThresholdMinutes: cfg.waiverThresholdMinutes,
      workingDaysPerWeek: cfg.workingDaysPerWeek,
    });
    expect(recon.weeks[0]!.weeklyTargetMinutes).toBe(THIRTY_H);
    expect(recon.weeks[0]!.requirementSatisfied).toBe(true);
    expect(recon.weeks[0]!.deficitMinutes).toBe(0);
  });

  it("My Salary: 30 payable hours at the 30h-week rate is the full week's pay", () => {
    const recon = reconcileMonth(asGraded(rows), {
      month: "2026-08",
      weeklyTargetMinutes: cfg.weeklyTargetMinutes,
      waiverThresholdMinutes: cfg.waiverThresholdMinutes,
      workingDaysPerWeek: cfg.workingDaysPerWeek,
    });
    const hours = payableHoursForMonth(asGraded(rows), recon, cfg.dailyTargetMinutes);
    expect(hours.payableHours).toBe(30);
    expect(hours.targetHours).toBe(30);

    const pay = computeScheduleHourlySalary({
      monthlySalary: 6000,
      monthlyTargetHours: hours.targetHours,
      payableHoursRaw: hours.payableMinutesRaw / 60,
      chargeableHalfDays: recon.chargeableHalfDays,
      dailyTargetHours: cfg.dailyTargetMinutes / 60,
      ptExempt: true,
      tdsMonthly: 0,
      advances: 0,
      pendingBalanceIn: 0,
    });
    expect(pay.hourlyRate).toBe(200); // 6000 ÷ 30h
    expect(pay.workedHours).toBe(30);
    expect(pay.gross).toBe(6000);
  });

  it("REGRESSION: grading a 30h person against 27h invents hours they never owed", () => {
    // The old behaviour, reproduced: same six days, measured against 27h.
    const wrong = reconcileMonth(asGraded(rows), {
      month: "2026-08",
      weeklyTargetMinutes: 27 * 60,
      waiverThresholdMinutes: 27 * 60,
      workingDaysPerWeek: 6,
    });
    const right = reconcileMonth(asGraded(rows), {
      month: "2026-08",
      weeklyTargetMinutes: cfg.weeklyTargetMinutes,
      waiverThresholdMinutes: cfg.waiverThresholdMinutes,
      workingDaysPerWeek: cfg.workingDaysPerWeek,
    });
    // Against 27h the week looks like a 3h SURPLUS that never existed.
    expect(wrong.weeks[0]!.surplusMinutes).toBe(3 * 60);
    expect(right.weeks[0]!.surplusMinutes).toBe(0);
  });

  it("a genuinely short week is short by the right amount against 30h", () => {
    // 5 days of 5h = 25h against a 30h week.
    const short = week("2026-08-03", [300, 300, 300, 300, 300, 0]);
    const recon = reconcileMonth(asGraded(short), {
      month: "2026-08",
      weeklyTargetMinutes: cfg.weeklyTargetMinutes,
      waiverThresholdMinutes: cfg.waiverThresholdMinutes,
      workingDaysPerWeek: cfg.workingDaysPerWeek,
    });
    expect(recon.weeks[0]!.actualMinutes).toBe(25 * 60);
    expect(recon.weeks[0]!.weeklyTargetMinutes).toBe(THIRTY_H);
    expect(recon.weeks[0]!.deficitMinutes).toBe(5 * 60);

    const page = summarize(asSummaryDays(short), 1000, cfg.dailyTargetMinutes);
    expect(page.presentDays).toBe(5);
  });
});
