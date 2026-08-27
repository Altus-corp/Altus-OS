// Worker-type resolver — maps an employee's `worker_type` to its PAY BASIS
// (how salary is computed) and GRADING MODE (how attendance is measured). This
// is the single branch point the salary engine and the grader read, so the
// mapping lives in exactly one place. See db/enums.ts for the unions.

import {
  type WorkerType,
  type PayBasis,
  type GradingMode,
  WORKER_TYPES,
} from "@/db/enums";

export type { WorkerType, PayBasis, GradingMode };
export { WORKER_TYPES };

/** Human labels for pickers / badges. */
export const WORKER_TYPE_LABELS: Record<WorkerType, string> = {
  full_time: "Full-Time",
  afternoon_shift: "Afternoon / College Shift",
  part_time: "Part-Time (Hourly)",
  project_remote: "Project / Remote",
};

/** part-time → hourly, project → fixed fee, everything else → monthly CTC. */
export function payBasisFor(w: WorkerType): PayBasis {
  return w === "part_time" ? "hourly" : w === "project_remote" ? "fixed_fee" : "monthly_ctc";
}

/** part-time → hours target, project → work sessions, else day grading. */
export function gradingModeFor(w: WorkerType): GradingMode {
  return w === "part_time" ? "hours" : w === "project_remote" ? "session" : "day";
}

/**
 * THE HOURLY-SHIFT CATEGORY — part-time and afternoon/college shift.
 *
 * Sir, 2026-08: these two are ONE category. Same short day (4.5h), same week
 * (27h), and both are paid for hours worked beyond it. The only thing that still
 * separates them is where their monthly figure comes from — a part-timer has an
 * agreed `monthly_pay_at_target`, an afternoon-shift employee has a CTC — which
 * is `payBasisFor`'s business, not this one's.
 *
 * Defined ONCE and consumed everywhere (the schedule resolver, the Admin Panel's
 * requirement line, the overtime gate) so the two can never drift apart again:
 * afternoon shift used to inherit the full-timer's 9h/54h simply by not being
 * `part_time`, which is exactly the kind of default that quietly prices someone
 * against a week they were never asked to work.
 */
export function isHourlyShift(w: WorkerType): boolean {
  return w === "part_time" || w === "afternoon_shift";
}

/**
 * Does this worker type get PAID for hours worked beyond the monthly target?
 *
 * Only the hourly-graded shifts do — part-time and afternoon/college-shift, the
 * people the firm treats as interns. A full-timer who works 56h in a week keeps
 * the 2h surplus as CREDIT against a later short week in the same month (see
 * `reconcileMonth`), but is never paid cash for it; overtime is not part of a
 * salaried role here. Project/remote is on a retainer, so hours never move the
 * amount at all.
 *
 * The surplus itself is computed identically for everyone — this flag only
 * decides whether the month-end remainder converts to money. Kept beside
 * `payBasisFor` and `gradingModeFor` so "how is this person treated" stays one
 * branch point rather than a condition copied into the payroll code.
 */
export function earnsOvertime(w: WorkerType): boolean {
  return isHourlyShift(w);
}

/** Narrow an untrusted string to a WorkerType, defaulting to full_time. */
export function asWorkerType(v: string | null | undefined): WorkerType {
  return (WORKER_TYPES as readonly string[]).includes(v ?? "") ? (v as WorkerType) : "full_time";
}
