# Attendance — month-end half-day recovery window

- **Date:** 2026-11-05
- **Branch:** `feature/attendance-month-end-recovery` (from `origin/main` @ `6296fbf2`)
- **Status:** Implemented, unit-tested, awaiting preview verification and review.

## Objective

Under the October 2026 attendance policy (effective 2026-10-15, full-timers), a
day worked 7h30m–under 9h grades `H/D` but can be **recovered** to `P` by surplus
hours worked in the next 3 working days. Two problems were fixed:

1. **The window stopped at month end.** A short 31 October could never be
   recovered, because grading only ever saw October's days.
2. **The window counted only attended days.** The approved rule is the next
   3 *working* days, strictly — an absence inside the window uses up a chance.

## What changed

- `lib/attendance/october-policy.ts`
  - `octoberBalanceRecovery(days, lookahead = [])` and
    `octoberPolicyForDays(days, lookahead = [])` accept the following month's
    first days. Lookahead days only *lend* surplus; they are never recovered,
    late-marked or long-absence-checked here (that is the next month's grading).
  - Window counts working days strictly (`isWorkingDay`): weekly offs and
    holidays are skipped; absences and leave days count as one of the three.
  - `OCTOBER_RECOVERY_WINDOW_DAYS = 3`.
- `lib/queries/attendance-status.ts`
  - `recoveryLookaheadThrough(last, refToday)`: for a **closed** policy month,
    grade up to 14 calendar days of the next month, bounded to yesterday
    (only finalized days can repay). Null for a running month → no extra load.
  - `gradeMonth` grades lookahead days with the same rules into a separate
    list (not in the month's rows or summary) and passes them to the policy.
  - `getEmployeeMonthStatus` / `getMonthDashboard` widen punch, leave and
    comp-off reads to the lookahead range; `holidaySetForGrading` also loads
    next year's holidays when December's lookahead crosses into January.
- `tests/unit/october-attendance-policy.test.ts`: 7 new cases (strict counting,
  leave vs holiday, month-end carry, shortfall, unfinished window, day near
  month end using both months, lookahead never recovered).

## Behaviour notes

- Next month's hours are not altered — the same surplus can also serve that
  month's own short days in its own grading.
- A recovery cannot happen before enough surplus is actually worked; once the
  3 working days have passed the outcome is fixed.
- **Strict counting changes days from 2026-10-15 onward**: someone absent inside
  a window may lose a recovery the previous rule gave them.
- Approved leave counts as a working day in the window (no surplus).

## Database / migrations

None. Read-only change; no schema, no writes.

## Testing

- `npx vitest run tests/unit/october-attendance-policy.test.ts` — 15/15 pass.
- `tsc --noEmit` — pass. ESLint on changed files — clean.
- Full unit suite: all pass except 2 tests in
  `tests/unit/display-scale-no-zoom.test.tsx` (display zoom; untouched by this change).

## Deployment / rollback

- Salary runs for a month must be regenerated after its lookahead window
  closes to reflect recoveries; disbursed runs are never overwritten.
- Rollback: revert the branch commit; no data to clean up.

## Next steps

- Verify on preview: an employee with a short last working day in October and
  November 2–4 punches — My Salary / Attendance should show 31 Oct as `P`.
