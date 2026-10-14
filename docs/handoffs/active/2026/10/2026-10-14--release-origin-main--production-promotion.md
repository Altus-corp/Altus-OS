# Production promotion: origin/main to fork/main

- Date: 2026-10-14
- Branch: `bugfix/production-leak-remediation`
- Objective: Review and promote the verified Development Repository head to the Production Repository through a pull request.
- Status: Leak-check remediation implemented; release remains pending review, CI, and explicit production promotion.

## Approved source and ancestry

- Development repository: `localaltuscorp-os/wms-local`
- Approved development commit: `4b49f4be3345aa7165fe7b9737f39bf4425dcb3a`
- Production repository: `localaltuscorp-os/Altus-OS`
- Production base at preparation: `2aad0b9d8e466842abf15585c771fce5d20bc2aa`
- Ancestry: the production base is an ancestor of the approved development commit.
- Initial delta: 93 commits, 172 files, 5,368 insertions, and 1,142 deletions.

## Release contents

The release includes attendance and salary policy corrections, salary reporting and reconciliation, task/goal/project-plan updates, HR policy authoring, SMTP delivery with Resend fallback, authorization fixes, dashboard/navigation updates, and production build configuration changes.

## Database and migrations

- `db/migrations/0268_ensure_outstanding_product_display_name.sql`: additive, idempotent optional billing display-name column.
- `db/migrations/0269_attendance_integrity_fields.sql`: additive, idempotent attendance integrity metadata columns.
- No destructive migration was identified in this release delta.

Apply migrations through the approved production migration process before relying on the corresponding application behavior. Verify both schemas after application.

## Validation

- GitHub Development Repository check `test`: passed on the approved development SHA.
- `pnpm install --frozen-lockfile`: passed.
- `pnpm typecheck`: default Node heap exhausted memory before diagnostics.
- `pnpm exec cross-env NODE_OPTIONS=--max-old-space-size=8192 tsc --noEmit`: passed.
- `pnpm test`: passed; 5,373 tests passed and 34 skipped across 413 files.
- Production Webpack build: completed with synthetic build-only database/Supabase values; the first attempt without configuration compiled and then failed environment validation.
- `pnpm check:leaks`: now passes after correcting the checker to distinguish route-local externals and the global Sentry instrumentation entry from shared chunks. PGlite and `drizzle-orm/pglite` remain zero, and PGlite NFT traces remain zero.
- Function measurement: 535 functions, 3.99 GB traced total against the 10 GB allowance; the largest function is 88.9 MB.
- Targeted ESLint for `scripts/measure-functions-storage.mjs`: passed.
- Full typecheck and test runs could not complete in this isolated worktree because the shared dependency links are incomplete and the commands timed out; do not treat them as passed.

## Known issues and remaining work

1. Confirm the latest pull-request head SHA passes the required GitHub `test` check.
2. Re-run full typecheck/tests in a complete install or CI environment.
3. Confirm production SMTP settings or intentionally retain the Resend fallback.
4. Review attendance, payroll, preview OTP bypass, and authorization behavior before approval.

## Deployment and rollback

- Creating this pull request does not authorize merge, migration execution, or deployment.
- Deploy only after explicit release-owner approval and all blockers are cleared.
- Application rollback: redeploy production base `2aad0b9d8e466842abf15585c771fce5d20bc2aa`.
- Database rollback: migrations 0268 and 0269 are additive. Prefer leaving the nullable columns in place during application rollback; dropping them requires a separately reviewed migration and data-impact check.
