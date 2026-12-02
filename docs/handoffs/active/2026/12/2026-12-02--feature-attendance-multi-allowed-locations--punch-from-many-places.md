# Attendance: many allowed punch locations per person (no count limit)

- **Date:** 2026-12-02
- **Branch:** `feature/attendance-multi-allowed-locations` (from `origin/main` at `4e246210`)
- **Status:** Implemented and locally verified. Pull request not yet opened.

## Objective

A person must be able to punch in and out from several places (for example home plus two client sites). The number of places is not capped. Access is granted from the Hidden Roles panel (`/admin/security-roles`), by a database Super Admin.

## Before

- The `employee_allowed_locations` table (migration `0272`) allowed one extra location per employee. A unique index on `employee_id` enforced this.
- A punch passed if it was inside the office radius or inside that one location.
- The Hidden Roles panel showed "+ Allow Location" and then Edit/Remove for that single row.

## After

- Migration `0275` drops the unique constraint. The non-unique index on `employee_id` stays. Existing rows are kept unchanged.
- A person can have any number of extra locations. Each is its own row, added and removed by row ID.
- A punch passes if it is inside the office radius or inside **any** of the person's locations. The first match wins.
- If the punch fails, the error names the nearest registered location.
- The Hidden Roles panel lists each person's locations. The "Locations (n)" button opens a dialog that lists them, with a remove button per row, and an add form.
- Removal is scoped to the person: a location ID only deletes a row that belongs to that employee.

## Files changed

- `db/migrations/0275_employee_allowed_locations_multiple.sql` (new): drops the unique constraint.
- `db/schema.ts`: removed the unique index from `employeeAllowedLocations`.
- `lib/attendance/allowed-locations.ts`: `getEmployeeAllowedLocations` (list), `addEmployeeAllowedLocation` (insert, no conflict update), `removeEmployeeAllowedLocation(locationId, employeeId)`.
- `lib/attendance/record-punch.ts`: `resolvePunchGeofence` takes an array of extra locations.
- `app/(app)/attendance/actions.ts` and `app/api/mobile/attendance/punch/route.ts`: pass the list to the geofence check.
- `app/(admin)/admin/security-roles/actions.ts`: add and remove actions. Still guarded by `hasDatabaseSuperAdminGrant`.
- `components/admin/security-roles-panel.tsx`: list, add and remove per person. Uses `router.refresh()` after changes so rows get real IDs.
- Tests: `tests/unit/overnight-geofence-allowance.test.ts` (updated calls, and two new cases for several locations), `tests/unit/punch-anywhere.test.ts` (updated call text).

## Authorization

- **Who can grant or change locations:** only database-backed Super Admins, as before. The page and every action check `hasDatabaseSuperAdminGrant`.
- **Unchanged:** the "Punch From Anywhere" role (`attendance_punch_anywhere`) still bypasses the geofence entirely.
- **Changed:** a person can now be allowed at several specific places, instead of one.

## Database

- Migration `0275`: `ALTER TABLE employee_allowed_locations DROP CONSTRAINT IF EXISTS employee_allowed_locations_employee_id_uniq`.
- Additive in effect: nothing is deleted or backfilled. It is idempotent.
- Apply through the normal migration process. Do not run it casually against production.

## Testing

- `pnpm typecheck` (with `NODE_OPTIONS=--max-old-space-size=8192`): 0 errors.
- Targeted tests (`overnight-geofence-allowance`, `punch-anywhere`, `security-roles`, `face-gate`): 35 of 35 pass.
- `pnpm lint` on the changed files: 0 errors. One warning (`setMounted` in the panel) is pre-existing on `main`.
- `pnpm test` (full unit suite): 5527 pass, 2 fail. Both failures are in `tests/unit/display-scale-no-zoom.test.tsx`, which this change does not touch. The branch base is `origin/main`, so these are pre-existing there too.
- Not run: integration tests, `pnpm build`, `pnpm check:leaks`, and any browser or device test of the panel or the punch flow.

## Known issues / remaining work

- Check the Hidden Roles panel in a browser: add two locations for a test person, then remove one.
- Check a punch from each location on a phone, and from outside all of them.
- The panel shows extra locations per person. It does not yet show a total count across the company.

## Rollback

- Remove the extra rows from the panel, or revert the commit. Re-adding the unique constraint would fail if a person already has more than one row, so clean up first.
