# Attendance: Cross-day unblock, double-punch debounce & configurable cooldown

- Date: 2026-10-30
- Work item/branch: `bugfix/attendance-unclosed-cross-day-checkin`
- Objective: 
  1. Prevent unclosed check-in sessions from a prior calendar day (e.g., missed logout yesterday) from blocking check-in on a new day.
  2. Prevent accidental double-clicks / instant logouts by adding client-side debounce and a configurable server-side punch cooldown.
- Status: Verified with unit tests, committed, pushed to `origin`, and deployed to Vercel preview.

## Summary

1. **Prior-day unclosed session lockout**:
   In `lib/attendance/record-punch.ts:validateNextPunch()`, the validation fetched the employee's most recent punch globally (`last = lastRows[0]`). If `last.kind === "in"`, it returned `"Check out before starting another work session."` without checking whether that punch occurred today or on a prior calendar day. Employees who forgot to check out yesterday were completely blocked from checking in today.
   - **Fix**: Scoped the consecutive `"in"` block to `last?.kind === "in" && last.logDate === logDate`. An open check-in from a prior day does not block starting fresh today.

2. **Instant Logout & Rapid Double-Punch**:
   Employees could accidentally double-tap the punch button, causing an immediate check-in and instantaneous check-out (or vice versa).
   - **Fix (Client Debounce)**: Added `isSubmittingRef` to [`components/attendance/punch-card.tsx`](file:///c:/Users/Suryakant%20Patil/Documents/Projects/wms-main/components/attendance/punch-card.tsx) so rapid consecutive clicks are ignored while a punch mutation is pending.
   - **Fix (Server Cooldown)**: In [`lib/attendance/record-punch.ts`](file:///c:/Users/Suryakant%20Patil/Documents/Projects/wms-main/lib/attendance/record-punch.ts), added a cooldown check comparing `last.loggedAt` against `ATTENDANCE_PUNCH_COOLDOWN_SECONDS` (default: 120 seconds / 2 minutes). Rejects punches attempted within the cooldown with `"Please wait Xm Ys before recording another punch."`.

## Changes

- `lib/attendance/record-punch.ts`:
  - Added `DEFAULT_PUNCH_COOLDOWN_SECONDS = 120` and `getPunchCooldownSeconds()`.
  - Added elapsed time calculation and friendly remaining countdown error in `validateNextPunch()`.
  - Scoped same-kind `"in"` blocking to `last.logDate === logDate`.
- `components/attendance/punch-card.tsx`:
  - Added `isSubmittingRef` guard in `punch(kind)` with `finally { isSubmittingRef.current = false; }` to debounce rapid client-side clicks.

## Database and migrations

None. No database migrations, schema alterations, or SQL scripts required.

## Security and authorization

No permission models altered. PII-compliant: uses existing synthetic records and system dates without hardcoding identities.

## Testing

- Passed: `npx vitest run tests/unit/forgotten-logout.test.ts tests/unit/attendance-status.test.ts` (36/36 tests passed).
- Preview build verified: Vercel deployment succeeded without errors.

## Preview Deployment

- Preview URL: `https://altus-dooibu9cf-altus-corp1.vercel.app`
- Inspect URL: `https://vercel.com/altus-corp1/altus-os/8jvsjEDBhXkBraGiq5uw7Ls7GADp`
- Ready State: `READY`
