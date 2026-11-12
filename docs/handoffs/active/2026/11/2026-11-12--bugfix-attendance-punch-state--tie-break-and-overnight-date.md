# Attendance — punch screen stuck on "Check Out" (tie-break + overnight check-out date)

- **Date:** 2026-11-12
- **Branch:** `bugfix/attendance-punch-state` (from `origin/main` @ `3a68990a`)
- **Status:** Implemented, unit-tested, awaiting preview verification and review.

## Problems

1. **"Checked in · since null" the morning after an auto-close.** The 23:59
   forgotten-logout job (`app/api/cron/attendance-autoout`) writes a check-out
   stamped at the check-in's own time. The punch screen picked the latest punch
   by time with no tie-break, so the check-in could sort last: the screen showed
   Check Out (with no time) and never offered Check In. The server's
   latest-punch lookup had the same ambiguity, so the Check Out was refused.
2. **Overnight check-out filed under the wrong date.** For overnight-permitted
   employees, every check-out before 06:00 was filed under yesterday — even when
   the session it closed started after midnight (check-in filed under today).
   The screen read today's rows only, saw an open session, and kept showing
   "Checked in since 12:xx am" while the server considered the day closed.

## What changed

- `lib/attendance/punch-order.ts` (new): `comparePunches` / `latestPunch` —
  order by time; on an exact tie the check-out is last.
- `lib/queries/attendance.ts`: day punches sort with `comparePunches`.
- `app/(app)/attendance/page.tsx`: next button + "Last punch" line come from the
  true latest punch across the loaded 14 days (no longer today-first); the
  "since" time uses the open session's check-in, even if before midnight.
- `lib/attendance/record-punch.ts`:
  - `validateNextPunch` orders `loggedAt desc, kind desc` (same tie-break).
  - `resolvePunchLogDate` → new pure `pickEarlyMorningLogDate`: an early-morning
    check-out takes the date of the open check-in it closes (today or yesterday).
- `tests/unit/punch-state-tiebreak.test.ts`: 8 cases (tie both orders, time
  first, empty, after-midnight session, evening-start session, new day check-in,
  stale open check-in).

## Database / migrations

None. Existing mis-dated rows are not rewritten; they can be corrected by an
admin from the daily log if needed.

## Security / access

None. No permission or geofence checks changed.

## Testing

- `npx vitest run tests/unit/punch-state-tiebreak.test.ts tests/unit/overnight-geofence-allowance.test.ts tests/unit/punch-anywhere.test.ts tests/unit/attendance-punch-pairs.test.ts` — 25/25 pass.
- ESLint on changed files — clean. `tsc --noEmit` — pass.

## Known issues / next steps

- Night-shift *grading* (evening sessions graded Absent/Late, after-midnight
  sessions "Left Early") is unchanged — needs an owner decision.
- Verify on preview: a user with an auto-closed previous day sees **Check In**.

## Rollback

Revert the branch commit. No data to clean up.
