# Handoff — absent days no longer get the "Half-day recorded" email

- **Date:** 2026-11-17
- **Branch:** `bugfix/attendance-absent-no-halfday-mail`
- **Status:** PR open, awaiting review/merge. Not deployed.

## Problem

Checking in and out with less than the half-day minimum (5h on the standard
schedule) is graded **Absent (A)** by `computeDayCode`, but the checkout email
logic still followed the old two-tier rule and sent "Half-day recorded".

## Root cause

`decideCheckoutNotification` (`lib/attendance/status.ts`) returned
`attendance_half_day` for `worked < halfDayMinutes`. The grader was later
changed to three tiers (below half → A, half..full → H/D, full+ → P) and the
email decision was not updated.

## Change

- `lib/attendance/status.ts` — under the half-day floor the function now
  returns `null` (no email). No absent email kind exists, so nothing is sent.
- `tests/unit/attendance-notify-decision.test.ts` — updated the two cases that
  expected the half-day email below the floor; added a 4h59m boundary case.

## Not changed (flag for owner)

Days of 5h–9h are graded H/D but still get **no** email (unchanged behaviour).
Whether those should get the half-day email is a product decision.

## Database / auth impact

None.

## Testing

- `pnpm vitest run tests/unit/attendance-notify-decision.test.ts` — pass.
- `pnpm typecheck` — pass.
- Full unit suite: only `tests/unit/display-scale-no-zoom.test.tsx` fails
  locally (localStorage undefined in jsdom; unrelated file, not touched).

## Rollback

Revert the commit; no data or migration involved.
