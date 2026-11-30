# Attendance: Hidden Role to waive the face check (GPS-only punching)

- **Date:** 2026-11-30
- **Branch:** `feature/attendance-face-verification-waiver` (from `origin/main`)
- **Status:** Implemented and locally verified. Pull request open; not merged.

## Objective

Some phones (for example 2 GB RAM devices) cannot run the in-browser face check. A Super Admin needs to let a specific employee punch with GPS only. Everyone else keeps the face check.

## Summary

- A new Hidden Role, `attendance_face_waiver` ("Face Verification Waiver", category Attendance, enforced), is defined in `lib/auth/security-roles-catalog.ts`.
- A Super Admin grants it to a person in the Hidden Roles panel (`/admin/security-roles`). Grants live in the existing database grants table, so no schema change is needed.
- The punch server action (`app/(app)/attendance/actions.ts`) calls `hasSecurityRole(me, "attendance_face_waiver")` and passes the result to `evaluateFaceGate` (`lib/attendance/face-gate.ts`):
  - Not granted: the face distance must be below `0.52`, as before.
  - Granted: the face check is skipped and the punch is recorded as `gps_only`. The geofence still applies. A matching face sent with the punch is still recorded as `biometric`.
- The attendance page (`app/(app)/attendance/page.tsx`) checks the same role and passes it to the punch card, which skips the face modal. This is a UI convenience only. The server enforces the rule.

An earlier version used a per-employee column and an Employee Master toggle. That was replaced in this branch by the Hidden Role, to match the existing permission pattern. The column and its migration were removed before this branch was merged, so this branch adds no database change.

## Files changed

- `lib/auth/security-roles-catalog.ts`: new role `attendance_face_waiver`.
- `lib/attendance/face-gate.ts` (new): the gate decision and the `0.52` threshold.
- `app/(app)/attendance/actions.ts`: uses the role check and the gate; the old inline check is removed.
- `app/(app)/attendance/page.tsx`: checks the role and passes it to the punch card.
- `components/attendance/punch-card.tsx`: skips the modal when waived.
- `tests/unit/face-gate.test.ts` (new): 8 tests for the gate.
- `tests/unit/security-roles.test.ts`: one test that the role is defined and enforced.

## Authorization

- **Before:** every web punch required a face match.
- **After:** a person holding `attendance_face_waiver` punches with GPS only.
- **Who can grant it:** only database-backed Super Admins. The Hidden Roles page and its grant actions already enforce this (`hasDatabaseSuperAdminGrant`, `mayGrantSecurityRoles`). Holders cannot grant themselves the role.
- **Not changed:** the geofence still applies to everyone. Waived punches are recorded as `gps_only`, so reports can tell them apart.
- **Test coverage:** `tests/unit/face-gate.test.ts` covers granted and not-granted cases. `tests/unit/security-roles.test.ts` covers the role definition.

## Database

- None. The role uses the existing grants table. Grant changes are written to the existing role-events table.

## Testing

- `pnpm typecheck` (with `NODE_OPTIONS=--max-old-space-size=8192`, because the default heap runs out): 0 errors.
- `pnpm vitest run tests/unit/face-gate.test.ts tests/unit/security-roles.test.ts tests/unit/punch-anywhere.test.ts`: 25 of 25 passed.
- `pnpm lint` on the changed files: clean.
- `pnpm test` (full unit suite): 5525 passed, 2 failed. Both failures are in `tests/unit/display-scale-no-zoom.test.tsx`, which this change does not touch. Not yet confirmed whether they also fail on `origin/main`.
- Not run: `pnpm test:integration`, `pnpm build`, `pnpm check:leaks`, and any browser or device test of the punch flow.

## Known issues / remaining work

- Confirm the two `display-scale-no-zoom` failures also happen on `origin/main`.
- Device test on a low-memory phone: a person granted the role should punch with no modal, and the record should show `gps_only`.
- Grant the role through the Hidden Roles panel for the person who needs it. Nobody is granted by this change.
- The face-check branches (`bugfix/attendance-face-*`) still need to be merged. They also touch `punch-card.tsx` and the face modal, so expect conflicts.
- The local, untracked edits to the face modal from earlier work (lazy SSD load, throttling, model release) were not carried into this branch.

## Rollback

- Remove the role from the person in the Hidden Roles panel, or revert the commit.
