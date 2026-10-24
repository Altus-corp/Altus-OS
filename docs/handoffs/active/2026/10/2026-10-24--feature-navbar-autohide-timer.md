# Handoff: Top Navbar Auto-Hide with Configurable Timer

- **Date**: 2026-10-24
- **Branch**: `feature/navbar-autohide-timer`
- **Objective**: Automatically collapse / hide the top navigation bar (`AuraTopBar`) after the cursor leaves it, with a configurable countdown interval (default 5 seconds, configurable via `NEXT_PUBLIC_NAVBAR_AUTOHIDE_SECONDS`).

---

## Summary of Work Completed

1. **Auto-Hide Interaction & Timer**:
   - Added state (`visible`, `timerRef`, `headerRef`) and event listeners (`onMouseEnter`, `onMouseLeave`, `onFocus`, `onBlur`) to `AuraTopBar` in [aura-top-bar.tsx](file:///c:/Users/Suryakant%20Patil/Documents/Projects/wms-main/components/layout/aura-top-bar.tsx).
   - When cursor hovers over the navbar or top trigger area, any pending hide countdown is cancelled immediately and the navbar is displayed.
   - When cursor moves away from the navbar, a countdown timer starts for the configured duration (default: 5 seconds).
   - When the countdown finishes, the topbar collapses smoothly out of view.
   - Added `isInteractiveOverlayOpen` check in [navbar-autohide.ts](file:///c:/Users/Suryakant%20Patil/Documents/Projects/wms-main/lib/layout/navbar-autohide.ts) to ensure the bar does NOT close if an input is focused or a dialog / popover / menu is currently open.
   - Added a top-edge invisible sensor strip (`.aura-topbar-hover-zone`) at the top of the viewport (`h-3 z-[65]`) so hovering the top edge instantly restores the navbar.

2. **Configuration from Environment Variable**:
   - Reads `NEXT_PUBLIC_NAVBAR_AUTOHIDE_SECONDS` (with fallback to `NEXT_PUBLIC_NAVBAR_TIMEOUT_SECONDS`).
   - Defaults to `5` seconds if unset or non-numeric.
   - Setting to `0` or negative disables the auto-hide timer completely (keeps navbar always visible).
   - Documented in [.env.example](file:///c:/Users/Suryakant%20Patil/Documents/Projects/wms-main/.env.example).

3. **Smooth Transitions & Sticky Alignment**:
   - In [aura.css](file:///c:/Users/Suryakant%20Patil/Documents/Projects/wms-main/app/aura.css), added `.aura-topbar[data-hidden="true"]` rules: `transform: translateY(-100%); margin-top: -56px; opacity: 0; pointer-events: none;` with smooth cubic-bezier transitions.
   - In [globals.css](file:///c:/Users/Suryakant%20Patil/Documents/Projects/wms-main/app/globals.css), updated `--app-topbar-h` to `0px` when `body:has(.app-topbar[data-hidden="true"])` and added smooth transition for `.sticky-below-topbar` elements so page headers seamlessly glide into place.

4. **Testing**:
   - Created [navbar-autohide.test.ts](file:///c:/Users/Suryakant%20Patil/Documents/Projects/wms-main/tests/unit/navbar-autohide.test.ts).
   - Verified 6/6 tests passing via `vitest`.

---

## Changed Files

- `components/layout/aura-top-bar.tsx`
- `lib/layout/navbar-autohide.ts`
- `app/aura.css`
- `app/globals.css`
- `.env.example`
- `tests/unit/navbar-autohide.test.ts`
- `docs/handoffs/active/2026/10/2026-10-24--feature-navbar-autohide-timer.md`

---

## Testing Commands & Results

- `pnpm exec vitest run tests/unit/navbar-autohide.test.ts` (6 passed)
- `pnpm exec vitest run tests/unit/attendance-punch-pairs.test.ts` (5 passed)

---

## Preview Deployment

- **Deployment ID**: `dpl_Fh9rAaiizCfCd6p69kPhTqg4Xg1N`
- **Preview URL**: `https://altus-nqbcruuqr-altus-corp1.vercel.app`
- **Inspector URL**: `https://vercel.com/altus-corp1/altus-os/Fh9rAaiizCfCd6p69kPhTqg4Xg1N`
- **Status**: `READY`
- **Branch**: `feature/navbar-autohide-timer`
- **PR**: https://github.com/Altus-corp/Altus-OS/pull/30
