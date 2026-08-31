"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import { fireToast } from "@/lib/toast";
import { ChevronDown, GraduationCap, Info, User, UserPlus, X } from "lucide-react";
import { DateField } from "@/components/ui/date-field";
import {
  ALLOCATION_CATEGORIES,
  HH_BATCHED_SECTIONS,
  HH_EMPLOYEE_NAMES,
  HH_INTERN_NAMES,
} from "@/db/enums";
import { addEntry } from "@/app/(app)/people-allocation/actions";

/**
 * HAND-HOLDING › FORM — one client, filed under the employee or intern who
 * carries them.
 *
 * TWO NAMES, on purpose: the picker names the roster person the engagement
 * belongs to, and the two text boxes name the CLIENT. They are different
 * people, which is why a single "name" field could never serve both.
 *
 * Product Name is multi-select, and `pa_entries.section` holds ONE product —
 * so a client on PS and BSS is saved as two rows, which is exactly how the
 * module already stores someone who sits on two products.
 */

const RED = "#e11d48";

const inputCls =
  "w-full rounded-xl border border-hairline-strong bg-surface-card px-3 py-2.5 text-[14px] text-ink-strong outline-none transition placeholder:text-ink-subtle focus:border-transparent focus:ring-2";
const labelCls = "mb-1.5 block text-[12.5px] font-bold text-ink-strong";
const ring = { ["--tw-ring-color" as string]: `${RED}55` };

function Field({
  label,
  required,
  hint,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="block">
      <span className={labelCls}>
        {label}
        {required && <span style={{ color: RED }}> *</span>}
      </span>
      {children}
      {hint && <span className="mt-1.5 block text-[11.5px] text-ink-subtle">{hint}</span>}
    </div>
  );
}

export function ParticipantClientForm({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  /** Fired only on a SUCCESSFUL save — onClose also runs for Cancel. */
  onSaved?: () => void;
}) {
  const router = useRouter();
  const [kind, setKind] = React.useState<"employee" | "intern">("employee");
  const [person, setPerson] = React.useState("");
  const [first, setFirst] = React.useState("");
  const [last, setLast] = React.useState("");
  const [products, setProducts] = React.useState<string[]>([]);
  const [productsOpen, setProductsOpen] = React.useState(false);
  const [batch, setBatch] = React.useState("");
  const [start, setStart] = React.useState("");
  const [end, setEnd] = React.useState("");
  /** ON by default — see the Auto-delete row and migration 0220. */
  const [autoDelete, setAutoDelete] = React.useState(true);
  const [tipOpen, setTipOpen] = React.useState(false);

  const [pending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);

  const roster = kind === "intern" ? HH_INTERN_NAMES : HH_EMPLOYEE_NAMES;

  /** Batch belongs to PS and BSS only — the server drops it for the others. */
  const batchAsked = products.some((p) => HH_BATCHED_SECTIONS.includes(p));

  const complete =
    Boolean(person) &&
    Boolean(first.trim()) &&
    Boolean(last.trim()) &&
    products.length > 0 &&
    Boolean(start) &&
    Boolean(end) &&
    (!batchAsked || Boolean(batch.trim()));

  function toggleProduct(code: string) {
    setProducts((v) => (v.includes(code) ? v.filter((x) => x !== code) : [...v, code]));
  }

  function save() {
    if (!complete) return;
    setError(null);
    startTransition(async () => {
      const client = `${first.trim()} ${last.trim()}`.trim();
      // ONE ROW PER PRODUCT — `section` holds a single product, and the module
      // already stores a person on two products as two rows.
      const failures: string[] = [];
      for (const product of products) {
        const res = await addEntry({
          personName: person,
          personKind: kind,
          name: client,
          section: product,
          batchNo: HH_BATCHED_SECTIONS.includes(product) ? batch.trim() || null : null,
          startDate: start || null,
          endDate: end || null,
          // Every row this client is saved as gets the same answer — the switch
          // is asked once, about the client, not once per product.
          autoDeleteAfterEndDate: autoDelete,
        });
        if (!res.ok) failures.push(`${product}: ${res.error}`);
      }
      if (failures.length === 0) {
        // SAYS WHERE IT WENT, and offers to take you there.
        //
        // The form closes on success, so without this the only evidence a save
        // happened is a row on a DIFFERENT page — and the row is filed under
        // the CLIENT's name, not the employee's, which is not where people look
        // for it. Naming the destination is the whole point of the message.
        fireToast({
          message:
            products.length === 1
              ? `${client} saved to All Participants`
              : `${client} saved to All Participants — ${products.length} rows, one per product`,
          actionLabel: "View",
          action: () => router.push("/people-allocation/participants" as Route),
        });
        // Stand the nudge down BEFORE closing: it occupies the exact corner the
        // toast lands in (both bottom-right at 20px), so leaving it up would
        // put this message on top of it.
        onSaved?.();
        onClose();
        return;
      }
      setError(
        failures.length === products.length
          ? failures[0]!
          : `Saved ${products.length - failures.length} of ${products.length}. Failed — ${failures.join("; ")}`,
      );
    });
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto p-6 max-md:p-3"
      style={{ background: "rgba(15,23,42,0.35)", backdropFilter: "blur(2px)" }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Add Participant / Client"
        className="wg-rise mb-[5vh] mt-[5vh] w-full max-w-[880px] overflow-hidden rounded-[22px] bg-surface-card"
        style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 30px 70px -30px rgba(15,23,42,0.45)" }}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
        }}
      >
        {/* Header band */}
        <div
          className="flex items-start justify-between gap-3 px-6 py-5"
          style={{ background: `color-mix(in srgb, ${RED} 4%, transparent)` }}
        >
          <div className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-xl"
              style={{ background: `color-mix(in srgb, ${RED} 12%, transparent)`, color: RED }}
            >
              <UserPlus size={18} />
            </span>
            <div>
              <h2 className="text-[17px] font-extrabold text-ink-strong">Add Participant / Client</h2>
              <p className="mt-0.5 text-[12.5px] text-ink-subtle">
                Add a new participant or client to the handholding module.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="rounded-lg p-2 text-ink-subtle transition-colors hover:bg-black/5 hover:text-ink-strong"
            style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline-strong)" }}
          >
            <X size={16} />
          </button>
        </div>

        <div className="px-6 pb-6 pt-5">
          {/* Participant type */}
          <span className={labelCls}>Select Participant Type</span>
          <div className="mb-5 grid grid-cols-2 gap-3 max-sm:grid-cols-1" role="group" aria-label="Participant type">
            {(
              [
                { code: "employee" as const, label: "Employee", Icon: User },
                { code: "intern" as const, label: "Intern", Icon: GraduationCap },
              ]
            ).map(({ code, label, Icon }) => {
              const on = kind === code;
              return (
                <button
                  key={code}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    setKind(code);
                    // The other roster does not carry this name.
                    setPerson("");
                  }}
                  className="inline-flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-[13.5px] font-bold transition-colors"
                  style={
                    on
                      ? {
                          color: RED,
                          background: `color-mix(in srgb, ${RED} 8%, transparent)`,
                          boxShadow: `inset 0 0 0 1.5px ${RED}`,
                        }
                      : { color: "var(--color-ink-soft)", boxShadow: "inset 0 0 0 1px var(--color-hairline-strong)" }
                  }
                >
                  <Icon size={16} />
                  {label}
                </button>
              );
            })}
          </div>

          <Field label={`${kind === "intern" ? "Intern" : "Employee"} Name`} required>
            <div className="relative">
              <select
                className={`${inputCls} appearance-none pr-9`}
                style={ring}
                value={person}
                aria-label={`${kind === "intern" ? "Intern" : "Employee"} Name`}
                onChange={(e) => setPerson(e.target.value)}
              >
                <option value="">Select {kind === "intern" ? "intern" : "employee"}</option>
                {roster.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={16}
                aria-hidden="true"
                className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-subtle"
              />
            </div>
          </Field>

          {/* Client details */}
          <div className="my-5 flex items-center gap-3">
            <span className="h-px flex-1" style={{ background: "var(--color-hairline)" }} />
            <span className="text-[12px] font-bold" style={{ color: RED }}>
              Client Details
            </span>
            <span className="h-px flex-1" style={{ background: "var(--color-hairline)" }} />
          </div>

          <div className="grid grid-cols-2 gap-x-5 gap-y-4 max-sm:grid-cols-1">
            {/* No pencil in the box: these are plain text inputs, always
                editable, and an icon that does nothing only suggests a control
                that is not there. Edit lives in the footer, beside Delete. */}
            <Field label="Client First Name" required>
              <input
                className={inputCls}
                style={ring}
                value={first}
                placeholder="Enter first name"
                aria-label="Client First Name"
                onChange={(e) => setFirst(e.target.value)}
              />
            </Field>

            <Field label="Client Last Name" required>
              <input
                className={inputCls}
                style={ring}
                value={last}
                placeholder="Enter last name"
                aria-label="Client Last Name"
                onChange={(e) => setLast(e.target.value)}
              />
            </Field>

            {/* Product Name — chips in the box, options underneath. */}
            <Field label="Product Name" required hint="Select one or more products">
              <div className="relative">
                <button
                  type="button"
                  aria-haspopup="listbox"
                  aria-expanded={productsOpen}
                  onClick={() => setProductsOpen((v) => !v)}
                  className={`${inputCls} flex min-h-[46px] flex-wrap items-center gap-1.5 pr-9 text-left`}
                  style={ring}
                >
                  {products.length === 0 ? (
                    <span className="text-ink-subtle">Select products</span>
                  ) : (
                    products.map((code) => {
                      const label = ALLOCATION_CATEGORIES.find((c) => c.code === code)?.short ?? code;
                      return (
                        <span
                          key={code}
                          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] font-bold"
                          style={{ background: `color-mix(in srgb, ${RED} 8%, transparent)`, color: RED }}
                        >
                          {label}
                          <span
                            role="button"
                            tabIndex={0}
                            aria-label={`Remove ${label}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleProduct(code);
                            }}
                            onKeyDown={(e) => {
                              if (e.key !== "Enter" && e.key !== " ") return;
                              e.preventDefault();
                              e.stopPropagation();
                              toggleProduct(code);
                            }}
                            className="cursor-pointer opacity-70 hover:opacity-100"
                          >
                            <X size={12} />
                          </span>
                        </span>
                      );
                    })
                  )}
                </button>
                <ChevronDown
                  size={16}
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-subtle"
                />

                {productsOpen && (
                  <>
                    <div className="fixed inset-0 z-[60]" onMouseDown={() => setProductsOpen(false)} />
                    <div
                      role="listbox"
                      aria-label="Product Name"
                      className="absolute left-0 top-[calc(100%+6px)] z-[61] w-full rounded-xl bg-surface-card p-1.5"
                      style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 18px 40px -16px rgba(15,23,42,0.4)" }}
                    >
                      {ALLOCATION_CATEGORIES.map((c) => {
                        const on = products.includes(c.code);
                        return (
                          <button
                            key={c.code}
                            type="button"
                            role="option"
                            aria-selected={on}
                            onClick={() => toggleProduct(c.code)}
                            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-ink-strong transition-colors hover:bg-black/5"
                          >
                            <input type="checkbox" readOnly checked={on} className="h-4 w-4" style={{ accentColor: RED }} />
                            {c.short}
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            </Field>

            {/* Batch: PS and BSS only — the server discards it for the others. */}
            <Field
              label="Batch Number"
              required={batchAsked}
              hint={batchAsked ? undefined : "PS and BSS carry a batch; the other products do not."}
            >
              <input
                className={inputCls}
                style={ring}
                value={batch}
                disabled={!batchAsked}
                placeholder="77"
                aria-label="Batch Number"
                onChange={(e) => setBatch(e.target.value)}
              />
            </Field>

            {/* DateField, not <input type="date">: the native control renders
                in the BROWSER's locale (dd-mm-yyyy here) and its chrome cannot
                be restyled, so the app's own field is the only way to show
                dd-MMM-yyyy. It is a drop-in — `value` is still ISO yyyy-MM-dd
                and onChange still hands back an ISO target.value — and it draws
                its own calendar icon, which is why the decorative one is gone
                (the native input was showing a second icon beside it). */}
            <Field label="Start Date" required>
              <DateField
                className={inputCls}
                style={ring}
                value={start}
                placeholder="dd-mmm-yyyy"
                aria-label="Start Date"
                onChange={(e) => setStart(e.target.value)}
              />
            </Field>

            <Field label="End Date" required>
              <DateField
                className={inputCls}
                style={ring}
                value={end}
                placeholder="dd-mmm-yyyy"
                aria-label="End Date"
                onChange={(e) => setEnd(e.target.value)}
              />
            </Field>
          </div>

          {/*
            AUTO-DELETE — deliberately ONE ROW, not a card. It is a default that
            is almost always right, so it earns a line, not a panel; the space a
            card would take belongs to the fields above it.
          */}
          <div
            className="mt-4 flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5"
            style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline-strong)" }}
          >
            <span className="flex items-center gap-1.5 text-[13px] font-bold text-ink-strong">
              Auto-delete after End Date
              <span className="relative flex items-center">
                <button
                  type="button"
                  aria-label="What auto-delete does"
                  aria-expanded={tipOpen}
                  className="text-ink-subtle transition-colors hover:text-ink-strong"
                  // Hover for the mouse, focus for the keyboard, click for
                  // touch — where there is no hover, tapping is the only way in.
                  onMouseEnter={() => setTipOpen(true)}
                  onMouseLeave={() => setTipOpen(false)}
                  onFocus={() => setTipOpen(true)}
                  onBlur={() => setTipOpen(false)}
                  onClick={() => setTipOpen((v) => !v)}
                >
                  <Info size={14} />
                </button>
                {tipOpen && (
                  <span
                    role="tooltip"
                    className="absolute bottom-[calc(100%+8px)] left-1/2 z-[70] w-[264px] -translate-x-1/2 rounded-lg px-3 py-2 text-[11.5px] font-medium leading-snug text-white"
                    style={{ background: "rgba(15,23,42,0.94)" }}
                  >
                    Participant will be automatically removed when the batch ends and the End Date
                    has passed.
                  </span>
                )}
              </span>
            </span>

            <button
              type="button"
              role="switch"
              aria-checked={autoDelete}
              aria-label="Auto-delete after End Date"
              onClick={() => setAutoDelete((v) => !v)}
              className="relative h-[22px] w-[40px] shrink-0 rounded-full transition-colors"
              style={{ background: autoDelete ? RED : "var(--color-hairline-strong)" }}
            >
              <span
                aria-hidden="true"
                className="absolute top-[3px] h-4 w-4 rounded-full bg-white transition-[left]"
                style={{ left: autoDelete ? 21 : 3, boxShadow: "0 1px 3px rgba(15,23,42,0.35)" }}
              />
            </button>
          </div>

          {products.length > 1 && (
            <p className="mt-4 text-[11.5px] text-ink-subtle">
              {products.length} products selected — this client is saved as {products.length} rows, one per product.
            </p>
          )}

          {error && (
            <p role="alert" className="mt-4 text-[12.5px] font-semibold" style={{ color: RED }}>
              {error}
            </p>
          )}

          {/* Cancel and Save only. Delete and Edit act on a record that exists;
              this form creates one, so there was never anything for them to act
              on — they sat permanently disabled. Editing and deleting a saved
              participant belong on All Participants, where the row is. */}
          <div className="mt-6 flex items-center justify-end gap-3 border-t border-hairline pt-5">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl px-4 py-2.5 text-[13.5px] font-bold text-ink-soft transition-colors hover:bg-black/5"
                style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline-strong)" }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={save}
                disabled={!complete || pending}
                className="rounded-xl px-5 py-2.5 text-[13.5px] font-bold text-white transition-opacity disabled:opacity-40"
                style={{ background: RED }}
              >
                {pending ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
