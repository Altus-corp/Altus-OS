export const DEFAULT_NAVBAR_AUTOHIDE_SECONDS = 5;

/**
 * Reads the auto-hide delay in milliseconds from environment variables,
 * falling back to 5000ms (5 seconds).
 *
 * Supported variables:
 * - NEXT_PUBLIC_NAVBAR_AUTOHIDE_SECONDS
 * - NEXT_PUBLIC_NAVBAR_TIMEOUT_SECONDS
 *
 * Setting to 0 or negative disables auto-hide.
 */
export function getNavbarAutoHideDelayMs(): number {
  const envVal =
    process.env.NEXT_PUBLIC_NAVBAR_AUTOHIDE_SECONDS ??
    process.env.NEXT_PUBLIC_NAVBAR_TIMEOUT_SECONDS;
  if (envVal !== undefined && envVal.trim() !== "") {
    const parsed = Number(envVal);
    if (Number.isFinite(parsed)) {
      return parsed * 1000;
    }
  }
  return DEFAULT_NAVBAR_AUTOHIDE_SECONDS * 1000;
}

/**
 * Checks whether an active dialog, popup, or keyboard focus is currently
 * active inside the navbar or page overlay so that the navbar does not
 * auto-hide while the user is interacting with it.
 */
export function isInteractiveOverlayOpen(headerEl: HTMLElement | null): boolean {
  if (typeof document === "undefined") return false;
  if (headerEl && headerEl.contains(document.activeElement)) return true;
  const activeOverlay = document.querySelector(
    '.aura-topbar [data-open="true"], [data-radix-menu-content][data-state="open"], [data-radix-dialog-content][data-state="open"]',
  );
  return Boolean(activeOverlay);
}
