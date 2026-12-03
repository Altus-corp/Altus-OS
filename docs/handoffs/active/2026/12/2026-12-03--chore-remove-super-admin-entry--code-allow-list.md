# Remove one person from the code-level super-admin list

- **Date:** 2026-12-03
- **Branch:** `chore/remove-rohan-super-admin` (from `origin/main` at `f97a8840`)
- **Status:** Change made. Pull request not yet merged or deployed.

## Objective

Remove one person from super-admin status, as requested by the account owner.

## Summary

- The code-level super-admin list `SUPER_ADMIN_EMAILS` in `lib/auth/super-admin.ts` held two addresses. One entry is removed. The other remains.
- Super-admin status here is a code list, not a database record. The database super-admin table (`super_admin_grants`) does not include this person.

## Effects of removing the entry

- Can no longer change admin status on employee records (`requireSuperAdmin` checks).
- Is no longer treated as a super-admin by the appraisal screens and the appraisal score API (both read the same list).
- Is no longer included in the HR confirmations cron, which sends its reminders to the people on this list.
- Keeps their six Hidden Role grants. Those are stored in the database and are not changed by this PR.

## Files changed

- `lib/auth/super-admin.ts`: one entry removed.
- Handoff file (this document).

## Database

- None. No database rows were changed.

## Authorization

- Previous: the listed person had code-level super-admin status.
- New: that status is removed. Their Hidden Role grants are unchanged.

## Testing

- 11 related unit test files, 219 tests: all pass (`pnpm vitest run` on the files that import `lib/auth/super-admin`, plus `security-roles`).
- `pnpm typecheck` (with `NODE_OPTIONS=--max-old-space-size=8192`): 0 errors.
- Lint on changed files: clean.
- Test updates: the list test now expects two addresses; the billing, incentive and HR-intake tests use a remaining super-admin from the list, or assert the HR-intake grant is kept.

## Known issues / remaining work

- Decide separately whether the six Hidden Role grants should also be removed.
- The migration `db/migrations/0238_security_role_grants.sql` seeded grants for this address. It has already run and is not changed here.

## Rollback

- Re-add the entry in `SUPER_ADMIN_EMAILS` and redeploy.
