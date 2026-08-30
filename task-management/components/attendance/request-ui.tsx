import * as React from "react";
import type { LucideIcon } from "lucide-react";

/**
 * SHARED REQUEST-FORM LANGUAGE (spec §20).
 *
 * Remote Work and Leave are two forms in one application, so they get ONE set
 * of atoms rather than two sets of near-identical inline styles. Input height,
 * radius, label weight, section heading, focus ring, the compact dialog header
 * and the footer bar are all defined here and imported by both — which is what
 * makes "same visual language" a property of the code rather than a thing
 * somebody has to keep re-matching by eye.
 *
 * Everything is expressed in the app's existing tokens (`--color-hairline`,
 * `--color-surface-soft`, the brand red) so these forms sit inside the WMS
 * design system rather than beside it.
 *
 * Deliberately NOT a client component: these are presentational atoms, so they
 * can be pulled into either a client dialog or a server-rendered page.
 */

/* ── metrics ─────────────────────────────────────────────────────────────── */

/** The one input height. Compact (34px) — the old forms ran 42–46px. */
export const FIELD_H = "h-[34px]";

/** The one field look: same height, radius, type scale and focus ring. */
export const FIELD_CLASS =
  "w-full h-[34px] rounded-[9px] bg-surface-card px-2.5 text-[13.5px] font-medium text-ink-strong " +
  "outline-none transition-shadow placeholder:font-normal placeholder:text-ink-subtle " +
  "focus-visible:shadow-[inset_0_0_0_2px_rgba(225,6,0,0.35)] disabled:opacity-60";

/** Textareas share the field look but grow — height comes from `rows`. */
export const TEXTAREA_CLASS =
  "w-full rounded-[9px] bg-surface-card px-2.5 py-2 text-[13.5px] font-medium leading-snug text-ink-strong " +
  "outline-none transition-shadow resize-none placeholder:font-normal placeholder:text-ink-subtle " +
  "focus-visible:shadow-[inset_0_0_0_2px_rgba(225,6,0,0.35)] disabled:opacity-60";

/** The hairline every field carries, as an inset ring rather than a border, so
 *  it never adds to the element's height. */
export const FIELD_RING = {
  boxShadow: "inset 0 0 0 1px var(--color-hairline-strong, #CBD5E1)",
} as const;

/** Error state — the same ring, in the brand red. */
export const FIELD_RING_ERROR = {
  boxShadow: "inset 0 0 0 1.5px rgba(225,6,0,0.55)",
} as const;

/* ── atoms ───────────────────────────────────────────────────────────────── */

/**
 * A labelled field. The label is small, uppercase and quiet; the control below
 * it does the talking. `hint` is for "(optional)" and nothing longer.
 */
export function Field({
  label,
  hint,
  htmlFor,
  required,
  children,
}: {
  label: string;
  hint?: string;
  htmlFor?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <label
        htmlFor={htmlFor}
        className="mb-1 block text-[10.5px] font-bold uppercase tracking-[0.09em] text-ink-subtle"
      >
        {label}
        {required && (
          <span className="ml-0.5 text-[color:var(--color-altus-red)]" aria-hidden>
            *
          </span>
        )}
        {hint && <span className="ml-1.5 font-semibold normal-case tracking-normal">{hint}</span>}
      </label>
      {children}
    </div>
  );
}

/** A two-column row that collapses to one column on narrow screens. */
export function FieldRow({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-3 max-[480px]:grid-cols-1">{children}</div>;
}

/**
 * A section heading — the "LEAVE DETAILS" / "REQUEST DETAILS" rule. A small
 * tinted icon, the label, and a hairline that runs to the end of the column.
 * Subtle by instruction: one accent colour, no filled banner.
 */
export function SectionHeading({
  icon: Icon,
  label,
  tone = "var(--color-altus-red)",
}: {
  icon: LucideIcon;
  label: string;
  tone?: string;
}) {
  return (
    <div className="mb-2.5 flex items-center gap-2">
      <span
        className="inline-grid size-[18px] shrink-0 place-items-center rounded-[6px]"
        style={{ background: `color-mix(in srgb, ${tone} 12%, transparent)`, color: tone }}
      >
        <Icon size={11} strokeWidth={2.6} />
      </span>
      <span className="text-[10.5px] font-black uppercase tracking-[0.11em] text-ink-soft">
        {label}
      </span>
      <span aria-hidden className="h-px flex-1 bg-[var(--color-hairline)]" />
    </div>
  );
}

/**
 * The compact dialog header (spec §17/§18): one icon, a title, one quiet line
 * of explanation, and the close button. Replaces the tall gradient bars — the
 * height a header costs is height the form does not get.
 */
export function DialogHead({
  icon: Icon,
  title,
  subtitle,
  onClose,
  closeAsChild,
}: {
  icon: LucideIcon;
  title: string;
  subtitle: string;
  onClose?: () => void;
  /** Radix `Dialog.Close` wrapper, when the caller drives closing declaratively. */
  closeAsChild?: (btn: React.ReactNode) => React.ReactNode;
}) {
  const closeBtn = (
    <button
      type="button"
      aria-label="Close"
      onClick={onClose}
      className="grid size-[26px] shrink-0 place-items-center rounded-[7px] text-ink-subtle transition-colors hover:bg-surface-soft hover:text-ink-strong"
      style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
    >
      <CloseGlyph />
    </button>
  );
  return (
    <div className="flex items-start gap-2.5 px-4 pt-3.5 pb-3">
      <span
        className="mt-px inline-grid size-8 shrink-0 place-items-center rounded-[10px]"
        style={{
          background: "color-mix(in srgb, var(--color-altus-red) 10%, transparent)",
          color: "var(--color-altus-red-deep, #A80400)",
        }}
      >
        <Icon size={16} strokeWidth={2.4} />
      </span>
      <div className="min-w-0 flex-1">
        <div
          className="text-ink-strong"
          style={{
            fontFamily: "var(--font-display), system-ui, sans-serif",
            fontWeight: 800,
            fontSize: 15.5,
            letterSpacing: "-0.02em",
            lineHeight: 1.15,
          }}
        >
          {title}
        </div>
        <p className="mt-0.5 text-[11.5px] font-medium leading-snug text-ink-subtle">
          {subtitle}
        </p>
      </div>
      {closeAsChild ? closeAsChild(closeBtn) : closeBtn}
    </div>
  );
}

function CloseGlyph() {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden>
      <path
        d="M1 1l10 10M11 1L1 11"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** A compact read-only value — for facts the form states rather than asks. */
export function StaticValue({
  children,
  icon: Icon,
}: {
  children: React.ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <div
      className="flex h-[34px] items-center gap-1.5 rounded-[9px] px-2.5 text-[13.5px] font-semibold text-ink-strong"
      style={{ background: "var(--color-surface-soft)", boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
    >
      {Icon && <Icon size={13} strokeWidth={2.4} className="shrink-0 text-ink-subtle" />}
      <span className="min-w-0 truncate">{children}</span>
    </div>
  );
}

/** A label/value summary strip — "Total Days … 2 days". */
export function SummaryRow({
  icon: Icon,
  label,
  value,
}: {
  icon: LucideIcon;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div
      className="flex items-center justify-between gap-3 rounded-[9px] px-2.5 py-[7px]"
      style={{ background: "var(--color-surface-soft)", boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
    >
      <span className="inline-flex items-center gap-1.5 text-[11.5px] font-bold text-ink-soft">
        <Icon size={13} strokeWidth={2.4} className="text-ink-subtle" />
        {label}
      </span>
      <span className="text-[13.5px] font-black tabular-nums text-ink-strong" aria-live="polite">
        {value}
      </span>
    </div>
  );
}

/** A segmented choice — the shared look for in/out, leave type, half-day. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  size = "md",
}: {
  value: T;
  options: readonly { value: T; label: string; icon?: LucideIcon; disabled?: boolean }[];
  onChange: (v: T) => void;
  ariaLabel: string;
  size?: "sm" | "md";
}) {
  const pad = size === "sm" ? "px-2 py-[3px] text-[11.5px]" : "px-2.5 py-[5px] text-[12.5px]";
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="inline-flex w-full gap-0.5 rounded-[9px] p-0.5"
      style={{ background: "var(--color-surface-soft)", boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
            className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-[7px] font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${pad}`}
            style={
              active
                ? {
                    background: "var(--color-surface-card)",
                    color: "var(--color-altus-red-deep, #A80400)",
                    boxShadow: "0 1px 2px rgba(15,23,42,0.10)",
                  }
                : { background: "transparent", color: "var(--color-ink-muted)" }
            }
          >
            {o.icon && <o.icon size={13} strokeWidth={2.4} />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** The one inline note/alert. `tone="error"` for the refusal case. */
export function Notice({
  icon: Icon,
  tone = "info",
  children,
}: {
  icon: LucideIcon;
  tone?: "info" | "error";
  children: React.ReactNode;
}) {
  const error = tone === "error";
  return (
    <div
      role={error ? "alert" : undefined}
      className="flex items-start gap-1.5 rounded-[8px] px-2.5 py-1.5 text-[11.5px] font-medium leading-snug"
      style={
        error
          ? { background: "rgba(225,6,0,0.06)", color: "#A80400", boxShadow: "inset 0 0 0 1px rgba(225,6,0,0.2)" }
          : { background: "var(--color-surface-soft)", color: "var(--color-ink-soft)" }
      }
    >
      <Icon size={12} strokeWidth={2.4} className="mt-[1px] shrink-0" />
      <span className="min-w-0">{children}</span>
    </div>
  );
}

/** The shared footer: a hairline, an optional note on the left, actions right. */
export function DialogFooter({
  note,
  children,
}: {
  note?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5"
      style={{ boxShadow: "inset 0 1px 0 var(--color-hairline)", background: "var(--color-surface-card)" }}
    >
      <div className="min-w-0 flex-1 text-[11px] font-medium leading-snug text-ink-subtle">
        {note}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

/** Secondary (cancel) button — one definition, both forms. */
export const GHOST_BTN =
  "wg-btn rounded-[9px] px-3 py-[7px] text-[12.5px] font-bold text-ink-soft transition-colors hover:text-ink-strong";
export const GHOST_BTN_RING = { boxShadow: "inset 0 0 0 1px var(--color-hairline)" } as const;

/** Primary (submit) button — one definition, both forms. */
export const PRIMARY_BTN =
  "wg-btn inline-flex items-center gap-1.5 rounded-[9px] px-3.5 py-[7px] text-[12.5px] font-bold text-white disabled:opacity-50";
export const PRIMARY_BTN_STYLE = {
  background: "linear-gradient(135deg, #E10600, #A80400)",
  boxShadow: "0 3px 12px -6px rgba(225,6,0,0.55)",
} as const;
