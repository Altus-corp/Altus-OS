import { describe, it, expect } from "vitest";
import {
  resolveEffectiveConfig,
  PART_TIME_DAILY_MINUTES,
  WORKING_DAYS_PER_WEEK,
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
 * A CUSTOM PART-TIME WEEK — a target this employee alone is held to.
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

/**
 * The custom week under test. Deliberately NOT the standard one: the whole
 * point is a target that differs from the default, so it is expressed as
 * "the default plus a day" rather than as a literal that could silently
 * BECOME the default the next time policy moves (4.5h/27h already became
 * 5h/30h once, which is exactly how a test like this rots into a no-op).
 */
const DEFAULT_WEEK = PART_TIME_DAILY_MINUTES * WORKING_DAYS_PER_WEEK;
const CUSTOM_WEEK = DEFAULT_WEEK + PART_TIME_DAILY_MINUTES * 1.2;
/** One day of the custom week. */
const CUSTOM_DAY = CUSTOM_WEEK / WORKING_DAYS_PER_WEEK;

describe("precedence — one weekly target, three possible sources", () => {
  it("the EMPLOYEE column wins when it is set", () => {
    const cfg = resolveEffectiveConfig({
      ...BASE,
      weeklyTargetMinutes: CUSTOM_WEEK,
      profileWeeklyTargetMinutes: DEFAULT_WEEK,
    });
    expect(cfg.weeklyTargetMinutes).toBe(CUSTOM_WEEK);
  });

  it("the PAY-SIDE column is used when the employee column is unset", () => {
    // This is the case that was broken: 30h recorded only against the salary
    // profile, and attendance graded the person against 27h.
    const cfg = resolveEffectiveConfig({
      ...BASE,
      weeklyTargetMinutes: null,
      profileWeeklyTargetMinutes: CUSTOM_WEEK,
    });
    expect(cfg.weeklyTargetMinutes).toBe(CUSTOM_WEEK);
  });

  it("the worker-type default applies only when NEITHER is set", () => {
    const cfg = resolveEffectiveConfig({ ...BASE });
    expect(cfg.weeklyTargetMinutes).toBe(DEFAULT_WEEK);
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
      expect(cfg.weeklyTargetMinutes).toBe(DEFAULT_WEEK);
    }
  });
});

describe("profileWeeklyMinutes — the numeric-string boundary", () => {
  it("converts what Postgres actually hands back", () => {
    expect(profileWeeklyMinutes("30.00")).toBe(30 * 60);
    expect(profileWeeklyMinutes("27")).toBe(27 * 60);
    expect(profileWeeklyMinutes(30)).toBe(30 * 60);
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

    expect(resolve(null, "30")).toBe(30 * 60); // pay-side column supplies it
    expect(resolve(CUSTOM_WEEK, "27")).toBe(CUSTOM_WEEK); // employee column wins
    expect(resolve(null, null)).toBe(DEFAULT_WEEK); // neither set → the default
  });
});

describe("a custom week divides into a custom DAY, and everything scales", () => {
  const cfg = resolveEffectiveConfig({ ...BASE, weeklyTargetMinutes: CUSTOM_WEEK });

  it("the week divided by the working days IS the day", () => {
    expect(cfg.dailyTargetMinutes).toBe(CUSTOM_DAY);
    expect(cfg.dailyTargetMinutes).not.toBe(PART_TIME_DAILY_MINUTES);
  });

  it("the full-day bar IS the custom day — the hourly-shift rule, scaled", () => {
    // Hourly shifts grade two-tier on this policy: a full shift is the day, and
    // there is no hours-based half-day tier (a forgotten punch is still H/D,
    // decided upstream in computeDayCode). What matters here is only that the
    // bar follows the CUSTOM day rather than the worker-type default.
    expect(cfg.fullDayMinutes).toBe(Math.round(CUSTOM_DAY));
    expect(cfg.fullDayMinutes).not.toBe(Math.round(PART_TIME_DAILY_MINUTES));
  });

  it("the waiver bar is the employee's OWN week, never the default, never 54h", () => {
    expect(cfg.waiverThresholdMinutes).toBe(CUSTOM_WEEK);
    expect(cfg.waiverThresholdMinutes).not.toBe(DEFAULT_WEEK);
    expect(cfg.waiverThresholdMinutes).not.toBe(54 * 60);
  });

  it("grades against the custom day, not the default one", () => {
    const grade = (workedMinutes: number) => {
      const end = 10 * 60 + workedMinutes;
      const hh = String(Math.floor(end / 60)).padStart(2, "0");
      const mm = String(end % 60).padStart(2, "0");
      return computeDayCode(
        { inAt: "10:00", outAt: `${hh}:${mm}` },
        toAttendanceSchedule(cfg),
        { isWeeklyOff: false },
        "23:59",
      ).code;
    };
    expect(grade(CUSTOM_DAY)).toBe("P"); // the full custom shift
    expect(grade(cfg.fullDayMinutes)).toBe("P"); // exactly at the bar
    expect(grade(cfg.fullDayMinutes - 30)).toBe("A"); // short of the shift
    // And the DEFAULT day is no longer enough for this person — the whole point
    // of a custom week that is longer than the standard one.
    expect(grade(PART_TIME_DAILY_MINUTES)).toBe("A");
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
  const cfg = resolveEffectiveConfig({ ...BASE, weeklyTargetMinutes: CUSTOM_WEEK });
  // Six full custom days = one complete custom week.
  const D = CUSTOM_DAY;
  const rows = week("2026-08-03", [D, D, D, D, D, D]);

  it("Attendance page: a complete custom week is 6 full days, no shortfall", () => {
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

  it("Payroll: the week's target is the CUSTOM week and it is fully met", () => {
    const recon = reconcileMonth(asGraded(rows), {
      month: "2026-08",
      weeklyTargetMinutes: cfg.weeklyTargetMinutes,
      waiverThresholdMinutes: cfg.waiverThresholdMinutes,
      workingDaysPerWeek: cfg.workingDaysPerWeek,
    });
    expect(recon.weeks[0]!.weeklyTargetMinutes).toBe(CUSTOM_WEEK);
    expect(recon.weeks[0]!.requirementSatisfied).toBe(true);
    expect(recon.weeks[0]!.deficitMinutes).toBe(0);
  });

  it("My Salary: the custom week's hours at the custom rate is the full pay", () => {
    const recon = reconcileMonth(asGraded(rows), {
      month: "2026-08",
      weeklyTargetMinutes: cfg.weeklyTargetMinutes,
      waiverThresholdMinutes: cfg.waiverThresholdMinutes,
      workingDaysPerWeek: cfg.workingDaysPerWeek,
    });
    const hours = payableHoursForMonth(asGraded(rows), recon, cfg.dailyTargetMinutes);
    const weekHours = CUSTOM_WEEK / 60;
    expect(hours.payableHours).toBe(weekHours);
    expect(hours.targetHours).toBe(weekHours);

    const monthlySalary = weekHours * 200; // a round ₹200/h, so the rate is exact
    const pay = computeScheduleHourlySalary({
      monthlySalary,
      monthlyTargetHours: hours.targetHours,
      payableHoursRaw: hours.payableMinutesRaw / 60,
      chargeableHalfDays: recon.chargeableHalfDays,
      dailyTargetHours: cfg.dailyTargetMinutes / 60,
      ptExempt: true,
      tdsMonthly: 0,
      advances: 0,
      pendingBalanceIn: 0,
    });
    expect(pay.hourlyRate).toBe(200); // monthlySalary ÷ the custom target
    expect(pay.workedHours).toBe(weekHours);
    expect(pay.gross).toBe(monthlySalary);
  });

  it("REGRESSION: grading them against the DEFAULT invents hours they never owed", () => {
    // The old behaviour, reproduced: the same six days measured against the
    // worker-type default because the custom target never reached this surface.
    const wrong = reconcileMonth(asGraded(rows), {
      month: "2026-08",
      weeklyTargetMinutes: DEFAULT_WEEK,
      waiverThresholdMinutes: DEFAULT_WEEK,
      workingDaysPerWeek: WORKING_DAYS_PER_WEEK,
    });
    const right = reconcileMonth(asGraded(rows), {
      month: "2026-08",
      weeklyTargetMinutes: cfg.weeklyTargetMinutes,
      waiverThresholdMinutes: cfg.waiverThresholdMinutes,
      workingDaysPerWeek: cfg.workingDaysPerWeek,
    });
    // Against the default the week looks like a SURPLUS that never existed.
    expect(wrong.weeks[0]!.surplusMinutes).toBe(CUSTOM_WEEK - DEFAULT_WEEK);
    expect(right.weeks[0]!.surplusMinutes).toBe(0);
  });

  it("a genuinely short week is short by the right amount", () => {
    // Five full days out of six, against the custom week.
    const short = week("2026-08-03", [D, D, D, D, D, 0]);
    const recon = reconcileMonth(asGraded(short), {
      month: "2026-08",
      weeklyTargetMinutes: cfg.weeklyTargetMinutes,
      waiverThresholdMinutes: cfg.waiverThresholdMinutes,
      workingDaysPerWeek: cfg.workingDaysPerWeek,
    });
    expect(recon.weeks[0]!.actualMinutes).toBe(CUSTOM_DAY * 5);
    expect(recon.weeks[0]!.weeklyTargetMinutes).toBe(CUSTOM_WEEK);
    expect(recon.weeks[0]!.deficitMinutes).toBe(CUSTOM_DAY);

    const page = summarize(asSummaryDays(short), 1000, cfg.dailyTargetMinutes);
    expect(page.presentDays).toBe(5);
  });
});
