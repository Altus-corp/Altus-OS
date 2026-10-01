# Fork integration test gaps

Date: 2026-10-01

Status: not ready for production promotion until the listed checks are resolved.

## Objective

Record the validation gaps found after integrating the current contributor and
module-backup changes. This handoff is documentation only; it makes no
application, database, permission, or deployment change.

## Validation result

`pnpm test` exceeded a two-minute local command limit and reported failures in
these areas before the command ended:

- permission catalogue and guarded route-handler ownership;
- incentive eligibility and approval authorization expectations;
- control-panel and module-backup navigation expectations;
- salary statement rendering expectations;
- account lockout, API guard, operations-room, and filter-scope tests.

The guarded-route inventory reported 30 endpoints with a guard but no resolved
catalogue owner at the time of the run. Four were Letters endpoints; the
remaining endpoints span goals, HR, reports, training, profile, and module
backup flows.

## Required resolution order

1. Confirm the current capability-based authorization model is the intended
   model. Do not reintroduce identity-specific allowlists merely to satisfy old
   assertions.
2. Give each guarded endpoint an explicit owner, or document why it is safely
   module-agnostic. Do not add mappings that create unintended 403 responses.
3. Reconcile obsolete route assertions with the current Control Panel and
   Events surfaces; preserve only routes that actually exist or redirect.
4. Verify salary statement figures against the payroll engine and update either
   the implementation or its fixtures to that approved result.
5. Run the focused suites, then run the complete test suite without a short
   command timeout.

## Database and deployment

Migrations `0254` through `0262` are present in the contributor integration.
They were not executed during this validation. No production deployment or
production database operation is authorized by this handoff.

## Rollback

This documentation commit can be reverted independently. It has no runtime
effect.
