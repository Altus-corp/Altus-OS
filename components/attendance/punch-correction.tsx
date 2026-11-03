"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { Pencil, Check, X, Loader2, Clock3, AlertCircle } from "lucide-react";
import { fireToast } from "@/lib/toast";
import { correctOwnPunch, ownPunchCorrectionWindow } from "@/app/(app)/attendance/actions";

/**
 * "I mistyped my check-in" — the employee's own 15-minute correction control.
 *
 * ── THIS COMPONENT ENFORCES NOTHING ────────────────────────────────────────
 * The countdown here is a COURTESY. It exists so somebody who has two minutes
 * left can see that, and so the control stops being offered once it would only
 * produce a refusal. The rule itself lives in `authorizeAttendanceMutation`,
 * which re-derives the window from the punch's stored `logged_at` and the server
 * clock on every call. A tampered timer, a paused tab, a hand-written POST — all
 * get the same answer from the server.
 *
 * That is why the remaining time is FETCHED rather than computed from a prop:
 * the server is asked how long is left, and the browser only renders it. A
 * client-side `Date.now()` against a server-rendered punch time would drift with
 * the user's own clock, and would disagree with the decision that actually
 * matters.
 */
export function PunchCorrection({
  logDate,
  kind,
  label,
}: {
  logDate: string;
  kind: "in" | "out";
  /** What the punch currently reads, e.g. "10:00". */
  label: string;
}) {
  const router = useRouter();
  const [secondsLeft, setSecondsLeft] = React.useState<number | null>(null);
  const [open, setOpen] = React.useState(false);
  const [time, setTime] = React.useState(label);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  // Ask the SERVER how long is left. Once, on mount — the local countdown below
  // then ticks that number down, so the display stays live without one request
  // per second.
  React.useEffect(() => {
    let cancelled = false;
    ownPunchCorrectionWindow({ kind, logDate })
      .then((r) => {
        if (cancelled || !r.ok) return;
        setSecondsLeft(r.open ? r.secondsRemaining : 0);
        if (r.currentHHmm) setTime(r.currentHHmm);
      })
      .catch(() => {
        /* the control simply does not appear; the action would refuse anyway */
      });
    return () => {
      cancelled = true;
    };
  }, [kind, logDate]);

  React.useEffect(() => {
    if (secondsLeft === null || secondsLeft <= 0) return;
    const t = setInterval(() => setSecondsLeft((s) => (s === null ? null : Math.max(0, s - 1))), 1000);
    return () => clearInterval(t);
  }, [secondsLeft]);

  if (secondsLeft === null || secondsLeft <= 0) return null;

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const ss = String(secondsLeft % 60).padStart(2, "0");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const trimmed = reason.trim();
    if (!trimmed || trimmed.length < 3) {
      return fireToast({
        message: "Please enter a reason explaining why you need to edit this punch.",
        type: "error",
      });
    }

    setBusy(true);
    const res = await correctOwnPunch({
      kind,
      timeHHmm: time,
      logDate,
      reason: trimmed,
    });
    setBusy(false);
    if (!res.ok) return fireToast({ message: res.error, type: "error" });
    fireToast({ message: "Punch corrected.", type: "success" });
    setOpen(false);
    setReason("");
    router.refresh();
  }

  const punchLabel = kind === "in" ? "Check-in" : "Check-out";

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) {
          setReason("");
          setTime(label);
        }
      }}
    >
      <Dialog.Trigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-pill border border-hairline-strong bg-white px-2.5 py-1 text-[11.5px] font-bold text-ink-muted transition-colors hover:border-altus-red hover:text-ink-strong"
          title={`You can correct this ${kind === "in" ? "check-in" : "check-out"} for another ${mm}:${ss}`}
        >
          <Pencil size={11} /> Fix
          <span className="tabular-nums opacity-70">
            {mm}:{ss}
          </span>
        </button>
      </Dialog.Trigger>

      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[120] bg-black/40 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[130] -translate-x-1/2 -translate-y-1/2 w-[calc(100vw-32px)] max-w-md rounded-2xl bg-white border border-hairline p-5 shadow-2xl">
          <div className="flex items-start justify-between gap-3 border-b border-hairline pb-3">
            <div>
              <Dialog.Title className="text-[17px] font-black text-ink-strong">
                Edit {punchLabel} Time
              </Dialog.Title>
              <Dialog.Description className="text-[12px] font-medium text-ink-muted mt-0.5">
                Window closes in <span className="font-bold tabular-nums text-altus-red">{mm}:{ss}</span>
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                className="rounded-lg p-1 text-ink-muted hover:bg-surface-soft transition-colors"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </Dialog.Close>
          </div>

          {/* Important Message Notice */}
          <div
            className="my-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-[12.5px] text-amber-900"
            role="note"
          >
            <AlertCircle size={17} className="shrink-0 text-amber-600 mt-0.5" />
            <div className="leading-snug">
              <strong className="font-bold">Important Notice:</strong> Any edits to your punch
              time are recorded permanently with your explanation and will be strictly monitored in the admin panel logs.
            </div>
          </div>

          <form onSubmit={save} className="space-y-4">
            <div>
              <label className="block text-[12px] font-bold uppercase tracking-wider text-ink-muted mb-1.5">
                Corrected {punchLabel} Time
              </label>
              <div className="relative flex items-center">
                <Clock3 size={15} className="pointer-events-none absolute left-3 text-ink-subtle" />
                <input
                  type="time"
                  required
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  className="w-full rounded-xl border border-hairline-strong bg-white py-2 pl-9 pr-3 text-[14px] font-bold tabular-nums text-ink-strong outline-none focus:border-altus-red focus:ring-2 focus:ring-altus-red/15"
                />
              </div>
            </div>

            <div>
              <label className="block text-[12px] font-bold uppercase tracking-wider text-ink-muted mb-1.5">
                Reason for Edit <span className="text-altus-red">*</span>
              </label>
              <textarea
                required
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Explain why you are correcting this time (e.g. system lag, phone restart, mistyped check-in)…"
                className="w-full resize-none rounded-xl border border-hairline-strong bg-white px-3.5 py-2.5 text-[13px] text-ink-strong outline-none placeholder:text-ink-subtle focus:border-altus-red focus:ring-2 focus:ring-altus-red/15"
              />
              <span className="mt-1 block text-[11px] text-ink-subtle">
                This message will be visible in the admin activity logs.
              </span>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-hairline">
              <Dialog.Close asChild>
                <button
                  type="button"
                  disabled={busy}
                  className="rounded-xl border border-hairline-strong px-4 py-2 text-[13px] font-bold text-ink-muted hover:text-ink-strong hover:bg-surface-soft transition-colors"
                >
                  Cancel
                </button>
              </Dialog.Close>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-xl bg-altus-red px-4 py-2 text-[13px] font-bold text-white shadow-sm hover:brightness-105 active:scale-[0.98] disabled:opacity-60 transition"
              >
                {busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                Confirm &amp; Save
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
