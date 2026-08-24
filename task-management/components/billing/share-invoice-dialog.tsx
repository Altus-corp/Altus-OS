"use client";

import { useState, useTransition } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useRouter } from "next/navigation";
import { Download, Mail, MessageCircle, X } from "lucide-react";
import { fireToast } from "@/lib/toast";
import { shareInvoice } from "@/app/(app)/billing/actions";

/**
 * The export/share sheet for one invoice: **Send by Email**, **Send via
 * WhatsApp**, **Download PDF** — the three actions the spec asks for on both
 * the PI and TI series, in one place so the dashboard row menu and the invoice
 * detail page share exactly one implementation.
 *
 * The target field is pre-filled from the customer master but stays editable:
 * finance routinely sends a copy to a client's accounts desk rather than the
 * relationship contact, and forcing a master edit for a one-off send would
 * corrupt the master.
 */

export interface ShareTarget {
  id: string;
  invoiceNo: string;
  customerName: string;
  docType: "proforma" | "tax";
  defaultEmail?: string | null;
  defaultPhone?: string | null;
}

export function ShareInvoiceDialog({
  invoice,
  onClose,
}: {
  invoice: ShareTarget;
  onClose: () => void;
}) {
  const router = useRouter();
  const [channel, setChannel] = useState<"email" | "whatsapp">("email");
  const [target, setTarget] = useState("");
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();

  const docLabel = invoice.docType === "tax" ? "Tax Invoice" : "Proforma Invoice";
  const placeholder =
    channel === "email"
      ? (invoice.defaultEmail ?? "accounts@customer.com")
      : (invoice.defaultPhone ?? "9876543210");

  function send() {
    start(async () => {
      const res = await shareInvoice({
        invoiceId: invoice.id,
        channel,
        target: target.trim() || null,
        message: message.trim() || null,
      });
      if (!res.ok) {
        fireToast({ type: "error", message: res.error });
        return;
      }
      fireToast({
        type: "success",
        message: `${docLabel} ${invoice.invoiceNo} sent by ${channel === "email" ? "email" : "WhatsApp"}.`,
      });
      router.refresh();
      onClose();
    });
  }

  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[min(520px,92vw)] -translate-x-1/2 -translate-y-1/2 rounded-[22px] bg-surface-card p-6 shadow-2xl focus:outline-none">
          <div className="mb-4 flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="text-[17px] font-extrabold tracking-tight text-ink-strong">
                Share {docLabel} {invoice.invoiceNo}
              </Dialog.Title>
              <Dialog.Description className="mt-0.5 text-[13px] text-ink-muted">
                Sending to {invoice.customerName}. The PDF is attached automatically.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close"
                className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-muted transition hover:bg-black/5"
              >
                <X size={16} />
              </button>
            </Dialog.Close>
          </div>

          <div className="mb-4 grid grid-cols-2 gap-2">
            {(
              [
                { key: "email", label: "Email", Icon: Mail },
                { key: "whatsapp", label: "WhatsApp", Icon: MessageCircle },
              ] as const
            ).map(({ key, label, Icon }) => {
              const active = channel === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setChannel(key)}
                  className="inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-[13.5px] font-bold transition"
                  style={
                    active
                      ? { background: "#7E22CE", color: "#fff" }
                      : { boxShadow: "inset 0 0 0 1px var(--color-hairline)", color: "var(--color-ink-muted)" }
                  }
                >
                  <Icon size={15} strokeWidth={2.5} />
                  {label}
                </button>
              );
            })}
          </div>

          <label className="block text-[12px] font-bold uppercase tracking-wide text-ink-subtle">
            {channel === "email" ? "Send to email" : "Send to WhatsApp number"}
          </label>
          <input
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder={placeholder}
            className="mt-1.5 w-full rounded-xl border border-hairline bg-surface-page px-3 py-2.5 text-[14px] text-ink-strong outline-none focus:border-[#9333EA]"
          />
          <p className="mt-1 text-[11.5px] text-ink-subtle">
            Leave blank to use the {channel === "email" ? "email address" : "number"} on the customer master.
          </p>

          {channel === "email" && (
            <>
              <label className="mt-4 block text-[12px] font-bold uppercase tracking-wide text-ink-subtle">
                Note (optional)
              </label>
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows={3}
                placeholder="Anything you want to say above the invoice summary."
                className="mt-1.5 w-full resize-none rounded-xl border border-hairline bg-surface-page px-3 py-2.5 text-[14px] text-ink-strong outline-none focus:border-[#9333EA]"
              />
            </>
          )}

          {channel === "whatsapp" && (
            <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2.5 text-[12px] leading-snug text-amber-800">
              WhatsApp Business only allows pre-approved templates for outbound messages, so this
              sends the approved invoice-notification template with the number, amount and date.
              The PDF itself goes by email.
            </p>
          )}

          <div className="mt-5 flex items-center justify-between gap-3">
            <a
              href={`/billing/${invoice.id}/pdf?download=1`}
              className="inline-flex items-center gap-1.5 rounded-pill px-3.5 py-2 text-[13px] font-bold text-ink-strong transition hover:bg-black/5"
              style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
            >
              <Download size={14} strokeWidth={2.6} />
              Download PDF
            </a>
            <div className="flex items-center gap-2">
              <Dialog.Close asChild>
                <button type="button" className="rounded-pill px-3.5 py-2 text-[13px] font-bold text-ink-muted transition hover:bg-black/5">
                  Cancel
                </button>
              </Dialog.Close>
              <button
                type="button"
                onClick={send}
                disabled={pending}
                className="rounded-pill bg-[#7E22CE] px-4 py-2 text-[13px] font-bold text-white transition hover:bg-[#581C87] disabled:opacity-50"
              >
                {pending ? "Sending…" : `Send ${channel === "email" ? "email" : "message"}`}
              </button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
