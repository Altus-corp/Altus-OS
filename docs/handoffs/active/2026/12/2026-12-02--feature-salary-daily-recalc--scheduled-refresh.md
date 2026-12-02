# Salary: daily scheduled recalculation

- **Date:** 2026-12-02
- **Branch:** `feature/salary-daily-recalc` (from `origin/main` at `4e246210`)
- **Status:** Implemented and tested locally. Pull request not yet merged or deployed.

## Objective

Stored salary figures must not depend on someone pressing "Recalculate". A figure can go stale when attendance, leave, holidays or pay settings change, and nothing refreshed it automatically. This job refreshes the figures every day.

## Summary

- New cron route `app/api/cron/salary-recalc/route.ts`. It recalculates two months for everyone: the previous month and the current month. It uses the same writer as the admin's "Refresh … salary" button, `refreshSalaryMonth`.
- Scheduled daily at `30 21 * * *` UTC, which is 03:00 IST (`vercel.json`).
- Authentication: `Authorization: Bearer <CRON_SECRET>`, the same as the other cron routes.
- Kill switch: setting `SALARY_RECALC_OFF=true` makes the route a no-op.
- Failure handling: one month failing does not stop the other. A failure, or a row that failed inside a month, returns HTTP 500 and logs the error.

## Files changed

- `app/api/cron/salary-recalc/route.ts` (new)
- `vercel.json`: one new cron entry.
- `tests/unit/salary-recalc-cron.test.ts` (new): 6 tests covering authentication, the kill switch, both months, and failure reporting.

## Database

- None. The job only writes recomputed columns through the existing writer. It never changes `disbursed`, `disbursed_amount` or `approved_by_id`, so recorded payments are not affected.

## Authorization

- Requires the cron secret. There is no user-facing change and no role change.

## Testing

- `pnpm vitest run tests/unit/salary-recalc-cron.test.ts`: 6 of 6 pass.
- `pnpm typecheck` and lint on the new files: see the pull request for the result.
- Not run: a live run against the database, and the Vercel cron firing. Check the first run in the Vercel cron logs.

## Known issues / remaining work

- The job recalculates the whole organisation for two months, once a day. Watch the run time on the first few days. The route allows up to 300 seconds.
- Pre-payment check and failure display on the salary page are not part of this change. They are separate follow-ups.
- The stored figure can still be up to a day behind live data between runs.

## Rollback

- Set `SALARY_RECALC_OFF=true` in the environment, or remove the `vercel.json` entry.
