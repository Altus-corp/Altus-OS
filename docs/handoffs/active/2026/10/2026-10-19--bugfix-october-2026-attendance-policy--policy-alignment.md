# October 2026 attendance-policy alignment

- Date: 2026-10-19
- Branch: `bugfix/october-2026-attendance-policy`
- Status: implementation in progress; not committed, pushed, deployed, or applied to production data.

## Objective

Date-gate the 15 October 2026 full-time attendance policy while preserving the existing hourly/college-shift, leave, Comp-off, punch-correction, authorization and audit paths.

## Policy decision recorded

The approved written rule was selected: only a finalized Half Day with at least 7h30m and under 9h is balance-hour recoverable. A 5h through 7h29m Half Day remains non-recoverable.

## Changes in progress

- Added a pure October evaluator that uses finalized data, allocates surplus once (oldest eligible shortage first), applies inclusive 10:45 lateness, records fourth-and-later monthly late outcomes, and validates consecutive 10-day absence spells.
- Made full-time daily grading date-aware for the 5h/9h and 14:30 missed-checkout boundaries.
- Applied final outcomes to the shared month-status rows, retaining `baseCode`/`baseDayValue` plus recovery/late annotations for auditability.
- Prevented the retired weekly waiver and separate late deduction from being reapplied in the October full-time payroll bridge.
- Updated the in-app policy text and added focused unit coverage.

## Database / security

No migration, database execution, role, permission, or authorization change.

## Validation

- `git diff --check` passed.
- Focused Vitest suite passed: 61 tests across the October-policy, daily status, missed-checkout, payroll-month and attendance-summary suites.
- ESLint passed for every changed source and test file.
- Repository-wide `tsc --noEmit` exceeded the local 60-second command limit; the default heap run reached Node's heap limit, while a 4GB heap run timed out without producing a TypeScript diagnostic. No full-build result is claimed.

## Remaining work / risks

- Complete repository-wide typecheck/build/leak checks where the runner permits, then run report/export integration coverage.
- Verify cross-month recovery windows and report/weekly-loss projections with integration tests before review; do not release until those are covered.
- Review final diff for display/export wording of recovery annotations and for exact interaction of approved leave with continuous absence.

## Rollback

Do not deploy. Reverting the eventual isolated commit restores the prior policy; no migration rollback is required.
