"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { Plus, X, Crown, User, GraduationCap, UsersRound } from "lucide-react";
import { HH_REPORTING, hhReportingKind } from "@/db/enums";
import { ReportingForm, type ReportingDraft } from "@/components/people-allocation/reporting-form";

/**
 * REPORTING — who reports to whom, inside the Ambassadors room rather than in a
 * rail entry of its own.
 *
 * The structure is a fixed list in db/enums.ts: no manager relationship is
 * stored for these people yet, and inventing one would put names on screen that
 * nobody entered. The form writes nothing for the same reason — see onSave.
 *
 * Cards are the Add screen's shapes: bordered box, grey section header, the
 * same label sizes and spacing. A manager owns the header with a crown; the
 * members are rows beneath, so the card is the boundary of who reports to whom.
 *
 * Employee / Intern is shown ONLY where the rosters already say so — three
 * names here are on neither, and are left unlabelled rather than guessed at.
 */

const ACCENT = "var(--color-altus-red)";
const ACCENT_DEEP = "var(--color-altus-red-deep)";

const KIND_LABEL = { employee: "Employee", intern: "Intern" } as const;

export function ReportingSection() {
  const [open, setOpen] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);
  const totalMembers = HH_REPORTING.reduce((n, g) => n + g.members.length, 0);

  return (
    <section className="mt-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[17px] font-extrabold text-ink-strong">Reporting</h2>
          <p className="mt-0.5 text-[13px] text-ink-subtle">
            {HH_REPORTING.length} managers · {totalMembers} reporting members
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setNotice(null);
            setOpen(true);
          }}
          className="wg-btn inline-flex items-center gap-1.5 rounded-pill px-4 py-2.5 text-[14px] font-extrabold text-white"
          style={{ background: `linear-gradient(135deg, ${ACCENT}, ${ACCENT_DEEP})` }}
        >
          <Plus size={15} strokeWidth={2.8} /> Add
        </button>
      </div>

      {notice && (
        <p
          role="status"
          className="mb-3 rounded-xl px-4 py-2.5 text-[13px] font-semibold"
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
        {HH_REPORTING.map((group) => (
          <section
            key={group.manager}
            className="overflow-hidden rounded-[22px] bg-surface-card"
            style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
            aria-label={`${group.manager} and their reporting members`}
          >
            {/* The manager owns the header — crowned and tinted, so the two
                roles never read as one flat list. */}
            <header
              className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5"
              style={{
                background: `color-mix(in srgb, ${ACCENT} 8%, transparent)`,
                boxShadow: `inset 0 -1px 0 color-mix(in srgb, ${ACCENT} 22%, transparent)`,
              }}
            >
              <span className="inline-flex items-center gap-2.5">
                <span
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white"
                  style={{ background: `linear-gradient(135deg, ${ACCENT}, ${ACCENT_DEEP})` }}
                >
                  <Crown size={16} strokeWidth={2.4} />
                </span>
                <span>
                  <span className="block text-[15px] font-extrabold leading-tight text-ink-strong">
                    {group.manager}
                  </span>
                  <span
                    className="block text-[10.5px] font-bold uppercase tracking-[0.1em]"
                    style={{ color: ACCENT_DEEP }}
                  >
                    Manager
                  </span>
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-ink-subtle">
                <UsersRound size={14} strokeWidth={2.4} />
                {group.members.length} {group.members.length === 1 ? "member" : "members"}
              </span>
            </header>

            <ul className="px-5 py-1">
              {group.members.map((name) => {
                const kind = hhReportingKind(name);
                const Icon = kind === "intern" ? GraduationCap : User;
                return (
                  <li
                    key={name}
                    className="flex items-center justify-between gap-3 border-b border-hairline py-3 last:border-b-0"
                  >
                    <span className="inline-flex min-w-0 items-center gap-2.5">
                      <Icon size={15} strokeWidth={2.2} className="shrink-0 text-ink-subtle" />
                      <span className="truncate text-[14px] font-semibold text-ink-strong">{name}</span>
                    </span>
                    {/* Labelled only where the roster already knows the answer. */}
                    {kind && (
                      <span
                        className="shrink-0 rounded-pill px-2.5 py-0.5 text-[11.5px] font-bold"
                        style={{
                          background: "color-mix(in srgb, var(--color-ink-strong) 6%, transparent)",
                          color: "var(--color-ink-soft)",
                        }}
                      >
                        {KIND_LABEL[kind]}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>

      {open && (
        <ReportingDialog
          onClose={() => setOpen(false)}
          onSave={(draft: ReportingDraft) => {
            // NOT SAVED YET, and said so rather than pretending: reporting has
            // no table behind it, so a "Saved" toast here would be a lie the
            // next reload exposes. The form is complete and its values are
            // correct — only the store is missing.
            setOpen(false);
            setNotice(
              draft.kind === "manager"
                ? `Manager “${draft.managerName}” is not saved yet — reporting has no store behind it. Ask for one and this writes through.`
                : `“${draft.memberName}” under ${draft.managerName} is not saved yet — reporting has no store behind it. Ask for one and this writes through.`,
            );
          }}
        />
      )}
    </section>
  );
}

/** The Add screen's dialog shell, holding the reporting form. */
function ReportingDialog({ onClose, onSave }: { onClose: () => void; onSave: (d: ReportingDraft) => void }) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto p-6 max-md:p-3"
      style={{ background: "rgba(15,23,42,0.35)", backdropFilter: "blur(2px)" }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Add Manager / Reporting"
        className="wg-rise mt-[8vh] w-full max-w-[1080px] rounded-[22px] bg-surface-card p-5"
        style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 30px 70px -30px rgba(15,23,42,0.45)" }}
      >
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-4">
          <h2 className="text-[16px] font-extrabold text-ink-strong">Add Manager / Reporting</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="rounded-lg p-2 text-ink-subtle transition-colors hover:bg-black/5 hover:text-ink-strong"
          >
            <X size={16} />
          </button>
        </div>
        <ReportingForm pending={false} onSave={onSave} onCancel={onClose} />
      </div>
    </div>,
    document.body,
  );
}
