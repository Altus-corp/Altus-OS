// Worker-type resolver — maps an employee's `worker_type` to its PAY BASIS
// (how salary is computed). This is the single branch point the salary engine
// reads, so the mapping lives in exactly one place. See db/enums.ts for the
// unions.

import { type WorkerType, type PayBasis, WORKER_TYPES } from "@/db/enums";

export type { WorkerType, PayBasis };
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

/**
 * THE HOURLY-SHIFT CATEGORY — part-time and afternoon/college shift.
 *
 * Sir, 2026-08: these two are ONE category. The only thing that separates them
 * is where their monthly figure comes from — a part-timer has an agreed
 * `monthly_pay_at_target`, an afternoon-shift employee has a CTC — which is
 * `payBasisFor`'s business, not this one's.
 */
export function isHourlyShift(w: WorkerType): boolean {
  return w === "part_time" || w === "afternoon_shift";
}

/**
 * Does this worker type get PAID for hours worked beyond the monthly target?
 *
 * Only the hourly-graded shifts do — part-time and afternoon/college-shift.
 * A full-timer is salaried and is never paid cash for a surplus; project/remote
 * is on a retainer, so hours never move the amount at all.
 */
export function earnsOvertime(w: WorkerType): boolean {
  return isHourlyShift(w);
}

/** Narrow an untrusted string to a WorkerType, defaulting to full_time. */
export function asWorkerType(v: string | null | undefined): WorkerType {
  return (WORKER_TYPES as readonly string[]).includes(v ?? "") ? (v as WorkerType) : "full_time";
}
