"use client";

import * as React from "react";
import { Check, Plus, RotateCcw, Trash2, Undo2, X, Pencil } from "lucide-react";
import type { OptionSet } from "@/lib/queries/hh-options";
import { addOption, renameOption, resetOptionSet, setOptionActive } from "@/app/(app)/people-allocation/dropdowns/actions";

/**
 * DROPDOWN — the room's lists, editable in place.
 *
 * One card per list, because a list is the unit a person thinks in: they came
 * here to change Call Type, not to scroll a table of every option in the module.
 *
 * SHIPPED vs CUSTOMISED is stated on every card. Until someone edits a list it
 * is still the code default, and saying so is what makes "Reset" legible later
 * — a card that never mentions where its values came from turns the reset
 * button into a threat.
 *
 * REMOVE RETIRES, it does not delete. A stored participant row holds the option
 * code; deleting the option would leave that row showing a raw code with no
 * label. Retired options drop out of every picker and stay readable, and the
 * card keeps them visible so the retirement can be undone.
 */

const ACCENT = "var(--color-altus-red)";
const ACCENT_DEEP = "var(--color-altus-red-deep)";

export function DropdownsManager({ sets, canEdit }: { sets: OptionSet[]; canEdit: boolean }) {
  const [notice, setNotice] = React.useState<string | null>(null);
  const customised = sets.filter((s) => !s.isDefault).length;

  return (
    <section>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-ink-subtle">
          {sets.length} lists · {customised === 0 ? "all as shipped" : `${customised} customised`}
        </p>
        {!canEdit && (
          <span className="rounded-pill bg-black/5 px-3 py-1 text-[12px] font-bold text-ink-soft">
            View only — Admin or Ruchita can edit
          </span>
        )}
      </div>

      {notice && (
        <p
          role="status"
          className="mb-4 rounded-xl px-4 py-2.5 text-[13px] font-semibold"
          style={{
            background: `color-mix(in srgb, ${ACCENT} 8%, transparent)`,
            color: ACCENT_DEEP,
            boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${ACCENT} 28%, transparent)`,
          }}
        >
          {notice}
        </p>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        {sets.map((set) => (
          <SetCard key={set.key} set={set} canEdit={canEdit} onError={setNotice} />
        ))}
      </div>
    </section>
  );
}

function SetCard({
  set,
  canEdit,
  onError,
}: {
  set: OptionSet;
  canEdit: boolean;
  onError: (m: string | null) => void;
}) {
  const [pending, startTransition] = React.useTransition();
  const [adding, setAdding] = React.useState("");
  const [editing, setEditing] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState("");

  // Every write funnels through here so one place clears the notice, reports a
  // refusal, and leaves the server's revalidate to refresh the list.
  const run = (work: () => Promise<{ ok: true } | { ok: false; error: string }>, after?: () => void) => {
    onError(null);
    startTransition(async () => {
      const res = await work();
      if (!res.ok) onError(res.error);
      else after?.();
    });
  };

  const submitAdd = () => {
    const label = adding.trim();
    if (!label) return;
    run(() => addOption(set.key, label), () => setAdding(""));
  };

  const submitRename = (code: string) => {
    const label = draft.trim();
    if (!label) return;
    run(() => renameOption(set.key, code, label), () => setEditing(null));
  };

  const active = set.items.filter((o) => o.isActive).length;

  return (
    <section
      className="overflow-hidden rounded-[22px] bg-surface-card"
      style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)", opacity: pending ? 0.72 : 1 }}
      aria-label={`${set.title} options`}
    >
      <header
        className="flex flex-wrap items-start justify-between gap-2 px-5 py-3.5"
        style={{
          background: `color-mix(in srgb, ${ACCENT} 8%, transparent)`,
          boxShadow: `inset 0 -1px 0 color-mix(in srgb, ${ACCENT} 22%, transparent)`,
        }}
      >
        <div className="min-w-0">
          <h2 className="text-[15px] font-extrabold leading-tight text-ink-strong">{set.title}</h2>
          <p className="mt-0.5 text-[11.5px] font-semibold text-ink-subtle">{set.usedBy}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span
            className="rounded-pill px-2.5 py-0.5 text-[11px] font-bold"
            style={
              set.isDefault
                ? { background: "color-mix(in srgb, var(--color-ink-strong) 6%, transparent)", color: "var(--color-ink-soft)" }
                : { background: `color-mix(in srgb, ${ACCENT} 16%, transparent)`, color: ACCENT_DEEP }
            }
          >
            {set.isDefault ? "As shipped" : "Customised"}
          </span>
          {/* Only offered once there is something to undo. */}
          {canEdit && !set.isDefault && (
            <button
              type="button"
              title="Put this list back to the shipped options"
              onClick={() => run(() => resetOptionSet(set.key))}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-bold text-ink-soft transition-colors hover:bg-black/5 hover:text-ink-strong"
            >
              <RotateCcw size={13} strokeWidth={2.4} /> Reset
            </button>
          )}
        </div>
      </header>

      <ul className="px-5 py-1">
        {set.items.map((o) => {
          const isEditing = editing === o.code;
          return (
            <li
              key={o.code}
              className="flex items-center justify-between gap-3 border-b border-hairline py-2.5 last:border-b-0"
            >
              {isEditing ? (
                <>
                  <input
                    autoFocus
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") submitRename(o.code);
                      if (e.key === "Escape") setEditing(null);
                    }}
                    className="min-w-0 flex-1 rounded-lg border border-hairline bg-surface-page px-3 py-1.5 text-[14px] font-semibold text-ink-strong outline-none focus:border-transparent focus:ring-2"
                    style={{ ["--tw-ring-color" as string]: ACCENT }}
                    aria-label={`Rename ${o.label}`}
                  />
                  <span className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      aria-label="Save name"
                      onClick={() => submitRename(o.code)}
                      className="rounded-lg p-1.5 text-white"
                      style={{ background: ACCENT }}
                    >
                      <Check size={14} strokeWidth={2.8} />
                    </button>
                    <button
                      type="button"
                      aria-label="Cancel"
                      onClick={() => setEditing(null)}
                      className="rounded-lg p-1.5 text-ink-subtle transition-colors hover:bg-black/5"
                    >
                      <X size={14} strokeWidth={2.6} />
                    </button>
                  </span>
                </>
              ) : (
                <>
                  <span className="inline-flex min-w-0 items-center gap-2">
                    <span
                      className={`truncate text-[14px] font-semibold ${
                        o.isActive ? "text-ink-strong" : "text-ink-subtle line-through"
                      }`}
                    >
                      {o.label}
                    </span>
                    {!o.isActive && (
                      <span className="shrink-0 rounded-pill bg-black/5 px-2 py-0.5 text-[10.5px] font-bold text-ink-soft">
                        Removed
                      </span>
                    )}
                  </span>
                  {canEdit && (
                    <span className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Rename ${o.label}`}
                        onClick={() => {
                          setDraft(o.label);
                          setEditing(o.code);
                        }}
                        className="rounded-lg p-1.5 text-ink-subtle transition-colors hover:bg-black/5 hover:text-ink-strong"
                      >
                        <Pencil size={14} strokeWidth={2.2} />
                      </button>
                      <button
                        type="button"
                        aria-label={o.isActive ? `Remove ${o.label}` : `Restore ${o.label}`}
                        title={
                          o.isActive
                            ? "Removes it from every dropdown. Rows already using it keep their label."
                            : "Put it back in every dropdown"
                        }
                        onClick={() => run(() => setOptionActive(set.key, o.code, !o.isActive))}
                        className="rounded-lg p-1.5 text-ink-subtle transition-colors hover:bg-black/5 hover:text-ink-strong"
                      >
                        {o.isActive ? <Trash2 size={14} strokeWidth={2.2} /> : <Undo2 size={14} strokeWidth={2.2} />}
                      </button>
                    </span>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>

      {canEdit && (
        <div className="flex items-center gap-2 border-t border-hairline px-5 py-3">
          <input
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submitAdd()}
            placeholder={`Add to ${set.title}`}
            className="min-w-0 flex-1 rounded-lg border border-hairline bg-surface-page px-3 py-2 text-[13.5px] font-semibold text-ink-strong outline-none placeholder:font-medium placeholder:text-ink-subtle focus:border-transparent focus:ring-2"
            style={{ ["--tw-ring-color" as string]: ACCENT }}
            aria-label={`Add an option to ${set.title}`}
          />
          <button
            type="button"
            onClick={submitAdd}
            disabled={!adding.trim() || pending}
            className="wg-btn inline-flex shrink-0 items-center gap-1.5 rounded-pill px-3.5 py-2 text-[13px] font-extrabold text-white disabled:opacity-45"
            style={{ background: `linear-gradient(135deg, ${ACCENT}, ${ACCENT_DEEP})` }}
          >
            <Plus size={14} strokeWidth={2.8} /> Add
          </button>
        </div>
      )}

      <p className="px-5 pb-3.5 text-[11.5px] text-ink-subtle">
        {active} in use{set.items.length !== active && ` · ${set.items.length - active} removed`}
      </p>
    </section>
  );
}
