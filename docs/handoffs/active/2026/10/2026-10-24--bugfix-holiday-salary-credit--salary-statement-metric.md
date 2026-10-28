# Paid Holiday Metric, Pre-15-Oct Absence Weekly Target & Attended Leave Punches

- **Date:** 2026-10-28
- **Branch:** `bugfix/holiday-salary-credit`
- **Topic:** Paid Holiday visibility, Pre-15-Oct Absence Weekly Target Deduction, and Attended Leave Punches

## Objective
1. Ensure declared holidays are explicitly visible as paid days on the Salary Statement Attendance & Salary Calculation summary, resolving ambiguity around whether holidays are counted in monthly salary.
2. For dates prior to 15 October 2026, ensure an absent day (`A`) deducts 9 hours from the week's 54-hour target goal and required hours, preventing an absent day from compounding into an unfulfillable weekly deficit.
3. If an employee has an approved leave request (e.g. LWP or PL) on a day but actually arrives at the office and punches in/out, their worked punches must take precedence so their work hours and attendance credit are not discarded.

## Changes Made
- Modified [components/salary/salary-statement.tsx](file:///c:/Users/Suryakant%20Patil/Documents/Projects/wms-main/components/salary/salary-statement.tsx) to explicitly include `["Paid Holidays", String(attendance.holiday)]` in the Attendance & Salary Calculation pairs summary.
- Modified [lib/attendance/hour-balance.ts](file:///c:/Users/Suryakant%20Patil/Documents/Projects/wms-main/lib/attendance/hour-balance.ts) in `reconcileMonth`: for dates `< "2026-10-15"`, absent days (`code === "A"`) do not count towards `expectedDays`, reducing the weekly target by 9h per absence.
- Modified [lib/attendance/payroll-month.ts](file:///c:/Users/Suryakant%20Patil/Documents/Projects/wms-main/lib/attendance/payroll-month.ts): aligned `requiredElapsedMinutes` to deduct pre-15-Oct absent days, keeping required hours identical across views.
- Modified [lib/attendance/status.ts](file:///c:/Users/Suryakant%20Patil/Documents/Projects/wms-main/lib/attendance/status.ts): allowed actual worked punches on an approved leave day to take precedence over unworked leave status, awarding worked time and proper attendance grade.
- Added test coverage in [tests/unit/october-attendance-policy.test.ts](file:///c:/Users/Suryakant%20Patil/Documents/Projects/wms-main/tests/unit/october-attendance-policy.test.ts) and [tests/unit/leave-payroll-chain.test.ts](file:///c:/Users/Suryakant%20Patil/Documents/Projects/wms-main/tests/unit/leave-payroll-chain.test.ts).

## Database & Migration Impact
- **None**. Pure calculation and UI display enhancement; no database schema, migrations, or data writes.

## Preview Deployment
- **Deployment ID:** `dpl_34n23XFgoX5hkXfhdYzu5cQrawsf`
- **Preview URL:** https://altus-ieulehtcv-altus-corp1.vercel.app/my-salary/statement
- **Status:** `Ready`
- **PR:** [#32](https://github.com/Altus-corp/Altus-OS/pull/32)

## Testing & Verification
- `pnpm test tests/unit/leave-payroll-chain.test.ts` passed (13/13 tests).
- `pnpm test tests/unit/leave-half-days.test.ts` passed (21/21 tests).
- `pnpm test tests/unit/salary-statement-render.test.tsx` passed (21/21 tests).
- `pnpm test tests/unit/october-attendance-policy.test.ts` passed (7/7 tests).
- `pnpm test tests/unit/payroll-month.test.ts` passed (23/23 tests).
- `pnpm test tests/unit/daily-salary-report.test.ts` passed (77/77 tests).
- `pnpm test tests/unit/daily-salary-model.test.ts` passed (42/42 tests).
- `pnpm test tests/unit/salary-slip-pdf.test.ts` passed (36/36 tests).
