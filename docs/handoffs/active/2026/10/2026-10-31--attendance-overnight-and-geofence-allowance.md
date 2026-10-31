# 2026-10-31 — Overnight Shift Permission and Secondary Geofence Allowance

## Context & Objectives
1. **Permission-based Overnight Shifts**:
   - Add permission `"attendance_overnight_shift"` ("Overnight Shift Permission") under category `"Attendance"`, managed from the Super Admin Hidden Roles panel (`/admin/security-roles`).
   - Exempt employees with this role from the nightly 23:59 auto-close cron (`/api/cron/attendance-autoout`), allowing overnight work sessions across midnight.
   - For early morning punches (before `06:00 AM`), attribute the punch (`logDate`) to the previous calendar day when an open session or check-out belongs to that overnight shift.
2. **Person-Specific Secondary Geofence Allowance**:
   - Support one designated secondary geofence location per employee (e.g. Home, Field Office) configured with coordinates (latitude, longitude, radius).
   - An employee can punch attendance from the **Office Geofence OR their configured secondary allowed location**.
   - Admin can configure and remove this allowance per person directly from the Hidden Roles / Security Roles page (`/admin/security-roles`).

---

## Changes Made
- **Database Schema & Migrations**:
  - Created migration [0272_employee_allowed_locations.sql](file:///C:/Users/Suryakant%20Patil/Documents/Projects/wms-main/.worktrees/attendance-overnight-geofence/db/migrations/0272_employee_allowed_locations.sql) creating table `employee_allowed_locations` with unique constraint on `employee_id`.
  - Added table definition `employeeAllowedLocations` and type in [db/schema.ts](file:///C:/Users/Suryakant%20Patil/Documents/Projects/wms-main/.worktrees/attendance-overnight-geofence/db/schema.ts).
- **Security Roles Catalog & Predicates**:
  - Added `"attendance_overnight_shift"` to `SECURITY_ROLES` and `SECURITY_ROLE_DEFS` in [lib/auth/security-roles-catalog.ts](file:///C:/Users/Suryakant%20Patil/Documents/Projects/wms-main/.worktrees/attendance-overnight-geofence/lib/auth/security-roles-catalog.ts).
  - Added helper `mayWorkOvernightShift(employee)` in [lib/auth/security-roles.ts](file:///C:/Users/Suryakant%20Patil/Documents/Projects/wms-main/.worktrees/attendance-overnight-geofence/lib/auth/security-roles.ts).
- **Secondary Allowed Locations Service**:
  - Implemented [lib/attendance/allowed-locations.ts](file:///C:/Users/Suryakant%20Patil/Documents/Projects/wms-main/.worktrees/attendance-overnight-geofence/lib/attendance/allowed-locations.ts) with `getEmployeeAllowedLocation`, `listAllEmployeeAllowedLocations`, `setEmployeeAllowedLocation`, and `removeEmployeeAllowedLocation`. Supports Google Maps URLs and direct lat/lng coordinates via `parseMapsLink`.
- **Geofence & Punch Date Logic**:
  - Updated `resolvePunchGeofence()` in [lib/attendance/record-punch.ts](file:///C:/Users/Suryakant%20Patil/Documents/Projects/wms-main/.worktrees/attendance-overnight-geofence/lib/attendance/record-punch.ts) to evaluate whether a punch is inside either the office geofence OR the employee's secondary allowed location.
  - Added `resolvePunchLogDate()` in `record-punch.ts` to attribute punches before 06:00 AM to the previous day's shift for overnight shift holders.
  - Updated punch execution in [app/(app)/attendance/actions.ts](file:///C:/Users/Suryakant%20Patil/Documents/Projects/wms-main/.worktrees/attendance-overnight-geofence/app/(app)/attendance/actions.ts) and [app/api/mobile/attendance/punch/route.ts](file:///C:/Users/Suryakant%20Patil/Documents/Projects/wms-main/.worktrees/attendance-overnight-geofence/app/api/mobile/attendance/punch/route.ts).
- **Auto-Close Cron Exemption**:
  - In [app/api/cron/attendance-autoout/route.ts](file:///C:/Users/Suryakant%20Patil/Documents/Projects/wms-main/.worktrees/attendance-overnight-geofence/app/api/cron/attendance-autoout/route.ts), filtered out holders of `attendance_overnight_shift` so their sessions remain open across midnight.
- **Admin Security Roles UI & Server Actions**:
  - In [app/(admin)/admin/security-roles/actions.ts](file:///C:/Users/Suryakant%20Patil/Documents/Projects/wms-main/.worktrees/attendance-overnight-geofence/app/(admin)/admin/security-roles/actions.ts), added `saveAllowedLocationAction` and `removeAllowedLocationAction`.
  - In [app/(admin)/admin/security-roles/page.tsx](file:///C:/Users/Suryakant%20Patil/Documents/Projects/wms-main/.worktrees/attendance-overnight-geofence/app/(admin)/admin/security-roles/page.tsx) and [components/admin/security-roles-panel.tsx](file:///C:/Users/Suryakant%20Patil/Documents/Projects/wms-main/.worktrees/attendance-overnight-geofence/components/admin/security-roles-panel.tsx), added UI modal and action controls to set and remove secondary allowed geofences per employee.

---

## Verification & Testing
- `npx vitest run tests/unit/overnight-geofence-allowance.test.ts tests/unit/punch-anywhere.test.ts tests/unit/security-roles.test.ts tests/unit/attendance-punch-pairs.test.ts`:
  - 4 test files, 29 tests passed (0 failures).
- `npx tsc --noEmit` (with 8GB heap): Passed with 0 errors.

---

## Handoff & Rollback
- Migration `0272_employee_allowed_locations.sql` is forward-only, idempotent (`CREATE TABLE IF NOT EXISTS`), and does not affect existing production rows.
- Rollback can be done by reverting the code changes and dropping the table `employee_allowed_locations`.
