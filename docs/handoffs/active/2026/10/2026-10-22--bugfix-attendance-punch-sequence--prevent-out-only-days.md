# Attendance punch sequence integrity

- Date: 2026-10-22
- Work item/branch: `bugfix/attendance-punch-sequence`
- Objective: Prevent self-service attendance from recording a checkout without a matching check-in.
- Status: Implemented, regression-tested, pushed, and deployed to Vercel Preview.

## Current behavior and root cause

The web action and mobile API both write through `insertPunchRow`. The shared writer enforced one punch per kind per employee/day, but it did not enforce order. A stale or crafted client could therefore create an `out` row before an `in` row. The attendance dashboard then showed an out-only, incomplete day like the reported screenshot.

The earlier forgotten-punch fix correctly prevents incomplete days from earning worked time, but it did not prevent the invalid row from being inserted.

## Change

- `lib/attendance/record-punch.ts`
  - Reads today's existing punch kinds through the existing retry/timeout infrastructure.
  - Rejects checkout unless today's check-in exists.
  - Preserves friendly duplicate check-in/check-out errors.
  - Refuses a new check-in when a legacy out-only row already exists and directs the employee to an attendance manager for correction.
- `tests/unit/attendance-punch-sequence.test.ts`
  - Guards the shared sequence check and verifies both web and mobile use the shared writer.

## Database and migrations

None. Existing malformed out-only rows are not rewritten automatically; an attendance manager must correct them through the existing audited attendance editor.

## Authentication and authorization

None. Current session, device, office-network, location, and attendance-management authorization remain unchanged.

## Testing

- `pnpm.cmd exec vitest run tests/unit/attendance-punch-sequence.test.ts tests/unit/attendance-status.test.ts tests/unit/forgotten-logout.test.ts`
  - Passed: 3 files, 31 tests.
- `$env:NODE_OPTIONS='--max-old-space-size=4096'; pnpm.cmd typecheck`
  - Blocked by an unrelated existing dirty-worktree error: `tests/unit/security-roles.test.ts(36,31)` expects `attendance_manage`, while the separately modified `lib/permissions/catalog.ts` type currently exposes only `account_unlock`.
- An earlier `pnpm.cmd test -- ...` invocation passed a literal `--` to Vitest, unintentionally started the full suite, and timed out with unrelated failures. It is not evidence against this change.

## Known issue requiring clarification

The reported repeated “first login/first logout” message is not changed here. This checkout contains a device-registration modal with “first login” wording, but no matching “first logout” message. Obtain a screenshot or the exact page/message before changing authentication or session behavior.

## Deployment and rollback

- GitHub CLI authentication was verified as `Altus-corp` before the preview push.
- Vercel CLI authentication was verified as `manan-8621`; this workspace is linked to the existing `altus-os` project.
- Code commit: `cff09b084a25ff14dbe9dd964cb486f0582f961d`
- Preview deployment: `dpl_BTwSPGKK3NkEkag2G969H8bL5bgn`
- Preview URL: `https://altus-8ph1basbu-altus-corp1.vercel.app`
- Vercel reported the deployment `READY`; the remote Next.js production build completed successfully with pre-existing NFT tracing warnings.
- Production was not deployed or promoted.
- Rollback is the removal of the sequence pre-read/check and its focused test; no data rollback is required.
