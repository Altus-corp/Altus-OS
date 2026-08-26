"use client";

import * as React from "react";
import Link from "next/link";
import type { Route } from "next";
import { TrendingDown, ArrowRight } from "lucide-react";
import type { PunctualityPerson } from "@/lib/types";
import { useSectionSearch, matchesSearch } from "@/lib/client/section-search";
import { Avatar } from "@/components/ui/avatar";
import { SectionIcon } from "@/components/dashboard/section-icon";
import { DashboardSectionHeader } from "@/components/dashboard/section-header";
import {
  CollapseToggle,
  CollapsibleBody,
  DASHBOARD_CARD_PADDED,
  SectionSearchBox,
} from "@/components/dashboard/section-chrome";
import { SectionDispatch } from "@/components/dashboard/section-dispatch";
import type { SectionReport } from "@/lib/reports/section-report";

/**
 * BOTTOM PERFORMERS — the mirror of Top Performers, for the people whose
 * delivery is slipping.
 *
 * ── WHY THIS READS FROM PUNCTUALITY, NOT FROM TopPerformer ───────────────
 * The obvious move is to take the Top Performers list and read it upside down.
 * That would be wrong: `TopPerformer` is ordered by COMPLETION COUNT, so its
 * tail is "people who finished the fewest tasks" — which catches anyone on
 * leave, anyone new, and anyone whose work is simply larger per item. None of
 * those is a performance problem.
 *
 * `PunctualityPerson` measures the thing this card claims to: of the dated work
 * a person actually delivered, how much landed late and by how far. Someone who
 * closed four tasks and was late on none does not belong here; someone who
 * closed forty and was late on thirty does.
 *
 * ── WHY VOLUME RANKS THE LIST BUT DOES NOT SELECT IT ─────────────────────
 * Rows are ordered by TOTAL TASKS, so the card answers "who is carrying the
 * most" rather than "whose percentage is worst" — a 100%-late person with two
 * tasks no longer outranks someone drowning in forty.
 *
 * The filter is what keeps that honest. Membership is still earned by having
 * late work at all (`late > 0`), so ordering by volume cannot promote a busy,
 * punctual person onto a card about slippage. Selection is about lateness;
 * ordering is about burden. Drop the filter and this silently becomes Top
 * Performers with a red icon.
 *
 * ── AND WHY IT ONLY LOOKS LIKE "Overdue by Person" ───────────────────────
 * That table is the analytical view: every person, every bucket, sortable,
 * paged. This is a LEADERBOARD — the handful worth a conversation, in the same
 * card shape as its opposite number so the pair reads as one idea.
 */

/** How deep the list runs. Matches Top Performers' own depth. */
const DEPTH = 10;
/** Below this, the on-time rate is rendered as a solid alarm rather than a tint. */
const CRITICAL_RATE = 50;
/** A person with fewer dated completions than this is not judged: two late
 *  tasks out of two is 0%, and ranking that above someone genuinely slipping
 *  would put the wrong name in front of a manager. */
const MIN_SAMPLE = 3;

function ratePill(rate: number): string {
  if (rate < CRITICAL_RATE) return "bg-rose-600 text-white";
  if (rate < 80) return "bg-rose-100 text-rose-700";
  return "bg-amber-100 text-amber-700";
}

export function BottomPerformersSection({
  people,
  avatarById = {},
}: {
  people: PunctualityPerson[];
  avatarById?: Record<string, string | null>;
}) {
  const [open, setOpen] = React.useState(true);

  // Two searches, ANDed — the FilterBar's and this card's own — exactly as Top
  // Performers does it, so the pair behaves identically.
  const sectionQuery = useSectionSearch();
  const [localQuery, setLocalQuery] = React.useState("");

  const ranked = React.useMemo(() => {
    return people
      .filter((p) => p.late > 0 && p.done >= MIN_SAMPLE)
      // HEAVIEST FIRST: ranked by total task volume, with the worst on-time
      // rate breaking ties. The population is still only people carrying late
      // work — without that filter, ordering by volume would put the busiest
      // *punctual* people at the top of a card about slippage. So this reads
      // "of the people slipping, who is carrying the most", which is the
      // workload-burden question rather than the pure-rate one.
      .sort((a, b) => b.done - a.done || a.rate - b.rate)
      .slice(0, DEPTH)
      .filter(
        (p) =>
          (!sectionQuery || matchesSearch(sectionQuery, p.employeeName, p.department ?? "")) &&
          (!localQuery || matchesSearch(localQuery, p.employeeName, p.department ?? "")),
      );
  }, [people, sectionQuery, localQuery]);

  const buildReport = React.useCallback((): SectionReport => {
    return {
      title: "Bottom Performers",
      subtitle: "People carrying late work, heaviest task volume first",
      meta: localQuery.trim() ? [{ label: "Search", value: localQuery.trim() }] : [],
      summary: `${ranked.length} ${ranked.length === 1 ? "person" : "people"}`,
      columns: [
        { label: "Rank", weight: 0.6, align: "right" },
        { label: "Member", weight: 3, align: "left" },
        { label: "Department", weight: 2, align: "left" },
        { label: "Total tasks", weight: 1, align: "right", tone: "count" },
        { label: "On-time rate", weight: 1.2, align: "right" },
        { label: "Avg delay", weight: 1.2, align: "right" },
      ],
      rows: ranked.map((p, i) => [
        `#${i + 1}`,
        p.employeeName,
        p.department ?? "—",
        String(p.done),
        `${p.rate}%`,
        p.avgDaysLate != null ? `+${p.avgDaysLate} days` : "—",
      ]),
    };
  }, [ranked, localQuery]);

  return (
    <section className="relative min-w-0" aria-label="Bottom performers">
      <DashboardSectionHeader
        icon={<SectionIcon icon={TrendingDown} tone="red" />}
        title="Bottom Performers"
        subtitle="People carrying late work, ranked by total task volume — heaviest first."
        actions={
          <>
            <SectionSearchBox
              query={localQuery}
              onQuery={setLocalQuery}
              placeholder="Search member..."
            />
            <SectionDispatch report={buildReport} />
            <CollapseToggle
              expanded={open}
              onToggle={() => setOpen((v) => !v)}
              label="Bottom performers"
            />
          </>
        }
      />

      <div className={`w-full max-w-none ${DASHBOARD_CARD_PADDED}`}>
        <CollapsibleBody expanded={open}>
          {ranked.length === 0 ? (
            <div className="flex flex-col items-center gap-1.5 py-16 text-center">
              <TrendingDown size={22} strokeWidth={2} className="text-gray-400" />
              <p className="text-[14px] font-bold text-ink-soft">
                {localQuery.trim() ? "No member matches that search" : "Nobody is slipping"}
              </p>
              <p className="max-w-[320px] text-[12.5px] font-semibold text-ink-subtle">
                {localQuery.trim()
                  ? "Clear the search to see the full list."
                  : `Every person with at least ${MIN_SAMPLE} dated completions delivered them on time.`}
              </p>
            </div>
          ) : (
            <>
              {/* Column headers. The row below uses the SAME 12-column track,
                  so the two stay aligned by construction rather than by two
                  sets of widths kept in sync by hand. */}
              <div
                className="mb-2 grid grid-cols-12 items-center gap-4 rounded-xl bg-slate-50 px-4 py-3 text-xs font-extrabold uppercase tracking-wider text-slate-900 md:text-sm dark:bg-slate-900 dark:text-slate-100"
                role="row"
              >
                <span className="col-span-1 text-center" role="columnheader">#</span>
                <span className="col-span-4" role="columnheader">Member</span>
                <span className="col-span-2 text-center" role="columnheader">Total Tasks</span>
                <span className="col-span-2 text-center" role="columnheader">On-Time Rate</span>
                <span className="col-span-2 text-center" role="columnheader">Avg Delay</span>
                <span className="col-span-1 text-right" role="columnheader">Action</span>
              </div>

              <ul className="flex flex-col">
                {ranked.map((p, i) => (
                  <li
                    key={p.employeeId}
                    className="grid grid-cols-12 items-center gap-4 border-b border-slate-100 px-4 py-2.5 last:border-b-0"
                  >
                    {/* Rank reads 1..n within THIS list and is deliberately not
                        a global position: "heaviest on the board" is the claim,
                        and a global rank would imply a league table nobody
                        maintains. */}
                    <span className="col-span-1 text-center text-[13px] font-black tabular-nums text-rose-600">
                      {i + 1}
                    </span>

                    <span className="col-span-4 flex min-w-0 items-center gap-3">
                      <Avatar name={p.employeeName} avatarUrl={avatarById[p.employeeId] ?? null} size={32} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-bold text-slate-900">
                          {p.employeeName}
                        </span>
                        <span className="block truncate text-[11.5px] font-medium text-slate-500">
                          {p.department ?? "No department"}
                        </span>
                      </span>
                    </span>

                    {/* `done` = dated tasks this person DELIVERED (on-time +
                        late). It is the only per-person volume this card's data
                        carries — PunctualityPerson has no count of still-open
                        assigned work — so the tooltip states the scope rather
                        than letting "Total Tasks" imply a wider one. */}
                    <span
                      className="col-span-2 text-center text-[14px] font-black tabular-nums text-slate-900"
                      title={`${p.done} dated completions — ${p.late} of them late`}
                    >
                      {p.done}
                    </span>

                    <span className="col-span-2 text-center">
                      <span
                        className={`inline-block rounded-full px-2.5 py-1 text-[12px] font-black tabular-nums ${ratePill(p.rate)}`}
                        title={`${p.onTime} of ${p.done} dated completions landed on time`}
                      >
                        {p.rate}%
                      </span>
                    </span>

                    <span className="col-span-2 text-center text-[13px] font-bold tabular-nums text-slate-700">
                      {p.avgDaysLate != null ? `+${p.avgDaysLate}d` : "—"}
                    </span>

                    {/* A LINK, not a drawer. Top Performers opens a drawer
                        because its drill-down is a bespoke completions list;
                        the overdue breakdown already exists as a filtered
                        /tasks view, and building a second one here would be a
                        second thing to keep correct. `view=doer` because this
                        is work they were ASSIGNED, not work they raised. */}
                    <span className="col-span-1 flex justify-end">
                      <Link
                        href={`/tasks?emp=${p.employeeId}&view=doer` as Route}
                        aria-label={`View tasks for ${p.employeeName}`}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] font-bold text-slate-700 transition-colors hover:border-rose-300 hover:text-rose-700"
                      >
                        View tasks
                        <ArrowRight size={13} strokeWidth={2.6} />
                      </Link>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </CollapsibleBody>
      </div>
    </section>
  );
}
