"use client";

import * as React from "react";
import { Wallet, CheckCircle2, Clock, CalendarDays, TrendingDown, TrendingUp, Receipt, PiggyBank, ChevronRight } from "lucide-react";
import { MonthCalendar, type MonthCell } from "@/components/attendance/month-calendar";

/**
 * Shape assembled server-side by `lib/salary/my-salary.ts`. The money always
 * comes from the payroll engine; `hourly` only decides how the month is
 * PRESENTED — hours for the shifts whose pay tracks hours, days for everyone
 * else.
 */
export interface MySalaryMonth {
  month: string; // 'YYYY-MM'
  label: string; // 'July 2026'
  designation: string | null;
  companyName: string | null;
  /** "live" = computed just now for the open month. */
  source: "live" | "run" | "legacy";
  /** The graded calendar for this month — same cells the Attendance page draws. */
  cells: MonthCell[];
  /** This employee's OWN weekly target; the calendar must not fall back to 54h. */
  weekTargetMinutes: number | null;
  monthlyCtc: number;
  /** Earnings before overtime. `baseAmount + overtimeAmount === gross`. */
  baseAmount: number;
  overtimeAmount: number;
  gross: number;
  pt: number;
  advance: number;
  previousPending: number;
  finalPayment: number;
  salaryGiven: number | null;
  hourly: boolean;
  workedHours: number | null;
  targetHours: number | null;
  overtimeHours: number;
  hourlyRate: number | null;
  present: number;
  absent: number;
  halfDay: number;
  finalWorkingDays: number;
  daysInMonth: number;
  paid: boolean;
  remarks: string | null;
}

/** "4h" not "4.00h"; "1.5h" keeps its half. */
function hrs(h: number): string {
  return `${Number.isInteger(h) ? h : Math.round(h * 100) / 100}h`;
}

function inr(n: number): string {
  const whole = Number.isInteger(n);
  return (
    "₹" +
    n.toLocaleString("en-IN", whole ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  );
}

/**
 * My Salary — the employee's OWN self-service pay view. Read-only: net-pay card
 * for the selected month, an itemised earnings→deductions breakdown, an
 * attendance summary, and a month switcher over their history. No other
 * person's data is ever loaded.
 *
 * ── QUIET BY DESIGN ────────────────────────────────────────────────────────
 * Follows the Goals board's vocabulary: neutral surfaces, hairline borders, ink
 * text, and colour reserved for the one thing it should mean. This page used to
 * carry a red gradient hero, red-tinted totals and green/amber/red attendance
 * tiles — which made an ordinary month read as a scorecard of faults, and made
 * "Payment Pending" (a stage, not a failing) look like a warning.
 *
 * The only colour left is RED ON A DEDUCTION, in `Line` below: money leaving is
 * the single fact on this page that changes what someone does next. A quiet
 * green tick marks a month already paid. Everything else is ink.
 */
export function MySalaryView({ months }: { months: MySalaryMonth[] }) {
  const [sel, setSel] = React.useState(0);
  const m = months[sel];

  if (!m) {
    return (
      <div className="rounded-3xl border border-solid border-hairline-strong bg-surface-card p-12 text-center">
        <span className="mx-auto mb-3 grid size-12 place-items-center rounded-2xl" style={{ background: "var(--color-surface-soft)", color: "var(--color-ink-soft)" }}>
          <Wallet size={22} strokeWidth={2.2} />
        </span>
        <p className="text-[15px] font-semibold text-ink-muted">No salary records yet.</p>
        <p className="mt-1 text-[13px] text-ink-subtle">Your monthly salary will appear here once it's processed.</p>
      </div>
    );
  }

  const paidAmount = m.salaryGiven ?? m.finalPayment;
  const deductions = m.pt + m.advance;

  return (
    <div className="space-y-6">
      {/* Month switcher */}
      {months.length > 1 && (
        <div className="flex flex-wrap gap-1.5 rounded-full border border-hairline bg-surface-card p-1" style={{ width: "fit-content" }}>
          {months.map((mo, i) => {
            const active = i === sel;
            return (
              <button
                key={mo.month}
                type="button"
                onClick={() => setSel(i)}
                aria-pressed={active}
                className={`rounded-full px-3.5 py-1.5 text-[13px] font-bold transition-colors ${active ? "bg-surface-soft text-ink-strong" : "text-ink-soft hover:text-ink-strong"}`}
              >
                {mo.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Hero — net pay. Kept deliberately COMPACT: it is one number, and at
          its old size it pushed the breakdown and the attendance grid — the two
          things people actually came to read — below the fold. */}
      <div className="wg-rise rounded-2xl border border-hairline bg-surface-card px-5 py-4 max-md:px-4 max-md:py-3.5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.12em] text-ink-muted">
              <Wallet size={14} strokeWidth={2.6} /> Net pay · {m.label}
            </div>
            <div className="mt-1.5 tabular-nums leading-none text-ink-strong" style={{ fontFamily: "var(--font-display), system-ui, sans-serif", fontWeight: 900, fontSize: "clamp(26px, 3.4vw, 38px)" }}>
              {inr(m.finalPayment)}
            </div>
            {m.designation && (
              <p className="mt-1 text-[12.5px] font-semibold text-ink-muted">
                {m.designation}
                {m.companyName ? ` · ${m.companyName}` : ""}
              </p>
            )}
          </div>
          <span
            className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[13px] font-black"
            style={{
              background: "var(--color-surface-soft)",
              color: m.paid ? "var(--color-green-deep)" : "var(--color-ink-muted)",
            }}
          >
            {m.paid ? <CheckCircle2 size={15} strokeWidth={2.6} /> : <Clock size={15} strokeWidth={2.6} />}
            {m.paid ? `Paid · ${inr(paidAmount)}` : "Payment Pending"}
          </span>
        </div>
      </div>

      {/* Breakdown + attendance */}
      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        {/* Earnings → deductions */}
        <div className="wg-rise rounded-3xl border border-hairline bg-surface-card p-5" style={{ animationDelay: "60ms" }}>
          <h2 className="mb-4 flex items-center gap-2 text-[13px] font-black uppercase tracking-[0.07em] text-ink-muted">
            <Receipt size={15} className="text-ink-subtle" /> How it's calculated
          </h2>
          <div className="space-y-0.5">
            <Line label="Monthly CTC" value={inr(m.monthlyCtc)} />
            {/* The two lines this page exists for. They always sum to gross —
                `baseAmount` is deliberately gross MINUS overtime, so nothing is
                counted twice. */}
            <Line label="Base earned" value={inr(m.baseAmount)} muted />
            {m.overtimeHours > 0 && (
              <Line
                label={
                  m.hourlyRate
                    ? `Overtime · ${hrs(m.overtimeHours)} @ ${inr(m.hourlyRate)}/h`
                    : `Overtime · ${hrs(m.overtimeHours)}`
                }
                value={`+ ${inr(m.overtimeAmount)}`}
                gain
                Icon={TrendingUp}
              />
            )}
            {m.overtimeAmount > 0 && <Line label="Gross" value={inr(m.gross)} muted />}
            {m.pt > 0 && <Line label="Professional Tax (PT)" value={`− ${inr(m.pt)}`} deduct Icon={TrendingDown} />}
            {m.advance > 0 && <Line label="Advance Adjusted" value={`− ${inr(m.advance)}`} deduct Icon={TrendingDown} />}
            {m.previousPending !== 0 && (
              <Line label="Previous Pending" value={`${m.previousPending > 0 ? "+ " : "− "}${inr(Math.abs(m.previousPending))}`} Icon={PiggyBank} />
            )}
            <div className="my-2 border-t border-solid border-hairline-strong" />
            <div className="flex items-center justify-between rounded-xl bg-surface-soft px-3 py-3">
              <span className="text-[14px] font-black text-ink-strong">Final Payment</span>
              <span className="text-[18px] font-black tabular-nums text-ink-strong">{inr(m.finalPayment)}</span>
            </div>
          </div>
          {deductions > 0 && (
            <p className="mt-3 text-[12px] text-ink-subtle">Total deductions this month: <span className="font-bold text-ink-soft">{inr(deductions)}</span>.</p>
          )}
        </div>

        {/* Attendance summary */}
        <div className="wg-rise rounded-3xl border border-hairline bg-surface-card p-5" style={{ animationDelay: "100ms" }}>
          <h2 className="mb-4 flex items-center gap-2 text-[13px] font-black uppercase tracking-[0.07em] text-ink-muted">
            <CalendarDays size={15} className="text-ink-subtle" /> Attendance
          </h2>
          {/* HOURS for the shift and hybrid types, DAYS for full-timers.
              A half-day shift is measured in hours whatever its pay basis is:
              showing one "working days" hides the only number that decides
              anything for them.

              The condition is `m.hourly` ALONE. It used to also require
              `workedHours != null`, which quietly sent every half-day-shift
              employee on a monthly CTC into the days grid — and their pay is
              computed in hours, so that grid read 0 / 0 / 0 / 0 for precisely
              the people with the fullest months. */}
          {m.hourly ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Stat label="Worked" value={m.workedHours ?? 0} suffix="h" />
                {/* Only when it is actually known — a confident "0h target" is
                    worse than no target at all. */}
                {m.targetHours != null && <Stat label="Target" value={m.targetHours} suffix="h" />}
                <Stat label="Overtime" value={m.overtimeHours} suffix="h" />
                <Stat label="Half days" value={m.halfDay} />
              </div>
              <p className="mt-4 text-[12px] text-ink-subtle">
                {m.targetHours != null
                  ? "Hours beyond your target are paid at your hourly rate."
                  : "Hours are counted from your check-in and check-out each day."}
              </p>
            </>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Stat label="Present" value={m.present} />
                <Stat label="Half days" value={m.halfDay} />
                <Stat label="Absent" value={m.absent} />
                <Stat label="Working days" value={m.finalWorkingDays} />
              </div>
              <p className="mt-4 text-[12px] text-ink-subtle">
                Out of <span className="font-bold text-ink-soft">{m.daysInMonth}</span> days in {m.label}.
              </p>
            </>
          )}
        </div>
      </div>

      {m.remarks && (
        <div className="rounded-2xl border border-hairline bg-surface-card p-4 text-[13.5px] text-ink-soft">
          <span className="font-bold text-ink-strong">Note: </span>
          {m.remarks}
        </div>
      )}

      {/* ── THE SELECTED MONTH'S ATTENDANCE ────────────────────────────────
          Picking a month in History selects it here, so this section always
          describes the month named at the top of the page rather than opening a
          second screen. The KPI row answers the three questions people bring to
          a payslip — how much of the month did I work, how much did I lose to
          half days, how much to absence — and the calendar below is the same
          component the Attendance page renders, so the two can never disagree
          about what a given day looked like. */}
      {m.cells.length > 0 && (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-3 gap-3 max-md:grid-cols-1">
            <KpiCard
              label="Days worked"
              value={`${fmtDays(m.present)} / ${fmtDays(m.finalWorkingDays)}`}
              hint="of your working days"
              tone="green"
            />
            <KpiCard label="Half days" value={fmtDays(m.halfDay)} hint="counted as half a day each" />
            <KpiCard
              label="Absent"
              value={fmtDays(m.absent)}
              hint="no punch, no approved leave"
              tone={m.absent > 0 ? "red" : undefined}
            />
          </div>
          <MonthCalendar
            cells={m.cells}
            monthLabel={m.label}
            compact
            weekTargetMinutes={m.weekTargetMinutes ?? undefined}
          />
        </div>
      )}

      {/* History quick list */}
      {months.length > 1 && (
        <div className="rounded-3xl border border-hairline bg-surface-card p-2">
          <p className="px-3 pb-1 pt-2 text-[11px] font-black uppercase tracking-[0.08em] text-ink-muted">History</p>
          {months.map((mo, i) => (
            <button
              key={mo.month}
              type="button"
              onClick={() => setSel(i)}
              aria-current={i === sel ? "true" : undefined}
              className={`flex w-full items-center justify-between rounded-2xl px-3 py-3 text-left transition-colors ${i === sel ? "bg-surface-soft" : "hover:bg-surface-soft/60"}`}
            >
              <span className="flex items-center gap-3">
                <span
                  className="grid size-8 place-items-center rounded-lg bg-surface-soft"
                  style={{ color: mo.paid ? "var(--color-green-deep)" : "var(--color-ink-soft)" }}
                >
                  {mo.paid ? <CheckCircle2 size={15} /> : <Clock size={15} />}
                </span>
                <span className="text-[14px] font-bold text-ink-strong">{mo.label}</span>
              </span>
              <span className="flex items-center gap-2">
                <span className="text-[14px] font-black tabular-nums text-ink-strong">{inr(mo.finalPayment)}</span>
                <ChevronRight size={16} className="text-ink-subtle" />
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Line({
  label,
  value,
  muted,
  deduct,
  gain,
  Icon,
}: {
  label: string;
  value: string;
  muted?: boolean;
  /** A subtraction — renders red. */
  deduct?: boolean;
  /** Money ADDED. Green, so overtime is legible as earnings at a glance rather
   *  than as one more neutral row between the base and the gross. */
  gain?: boolean;
  Icon?: React.ComponentType<{ size?: number; className?: string }>;
}) {
  const tone = deduct ? "text-altus-red" : gain ? "text-[#16a34a]" : "text-ink-strong";
  return (
    <div className="flex items-center justify-between px-3 py-2">
      <span className={`inline-flex items-center gap-1.5 text-[13.5px] ${muted ? "text-ink-muted" : "text-ink-soft"} font-semibold`}>
        {Icon && <Icon size={13} className={deduct ? "text-altus-red" : gain ? "text-[#16a34a]" : "text-ink-subtle"} />}
        {label}
      </span>
      <span className={`text-[14px] font-bold tabular-nums ${tone}`}>{value}</span>
    </div>
  );
}

/**
 * One headline attendance number.
 *
 * Separate from `Stat` deliberately: `Stat` is a small figure inside the
 * summary card, this is a full-width KPI with a tone and a sentence under it.
 * Merging them would mean one component with two layouts and a flag.
 */
function KpiCard({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint: string;
  tone?: "green" | "red";
}) {
  const fg =
    tone === "green" ? "#16a34a" : tone === "red" ? "var(--color-altus-red)" : "var(--color-ink-strong)";
  return (
    <div className="rounded-2xl border border-hairline bg-surface-card px-4 py-3.5">
      <div className="text-[11px] font-black uppercase tracking-[0.08em] text-ink-muted">{label}</div>
      <div className="mt-1 text-[26px] font-black leading-none tabular-nums" style={{ color: fg }}>
        {value}
      </div>
      <div className="mt-1.5 text-[12px] text-ink-subtle">{hint}</div>
    </div>
  );
}

/** Day counts are halves as often as not — "18.5" must not render as "18.5000". */
function fmtDays(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function Stat({
  label,
  value,
  suffix,
}: {
  label: string;
  value: number;
  /** e.g. "h" — appended for the hours view; omitted for day counts. */
  suffix?: string;
}) {
  return (
    <div className="rounded-2xl border border-hairline bg-surface-soft p-3">
      <p className="text-[10.5px] font-black uppercase tracking-[0.07em] text-ink-muted">{label}</p>
      <p className="mt-1 text-[24px] font-black leading-none tabular-nums text-ink-strong" style={{ fontFamily: "var(--font-display), system-ui, sans-serif" }}>
        {value % 1 === 0 ? value : value.toFixed(1)}
        {suffix ? <span className="text-[15px]">{suffix}</span> : null}
      </p>
    </div>
  );
}
