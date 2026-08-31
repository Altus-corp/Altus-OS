"use client";

import * as React from "react";
import { Plus, Trash2, ChevronDown, Crown, UsersRound } from "lucide-react";
import {
  ALLOCATION_CATEGORIES,
  HH_CALL_TYPES,
  HH_DAYS,
  HH_MANAGERS,
  HH_PARTICIPANT_CALLS,
  hhMembersFor,
} from "@/db/enums";
import { DateField } from "@/components/ui/date-field";

/**
 * REPORTING — the Add Employee / Intern screen, in its reporting form.
 *
 * Same construction throughout: the two-button toggle at the top, the same
 * field grid, the same weekly-call cards with their own Add More, the same
 * Cancel / Save footer. Only what the fields ASK changes, so anyone who has
 * filled the Add form has already learned this one.
 *
 * MANAGER records a manager. REPORTING records a member and the manager they
 * report to — which is why the manager picker stays on screen in that mode
 * rather than being replaced by it.
 *
 * There is no Batch No. here, and the lists are fixed at four products, three
 * call types and four call numbers.
 */

const ACCENT = "var(--color-altus-red)";
const ACCENT_DEEP = "var(--color-altus-red-deep)";
const RED = "var(--color-altus-red)";

const inputCls =
  "w-full rounded-xl border border-hairline-strong bg-surface-card px-3 py-2.5 text-[14px] text-ink-strong outline-none transition placeholder:text-ink-subtle focus:border-transparent focus:ring-2 focus:ring-[#E10600]/40";

const labelCls = "mb-1.5 block text-[12.5px] font-bold text-ink-strong";

export interface ReportingDraft {
  /** manager | reporting — which of the two the row records. */
  kind: string;
  managerName: string;
  /** Empty in manager mode; the reporting member otherwise. */
  memberName: string;
  product: string;
  startDate: string | null;
  endDate: string | null;
  calls: { callNo: string; callType: string; day: string; durationMin: number }[];
}

interface CallDraft {
  callNo: string;
  callType: string;
  day: string;
  durationMin: string;
}

const blankCall = (): CallDraft => ({ callNo: "", callType: "", day: "", durationMin: "" });

const KINDS = [
  { code: "manager", label: "Manager" },
  { code: "reporting", label: "Reporting" },
] as const;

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
    <label className="block">
      <span className={labelCls}>
        {label}
        {required && <span style={{ color: RED }}> *</span>}
      </span>
      {children}
      {hint && <span className="mt-1.5 block text-[11.5px] text-ink-subtle">{hint}</span>}
    </label>
  );
}

/** A native select that keeps the app's chevron rather than the OS one. */
function Select({
  value,
  onChange,
  ariaLabel,
  placeholder,
  options,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  ariaLabel: string;
  placeholder: string;
  options: readonly { code: string; label: string }[];
  disabled?: boolean;
}) {
  return (
    <span className="relative block">
      <select
        className={`${inputCls} appearance-none pr-9 disabled:cursor-not-allowed disabled:opacity-60`}
        value={value}
        aria-label={ariaLabel}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{placeholder}</option>
        {options.map((o) => (
          <option key={o.code} value={o.code}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown
        size={15}
        className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-subtle"
      />
    </span>
  );
}

export function ReportingForm({
  pending,
  onSave,
  onCancel,
}: {
  pending: boolean;
  onSave: (draft: ReportingDraft) => void;
  onCancel: () => void;
}) {
  const [kind, setKind] = React.useState("manager");
  const [managerName, setManagerName] = React.useState("");
  const [memberName, setMemberName] = React.useState("");
  const [product, setProduct] = React.useState("");
  const [start, setStart] = React.useState("");
  const [end, setEnd] = React.useState("");
  const [weekly, setWeekly] = React.useState<CallDraft[]>([blankCall(), blankCall()]);

  const isReporting = kind === "reporting";

  /**
   * ONLY the people who report to the chosen manager — nobody else is offered.
   *
   * This list used to put the manager's own members first and then append
   * EVERYONE ELSE, so that a member could be filed under a new manager from
   * here. That is no longer allowed: the reporting structure decides who may be
   * paired with whom, and a form that offers the other four managers' people is
   * offering a pairing the org chart does not have.
   */
  const memberOptions = React.useMemo(
    () => hhMembersFor(managerName).map((n) => ({ code: n, label: n })),
    [managerName],
  );

  /** Says which of the three states the field is in, in its own words. */
  const memberPlaceholder = !managerName
    ? "Select ambassador first"
    : memberOptions.length === 0
      ? "No reporting members assigned"
      : "Select reporting person";

  /**
   * THE PAIRING IS CHECKED, not merely unoffered. `memberName` is state, and
   * state outlives the dropdown that set it — without this, a member chosen
   * under one manager could still be sitting in state when the manager changes
   * and would save as reporting to someone who does not manage them.
   */
  const pairingValid =
    !isReporting || (Boolean(memberName) && hhMembersFor(managerName).includes(memberName));

  const callsComplete = weekly.every((c) => c.callNo && c.callType && c.day && c.durationMin !== "");
  const complete =
    Boolean(managerName) && pairingValid && Boolean(product) && Boolean(start) && Boolean(end) && callsComplete;

  /**
   * Changing the manager drops the member. The old name belongs to the old
   * manager's list and is not on the new one; keeping it would leave the field
   * showing somebody the dropdown no longer offers.
   */
  function chooseManager(next: string) {
    if (next === managerName) return;
    setManagerName(next);
    setMemberName("");
  }

  function patchCall(i: number, patch: Partial<CallDraft>) {
    setWeekly((w) => w.map((c, k) => (k === i ? { ...c, ...patch } : c)));
  }

  function submit() {
    if (!complete) return;
    // Re-checked at the moment of saving, not just while typing — `complete`
    // is derived, and this is the last point before the pair leaves the form.
    if (isReporting && !hhMembersFor(managerName).includes(memberName)) return;
    onSave({
      kind,
      managerName,
      memberName: isReporting ? memberName : "",
      product,
      startDate: start || null,
      endDate: end || null,
      calls: weekly.map((c) => ({
        callNo: c.callNo,
        callType: c.callType,
        day: c.day,
        durationMin: Number(c.durationMin || 0),
      })),
    });
  }

  return (
    <div
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") submit();
      }}
    >
      {/* Manager | Reporting — the Add form's toggle, with its two answers. */}
      <div
        className="mb-5 inline-flex rounded-xl p-1"
        role="tablist"
        aria-label="Record type"
        style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
      >
        {KINDS.map((k) => {
          const on = kind === k.code;
          const Icon = k.code === "manager" ? Crown : UsersRound;
          return (
            <button
              key={k.code}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => {
                if (on) return;
                setKind(k.code);
                // A member only means something alongside a manager; leaving it
                // set while recording a manager would save a stray name.
                if (k.code === "manager") setMemberName("");
              }}
              className="inline-flex items-center gap-2 rounded-lg px-7 py-2.5 text-[14.5px] font-extrabold tracking-tight transition-colors"
              style={
                on
                  ? {
                      background: `color-mix(in srgb, ${ACCENT} 10%, white)`,
                      color: ACCENT_DEEP,
                      boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${ACCENT} 45%, transparent)`,
                    }
                  : { color: "var(--color-ink-soft)" }
              }
            >
              <Icon size={16} strokeWidth={2.4} />
              {k.label}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-3 gap-x-5 gap-y-4 max-md:grid-cols-1">
        <Field label="Manager" required hint={isReporting ? "Who this member reports to." : undefined}>
          <Select
            value={managerName}
            onChange={chooseManager}
            ariaLabel="Manager"
            placeholder="Select manager"
            options={HH_MANAGERS.map((m) => ({ code: m, label: m }))}
          />
        </Field>

        {isReporting ? (
          <Field label="Reporting Member" required>
            <Select
              value={memberName}
              onChange={setMemberName}
              ariaLabel="Reporting Member"
              placeholder={memberPlaceholder}
              options={memberOptions}
              // Nothing to choose from until a manager names the list.
              disabled={!managerName || memberOptions.length === 0}
            />
          </Field>
        ) : (
          <div className="max-md:hidden" />
        )}

        <Field label="Product Name" required>
          <Select
            value={product}
            onChange={setProduct}
            ariaLabel="Product Name"
            placeholder="Select product"
            options={ALLOCATION_CATEGORIES.map((c) => ({ code: c.code, label: c.short }))}
          />
        </Field>

        <Field label="Start Date" required>
          <DateField
            className={inputCls}
            value={start}
            placeholder="Select start date"
            onChange={(e) => setStart(e.target.value)}
            aria-label="Start Date"
          />
        </Field>
        <Field label="End Date" required>
          <DateField
            className={inputCls}
            value={end}
            placeholder="Select end date"
            onChange={(e) => setEnd(e.target.value)}
            aria-label="End Date"
          />
        </Field>
      </div>

      {/* Weekly Call 1 and 2 to begin with, more on demand. */}
      <div className="mt-5 flex flex-col gap-3">
        {weekly.map((c, i) => (
          <div
            key={i}
            className="overflow-hidden rounded-xl"
            style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
          >
            <div
              className="px-4 py-2.5 text-[13px] font-extrabold text-ink-strong"
              style={{ background: "color-mix(in srgb, var(--color-ink-strong) 3%, transparent)" }}
            >
              Weekly Call {i + 1}
            </div>
            <div className="grid grid-cols-[0.7fr_1fr_1fr_1fr_auto] items-end gap-3 p-4 max-lg:grid-cols-2 max-md:grid-cols-1">
              <Field label="Call No" required>
                <Select
                  value={c.callNo}
                  onChange={(v) => patchCall(i, { callNo: v })}
                  ariaLabel={`Weekly Call ${i + 1} number`}
                  placeholder="Select call no"
                  options={HH_PARTICIPANT_CALLS.map((n) => ({ code: n, label: n }))}
                />
              </Field>
              <Field label="Call Type" required>
                <Select
                  value={c.callType}
                  onChange={(v) => patchCall(i, { callType: v })}
                  ariaLabel={`Weekly Call ${i + 1} type`}
                  placeholder="Select type"
                  options={HH_CALL_TYPES}
                />
              </Field>
              <Field label="Day" required>
                <Select
                  value={c.day}
                  onChange={(v) => patchCall(i, { day: v })}
                  ariaLabel={`Weekly Call ${i + 1} day`}
                  placeholder="Select day"
                  options={HH_DAYS}
                />
              </Field>
              <Field label="Duration in mins" required>
                <span className="relative block">
                  <input
                    type="number"
                    min="0"
                    className={`${inputCls} pr-12 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none`}
                    value={c.durationMin}
                    placeholder="Enter duration"
                    aria-label={`Weekly Call ${i + 1} duration`}
                    onChange={(e) => patchCall(i, { durationMin: e.target.value })}
                  />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[12.5px] text-ink-subtle">
                    mins
                  </span>
                </span>
              </Field>
              {/* The first call stays; the extras can go. */}
              {i > 0 && (
                <button
                  type="button"
                  aria-label={`Remove Weekly Call ${i + 1}`}
                  onClick={() => setWeekly(weekly.filter((_, k) => k !== i))}
                  className="mb-0.5 rounded-xl p-2.5 transition-colors hover:bg-black/5"
                  style={{ boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${RED} 40%, transparent)`, color: RED }}
                >
                  <Trash2 size={15} />
                </button>
              )}
            </div>
          </div>
        ))}

        <button
          type="button"
          onClick={() => setWeekly([...weekly, blankCall()])}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl py-3 text-[13.5px] font-bold transition-colors hover:bg-black/[0.02]"
          style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)", color: ACCENT }}
        >
          <Plus size={15} strokeWidth={2.8} /> Add More Weekly Calls
        </button>
      </div>

      <div className="mt-5 flex justify-end gap-3 border-t border-hairline pt-4">
        <button
          type="button"
          onClick={onCancel}
          className="wg-btn rounded-xl px-6 py-2.5 text-[13.5px] font-bold"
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
          onClick={submit}
          disabled={pending || !complete}
          className="wg-btn rounded-xl px-8 py-2.5 text-[13.5px] font-bold text-white disabled:opacity-50"
          style={{ background: `linear-gradient(135deg, ${ACCENT}, ${ACCENT_DEEP})` }}
        >
          Save
        </button>
      </div>
    </div>
  );
}
