import Link from "next/link";
import type { Route } from "next";
import { Table2 } from "lucide-react";
import { requireWorkspace } from "@/lib/auth/workspace-access";
import { PageShell } from "@/components/layout/page-shell";
import { TallyExportPanel } from "@/components/billing/tally-export-panel";
import { listInvoices } from "@/lib/queries/billing-invoices";
import { fyLabel, recentFyLabels } from "@/lib/billing/fy";

/**
 * TALLY EXPORT — select tax invoices, download Tally-compliant sales entries.
 *
 * Scoped by financial year because that is how the books are closed; the year
 * lives in the URL so a "FY 24-25 export" link can be shared with the accountant.
 */
export const dynamic = "force-dynamic";

const PURPLE = "#9333ea";
const PURPLE_DEEP = "#7e22ce";

const one = (v: string | string[] | undefined): string | undefined =>
  Array.isArray(v) ? v[0] : v;

export default async function TallyExportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireWorkspace("billing");
  const sp = await searchParams;

  const today = new Date();
  const fyOptions = recentFyLabels(today, 3);
  const fy = one(sp.fy) ?? fyLabel(today);

  const rows = await listInvoices({
    docType: "tax",
    fy: fy === "all" ? null : fy,
    status: "all",
  });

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
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div className="min-w-0">
            <span
              className="inline-flex items-center gap-2 rounded-pill px-3 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-white"
              style={{ background: `linear-gradient(135deg, ${PURPLE}, ${PURPLE_DEEP})` }}
            >
              <Table2 size={13} strokeWidth={2.6} /> Billing · Tally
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
              Tally Export
            </h1>
            <p className="mt-1.5 max-w-[76ch] text-[15px] font-medium text-ink-muted">
              Tick the tax invoices to hand over, pick a format, and download a Tally-ready Sales
              voucher file.
            </p>
          </div>

          <nav aria-label="Financial year" className="flex flex-wrap items-center gap-1.5">
            {["all", ...fyOptions].map((f) => (
              <Link
                key={f}
                href={`/billing/tally-export?fy=${f}` as Route}
                aria-current={fy === f ? "page" : undefined}
                className="rounded-pill px-2.5 py-1 text-[12px] font-bold transition"
                style={
                  fy === f
                    ? { background: PURPLE_DEEP, color: "#fff" }
                    : { boxShadow: "inset 0 0 0 1px var(--color-hairline)", color: "var(--color-ink-muted)" }
                }
              >
                {f === "all" ? "All years" : f}
              </Link>
            ))}
          </nav>
        </div>
      </header>

      <TallyExportPanel rows={rows} />
    </PageShell>
  );
}
