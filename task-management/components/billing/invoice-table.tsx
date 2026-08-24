"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import {
  ArrowRightLeft,
  Download,
  FileText,
  Mail,
  MessageCircle,
  MoreHorizontal,
  Receipt,
  Table2,
} from "lucide-react";
import { DataTable } from "@/components/admin/ui/data-table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { fireToast } from "@/lib/toast";
import { formatInvoiceDate } from "@/lib/billing/fy";
import { formatInvoiceAmount, numericToPaise, toRupees } from "@/lib/billing/totals";
import type { InvoiceListRow } from "@/lib/queries/billing-invoices";
import { convertProformaToTax } from "@/app/(app)/billing/actions";
import { ShareInvoiceDialog } from "./share-invoice-dialog";

/**
 * The Proforma / Tax Invoice list.
 *
 * Built on the admin `DataTable`, which already gives us client-side search,
 * sortable columns, dropdown filters AND the multi-select checkbox column +
 * sticky selection bar that the Tally bulk export needs — so the "multi-select
 * checkboxes on the Tax Invoice dashboard" requirement is the table's own
 * `bulkActions` slot rather than a second, divergent selection implementation.
 *
 * Bulk actions are wired ONLY for the tax series: Tally takes sales vouchers,
 * and a proforma is not a sale.
 */

const STATUS_TONE: Record<string, { bg: string; fg: string; label: string }> = {
  draft:     { bg: "#F1F5F9", fg: "#475569", label: "Draft" },
  issued:    { bg: "#EDE9FE", fg: "#6D28D9", label: "Issued" },
  sent:      { bg: "#DBEAFE", fg: "#1D4ED8", label: "Sent" },
  paid:      { bg: "#DCFCE7", fg: "#15803D", label: "Paid" },
  cancelled: { bg: "#FEE2E2", fg: "#B91C1C", label: "Cancelled" },
  converted: { bg: "#FEF3C7", fg: "#B45309", label: "Converted" },
};

const TAX_MODE_LABEL: Record<string, string> = {
  cgst_sgst: "CGST + SGST",
  igst: "IGST",
  exempt: "Exempt",
};

function StatusChip({ status }: { status: string }) {
  const t = STATUS_TONE[status] ?? STATUS_TONE.draft!;
  return (
    <span
      className="inline-flex items-center rounded-pill px-2.5 py-0.5 text-[11.5px] font-bold"
      style={{ background: t.bg, color: t.fg }}
    >
      {t.label}
    </span>
  );
}

export function InvoiceTable({ rows, docType }: { rows: InvoiceListRow[]; docType: "proforma" | "tax" }) {
  const router = useRouter();
  const [sharing, setSharing] = useState<InvoiceListRow | null>(null);
  const [converting, startConvert] = useTransition();

  const isTax = docType === "tax";

  function convert(row: InvoiceListRow) {
    startConvert(async () => {
      const res = await convertProformaToTax({ proformaId: row.id });
      if (!res.ok) {
        fireToast({ type: "error", message: res.error });
        return;
      }
      fireToast({
        type: "success",
        message: `Tax invoice ${res.invoiceNo} created from proforma ${row.invoiceNo}.`,
      });
      router.refresh();
      router.push(`/billing/${res.id}` as Route);
    });
  }

  /** Hand the ticked ids to the export route, which streams the file back. */
  function exportTally(selected: InvoiceListRow[], format: "xml" | "csv", clear: () => void) {
    const usable = selected.filter((r) => r.status !== "cancelled");
    if (!usable.length) {
      fireToast({
        type: "error",
        message: "Nothing to export — every selected invoice is cancelled.",
      });
      return;
    }
    if (usable.length < selected.length) {
      fireToast({
        type: "info",
        message: `Skipping ${selected.length - usable.length} cancelled invoice(s) — only live tax invoices are exported.`,
      });
    }
    const ids = usable.map((r) => r.id).join(",");
    // `location.assign()` rather than assigning to `location.href`: the React
    // Compiler flags the property write as a mutation it cannot verify and fails
    // the lint with "This value cannot be modified". The method call is exactly
    // equivalent for a same-origin navigation.
    window.location.assign(`/billing/export/tally?ids=${ids}&format=${format}`);
    clear();
  }

  return (
    <>
      <DataTable<InvoiceListRow>
        rows={rows}
        getRowKey={(r) => r.id}
        searchPlaceholder="Search by number, customer or GSTIN"
        searchText={(r) => `${r.invoiceNo} ${r.customerName} ${r.customerGstin ?? ""}`}
        initialSort={{ key: "date", dir: "desc" }}
        filters={[
          {
            label: "Status",
            options: [
              { value: "open", label: "Open (issued / sent)" },
              { value: "paid", label: "Paid" },
              { value: "draft", label: "Draft" },
              { value: "cancelled", label: "Cancelled" },
              ...(isTax ? [] : [{ value: "unconverted", label: "Not yet converted" }]),
            ],
            match: (r, v) => {
              if (v === "open") return r.status === "issued" || r.status === "sent";
              if (v === "unconverted") return !r.convertedToId && r.status !== "cancelled";
              return r.status === v;
            },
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
            label: isTax ? "Invoice no." : "Proforma no.",
            sortValue: (r) => `${r.code}-${String(r.seq).padStart(8, "0")}`,
            render: (r) => (
              <Link
                href={`/billing/${r.id}` as Route}
                className="font-bold text-ink-strong underline-offset-2 hover:underline"
              >
                {r.invoiceNo}
              </Link>
            ),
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
            label: "Customer",
            sortValue: (r) => r.customerName,
            render: (r) => (
              <div className="min-w-0">
                <div className="truncate font-semibold text-ink-strong">{r.customerName}</div>
                {r.customerGstin && (
                  <div className="truncate text-[11.5px] text-ink-subtle">{r.customerGstin}</div>
                )}
              </div>
            ),
          },
          {
            key: "tax",
            label: "Tax",
            render: (r) => (
              <span className="text-[12px] font-semibold text-ink-muted">
                {TAX_MODE_LABEL[r.taxMode] ?? r.taxMode}
              </span>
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
          {
            key: "status",
            label: "Status",
            sortValue: (r) => r.status,
            render: (r) => (
              <div className="flex flex-col items-start gap-1">
                <StatusChip status={r.status} />
                {r.convertedToNo && (
                  <span className="text-[11px] font-semibold text-ink-subtle">→ {r.convertedToNo}</span>
                )}
              </div>
            ),
          },
        ]}
        rowActions={(r) => (
          <div className="flex items-center justify-end gap-1">
            {/* The headline action on a proforma: one click to a tax invoice. */}
            {!isTax && !r.convertedToId && r.status !== "cancelled" && (
              <button
                type="button"
                disabled={converting}
                onClick={() => convert(r)}
                className="inline-flex items-center gap-1.5 rounded-pill bg-[#7E22CE] px-2.5 py-1 text-[11.5px] font-bold text-white transition hover:bg-[#581C87] disabled:opacity-50"
                title="Convert this proforma into a tax invoice"
              >
                <ArrowRightLeft size={12} strokeWidth={2.6} />
                Convert to TI
              </button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`Actions for ${r.invoiceNo}`}
                  className="grid size-7 place-items-center rounded-lg text-ink-muted transition hover:bg-black/5"
                >
                  <MoreHorizontal size={16} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild>
                  <Link href={`/billing/${r.id}` as Route}>
                    <FileText size={14} /> Open
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a href={`/billing/${r.id}/pdf?download=1`}>
                    <Download size={14} /> Download PDF
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setSharing(r)}>
                  <Mail size={14} /> Send by email
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setSharing(r)}>
                  <MessageCircle size={14} /> Send on WhatsApp
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
        /* Tally bulk export — tax invoices only. */
        bulkActions={
          isTax
            ? (selected, clear) => (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => exportTally(selected, "xml", clear)}
                    className="inline-flex items-center gap-1.5 rounded-pill bg-[#7E22CE] px-3.5 py-1.5 text-[12.5px] font-bold text-white transition hover:bg-[#581C87]"
                  >
                    <Receipt size={14} strokeWidth={2.6} />
                    Export for Tally (XML)
                  </button>
                  <button
                    type="button"
                    onClick={() => exportTally(selected, "csv", clear)}
                    className="inline-flex items-center gap-1.5 rounded-pill px-3.5 py-1.5 text-[12.5px] font-bold text-ink-strong transition hover:bg-black/5"
                    style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
                  >
                    <Table2 size={14} strokeWidth={2.6} />
                    CSV
                  </button>
                </div>
              )
            : undefined
        }
        emptyState={
          <div className="py-12 text-center">
            <p className="text-[15px] font-bold text-ink-strong">
              No {isTax ? "tax invoices" : "proforma invoices"} yet
            </p>
            <p className="mt-1 text-[13px] text-ink-muted">
              {isTax
                ? "Tax invoices appear here once raised directly or converted from a proforma."
                : "Raise a proforma invoice to get started."}
            </p>
          </div>
        }
      />

      {sharing && (
        <ShareInvoiceDialog
          invoice={{
            id: sharing.id,
            invoiceNo: sharing.invoiceNo,
            customerName: sharing.customerName,
            docType: sharing.docType,
          }}
          onClose={() => setSharing(null)}
        />
      )}
    </>
  );
}
