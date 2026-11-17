# Former employee attendance — shown below Activity in Previous employees

- Date: 2026-11-16
- Work item / branch: `feature/former-employee-attendance` (from `origin/main` at `fa79d246`)
- Status: Implemented and tested; ready for preview and release approval.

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

### Salary section

- **Priced by the same engine as Generate Salary.** `buildMonthInputRow` +
  `computeForRow`, identical to active payroll runs. Leavers don't appear in
  `listSalaryProfiles`, so this panel prices them directly.
- **Payment term by worker type:** Full Time → "Per day", project/remote
  retainer → "Fixed monthly fee", interns/part-time/shifts → "Hourly".
- **Hourly rate rule:** An hourly leaver leaving on the 20th who worked every
  hour should be paid at the full month's rate, not an inflated per-day rate.
  The rate comes from `fullMonthTargetHours()` (the whole month graded to its
  end or today if earlier). The number of hours *paid* stops at the last
  working day.
- **Salary visibility:** `isFinanceViewer` (any admin, super-admin, or Accounts
  department). The panel itself is admin-only, so in practice every admin who
  can open it sees the salary figures. Owner accepted this on 2026-11-17.
- **Paid status:** If the month's salary run is already marked paid, a green
  "Already marked paid in Salary" line shows. An unpaid run on file is NOT
  shown (owner asked for that line to be removed, 2026-11-17).
- **Historical months:** Months before 2026-09 were priced from a frozen HR
  sheet (via the Salary module) and are skipped here — a note directs viewers
  to that module instead.
- **Missing profile / amounts:** If a person has no profile or the profile has
  no amount for their payment term, a note replaces the figures.

## Files

- `lib/attendance/former-month.ts` (new) — pure: types (`FormerAttendanceDay`,
  `FormerAttendanceCounts`, `FormerSalaryMonth`, `FormerAttendanceMonth`),
  `PAYMENT_TERM_LABEL` (payment term by basis), counting via
  `summarizeFormerDays`, month list via `formerAttendanceMonths`.
- `lib/queries/former-attendance.ts` (new, server-only) — loads the employee,
  refuses non-former people, grades via `getEmployeeMonthStatus` +
  `payrollMonthFor`. Prices via `priceFormerMonth`, which calls the salary
  builder and engine. Implements `fullMonthTargetHours()` rule for hourly pay.
- `lib/queries/salary.ts` — refactored: extracted `salaryProfileQuery()` and
  `toSalaryProfileRow()` mapper to unify the select; added `getSalaryProfileFor()`
  (read one person's profile whether active or not, for leavers).
- `lib/salary/generate.ts` — refactored: extracted `toRowPayroll()`,
  `MonthAttendanceForPay` interface, and `buildMonthInputRow()` async helper so
  both Generate Salary and the former-employee panel call the same builder and
  price identically.
- `app/(admin)/admin/employees/offboarding-actions.ts` — added
  `getFormerAttendance` server action (`requireAdmin`, includes salary only if
  `isFinanceViewer`).
- `components/admin/previous-employees.tsx` — added `FormerSalary` component
  (shows payment term, monthly/hourly/fixed basis, rate, units, gross,
  deductions, net, and paid status); added `FormerAttendance` box under
  Activity with month selector and day table.
- `tests/unit/former-employee-attendance.test.ts` (new) — 5 tests covering
  `summarizeFormerDays` and `formerAttendanceMonths`.

## Database / migrations

None. Reads `employees`, `attendance_logs`, leave/comp-off/holiday tables via
the existing grader.

## Security / access

- Attendance: Same `requireAdmin()` gate as the existing Activity box. The query
  returns nothing for current employees, so this is not a new route to an active
  employee's attendance.
- Salary: gated by `isFinanceViewer()`, which admits every admin, super-admins
  and the Accounts department, the same rule as the /salary module. Because the
  panel is admin-only, every viewer of the panel sees the salary figures.

## Testing

- `npx vitest run tests/unit/former-employee-attendance.test.ts` — 5/5 passed.
- Salary / payroll / attendance / former suites (23 files, 475 tests) — all passed.
- Full unit suite — 419/420 files passed; 2 pre-existing unrelated failures in
  display-scale-no-zoom.test.tsx (not part of this work).
- `tsc --noEmit` (NODE_OPTIONS=--max-old-space-size=8192) — no errors.
- eslint on changed files — clean.

## Known issues / remaining work

1. A person only appears in Previous employees once they are offboarded
   (`employment_status = former`). Someone who has done the exit interview but
   has not been offboarded is still an active employee — their attendance is on
   the normal attendance dashboard instead.
2. If no last working day is on file, the month list ends at the offboarding
   date and days are counted up to today.
3. View only — corrections still go through the attendance dashboard.
4. **Professional tax (PT):** PT (₹200) is charged in full in the exit month per
   the salary engine logic. This is not leaver-specific; it's the existing rule.
   If that behaviour needs to change for leavers, it's a separate engine fix.

## Deployment and rollback

Code-only. Rollback = revert the commit / promote the previous production deployment.

## Production release (2026-11-17)

- Approval: owner reviewed preview `https://altus-nq0i3h1ce-altus-corp1.vercel.app`, asked for the unpaid salary-run line to be removed, then asked to push to production.
- Change before release: `5edacf84` (only an already-paid run is shown; handoff access wording corrected).
- `origin/main` (`8e156983`, face-check fixes #54/#56) merged into the branch without conflicts (`c6bcb6b0`), then `main` fast-forwarded `8e156983..c6bcb6b0`. No force-push.
- Checks: `tsc --noEmit` clean; eslint on changed files clean; vitest former-employee + salary/payroll + face-liveness + proxy suites (19 files, 453 tests) passed; `pnpm check:leaks` clean (0 PGlite traces). The local `pnpm build` compiled but stopped at page-data collection because this machine has no env vars; the Vercel production build succeeded.
- Deployed `c6bcb6b0` with `vercel deploy --prod` → `https://altus-lm8qxf6bi-altus-corp1.vercel.app`, serving `os.altuscorp.in` (Ready, `/login` HTTP 200).
- Database: none.
- **Rollback**: `vercel promote altus-88rw8ftb8-altus-corp1.vercel.app` (dpl_CPLC7fYbXZyrb7q2vBxxMc1br3No, previous production), then revert `c6bcb6b0`'s feature commits on `main` if needed.
