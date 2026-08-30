import { describe, it, expect } from "vitest";
import { summarize, type SummaryDay } from "@/lib/attendance/summary";
import {
  payableDaysByHours,
  weekKeyOf,
  type HoursRuleDay,
} from "@/lib/attendance/hours-rule";
import {
  reconcileMonth,
  payableHoursForMonth,
  type GradedDayInput,
} from "@/lib/attendance/hour-balance";
import { computeScheduleHourlySalary } from "@/lib/salary/compute";
import {
  resolveEffectiveConfig,
  FULL_TIME_DAILY_MINUTES,
} from "@/lib/attendance/effective-config";
import type { DayCodeResult } from "@/lib/attendance/status";

/**
 * SPEC §9 + §14 (cross-module) + §15 — the one-source-of-truth guarantees.
 *
 * These tests do not check any single formula. They check that the SAME month,
 * pushed through the surfaces that show it, comes out the same everywhere:
 *
 *     graded days ─┬─→ summarize()            (Attendance page / KPI bar)
 *                  ├─→ payableDaysByHours()   (month status / payable days)
 *                  └─→ reconcileMonth() → payableHoursForMonth()
 *                                       → computeScheduleHourlySalary()
 *                                              (My Salary + Payroll)
 *
 * The part-time cases are the ones that used to fail: the KPI bar divided a
 * part-timer's worked hours by a FULL-TIMER's 9-hour day, so the page showed a
 * shortfall the payslip never agreed with.
 */

const FULL_TIME = {
  workerType: "full_time",
  attOfficialStart: "10:00",
  attOfficialEnd: "19:00",
  attLateAfter: null,
  attEarlyBefore: null,
};
const PART_TIME = {
  workerType: "part_time",
  attOfficialStart: "10:00",
  attOfficialEnd: "14:30",
  attLateAfter: null,
  attEarlyBefore: null,
};

/** Mon–Sat of one week, each day worked `minutes`, all graded the same code. */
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

const asHoursRuleDays = (rows: ReturnType<typeof week>): HoursRuleDay[] =>
  rows.map((r) => ({
    weekKey: r.weekKey,
    code: r.code,
    dayValue: r.dayValue,
    workedMinutes: r.workedMinutes,
  }));

const asGraded = (rows: ReturnType<typeof week>): GradedDayInput[] =>
  rows.map((r) => ({ ...r, late: false, leftEarly: false }));

/* ────────────────────────────────────────────────────────────────────────── */

describe("§9 — the page and the payroll grade the same days identically", () => {
  it("FULL-TIME: a complete 54h week reads 6 days on both surfaces", () => {
    const cfg = resolveEffectiveConfig(FULL_TIME);
    const rows = week("2026-08-03", [540, 540, 540, 540, 540, 540]);

    const page = summarize(asSummaryDays(rows), 0, cfg.dailyTargetMinutes);
    const status = payableDaysByHours(asHoursRuleDays(rows), cfg.dailyTargetMinutes);

    expect(page.presentDays).toBe(6);
    expect(status).toBe(6);
    expect(page.presentDays).toBe(status);
  });

  it("PART-TIME: a complete week reads 6 days on both surfaces", () => {
    // The regression. Against a full-timer's 9h day an hourly shift scored 3 of
    // 6 — a phantom shortfall the KPI bar showed and the payslip never agreed
    // with. The day length comes from the RESOLVER, never from a literal here:
    // it is a policy number and it has already moved once.
    const cfg = resolveEffectiveConfig(PART_TIME);
    const day = cfg.dailyTargetMinutes;
    expect(day).toBeLessThan(FULL_TIME_DAILY_MINUTES);
    const rows = week("2026-08-03", [day, day, day, day, day, day]);

    const page = summarize(asSummaryDays(rows), 0, cfg.dailyTargetMinutes);
    const status = payableDaysByHours(asHoursRuleDays(rows), cfg.dailyTargetMinutes);

    expect(page.presentDays).toBe(6);
    expect(status).toBe(6);
    expect(page.deductionDays).toBe(0);
    expect(page.salaryReduced).toBe(0);
  });

  it("PART-TIME: a short week is short on BOTH surfaces, by the same amount", () => {
    const cfg = resolveEffectiveConfig(PART_TIME);
    const day = cfg.dailyTargetMinutes;
    // 4 full days + 2 empty → 4 of 6 days, whatever the day is worth.
    const rows = week("2026-08-03", [day, day, day, day, 0, 0]);

    const page = summarize(asSummaryDays(rows), 1000, cfg.dailyTargetMinutes);
    const status = payableDaysByHours(asHoursRuleDays(rows), cfg.dailyTargetMinutes);

    expect(page.presentDays).toBe(4);
    expect(status).toBe(4);
    expect(page.deductionDays).toBe(2);
  });
});

describe("§14 cross-module — attendance hours == My Salary hours == payroll hours", () => {
  const cfg = resolveEffectiveConfig(FULL_TIME);
  const OPTS = {
    month: "2026-08",
    weeklyTargetMinutes: cfg.weeklyTargetMinutes,
    waiverThresholdMinutes: cfg.waiverThresholdMinutes,
    workingDaysPerWeek: cfg.workingDaysPerWeek,
  };

  it("one month, one set of hours, whatever asks for it", () => {
    const rows = [
      ...week("2026-08-03", [540, 540, 540, 540, 540, 540]),
      ...week("2026-08-10", [540, 540, 540, 480, 540, 540]),
    ];
    const graded = asGraded(rows);
    const recon = reconcileMonth(graded, OPTS);
    const hours = payableHoursForMonth(graded, recon, cfg.dailyTargetMinutes);

    // The attendance page's raw worked hours…
    const page = summarize(asSummaryDays(rows), 0, cfg.dailyTargetMinutes);
    // …are the same minutes the payroll engine reconciled.
    expect(Math.round(page.workedHours * 60)).toBe(recon.totalActualMinutes);

    // …and My Salary / Payroll both read `payableHours` off THIS result, so
    // there is exactly one number for the month.
    const pay = computeScheduleHourlySalary({
      monthlySalary: 60_000,
      monthlyTargetHours: hours.targetHours,
      payableHoursRaw: hours.payableMinutesRaw / 60,
      chargeableHalfDays: recon.chargeableHalfDays,
      dailyTargetHours: cfg.dailyTargetMinutes / 60,
      ptExempt: true,
      tdsMonthly: 0,
      advances: 0,
      pendingBalanceIn: 0,
    });
    expect(pay.workedHours).toBe(hours.payableHours);
  });
});

describe("§15 — payable hours round DOWN to a whole hour, everywhere", () => {
  const cfg = resolveEffectiveConfig(FULL_TIME);

  const pay = (payableHoursRaw: number) =>
    computeScheduleHourlySalary({
      monthlySalary: 100_000,
      monthlyTargetHours: 200,
      payableHoursRaw,
      chargeableHalfDays: 0,
      dailyTargetHours: cfg.dailyTargetMinutes / 60,
      ptExempt: true,
      tdsMonthly: 0,
      advances: 0,
      pendingBalanceIn: 0,
    });

  it("8.75h, 8.5h and 8.0h all pay 8 hours — no surface may round up", () => {
    expect(pay(8.75).workedHours).toBe(8);
    expect(pay(8.5).workedHours).toBe(8);
    expect(pay(8.0).workedHours).toBe(8);
  });

  it("53.9h pays 53h, never 54h", () => {
    expect(pay(53.9).workedHours).toBe(53);
  });

  it("a negative raw figure can never invert into pay", () => {
    expect(pay(-5).workedHours).toBe(0);
    expect(pay(-5).gross).toBe(0);
  });

  it("payableHoursForMonth is the ONE place the floor happens", () => {
    const rows = week("2026-08-03", [530, 530, 530, 530, 530, 530]); // 53h
    const graded = asGraded(rows);
    const recon = reconcileMonth(graded, {
      month: "2026-08",
      weeklyTargetMinutes: cfg.weeklyTargetMinutes,
      waiverThresholdMinutes: cfg.waiverThresholdMinutes,
      workingDaysPerWeek: cfg.workingDaysPerWeek,
    });
    const hours = payableHoursForMonth(graded, recon, cfg.dailyTargetMinutes);
    expect(hours.payableMinutesRaw).toBe(53 * 60);
    expect(hours.payableHours).toBe(53);
    // Same input, same answer, through the money function.
    expect(pay(hours.payableMinutesRaw / 60).workedHours).toBe(53);
  });
});

describe("§8 — the half-day rule is decided ONCE, in attendance", () => {
  const cfg = resolveEffectiveConfig(FULL_TIME);
  const OPTS = {
    month: "2026-08",
    weeklyTargetMinutes: cfg.weeklyTargetMinutes,
    waiverThresholdMinutes: cfg.waiverThresholdMinutes,
    workingDaysPerWeek: cfg.workingDaysPerWeek,
  };

  /** Two short weeks carrying half-days only — neither reaches the waiver. */
  const rows = [
    ...week("2026-08-03", [300, 300, 300, 300, 300, 300], "H/D"),
    ...week("2026-08-10", [300, 300, 300, 300, 300, 300], "H/D"),
  ];

  it("the first three half-days are warnings; charging starts at the 4th", () => {
    const recon = reconcileMonth(asGraded(rows), OPTS);
    expect(recon.warnedHalfDays).toBe(3);
    expect(recon.chargeableHalfDays).toBe(recon.halfDayCharges.length - 3);
    expect(recon.halfDayCharges.slice(0, 3).every((c) => c.waived)).toBe(true);
    expect(recon.halfDayCharges.slice(3).every((c) => !c.waived)).toBe(true);
  });

  it("payroll CONSUMES that count — it never recounts half-days itself", () => {
    const recon = reconcileMonth(asGraded(rows), OPTS);
    const hours = payableHoursForMonth(asGraded(rows), recon, cfg.dailyTargetMinutes);
    const base = {
      monthlySalary: 90_000,
      monthlyTargetHours: hours.targetHours,
      payableHoursRaw: hours.payableMinutesRaw / 60,
      dailyTargetHours: cfg.dailyTargetMinutes / 60,
      ptExempt: true,
      tdsMonthly: 0,
      advances: 0,
      pendingBalanceIn: 0,
    };
    const charged = computeScheduleHourlySalary({
      ...base,
      chargeableHalfDays: recon.chargeableHalfDays,
    });
    const ifWeRecounted = computeScheduleHourlySalary({
      ...base,
      chargeableHalfDays: recon.halfDayCharges.length, // every half-day, no grace
    });
    // The grace is real money, and it comes from attendance — not from payroll.
    expect(charged.gross).toBeGreaterThan(ifWeRecounted.gross);
  });
});
