"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, CheckCircle2, Pencil, Plus, Power, X } from "lucide-react";
import { DataTable } from "@/components/admin/ui/data-table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { fireToast } from "@/lib/toast";
import { gstinDetails } from "@/lib/billing/gst";
import { formatInvoiceDate } from "@/lib/billing/fy";
import { formatInvoiceAmount, numericToPaise, toRupees } from "@/lib/billing/totals";
import type { CustomerRow } from "@/lib/queries/billing-masters";
import { createCustomer, updateCustomer } from "@/app/(app)/billing/actions";

/**
 * CUSTOMER MASTER — the central client registry: profiles, GSTINs, addresses,
 * contacts, and each customer's billing history rolled up from their invoices.
 *
 * There is no delete. A customer with issued invoices cannot be removed without
 * orphaning documents, so "remove" is deactivation: the row leaves the invoice
 * picker and keeps its history.
 */

const PURPLE = "#7E22CE";

const empty = {
  name: "",
  kindAttn: "",
  address: "",
  city: "",
  state: "",
  stateCode: "",
  pincode: "",
  gstin: "",
  pan: "",
  contactPerson: "",
  contactNo: "",
  email: "",
  notes: "",
  isActive: true,
};
type Draft = typeof empty;

export function CustomerMaster({ customers }: { customers: CustomerRow[] }) {
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const router = useRouter();
  const [pending, start] = useTransition();

  function openNew() {
    setEditing({ id: null, draft: { ...empty } });
  }

  function openEdit(c: CustomerRow) {
    setEditing({
      id: c.id,
      draft: {
        name: c.name,
        kindAttn: c.kindAttn ?? "",
        address: c.address ?? "",
        city: c.city ?? "",
        state: c.state ?? "",
        stateCode: c.stateCode ?? "",
        pincode: c.pincode ?? "",
        gstin: c.gstin ?? "",
        pan: c.pan ?? "",
        contactPerson: c.contactPerson ?? "",
        contactNo: c.contactNo ?? "",
        email: c.email ?? "",
        notes: c.notes ?? "",
        isActive: c.isActive,
      },
    });
  }

  function toggleActive(c: CustomerRow) {
    start(async () => {
      const res = await updateCustomer(c.id, {
        name: c.name,
        kindAttn: c.kindAttn,
        address: c.address,
        city: c.city,
        state: c.state,
        stateCode: c.stateCode,
        pincode: c.pincode,
        gstin: c.gstin,
        pan: c.pan,
        contactPerson: c.contactPerson,
        contactNo: c.contactNo,
        email: c.email,
        notes: c.notes,
        isActive: !c.isActive,
      });
      if (!res.ok) {
        fireToast({ type: "error", message: res.error });
        return;
      }
      fireToast({ type: "success", message: `${c.name} ${c.isActive ? "deactivated" : "reactivated"}.` });
      router.refresh();
    });
  }

  return (
    <>
      <div className="mb-4 flex justify-end">
        <button
          type="button"
          onClick={openNew}
          className="inline-flex items-center gap-2 rounded-pill px-4 py-2.5 text-[13.5px] font-bold text-white transition hover:opacity-90"
          style={{ background: `linear-gradient(135deg, #9333EA, ${PURPLE})` }}
        >
          <Plus size={15} strokeWidth={2.8} /> Add customer
        </button>
      </div>

      <DataTable<CustomerRow>
        rows={customers}
        getRowKey={(c) => c.id}
        searchPlaceholder="Search by name, GSTIN, contact or city"
        searchText={(c) => `${c.name} ${c.gstin ?? ""} ${c.contactPerson ?? ""} ${c.contactNo ?? ""} ${c.city ?? ""}`}
        initialSort={{ key: "name", dir: "asc" }}
        filters={[
          {
            label: "Status",
            options: [
              { value: "active", label: "Active" },
              { value: "inactive", label: "Inactive" },
              { value: "gst", label: "GST-registered" },
              { value: "nogst", label: "No GSTIN" },
            ],
            match: (c, v) =>
              v === "active" ? c.isActive
              : v === "inactive" ? !c.isActive
              : v === "gst" ? Boolean(c.gstin)
              : !c.gstin,
          },
        ]}
        columns={[
          {
            key: "name",
            label: "Customer",
            sortValue: (c) => c.name,
            render: (c) => (
              <div className="min-w-0">
                <div className="truncate font-bold text-ink-strong">{c.name}</div>
                {c.kindAttn && (
                  <div className="truncate text-[11.5px] text-ink-subtle">Attn: {c.kindAttn}</div>
                )}
                {!c.isActive && (
                  <span className="mt-0.5 inline-block rounded-pill bg-slate-100 px-2 py-0.5 text-[10.5px] font-bold text-slate-600">
                    Inactive
                  </span>
                )}
              </div>
            ),
          },
          {
            key: "gstin",
            label: "GSTIN / State",
            render: (c) => (
              <div className="min-w-0">
                <div className="truncate font-mono text-[12px] text-ink-strong">{c.gstin ?? "—"}</div>
                <div className="truncate text-[11.5px] text-ink-subtle">
                  {c.state ?? "—"}
                  {c.stateCode ? ` (${c.stateCode})` : ""}
                </div>
              </div>
            ),
          },
          {
            key: "contact",
            label: "Contact",
            render: (c) => (
              <div className="min-w-0 text-[12.5px]">
                <div className="truncate text-ink-strong">{c.contactPerson ?? "—"}</div>
                <div className="truncate text-ink-subtle">{c.contactNo ?? c.email ?? ""}</div>
              </div>
            ),
          },
          {
            key: "invoices",
            label: "Invoices",
            align: "right",
            sortValue: (c) => c.invoiceCount,
            render: (c) => <span className="tabular-nums text-ink-muted">{c.invoiceCount}</span>,
          },
          {
            key: "billed",
            label: "Billed",
            align: "right",
            sortValue: (c) => numericToPaise(c.billedTotal),
            render: (c) => (
              <div className="text-right">
                <div className="font-bold tabular-nums text-ink-strong">
                  {formatInvoiceAmount(toRupees(numericToPaise(c.billedTotal)))}
                </div>
                {c.lastInvoiceDate && (
                  <div className="text-[11px] text-ink-subtle">
                    last {formatInvoiceDate(c.lastInvoiceDate)}
                  </div>
                )}
              </div>
            ),
          },
        ]}
        rowActions={(c) => (
          <div className="flex items-center justify-end gap-1">
            <Link
              href={`/billing/invoices?q=${encodeURIComponent(c.name)}` as Route}
              className="rounded-pill px-2.5 py-1 text-[11.5px] font-bold text-ink-muted transition hover:bg-black/5"
              style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
            >
              History
            </Link>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`Actions for ${c.name}`}
                  className="grid size-7 place-items-center rounded-lg text-ink-muted transition hover:bg-black/5"
                >
                  <Pencil size={14} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => openEdit(c)}>
                  <Pencil size={14} /> Edit details
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => toggleActive(c)}>
                  <Power size={14} /> {c.isActive ? "Deactivate" : "Reactivate"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
        emptyState={
          <div className="py-12 text-center">
            <p className="text-[15px] font-bold text-ink-strong">No customers yet</p>
            <p className="mt-1 text-[13px] text-ink-muted">
              Add a customer to start raising invoices against them.
            </p>
          </div>
        }
      />

      {editing && (
        <CustomerDialog
          id={editing.id}
          initial={editing.draft}
          pending={pending}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      )}
    </>
  );
}

/* ── The add/edit sheet ──────────────────────────────────────────────────── */

function CustomerDialog({
  id,
  initial,
  onClose,
  onSaved,
}: {
  id: string | null;
  initial: Draft;
  pending: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(initial);
  const [saving, start] = useTransition();

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  /**
   * Typing a GSTIN fills state + state code + PAN from the number itself. This
   * is the "entering a valid GSTIN auto-fetches registered address and state
   * details" behaviour — everything a GSTIN actually encodes, with no external
   * API dependency (see lib/billing/gst.ts).
   */
  function onGstin(raw: string) {
    const gstin = raw.toUpperCase();
    const info = gstinDetails(gstin);
    set({
      gstin,
      ...(info.stateCode ? { stateCode: info.stateCode } : {}),
      ...(info.state ? { state: info.state } : {}),
      ...(info.valid && info.pan && !draft.pan ? { pan: info.pan } : {}),
    });
  }

  const info = gstinDetails(draft.gstin);

  function save() {
    start(async () => {
      const payload = {
        ...draft,
        kindAttn: draft.kindAttn || null,
        address: draft.address || null,
        city: draft.city || null,
        state: draft.state || null,
        stateCode: draft.stateCode || null,
        pincode: draft.pincode || null,
        gstin: draft.gstin || null,
        pan: draft.pan || null,
        contactPerson: draft.contactPerson || null,
        contactNo: draft.contactNo || null,
        email: draft.email || null,
        notes: draft.notes || null,
      };
      const res = id ? await updateCustomer(id, payload) : await createCustomer(payload);
      if (!res.ok) {
        fireToast({ type: "error", message: res.error });
        return;
      }
      fireToast({ type: "success", message: id ? "Customer updated." : "Customer added." });
      onSaved();
    });
  }

  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[min(680px,94vw)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[22px] bg-surface-card p-6 shadow-2xl focus:outline-none">
          <div className="mb-5 flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="text-[17px] font-extrabold tracking-tight text-ink-strong">
                {id ? "Edit customer" : "Add customer"}
              </Dialog.Title>
              <Dialog.Description className="mt-0.5 text-[13px] text-ink-muted">
                These details auto-fill onto every invoice raised for this customer.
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

          <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
            <F label="Customer name" required className="col-span-2 max-sm:col-span-1">
              <input value={draft.name} onChange={(e) => set({ name: e.target.value })} className={inp} />
            </F>

            <F label="GSTIN" className="col-span-2 max-sm:col-span-1">
              <input
                value={draft.gstin}
                onChange={(e) => onGstin(e.target.value)}
                maxLength={15}
                placeholder="27ABCDE1234F1Z5"
                className={`${inp} font-mono`}
              />
              {draft.gstin &&
                (info.valid ? (
                  <p className="mt-1.5 flex items-center gap-1 text-[11.5px] font-medium text-green-700">
                    <CheckCircle2 size={12} strokeWidth={2.6} />
                    Valid · {info.state} ({info.stateCode}) · PAN {info.pan}
                  </p>
                ) : (
                  <p className="mt-1.5 flex items-center gap-1 text-[11.5px] font-medium text-amber-700">
                    <AlertTriangle size={12} strokeWidth={2.6} />
                    Not a valid GSTIN — 15 characters, and the checksum must match.
                  </p>
                ))}
            </F>

            <F label="Kind Attn.">
              <input value={draft.kindAttn} onChange={(e) => set({ kindAttn: e.target.value })} className={inp} />
            </F>
            <F label="PAN">
              <input
                value={draft.pan}
                onChange={(e) => set({ pan: e.target.value.toUpperCase() })}
                maxLength={10}
                className={`${inp} font-mono`}
              />
            </F>

            <F label="Address" className="col-span-2 max-sm:col-span-1">
              <textarea
                value={draft.address}
                onChange={(e) => set({ address: e.target.value })}
                rows={2}
                className={`${inp} resize-none`}
              />
            </F>

            <F label="City">
              <input value={draft.city} onChange={(e) => set({ city: e.target.value })} className={inp} />
            </F>
            <F label="PIN code">
              <input
                value={draft.pincode}
                onChange={(e) => set({ pincode: e.target.value })}
                maxLength={6}
                className={inp}
              />
            </F>
            <F label="State">
              <input value={draft.state} onChange={(e) => set({ state: e.target.value })} className={inp} />
            </F>
            <F label="State code">
              <input
                value={draft.stateCode}
                onChange={(e) => set({ stateCode: e.target.value })}
                maxLength={2}
                className={inp}
              />
            </F>

            <F label="Contact person">
              <input
                value={draft.contactPerson}
                onChange={(e) => set({ contactPerson: e.target.value })}
                className={inp}
              />
            </F>
            <F label="Contact no.">
              <input value={draft.contactNo} onChange={(e) => set({ contactNo: e.target.value })} className={inp} />
            </F>
            <F label="Email" className="col-span-2 max-sm:col-span-1">
              <input
                type="email"
                value={draft.email}
                onChange={(e) => set({ email: e.target.value })}
                placeholder="accounts@customer.com"
                className={inp}
              />
              <p className="mt-1.5 text-[11.5px] text-ink-subtle">
                Used as the default recipient when an invoice is emailed.
              </p>
            </F>

            <F label="Notes" className="col-span-2 max-sm:col-span-1">
              <textarea
                value={draft.notes}
                onChange={(e) => set({ notes: e.target.value })}
                rows={2}
                className={`${inp} resize-none`}
              />
            </F>
          </div>

          <div className="mt-6 flex items-center justify-end gap-2">
            <Dialog.Close asChild>
              <button type="button" className="rounded-pill px-3.5 py-2 text-[13px] font-bold text-ink-muted transition hover:bg-black/5">
                Cancel
              </button>
            </Dialog.Close>
            <button
              type="button"
              onClick={save}
              disabled={saving || !draft.name.trim()}
              className="rounded-pill px-4 py-2 text-[13px] font-bold text-white transition hover:opacity-90 disabled:opacity-50"
              style={{ background: `linear-gradient(135deg, #9333EA, ${PURPLE})` }}
            >
              {saving ? "Saving…" : id ? "Save changes" : "Add customer"}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const inp =
  "w-full rounded-xl border border-hairline bg-surface-page px-3 py-2.5 text-[14px] text-ink-strong outline-none transition focus:border-[#9333EA]";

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
