# Menu: hide Incentive room and Admin Approvals link

- **Date:** 2026-12-02
- **Branch:** `chore/hide-incentive-approvals-menu` (from `origin/main` at `4e246210`)
- **Status:** Implemented and tested locally. Pull request not yet opened.

## Objective

Hide two entries from the menu only:

1. The **Incentive** room in the top-bar workspace menu.
2. The **Approvals** link in the Admin panel's People section.

## Summary

- `lib/aura-rooms.ts`: `roomsFor` drops `incentive` from the top-bar list. A small list, `HIDDEN_FROM_MENU_BAR`, makes this easy to reverse.
- `components/admin/admin-nav-config.ts`: removes the Approvals link from the Admin panel menu.

## What is NOT changed

- Routes and page code are unchanged. `/incentive` and `/admin/approvals` still open for anyone who has access, including by direct link.
- Permissions are unchanged. Workspace access (`canAccessWorkspace`) and the page guards still decide who can enter.
- The Admin panel's separate "Incentive" group (Incentive Master) is unchanged. It is a different entry from the Incentive room.
- Nothing is removed from the database.

## Files changed

- `lib/aura-rooms.ts`
- `components/admin/admin-nav-config.ts`
- `tests/unit/aura-rooms-menu.test.ts` (new): checks the Incentive room is hidden and other rooms are unchanged.

## Database

- None.

## Authorization

- No change. Only the menu display changes.

## Testing

- `pnpm vitest run tests/unit/aura-rooms-menu.test.ts`: 2 of 2 pass.
- `pnpm exec eslint` on the changed files: clean.
- `pnpm typecheck`: see the pull request.
- Not run: a browser check of the top bar and Admin panel.

## Known issues / remaining work

- The Incentive room is still reachable by typing its address, and the module's own pages still work. This is intended.
- The Admin panel's "Incentive" group still shows Incentive Master. Decide whether that should also be hidden.
- Approvals is still reachable at its address. Decide whether it should also be blocked for everyone.

## Rollback

- Re-add `"incentive"` to the list in `HIDDEN_FROM_MENU_BAR`, and re-add the Approvals entry in `admin-nav-config.ts`.
