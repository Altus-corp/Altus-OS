"use client";

import * as React from "react";
import { Home, ArrowRight } from "lucide-react";
import { RemoteCheckInDialog } from "./remote-checkin-dialog";

/**
 * REMOTE WORK entry point (spec §17).
 *
 * Compact by instruction: a single hairline row rather than the old 3.5rem
 * gradient-badge card. Same behaviour, same dialog, noticeably less of the
 * column — which is the point, because on this page the clock is the thing
 * people came for and this sits above it.
 */
export function RemoteCheckInTrigger({
  hasCheckedIn,
  hasCheckedOut,
}: {
  hasCheckedIn: boolean;
  hasCheckedOut: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="wg-btn group flex w-full items-center gap-2.5 rounded-[14px] bg-surface-card px-3.5 py-2.5 text-left transition"
        style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
      >
        <span
          className="inline-grid size-7 shrink-0 place-items-center rounded-[9px]"
          style={{
            background: "color-mix(in srgb, var(--color-altus-red) 10%, transparent)",
            color: "var(--color-altus-red-deep, #A80400)",
          }}
        >
          <Home size={14} strokeWidth={2.4} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-black leading-tight text-ink-strong">
            Remote Work
          </span>
          <span className="block text-[11.5px] font-medium leading-snug text-ink-subtle">
            WFH, Client Site or On Field — logged with location &amp; a photo
          </span>
        </span>
        <ArrowRight
          size={14}
          strokeWidth={2.5}
          className="shrink-0 text-ink-subtle transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
        />
      </button>
      {open && (
        <RemoteCheckInDialog
          hasCheckedIn={hasCheckedIn}
          hasCheckedOut={hasCheckedOut}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
