import { describe, it, expect } from "vitest";
import {
  AdminUpsertPunch,
  AdminEditDayTimes,
  AdminDeletePunch,
  AdminReplaceDaySessions,
} from "@/lib/validators/attendance";

const EMP = "11111111-1111-4111-8111-111111111111";

describe("AdminUpsertPunch", () => {
  it("accepts a valid punch", () => {
    const r = AdminUpsertPunch.safeParse({
      employeeId: EMP,
      logDate: "2026-06-14",
      kind: "in",
      timeHHmm: "10:30",
      reason: "forgot",
    });
    expect(r.success).toBe(true);
  });

  it("rejects a bad time format", () => {
    const r = AdminUpsertPunch.safeParse({
      employeeId: EMP,
      logDate: "2026-06-14",
      kind: "in",
      timeHHmm: "9:5",
      reason: "forgot",
    });
    expect(r.success).toBe(false);
  });

  it("rejects an unknown reason", () => {
    const r = AdminUpsertPunch.safeParse({
      employeeId: EMP,
      logDate: "2026-06-14",
      kind: "in",
      timeHHmm: "10:30",
      reason: "vacation",
    });
    expect(r.success).toBe(false);
  });

  it("rejects a bad date format", () => {
    const r = AdminUpsertPunch.safeParse({
      employeeId: EMP,
      logDate: "14-06-2026",
      kind: "in",
      timeHHmm: "10:30",
      reason: "forgot",
    });
    expect(r.success).toBe(false);
  });

  it("rejects a non-uuid employee id", () => {
    const r = AdminUpsertPunch.safeParse({
      employeeId: "not-a-uuid",
      logDate: "2026-06-14",
      kind: "in",
      timeHHmm: "10:30",
      reason: "forgot",
    });
    expect(r.success).toBe(false);
  });

  it("rejects an unknown kind", () => {
    const r = AdminUpsertPunch.safeParse({
      employeeId: EMP,
      logDate: "2026-06-14",
      kind: "lunch",
      timeHHmm: "10:30",
      reason: "forgot",
    });
    expect(r.success).toBe(false);
  });

  it("rejects extra keys (strict)", () => {
    const r = AdminUpsertPunch.safeParse({
      employeeId: EMP,
      logDate: "2026-06-14",
      kind: "in",
      timeHHmm: "10:30",
      reason: "forgot",
      extra: true,
    });
    expect(r.success).toBe(false);
  });
});

describe("AdminEditDayTimes", () => {
  it("accepts in only", () => {
    const r = AdminEditDayTimes.safeParse({
      employeeId: EMP,
      logDate: "2026-06-14",
      inHHmm: "10:30",
    });
    expect(r.success).toBe(true);
  });

  it("accepts both", () => {
    const r = AdminEditDayTimes.safeParse({
      employeeId: EMP,
      logDate: "2026-06-14",
      inHHmm: "10:30",
      outHHmm: "19:30",
    });
    expect(r.success).toBe(true);
  });

  it("rejects when neither time is supplied", () => {
    const r = AdminEditDayTimes.safeParse({
      employeeId: EMP,
      logDate: "2026-06-14",
    });
    expect(r.success).toBe(false);
  });

  it("rejects a bad time format", () => {
    const r = AdminEditDayTimes.safeParse({
      employeeId: EMP,
      logDate: "2026-06-14",
      outHHmm: "7pm",
    });
    expect(r.success).toBe(false);
  });
});

describe("AdminDeletePunch", () => {
  it("accepts a valid delete", () => {
    const r = AdminDeletePunch.safeParse({
      employeeId: EMP,
      logDate: "2026-06-14",
      kind: "out",
    });
    expect(r.success).toBe(true);
  });

  it("rejects a bad date", () => {
    const r = AdminDeletePunch.safeParse({
      employeeId: EMP,
      logDate: "2026/06/14",
      kind: "out",
    });
    expect(r.success).toBe(false);
  });
});

describe("AdminReplaceDaySessions", () => {
  const base = { employeeId: EMP, logDate: "2026-10-22", reason: "correction" as const };

  it("accepts three ordered attendance sessions", () => {
    expect(AdminReplaceDaySessions.safeParse({
      ...base,
      sessions: [
        { inHHmm: "09:30", outHHmm: "12:00" },
        { inHHmm: "12:30", outHHmm: "16:00" },
        { inHHmm: "16:15", outHHmm: "20:00" },
      ],
    }).success).toBe(true);
  });

  it("allows only the final session to remain open", () => {
    expect(AdminReplaceDaySessions.safeParse({
      ...base,
      sessions: [
        { inHHmm: "09:30", outHHmm: null },
        { inHHmm: "12:30", outHHmm: "16:00" },
      ],
    }).success).toBe(false);
    expect(AdminReplaceDaySessions.safeParse({
      ...base,
      sessions: [
        { inHHmm: "09:30", outHHmm: "12:00" },
        { inHHmm: "12:30", outHHmm: null },
      ],
    }).success).toBe(true);
  });

  it("rejects a fourth, overlapping, reversed, or impossible session", () => {
    expect(AdminReplaceDaySessions.safeParse({
      ...base,
      sessions: Array.from({ length: 4 }, () => ({ inHHmm: "09:00", outHHmm: "10:00" })),
    }).success).toBe(false);
    expect(AdminReplaceDaySessions.safeParse({
      ...base,
      sessions: [
        { inHHmm: "09:00", outHHmm: "12:00" },
        { inHHmm: "11:59", outHHmm: "13:00" },
      ],
    }).success).toBe(false);
    expect(AdminReplaceDaySessions.safeParse({
      ...base,
      sessions: [{ inHHmm: "12:00", outHHmm: "11:00" }],
    }).success).toBe(false);
    expect(AdminReplaceDaySessions.safeParse({
      ...base,
      sessions: [{ inHHmm: "29:00", outHHmm: null }],
    }).success).toBe(false);
  });

  it("accepts overnight sessions crossing midnight", () => {
    // The exact case reported: evening sessions followed by past-midnight session
    expect(
      AdminReplaceDaySessions.safeParse({
        ...base,
        sessions: [
          { inHHmm: "18:02", outHHmm: "22:42" },
          { inHHmm: "23:40", outHHmm: "23:59" },
          { inHHmm: "00:00", outHHmm: "00:10" },
        ],
      }).success
    ).toBe(true);

    // Single session spanning across midnight
    expect(
      AdminReplaceDaySessions.safeParse({
        ...base,
        sessions: [{ inHHmm: "21:00", outHHmm: "05:00" }],
      }).success
    ).toBe(true);

    // Two sessions past midnight in correct order
    expect(
      AdminReplaceDaySessions.safeParse({
        ...base,
        sessions: [
          { inHHmm: "22:00", outHHmm: "01:00" },
          { inHHmm: "01:30", outHHmm: "04:00" },
        ],
      }).success
    ).toBe(true);
  });

  it("rejects overlapping sessions even when crossing midnight", () => {
    expect(
      AdminReplaceDaySessions.safeParse({
        ...base,
        sessions: [
          { inHHmm: "22:00", outHHmm: "01:00" },
          { inHHmm: "00:30", outHHmm: "03:00" },
        ],
      }).success
    ).toBe(false);
  });
});
