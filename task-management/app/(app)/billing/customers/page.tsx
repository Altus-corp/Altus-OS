import Link from "next/link";
import type { Route } from "next";
import { ArrowLeft, Users } from "lucide-react";
import { requireWorkspace } from "@/lib/auth/workspace-access";
import { PageShell } from "@/components/layout/page-shell";
import { CustomerMaster } from "@/components/billing/customer-master";
import { listBillingCustomers } from "@/lib/queries/billing-masters";
import { formatInvoiceAmount, numericToPaise, toRupees } from "@/lib/billing/totals";

/**
 * CUSTOMER MASTER — the central registry of client profiles, GSTINs, addresses,
 * contacts and billing histories. Inactive customers are listed too (filtered
 * by the table) so a deactivated account can be found and reinstated.
 */
export const dynamic = "force-dynamic";

const PURPLE = "#9333ea";
const PURPLE_DEEP = "#7e22ce";

export default async function CustomerMasterPage() {
  await requireWorkspace("billing");
  const customers = await listBillingCustomers(true);

  const active = customers.filter((c) => c.isActive).length;
  const registered = customers.filter((c) => c.gstin).length;
  const billed = customers.reduce((sum, c) => sum + numericToPaise(c.billedTotal), 0);

  return (
    <PageShell width="wide">
      <header
        className="wg-rise relative mb-5 overflow-hidden rounded-[26px] px-7 py-6 max-md:px-4 max-md:py-5"
        style={{
          background: [
            `radial-gradient(120% 190% at 100% 0%, color-mix(in srgb, ${PURPLE} 9%, transparent), transparent 55%)`,
            "rgba(255, 255, 255, 0.72)",
          ].join(", "),
          backdropFilter: "blur(14px) saturate(140%)",
          boxShadow:
            "inset 0 0 0 1px var(--color-hairline), inset 0 1px 0 rgba(255,255,255,0.85), 0 18px 44px -28px rgba(15,23,42,0.22)",
        }}
      >
        <Link
          href={"/billing" as Route}
          className="inline-flex items-center gap-1.5 text-[13px] font-bold text-ink-muted transition hover:text-ink-strong"
        >
          <ArrowLeft size={14} strokeWidth={2.6} /> Back to Billing
        </Link>

        <div className="mt-2 flex flex-wrap items-end justify-between gap-6">
          <div>
            <span
              className="inline-flex items-center gap-2 rounded-pill px-3 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-white"
              style={{ background: `linear-gradient(135deg, ${PURPLE}, ${PURPLE_DEEP})` }}
            >
              <Users size={13} strokeWidth={2.6} /> Billing · Customer Master
            </span>
            <h1
              className="mt-3 text-ink-strong"
              style={{
                fontFamily: "var(--font-display), system-ui, sans-serif",
                fontWeight: 900,
                fontSize: "clamp(28px,3.4vw,42px)",
                letterSpacing: "-0.03em",
                lineHeight: 1.02,
              }}
            >
              Customer Master
            </h1>
            <p className="mt-1.5 max-w-[76ch] text-[15px] font-medium text-ink-muted">
              Client profiles, GSTINs, addresses, contacts and billing history — one registry that
              auto-fills every invoice.
            </p>
          </div>

          <dl className="flex flex-wrap gap-6">
            <Stat label="Customers" value={String(customers.length)} caption={`${active} active`} />
            <Stat label="GST-registered" value={String(registered)} caption="with a GSTIN on file" />
            <Stat
              label="Billed to date"
              value={formatInvoiceAmount(toRupees(billed))}
              caption="tax invoices, all years"
            />
          </dl>
        </div>
      </header>

      <CustomerMaster customers={customers} />
    </PageShell>
  );
}

function Stat({ label, value, caption }: { label: string; value: string; caption: string }) {
  return (
    <div>
      <dt className="text-[11px] font-bold uppercase tracking-wide text-ink-subtle">{label}</dt>
      <dd className="mt-0.5 text-[22px] font-extrabold tracking-tight text-ink-strong">{value}</dd>
      <dd className="text-[11.5px] text-ink-subtle">{caption}</dd>
    </div>
  );
}
