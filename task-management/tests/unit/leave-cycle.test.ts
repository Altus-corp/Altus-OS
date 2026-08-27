import { describe, it, expect } from "vitest";
import {
  leaveCycleFor,
  leaveCycleLabel,
  previousCycleEnd,
  daysInDateRange,
  balanceWindow,
  overlapDays,
} from "@/lib/attendance/leave-cycle";
import {
  allowedLeaveKinds,
  isPaidLeaveEligible,
  leaveKindAllowedFor,
} from "@/lib/attendance/leave-eligibility";
describe("leaveCycleFor", () => {
  it("first 6 months after probation-end → allowance 3", () => {
    const c = leaveCycleFor("2026-01-01", "2026-03-15");
    expect(c.allowance).toBe(3); expect(c.half).toBe(1); expect(c.beforeProbation).toBe(false);
    expect(c.cycleStart).toBe("2026-01-01"); expect(c.cycleEnd).toBe("2026-06-30");
  });
  it("months 6-12 → allowance 4", () => {
    const c = leaveCycleFor("2026-01-01", "2026-09-15");
    expect(c.allowance).toBe(4); expect(c.half).toBe(2);
    expect(c.cycleStart).toBe("2026-07-01"); expect(c.cycleEnd).toBe("2026-12-31");
  });
  it("second year repeats", () => {
    const c = leaveCycleFor("2026-01-01", "2027-02-01");
    expect(c.allowance).toBe(3); expect(c.cycleStart).toBe("2027-01-01");
  });
  it("before probation-end → 0", () => {
    const c = leaveCycleFor("2026-06-01", "2026-03-01");
    expect(c.allowance).toBe(0); expect(c.beforeProbation).toBe(true);
  });
  it("daysInDateRange inclusive", () => {
    expect(daysInDateRange("2026-03-01","2026-03-03")).toBe(3);
    expect(daysInDateRange("2026-03-01","2026-03-01")).toBe(1);
  });
});

describe("balanceWindow (probation clamp)", () => {
  it("clamps the lower bound up to probation-end when it's after cycleStart", () => {
    // probation-end mid-cycle → window starts at probation-end, not cycleStart.
    const w = balanceWindow("2026-03-15", "2026-01-01", "2026-06-30");
    expect(w).toEqual({ from: "2026-03-15", to: "2026-06-30" });
  });
  it("keeps cycleStart when probation-end precedes it", () => {
    const w = balanceWindow("2025-12-01", "2026-01-01", "2026-06-30");
    expect(w).toEqual({ from: "2026-01-01", to: "2026-06-30" });
  });
  it("returns null when probation-end is after cycleEnd (empty window)", () => {
    expect(balanceWindow("2026-08-01", "2026-01-01", "2026-06-30")).toBeNull();
  });
});

describe("overlapDays (clamped used-day count)", () => {
  it("counts only days inside the window", () => {
    // leave 10–20 Mar, window opens 15 Mar → only 15–20 count (6 days).
    expect(overlapDays("2026-03-10", "2026-03-20", "2026-03-15", "2026-06-30")).toBe(6);
  });
  it("counts the full leave when entirely inside the window", () => {
    expect(overlapDays("2026-04-01", "2026-04-03", "2026-01-01", "2026-06-30")).toBe(3);
  });
  it("returns 0 when the leave is entirely before the window", () => {
    expect(overlapDays("2026-02-01", "2026-02-05", "2026-03-15", "2026-06-30")).toBe(0);
  });
  it("clamps the upper bound to cycleEnd", () => {
    // leave 28 Jun – 5 Jul, cycle ends 30 Jun → 28,29,30 count (3 days).
    expect(overlapDays("2026-06-28", "2026-07-05", "2026-01-01", "2026-06-30")).toBe(3);
  });
});

describe("leaveCycleFor — fixed calendar half-years (Jan–Jun / Jul–Dec)", () => {
  it("puts the period boundaries on the calendar, NOT on the probation anniversary", () => {
    // Probation ended 15 Mar. The old anchored rule gave this person a private
    // Mar–Aug window; the calendar rule gives them Jan–Jun like everyone else.
    const c = leaveCycleFor("2026-03-15", "2026-05-20");
    expect(c.cycleStart).toBe("2026-01-01");
    expect(c.cycleEnd).toBe("2026-06-30");
    expect(c.half).toBe(1);
    expect(c.allowance).toBe(3);
  });

  it("two employees with different probation dates share one period", () => {
    const a = leaveCycleFor("2024-02-10", "2026-09-01");
    const b = leaveCycleFor("2026-07-30", "2026-09-01");
    expect(a.cycleStart).toBe(b.cycleStart);
    expect(a.cycleEnd).toBe(b.cycleEnd);
    expect(a.allowance).toBe(4);
    expect(b.allowance).toBe(4);
  });

  it("every month maps to the right half", () => {
    for (const m of ["01", "02", "03", "04", "05", "06"]) {
      expect(leaveCycleFor("2020-01-01", `2026-${m}-15`).half).toBe(1);
    }
    for (const m of ["07", "08", "09", "10", "11", "12"]) {
      expect(leaveCycleFor("2020-01-01", `2026-${m}-15`).half).toBe(2);
    }
  });

  it("boundary days belong to their own period", () => {
    expect(leaveCycleFor("2020-01-01", "2026-06-30").cycleEnd).toBe("2026-06-30");
    expect(leaveCycleFor("2020-01-01", "2026-07-01").cycleStart).toBe("2026-07-01");
  });

  it("before probation-end: 0 allowance, but the period is still named", () => {
    const c = leaveCycleFor("2026-09-01", "2026-08-20");
    expect(c.beforeProbation).toBe(true);
    expect(c.allowance).toBe(0);
    expect(c.cycleStart).toBe("2026-07-01");
    expect(c.cycleEnd).toBe("2026-12-31");
  });

  it("nothing carries across the Jun/Dec boundary — H2 grants its own 4", () => {
    // Someone who used 0 of 3 in H1 still gets exactly 4 (not 7) in H2.
    expect(leaveCycleFor("2026-01-01", "2026-07-01").allowance).toBe(4);
  });
});

describe("leaveCycleLabel / previousCycleEnd", () => {
  it("labels each half", () => {
    expect(leaveCycleLabel({ half: 1, cycleStart: "2026-01-01" })).toBe("Jan–Jun 2026");
    expect(leaveCycleLabel({ half: 2, cycleStart: "2026-07-01" })).toBe("Jul–Dec 2026");
  });
  it("walks back one period, crossing the year at January", () => {
    expect(previousCycleEnd("2026-07-01")).toBe("2026-06-30");
    expect(previousCycleEnd("2026-01-01")).toBe("2025-12-31");
  });
});

describe("leave eligibility by worker type", () => {
  it("only a full-timer accrues paid leave", () => {
    expect(isPaidLeaveEligible("full_time")).toBe(true);
    expect(isPaidLeaveEligible("afternoon_shift")).toBe(false);
    expect(isPaidLeaveEligible("part_time")).toBe(false);
    expect(isPaidLeaveEligible("project_remote")).toBe(false);
  });

  it("a full-timer is offered both kinds; everyone else only unpaid", () => {
    expect([...allowedLeaveKinds("full_time")]).toEqual(["paid", "unpaid"]);
    expect([...allowedLeaveKinds("afternoon_shift")]).toEqual(["unpaid"]);
    expect([...allowedLeaveKinds("part_time")]).toEqual(["unpaid"]);
    expect([...allowedLeaveKinds("project_remote")]).toEqual(["unpaid"]);
  });

  it("the guard refuses paid leave for the hourly/contract archetypes", () => {
    expect(leaveKindAllowedFor("full_time", "paid")).toBe(true);
    expect(leaveKindAllowedFor("afternoon_shift", "paid")).toBe(false);
    expect(leaveKindAllowedFor("part_time", "paid")).toBe(false);
    expect(leaveKindAllowedFor("project_remote", "paid")).toBe(false);
  });

  it("unpaid leave is available to every archetype", () => {
    for (const w of ["full_time", "afternoon_shift", "part_time", "project_remote"] as const) {
      expect(leaveKindAllowedFor(w, "unpaid")).toBe(true);
    }
  });
});
