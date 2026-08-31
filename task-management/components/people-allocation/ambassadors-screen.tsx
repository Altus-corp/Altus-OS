"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { Plus, Trash2, X, Users, PauseCircle, PlayCircle, Undo2 } from "lucide-react";
import {
  ALLOCATION_CATEGORIES,
  HH_CALL_TYPES,
  HH_DAYS,
  HH_MANAGERS,
  hhMembersFor,
  HH_PARTICIPANT_CALLS,
  hhCallTypeLabel,
  hhDayLabel,
} from "@/db/enums";
import { DateField } from "@/components/ui/date-field";
import { formatDMonY } from "@/lib/format";
import {
  upsertAmbassador,
  removeAmbassador,
  restoreAmbassador,
  setAmbassadorHold,
  type DeletedAmbassador,
} from "@/app/(app)/people-allocation/actions";
import { Kbd } from "@/components/layout/keyboard-shortcuts";
import type { Ambassador, HhCall } from "@/lib/queries/people-allocation";

/**
 * HAND-HOLDING › AMBASSADORS — its own screen, reached from its own rail entry.
 * No link to clients or the four categories, by design.
 *
 * The Add form is the participants' form, with one difference the brief calls
 * for: Product Name is a multi-select, because an ambassador may carry several.
 */

const ACCENT = "var(--color-altus-red)";
const ACCENT_DEEP = "var(--color-altus-red-deep)";
/** The asterisk on a required label. */
const RED = "#dc2626";

/** How long an Undo stays on offer. The same window All Participants uses. */
const UNDO_SECONDS = 10;

const labelCls = "mb-1.5 block text-[12.5px] font-bold text-ink-strong";

const inputCls =
  "w-full rounded-xl border border-hairline-strong bg-surface-card px-3 py-2 text-[14px] text-ink-strong outline-none transition focus:border-transparent focus:ring-2 focus:ring-[#E10600]/40";

type Run = (fn: () => void) => void;

/** Wrapper that owns the error + transition state the list needs. */
export function AmbassadorsScreen({ rows, calls }: { rows: Ambassador[]; calls: HhCall[] }) {
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  return (
    <>
      {error && (
        <p
          role="alert"
          className="mb-4 rounded-xl px-3 py-2 text-[13px] font-semibold"
          style={{
            background: "color-mix(in srgb, var(--color-altus-red) 8%, transparent)",
            color: "var(--color-altus-red)",
          }}
        >
          {error}
        </p>
      )}
      <AmbassadorList rows={rows} calls={calls} pending={pending} run={startTransition} onError={setError} />
    </>
  );
}

function AmbassadorList({
  rows,
  calls,
  pending,
  run,
  onError,
}: {
  rows: Ambassador[];
  calls: HhCall[];
  pending: boolean;
  run: Run;
  onError: (s: string | null) => void;
}) {

  const [open, setOpen] = React.useState(false);
  /**
   * ONE field, the whole name — "Mitul Mehta", not "Mitul" plus "Mehta".
   *
   * It was two fields, with the surname auto-filled from the first name and
   * then left editable. That only ever created ways for the pair to disagree:
   * the five ambassadors are a fixed list, so there is nothing to type and no
   * second answer to give. The stored value is unchanged — pa_ambassadors.name
   * always held "First Last" — so existing rows read exactly as before.
   */
  const [name, setName] = React.useState("");
  const [report, setReport] = React.useState("");
  // One product per record now, not a set: the form offers exactly four and
  // the brief asks for one. Defaults to the first so the field is never blank.
  const [product, setProduct] = React.useState<string>(ALLOCATION_CATEGORIES[0]!.code);
  const [start, setStart] = React.useState("");
  const [end, setEnd] = React.useState("");
  const blankCall = () => ({
    callNo: "" as string,
    // Unselected, like Call No: the form must not pretend a choice was made.
    callType: "" as string,
    day: "" as string,
    durationMin: "",
  });
  const [weekly, setWeekly] = React.useState([blankCall(), blankCall()]);
  /**
   * The delete waiting to become permanent. Holds the whole snapshot, so the
   * restore needs nothing from the server that the delete did not already
   * hand back.
   */
  const [undo, setUndo] = React.useState<{
    item: DeletedAmbassador;
    name: string;
    left: number;
  } | null>(null);


  /** "A" opens the Add form here too, so the shortcut means one thing app-wide. */
  React.useEffect(() => {
    let lastKey = "";
    let lastAt = 0;
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName;
      const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(t?.isContentEditable);
      const now = Date.now();
      // The app-wide nav shortcut is G-then-key; don't hijack the A of "G A".
      const afterG = lastKey === "g" && now - lastAt < 1500;
      const key = e.key.toLowerCase();
      if (key === "a" && !typing && !afterG && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setOpen(true);
      }
      lastKey = key;
      lastAt = now;
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function reset() {
    setName("");
    setReport("");
    setProduct(ALLOCATION_CATEGORIES[0]!.code);
    setStart("");
    setEnd("");
    setWeekly([blankCall(), blankCall()]);
    setOpen(false);
  }


  /**
   * ONLY the people who report to the chosen ambassador.
   *
   * This dropdown used to offer HH_REPORTING_MEMBERS — all 21, every manager's
   * people at once — so a member could be filed under an ambassador who does
   * not manage them, and nothing anywhere said no. The reporting structure in
   * db/enums decides the pairing; this reads it rather than restating it.
   *
   * Keyed on the ambassador's FULL name — HH_REPORTING is filed under exactly
   * the strings the dropdown offers, so there is nothing to convert.
   */
  const reportOptions = React.useMemo(() => hhMembersFor(name), [name]);

  /** Says which of the three states the field is in, in its own words. */
  const reportPlaceholder = !name
    ? "Select ambassador first"
    : reportOptions.length === 0
      ? "No reporting members assigned"
      : "Select reporting person";

  /**
   * THE PAIRING IS CHECKED, not merely unoffered. `report` is state and
   * outlives the dropdown that set it, so an ambassador change has to be
   * caught here too — not only by what the list happens to show.
   */
  const pairingValid = Boolean(report) && reportOptions.includes(report);

  // Every field on this form is marked required, so the guard checks all of
  // them rather than the name alone -- a half-filled record would otherwise
  // save silently and read as complete in the table.
  const callsComplete = weekly.every(
    (c) => c.callNo && c.callType && c.day && c.durationMin !== "",
  );
  const complete =
    Boolean(name) &&
    pairingValid &&
    Boolean(product) &&
    Boolean(start) &&
    Boolean(end) &&
    callsComplete;

  function save() {
    if (!complete) return;
    // Re-checked at the moment of saving: `complete` is derived, and this is
    // the last point before the pair leaves the form for the server.
    if (!hhMembersFor(name).includes(report)) {
      onError(`${report} does not report to ${name}`);
      return;
    }
    onError(null);
    run(async () => {
      const res = await upsertAmbassador({
        name,
        reportingMember: report,
        products: [product],
        batchNo: null,
        startDate: start || null,
        endDate: end || null,
        calls: weekly
          .filter((c) => c.callType && c.day)
          .map((c) => ({
            callNo: c.callNo,
            callType: c.callType,
            day: c.day,
            durationMin: Number(c.durationMin || 0),
          })),
      });
      if (res.ok) reset();
      else onError(res.error);
    });
  }

  /**
   * Delete, with ten seconds to take it back.
   *
   * REPLACES a blocking confirm(). A modal question before every delete asks
   * people to be certain in advance and still leaves them stuck when they were
   * wrong; an Undo lets the common case be fast and the mistake be cheap. The
   * same ten-second window All Participants already uses, so the gesture means
   * one thing across the module.
   */
  function confirmDelete(a: Ambassador) {
    onError(null);
    run(async () => {
      const r = await removeAmbassador(a.id);
      if (!r.ok) {
        onError(r.error);
        return;
      }
      // Nothing came back only if the row was already gone — no Undo to offer.
      if (r.deleted) setUndo({ item: r.deleted, name: a.name, left: UNDO_SECONDS });
    });
  }

  /**
   * The countdown, one second at a time, ending in the toast dismissing itself.
   *
   * Re-armed on every tick rather than run from one interval: the effect owns a
   * single timeout it clears on cleanup, so a manual Undo or a second delete
   * cannot leave an older timer counting against the new toast.
   */
  React.useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => {
      setUndo((u) => (!u || u.left <= 1 ? null : { ...u, left: u.left - 1 }));
    }, 1000);
    return () => clearTimeout(t);
  }, [undo]);

  function undoDelete() {
    const snapshot = undo;
    if (!snapshot) return;
    // Dismiss FIRST, so the countdown cannot fire a second restore underneath
    // the one now in flight.
    setUndo(null);
    onError(null);
    run(async () => {
      const r = await restoreAmbassador(snapshot.item);
      if (!r.ok) onError(r.error);
    });
  }

  return (
    <section
      className="rounded-[22px] bg-surface-card p-5"
      style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
      aria-label="Ambassadors"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[15px] font-extrabold text-ink-strong">
          Ambassadors <span className="text-ink-subtle">— {rows.length}</span>
        </h2>
        <div className="flex items-center gap-2">
          <span className="max-md:hidden" title="Press A to add">
            <Kbd>A</Kbd>
          </span>
          <button
            type="button"
            onClick={() => setOpen(!open)}
            className="wg-btn inline-flex items-center gap-1.5 rounded-pill px-3.5 py-1.5 text-[13px] font-bold text-white"
            style={{ background: `linear-gradient(135deg, ${ACCENT}, ${ACCENT_DEEP})` }}
          >
            <Plus size={14} strokeWidth={2.8} /> Add
          </button>
        </div>
      </div>

      {open && (
        <div className="mb-3 rounded-xl p-3" style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}>
          {/* ONE horizontal row: Ambassador, Report, Product Name, Start, End.
              Batch No. is gone -- it was only ever asked for on PS/BSS and the
              brief no longer carries it. The column stays nullable, so existing
              rows keep whatever they already had. */}
          <div className="flex flex-wrap items-end gap-2">
            {/* One field, the whole name. The five ambassadors are a fixed
                list, so the name is chosen, never typed. */}
            <label className="min-w-[190px] flex-1">
              <span className={labelCls}>
                Ambassador Name <span style={{ color: RED }}>*</span>
              </span>
              <select
                className={inputCls}
                value={name}
                autoFocus
                aria-label="Ambassador Name"
                onChange={(e) => {
                  setName(e.target.value);
                  // Drop the report: it belongs to the PREVIOUS ambassador's
                  // list and is not on the new one, so leaving it set would
                  // file a member under someone who does not manage them.
                  setReport("");
                }}
              >
                <option value="">Select ambassador</option>
                {/* From HH_MANAGERS, which IS the reporting structure's key
                    list — so whatever is picked here always resolves to a
                    member list, and the two can never drift apart. */}
                {HH_MANAGERS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>

            <label className="min-w-[190px] flex-1">
              <span className={labelCls}>
                Report <span style={{ color: RED }}>*</span>
              </span>
              <select
                className={inputCls}
                value={report}
                aria-label="Report"
                // Nothing to choose from until an ambassador names the list.
                disabled={!name || reportOptions.length === 0}
                onChange={(e) => setReport(e.target.value)}
              >
                <option value="">{reportPlaceholder}</option>
                {reportOptions.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>

            {/* Single-select now, not the toggle pills: the brief fixes this at
                one product per record, and four options in a dropdown reads the
                same everywhere else on this form. */}
            <label className="min-w-[190px] flex-1">
              <span className={labelCls}>
                Product Name <span style={{ color: RED }}>*</span>
              </span>
              <select
                className={inputCls}
                value={product}
                aria-label="Product Name"
                onChange={(e) => setProduct(e.target.value)}
              >
                <option value="">Select product</option>
                {ALLOCATION_CATEGORIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.short}
                  </option>
                ))}
              </select>
            </label>

            <label className="w-[165px]">
              <span className={labelCls}>
                Start Date <span style={{ color: RED }}>*</span>
              </span>
              <DateField
                className={inputCls}
                value={start}
                onChange={(e) => setStart(e.target.value)}
                aria-label="Start Date"
              />
            </label>
            <label className="w-[165px]">
              <span className={labelCls}>
                End Date <span style={{ color: RED }}>*</span>
              </span>
              <DateField
                className={inputCls}
                value={end}
                onChange={(e) => setEnd(e.target.value)}
                aria-label="End Date"
              />
            </label>
          </div>

          <div className="mt-3 flex flex-col gap-2">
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
                <div className="grid grid-cols-[1fr_1fr_1fr_1fr_auto] items-end gap-3 p-4 max-lg:grid-cols-2 max-md:grid-cols-1">
                <label className="block">
                  <span className={labelCls}>
                    Call No <span style={{ color: RED }}>*</span>
                  </span>
                  <select
                    className={inputCls}
                    value={c.callNo}
                    aria-label={`Weekly Call ${i + 1} Call No`}
                    onChange={(e) => {
                      const next = [...weekly];
                      next[i] = { ...next[i]!, callNo: e.target.value };
                      setWeekly(next);
                    }}
                  >
                    <option value="">Select call no</option>
                    {HH_PARTICIPANT_CALLS.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className={labelCls}>
                    Call Type <span style={{ color: RED }}>*</span>
                  </span>
                  <select
                    className={inputCls}
                    value={c.callType}
                    aria-label={`Weekly Call ${i + 1} Type`}
                    onChange={(e) => {
                      const next = [...weekly];
                      next[i] = { ...next[i]!, callType: e.target.value };
                      setWeekly(next);
                    }}
                  >
                    <option value="">Select type</option>
                    {HH_CALL_TYPES.map((t) => (
                      <option key={t.code} value={t.code}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className={labelCls}>
                    Day <span style={{ color: RED }}>*</span>
                  </span>
                  <select
                    className={inputCls}
                    value={c.day}
                    aria-label={`Weekly Call ${i + 1} Day`}
                    onChange={(e) => {
                      const next = [...weekly];
                      next[i] = { ...next[i]!, day: e.target.value };
                      setWeekly(next);
                    }}
                  >
                    <option value="">Select day</option>
                    {HH_DAYS.map((d) => (
                      <option key={d.code} value={d.code}>
                        {d.full}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className={labelCls}>
                    Duration in mins <span style={{ color: RED }}>*</span>
                  </span>
                  {/* "mins" sits INSIDE the box as a suffix, so the unit reads as
                      part of the value rather than as another column. pr-12
                      keeps the typed number clear of it; the span is
                      pointer-events-none so clicking it still focuses the
                      input. */}
                  <span className="relative block">
                    <input
                      type="number"
                      min="0"
                      placeholder="Enter duration"
                      className={`${inputCls} pr-12 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none`}
                      value={c.durationMin}
                      aria-label={`Weekly Call ${i + 1} Duration in mins`}
                      onChange={(e) => {
                        const next = [...weekly];
                        next[i] = { ...next[i]!, durationMin: e.target.value };
                        setWeekly(next);
                      }}
                    />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[12.5px] text-ink-subtle">
                      mins
                    </span>
                  </span>
                </label>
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
              onClick={reset}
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
              onClick={save}
              disabled={pending || !complete}
              className="wg-btn rounded-xl px-8 py-2.5 text-[13.5px] font-bold text-white disabled:opacity-50"
              style={{ background: `linear-gradient(135deg, ${ACCENT}, ${ACCENT_DEEP})` }}
            >
              Save
            </button>
          </div>
        </div>
      )}

      {rows.length === 0 ? (
        <p
          className="rounded-xl px-3 py-8 text-center text-[13.5px] text-ink-subtle"
          style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
        >
          <Users size={22} className="mx-auto mb-2 text-ink-subtle" />
          No ambassadors yet.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl" style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}>
          <table className="w-full border-collapse text-[13.5px]">
            <thead>
              <tr
                className="text-left text-[10px] font-bold uppercase tracking-[0.06em] text-ink-subtle"
                style={{ background: "color-mix(in srgb, var(--color-ink-strong) 3%, transparent)" }}
              >
                <th className="px-4 py-2.5">Name</th>
                <th className="px-4 py-2.5">Product</th>
                <th className="w-[110px] px-4 py-2.5">Batch No.</th>
                <th className="w-[140px] px-4 py-2.5">Start Date</th>
                <th className="w-[140px] px-4 py-2.5">End Date</th>
                <th className="px-4 py-2.5">Weekly Calls</th>
                <th className="w-[96px] px-4 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => {
                const mine = calls.filter((c) => c.entryId === a.id);
                return (
                  <tr
                    key={a.id}
                    className="border-t border-hairline transition-colors hover:bg-black/[0.02]"
                    style={a.onHold ? { opacity: 0.55 } : undefined}
                  >
                    <td className="px-4 py-3 font-semibold text-ink-strong">
                      {a.name}
                      {a.onHold && (
                        <span
                          className="ml-2 rounded-pill px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.08em]"
                          style={{
                            background: "color-mix(in srgb, var(--color-ink-strong) 7%, transparent)",
                            color: "var(--color-ink-soft)",
                          }}
                        >
                          On Hold
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {a.products.length === 0
                        ? "—"
                        : a.products
                            .map((c) => ALLOCATION_CATEGORIES.find((x) => x.code === c)?.short ?? c)
                            .join(", ")}
                    </td>
                    <td className="px-4 py-3 tabular-nums">{a.batchNo || "—"}</td>
                    <td className="px-4 py-3 tabular-nums">{a.startDate ? formatDMonY(a.startDate) : "—"}</td>
                    <td className="px-4 py-3 tabular-nums">{a.endDate ? formatDMonY(a.endDate) : "—"}</td>
                    <td className="px-4 py-3">
                      {mine.length === 0 ? (
                        <span className="text-ink-subtle">{"—"}</span>
                      ) : (
                        <span className="flex flex-wrap gap-1.5">
                          {mine.map((c) => (
                            <span
                              key={c.id}
                              className="rounded-pill px-2.5 py-1 text-[11.5px] font-semibold text-ink-soft"
                              style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline-strong)" }}
                            >
                              {hhCallTypeLabel(c.callType)} · {hhDayLabel(c.day)} · {c.durationMin}m
                            </span>
                          ))}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={a.onHold ? `Resume ${a.name}` : `Hold ${a.name}`}
                          title={a.onHold ? "Resume" : "Put on hold"}
                          onClick={() =>
                            run(async () => {
                              const r = await setAmbassadorHold(a.id, !a.onHold);
                              if (!r.ok) onError(r.error);
                            })
                          }
                          className="rounded-lg p-1.5 text-ink-subtle transition-colors hover:bg-black/5 hover:text-ink-strong"
                        >
                          {a.onHold ? <PlayCircle size={15} /> : <PauseCircle size={15} />}
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove ${a.name}`}
                          onClick={() => confirmDelete(a)}
                          className="rounded-lg p-1.5 text-ink-subtle transition-colors hover:bg-black/5 hover:text-ink-strong"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {undo && <UndoToast name={undo.name} left={undo.left} onUndo={undoDelete} />}
    </section>
  );
}

/**
 * The Undo offer, counting down. Deliberately the SAME toast All Participants
 * shows — a second undo that looked different would read as a different kind
 * of thing.
 */
function UndoToast({ name, left, onUndo }: { name: string; left: number; onUndo: () => void }) {
  return createPortal(
    <div
      role="status"
      aria-live="polite"
      className="wg-rise fixed bottom-6 left-1/2 z-[95] w-[min(420px,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-[16px] bg-surface-card"
      style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline), 0 18px 40px -18px rgba(15,23,42,0.45)" }}
    >
      <div className="flex items-center gap-3 px-4 py-3">
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink-strong">
          {name} deleted
        </span>
        <span
          aria-hidden
          className="shrink-0 rounded-pill px-2 py-0.5 text-[11.5px] font-bold tabular-nums"
          style={{
            background: "color-mix(in srgb, var(--color-ink-strong) 6%, transparent)",
            color: "var(--color-ink-soft)",
          }}
        >
          {left}s
        </span>
        <button
          type="button"
          onClick={onUndo}
          className="wg-btn inline-flex shrink-0 items-center gap-1.5 rounded-pill px-3 py-1.5 text-[12.5px] font-extrabold text-white"
          style={{ background: `linear-gradient(135deg, ${ACCENT}, ${ACCENT_DEEP})` }}
        >
          <Undo2 size={13} strokeWidth={2.8} /> Undo
          {/* Spoken once, rather than on every tick: aria-live would otherwise
              read the seconds out loud ten times over. */}
          <span className="sr-only">{` — available for ${left} more seconds`}</span>
        </button>
      </div>
      <div
        aria-hidden
        className="h-1 w-full"
        style={{ background: "color-mix(in srgb, var(--color-ink-strong) 8%, transparent)" }}
      >
        <div
          className="h-full transition-[width] duration-1000 ease-linear"
          style={{ width: `${(left / UNDO_SECONDS) * 100}%`, background: ACCENT }}
        />
      </div>
    </div>,
    document.body,
  );
}
