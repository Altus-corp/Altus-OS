"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, Loader2, Trash2, X } from "lucide-react";
import { fireToast } from "@/lib/toast";
import { wipeAllAttendance } from "@/app/(app)/attendance/dashboard/actions";

/** Typed exactly, in caps, before the wipe will run. */
const CONFIRM_WORD = "DELETE";

function isTypingTarget(el: EventTarget | null): boolean {
  const t = el as HTMLElement | null;
  if (!t) return false;
  return (
    t.tagName === "INPUT" ||
    t.tagName === "TEXTAREA" ||
    t.tagName === "SELECT" ||
    Boolean(t.isContentEditable)
  );
}

/**
 * AIRSTRIKE — the hidden company-wide attendance reset.
 *
 * Nothing renders until a super-admin presses `*` on the report; the button
 * then sits beside Legend as plain "Delete". Pressing `*` again hides it, so an
 * accidental reveal is one keystroke away from being undone.
 *
 * Only ever mounted for super-admins (the page decides that), and the server
 * action re-checks it — this is a discoverability gate, never the guard.
 */
export function AirstrikeDelete() {
  const router = useRouter();
  const [armed, setArmed] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const [word, setWord] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "*") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;
      e.preventDefault();
      // Never yank the button out from under an open confirmation.
      setOpen((o) => {
        if (!o) setArmed((a) => !a);
        return o;
      });
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function onConfirm() {
    if (word.trim().toUpperCase() !== CONFIRM_WORD || busy) return;
    setBusy(true);
    void (async () => {
      const res = await wipeAllAttendance();
      setBusy(false);
      if (!res.ok) {
        fireToast({ message: res.error, type: "error" });
        return;
      }
      const punches = res.deleted.punches ?? 0;
      const total = Object.values(res.deleted).reduce((a, b) => a + b, 0);
      setOpen(false);
      setArmed(false);
      setWord("");
      fireToast({
        message: `Attendance reset — ${punches} ${punches === 1 ? "punch" : "punches"} and ${total} records deleted across every employee.`,
        type: "success",
      });
      router.refresh();
    })();
  }

  if (!armed) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setWord("");
          setOpen(true);
        }}
        title="Delete every employee's attendance records — all months, irreversible"
        className="wg-btn inline-flex items-center gap-1.5 rounded-full border py-2 px-3.5 text-[13px] font-semibold transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-altus-red)]/60 focus-visible:ring-offset-1"
        style={{
          borderColor: "color-mix(in srgb, var(--color-red-deep) 35%, transparent)",
          background: "var(--color-red-bg)",
          color: "var(--color-red-deep)",
        }}
      >
        <Trash2 size={14} strokeWidth={2.2} />
        Delete
      </button>

      <Dialog.Root open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/45 z-[90] backdrop-blur-[3px]" />
          <Dialog.Content
            className="fixed left-1/2 top-1/2 z-[100] -translate-x-1/2 -translate-y-1/2 w-[95vw] max-w-lg rounded-section bg-surface-card border border-hairline p-6 max-md:p-5"
            style={{
              boxShadow:
                "0 1px 3px rgba(15,23,42,0.08), 0 32px 80px -24px rgba(15,23,42,0.45), 0 12px 28px -16px rgba(225,6,0,0.12)",
            }}
          >
            <span
              aria-hidden
              className="absolute top-0 left-0 right-0 h-[2px] rounded-t-section"
              style={{
                background:
                  "linear-gradient(90deg, var(--color-altus-red) 0%, var(--color-altus-red-deep) 30%, color-mix(in srgb, var(--color-altus-red) 18%, transparent) 70%, transparent 100%)",
              }}
            />

            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <span
                  className="grid place-items-center size-10 shrink-0 rounded-full"
                  style={{ background: "var(--color-red-bg)", color: "var(--color-red-deep)" }}
                >
                  <AlertTriangle size={20} strokeWidth={2.2} aria-hidden />
                </span>
                <div className="min-w-0">
                  <Dialog.Title
                    className="text-ink-strong"
                    style={{
                      fontFamily: "var(--font-display), system-ui, sans-serif",
                      fontWeight: 800,
                      fontSize: 20,
                      letterSpacing: "-0.01em",
                    }}
                  >
                    Delete all attendance records
                  </Dialog.Title>
                  <Dialog.Description className="mt-1 text-[13.5px] font-medium text-ink-muted">
                    Every employee, every month, all the way back. Punches, the
                    imported HR-sheet history, weekly acknowledgements, month
                    notes and month locks all go. This cannot be undone.
                  </Dialog.Description>
                </div>
              </div>
              <Dialog.Close asChild>
                <button
                  type="button"
                  disabled={busy}
                  aria-label="Close"
                  className="shrink-0 rounded-full p-1.5 text-ink-subtle hover:text-ink-strong hover:bg-black/5 transition-colors disabled:opacity-40"
                >
                  <X size={16} strokeWidth={2.4} />
                </button>
              </Dialog.Close>
            </div>

            <p className="mt-4 text-[13px] font-medium text-ink-soft">
              Leave requests, remote-work requests and comp-off credits are left
              untouched.
            </p>

            <label
              htmlFor="airstrike-confirm"
              className="mt-5 block text-[12px] font-bold uppercase tracking-[0.12em] text-ink-subtle"
            >
              Type {CONFIRM_WORD} to confirm
            </label>
            <input
              id="airstrike-confirm"
              value={word}
              onChange={(e) => setWord(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") onConfirm();
              }}
              autoComplete="off"
              autoFocus
              disabled={busy}
              className="mt-2 w-full h-11 px-3.5 rounded-md border border-hairline bg-white/75 text-[15px] font-semibold tracking-[0.08em] text-ink-strong outline-none transition-all focus:border-altus-red focus:ring-2 focus:ring-altus-red/20 disabled:opacity-60"
            />

            <div className="mt-5 flex items-center justify-end gap-2.5">
              <Dialog.Close asChild>
                <button
                  type="button"
                  disabled={busy}
                  className="wg-btn rounded-full border border-hairline bg-white/75 py-2 px-4 text-[13.5px] font-bold text-ink-strong hover:border-hairline-strong transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>
              </Dialog.Close>
              <button
                type="button"
                onClick={onConfirm}
                disabled={busy || word.trim().toUpperCase() !== CONFIRM_WORD}
                className="wg-btn inline-flex items-center gap-1.5 rounded-full py-2 px-4 text-[13.5px] font-bold text-white transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                style={{ background: "var(--color-red-deep)" }}
              >
                {busy ? (
                  <Loader2 size={14} strokeWidth={2.4} className="animate-spin" />
                ) : (
                  <Trash2 size={14} strokeWidth={2.4} />
                )}
                {busy ? "Deleting…" : "Delete everything"}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
