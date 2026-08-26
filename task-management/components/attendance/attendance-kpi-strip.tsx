"use client";

import * as React from "react";
import {
  IndianRupee,
  Clock,
  CalendarCheck,
  CalendarX,
  Home,
  Briefcase,
  Building2,
  History,
} from "lucide-react";
import type {
  SelfAttendanceSummary,
  SelfPeriod,
  SelfPeriodKey,
} from "@/lib/queries/attendance-summary";
import { CardGrid } from "@/components/layout/card-grid";

/**
 * THE attendance KPI bar — one bar, one period toggle, eight numbers.
 *
 * ── WHY ONE BAR ────────────────────────────────────────────────────────────
 * The attendance page used to carry this strip, a part-time week card and a
 * schedule summary, each stating the hours picture in its own units. Three
 * places to read one fact is three places for them to disagree, and they did:
 * the week card counted against a weekly target while this strip counted against
 * 9h x working-days. Everything the employee needs about "how am I doing" is now
 * here, and the other cards are gone rather than left to drift.
 *
 * ── WHAT CHANGED IN THE NUMBERS ────────────────────────────────────────────
 * Late check-ins, early check-outs and half-days are no longer boxes. They are
 * inputs to the deduction, not outcomes — and they were three amber tiles for
 * what is ultimately one consequence, Salary Lost, which now leads.
 *
 * HOURS TO GO vs HOURS TO RECOVER are deliberately different numbers, not two
 * renderings of one. "To go" is what remains of the whole period's target and
 * shrinks as the period runs out. "To recover" is the shortfall already accrued
 * against days that have been and gone — it is zero while you are on schedule,
 * and it is the one that means you owe time.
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
const VIOLET = "#6d28d9";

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

export function AttendanceKpiStrip({ data }: { data: SelfAttendanceSummary }) {
  const [period, setPeriod] = React.useState<SelfPeriodKey>("thisWeek");
  const s: SelfPeriod = data[period];
  const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

  const met = s.requiredHours > 0 && s.workedHours >= s.requiredHours;
  const hoursTone = met ? GREEN : s.hoursToRecover > 0 ? RED : AMBER;

  const kpis: Kpi[] = [
    {
      icon: <Clock size={16} strokeWidth={2.4} />,
      label: "Hours worked",
      value: h(s.workedHours),
      sub: `/ ${h(s.requiredHours)}`,
      hint: met ? "Target met 🎉" : `${h(s.hoursToGo)} to go`,
      tone: hoursTone,
    },
    {
      icon: <History size={16} strokeWidth={2.4} />,
      label: "Hours to recover",
      value: h(s.hoursToRecover),
      // Naming the benchmark matters: "4h to recover" is meaningless without
      // knowing what it is measured against.
      hint: s.hoursToRecover > 0 ? `behind ${h(s.requiredElapsedHours)} so far` : "On schedule",
      warn: s.hoursToRecover > 0,
      tone: s.hoursToRecover > 0 ? RED : GREEN,
    },
    {
      icon: <CalendarCheck size={16} strokeWidth={2.4} />,
      label: "Effective days worked",
      value: `${s.presentDays}`,
      sub: `of ${s.workingDays}`,
      // Says out loud what the denominator excludes, because "of 24" invites the
      // reader to check it against the calendar and conclude it is wrong.
      hint: "Excludes holidays & weekly offs",
      tone: GREEN,
    },
    {
      icon: <IndianRupee size={16} strokeWidth={2.4} />,
      label: "Salary lost",
      value: s.salaryReduced > 0 ? inr(s.salaryReduced) : "₹0",
      tone: RED,
      solid: true,
    },
    {
      icon: <CalendarX size={16} strokeWidth={2.4} />,
      label: "Days absent",
      value: `${s.absentDays}`,
      warn: s.absentDays > 0,
      tone: RED,
    },
    {
      icon: <Home size={16} strokeWidth={2.4} />,
      label: "WFH days",
      value: `${s.wfhDays}`,
      tone: BLUE,
    },
    {
      icon: <Briefcase size={16} strokeWidth={2.4} />,
      label: "On field days",
      value: `${s.fieldDays}`,
      tone: VIOLET,
    },
    {
      icon: <Building2 size={16} strokeWidth={2.4} />,
      label: "Client side days",
      value: `${s.clientSiteDays}`,
      tone: VIOLET,
    },
  ];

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

      {/* Width-adaptive: all eight across on a real screen, reflowing smoothly
          as the effective width drops (zoom / OS scaling / snapped window) —
          no hard breakpoint jump that crams eight into a tight column. */}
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
    </section>
  );
}
