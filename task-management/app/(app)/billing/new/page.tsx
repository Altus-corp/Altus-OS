import Link from "next/link";
import type { Route } from "next";
import { ArrowLeft, FilePlus2 } from "lucide-react";
import { requireWorkspace } from "@/lib/auth/workspace-access";
import { PageShell } from "@/components/layout/page-shell";
import { InvoiceForm } from "@/components/billing/invoice-form";
import { loadInvoiceFormData } from "@/lib/queries/billing-masters";

/**
 * Raise a new Proforma or Tax invoice.
 *
 * Every dropdown the editor needs (entities, customers, codes, service tree,
 * SAC roster) is loaded here in ONE parallel round-trip and handed down as
 * props — the editor is a client component and must not fetch.
 */
export const dynamic = "force-dynamic";

export default async function NewInvoicePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireWorkspace("billing");
  const sp = await searchParams;
  const { entities, customers, codes, services, sacCodes } = await loadInvoiceFormData();

  // `?doc=tax` from the Invoices list pre-selects the series you were looking
  // at; the picker in the form still lets you switch before saving.
  const raw = Array.isArray(sp.doc) ? sp.doc[0] : sp.doc;
  const docType: "proforma" | "tax" = raw === "tax" ? "tax" : "proforma";

  const blocked =
    !entities.length
      ? "No billing entity is configured. Add one in Admin → Billing settings before raising an invoice."
      : !codes.length
        ? "No service-line codes are configured. Add them in Admin → Billing settings → Code Settings."
        : !customers.length
          ? "There are no customers in the master yet. Add one in the Customer Master first."
          : null;

  return (
    <PageShell width="wide">
      <header className="mb-5">
        <Link
          href={"/billing" as Route}
          className="inline-flex items-center gap-1.5 text-[13px] font-bold text-ink-muted transition hover:text-ink-strong"
        >
          <ArrowLeft size={14} strokeWidth={2.6} /> Back to Billing
        </Link>
        <h1
          className="mt-2 flex items-center gap-2.5 text-ink-strong"
          style={{
            fontFamily: "var(--font-display), system-ui, sans-serif",
            fontWeight: 900,
            fontSize: "clamp(26px,3vw,38px)",
            letterSpacing: "-0.03em",
          }}
        >
          <FilePlus2 size={26} strokeWidth={2.4} style={{ color: "#7E22CE" }} />
          New invoice
        </h1>
      </header>

      {blocked ? (
        <div className="rounded-[20px] bg-amber-50 px-5 py-4 text-[14px] font-medium text-amber-900">
          {blocked}
        </div>
      ) : (
        <InvoiceForm
          entities={entities}
          customers={customers}
          codes={codes}
          services={services}
          sacCodes={sacCodes}
          defaultDocType={docType}
        />
      )}
    </PageShell>
  );
}
