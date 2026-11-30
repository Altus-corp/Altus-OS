import { describe, expect, it } from "vitest";
import { payrollMonthFor, type PayrollDayInput } from "@/lib/attendance/payroll-month";
import { computeHourlySalary } from "@/lib/salary/compute";

/**
 * AN HOURLY SHIFT'S RATE IS FIXED FOR THE MONTH.
 *
 * The rate divided the monthly pay by the month SO FAR, so it fell every
 * working day (Rs. 8,000 ÷ 75h = 106.67, then ÷ 80h = 100) and mid-month pay
 * previews overstated. It now divides by the whole month's target.
 *
 * Synthetic intern: Rs. 8,000/month, 5h/day, 6 days/week. November 2026 with
 * Sundays off and three holidays (9–11) → 22 working days → 110h.
 */
const CFG = {
  weeklyTargetMinutes: 30 * 60,
  waiverThresholdMinutes: 30 * 60,
  workingDaysPerWeek: 6,
  dailyTargetMinutes: 5 * 60,
};
const HOLIDAYS = new Set(["2026-11-09", "2026-11-10", "2026-11-11"]);

/** The month as the grader codes it on `refToday`: elapsed working days are
 *  worked 5h (P); upcoming working days grade "A" with no hours. */
function november(refToday: string, overrides: Record<string, Partial<PayrollDayInput>> = {}): PayrollDayInput[] {
  return Array.from({ length: 30 }, (_, i) => {
    const logDate = `2026-11-${String(i + 1).padStart(2, "0")}`;
    const isWeeklyOff = new Date(`${logDate}T00:00:00Z`).getUTCDay() === 0;
    const off = isWeeklyOff || HOLIDAYS.has(logDate);
    const elapsed = logDate <= refToday;
    const base: PayrollDayInput = {
      logDate,
      code: isWeeklyOff ? "W/O" : HOLIDAYS.has(logDate) ? "H" : elapsed ? "P" : "A",
      dayValue: off || elapsed ? 1 : 0,
      workedMinutes: !off && elapsed ? 300 : 0,
      late: false,
      leftEarly: false,
      isWeeklyOff,
    };
    return { ...base, ...(overrides[logDate] ?? {}) };
  });
}

const view = (refToday: string, o?: Record<string, Partial<PayrollDayInput>>) =>
  payrollMonthFor(november(refToday, o), { month: "2026-11", cfg: CFG, refTodayISO: refToday }).payroll;

function pay(refToday: string, workedHours: number) {
  const p = view(refToday);
  return computeHourlySalary({
    monthlyPayAtTarget: 8000,
    weeklyTargetHours: 30,
    daysInMonth: 30,
    workingHoursPerDay: 5,
    workedMinutes: workedHours * 60,
    overtimeEligible: true,
    eligibleTargetHours: p.targetHours,
    unpaidLeaveDays: p.unpaidLeaveDays,
    fullMonthRateTargetHours: p.fullMonthRateTargetMinutes / 60,
    ptExempt: true,
    tdsMonthly: 0,
    advances: 0,
    pendingBalanceIn: 0,
  });
}

describe("whole-month rate target", () => {
  it("counts every working day of the month, upcoming ones included", () => {
    expect(view("2026-11-20").fullMonthRateTargetMinutes).toBe(110 * 60);
  });

  it("does not change from one day to the next", () => {
    expect(view("2026-11-20").fullMonthRateTargetMinutes).toBe(view("2026-11-21").fullMonthRateTargetMinutes);
    expect(view("2026-11-05").fullMonthRateTargetMinutes).toBe(110 * 60);
  });

  it("equals the closed month's target, so final pay is unchanged", () => {
    const closed = view("2026-11-30");
    expect(closed.fullMonthRateTargetMinutes).toBe(closed.targetMinutes);
  });

  it("adds approved unpaid leave back (it must not raise the rate)", () => {
    const withLwp = view("2026-11-20", { "2026-11-25": { code: "LWP", dayValue: 0 } });
    expect(withLwp.fullMonthRateTargetMinutes).toBe(110 * 60);
  });

  it("keeps a booked paid leave in the target (it is credited at 5h)", () => {
    const withPl = view("2026-11-20", { "2026-11-26": { code: "PL", dayValue: 1 } });
    expect(withPl.fullMonthRateTargetMinutes).toBe(110 * 60);
  });
});

describe("computeHourlySalary prices at the fixed rate", () => {
  it("same hourly rate on the 20th and the 21st", () => {
    expect(pay("2026-11-20", 75).hourlyRate).toBe(pay("2026-11-21", 80).hourlyRate);
    expect(pay("2026-11-21", 80).hourlyRate).toBeCloseTo(8000 / 110, 2);
  });

  it("completing the whole month still pays exactly the monthly figure", () => {
    expect(pay("2026-11-30", 110).gross).toBe(8000);
  });

  it("hours beyond the month are paid at the same rate (intern surplus)", () => {
    expect(pay("2026-11-30", 120).gross).toBeCloseTo((8000 / 110) * 120, 1);
  });

  it("without the whole-month figure it falls back to the old divisor", () => {
    const r = computeHourlySalary({
      monthlyPayAtTarget: 8000,
      weeklyTargetHours: 30,
      daysInMonth: 30,
      workingHoursPerDay: 5,
      workedMinutes: 80 * 60,
      overtimeEligible: true,
      eligibleTargetHours: 80,
      ptExempt: true,
      tdsMonthly: 0,
      advances: 0,
      pendingBalanceIn: 0,
    });
    expect(r.hourlyRate).toBe(100);
  });
});
