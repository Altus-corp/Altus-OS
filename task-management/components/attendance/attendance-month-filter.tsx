"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { Route } from "next";
import { CalendarRange, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";

/**
 * ATTENDANCE MONTH FILTER — which month the page's record describes.
 *
 * Deliberately quiet (spec §12: "do not make the month selector visually
 * dominant"): one hairline pill in the control band, the same height and radius
 * as the buttons beside it. It is a filter, not the subject of the page.
 *
 * ── HOW IT DRIVES THE PAGE ────────────────────────────────────────────────
 * It writes `?month=YYYY-MM` and lets the SERVER re-render. Nothing is fetched
 * here and nothing is recomputed here: the graded month, the KPI totals, the
 * hour balance and the calendar all come back from one server pass, so they
 * cannot disagree with each other and there is no stale month left on screen.
 * Every other query param on the page (`?emp=`, `?date=`) is preserved.
 *
 * `useTransition` gives us the loading state the spec asks for without a
 * spinner-shaped hole in the layout: the pill dims and the chevrons lock while
 * the server pass is in flight.
 */

const MONTH_LABELS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const FOCUS_RING =
  "outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-altus-red)]/55 focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--color-surface-card)]";

/** "2026-08" → [2026, 8]. */
function split(month: string): [number, number] {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return [y, m];
}

/** Clamp a year/month pair into a real month key, rolling the year over. */
function keyOf(year: number, month: number): string {
  let y = year;
  let m = month;
  if (m < 1) {
    m = 12;
    y -= 1;
  } else if (m > 12) {
    m = 1;
    y += 1;
  }
  return `${y}-${String(m).padStart(2, "0")}`;
}

export function AttendanceMonthFilter({
  /** The month currently on screen, "YYYY-MM". */
  month,
  /** The live month, "YYYY-MM" — the forward bound and the "Today" target. */
  currentMonth,
  /** Earliest month worth offering, "YYYY-MM" (usually the join month). */
  earliestMonth,
}: {
  month: string;
  currentMonth: string;
  earliestMonth?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = React.useTransition();

  const [year, monthNum] = split(month);
  const [curYear] = split(currentMonth);
  const floor = earliestMonth ?? `${curYear - 3}-01`;

  const go = React.useCallback(
    (next: string) => {
      if (next === month) return;
      const q = new URLSearchParams(params.toString());
      // The live month is the page's default, so it needs no param — that keeps
      // the everyday URL clean and shareable.
      if (next === currentMonth) q.delete("month");
      else q.set("month", next);
      const qs = q.toString();
      startTransition(() => {
        router.replace(`${pathname}${qs ? `?${qs}` : ""}` as Route, { scroll: false });
      });
    },
    [month, currentMonth, params, pathname, router],
  );

  // Never offer a month with no attendance to show: nothing after the live
  // month, nothing before the floor.
  const prevKey = keyOf(year, monthNum - 1);
  const nextKey = keyOf(year, monthNum + 1);
  const canGoBack = prevKey >= floor;
  const canGoForward = nextKey <= currentMonth;
  const atCurrent = month === currentMonth;

  // Year window: back to the floor, forward to the live year, newest first.
  const years: number[] = [];
  for (let y = curYear; y >= Number(floor.slice(0, 4)); y--) years.push(y);

  const chevron = `inline-flex size-7 items-center justify-center rounded-full text-ink-soft transition-colors hover:text-[var(--color-altus-red)] hover:bg-[color-mix(in_srgb,var(--color-altus-red)_8%,transparent)] disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-ink-soft ${FOCUS_RING}`;
  const select = `h-7 cursor-pointer rounded-md bg-transparent px-1 text-[13px] font-bold text-ink-strong transition-colors hover:text-[var(--color-altus-red-deep)] disabled:cursor-wait ${FOCUS_RING}`;

  return (
    <div
      className="inline-flex items-center gap-0.5 rounded-pill border border-hairline bg-surface-card px-1.5 py-1"
      style={{ opacity: pending ? 0.6 : 1, transition: "opacity 120ms ease" }}
      aria-busy={pending}
    >
      <span className="ml-1 mr-0.5 text-ink-subtle" aria-hidden>
        {pending ? (
          <Loader2 size={14} strokeWidth={2.4} className="animate-spin" />
        ) : (
          <CalendarRange size={14} strokeWidth={2.4} />
        )}
      </span>

      <button
        type="button"
        aria-label="Previous month"
        disabled={pending || !canGoBack}
        onClick={() => go(prevKey)}
        className={chevron}
      >
        <ChevronLeft size={15} strokeWidth={2.5} />
      </button>

      <select
        value={monthNum}
        aria-label="Month"
        disabled={pending}
        onChange={(e) => go(keyOf(year, Number(e.target.value)))}
        className={select}
      >
        {MONTH_LABELS.map((label, i) => (
          <option key={label} value={i + 1} disabled={keyOf(year, i + 1) > currentMonth}>
            {label}
          </option>
        ))}
      </select>

      <select
        value={year}
        aria-label="Year"
        disabled={pending}
        onChange={(e) => {
          const y = Number(e.target.value);
          // Switching year can land on a future month — pull it back to the
          // latest month that year actually has attendance for.
          const wanted = keyOf(y, monthNum);
          go(wanted > currentMonth ? currentMonth : wanted);
        }}
        className={`${select} tabular-nums`}
      >
        {years.map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>

      <button
        type="button"
        aria-label="Next month"
        disabled={pending || !canGoForward}
        onClick={() => go(nextKey)}
        className={chevron}
      >
        <ChevronRight size={15} strokeWidth={2.5} />
      </button>

      {/* The way back. Shown only when there IS a way back, so the live month
          carries no dead control. */}
      {!atCurrent && (
        <button
          type="button"
          disabled={pending}
          onClick={() => go(currentMonth)}
          className={`ml-0.5 rounded-pill px-2.5 py-1 text-[12px] font-bold text-[var(--color-altus-red-deep)] transition-colors hover:bg-[color-mix(in_srgb,var(--color-altus-red)_8%,transparent)] ${FOCUS_RING}`}
        >
          This month
        </button>
      )}
    </div>
  );
}
