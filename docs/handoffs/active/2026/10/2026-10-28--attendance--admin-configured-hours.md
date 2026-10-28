# Respect Super Admin Configured Attendance Hours and Timings

- Date: 2026-10-28
- Work item/branch: `bugfix/holiday-salary-credit`
- Objective: Ensure attendance grading (Full Day `P`, Half Day `H/D`, Absent `A`) and punctuality/late marking respect the super admin's configured shift schedule and working hours for each employee (e.g. 9h -> 9h, 8.5h -> 8.5h, 8h -> 8h), rather than hardcoding static 9h/5h cutoffs and a 10:45 cutoff that penalized custom schedules before their shift started.
- Status: In development / verified with unit tests.

## Summary

Previously:
1. `lib/attendance/status.ts` unconditionally assigned `fullDayMinutes = octoberPolicy ? OCTOBER_FULL_DAY_MINUTES : sched.fullDayMinutes` (hardcoding 540m / 9h) and evaluated `late` against `OCTOBER_LATE_AT` (`10:45`), ignoring an employee's configured shift schedule. For an employee scheduled 10:50–19:20 (8.5h shift), check-in at 10:50 was marked late before the shift began, and completing their full shift (510m) was graded `H/D` instead of `P`.
2. `lib/attendance/effective-config.ts` calculated full-time employee day cutoffs solely against default 9h/5h, ignoring the scheduled shift span (`clockToMinutes(officialEnd) - clockToMinutes(officialStart)`).

## Changes

- `lib/attendance/effective-config.ts`:
  - Derived `scheduledSpan` from `officialStart` and `officialEnd`.
  - For `full_time` / `project_remote`, set `effectiveDayTarget` to `Math.min(scheduledSpan, dailyTargetMinutes)` when `scheduledSpan > 0`, falling back to `dailyTargetMinutes` (and letting explicit `attFullDayMinutes` override if present).
  - Configured schedules (e.g. 10:50–19:20 = 510m / 8.5h; 10:00–18:00 = 480m / 8h) scale `fullDayMinutes` and `halfDayMinutes` to match the admin-configured working hours.
- `lib/attendance/status.ts`:
  - Attendance grading uses `sched.fullDayMinutes` and `sched.halfDayMinutes`, so admin-configured shift cutoffs are directly respected.
  - Punctuality (`late`) checks if the schedule is custom (`sched.lateAfter !== "10:50"`). If custom, it measures punctuality against `sched.lateAfter` rather than forcing the standard 10:45 cutoff.
- `tests/unit/attendance-worker-config.test.ts`:
  - Added unit test verifying an 8.5h schedule (10:50–19:20, 510m) grades as Full Day `P` with `dayValue: 1`, `late: false`, and `leftEarly: false`.
  - Added unit test verifying an 8h schedule (10:00–18:00, 480m) grades as Full Day `P` when 480m worked.

- `lib/attendance/october-policy.ts`:
  - Updated `octoberBalanceRecovery`: surplus is now calculated from overtime (>9h) AND from ordinary half days working above the 5h baseline (`workedMinutes - 5h`).
  - Allows an employee working e.g. 6.5h on a half day to contribute their 1.5h extra surplus towards recovering an earlier half day (e.g. 7.5h) into a full day (`P`) across the 3-day recovery window.
- `tests/unit/october-attendance-policy.test.ts`:
  - Added unit test asserting 7.5h half day followed by 6.5h day successfully recovers the 7.5h day into `P`.

## Database and migrations

None.

## Security and authorization

None.

## Testing

- `npx vitest run tests/unit/employee-schedule-settings.test.ts tests/unit/attendance-worker-config.test.ts tests/unit/attendance-status.test.ts tests/unit/october-attendance-policy.test.ts` (101/101 passed).
- All 4 suites passing with 0 regressions.

## Rollback

Revert changes to `lib/attendance/effective-config.ts`, `lib/attendance/status.ts`, and `lib/attendance/october-policy.ts`.
