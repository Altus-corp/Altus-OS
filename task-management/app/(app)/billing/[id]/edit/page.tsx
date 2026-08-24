import Link from "next/link";
import { notFound } from "next/navigation";
import type { Route } from "next";
import { ArrowLeft, Pencil } from "lucide-react";
import { requireWorkspace } from "@/lib/auth/workspace-access";
import { PageShell } from "@/components/layout/page-shell";
import { InvoiceForm } from "@/components/billing/invoice-form";
import { getInvoice } from "@/lib/queries/billing-invoices";
import { loadInvoiceFormData, listBillingCodes } from "@/lib/queries/billing-masters";

/**
 * Edit an invoice's content. The NUMBER is fixed — see `updateInvoice` in the
 * actions file for why. Paid, cancelled and converted documents are locked and
 * bounce back to the detail page.
 */
export const dynamic = "force-dynamic";

export default async function EditInvoicePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireWorkspace("billing");
  const { id } = await params;

  const [detail, form, allCodes] = await Promise.all([
    getInvoice(id),
    loadInvoiceFormData(),
    // Include inactive codes: an invoice raised under a since-retired service
    // line must still resolve its own code, or the editor would silently move
    // it to a different series on save.
    listBillingCodes(true),
  ]);
  if (!detail) notFound();

  const { invoice: inv, lines } = detail;
  const locked = inv.status === "paid" || inv.status === "cancelled" || inv.status === "converted";

  // Map the stored prefix back to its service-line key.
  const codeKey =
    allCodes.find((c) => (inv.docType === "tax" ? c.taxCode : c.proformaCode) === inv.code)?.key ??
    allCodes[0]?.key ??
    "";

  return (
    <PageShell width="wide">
      <header className="mb-5">
        <Link
          href={`/billing/${inv.id}` as Route}
          className="inline-flex items-center gap-1.5 text-[13px] font-bold text-ink-muted transition hover:text-ink-strong"
        >
          <ArrowLeft size={14} strokeWidth={2.6} /> Back to {inv.invoiceNo}
        </Link>
        <h1
          className="mt-2 flex items-center gap-2.5 text-ink-strong"
          style={{
            fontFamily: "var(--font-display), system-ui, sans-serif",
            fontWeight: 900,
            fontSize: "clamp(24px,2.8vw,34px)",
            letterSpacing: "-0.03em",
          }}
        >
          <Pencil size={22} strokeWidth={2.4} style={{ color: "#7E22CE" }} />
          Edit {inv.invoiceNo}
        </h1>
        <p className="mt-1 text-[13px] text-ink-muted">
          The invoice number never changes on edit — it is already on record with the customer.
        </p>
      </header>

      {locked ? (
        <div className="rounded-[20px] bg-amber-50 px-5 py-4 text-[14px] font-medium text-amber-900">
          This invoice is {inv.status} and can no longer be edited.{" "}
          <Link href={`/billing/${inv.id}` as Route} className="font-bold underline">
            Back to the invoice
          </Link>
        </div>
      ) : (
        <InvoiceForm
          entities={form.entities}
          customers={form.customers}
          codes={allCodes.filter((c) => c.isActive || c.key === codeKey)}
          services={form.services}
          sacCodes={form.sacCodes}
          initial={{
            id: inv.id,
            docType: inv.docType,
            entityId: inv.entityId ?? "",
            customerId: inv.customerId ?? "",
            codeKey,
            invoiceDate: inv.invoiceDate,
            dueDate: inv.dueDate,
            kindAttn: inv.kindAttn,
            billingAddress: inv.billingAddress,
            contactNo: inv.contactNo,
            customerGstin: inv.customerGstin,
            notes: inv.notes,
            lines: lines.map((l) => ({
              serviceId: l.serviceId,
              subServiceId: l.subServiceId,
              description: l.description,
              sacCode: l.sacCode,
              quantity: l.quantity,
              rate: l.rate,
            })),
          }}
        />
      )}
    </PageShell>
  );
}
