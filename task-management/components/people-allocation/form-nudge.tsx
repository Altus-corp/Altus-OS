"use client";

import * as React from "react";
import { ClipboardList, ArrowRight, X } from "lucide-react";

/**
 * FORM nudge — the Hand-holding module's Add Participant / Client form, offered
 * the way the Onboarding Form is offered.
 *
 * Deliberately the SAME shape as components/onboarding/onboarding-nudge.tsx:
 * floating bottom-right, brand tokens, one action and one dismiss. A second
 * notification that looked slightly different would read as a different kind of
 * thing — this is the app's one way of asking for a form to be filled.
 *
 * Shown EVERY time the Hand-holding dashboard is opened. Unlike the onboarding
 * nudge, this is not a one-off reminder that stops being true once acted on —
 * adding a participant is the room's routine job, so the offer comes back on
 * each visit. The X closes it for the visit you are in, not for the session.
 */

const NUDGE_CSS = `
  .hh-nudge { animation: hhNudgeIn 0.42s cubic-bezier(0.22,1,0.36,1) both; }
  @keyframes hhNudgeIn {
    from { opacity: 0; transform: translate(0, 16px); }
    to   { opacity: 1; transform: translate(0, 0); }
  }
  @media (prefers-reduced-motion: reduce) { .hh-nudge { animation: none; } }
`;

export function FormNudge({ onOpen }: { onOpen: () => void }): React.JSX.Element | null {
  // Open on arrival, every time. Nothing is remembered between visits.
  const [dismissed, setDismissed] = React.useState(false);

  const dismiss = React.useCallback(() => setDismissed(true), []);

  React.useEffect(() => {
    if (dismissed) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismiss();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dismissed, dismiss]);

  if (dismissed) return null;

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: NUDGE_CSS }} />
      <div
        role="region"
        aria-label="Hand-holding form"
        className="hh-nudge fixed bottom-5 right-5 z-[90] w-[min(560px,calc(100vw-2rem))] max-md:right-4"
      >
        <div
          className="flex items-center gap-3.5 rounded-[16px] px-4 py-3.5 max-md:flex-wrap"
          style={{
            background: "var(--color-surface-card)",
            border: "1px solid color-mix(in srgb, var(--color-altus-red) 30%, var(--color-hairline))",
            boxShadow: "0 18px 44px -22px rgba(168,4,0,0.42), 0 2px 8px -3px rgba(15,23,42,0.14)",
          }}
        >
          <span
            aria-hidden
            className="grid size-10 shrink-0 place-items-center rounded-xl text-white"
            style={{
              background: "linear-gradient(135deg, var(--color-altus-red), var(--color-altus-red-deep))",
            }}
          >
            <ClipboardList size={19} strokeWidth={2.2} />
          </span>

          <div className="min-w-0 flex-1">
            <p
              className="text-[14.5px] font-bold text-ink-strong"
              style={{ fontFamily: "var(--font-display), system-ui, sans-serif", letterSpacing: "-0.01em" }}
            >
              Add Participant / Client
            </p>
            <p className="mt-0.5 text-[12.5px] font-semibold text-ink-subtle">
              Name them, pick their products and batch, and set the dates.
            </p>
          </div>

          <button
            type="button"
            onClick={onOpen}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-pill px-4 py-2 text-[13px] font-bold text-white transition-transform active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 max-md:order-3 max-md:w-full max-md:justify-center"
            style={{
              background: "linear-gradient(135deg, var(--color-altus-red), var(--color-altus-red-deep))",
              outlineColor: "var(--color-altus-red)",
            }}
          >
            Open form
            <ArrowRight size={15} strokeWidth={2.6} />
          </button>

          <button
            type="button"
            onClick={dismiss}
            aria-label="Dismiss for now"
            className="grid size-8 shrink-0 place-items-center rounded-full text-ink-faint transition-colors hover:text-ink-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ outlineColor: "var(--color-altus-red)" }}
          >
            <X size={16} strokeWidth={2.6} />
          </button>
        </div>
      </div>
    </>
  );
}
