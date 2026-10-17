# Attendance policy effective October 2026

- Date: 2026-10-16
- Branch: `feature/attendance-policy-october`
- Objective: Preview the attendance and payroll rules effective 1 October 2026.
- Status: Preview deployed successfully.

## Implemented

- Date-gated October policy constants and pure rule helpers.
- Daily thresholds: under 5 hours absent, 5 to under 7.5 half-day, 7.5 to under 9 recoverable half-day, 9 or more full day.
- Inclusive 10:45 late boundary.
- Missing checkout cutoff: before 14:30 half-day; 14:30 or later absent.
- Three-working-day balance recovery for eligible 7.5–under-9-hour days.
- October reconciliation no longer uses the historical weekly 54-hour carry/waiver.
- Late penalty from the fourth monthly late mark, one half-day per later mark.
- Sundays/holidays inside a ten-calendar-day uninterrupted absence run are unpaid.
- October payable-day values and salary deductions use the same policy helper.

## Files

- `lib/attendance/october-policy.ts`
- `lib/attendance/status.ts`
- `lib/attendance/hour-balance.ts`
- `lib/attendance/payroll-month.ts`
- `lib/attendance/summary.ts`
- `lib/queries/attendance-status.ts`
- `lib/queries/attendance-summary.ts`
- `lib/salary/compute.ts`
- `lib/salary/generate.ts`
- `tests/unit/october-attendance-policy.test.ts`

## Database

No migration or production database change was made. Recovery is currently calculated from attendance records; durable approval/audit storage remains a follow-up if the business requires manual approval records.

## Verification

- Focused Vitest suite: 89 tests passed.
- ESLint on changed files: passed.
- TypeScript: blocked by pre-existing generated `.next` missing-page errors and an unrelated security-role test error.
- Production build: timed out during the existing Next.js webpack build; no deployment was performed.

## Preview deployment

- Commit deployed: `417b05e7`
- Deployment: `dpl_CBLVrxVcpzeWDLG8R5yxqXq3Mtfm`
- Preview URL: https://altus-n8uqmqgmc-altus-corp1.vercel.app
- Vercel status: Ready; HTTPS response verified with HTTP 200.
- Production domain was not aliased.

## Preview access correction

- `lib/permissions/resolve.ts` now treats `platform.hub` as a universal
  authenticated landing page. Per-employee module overrides cannot hide or
  block `/hub`, preventing a stale matrix row from producing a 403 for admins,
  super-admins, or regular employees.
- No other module permission behavior changed, and no database migration or
  data change is required.
- Verification: ESLint passed for `lib/permissions/resolve.ts`; the existing
  permission-effective suite passed (20 tests). The API-guard suite still has
  four pre-existing mock failures unrelated to this change.

## Release notes

- Do not merge or deploy production from this branch without review.
- Before release, rerun typecheck after regenerating `.next`, run the full relevant test suite, build, and `pnpm check:leaks`.
- No production SQL is required for the current implementation.
