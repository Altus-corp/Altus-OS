import { payBasisFor, type PayBasis, type WorkerType } from "@/lib/salary/worker-type";

/**
 * Display helpers for the editor's work-profile panel — PURE, no React, so what
 * appears on screen can be unit-tested without rendering anything.
 *
 * NOT A SECOND SOURCE OF TRUTH. The pay basis is derived from
 * `lib/salary/worker-type.ts`, the module the salary engine actually reads, so
 * the panel cannot drift from how someone is really paid.
 */

const PAY_BASIS_LABELS: Record<PayBasis, string> = {
  monthly_ctc: "monthly CTC",
  hourly: "an hourly rate against a weekly target",
  fixed_fee: "a fixed monthly fee",
};

/** "monthly CTC" / "an hourly rate against a weekly target" / "a fixed monthly fee". */
export function payBasisLabel(w: WorkerType): string {
  return PAY_BASIS_LABELS[payBasisFor(w)];
}
