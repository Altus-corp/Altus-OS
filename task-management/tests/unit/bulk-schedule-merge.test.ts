import { describe, expect, it } from "vitest";
import {
  mergeScheduleForBulk,
  type CurrentRates,
  type CurrentSchedule,
} from "@/lib/employees/bulk-schedule-merge";

/**
 * The failure this guards against: an admin ticks 25 people, changes ONLY
 * Worker Type, and every one of them silently loses their pay rates — because
 * the underlying work-profile action re-derives salary_profiles from whatever
 * it is handed.
 */

const FULL_TIMER: CurrentSchedule = { workerType: "full_time" };
const PART_TIMER: CurrentSchedule = { workerType: "part_time" };
const AFTERNOON: CurrentSchedule = { workerType: "afternoon_shift" };
const PROJECT: CurrentSchedule = { workerType: "project_remote" };

const RATES: CurrentRates = {
  monthlyPayAtTarget: "3500.00",
  weeklyTargetHours: "27.00",
  monthlyFee: "15000.00",
};

const ID = "0705ae8a-888b-44df-8a8e-ca6a98c5bbba";

describe("mergeScheduleForBulk", () => {
  it("an empty patch carries the employee's own worker type through", () => {
    const out = mergeScheduleForBulk(ID, PART_TIMER, RATES, {});
    expect(out.employeeId).toBe(ID);
    expect(out.workerType).toBe("part_time");
  });

  it("a part-timer keeps BOTH rate figures when only the worker type is touched", () => {
    const out = mergeScheduleForBulk(ID, PART_TIMER, RATES, { workerType: "part_time" });
    expect(out.monthlyPayAtTarget).toBe(3500);
    expect(out.weeklyTargetHours).toBe(27);
    expect(out.monthlyFee).toBeNull();
  });

  it("an afternoon shift keeps its weekly target but never a monthly-pay figure", () => {
    // It is paid from a CTC — a second monthly figure would be a second source
    // of truth for the same salary.
    const out = mergeScheduleForBulk(ID, AFTERNOON, RATES, {});
    expect(out.weeklyTargetHours).toBe(27);
    expect(out.monthlyPayAtTarget).toBeNull();
  });

  it("project/remote keeps only its monthly fee", () => {
    const out = mergeScheduleForBulk(ID, PROJECT, RATES, {});
    expect(out.monthlyFee).toBe(15000);
    expect(out.monthlyPayAtTarget).toBeNull();
    expect(out.weeklyTargetHours).toBeNull();
  });

  it("a full-timer carries no hourly or fee rates at all", () => {
    const out = mergeScheduleForBulk(ID, FULL_TIMER, RATES, {});
    expect(out.monthlyPayAtTarget).toBeNull();
    expect(out.weeklyTargetHours).toBeNull();
    expect(out.monthlyFee).toBeNull();
  });

  it("switching a part-timer to full-time drops the rates that no longer apply", () => {
    const out = mergeScheduleForBulk(ID, PART_TIMER, RATES, { workerType: "full_time" });
    expect(out.workerType).toBe("full_time");
    expect(out.monthlyPayAtTarget).toBeNull();
    expect(out.weeklyTargetHours).toBeNull();
  });

  it("missing rates degrade to null rather than NaN", () => {
    const out = mergeScheduleForBulk(ID, PART_TIMER, undefined, {});
    expect(out.monthlyPayAtTarget).toBeNull();
    expect(out.weeklyTargetHours).toBeNull();
  });

  it("a blank or garbage numeric column reads back as null, never NaN", () => {
    const out = mergeScheduleForBulk(
      ID,
      PART_TIMER,
      { monthlyPayAtTarget: "", weeklyTargetHours: "abc", monthlyFee: null },
      {},
    );
    expect(out.monthlyPayAtTarget).toBeNull();
    expect(out.weeklyTargetHours).toBeNull();
  });

  it("an unknown worker-type string falls back to full_time", () => {
    const out = mergeScheduleForBulk(ID, { workerType: "wat" }, RATES, {});
    expect(out.workerType).toBe("full_time");
  });
});
