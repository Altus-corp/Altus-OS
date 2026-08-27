"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertCircle, X } from "lucide-react";
import { fireToast } from "@/lib/toast";
import { LEAVE_KIND_LABELS, type LeaveKind } from "@/db/enums";
import { requestLeave } from "@/app/(app)/attendance/leave/actions";
import {
  LEAVE_INPUT_CLASS,
  LEAVE_INPUT_RING,
  LeaveField,
  dayCountLabel,
} from "./leave-ui";

/** Inclusive calendar-day count between two YYYY-MM-DD strings (UTC-safe). */
function inclusiveDays(start: string, end: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end))
    return null;
  const [sy, sm, sd] = start.split("-").map(Number);
  const [ey, em, ed] = end.split("-").map(Number);
  const s = Date.UTC(sy!, sm! - 1, sd!);
  const e = Date.UTC(ey!, em! - 1, ed!);
  if (e < s) return null;
  return Math.round((e - s) / 86_400_000) + 1;
}

export interface ApplyLeaveDialogProps {
  today: string;
  /**
   * The kinds THIS employee may request, resolved server-side from their worker
   * type (lib/attendance/leave-eligibility). One entry means the choice is not
   * a choice — the control collapses to a static line rather than a radio pair
   * with nothing to pick.
   */
  allowedKinds: readonly LeaveKind[];
  /** Remaining paid days, for the client-side over-request guard. */
  paidRemaining: number;
  /** Whether paid leave is an entitlement at all (drives the guard's message). */
  paidEligible: boolean;
}

export function ApplyLeaveDialog({
  today,
  allowedKinds,
  paidRemaining,
  paidEligible,
}: ApplyLeaveDialogProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<LeaveKind>(allowedKinds[0] ?? "unpaid");
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const days = inclusiveDays(startDate, endDate);

  // Over-request guard, mirrored from the server action so the employee is told
  // BEFORE submitting rather than after. The server is still the boundary.
  const overBalance =
    kind === "paid" && days != null && paidEligible && days > paidRemaining;

  function reset() {
    setKind(allowedKinds[0] ?? "unpaid");
    setStartDate(today);
    setEndDate(today);
    setReason("");
    setError(null);
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (endDate < startDate) {
      setError("End date can't be before the start date.");
      return;
    }
    if (overBalance) {
      setError(
        `You have ${paidRemaining} paid ${paidRemaining === 1 ? "day" : "days"} left this period.`,
      );
      return;
    }
    startTransition(async () => {
      const res = await requestLeave({
        kind,
        startDate,
        endDate,
        reason: reason.trim() || undefined,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      fireToast({ message: "Leave request submitted.", type: "success" });
      reset();
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
    >
      <Dialog.Trigger asChild>
        <button
          type="button"
          className="wg-btn rounded-lg px-4 py-2 text-[13.5px] font-semibold text-white"
          style={{
            background: "linear-gradient(135deg, #E10600, #A80400)",
            boxShadow: "0 3px 12px -6px rgba(225,6,0,0.55)",
          }}
        >
          + Apply Leave
        </button>
      </Dialog.Trigger>

      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/30" />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 z-[100] max-h-[calc(100dvh-32px)] w-full max-w-[420px] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[16px] bg-surface-card p-5"
          style={{
            border: "1px solid var(--color-hairline)",
            boxShadow: "0 24px 60px -30px rgba(15,23,42,0.5)",
          }}
        >
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <Dialog.Title
                className="text-ink-strong"
                style={{
                  fontFamily: "var(--font-display), system-ui, sans-serif",
                  fontWeight: 800,
                  fontSize: 19,
                  letterSpacing: "-0.02em",
                }}
              >
                Apply for Leave
              </Dialog.Title>
              <Dialog.Description className="mt-0.5 text-[12.5px] text-ink-subtle">
                Your manager or an admin will review this request.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close"
                className="grid size-7 shrink-0 place-items-center rounded-md text-ink-subtle transition-colors hover:text-ink-strong"
                style={{ border: "1px solid var(--color-hairline)" }}
              >
                <X size={14} strokeWidth={2.6} />
              </button>
            </Dialog.Close>
          </div>

          <form onSubmit={onSubmit} className="space-y-3.5">
            <LeaveField label="Leave Type">
              {allowedKinds.length === 1 ? (
                <div
                  className="rounded-lg px-3 py-2 text-[14px] font-medium text-ink-strong"
                  style={{
                    background: "var(--color-surface-soft)",
                    border: "1px solid var(--color-hairline)",
                  }}
                >
                  {LEAVE_KIND_LABELS[allowedKinds[0]!]}
                  <span className="ml-1.5 text-[12px] font-normal text-ink-subtle">
                    (the only type available to you)
                  </span>
                </div>
              ) : (
                <div
                  role="radiogroup"
                  aria-label="Leave type"
                  className="grid grid-cols-2 gap-1 rounded-lg p-1"
                  style={{
                    background: "var(--color-surface-soft)",
                    border: "1px solid var(--color-hairline)",
                  }}
                >
                  {allowedKinds.map((k) => {
                    const active = kind === k;
                    return (
                      <button
                        key={k}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => setKind(k)}
                        className="rounded-md px-3 py-1.5 text-[13.5px] font-semibold transition-colors"
                        style={
                          active
                            ? {
                                background: "var(--color-surface-card)",
                                color: "var(--color-ink-strong)",
                                boxShadow: "0 1px 3px rgba(15,23,42,0.12)",
                              }
                            : { background: "transparent", color: "var(--color-ink-subtle)" }
                        }
                      >
                        {LEAVE_KIND_LABELS[k]}
                      </button>
                    );
                  })}
                </div>
              )}
            </LeaveField>

            <div className="grid grid-cols-2 gap-3">
              <LeaveField label="From Date" htmlFor="leave-start">
                <input
                  id="leave-start"
                  required
                  type="date"
                  value={startDate}
                  onChange={(e) => {
                    setStartDate(e.target.value);
                    if (endDate < e.target.value) setEndDate(e.target.value);
                  }}
                  className={`${LEAVE_INPUT_CLASS} tabular-nums`}
                  style={LEAVE_INPUT_RING}
                />
              </LeaveField>
              <LeaveField label="To Date" htmlFor="leave-end">
                <input
                  id="leave-end"
                  required
                  type="date"
                  value={endDate}
                  min={startDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className={`${LEAVE_INPUT_CLASS} tabular-nums`}
                  style={LEAVE_INPUT_RING}
                />
              </LeaveField>
            </div>

            <div
              className="flex items-center justify-between rounded-lg px-3 py-2"
              style={{
                background: "var(--color-surface-soft)",
                border: "1px solid var(--color-hairline)",
              }}
            >
              <span className="text-[12.5px] font-semibold text-ink-soft">
                Total Days
              </span>
              <span
                className="text-[14px] font-bold tabular-nums text-ink-strong"
                aria-live="polite"
              >
                {days == null ? "—" : dayCountLabel(days)}
              </span>
            </div>

            <LeaveField label="Reason" hint="optional" htmlFor="leave-reason">
              <textarea
                id="leave-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={1000}
                rows={2}
                placeholder="e.g. Family function"
                className={`${LEAVE_INPUT_CLASS} resize-y`}
                style={LEAVE_INPUT_RING}
              />
            </LeaveField>

            {kind === "unpaid" && (
              <p className="text-[12px] text-ink-subtle">
                Approved unpaid leave marks these dates Absent and the applicable
                salary is deducted.
              </p>
            )}

            {(error || overBalance) && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg px-3 py-2 text-[13px] font-medium"
                style={{
                  background: "rgba(225,6,0,0.06)",
                  color: "#A80400",
                  border: "1px solid rgba(225,6,0,0.22)",
                }}
              >
                <AlertCircle size={14} strokeWidth={2.4} className="mt-0.5 shrink-0" />
                {error ??
                  `You have ${paidRemaining} paid ${paidRemaining === 1 ? "day" : "days"} left this period.`}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Dialog.Close asChild>
                <button
                  type="button"
                  className="wg-btn rounded-lg px-3.5 py-2 text-[13.5px] font-semibold text-ink-soft"
                  style={{ border: "1px solid var(--color-hairline)" }}
                >
                  Cancel
                </button>
              </Dialog.Close>
              <button
                type="submit"
                disabled={pending || overBalance}
                className="wg-btn rounded-lg px-4 py-2 text-[13.5px] font-semibold text-white disabled:opacity-50"
                style={{
                  background: "linear-gradient(135deg, #E10600, #A80400)",
                  boxShadow: "0 3px 12px -6px rgba(225,6,0,0.55)",
                }}
              >
                {pending ? "Submitting…" : "Submit Leave Request"}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
