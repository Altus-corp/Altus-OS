"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { Plus, StickyNote, Trash2, X } from "lucide-react";
import { ALLOCATION_CATEGORIES, HH_BATCHED_SECTIONS, HH_CALL_TYPES } from "@/db/enums";
import { addEntry, updateEntry } from "@/app/(app)/people-allocation/actions";
import { DictateNote } from "@/components/people-allocation/entry-form";

/**
 * DROPDOWN MASTER › ADD — one or more people, each filed on its own terms.
 *
 * A BLOCK PER PERSON, not a shared product with repeated names: two people
 * added together are routinely on different products, batches and call types,
 * so every block carries its own. The "+" therefore sits after the last block's
 * key note — the end of one person — rather than under the name fields, where
 * it read as "another name for these same settings".
 *
 * Deliberately NOT the Hand-holding EntryForm: this asks for a batch and a call
 * type and nothing else, where that form asks for a day, a date range and a
 * four-field weekly call. The one genuinely shared piece — dictation — is
 * imported from it rather than written twice.
 */

const RED = "#e11d48";

/** Batch numbers on offer: 77 through 100. */
const BATCH_NUMBERS = Array.from({ length: 24 }, (_, i) => String(77 + i));

const PRODUCTS = ["retainer", "ecosystem", "ps", "bss"].map(
  (code) => ALLOCATION_CATEGORIES.find((c) => c.code === code)!,
);

const inputCls =
  "w-full rounded-xl border border-hairline-strong bg-surface-card px-3 py-2.5 text-[14px] text-ink-strong outline-none transition placeholder:text-ink-subtle focus:border-transparent focus:ring-2";
const labelCls = "mb-1.5 block text-[12.5px] font-bold text-ink-strong";
const ring = { ["--tw-ring-color" as string]: `${RED}55` };

/** One person, whole. Everything here is theirs alone. */
interface PersonDraft {
  first: string;
  last: string;
  product: string;
  batch: string;
  callType: string;
  /** One-off call types typed into "+". Attached to this row only. */
  extraTypes: string[];
  /** The "+" box, while it is open. */
  newType: string;
  addingType: boolean;
  noteOpen: boolean;
  keyNote: string;
}

const blankPerson = (): PersonDraft => ({
  first: "",
  last: "",
  product: "",
  batch: "",
  callType: "",
  extraTypes: [],
  newType: "",
  addingType: false,
  noteOpen: false,
  keyNote: "",
});

function Field({
  label,
  required,
  children,
  hint,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
  hint?: string;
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

/** The row an Edit opens on — the same shape, already filled in. */
export interface EditTarget {
  id: string;
  first: string;
  last: string;
  product: string;
  batch: string;
  callTypes: string[];
  keyNote: string;
}

export function AddPersonDialog({
  kind,
  edit,
  onClose,
}: {
  /** employee | intern — what the rows are filed as, and what the title says. */
  kind: "employee" | "intern";
  /**
   * Editing an existing row rather than adding new ones. One block, no "+", and
   * Save writes back to that row — the SAME form, so the fields cannot drift
   * apart from the ones that created them.
   */
  edit?: EditTarget;
  onClose: () => void;
}) {
  const noun = kind === "intern" ? "Intern" : "Employee";

  const [people, setPeople] = React.useState<PersonDraft[]>([
    edit
      ? {
          ...blankPerson(),
          first: edit.first,
          last: edit.last,
          product: edit.product,
          batch: edit.batch,
          // The first is the picker's; the rest are this row's one-offs.
          callType: edit.callTypes[0] ?? "",
          extraTypes: edit.callTypes.slice(1),
          keyNote: edit.keyNote,
          noteOpen: Boolean(edit.keyNote),
        }
      : blankPerson(),
  ]);
  const [pending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);

  function patch(i: number, p: Partial<PersonDraft>) {
    setPeople((rows) => rows.map((r, k) => (k === i ? { ...r, ...p } : r)));
  }

  /** Batch belongs to PS and BSS only — the server drops it for anything else. */
  const batched = (product: string) => HH_BATCHED_SECTIONS.includes(product);

  /** Every block must be filled: a half-typed one is a person about to be lost. */
  const complete = people.every((p) => p.first.trim() && p.last.trim() && p.product);

  /** The call types this person carries — the picker's choice, then the extras. */
  const typesOf = (p: PersonDraft) => {
    const typed = p.newType.trim();
    return [...new Set([p.callType, ...p.extraTypes, ...(typed ? [typed] : [])].filter(Boolean))];
  };

  function addType(i: number, p: PersonDraft) {
    const t = p.newType.trim();
    if (!t) return;
    patch(i, { extraTypes: [...new Set([...p.extraTypes, t])], newType: "", addingType: false });
  }

  function save() {
    if (!complete) return;
    setError(null);
    startTransition(async () => {
      if (edit) {
        const p = people[0]!;
        const res = await updateEntry(edit.id, {
          name: `${p.first.trim()} ${p.last.trim()}`.trim(),
          section: p.product || null,
          batchNo: batched(p.product) ? p.batch || null : null,
          callTypes: typesOf(p),
          keyNote: p.keyNote.trim() || null,
        });
        if (res.ok) onClose();
        else setError(res.error);
        return;
      }
      // SEQUENTIAL, not Promise.all: addEntry reuses a roster row when the name
      // is already there and creates one when it is not. Two concurrent saves
      // of the same name would both find nothing and both insert.
      const failures: string[] = [];
      for (const p of people) {
        const full = `${p.first.trim()} ${p.last.trim()}`.trim();
        const res = await addEntry({
          personName: full,
          personKind: kind,
          // This dialog files DropDown Master rows, not All Participants ones.
          origin: "dropdown_master",
          name: full,
          section: p.product,
          batchNo: batched(p.product) ? p.batch || null : null,
          callTypes: typesOf(p),
          keyNote: p.keyNote.trim() || null,
        });
        if (!res.ok) failures.push(`${full}: ${res.error}`);
      }
      if (failures.length === 0) {
        onClose();
        return;
      }
      // Say WHICH ones failed — the rest were saved, and closing silently would
      // hide that the dialog did half its job.
      setError(
        failures.length === people.length
          ? failures[0]!
          : `Saved ${people.length - failures.length} of ${people.length}. Failed — ${failures.join("; ")}`,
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
        aria-label={`Add ${noun}`}
        className="wg-rise mb-[5vh] mt-[5vh] w-full max-w-[780px] rounded-[22px] bg-surface-card p-6"
        style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 30px 70px -30px rgba(15,23,42,0.45)" }}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
        }}
      >
        <div className="mb-5 flex items-center justify-between gap-3">
          <h2 className="text-[17px] font-extrabold text-ink-strong">
            {edit ? `Edit ${noun}` : `Add ${noun}`}
            {!edit && people.length > 1 && <span className="text-ink-subtle"> — {people.length}</span>}
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="rounded-lg p-2 text-ink-subtle transition-colors hover:bg-black/5 hover:text-ink-strong"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-col gap-5">
          {people.map((p, i) => (
            <div
              key={i}
              className={i > 0 ? "rounded-2xl p-4" : ""}
              style={i > 0 ? { boxShadow: "inset 0 0 0 1px var(--color-hairline)" } : undefined}
            >
              {/* Only a second or later block needs saying which one it is. */}
              {i > 0 && (
                <div className="mb-3 flex items-center justify-between gap-2">
                  <span className="text-[12px] font-bold uppercase tracking-[0.08em] text-ink-subtle">
                    {noun} {i + 1}
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove ${noun.toLowerCase()} ${i + 1}`}
                    title="Remove this person"
                    disabled={pending}
                    onClick={() => setPeople((rows) => rows.filter((_, k) => k !== i))}
                    className="grid h-8 w-8 place-items-center rounded-lg transition-colors hover:bg-black/[0.03] disabled:opacity-40"
                    style={{ color: RED, boxShadow: `inset 0 0 0 1.5px ${RED}` }}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              )}

              <div className="grid grid-cols-3 gap-x-4 gap-y-4 max-md:grid-cols-1">
                <Field label={`${noun} First Name`} required>
                  <input
                    className={inputCls}
                    style={ring}
                    value={p.first}
                    placeholder="Enter first name"
                    aria-label={`${noun} ${i + 1} First Name`}
                    onChange={(e) => patch(i, { first: e.target.value })}
                  />
                </Field>

                <Field label={`${noun} Last Name`} required>
                  <input
                    className={inputCls}
                    style={ring}
                    value={p.last}
                    placeholder="Enter last name"
                    aria-label={`${noun} ${i + 1} Last Name`}
                    onChange={(e) => patch(i, { last: e.target.value })}
                  />
                </Field>

                <Field label="Product Master" required>
                  <select
                    className={inputCls}
                    style={ring}
                    value={p.product}
                    aria-label={`${noun} ${i + 1} Product Master`}
                    onChange={(e) => patch(i, { product: e.target.value, batch: "" })}
                  >
                    <option value="">Select product</option>
                    {PRODUCTS.map((x) => (
                      <option key={x.code} value={x.code}>
                        {x.short}
                      </option>
                    ))}
                  </select>
                </Field>

                {batched(p.product) && (
                  <Field label="Batch No." hint="PS and BSS carry a batch; the other products do not.">
                    <select
                      className={inputCls}
                      style={ring}
                      value={p.batch}
                      aria-label={`${noun} ${i + 1} Batch No.`}
                      onChange={(e) => patch(i, { batch: e.target.value })}
                    >
                      <option value="">Select batch</option>
                      {BATCH_NUMBERS.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}

                <Field label="Call Type">
                  <div className="flex items-center gap-2">
                    <select
                      className={inputCls}
                      style={ring}
                      value={p.callType}
                      aria-label={`${noun} ${i + 1} Call Type`}
                      onChange={(e) => patch(i, { callType: e.target.value })}
                    >
                      <option value="">Select call type</option>
                      {HH_CALL_TYPES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      aria-label="Add another call type to this person"
                      title="Add another call type"
                      disabled={pending}
                      onClick={() => patch(i, { addingType: !p.addingType })}
                      className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-xl transition-colors hover:bg-black/[0.03] disabled:opacity-40"
                      style={{ color: RED, boxShadow: `inset 0 0 0 1.5px ${RED}` }}
                    >
                      <Plus size={16} strokeWidth={2.8} />
                    </button>
                  </div>

                  {p.addingType && (
                    <div className="mt-2 flex items-center gap-2">
                      <input
                        className={inputCls}
                        style={ring}
                        value={p.newType}
                        autoFocus
                        placeholder="Another call type"
                        aria-label="Another call type"
                        onChange={(e) => patch(i, { newType: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key !== "Enter") return;
                          e.preventDefault();
                          addType(i, p);
                        }}
                      />
                      <button
                        type="button"
                        disabled={pending || !p.newType.trim()}
                        onClick={() => addType(i, p)}
                        className="shrink-0 rounded-xl px-3.5 py-2.5 text-[13px] font-bold text-white transition-opacity disabled:opacity-40"
                        style={{ background: RED }}
                      >
                        Add
                      </button>
                    </div>
                  )}

                  {p.extraTypes.length > 0 && (
                    <span className="mt-1.5 block text-[11.5px] text-ink-subtle">
                      +{p.extraTypes.length} also on this row: {p.extraTypes.join(", ")}
                    </span>
                  )}
                </Field>
              </div>

              {/* Key Note ends this person — which is why "+" comes after it. */}
              <div className="mt-4">
                {!p.noteOpen ? (
                  <button
                    type="button"
                    onClick={() => patch(i, { noteOpen: true })}
                    className="inline-flex items-center gap-2 text-[13px] font-bold"
                    style={{ color: RED }}
                  >
                    <StickyNote size={15} /> Add Key Note
                  </button>
                ) : (
                  <Field label="Key Note">
                    <div
                      className="rounded-xl border border-hairline-strong bg-surface-card p-2 transition focus-within:border-transparent focus-within:ring-2"
                      style={ring}
                    >
                      <textarea
                        className="min-h-[92px] w-full resize-y bg-transparent px-1.5 py-1 text-[14px] text-ink-strong outline-none placeholder:text-ink-subtle"
                        value={p.keyNote}
                        placeholder="Write the key note, or dictate it"
                        aria-label={`${noun} ${i + 1} Key Note`}
                        onChange={(e) => patch(i, { keyNote: e.target.value })}
                      />
                      <div className="flex justify-end">
                        <DictateNote
                          onText={(chunk) =>
                            setPeople((rows) =>
                              rows.map((r, k) =>
                                k === i
                                  ? { ...r, keyNote: r.keyNote ? `${r.keyNote} ${chunk}` : chunk }
                                  : r,
                              ),
                            )
                          }
                        />
                      </div>
                    </div>
                  </Field>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* After the last key note: a whole new person, with their own product.
            Not offered while editing — that is one row, not a list. */}
        {!edit && (
        <button
          type="button"
          disabled={pending}
          onClick={() => setPeople((rows) => [...rows, blankPerson()])}
          className="mt-5 inline-flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-[13px] font-bold transition-colors hover:bg-black/[0.03] disabled:opacity-40"
          style={{ color: RED, boxShadow: `inset 0 0 0 1.5px ${RED}` }}
        >
          <Plus size={16} strokeWidth={2.8} /> Add another {noun.toLowerCase()}
        </button>
        )}

        {error && (
          <p role="alert" className="mt-4 text-[12.5px] font-semibold" style={{ color: RED }}>
            {error}
          </p>
        )}

        <div className="mt-6 flex items-center justify-end gap-2.5">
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
            {pending ? "Saving…" : !edit && people.length > 1 ? `Save ${people.length}` : "Save"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
