"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Building2,
  ChevronRight,
  Hash,
  Layers,
  Pencil,
  Plus,
  Power,
  Tag,
  X,
} from "lucide-react";
import { fireToast } from "@/lib/toast";
import type { CodeRow, EntityOption, SacRow, ServiceNode } from "@/lib/queries/billing-masters";
import {
  setBillingCodeActive,
  setSacCodeActive,
  setServiceActive,
  upsertBillingCode,
  upsertBillingEntity,
  upsertSacCode,
  upsertService,
} from "@/app/(admin)/admin/billing-settings/actions";

/**
 * Admin Panel → Billing settings. Four tabs, one page:
 *
 *   Code Settings  — the fixed number prefix per service line, separately for
 *                    Proforma and Tax invoices. This is where "52" in
 *                    52/48/25-26 is configured.
 *   Entities       — who issues the invoice, and everything its footer prints
 *                    (PAN, bank block, interest terms, TDS note, signature).
 *   SAC Codes      — the SAC roster the invoice editor offers.
 *   Services       — the service-description tree: parents plus module sub-items,
 *                    each mapped to the SACs it may use.
 *
 * Nothing here deletes. Every row is referenced by issued invoices, so the only
 * removal is deactivation.
 */

const PURPLE = "#7E22CE";

type Tab = "codes" | "entities" | "sac" | "services";

export function BillingSettingsTabs({
  codes,
  entities,
  sacCodes,
  services,
}: {
  codes: CodeRow[];
  entities: (EntityOption & { isActive?: boolean; sortOrder?: number })[];
  sacCodes: SacRow[];
  services: ServiceNode[];
}) {
  const [tab, setTab] = useState<Tab>("codes");

  const TABS: { key: Tab; label: string; Icon: typeof Hash; count: number }[] = [
    { key: "codes", label: "Code Settings", Icon: Hash, count: codes.length },
    { key: "entities", label: "Entities", Icon: Building2, count: entities.length },
    { key: "sac", label: "SAC Codes", Icon: Tag, count: sacCodes.length },
    { key: "services", label: "Services", Icon: Layers, count: services.length },
  ];

  return (
    <>
      <nav className="mb-5 flex flex-wrap gap-2" aria-label="Billing settings sections">
        {TABS.map(({ key, label, Icon, count }) => {
          const active = tab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              aria-current={active ? "page" : undefined}
              className="inline-flex items-center gap-1.5 rounded-pill px-3.5 py-2 text-[13px] font-bold transition"
              style={
                active
                  ? { background: PURPLE, color: "#fff" }
                  : { boxShadow: "inset 0 0 0 1px var(--color-hairline)", color: "var(--color-ink-muted)" }
              }
            >
              <Icon size={14} strokeWidth={2.6} />
              {label}
              <span className={active ? "opacity-70" : "opacity-60"}>({count})</span>
            </button>
          );
        })}
      </nav>

      {tab === "codes" && <CodesPanel codes={codes} />}
      {tab === "entities" && <EntitiesPanel entities={entities} />}
      {tab === "sac" && <SacPanel sacCodes={sacCodes} />}
      {tab === "services" && <ServicesPanel services={services} sacCodes={sacCodes} />}
    </>
  );
}

/* ═══════════════════════════════ CODE SETTINGS ═══════════════════════════ */

function CodesPanel({ codes }: { codes: CodeRow[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<CodeRow | "new" | null>(null);
  const [, start] = useTransition();

  return (
    <Panel
      title="Invoice number codes"
      subtitle="The fixed prefix per service line. Proforma and Tax invoices keep separate series, so each can have its own code."
      onAdd={() => setEditing("new")}
      addLabel="Add code"
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[620px] text-[13px]">
          <thead>
            <tr className="border-b border-hairline text-left text-[11.5px] uppercase tracking-wide text-ink-subtle">
              <th className="pb-2 font-bold">Key</th>
              <th className="pb-2 font-bold">Service line</th>
              <th className="pb-2 font-bold">Proforma code</th>
              <th className="pb-2 font-bold">Tax code</th>
              <th className="pb-2 font-bold">Example</th>
              <th className="pb-2 text-right font-bold">Actions</th>
            </tr>
          </thead>
          <tbody>
            {codes.map((c) => (
              <tr key={c.id} className="border-b border-hairline/60">
                <td className="py-2.5 font-bold text-ink-strong">{c.key}</td>
                <td className="py-2.5 text-ink-muted">{c.label}</td>
                <td className="py-2.5 font-mono text-ink-strong">{c.proformaCode}</td>
                <td className="py-2.5 font-mono text-ink-strong">{c.taxCode}</td>
                <td className="py-2.5 font-mono text-[12px] text-ink-subtle">
                  {c.taxCode}/48/25-26
                </td>
                <td className="py-2.5">
                  <div className="flex items-center justify-end gap-1">
                    {!c.isActive && (
                      <span className="rounded-pill bg-slate-100 px-2 py-0.5 text-[10.5px] font-bold text-slate-600">
                        Inactive
                      </span>
                    )}
                    <IconBtn label={`Edit ${c.key}`} onClick={() => setEditing(c)}>
                      <Pencil size={14} />
                    </IconBtn>
                    <IconBtn
                      label={c.isActive ? `Deactivate ${c.key}` : `Reactivate ${c.key}`}
                      onClick={() =>
                        start(async () => {
                          const res = await setBillingCodeActive(c.id, !c.isActive);
                          if (!res.ok) fireToast({ type: "error", message: res.error });
                          else router.refresh();
                        })
                      }
                    >
                      <Power size={14} />
                    </IconBtn>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <CodeDialog
          row={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      )}
    </Panel>
  );
}

function CodeDialog({
  row,
  onClose,
  onSaved,
}: {
  row: CodeRow | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState({
    key: row?.key ?? "",
    label: row?.label ?? "",
    proformaCode: row?.proformaCode ?? "",
    taxCode: row?.taxCode ?? "",
    isActive: row?.isActive ?? true,
    sortOrder: row?.sortOrder ?? 100,
  });
  const [saving, start] = useTransition();

  return (
    <Sheet
      title={row ? `Edit code ${row.key}` : "Add invoice code"}
      description="The prefix is fixed per service line and appears as the first segment of every invoice number."
      onClose={onClose}
      saving={saving}
      onSave={() =>
        start(async () => {
          const res = await upsertBillingCode(row?.id ?? null, draft);
          if (!res.ok) {
            fireToast({ type: "error", message: res.error });
            return;
          }
          fireToast({ type: "success", message: "Code saved." });
          onSaved();
        })
      }
    >
      <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
        <F label="Key" required>
          <input
            value={draft.key}
            onChange={(e) => setDraft({ ...draft, key: e.target.value.toUpperCase() })}
            placeholder="WMS"
            className={inp}
          />
        </F>
        <F label="Service line name" required>
          <input
            value={draft.label}
            onChange={(e) => setDraft({ ...draft, label: e.target.value })}
            placeholder="Retainer / Consulting"
            className={inp}
          />
        </F>
        <F label="Proforma code" required>
          <input
            value={draft.proformaCode}
            onChange={(e) => setDraft({ ...draft, proformaCode: e.target.value })}
            placeholder="52"
            className={`${inp} font-mono`}
          />
        </F>
        <F label="Tax invoice code" required>
          <input
            value={draft.taxCode}
            onChange={(e) => setDraft({ ...draft, taxCode: e.target.value })}
            placeholder="52"
            className={`${inp} font-mono`}
          />
        </F>
        <F label="Sort order">
          <input
            type="number"
            value={draft.sortOrder}
            onChange={(e) => setDraft({ ...draft, sortOrder: Number(e.target.value) })}
            className={inp}
          />
        </F>
      </div>
      <p className="mt-3 rounded-xl bg-surface-page px-3.5 py-2.5 text-[12px] leading-snug text-ink-muted">
        Numbers come out as <b className="font-mono">{draft.taxCode || "52"}/48/25-26</b> — code, running
        sequence, financial year. The sequence counter is per code, per document type, per year and is
        managed automatically.
      </p>
    </Sheet>
  );
}

/* ═══════════════════════════════ ENTITIES ════════════════════════════════ */

function EntitiesPanel({ entities }: { entities: (EntityOption & { isActive?: boolean })[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<EntityOption | "new" | null>(null);

  return (
    <Panel
      title="Billing entities"
      subtitle="Who issues the invoice. Each entity owns its own PAN, bank block, interest terms, TDS note and signature line — these print in the invoice footer."
      onAdd={() => setEditing("new")}
      addLabel="Add entity"
    >
      <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
        {entities.map((e) => (
          <div
            key={e.id}
            className="rounded-[16px] p-4"
            style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-[14.5px] font-bold text-ink-strong">{e.name}</p>
                <p className="truncate text-[12px] text-ink-subtle">{e.legalName}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <span
                  className="rounded-pill px-2 py-0.5 text-[10.5px] font-bold"
                  style={
                    e.isGstRegistered
                      ? { background: "#DCFCE7", color: "#15803D" }
                      : { background: "#F1F5F9", color: "#475569" }
                  }
                >
                  {e.isGstRegistered ? "GST" : "Non-GST"}
                </span>
                <IconBtn label={`Edit ${e.name}`} onClick={() => setEditing(e)}>
                  <Pencil size={14} />
                </IconBtn>
              </div>
            </div>
            <dl className="mt-3 space-y-1 text-[12px]">
              <KV k="GSTIN" v={e.gstin} />
              <KV k="PAN" v={e.pan} />
              <KV k="State" v={e.state ? `${e.state} (${e.stateCode ?? "—"})` : null} />
              <KV k="Bank" v={e.bankName} />
              <KV k="A/C" v={e.bankAccountNo} />
              <KV k="IFSC" v={e.bankIfsc} />
            </dl>
          </div>
        ))}
      </div>

      {editing && (
        <EntityDialog
          row={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      )}
    </Panel>
  );
}

function EntityDialog({
  row,
  onClose,
  onSaved,
}: {
  row: EntityOption | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [d, setD] = useState({
    name: row?.name ?? "",
    legalName: row?.legalName ?? "",
    isGstRegistered: row?.isGstRegistered ?? true,
    gstin: row?.gstin ?? "",
    pan: row?.pan ?? "",
    address: row?.address ?? "",
    state: row?.state ?? "",
    stateCode: row?.stateCode ?? "",
    email: "",
    phone: "",
    bankName: row?.bankName ?? "",
    bankAccountNo: row?.bankAccountNo ?? "",
    bankIfsc: row?.bankIfsc ?? "",
    bankBranch: row?.bankBranch ?? "",
    interestTerms: row?.interestTerms ?? "",
    tdsNote: row?.tdsNote ?? "",
    signatureLabel: row?.signatureLabel ?? "",
    isActive: true,
    sortOrder: 100,
  });
  const [saving, start] = useTransition();
  const set = (patch: Partial<typeof d>) => setD((x) => ({ ...x, ...patch }));

  return (
    <Sheet
      title={row ? `Edit ${row.name}` : "Add billing entity"}
      description="Everything here prints on the invoice — get the bank block and legal notes exactly right."
      wide
      onClose={onClose}
      saving={saving}
      onSave={() =>
        start(async () => {
          const payload = {
            ...d,
            gstin: d.gstin || null,
            pan: d.pan || null,
            address: d.address || null,
            state: d.state || null,
            stateCode: d.stateCode || null,
            email: d.email || null,
            phone: d.phone || null,
            bankName: d.bankName || null,
            bankAccountNo: d.bankAccountNo || null,
            bankIfsc: d.bankIfsc || null,
            bankBranch: d.bankBranch || null,
            interestTerms: d.interestTerms || null,
            tdsNote: d.tdsNote || null,
            signatureLabel: d.signatureLabel || null,
          };
          const res = await upsertBillingEntity(row?.id ?? null, payload);
          if (!res.ok) {
            fireToast({ type: "error", message: res.error });
            return;
          }
          fireToast({ type: "success", message: "Entity saved." });
          onSaved();
        })
      }
    >
      <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
        <F label="Display name" required>
          <input value={d.name} onChange={(e) => set({ name: e.target.value })} className={inp} />
        </F>
        <F label="Legal name (printed)" required>
          <input value={d.legalName} onChange={(e) => set({ legalName: e.target.value })} className={inp} />
        </F>

        <F label="GST registered" className="col-span-2 max-sm:col-span-1">
          <label className="flex items-center gap-2.5 rounded-xl bg-surface-page px-3 py-2.5">
            <input
              type="checkbox"
              checked={d.isGstRegistered}
              onChange={(e) => set({ isGstRegistered: e.target.checked })}
              className="size-4 accent-[#7E22CE]"
            />
            <span className="text-[13px] text-ink-muted">
              Unticked ⇒ every invoice from this entity is exempt / zero-tax.
            </span>
          </label>
        </F>

        <F label="GSTIN">
          <input
            value={d.gstin}
            onChange={(e) => set({ gstin: e.target.value.toUpperCase() })}
            maxLength={15}
            className={`${inp} font-mono`}
          />
        </F>
        <F label="PAN">
          <input
            value={d.pan}
            onChange={(e) => set({ pan: e.target.value.toUpperCase() })}
            maxLength={10}
            className={`${inp} font-mono`}
          />
        </F>

        <F label="Address" className="col-span-2 max-sm:col-span-1">
          <textarea
            value={d.address}
            onChange={(e) => set({ address: e.target.value })}
            rows={2}
            className={`${inp} resize-none`}
          />
        </F>

        <F label="State">
          <input value={d.state} onChange={(e) => set({ state: e.target.value })} className={inp} />
        </F>
        <F label="State code">
          <input
            value={d.stateCode}
            onChange={(e) => set({ stateCode: e.target.value })}
            maxLength={2}
            placeholder="27"
            className={inp}
          />
        </F>

        <F label="Bank name">
          <input value={d.bankName} onChange={(e) => set({ bankName: e.target.value })} className={inp} />
        </F>
        <F label="A/C number">
          <input
            value={d.bankAccountNo}
            onChange={(e) => set({ bankAccountNo: e.target.value })}
            className={`${inp} font-mono`}
          />
        </F>
        <F label="IFSC">
          <input
            value={d.bankIfsc}
            onChange={(e) => set({ bankIfsc: e.target.value.toUpperCase() })}
            className={`${inp} font-mono`}
          />
        </F>
        <F label="Branch">
          <input value={d.bankBranch} onChange={(e) => set({ bankBranch: e.target.value })} className={inp} />
        </F>

        <F label="Interest terms" className="col-span-2 max-sm:col-span-1">
          <textarea
            value={d.interestTerms}
            onChange={(e) => set({ interestTerms: e.target.value })}
            rows={2}
            placeholder="Interest @ 18% p.a. is chargeable on all payments not made within the agreed credit period."
            className={`${inp} resize-none`}
          />
        </F>
        <F label="TDS note" className="col-span-2 max-sm:col-span-1">
          <input
            value={d.tdsNote}
            onChange={(e) => set({ tdsNote: e.target.value })}
            placeholder="TDS applicable under Section 194J."
            className={inp}
          />
        </F>
        <F label="Signature line" className="col-span-2 max-sm:col-span-1">
          <input
            value={d.signatureLabel}
            onChange={(e) => set({ signatureLabel: e.target.value })}
            placeholder="For Altus Corp"
            className={inp}
          />
        </F>
      </div>
    </Sheet>
  );
}

/* ═══════════════════════════════ SAC CODES ═══════════════════════════════ */

function SacPanel({ sacCodes }: { sacCodes: SacRow[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<SacRow | "new" | null>(null);
  const [, start] = useTransition();

  return (
    <Panel
      title="SAC codes"
      subtitle="Services Accounting Codes offered on invoice lines. Map them to services on the Services tab to narrow the dropdown."
      onAdd={() => setEditing("new")}
      addLabel="Add SAC"
    >
      <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
        {sacCodes.map((s) => (
          <div
            key={s.id}
            className="flex items-center justify-between gap-3 rounded-[14px] px-3.5 py-2.5"
            style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
          >
            <div className="min-w-0">
              <p className="font-mono text-[13.5px] font-bold text-ink-strong">{s.code}</p>
              <p className="truncate text-[12px] text-ink-subtle">{s.description}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {!s.isActive && (
                <span className="rounded-pill bg-slate-100 px-2 py-0.5 text-[10.5px] font-bold text-slate-600">
                  Inactive
                </span>
              )}
              <IconBtn label={`Edit ${s.code}`} onClick={() => setEditing(s)}>
                <Pencil size={14} />
              </IconBtn>
              <IconBtn
                label={s.isActive ? `Deactivate ${s.code}` : `Reactivate ${s.code}`}
                onClick={() =>
                  start(async () => {
                    const res = await setSacCodeActive(s.id, !s.isActive);
                    if (!res.ok) fireToast({ type: "error", message: res.error });
                    else router.refresh();
                  })
                }
              >
                <Power size={14} />
              </IconBtn>
            </div>
          </div>
        ))}
        {!sacCodes.length && (
          <p className="text-[13px] text-ink-subtle">
            No SAC codes yet. Add the ones Altus bills under (e.g. 998311 — Management consulting).
          </p>
        )}
      </div>

      {editing && (
        <SacDialog
          row={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      )}
    </Panel>
  );
}

function SacDialog({ row, onClose, onSaved }: { row: SacRow | null; onClose: () => void; onSaved: () => void }) {
  const [d, setD] = useState({
    code: row?.code ?? "",
    description: row?.description ?? "",
    isActive: row?.isActive ?? true,
    sortOrder: row?.sortOrder ?? 100,
  });
  const [saving, start] = useTransition();

  return (
    <Sheet
      title={row ? `Edit SAC ${row.code}` : "Add SAC code"}
      description="Printed on each invoice line it's attached to."
      onClose={onClose}
      saving={saving}
      onSave={() =>
        start(async () => {
          const res = await upsertSacCode(row?.id ?? null, d);
          if (!res.ok) {
            fireToast({ type: "error", message: res.error });
            return;
          }
          fireToast({ type: "success", message: "SAC code saved." });
          onSaved();
        })
      }
    >
      <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
        <F label="SAC code" required>
          <input
            value={d.code}
            onChange={(e) => setD({ ...d, code: e.target.value })}
            placeholder="998311"
            className={`${inp} font-mono`}
          />
        </F>
        <F label="Sort order">
          <input
            type="number"
            value={d.sortOrder}
            onChange={(e) => setD({ ...d, sortOrder: Number(e.target.value) })}
            className={inp}
          />
        </F>
        <F label="Description" required className="col-span-2 max-sm:col-span-1">
          <input
            value={d.description}
            onChange={(e) => setD({ ...d, description: e.target.value })}
            placeholder="Management consulting and management services"
            className={inp}
          />
        </F>
      </div>
    </Sheet>
  );
}

/* ═══════════════════════════════ SERVICES ════════════════════════════════ */

function ServicesPanel({ services, sacCodes }: { services: ServiceNode[]; sacCodes: SacRow[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<
    { node: ServiceNode | null; parentId: string | null } | null
  >(null);
  const [, start] = useTransition();

  return (
    <Panel
      title="Service descriptions"
      subtitle="The invoice editor's service dropdown. A service with sub-items shows a second dropdown for its modules (M1…M5)."
      onAdd={() => setEditing({ node: null, parentId: null })}
      addLabel="Add service"
    >
      <div className="space-y-3">
        {services.map((s) => (
          <div
            key={s.id}
            className="rounded-[16px] p-4"
            style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[14px] font-bold text-ink-strong">
                  {s.name}
                  {!s.isActive && (
                    <span className="ml-2 rounded-pill bg-slate-100 px-2 py-0.5 text-[10.5px] font-bold text-slate-600">
                      Inactive
                    </span>
                  )}
                </p>
                {s.description && <p className="text-[12px] text-ink-subtle">{s.description}</p>}
                <p className="mt-0.5 text-[11.5px] text-ink-subtle">
                  Default SAC: <span className="font-mono">{s.sacCode ?? "—"}</span>
                  {s.sacCodeIds.length > 0 && ` · ${s.sacCodeIds.length} SAC option(s)`}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setEditing({ node: null, parentId: s.id })}
                  className="inline-flex items-center gap-1 rounded-pill px-2.5 py-1 text-[11.5px] font-bold text-ink-muted transition hover:bg-black/5"
                  style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
                >
                  <Plus size={12} strokeWidth={2.8} /> Module
                </button>
                <IconBtn label={`Edit ${s.name}`} onClick={() => setEditing({ node: s, parentId: null })}>
                  <Pencil size={14} />
                </IconBtn>
                <IconBtn
                  label={s.isActive ? `Deactivate ${s.name}` : `Reactivate ${s.name}`}
                  onClick={() =>
                    start(async () => {
                      const res = await setServiceActive(s.id, !s.isActive);
                      if (!res.ok) fireToast({ type: "error", message: res.error });
                      else router.refresh();
                    })
                  }
                >
                  <Power size={14} />
                </IconBtn>
              </div>
            </div>

            {s.children.length > 0 && (
              <ul className="mt-3 space-y-1.5 border-l-2 border-hairline pl-3">
                {s.children.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-1.5 text-[12.5px]">
                      <ChevronRight size={12} className="shrink-0 text-ink-subtle" />
                      <span className="truncate font-semibold text-ink-strong">{c.name}</span>
                      <span className="shrink-0 font-mono text-[11px] text-ink-subtle">
                        {c.sacCode ?? ""}
                      </span>
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      <IconBtn
                        label={`Edit ${c.name}`}
                        onClick={() => setEditing({ node: c, parentId: s.id })}
                      >
                        <Pencil size={13} />
                      </IconBtn>
                      <IconBtn
                        label={c.isActive ? `Deactivate ${c.name}` : `Reactivate ${c.name}`}
                        onClick={() =>
                          start(async () => {
                            const res = await setServiceActive(c.id, !c.isActive);
                            if (!res.ok) fireToast({ type: "error", message: res.error });
                            else router.refresh();
                          })
                        }
                      >
                        <Power size={13} />
                      </IconBtn>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
        {!services.length && (
          <p className="text-[13px] text-ink-subtle">
            No services yet. Add one (e.g. &ldquo;Fees for WMS&rdquo;) and give it modules M1–M5.
          </p>
        )}
      </div>

      {editing && (
        <ServiceDialog
          node={editing.node}
          parentId={editing.parentId}
          sacCodes={sacCodes}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      )}
    </Panel>
  );
}

function ServiceDialog({
  node,
  parentId,
  sacCodes,
  onClose,
  onSaved,
}: {
  node: ServiceNode | null;
  parentId: string | null;
  sacCodes: SacRow[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [d, setD] = useState({
    name: node?.name ?? "",
    description: node?.description ?? "",
    sacCodeId: node?.sacCodeId ?? "",
    sacCodeIds: node?.sacCodeIds ?? [],
    isActive: node?.isActive ?? true,
    sortOrder: node?.sortOrder ?? 100,
  });
  const [saving, start] = useTransition();

  function toggleSac(id: string) {
    setD((x) => ({
      ...x,
      sacCodeIds: x.sacCodeIds.includes(id)
        ? x.sacCodeIds.filter((s) => s !== id)
        : [...x.sacCodeIds, id],
    }));
  }

  return (
    <Sheet
      title={node ? `Edit ${node.name}` : parentId ? "Add module" : "Add service"}
      description={
        parentId
          ? "A module appears in the second dropdown once its parent service is chosen."
          : "Top-level services appear in the invoice editor's service dropdown."
      }
      onClose={onClose}
      saving={saving}
      onSave={() =>
        start(async () => {
          const res = await upsertService(node?.id ?? null, {
            ...d,
            parentId: parentId ?? null,
            description: d.description || null,
            sacCodeId: d.sacCodeId || null,
          });
          if (!res.ok) {
            fireToast({ type: "error", message: res.error });
            return;
          }
          fireToast({ type: "success", message: "Service saved." });
          onSaved();
        })
      }
    >
      <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
        <F label="Name" required>
          <input
            value={d.name}
            onChange={(e) => setD({ ...d, name: e.target.value })}
            placeholder={parentId ? "M1" : "Fees for WMS"}
            className={inp}
          />
        </F>
        <F label="Sort order">
          <input
            type="number"
            value={d.sortOrder}
            onChange={(e) => setD({ ...d, sortOrder: Number(e.target.value) })}
            className={inp}
          />
        </F>
        <F label="Default line description" className="col-span-2 max-sm:col-span-1">
          <input
            value={d.description}
            onChange={(e) => setD({ ...d, description: e.target.value })}
            placeholder="Falls back to the name if left blank."
            className={inp}
          />
        </F>
        <F label="Default SAC" className="col-span-2 max-sm:col-span-1">
          <select
            value={d.sacCodeId}
            onChange={(e) => setD({ ...d, sacCodeId: e.target.value })}
            className={inp}
          >
            <option value="">— none —</option>
            {sacCodes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} — {s.description}
              </option>
            ))}
          </select>
        </F>
        <F label="SAC codes offered for this service" className="col-span-2 max-sm:col-span-1">
          <div className="flex flex-wrap gap-1.5">
            {sacCodes.map((s) => {
              const on = d.sacCodeIds.includes(s.id);
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => toggleSac(s.id)}
                  className="rounded-pill px-2.5 py-1 font-mono text-[11.5px] font-bold transition"
                  style={
                    on
                      ? { background: PURPLE, color: "#fff" }
                      : { boxShadow: "inset 0 0 0 1px var(--color-hairline)", color: "var(--color-ink-muted)" }
                  }
                >
                  {s.code}
                </button>
              );
            })}
          </div>
          <p className="mt-1.5 text-[11.5px] text-ink-subtle">
            Pick none to offer every active SAC — a half-configured catalogue should never block billing.
          </p>
        </F>
      </div>
    </Sheet>
  );
}

/* ═══════════════════════════════ SHARED BITS ═════════════════════════════ */

const inp =
  "w-full rounded-xl border border-hairline bg-surface-page px-3 py-2.5 text-[14px] text-ink-strong outline-none transition focus:border-[#9333EA]";

function Panel({
  title,
  subtitle,
  onAdd,
  addLabel,
  children,
}: {
  title: string;
  subtitle: string;
  onAdd: () => void;
  addLabel: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className="rounded-[20px] bg-surface-card p-5 max-md:p-4"
      style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 6px 24px -18px rgba(15,23,42,0.25)" }}
    >
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[15px] font-extrabold tracking-tight text-ink-strong">{title}</h2>
          <p className="mt-0.5 max-w-[80ch] text-[12.5px] text-ink-subtle">{subtitle}</p>
        </div>
        <button
          type="button"
          onClick={onAdd}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-pill px-3.5 py-2 text-[13px] font-bold text-white transition hover:opacity-90"
          style={{ background: `linear-gradient(135deg, #9333EA, ${PURPLE})` }}
        >
          <Plus size={14} strokeWidth={2.8} /> {addLabel}
        </button>
      </header>
      {children}
    </section>
  );
}

function Sheet({
  title,
  description,
  wide,
  saving,
  onSave,
  onClose,
  children,
}: {
  title: string;
  description: string;
  wide?: boolean;
  saving: boolean;
  onSave: () => void;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm" />
        <Dialog.Content
          className={`fixed left-1/2 top-1/2 z-50 max-h-[90vh] ${wide ? "w-[min(760px,94vw)]" : "w-[min(560px,94vw)]"} -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[22px] bg-surface-card p-6 shadow-2xl focus:outline-none`}
        >
          <div className="mb-5 flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="text-[17px] font-extrabold tracking-tight text-ink-strong">
                {title}
              </Dialog.Title>
              <Dialog.Description className="mt-0.5 text-[13px] text-ink-muted">
                {description}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close"
                className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-muted transition hover:bg-black/5"
              >
                <X size={16} />
              </button>
            </Dialog.Close>
          </div>

          {children}

          <div className="mt-6 flex items-center justify-end gap-2">
            <Dialog.Close asChild>
              <button
                type="button"
                className="rounded-pill px-3.5 py-2 text-[13px] font-bold text-ink-muted transition hover:bg-black/5"
              >
                Cancel
              </button>
            </Dialog.Close>
            <button
              type="button"
              onClick={onSave}
              disabled={saving}
              className="rounded-pill px-4 py-2 text-[13px] font-bold text-white transition hover:opacity-90 disabled:opacity-50"
              style={{ background: `linear-gradient(135deg, #9333EA, ${PURPLE})` }}
            >
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function F({
  label,
  required,
  className = "",
  children,
}: {
  label: string;
  required?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={className}>
      <label className="mb-1.5 block text-[11.5px] font-bold uppercase tracking-wide text-ink-subtle">
        {label}
        {required && <span className="ml-0.5 text-red-500">*</span>}
      </label>
      {children}
    </div>
  );
}

function KV({ k, v }: { k: string; v: string | null | undefined }) {
  if (!v) return null;
  return (
    <div className="flex justify-between gap-3">
      <dt className="shrink-0 text-ink-subtle">{k}</dt>
      <dd className="truncate font-medium text-ink-strong">{v}</dd>
    </div>
  );
}

function IconBtn({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="grid size-7 place-items-center rounded-lg text-ink-muted transition hover:bg-black/5"
    >
      {children}
    </button>
  );
}
