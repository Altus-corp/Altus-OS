"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import {
  Search,
  User,
  GraduationCap,
  UserPlus,
  Package,
  ArrowDownUp,
  ArrowUp,
  ArrowDown,
  Trash2,
  MoreVertical,
  Pencil,
  PauseCircle,
  SlidersHorizontal,
  ChevronDown,
  PlayCircle,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  X,
} from "lucide-react";
import { ALLOCATION_CATEGORIES, HH_CALL_TYPES } from "@/db/enums";
import { NoteCell } from "@/components/people-allocation/note-cell";
import { deleteParticipant, restoreParticipant, setEntryHold } from "@/app/(app)/people-allocation/actions";
import type { DeletedParticipant } from "@/app/(app)/people-allocation/actions";
import type { Participant } from "@/lib/queries/people-allocation";
import { AddPersonDialog, type EditTarget } from "@/components/people-allocation/add-person-dialog";

/**
 * DROPDOWN MASTER — the module's people in one master list.
 *
 * Each row carries the person in the column for their KIND: an employee sits
 * under Employee, an intern under Intern, and the other column shows a dash.
 * The two are NOT paired — nothing in the schema links an employee to an
 * intern — so rather than invent a pairing the table says plainly that there
 * isn't one yet.
 */

const RED = "#e11d48";
const RED_SOFT = "#fee2e2";

/**
 * A call type's label: one of the three shipped types, or — for a one-off added
 * with "+" — the text as it was typed, which is already its label.
 */
const callLabel = (code: string) => HH_CALL_TYPES.find((c) => c.code === code)?.label ?? code;

/** "Nandini Maurya" → first "Nandini", last "Maurya" — the same split the
 *  form uses, so an edit reopens on exactly what was saved. */
function splitName(full: string) {
  const parts = (full ?? "").trim().split(/\s+/).filter(Boolean);
  return { first: parts[0] ?? "", last: parts.slice(1).join(" ") };
}

/** The product's short name — "PS", not "PS Participants", to fit the column. */
const productLabel = (code: string) =>
  ALLOCATION_CATEGORIES.find((c) => c.code === code)?.short ?? code;

type SortKey = "name" | "product" | "callType" | "batchNo";
type Direction = "asc" | "desc";

const PAGE_SIZE = 5;
const UNDO_SECONDS = 10;

/** Just the name — no avatar chip — or a dash when the column is empty. */
function PersonCell({ name }: { name: string | null }) {
  if (!name) return <span className="text-ink-subtle">—</span>;
  return <span className="truncate font-semibold text-ink-strong">{name}</span>;
}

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
      aria-label={`Sort by ${label}`}
      className="rounded p-0.5 transition-colors hover:bg-black/5"
      style={{ color: active ? RED : "var(--color-ink-subtle)" }}
    >
      <Icon size={13} strokeWidth={2.5} />
    </button>
  );
}

export function DropdownMasterTable({
  rows,
  canEdit,
  canDelete,
}: {
  rows: Participant[];
  canEdit: boolean;
  canDelete: boolean;
}) {
  const [query, setQuery] = React.useState("");
  const [sort, setSort] = React.useState<{ key: SortKey; direction: Direction }>({
    key: "name",
    direction: "asc",
  });
  /**
   * Which roster the list is showing. The two are NEVER shown together: an
   * employee row and an intern row have nothing to say to each other side by
   * side, and half of every row was a dash when they were two columns.
   */
  const [tab, setTab] = React.useState<"employee" | "intern">("employee");
  const [page, setPage] = React.useState(1);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [pending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const [undo, setUndo] = React.useState<{ items: DeletedParticipant[]; left: number } | null>(null);
  /** Which Add dialog is open — employee, intern, or none. */
  const [adding, setAdding] = React.useState<"employee" | "intern" | null>(null);
  /** The open row menu: which row, and where its button sits. */
  const [menu, setMenu] = React.useState<{ row: Participant; x: number; y: number } | null>(null);
  /** The row being edited, if any. */
  const [editing, setEditing] = React.useState<{ target: EditTarget; kind: string } | null>(null);
  /**
   * Hold flipped locally, before the server answers.
   *
   * The write itself is quick; what took seconds was everything after it —
   * revalidate, refetch every row, re-render. The chip has no reason to wait
   * for that, so it changes at once and the override is dropped as soon as the
   * refreshed rows agree with it (or on failure, when it is rolled back).
   */
  const [holdOverride, setHoldOverride] = React.useState<Record<string, boolean>>({});
  /**
   * The Status filter. "active" and "hold" are the two the button offers; it
   * opens on ACTIVE, which is the working list — on-hold rows are set aside on
   * purpose and are the exception you go looking for.
   */
  const [status, setStatus] = React.useState<"active" | "hold">("active");
  const [statusOpen, setStatusOpen] = React.useState(false);

  /** What a row's hold state IS right now, optimistic value included. */
  const isOnHold = (r: Participant) => holdOverride[r.id] ?? r.onHold;

  // Server caught up: stop overriding rows it now agrees with.
  React.useEffect(() => {
    setHoldOverride((o) => {
      const next: Record<string, boolean> = {};
      for (const [id, v] of Object.entries(o)) {
        const row = rows.find((r) => r.id === id);
        if (row && row.onHold !== v) next[id] = v;
      }
      return Object.keys(next).length === Object.keys(o).length ? o : next;
    });
  }, [rows]);
  /**
   * The open "+N" popover: which row, what it lists, and where its chip sits.
   * Anchored to the chip rather than rendered in the row, so a long list cannot
   * stretch the row or push the other columns sideways.
   */
  const [openTypes, setOpenTypes] = React.useState<{
    id: string;
    items: string[];
    x: number;
    y: number;
  } | null>(null);

  const filtered = React.useMemo(() => {
    const mine = rows.filter(
      (r) =>
        (tab === "intern" ? r.ownerKind === "intern" : r.ownerKind !== "intern") &&
        (status === "hold" ? isOnHold(r) : !isOnHold(r)),
    );
    const q = query.trim().toLowerCase();
    if (!q) return mine;
    return mine.filter((r) =>
      [
        r.name,
        r.section ? productLabel(r.section) : "",
        ...r.callTypes.map(callLabel),
        callLabel(r.callType ?? ""),
        r.batchNo ?? "",
      ].some((v) =>
        v.toLowerCase().includes(q),
      ),
    );
  }, [rows, query, tab, status, holdOverride]);

  const sorted = React.useMemo(() => {
    const dir = sort.direction === "asc" ? 1 : -1;
    // A blank sorts last in BOTH directions — an empty column is not a value,
    // and flipping the arrow should not parade the blanks to the top.
    const blanksLast = (a: string | null, b: string | null) =>
      !a && !b ? 0 : !a ? 1 : !b ? -1 : 0;
    return [...filtered].sort((a, b) => {
      const pick = (r: Participant) =>
        sort.key === "name"
          ? r.name
          : sort.key === "product"
              ? (r.section ? productLabel(r.section) : null)
              : sort.key === "callType"
              ? (r.callType ? callLabel(r.callType) : null)
              : (r.batchNo ?? null);
      const va = pick(a);
      const vb = pick(b);
      const blank = blanksLast(va, vb);
      if (blank !== 0) return blank;
      return (va ?? "").localeCompare(vb ?? "", undefined, { numeric: true }) * dir;
    });
  }, [filtered, sort]);

  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const start = (current - 1) * PAGE_SIZE;
  const shown = sorted.slice(start, start + PAGE_SIZE);
  const allSelected = shown.length > 0 && shown.every((r) => selected.has(r.id));

  function toggleSort(key: SortKey) {
    setSort((s) => (s.key === key ? { key, direction: s.direction === "asc" ? "desc" : "asc" } : { key, direction: "asc" }));
  }

  // The undo window, counted down a second at a time.
  React.useEffect(() => {
    if (!undo) return;
    if (undo.left <= 0) {
      setUndo(null);
      return;
    }
    const t = setTimeout(() => setUndo((u) => (u ? { ...u, left: u.left - 1 } : null)), 1000);
    return () => clearTimeout(t);
  }, [undo]);

  function remove(row: Participant) {
    setError(null);
    startTransition(async () => {
      const res = await deleteParticipant(row.id);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      // Result<T> spreads its payload — `res.deleted`, not `res.data.deleted`.
      if (res.deleted) setUndo({ items: [res.deleted], left: UNDO_SECONDS });
      setSelected((s) => {
        const next = new Set(s);
        next.delete(row.id);
        return next;
      });
    });
  }

  function toggleHold(row: Participant) {
    const next = !isOnHold(row);
    setError(null);
    setMenu(null);
    // Flip it NOW; the server is told immediately after.
    setHoldOverride((o) => ({ ...o, [row.id]: next }));
    startTransition(async () => {
      const res = await setEntryHold(row.id, next);
      if (res.ok) return;
      // Roll back to what is actually stored, and say why.
      setHoldOverride((o) => {
        const { [row.id]: _dropped, ...rest } = o;
        return rest;
      });
      setError(res.error);
    });
  }

  function openEdit(row: Participant) {
    const { first, last } = splitName(row.name);
    setMenu(null);
    setEditing({
      kind: row.ownerKind,
      target: {
        id: row.id,
        first,
        last,
        product: row.section ?? "",
        batch: row.batchNo ?? "",
        callTypes: row.callTypes.length > 0 ? row.callTypes : row.callType ? [row.callType] : [],
        keyNote: row.keyNote ?? "",
      },
    });
  }

  function undoDelete() {
    if (!undo) return;
    const items = undo.items;
    setUndo(null);
    startTransition(async () => {
      // Sequential: each restore reinserts a row and its calls, and the order
      // they went is the order they come back.
      const failures: string[] = [];
      for (const item of items) {
        const res = await restoreParticipant(item);
        if (!res.ok) failures.push(res.error);
      }
      if (failures.length) setError(failures[0]!);
    });
  }

  /** Delete everything ticked, in one go, with ONE undo covering all of them. */
  function removeSelected() {
    const targets = sorted.filter((r) => selected.has(r.id));
    if (targets.length === 0) return;
    setError(null);
    startTransition(async () => {
      const removed: DeletedParticipant[] = [];
      const failures: string[] = [];
      for (const row of targets) {
        const res = await deleteParticipant(row.id);
        if (!res.ok) {
          failures.push(`${row.name}: ${res.error}`);
          continue;
        }
        if (res.deleted) removed.push(res.deleted);
      }
      setSelected(new Set());
      if (removed.length) setUndo({ items: removed, left: UNDO_SECONDS });
      // Partial failures are named — the rest went, and silence would hide it.
      if (failures.length) setError(failures.join("; "));
    });
  }

  const th =
    "sticky top-0 z-10 whitespace-nowrap px-4 py-3 text-left text-[11.5px] font-bold text-ink-strong";

  return (
    <section
      className="rounded-[22px] bg-surface-card p-5"
      style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
      aria-label="DropDown Master"
    >
      {/* Search left, the two Add buttons right. */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        {/* Search and the roster toggle travel together on the LEFT; the Add
            buttons stay on the right. Without this group, justify-between
            spaced all three apart and left the toggle stranded mid-row. */}
        <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative w-[200px] max-sm:w-full">
          <Search
            size={15}
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-subtle"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Search participants..."
            aria-label="Search participants"
            className="w-full rounded-xl border border-hairline-strong bg-surface-card py-2.5 pl-9 pr-3 text-[13.5px] text-ink-strong outline-none transition placeholder:text-ink-subtle focus:border-transparent focus:ring-2"
            style={{ ["--tw-ring-color" as string]: `${RED}55` }}
          />
        </div>

        {/* Employee | Intern — one roster at a time. Sits beside the search
            because it narrows the same list the search does. */}
        <div
          className="inline-flex items-center gap-1 rounded-xl p-1"
          role="group"
          aria-label="Roster"
          style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline-strong)" }}
        >
          {(
            [
              { code: "employee" as const, label: "Employee", Icon: User },
              { code: "intern" as const, label: "Intern", Icon: GraduationCap },
            ]
          ).map(({ code, label, Icon }) => {
            const on = tab === code;
            return (
              <button
                key={code}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  setTab(code);
                  // Page 3 of the employees is not page 3 of the interns.
                  setPage(1);
                  setSelected(new Set());
                }}
                className="inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-[13px] font-bold transition-colors"
                style={
                  on
                    ? {
                        color: RED,
                        background: `color-mix(in srgb, ${RED} 8%, transparent)`,
                        boxShadow: `inset 0 0 0 1.5px ${RED}`,
                      }
                    : { color: "var(--color-ink-soft)" }
                }
              >
                <Icon size={15} />
                {label}
              </button>
            );
          })}
        </div>

        </div>

        <div className="flex flex-wrap items-center gap-2.5">
        {/* Status — a button that opens the two it chooses between. */}
        <div className="relative">
          <button
            type="button"
            aria-haspopup="true"
            aria-expanded={statusOpen}
            onClick={() => setStatusOpen((v) => !v)}
            className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-[13px] font-bold transition-colors hover:bg-black/[0.03]"
            style={{
              color: status === "hold" ? RED : "var(--color-ink-soft)",
              boxShadow:
                status === "hold"
                  ? `inset 0 0 0 1.5px ${RED}`
                  : "inset 0 0 0 1px var(--color-hairline-strong)",
            }}
          >
            <SlidersHorizontal size={15} />
            Status: {status === "hold" ? "On Hold" : "Active"}
            <ChevronDown size={14} />
          </button>

          {statusOpen && (
            <>
              {/* Click anywhere to dismiss, without also hitting what is under it. */}
              <div className="fixed inset-0 z-[60]" onMouseDown={() => setStatusOpen(false)} />
              <div
                role="group"
                aria-label="Status"
                className="absolute left-0 top-[calc(100%+6px)] z-[61] flex items-center gap-1 rounded-xl bg-surface-card p-1"
                style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 18px 40px -16px rgba(15,23,42,0.4)" }}
              >
                {(
                  [
                    { code: "active" as const, label: "Active" },
                    { code: "hold" as const, label: "On Hold" },
                  ]
                ).map(({ code, label }) => {
                  const on = status === code;
                  return (
                    <button
                      key={code}
                      type="button"
                      aria-pressed={on}
                      onClick={() => {
                        setStatus(code);
                        setStatusOpen(false);
                        // The two lists have different lengths and different pages.
                        setPage(1);
                        setSelected(new Set());
                      }}
                      className="whitespace-nowrap rounded-lg px-3.5 py-2 text-[13px] font-bold transition-colors"
                      style={
                        on
                          ? {
                              color: RED,
                              background: `color-mix(in srgb, ${RED} 8%, transparent)`,
                              boxShadow: `inset 0 0 0 1.5px ${RED}`,
                            }
                          : { color: "var(--color-ink-soft)" }
                      }
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>

          {selected.size > 0 && (
            <button
              type="button"
              disabled={pending || !canDelete}
              onClick={removeSelected}
              aria-label={`Delete ${selected.size} selected`}
              className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-[13px] font-bold text-white transition-opacity disabled:opacity-40"
              style={{ background: RED }}
            >
              <Trash2 size={15} />
              Delete {selected.size}
            </button>
          )}
          <AddButton
            Icon={UserPlus}
            label="Add Employee"
            disabled={!canEdit}
            onClick={() => setAdding("employee")}
          />
          <AddButton
            Icon={Package}
            label="Add Intern"
            disabled={!canEdit}
            onClick={() => setAdding("intern")}
          />
        </div>
      </div>

      {error && (
        <p role="alert" className="mb-3 text-[12.5px] font-semibold" style={{ color: RED }}>
          {error}
        </p>
      )}

      <div className="overflow-x-auto rounded-xl" style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}>
        <table className="w-full border-collapse text-[13.5px]">
          <thead>
            <tr style={{ background: `color-mix(in srgb, ${RED} 6%, var(--color-surface-card))` }}>
              <th className={`${th} w-[52px]`}>
                <input
                  type="checkbox"
                  aria-label="Select all on this page"
                  className="h-4 w-4"
                  style={{ accentColor: RED }}
                  checked={allSelected}
                  onChange={(e) =>
                    setSelected(e.target.checked ? new Set(shown.map((r) => r.id)) : new Set())
                  }
                />
              </th>
              <th className={th}>
                <span className="inline-flex items-center gap-1.5">
                  {tab === "intern" ? "Intern" : "Employee"}
                  <SortControl
                    label={tab === "intern" ? "Intern" : "Employee"}
                    active={sort.key === "name"}
                    direction={sort.direction}
                    onToggle={() => toggleSort("name")}
                  />
                </span>
              </th>
              <th className={th}>
                <span className="inline-flex items-center gap-1.5">
                  Product Master
                  <SortControl
                    label="Product Master"
                    active={sort.key === "product"}
                    direction={sort.direction}
                    onToggle={() => toggleSort("product")}
                  />
                </span>
              </th>
              <th className={th}>
                <span className="inline-flex items-center gap-1.5">
                  Call Type
                  <SortControl
                    label="Call Type"
                    active={sort.key === "callType"}
                    direction={sort.direction}
                    onToggle={() => toggleSort("callType")}
                  />
                </span>
              </th>
              <th className={th}>
                <span className="inline-flex items-center gap-1.5">
                  Batch No.
                  <SortControl
                    label="Batch No."
                    active={sort.key === "batchNo"}
                    direction={sort.direction}
                    onToggle={() => toggleSort("batchNo")}
                  />
                </span>
              </th>
              <th className={th}>Action</th>
            </tr>
          </thead>

          <tbody>
            {shown.length === 0 ? (
              <tr className="border-t border-hairline">
                <td colSpan={6} className="px-4 py-12 text-center text-[13px] text-ink-subtle">
                  {query.trim()
                    ? "Nothing matches that search."
                    : status === "hold"
                      ? `No ${tab === "intern" ? "interns" : "employees"} on hold.`
                      : `No active ${tab === "intern" ? "interns" : "employees"} yet.`}
                </td>
              </tr>
            ) : (
              shown.map((r) => {
                return (
                  <tr key={r.id} className="border-t border-hairline transition-colors hover:bg-black/[0.02]">
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${r.name}`}
                        className="h-4 w-4"
                        style={{ accentColor: RED }}
                        checked={selected.has(r.id)}
                        onChange={(e) =>
                          setSelected((s) => {
                            const next = new Set(s);
                            if (e.target.checked) next.add(r.id);
                            else next.delete(r.id);
                            return next;
                          })
                        }
                      />
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-2">
                        <PersonCell name={r.name} />
                        {isOnHold(r) && (
                          <span
                            className="rounded-lg px-1.5 py-0.5 text-[10.5px] font-bold uppercase tracking-[0.06em]"
                            style={{ background: "var(--color-hairline)", color: "var(--color-ink-subtle)" }}
                          >
                            On hold
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {r.section ? (
                        <span className="font-medium text-ink-strong">{productLabel(r.section)}</span>
                      ) : (
                        <span className="text-ink-subtle">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {(() => {
                        // `callTypes` is the whole list; `callType` is its first
                        // and is all an older row has.
                        const all = r.callTypes.length > 0 ? r.callTypes : r.callType ? [r.callType] : [];
                        if (all.length === 0) return <span className="text-ink-subtle">—</span>;
                        const [head, ...rest] = all;
                        const open = openTypes?.id === r.id;
                        return (
                          <span className="inline-flex items-center gap-1.5">
                            <span className="font-medium text-ink-strong">{callLabel(head!)}</span>
                            {rest.length > 0 && (
                              <button
                                type="button"
                                aria-expanded={open}
                                aria-label={`Show ${rest.length} more call type${rest.length > 1 ? "s" : ""}`}
                                onClick={(e) => {
                                  if (open) {
                                    setOpenTypes(null);
                                    return;
                                  }
                                  const b = e.currentTarget.getBoundingClientRect();
                                  setOpenTypes({ id: r.id, items: rest, x: b.left, y: b.bottom + 6 });
                                }}
                                className="rounded-lg px-1.5 py-0.5 text-[11.5px] font-extrabold tabular-nums transition-colors"
                                style={{ background: RED_SOFT, color: RED }}
                              >
                                +{rest.length}
                              </button>
                            )}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="px-4 py-3">
                      {r.batchNo ? (
                        <span
                          className="inline-block rounded-lg px-2.5 py-1 text-[12px] font-extrabold tabular-nums"
                          style={{ background: RED_SOFT, color: RED }}
                        >
                          {r.batchNo}
                        </span>
                      ) : (
                        <span className="text-ink-subtle">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Delete ${r.name}`}
                          disabled={pending || !canDelete}
                          onClick={() => remove(r)}
                          className="rounded-lg p-2 transition-colors hover:bg-black/5 disabled:opacity-40"
                          style={{ color: RED }}
                        >
                          <Trash2 size={15} />
                        </button>
                        {/* The row's Key Note, readable. Renders nothing when
                            there is no note, so the icon marks the rows that
                            have one. */}
                        <NoteCell note={r.keyNote} />
                        <button
                          type="button"
                          aria-label={`More actions for ${r.name}`}
                          aria-haspopup="menu"
                          aria-expanded={menu?.row.id === r.id}
                          onClick={(e) => {
                            if (menu?.row.id === r.id) {
                              setMenu(null);
                              return;
                            }
                            const b = e.currentTarget.getBoundingClientRect();
                            setMenu({ row: r, x: b.right - 168, y: b.bottom + 6 });
                          }}
                          className="rounded-lg p-2 text-ink-subtle transition-colors hover:bg-black/5 hover:text-ink-strong"
                        >
                          <MoreVertical size={15} />
                        </button>
                      </span>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Count left, pager right — the count names the slice being shown. */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[12.5px] text-ink-subtle">
          {sorted.length === 0
            ? "No entries"
            : `Showing ${start + 1} to ${Math.min(start + PAGE_SIZE, sorted.length)} of ${sorted.length} entries`}
        </p>

        <nav className="flex items-center gap-1.5" aria-label="Pagination">
          <PagerButton
            ariaLabel="Previous page"
            disabled={current === 1}
            onClick={() => setPage(current - 1)}
          >
            <ChevronLeft size={15} />
          </PagerButton>
          {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
            <button
              key={n}
              type="button"
              aria-label={`Page ${n}`}
              aria-current={n === current ? "page" : undefined}
              onClick={() => setPage(n)}
              className="h-8 min-w-[32px] rounded-lg px-2 text-[12.5px] font-bold transition-colors"
              style={
                n === current
                  ? { color: RED, boxShadow: `inset 0 0 0 1.5px ${RED}` }
                  : { color: "var(--color-ink-soft)", boxShadow: "inset 0 0 0 1px var(--color-hairline-strong)" }
              }
            >
              {n}
            </button>
          ))}
          <PagerButton
            ariaLabel="Next page"
            disabled={current === pageCount}
            onClick={() => setPage(current + 1)}
          >
            <ChevronRight size={15} />
          </PagerButton>
        </nav>
      </div>

      {openTypes && (
        <TypesPopover
          items={openTypes.items.map(callLabel)}
          x={openTypes.x}
          y={openTypes.y}
          onClose={() => setOpenTypes(null)}
        />
      )}

      {menu && (
        <RowMenu
          x={menu.x}
          y={menu.y}
          onHold={isOnHold(menu.row)}
          canEdit={canEdit}
          onEdit={() => openEdit(menu.row)}
          onToggleHold={() => toggleHold(menu.row)}
          onClose={() => setMenu(null)}
        />
      )}

      {editing && (
        <AddPersonDialog
          kind={editing.kind === "intern" ? "intern" : "employee"}
          edit={editing.target}
          onClose={() => setEditing(null)}
        />
      )}

      {undo && (
        <UndoToast
          count={undo.items.length}
          left={undo.left}
          onUndo={undoDelete}
          onDismiss={() => setUndo(null)}
        />
      )}

      {adding && (
        <AddPersonDialog kind={adding} onClose={() => setAdding(null)} />
      )}
    </section>
  );
}

/**
 * The rest of a row's call types, in a small card anchored under its "+N".
 *
 * A transparent full-screen layer sits behind it so the next click anywhere
 * dismisses it — and, because that layer swallows the click, a stray tap cannot
 * also hit a delete button underneath.
 */
function TypesPopover({
  items,
  x,
  y,
  onClose,
}: {
  items: string[];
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
        aria-label="Other call types"
        // Kept on screen: a chip near the right edge would otherwise open a card
        // that runs off it.
        style={{
          position: "fixed",
          left: Math.min(x, (typeof window !== "undefined" ? window.innerWidth : 1200) - 220),
          top: y,
          boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 18px 40px -16px rgba(15,23,42,0.4)",
        }}
        className="w-[200px] rounded-xl bg-surface-card p-1.5"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <p className="px-2 py-1 text-[10.5px] font-bold uppercase tracking-[0.08em] text-ink-subtle">
          Also on this row
        </p>
        <ul>
          {items.map((label) => (
            <li key={label} className="rounded-lg px-2 py-1.5 text-[13px] text-ink-strong">
              {label}
            </li>
          ))}
        </ul>
      </div>
    </div>,
    document.body,
  );
}

/** Edit and On hold, in a card under the row's "..." button. */
function RowMenu({
  x,
  y,
  onHold,
  canEdit,
  onEdit,
  onToggleHold,
  onClose,
}: {
  x: number;
  y: number;
  onHold: boolean;
  canEdit: boolean;
  onEdit: () => void;
  onToggleHold: () => void;
  onClose: () => void;
}) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const item =
    "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-ink-strong transition-colors hover:bg-black/5 disabled:opacity-40";

  return createPortal(
    <div className="fixed inset-0 z-[92]" onMouseDown={onClose}>
      <div
        role="menu"
        aria-label="Row actions"
        onMouseDown={(e) => e.stopPropagation()}
        style={{
          position: "fixed",
          left: Math.max(8, Math.min(x, (typeof window !== "undefined" ? window.innerWidth : 1200) - 176)),
          top: y,
          boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 18px 40px -16px rgba(15,23,42,0.4)",
        }}
        className="w-[168px] rounded-xl bg-surface-card p-1.5"
      >
        <button type="button" role="menuitem" className={item} disabled={!canEdit} onClick={onEdit}>
          <Pencil size={14} /> Edit
        </button>
        <button type="button" role="menuitem" className={item} disabled={!canEdit} onClick={onToggleHold}>
          {onHold ? <PlayCircle size={14} /> : <PauseCircle size={14} />}
          {onHold ? "Take off hold" : "Put on hold"}
        </button>
      </div>
    </div>,
    document.body,
  );
}

function AddButton({
  Icon,
  label,
  disabled,
  onClick,
}: {
  Icon: React.ComponentType<{ size?: number }>;
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-[13px] font-bold transition-colors hover:bg-black/[0.03] disabled:opacity-40"
      style={{ color: RED, boxShadow: `inset 0 0 0 1.5px ${RED}` }}
    >
      <Icon size={15} />
      {label}
    </button>
  );
}

function PagerButton({
  children,
  ariaLabel,
  disabled,
  onClick,
}: {
  children: React.ReactNode;
  ariaLabel: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onClick}
      className="grid h-8 w-8 place-items-center rounded-lg text-ink-soft transition-colors hover:bg-black/5 disabled:opacity-35"
      style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline-strong)" }}
    >
      {children}
    </button>
  );
}

/**
 * The undo offer, for the seconds after a delete. Portalled and fixed so it
 * cannot be clipped by the table, and role="status" rather than alert: this is
 * the outcome of something just done on purpose.
 */
function UndoToast({
  count,
  left,
  onUndo,
  onDismiss,
}: {
  count: number;
  left: number;
  onUndo: () => void;
  onDismiss: () => void;
}) {
  return createPortal(
    <div
      role="status"
      className="fixed bottom-6 left-6 z-[95] w-[300px] overflow-hidden rounded-2xl bg-surface-card"
      style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 24px 50px -20px rgba(15,23,42,0.35)" }}
    >
      <div className="flex items-start gap-3 p-4">
        <CheckCircle2 size={20} className="mt-0.5 shrink-0" style={{ color: "#16a34a" }} />
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-bold text-ink-strong">
            {count === 1 ? "Participant deleted successfully" : `${count} participants deleted`}
          </p>
          <p className="mt-0.5 text-[12px] text-ink-subtle">You can undo this action</p>
        </div>
        <button
          type="button"
          onClick={onUndo}
          className="shrink-0 text-[12.5px] font-bold"
          style={{ color: RED }}
        >
          Undo ({left}s)
        </button>
        <button
          type="button"
          aria-label="Dismiss"
          onClick={onDismiss}
          className="shrink-0 rounded p-1 text-ink-subtle transition-colors hover:bg-black/5"
        >
          <X size={14} />
        </button>
      </div>
      {/* The countdown, shown a second way: a bar draining as the seconds go. */}
      <div className="h-1 w-full" style={{ background: RED_SOFT }}>
        <div
          className="h-full transition-[width] duration-1000 ease-linear"
          style={{ width: `${(left / UNDO_SECONDS) * 100}%`, background: RED }}
        />
      </div>
    </div>,
    document.body,
  );
}
