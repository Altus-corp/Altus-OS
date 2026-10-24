import { describe, expect, it } from "vitest";
import { displaySessions, foldPunchSessions } from "@/lib/attendance/punch-pairs";

const at = (value: string) => new Date(value);

describe("attendance punch pairs", () => {
  it("adds every completed pair from the same day", () => {
    const days = foldPunchSessions([
      { kind: "in", loggedAt: at("2026-10-08T03:00:00Z") },
      { kind: "out", loggedAt: at("2026-10-08T06:00:00Z") },
      { kind: "in", loggedAt: at("2026-10-08T09:00:00Z") },
      { kind: "out", loggedAt: at("2026-10-08T13:00:00Z") },
      { kind: "in", loggedAt: at("2026-10-08T15:00:00Z") },
      { kind: "out", loggedAt: at("2026-10-08T16:30:00Z") },
    ], "UTC");

    const day = days.get("2026-10-08");
    expect(day).toMatchObject({ workedMinutes: 510, firstInAt: "03:00", lastOutAt: "16:30" });
    expect(displaySessions(day?.punches ?? [])).toEqual([
      { inAt: "03:00", outAt: "06:00", workedMinutes: 180 },
      { inAt: "09:00", outAt: "13:00", workedMinutes: 240 },
      { inAt: "15:00", outAt: "16:30", workedMinutes: 90 },
    ]);
  });

  it("shows incomplete and unmatched punches without inventing a pair", () => {
    expect(displaySessions([
      { kind: "out", at: "09:00" },
      { kind: "in", at: "10:00" },
      { kind: "in", at: "14:00" },
    ])).toEqual([
      { inAt: null, outAt: "09:00", workedMinutes: null },
      { inAt: "10:00", outAt: null, workedMinutes: null },
      { inAt: "14:00", outAt: null, workedMinutes: null },
    ]);
  });

  it("splits an overnight pair exactly at the local midnight", () => {
    const days = foldPunchSessions([
      { kind: "in", loggedAt: at("2026-10-08T15:00:00Z") },
      { kind: "out", loggedAt: at("2026-10-08T18:00:00Z") },
      { kind: "in", loggedAt: at("2026-10-08T21:00:00Z") },
      { kind: "out", loggedAt: at("2026-10-09T02:00:00Z") },
    ], "UTC");

    // 3pm–6pm = 3h and 9pm–2am = 3h before midnight + 2h after midnight.
    expect(days.get("2026-10-08")?.workedMinutes).toBe(360);
    expect(days.get("2026-10-09")?.workedMinutes).toBe(120);
  });

  it("does not let an earlier unmatched check-in corrupt the next valid day", () => {
    const days = foldPunchSessions([
      { kind: "in", loggedAt: at("2026-10-20T18:00:00Z") },
      { kind: "in", loggedAt: at("2026-10-21T18:02:00Z") },
      { kind: "out", loggedAt: at("2026-10-21T22:52:00Z") },
    ], "UTC");

    expect(days.get("2026-10-20")).toMatchObject({
      firstInAt: "18:00",
      lastOutAt: null,
      workedMinutes: 0,
      openInAt: "18:00",
    });
    expect(days.get("2026-10-21")).toMatchObject({
      firstInAt: "18:02",
      lastOutAt: "22:52",
      workedMinutes: 290,
      openInAt: null,
    });
    expect(displaySessions(days.get("2026-10-21")?.punches ?? [])).toEqual([
      { inAt: "18:02", outAt: "22:52", workedMinutes: 290 },
    ]);
  });
  it("properly closes an auto-close punch at the same timestamp without leaking to next day", () => {
    const days = foldPunchSessions([
      { kind: "in", loggedAt: at("2026-10-23T05:05:00Z") },
      { kind: "out", loggedAt: at("2026-10-23T05:05:00Z"), source: "admin", reason: "forgot", recordedById: null },
      { kind: "in", loggedAt: at("2026-10-24T04:53:00Z") },
      { kind: "out", loggedAt: at("2026-10-24T14:00:00Z") },
    ], "Asia/Kolkata");

    const fri = days.get("2026-10-23");
    expect(fri).toMatchObject({
      firstInAt: "10:35",
      lastOutAt: "10:35",
      workedMinutes: 0,
      autoClosed: true,
      openInAt: null,
    });

    const sat = days.get("2026-10-24");
    expect(sat).toMatchObject({
      firstInAt: "10:23",
      lastOutAt: "19:30",
      workedMinutes: 547,
      autoClosed: false,
      openInAt: null,
    });
  });
});
