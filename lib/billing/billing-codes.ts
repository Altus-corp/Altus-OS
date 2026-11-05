/**
 * BILLING CODES — the group code printed beside a billing line (0273).
 *
 * Client-safe. The code itself lives on each product in the product master
 * (`outstanding_products.billing_code`, edited on Admin › Products); this file
 * only holds the fallback and the list of known codes for the admin picker.
 * A product with no billing code — or a free-text service line — is MISC.
 */

export const DEFAULT_BILLING_CODE = "MISC";

/** Codes agreed with the billing owner. Admins pick from these. */
export const BILLING_CODES = ["WKS", "OS", "RENT", "COM", "RET", "BLL", "MISC"] as const;

/** The billing code for a line, from its product's code (or MISC). */
export function billingCodeFor(productBillingCode: string | null | undefined): string {
  const c = productBillingCode?.trim().toUpperCase();
  return c ? c : DEFAULT_BILLING_CODE;
}
