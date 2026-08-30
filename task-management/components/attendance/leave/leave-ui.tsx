import { LEAVE_STATUS_LABELS, type LeaveStatus } from "@/db/enums";
import { WORKER_TYPE_LABELS } from "@/lib/attendance/worker-type";
import type { WorkerType } from "@/db/enums";
import { formatDate } from "@/lib/format";
import { Field, FIELD_CLASS, FIELD_RING } from "../request-ui";

/**
 * Shared presentation atoms for the Leave surfaces — the employee page, the
 * review queue and the review panel all render status the SAME way, because a
 * status that looks different in two places reads as two different states.
 *
 * The house rule for this feature (spec §8): status is an INDICATOR, not a
 * banner. A 6px dot plus the word, in the status colour, on no background —
 * loud enough to scan a column of forty rows, quiet enough that a table of
 * approved leave doesn't turn into a wall of green pills.
 */

const STATUS_DOT: Record<LeaveStatus, string> = {
  pending: "#D97706",
  approved: "#15803D",
  rejected: "#B91C1C",
  cancelled: "var(--color-ink-subtle)",
};

export function LeaveStatusChip({ status }: { status: LeaveStatus }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] font-semibold"
      style={{ color: STATUS_DOT[status] }}
    >
      <span
        aria-hidden
        className="size-[6px] shrink-0 rounded-full"
        style={{ background: "currentColor" }}
      />
      {LEAVE_STATUS_LABELS[status]}
    </span>
  );
}

/** "05 Aug 2026" — canonical app date format, no timezone drift. */
export function prettyDate(iso: string): string {
  return formatDate(iso);
}

/** "05 Aug → 07 Aug 2026", collapsing a single day to just that day. */
export function dateRangeLabel(start: string, end: string): string {
  if (start === end) return prettyDate(start);
  return `${prettyDate(start)} → ${prettyDate(end)}`;
}

/** Human archetype label for the review panel's "Employee Type" line. */
export function workerTypeLabel(w: WorkerType): string {
  return WORKER_TYPE_LABELS[w];
}

/** `n day` / `n days`. */
export function dayCountLabel(days: number): string {
  return `${days} day${days === 1 ? "" : "s"}`;
}

/**
 * THE FIELD LOOK — now one definition for the whole application (spec §20).
 *
 * These used to be Leave's own input styles, which is exactly how Leave and
 * Remote Work drifted into looking like two products. They are re-exported
 * aliases of the shared atoms in `components/attendance/request-ui.tsx` so the
 * leave review queue, the review panel, the apply dialog and the remote-work
 * form all get the same height, radius, type scale and focus ring — and so
 * changing that look is one edit rather than four.
 */
export const LEAVE_INPUT_CLASS = FIELD_CLASS;
export const LEAVE_INPUT_RING = FIELD_RING;

/** Leave's field wrapper is the shared one. Kept as a named export so the
 *  existing call sites do not have to move. */
export const LeaveField = Field;
