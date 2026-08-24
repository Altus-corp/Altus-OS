import { requireWorkspace } from "@/lib/auth/workspace-access";
import { PageShell } from "@/components/layout/page-shell";
import { InvoiceListScreen } from "@/components/billing/invoice-list-screen";

/**
 * INVOICES — the master list of Tax Invoices, with filtering and bulk actions
 * (multi-select → Export for Tally, right in the table's selection bar).
 */
export const dynamic = "force-dynamic";

export default async function TaxInvoicesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireWorkspace("billing");
  const sp = await searchParams;

  return (
    <PageShell width="wide">
      <InvoiceListScreen
        docType="tax"
        basePath="/billing/invoices"
        title="Tax Invoices"
        subtitle="Every tax invoice raised — filter, select and export to Tally."
        searchParams={sp}
      />
    </PageShell>
  );
}
