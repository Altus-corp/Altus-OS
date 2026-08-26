"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/current";
import { rateLimitOrError } from "@/lib/rate-limit";
import { REMOTE_WORK_MODES } from "@/db/enums";
import { canApproveRemoteWork } from "@/lib/auth/attendance-permissions";
import {
  decideRemoteWork,
  listMyRemoteWork,
  listPendingRemoteWork,
  requestRemoteWork,
  type RemoteWorkRow,
} from "@/lib/attendance/remote-work";
import { listClientLocations, type ClientLocationRow } from "@/lib/attendance/client-locations";

/**
 * Remote-work request + review, as server actions.
 *
 * THIN BY DESIGN. Every rule — who may decide, whether a client site is
 * required, whether a decided request may be re-opened — lives in
 * `lib/attendance/remote-work.ts`, so the mobile API and any future caller reach
 * the same behaviour without this file being in the path. What is added here is
 * the session, the rate limit and the cache invalidation.
 */

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const RequestSchema = z.object({
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date."),
  workMode: z.enum(REMOTE_WORK_MODES),
  clientLocationId: z.string().uuid().nullable().optional(),
  reason: z.string().max(1000).nullable().optional(),
});

/** Raise (or replace a pending) request for one day. */
export async function submitRemoteWorkRequest(
  input: z.input<typeof RequestSchema>,
): Promise<Result<{ id: string }>> {
  const me = await requireUser();
  const limited = rateLimitOrError(me.id, "write");
  if (limited) return limited;

  const parsed = RequestSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid request." };
  }

  const res = await requestRemoteWork({
    // The SUBJECT is always the signed-in person. A request is asked for on your
    // own behalf; there is no "raise this for someone else" path, so there is no
    // employee id to trust from the client.
    employeeId: me.id,
    workDate: parsed.data.workDate,
    workMode: parsed.data.workMode,
    clientLocationId: parsed.data.clientLocationId ?? null,
    reason: parsed.data.reason ?? null,
  });
  if (!res.ok) return res;

  revalidatePath("/attendance/remote-work");
  revalidatePath("/attendance");
  return { ok: true, id: res.id };
}

const DecisionSchema = z.object({
  requestId: z.string().uuid(),
  decision: z.enum(["approved", "rejected"]),
  note: z.string().max(1000).nullable().optional(),
});

/** Approve or reject. Rutvisha and Manan only — enforced in the lib. */
export async function decideRemoteWorkRequest(
  input: z.input<typeof DecisionSchema>,
): Promise<Result> {
  const me = await requireUser();
  const limited = rateLimitOrError(me.id, "write");
  if (limited) return limited;

  const parsed = DecisionSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid decision." };
  }

  const res = await decideRemoteWork({
    requestId: parsed.data.requestId,
    decidedBy: { id: me.id, email: me.email },
    decision: parsed.data.decision,
    note: parsed.data.note ?? null,
  });
  if (!res.ok) return res;

  revalidatePath("/attendance/remote-work");
  revalidatePath("/attendance");
  return { ok: true };
}

export interface RemoteWorkPageData {
  mine: RemoteWorkRow[];
  /** Empty for everyone who cannot decide — the queue is not merely hidden. */
  pending: RemoteWorkRow[];
  canApprove: boolean;
  clientLocations: ClientLocationRow[];
}

/**
 * Everything the page renders.
 *
 * `pending` is fetched ONLY for an approver. Returning the queue and letting the
 * component hide it would ship every pending request to every browser, which is
 * a data leak dressed as a UI decision.
 */
export async function loadRemoteWorkPage(): Promise<RemoteWorkPageData> {
  const me = await requireUser();
  const canApprove = canApproveRemoteWork(me.email);
  const [mine, pending, locations] = await Promise.all([
    listMyRemoteWork(me.id),
    canApprove ? listPendingRemoteWork() : Promise.resolve([]),
    listClientLocations(),
  ]);
  return { mine, pending, canApprove, clientLocations: locations };
}
