# Handoff — hourly/intern rate fixed for the month

- **Date:** 2026-11-21
- **Branch:** `bugfix/intern-hourly-rate-fixed-month`
- **Status:** PR open, preview deployed, awaiting owner test + merge.

## Problem

An intern's hourly rate changed every day (e.g. Rs. 106.67 one day, Rs. 100
the next). The owner's rule: the rate must be fixed for the month.

## Root cause

`computeHourlySalary` divides monthly pay by `eligibleTargetHours`, which came
from `payroll.targetHours` — the target for the month SO FAR (bounded by
today in `payrollMonthFor`). Each working day added its hours to the divisor,
so the rate fell daily, and mid-month pay previews were overstated. Early in
the month a guard fell back to the calendar target, so the rate also jumped
once mid-month.

## Change

- `lib/attendance/payroll-month.ts` — new `fullMonthRateTargetMinutes`: the
  same reconciliation run over EVERY day of the month (upcoming working days
  grade "A" and owe hours; holidays, weekly offs and booked leave keep their
  codes), plus approved unpaid-leave minutes added back.
- `lib/salary/compute.ts` — `computeHourlySalary` takes
  `fullMonthRateTargetHours` and uses it as the rate divisor (same 50 %
  calendar guard). Surplus split still uses the month-so-far target.
- `lib/salary/generate.ts` — carries the field on the pay row and passes it.
- `lib/queries/former-attendance.ts` — removes the field so the former
  employee panel keeps its own existing whole-month divisor (unchanged).
- `tests/unit/hourly-rate-fixed-month.test.ts` — 9 tests.

## Effect

- Rate is the same every day of the month (Nov example: 8,000 ÷ 110h ≈ 72.73).
- Mid-month salary previews for hourly staff will read LOWER than before —
  that is the correction; they grow only as hours are worked.
- Final month-end pay is unchanged: a closed month's whole-month target
  equals its month-so-far target (asserted in tests).
- Full-timers unaffected (daily model).

## Database / auth impact

None.

## Testing

- `pnpm vitest run` on the 9 salary/payroll test files — 250 passed.
- Full unit suite — all pass except the known local-only
  `display-scale-no-zoom.test.tsx` (2, unrelated, passes in CI).
- `pnpm typecheck` — clean.

## Rollback

Revert the commit; no data written.
