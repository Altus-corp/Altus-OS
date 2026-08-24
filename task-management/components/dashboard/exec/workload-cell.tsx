"use client";

import * as React from "react";
import Link from "next/link";
import type { Route } from "next";
import * as Tooltip from "@radix-ui/react-tooltip";
import { ChevronsUpDown, ChevronUp, ChevronDown } from "lucide-react";
import {
  WORKLOAD_FAMILIES,
  WORKLOAD_RELATIONS,
  type SortDir,
  type WorkloadFamily,
  type WorkloadRelation,
} from "@/lib/dashboard/creator-workload-contract";

/**
 * ONE NUMBER CELL, shared by both delegation sections.
 *
 * "Who is delegating, and how much" and "Who is creating how much work" sit
 * directly above one another and count the same things. Two implementations of
 * the cell would be two attainment palettes, two tooltip sentences and two href
 * builders — and the first one edited alone would have the same figure reading
 * differently in the two sections on one screen.
 */

/* ── Attainment palette ────────────────────────────────────────────────────
   red under 50% · amber 50-99% · emerald at or above target.

   NOTE, because it differs from the older dashboard convention: the rest of
   this dashboard uses green >=100 / amber >=60 / red below. These two boards
   use 50 as the amber floor, per the delegation spec. Stated here rather than
   left as a silent divergence for whoever next compares the two. */
const GREEN = "var(--color-green-deep)";
const AMBER = "var(--color-amber-deep)";
const RED = "var(--color-altus-red)";

export function attainColor(actual: number, target: number): string {
  const pct = target > 0 ? (actual / target) * 100 : actual > 0 ? 100 : 0;
  if (pct >= 100) return GREEN;
  if (pct >= 50) return AMBER;
  return RED;
}

/* ── Click destinations ────────────────────────────────────────────────────
   Two of the three routes the spec names do not exist, and none of them read
   the param names it gives. Checked against the pages themselves:

     /commitments        does not exist. The daily-commitment surface is
                         /my-day, which reads `emp` (app/(app)/my-day/page.tsx).
     /goals              exists but is the module HUB, with no filters at all.
                         The weekly board is /goals/weekly, which reads `emp`
                         (app/(app)/goals/weekly/page.tsx).
     ?creator= / ?user=  neither is in the filter schema. /tasks selects a
                         person with `emp` and picks which SIDE of the task they
                         sit on with `view=doer|initiator` (lib/filters.ts) — so
                         `emp=<id>&view=initiator` is literally "tasks this
                         person created", which is what these cells count.

   So every link carries BOTH: the params the route reads today, so the click
   lands genuinely filtered rather than merely annotated, and the spec's own
   names as the stated contract for whoever wires these routes next.

   `user` is deliberately NOT sent. On these boards the cell names ONE person —
   its creator — and a category cell aggregates many recipients, so there is no
   single `user` to name. Sending the creator's id under a param that means
   "recipient" would be a wrong answer rather than a missing one. */
const FAMILY_ROUTE: Record<WorkloadFamily, string> = {
  goals: "/goals/weekly",
  tasks: "/tasks",
  commitments: "/my-day",
};

export function workloadHref(
  creatorId: string,
  family: WorkloadFamily,
  relation: WorkloadRelation | "total" | "delegated",
): Route {
  const sp = new URLSearchParams({ emp: creatorId, creator: creatorId, relation });
  if (family === "goals") {
    sp.set("view", "weekly");
  } else if (family === "tasks") {
    // The filter that actually bites: this person as the INITIATOR, not the
    // doer. Without it the link lands on their assigned work — the opposite of
    // the number that was clicked.
    sp.set("view", "initiator");
  } else {
    sp.set("view", "daily");
  }
  return `${FAMILY_ROUTE[family]}?${sp.toString()}` as Route;
}

/* ── Header typography ─────────────────────────────────────────────────────
   Two tiers, defined once so both boards' headers are the same size and weight
   as each other rather than each drifting to its own.

   NO `dark:` VARIANTS, and this is the one instruction from the brief I have
   not followed literally. Tailwind's `dark:` in this project compiles to
   `@media (prefers-color-scheme: dark)` — verified in the built CSS, and no
   dark variant is configured in globals.css. These tables are hardcoded light
   (white rows, #f9fafb header band), so `dark:text-slate-100` would paint
   near-white header text onto a white header for every reader whose OS is in
   dark mode: the exact opposite of the high contrast this brief asks for, and
   visible to nobody testing on a light OS. section-chrome.tsx, section-nav.tsx
   and top-performers.tsx all carry the same note. If a real dark theme lands,
   these two constants are where the variants belong. */

/** Manager / Initiator, Employee, the three family spanners, Grand Total. */
export const HEAD_MAIN =
  "px-4 py-3.5 text-sm font-extrabold uppercase tracking-wide text-slate-800";

/** Member, Self Created, Delegated Out, Total Goals / Tasks / Commitments. */
export const HEAD_SUB =
  "px-3 py-2.5 text-xs font-bold uppercase tracking-wider text-slate-700 bg-slate-100/70";

/* ── Sorting ──────────────────────────────────────────────────────────────── */

/** `direction: null` means "no sort applied" — the rows keep the order the
 *  server sent them in. */
export interface SortConfig<K extends string> {
  key: K;
  direction: SortDir | null;
}

/**
 * The toggle every sortable header shares: a new column starts ascending, and
 * clicking the column that is already ascending flips it to descending.
 */
export function nextSortConfig<K extends string>(
  current: SortConfig<K>,
  key: K,
): SortConfig<K> {
  const direction: SortDir =
    current.key === key && current.direction === "asc" ? "desc" : "asc";
  return { key, direction };
}

/**
 * Both directions are always drawn — dimmed until this column is the sorted
 * one. An indicator that appears only on the active column gives no hint that
 * the others sort at all, which is how a sortable table reads as a static one.
 */
export function SortArrows({
  active,
  direction,
}: {
  active: boolean;
  direction: SortDir | null;
}) {
  if (!active || !direction) {
    return (
      <ChevronsUpDown
        className="h-3.5 w-3.5 shrink-0 text-slate-400 transition-colors group-hover:text-slate-600"
        strokeWidth={2.6}
        aria-hidden
      />
    );
  }
  return direction === "asc" ? (
    <ChevronUp className="h-3.5 w-3.5 shrink-0 text-red-600" strokeWidth={3} aria-hidden />
  ) : (
    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-red-600" strokeWidth={3} aria-hidden />
  );
}

/**
 * A sortable header cell. `className` carries the caller's own tier, borders
 * and alignment, so the two tables can differ in chrome without differing in
 * behaviour.
 */
export function SortHead<K extends string>({
  label,
  sortKey,
  sortConfig,
  onSort,
  className,
  title,
  colSpan,
  rowSpan,
  align = "center",
}: {
  label: React.ReactNode;
  sortKey: K;
  sortConfig: SortConfig<K>;
  onSort: (k: K) => void;
  className: string;
  title?: string;
  colSpan?: number;
  rowSpan?: number;
  align?: "left" | "center";
}) {
  const active = sortConfig.key === sortKey && sortConfig.direction !== null;
  return (
    <th className={className} colSpan={colSpan} rowSpan={rowSpan} title={title}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        aria-label={`Sort by ${typeof label === "string" ? label : sortKey}`}
        // `group` is what lets the dim arrows brighten with the label rather
        // than only when the pointer is on the arrow itself — a 14px target.
        className={`group flex w-full cursor-pointer select-none items-center gap-1.5 whitespace-nowrap rounded transition-colors hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-altus-red)] ${
          align === "left" ? "justify-start" : "justify-center"
        } ${active ? "text-red-600" : ""}`}
      >
        {label}
        <SortArrows active={active} direction={sortConfig.direction} />
      </button>
    </th>
  );
}

/* ── The number ───────────────────────────────────────────────────────────── */

/**
 * A count, its optional target, its tooltip and its link, in one place so no
 * cell can end up with three of the four.
 *
 * A zero renders INERT rather than as a dead link. Offering a click that lands
 * on an empty list teaches the reader nothing and costs them their place.
 */
export function WorkloadCountCell({
  value,
  target,
  creatorId,
  creatorName,
  family,
  relation,
  hero = false,
  /** Overrides the generated sentence — used where the caller knows more about
   *  the cell than its coordinates do (a manager's whole line, say). */
  sentence: sentenceOverride,
}: {
  value: number;
  /** Null for every category that carries no quota. */
  target: number | null;
  creatorId: string;
  creatorName: string;
  family: WorkloadFamily;
  relation: WorkloadRelation | "total" | "delegated";
  hero?: boolean;
  sentence?: string;
}) {
  const meta = WORKLOAD_FAMILIES.find((f) => f.key === family)!;
  const rel =
    relation === "total" || relation === "delegated"
      ? null
      : WORKLOAD_RELATIONS.find((r) => r.key === relation)!;

  const targetClause = target != null ? ` out of a target of ${target}` : "";
  const sentence =
    sentenceOverride ??
    (rel
      ? `${creatorName} created ${value} ${meta.noun}${targetClause} for ${rel.phrase} in this window.`
      : relation === "delegated"
        ? `${creatorName} delegated out ${value} ${meta.noun}${targetClause} to other people in this window.`
        : `${creatorName} created ${value} ${meta.noun} in total in this window.`);

  const body = (
    <span className="inline-flex items-baseline gap-0.5 whitespace-nowrap leading-none">
      <span
        className="tabular-nums"
        style={{
          fontFamily: "var(--font-display), system-ui, sans-serif",
          fontWeight: hero ? 900 : 700,
          fontSize: hero ? 16 : 13.5,
          color:
            target != null
              ? attainColor(value, target)
              : hero
                ? "var(--color-ink-strong)"
                : value === 0
                  ? "var(--color-ink-subtle)"
                  : "var(--color-ink)",
        }}
      >
        {value}
      </span>
      {target != null && (
        <span
          className="text-[10.5px] font-bold tabular-nums"
          style={{ color: attainColor(value, target) }}
        >
          /{target}
        </span>
      )}
    </span>
  );

  return (
    <Tooltip.Root delayDuration={200}>
      <Tooltip.Trigger asChild>
        {value === 0 ? (
          <span className="inline-flex cursor-default">{body}</span>
        ) : (
          <Link
            href={workloadHref(creatorId, family, relation)}
            className="inline-flex rounded outline-none transition-opacity hover:opacity-70 focus-visible:ring-2 focus-visible:ring-[var(--color-altus-red)]"
          >
            {body}
          </Link>
        )}
      </Tooltip.Trigger>
      <Tooltip.Portal>
        {/* Portalled: both tables are `overflow-auto` scroll boxes, which would
            clip an in-flow tooltip on every edge that matters. */}
        <Tooltip.Content
          side="top"
          sideOffset={6}
          collisionPadding={8}
          className="z-50 max-w-[280px] rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11.5px] font-semibold leading-snug text-white shadow-xl"
        >
          {sentence}
          {value > 0 && <span className="block text-[10.5px] text-white/60">Click to open</span>}
          <Tooltip.Arrow className="fill-slate-900" />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
