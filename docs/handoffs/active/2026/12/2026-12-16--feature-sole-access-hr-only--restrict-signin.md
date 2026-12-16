# Sole access: only two listed people can sign in, and they see only HR

- **Date:** 2026-12-16
- **Branch:** `feature/sole-access-hr-only` (from `origin/main` at `f97a8840`)
- **Status:** Built and tested locally. Preview deployment only. Not merged. Not deployed to production.

## Objective

By explicit instruction from the account owner: only two listed employees can sign in, and each can see only the HR room, with no admin, Super Admin, or other room access. The IDs are hardcoded by that instruction (`lib/auth/sole-access.ts`). Super Admin status does not override the limit. Cron jobs and the mobile app's own token login are not restricted.

## What changes

- `lib/auth/sole-access.ts` (new): the list, the room (`hr`), and the on/off switch (`SOLE_ACCESS_ENABLED`).
- `lib/auth/current.ts`: `getSignedInEmployee` treats anyone not on the list as signed out.
- `lib/auth/workspace-access.ts`: a listed employee gets no admin, Super Admin, department, or matrix rights. Their only room is `hr`.
- `lib/workspaces.ts`: `canAccessWorkspace` allows only the sole-access room, ahead of every other rule.
- `app/(app)/layout.tsx`: any page outside `hr`, including pages that belong to no room, redirects to `/hr`.
- `app/(admin)/admin/layout.tsx`: the admin area redirects to `/hr`.
- `tests/unit/sole-access.test.ts` (new): the room rule, with synthetic input.

## Not covered (known gaps)

- Server actions and route handlers that do not call `requireWorkspace` are not restricted by the layout redirects. A listed person could still call them directly.
- The mobile app's token login (`lib/auth/mobile.ts`) is not restricted. This was accepted.
- Cron jobs use the cron secret, not a personal sign-in, and are not restricted.
- Other employees, including Super Admins and Manan, cannot sign in at all while the switch is on.

## Database

- None. No rows are read or written. The list is in code.

## Testing

- `pnpm vitest run tests/unit/sole-access.test.ts`: 2 of 2 pass.
- `pnpm typecheck`: exit 0.
- `pnpm test`: 5529 pass. The 2 failures are the existing `display-scale-no-zoom` tests, which fail on `main` too.
- Lint on changed files: clean.
- Not yet done: a route-by-route check as each of the two listed people, on preview.

## Rollback

- Set `SOLE_ACCESS_ENABLED` to `false` and redeploy, or revert the commit.
