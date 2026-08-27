import "server-only";
import {
  todayYmd,
  countPlannedItems,
  countPlannedWork,
  hasStartedDay,
} from "@/lib/queries/daily-checklist";
import { MIN_DAILY_ITEMS, MIN_ATTENDANCE_ITEMS } from "./constants";
// Re-export so existing server-side callers can still import it from here.
// CLIENT components must import from "@/lib/daily-checklist/constants" instead
// (this module is server-only — importing it from "use client" breaks the build).
export { MIN_DAILY_ITEMS, MIN_ATTENDANCE_ITEMS } from "./constants";

/**
 * Daily-checklist gate for the compulsory post-login wall: the day is planned
 * once there are ≥ MIN_DAILY_ITEMS items on today's plan.
 *
 * CRITICAL — counts `countPlannedItems` = the employee's COMMITTED items
 * (daily_checklist rows for today: personal items + tasks they actively pulled).
 * The client gate counts the SAME set (items where source === "personal"), so
 * the two can never disagree. Merely-assigned tasks due today do NOT count —
 * the user must ACTIVELY commit ≥ MIN, which is the whole point of the plan gate
 * (they show up as a pull-pool, not as pre-filled plan).
 */
export async function needsDailyChecklistPlan(
  employeeId: string,
  now: Date = new Date(),
): Promise<boolean> {
  return (await countPlannedItems(employeeId, todayYmd(now))) < MIN_DAILY_ITEMS;
}

/**
 * Role-based variant for the redesigned Plan-Your-Day (Goals Module 4). The
 * committed minimum differs by role — 3 for individual contributors, 5 for
 * managers (design §4) — so the caller passes `minItems`. Counts the SAME
 * `countPlannedItems` set as the legacy gate + the planner writes (daily_checklist
 * commits), so the gate and the /goals/plan surface can never drift. Used only
 * behind `planGateOn()`; the legacy `needsDailyChecklistPlan` is untouched.
 */
export async function needsGoalsPlanCommit(
  employeeId: string,
  minItems: number,
  now: Date = new Date(),
): Promise<boolean> {
  return (await countPlannedItems(employeeId, todayYmd(now))) < minItems;
}
