"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import { AlertTriangle, CheckCircle2, Info, Plus, Trash2 } from "lucide-react";
import { Select } from "@/components/ui/select";
import { fireToast } from "@/lib/toast";
import { decideTax, gstinDetails } from "@/lib/billing/gst";
import {
  BILLING_CYCLE_DAYS,
  cycleOptionsFor,
  formatInvoiceDate,
  isCycleDate,
  nextCycleDate,
} from "@/lib/billing/fy";
import { computeTotals, formatInvoiceAmount } from "@/lib/billing/totals";
import { codeForDocType, formatInvoiceNo, fyForInvoiceDate } from "@/lib/billing/numbering";
import type { CodeRow, CustomerRow, EntityOption, SacRow, ServiceNode } from "@/lib/queries/billing-masters";
import { createInvoice, updateInvoice } from "@/app/(app)/billing/actions";

/**
 * The invoice editor — Entity + Document Type → Customer → Lines → Totals.
 *
 * THREE behaviours worth calling out, because they're the ones the spec is
 * really about and they're easy to get subtly wrong:
 *
 * 1. AUTO-POPULATE. Picking a customer fills Kind Attn / Address / Contact /
 *    GSTIN. Those fields stay EDITABLE — the copy belongs to this invoice, not
 *    to the master. Re-picking the same customer re-fills them (an explicit
 *    "reset to master" gesture); typing in them does not write back.
 *
 * 2. GSTIN → STATE. Editing the GSTIN re-derives state + state code from the
 *    number itself and immediately re-decides the tax split, so the CGST/SGST ↔
 *    IGST flip is visible before saving, not a surprise on the PDF.
 *
 * 3. THE PREVIEW IS A PREVIEW. Every number shown here is recomputed on the
 *    server from the same pure functions (`lib/billing/gst`, `…/totals`) before
 *    anything is written. This component cannot set a rate or a total.
 */

const PURPLE = "#7E22CE";

interface DraftLine {
  key: string;
  serviceId: string;
  subServiceId: string;
  description: string;
  sacCode: string;
  quantity: string;
  rate: string;
}

export interface InvoiceFormInitial {
  id: string;
  docType: "proforma" | "tax";
  entityId: string;
  customerId: string;
  codeKey: string;
  invoiceDate: string;
  dueDate: string | null;
  kindAttn: string | null;
  billingAddress: string | null;
  contactNo: string | null;
  customerGstin: string | null;
  notes: string | null;
  lines: {
    serviceId: string | null;
    subServiceId: string | null;
    description: string;
    sacCode: string | null;
    quantity: string;
    rate: string;
  }[];
}

let keySeq = 0;
const newKey = () => `line-${++keySeq}`;

const blankLine = (): DraftLine => ({
  key: newKey(),
  serviceId: "",
  subServiceId: "",
  description: "",
  sacCode: "",
  quantity: "1",
  rate: "",
});

export function InvoiceForm({
  entities,
  customers,
  codes,
  services,
  sacCodes,
  initial,
  defaultDocType = "proforma",
}: {
  entities: EntityOption[];
  customers: CustomerRow[];
  codes: CodeRow[];
  services: ServiceNode[];
  sacCodes: SacRow[];
  initial?: InvoiceFormInitial;
  /** Which series a NEW invoice starts on — set from `/billing/new?doc=`. */
  defaultDocType?: "proforma" | "tax";
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const [docType, setDocType] = useState<"proforma" | "tax">(initial?.docType ?? defaultDocType);
  const [entityId, setEntityId] = useState(initial?.entityId ?? entities[0]?.id ?? "");
  const [customerId, setCustomerId] = useState(initial?.customerId ?? "");
  const [codeKey, setCodeKey] = useState(initial?.codeKey ?? codes[0]?.key ?? "");
  const [invoiceDate, setInvoiceDate] = useState(initial?.invoiceDate ?? nextCycleDate());
  const [dueDate, setDueDate] = useState(initial?.dueDate ?? "");

  // The customer snapshot for THIS invoice.
  const [kindAttn, setKindAttn] = useState(initial?.kindAttn ?? "");
  const [billingAddress, setBillingAddress] = useState(initial?.billingAddress ?? "");
  const [contactNo, setContactNo] = useState(initial?.contactNo ?? "");
  const [gstin, setGstin] = useState(initial?.customerGstin ?? "");

  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [lines, setLines] = useState<DraftLine[]>(
    initial?.lines.length
      ? initial.lines.map((l) => ({
          key: newKey(),
          serviceId: l.serviceId ?? "",
          subServiceId: l.subServiceId ?? "",
          description: l.description,
          sacCode: l.sacCode ?? "",
          quantity: l.quantity,
          rate: l.rate,
        }))
      : [blankLine()],
  );

  const entity = entities.find((e) => e.id === entityId);
  const customer = customers.find((c) => c.id === customerId);
  const codeRow = codes.find((c) => c.key === codeKey);

  /** Auto-populate — see note 1 in the header comment. */
  function pickCustomer(id: string) {
    setCustomerId(id);
    const c = customers.find((x) => x.id === id);
    if (!c) return;
    setKindAttn(c.kindAttn ?? "");
    setBillingAddress([c.address, c.city, c.state, c.pincode].filter(Boolean).join(", "));
    setContactNo(c.contactNo ?? "");
    setGstin(c.gstin ?? "");
  }

  /** GSTIN → state, and therefore → tax split. See note 2. */
  const gstInfo = useMemo(() => gstinDetails(gstin), [gstin]);

  const taxDecision = useMemo(
    () =>
      decideTax({
        entityGstRegistered: entity?.isGstRegistered ?? true,
        entityStateCode: entity?.stateCode,
        customerGstin: gstin,
        customerStateCode: gstInfo.stateCode ?? customer?.stateCode ?? null,
      }),
    [entity, gstin, gstInfo.stateCode, customer?.stateCode],
  );

  const totals = useMemo(
    () =>
      computeTotals(
        lines.map((l) => ({
          description: l.description,
          sacCode: l.sacCode,
          quantity: Number(l.quantity) || 0,
          rate: Number(l.rate) || 0,
        })),
        taxDecision,
      ),
    [lines, taxDecision],
  );

  /** The number this invoice WILL take — prefix and FY are known now; the
   *  sequence is allocated server-side at save, so it shows as "next". */
  const previewNo = codeRow
    ? formatInvoiceNo({
        code: codeForDocType(codeRow, docType),
        seq: 0,
        fy: fyForInvoiceDate(invoiceDate),
      }).replace("/0/", "/…/")
    : "—";

  const offCycle = invoiceDate && !isCycleDate(invoiceDate);
  const cycleChoices = invoiceDate ? cycleOptionsFor(invoiceDate) : [];

  function patchLine(key: string, patch: Partial<DraftLine>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  /** Choosing a service fills the description and pre-selects its SAC. */
  function pickService(key: string, serviceId: string) {
    const svc = services.find((s) => s.id === serviceId);
    patchLine(key, {
      serviceId,
      subServiceId: "",
      description: svc?.description ?? svc?.name ?? "",
      sacCode: svc?.sacCode ?? "",
    });
  }

  function pickSubService(key: string, subId: string) {
    const line = lines.find((l) => l.key === key);
    const parent = services.find((s) => s.id === line?.serviceId);
    const child = parent?.children.find((c) => c.id === subId);
    if (!child) {
      patchLine(key, { subServiceId: "" });
      return;
    }
    patchLine(key, {
      subServiceId: subId,
      description: `${parent?.name ?? ""} — ${child.description ?? child.name}`.trim(),
      sacCode: child.sacCode ?? parent?.sacCode ?? "",
    });
  }

  /** SAC options narrow to the ones the chosen service allows. Empty allow-list
   *  ⇒ offer everything, so a half-configured catalogue never blocks billing. */
  function sacOptionsFor(line: DraftLine) {
    const svc = services.find((s) => s.id === line.serviceId);
    const child = svc?.children.find((c) => c.id === line.subServiceId);
    const allowed = (child?.sacCodeIds.length ? child.sacCodeIds : svc?.sacCodeIds) ?? [];
    const pool = allowed.length ? sacCodes.filter((s) => allowed.includes(s.id)) : sacCodes;
    return pool.map((s) => ({ value: s.code, label: `${s.code} — ${s.description}` }));
  }

  function submit() {
    if (!customerId) {
      fireToast({ type: "error", message: "Select a customer first." });
      return;
    }
    if (!entityId) {
      fireToast({ type: "error", message: "Select a billing entity." });
      return;
    }

    const payload = {
      docType,
      entityId,
      customerId,
      codeKey,
      invoiceDate,
      dueDate: dueDate || null,
      kindAttn: kindAttn || null,
      billingAddress: billingAddress || null,
      contactNo: contactNo || null,
      customerGstin: gstin || null,
      notes: notes || null,
      lines: lines.map((l) => ({
        serviceId: l.serviceId || null,
        subServiceId: l.subServiceId || null,
        description: l.description,
        sacCode: l.sacCode || null,
        quantity: Number(l.quantity) || 0,
        rate: Number(l.rate) || 0,
      })),
    };

    start(async () => {
      const res = initial ? await updateInvoice(initial.id, payload) : await createInvoice(payload);
      if (!res.ok) {
        fireToast({ type: "error", message: res.error });
        return;
      }
      const id = "id" in res ? res.id : initial!.id;
      fireToast({
        type: "success",
        message: initial
          ? "Invoice updated."
          : `${docType === "tax" ? "Tax invoice" : "Proforma invoice"} ${"invoiceNo" in res ? res.invoiceNo : ""} created.`,
      });
      router.push(`/billing/${id}` as Route);
      router.refresh();
    });
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_320px] gap-5 max-lg:grid-cols-1">
      <div className="space-y-5">
        {/* ── Document ────────────────────────────────────────────────── */}
        <Card title="Document" subtitle="Which entity is billing, and what kind of document this is.">
          <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
            <Field label="Entity type">
              <Select
                options={entities.map((e) => ({
                  value: e.id,
                  label: `${e.name}${e.isGstRegistered ? "" : " · Non-GST"}`,
                }))}
                value={entityId}
                onValueChange={setEntityId}
                placeholder="Select entity"
              />
            </Field>

            <Field label="Document type">
              <div className="flex gap-2">
                {(
                  [
                    { key: "proforma" as const, label: "Proforma Invoice" },
                    { key: "tax" as const, label: "Tax Invoice" },
                  ]
                ).map((d) => (
                  <button
                    key={d.key}
                    type="button"
                    // Changing type on an existing invoice would re-number it and
                    // orphan every reference; conversion is the supported path.
                    disabled={Boolean(initial)}
                    onClick={() => setDocType(d.key)}
                    className="flex-1 rounded-xl px-3 py-2.5 text-[13px] font-bold transition disabled:opacity-50"
                    style={
                      docType === d.key
                        ? { background: PURPLE, color: "#fff" }
                        : { boxShadow: "inset 0 0 0 1px var(--color-hairline)", color: "var(--color-ink-muted)" }
                    }
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </Field>

            <Field label="Service line (code)">
              <Select
                options={codes.map((c) => ({
                  value: c.key,
                  label: `${c.key} — ${c.label} · ${codeForDocType(c, docType)}`,
                }))}
                value={codeKey}
                onValueChange={setCodeKey}
                placeholder="Select code"
              />
              <Hint>
                Number will be <b>{previewNo}</b> — prefix is fixed per service line (Admin → Billing
                settings); the sequence is allocated on save.
              </Hint>
            </Field>

            <Field label="Invoice date">
              <input
                type="date"
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
                className={inputCls}
              />
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {cycleChoices.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setInvoiceDate(d)}
                    className="rounded-pill px-2 py-0.5 text-[11px] font-bold transition"
                    style={
                      invoiceDate === d
                        ? { background: PURPLE, color: "#fff" }
                        : { boxShadow: "inset 0 0 0 1px var(--color-hairline)", color: "var(--color-ink-muted)" }
                    }
                  >
                    {formatInvoiceDate(d).slice(0, 6)}
                  </button>
                ))}
              </div>
              {offCycle ? (
                <Hint tone="warn">
                  Off-cycle date. Billing runs on the {BILLING_CYCLE_DAYS.join("th, ")}th — allowed, but
                  double-check it's deliberate.
                </Hint>
              ) : (
                <Hint tone="ok">On the billing cycle.</Hint>
              )}
            </Field>

            <Field label="Payment due (optional)">
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className={inputCls}
              />
            </Field>
          </div>
        </Card>

        {/* ── Customer ────────────────────────────────────────────────── */}
        <Card
          title="Bill to"
          subtitle="Picking a customer fills these from the master. Edits here apply to this invoice only."
        >
          <Field label="Customer">
            <Select
              options={customers.map((c) => ({
                value: c.id,
                label: c.gstin ? `${c.name} · ${c.gstin}` : c.name,
              }))}
              value={customerId}
              onValueChange={pickCustomer}
              placeholder="Select customer"
              searchable
            />
          </Field>

          <div className="mt-4 grid grid-cols-2 gap-4 max-sm:grid-cols-1">
            <Field label="Kind Attn.">
              <input value={kindAttn} onChange={(e) => setKindAttn(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Contact no.">
              <input value={contactNo} onChange={(e) => setContactNo(e.target.value)} className={inputCls} />
            </Field>
            <Field label="GSTIN" className="col-span-2 max-sm:col-span-1">
              <input
                value={gstin}
                onChange={(e) => setGstin(e.target.value.toUpperCase())}
                placeholder="27ABCDE1234F1Z5"
                maxLength={15}
                className={inputCls}
              />
              {gstin ? (
                gstInfo.valid ? (
                  <Hint tone="ok">
                    Valid · {gstInfo.state} ({gstInfo.stateCode}) · PAN {gstInfo.pan}
                  </Hint>
                ) : (
                  <Hint tone="warn">
                    Not a valid GSTIN yet — check the 15 characters. Saving will be refused.
                  </Hint>
                )
              ) : (
                <Hint>No GSTIN — the customer is treated as unregistered.</Hint>
              )}
            </Field>
            <Field label="Billing address" className="col-span-2 max-sm:col-span-1">
              <textarea
                value={billingAddress}
                onChange={(e) => setBillingAddress(e.target.value)}
                rows={2}
                className={`${inputCls} resize-none`}
              />
            </Field>
          </div>
        </Card>

        {/* ── Lines ───────────────────────────────────────────────────── */}
        <Card title="Services" subtitle="Service description drives the SAC code; both are admin-managed.">
          <div className="space-y-3">
            {lines.map((line, i) => {
              const svc = services.find((s) => s.id === line.serviceId);
              const amount = (Number(line.quantity) || 0) * (Number(line.rate) || 0);
              return (
                <div
                  key={line.key}
                  className="rounded-[16px] p-3.5"
                  style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
                >
                  <div className="mb-2.5 flex items-center justify-between">
                    <span className="text-[11.5px] font-bold uppercase tracking-wide text-ink-subtle">
                      Line {i + 1}
                    </span>
                    {lines.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setLines((p) => p.filter((l) => l.key !== line.key))}
                        aria-label={`Remove line ${i + 1}`}
                        className="grid size-7 place-items-center rounded-lg text-ink-muted transition hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
                    <Field label="Service">
                      <Select
                        options={services.map((s) => ({ value: s.id, label: s.name }))}
                        value={line.serviceId}
                        onValueChange={(v) => pickService(line.key, v)}
                        placeholder="Select service"
                      />
                    </Field>

                    {/* Sub-dropdown appears only when the service HAS modules. */}
                    {svc && svc.children.length > 0 && (
                      <Field label="Module">
                        <Select
                          options={svc.children.map((c) => ({ value: c.id, label: c.name }))}
                          value={line.subServiceId}
                          onValueChange={(v) => pickSubService(line.key, v)}
                          placeholder="Select module"
                        />
                      </Field>
                    )}

                    <Field label="Description" className="col-span-2 max-sm:col-span-1">
                      <input
                        value={line.description}
                        onChange={(e) => patchLine(line.key, { description: e.target.value })}
                        placeholder="Description printed on the invoice"
                        className={inputCls}
                      />
                    </Field>

                    <Field label="SAC code">
                      <Select
                        options={sacOptionsFor(line)}
                        value={line.sacCode}
                        onValueChange={(v) => patchLine(line.key, { sacCode: v })}
                        placeholder="Select SAC"
                        searchable
                      />
                    </Field>

                    <div className="grid grid-cols-3 gap-2">
                      <Field label="Qty">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={line.quantity}
                          onChange={(e) => patchLine(line.key, { quantity: e.target.value })}
                          className={inputCls}
                        />
                      </Field>
                      <Field label="Rate">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={line.rate}
                          onChange={(e) => patchLine(line.key, { rate: e.target.value })}
                          className={inputCls}
                        />
                      </Field>
                      <Field label="Amount">
                        <div className="flex h-[42px] items-center justify-end rounded-xl bg-surface-page px-3 text-[14px] font-bold tabular-nums text-ink-strong">
                          {formatInvoiceAmount(amount)}
                        </div>
                      </Field>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setLines((p) => [...p, blankLine()])}
            className="mt-3 inline-flex items-center gap-1.5 rounded-pill px-3.5 py-2 text-[13px] font-bold text-ink-strong transition hover:bg-black/5"
            style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
          >
            <Plus size={14} strokeWidth={2.8} /> Add line
          </button>
        </Card>

        <Card title="Notes" subtitle="Printed under the totals on the invoice.">
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
            placeholder="Purchase order reference, delivery period, anything the customer needs to see."
            className={`${inputCls} resize-none`}
          />
        </Card>
      </div>

      {/* ── Sticky totals rail ─────────────────────────────────────────── */}
      <aside className="lg:sticky lg:top-6 lg:self-start">
        <div
          className="rounded-[20px] bg-surface-card p-5"
          style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 6px 24px -18px rgba(15,23,42,0.25)" }}
        >
          <h3 className="text-[15px] font-extrabold tracking-tight text-ink-strong">Summary</h3>

          <div
            className="mt-3 rounded-xl px-3 py-2.5 text-[12px] font-medium leading-snug"
            style={{ background: "#F6EEFE", color: "#6B21A8" }}
          >
            <div className="mb-1 flex items-center gap-1.5 font-bold">
              <Info size={13} strokeWidth={2.6} />
              {taxDecision.mode === "cgst_sgst"
                ? "CGST + SGST"
                : taxDecision.mode === "igst"
                  ? "IGST"
                  : "Exempt / Nil"}
            </div>
            {taxDecision.reason}
          </div>

          <dl className="mt-4 space-y-2 text-[13px]">
            <Row label="Taxable value" value={formatInvoiceAmount(totals.subtotal)} />
            {totals.mode === "cgst_sgst" && (
              <>
                <Row label={`CGST @ ${totals.cgstRate}%`} value={formatInvoiceAmount(totals.cgst)} />
                <Row label={`SGST @ ${totals.sgstRate}%`} value={formatInvoiceAmount(totals.sgst)} />
              </>
            )}
            {totals.mode === "igst" && (
              <Row label={`IGST @ ${totals.igstRate}%`} value={formatInvoiceAmount(totals.igst)} />
            )}
            {totals.roundOff !== 0 && (
              <Row label="Round off" value={formatInvoiceAmount(totals.roundOff)} />
            )}
          </dl>

          <div
            className="mt-4 flex items-center justify-between rounded-xl px-3.5 py-3"
            style={{ background: PURPLE, color: "#fff" }}
          >
            <span className="text-[12px] font-bold uppercase tracking-wide">Total</span>
            <span className="text-[18px] font-extrabold tabular-nums">
              {formatInvoiceAmount(totals.total)}
            </span>
          </div>

          <button
            type="button"
            onClick={submit}
            disabled={pending}
            className="mt-4 w-full rounded-pill py-3 text-[14px] font-bold text-white transition hover:opacity-90 disabled:opacity-50"
            style={{ background: `linear-gradient(135deg, #9333EA, ${PURPLE})` }}
          >
            {pending
              ? "Saving…"
              : initial
                ? "Save changes"
                : `Create ${docType === "tax" ? "tax invoice" : "proforma"}`}
          </button>

          <p className="mt-2.5 text-[11.5px] leading-snug text-ink-subtle">
            Totals and tax are recalculated on the server before saving — this panel is a preview.
          </p>
        </div>
      </aside>
    </div>
  );
}

/* ── Presentational atoms ────────────────────────────────────────────────── */

const inputCls =
  "w-full rounded-xl border border-hairline bg-surface-page px-3 py-2.5 text-[14px] text-ink-strong outline-none transition focus:border-[#9333EA]";

function Card({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className="rounded-[20px] bg-surface-card p-5 max-md:p-4"
      style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 6px 24px -18px rgba(15,23,42,0.25)" }}
    >
      <header className="mb-4">
        <h2 className="text-[15px] font-extrabold tracking-tight text-ink-strong">{title}</h2>
        {subtitle && <p className="mt-0.5 text-[12.5px] text-ink-subtle">{subtitle}</p>}
      </header>
      {children}
    </section>
  );
}

function Field({
  label,
  className = "",
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={className}>
      <label className="mb-1.5 block text-[11.5px] font-bold uppercase tracking-wide text-ink-subtle">
        {label}
      </label>
      {children}
    </div>
  );
}

function Hint({ children, tone }: { children: React.ReactNode; tone?: "ok" | "warn" }) {
  const color = tone === "ok" ? "#15803D" : tone === "warn" ? "#B45309" : "var(--color-ink-subtle)";
  const Icon = tone === "ok" ? CheckCircle2 : tone === "warn" ? AlertTriangle : null;
  return (
    <p className="mt-1.5 flex items-start gap-1 text-[11.5px] leading-snug" style={{ color }}>
      {Icon && <Icon size={12} strokeWidth={2.6} className="mt-0.5 shrink-0" />}
      <span>{children}</span>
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
