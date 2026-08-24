"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import { ArrowRightLeft, Ban, Check, MoreHorizontal, Send } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { fireToast } from "@/lib/toast";
import { convertProformaToTax, setInvoiceStatus } from "@/app/(app)/billing/actions";
import { ShareInvoiceDialog } from "./share-invoice-dialog";

/**
 * The action cluster on an invoice detail page: **Convert to Tax Invoice**
 * (the one-click PI→TI button), Share, and the status transitions.
 *
 * Convert is rendered as a first-class button rather than buried in the menu —
 * it is the primary thing anyone does with a proforma — and disables itself
 * while in flight. The server also refuses a second conversion (unique index on
 * `converted_from_id`), so a double-click cannot mint two tax invoices even if
 * this guard were bypassed.
 */
export function InvoiceActions({
  invoice,
}: {
  invoice: {
    id: string;
    invoiceNo: string;
    customerName: string;
    docType: "proforma" | "tax";
    status: string;
    alreadyConverted: boolean;
  };
}) {
  const router = useRouter();
  const [sharing, setSharing] = useState(false);
  const [pending, start] = useTransition();

  const canConvert =
    invoice.docType === "proforma" && !invoice.alreadyConverted && invoice.status !== "cancelled";

  function convert() {
    start(async () => {
      const res = await convertProformaToTax({ proformaId: invoice.id });
      if (!res.ok) {
        fireToast({ type: "error", message: res.error });
        return;
      }
      fireToast({ type: "success", message: `Tax invoice ${res.invoiceNo} created.` });
      router.push(`/billing/${res.id}` as Route);
      router.refresh();
    });
  }

  function changeStatus(status: string, label: string) {
    start(async () => {
      const res = await setInvoiceStatus({ id: invoice.id, status });
      if (!res.ok) {
        fireToast({ type: "error", message: res.error });
        return;
      }
      fireToast({ type: "success", message: `Marked ${label}.` });
      router.refresh();
    });
  }

  return (
    <>
      {canConvert && (
        <button
          type="button"
          onClick={convert}
          disabled={pending}
          className="inline-flex items-center gap-1.5 rounded-pill px-4 py-2 text-[13px] font-bold text-white transition hover:opacity-90 disabled:opacity-50"
          style={{ background: "linear-gradient(135deg, #9333EA, #7E22CE)" }}
        >
          <ArrowRightLeft size={14} strokeWidth={2.8} />
          {pending ? "Converting…" : "Convert to Tax Invoice"}
        </button>
      )}

      <button
        type="button"
        onClick={() => setSharing(true)}
        className="inline-flex items-center gap-1.5 rounded-pill px-3.5 py-2 text-[13px] font-bold text-ink-strong transition hover:bg-black/5"
        style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
      >
        <Send size={14} strokeWidth={2.6} /> Share
      </button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="More actions"
            className="grid size-9 place-items-center rounded-pill text-ink-muted transition hover:bg-black/5"
            style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
          >
            <MoreHorizontal size={16} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {invoice.status !== "paid" && invoice.status !== "converted" && (
            <DropdownMenuItem onSelect={() => changeStatus("paid", "paid")}>
              <Check size={14} /> Mark as paid
            </DropdownMenuItem>
          )}
          {invoice.status !== "cancelled" && invoice.status !== "converted" && (
            <DropdownMenuItem onSelect={() => changeStatus("cancelled", "cancelled")}>
              <Ban size={14} /> Cancel invoice
            </DropdownMenuItem>
          )}
          {invoice.status === "cancelled" && (
            <DropdownMenuItem onSelect={() => changeStatus("issued", "issued")}>
              <Check size={14} /> Reinstate as issued
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {sharing && (
        <ShareInvoiceDialog
          invoice={{
            id: invoice.id,
            invoiceNo: invoice.invoiceNo,
            customerName: invoice.customerName,
            docType: invoice.docType,
          }}
          onClose={() => setSharing(false)}
        />
      )}
    </>
  );
}
