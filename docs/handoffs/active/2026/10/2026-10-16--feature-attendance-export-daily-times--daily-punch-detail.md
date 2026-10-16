# Attendance export daily punch detail

- Date: 2026-10-16
- Work item / branch: `feature/attendance-export-daily-times`
- Objective: Include each employee's daily in time, out time, and worked duration in the attendance Excel and PDF exports.
- Status: Implementation and focused validation complete; production push and deployment pending.

## Summary

The existing monthly summary and compact status matrix are preserved. Excel now adds a `Daily Detail` worksheet, and PDF now adds a paginated per-employee daily punch-detail section. Each row shows employee, date, weekday, in, out, worked duration in `h:mm`, and the existing attendance code. Future days are labelled `Upcoming` and do not display a worked duration.

## Files and components changed

- `lib/exports/attendance-rich.ts`: shared daily-detail row shaping and worked-duration formatting.
- `app/(app)/attendance/export.xlsx/route.ts`: appends the daily-detail worksheet.
- `app/(app)/attendance/export.pdf/route.ts`: loads the same employee-month detail source and renders a paginated daily-detail table.
- `tests/unit/attendance-rich-export.test.ts`: synthetic-data coverage for duration formatting, row generation, and both export integrations.

## Data flow and access

Both routes retain the existing admin attendance-view permission guard. Daily values come from `getEmployeeMonthStatus`, which already supplies the dashboard's aggregated first-in, last-out, and worked minutes. Employee detail queries remain sequential to bound database connection-pool pressure.

## Database and migrations

None. No schema, migration, query-write, or production-data changes.

## Security and privacy

No authorization changes. No credentials or production personal data were added. Tests use the synthetic identity `Test User`.

## Testing

- `vitest run tests/unit/attendance-rich-export.test.ts`: passed, 3 tests.
- Targeted ESLint for both routes, shared export helper, and test: passed.
- `git diff --check`: passed (only Git's existing LF-to-CRLF working-copy notices).
- TypeScript check via the shared root toolchain exceeded the 120-second command limit without producing a diagnostic; production deployment build remains the final compile verification.

## Known issues and remaining work

- Push the reviewed commits to `Altus-corp/Altus-OS` production `main` under the user's explicit approval.
- Deploy the resulting clean production commit to Vercel project `altus-corp1/altus-os` and verify the `os.altuscorp.in` alias.

## Deployment and rollback

- Target: `origin/main` (`Altus-corp/Altus-OS`) and Vercel project `altus-corp1/altus-os`.
- Base production commit: `76ea4bc27377d21ca1d2d615d11cfdba30295b6c`.
- Rollback: redeploy the base production commit or revert the focused export commits; no database rollback is required.
