"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import {
  AlertCircle,
  CalendarDays,
  CalendarRange,
  Info,
  Leaf,
  MessageSquareText,
  Send,
} from "lucide-react";
import { fireToast } from "@/lib/toast";
import { LEAVE_KIND_LABELS, type LeaveKind } from "@/db/enums";
import { requestLeave } from "@/app/(app)/attendance/leave/actions";
import { dayCountLabel } from "./leave-ui";
import {
  DialogFooter,
  DialogHead,
  Field,
  FieldRow,
  FIELD_CLASS,
  FIELD_RING,
  GHOST_BTN,
  GHOST_BTN_RING,
  Notice,
  PRIMARY_BTN,
  PRIMARY_BTN_STYLE,
  SectionHeading,
  Segmented,
  StaticValue,
  SummaryRow,
  TEXTAREA_CLASS,
} from "../request-ui";

/**
 * APPLY FOR LEAVE — compact redesign (spec §18/§19/§20).
 *
 * ── RULES UNCHANGED ────────────────────────────────────────────────────────
 * Every rule this dialog enforces is the one it enforced before: which kinds
 * this employee may request (resolved server-side from their worker type by
 * lib/attendance/leave-eligibility), the inclusive day count, the paid-balance
 * over-request guard mirrored from the server action, and the unpaid-leave
 * consequence note. `requestLeave` is still the boundary and still re-checks
 * all of it. Nothing below decides anything about leave.
 *
 * ── WHAT CHANGED ───────────────────────────────────────────────────────────
 * A 420px single column of stacked full-width blocks becomes a 640px TWO-COLUMN
 * form: LEAVE DETAILS on the left (what you are taking and when), REQUEST
 * DETAILS on the right (why, and what happens next). Shared field atoms from
 * ../request-ui give it the same input height, radius, focus ring and footer as
 * Remote Work, and the whole thing is meaningfully shorter — the reason box is
 * two rows instead of an open-ended resizer, the type field is a stated line
 * rather than a disabled-looking box, and the footer carries the consequence
 * note that used to be a separate stacked paragraph.
 *
 * The fields the mock shows but this build does not have — leave category,
 * per-day half-day duration, and the "while you're away" contact answers —
 * are deliberately absent: they do not exist in `leave_requests`, and inventing
 * inputs that go nowhere would be worse than the layout being one row shorter.
 */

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
  const badRange = days == null && /^\d{4}-\d{2}-\d{2}$/.test(startDate) && /^\d{4}-\d{2}-\d{2}$/.test(endDate);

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

  const showAlert = Boolean(error) || overBalance;

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
    >
      <Dialog.Trigger asChild>
        <button type="button" className={PRIMARY_BTN} style={PRIMARY_BTN_STYLE}>
          <Leaf size={13} strokeWidth={2.5} />
          Apply Leave
        </button>
      </Dialog.Trigger>

      <Dialog.Portal>
        <Dialog.Overlay
          className="fixed inset-0 z-[90]"
          style={{ background: "rgba(15,23,42,0.5)", backdropFilter: "blur(3px)" }}
        />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 z-[100] flex max-h-[calc(100dvh-32px)] w-full max-w-[640px] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[16px] bg-surface-card"
          style={{
            boxShadow: "0 28px 70px -34px rgba(15,23,42,0.55), inset 0 0 0 1px var(--color-hairline)",
          }}
          aria-describedby={undefined}
        >
          <Dialog.Title className="sr-only">Apply for Leave</Dialog.Title>

          <DialogHead
            icon={Leaf}
            title="Apply for Leave"
            subtitle="Your manager or an admin will review this request."
            closeAsChild={(btn) => <Dialog.Close asChild>{btn}</Dialog.Close>}
          />

          <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col">
            <div className="grid min-h-0 flex-1 grid-cols-2 gap-x-5 gap-y-3 overflow-y-auto px-4 pb-3 max-[560px]:grid-cols-1">
              {/* ── LEAVE DETAILS ─────────────────────────────────────────── */}
              <section className="min-w-0">
                <SectionHeading icon={CalendarRange} label="Leave details" />

                <div className="flex flex-col gap-2.5">
                  <Field label="Leave type">
                    {allowedKinds.length === 1 ? (
                      // A stated fact, not a disabled input pretending to be a
                      // choice — the shape the spec asked for.
                      <div className="flex items-baseline gap-1.5">
                        <StaticValue icon={Leaf}>
                          {LEAVE_KIND_LABELS[allowedKinds[0]!]}
                        </StaticValue>
                      </div>
                    ) : (
                      <Segmented
                        ariaLabel="Leave type"
                        value={kind}
                        onChange={setKind}
                        options={allowedKinds.map((k) => ({
                          value: k,
                          label: LEAVE_KIND_LABELS[k],
                        }))}
                      />
                    )}
                    {allowedKinds.length === 1 && (
                      <p className="mt-1 text-[10.5px] font-medium text-ink-subtle">
                        The only type available to you.
                      </p>
                    )}
                  </Field>

                  <FieldRow>
                    <Field label="From date" htmlFor="leave-start" required>
                      <input
                        id="leave-start"
                        required
                        type="date"
                        value={startDate}
                        onChange={(e) => {
                          setStartDate(e.target.value);
                          if (endDate < e.target.value) setEndDate(e.target.value);
                        }}
                        className={`${FIELD_CLASS} tabular-nums`}
                        style={FIELD_RING}
                      />
                    </Field>
                    <Field label="To date" htmlFor="leave-end" required>
                      <input
                        id="leave-end"
                        required
                        type="date"
                        value={endDate}
                        min={startDate}
                        onChange={(e) => setEndDate(e.target.value)}
                        className={`${FIELD_CLASS} tabular-nums`}
                        style={FIELD_RING}
                      />
                    </Field>
                  </FieldRow>

                  <SummaryRow
                    icon={CalendarDays}
                    label="Total days"
                    value={days == null ? "—" : dayCountLabel(days)}
                  />

                  {paidEligible && (
                    <p className="text-[10.5px] font-medium text-ink-subtle">
                      Paid balance this period:{" "}
                      <span className="font-bold tabular-nums text-ink-soft">
                        {dayCountLabel(paidRemaining)}
                      </span>{" "}
                      remaining.
                    </p>
                  )}
                </div>
              </section>

              {/* ── REQUEST DETAILS ───────────────────────────────────────── */}
              <section className="min-w-0">
                <SectionHeading icon={MessageSquareText} label="Request details" tone="#0f766e" />

                <div className="flex flex-col gap-2.5">
                  <Field label="Leave reason" hint="(optional)" htmlFor="leave-reason">
                    <textarea
                      id="leave-reason"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      maxLength={1000}
                      rows={3}
                      /* §19 — a realistic example, never something that could be
                         mistaken for a value already filled in. */
                      placeholder="e.g. Family function in Surat — back on Monday"
                      className={TEXTAREA_CLASS}
                      style={FIELD_RING}
                    />
                  </Field>

                  {kind === "unpaid" && (
                    <Notice icon={Info}>
                      Approved unpaid leave marks these dates Absent, and the applicable
                      salary is deducted.
                    </Notice>
                  )}

                  {showAlert && (
                    <Notice icon={AlertCircle} tone="error">
                      {error ??
                        `You have ${paidRemaining} paid ${paidRemaining === 1 ? "day" : "days"} left this period.`}
                    </Notice>
                  )}

                  {badRange && !showAlert && (
                    <Notice icon={AlertCircle} tone="error">
                      The end date is before the start date.
                    </Notice>
                  )}
                </div>
              </section>
            </div>

            <DialogFooter note="Your manager or an admin reviews this request.">
              <Dialog.Close asChild>
                <button type="button" className={GHOST_BTN} style={GHOST_BTN_RING}>
                  Cancel
                </button>
              </Dialog.Close>
              <button
                type="submit"
                disabled={pending || overBalance}
                className={PRIMARY_BTN}
                style={PRIMARY_BTN_STYLE}
              >
                <Send size={13} strokeWidth={2.5} />
                {pending ? "Submitting…" : "Submit request"}
              </button>
            </DialogFooter>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
