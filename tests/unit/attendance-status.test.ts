import { describe, it, expect } from "vitest";
import { computeDayCode } from "@/lib/attendance/status";
import type { AttendanceSchedule } from "@/lib/attendance/schedule";
// An EXPLICIT schedule, so these cases exercise the engine directly. In
// production the two cutoffs are resolved per employee from their own daily
// target (lib/attendance/effective-config.ts) — 9h/5h for a full-timer;
// hourly shifts use their own complete-shift threshold. Grading is three-tier:
//   >= fullDayMinutes -> P,  >= halfDayMinutes -> H/D,  below -> A.
const sched: AttendanceSchedule = { lateAfter:"10:50", earlyBefore:"19:20", fullDayMinutes:540, halfDayMinutes:300 };
const work = { isWeeklyOff:false };
describe("computeDayCode", () => {
  it("present on time", () => {
    const r = computeDayCode({inAt:"10:30", outAt:"19:30"}, sched, work, "20:00");
    expect(r).toMatchObject({ code:"P", dayValue:1, late:false, leftEarly:false, lateWaived:false });
    expect(r.workedMinutes).toBe(540);
  });
  it("late check-in, <9h => half day (Sir's 9h rule)", () => {
    // in 11:10 → out 19:30 = 8h20m worked (<9h) → HALF day now, not a full P.
    const r = computeDayCode({inAt:"11:10", outAt:"19:30"}, sched, work, "20:00");
    expect(r.late).toBe(true); expect(r.code).toBe("H/D"); expect(r.dayValue).toBe(0.5); expect(r.lateWaived).toBe(false);
  });
  it("late but >=9h waives", () => {
    const r = computeDayCode({inAt:"11:00", outAt:"20:05"}, sched, work, "21:00");
    expect(r.late).toBe(true); expect(r.lateWaived).toBe(true); expect(r.code).toBe("P");
  });
  it("keeps a late mark for the first hour after the configured late cutoff", () => {
    const r = computeDayCode({inAt:"11:50", outAt:"21:00"}, sched, work, "21:30");
    expect(r).toMatchObject({ code:"P", late:true, lateWaived:true, dayValue:1 });
  });
  it("keeps a late arrival as a full day when nine hours are completed", () => {
    const r = computeDayCode({inAt:"11:51", outAt:"21:30"}, sched, work, "22:00");
    expect(r).toMatchObject({ code:"P", late:true, lateWaived:true, dayValue:1 });
  });
  it("left early flagged, <9h => half day", () => {
    // in 10:30 → out 19:00 = 8h30m (<9h) and before 19:20 → early + half day.
    const r = computeDayCode({inAt:"10:30", outAt:"19:00"}, sched, work, "20:00");
    expect(r.leftEarly).toBe(true); expect(r.code).toBe("H/D"); expect(r.dayValue).toBe(0.5);
  });
  it("keeps an early checkout as full day after enough raw hours", () => {
    // The employee started early, worked nine hours, and still left before the
    // clock cutoff. Full completed hours take precedence over the clock mark.
    const r = computeDayCode({inAt:"09:00", outAt:"19:00"}, sched, work, "20:00");
    expect(r.leftEarly).toBe(true); expect(r.code).toBe("P"); expect(r.dayValue).toBe(1);
  });
  it("grades a 10:30-11:30 late arrival ending at 19:30 as half day", () => {
    const r = computeDayCode(
      { inAt:"11:30", outAt:"19:30" },
      { lateAfter:"10:30", earlyBefore:"19:30", fullDayMinutes:540, halfDayMinutes:300 },
      work,
      "20:00",
    );
    expect(r).toMatchObject({ code:"H/D", late:true, dayValue:0.5, workedMinutes:480 });
  });
  it("under the half-day floor => ABSENT, not half day", () => {
    // 11:00 -> 14:00 = 3h, below the 5h floor. Present-but-under-floor now
    // grades A (spec §3). The marks are still recorded for audit (§5).
    const r = computeDayCode({inAt:"11:00", outAt:"14:00"}, sched, work, "20:00");
    expect(r.code).toBe("A"); expect(r.dayValue).toBe(0);
    expect(r.workedMinutes).toBe(180);
  });
  it("at the half-day floor => half day", () => {
    const r = computeDayCode({inAt:"11:00", outAt:"16:00"}, sched, work, "20:00");
    expect(r.code).toBe("H/D"); expect(r.dayValue).toBe(0.5);
  });
  it("absent no check-in", () => {
    const r = computeDayCode({inAt:null, outAt:null}, sched, work, "20:00");
    expect(r.code).toBe("A"); expect(r.dayValue).toBe(0);
  });
  it("rejects phantom spillover minutes on a day with no punches", () => {
    const r = computeDayCode(
      { inAt:null, outAt:null, workedMinutes:24 * 60 },
      sched,
      work,
      "23:59",
    );
    expect(r).toMatchObject({ code:"A", dayValue:0, workedMinutes:0 });
  });
  it("does not award worked-holiday credit to a blank spillover day", () => {
    const r = computeDayCode(
      { inAt:null, outAt:null, workedMinutes:24 * 60 },
      sched,
      { isWeeklyOff:false, isHoliday:true },
      "23:59",
    );
    expect(r).toMatchObject({ code:"H", dayValue:1, workedMinutes:0 });
  });
  it("check-in but no check-out => half day (Sir #12)", () => {
    const r = computeDayCode({inAt:"10:30", outAt:null}, sched, work, "23:59");
    expect(r.code).toBe("H/D"); expect(r.dayValue).toBe(0.5);
  });
  it("keeps today's visible check-in provisional even if a stale total was supplied", () => {
    const r = computeDayCode(
      { inAt:"10:31", outAt:null, workedMinutes:13 * 60 + 28, openInAt:null },
      sched,
      work,
      "10:32",
    );
    expect(r).toMatchObject({ code:"H/D", dayValue:0.5, workedMinutes:1 });
  });
  it("weekly off, no work", () => {
    const r = computeDayCode({inAt:null,outAt:null}, sched, {isWeeklyOff:true}, "20:00");
    expect(r.code).toBe("W/O"); expect(r.dayValue).toBe(1);
  });
  it("future punches cannot create worked attendance", () => {
    const r = computeDayCode(
      { inAt:"00:00", outAt:"23:59" }, sched,
      { isWeeklyOff:false, future:true }, "23:59",
    );
    expect(r).toMatchObject({ code:"A", dayValue:0, workedMinutes:0 });
  });
  it("a holiday requires a complete punch pair before awarding worked-holiday credit", () => {
    const incomplete = computeDayCode(
      { inAt:"10:30", outAt:null }, sched,
      { isWeeklyOff:false, isHoliday:true }, "23:59",
    );
    expect(incomplete).toMatchObject({ code:"H", dayValue:1, workedMinutes:0 });

    const future = computeDayCode(
      { inAt:"00:00", outAt:"23:59" }, sched,
      { isWeeklyOff:false, isHoliday:true, future:true }, "23:59",
    );
    expect(future).toMatchObject({ code:"H", dayValue:1, workedMinutes:0 });
  });
});
