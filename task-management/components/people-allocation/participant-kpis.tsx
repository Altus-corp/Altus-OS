"use client";

import * as React from "react";
import { ALLOCATION_CATEGORIES, hhDayFull } from "@/db/enums";
import { formatHoursMinutes, formatDMonY } from "@/lib/format";
import { KpiDetail, type DetailRow } from "@/components/people-allocation/allocation-screen";
import type { Participant, HhCall } from "@/lib/queries/people-allocation";

/**
 * ALL PARTICIPANTS — the totals band, and the records behind each total.
 *
 * The numbers are unchanged; the tiles simply answer a click now. Each detail
 * view is built from THE SAME rows that produced the number above it, so a card
 * reading 6 can never open a list of 5 — the count and the list cannot drift
 * because neither is computed twice.
 *
 * KpiDetail is the dashboard's, imported rather than re-written: two drill-down
 * views that look alike but are maintained apart is how they stop looking alike.
 */

const ACCENT = "var(--color-altus-red)";
const ACCENT_DEEP = "var(--color-altus-red-deep)";

/** The product's short name — "PS", not "PS Participants", to fit a line. */
const productLabel = (section: string | null) =>
  section ? (ALLOCATION_CATEGORIES.find((c) => c.code === section)?.short ?? section) : "No product";

/**
 * The engagement window, or the day it sits on, or nothing worth printing.
 *
 * Dates go through formatDMonY — dd-MMM-yyyy, the same format the module's own
 * date fields display, so a date reads identically wherever it appears.
 */
function whenLabel(p: Participant): string {
  if (p.startDate && p.endDate) return `${formatDMonY(p.startDate)} → ${formatDMonY(p.endDate)}`;
  if (p.startDate) return `from ${formatDMonY(p.startDate)}`;
  if (p.endDate) return `until ${formatDMonY(p.endDate)}`;
  if (p.day) return hhDayFull(p.day);
  return "—";
}

/** A participant as one detail line: who, which product, and when. */
const participantRow = (p: Participant): DetailRow => ({
  name: p.name,
  meta: `${productLabel(p.section)}${p.onHold ? " · on hold" : ""}`,
  right: whenLabel(p),
});

export function ParticipantKpis({
  participants,
  calls,
}: {
  participants: Participant[];
  calls: HhCall[];
}) {
  /** Which KPI's detail view is open. Null = none. */
  const [open, setOpen] = React.useState<string | null>(null);

  const interns = participants.filter((p) => p.ownerKind === "intern");
  const employees = participants.filter((p) => p.ownerKind !== "intern");
  const live = participants.filter((p) => !p.onHold);
  const liveIds = new Set(live.map((p) => p.id));

  // On-hold rows take no hours — the same rule the dashboard band applies.
  const liveCalls = calls.filter((c) => liveIds.has(c.entryId));
  const minutes = liveCalls.reduce((sum, c) => sum + (c.durationMin ?? 0), 0);

  /** Entry id → the participant carrying it, so a call can say whose it is. */
  const byId = new Map(participants.map((p) => [p.id, p]));

  const callRow = (c: HhCall): DetailRow => {
    const p = byId.get(c.entryId);
    return {
      name: p?.name ?? "—",
      meta: `${productLabel(p?.section ?? null)} · ${hhDayFull(c.day)}`,
      right: formatHoursMinutes(c.durationMin ?? 0),
    };
  };

  /** Distinct products actually assigned — an unset one is not a product. */
  const usedProducts = [...new Set(participants.map((p) => p.section).filter(Boolean))] as string[];

  const tiles: {
    label: string;
    value: string | number;
    accent?: boolean;
    rows: DetailRow[];
    empty: string;
  }[] = [
    {
      label: "Total Participants",
      value: participants.length,
      rows: participants.map(participantRow),
      empty: "No participants yet.",
    },
    {
      label: "Total Interns",
      value: interns.length,
      rows: interns.map(participantRow),
      empty: "No interns yet.",
    },
    {
      label: "Total Employees",
      value: employees.length,
      rows: employees.map(participantRow),
      empty: "No employees yet.",
    },
    {
      label: "Active Participants",
      value: live.length,
      accent: true,
      rows: live.map(participantRow),
      empty: "Nobody active — every participant is on hold.",
    },
    {
      label: "Total Hours",
      // HH:MM, not a decimal: these are clock times.
      value: formatHoursMinutes(minutes),
      // The calls themselves, since the hours ARE these calls added up.
      rows: liveCalls.map(callRow),
      empty: "No calls logged yet.",
    },
    {
      label: "Total Product",
      value: usedProducts.length,
      // One line per product, carrying how many participants sit on it.
      rows: usedProducts.map((code) => {
        const on = participants.filter((p) => p.section === code);
        return {
          name: ALLOCATION_CATEGORIES.find((c) => c.code === code)?.full ?? code,
          meta: on.map((p) => p.name).join(", "),
          right: `${on.length}`,
        };
      }),
      empty: "No product assigned yet.",
    },
  ];

  return (
    <section
      className="mb-5 grid grid-cols-6 gap-3 max-lg:grid-cols-3 max-md:grid-cols-2"
      aria-label="Participant totals"
    >
      {tiles.map((t) => (
        /* The tile IS the button — same box, same padding, same colours, so the
           band looks exactly as it did and simply answers a click. */
        <button
          key={t.label}
          type="button"
          onClick={() => setOpen(t.label)}
          aria-label={`${t.label}: ${t.value}. Show details`}
          className="rounded-xl bg-surface-card px-4 py-3.5 text-left transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E10600]/50"
          style={
            t.accent
              ? {
                  background: `color-mix(in srgb, ${ACCENT} 8%, transparent)`,
                  boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${ACCENT} 28%, transparent)`,
                }
              : { boxShadow: "inset 0 0 0 1px var(--color-hairline)" }
          }
        >
          <div className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-ink-subtle">{t.label}</div>
          <div
            className="mt-0.5 text-[26px] font-extrabold leading-none tracking-tight"
            style={{ color: t.accent ? ACCENT_DEEP : "var(--color-ink-strong)" }}
          >
            {t.value}
          </div>
        </button>
      ))}

      {/* One detail view per KPI, built from the same rows that were counted. */}
      {tiles
        .filter((t) => t.label === open)
        .map((t) => (
          <KpiDetail
            key={t.label}
            title={t.label}
            count={t.value}
            rows={t.rows}
            empty={t.empty}
            onClose={() => setOpen(null)}
          />
        ))}
    </section>
  );
}
