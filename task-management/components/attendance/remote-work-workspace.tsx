"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, Clock, Loader2, MapPin, X } from "lucide-react";
import { fireToast } from "@/lib/toast";
import { REMOTE_WORK_MODE_LABELS, type RemoteWorkMode, type RemoteWorkStatus } from "@/db/enums";
import type { RemoteWorkPageData } from "@/app/(app)/attendance/remote-work/actions";
import {
  decideRemoteWorkRequest,
  submitRemoteWorkRequest,
} from "@/app/(app)/attendance/remote-work/actions";
import type { RemoteWorkRow } from "@/lib/attendance/remote-work";

const MODES: RemoteWorkMode[] = ["wfh", "client_site", "field"];

/** Requested → Pending → Approved / Rejected, rendered as one chip. */
const STATUS_CHIP: Record<RemoteWorkStatus, { bg: string; fg: string; label: string }> = {
  pending: { bg: "#FEF3C7", fg: "#92400E", label: "Pending" },
  approved: { bg: "#DCFCE7", fg: "#166534", label: "Approved" },
  rejected: { bg: "#FEE2E2", fg: "#991B1B", label: "Rejected" },
};

function StatusChip({ status }: { status: RemoteWorkStatus }) {
  const c = STATUS_CHIP[status];
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-bold"
      style={{ background: c.bg, color: c.fg }}
    >
      {status === "pending" && <Clock size={11} strokeWidth={2.6} />}
      {c.label}
    </span>
  );
}

export function RemoteWorkWorkspace({ data }: { data: RemoteWorkPageData }) {
  return (
    <div className="mt-5 flex flex-col gap-6">
      {data.canApprove && data.pending.length > 0 && <ApprovalQueue rows={data.pending} />}
      <RequestForm clientLocations={data.clientLocations} />
      <MyRequests rows={data.mine} />
    </div>
  );
}

function Card({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <section
      className="bg-surface-card rounded-[20px] p-5"
      style={{ boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
    >
      <div className="mb-4">
        <h2 className="text-ink-strong text-[16px] font-bold">{title}</h2>
        {subtitle && <p className="text-ink-muted mt-0.5 text-[13px]">{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}

function RequestForm({ clientLocations }: { clientLocations: RemoteWorkPageData["clientLocations"] }) {
  const router = useRouter();
  const [workDate, setWorkDate] = React.useState("");
  const [workMode, setWorkMode] = React.useState<RemoteWorkMode>("wfh");
  const [clientLocationId, setClientLocationId] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  // Client Side needs a site; the server enforces this too (0205 CHECK), but
  // saying so before the round-trip is kinder than a rejection.
  const needsClient = workMode === "client_site";
  const noSites = needsClient && clientLocations.length === 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await submitRemoteWorkRequest({
        workDate,
        workMode,
        clientLocationId: needsClient ? clientLocationId || null : null,
        reason: reason || null,
      });
      if (!res.ok) {
        fireToast({ message: res.error, type: "error" });
        return;
      }
      fireToast({ message: "Request sent — Rutvisha or Manan will review it." });
      setReason("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Request a day away from the office" subtitle="Approved before it counts — applying is not approval.">
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div className="grid grid-cols-3 gap-3 max-[760px]:grid-cols-1">
          <label className="flex flex-col gap-1.5">
            <span className="text-ink-muted text-[12.5px] font-bold">Date</span>
            <input
              type="date"
              required
              value={workDate}
              onChange={(e) => setWorkDate(e.target.value)}
              className="rounded-lg border border-hairline-strong bg-white px-3 py-2.5 text-[13.5px]"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-ink-muted text-[12.5px] font-bold">Type</span>
            <select
              value={workMode}
              onChange={(e) => setWorkMode(e.target.value as RemoteWorkMode)}
              className="rounded-lg border border-hairline-strong bg-white px-3 py-2.5 text-[13.5px]"
            >
              {MODES.map((m) => (
                <option key={m} value={m}>
                  {REMOTE_WORK_MODE_LABELS[m]}
                </option>
              ))}
            </select>
          </label>

          {needsClient && (
            <label className="flex flex-col gap-1.5">
              <span className="text-ink-muted text-[12.5px] font-bold">Client site</span>
              <select
                required
                value={clientLocationId}
                onChange={(e) => setClientLocationId(e.target.value)}
                disabled={noSites}
                className="rounded-lg border border-hairline-strong bg-white px-3 py-2.5 text-[13.5px] disabled:opacity-50"
              >
                <option value="">Pick a site…</option>
                {clientLocations.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {noSites && (
          <p className="text-[12.5px] font-semibold" style={{ color: "var(--color-altus-red)" }}>
            No client sites saved yet — ask Manan, Rutvisha or Ruchita to add one in Admin · Client
            Locations.
          </p>
        )}

        <label className="flex flex-col gap-1.5">
          <span className="text-ink-muted text-[12.5px] font-bold">Reason (optional)</span>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={1000}
            className="rounded-lg border border-hairline-strong bg-white px-3 py-2.5 text-[13.5px]"
          />
        </label>

        <div>
          <button
            type="submit"
            disabled={busy || noSites}
            className="inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-[13.5px] font-bold text-white disabled:opacity-50"
            style={{ background: "var(--color-altus-red)" }}
          >
            {busy && <Loader2 size={14} className="animate-spin" />}
            Send request
          </button>
        </div>
      </form>
    </Card>
  );
}

function ApprovalQueue({ rows }: { rows: RemoteWorkRow[] }) {
  return (
    <Card title={`Pending approval (${rows.length})`} subtitle="Only you and Manan/Rutvisha see this.">
      <ul className="flex flex-col gap-2">
        {rows.map((r) => (
          <QueueRow key={r.id} row={r} />
        ))}
      </ul>
    </Card>
  );
}

function QueueRow({ row }: { row: RemoteWorkRow }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<null | "approved" | "rejected">(null);

  async function decide(decision: "approved" | "rejected") {
    setBusy(decision);
    try {
      const res = await decideRemoteWorkRequest({ requestId: row.id, decision });
      if (!res.ok) {
        // Includes "already approved" when two approvers open the queue at once
        // — the second is told what happened rather than overwriting the first.
        fireToast({ message: res.error, type: "error" });
        return;
      }
      fireToast({ message: `${row.employeeName}'s request ${decision}.` });
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <li
      className="flex flex-wrap items-center gap-3 rounded-xl px-4 py-3"
      style={{ background: "var(--color-surface-soft)" }}
    >
      <span className="text-ink-strong min-w-0 flex-1 text-[13.5px] font-semibold">
        {row.employeeName}
        <span className="text-ink-muted font-normal">
          {" · "}
          {REMOTE_WORK_MODE_LABELS[row.workMode]}
          {row.clientName ? ` · ${row.clientName}` : ""}
          {" · "}
          {row.workDate}
        </span>
        {row.reason && <span className="text-ink-subtle block text-[12.5px] font-normal">{row.reason}</span>}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => decide("approved")}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#16a34a] px-3 py-2 text-[12.5px] font-bold text-white disabled:opacity-50"
        >
          {busy === "approved" ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} strokeWidth={3} />}
          Approve
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => decide("rejected")}
          className="text-ink-muted hover:text-ink-strong inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-[12.5px] font-bold disabled:opacity-50"
        >
          {busy === "rejected" ? <Loader2 size={13} className="animate-spin" /> : <X size={13} strokeWidth={3} />}
          Reject
        </button>
      </span>
    </li>
  );
}

function MyRequests({ rows }: { rows: RemoteWorkRow[] }) {
  if (rows.length === 0) {
    return (
      <Card title="Your requests">
        <p className="text-ink-subtle text-[13.5px]">Nothing requested yet.</p>
      </Card>
    );
  }
  return (
    <Card title="Your requests">
      <ul className="flex flex-col gap-2">
        {rows.map((r) => (
          <li
            key={r.id}
            className="flex flex-wrap items-center gap-3 rounded-xl px-4 py-3"
            style={{ background: "var(--color-surface-soft)" }}
          >
            <span className="text-ink-strong min-w-0 flex-1 text-[13.5px] font-semibold tabular-nums">
              {r.workDate}
              <span className="text-ink-muted font-normal">
                {" · "}
                {REMOTE_WORK_MODE_LABELS[r.workMode]}
              </span>
              {r.clientName && (
                <span className="text-ink-muted inline-flex items-center gap-1 font-normal">
                  {" · "}
                  <MapPin size={12} /> {r.clientName}
                </span>
              )}
              {r.decisionNote && (
                <span className="text-ink-subtle block text-[12.5px] font-normal">{r.decisionNote}</span>
              )}
            </span>
            {r.decidedByName && (
              <span className="text-ink-subtle text-[12px]">by {r.decidedByName}</span>
            )}
            <StatusChip status={r.status} />
          </li>
        ))}
      </ul>
    </Card>
  );
}
