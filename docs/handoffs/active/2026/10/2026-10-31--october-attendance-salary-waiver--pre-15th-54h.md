# October 2026 pre-15th 54-hour attendance salary waiver

- Date: 2026-10-31
- Work Item / Branch: `feature/october-attendance-salary-waiver`
- Status: Complete and verified against unit tests; ready for preview deployment.

## Objective
Restore forgiven half-day values into `payableDayValue` for full-time employees when the week meets or exceeds the 54-hour weekly requirement before 15 October 2026.

## Background & Problem
For full-time employees, the weekly reconciliation engine marks weeks meeting 54 hours as `deviationsWaived` and absorbs half-day deductions (`waiverAbsorbed`). However, in `payrollMonthFor()`, the `octoberFullTimePolicy` flag zeroed out `forgivenHalfDayValue` across the entire month of October 2026. This caused employees with satisfied 54-hour weeks on or before 15 October to lose half a day's base salary (e.g., Saturday 10-Oct left early).

## Changes Made
1. **`lib/attendance/payroll-month.ts`**:
   - For `octoberFullTimePolicy`, calculate `absorbedBefore15th` for days prior to 15 October 2026 (`logDate < "2026-10-15"`) that had code `H/D` in weeks where `deviationsWaived` was satisfied.
   - Credit `forgivenHalfDayValue` by `absorbedBefore15th * HALF_DAY_SALARY_FRACTION`, elevating the payable day value back to 1.0 day for those absorbed half-days.
2. **`tests/unit/october-attendance-policy.test.ts`**:
   - Added unit test asserting that a week meeting 55h with 1 half-day before 15 October yields a full `payableDayValue` of 7.0 (including weekly off).

## Verification
- `npx vitest run tests/unit/daily-salary-model.test.ts` (42 tests passed).
- `npx vitest run tests/unit/october-attendance-policy.test.ts` (8 tests passed).
- `npx eslint lib/attendance/payroll-month.ts tests/unit/october-attendance-policy.test.ts` (Clean, 0 errors/warnings).

## Next Steps
- Push feature branch `feature/october-attendance-salary-waiver` to `origin` for preview deployment review.
