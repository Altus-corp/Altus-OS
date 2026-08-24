import Link from "next/link";
import { notFound } from "next/navigation";
import type { Route } from "next";
import {
  ArrowLeft,
  ArrowRightLeft,
  Building2,
  Clock,
  Download,
  Eye,
  Landmark,
  Pencil,
  User,
} from "lucide-react";
import { requireWorkspace } from "@/lib/auth/workspace-access";
import { PageShell } from "@/components/layout/page-shell";
import { getInvoice } from "@/lib/queries/billing-invoices";
import { formatInvoiceDate } from "@/lib/billing/fy";
import { formatInvoiceAmount, numericToPaise, toRupees } from "@/lib/billing/totals";
import { InvoiceActions } from "@/components/billing/invoice-actions";

/**
 * One invoice, in full: the printed document's data, its conversion link, the
 * share history, and the actions (convert, share, status, PDF).
 *
 * Everything shown is the invoice's OWN snapshot, not a live join to the
 * customer master — this page is what was actually sent, which is the point of
 * snapshotting in the first place.
 */
export const dynamic = "force-dynamic";

const PURPLE = "#7E22CE";

const STATUS_TONE: Record<string, { bg: string; fg: string; label: string }> = {
  draft: { bg: "#F1F5F9", fg: "#475569", label: "Draft" },
  issued: { bg: "#EDE9FE", fg: "#6D28D9", label: "Issued" },
  sent: { bg: "#DBEAFE", fg: "#1D4ED8", label: "Sent" },
  paid: { bg: "#DCFCE7", fg: "#15803D", label: "Paid" },
  cancelled: { bg: "#FEE2E2", fg: "#B91C1C", label: "Cancelled" },
  converted: { bg: "#FEF3C7", fg: "#B45309", label: "Converted to TI" },
};

export default async function InvoiceDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireWorkspace("billing");
  const { id } = await params;

  const detail = await getInvoice(id);
  if (!detail) notFound();

  const { invoice: inv, lines, shares, createdByName, linked } = detail;
  const isTax = inv.docType === "tax";
  const docLabel = isTax ? "Tax Invoice" : "Proforma Invoice";
  const tone = STATUS_TONE[inv.status] ?? STATUS_TONE.draft!;
  const rupees = (v: string | null) => toRupees(numericToPaise(v));

  const editable = inv.status !== "paid" && inv.status !== "cancelled" && inv.status !== "converted";

  return (
    <PageShell width="wide">
      <header className="mb-5">
        <Link
          href={(isTax ? "/billing/invoices" : "/billing/proforma") as Route}
          className="inline-flex items-center gap-1.5 text-[13px] font-bold text-ink-muted transition hover:text-ink-strong"
        >
          <ArrowLeft size={14} strokeWidth={2.6} /> Back to {docLabel}s
        </Link>

        <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1
                className="text-ink-strong"
                style={{
                  fontFamily: "var(--font-display), system-ui, sans-serif",
                  fontWeight: 900,
                  fontSize: "clamp(26px,3vw,38px)",
                  letterSpacing: "-0.03em",
                }}
              >
                {inv.invoiceNo}
              </h1>
              <span
                className="rounded-pill px-2.5 py-1 text-[12px] font-bold"
                style={{ background: tone.bg, color: tone.fg }}
              >
                {tone.label}
              </span>
              <span
                className="rounded-pill px-2.5 py-1 text-[12px] font-bold text-white"
                style={{ background: PURPLE }}
              >
                {docLabel}
              </span>
            </div>
            <p className="mt-1 text-[14px] text-ink-muted">
              {inv.customerName} · {formatInvoiceDate(inv.invoiceDate)} · FY {inv.fy}
            </p>
            {linked && (
              <p className="mt-1 text-[13px] font-semibold" style={{ color: PURPLE }}>
                <ArrowRightLeft size={13} className="mr-1 inline" strokeWidth={2.6} />
                {inv.convertedFromId ? "Converted from proforma " : "Converted to tax invoice "}
                <Link href={`/billing/${linked.id}` as Route} className="underline underline-offset-2">
                  {linked.invoiceNo}
                </Link>
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={`/billing/${inv.id}/pdf`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-pill px-3.5 py-2 text-[13px] font-bold text-ink-strong transition hover:bg-black/5"
              style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
            >
              <Eye size={14} strokeWidth={2.6} /> Preview
            </a>
            <a
              href={`/billing/${inv.id}/pdf?download=1`}
              className="inline-flex items-center gap-1.5 rounded-pill px-3.5 py-2 text-[13px] font-bold text-ink-strong transition hover:bg-black/5"
              style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
            >
              <Download size={14} strokeWidth={2.6} /> PDF
            </a>
            {editable && (
              <Link
                href={`/billing/${inv.id}/edit` as Route}
                className="inline-flex items-center gap-1.5 rounded-pill px-3.5 py-2 text-[13px] font-bold text-ink-strong transition hover:bg-black/5"
                style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
              >
                <Pencil size={14} strokeWidth={2.6} /> Edit
              </Link>
            )}
            <InvoiceActions
              invoice={{
                id: inv.id,
                invoiceNo: inv.invoiceNo,
                customerName: inv.customerName,
                docType: inv.docType,
                status: inv.status,
                alreadyConverted: Boolean(linked && !inv.convertedFromId),
              }}
            />
          </div>
        </div>
      </header>

      <div className="grid grid-cols-[minmax(0,1fr)_320px] gap-5 max-lg:grid-cols-1">
        <div className="space-y-5">
          {/* ── Parties ────────────────────────────────────────────────── */}
          <div className="grid grid-cols-2 gap-5 max-sm:grid-cols-1">
            <Panel title="Bill to" icon={<User size={15} strokeWidth={2.6} />}>
              <p className="text-[15px] font-bold text-ink-strong">{inv.customerName}</p>
              <Detail label="Kind Attn." value={inv.kindAttn} />
              <Detail label="Address" value={inv.billingAddress} />
              <Detail label="Contact" value={inv.contactNo} />
              <Detail label="GSTIN" value={inv.customerGstin} />
              <Detail
                label="Place of supply"
                value={
                  inv.customerState
                    ? `${inv.customerState}${inv.customerStateCode ? ` (${inv.customerStateCode})` : ""}`
                    : null
                }
              />
            </Panel>

            <Panel title="Billed by" icon={<Building2 size={15} strokeWidth={2.6} />}>
              <p className="text-[15px] font-bold text-ink-strong">{inv.entityName}</p>
              <Detail label="Address" value={inv.entityAddress} />
              <Detail label="GSTIN" value={inv.entityGstin} />
              <Detail label="PAN" value={inv.entityPan} />
              <Detail label="Invoice date" value={formatInvoiceDate(inv.invoiceDate)} />
              <Detail label="Payment due" value={inv.dueDate ? formatInvoiceDate(inv.dueDate) : null} />
            </Panel>
          </div>

          {/* ── Lines ──────────────────────────────────────────────────── */}
          <Panel title="Services">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-[13px]">
                <thead>
                  <tr className="border-b border-hairline text-left text-[11.5px] uppercase tracking-wide text-ink-subtle">
                    <th className="pb-2 font-bold">#</th>
                    <th className="pb-2 font-bold">Description</th>
                    <th className="pb-2 font-bold">SAC</th>
                    <th className="pb-2 text-right font-bold">Qty</th>
                    <th className="pb-2 text-right font-bold">Rate</th>
                    <th className="pb-2 text-right font-bold">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, i) => (
                    <tr key={l.id} className="border-b border-hairline/60">
                      <td className="py-2.5 text-ink-subtle">{i + 1}</td>
                      <td className="py-2.5 pr-3 font-medium text-ink-strong">{l.description}</td>
                      <td className="py-2.5 text-ink-muted">{l.sacCode ?? "—"}</td>
                      <td className="py-2.5 text-right tabular-nums text-ink-muted">
                        {Number(l.quantity)}
                      </td>
                      <td className="py-2.5 text-right tabular-nums text-ink-muted">
                        {formatInvoiceAmount(rupees(l.rate))}
                      </td>
                      <td className="py-2.5 text-right font-bold tabular-nums text-ink-strong">
                        {formatInvoiceAmount(rupees(l.amount))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {inv.notes && (
              <div className="mt-4 rounded-xl bg-surface-page px-3.5 py-3">
                <p className="text-[11.5px] font-bold uppercase tracking-wide text-ink-subtle">Notes</p>
                <p className="mt-1 whitespace-pre-wrap text-[13px] text-ink-muted">{inv.notes}</p>
              </div>
            )}
          </Panel>

          {/* ── Footer / legal ─────────────────────────────────────────── */}
          <Panel title="Payment & terms" icon={<Landmark size={15} strokeWidth={2.6} />}>
            <div className="grid grid-cols-2 gap-x-6 max-sm:grid-cols-1">
              <div>
                <Detail label="Bank" value={inv.bankName} />
                <Detail label="A/C No." value={inv.bankAccountNo} />
                <Detail label="IFSC" value={inv.bankIfsc} />
                <Detail label="Branch" value={inv.bankBranch} />
              </div>
              <div>
                <Detail label="PAN" value={inv.entityPan} />
                <Detail label="Interest" value={inv.interestTerms} />
                <Detail label="TDS" value={inv.tdsNote} />
                <Detail label="Signed" value={inv.signatureLabel} />
              </div>
            </div>
          </Panel>
        </div>

        {/* ── Totals + history rail ──────────────────────────────────────── */}
        <aside className="space-y-5">
          <div
            className="rounded-[20px] bg-surface-card p-5"
            style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 6px 24px -18px rgba(15,23,42,0.25)" }}
          >
            <h3 className="text-[15px] font-extrabold tracking-tight text-ink-strong">Totals</h3>
            <dl className="mt-3 space-y-2 text-[13px]">
              <Row label="Taxable value" value={formatInvoiceAmount(rupees(inv.subtotal))} />
              {inv.taxMode === "cgst_sgst" && (
                <>
                  <Row label={`CGST @ ${Number(inv.cgstRate)}%`} value={formatInvoiceAmount(rupees(inv.cgstAmount))} />
                  <Row label={`SGST @ ${Number(inv.sgstRate)}%`} value={formatInvoiceAmount(rupees(inv.sgstAmount))} />
                </>
              )}
              {inv.taxMode === "igst" && (
                <Row label={`IGST @ ${Number(inv.igstRate)}%`} value={formatInvoiceAmount(rupees(inv.igstAmount))} />
              )}
              {inv.taxMode === "exempt" && <Row label="GST" value="Exempt / Nil" />}
              {numericToPaise(inv.roundOff) !== 0 && (
                <Row label="Round off" value={formatInvoiceAmount(rupees(inv.roundOff))} />
              )}
            </dl>
            <div
              className="mt-4 flex items-center justify-between rounded-xl px-3.5 py-3"
              style={{ background: PURPLE, color: "#fff" }}
            >
              <span className="text-[12px] font-bold uppercase tracking-wide">Total</span>
              <span className="text-[18px] font-extrabold tabular-nums">
                {formatInvoiceAmount(rupees(inv.total))}
              </span>
            </div>
            {inv.amountInWords && (
              <p className="mt-2.5 text-[11.5px] leading-snug text-ink-subtle">{inv.amountInWords}</p>
            )}
          </div>

          <div
            className="rounded-[20px] bg-surface-card p-5"
            style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 6px 24px -18px rgba(15,23,42,0.25)" }}
          >
            <h3 className="flex items-center gap-1.5 text-[15px] font-extrabold tracking-tight text-ink-strong">
              <Clock size={15} strokeWidth={2.6} /> History
            </h3>
            <p className="mt-1 text-[12px] text-ink-subtle">
              Raised by {createdByName ?? "—"} on {formatInvoiceDate(inv.createdAt.toISOString().slice(0, 10))}
            </p>
            <ul className="mt-3 space-y-2.5">
              {shares.length === 0 && (
                <li className="text-[12.5px] text-ink-subtle">Not shared yet.</li>
              )}
              {shares.map((s) => (
                <li key={s.id} className="text-[12.5px] leading-snug">
                  <span className="font-bold capitalize text-ink-strong">{s.channel}</span>
                  {s.target && <span className="text-ink-muted"> → {s.target}</span>}
                  <span className={s.ok ? "text-green-700" : "text-red-600"}> · {s.ok ? "ok" : "failed"}</span>
                  {s.error && <div className="text-[11.5px] text-red-600">{s.error}</div>}
                  <div className="text-[11px] text-ink-subtle">
                    {s.sentByName ?? "—"} · {s.createdAt.toLocaleString("en-IN")}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>
    </PageShell>
  );
}

function Panel({
  title,
  icon,
  children,
}: {
  title: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section
      className="rounded-[20px] bg-surface-card p-5 max-md:p-4"
      style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 6px 24px -18px rgba(15,23,42,0.25)" }}
    >
      <h2 className="mb-3 flex items-center gap-1.5 text-[13px] font-bold uppercase tracking-wide text-ink-subtle">
        {icon}
        {title}
      </h2>
      {children}
    </section>
  );
}

function Detail({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <p className="mt-1.5 text-[12.5px] leading-snug">
      <span className="text-ink-subtle">{label}: </span>
      <span className="font-medium text-ink-strong">{value}</span>
    </p>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="font-bold tabular-nums text-ink-strong">{value}</dd>
    </div>
  );
}
