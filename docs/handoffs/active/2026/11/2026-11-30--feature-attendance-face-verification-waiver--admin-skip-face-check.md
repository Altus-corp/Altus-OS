# Attendance: admin waiver for the face check (GPS-only punching)

- **Date:** 2026-11-30
- **Branch:** `feature/attendance-face-verification-waiver` (from `origin/main`)
- **Status:** Implemented and locally verified. Pull request opened; not merged.

## Objective

Some phones (for example 2 GB RAM devices) cannot run the in-browser face check. An admin needs to let a specific employee punch with GPS only. The default stays the same for everyone else.

## Summary

- A new per-employee column `face_verification_waived` (default `false`) is set by an admin in the Employee Master, in the Attendance section, under "Skip Face Verification".
- The server punch action (`app/(app)/attendance/actions.ts`) uses a pure helper, `evaluateFaceGate` (`lib/attendance/face-gate.ts`):
  - Not waived: the face distance must be below `0.52`, as before.
  - Waived: the face check is skipped and the punch is recorded as `gps_only`. The geofence still applies. A matching face sent with the punch is still recorded as `biometric`.
- The punch card (`components/attendance/punch-card.tsx`) skips the face modal for waived employees. This is a UI convenience only. The server enforces the rule.

## Files changed

- `db/migrations/0274_employee_face_verification_waiver.sql` (new): adds the column.
- `db/schema.ts`: `faceVerificationWaived` on `employees`.
- `lib/attendance/face-gate.ts` (new): the gate decision and the `0.52` threshold.
- `app/(app)/attendance/actions.ts`: uses the gate; the old inline check is removed.
- `app/(app)/attendance/page.tsx`: passes the flag to the punch card.
- `components/attendance/punch-card.tsx`: skips the modal when waived.
- `lib/validators/employee.ts`: accepts `faceVerificationWaived` in `EditEmployeeSchema`.
- `app/(admin)/admin/employees/actions.ts`: writes the field; audit label added.
- `lib/employees/master-query.ts`, `components/admin/employee-master/workspace.tsx`: read and show the toggle.
- `lib/auth/dev-bypass.ts`, `tests/fixtures/tasks.ts`: default value added to the fixtures.
- `tests/unit/face-gate.test.ts` (new): 8 tests for the gate.

## Authorization

- **Before:** every web punch required a face match.
- **After:** an employee with the flag set punches with GPS only.
- **Who can set the flag:** `editEmployee` is guarded by `requireAdmin()`, so only admins can change it. The employee cannot change their own flag.
- **Not changed:** the geofence check still runs for everyone. Punches for waived employees are recorded as `gps_only`, so reports can tell them apart.

## Database

- Migration `0274` adds `employees.face_verification_waived boolean NOT NULL DEFAULT false`.
- Additive and idempotent. Existing employees keep the face check, so behaviour is unchanged on deploy.
- Apply with the existing migration process (`scripts/apply-all-migrations.ts`). Do not run it against production casually.

## Testing

- `pnpm vitest run tests/unit/face-gate.test.ts`: 8 of 8 passed.
- `pnpm typecheck` (with `NODE_OPTIONS=--max-old-space-size=8192`, because the default heap runs out): 0 errors.
- `pnpm lint` on the changed files: clean.
- `pnpm test` (full unit suite): 5524 passed, 2 failed. Both failures are in `tests/unit/display-scale-no-zoom.test.tsx`, which this change does not touch. I have not yet confirmed they also fail on `origin/main`.
- Not run: `pnpm test:integration`, `pnpm build`, `pnpm check:leaks`, and any browser or device test of the punch flow.

## Known issues / remaining work

- Confirm the two `display-scale-no-zoom` failures also happen on `origin/main`.
- Device test on a low-memory phone: a waived employee should punch with no modal, and the record should show `gps_only`.
- The face-check branches (`bugfix/attendance-face-*`) still need to be merged. They also touch `punch-card.tsx` and the face modal, so expect conflicts.
- The local, untracked edits to the face modal from earlier work (lazy SSD load, throttling, model release) were not carried into this branch.

## Rollback

- Set `face_verification_waived = false` for the affected employees (through the Employee Master), or revert the commit. The column can stay in place.
