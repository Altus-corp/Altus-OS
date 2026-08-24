/**
 * Invoice numbering — `[Code]/[Sequence]/[FY]`, e.g. **52/48/25-26**.
 *
 * • `[Code]`     — FIXED per service line (WMS, BSS, PS, PSO, BSSO, AC, CTY,
 *                  RET), configured in Admin Panel → Code Settings. Proforma
 *                  and Tax invoices carry SEPARATE codes, so the two series
 *                  never share a number space.
 * • `[Sequence]` — an auto-incrementing counter, per (code, doc type, FY).
 * • `[FY]`       — Indian financial year, "25-26".
 *
 * The formatting half is pure (the editor previews the next number). The
 * ALLOCATION half is server-only and must run inside the caller's transaction —
 * see `allocateInvoiceNumber`.
 */

import { fyLabel } from "./fy";
import type { BillingDocType } from "@/db/schema";

export interface InvoiceNumberParts {
  code: string;
  seq: number;
  fy: string;
}

/** "52/48/25-26". Sequence is NOT zero-padded — 52/9/25-26 is correct. */
export function formatInvoiceNo(parts: InvoiceNumberParts): string {
  return `${parts.code}/${parts.seq}/${parts.fy}`;
}

/** Inverse of `formatInvoiceNo`; null when the text isn't in that shape. */
export function parseInvoiceNo(raw: string): InvoiceNumberParts | null {
  const m = /^([A-Za-z0-9-]+)\/(\d+)\/(\d{2}-\d{2})$/.exec(raw.trim());
  if (!m) return null;
  return { code: m[1]!, seq: Number(m[2]), fy: m[3]! };
}

/** Which of a code row's two prefixes applies to this document type. */
export function codeForDocType(
  row: { proformaCode: string; taxCode: string },
  docType: BillingDocType,
): string {
  return docType === "proforma" ? row.proformaCode : row.taxCode;
}

/** The FY segment for an invoice dated `iso`. */
export function fyForInvoiceDate(iso: string): string {
  return fyLabel(iso);
}
