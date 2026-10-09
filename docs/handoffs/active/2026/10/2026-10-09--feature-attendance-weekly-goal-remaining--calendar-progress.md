# Attendance calendar weekly goal remaining

- **Date:** 2026-10-09
- **Work item:** `feature/attendance-weekly-goal-remaining`
- **Status:** Ready to push for preview.

## Objective

Show the remaining hours needed to achieve the weekly target next to each
week's existing completed-hours figure in the Attendance calendar.

## Implementation

- `components/attendance/month-calendar.tsx` reuses the existing
  `weeklyWorkedMinutes` result and the employee-specific weekly target to show
  `Xh Xm left` while the target is unmet and `Goal met` once it is reached.
- A completely future week displays `Upcoming` instead of an artificial full
  shortfall.

## Scope and safety

- Display-only. No attendance grading, weekly target, salary, database,
  migration, or access-control behavior changes.
- The target remains employee-specific; standard staff see 54 hours, while
  alternate schedules keep their configured weekly target.

## Validation

- Passed: ESLint on `components/attendance/month-calendar.tsx`.
- Passed: `git diff --check`.
- Full typecheck will run in GitHub CI; the local checkout has a known unrelated
  missing `nodemailer` type dependency.

## Release and rollback

- Requires preview and review before release.
- Roll back by reverting the feature commit; no database rollback is required.
