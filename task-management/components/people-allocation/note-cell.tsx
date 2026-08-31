"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { FileText, Sparkles } from "lucide-react";

/**
 * Indigo, not the module's red. Red carries one meaning here — delete, and the
 * permission behind it — and a note is neither destructive nor a warning. Its
 * own colour keeps the Actions cell readable at a glance.
 */
const INDIGO = "#6366f1";
const INDIGO_DEEP = "#4f46e5";

/**
 * A saved note, made READABLE on the row it belongs to.
 *
 * Hand-holding collects free text in four places — a participant's Key Note, an
 * ambassador's Notes, and the description on an access grant and on an access
 * activity. Every one of them was written to the database, fetched back by the
 * queries, handed to the client... and then rendered nowhere. You could type a
 * note, save it, and never see it again.
 *
 * ONE COMPONENT for all four, because it is one question in four places: "what
 * did somebody write here?" A note that looked different on each screen would
 * read as four different features.
 *
 * AN ICON, NOT A COLUMN. Notes are sentences; as a column they would either be
 * truncated to uselessness or set the row height by the longest note on the
 * page, for every row including the many with no note at all. The icon costs
 * one cell and only appears where a note exists — so the column doubles as an
 * at-a-glance map of which rows carry one.
 *
 * Read-only on purpose: editing already lives in each screen's own form, and a
 * second place to change the same text is a second place for them to disagree.
 */

export function NoteCell({ note, label = "Key Note" }: { note: string | null | undefined; label?: string }) {
  const [at, setAt] = React.useState<{ x: number; y: number } | null>(null);
  const text = (note ?? "").trim();

  // Nothing written: render nothing at all rather than a dead icon. An icon
  // that opens an empty card teaches people to stop clicking it.
  if (!text) return null;

  return (
    <>
      {/* A LABELLED PILL, not a bare icon. An unlabelled note glyph in a row of
          action icons has to be learned; "Key Note" says what it is on sight,
          and the pill reads as the one thing on the row that holds writing. */}
      <button
        type="button"
        aria-label={`${label} — read`}
        aria-expanded={Boolean(at)}
        onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setAt(at ? null : { x: r.left, y: r.bottom + 6 });
        }}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[12.5px] font-bold transition-colors"
        style={{
          color: INDIGO_DEEP,
          background: `color-mix(in srgb, ${INDIGO} 7%, transparent)`,
          boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${INDIGO} 28%, transparent)`,
        }}
      >
        {/* Document + spark: the page is the note, the spark marks that one has
            actually been written — this only ever renders when there is text. */}
        <span aria-hidden className="relative inline-flex">
          <FileText size={14} strokeWidth={2.2} />
          <Sparkles
            size={9}
            strokeWidth={2.8}
            className="absolute -bottom-[2px] -right-[3px]"
            style={{ color: INDIGO }}
          />
        </span>
        {label}
      </button>

      {at && <NotePopover text={text} label={label} x={at.x} y={at.y} onClose={() => setAt(null)} />}
    </>
  );
}

function NotePopover({
  text,
  label,
  x,
  y,
  onClose,
}: {
  text: string;
  label: string;
  x: number;
  y: number;
  onClose: () => void;
}) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-[92]" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label={label}
        // Kept on screen: an icon near the right edge would otherwise open a
        // card that runs off it. Same clamp as the call-types popover.
        style={{
          position: "fixed",
          left: Math.min(x, (typeof window !== "undefined" ? window.innerWidth : 1200) - 300),
          top: y,
          boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 18px 40px -16px rgba(15,23,42,0.4)",
        }}
        className="w-[280px] rounded-xl bg-surface-card p-3"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Same indigo as the pill that opened it, so the card is visibly the
            answer to the thing just clicked. */}
        <p
          className="mb-1.5 text-[10.5px] font-bold uppercase tracking-[0.08em]"
          style={{ color: INDIGO_DEEP }}
        >
          {label}
        </p>
        {/* whitespace-pre-wrap: a dictated note carries its own line breaks,
            and collapsing them would run separate thoughts together. */}
        <p className="max-h-[240px] overflow-y-auto whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink-strong">
          {text}
        </p>
      </div>
    </div>,
    document.body,
  );
}
