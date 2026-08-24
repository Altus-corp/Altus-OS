"use client";

import * as React from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Mail, MessageCircle, Download, Loader2, X, ExternalLink } from "lucide-react";
import { fireToast } from "@/lib/toast";
import {
  getScorecardSummary,
  emailScorecard,
} from "@/app/(app)/dashboard/scorecard-actions";

/**
 * WhatsApp + Email actions for ONE employee's open-work report.
 *
 * THE TWO FLOWS ARE SHAPED DIFFERENTLY ON PURPOSE:
 *
 *   Email is automated — one click renders the PDF server-side and dispatches
 *   it via Resend, attachment and all. Nothing leaves the browser.
 *
 *   WhatsApp cannot be. No URL scheme can attach a file to a WhatsApp message,
 *   so the modal downloads the PDF and opens WhatsApp with the summary text
 *   pre-filled; the sender attaches the file in the app. The modal says so
 *   plainly rather than implying the attachment travels with the link.
 *
 * The link is `wa.me` WITHOUT a phone number, because the schema stores none
 * for employees — WhatsApp asks the sender to pick the contact. If a phone
 * column is ever added, the only change here is appending it to the URL.
 */

type Summary = Awaited<ReturnType<typeof getScorecardSummary>>;

export function ScorecardActions({
  employeeId,
  employeeName,
  compact = false,
}: {
  employeeId: string;
  employeeName: string;
  /** Icon-only, for dense table rows. */
  compact?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const [summary, setSummary] = React.useState<Summary | null>(null);
  const [sending, setSending] = React.useState(false);

  const load = React.useCallback(() => {
    setSummary(null);
    void getScorecardSummary(employeeId).then(setSummary);
  }, [employeeId]);

  const onEmail = React.useCallback(async () => {
    setSending(true);
    const res = await emailScorecard(employeeId);
    setSending(false);
    fireToast({
      message: res.ok
        ? `Report emailed to ${res.employeeName} (${res.to}).`
        : `Could not email ${employeeName}: ${res.error}`,
    });
  }, [employeeId, employeeName]);

  const btn = compact
    ? "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
    : "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-[12.5px] font-bold text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900";

  return (
    <>
      <span className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            load();
          }}
          title={`WhatsApp ${employeeName}'s open-work report`}
          aria-label={`WhatsApp ${employeeName}'s open-work report`}
          className={btn}
        >
          <MessageCircle size={compact ? 14 : 13} strokeWidth={2.4} />
          {!compact && "WhatsApp"}
        </button>
        <button
          type="button"
          onClick={onEmail}
          disabled={sending}
          title={`Email ${employeeName}'s open-work report`}
          aria-label={`Email ${employeeName}'s open-work report`}
          className={`${btn} disabled:cursor-not-allowed disabled:opacity-50`}
        >
          {sending ? (
            <Loader2 size={compact ? 14 : 13} className="animate-spin" strokeWidth={2.4} />
          ) : (
            <Mail size={compact ? 14 : 13} strokeWidth={2.4} />
          )}
          {!compact && (sending ? "Sending…" : "Email")}
        </button>
      </span>

      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[70] bg-slate-900/40 backdrop-blur-[2px]" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-[71] w-[420px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Dialog.Title className="text-[15px] font-black text-slate-900">
                  Send to {employeeName}
                </Dialog.Title>
                <Dialog.Description className="mt-0.5 text-[12.5px] font-semibold text-slate-500">
                  {summary?.ok
                    ? [summary.department, summary.employeeEmail].filter(Boolean).join(" · ") ||
                      "Open-work report"
                    : "Open-work report"}
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <button
                  type="button"
                  aria-label="Close"
                  className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-900"
                >
                  <X size={15} strokeWidth={2.6} />
                </button>
              </Dialog.Close>
            </div>

            {summary === null && (
              <div className="flex items-center justify-center gap-2 py-8 text-slate-500">
                <Loader2 size={15} className="animate-spin" strokeWidth={2.4} />
                <span className="text-[12.5px] font-semibold">Building the summary…</span>
              </div>
            )}

            {summary && !summary.ok && (
              <p className="py-6 text-center text-[12.5px] font-semibold text-slate-500">
                {summary.error}
              </p>
            )}

            {summary?.ok && (
              <>
                <div className="mt-4 grid grid-cols-4 gap-2 rounded-xl bg-slate-50 p-3">
                  {([
                    ["Pending", summary.pendingCount, false],
                    ["Overdue", summary.overdueCount, true],
                    ["Today", summary.dueTodayCount, false],
                    ["Critical", summary.criticalCount, true],
                  ] as const).map(([label, value, red]) => (
                    <div key={label}>
                      <p
                        className="text-[17px] font-black tabular-nums leading-none"
                        style={{ color: red && value > 0 ? "var(--color-altus-red)" : "#0f172a" }}
                      >
                        {value}
                      </p>
                      <p className="mt-1 text-[9.5px] font-bold uppercase tracking-wider text-slate-500">
                        {label}
                      </p>
                    </div>
                  ))}
                </div>

                {/* Ordered as the sender must actually do it: get the file
                    first, then open WhatsApp and attach it. Reversing these
                    means opening WhatsApp with nothing to attach. */}
                <ol className="mt-4 flex flex-col gap-2">
                  <li>
                    <a
                      href={`/dashboard/scorecard-pdf/${employeeId}`}
                      download
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2.5 text-[12.5px] font-bold text-slate-700 transition-colors hover:bg-slate-50"
                    >
                      <Download size={14} strokeWidth={2.4} />
                      1 · Download the PDF report
                    </a>
                  </li>
                  <li>
                    <a
                      href={`https://wa.me/?text=${encodeURIComponent(summary.whatsappText)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg bg-[#25D366] px-3 py-2.5 text-[12.5px] font-bold text-white transition-opacity hover:opacity-90"
                    >
                      <MessageCircle size={14} strokeWidth={2.6} />
                      2 · Open WhatsApp with the summary
                      <ExternalLink size={12} strokeWidth={2.6} className="ml-auto opacity-80" />
                    </a>
                  </li>
                </ol>

                <p className="mt-3 text-[11px] font-semibold leading-snug text-slate-500">
                  WhatsApp cannot receive a file through a link, so attach the downloaded
                  PDF in the chat. The summary text is filled in for you.
                </p>
              </>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
