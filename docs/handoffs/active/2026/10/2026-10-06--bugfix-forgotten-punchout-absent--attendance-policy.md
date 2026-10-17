# Forgotten punch-out attendance policy

- Date: 2026-10-16 (updated; original work began 2026-10-06)
- Work item/branch: `bugfix/forgotten-punchout-absent`
- Objective: Prevent invalid punch boundaries from producing false attendance, and ensure an administrator's corrected automatic checkout regrades normally.
- Status: Implemented, validated, and promoted directly to production `origin/main` with explicit approval.

## Summary

The attendance grader previously treated a system auto-closed forgotten logout as Half Day. If the nightly cron did not create that row, a past unmatched check-in was measured through 23:59 and could inflate the weekly 54-hour total. The shared grader now returns `A`, zero day value, and zero worked minutes for both a marked system auto-close and a past unmatched check-in. A currently open shift remains live until the day closes.

The 2026-10-16 follow-up closed two related gaps visible in the employee daily log. Editing an automatic checkout previously changed only its timestamp, leaving its system marker intact and causing a valid corrected pair to remain Absent. Edited punches now record the correcting administrator, which both preserves attribution and releases the automatic-close classification. Future dates can no longer earn worked minutes from stored punches; the dialog labels them Upcoming. Holiday/weekly-off work and Comp-off conversion now require a complete check-in/check-out pair, and the server refuses future Comp-off earnings.

For already-corrected legacy rows, the grader applies the automatic-close rule only when checkout still equals check-in, the exact row shape written by the cron. A genuinely corrected checkout therefore regrades without a migration or manual data rewrite.

After the first production promotion, a live 2026-10-17 check-in exposed a newer multi-session edge case: the query always supplies a numeric `workedMinutes`, so a visible check-in with no visible checkout could bypass provisional open-session grading and display the check-in-to-23:59 span as Present. Today's visible `In + no Out` is now always provisional, and its displayed worked time is recomputed only through the live clock. Past legacy missing-checkout behavior and completed cross-midnight sessions retain their existing rules.

A second live screenshot exposed the related multi-day case on the employee calendar: a malformed session spanning more than one midnight allocated `24h` to an intermediate date with neither an In nor an Out punch. The grader now requires at least one boundary punch on the date before spillover minutes can count. Blank ordinary dates remain Absent with zero hours, and blank holidays/weekly offs retain their non-worked credit without holiday-worked pay.

The 2026-10-17 reporting follow-up makes multiple daily sessions auditable. The employee daily-log dialog now shows the number of sessions and raw punches for each date and expands to list every In-to-Out pair and duration. Excel and PDF daily detail exports emit one row per session, while retaining one placeholder row for dates without punches. Incomplete or unmatched marks are labeled rather than converted into invented worked time. The established day total remains the authoritative grading/payroll value.

## Files/components changed

- `lib/attendance/status.ts`: changed finalized forgotten-log-out grading to Absent and added the closed-day fallback.
- `lib/queries/attendance-status.ts`: tells the grader when an attendance date is in the past.
- `lib/attendance/auto-punch-out.ts`: updated the stored system note and policy documentation.
- `app/api/cron/attendance-autoout/route.ts`: updated cron and audit descriptions to the Absent policy.
- `lib/goals/flag.ts`: documented that the legacy flag name now controls the Absent policy.
- `tests/unit/attendance-auto-half-day.test.ts`, `tests/unit/forgotten-logout.test.ts`: updated regression coverage.
- `app/(app)/attendance/actions.ts`: attributes edited punches to the correcting administrator so corrected auto-checkouts regrade normally.
- `app/(app)/attendance/dashboard/actions.ts`, `lib/queries/comp-off.ts`: require a complete, non-future punch pair before creating Comp-off credit.
- `components/attendance/dashboard/employee-detail.tsx`: displays future rows as Upcoming and suppresses invalid Comp-off actions.
- `lib/attendance/status.ts`, `lib/queries/attendance-status.ts`: carry explicit future-day context and prevent future/incomplete holiday punches from minting hours or holiday-present status.
- `tests/unit/attendance-status.test.ts`, `tests/unit/forgotten-logout.test.ts`: cover future punches, incomplete holiday work, correction attribution, and Comp-off server guards.
- `lib/attendance/punch-pairs.ts`, `lib/queries/attendance-status.ts`: expose ordered daily raw punch marks and a presentation-only session pairing helper without changing the existing attendance grader.
- `components/attendance/dashboard/employee-detail.tsx`: adds an expandable Sessions column with per-day session and punch counts.
- `lib/exports/attendance-rich.ts`, `app/(app)/attendance/export.xlsx/route.ts`, `app/(app)/attendance/export.pdf/route.ts`: export each daily session with its In, Out, session duration, raw punch count, and authoritative day-worked total.
- `tests/unit/attendance-punch-pairs.test.ts`, `tests/unit/attendance-rich-export.test.ts`: cover multi-session presentation, malformed/incomplete marks, export rows, and UI wiring.

## Database and migrations

None. Existing auto-punch rows retain the same recognizable stamp and are regraded by the shared read path.

## Security and authorization

No permission is widened. Existing attendance mutation authorization remains in place. Corrected punch rows now store the authorized administrator as `recordedById`; existing audit records remain. Comp-off validation is stricter because incomplete and future earnings are rejected server-side.

## Testing

- `pnpm.cmd exec vitest run tests/unit/attendance-auto-half-day.test.ts tests/unit/forgotten-logout.test.ts tests/unit/attendance-status.test.ts tests/unit/attendance-summary.test.ts` — passed, 4 files and 38 tests.
- `pnpm.cmd exec eslint lib/attendance/status.ts lib/queries/attendance-status.ts lib/attendance/auto-punch-out.ts app/api/cron/attendance-autoout/route.ts tests/unit/attendance-auto-half-day.test.ts tests/unit/forgotten-logout.test.ts` — passed.
- Clean latest `Altus-corp/Altus-OS` `origin/main` worktree: the same focused Vitest command passed all 38 tests and the same targeted ESLint command passed.
- Repository-wide typecheck was attempted in the original checkout: the default heap exhausted; with a 4 GB heap it reported stale generated `.next` route declarations unrelated to these attendance files.

## Known issues and remaining work

- Follow-up validation on 2026-10-16: focused attendance tests passed (3 files, 39 tests). Targeted ESLint completed with zero errors and two pre-existing React effect warnings in `employee-detail.tsx`.
- Live-session follow-up: focused attendance tests passed (3 files, 45 tests), including stale precomputed minutes on today's open check-in and the existing past-day forgotten-logout cases.
- Blank-day spillover follow-up: focused attendance tests passed (4 files, 49 tests), including ordinary and holiday dates with `1440` precomputed minutes but no punches; targeted ESLint passed.
- Typecheck with a 4 GB Node heap reached TypeScript; attendance files had no errors. It remains blocked by three stale `.next/types/validator.ts` route imports and an unrelated uncommitted security-role test/catalogue mismatch.
- GitHub CLI token status was invalid, but the configured Git credential successfully completed the authorized fast-forward push to `Altus-corp/Altus-OS`.
- Main-based promotion validation: focused attendance tests passed (3 files, 45 tests); targeted ESLint completed with zero errors.
- Main-based typecheck reached TypeScript and reported only the unrelated missing installed `nodemailer` module/types in `lib/email/transport.ts`; no attendance type errors were reported.
- Multi-session reporting validation: focused Vitest passed 5 files and 54 tests. Targeted ESLint passed with zero errors and the same two pre-existing React effect warnings. Typecheck with a 4 GB heap reached TypeScript and reported the unrelated missing `nodemailer` dependency plus the pre-existing incomplete `DayContext` fixture in `tests/unit/attendance-status.test.ts`; no changed production file produced a type error.

- The environment variable remains named `FORGOTTEN_LOGOUT_HALF_DAY` for deployment compatibility even though the enabled policy now marks Absent.
- Confirm the policy owner expects the salary impact: a forgotten logout contributes zero hours and zero attendance for that day.
- Repository-wide typecheck remains blocked in the original checkout by stale generated `.next` route declarations unrelated to this work.

## Deployment and rollback

The explicitly approved production push was a fast-forward to `Altus-corp/Altus-OS` `main`. No migration is required. Rollback is a reviewed revert of the relevant production commit; do not rewrite history.

## Commit/release SHA

- Existing forgotten-logout implementation on `origin/main`: `5aeedffa`.
- Verified follow-up source commit: `a4c47149`.
- Main-based follow-up promotion commit: `2e12ecc8`.
- Production `main` after the code and validation-handoff push: `3a54a657`.
- Live-session production fix: `65a81eba`.
- Blank-date spillover production fix: `efe216cd`.
- Multi-session reporting commit: `1c7b2a76`.
