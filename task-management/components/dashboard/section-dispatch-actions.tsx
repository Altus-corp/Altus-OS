"use client";

import * as React from "react";
import { MessageCircle, Mail, Download, Loader2, X, Check } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { fireToast } from "@/lib/toast";
import { emailScorecard, getScorecardSummary } from "@/app/(app)/dashboard/scorecard-actions";

/**
 * SECTION-LEVEL DISPATCH — the WhatsApp and Email buttons that sit in every
 * dashboard section header, and the employee picker behind them.
 *
 * BUILT ON THE EXISTING STACK, NOT BESIDE IT. `emailScorecard`, the
 * `/dashboard/scorecard-pdf/[employeeId]` route and the summary action are
 * already written (scorecard-actions.ts, scorecard-pdf.ts, scorecard-email.ts);
 * this component is the multi-employee, per-section shell around them. A second
 * PDF renderer and a second mail route would be two implementations of the same
 * thing to keep in step forever — the exact problem the duplicate delegation
 * scorecard and the duplicated KPI bucket rules already caused on this page.
 *
 * WHY THE TWO FLOWS ARE SHAPED DIFFERENTLY — carried over from the per-employee
 * menu, because it is a property of the platforms, not of that component:
 *
 *   Email is fully automated. One click renders the PDF server-side and sends
 *   it through Resend, attachment and all; nothing leaves the browser.
 *
 *   WhatsApp cannot be. No URL scheme attaches a file to a WhatsApp message —
 *   `?text=` carries text and nothing else. So the flow downloads the PDF and
 *   opens WhatsApp with the message pre-filled, and the sender attaches the
 *   file themselves. This says so on screen rather than implying the document
 *   travels with the link, because a person who believes it did will send an
 *   empty message and never know.
 */

/** One row in the picker. Every section can produce this from what it already
 *  renders — a name, an id, and the number that section is about. */
export interface DispatchTarget {
  employeeId: string;
  employeeName: string;
  /** The section's own metric for this person: overdue count, sent-back count,
   *  completed count. Shown so the reader can tell who is worth sending to. */
  count?: number;
  /** What `count` means here, e.g. "overdue". Singular; pluralised on render. */
  countLabel?: string;
}

/* SQUARE, ICON-ONLY. Seven section headers each carrying two labelled buttons
   spent ~180px a header on two words repeated seven times down the page. The
   colour pair carries the identity — emerald for the manual WhatsApp hand-off,
   blue for the automated mail — and the tooltip carries the rest.

   The TOOLTIP IS THE LABEL NOW, so it says what the button DOES rather than
   naming the app: "Export PDF & Send WhatsApp" is the honest description of a
   flow that downloads a file and opens a compose window, where a bare
   "WhatsApp" implies the message just sends. `aria-label` carries the same
   text, so nothing is lost for a screen reader by dropping the visible word. */
const ICON_BTN =
  "inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border p-0 text-sm shadow-xs transition-colors";
const WHATSAPP_BTN = `${ICON_BTN} border-emerald-200/80 bg-emerald-50 text-emerald-700 hover:bg-emerald-100`;
const EMAIL_BTN = `${ICON_BTN} border-blue-200/80 bg-blue-50 text-blue-700 hover:bg-blue-100`;
/* The modal keeps its LABELLED row buttons — inside a dialog the space exists,
   and a bare glyph on a list row would be the one place the reader genuinely
   cannot infer what it does from context. */
const WHATSAPP_ROW_BTN =
  "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-200/80 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-100";

export function SectionDispatchActions({
  sectionLabel,
  targets,
  countLabel = "open",
  avatarById = {},
}: {
  /** Names the report in the modal header and the toast, e.g. "Overdue Tasks". */
  sectionLabel: string;
  /** The people currently in this section, in the order it shows them.
   *  ALREADY FILTERED by the caller — "select all" then means "everyone I can
   *  actually see", which is what a reader looking at a filtered table expects
   *  it to mean. */
  targets: DispatchTarget[];
  countLabel?: string;
  avatarById?: Record<string, string | null>;
}) {
  const [mode, setMode] = React.useState<"whatsapp" | "email" | null>(null);

  if (targets.length === 0) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setMode("whatsapp")}
        className={WHATSAPP_BTN}
        title="Export PDF & Send WhatsApp"
        aria-label={`Export the ${sectionLabel} PDF and send by WhatsApp`}
      >
        <MessageCircle className="size-4" strokeWidth={2.4} aria-hidden />
      </button>
      <button
        type="button"
        onClick={() => setMode("email")}
        className={EMAIL_BTN}
        title="Send Email Report"
        aria-label={`Email the ${sectionLabel} report`}
      >
        <Mail className="size-4" strokeWidth={2.4} aria-hidden />
      </button>

      {mode && (
        <EmployeeActionModal
          mode={mode}
          sectionLabel={sectionLabel}
          targets={targets}
          countLabel={countLabel}
          avatarById={avatarById}
          onClose={() => setMode(null)}
        />
      )}
    </>
  );
}

function EmployeeActionModal({
  mode,
  sectionLabel,
  targets,
  countLabel,
  avatarById,
  onClose,
}: {
  mode: "whatsapp" | "email";
  sectionLabel: string;
  targets: DispatchTarget[];
  countLabel: string;
  avatarById: Record<string, string | null>;
  onClose: () => void;
}) {
  const [picked, setPicked] = React.useState<ReadonlySet<string>>(new Set());
  const [sending, setSending] = React.useState(false);
  const [done, setDone] = React.useState<ReadonlySet<string>>(new Set());

  // Esc closes, and the page behind must not scroll while the panel is up —
  // the same contract every other overlay on this dashboard honours.
  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !sending) {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose, sending]);

  const allPicked = picked.size === targets.length && targets.length > 0;
  const toggleAll = () =>
    setPicked(allPicked ? new Set() : new Set(targets.map((t) => t.employeeId)));
  const toggle = (id: string) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const chosen = targets.filter((t) => picked.has(t.employeeId));

  /** EMAIL — server-side, one dispatch per person, sequential.
   *
   *  Sequential rather than `Promise.all`: each call renders a PDF on the
   *  server, and firing twenty of those at once is a self-inflicted load spike
   *  on the same box serving the dashboard. A per-person report is not urgent
   *  enough to be worth that. */
  async function sendEmails() {
    setSending(true);
    const sent: string[] = [];
    const failed: string[] = [];
    for (const t of chosen) {
      const res = await emailScorecard(t.employeeId);
      if (res.ok) {
        sent.push(res.employeeName);
        setDone((cur) => new Set(cur).add(t.employeeId));
      } else {
        failed.push(`${t.employeeName} (${res.error})`);
      }
    }
    setSending(false);
    fireToast({
      message:
        failed.length === 0
          ? `${sectionLabel} summary emailed to ${
              sent.length === 1 ? sent[0] : `${sent.length} people`
            } successfully.`
          : `Emailed ${sent.length} of ${chosen.length}. Failed: ${failed.join(", ")}.`,
    });
    if (failed.length === 0) onClose();
  }

  /** WHATSAPP — one person at a time, and deliberately so.
   *
   *  The flow is: download that person's PDF, then open WhatsApp with the text
   *  pre-filled so the sender can attach it. Both of those are popup-class
   *  actions, and a browser will block the second and third of a burst — so a
   *  "send to all" button here would silently deliver one message and drop the
   *  rest. One row, one click, is the honest shape. */
  async function whatsappOne(t: DispatchTarget) {
    const res = await getScorecardSummary(t.employeeId);
    if (!res.ok) {
      fireToast({ message: `Could not build ${t.employeeName}'s summary: ${res.error}` });
      return;
    }
    // PDF first, WhatsApp second. Reversing these hands the sender a compose
    // window with nothing to attach yet.
    const a = document.createElement("a");
    a.href = `/dashboard/scorecard-pdf/${t.employeeId}`;
    a.download = "";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.open(`https://wa.me/?text=${encodeURIComponent(res.whatsappText)}`, "_blank", "noopener");
    setDone((cur) => new Set(cur).add(t.employeeId));
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Dispatch ${sectionLabel} summary`}
    >
      <button
        type="button"
        aria-label="Close"
        onClick={() => !sending && onClose()}
        className="absolute inset-0 h-full w-full cursor-default bg-black/40 backdrop-blur-xs"
      />
      <div className="relative flex max-h-[80vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex shrink-0 items-start gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-bold text-slate-900">
              Dispatch {sectionLabel} Summary
            </h2>
            <p className="mt-0.5 text-[12px] font-medium text-slate-500">
              {mode === "email"
                ? "Sends each person their own PDF report by email."
                : "Downloads each person's PDF, then opens WhatsApp for you to attach it."}
            </p>
          </div>
          <button
            type="button"
            onClick={() => !sending && onClose()}
            aria-label="Close"
            className="grid size-8 shrink-0 place-items-center rounded-md border border-slate-200 text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-900"
          >
            <X size={15} strokeWidth={2.6} />
          </button>
        </div>

        {/* Select-all targets the list as the section currently has it — see the
            note on `targets`. */}
        <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-5 py-2">
          <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={allPicked}
              onChange={toggleAll}
              className="size-3.5 accent-slate-900"
            />
            Select all ({targets.length})
          </label>
          <span className="text-[12px] font-semibold tabular-nums text-slate-500">
            {picked.size} selected
          </span>
        </div>

        <ul className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {targets.map((t) => {
            const isPicked = picked.has(t.employeeId);
            const isDone = done.has(t.employeeId);
            return (
              <li key={t.employeeId}>
                <div
                  className={`flex items-center gap-3 rounded-lg px-3 py-2 transition-colors ${
                    isPicked ? "bg-slate-50" : "hover:bg-slate-50"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={isPicked}
                    onChange={() => toggle(t.employeeId)}
                    aria-label={`Select ${t.employeeName}`}
                    className="size-3.5 shrink-0 accent-slate-900"
                  />
                  <Avatar
                    name={t.employeeName}
                    avatarUrl={avatarById[t.employeeId] ?? null}
                    size={28}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-bold text-slate-900">
                      {t.employeeName}
                    </span>
                    {t.count != null && (
                      <span className="block text-[11.5px] font-semibold tabular-nums text-slate-500">
                        {t.count} {t.countLabel ?? countLabel}
                      </span>
                    )}
                  </span>
                  {isDone && (
                    <span
                      className="inline-flex items-center gap-1 text-[11.5px] font-bold text-emerald-600"
                      title="Sent"
                    >
                      <Check size={13} strokeWidth={3} /> Sent
                    </span>
                  )}
                  {mode === "whatsapp" && (
                    <button
                      type="button"
                      onClick={() => void whatsappOne(t)}
                      className={WHATSAPP_ROW_BTN}
                      title={`Download ${t.employeeName}'s PDF and open WhatsApp`}
                    >
                      <Download className="size-3.5" strokeWidth={2.4} aria-hidden />
                      Send
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>

        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-200 px-5 py-3">
          <p className="text-[11.5px] font-medium text-slate-500">
            {mode === "whatsapp"
              ? "WhatsApp cannot receive a file through a link — attach the downloaded PDF in the app."
              : "Each person receives only their own report."}
          </p>
          {mode === "email" && (
            <button
              type="button"
              disabled={chosen.length === 0 || sending}
              onClick={() => void sendEmails()}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {sending ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" aria-hidden /> Sending…
                </>
              ) : (
                <>
                  <Mail className="size-3.5" strokeWidth={2.4} aria-hidden />
                  Send Email{chosen.length > 1 ? ` (${chosen.length})` : ""}
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
