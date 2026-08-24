/**
 * GST engine — the one place that decides which tax applies to an invoice.
 *
 * Pure and dependency-free (no `server-only`) so the invoice editor can compute
 * the SAME preview client-side that the server will persist. The server ALWAYS
 * recomputes on save; the client copy is a preview, never the source of truth.
 *
 * The rule, per spec:
 *   • Issuing entity not GST-registered  → exempt (zero tax), whatever the customer.
 *   • Customer GSTIN starts with 27 (Maharashtra, i.e. same state as us)
 *                                        → intra-state: CGST 9% + SGST 9%.
 *   • Customer GSTIN starts with anything else
 *                                        → inter-state: IGST 18%.
 *   • No customer GSTIN at all           → treated as intra-state (an unregistered
 *     buyer is taxed at the place of supply, which for us is Maharashtra). This is
 *     the safe default: it collects tax rather than silently exempting.
 *
 * "27" is not hard-coded as a magic constant — it is the issuing entity's own
 * state code, so an Altus entity registered in another state keeps working.
 */

/** Statutory rates, in percent. Kept here so a rate change is a one-line edit. */
export const GST_INTRA_CGST = 9;
export const GST_INTRA_SGST = 9;
export const GST_INTER_IGST = 18;

/** The issuing entity's home state when none is configured. Maharashtra. */
export const DEFAULT_HOME_STATE_CODE = "27";

export type TaxMode = "cgst_sgst" | "igst" | "exempt";

/**
 * GST state codes → state name. Used to auto-fetch "registered address and
 * state details" the moment a valid GSTIN is typed, and to label the place of
 * supply on the printed invoice.
 */
export const GST_STATE_CODES: Record<string, string> = {
  "01": "Jammu and Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "25": "Daman and Diu",
  "26": "Dadra and Nagar Haveli and Daman and Diu",
  "27": "Maharashtra",
  "28": "Andhra Pradesh (Old)",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman and Nicobar Islands",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
  "97": "Other Territory",
  "99": "Centre Jurisdiction",
};

/**
 * A GSTIN is 15 chars: 2 state code + 10 PAN + 1 entity number + 1 'Z' + 1
 * checksum. We validate the SHAPE and the checksum, but deliberately do NOT
 * call the GST portal — that needs a paid API key. `gstinDetails` therefore
 * "auto-fetches" state from the number itself, which is the part of the address
 * a GSTIN actually encodes.
 */
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/;

export function normalizeGstin(raw: string | null | undefined): string {
  return (raw ?? "").toUpperCase().replace(/\s+/g, "");
}

/** Shape + checksum. Returns false for empty — use `isBlank` to distinguish. */
export function isValidGstin(raw: string | null | undefined): boolean {
  const g = normalizeGstin(raw);
  if (!GSTIN_RE.test(g)) return false;
  return gstinChecksumChar(g.slice(0, 14)) === g[14];
}

/**
 * The GSTIN check digit, per the CBIC algorithm: base-36 value of each of the
 * first 14 chars, weighted alternately 1,2,1,2…; each product is folded
 * (quotient + remainder over 36) and summed; the check digit is whatever brings
 * the sum up to the next multiple of 36.
 */
function gstinChecksumChar(first14: string): string {
  const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let sum = 0;
  for (let i = 0; i < first14.length; i++) {
    const value = ALPHABET.indexOf(first14[i]!);
    if (value < 0) return "";
    const weight = i % 2 === 0 ? 1 : 2;
    const product = value * weight;
    sum += Math.floor(product / 36) + (product % 36);
  }
  const checkValue = (36 - (sum % 36)) % 36;
  return ALPHABET[checkValue]!;
}

/** The leading 2 digits, or null when the GSTIN is absent/malformed. */
export function stateCodeFromGstin(raw: string | null | undefined): string | null {
  const g = normalizeGstin(raw);
  if (g.length < 2) return null;
  const code = g.slice(0, 2);
  return /^[0-9]{2}$/.test(code) ? code : null;
}

export interface GstinDetails {
  gstin: string;
  valid: boolean;
  stateCode: string | null;
  state: string | null;
  /** The PAN embedded in chars 3–12 of a GSTIN — free, and always consistent. */
  pan: string | null;
}

/**
 * Everything a valid GSTIN tells us on its own: state code, state name and the
 * embedded PAN. This is what the invoice form calls when a GSTIN is typed or
 * changed, to fill the state/address fields without a network round-trip.
 */
export function gstinDetails(raw: string | null | undefined): GstinDetails {
  const gstin = normalizeGstin(raw);
  const valid = isValidGstin(gstin);
  const stateCode = stateCodeFromGstin(gstin);
  return {
    gstin,
    valid,
    stateCode,
    state: stateCode ? (GST_STATE_CODES[stateCode] ?? null) : null,
    pan: valid ? gstin.slice(2, 12) : null,
  };
}

export interface TaxDecisionInput {
  /** false ⇒ the Non-GST entity: everything is exempt. */
  entityGstRegistered: boolean;
  /** The issuing entity's state code. Defaults to Maharashtra (27). */
  entityStateCode?: string | null;
  /** The customer's GSTIN. Absent/unregistered ⇒ place of supply = our state. */
  customerGstin?: string | null;
  /**
   * Fallback when the customer has no GSTIN but we DO know their state (e.g. a
   * B2C customer in Karnataka). Only consulted when `customerGstin` is blank.
   */
  customerStateCode?: string | null;
}

export interface TaxDecision {
  mode: TaxMode;
  cgstRate: number;
  sgstRate: number;
  igstRate: number;
  /** Human sentence for the UI, explaining WHY this mode was chosen. */
  reason: string;
}

export function decideTax(input: TaxDecisionInput): TaxDecision {
  const home = input.entityStateCode?.trim() || DEFAULT_HOME_STATE_CODE;

  if (!input.entityGstRegistered) {
    return {
      mode: "exempt",
      cgstRate: 0,
      sgstRate: 0,
      igstRate: 0,
      reason: "Billing entity is not GST-registered — no tax is charged.",
    };
  }

  const fromGstin = stateCodeFromGstin(input.customerGstin);
  const buyerState = fromGstin ?? input.customerStateCode?.trim() ?? null;

  // Unknown buyer state ⇒ place of supply is our own state ⇒ intra-state.
  // Defaulting to CGST+SGST rather than IGST is the conservative choice: it
  // never under-collects, and it matches how an unregistered walk-in is billed.
  if (!buyerState || buyerState === home) {
    return {
      mode: "cgst_sgst",
      cgstRate: GST_INTRA_CGST,
      sgstRate: GST_INTRA_SGST,
      igstRate: 0,
      reason: buyerState
        ? `Intra-state — customer is in ${GST_STATE_CODES[buyerState] ?? buyerState} (${buyerState}), same as the billing entity.`
        : "Intra-state — no customer GSTIN, so place of supply defaults to the billing entity's state.",
    };
  }

  return {
    mode: "igst",
    cgstRate: 0,
    sgstRate: 0,
    igstRate: GST_INTER_IGST,
    reason: `Inter-state — customer is in ${GST_STATE_CODES[buyerState] ?? buyerState} (${buyerState}), the billing entity is in ${GST_STATE_CODES[home] ?? home} (${home}).`,
  };
}
