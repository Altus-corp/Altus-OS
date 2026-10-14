# Production promotion: origin/main to fork/main

- Date: 2026-10-14
- Branch: `release/origin-main-2026-10-14`
- Objective: Review and promote the verified Development Repository head to the Production Repository through a pull request.
- Status: Blocked pending production bundle leak remediation and successful replacement validation.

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
- `pnpm check:leaks`: failed. PGlite and `drizzle-orm/pglite` were both zero, but the scan reported `firebase-admin` in 97 files, `pdfkit` in 61 files, and Chromium/Puppeteer in 14 files each.

## Known issues and remaining work

1. Do not merge while `pnpm check:leaks` is failing.
2. Scope the four reported server dependencies to only the functions that require them.
3. Run a fresh production build followed by `pnpm check:leaks` and require exit code zero.
4. Confirm the latest pull-request head SHA passes the required GitHub `test` check.
5. Confirm production SMTP settings or intentionally retain the Resend fallback.
6. Review attendance, payroll, preview OTP bypass, and authorization behavior before approval.

## Deployment and rollback

- Creating this pull request does not authorize merge, migration execution, or deployment.
- Deploy only after explicit release-owner approval and all blockers are cleared.
- Application rollback: redeploy production base `2aad0b9d8e466842abf15585c771fce5d20bc2aa`.
- Database rollback: migrations 0268 and 0269 are additive. Prefer leaving the nullable columns in place during application rollback; dropping them requires a separately reviewed migration and data-impact check.
