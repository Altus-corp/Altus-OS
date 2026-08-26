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
      // WORST FIRST: lowest on-time rate, then the heaviest overdue burden as
      // the tie-break. Rate leads because it is the rate this card is about;
      // burden breaks ties because between two people at 40%, the one carrying
      // twelve late tasks is the more urgent conversation.
      .sort((a, b) => a.rate - b.rate || b.late - a.late)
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
      subtitle: "Lowest on-time delivery among people with late work",
      meta: localQuery.trim() ? [{ label: "Search", value: localQuery.trim() }] : [],
      summary: `${ranked.length} ${ranked.length === 1 ? "person" : "people"}`,
      columns: [
        { label: "Rank", weight: 0.6, align: "right" },
        { label: "Member", weight: 3, align: "left" },
        { label: "Department", weight: 2, align: "left" },
        { label: "Overdue", weight: 1, align: "right", tone: "count" },
        { label: "On-time rate", weight: 1.2, align: "right" },
        { label: "Avg delay", weight: 1.2, align: "right" },
      ],
      rows: ranked.map((p, i) => [
        `#${i + 1}`,
        p.employeeName,
        p.department ?? "—",
        String(p.late),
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
        subtitle="Lowest on-time delivery among people carrying late work — worst first."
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
            <ul className="flex flex-col">
              {ranked.map((p, i) => (
                <li
                  key={p.employeeId}
                  className="flex items-center gap-3 border-b border-slate-100 py-2.5 last:border-b-0"
                >
                  {/* Rank reads 1..n within THIS list and is deliberately not a
                      global position: "worst on the board" is the claim, and a
                      global rank would imply a league table nobody maintains. */}
                  <span className="w-6 shrink-0 text-right text-[13px] font-black tabular-nums text-rose-600">
                    {i + 1}
                  </span>
                  <Avatar name={p.employeeName} avatarUrl={avatarById[p.employeeId] ?? null} size={32} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-bold text-slate-900">
                      {p.employeeName}
                    </span>
                    <span className="block truncate text-[11.5px] font-medium text-slate-500">
                      {p.department ?? "No department"}
                    </span>
                  </span>

                  <span className="shrink-0 text-right">
                    <span className="block text-[14px] font-black tabular-nums text-red-600">
                      {p.late}
                    </span>
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Overdue
                    </span>
                  </span>

                  <span
                    className={`ml-3 shrink-0 rounded-full px-2.5 py-1 text-[12px] font-black tabular-nums ${ratePill(p.rate)}`}
                    title={`${p.onTime} of ${p.done} dated completions landed on time`}
                  >
                    {p.rate}%
                  </span>

                  <span className="ml-3 w-20 shrink-0 text-right">
                    <span className="block text-[13px] font-bold tabular-nums text-slate-700">
                      {p.avgDaysLate != null ? `+${p.avgDaysLate}d` : "—"}
                    </span>
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Avg delay
                    </span>
                  </span>

                  {/* A LINK, not a drawer. Top Performers opens a drawer because
                      its drill-down is a bespoke completions list; the overdue
                      breakdown already exists as a filtered /tasks view, and
                      building a second one here would be a second thing to keep
                      correct. `view=doer` because this is work they were
                      ASSIGNED, not work they raised. */}
                  <Link
                    href={`/tasks?emp=${p.employeeId}&view=doer` as Route}
                    className="ml-3 inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] font-bold text-slate-700 transition-colors hover:border-rose-300 hover:text-rose-700"
                  >
                    View tasks
                    <ArrowRight size={13} strokeWidth={2.6} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CollapsibleBody>
      </div>
    </section>
  );
}
