import { describe, expect, it } from "vitest";
import {
  octoberBalanceRecovery,
  octoberLongAbsenceUnpaidDates,
  octoberLatePenaltyDays,
  octoberMissingCheckoutCode,
  octoberPolicyForDays,
} from "@/lib/attendance/october-policy";
import { computeDayCode } from "@/lib/attendance/status";

const day = (date: string, workedMinutes: number, code = "P", offDay = false) => ({
  date,
  code,
  dayValue: code === "P" ? 1 : code === "H/D" ? 0.5 : 0,
  workedMinutes,
  late: false,
  offDay,
  elapsed: true,
});

describe("October 2026 attendance policy", () => {
  const schedule = { lateAfter: "10:50", earlyBefore: "19:30", fullDayMinutes: 540, halfDayMinutes: 300 };

  it("grades October daily hours and the inclusive 10:45 late boundary", () => {
    const half = computeDayCode(
      { inAt: "10:45", outAt: "16:00" },
      schedule,
      { isWeeklyOff: false, policyDate: "2026-10-01" },
      "20:00",
    );
    expect(half.code).toBe("H/D");
    expect(half.late).toBe(true);

    const absent = computeDayCode(
      { inAt: "10:45", outAt: "15:44" },
      schedule,
      { isWeeklyOff: false, policyDate: "2026-10-01" },
      "20:00",
    );
    expect(absent.code).toBe("A");
  });

  it("keeps the first three late marks free and charges each later mark", () => {
    expect(octoberLatePenaltyDays(3)).toBe(0);
    expect(octoberLatePenaltyDays(4)).toBe(0.5);
    expect(octoberLatePenaltyDays(6)).toBe(1.5);
  });

  it("uses the 14:30 missing-checkout boundary", () => {
    expect(octoberMissingCheckoutCode("14:29")).toBe("H/D");
    expect(octoberMissingCheckoutCode("14:30")).toBe("A");
  });

  it("recovers a 7.5 hour day from surplus in the next three working days", () => {
    const recovered = octoberBalanceRecovery([
      day("2026-10-01", 450, "H/D"),
      day("2026-10-02", 630),
      day("2026-10-03", 600),
    ]);
    expect(recovered.has("2026-10-01")).toBe(true);
  });

  it("does not recover a day after the three-working-day window", () => {
    const recovered = octoberBalanceRecovery([
      day("2026-10-01", 450, "H/D"),
      day("2026-10-02", 540),
      day("2026-10-03", 540),
      day("2026-10-04", 540),
      day("2026-10-05", 630),
    ]);
    expect(recovered.has("2026-10-01")).toBe(false);
  });

  it("makes off days unpaid inside a ten-day absence run", () => {
    const rows = [
      ...Array.from({ length: 10 }, (_, i) => {
        const date = `2026-10-${String(i + 1).padStart(2, "0")}`;
        const off = i === 5 || i === 6;
        return day(date, 0, off ? (i === 5 ? "H" : "W/O") : "A", off);
      }),
    ];
    const unpaid = octoberLongAbsenceUnpaidDates(rows);
    expect(unpaid.has("2026-10-06")).toBe(true);
    expect(unpaid.has("2026-10-07")).toBe(true);
  });

  it("returns recovered payable value without weekly carry", () => {
    const result = octoberPolicyForDays([
      day("2026-10-01", 450, "H/D"),
      day("2026-10-02", 630),
    ], 4);
    expect(result.payableDays).toBe(2);
    expect(result.latePenaltyDays).toBe(0.5);
  });
});
