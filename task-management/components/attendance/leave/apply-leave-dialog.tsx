"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertCircle, X } from "lucide-react";
import { fireToast } from "@/lib/toast";
import {
  LEAVE_KIND_LABELS,
  OFFICE_PHONE_AVAILABILITY_LABELS,
  type LeaveKind,
  type OfficePhoneAvailability,
} from "@/db/enums";
import { leaveDays } from "@/lib/attendance/leave-cycle";
import { requestLeave } from "@/app/(app)/attendance/leave/actions";
import {
  LEAVE_INPUT_CLASS,
  LEAVE_INPUT_RING,
  LeaveField,
  dayCountLabel,
} from "./leave-ui";

/** The half of the day a boundary date carries. */
type Portion = "full" | "half";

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
  /** This period's entitlement and its name — the "leave credit" line. */
  allowance: number;
  cycleLabel: string;
  /** True while the employee is still on probation: nothing has accrued yet. */
  beforeProbation: boolean;
  /** The admin-editable dropdown (0208). Empty ⇒ the field is not rendered. */
  categories: readonly { id: string; name: string }[];
}

/**
 * APPLY FOR LEAVE (0208).
 *
 * ── HALF DAYS SIT BESIDE THE DATE THEY BELONG TO ───────────────────────────
 * Each date carries its own Full / Half picker, because the two halves are not
 * the same half: on the START date "half" means you work the morning and leave
 * at lunch; on the END date it means you are back after lunch. A single
 * "half-day leave" checkbox — the obvious simpler design — cannot express "out
 * from Tuesday lunchtime, back Friday lunchtime", which is exactly the case
 * this was asked for.
 *
 * The running total does the arithmetic out loud, so nobody has to trust that
 * 24 Sep (2nd half) → 30 Sep (1st half) is six days rather than seven.
 *
 * ── THE CREDIT LINE IS SHOWN, NOT ASSUMED ──────────────────────────────────
 * The 4-and-3 half-year entitlement applies only to a CONFIRMED full-timer.
 * Everyone else is told why it does not apply to them, rather than finding an
 * unexplained absence where the number should be. An unstated rule gets asked
 * about once a month forever.
 */
export function ApplyLeaveDialog({
  today,
  allowedKinds,
  paidRemaining,
  paidEligible,
  allowance,
  cycleLabel,
  beforeProbation,
  categories,
}: ApplyLeaveDialogProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<LeaveKind>(allowedKinds[0] ?? "unpaid");
  const [categoryId, setCategoryId] = useState("");
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [startPortion, setStartPortion] = useState<Portion>("full");
  const [endPortion, setEndPortion] = useState<Portion>("full");
  const [reason, setReason] = useState("");
  const [personalPhone, setPersonalPhone] = useState("");
  const [officePhone, setOfficePhone] = useState("");
  const [computer, setComputer] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const singleDay = startDate === endDate;
  const startHalfDay = startPortion === "half";
  // On a one-day leave both pickers name the same day, so the END one is hidden
  // rather than left free to contradict the start. The DB CHECK refuses that
  // combination too; this is why it never has to.
  const endHalfDay = !singleDay && endPortion === "half";

  const validRange = /^\d{4}-\d{2}-\d{2}$/.test(startDate) && endDate >= startDate;
  const days = validRange ? leaveDays({ startDate, endDate, startHalfDay, endHalfDay }) : null;

  // Over-request guard, mirrored from the server action so the employee is told
  // BEFORE submitting rather than after. The server is still the boundary.
  const overBalance = kind === "paid" && days != null && paidEligible && days > paidRemaining;

  function reset() {
    setKind(allowedKinds[0] ?? "unpaid");
    setCategoryId("");
    setStartDate(today);
    setEndDate(today);
    setStartPortion("full");
    setEndPortion("full");
    setReason("");
    setPersonalPhone("");
    setOfficePhone("");
    setComputer("");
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
        categoryId: categoryId || null,
        startDate,
        endDate,
        startHalfDay,
        endHalfDay,
        reason: reason.trim() || undefined,
        // Unanswered stays NULL. The columns are nullable precisely so "didn't
        // say" and "said no" remain different facts.
        availPersonalPhone: personalPhone ? personalPhone === "yes" : null,
        availOfficePhone: (officePhone || null) as OfficePhoneAvailability | null,
        availComputer: computer ? computer === "yes" : null,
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
          className="fixed left-1/2 top-1/2 z-[100] max-h-[calc(100dvh-32px)] w-full max-w-[480px] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[16px] bg-surface-card p-5"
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

          <LeaveCreditLine
            paidEligible={paidEligible}
            beforeProbation={beforeProbation}
            allowance={allowance}
            remaining={paidRemaining}
            cycleLabel={cycleLabel}
          />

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

            {categories.length > 0 && (
              <LeaveField label="Leave Category" htmlFor="leave-category">
                <select
                  id="leave-category"
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className={LEAVE_INPUT_CLASS}
                  style={LEAVE_INPUT_RING}
                >
                  <option value="">Select a category…</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </LeaveField>
            )}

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
                <PortionToggle
                  ariaLabel="Start date portion"
                  value={startPortion}
                  onChange={setStartPortion}
                  halfLabel={singleDay ? "Half day" : "2nd half"}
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
                {singleDay ? (
                  <p className="mt-1.5 text-[11.5px] text-ink-subtle">
                    Same day — set the portion on the left.
                  </p>
                ) : (
                  <PortionToggle
                    ariaLabel="End date portion"
                    value={endPortion}
                    onChange={setEndPortion}
                    halfLabel="1st half"
                  />
                )}
              </LeaveField>
            </div>

            <div
              className="flex items-center justify-between rounded-lg px-3 py-2"
              style={{
                background: "var(--color-surface-soft)",
                border: "1px solid var(--color-hairline)",
              }}
            >
              <span className="text-[12.5px] font-semibold text-ink-soft">Total Days</span>
              <span
                className="text-[14px] font-bold tabular-nums text-ink-strong"
                aria-live="polite"
              >
                {days == null ? "—" : dayCountLabel(days)}
              </span>
            </div>

            <LeaveField label="Leave Reason" hint="optional" htmlFor="leave-reason">
              <textarea
                id="leave-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={1000}
                rows={3}
                placeholder="e.g. Family function in Surat"
                className={`${LEAVE_INPUT_CLASS} resize-y`}
                style={LEAVE_INPUT_RING}
              />
            </LeaveField>

            {/* ── Reachability ─────────────────────────────────────────── */}
            <fieldset className="space-y-2.5">
              <legend className="mb-1.5 text-[12px] font-semibold text-ink-soft">
                While you&rsquo;re away
              </legend>
              <ChoiceRow
                label="Available on personal phone"
                value={personalPhone}
                onChange={setPersonalPhone}
                options={[
                  { value: "yes", label: "Yes" },
                  { value: "no", label: "No" },
                ]}
              />
              <ChoiceRow
                label="Available on office phone"
                value={officePhone}
                onChange={setOfficePhone}
                options={(["yes", "no", "na"] as const).map((v) => ({
                  value: v,
                  label: OFFICE_PHONE_AVAILABILITY_LABELS[v],
                }))}
              />
              <ChoiceRow
                label="Computer & internet access"
                value={computer}
                onChange={setComputer}
                options={[
                  { value: "yes", label: "Yes" },
                  { value: "no", label: "No" },
                ]}
              />
            </fieldset>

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

/**
 * "Available leave credit" — the one line that states the 4-and-3 rule and this
 * person's standing under it.
 *
 * Three distinct cases, each said plainly rather than collapsed into a number:
 * not entitled at all, entitled but not yet confirmed, and entitled with a
 * balance. A blank where a number should be reads as a bug; a bare "0 of 0"
 * reads as an accusation.
 */
function LeaveCreditLine({
  paidEligible,
  beforeProbation,
  allowance,
  remaining,
  cycleLabel,
}: {
  paidEligible: boolean;
  beforeProbation: boolean;
  allowance: number;
  remaining: number;
  cycleLabel: string;
}) {
  const body = !paidEligible
    ? "Paid leave isn't part of your employment type — unpaid leave only."
    : beforeProbation
      ? "Paid leave starts accruing once you're confirmed."
      : `${remaining} of ${allowance} left for ${cycleLabel}.`;

  return (
    <div
      className="mb-4 rounded-lg px-3 py-2.5"
      style={{
        background: "var(--color-surface-soft)",
        border: "1px solid var(--color-hairline)",
      }}
    >
      <p className="text-[12px] font-semibold text-ink-soft">Available leave credit</p>
      <p className="mt-0.5 text-[13px] text-ink-strong">{body}</p>
      {paidEligible && !beforeProbation && (
        <p className="mt-1 text-[11.5px] text-ink-subtle">
          4 paid leaves Oct–Mar, 3 Apr–Sep. Unused days are paid out when the period closes.
        </p>
      )}
    </div>
  );
}

/** Full / Half, sitting directly under the date it applies to. */
function PortionToggle({
  value,
  onChange,
  halfLabel,
  ariaLabel,
}: {
  value: Portion;
  onChange: (v: Portion) => void;
  halfLabel: string;
  ariaLabel: string;
}) {
  const options: { v: Portion; label: string }[] = [
    { v: "full", label: "Full day" },
    { v: "half", label: halfLabel },
  ];
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="mt-1.5 grid grid-cols-2 gap-1 rounded-lg p-1"
      style={{
        background: "var(--color-surface-soft)",
        border: "1px solid var(--color-hairline)",
      }}
    >
      {options.map((o) => {
        const active = value === o.v;
        return (
          <button
            key={o.v}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.v)}
            className="rounded-md px-2 py-1 text-[12px] font-semibold transition-colors"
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
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * One reachability question.
 *
 * Answers are OPTIONAL and start UNSET — the columns are nullable precisely so
 * "didn't say" stays distinguishable from "said no". Defaulting a radio to Yes
 * would put a commitment in the record that nobody made.
 */
function ChoiceRow({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: readonly { value: string; label: string }[];
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-[12.5px] text-ink-soft">{label}</span>
      <div
        role="radiogroup"
        aria-label={label}
        className="inline-flex gap-1 rounded-lg p-1"
        style={{
          background: "var(--color-surface-soft)",
          border: "1px solid var(--color-hairline)",
        }}
      >
        {options.map((o) => {
          const active = value === o.value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={active}
              // Clicking the chosen answer again clears it, so one given by
              // accident can be taken back rather than only changed.
              onClick={() => onChange(active ? "" : o.value)}
              className="rounded-md px-2.5 py-1 text-[12px] font-semibold transition-colors"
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
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
