/**
 * Invoice arithmetic — line amounts, GST, round-off, grand total, and the
 * amount-in-words line.
 *
 * Pure, so the editor previews exactly what the server persists.
 *
 * MONEY IS COMPUTED IN PAISE (integers) and only rendered as rupees at the
 * edges. Doing `0.1 + 0.2` in float and then rounding is how invoices end up a
 * paisa short of their own line items; integer paise makes that impossible.
 * Quantities are the one non-integer input (0.5 days, 1.25 hours), so
 * `lineAmount` rounds ONCE, at the line, and everything downstream is exact.
 */

import { decideTax, type TaxDecision, type TaxDecisionInput, type TaxMode } from "./gst";

export interface LineInput {
  description: string;
  sacCode?: string | null;
  /** Decimal allowed (0.5 day, 1.25 hr). */
  quantity: number;
  /** Rupees per unit. */
  rate: number;
}

export interface LineTotal extends LineInput {
  /** Rupees, rounded to 2dp. */
  amount: number;
}

/** Rupees → paise, rounded half-up. `Math.round` is half-up for positives. */
export function toPaise(rupees: number): number {
  return Math.round((Number.isFinite(rupees) ? rupees : 0) * 100);
}

/** Paise → rupees as a 2dp number. */
export function toRupees(paise: number): number {
  return Math.round(paise) / 100;
}

/** Paise → the `numeric(14,2)` string Postgres wants. */
export function paiseToNumericString(paise: number): string {
  return (Math.round(paise) / 100).toFixed(2);
}

/** Parse a `numeric` column (Postgres hands these back as strings). */
export function numericToPaise(v: string | number | null | undefined): number {
  if (v === null || v === undefined || v === "") return 0;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

/** One line's amount in paise: quantity × rate, rounded once. */
export function lineAmountPaise(line: LineInput): number {
  const qty = Number.isFinite(line.quantity) ? line.quantity : 0;
  return Math.round(qty * toPaise(line.rate));
}

export interface InvoiceTotals {
  mode: TaxMode;
  cgstRate: number;
  sgstRate: number;
  igstRate: number;
  /** All values in PAISE. */
  subtotalPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  roundOffPaise: number;
  totalPaise: number;
  /** Convenience rupee mirrors for display. */
  subtotal: number;
  cgst: number;
  sgst: number;
  igst: number;
  roundOff: number;
  total: number;
  lines: LineTotal[];
  taxReason: string;
}

/**
 * The whole computation, in one place.
 *
 * Tax is applied to the SUBTOTAL, not per line, because every line on an Altus
 * invoice carries the same rate (services, single SAC family). Per-line tax
 * would be required only for mixed-rate invoices, which this module does not
 * issue — noted here so the constraint is a decision, not an oversight.
 *
 * Round-off nudges the grand total to the nearest rupee (standard Indian
 * invoice practice) and is printed as its own line so the invoice still adds up.
 */
export function computeTotals(lines: LineInput[], tax: TaxDecisionInput | TaxDecision): InvoiceTotals {
  const decision: TaxDecision =
    "mode" in tax ? tax : decideTax(tax);

  const withAmounts: LineTotal[] = lines.map((l) => ({
    ...l,
    amount: toRupees(lineAmountPaise(l)),
  }));

  const subtotalPaise = lines.reduce((sum, l) => sum + lineAmountPaise(l), 0);

  const pct = (paise: number, rate: number) => Math.round((paise * rate) / 100);
  const cgstPaise = pct(subtotalPaise, decision.cgstRate);
  const sgstPaise = pct(subtotalPaise, decision.sgstRate);
  const igstPaise = pct(subtotalPaise, decision.igstRate);

  const beforeRounding = subtotalPaise + cgstPaise + sgstPaise + igstPaise;
  const totalPaise = Math.round(beforeRounding / 100) * 100; // nearest rupee
  const roundOffPaise = totalPaise - beforeRounding;

  return {
    mode: decision.mode,
    cgstRate: decision.cgstRate,
    sgstRate: decision.sgstRate,
    igstRate: decision.igstRate,
    subtotalPaise,
    cgstPaise,
    sgstPaise,
    igstPaise,
    roundOffPaise,
    totalPaise,
    subtotal: toRupees(subtotalPaise),
    cgst: toRupees(cgstPaise),
    sgst: toRupees(sgstPaise),
    igst: toRupees(igstPaise),
    roundOff: toRupees(roundOffPaise),
    total: toRupees(totalPaise),
    lines: withAmounts,
    taxReason: decision.reason,
  };
}

/* ── Amount in words (Indian numbering: lakh / crore) ───────────────────── */

const ONES = [
  "Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
  "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
  "Seventeen", "Eighteen", "Nineteen",
] as const;
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"] as const;

function twoDigits(n: number): string {
  if (n < 20) return ONES[n]!;
  const t = TENS[Math.floor(n / 10)]!;
  const o = n % 10;
  return o ? `${t} ${ONES[o]}` : t;
}

/** 0 – 999 in words. */
function threeDigits(n: number): string {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (!h) return twoDigits(rest);
  return rest ? `${ONES[h]} Hundred ${twoDigits(rest)}` : `${ONES[h]} Hundred`;
}

/** Whole rupees → Indian-system words. */
export function numberToIndianWords(value: number): string {
  let n = Math.floor(Math.abs(value));
  if (n === 0) return "Zero";

  const parts: string[] = [];
  const crore = Math.floor(n / 10_000_000);
  n %= 10_000_000;
  const lakh = Math.floor(n / 100_000);
  n %= 100_000;
  const thousand = Math.floor(n / 1_000);
  n %= 1_000;

  if (crore) parts.push(`${numberToIndianWords(crore)} Crore`);
  if (lakh) parts.push(`${threeDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${threeDigits(thousand)} Thousand`);
  if (n) parts.push(threeDigits(n));

  return parts.join(" ");
}

/**
 * The footer line: "Rupees Four Lakh Twenty Thousand and Fifty Paise Only".
 * Takes PAISE so it can never disagree with the stored total.
 */
export function amountInWords(totalPaise: number): string {
  const negative = totalPaise < 0;
  const abs = Math.abs(Math.round(totalPaise));
  const rupees = Math.floor(abs / 100);
  const paise = abs % 100;

  let out = `Rupees ${numberToIndianWords(rupees)}`;
  if (paise) out += ` and ${numberToIndianWords(paise)} Paise`;
  out += " Only";
  return negative ? `Minus ${out}` : out;
}

/** "₹4,20,000.50" — Indian grouping, always 2dp (invoices show paise). */
export function formatInvoiceAmount(rupees: number): string {
  return (
    "₹" +
    rupees.toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}
