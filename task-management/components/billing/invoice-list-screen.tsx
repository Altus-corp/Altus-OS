import Link from "next/link";
import type { Route } from "next";
import { ArrowRightLeft, FileStack, Plus, ReceiptIndianRupee, TrendingUp, Wallet } from "lucide-react";
import { InvoiceTable } from "@/components/billing/invoice-table";
import { invoiceMetrics, listInvoices } from "@/lib/queries/billing-invoices";
import { listBillingCodes } from "@/lib/queries/billing-masters";
import { fyLabel, recentFyLabels } from "@/lib/billing/fy";
import { formatInvoiceAmount, numericToPaise, toRupees } from "@/lib/billing/totals";
import { BILLING_INVOICE_STATUSES, type BillingDocType, type BillingInvoiceStatus } from "@/db/schema";

/**
 * The shared Invoices / Proforma Invoices list screen.
 *
 * Both sidebar views are the SAME screen with a different `docType`, so the two
 * series can never drift apart in behaviour — one KPI band, one filter set, one
 * table. What differs is only what the series means: the proforma view swaps
 * the "Paid" KPI for "Awaiting conversion" and its rows carry the
 * Convert-to-Tax-Invoice button (see InvoiceTable).
 *
 * Filters live in the URL rather than component state so a filtered view is
 * linkable and survives a refresh, and so filtering happens in Postgres instead
 * of shipping the whole book to the browser.
 */

const PURPLE = "#9333ea";
const PURPLE_DEEP = "#7e22ce";

export interface InvoiceListScreenProps {
  docType: BillingDocType;
  /** This view's own path — filter links are built relative to it. */
  basePath: string;
  title: string;
  subtitle: string;
  searchParams: Record<string, string | string[] | undefined>;
}

const one = (v: string | string[] | undefined): string | undefined =>
  Array.isArray(v) ? v[0] : v;

export async function InvoiceListScreen({
  docType,
  basePath,
  title,
  subtitle,
  searchParams: sp,
}: InvoiceListScreenProps) {
  const today = new Date();
  const fyOptions = recentFyLabels(today, 3);
  const fy = one(sp.fy) ?? fyLabel(today);
  const code = one(sp.code) ?? "";
  const q = one(sp.q) ?? "";

  // Narrow the raw query string to a real status; anything unrecognised falls
  // back to "all" rather than silently filtering every row out.
  const rawStatus = one(sp.status);
  const status: BillingInvoiceStatus | "all" =
    rawStatus && (BILLING_INVOICE_STATUSES as readonly string[]).includes(rawStatus)
      ? (rawStatus as BillingInvoiceStatus)
      : "all";

  const filters = {
    docType,
    fy: fy === "all" ? null : fy,
    status,
    code: code || null,
    q: q || null,
  };

  const [rows, metrics, codes] = await Promise.all([
    listInvoices(filters),
    invoiceMetrics(filters),
    listBillingCodes(),
  ]);

  const rupees = (v: string) => toRupees(numericToPaise(v));
  const isTax = docType === "tax";

  /** Preserve every other filter when one control changes. */
  const href = (patch: Record<string, string>): Route => {
    const params = new URLSearchParams();
    const merged: Record<string, string> = { fy, status, code, q, ...patch };
    for (const [k, v] of Object.entries(merged)) {
      if (v && !(k === "status" && v === "all")) params.set(k, v);
    }
    const qs = params.toString();
    return (qs ? `${basePath}?${qs}` : basePath) as Route;
  };

  return (
    <>
      <header
        className="wg-rise relative mb-5 overflow-hidden rounded-[26px] px-7 py-6 max-md:px-4 max-md:py-5"
        style={{
          background: [
            `radial-gradient(120% 190% at 100% 0%, color-mix(in srgb, ${PURPLE} 9%, transparent), transparent 55%)`,
            `radial-gradient(80% 160% at 0% 100%, color-mix(in srgb, ${PURPLE} 5%, transparent), transparent 52%)`,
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
              {isTax ? <ReceiptIndianRupee size={13} strokeWidth={2.6} /> : <FileStack size={13} strokeWidth={2.6} />}
              Billing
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
              {title}
            </h1>
            <p className="mt-1.5 max-w-[76ch] text-[15px] font-medium text-ink-muted">{subtitle}</p>
          </div>

          <Link
            href={`/billing/new?doc=${docType}` as Route}
            className="inline-flex items-center gap-2 rounded-pill px-4 py-2.5 text-[13.5px] font-bold text-white transition hover:opacity-90"
            style={{ background: `linear-gradient(135deg, ${PURPLE}, ${PURPLE_DEEP})` }}
          >
            <Plus size={15} strokeWidth={2.8} /> New {isTax ? "tax invoice" : "proforma"}
          </Link>
        </div>
      </header>

      <section className="mb-5 grid grid-cols-4 gap-4 max-lg:grid-cols-2 max-sm:grid-cols-1">
        <Kpi
          icon={<FileStack size={16} strokeWidth={2.6} />}
          accent={PURPLE_DEEP}
          label={isTax ? "Tax invoices" : "Proforma invoices"}
          value={String(metrics.count)}
          caption={fy === "all" ? "all financial years" : `FY ${fy}`}
        />
        <Kpi
          icon={<Wallet size={16} strokeWidth={2.6} />}
          accent="#1D4ED8"
          label="Taxable value"
          value={formatInvoiceAmount(rupees(metrics.taxableValue))}
          caption="excluding GST"
        />
        <Kpi
          icon={<TrendingUp size={16} strokeWidth={2.6} />}
          accent="#15803D"
          label="Total revenue"
          value={formatInvoiceAmount(rupees(metrics.grandTotal))}
          caption={`incl. ${formatInvoiceAmount(rupees(metrics.taxTotal))} GST`}
        />
        {isTax ? (
          <Kpi
            icon={<ReceiptIndianRupee size={16} strokeWidth={2.6} />}
            accent="#B45309"
            label="Paid"
            value={formatInvoiceAmount(
              rupees(metrics.byStatus.find((s) => s.status === "paid")?.total ?? "0"),
            )}
            caption={`${metrics.byStatus.find((s) => s.status === "paid")?.count ?? 0} settled`}
          />
        ) : (
          <Kpi
            icon={<ArrowRightLeft size={16} strokeWidth={2.6} />}
            accent="#B45309"
            label="Awaiting conversion"
            value={String(metrics.pendingConversion)}
            caption="proformas not yet billed"
          />
        )}
      </section>

      <section
        className="mb-4 flex flex-wrap items-center gap-3 rounded-[18px] bg-surface-card px-4 py-3"
        style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
        aria-label="Filters"
      >
        <FilterGroup label="Financial year">
          {["all", ...fyOptions].map((f) => (
            <Pill key={f} href={href({ fy: f })} active={fy === f}>
              {f === "all" ? "All" : f}
            </Pill>
          ))}
        </FilterGroup>

        {codes.length > 0 && (
          <FilterGroup label="Service line">
            <Pill href={href({ code: "" })} active={!code}>
              All
            </Pill>
            {codes.map((c) => {
              const value = isTax ? c.taxCode : c.proformaCode;
              return (
                <Pill key={c.id} href={href({ code: value })} active={code === value}>
                  {c.key} · {value}
                </Pill>
              );
            })}
          </FilterGroup>
        )}
      </section>

      <InvoiceTable rows={rows} docType={docType} />
    </>
  );
}

/* ── Presentational pieces (shared by this screen and the dashboard) ─────── */

export function Kpi({
  icon,
  accent,
  label,
  value,
  caption,
}: {
  icon: React.ReactNode;
  accent: string;
  label: string;
  value: string;
  caption: string;
}) {
  return (
    <div
      className="wg-rise rounded-[20px] bg-surface-card p-4"
      style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 6px 24px -18px rgba(15,23,42,0.25)" }}
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className="inline-grid size-8 shrink-0 place-items-center rounded-xl"
          style={{ background: `color-mix(in srgb, ${accent} 12%, transparent)`, color: accent }}
        >
          {icon}
        </span>
        <span className="text-[12px] font-bold uppercase tracking-wide text-ink-subtle">{label}</span>
      </div>
      <p className="mt-2.5 truncate text-[24px] font-extrabold tracking-tight text-ink-strong">{value}</p>
      <p className="mt-0.5 text-[12px] font-medium text-ink-subtle">{caption}</p>
    </div>
  );
}

function FilterGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 text-[11.5px] font-bold uppercase tracking-wide text-ink-subtle">{label}</span>
      {children}
    </div>
  );
}

function Pill({ href, active, children }: { href: Route; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "true" : undefined}
      className="rounded-pill px-2.5 py-1 text-[12px] font-bold transition"
      style={
        active
          ? { background: PURPLE_DEEP, color: "#fff" }
          : { boxShadow: "inset 0 0 0 1px var(--color-hairline)", color: "var(--color-ink-muted)" }
      }
    >
      {children}
    </Link>
  );
}
