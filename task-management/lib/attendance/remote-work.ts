import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { clientLocations, employees, remoteWorkRequests } from "@/db/schema";
import { REMOTE_WORK_MODE_LABELS, type RemoteWorkMode, type RemoteWorkStatus } from "@/db/enums";
import { canApproveRemoteWork } from "@/lib/auth/attendance-permissions";

/**
 * REMOTE WORK — the middle step between asking to work away from the office and
 * that day counting as attendance.
 *
 * `attendance_logs.work_mode` has existed since migration 0127, but nothing ever
 * gated it: a punch could name itself `wfh` and grade exactly as if it had been
 * agreed. Applying and being granted were the same act. This module is the
 * approval that was missing, and the ONE place the "is this allowed?" question
 * is answered.
 *
 * ── DEFENCE IN DEPTH, ON PURPOSE ───────────────────────────────────────────
 * `assertRemoteWorkApproved` is not the only guard. Migration 0205 installs a
 * trigger on `attendance_logs` that refuses the same insert. That is deliberate
 * duplication: the table has four writers today, and a check that lives only in
 * the two which currently set a remote mode would be correct now and silently
 * incomplete the moment a fifth appears — which is precisely how the ungated
 * hole in 0127 lasted this long. This module exists to produce a READABLE
 * refusal; the trigger exists to make the rule true regardless.
 */

/** An approved request, reduced to what a punch needs to know. */
export interface ApprovedRemoteWork {
  id: string;
  workMode: RemoteWorkMode;
  /** Non-null exactly when `workMode === "client_site"` (0205 CHECK). */
  clientLocationId: string | null;
}

/**
 * The approved remote-work request covering this employee on this date, if any.
 *
 * `workDate` is a plain 'YYYY-MM-DD' local date string, matching
 * `attendance_logs.log_date` — NOT a timestamp. Attendance in this app is keyed
 * to the local day throughout, and comparing an instant here would put a late
 * evening punch on the wrong side of midnight in the wrong timezone.
 */
export async function approvedRemoteWorkFor(
  employeeId: string,
  workDate: string,
): Promise<ApprovedRemoteWork | null> {
  const [row] = await db
    .select({
      id: remoteWorkRequests.id,
      workMode: remoteWorkRequests.workMode,
      clientLocationId: remoteWorkRequests.clientLocationId,
    })
    .from(remoteWorkRequests)
    .where(
      and(
        eq(remoteWorkRequests.employeeId, employeeId),
        eq(remoteWorkRequests.workDate, workDate),
        eq(remoteWorkRequests.status, "approved"),
      ),
    )
    .limit(1);
  return row ?? null;
}

export type RemoteWorkGate =
  | { ok: true; clientLocationId: string | null }
  | { ok: false; error: string };

/**
 * May this employee punch in this work mode, on this date?
 *
 * Call BEFORE writing the punch. Returns a verdict rather than throwing so each
 * caller can answer in its own idiom — the web action returns a form error, the
 * mobile route a 403 — and so the message can name what is wrong rather than
 * surfacing a Postgres constraint name from the trigger.
 *
 * `office` and `other` are not gated: `office` is the default and needs no
 * permission, and `other` predates all of this. Note the trigger takes the same
 * view, so the two cannot disagree about which modes are free.
 */
export async function assertRemoteWorkApproved(
  employeeId: string,
  workDate: string,
  workMode: string | null | undefined,
): Promise<RemoteWorkGate> {
  if (!workMode || workMode === "office" || workMode === "other") {
    return { ok: true, clientLocationId: null };
  }

  const approved = await approvedRemoteWorkFor(employeeId, workDate);
  if (!approved) {
    return {
      ok: false,
      error: `No approved ${label(workMode)} request for ${workDate}. Ask Rutvisha or Manan to approve it first.`,
    };
  }
  if (approved.workMode !== workMode) {
    // An approval is for a SPECIFIC mode. Approving a client visit is not
    // approving a day at home, and silently accepting the mismatch would make
    // the approval mean "away from the office, somehow".
    return {
      ok: false,
      error: `Your approval for ${workDate} is for ${label(approved.workMode)}, not ${label(workMode)}.`,
    };
  }
  return { ok: true, clientLocationId: approved.clientLocationId };
}

function label(mode: string): string {
  return REMOTE_WORK_MODE_LABELS[mode as RemoteWorkMode] ?? mode;
}

/**
 * Raise a request. Idempotent per (employee, date) — re-requesting the same day
 * REPLACES the pending row rather than failing on the unique index, because a
 * person changing their mind about tomorrow is ordinary.
 *
 * A request that has already been DECIDED is never silently overwritten: that
 * would let someone quietly re-open a rejection by asking again.
 */
export async function requestRemoteWork(input: {
  employeeId: string;
  workDate: string;
  workMode: RemoteWorkMode;
  clientLocationId?: string | null;
  reason?: string | null;
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  if (input.workMode === "client_site" && !input.clientLocationId) {
    return { ok: false, error: "Pick the client site you'll be working from." };
  }

  const existing = await db
    .select({ id: remoteWorkRequests.id, status: remoteWorkRequests.status })
    .from(remoteWorkRequests)
    .where(
      and(
        eq(remoteWorkRequests.employeeId, input.employeeId),
        eq(remoteWorkRequests.workDate, input.workDate),
      ),
    )
    .limit(1);

  const prior = existing[0];
  if (prior && prior.status !== "pending") {
    return {
      ok: false,
      error:
        prior.status === "approved"
          ? `You already have an approved request for ${input.workDate}.`
          : `Your request for ${input.workDate} was rejected — ask Rutvisha or Manan directly.`,
    };
  }

  const values = {
    employeeId: input.employeeId,
    workDate: input.workDate,
    workMode: input.workMode,
    clientLocationId: input.workMode === "client_site" ? (input.clientLocationId ?? null) : null,
    reason: input.reason?.trim() || null,
    status: "pending" as RemoteWorkStatus,
    updatedAt: new Date(),
  };

  try {
    if (prior) {
      await db.update(remoteWorkRequests).set(values).where(eq(remoteWorkRequests.id, prior.id));
      return { ok: true, id: prior.id };
    }
    const [row] = await db
      .insert(remoteWorkRequests)
      .values(values)
      .returning({ id: remoteWorkRequests.id });
    if (!row) return { ok: false, error: "Could not save the request." };
    return { ok: true, id: row.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not save the request." };
  }
}

/**
 * Approve or reject. Only Rutvisha or Manan — checked HERE, not merely in the
 * page that renders the buttons, because hiding a control is presentation and
 * this is authorization.
 */
export async function decideRemoteWork(input: {
  requestId: string;
  decidedBy: { id: string; email: string };
  decision: Exclude<RemoteWorkStatus, "pending">;
  note?: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!canApproveRemoteWork(input.decidedBy.email)) {
    return { ok: false, error: "Only Rutvisha or Manan can decide a remote-work request." };
  }

  const [prior] = await db
    .select({ status: remoteWorkRequests.status })
    .from(remoteWorkRequests)
    .where(eq(remoteWorkRequests.id, input.requestId))
    .limit(1);
  if (!prior) return { ok: false, error: "That request no longer exists." };
  if (prior.status !== "pending") {
    // Not an error worth hiding: two approvers opening the queue at once is
    // normal, and the second should be told what happened rather than silently
    // overwriting the first one's decision.
    return { ok: false, error: `This request was already ${prior.status}.` };
  }

  try {
    await db
      .update(remoteWorkRequests)
      .set({
        status: input.decision,
        decidedById: input.decidedBy.id,
        decidedAt: new Date(),
        decisionNote: input.note?.trim() || null,
        updatedAt: new Date(),
      })
      .where(and(eq(remoteWorkRequests.id, input.requestId), eq(remoteWorkRequests.status, "pending")));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not record the decision." };
  }
}

/** One row of the review queue. */
export interface RemoteWorkRow {
  id: string;
  employeeId: string;
  employeeName: string;
  workDate: string;
  workMode: RemoteWorkMode;
  status: RemoteWorkStatus;
  reason: string | null;
  clientName: string | null;
  decidedByName: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
}

/** Pending requests, oldest date first — the queue Rutvisha and Manan work through. */
export async function listPendingRemoteWork(): Promise<RemoteWorkRow[]> {
  return listRemoteWork({ status: "pending" });
}

/** One employee's own history, newest first. */
export async function listMyRemoteWork(employeeId: string): Promise<RemoteWorkRow[]> {
  return listRemoteWork({ employeeId });
}

async function listRemoteWork(filter: {
  status?: RemoteWorkStatus;
  employeeId?: string;
}): Promise<RemoteWorkRow[]> {
  const where = [
    filter.status ? eq(remoteWorkRequests.status, filter.status) : undefined,
    filter.employeeId ? eq(remoteWorkRequests.employeeId, filter.employeeId) : undefined,
  ].filter(Boolean);

  const rows = await db
    .select({
      id: remoteWorkRequests.id,
      employeeId: remoteWorkRequests.employeeId,
      employeeName: employees.name,
      workDate: remoteWorkRequests.workDate,
      workMode: remoteWorkRequests.workMode,
      status: remoteWorkRequests.status,
      reason: remoteWorkRequests.reason,
      clientName: clientLocations.name,
      decidedAt: remoteWorkRequests.decidedAt,
      decisionNote: remoteWorkRequests.decisionNote,
      decidedById: remoteWorkRequests.decidedById,
    })
    .from(remoteWorkRequests)
    .innerJoin(employees, eq(remoteWorkRequests.employeeId, employees.id))
    .leftJoin(clientLocations, eq(remoteWorkRequests.clientLocationId, clientLocations.id))
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(remoteWorkRequests.workDate));

  // The decider's name needs a SECOND join to `employees`, which drizzle needs
  // aliased. Resolved in a small follow-up query instead: the queue is a handful
  // of rows, and an alias here buys nothing but noise.
  const deciderIds = [...new Set(rows.map((r) => r.decidedById).filter((v): v is string => !!v))];
  const names = new Map<string, string>();
  if (deciderIds.length) {
    for (const e of await db
      .select({ id: employees.id, name: employees.name })
      .from(employees)) {
      names.set(e.id, e.name);
    }
  }

  return rows.map((r) => ({
    id: r.id,
    employeeId: r.employeeId,
    employeeName: r.employeeName,
    workDate: r.workDate,
    workMode: r.workMode,
    status: r.status,
    reason: r.reason,
    clientName: r.clientName ?? null,
    decidedByName: r.decidedById ? (names.get(r.decidedById) ?? null) : null,
    decidedAt: r.decidedAt,
    decisionNote: r.decisionNote,
  }));
}
