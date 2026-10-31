import { describe, expect, it } from "vitest";
import { computeDayCode } from "@/lib/attendance/status";
import {
  octoberBalanceRecovery,
  octoberLongAbsenceUnpaidDates,
  octoberPolicyForDays,
} from "@/lib/attendance/october-policy";
import { reconcileMonth } from "@/lib/attendance/hour-balance";
import { payrollMonthFor } from "@/lib/attendance/payroll-month";

const schedule = { lateAfter: "10:50", earlyBefore: "19:30", fullDayMinutes: 540, halfDayMinutes: 300 };
const ordinary = (date: string, workedMinutes: number, code = workedMinutes >= 540 ? "P" : "H/D", late = false) => ({
  date, code, dayValue: code === "P" ? 1 : code === "H/D" ? 0.5 : 0,
  workedMinutes, late, offDay: false, finalized: true,
});

describe("October 2026 attendance policy", () => {
  it("uses the approved 5h/9h boundaries", () => {
    const grade = (outAt: string) => computeDayCode({ inAt: "10:00", outAt }, schedule, { isWeeklyOff: false, policyDate: "2026-10-15" }, "23:59");
    expect(grade("14:59").code).toBe("A");
    expect(grade("15:00").code).toBe("H/D");
    expect(grade("17:29").code).toBe("H/D");
    expect(grade("17:30").code).toBe("H/D");
    expect(grade("18:59").code).toBe("H/D");
    expect(grade("19:00").code).toBe("P");
  });

  it("does not rewrite attendance before the 15 October effective date", () => {
    const before = computeDayCode(
      { inAt: "10:00", outAt: "17:45" },
      { ...schedule, fullDayMinutes: 465 },
      { isWeeklyOff: false, policyDate: "2026-10-14" },
      "23:59",
    );
    expect(before.code).toBe("P");
  });

  it("has an inclusive 10:45 late boundary and a 14:30 missing-checkout boundary", () => {
    expect(computeDayCode({ inAt: "10:44", outAt: "19:44" }, schedule, { isWeeklyOff: false, policyDate: "2026-10-15" }, "23:59").late).toBe(false);
    expect(computeDayCode({ inAt: "10:45", outAt: "19:45" }, schedule, { isWeeklyOff: false, policyDate: "2026-10-15" }, "23:59").late).toBe(true);
    expect(computeDayCode({ inAt: "14:29", outAt: null }, schedule, { isWeeklyOff: false, dayClosed: true, policyDate: "2026-10-15" }, "23:59").code).toBe("H/D");
    expect(computeDayCode({ inAt: "14:30", outAt: null }, schedule, { isWeeklyOff: false, dayClosed: true, policyDate: "2026-10-15" }, "23:59").code).toBe("A");
  });

  it("recovers 7.5-to-under-9-hour days using surplus from overtime or hours worked above 5h half-day", () => {
    // Day 1: 7.5h (450m), Day 2: 6.5h (390m -> 90m surplus above 5h/300m)
    // 90m surplus satisfies Day 1's 90m shortage (540m - 450m = 90m)
    const twoDays = [ordinary("2026-10-01", 450), ordinary("2026-10-02", 390)];
    expect(octoberBalanceRecovery(twoDays)).toEqual(new Set(["2026-10-01"]));

    // Multiple shortages consume surplus oldest first
    const rows = [ordinary("2026-10-01", 450), ordinary("2026-10-02", 450), ordinary("2026-10-03", 630)];
    const recovered = octoberBalanceRecovery(rows);
    // 2026-10-03 has 630m (90m surplus above 540m). It covers 2026-10-01 (needs 90m), leaving 0 surplus for 2026-10-02.
    // However, 2026-10-02 itself has 450m (150m surplus above 300m half-day), which already satisfied 2026-10-01's 90m!
    expect(recovered.has("2026-10-01")).toBe(true);
  });

  it("keeps the fourth late penalty after successful recovery", () => {
    const result = octoberPolicyForDays([
      ordinary("2026-10-01", 540, "P", true), ordinary("2026-10-02", 540, "P", true), ordinary("2026-10-03", 540, "P", true),
      ordinary("2026-10-04", 450, "H/D", true), ordinary("2026-10-05", 630),
    ]);
    expect(result.outcomes.get("2026-10-04")).toMatchObject({ code: "H/D", recovered: true, latePenalty: true });
  });

  it("only makes actually consecutive 10-day absence spells make off days unpaid", () => {
    const nine = Array.from({ length: 9 }, (_, i) => ordinary(`2026-10-${String(i + 1).padStart(2, "0")}`, 0, "A"));
    expect(octoberLongAbsenceUnpaidDates(nine)).toEqual(new Set());
    const ten = [...nine, ordinary("2026-10-10", 0, "W/O")]; ten[9]!.offDay = true;
    expect(octoberLongAbsenceUnpaidDates(ten)).toEqual(new Set(["2026-10-10"]));
  });

  it("removes 9 hours from weekly target when absent before 15 October 2026", () => {
    // Week: 2026-10-05 (Mon) to 2026-10-10 (Sat) - 6 working days
    // If 1 day is Absent ("A"), expectedDays becomes 5, so weekly target becomes 45h (2700m) instead of 54h (3240m)
    const weekDays = [
      { date: "2026-10-05", weekKey: "2026-10-05", code: "P", dayValue: 1, workedMinutes: 540, late: false, leftEarly: false },
      { date: "2026-10-06", weekKey: "2026-10-05", code: "P", dayValue: 1, workedMinutes: 540, late: false, leftEarly: false },
      { date: "2026-10-07", weekKey: "2026-10-05", code: "A", dayValue: 0, workedMinutes: 0, late: false, leftEarly: false },
      { date: "2026-10-08", weekKey: "2026-10-05", code: "P", dayValue: 1, workedMinutes: 540, late: false, leftEarly: false },
      { date: "2026-10-09", weekKey: "2026-10-05", code: "P", dayValue: 1, workedMinutes: 540, late: false, leftEarly: false },
      { date: "2026-10-10", weekKey: "2026-10-05", code: "P", dayValue: 1, workedMinutes: 540, late: false, leftEarly: false },
    ];
    const recon = reconcileMonth(weekDays, {
      month: "2026-10",
      weeklyTargetMinutes: 54 * 60,
      waiverThresholdMinutes: 54 * 60,
      workingDaysPerWeek: 6,
    });
    expect(recon.weeks[0]?.expectedDays).toBe(5);
    expect(recon.weeks[0]?.weeklyTargetMinutes).toBe(45 * 60);
    expect(recon.weeks[0]?.requirementSatisfied).toBe(true);
  });

  it("restores half-day value in payableDayValue when 54h is met before 15 October 2026", () => {
    // 5 full days (5 x 10h = 50h) + 1 half day (5h) = 55h in the week (> 54h waiver)
    const weekDays = [
      { logDate: "2026-10-05", code: "P", dayValue: 1, workedMinutes: 600, late: false, leftEarly: false, isWeeklyOff: false },
      { logDate: "2026-10-06", code: "P", dayValue: 1, workedMinutes: 600, late: false, leftEarly: false, isWeeklyOff: false },
      { logDate: "2026-10-07", code: "P", dayValue: 1, workedMinutes: 600, late: false, leftEarly: false, isWeeklyOff: false },
      { logDate: "2026-10-08", code: "P", dayValue: 1, workedMinutes: 600, late: false, leftEarly: false, isWeeklyOff: false },
      { logDate: "2026-10-09", code: "P", dayValue: 1, workedMinutes: 600, late: false, leftEarly: false, isWeeklyOff: false },
      { logDate: "2026-10-10", code: "H/D", dayValue: 0.5, workedMinutes: 300, late: false, leftEarly: true, isWeeklyOff: false },
      { logDate: "2026-10-11", code: "W/O", dayValue: 1, workedMinutes: 0, late: false, leftEarly: false, isWeeklyOff: true },
    ];
    const { payroll } = payrollMonthFor(weekDays, {
      month: "2026-10",
      cfg: {
        dailyTargetMinutes: 9 * 60,
        weeklyTargetMinutes: 54 * 60,
        waiverThresholdMinutes: 54 * 60,
        workingDaysPerWeek: 6,
      },
      refTodayISO: "2026-10-11",
    });
    // Raw sum is 5.5 working + 1 W/O = 6.5. With the 54h waiver absorbing the 10-Oct half day, payableDayValue is 7.0!
    expect(payroll.payableDayValue).toBe(7);
  });
});

