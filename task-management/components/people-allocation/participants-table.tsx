"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { ArrowDownUp, ArrowUp, ArrowDown, ChevronDown, Trash2, AlertTriangle, Plus, X, Undo2 } from "lucide-react";
import {
  HH_DAYS,
  HH_PARTICIPANT_CALLS,
  HH_CALL_TYPES,
  ALLOCATION_CATEGORIES,
  hhParticipantModuleLabel,
} from "@/db/enums";
import { NoteCell } from "@/components/people-allocation/note-cell";
import { DateField } from "@/components/ui/date-field";
import {
  setParticipantDay,
  setParticipantProduct,
  setParticipantCall,
  setParticipantCallType,
  setParticipantDuration,
  setParticipantName,
  deleteParticipant,
  restoreParticipant,
  addEntry,
} from "@/app/(app)/people-allocation/actions";
import type { DeletedParticipant } from "@/app/(app)/people-allocation/actions";
import { EntryForm, type EntryDraft } from "@/components/people-allocation/entry-form";
import type { Participant } from "@/lib/queries/people-allocation";

/**
 * ALL PARTICIPANTS — every participant in the module, PS and BSS included.
 *
 * Columns read Product · Participant Name · Call · Duration · Day. Product comes
 * FIRST because it is what the list is scanned by. The engagement's dates stay
 * on the row and still drive the Period filter, but are not columns here.
 *
 * Sorting is a click-to-toggle ↑↓ on Sr. No., Product, Participant Name, Call,
 * Duration and Day — every column that ranks, and none that does not.
 *
 * Deleting appears only once something is ticked, is limited to Manan and
 * Ruchita, and asks before it acts. The button is hidden for everyone else and
 * the server refuses regardless — the hidden button is the courtesy, the server
 * check is the rule.
 */

const ACCENT = "var(--color-altus-red)";
const ACCENT_DEEP = "var(--color-altus-red-deep)";
const RED = "var(--color-altus-red)";

const DELETE_CONFIRM =
  "Are you sure you want to delete the selected participant(s)? Undo is offered for 10 seconds afterwards; once that passes the deletion is permanent.";

/**
 * How long Undo stays on offer after a delete.
 *
 * The delete itself is REAL and immediate — nothing is held back or marked
 * pending. This window is the length of time the deleted rows are still
 * described well enough to be put back, and when it lapses the toast goes and
 * the deletion simply stands.
 */
const UNDO_SECONDS = 10;
const PERMISSION_NOTICE =
  "Only Manan and Ruchita can delete participants. Admin and Ruchita can edit; HR can add and view.";

/**
 * Weekday order, so Day sorts the way a week runs. Keyed as string: HH_DAYS is
 * `as const`, and the rows carry a plain string.
 */
const DAY_INDEX = new Map<string, number>(HH_DAYS.map((d, i) => [d.code, i]));

/** The six sortable columns. Actions is not one — there is nothing to rank. */
type SortKey = "srno" | "section" | "name" | "lastName" | "call" | "duration" | "day";

/**
 * "Shreya Randhe" → first "Shreya", last "Randhe". The first word is the first
 * name and everything after it is the last, so a three-part name keeps its tail
 * instead of losing the middle.
 *
 * The split is for DISPLAY only — `pa_entries.name` still holds the one full
 * name, and the two boxes recombine into it on save. The Add form splits the
 * same way, so a name reads identically wherever it is shown.
 */
function splitName(full: string): { first: string; last: string } {
  const parts = (full ?? "").trim().split(/\s+/).filter(Boolean);
  return { first: parts[0] ?? "", last: parts.slice(1).join(" ") };
}

/** The two halves back into the single stored name. */
const joinName = (first: string, last: string) => `${first.trim()} ${last.trim()}`.trim();
type Direction = "asc" | "desc";

/**
 * Minutes ⇄ HH:MM. Stored as a quantity, shown as a clock — so 90 reads 01:30,
 * and both "1:30" and "01:30" mean the same thing on the way back in.
 */
const toHhMm = (m: number | null | undefined) =>
  m === null || m === undefined ? "" : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/**
 * Live HH:MM mask, applied on every keystroke — the colon appears as you type
 * rather than waiting for blur.
 *
 * The FIRST digit is the hours and is padded immediately ("1" → "01:"), which
 * locks the colon in; every digit after it is minutes. Typing 1-2-0 therefore
 * lands on 01:20 and 1-5-5 on 01:55, with no digit moved after the fact.
 */
function maskLiveHhMm(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 4);
  if (digits.length === 0) return "";
  if (digits.length === 1) return `0${digits}:`;
  if (digits.length === 2) return `${digits}:`;
  return `${digits.slice(0, 2)}:${digits.slice(2)}`;
}

/** Deleting must not re-add what was just removed — see DurationCell. */
const sanitizeDuration = (raw: string) => raw.replace(/[^\d:]/g, "").slice(0, 5);

/** null = cleared; undefined = not a duration, so the caller can say so. */
function parseHhMm(raw: string): number | null | undefined {
  const text = raw.trim();
  if (!text) return null;
  const m = /^(\d{1,2}):([0-5]\d)$/.exec(text);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  // "01:" — hours typed, minutes not yet. Hours on the hour, not a rejection.
  const hoursOnly = /^(\d{1,2}):?$/.exec(text);
  if (hoursOnly) return Number(hoursOnly[1]) * 60;
  // A bare "130" or "0130" — the colon was skipped, the meaning is not in doubt.
  const digits = /^(\d{3,4})$/.exec(text);
  if (digits) {
    const d = digits[1]!.padStart(4, "0");
    const mins = Number(d.slice(2));
    if (mins > 59) return undefined;
    return Number(d.slice(0, 2)) * 60 + mins;
  }
  return undefined;
}

const cellInput =
  "w-full rounded-lg border border-hairline-strong bg-surface-card px-2.5 py-1.5 text-[13px] tabular-nums text-ink-strong outline-none transition placeholder:text-ink-subtle focus:border-transparent focus:ring-2 focus:ring-[#E10600]/40";

const cellSelect =
  "w-full appearance-none rounded-lg border border-hairline-strong bg-surface-card px-2.5 py-1.5 pr-7 text-[13px] text-ink-strong outline-none transition focus:border-transparent focus:ring-2 focus:ring-[#E10600]/40";

const filterSelect =
  "appearance-none rounded-lg border border-hairline-strong bg-surface-card px-2.5 py-1.5 pr-7 text-[13px] text-ink-strong outline-none transition focus:border-transparent focus:ring-2 focus:ring-[#E10600]/40";

/** A native select that keeps the app's chevron rather than the OS one. */
function Chevroned({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={`relative block ${className}`}>
      {children}
      <ChevronDown
        size={13}
        className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-ink-subtle"
      />
    </span>
  );
}

/**
 * Duration — typed, not picked. Held locally while being edited so a half-typed
 * "1:" is never sent, and committed on blur or Enter.
 */
function DurationCell({
  value,
  label,
  disabled,
  onCommit,
  onInvalid,
}: {
  value: number | null;
  label: string;
  disabled: boolean;
  onCommit: (minutes: number | null) => void;
  onInvalid: () => void;
}) {
  const [draft, setDraft] = React.useState(toHhMm(value));
  const [seen, setSeen] = React.useState(value);
  // Adopt a value changed elsewhere (a save landing) without fighting typing.
  if (seen !== value) {
    setSeen(value);
    setDraft(toHhMm(value));
  }

  function commit() {
    const parsed = parseHhMm(draft);
    if (parsed === undefined) {
      setDraft(toHhMm(value));
      onInvalid();
      return;
    }
    // Show HH:MM the moment the field is left — "155" becomes 01:55 here, not
    // when the save round-trips. Waiting for the server left the raw digits on
    // screen, which is how a value with no colon ever came to be displayed.
    setDraft(toHhMm(parsed));
    if (parsed === value) return;
    onCommit(parsed);
  }

  return (
    <input
      type="text"
      inputMode="numeric"
      className={cellInput}
      value={draft}
      disabled={disabled}
      placeholder="HH:MM"
      aria-label={label}
      onChange={(e) => {
        const next = e.target.value;
        // Backspace must be able to eat the colon the mask inserted, so only
        // GROWING input is re-masked; shrinking input is left as typed.
        const deleting = next.length < draft.length;
        setDraft(deleting ? sanitizeDuration(next) : maskLiveHhMm(next));
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

/**
 * Participant name — typed, not picked. The roster dropdown was removed so a
 * name that is not on the roster can be entered directly; the same local-draft
 * idiom as DurationCell keeps a half-typed name from being saved per keystroke.
 *
 * An empty box reverts to the stored name rather than saving blank: the server
 * rejects an empty name, and silently clearing the cell would look like a save.
 */
function NameCell({
  value,
  part,
  label,
  disabled,
  onCommit,
}: {
  /** The whole stored name — both boxes read from it and write back to it. */
  value: string;
  part: "first" | "last";
  label: string;
  disabled: boolean;
  onCommit: (name: string) => void;
}) {
  const piece = splitName(value)[part];
  // A draft exists only WHILE the box is being typed in. The rest of the time
  // the box shows the stored name, so the two cannot drift apart: an earlier
  // version kept a draft permanently and re-synced only when the WHOLE name
  // changed, which let a box sit empty while the row's name was intact.
  const [draft, setDraft] = React.useState<string | null>(null);
  const shown = draft ?? piece;

  function commit() {
    // Nothing was typed — nothing to save, and nothing to correct.
    if (draft === null) return;
    const clean = draft.trim();
    const { first, last } = splitName(value);
    setDraft(null);
    // A row with no FIRST name has no name at all, and the server rejects it —
    // so an emptied first name is dropped and the stored one comes back. A last
    // name may legitimately be blank: most of the roster is single-word, and
    // inventing a surname is worse than leaving the box empty.
    if (part === "first" && !clean) return;
    const next = part === "first" ? joinName(clean, last) : joinName(first, clean);
    if (next === value) return;
    onCommit(next);
  }

  return (
    <input
      type="text"
      className={cellInput}
      value={shown}
      disabled={disabled}
      placeholder={part === "first" ? "First name" : "Last name"}
      aria-label={label}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

/**
 * Sort control — one click sorts ascending, the next flips to descending.
 *
 * The icon IS the state: ↑ or ↓ in the accent colour while this column drives
 * the sort, and the neutral ↑↓ otherwise, so the table never leaves you
 * guessing which column it is ordered by.
 */
function SortControl({
  label,
  active,
  direction,
  onToggle,
}: {
  label: string;
  active: boolean;
  direction: Direction;
  onToggle: () => void;
}) {
  const Icon = !active ? ArrowDownUp : direction === "asc" ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={`Sort by ${label}${active ? (direction === "asc" ? ", ascending" : ", descending") : ""}`}
      title={active ? (direction === "asc" ? "Ascending — click for descending" : "Descending — click for ascending") : `Sort by ${label}`}
      className="inline-flex items-center rounded-lg p-1 transition-colors hover:bg-black/5"
      style={{ color: active ? ACCENT_DEEP : "var(--color-ink-subtle)" }}
    >
      <Icon size={13} strokeWidth={2.8} />
    </button>
  );
}

export function ParticipantsTable({
  participants,
  canEdit,
  canDelete,
  addSection,
}: {
  participants: Participant[];
  /**
   * A product chosen from the sidebar's All Participants submenu (?add=ps).
   * Opens the Add form already on that product, so creating a participant
   * starts in the rail rather than at the button.
   */
  addSection?: string;
  /** Admin and Ruchita may change a row in place; HR reads it. */
  canEdit: boolean;
  /** Admin and Ruchita only — everyone else never sees a live Delete button. */
  canDelete: boolean;
}) {
  const [sort, setSort] = React.useState<{ key: SortKey; direction: Direction }>({
    key: "name",
    direction: "asc",
  });
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  /** The rows a confirmed delete would remove. Empty = no dialog on screen. */
  // Add opens HERE rather than sending the click to Hand-holding: the button
  // is on this page, so the form belongs on this page too.
  // Opens straight away when the sidebar asked for a product.
  const [addOpen, setAddOpen] = React.useState(Boolean(addSection));
  const [confirming, setConfirming] = React.useState<Participant[]>([]);
  // The last delete, while Undo is still on offer. `left` is the countdown the
  // toast shows, in whole seconds.
  const [undo, setUndo] = React.useState<{ items: DeletedParticipant[]; left: number } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  // Filters: module, day, and a period over the engagement's own dates.
  const [moduleFilter, setModuleFilter] = React.useState("");
  const [dayFilter, setDayFilter] = React.useState("");
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");

  const filtered = React.useMemo(
    () =>
      participants.filter((p) => {
        if (moduleFilter && (p.section ?? "") !== moduleFilter) return false;
        if (dayFilter && (p.day ?? "") !== dayFilter) return false;
        // Period overlaps the row's window: a row counts if it had not ended
        // before the period began, and had begun before the period ended.
        if (from && p.endDate && p.endDate < from) return false;
        if (to && p.startDate && p.startDate > to) return false;
        return true;
      }),
    [participants, moduleFilter, dayFilter, from, to],
  );

  /**
   * Sorting, on the DATA — every column ranks by the value behind the cell, not
   * the text drawn in it: Day by weekday order (a Day column reading Friday,
   * Monday, Saturday is sorted alphabetically and useless), Duration by
   * minutes, Call by its number.
   *
   * An unset value ALWAYS sorts last, in both directions. "None" is the absence
   * of a value, so ranking it among real ones would be inventing an order.
   */
  const rows = React.useMemo(() => {
    const dir = sort.direction === "asc" ? 1 : -1;
    // Sr. No. is the row's position in the unsorted list, so it needs one.
    const position = new Map(filtered.map((p, i) => [p.id, i]));

    /** Blank-last comparator: returns 0 when both sides have a value. */
    const blanksLast = (a: unknown, b: unknown) => {
      const av = a === null || a === undefined || a === "";
      const bv = b === null || b === undefined || b === "";
      return av === bv ? 0 : av ? 1 : -1;
    };

    return [...filtered].sort((a, b) => {
      switch (sort.key) {
        case "srno":
          return ((position.get(a.id) ?? 0) - (position.get(b.id) ?? 0)) * dir;
        case "section": {
          const blank = blanksLast(a.section, b.section);
          if (blank !== 0) return blank;
          return hhParticipantModuleLabel(a.section).localeCompare(hhParticipantModuleLabel(b.section)) * dir;
        }
        case "call": {
          const blank = blanksLast(a.callNo, b.callNo);
          if (blank !== 0) return blank;
          return (Number(a.callNo) - Number(b.callNo)) * dir;
        }
        case "duration": {
          const blank = blanksLast(a.durationMin, b.durationMin);
          if (blank !== 0) return blank;
          return ((a.durationMin ?? 0) - (b.durationMin ?? 0)) * dir;
        }
        case "day": {
          const blank = blanksLast(a.day, b.day);
          if (blank !== 0) return blank;
          return ((DAY_INDEX.get(a.day ?? "") ?? 99) - (DAY_INDEX.get(b.day ?? "") ?? 99)) * dir;
        }
        case "lastName": {
          // A single-word name has no last name; those sort last rather than
          // clustering at the top under an empty string.
          const la = splitName(a.name).last;
          const lb = splitName(b.name).last;
          const blank = blanksLast(la || null, lb || null);
          if (blank !== 0) return blank;
          return la.localeCompare(lb) * dir;
        }
        default:
          return splitName(a.name).first.localeCompare(splitName(b.name).first) * dir;
      }
    });
  }, [filtered, sort]);

  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const selectedRows = rows.filter((r) => selected.has(r.id));
  const filtersActive = Boolean(moduleFilter || dayFilter || from || to);

  function toggle(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /** First click on a column sorts ascending; the next flips the direction. */
  function toggleSort(key: SortKey) {
    setSort((cur) => (cur.key === key ? { key, direction: cur.direction === "asc" ? "desc" : "asc" } : { key, direction: "asc" }));
  }

  function clearFilters() {
    setModuleFilter("");
    setDayFilter("");
    setFrom("");
    setTo("");
  }

  function changeModule(row: Participant, section: string) {
    setError(null);
    startTransition(async () => {
      const res = await setParticipantProduct(row.id, section);
      if (!res.ok) setError(res.error);
    });
  }

  function changeName(row: Participant, name: string) {
    if (!name) return;
    setError(null);
    startTransition(async () => {
      const res = await setParticipantName(row.id, name);
      if (!res.ok) setError(res.error);
    });
  }

  function changeCall(row: Participant, callType: string) {
    setError(null);
    startTransition(async () => {
      const res = await setParticipantCall(row.id, callType);
      if (!res.ok) setError(res.error);
    });
  }

  function changeCallType(row: Participant, callType: string) {
    setError(null);
    startTransition(async () => {
      const res = await setParticipantCallType(row.id, callType);
      if (!res.ok) setError(res.error);
    });
  }

  function changeDuration(row: Participant, minutes: number | null) {
    setError(null);
    startTransition(async () => {
      const res = await setParticipantDuration(row.id, minutes);
      if (!res.ok) setError(res.error);
    });
  }

  function changeDay(row: Participant, day: string) {
    setError(null);
    startTransition(async () => {
      const res = await setParticipantDay(row.id, day);
      if (!res.ok) setError(res.error);
    });
  }

  function confirmDelete() {
    const targets = confirming;
    if (targets.length === 0) return;
    setError(null);
    startTransition(async () => {
      // One call per row: the action deletes one participant, and a failure
      // part-way leaves the rows it did remove removed rather than pretending.
      const failures: string[] = [];
      const done: string[] = [];
      // Each delete hands back the row it removed, so Undo can put it back.
      const removed: DeletedParticipant[] = [];
      for (const row of targets) {
        const res = await deleteParticipant(row.id);
        if (res.ok) {
          done.push(row.id);
          if (res.deleted) removed.push(res.deleted);
        } else failures.push(res.error);
      }
      setSelected((s) => {
        const next = new Set(s);
        done.forEach((id) => next.delete(id));
        return next;
      });
      setConfirming([]);
      // Offered only for rows that actually went. A delete that failed has
      // nothing to undo, and a toast over it would say otherwise.
      if (removed.length > 0) setUndo({ items: removed, left: UNDO_SECONDS });
      if (failures.length) setError(failures[0]!);
    });
  }

  /**
   * The countdown, one second at a time, ending in the toast dismissing itself.
   *
   * Re-armed on every tick rather than run from one interval: the effect owns a
   * single timeout it clears on cleanup, so a manual Undo or a second delete
   * cannot leave an older timer still counting against the new toast.
   */
  React.useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => {
      // The last tick dismisses. Both the decrement and the dismissal happen
      // HERE rather than in the effect body, because a setState run
      // synchronously while the effect is running cascades an extra render.
      setUndo((u) => (!u || u.left <= 1 ? null : { ...u, left: u.left - 1 }));
    }, 1000);
    return () => clearTimeout(t);
  }, [undo]);

  function undoDelete() {
    const snapshot = undo;
    if (!snapshot) return;
    // Dismiss FIRST, so the countdown cannot fire a second restore underneath
    // the one now in flight.
    setUndo(null);
    setError(null);
    startTransition(async () => {
      const failures: string[] = [];
      for (const item of snapshot.items) {
        const res = await restoreParticipant(item);
        if (!res.ok) failures.push(res.error);
      }
      if (failures.length) setError(failures[0]!);
    });
  }

  const th =
    // Sticky: the list now scrolls inside its own box, so a plain header would
    // scroll away and leave unlabelled columns. The background must be OPAQUE
    // (mixed into surface-card, not into transparent) or rows show through it
    // as they pass underneath.
    // whitespace-nowrap: a heading and its sort arrow belong on ONE line. The
    // uppercase tracking makes these wider than they read, and "First Name"
    // was breaking across two rows while its arrow sat beside the second.
    "sticky top-0 z-20 whitespace-nowrap bg-[color-mix(in_srgb,var(--color-ink-strong)_3%,var(--color-surface-card))] px-4 py-3 text-left text-[11px] font-bold uppercase tracking-[0.06em] text-ink-subtle";

  return (
    <section
      // flex column + min-h-0: the page hands this section a bounded height, and
      // this is what passes that bound down to the table wrapper. Without
      // min-h-0 a flex child refuses to shrink below its content, so the
      // wrapper would never be smaller than the table and never scroll.
      className="flex min-h-0 flex-1 flex-col rounded-[22px] bg-surface-card p-5"
      style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
      aria-label="All Participants"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[16px] font-extrabold text-ink-strong">All Participants</h2>
        <div className="flex flex-wrap items-center gap-2">
          {/* Add Participant lives in the corner and is ALWAYS present -- the
              selection-dependent controls below it come and go, and a button
              that moves as rows are ticked is hard to aim for.

              A link, not a dialog: participants are created against a PERSON
              and a product on the Hand-holding screen, and All Participants is
              a flat view across every product with no single owner to add to.
              Sending the click where the work happens beats a form here that
              would have to ask for both again. */}
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="wg-btn inline-flex items-center gap-1.5 rounded-pill px-3.5 py-1.5 text-[13px] font-bold text-white"
            style={{ background: `linear-gradient(135deg, ${ACCENT}, ${ACCENT_DEEP})` }}
          >
            <Plus size={14} strokeWidth={2.8} /> Add Participant
          </button>
          {selected.size > 0 && (
            <span
              className="rounded-pill px-3 py-1 text-[12.5px] font-bold"
              style={{ background: `color-mix(in srgb, ${ACCENT} 10%, transparent)`, color: ACCENT_DEEP }}
            >
              {selected.size} selected
            </span>
          )}
          {/* Delete appears only once something is ticked, and only for those
              allowed to use it. Nothing to act on, nothing on screen. */}
          {selected.size > 0 &&
            (canDelete ? (
              <button
                type="button"
                disabled={pending}
                onClick={() => setConfirming(selectedRows)}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-bold transition-colors hover:bg-black/5 disabled:opacity-40"
                style={{ color: RED, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${RED} 35%, transparent)` }}
              >
                <Trash2 size={14} /> Delete
              </button>
            ) : (
              /* Shown DISABLED rather than hidden: with nothing here, ticking a
                 row looked broken. Greyed out, it says the control exists and
                 is not yours. The server refuses regardless. */
              <span
                title={PERMISSION_NOTICE}
                aria-disabled
                className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-bold opacity-40"
                style={{ color: RED, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${RED} 35%, transparent)` }}
              >
                <Trash2 size={14} /> Delete
              </span>
            ))}
        </div>
      </div>

      {/* Product · Day · Period. */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Chevroned>
          <select
            className={`${filterSelect} w-[150px]`}
            value={moduleFilter}
            aria-label="Filter by product"
            onChange={(e) => setModuleFilter(e.target.value)}
          >
            <option value="">All products</option>
            {ALLOCATION_CATEGORIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.short}
              </option>
            ))}
          </select>
        </Chevroned>
        <Chevroned>
          <select
            className={`${filterSelect} w-[150px]`}
            value={dayFilter}
            aria-label="Filter by day"
            onChange={(e) => setDayFilter(e.target.value)}
          >
            <option value="">All days</option>
            {HH_DAYS.map((d) => (
              <option key={d.code} value={d.code}>
                {d.full}
              </option>
            ))}
          </select>
        </Chevroned>
        <span className="text-[12.5px] font-bold text-ink-subtle">Period</span>
        <DateField
          className={`${filterSelect} w-[150px]`}
          value={from}
          placeholder="Start date"
          aria-label="Period start date"
          onChange={(e) => setFrom(e.target.value)}
        />
        <span className="text-[12.5px] font-semibold text-ink-subtle">to</span>
        <DateField
          className={`${filterSelect} w-[150px]`}
          value={to}
          placeholder="End date"
          aria-label="Period end date"
          onChange={(e) => setTo(e.target.value)}
        />
        {filtersActive && (
          <>
            <button
              type="button"
              onClick={clearFilters}
              className="rounded-lg px-3 py-1.5 text-[12.5px] font-bold text-ink-soft transition-colors hover:bg-black/5"
              style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline-strong)" }}
            >
              Clear filters
            </button>
            <span className="text-[12.5px] font-semibold text-ink-subtle">
              {rows.length} of {participants.length}
            </span>
          </>
        )}
      </div>

      {error && (
        <p role="alert" className="mb-3 text-[12.5px] font-semibold" style={{ color: RED }}>
          {error}
        </p>
      )}

      <div
        /* The list scrolls in ITS OWN region rather than pushing the page taller.
           This page hides the document scrollbar (HidePageScrollbar), so a long
           list had no visible way to scroll -- the bar was gone and the only
           affordance left was a wheel a mouse user may not have. Capping the
           height puts a real scrollbar back, on the list itself.
           overflow-auto, not overflow-y-auto: the table is also wider than the
           viewport on narrow screens and still needs its horizontal scroll. */
        className="min-h-0 flex-1 overflow-auto rounded-xl"
        style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
      >
        <table className="w-full border-collapse text-[13.5px]">
          <thead>
            <tr style={{ background: "color-mix(in srgb, var(--color-ink-strong) 3%, transparent)" }}>
              <th className={`${th} w-[52px]`}>
                <input
                  type="checkbox"
                  aria-label="Select all participants"
                  className="h-4 w-4 accent-[#E10600]"
                  checked={allSelected}
                  onChange={(e) => setSelected(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())}
                />
              </th>
              <th className={`${th} w-[92px]`}>
                <span className="inline-flex items-center gap-1.5">
                  Sr. No.
                  <SortControl
                    label="Sr. No."
                    active={sort.key === "srno"}
                    direction={sort.direction}
                    onToggle={() => toggleSort("srno")}
                  />
                </span>
              </th>
              <th className={`${th} w-[180px]`}>
                <span className="inline-flex items-center gap-1.5">
                  Product
                  <SortControl
                    label="Product"
                    active={sort.key === "section"}
                    direction={sort.direction}
                    onToggle={() => toggleSort("section")}
                  />
                </span>
              </th>
              <th className={`${th} w-[170px]`}>
                <span className="inline-flex items-center gap-1.5">
                  First Name
                  <SortControl
                    label="First Name"
                    active={sort.key === "name"}
                    direction={sort.direction}
                    onToggle={() => toggleSort("name")}
                  />
                </span>
              </th>
              <th className={`${th} w-[170px]`}>
                <span className="inline-flex items-center gap-1.5">
                  Last Name
                  <SortControl
                    label="Last Name"
                    active={sort.key === "lastName"}
                    direction={sort.direction}
                    onToggle={() => toggleSort("lastName")}
                  />
                </span>
              </th>
              {/* Centred: the Call cell below it is a narrow 1-4 picker, and a
                  left-hung heading sat well away from what it labels. */}
              <th className={`${th} w-[170px] text-center`}>
                <span className="inline-flex items-center gap-1.5">
                  Call
                  <SortControl
                    label="Call"
                    active={sort.key === "call"}
                    direction={sort.direction}
                    onToggle={() => toggleSort("call")}
                  />
                </span>
              </th>
              <th className={`${th} w-[170px]`}>Call Type</th>
              <th className={`${th} w-[120px]`}>
                <span className="inline-flex items-center gap-1.5">
                  Duration
                  <SortControl
                    label="Duration"
                    active={sort.key === "duration"}
                    direction={sort.direction}
                    onToggle={() => toggleSort("duration")}
                  />
                </span>
              </th>
              <th className={`${th} w-[160px]`}>
                <span className="inline-flex items-center gap-1.5">
                  Day
                  <SortControl
                    label="Day"
                    active={sort.key === "day"}
                    direction={sort.direction}
                    onToggle={() => toggleSort("day")}
                  />
                </span>
              </th>
              <th className={th}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr className="border-t border-hairline">
                <td colSpan={10} className="px-4 py-10 text-center text-[13px] text-ink-subtle">
                  {participants.length === 0 ? "No participants yet." : "No participants match these filters."}
                </td>
              </tr>
            ) : (
              rows.map((r, i) => {
                const ticked = selected.has(r.id);
                return (
                  <tr key={r.id} className="border-t border-hairline transition-colors hover:bg-black/[0.02]">
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${r.name}`}
                        className="h-4 w-4 accent-[#E10600]"
                        checked={ticked}
                        onChange={() => toggle(r.id)}
                      />
                    </td>
                    <td className="px-4 py-3 tabular-nums text-ink-subtle">{i + 1}</td>
                    <td className="px-4 py-3">
                      <Chevroned className="w-[146px]">
                        <select
                          className={cellSelect}
                          value={r.section ?? ""}
                          aria-label={`Product for ${r.name}`}
                          disabled={pending || !canEdit}
                          onChange={(e) => changeModule(r, e.target.value)}
                        >
                          <option value="">Select product</option>
                          {ALLOCATION_CATEGORIES.map((c) => (
                            <option key={c.code} value={c.code}>
                              {c.short}
                            </option>
                          ))}
                          {/* A row stored under a product this list no longer
                              offers stays selectable, so opening the dropdown
                              cannot silently rewrite it. */}
                          {r.section && !ALLOCATION_CATEGORIES.some((c) => c.code === r.section) && (
                            <option value={r.section}>{hhParticipantModuleLabel(r.section)} (existing)</option>
                          )}
                        </select>
                      </Chevroned>
                    </td>
                    <td className="px-4 py-3">
                      <NameCell
                        value={r.name}
                        part="first"
                        label={`Participant first name for row ${i + 1}`}
                        disabled={pending || !canEdit}
                        onCommit={(name) => changeName(r, name)}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <NameCell
                        value={r.name}
                        part="last"
                        label={`Participant last name for row ${i + 1}`}
                        disabled={pending || !canEdit}
                        onCommit={(name) => changeName(r, name)}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <Chevroned className="w-[146px]">
                        <select
                          className={cellSelect}
                          value={r.callNo ?? ""}
                          aria-label={`Call for ${r.name}`}
                          disabled={pending || !canEdit}
                          onChange={(e) => changeCall(r, e.target.value)}
                        >
                          <option value="">None</option>
                          {HH_PARTICIPANT_CALLS.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </Chevroned>
                    </td>
                    {/* Call Type — the SAME options and wording as the Add
                        form's Type field, so the two never disagree. */}
                    <td className="px-4 py-3">
                      <Chevroned className="w-[146px]">
                        <select
                          className={cellSelect}
                          value={r.callType ?? ""}
                          aria-label={`Call type for ${r.name}`}
                          disabled={pending || !canEdit}
                          onChange={(e) => changeCallType(r, e.target.value)}
                        >
                          <option value="">Select type</option>
                          {HH_CALL_TYPES.map((c) => (
                            <option key={c.code} value={c.code}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </Chevroned>
                    </td>
                    <td className="px-4 py-3">
                      <DurationCell
                        value={r.durationMin}
                        label={`Call duration for ${r.name}`}
                        disabled={pending || !canEdit}
                        onCommit={(m) => changeDuration(r, m)}
                        onInvalid={() => setError("Enter the duration as HH:MM — 114 becomes 1:14, and minutes stop at 59.")}
                      />
                    </td>
                    {/* The day name, never a day number, and changeable in place. */}
                    <td className="px-4 py-3">
                      <Chevroned className="w-[136px]">
                        <select
                          className={cellSelect}
                          value={r.day ?? ""}
                          aria-label={`Day for ${r.name}`}
                          disabled={pending || !canEdit}
                          onChange={(e) => changeDay(r, e.target.value)}
                        >
                          <option value="">None</option>
                          {HH_DAYS.map((d) => (
                            <option key={d.code} value={d.code}>
                              {d.full}
                            </option>
                          ))}
                        </select>
                      </Chevroned>
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1">
                      {/* The row's Key Note, readable. Renders nothing when
                          there is no note, so the icon marks the rows that
                          have one — and it sits OUTSIDE the ticked check
                          below, because reading a note is not a delete. */}
                      <NoteCell note={r.keyNote} />
                      {/* Nothing here until the row is ticked — the brief keeps
                          Delete behind a selection. */}
                      {ticked && canDelete ? (
                        <button
                          type="button"
                          aria-label={`Delete ${r.name}`}
                          disabled={pending}
                          onClick={() => setConfirming([r])}
                          className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] font-bold transition-colors hover:bg-black/5 disabled:opacity-40"
                          style={{
                            color: RED,
                            boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${RED} 35%, transparent)`,
                          }}
                        >
                          <Trash2 size={13} /> Delete
                        </button>
                      ) : ticked ? (
                        <span
                          title={PERMISSION_NOTICE}
                          aria-disabled
                          className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] font-bold opacity-40"
                          style={{
                            color: RED,
                            boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${RED} 35%, transparent)`,
                          }}
                        >
                          <Trash2 size={13} /> Delete
                        </span>
                      ) : r.keyNote ? null : (
                        // The dash means "nothing here". With a note icon
                        // beside it there IS something here, so it goes.
                        <span className="text-[12.5px] text-ink-subtle">—</span>
                      )}
                      </span>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <p className="mt-3 text-[12.5px] font-semibold text-ink-subtle">{PERMISSION_NOTICE}</p>

      {confirming.length > 0 && (
        <ConfirmDelete
          rows={confirming}
          pending={pending}
          onCancel={() => setConfirming([])}
          onConfirm={confirmDelete}
        />
      )}

      {undo && <UndoToast count={undo.items.length} left={undo.left} onUndo={undoDelete} />}

      {addOpen && (
        <AddParticipantDialog
          defaultSection={addSection}
          pending={pending}
          onClose={() => setAddOpen(false)}
          onSave={(draft) => {
            setError(null);
            startTransition(async () => {
              // The SAME action the Hand-holding screen calls -- the dialog moved,
              // the write path did not, so both routes create identical rows.
              const res = await addEntry({
                personName: draft.name,
                personKind: draft.kind,
                ...draft,
              });
              if (res.ok) setAddOpen(false);
              else setError(res.error);
            });
          }}
        />
      )}
    </section>
  );
}

/**
 * The Undo offer, for the seconds after a delete.
 *
 * Portalled and fixed to the bottom of the viewport so it cannot be clipped by
 * the list's own scroll region, and so it stays put while the table re-renders
 * underneath it.
 *
 * THE COUNTDOWN IS SHOWN TWICE — as the number of seconds left and as a bar
 * draining across the bottom. The number answers "how long have I got"; the bar
 * makes it readable at a glance, without having to read at all.
 *
 * role="status", not "alert": this is the outcome of something the person just
 * did on purpose, and an alert would interrupt them to say so.
 */
function UndoToast({ count, left, onUndo }: { count: number; left: number; onUndo: () => void }) {
  return createPortal(
    <div
      role="status"
      aria-live="polite"
      className="wg-rise fixed bottom-6 left-1/2 z-[95] w-[min(420px,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-[16px] bg-surface-card"
      style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 18px 40px -18px rgba(15,23,42,0.45)" }}
    >
      <div className="flex items-center gap-3 px-4 py-3">
        <span className="min-w-0 flex-1 text-[13px] font-semibold text-ink-strong">
          {count === 1 ? "Participant deleted" : `${count} participants deleted`}
        </span>
        <span
          aria-hidden
          className="shrink-0 rounded-pill px-2 py-0.5 text-[11.5px] font-bold tabular-nums"
          style={{ background: "color-mix(in srgb, var(--color-ink-strong) 6%, transparent)", color: "var(--color-ink-soft)" }}
        >
          {left}s
        </span>
        <button
          type="button"
          onClick={onUndo}
          className="wg-btn inline-flex shrink-0 items-center gap-1.5 rounded-pill px-3 py-1.5 text-[12.5px] font-extrabold text-white"
          style={{ background: `linear-gradient(135deg, ${ACCENT}, ${ACCENT_DEEP})` }}
        >
          <Undo2 size={13} strokeWidth={2.8} /> Undo
          {/* Spoken once, rather than on every tick: aria-live would otherwise
              read the seconds out loud ten times over. */}
          <span className="sr-only">{` — available for ${left} more seconds`}</span>
        </button>
      </div>
      <div aria-hidden className="h-1 w-full" style={{ background: "color-mix(in srgb, var(--color-ink-strong) 8%, transparent)" }}>
        <div
          className="h-full transition-[width] duration-1000 ease-linear"
          style={{ width: `${(left / UNDO_SECONDS) * 100}%`, background: ACCENT }}
        />
      </div>
    </div>,
    document.body,
  );
}

/** Nothing is deleted until "Yes, Delete" is pressed. */
function ConfirmDelete({
  rows,
  pending,
  onCancel,
  onConfirm,
}: {
  rows: Participant[];
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center p-6"
      style={{ background: "rgba(15,23,42,0.35)", backdropFilter: "blur(2px)" }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label="Confirm delete"
        className="wg-rise w-full max-w-[460px] rounded-[22px] bg-surface-card p-6"
        style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 30px 70px -30px rgba(15,23,42,0.45)" }}
      >
        <div className="flex items-start gap-3">
          <span
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
            style={{ background: `color-mix(in srgb, ${RED} 10%, transparent)`, color: RED }}
          >
            <AlertTriangle size={19} strokeWidth={2.4} />
          </span>
          <div className="min-w-0">
            <h2 className="text-[16px] font-extrabold text-ink-strong">
              Delete {rows.length === 1 ? "participant" : `${rows.length} participants`}
            </h2>
            <p className="mt-1.5 text-[13.5px] text-ink-soft">{DELETE_CONFIRM}</p>
            {/* Naming them is the last chance to notice the wrong tick. */}
            <p className="mt-1.5 text-[13px] font-bold text-ink-strong">
              {rows.map((r) => r.name).join(", ")}
            </p>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="wg-btn rounded-xl px-6 py-2.5 text-[13.5px] font-bold"
            style={{
              background: "var(--color-surface-card)",
              color: "var(--color-ink-strong)",
              boxShadow: "inset 0 0 0 1px var(--color-hairline-strong)",
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={pending}
            className="wg-btn rounded-xl px-6 py-2.5 text-[13.5px] font-bold text-white disabled:opacity-50"
            style={{ background: RED }}
          >
            Yes, Delete
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * ADD PARTICIPANT — the Hand-holding Add form, raised from All Participants.
 *
 * The same EntryForm the Hand-holding screen uses, not a second one: two forms
 * that both create participants would drift, and only one of them would get the
 * next field. This page simply opens it where the button is.
 *
 * defaultSection is the first product rather than "the current one": this list
 * spans every product and has no current one, and the form's Product Name field
 * is required anyway, so the value is a starting point the user replaces.
 */
function AddParticipantDialog({
  defaultSection,
  pending,
  onClose,
  onSave,
}: {
  /** The product the sidebar asked for, if any. */
  defaultSection?: string;
  pending: boolean;
  onClose: () => void;
  onSave: (draft: EntryDraft) => void;
}) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto p-6"
      style={{ background: "rgba(15,23,42,0.35)", backdropFilter: "blur(2px)" }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Add Participant / Client"
        className="wg-rise my-auto w-full max-w-[900px] rounded-[22px] bg-surface-card p-6"
        style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 30px 70px -30px rgba(15,23,42,0.45)" }}
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          {/* Named for the LIST it adds to, not the roster behind it: All
              Participants spans both rosters and clients alike, and the kind
              toggle is gone from this dialog. The Hand-holding screen keeps its
              own "Add Employee / Intern" heading. */}
          <h3 className="text-[16px] font-extrabold text-ink-strong">Add Participant / Client</h3>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="rounded-lg p-2 text-ink-subtle transition-colors hover:bg-black/5 hover:text-ink-strong"
          >
            <X size={16} />
          </button>
        </div>
        <EntryForm
          // The labels name the ROW, not the roster behind it — this list spans
          // both, so naming one of them would be wrong half the time. "Client"
          // is what the two name fields and the picker's placeholder read as
          // ("Client First Name", "Client Last Name", "Select client"); the
          // Hand-holding form passes no noun and keeps Employee / Intern.
          personNoun="Client"
          personKind="employee"
          // No Employee / Intern toggle here: this list already spans both
          // rosters, so the name field offers both and the kind follows the
          // name. The Hand-holding Add form keeps its toggle.
          showKindToggle={false}
          // A client is on neither roster, so the first name is typed.
          freeTextName
          // Day takes the Product slot here; the row is saved with no product.
          showProduct={false}
          // No Weekly Calls here; the call columns are filled in on the row.
          showWeeklyCalls={false}
          defaultSection={defaultSection ?? ALLOCATION_CATEGORIES[0]!.code}
          batchOptions={[]}
          pending={pending}
          onSave={onSave}
          onCancel={onClose}
        />
      </div>
    </div>,
    document.body,
  );
}
