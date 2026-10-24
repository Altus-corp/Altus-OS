# Paid Holiday Metric in Salary Statement

- **Date:** 2026-10-24
- **Branch:** `bugfix/holiday-salary-credit`
- **Topic:** Paid Holiday visibility on Salary Statement

## Objective
Ensure declared holidays are explicitly visible as paid days on the Salary Statement Attendance & Salary Calculation summary, resolving ambiguity around whether holidays are counted in monthly salary.

## Changes Made
- Modified [components/salary/salary-statement.tsx](file:///c:/Users/Suryakant%20Patil/Documents/Projects/wms-main/components/salary/salary-statement.tsx) to explicitly include `["Paid Holidays", String(attendance.holiday)]` in the Attendance & Salary Calculation pairs summary.

## Database & Migration Impact
- **None**. Display enhancement only; no database schema, migrations, or data writes.

## Preview Deployment
- **Deployment ID:** `dpl_34n23XFgoX5hkXfhdYzu5cQrawsf`
- **Preview URL:** https://altus-ieulehtcv-altus-corp1.vercel.app/my-salary/statement
- **Status:** `Ready`
- **PR:** [#32](https://github.com/Altus-corp/Altus-OS/pull/32)

## Testing & Verification
- `pnpm test tests/unit/salary-statement-render.test.tsx` passed (21/21 tests).
- `pnpm test tests/unit/daily-salary-report.test.ts` passed (77/77 tests).
- `pnpm test tests/unit/daily-salary-model.test.ts` passed (42/42 tests).
- `pnpm test tests/unit/payroll-month.test.ts` passed (23/23 tests).
- `pnpm test tests/unit/salary-slip-pdf.test.ts` passed (36/36 tests).
