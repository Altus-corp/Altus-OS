"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { ArrowDownUp, Check, ChevronDown, Trash2, AlertTriangle } from "lucide-react";
import { HH_DAYS, ALLOCATION_CATEGORIES, hhDayFull } from "@/db/enums";
import { formatDMonY } from "@/lib/format";
import {
  setParticipantDay,
  setParticipantProduct,
  deleteParticipant,
} from "@/app/(app)/people-allocation/actions";
import type { Participant } from "@/lib/queries/people-allocation";

/**
 * ALL PARTICIPANTS — every participant in the module, PS and BSS included.
 *
 * Sorting is a small "Sort ↑↓" menu per column rather than a high/low select,
 * and the chosen direction carries a checkmark. Day sorts in WEEKDAY order, not
 * alphabetically: a Day column that reads Friday, Monday, Saturday is sorted by
 * the letter and useless to the person reading it.
 *
 * Deleting is Manan and Ruchita only. The button is hidden for everyone else,
 * and the server refuses regardless — the hidden button is the courtesy, the
 * server check is the rule.
 */

const ORANGE = "#ea580c";
const ORANGE_DEEP = "#c2410c";
const RED = "var(--color-altus-red)";

const DELETE_CONFIRM = "Are you sure you want to delete this participant? This action cannot be undone.";
const PERMISSION_NOTICE = "Only Manan and Ruchita can delete participants.";

type SortKey = "name" | "section" | "day";
type Direction = "asc" | "desc";

/** Weekday order, so Day sorts the way a week runs. */
// Keyed as string: HH_DAYS is `as const`, so an inferred Map would only accept
// the literal union, and the rows carry a plain string. Type-only change.
const DAY_INDEX = new Map<string, number>(HH_DAYS.map((d, i) => [d.code, i]));

const cellSelect =
  "w-full appearance-none rounded-lg border border-hairline-strong bg-surface-card px-2.5 py-1.5 pr-7 text-[13px] text-ink-strong outline-none transition focus:border-transparent focus:ring-2 focus:ring-[#ea580c]/40";

/** "None" while no Product has been chosen; a guess here would be a lie. */
const productLabel = (code: string | null) =>
  code ? (ALLOCATION_CATEGORIES.find((c) => c.code === code)?.short ?? code) : "None";

/** The "Sort ↑↓" control and its menu. */
function SortControl({
  label,
  active,
  direction,
  onPick,
}: {
  label: string;
  active: boolean;
  direction: Direction;
  onPick: (d: Direction) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative inline-block">
      <button
        type="button"
        aria-label={`Sort ${label}`}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] font-bold transition-colors hover:bg-black/5"
        style={{ color: active ? ORANGE_DEEP : "var(--color-ink-subtle)" }}
      >
        Sort <ArrowDownUp size={12} strokeWidth={2.6} />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute left-0 top-full z-30 mt-1 w-[176px] overflow-hidden rounded-xl bg-surface-card py-1"
          style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 18px 40px -20px rgba(15,23,42,0.35)" }}
        >
          <p className="px-3 py-1.5 text-[10.5px] font-bold uppercase tracking-[0.1em] text-ink-subtle">
            Sort direction
          </p>
          {(
            [
              { dir: "asc" as Direction, label: "A to Z" },
              { dir: "desc" as Direction, label: "Z to A" },
            ]
          ).map((o) => {
            const on = active && direction === o.dir;
            return (
              <button
                key={o.dir}
                type="button"
                role="menuitemradio"
                aria-checked={on}
                onClick={() => {
                  onPick(o.dir);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between px-3 py-2 text-left text-[13px] font-semibold text-ink-strong transition-colors hover:bg-black/5"
              >
                {o.label}
                {on && <Check size={14} strokeWidth={3} style={{ color: ORANGE }} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ParticipantsTable({
  participants,
  canDelete,
}: {
  participants: Participant[];
  /** Manan and Ruchita only — everyone else never sees a Delete button. */
  canDelete: boolean;
}) {
  const [sort, setSort] = React.useState<{ key: SortKey; direction: Direction }>({
    key: "name",
    direction: "asc",
  });
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [confirming, setConfirming] = React.useState<Participant | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  const rows = React.useMemo(() => {
    const dir = sort.direction === "asc" ? 1 : -1;
    return [...participants].sort((a, b) => {
      if (sort.key === "day") {
        // Unset days sort last either way — "—" is not a value to rank.
        const ai = a.day ? (DAY_INDEX.get(a.day) ?? 99) : 99;
        const bi = b.day ? (DAY_INDEX.get(b.day) ?? 99) : 99;
        if (ai === 99 || bi === 99) return ai - bi;
        return (ai - bi) * dir;
      }
      if (sort.key === "section") {
        if (!a.section || !b.section) return (a.section ? 0 : 1) - (b.section ? 0 : 1);
        return productLabel(a.section).localeCompare(productLabel(b.section)) * dir;
      }
      return a.name.localeCompare(b.name) * dir;
    });
  }, [participants, sort]);

  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));

  function toggle(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function pickSort(key: SortKey, direction: Direction) {
    setSort({ key, direction });
  }

  function changeProduct(row: Participant, section: string) {
    setError(null);
    startTransition(async () => {
      const res = await setParticipantProduct(row.id, section);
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
    const row = confirming;
    if (!row) return;
    setError(null);
    startTransition(async () => {
      const res = await deleteParticipant(row.id);
      if (res.ok) {
        setSelected((s) => {
          const next = new Set(s);
          next.delete(row.id);
          return next;
        });
        setConfirming(null);
      } else setError(res.error);
    });
  }

  const th = "px-4 py-3 text-left text-[11px] font-bold uppercase tracking-[0.06em] text-ink-subtle";

  return (
    <section
      className="rounded-[22px] bg-surface-card p-5"
      style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
      aria-label="All Participants"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[16px] font-extrabold text-ink-strong">All Participants</h2>
        {/* The count only — no bulk delete beside it. */}
        {selected.size > 0 && (
          <span
            className="rounded-pill px-3 py-1 text-[12.5px] font-bold"
            style={{ background: `color-mix(in srgb, ${ORANGE} 10%, transparent)`, color: ORANGE_DEEP }}
          >
            {selected.size} selected
          </span>
        )}
      </div>

      {error && (
        <p role="alert" className="mb-3 text-[12.5px] font-semibold" style={{ color: RED }}>
          {error}
        </p>
      )}

      <div className="overflow-x-auto rounded-xl" style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}>
        <table className="w-full border-collapse text-[13.5px]">
          <thead>
            <tr style={{ background: "color-mix(in srgb, var(--color-ink-strong) 3%, transparent)" }}>
              <th className={`${th} w-[52px]`}>
                <input
                  type="checkbox"
                  aria-label="Select all participants"
                  className="h-4 w-4 accent-[#ea580c]"
                  checked={allSelected}
                  onChange={(e) => setSelected(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())}
                />
              </th>
              <th className={`${th} w-[86px]`}>Sr. No.</th>
              <th className={th}>
                <span className="inline-flex items-center gap-1.5">
                  Participant Name
                  <SortControl
                    label="Participant Name"
                    active={sort.key === "name"}
                    direction={sort.direction}
                    onPick={(d) => pickSort("name", d)}
                  />
                </span>
              </th>
              <th className={`${th} w-[190px]`}>
                <span className="inline-flex items-center gap-1.5">
                  Product Name
                  <SortControl
                    label="Product Name"
                    active={sort.key === "section"}
                    direction={sort.direction}
                    onPick={(d) => pickSort("section", d)}
                  />
                </span>
              </th>
              <th className={`${th} w-[186px]`}>
                <span className="inline-flex items-center gap-1.5">
                  Day
                  <SortControl
                    label="Day"
                    active={sort.key === "day"}
                    direction={sort.direction}
                    onPick={(d) => pickSort("day", d)}
                  />
                </span>
              </th>
              <th className={`${th} w-[150px]`}>Date Added</th>
              <th className={`${th} w-[120px]`}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr className="border-t border-hairline">
                <td colSpan={7} className="px-4 py-10 text-center text-[13px] text-ink-subtle">
                  No participants yet.
                </td>
              </tr>
            ) : (
              rows.map((r, i) => (
                <tr key={r.id} className="border-t border-hairline transition-colors hover:bg-black/[0.02]">
                  <td className="px-4 py-3">
                    <input
                      type="checkbox"
                      aria-label={`Select ${r.name}`}
                      className="h-4 w-4 accent-[#ea580c]"
                      checked={selected.has(r.id)}
                      onChange={() => toggle(r.id)}
                    />
                  </td>
                  <td className="px-4 py-3 tabular-nums text-ink-subtle">{i + 1}</td>
                  <td className="px-4 py-3 font-bold text-ink-strong">{r.name}</td>
                  <td className="px-4 py-3">
                    <span className="relative block w-[150px]">
                      <select
                        className={cellSelect}
                        value={r.section ?? ""}
                        aria-label={`Product for ${r.name}`}
                        disabled={pending}
                        onChange={(e) => changeProduct(r, e.target.value)}
                      >
                        <option value="">None</option>
                        {ALLOCATION_CATEGORIES.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.short}
                          </option>
                        ))}
                      </select>
                      <ChevronDown
                        size={13}
                        className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-ink-subtle"
                      />
                    </span>
                  </td>
                  {/* The day name, never a day number, and changeable in place. */}
                  <td className="px-4 py-3">
                    <span className="relative block w-[150px]">
                      <select
                        className={cellSelect}
                        value={r.day ?? ""}
                        aria-label={`Day for ${r.name}`}
                        disabled={pending}
                        onChange={(e) => changeDay(r, e.target.value)}
                      >
                        <option value="">None</option>
                        {HH_DAYS.map((d) => (
                          <option key={d.code} value={d.code}>
                            {d.full}
                          </option>
                        ))}
                      </select>
                      <ChevronDown
                        size={13}
                        className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-ink-subtle"
                      />
                    </span>
                  </td>
                  <td className="px-4 py-3 tabular-nums text-ink-soft">{formatDMonY(r.createdAt.slice(0, 10))}</td>
                  <td className="px-4 py-3">
                    {canDelete ? (
                      <button
                        type="button"
                        aria-label={`Delete ${r.name}`}
                        disabled={pending}
                        onClick={() => setConfirming(r)}
                        className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] font-bold transition-colors hover:bg-black/5 disabled:opacity-40"
                        style={{ color: RED, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${RED} 35%, transparent)` }}
                      >
                        <Trash2 size={13} /> Delete
                      </button>
                    ) : (
                      <span className="text-[12.5px] text-ink-subtle">—</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <p className="mt-3 text-[12.5px] font-semibold text-ink-subtle">{PERMISSION_NOTICE}</p>

      {confirming && (
        <ConfirmDelete
          name={confirming.name}
          pending={pending}
          onCancel={() => setConfirming(null)}
          onConfirm={confirmDelete}
        />
      )}
    </section>
  );
}

/** Nothing is deleted until "Yes, Delete" is pressed. */
function ConfirmDelete({
  name,
  pending,
  onCancel,
  onConfirm,
}: {
  name: string;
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
            <h2 className="text-[16px] font-extrabold text-ink-strong">Delete participant</h2>
            <p className="mt-1.5 text-[13.5px] text-ink-soft">{DELETE_CONFIRM}</p>
            <p className="mt-1.5 text-[13px] font-bold text-ink-strong">{name}</p>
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
