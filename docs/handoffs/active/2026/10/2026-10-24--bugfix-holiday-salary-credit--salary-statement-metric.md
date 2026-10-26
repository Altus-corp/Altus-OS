# Paid Holiday Metric & Pre-15-Oct Absence Weekly Target Adjustment

- **Date:** 2026-10-26
- **Branch:** `bugfix/holiday-salary-credit`
- **Topic:** Paid Holiday visibility on Salary Statement & Pre-15-Oct Absence Weekly Target Deduction

## Objective
1. Ensure declared holidays are explicitly visible as paid days on the Salary Statement Attendance & Salary Calculation summary, resolving ambiguity around whether holidays are counted in monthly salary.
2. For dates prior to 15 October 2026, ensure an absent day (`A`) deducts 9 hours from the week's 54-hour target goal and required hours, preventing an absent day from compounding into an unfulfillable weekly deficit.

## Changes Made
- Modified [components/salary/salary-statement.tsx](file:///c:/Users/Suryakant%20Patil/Documents/Projects/wms-main/components/salary/salary-statement.tsx) to explicitly include `["Paid Holidays", String(attendance.holiday)]` in the Attendance & Salary Calculation pairs summary.
- Modified [lib/attendance/hour-balance.ts](file:///c:/Users/Suryakant%20Patil/Documents/Projects/wms-main/lib/attendance/hour-balance.ts) in `reconcileMonth`: for dates `< "2026-10-15"`, absent days (`code === "A"`) do not count towards `expectedDays`, reducing the weekly target by 9h per absence.
- Modified [lib/attendance/payroll-month.ts](file:///c:/Users/Suryakant%20Patil/Documents/Projects/wms-main/lib/attendance/payroll-month.ts): aligned `requiredElapsedMinutes` to deduct pre-15-Oct absent days, keeping required hours identical across views.
- Added test coverage in [tests/unit/october-attendance-policy.test.ts](file:///c:/Users/Suryakant%20Patil/Documents/Projects/wms-main/tests/unit/october-attendance-policy.test.ts) verifying weekly target drops to 45h on pre-15-Oct absence.

## Database & Migration Impact
- **None**. Pure calculation and UI display enhancement; no database schema, migrations, or data writes.

## Preview Deployment
- **Deployment ID:** `dpl_34n23XFgoX5hkXfhdYzu5cQrawsf`
- **Preview URL:** https://altus-ieulehtcv-altus-corp1.vercel.app/my-salary/statement
- **Status:** `Ready`
- **PR:** [#32](https://github.com/Altus-corp/Altus-OS/pull/32)

## Testing & Verification
- `pnpm test tests/unit/salary-statement-render.test.tsx` passed (21/21 tests).
- `pnpm test tests/unit/october-attendance-policy.test.ts` passed (7/7 tests).
- `pnpm test tests/unit/payroll-month.test.ts` passed (23/23 tests).
- `pnpm test tests/unit/daily-salary-report.test.ts` passed (77/77 tests).
- `pnpm test tests/unit/daily-salary-model.test.ts` passed (42/42 tests).
- `pnpm test tests/unit/salary-slip-pdf.test.ts` passed (36/36 tests).
