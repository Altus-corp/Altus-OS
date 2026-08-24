"use client";

import { useMemo, useState } from "react";
import { Download, FileCode2, Table2 } from "lucide-react";
import { DataTable } from "@/components/admin/ui/data-table";
import { fireToast } from "@/lib/toast";
import { formatInvoiceDate } from "@/lib/billing/fy";
import { formatInvoiceAmount, numericToPaise, toRupees } from "@/lib/billing/totals";
import { TALLY_LEDGERS } from "@/lib/billing/tally";
import type { InvoiceListRow } from "@/lib/queries/billing-invoices";

/**
 * TALLY EXPORT — pick tax invoices, get a Tally-importable Sales voucher file.
 *
 * Selection uses the same `DataTable` bulk-action machinery as the Invoices
 * list, so "ticked rows" behaves identically in both places.
 *
 * Cancelled invoices are filtered out of the SELECTION rather than rejected at
 * export: a cancelled document is not a sale and must never reach the books,
 * and discovering that after the file lands in Tally is far too late.
 */

const PURPLE = "#7E22CE";

export function TallyExportPanel({ rows }: { rows: InvoiceListRow[] }) {
  const [format, setFormat] = useState<"xml" | "csv">("xml");

  // Cancelled documents are excluded up front — see the note above.
  const exportable = useMemo(() => rows.filter((r) => r.status !== "cancelled"), [rows]);
  const excluded = rows.length - exportable.length;

  function runExport(selected: InvoiceListRow[], clear: () => void) {
    if (!selected.length) return;
    const ids = selected.map((r) => r.id).join(",");
    // `location.assign()` rather than assigning to `location.href`: the React
    // Compiler flags the property write as a mutation it cannot verify and fails
    // the lint with "This value cannot be modified". The method call is exactly
    // equivalent for a same-origin navigation.
    window.location.assign(`/billing/export/tally?ids=${ids}&format=${format}`);
    fireToast({
      type: "success",
      message: `Exporting ${selected.length} invoice(s) as ${format.toUpperCase()}.`,
    });
    clear();
  }

  return (
    <>
      {/* Format picker + the ledger contract, stated before you export rather
          than discovered when Tally rejects the file. */}
      <section
        className="mb-5 rounded-[20px] bg-surface-card p-5 max-md:p-4"
        style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 6px 24px -18px rgba(15,23,42,0.25)" }}
      >
        <h2 className="text-[15px] font-extrabold tracking-tight text-ink-strong">Export format</h2>
        <div className="mt-3 grid grid-cols-2 gap-3 max-sm:grid-cols-1">
          {(
            [
              {
                key: "xml" as const,
                Icon: FileCode2,
                title: "Tally XML",
                blurb: "Native import — creates complete Sales vouchers with ledger allocations. Gateway of Tally → Import Data → Vouchers.",
              },
              {
                key: "csv" as const,
                Icon: Table2,
                title: "CSV",
                blurb: "Flat sheet, one row per line item. For mapping tools, or to reconcile in Excel before importing.",
              },
            ]
          ).map(({ key, Icon, title, blurb }) => {
            const active = format === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setFormat(key)}
                aria-pressed={active}
                className="rounded-[16px] p-4 text-left transition"
                style={
                  active
                    ? { boxShadow: `inset 0 0 0 2px ${PURPLE}`, background: "#FAF5FF" }
                    : { boxShadow: "inset 0 0 0 1px var(--color-hairline)" }
                }
              >
                <span className="flex items-center gap-2">
                  <Icon size={16} strokeWidth={2.5} style={{ color: active ? PURPLE : "var(--color-ink-muted)" }} />
                  <span className="text-[14px] font-bold text-ink-strong">{title}</span>
                </span>
                <span className="mt-1 block text-[12px] leading-snug text-ink-subtle">{blurb}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-4 rounded-xl bg-amber-50 px-3.5 py-3">
          <p className="text-[12px] font-bold text-amber-900">
            These ledgers must already exist in the Tally company
          </p>
          <p className="mt-1 text-[12px] leading-snug text-amber-800">
            {Object.values(TALLY_LEDGERS).join(" · ")} — plus a ledger per customer, named exactly as
            the customer appears here. Tally matches ledgers by name; an unmatched name creates a
            stray ledger instead of failing, so check these first.
          </p>
        </div>
      </section>

      {excluded > 0 && (
        <p className="mb-3 text-[12.5px] font-medium text-ink-subtle">
          {excluded} cancelled invoice{excluded === 1 ? " is" : "s are"} hidden — cancelled documents
          are never exported.
        </p>
      )}

      <DataTable<InvoiceListRow>
        rows={exportable}
        getRowKey={(r) => r.id}
        searchPlaceholder="Search by number, customer or GSTIN"
        searchText={(r) => `${r.invoiceNo} ${r.customerName} ${r.customerGstin ?? ""}`}
        initialSort={{ key: "date", dir: "desc" }}
        filters={[
          {
            label: "Status",
            options: [
              { value: "open", label: "Issued / sent" },
              { value: "paid", label: "Paid" },
            ],
            match: (r, v) => (v === "open" ? r.status === "issued" || r.status === "sent" : r.status === v),
          },
          {
            label: "Tax",
            options: [
              { value: "cgst_sgst", label: "CGST + SGST" },
              { value: "igst", label: "IGST" },
              { value: "exempt", label: "Exempt" },
            ],
            match: (r, v) => r.taxMode === v,
          },
        ]}
        columns={[
          {
            key: "no",
            label: "Invoice no.",
            sortValue: (r) => `${r.code}-${String(r.seq).padStart(8, "0")}`,
            render: (r) => <span className="font-bold text-ink-strong">{r.invoiceNo}</span>,
          },
          {
            key: "date",
            label: "Date",
            sortValue: (r) => r.invoiceDate,
            render: (r) => (
              <span className="whitespace-nowrap text-ink-muted">{formatInvoiceDate(r.invoiceDate)}</span>
            ),
          },
          {
            key: "customer",
            label: "Party ledger",
            sortValue: (r) => r.customerName,
            render: (r) => (
              <div className="min-w-0">
                <div className="truncate font-semibold text-ink-strong">{r.customerName}</div>
                {r.customerGstin && (
                  <div className="truncate font-mono text-[11px] text-ink-subtle">{r.customerGstin}</div>
                )}
              </div>
            ),
          },
          {
            key: "taxable",
            label: "Taxable",
            align: "right",
            sortValue: (r) => numericToPaise(r.subtotal),
            render: (r) => (
              <span className="tabular-nums text-ink-muted">
                {formatInvoiceAmount(toRupees(numericToPaise(r.subtotal)))}
              </span>
            ),
          },
          {
            key: "tax",
            label: "GST",
            align: "right",
            render: (r) => {
              const gst =
                numericToPaise(r.cgstAmount) + numericToPaise(r.sgstAmount) + numericToPaise(r.igstAmount);
              return (
                <span className="tabular-nums text-ink-muted">{formatInvoiceAmount(toRupees(gst))}</span>
              );
            },
          },
          {
            key: "total",
            label: "Total",
            align: "right",
            sortValue: (r) => numericToPaise(r.total),
            render: (r) => (
              <span className="tabular-nums font-bold text-ink-strong">
                {formatInvoiceAmount(toRupees(numericToPaise(r.total)))}
              </span>
            ),
          },
        ]}
        bulkActions={(selected, clear) => (
          <button
            type="button"
            onClick={() => runExport(selected, clear)}
            className="inline-flex items-center gap-1.5 rounded-pill px-4 py-2 text-[12.5px] font-bold text-white transition hover:opacity-90"
            style={{ background: `linear-gradient(135deg, #9333EA, ${PURPLE})` }}
          >
            <Download size={14} strokeWidth={2.8} />
            Export {selected.length} as {format.toUpperCase()}
          </button>
        )}
        emptyState={
          <div className="py-12 text-center">
            <p className="text-[15px] font-bold text-ink-strong">Nothing to export</p>
            <p className="mt-1 text-[13px] text-ink-muted">
              Tally takes tax invoices only. Raise or convert one first.
            </p>
          </div>
        }
      />
    </>
  );
}
