"use client";

import * as React from "react";
import { Plus, Trash2, ChevronDown, User, GraduationCap, StickyNote, X, Mic, Square } from "lucide-react";
import {
  ALLOCATION_CATEGORIES,
  INTERN_PRODUCTS,
  HH_CALL_TYPES,
  HH_PARTICIPANT_CALLS,
  HH_DAYS,
  HH_BATCHED_SECTIONS,
  HH_PERSON_KINDS,
  HH_ALL_PERSON_NAMES,
  hhReportingKind,
  hhNamesFor,
} from "@/db/enums";
import { DateField } from "@/components/ui/date-field";

/**
 * The Hand-holding Add form — "Add Employee / Intern".
 *
 * One form, opened from one place: the "+ Add" beside the tabs, each section
 * card's Add, and the "A" shortcut all raise the same dialog, so there is a
 * single layout to learn and a single one to maintain.
 *
 * The kind is chosen FIRST, on a two-button toggle, and the name field then
 * offers that roster alone. The older layout put an Employee field and an Intern
 * field side by side with an OR between them, which asked the reader to resolve
 * an ambiguity the form itself should have settled.
 */

const ACCENT = "var(--color-altus-red)";
const ACCENT_DEEP = "var(--color-altus-red-deep)";
const RED = "var(--color-altus-red)";

const inputCls =
  "w-full rounded-xl border border-hairline-strong bg-surface-card px-3 py-2.5 text-[14px] text-ink-strong outline-none transition placeholder:text-ink-subtle focus:border-transparent focus:ring-2 focus:ring-[#E10600]/40";

const labelCls = "mb-1.5 block text-[12.5px] font-bold text-ink-strong";

export interface EntryDraft {
  /** employee | intern — chosen on the toggle, not inherited from the page. */
  kind: string;
  name: string;
  /** Null when the form offers no Product field — see showProduct. */
  section: string | null;
  /** The weekday this row sits on (mon..sun). Null when not asked for. */
  day: string | null;
  batchNo: string | null;
  startDate: string | null;
  endDate: string | null;
  /** Free text from "Add Key Note". Null when none was written. */
  keyNote: string | null;
  calls: { callNo: string; callType: string; day: string; durationMin: number }[];
}

interface CallDraft {
  callNo: string;
  callType: string;
  day: string;
  durationMin: string;
}

const blankCall = (): CallDraft => ({ callNo: "", callType: "", day: "", durationMin: "" });

/**
 * The slice of the Web Speech API this needs. TypeScript's DOM lib does not
 * declare it, and the browsers that ship it are split between the standard name
 * and the webkit- prefix, so the shape is spelled out here rather than cast away.
 */
interface SpeechResultLike {
  isFinal: boolean;
  0: { transcript: string };
}
interface SpeechEventLike {
  resultIndex: number;
  results: { length: number; [i: number]: SpeechResultLike };
}
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: SpeechEventLike) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

/** Whichever name this browser publishes it under, or null if neither. */
function speechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * DICTATE — speak the key note instead of typing it.
 *
 * Recognition runs in the BROWSER (Web Speech API): no audio is uploaded by
 * this app and nothing is stored but the text it produces, which lands in the
 * same textarea as typing would. The note is still saved by Save, exactly as
 * before — dictation is another way to fill the field, not another way to file.
 *
 * Only FINAL results are appended. Interim ones are shown live beside the
 * button and never written, because they rewrite themselves as the sentence
 * lands and would otherwise leave half-heard words in the saved note.
 *
 * The button hides itself where the API is absent (Firefox, older Safari), so
 * nothing on screen promises a feature the browser cannot honour. Support is
 * read AFTER mount: the server has no window, and checking during render would
 * make the markup disagree with the client.
 */
/** Exported so the DropDown Master Add dialog dictates the same way. */
export function DictateNote({ onText }: { onText: (chunk: string) => void }) {
  // useSyncExternalStore, not an effect: the server has no window, so the
  // server snapshot is false and the client snapshot is the real answer. React
  // reconciles the two itself, without a setState-in-effect cascade.
  const supported = React.useSyncExternalStore(
    () => () => {},
    () => speechRecognitionCtor() !== null,
    () => false,
  );
  const [listening, setListening] = React.useState(false);
  const [heard, setHeard] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const recRef = React.useRef<SpeechRecognitionLike | null>(null);

  // `onText` is re-created every render by the parent; a ref keeps the handler
  // current without tearing down and rebuilding the recogniser each time.
  const onTextRef = React.useRef(onText);
  React.useEffect(() => {
    onTextRef.current = onText;
  }, [onText]);

  React.useEffect(() => {
    // Whatever happens, stop listening when the note panel closes — a live
    // microphone must never outlive the field it was opened for.
    return () => recRef.current?.abort();
  }, []);

  function stop() {
    recRef.current?.stop();
    setListening(false);
    setHeard("");
  }

  function start() {
    const Ctor = speechRecognitionCtor();
    if (!Ctor) return;
    setError(null);
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = navigator.language || "en-US";
    rec.onresult = (e) => {
      let settled = "";
      let pending = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (!r) continue;
        if (r.isFinal) settled += r[0].transcript;
        else pending += r[0].transcript;
      }
      setHeard(pending.trim());
      const text = settled.trim();
      if (text) onTextRef.current(text);
    };
    rec.onerror = (e) => {
      setError(
        e.error === "not-allowed" || e.error === "service-not-allowed"
          ? "Microphone access was blocked — allow it in the browser and try again"
          : e.error === "no-speech"
            ? "Nothing was heard — try again"
            : "Dictation stopped unexpectedly",
      );
      setListening(false);
      setHeard("");
    };
    // Chrome ends the session on its own after a stretch of silence, so this is
    // the one place `listening` is cleared — both stops route through it.
    rec.onend = () => {
      setListening(false);
      setHeard("");
    };
    recRef.current = rec;
    rec.start();
    setListening(true);
  }

  if (!supported) return null;

  return (
    <div className="flex items-center justify-end gap-2 px-3 pb-2.5">
      {(heard || error) && (
        <span
          className="min-w-0 flex-1 truncate text-right text-[12px] font-semibold"
          style={{ color: error ? RED : "var(--color-ink-subtle)" }}
          role={error ? "alert" : "status"}
        >
          {error ?? heard}
        </span>
      )}
      <button
        type="button"
        onClick={() => (listening ? stop() : start())}
        aria-pressed={listening}
        aria-label={listening ? "Stop dictating the voice note" : "Dictate voice note"}
        title={
          listening
            ? "Stop dictating"
            : "Dictate voice note — speak and the words land in the note"
        }
        className="inline-flex shrink-0 items-center gap-1.5 rounded-pill px-3 py-1.5 text-[12.5px] font-bold transition-colors"
        style={
          listening
            ? { background: ACCENT, color: "white" }
            : { color: ACCENT, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${ACCENT} 40%, transparent)` }
        }
      >
        {listening ? <Square size={12} strokeWidth={3} /> : <Mic size={13} strokeWidth={2.6} />}
        {listening ? "Stop" : "Dictate voice note"}
      </button>
    </div>
  );
}

/** Label + required marker, above a control. */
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
      <ChevronDown
        size={15}
        className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-subtle"
      />
    </span>
  );
}

export function EntryForm({
  personKind,
  defaultSection,
  batchOptions,
  pending,
  onSave,
  onCancel,
  personNoun,
  showKindToggle = true,
  freeTextName = false,
  showProduct = true,
  showWeeklyCalls = true,
}: {
  /** employee | intern — the selected person, which limits the product list. */
  personKind: string;
  /** Which product the form opens on. */
  defaultSection: string;
  /** Batch numbers already in use, offered as suggestions. */
  batchOptions: string[];
  /**
   * What to call the person in the two name labels. Defaults to the chosen kind
   * ("Employee First Name" / "Intern First Name"), which is right on Hand-holding
   * where the tabs are the subject. All Participants passes "Participant": that
   * list spans both rosters, so naming one of them there would be wrong half the
   * time. The ROSTER the dropdown offers is unaffected -- still whichever tab is
   * selected.
   */
  personNoun?: string;
  /**
   * The Employee / Intern toggle. On by default — Hand-holding opens this form
   * from one roster's tab, so the kind is the first thing to establish.
   *
   * ALL PARTICIPANTS turns it OFF: that list already spans both rosters, so the
   * question has no meaning there. With the toggle gone the name field offers
   * BOTH rosters as one list rather than silently narrowing to employees, and
   * the kind is read back off whichever name is chosen — dropping the control
   * must not drop the ability to add an intern.
   */
  showKindToggle?: boolean;
  /**
   * Type the first name instead of picking it from a roster.
   *
   * All Participants adds a CLIENT, and a client is not on either roster — a
   * dropdown there could only ever offer the wrong list, or none at all. The
   * Hand-holding form keeps the picker, where the roster IS the point.
   */
  freeTextName?: boolean;
  /**
   * The Product Name picker. On by default — Hand-holding files a row under a
   * product, and the section cards are built from it.
   *
   * All Participants turns it OFF and asks for the DAY in its place. The row is
   * then saved with NO section rather than with a product nobody chose: an
   * unset Product shows as blank in the table and can be set there, whereas a
   * silently-defaulted one reads as deliberate and nobody goes back to fix it.
   */
  showProduct?: boolean;
  /**
   * The Weekly Calls block. On by default — a Hand-holding entry exists to
   * carry its calls, so the first one is asked for as the row is created.
   *
   * All Participants turns it OFF: a client row is filed on its own, and the
   * weekly-call columns are edited on the row afterwards. With the block gone
   * the entry saves with no calls, and nothing about it is left half-filled.
   */
  showWeeklyCalls?: boolean;
  pending: boolean;
  onSave: (draft: EntryDraft) => void;
  onCancel: () => void;
}) {
  // Opens on whichever roster raised the form, so the common case is one click
  // shorter, and switching clears the name — a name from the other list would
  // no longer be selectable.
  const [kind, setKind] = React.useState(personKind === "intern" ? "intern" : "employee");
  // The roster entry that was picked -- this is what the SELECT shows, so its
  // value always matches one of its options.
  const [picked, setPicked] = React.useState("");
  // Choosing a roster name SPLITS it across the two fields: "Shreya Randhe"
  // becomes Shreya + Randhe. Most roster entries are a single word, so Last Name
  // is left empty and typed -- the master data holds first names, and inventing
  // a surname would be worse than asking for one.
  const [first, setFirst] = React.useState("");
  const [last, setLast] = React.useState("");

  function pickName(v: string) {
    setPicked(v);
    const parts = v.trim().split(/\s+/).filter(Boolean);
    setFirst(parts[0] ?? "");
    // Everything after the first word, so a three-part name keeps its tail
    // rather than losing the middle.
    setLast(parts.slice(1).join(" "));
  }
  const [product, setProduct] = React.useState(defaultSection);
  /** PS and BSS carry a batch; the other products have none — see batched. */
  const [batchNo, setBatchNo] = React.useState("");
  // Only asked for when Product is not — the two share a slot in the grid.
  const [day, setDay] = React.useState("");
  const [start, setStart] = React.useState("");
  const [end, setEnd] = React.useState("");
  // Collapsed by default: the note is optional, and a permanently-open textarea
  // would push Weekly Calls down the dialog for every entry that has no note.
  const [noteOpen, setNoteOpen] = React.useState(false);
  const [keyNote, setKeyNote] = React.useState("");
  // ONE to begin with. The second is a click away, and every call after the
  // first carries its own bin — so an entry with a single weekly call does not
  // open with a second block it has to leave empty or delete.
  const [weekly, setWeekly] = React.useState<CallDraft[]>([blankCall()]);

  /**
   * Both kinds see all four products. Interns get their own ORDER — Retainer,
   * Eco System, PS, BSS — rather than the employee one.
   */
  const productOptions = (kind === "intern" ? INTERN_PRODUCTS : ALLOCATION_CATEGORIES).map((c) => ({
    code: c.code,
    label: c.short,
  }));

  /**
   * The names on offer: the chosen kind's roster while the toggle is shown, and
   * both rosters as one list once it is not — see showKindToggle.
   */
  const rosterNames = showKindToggle ? hhNamesFor(kind) : HH_ALL_PERSON_NAMES;

  /**
   * The FIRST NAME picker shows first names — the field says so.
   *
   * The VALUE stays the full roster name, because choosing one still fills the
   * Last Name box beside it (see pickName). Only what is displayed changes.
   *
   * Two people can share a first name — the interns have two Shreyas — so a
   * shared one keeps its last initial. Showing "Shreya" twice would make the
   * list unusable, and dropping one of them would lose a person.
   */
  const firstNameCounts = rosterNames.reduce<Record<string, number>>((acc, n) => {
    const first = n.trim().split(/\s+/)[0] ?? n;
    acc[first] = (acc[first] ?? 0) + 1;
    return acc;
  }, {});

  /**
   * The LAST NAME picker, offering the roster's surnames.
   *
   * Same value as the first-name picker — the whole roster name — so choosing
   * from either fills both boxes and the two can never disagree. A roster entry
   * with no surname (Hardik) is offered as an em dash rather than a blank row,
   * which would look like a broken option.
   */
  /**
   * Batch is asked for ONLY on PS and BSS. The server discards it elsewhere
   * (HH_BATCHED_SECTIONS), so a box on Retainer would collect a value that is
   * silently thrown away.
   */
  const batched = showProduct && HH_BATCHED_SECTIONS.includes(product);

  /** 77–100, plus any batch already in use that falls outside that range. */
  const batchChoices = [
    ...new Set([...Array.from({ length: 24 }, (_, i) => String(77 + i)), ...batchOptions]),
  ].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));

  const lastNameOptions = rosterNames.map((n) => {
    const rest = n.trim().split(/\s+/).slice(1).join(" ");
    return { code: n, label: rest || "—" };
  });

  const nameOptions = rosterNames.map((n) => {
    const parts = n.trim().split(/\s+/);
    const first = parts[0] ?? n;
    const lastInitial = parts[1]?.[0];
    return {
      code: n,
      label: (firstNameCounts[first] ?? 0) > 1 && lastInitial ? `${first} ${lastInitial}.` : first,
    };
  });

  // An absent block cannot be incomplete — without this, Save stays disabled
  // forever on a form that never showed the fields it is waiting for.
  const callsComplete =
    !showWeeklyCalls || weekly.every((c) => c.callNo && c.callType && c.day && c.durationMin !== "");
  const complete =
    Boolean(first) &&
    Boolean(last.trim()) &&
    Boolean(showProduct ? product : day) &&
    (!batched || Boolean(batchNo)) &&
    Boolean(start) &&
    Boolean(end) &&
    callsComplete;

  function patchCall(i: number, patch: Partial<CallDraft>) {
    setWeekly((w) => w.map((c, k) => (k === i ? { ...c, ...patch } : c)));
  }

  // Moving off PS/BSS drops the batch rather than keeping a hidden value that
  // would be discarded on save anyway.
  React.useEffect(() => {
    if (!batched && batchNo) setBatchNo("");
  }, [batched, batchNo]);

  function submit() {
    if (!complete) return;
    // ONE rule for the saved kind. With the toggle on screen it is whatever the
    // person chose. Without it, the name decides: a name the rosters carry is
    // filed as that roster's kind, and anything else — a typed client — keeps
    // the form's default. `pa_people` dedupes on name AND kind, so this is what
    // stops a client landing on top of a same-named employee's roster row.
    const fullName = `${first} ${last.trim()}`.trim();
    const savedKind = showKindToggle ? kind : (hhReportingKind(fullName) ?? kind);
    onSave({
      kind: savedKind,
      // Recombined on the way out: `pa_entries.name` is unchanged, so the
      // table, the queries and every existing row keep working as they are.
      name: fullName,
      // No Product field means no product was chosen — say so, rather than
      // sending the default the dialog happened to open on.
      section: showProduct ? product : null,
      day: showProduct ? null : day || null,
      // PS and BSS only; null everywhere else, matching the server's own rule.
      batchNo: batched ? batchNo || null : null,
      startDate: start || null,
      endDate: end || null,
      keyNote: keyNote.trim() || null,
      calls: !showWeeklyCalls
        ? []
        : weekly.map((c) => ({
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
      {/* Kind first, on two separate buttons — the name field below then offers
          that roster alone, so there is no "either/or" left for the reader.
          Absent on All Participants, where the list spans both rosters. */}
      {showKindToggle && (
      <div
        className="mb-5 inline-flex rounded-xl p-1"
        role="tablist"
        aria-label="Person kind"
        style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
      >
        {HH_PERSON_KINDS.map((k) => {
          const on = kind === k.code;
          const Icon = k.code === "intern" ? GraduationCap : User;
          return (
            <button
              key={k.code}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => {
                if (on) return;
                setKind(k.code);
                // The other roster's names are not on this list, so a carried
                // name would sit behind a field that no longer offers it.
                setPicked("");
                setFirst("");
                setLast("");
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
      )}

      <div className="grid grid-cols-3 gap-x-5 gap-y-4 max-md:grid-cols-1">
        {/* Typed for a client, picked from the roster for an employee/intern. */}
        <Field label={`${personNoun ?? (kind === "intern" ? "Intern" : "Employee")} First Name`} required>
          {freeTextName ? (
            <input
              className={inputCls}
              value={first}
              placeholder="Enter first name"
              aria-label={`${personNoun ?? "Person"} First Name`}
              onChange={(e) => {
                setFirst(e.target.value);
                // Nothing is "picked" any more, and leaving a stale selection
                // behind would let the two fields disagree about who this is.
                setPicked("");
              }}
            />
          ) : (
            <Select
              value={picked}
              onChange={pickName}
              ariaLabel={`${personNoun ?? (kind === "intern" ? "Intern" : "Employee")} First Name`}
              placeholder={
                !showKindToggle
                  ? `Select ${(personNoun ?? "person").toLowerCase()}`
                  : kind === "intern"
                    ? "Select intern"
                    : "Select employee"
              }
              options={nameOptions}
            />
          )}
        </Field>

        <Field label={`${personNoun ? `${personNoun} ` : ""}Last Name`} required>
          {freeTextName ? (
            <input
              className={inputCls}
              value={last}
              placeholder="Enter last name"
              aria-label={`${personNoun ? `${personNoun} ` : ""}Last Name`}
              onChange={(e) => setLast(e.target.value)}
            />
          ) : (
            <Select
              value={picked}
              onChange={pickName}
              ariaLabel={`${personNoun ? `${personNoun} ` : ""}Last Name`}
              placeholder="Select last name"
              options={lastNameOptions}
            />
          )}
        </Field>

        {showProduct ? (
          <>
            <Field label="Product Name" required>
              <Select
                value={product}
                onChange={setProduct}
                ariaLabel="Product Name"
                placeholder="Select product"
                options={productOptions}
              />
            </Field>
            {/* Batch appears the moment PS or BSS is chosen, and goes when it
                is not — the other two products have no batches. */}
            {batched && (
              <Field label="Batch No." required>
                <Select
                  value={batchNo}
                  onChange={setBatchNo}
                  ariaLabel="Batch No."
                  placeholder="Select batch"
                  options={batchChoices.map((b) => ({ code: b, label: b }))}
                />
              </Field>
            )}
          </>
        ) : (
          <Field label="Day" required>
            <Select
              value={day}
              onChange={setDay}
              ariaLabel="Day"
              placeholder="Select day"
              options={HH_DAYS.map((d) => ({ code: d.code, label: d.full }))}
            />
          </Field>
        )}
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

      {/* ADD KEY NOTE — between the dates and Weekly Calls, as a link that
          opens the field rather than a card that is always there. Optional, so
          it costs no vertical space until someone wants it. */}
      <div className="mt-4">
        {noteOpen ? (
          <div className="overflow-hidden rounded-xl" style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}>
            <div
              className="flex items-center justify-between gap-2 px-4 py-2.5"
              style={{ background: "color-mix(in srgb, var(--color-ink-strong) 3%, transparent)" }}
            >
              <span className="text-[13px] font-extrabold text-ink-strong">Key Note</span>
              <button
                type="button"
                aria-label="Remove key note"
                onClick={() => {
                  setNoteOpen(false);
                  // Cleared as well as closed — a hidden note would save
                  // something the form is no longer showing.
                  setKeyNote("");
                }}
                className="rounded-lg p-1.5 text-ink-subtle transition-colors hover:bg-black/5 hover:text-ink-strong"
              >
                <X size={14} strokeWidth={2.4} />
              </button>
            </div>
            <div className="p-4">
              {/* The textarea and Dictate share ONE box: the border lives on
                  this wrapper and the textarea is borderless inside it, so the
                  button reads as part of the field rather than as a control
                  sitting under it. focus-within moves the focus ring to the
                  wrapper, which is what the reader now sees as the input. */}
              <div className="rounded-xl border border-hairline-strong bg-surface-card transition focus-within:border-transparent focus-within:ring-2 focus-within:ring-[#E10600]/40">
                <textarea
                  autoFocus
                  rows={3}
                  value={keyNote}
                  onChange={(e) => setKeyNote(e.target.value)}
                  placeholder="Anything worth remembering about this participant"
                  aria-label="Key Note"
                  className="w-full resize-y bg-transparent px-3 pb-1 pt-2.5 text-[14px] text-ink-strong outline-none placeholder:text-ink-subtle"
                />
                <DictateNote
                  onText={(chunk) =>
                    // Appended, never replaced: dictation adds to whatever is
                    // already in the field, whether typed or spoken before it.
                    setKeyNote((prev) => (prev.trim() ? `${prev.replace(/\s+$/, "")} ${chunk}` : chunk))
                  }
                />
              </div>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setNoteOpen(true)}
            className="inline-flex items-center gap-1.5 text-[13.5px] font-bold transition-colors hover:opacity-80"
            style={{ color: ACCENT }}
          >
            <StickyNote size={15} strokeWidth={2.4} /> Add Key Note
          </button>
        )}
      </div>

      {/* Weekly Call 1 to begin with, more on demand. Absent on All Participants. */}
      {showWeeklyCalls && (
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
                  ariaLabel={`Weekly Call ${i + 1} Type`}
                  placeholder="Select type"
                  options={HH_CALL_TYPES}
                />
              </Field>
              <Field label="Day" required>
                <Select
                  value={c.day}
                  onChange={(v) => patchCall(i, { day: v })}
                  ariaLabel={`Weekly Call ${i + 1} Day`}
                  placeholder="Select day"
                  // `full` (Monday), not `label` (Mon): the master data carries both
                  // and this dialog has the width for the spelled-out day.
                  options={HH_DAYS.map((d) => ({ code: d.code, label: d.full }))}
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
                    aria-label={`Weekly Call ${i + 1} Duration`}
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
      )}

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
