import { describe, expect, it } from "vitest";
import {
  formerAttendanceMonths,
  summarizeFormerDays,
  type FormerAttendanceDay,
} from "@/lib/attendance/former-month";

function day(logDate: string, code: string | null, extra: Partial<FormerAttendanceDay> = {}): FormerAttendanceDay {
  return {
    logDate,
    weekday: new Date(`${logDate}T00:00:00Z`).getUTCDay(),
    inAt: null,
    outAt: null,
    code,
    dayValue: code === "P" || code === "W/O" ? 1 : code === "H/D" ? 0.5 : 0,
    workedMinutes: code === "P" ? 540 : code === "H/D" ? 270 : 0,
    late: false,
    leftEarly: false,
    afterExit: false,
    ...extra,
  };
}

describe("summarizeFormerDays", () => {
  it("counts days up to the last working day only", () => {
    const res = summarizeFormerDays({
      year: 2026,
      month: 11,
      lastWorkingDay: "2026-11-04",
      countedThrough: "2026-11-04",
      days: [
        day("2026-11-01", "W/O"),
        day("2026-11-02", "P", { late: true }),
        day("2026-11-03", "H/D", { leftEarly: true }),
        day("2026-11-04", "A"),
        // After the last working day: graded as absent by the engine, but the
        // person was no longer employed, so it must not be counted.
        day("2026-11-05", "A", { afterExit: true }),
        day("2026-11-06", "A", { afterExit: true }),
      ],
      payableDayValue: 2.5,
      elapsedGradedDays: 4,
    });
    expect(res.counts.present).toBe(1);
    expect(res.counts.halfDay).toBe(1);
    expect(res.counts.absent).toBe(1);
    expect(res.counts.weeklyOff).toBe(1);
    expect(res.counts.late).toBe(1);
    expect(res.counts.leftEarly).toBe(1);
    expect(res.counts.workedMinutes).toBe(810);
    // Payable days come straight from the payroll pass, untouched.
    expect(res.payableDayValue).toBe(2.5);
    expect(res.days).toHaveLength(6);
  });

  it("ignores days before joining", () => {
    const res = summarizeFormerDays({
      year: 2026,
      month: 10,
      lastWorkingDay: null,
      countedThrough: "2026-10-31",
      days: [day("2026-10-01", null), day("2026-10-02", "PL"), day("2026-10-03", "LWP"), day("2026-10-04", "CO")],
      payableDayValue: 2,
      elapsedGradedDays: 3,
    });
    expect(res.counts.paidLeave).toBe(1);
    expect(res.counts.unpaidLeave).toBe(1);
    expect(res.counts.compOff).toBe(1);
    expect(res.counts.absent).toBe(0);
  });
});

describe("formerAttendanceMonths", () => {
  it("lists exit month first, back to the joining month", () => {
    expect(formerAttendanceMonths("2026-08-20T00:00:00.000Z", "2026-11-04", "2026-11-16")).toEqual([
      { year: 2026, month: 11 },
      { year: 2026, month: 10 },
      { year: 2026, month: 9 },
      { year: 2026, month: 8 },
    ]);
  });

  it("crosses a year boundary and falls back when no last working day", () => {
    expect(formerAttendanceMonths("2025-12-01", null, "2026-01-10")).toEqual([
      { year: 2026, month: 1 },
      { year: 2025, month: 12 },
    ]);
  });

  it("is capped for long tenures", () => {
    expect(formerAttendanceMonths("2015-01-01", "2026-11-04", "2026-11-16", 6)).toHaveLength(6);
  });
});
