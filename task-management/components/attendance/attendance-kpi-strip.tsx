"use client";

import * as React from "react";
import {
  IndianRupee,
  Clock,
  CalendarCheck,
  CalendarX,
  CalendarPlus,
  PieChart,
  Scale,
  ShieldCheck,
  Handshake,
  Home,
  Briefcase,
  Building2,
} from "lucide-react";
import type {
  SelfAttendanceSummary,
  SelfPeriod,
  SelfPeriodKey,
} from "@/lib/queries/attendance-summary";
import { CardGrid } from "@/components/layout/card-grid";

/**
 * THE attendance KPI bar — one bar, one period toggle, every number.
 *
 * ── WHY ONE BAR ────────────────────────────────────────────────────────────
 * The attendance page used to carry this strip, a part-time week card and a
 * schedule summary, each stating the hours picture in its own units. Three
 * places to read one fact is three places for them to disagree, and they did.
 * Everything the employee needs about "how am I doing" is here, and the other
 * cards are gone rather than left to drift.
 *
 * ── PLUS-MINUS, NOT TWO CLAMPED HALVES ─────────────────────────────────────
 * Hours Balance is SIGNED. It used to be "hours to recover", which could only
 * ever say you were behind — a month of overtime and a month exactly on target
 * both read "0h". One signed number shows surplus and shortfall as what they
 * are: the same measurement from opposite sides.
 *
 * ── REMOTE WORK IS ONE CONDITIONAL LINE ────────────────────────────────────
 * WFH, On Field and Client Site are three tiles that are zero for most people
 * most of the time. They collapse into a single "Remote / Outside Office" line
 * that renders only when there IS something to say, and names only the modes
 * that actually occurred. Three permanent zeroes is three tiles of nothing.
 */
const PERIODS: { key: SelfPeriodKey; label: string }[] = [
  { key: "thisWeek", label: "This Week" },
  { key: "thisMonth", label: "This Month" },
  { key: "lastMonth", label: "Last Month" },
  { key: "last3Months", label: "Last 3 Months" },
];

const GREEN = "#15803d";
const AMBER = "#b45309";
const RED = "#b91c1c";
const BLUE = "#1d4ed8";
const TEAL = "#0f766e";
const SLATE = "#475569";

interface Kpi {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub?: string;
  hint?: string;
  tone: string;
  warn?: boolean;
  /** Salary Lost only: a solid red box with white text, never a tinted tile. */
  solid?: boolean;
}

const h = (n: number) => `${Math.round(n * 10) / 10}h`;
/** Always carries its sign — "+24.7h" / "-8.5h". A bare "24.7h" is ambiguous. */
const signedH = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${h(Math.abs(n))}`;
/** 2.5 → "2.5", 3 → "3". Half-days survive; whole numbers don't grow a ".0". */
const num = (n: number) => (n === Math.trunc(n) ? String(n) : n.toFixed(1));

export function AttendanceKpiStrip({ data }: { data: SelfAttendanceSummary }) {
  const [period, setPeriod] = React.useState<SelfPeriodKey>("thisWeek");
  const s: SelfPeriod = data[period];
  const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

  const met = s.requiredHours > 0 && s.workedHours >= s.requiredHours;
  const ahead = s.hoursBalance >= 0;

  const kpis: Kpi[] = [
    {
      icon: <IndianRupee size={16} strokeWidth={2.4} />,
      label: "Salary lost",
      value: s.salaryReduced > 0 ? inr(s.salaryReduced) : "₹0",
      tone: RED,
      solid: true,
    },
    {
      icon: <Clock size={16} strokeWidth={2.4} />,
      label: "Hrs worked",
      value: h(s.workedHours),
      // ── ONE DENOMINATOR ────────────────────────────────────────────────
      // Measured against the hours due on the days that have ELAPSED, which is
      // the same benchmark Hours Balance uses. These two tiles sit side by side
      // and previously used different ones — this said "151.9h / 120h" (the
      // whole month) while its neighbour said "+46.9h" (against 105h due so
      // far). Both were correct and no reader could reconcile them, because
      // 151.9 − 120 is not 46.9. The full-month target has not been dropped; it
      // moved to the hint, where it reads as context instead of as arithmetic
      // that refuses to work out.
      sub: `/ ${h(s.requiredElapsedHours)} due so far`,
      hint: met
        ? `Month target met 🎉 · ${h(s.requiredHours)} total`
        : `${h(s.hoursToGo)} to go of ${h(s.requiredHours)} this month`,
      // Toned by whether they are ahead RIGHT NOW, matching the denominator
      // above. Amber on day three for not yet having worked the whole month
      // would be a warning about the calendar.
      tone: ahead ? GREEN : AMBER,
    },
    {
      icon: <Scale size={16} strokeWidth={2.4} />,
      label: "Hours balance",
      value: signedH(s.hoursBalance),
      // Naming the benchmark matters: "-8.5h" is meaningless without knowing
      // what it is measured against.
      // Same benchmark as the tile above, now stated in both places.
      hint: ahead
        ? `Surplus over the ${h(s.requiredElapsedHours)} due so far`
        : `behind ${h(s.requiredElapsedHours)} due so far`,
      warn: !ahead,
      tone: ahead ? GREEN : RED,
    },
    {
      icon: <CalendarCheck size={16} strokeWidth={2.4} />,
      label: "Effective days worked",
      value: num(s.presentDays),
      sub: `of ${num(s.workingDays)}`,
      // Says out loud what the denominator excludes, because "of 26" invites the
      // reader to check it against the calendar and conclude it is wrong.
      hint: "Excludes holidays & weekly offs",
      tone: GREEN,
    },
    {
      icon: <CalendarX size={16} strokeWidth={2.4} />,
      label: "Days absent",
      value: num(s.absentDays),
      warn: s.absentDays > 0,
      tone: RED,
    },
    {
      icon: <PieChart size={16} strokeWidth={2.4} />,
      label: "Half days",
      value: num(s.halfDays),
      warn: s.halfDays > 0,
      tone: AMBER,
    },
    {
      icon: <CalendarPlus size={16} strokeWidth={2.4} />,
      label: "Extra days worked",
      value: num(s.extraDaysWorked),
      hint: s.extraDaysWorked > 0 ? "Worked a holiday / weekly off" : undefined,
      tone: TEAL,
    },
    {
      icon: <ShieldCheck size={16} strokeWidth={2.4} />,
      label: "Grace days",
      value: num(s.graceDays),
      hint: "Half-days forgiven this month",
      tone: SLATE,
    },
    {
      icon: <Handshake size={16} strokeWidth={2.4} />,
      label: "Condoned days",
      value: num(s.condonedDays),
      hint: s.condonedDays > 0 ? "Waived off by admin" : undefined,
      tone: SLATE,
    },
  ];

  // Only the modes that actually happened. All three zero ⇒ the line is absent
  // entirely rather than rendering "Remote Work: —".
  const remote: { label: string; n: number; Icon: typeof Home }[] = [
    { label: "WFH", n: s.wfhDays, Icon: Home },
    { label: "On Field", n: s.fieldDays, Icon: Briefcase },
    { label: "Client Site", n: s.clientSiteDays, Icon: Building2 },
  ].filter((r) => r.n > 0);

  return (
    <section
      className="wg-rise w-full rounded-[20px] bg-surface-card p-3.5 max-md:p-3"
      style={{
        boxShadow:
          "inset 0 0 0 1px var(--color-hairline), 0 6px 24px -18px rgba(15,23,42,0.25)",
      }}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2
          className="text-ink-strong"
          style={{
            fontFamily: "var(--font-display), system-ui, sans-serif",
            fontWeight: 900,
            fontSize: 16,
            letterSpacing: "-0.02em",
          }}
        >
          How am I doing
        </h2>
        <div className="inline-flex rounded-chip border border-hairline bg-surface-soft p-0.5">
          {PERIODS.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => setPeriod(p.key)}
              aria-pressed={period === p.key}
              className="rounded-[9px] px-2.5 py-1 text-[11.5px] font-bold transition-colors"
              style={
                period === p.key
                  ? { background: "linear-gradient(135deg,#E10600,#A80400)", color: "#fff" }
                  : { color: "var(--color-ink-muted)" }
              }
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Width-adaptive: reflows smoothly as the effective width drops (zoom /
          OS scaling / snapped window) rather than jumping at a breakpoint. */}
      <CardGrid min={150} gap="0.5rem">
        {kpis.map((k) => (
          <div
            key={k.label}
            className="min-w-0 rounded-xl border p-2.5"
            style={
              k.solid
                ? { borderColor: RED, background: RED, color: "#fff" }
                : {
                    borderColor: k.warn
                      ? `color-mix(in srgb, ${k.tone} 30%, transparent)`
                      : "var(--color-hairline)",
                    background: k.warn
                      ? `color-mix(in srgb, ${k.tone} 5%, transparent)`
                      : undefined,
                  }
            }
          >
            <div
              className="flex items-start gap-1 text-[9.5px] font-bold uppercase leading-tight tracking-wide"
              style={{ color: k.solid ? "#fff" : k.tone }}
            >
              <span className="mt-px shrink-0">{k.icon}</span>
              <span className="min-w-0">{k.label}</span>
            </div>
            <div className="mt-1 flex items-baseline gap-1">
              <span
                className="text-[19px] font-black tabular-nums"
                style={{
                  letterSpacing: "-0.02em",
                  color: k.solid ? "#fff" : "var(--color-ink-strong)",
                }}
              >
                {k.value}
              </span>
              {k.sub && (
                <span
                  className="text-[11.5px] font-semibold"
                  style={{ color: k.solid ? "rgba(255,255,255,0.85)" : "var(--color-ink-subtle)" }}
                >
                  {k.sub}
                </span>
              )}
            </div>
            {k.hint && (
              <div
                className="mt-1 text-[10px] font-bold leading-tight"
                style={{ color: k.solid ? "rgba(255,255,255,0.9)" : k.tone }}
              >
                {k.hint}
              </div>
            )}
          </div>
        ))}
      </CardGrid>

      {remote.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-hairline px-3 py-2">
          <span
            className="text-[9.5px] font-bold uppercase tracking-wide"
            style={{ color: BLUE }}
          >
            Remote / Outside Office
          </span>
          {remote.map(({ label, n, Icon }) => (
            <span
              key={label}
              className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-ink-strong"
            >
              <Icon size={13} strokeWidth={2.4} style={{ color: BLUE }} />
              {label}
              <span className="tabular-nums">{n}</span>
            </span>
          ))}
        </div>
      )}
    </section>
  );
}
