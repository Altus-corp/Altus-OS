/**
 * BILLING LOGO REFERENCES — client-safe.
 *
 * A billing profile's `logo_url` holds one of:
 *   · a path under /public, e.g. "/logos/altus-corp.png" (the built-in five), or
 *   · "storage:<path>" — an image uploaded on Admin › Billing Profiles, kept in
 *     the private documents bucket. It is never served by a public URL: the
 *     server reads it and inlines it (see logo-inline.ts) wherever it is drawn.
 */
export const STORED_LOGO_PREFIX = "storage:";

/** Uploaded billing logos live under this folder of the documents bucket. */
export const STORED_LOGO_FOLDER = "billing-profiles/";

export function storedLogoPath(ref: string | null | undefined): string | null {
  const r = ref?.trim();
  if (!r || !r.startsWith(STORED_LOGO_PREFIX)) return null;
  const p = r.slice(STORED_LOGO_PREFIX.length);
  // Only our own folder, and no path tricks.
  if (!p.startsWith(STORED_LOGO_FOLDER) || p.includes("..")) return null;
  return p;
}

export const isStoredLogoRef = (ref: string | null | undefined): boolean => storedLogoPath(ref) !== null;
