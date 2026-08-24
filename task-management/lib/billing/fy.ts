/**
 * Indian financial year + the invoice-date cycle rules.
 *
 * Pure (no `server-only`) — the invoice editor needs the same answers the
 * server will compute, so both import this file.
 *
 * FY runs 1 April → 31 March and is labelled "25-26" (the tail of the invoice
 * number, e.g. 52/48/**25-26**). An invoice dated 2026-03-31 belongs to 25-26;
 * one dated 2026-04-01 starts 26-27.
 */

/** `yyyy-mm-dd` for a Date, in LOCAL terms — never `toISOString()`, which
 *  shifts to UTC and can roll an IST evening back to the previous day. */
export function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Parse `yyyy-mm-dd` as a LOCAL date (not UTC midnight). */
export function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

/** "25-26" for any date inside FY 2025-26. */
export function fyLabel(date: Date | string): string {
  const d = typeof date === "string" ? parseIsoDate(date) : date;
  const year = d.getFullYear();
  // Jan/Feb/Mar (months 0–2) still belong to the FY that STARTED last April.
  const startYear = d.getMonth() >= 3 ? year : year - 1;
  const two = (y: number) => String(y % 100).padStart(2, "0");
  return `${two(startYear)}-${two(startYear + 1)}`;
}

/** The 1 April → 31 March window for the FY containing `date`. */
export function fyRange(date: Date | string): { start: string; end: string } {
  const d = typeof date === "string" ? parseIsoDate(date) : date;
  const startYear = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return { start: `${startYear}-04-01`, end: `${startYear + 1}-03-31` };
}

/** The FY labels to offer in a picker: current plus `back` earlier years. */
export function recentFyLabels(today: Date, back = 3): string[] {
  const out: string[] = [];
  for (let i = 0; i <= back; i++) {
    const d = new Date(today.getFullYear() - i, today.getMonth(), 1);
    out.push(fyLabel(d));
  }
  return out;
}

/* ──────────────────────────────────────────────────────────────────────────
 * BILLING DATE CYCLE
 *
 * Spec: "Auto-defaults/restricts billing date cycles based on business logic
 * rules (3rd, 12th, 21st, or 30th of the month)."
 *
 * Interpretation, and the reason for it: invoices are raised on one of four
 * fixed billing days each month. The form DEFAULTS to the next such day on or
 * after today, and warns (not blocks) when a date off-cycle is chosen —
 * finance still needs to be able to back-date a correction, and a hard block
 * would make a legitimate 15th-of-month invoice impossible to raise. The
 * restriction is therefore enforced as guidance in the UI plus a validated
 * `offCycle` flag, not as a database constraint.
 * ────────────────────────────────────────────────────────────────────────── */

export const BILLING_CYCLE_DAYS = [3, 12, 21, 30] as const;
export type BillingCycleDay = (typeof BILLING_CYCLE_DAYS)[number];

/** Last day of `month` (0-indexed) in `year` — 28/29/30/31. */
function lastDayOfMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}

/**
 * The cycle days that actually EXIST in a given month. February has no 30th,
 * so the 30th collapses onto the 28th/29th — otherwise "bill on the 30th"
 * would silently skip February every year.
 */
export function cycleDatesInMonth(year: number, month: number): string[] {
  const last = lastDayOfMonth(year, month);
  const days = BILLING_CYCLE_DAYS.map((d) => Math.min(d, last));
  // Math.min can produce duplicates (e.g. a 30-day month leaves 30 as 30, but
  // February maps 30 → 28 which may already be present in a longer list).
  return [...new Set(days)].sort((a, b) => a - b).map((d) => isoDate(new Date(year, month, d)));
}

/** True when `iso` falls on one of this month's billing-cycle days. */
export function isCycleDate(iso: string): boolean {
  const d = parseIsoDate(iso);
  return cycleDatesInMonth(d.getFullYear(), d.getMonth()).includes(iso);
}

/**
 * The billing date the form should DEFAULT to: the next cycle day on or after
 * `from`, rolling into next month when the 30th has already passed.
 */
export function nextCycleDate(from: Date = new Date()): string {
  const today = isoDate(from);
  const thisMonth = cycleDatesInMonth(from.getFullYear(), from.getMonth());
  const upcoming = thisMonth.find((d) => d >= today);
  if (upcoming) return upcoming;
  const next = new Date(from.getFullYear(), from.getMonth() + 1, 1);
  return cycleDatesInMonth(next.getFullYear(), next.getMonth())[0]!;
}

/** All cycle dates in the month containing `iso` — the picker's suggestions. */
export function cycleOptionsFor(iso: string): string[] {
  const d = parseIsoDate(iso);
  return cycleDatesInMonth(d.getFullYear(), d.getMonth());
}

/** `invoiceDate + days`, as `yyyy-mm-dd`. Used for the payment due date. */
export function addDays(iso: string, days: number): string {
  const d = parseIsoDate(iso);
  d.setDate(d.getDate() + days);
  return isoDate(d);
}

/** "12 Aug 2026" — the format printed on invoices. */
export function formatInvoiceDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = parseIsoDate(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return `${String(d.getDate()).padStart(2, "0")} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}
