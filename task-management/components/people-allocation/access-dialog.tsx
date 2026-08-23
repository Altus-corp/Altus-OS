"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { X, Crown, User, Info, Trash2, Plus, FileText, ChevronDown } from "lucide-react";
import {
  HH_ACCESS_ROLES,
  HH_ACCESS_MODULES,
  hhAccessRole,
  HH_ACCESS_SECTIONS,
  hhAccessSectionLabel,
  hhActionsFor,
  hhNamesFor,
} from "@/db/enums";
import { VoiceNoteButton } from "@/components/ui/voice-note-button";
import { addAccessActivity, removeAccessActivity } from "@/app/(app)/people-allocation/actions";
import type { AccessActivity } from "@/lib/queries/people-allocation";

/**
 * HAND-HOLDING · ACCESS / PERMISSIONS.
 *
 * Three roles, one fixed matrix: Admin adds, edits, deletes and views; HR and
 * Ruchita add and view. Edit and Delete are not offered to HR or Ruchita at
 * all — the Action dropdown is built from the role, so a dropdown never lists
 * an action the server would then refuse.
 *
 * The form above composes one Access Activity row; "+ Add" stages it into the
 * table and Save writes the staged rows. Cancel drops them.
 */

const ORANGE = "#ea580c";
const ORANGE_DEEP = "#c2410c";
const RED = "var(--color-altus-red)";

const inputCls =
  "w-full rounded-xl border border-hairline-strong bg-surface-card px-3 py-2.5 text-[14px] text-ink-strong outline-none transition placeholder:text-ink-subtle focus:border-transparent focus:ring-2 focus:ring-[#ea580c]/40";

const labelCls = "mb-1.5 block text-[12.5px] font-bold text-ink-strong";

const DESCRIPTION_MAX = 250;


/** Action code → the word the Action column shows. */
const ACTION_PAST: Record<string, { label: string; fg: string; bg: string }> = {
  add: { label: "Added", fg: "#15803d", bg: "color-mix(in srgb, #16a34a 12%, transparent)" },
  delete: { label: "Deleted", fg: "#b91c1c", bg: "color-mix(in srgb, #dc2626 10%, transparent)" },
  edit: { label: "Edited", fg: "#1d4ed8", bg: "color-mix(in srgb, #2563eb 10%, transparent)" },
  view: { label: "Viewed", fg: "var(--color-ink-soft)", bg: "color-mix(in srgb, #64748b 12%, transparent)" },
};

function Select({
  value,
  onChange,
  ariaLabel,
  placeholder,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  ariaLabel: string;
  placeholder: string;
  options: readonly { code: string; label: string }[];
}) {
  return (
    <span className="relative block">
      <select
        className={`${inputCls} appearance-none pr-9`}
        value={value}
        aria-label={ariaLabel}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{placeholder}</option>
        {options.map((o) => (
          <option key={o.code} value={o.code}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown size={15} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-subtle" />
    </span>
  );
}

/** A row waiting to be saved — same shape as a stored one, minus the id. */
interface StagedRow {
  key: string;
  role: string;
  module: string;
  section: string;
  personName: string;
  action: string;
  description: string | null;
}

export function AccessDialog({
  canEdit,
  activity,
  onClose,
  variant = "dialog",
}: {
  canEdit: boolean;
  activity: AccessActivity[];
  onClose: () => void;
  /**
   * "dialog" — the modal the Hand-holding page opens (unchanged default).
   * "page"   — the same surface rendered inline, for the Admin Panel. One
   *            component, so the two can never drift apart.
   */
  variant?: "dialog" | "page";
}) {
  const [role, setRole] = React.useState<string>("hr");
  /**
   * Modules are MULTI-select: one grant often covers several at once. Stored
   * one row per module (the log's `module` column stays a single value), so a
   * later read never has to split a joined string back apart.
   */
  const [modules, setModules] = React.useState<string[]>([HH_ACCESS_MODULES[0].code]);
  const [section, setSection] = React.useState<string>(HH_ACCESS_SECTIONS[0].code);
  const [personName, setPersonName] = React.useState("");
  const [action, setAction] = React.useState("add");
  const [description, setDescription] = React.useState("");
  const [staged, setStaged] = React.useState<StagedRow[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  const current = hhAccessRole(role);
  // Section is its own question — the module never rewrites it.
  const sectionTabs = HH_ACCESS_SECTIONS;
  const actionOptions = hhActionsFor(role);

  // Employees and Interns draw from their own rosters; other modules have no
  // roster of their own, so they fall back to the employee list.
  const nameOptions = hhNamesFor(section === "interns" ? "intern" : "employee").map((n) => ({ code: n, label: n }));

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  function pickRole(next: string) {
    setRole(next);
    setError(null);
    // Admin's actions are a superset, so switching down can strand a selection
    // the new role cannot hold.
    if (action && !hhActionsFor(next).some((a) => a.code === action)) setAction("");
  }

  function toggleModule(code: string) {
    // Only the module set changes. Section, and the person under it, stand.
    setModules((m) => (m.includes(code) ? m.filter((c) => c !== code) : [...m, code]));
  }

  const complete = Boolean(modules.length > 0 && section && personName && action);

  /**
   * The rows the form currently describes — one per selected module — or an
   * empty list while it is incomplete.
   */
  function draftRows(): StagedRow[] {
    if (!complete) return [];
    return modules.map((code, i) => ({
      key: `${personName}-${action}-${code}-${staged.length + i}`,
      role,
      module: code,
      section,
      personName,
      action,
      description: description.trim() || null,
    }));
  }

  function stage() {
    const rows = draftRows();
    if (rows.length === 0) return;
    setError(null);
    setStaged((s) => [...rows, ...s]);
    setPersonName("");
    setDescription("");
  }

  function save() {
    // Save writes what is on screen: the rows already staged AND the row the
    // form is currently describing. Requiring "+ Add" first meant a filled form
    // and a press of Save threw the entry away.
    const rows = [...draftRows(), ...staged];
    if (rows.length === 0) {
      setError("Fill in the fields above, then Save.");
      return;
    }
    setError(null);
    startTransition(async () => {
      // Only what the action takes; the server stamps the timestamp itself.
      const res = await addAccessActivity(
        rows.map((r) => ({
          role: r.role,
          module: r.module,
          section: r.section,
          personName: r.personName,
          action: r.action,
          description: r.description,
        })),
      );
      if (res.ok) {
        setStaged([]);
        onClose();
      } else setError(res.error);
    });
  }

  function removeStored(id: string) {
    setError(null);
    startTransition(async () => {
      const res = await removeAccessActivity(id);
      if (!res.ok) setError(res.error);
    });
  }

  // Staged rows sit above the stored ones, newest first in both.
  const rows = [
    ...staged.map((r) => ({ ...r, id: null as string | null, occurredAt: null as string | null })),
    ...activity.map((r) => ({ ...r, key: r.id, id: r.id as string | null, occurredAt: r.occurredAt as string | null })),
  ];

  const onPage = variant === "page";

  const body = (
      <div
        role={onPage ? undefined : "dialog"}
        aria-modal={onPage ? undefined : true}
        aria-label="Access / Permissions"
        className={
          onPage
            ? "w-full rounded-[22px] bg-surface-card p-6 max-md:p-4"
            : "wg-rise mt-[5vh] w-full max-w-[1280px] rounded-[22px] bg-surface-card p-6 max-md:p-4"
        }
        style={{
          boxShadow: onPage
            ? "inset 0 0 0 1px var(--color-hairline)"
            : "inset 0 0 0 1px var(--color-hairline), 0 30px 70px -30px rgba(15,23,42,0.45)",
        }}
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[17px] font-extrabold text-ink-strong">Access / Permissions</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="rounded-lg p-2 text-ink-subtle transition-colors hover:bg-black/5 hover:text-ink-strong"
          >
            <X size={18} />
          </button>
        </div>

        {/* Admin | HR | Ruchita */}
        <div className="grid grid-cols-3 gap-3 max-md:grid-cols-1" role="tablist" aria-label="Role">
          {HH_ACCESS_ROLES.map((r) => {
            const on = role === r.code;
            const Icon = r.code === "admin" ? Crown : User;
            return (
              <button
                key={r.code}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => pickRole(r.code)}
                className="inline-flex items-center justify-center gap-2 rounded-xl px-4 py-3.5 text-[15px] font-extrabold tracking-tight transition-colors"
                style={
                  on
                    ? {
                        background: `color-mix(in srgb, ${ORANGE} 9%, white)`,
                        color: ORANGE_DEEP,
                        boxShadow: `inset 0 0 0 1.5px color-mix(in srgb, ${ORANGE} 50%, transparent)`,
                      }
                    : { color: "var(--color-ink-strong)", boxShadow: "inset 0 0 0 1px var(--color-hairline)" }
                }
              >
                <Icon size={17} strokeWidth={2.4} />
                {r.label}
              </button>
            );
          })}
        </div>

        {/* The rule for the selected role, in its own words. */}
        <div
          className="mt-4 flex items-start gap-2.5 rounded-xl px-4 py-3.5"
          style={{
            background: `color-mix(in srgb, ${ORANGE} 6%, transparent)`,
            boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${ORANGE} 26%, transparent)`,
          }}
        >
          <Info size={17} strokeWidth={2.4} className="mt-px shrink-0" style={{ color: ORANGE }} />
          <p className="text-[14px] font-bold" style={{ color: ORANGE }}>
            {current.note}
          </p>
        </div>

        {/* Module · Section · Select · Action */}
        <div className="mt-5 grid grid-cols-4 gap-x-4 gap-y-4 max-lg:grid-cols-2 max-md:grid-cols-1">
          {/* Multi-select as toggles rather than a <select multiple>, matching
              the Ambassadors screen: a handful of options, and ctrl-click is
              not a thing anyone should need. */}
          <div className="block">
            <span className={labelCls}>
              Module<span style={{ color: RED }}> *</span>
            </span>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Module">
              {HH_ACCESS_MODULES.map((m) => {
                const on = modules.includes(m.code);
                return (
                  <button
                    key={m.code}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleModule(m.code)}
                    className="rounded-pill px-3.5 py-2 text-[13px] font-bold transition-colors"
                    style={
                      on
                        ? { background: `linear-gradient(135deg, ${ORANGE}, ${ORANGE_DEEP})`, color: "#fff" }
                        : {
                            color: "var(--color-ink-soft)",
                            boxShadow: "inset 0 0 0 1px var(--color-hairline-strong)",
                          }
                    }
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Section is a pair of tabs here, not a dropdown. */}
          <div className="block">
            <span className={labelCls}>
              Section<span style={{ color: RED }}> *</span>
            </span>
            <div
              className="inline-flex w-full rounded-xl p-1"
              role="tablist"
              aria-label="Section"
              style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline-strong)" }}
            >
              {sectionTabs.map((sec) => {
                const on = section === sec.code;
                return (
                  <button
                    key={sec.code}
                    type="button"
                    role="tab"
                    aria-selected={on}
                    onClick={() => {
                      setSection(sec.code);
                      setPersonName("");
                    }}
                    className="flex-1 rounded-lg px-3 py-1.5 text-[13.5px] font-bold transition-colors"
                    style={
                      on
                        ? {
                            background: `color-mix(in srgb, ${ORANGE} 12%, white)`,
                            color: ORANGE_DEEP,
                            boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${ORANGE} 45%, transparent)`,
                          }
                        : { color: "var(--color-ink-strong)" }
                    }
                  >
                    {/* "App Development (Interns)" is just "Interns" at this width. */}
                    {sec.code === "interns" ? "Interns" : sec.label}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="block">
            <span className={labelCls}>
              Select<span style={{ color: RED }}> *</span>
            </span>
            <Select
              value={personName}
              onChange={setPersonName}
              ariaLabel={section === "interns" ? "Select intern" : "Select employee"}
              placeholder={section === "interns" ? "Select intern" : "Select employee"}
              options={nameOptions}
            />
          </label>

          <label className="block">
            <span className={labelCls}>
              Action<span style={{ color: RED }}> *</span>
            </span>
            {/* Only what this role may hold: Admin all four, HR and Ruchita two. */}
            <Select
              value={action}
              onChange={setAction}
              ariaLabel="Action"
              placeholder="Select action"
              options={actionOptions}
            />
          </label>

        </div>

        <label className="mt-4 block">
          <span className={labelCls}>Description</span>
          <span className="relative block">
            <textarea
              className={`${inputCls} min-h-[76px] resize-y pr-44`}
              value={description}
              maxLength={DESCRIPTION_MAX}
              placeholder="Enter description"
              aria-label="Description"
              onChange={(e) => setDescription(e.target.value)}
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2">
              <VoiceNoteButton
                label="Dictate / Voice note"
                onText={(t) => setDescription((d) => (d ? d.trimEnd() + " " : "") + t)}
              />
            </span>
          </span>
        </label>

        <div className="mb-3 mt-6 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[16px] font-extrabold" style={{ color: ORANGE }}>
            Access Activity
          </h3>
          <button
            type="button"
            onClick={stage}
            disabled={!complete || !canEdit}
            className="wg-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[13.5px] font-bold disabled:opacity-50"
            style={{
              color: ORANGE_DEEP,
              boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${ORANGE} 45%, transparent)`,
            }}
          >
            <Plus size={15} strokeWidth={2.8} /> Add
          </button>
        </div>

        <div className="overflow-x-auto rounded-xl" style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}>
          <table className="w-full border-collapse text-[13.5px]">
            <thead>
              <tr
                className="text-left text-[11px] font-bold uppercase tracking-[0.06em] text-ink-subtle"
                style={{ background: "color-mix(in srgb, var(--color-ink-strong) 3%, transparent)" }}
              >
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Section</th>
                <th className="w-[120px] px-4 py-3">Action</th>
                <th className="w-[120px] px-4 py-3">Time</th>
                <th className="w-[110px] px-4 py-3">Manage</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr className="border-t border-hairline">
                  <td colSpan={5} className="px-4 py-8 text-center text-[13px] text-ink-subtle">
                    No access activity yet.
                  </td>
                </tr>
              ) : (
                rows.map((r) => {
                  const pill = ACTION_PAST[r.action] ?? ACTION_PAST.view!;
                  const sectionLabel = hhAccessSectionLabel(r.section);
                  return (
                    <tr key={r.key} className="border-t border-hairline">
                      {/* The name alone — the Action column already says what happened. */}
                      <td className="px-4 py-3">
                        <span className="flex items-center gap-2.5">
                          <span
                            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                            style={{ background: "color-mix(in srgb, #2563eb 8%, transparent)", color: "#2563eb" }}
                          >
                            <FileText size={14} strokeWidth={2.4} />
                          </span>
                          <span className="font-bold text-ink-strong">{r.personName}</span>
                        </span>
                      </td>
                      <td className="px-4 py-3 text-ink-soft">
                        {sectionLabel === "App Development (Interns)" ? "Interns" : sectionLabel}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className="inline-flex rounded-lg px-2.5 py-1 text-[12px] font-bold"
                          style={{ background: pill.bg, color: pill.fg }}
                        >
                          {pill.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-ink-soft">
                        {r.occurredAt
                          ? new Date(r.occurredAt)
                              .toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true })
                              // en-IN gives "am"/"pm"; the column reads AM/PM.
                              .toUpperCase()
                          : "—"}
                      </td>
                      {/* Delete is the only thing this column does. */}
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          aria-label={`Delete ${r.personName}`}
                          disabled={!canEdit || pending}
                          onClick={() =>
                            r.id ? removeStored(r.id) : setStaged((s) => s.filter((x) => x.key !== r.key))
                          }
                          className="rounded-lg p-2 transition-colors hover:bg-black/5 disabled:opacity-40"
                          style={{
                            color: RED,
                            boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${RED} 35%, transparent)`,
                          }}
                        >
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div
          className="mt-4 flex items-start gap-2.5 rounded-xl px-4 py-3.5"
          style={{
            background: "color-mix(in srgb, #2563eb 5%, transparent)",
            boxShadow: "inset 0 0 0 1px color-mix(in srgb, #2563eb 20%, transparent)",
          }}
        >
          <Info size={17} strokeWidth={2.4} className="mt-px shrink-0" style={{ color: "#2563eb" }} />
          <div className="text-[13.5px] font-semibold" style={{ color: "#2563eb" }}>
            {current.summary.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        </div>

        {error && (
          <p role="alert" className="mt-3 text-[12.5px] font-semibold" style={{ color: RED }}>
            {error}
          </p>
        )}
        {!canEdit && (
          <p className="mt-3 text-[12.5px] font-semibold text-ink-subtle">
            Only Admin or Ruchita can change access. You can read the activity above.
          </p>
        )}

        <div className="mt-5 flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="wg-btn rounded-xl px-8 py-2.5 text-[14px] font-bold"
            style={{
              background: "var(--color-surface-card)",
              color: "var(--color-ink-strong)",
              boxShadow: "inset 0 0 0 1px var(--color-hairline-strong)",
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={save}
            disabled={pending || !canEdit}
            className="wg-btn rounded-xl px-10 py-2.5 text-[14px] font-bold text-white disabled:opacity-50"
            style={{ background: `linear-gradient(135deg, ${ORANGE}, ${ORANGE_DEEP})` }}
          >
            Save
          </button>
        </div>
      </div>
  );

  // Inline on the Admin Panel; portalled over the page everywhere else, so the
  // modal keeps its backdrop and its escape-from-stacking-contexts behaviour.
  if (onPage) return body;

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto p-6 max-md:p-3"
      style={{ background: "rgba(15,23,42,0.35)", backdropFilter: "blur(2px)" }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {body}
    </div>,
    document.body,
  );
}
