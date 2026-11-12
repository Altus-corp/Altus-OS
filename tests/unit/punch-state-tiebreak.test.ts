import { describe, expect, it, vi } from "vitest";
import { comparePunches, latestPunch } from "@/lib/attendance/punch-order";
import { pickEarlyMorningLogDate } from "@/lib/attendance/record-punch";

vi.mock("@/lib/db", () => ({ db: {} }));

const at = (iso: string) => new Date(iso);

describe("punch order tie-break (auto-closed day)", () => {
  // Forgot to check out: the 23:59 job writes an out stamped at the in's time.
  const autoClosedDay = [
    { kind: "in" as const, at: at("2026-11-06T10:36:00+05:30") },
    { kind: "out" as const, at: at("2026-11-06T10:36:00+05:30") },
  ];

  it("treats the check-out as last when timestamps tie", () => {
    expect(latestPunch(autoClosedDay)?.kind).toBe("out");
    expect(latestPunch([...autoClosedDay].reverse())?.kind).toBe("out");
  });

  it("sorts the tied pair in before out, so the day reads closed", () => {
    const sorted = [...autoClosedDay].reverse().sort(comparePunches);
    expect(sorted.map((p) => p.kind)).toEqual(["in", "out"]);
  });

  it("still orders by time first", () => {
    const punches = [
      { kind: "out" as const, at: at("2026-11-06T10:36:00+05:30") },
      { kind: "in" as const, at: at("2026-11-12T10:30:00+05:30") },
    ];
    expect(latestPunch(punches)?.kind).toBe("in");
  });

  it("returns null for no punches", () => {
    expect(latestPunch([])).toBeNull();
  });
});

describe("early-morning punch date (overnight shift)", () => {
  it("files a check-out under the date of the check-in it closes (session started after midnight)", () => {
    // 7 Nov 00:24 in (filed 7 Nov) → 02:36 out must also be 7 Nov.
    expect(pickEarlyMorningLogDate("2026-11-07", "out", { kind: "in", logDate: "2026-11-07" })).toBe("2026-11-07");
  });

  it("files a check-out under yesterday when the session started yesterday evening", () => {
    // 6 Nov 22:00 in → 7 Nov 02:00 out stays with the 6 Nov shift.
    expect(pickEarlyMorningLogDate("2026-11-07", "out", { kind: "in", logDate: "2026-11-06" })).toBe("2026-11-06");
  });

  it("starts today's day for a check-in after midnight when no session is open", () => {
    // 6 Nov 23:10 out → 7 Nov 00:24 in is a new 7 Nov day.
    expect(pickEarlyMorningLogDate("2026-11-07", "in", { kind: "out", logDate: "2026-11-06" })).toBe("2026-11-07");
    expect(pickEarlyMorningLogDate("2026-11-07", "in", null)).toBe("2026-11-07");
  });

  it("does not follow an open check-in older than yesterday", () => {
    expect(pickEarlyMorningLogDate("2026-11-07", "in", { kind: "in", logDate: "2026-11-04" })).toBe("2026-11-07");
  });
});
