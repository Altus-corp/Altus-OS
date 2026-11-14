/**
 * Shapes for the HR Record letter tracker. PURE and client-safe, so the HR
 * Record screen can render them; the loader is lib/hr/letters/send-tracking.ts.
 */

export type LetterTrackerStatus = "sent" | "downloaded" | "not_sent";

export interface LetterTrackerRow {
  key: string;
  /** Catalogue code, e.g. "1A", "5". */
  code: string;
  title: string;
  /** Catalogue section, e.g. "Post Interview". */
  section: string;
  status: LetterTrackerStatus;
  sentCount: number;
  lastSentAt: string | null;
  lastSentBy: string | null;
  downloadCount: number;
  lastDownloadedAt: string | null;
  lastDownloadedBy: string | null;
  /** Email attempts that did not go out (the letter is NOT counted as sent). */
  failedCount: number;
  lastFailedAt: string | null;
}

/** Sent wins over Downloaded; nothing recorded is Not sent. */
export function trackerStatus(sentCount: number, downloadCount: number): LetterTrackerStatus {
  if (sentCount > 0) return "sent";
  if (downloadCount > 0) return "downloaded";
  return "not_sent";
}
