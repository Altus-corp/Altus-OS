# Former employee attendance — shown below Activity in Previous employees

- Date: 2026-11-16
- Work item / branch: `feature/former-employee-attendance` (from `origin/main` at `fa79d246`)
- Status: Implemented, tests passing; awaiting preview check and release approval.

## Objective

HR/accounts need a leaver's attendance to work out their final salary. Former
employees disappear from the attendance dashboard, so there was nowhere in the
app to see it. Admin → Employees → Previous employees → **View more** now shows
an **Attendance** box directly below **Activity**.

## Behaviour

- Month picker: from the exit month (last working day) back to the joining
  month, newest first, max 24 months.
- Counts: payable days, present, half day, absent, weekly off, holiday, paid
  leave, unpaid leave, comp-off, late, left early, hours worked; then a
  day-by-day list (status, in, out, hours).
- **Counted up to the last working day.** The grader is run with "today" = the
  last working day (or the real today if earlier), so later days come back as
  future, show as "After exit" and are not counted as absences.
- **Payable days** = `payrollMonthFor(...).payableDayValue`, the same pass the
  attendance dashboard's payroll block (and the salary engine) reads.
- Read-only. Works for anyone with `employment_status` former/anonymised; no
  employee identifiers are hard-coded.

## Files

- `lib/attendance/former-month.ts` (new) — pure: types, counting, month list.
- `lib/queries/former-attendance.ts` (new, server-only) — loads the employee,
  refuses non-former people, grades via `getEmployeeMonthStatus` +
  `payrollMonthFor`.
- `app/(admin)/admin/employees/offboarding-actions.ts` — `getFormerAttendance`
  server action (`requireAdmin`, same gate as `getFormerActivity`).
- `components/admin/previous-employees.tsx` — `FormerAttendance` box under Activity.
- `tests/unit/former-employee-attendance.test.ts` (new).

## Database / migrations

None. Reads `employees`, `attendance_logs`, leave/comp-off/holiday tables via
the existing grader.

## Security / access

No permission change. Same `requireAdmin()` gate as the existing Activity box.
The query returns nothing for current employees, so this is not a new route to
an active employee's attendance.

## Testing

- `npx vitest run tests/unit/former-employee-attendance.test.ts` — 5/5.
- With `attendance-status`, `attendance-status-b`, `payroll-month` — 4 files, 53 tests passed.
- `tsc --noEmit` (NODE_OPTIONS=--max-old-space-size=8192) — passed.
- eslint on changed files — clean.

## Known issues / remaining work

1. A person only appears in Previous employees once they are offboarded
   (`employment_status = former`). Someone who has done the exit interview but
   has not been offboarded is still an active employee — their attendance is on
   the normal attendance dashboard instead.
2. If no last working day is on file, the month list ends at the offboarding
   date and days are counted up to today.
3. View only — corrections still go through the attendance dashboard.

## Deployment and rollback

Code-only. Rollback = revert the commit / promote the previous production deployment.
