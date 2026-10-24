# Handoff: Module Navigation Tray Auto-Hide with Configurable Timer

- **Date**: 2026-10-24
- **Branch**: `feature/navbar-autohide-timer`
- **Objective**: Auto-hide the expanded module navigation tray (`ModuleFooter` / `module-top-nav`) after the cursor leaves it, with a configurable countdown interval (default 5 seconds, configurable via `NEXT_PUBLIC_NAVBAR_AUTOHIDE_SECONDS`), while keeping the top bar (Search, Bell, Profile, +) permanently visible.

---

## Summary of Work Completed

1. **Top Bar (Search, Bell, Profile, +) Remains Always Visible**:
   - `AuraTopBar` remains permanently mounted and pinned across all screens without auto-hiding.

2. **Module Navigation Tray Auto-Hide Timer**:
   - When hovering the top chevron or the top edge of the screen, the full module switcher tray (`module-top-nav`) expands.
   - When the cursor moves away from the tray, a countdown timer starts (default 5 seconds, read from `NEXT_PUBLIC_NAVBAR_AUTOHIDE_SECONDS` or `NEXT_PUBLIC_NAVBAR_TIMEOUT_SECONDS`).
   - If the cursor moves back onto the module tray before the timer finishes, the timer is cleared and the tray remains open.
   - Once the timer expires, the tray smoothly collapses back to the compact chevron handle.

3. **Configuration from Environment Variable**:
   - Reads `NEXT_PUBLIC_NAVBAR_AUTOHIDE_SECONDS` (with fallback to `NEXT_PUBLIC_NAVBAR_TIMEOUT_SECONDS`).
   - Defaults to `5` seconds if unset or non-numeric.
   - Setting to `0` or negative keeps the quick 160ms close behavior.
   - Documented in [.env.example](file:///c:/Users/Suryakant%20Patil/Documents/Projects/wms-main/.env.example).

4. **Testing**:
   - Created [navbar-autohide.test.ts](file:///c:/Users/Suryakant%20Patil/Documents/Projects/wms-main/tests/unit/navbar-autohide.test.ts).
   - Verified 6/6 tests passing via `vitest`.

---

## Changed Files

- `components/layout/module-footer.tsx`
- `lib/layout/navbar-autohide.ts`
- `.env.example`
- `tests/unit/navbar-autohide.test.ts`
- `docs/handoffs/active/2026/10/2026-10-24--feature-navbar-autohide-timer.md`

---

## Testing Commands & Results

- `pnpm exec vitest run tests/unit/navbar-autohide.test.ts` (6 passed)
- `pnpm exec vitest run tests/unit/attendance-punch-pairs.test.ts` (5 passed)

---

## Deployments

### Preview Deployment
- **Deployment ID**: `dpl_7n7WxqAvJEo9m9d6YtRsUmTcBopN`
- **Preview URL**: https://altus-ivh1w9lno-altus-corp1.vercel.app
- **Inspector URL**: https://vercel.com/altus-corp1/altus-os/7n7WxqAvJEo9m9d6YtRsUmTcBopN
- **Status**: `READY`

### Production Release
- **Production URL**: https://os.altuscorp.in
- **Deployment ID**: `dpl_67FnzDp5B1WuqXJjEzshWtpMLeya`
- **Deployment URL**: https://altus-262xsnsc7-altus-corp1.vercel.app
- **Inspector URL**: https://vercel.com/altus-corp1/altus-os/67FnzDp5B1WuqXJjEzshWtpMLeya
- **Production Commit SHA**: `36267c0dd25dd141f6ea1da8f0cfb41426a5c32c` (PR #31 merged into `main`)
- **Status**: `READY`
