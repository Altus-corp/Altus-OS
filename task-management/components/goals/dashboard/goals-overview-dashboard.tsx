"use client";

/**
 * GOALS DASHBOARD — the whole cascade on one page, one section per level.
 *
 * The module's other dashboard (components/goals/board/goals-dashboard.tsx) is
 * a TAB on a level board and only ever sees that board's level. This page gives
 * each level its own section — Yearly · Quarterly · Monthly · Weekly · Daily —
 * under a frozen filter band and a pill nav that jumps between them, the same
 * shape as the WMS dashboard.
 *
 * EVERY number is a client-side projection over the payload the page loaded —
 * no fetching here. The health maths is `classify()` from the board's own
 * dashboard-model, so a goal reading "At risk" here reads "At risk" on its
 * level board too; re-deriving bands locally is exactly how two dashboards
 * start disagreeing about the same goal.
 */

import * as React from "react";
import Link from "next/link";
import type { Route } from "next";
import {
  Target,
  Trophy,
  CalendarRange,
  CalendarCheck,
  CalendarDays,
  Gauge,
  AlertTriangle,
} from "lucide-react";
import { PageShell } from "@/components/layout/page-shell";
import { DashboardSectionHeader } from "@/components/dashboard/section-header";
import { SectionIcon, type SectionIconTone } from "@/components/dashboard/section-icon";
import {
  CollapseToggle,
  CollapsibleBody,
  DASHBOARD_CARD_PADDED,
} from "@/components/dashboard/section-chrome";
import { DashboardSectionNav } from "@/components/dashboard/section-nav";
import {
  classify,
  BAND_META,
  BAND_ORDER,
  type DisplayBand,
  type Row,
  DISPLAY,
} from "@/components/goals/board/dashboard-model";
import { periodBounds } from "@/lib/goals/derive";
import { fyLabel, periodKeyLabel, type GoalDTO } from "@/components/goals/cascade/util";
import { GoalsDashboardFilters } from "./goals-dashboard-filters";
import type { GoalsDashboardData, DailyDay } from "@/app/(app)/goals/dashboard/data";

/**
 * The pill bar's sections, in the page's own top-to-bottom order.
 *
 * A bar whose sequence disagrees with the scroll it drives reads as broken even
 * when every link works, so this list and the JSX below have to stay in step.
 * `DashboardSectionNav` drops any id that is not on the page at mount, so a
 * section hidden by a filter never leaves a pill pointing at nothing.
 */
export const GOALS_DASHBOARD_SECTIONS = [
  { id: "goals-overview", label: "Overview" },
  { id: "yearly-goals", label: "Yearly Goals" },
  { id: "quarterly-goals", label: "Quarterly Goals" },
  { id: "monthly-goals", label: "Monthly Goals" },
  { id: "weekly-goals", label: "Weekly Goals" },
  { id: "daily-commitments", label: "Daily Commitments" },
  { id: "needs-attention", label: "Needs Attention" },
] as const;

/* ── The four goal levels. Daily is not here: commitments live in
      `daily_checklist`, carry no pace expectation and get their own section. ── */
const LEVELS = [
  {
    key: "year",
    id: "yearly-goals",
    label: "Yearly Goals",
    href: "/goals/yearly",
    Icon: Trophy,
    tone: "amber" as SectionIconTone,
    color: "#D97706",
    blurb: "The financial year's objectives — everything below cascades from these.",
  },
  {
    key: "quarter",
    id: "quarterly-goals",
    label: "Quarterly Goals",
    href: "/goals/quarterly",
    Icon: Target,
    tone: "red" as SectionIconTone,
    color: "var(--color-altus-red)",
    blurb: "Each quarter's share of the year, and how far through it the work is.",
  },
  {
    key: "month",
    id: "monthly-goals",
    label: "Monthly Goals",
    href: "/goals/monthly",
    Icon: CalendarRange,
    tone: "violet" as SectionIconTone,
    color: "#7C3AED",
    blurb: "The month-by-month breakdown that the weekly plan is drawn from.",
  },
  {
    key: "week",
    id: "weekly-goals",
    label: "Weekly Goals",
    href: "/goals/weekly",
    Icon: CalendarCheck,
    tone: "blue" as SectionIconTone,
    color: "#2563EB",
    blurb: "The committed week — the last level with a target before it becomes a day's work.",
  },
] as const;

const DAILY_COLOR = "#0D9488";
/** How many rows a level section lists before it caps. */
const LIST_MAX = 8;
/** How many rows the attention list shows. */
const ATTENTION_MAX = 15;

export function GoalsOverviewDashboard({
  data,
  nowIso,
}: {
  data: GoalsDashboardData;
  nowIso: string;
}) {
  /* The clock arrives as a string and is rebuilt once. Pace is a function of
     "now", so every band on this page must be measured against the SAME
     instant — the server's — or a goal could sit in one band in the HTML and
     another after hydration. */
  const now = React.useMemo(() => new Date(nowIso), [nowIso]);

  const fyRange = React.useMemo(
    () => ({ from: `${data.fyStartYear}-04-01`, to: `${data.fyStartYear + 1}-03-31` }),
    [data.fyStartYear],
  );

  /* Every goal analysed once, then filtered by the date range.

     THE RANGE TEST IS AN OVERLAP, not containment. A goal belongs to a period,
     not to a day: a yearly goal spans the whole FY, so asking "is it inside
     1–30 June" would exclude every goal above weekly and leave the top three
     sections permanently empty on any narrowed range. Overlap answers the
     question people actually mean — "what was in play during this window". */
  const rows = React.useMemo<Row[]>(() => {
    const all: GoalDTO[] = [...data.goals, ...data.weekCards];
    const childCount = new Map<string, number>();
    for (const g of all) {
      if (!g.parentGoalId) continue;
      childCount.set(g.parentGoalId, (childCount.get(g.parentGoalId) ?? 0) + 1);
    }
    const from = new Date(`${data.range.from}T00:00:00`).getTime();
    // End of the closing day, not its midnight — otherwise a range ending on
    // the day a weekly goal starts would miss it by 24 hours.
    const to = new Date(`${data.range.to}T23:59:59`).getTime();
    const full = data.range.from === fyRange.from && data.range.to === fyRange.to;

    return all
      .filter((g) => {
        if (full) return true;
        const b = periodBounds(g.periodKey);
        return b.start.getTime() <= to && b.end.getTime() >= from;
      })
      .map((g) => classify(g, now, childCount.get(g.id) ?? 0));
  }, [data.goals, data.weekCards, data.range, fyRange, now]);

  const byLevel = React.useMemo(() => {
    const m = new Map<string, Row[]>();
    for (const r of rows) {
      const list = m.get(r.g.period);
      if (list) list.push(r);
      else m.set(r.g.period, [r]);
    }
    return m;
  }, [rows]);

  const totals = React.useMemo(() => summarise(rows), [rows]);
  const daily = React.useMemo(() => summariseDaily(data.daily), [data.daily]);

  /* Worst first: overdue, then spillover, then at-risk, and within a band by
     how far behind pace. This is a to-do list, so the ordering IS the
     recommendation. */
  const needsAttention = React.useMemo(
    () =>
      rows
        .filter((r) => r.band === "overdue" || r.band === "at-risk" || r.band === "spillover")
        .sort(
          (a, b) => BAND_ORDER.indexOf(b.band) - BAND_ORDER.indexOf(a.band) || a.h.delta - b.h.delta,
        ),
    [rows],
  );

  /* Names the scope honestly. "All employees" is the default and has to read
     as one, not as a headcount that looks like a filter someone applied. */
  const scopeLabel =
    data.selectedEmployeeIds.length >= data.roster.length
      ? `All employees (${data.roster.length})`
      : data.selectedEmployeeIds.length > 1
        ? `${data.selectedEmployeeIds.length} people`
        : data.viewedName;

  return (
    <>
      {/* ── THE FROZEN BAND: filters, then the section pills ───────────────
          One element carrying `data-dashboard-stickybar`, because that is the
          single thing DashboardSectionNav measures to decide where a pill click
          lands a section. Two separately-pinned bars would put that sum in two
          places and they would drift the moment either row wrapped. */}
      <div
        data-dashboard-stickybar
        className="sticky sticky-below-topbar z-40 max-md:top-14"
        style={{ background: "#ffffff", borderBottom: "1px solid var(--color-hairline)" }}
      >
        <GoalsDashboardFilters
          roster={data.roster}
          selectedEmployeeIds={data.selectedEmployeeIds}
          viewedEmployeeId={data.viewedEmployeeId}
          viewedName={data.viewedName}
          myEmployeeId={data.myEmployeeId}
          range={data.range}
          fyStartYear={data.fyStartYear}
          fyRange={fyRange}
        />
        <DashboardSectionNav sections={GOALS_DASHBOARD_SECTIONS} />
      </div>

      <PageShell width="full" className="pt-6 pb-16 max-md:pt-4 max-md:pb-12">
        <header className="mb-6 flex min-w-0 items-center gap-3">
          <SectionIcon icon={Gauge} tone="red" />
          <div className="min-w-0">
            <h1
              className="truncate text-[26px] font-black tracking-tight text-ink-strong max-md:text-[21px]"
              style={{ fontFamily: DISPLAY }}
            >
              Goals Dashboard
            </h1>
            <p className="mt-0.5 text-[12.5px] font-semibold text-ink-subtle">
              {fyLabel(data.fyStartYear)} · {scopeLabel} · every level of the cascade in one read
            </p>
          </div>
        </header>

        {/* ── OVERVIEW ──────────────────────────────────────────────────── */}
        <Section
          id="goals-overview"
          icon={<SectionIcon icon={Gauge} tone="red" />}
          title="Overview"
          subtitle="Everything in the selected window, across all five levels."
          label="the overview"
        >
          <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Kpi label="Total goals" value={totals.total} tone="#475569" />
            <Kpi label="Done" value={totals.counts.done} tone={BAND_META.done.color} />
            <Kpi label="On pace" value={totals.onPace} tone={BAND_META.ahead.color} />
            <Kpi label="At risk" value={totals.atRisk} tone={BAND_META["at-risk"].color} />
            <Kpi label="Overdue" value={totals.counts.overdue} tone={BAND_META.overdue.color} />
            <Kpi
              label="Attainment"
              value={totals.weighted}
              suffix="%"
              tone="var(--color-altus-red)"
              /* WEIGHTED, not a plain average of percentages: a goal carrying
                 five times the weight of another has to move this number five
                 times as far, or the headline rewards finishing whatever
                 happens to be smallest. */
              hint={`weighted · pace expects ${totals.expected}%`}
            />
          </div>
          <BandBar rows={rows} />
        </Section>

        {/* ── ONE SECTION PER GOAL LEVEL ────────────────────────────────── */}
        {LEVELS.map((lv) => (
          <LevelSection
            key={lv.key}
            level={lv}
            rows={byLevel.get(lv.key) ?? []}
            fy={data.fyStartYear}
          />
        ))}

        {/* ── DAILY COMMITMENTS ─────────────────────────────────────────── */}
        <Section
          id="daily-commitments"
          icon={<SectionIcon icon={CalendarDays} tone="slate" />}
          title="Daily Commitments"
          subtitle={`What was committed each morning and closed out done — the last ${data.daily.length} days of the selected window.`}
          label="daily commitments"
          href={"/my-day" as Route}
        >
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label="Committed" value={daily.planned} tone="#475569" />
            <Kpi label="Completed" value={daily.done} tone={BAND_META.done.color} />
            <Kpi label="Completion" value={daily.rate} suffix="%" tone={DAILY_COLOR} />
            <Kpi
              label="Days planned"
              value={daily.activeDays}
              suffix={`/${data.daily.length}`}
              tone="#475569"
              hint="days with at least one commitment"
            />
          </div>
          <DailyStrip days={data.daily} />
        </Section>

        {/* ── NEEDS ATTENTION ───────────────────────────────────────────── */}
        <Section
          id="needs-attention"
          icon={<SectionIcon icon={AlertTriangle} tone="red" />}
          title="Needs Attention"
          subtitle="Overdue, at risk, or carried over and still open — worst first."
          label="the attention list"
        >
          {needsAttention.length === 0 ? (
            <EmptyNote>
              {rows.length === 0
                ? "No goals in this window."
                : "Nothing behind pace. Every goal is on track or done."}
            </EmptyNote>
          ) : (
            <>
              <ul className="flex flex-col gap-1.5">
                {needsAttention.slice(0, ATTENTION_MAX).map((r) => (
                  <AttentionRow key={r.g.id} row={r} fy={data.fyStartYear} />
                ))}
              </ul>
              {/* Says what was cut. A list silently capped reads as "these are
                  all of them", which is the one thing it is not. */}
              {needsAttention.length > ATTENTION_MAX && (
                <p className="mt-3 text-[12px] font-semibold text-ink-subtle">
                  Showing the {ATTENTION_MAX} worst of {needsAttention.length}.
                </p>
              )}
            </>
          )}
        </Section>
      </PageShell>
    </>
  );
}

/* ====================================================================== */
/* Section shell                                                          */
/* ====================================================================== */

/**
 * One collapsible dashboard section, `id`'d so the pill bar can scroll to it.
 *
 * `CollapsibleBody` is the OUTERMOST element inside the section, with the card
 * inside it — collapsing has to take the section down to its header rather than
 * leaving an empty bordered strip, which is what the inverted nesting does.
 */
function Section({
  id,
  icon,
  title,
  subtitle,
  label,
  href,
  children,
}: {
  id: string;
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  label: string;
  /** Optional "open the real board" link in the header. */
  href?: Route;
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(true);
  return (
    <section id={id} className="mb-8 scroll-mt-4">
      <DashboardSectionHeader
        icon={icon}
        title={title}
        subtitle={subtitle}
        actions={
          <>
            {href && (
              <Link
                href={href}
                className="inline-flex h-8 items-center rounded-pill border border-hairline-strong px-3 text-[12px] font-bold text-ink-soft transition-colors hover:border-altus-red hover:text-altus-red"
              >
                Open board
              </Link>
            )}
            <CollapseToggle expanded={open} onToggle={() => setOpen((v) => !v)} label={label} />
          </>
        }
      />
      <CollapsibleBody expanded={open}>
        <div className={`w-full ${DASHBOARD_CARD_PADDED}`}>{children}</div>
      </CollapsibleBody>
    </section>
  );
}

function LevelSection({
  level,
  rows,
  fy,
}: {
  level: (typeof LEVELS)[number];
  rows: Row[];
  fy: number;
}) {
  const s = summarise(rows);
  // Worst first, so the rows worth reading are the ones on screen when the
  // list caps.
  const listed = React.useMemo(
    () =>
      rows
        .slice()
        .sort((a, b) => BAND_ORDER.indexOf(b.band) - BAND_ORDER.indexOf(a.band) || a.h.delta - b.h.delta)
        .slice(0, LIST_MAX),
    [rows],
  );

  return (
    <Section
      id={level.id}
      icon={<SectionIcon icon={level.Icon} tone={level.tone} />}
      title={level.label}
      subtitle={level.blurb}
      label={level.label.toLowerCase()}
      href={`${level.href}?fy=${fy}` as Route}
    >
      {rows.length === 0 ? (
        <EmptyNote>No {level.label.toLowerCase()} in this window.</EmptyNote>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            <Kpi label="Goals" value={s.total} tone="#475569" />
            <Kpi label="Done" value={s.counts.done} tone={BAND_META.done.color} />
            <Kpi label="On pace" value={s.onPace} tone={BAND_META.ahead.color} />
            <Kpi label="Needs attention" value={s.needsAttention} tone={BAND_META["at-risk"].color} />
            <Kpi
              label="Attainment"
              value={s.weighted}
              suffix="%"
              tone={level.color}
              hint={`pace expects ${s.expected}%`}
            />
          </div>

          {/* Attainment against the pace marker. The bar says how far along the
              work is; the notch says how far along it OUGHT to be, which is the
              only thing that makes a percentage good or bad. */}
          <div className="mb-5">
            <span className="relative block h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
              <span
                className="absolute inset-y-0 left-0 rounded-full"
                style={{ width: `${s.weighted}%`, background: level.color }}
              />
              <span
                aria-hidden
                className="absolute inset-y-0 w-px bg-ink-strong/50"
                style={{ left: `${s.expected}%` }}
              />
            </span>
            <span className="mt-1.5 block text-[11.5px] font-semibold text-ink-subtle">
              The line marks where pace expects this level to be today.
            </span>
          </div>

          <BandBar rows={rows} />

          <ul className="mt-5 flex flex-col gap-1.5">
            {listed.map((r) => (
              <AttentionRow key={r.g.id} row={r} fy={fy} />
            ))}
          </ul>
          {rows.length > LIST_MAX && (
            <p className="mt-3 text-[12px] font-semibold text-ink-subtle">
              Showing {LIST_MAX} of {rows.length} — open the board for the rest.
            </p>
          )}
        </>
      )}
    </Section>
  );
}

/* ====================================================================== */
/* Aggregation                                                            */
/* ====================================================================== */

interface Summary {
  total: number;
  counts: Record<DisplayBand, number>;
  weighted: number;
  expected: number;
  onPace: number;
  atRisk: number;
  needsAttention: number;
}

/**
 * Band counts plus weighted attainment for a set of rows.
 *
 * Weight defaults to 100 when a goal carries none (`weight <= 0`) — an EVEN
 * share, not zero. A goal nobody weighted should still count; treating it as 0
 * would silently drop it out of the headline entirely.
 */
function summarise(rows: Row[]): Summary {
  const counts = Object.fromEntries(BAND_ORDER.map((b) => [b, 0])) as Record<DisplayBand, number>;
  let wSum = 0;
  let wEff = 0;
  let wExp = 0;
  for (const r of rows) {
    counts[r.band] += 1;
    const w = r.g.weight > 0 ? r.g.weight : 100;
    wSum += w;
    wEff += w * r.eff;
    wExp += w * r.h.expected;
  }
  return {
    total: rows.length,
    counts,
    weighted: wSum > 0 ? Math.round(wEff / wSum) : 0,
    expected: wSum > 0 ? Math.round(wExp / wSum) : 0,
    onPace: counts.done + counts.ahead + counts["on-track"],
    atRisk: counts["at-risk"] + counts.spillover,
    needsAttention: counts["at-risk"] + counts.spillover + counts.overdue,
  };
}

function summariseDaily(days: DailyDay[]) {
  let planned = 0;
  let done = 0;
  let activeDays = 0;
  for (const d of days) {
    planned += d.planned;
    done += d.done;
    if (d.planned > 0) activeDays += 1;
  }
  return { planned, done, activeDays, rate: planned > 0 ? Math.round((done / planned) * 100) : 0 };
}

/* ====================================================================== */
/* Pieces                                                                 */
/* ====================================================================== */

function EmptyNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed border-hairline-strong p-8 text-center text-[13px] font-semibold text-ink-subtle">
      {children}
    </p>
  );
}

function Kpi({
  label,
  value,
  suffix,
  tone,
  hint,
}: {
  label: string;
  value: number;
  suffix?: string;
  tone: string;
  hint?: string;
}) {
  return (
    <div
      className="rounded-xl border bg-surface-card px-4 py-3"
      style={{ borderColor: "var(--color-hairline-strong)" }}
    >
      <span className="block text-[11px] font-bold uppercase tracking-wider text-ink-subtle">
        {label}
      </span>
      <span
        className="mt-0.5 block text-[24px] font-black leading-tight tabular-nums"
        style={{ color: tone, fontFamily: DISPLAY }}
      >
        {value.toLocaleString("en-IN")}
        {suffix && <span className="text-[15px]">{suffix}</span>}
      </span>
      {hint && (
        <span className="mt-0.5 block truncate text-[11px] font-semibold text-ink-subtle">
          {hint}
        </span>
      )}
    </div>
  );
}

/** The health split as one segmented bar plus its legend. */
function BandBar({ rows }: { rows: Row[] }) {
  const total = rows.length;
  const counts = React.useMemo(() => {
    const c = Object.fromEntries(BAND_ORDER.map((b) => [b, 0])) as Record<DisplayBand, number>;
    for (const r of rows) c[r.band] += 1;
    return c;
  }, [rows]);

  if (total === 0) return null;

  return (
    <div>
      <span className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
        {BAND_ORDER.map((b) =>
          counts[b] > 0 ? (
            <span
              key={b}
              title={`${BAND_META[b].label} — ${counts[b]}`}
              style={{ width: `${(counts[b] / total) * 100}%`, background: BAND_META[b].color }}
            />
          ) : null,
        )}
      </span>
      <span className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1.5">
        {BAND_ORDER.filter((b) => counts[b] > 0).map((b) => (
          <span key={b} className="inline-flex items-center gap-1.5 text-[12px] font-semibold">
            <span
              aria-hidden
              className="inline-block size-2.5 rounded-full"
              style={{ background: BAND_META[b].color }}
            />
            <span className="text-ink-soft">{BAND_META[b].label}</span>
            <span className="font-bold tabular-nums text-ink-strong">{counts[b]}</span>
          </span>
        ))}
      </span>
    </div>
  );
}

/** One goal row — used by both the level lists and the attention list. */
function AttentionRow({ row, fy }: { row: Row; fy: number }) {
  const meta = BAND_META[row.band];
  const level = LEVELS.find((l) => l.key === row.g.period);
  const href = (
    level
      ? `${level.href}?fy=${fy}&period=${encodeURIComponent(row.g.periodKey)}`
      : "/goals/yearly"
  ) as Route;
  return (
    <li>
      <Link
        href={href}
        className="flex items-center gap-3 rounded-xl border border-transparent px-3 py-2.5 transition-colors hover:border-hairline-strong hover:bg-surface-soft"
      >
        <span
          aria-hidden
          className="h-8 w-1 shrink-0 rounded-full"
          style={{ background: meta.color }}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-bold text-ink-strong">
            {row.g.title}
          </span>
          <span className="block truncate text-[11.5px] font-semibold text-ink-subtle">
            {periodKeyLabel(row.g.periodKey)}
            {row.g.area ? ` · ${row.g.area}` : ""}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span
            className="block text-[13px] font-black tabular-nums"
            style={{ color: meta.color, fontFamily: DISPLAY }}
          >
            {row.eff}%
          </span>
          <span className="block text-[11px] font-semibold tabular-nums text-ink-subtle">
            {/* The GAP, not just the score. "38%" says little alone; "31
                behind" is what ranks this row against the others. */}
            {row.band === "overdue" && row.daysLate > 0
              ? `${row.daysLate}d late`
              : row.h.delta >= 0
                ? `+${Math.round(row.h.delta)} ahead`
                : `${Math.abs(Math.round(row.h.delta))} behind`}
          </span>
        </span>
        <span
          className="hidden shrink-0 rounded-pill px-2 py-0.5 text-[11px] font-bold sm:inline-block"
          style={{ background: `color-mix(in srgb, ${meta.color} 12%, #fff)`, color: meta.color }}
        >
          {meta.short}
        </span>
      </Link>
    </li>
  );
}

/** Commitments as paired bars — committed behind, done in front. */
function DailyStrip({ days }: { days: DailyDay[] }) {
  const peak = Math.max(1, ...days.map((d) => d.planned));
  return (
    <div>
      <div className="flex items-end gap-1" style={{ height: 96 }}>
        {days.map((d) => {
          const h = (d.planned / peak) * 100;
          const doneShare = d.planned > 0 ? (d.done / d.planned) * 100 : 0;
          return (
            <div key={d.ymd} className="flex min-w-0 flex-1 flex-col justify-end">
              <span
                title={`${d.ymd} — ${d.done}/${d.planned} done`}
                className="relative block w-full rounded-t bg-slate-200"
                style={{ height: `${Math.max(h, d.planned > 0 ? 4 : 2)}%` }}
              >
                <span
                  className="absolute inset-x-0 bottom-0 rounded-t"
                  style={{ height: `${doneShare}%`, background: DAILY_COLOR }}
                />
              </span>
            </div>
          );
        })}
      </div>
      <div className="mt-1.5 flex gap-1">
        {days.map((d) => (
          <span
            key={d.ymd}
            className="min-w-0 flex-1 text-center text-[9.5px] font-bold tabular-nums text-ink-subtle"
          >
            {Number(d.ymd.slice(8, 10))}
          </span>
        ))}
      </div>
      <span className="mt-3 flex flex-wrap items-center gap-4 text-[11.5px] font-semibold text-ink-subtle">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-2.5 rounded-sm bg-slate-200" />
          Committed
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden
            className="inline-block size-2.5 rounded-sm"
            style={{ background: DAILY_COLOR }}
          />
          Done
        </span>
        <span className="text-ink-subtle">Numbers are the day of the month.</span>
      </span>
    </div>
  );
}
