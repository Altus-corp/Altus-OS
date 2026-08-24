/**
 * Tally export — turns selected Tax Invoices into a Sales voucher file that
 * Tally.ERP 9 / TallyPrime can import directly.
 *
 * TWO FORMATS, because Tally shops use both:
 *
 *  • XML — the real thing. Tally's native import (Gateway → Import Data →
 *    Vouchers) reads this and creates complete Sales vouchers with ledger
 *    allocations, so CGST/SGST/IGST land in the right ledgers automatically.
 *    Prefer this.
 *  • CSV — a flat one-row-per-invoice sheet for shops that import through a
 *    mapping tool or reconcile in Excel first.
 *
 * LEDGER NAMING is the part that breaks imports in practice: Tally matches
 * ledgers BY NAME, and a name that doesn't already exist creates a stray
 * ledger. The names below are the Tally defaults; they're exported as
 * constants so finance can be told exactly what must exist in the company
 * before importing, rather than discovering it from a failed import.
 *
 * Pure and dependency-free — it takes already-loaded rows and returns a string.
 */

import { numericToPaise, toRupees } from "./totals";
import { formatInvoiceDate } from "./fy";

/** Ledger names this export references. These MUST exist in the Tally company. */
export const TALLY_LEDGERS = {
  sales: "Sales Accounts",
  cgst: "CGST",
  sgst: "SGST",
  igst: "IGST",
  roundOff: "Round Off",
} as const;

export interface TallyInvoiceLine {
  description: string;
  sacCode: string | null;
  quantity: string | number;
  rate: string | number;
  amount: string | number;
}

export interface TallyInvoice {
  invoiceNo: string;
  invoiceDate: string; // yyyy-mm-dd
  customerName: string;
  customerGstin: string | null;
  customerState: string | null;
  customerStateCode: string | null;
  taxMode: "cgst_sgst" | "igst" | "exempt";
  subtotal: string | number;
  cgstAmount: string | number;
  sgstAmount: string | number;
  igstAmount: string | number;
  roundOff: string | number;
  total: string | number;
  lines: TallyInvoiceLine[];
}

const rupees = (v: string | number | null | undefined) => toRupees(numericToPaise(v));

/** Tally wants dates as `YYYYMMDD`. */
function tallyDate(iso: string): string {
  return iso.replace(/-/g, "");
}

/** XML text escaping — Tally's parser is strict and will reject a bare `&`. */
function esc(s: string | null | undefined): string {
  return (s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * A Tally voucher's ledger entries are signed: the party is DEBITED (positive
 * in Tally's XML convention it is `ISDEEMEDPOSITIVE=Yes` with a negative
 * amount), sales and tax ledgers are CREDITED. Getting these signs wrong is
 * the other classic reason an import "succeeds" but the trial balance is
 * mirrored, so they're centralised here.
 */
interface LedgerEntry {
  name: string;
  amount: number;
  isDeemedPositive: boolean;
}

function ledgerEntriesFor(inv: TallyInvoice): LedgerEntry[] {
  const entries: LedgerEntry[] = [
    // Party account — debit (receivable goes up) by the full invoice value.
    { name: inv.customerName, amount: -rupees(inv.total), isDeemedPositive: true },
    // Sales — credit the taxable value.
    { name: TALLY_LEDGERS.sales, amount: rupees(inv.subtotal), isDeemedPositive: false },
  ];

  const cgst = rupees(inv.cgstAmount);
  const sgst = rupees(inv.sgstAmount);
  const igst = rupees(inv.igstAmount);
  const round = rupees(inv.roundOff);

  if (cgst) entries.push({ name: TALLY_LEDGERS.cgst, amount: cgst, isDeemedPositive: false });
  if (sgst) entries.push({ name: TALLY_LEDGERS.sgst, amount: sgst, isDeemedPositive: false });
  if (igst) entries.push({ name: TALLY_LEDGERS.igst, amount: igst, isDeemedPositive: false });
  if (round) {
    entries.push({ name: TALLY_LEDGERS.roundOff, amount: round, isDeemedPositive: round < 0 });
  }
  return entries;
}

/**
 * A complete Tally import envelope for N sales vouchers.
 * `companyName` must match the target company in Tally exactly, or the import
 * silently lands in whichever company is open — pass it from Admin settings.
 */
export function buildTallyXml(invoices: TallyInvoice[], companyName: string): string {
  const vouchers = invoices
    .map((inv) => {
      const entries = ledgerEntriesFor(inv)
        .map(
          (e) => `
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>${esc(e.name)}</LEDGERNAME>
          <ISDEEMEDPOSITIVE>${e.isDeemedPositive ? "Yes" : "No"}</ISDEEMEDPOSITIVE>
          <AMOUNT>${e.amount.toFixed(2)}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>`,
        )
        .join("");

      return `
    <TALLYMESSAGE xmlns:UDF="TallyUDF">
      <VOUCHER VCHTYPE="Sales" ACTION="Create" OBJVIEW="Invoice Voucher View">
        <DATE>${tallyDate(inv.invoiceDate)}</DATE>
        <EFFECTIVEDATE>${tallyDate(inv.invoiceDate)}</EFFECTIVEDATE>
        <VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>
        <VOUCHERNUMBER>${esc(inv.invoiceNo)}</VOUCHERNUMBER>
        <REFERENCE>${esc(inv.invoiceNo)}</REFERENCE>
        <PARTYLEDGERNAME>${esc(inv.customerName)}</PARTYLEDGERNAME>
        <PARTYNAME>${esc(inv.customerName)}</PARTYNAME>
        <PARTYGSTIN>${esc(inv.customerGstin)}</PARTYGSTIN>
        <PLACEOFSUPPLY>${esc(inv.customerState)}</PLACEOFSUPPLY>
        <PERSISTEDVIEW>Invoice Voucher View</PERSISTEDVIEW>
        <ISINVOICE>Yes</ISINVOICE>${entries}
      </VOUCHER>
    </TALLYMESSAGE>`;
    })
    .join("");

  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${esc(companyName)}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>${vouchers}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>
`;
}

export const TALLY_CSV_HEADERS = [
  "Voucher Date",
  "Voucher Type",
  "Voucher No",
  "Party Ledger",
  "Party GSTIN",
  "Place of Supply",
  "Sales Ledger",
  "Item Description",
  "SAC Code",
  "Quantity",
  "Rate",
  "Taxable Value",
  "CGST",
  "SGST",
  "IGST",
  "Round Off",
  "Invoice Total",
] as const;

/**
 * Flat CSV. ONE ROW PER LINE ITEM, with the invoice-level tax columns repeated
 * only on the FIRST row of each invoice — repeating them on every line is what
 * makes naive Excel sums double-count tax. Rows are returned as arrays so the
 * caller can hand them straight to `csvResponse` (lib/exports/csv.ts).
 */
export function buildTallyCsvRows(invoices: TallyInvoice[]): (string | number)[][] {
  const rows: (string | number)[][] = [];

  for (const inv of invoices) {
    const lines = inv.lines.length
      ? inv.lines
      : [{ description: "Services", sacCode: null, quantity: 1, rate: inv.subtotal, amount: inv.subtotal }];

    lines.forEach((line, i) => {
      const first = i === 0;
      rows.push([
        formatInvoiceDate(inv.invoiceDate),
        "Sales",
        inv.invoiceNo,
        inv.customerName,
        inv.customerGstin ?? "",
        inv.customerState ?? "",
        TALLY_LEDGERS.sales,
        line.description,
        line.sacCode ?? "",
        rupees(line.quantity),
        rupees(line.rate).toFixed(2),
        rupees(line.amount).toFixed(2),
        first ? rupees(inv.cgstAmount).toFixed(2) : "",
        first ? rupees(inv.sgstAmount).toFixed(2) : "",
        first ? rupees(inv.igstAmount).toFixed(2) : "",
        first ? rupees(inv.roundOff).toFixed(2) : "",
        first ? rupees(inv.total).toFixed(2) : "",
      ]);
    });
  }

  return rows;
}
