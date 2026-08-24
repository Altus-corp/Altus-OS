import { requireWorkspace } from "@/lib/auth/workspace-access";
import { PageShell } from "@/components/layout/page-shell";
import { InvoiceListScreen } from "@/components/billing/invoice-list-screen";

/**
 * PROFORMA INVOICES — the PI series. Each unconverted row carries the one-click
 * "Convert to TI" button (rendered by InvoiceTable for this doc type), and the
 * KPI band swaps "Paid" for "Awaiting conversion" so the backlog of proformas
 * still to be billed is the number you see first.
 */
export const dynamic = "force-dynamic";

export default async function ProformaInvoicesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireWorkspace("billing");
  const sp = await searchParams;

  return (
    <PageShell width="wide">
      <InvoiceListScreen
        docType="proforma"
        basePath="/billing/proforma"
        title="Proforma Invoices"
        subtitle="Quotes and pre-bills. Convert one to a tax invoice in a single click — the data carries over and a new TI number is issued."
        searchParams={sp}
      />
    </PageShell>
  );
}
