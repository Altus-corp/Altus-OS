import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/lib/db";
import { activityLogs, documentInstances, employees } from "@/db/schema";
import { auditLog } from "@/lib/logs/audit";
import { APPROVED_LETTER_CATALOGUE } from "@/lib/hr/letters/catalog";
import { trackerStatus, type LetterTrackerRow } from "@/lib/hr/letters/send-tracking-types";

/**
 * HR LETTER SEND TRACKING — which letter has been SENT to an employee, which
 * has only been DOWNLOADED, and how many times.
 *
 * ── WHERE THE FACTS LIVE ───────────────────────────────────────────────────
 * Every attempt is an append-only `activity_logs` event (a trigger forbids
 * UPDATE/DELETE, nothing purges it), keyed to the RECIPIENT so one indexed
 * lookup (`activity_logs_resource_idx`) answers "what happened to this
 * employee's letters":
 *
 *   resource_type = 'hr_letter'
 *   resource_id   = recipient employee id
 *   resource_name = letter key (e.g. 'appointment')
 *   employee_id   = who did it (HR)
 *   action        = hr_letter_email_sent | hr_letter_email_failed | hr_letter_download
 *
 * Downloads deliberately do NOT become `document_instances` rows: the employee
 * Portal, the HR docket, the records export and backups all list every
 * instance for an employee, so a download row would show a letter as received
 * when HR only saved a PDF.
 *
 * ── LETTERS SENT BEFORE THIS EXISTED ───────────────────────────────────────
 * Older sends left only a `document_instances` row with status sent /
 * acknowledged / signed and `emailed_at` NULL (nothing ever wrote it). Those
 * count once each as a send. Every send from now on stamps `emailed_at` and
 * logs an event, so it is counted from the event and never twice. A failed
 * send now returns its instance to `draft`, so it is not counted at all.
 */

export const LETTER_RESOURCE = "hr_letter";

export const LETTER_ACTION = {
  sent: "hr_letter_email_sent",
  failed: "hr_letter_email_failed",
  downloaded: "hr_letter_download",
} as const;

const isUuid = (s: string | null | undefined): s is string =>
  !!s && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

/**
 * Record one letter event for an EMPLOYEE recipient. Fail-soft: a logging
 * problem must never fail or undo the send/download it describes. Candidate
 * (not-yet-employee) recipients are not tracked here.
 */
export async function recordLetterEvent(input: {
  kind: keyof typeof LETTER_ACTION;
  letterKey: string;
  recipientEmployeeId: string | null | undefined;
  actorId: string;
  instanceId?: string | null;
}): Promise<void> {
  if (!isUuid(input.recipientEmployeeId)) return;
  try {
    await auditLog({
      eventType: input.kind === "downloaded" ? "DOWNLOAD" : "EXPORT",
      employeeId: input.actorId,
      route: `/hr/letters/${input.letterKey}`,
      resourceType: LETTER_RESOURCE,
      resourceId: input.recipientEmployeeId,
      resourceName: input.letterKey,
      action: LETTER_ACTION[input.kind],
      status: input.kind === "failed" ? "failed" : "success",
      metadata: input.instanceId ? { instanceId: input.instanceId } : undefined,
    });
  } catch (err) {
    console.error("hr letters: could not record letter event", err);
  }
}

/** Stamp the archived instance as actually emailed. Fail-soft. */
export async function markInstanceEmailed(instanceId: string | null | undefined): Promise<void> {
  if (!isUuid(instanceId)) return;
  try {
    const now = new Date();
    await db
      .update(documentInstances)
      .set({ emailedAt: now, updatedAt: now })
      .where(eq(documentInstances.id, instanceId));
  } catch (err) {
    console.error("hr letters: could not stamp emailed_at", err);
  }
}

/**
 * The email did not go out: the letter stays on file, but as a DRAFT, so it is
 * no longer reported as sent anywhere that reads the instance status. Fail-soft.
 */
export async function markInstanceNotSent(instanceId: string | null | undefined): Promise<void> {
  if (!isUuid(instanceId)) return;
  try {
    await db
      .update(documentInstances)
      .set({ status: "draft", updatedAt: new Date() })
      .where(eq(documentInstances.id, instanceId));
  } catch (err) {
    console.error("hr letters: could not mark instance not sent", err);
  }
}

const actor = alias(employees, "letter_tracker_actor");
const issuer = alias(employees, "letter_tracker_issuer");
const LEGACY_SENT_STATUSES = ["sent", "acknowledged", "signed"];

const laterOf = (a: Date | null, b: Date | null) => (!a ? b : !b ? a : a > b ? a : b);

/**
 * One row per approved, ready letter for this employee: Sent / Downloaded /
 * Not sent, with counts and the latest date and person. Pending (no content)
 * letters are left out — they cannot be sent.
 */
export async function loadLetterTracker(employeeId: string): Promise<LetterTrackerRow[]> {
  const letters = APPROVED_LETTER_CATALOGUE.flatMap((section) =>
    section.letters
      .filter((l) => l.availability === "ready")
      .map((l) => ({ ...l, section: section.title })),
  );
  if (!isUuid(employeeId) || letters.length === 0) return [];
  const keys = letters.map((l) => l.key);

  const [events, legacy] = await Promise.all([
    db
      .select({
        key: activityLogs.resourceName,
        action: activityLogs.action,
        at: activityLogs.eventAt,
        by: actor.name,
      })
      .from(activityLogs)
      .leftJoin(actor, eq(actor.id, activityLogs.employeeId))
      .where(
        and(
          eq(activityLogs.resourceType, LETTER_RESOURCE),
          eq(activityLogs.resourceId, employeeId),
          inArray(activityLogs.resourceName, keys),
        ),
      ),
    db
      .select({
        key: documentInstances.typeKey,
        at: documentInstances.issuedAt,
        createdAt: documentInstances.createdAt,
        by: issuer.name,
      })
      .from(documentInstances)
      .leftJoin(issuer, eq(issuer.id, documentInstances.issuedById))
      .where(
        and(
          eq(documentInstances.employeeId, employeeId),
          inArray(documentInstances.typeKey, keys),
          inArray(documentInstances.status, LEGACY_SENT_STATUSES),
          isNull(documentInstances.emailedAt),
        ),
      ),
  ]);

  type Acc = {
    sentCount: number;
    lastSentAt: Date | null;
    lastSentBy: string | null;
    downloadCount: number;
    lastDownloadedAt: Date | null;
    lastDownloadedBy: string | null;
    failedCount: number;
    lastFailedAt: Date | null;
  };
  const acc = new Map<string, Acc>();
  const get = (key: string) => {
    let a = acc.get(key);
    if (!a) {
      a = {
        sentCount: 0,
        lastSentAt: null,
        lastSentBy: null,
        downloadCount: 0,
        lastDownloadedAt: null,
        lastDownloadedBy: null,
        failedCount: 0,
        lastFailedAt: null,
      };
      acc.set(key, a);
    }
    return a;
  };

  const noteSent = (a: Acc, at: Date | null, by: string | null) => {
    a.sentCount += 1;
    if (laterOf(a.lastSentAt, at) === at) {
      a.lastSentAt = at;
      a.lastSentBy = by;
    }
  };

  for (const e of events) {
    if (!e.key) continue;
    const a = get(e.key);
    if (e.action === LETTER_ACTION.sent) noteSent(a, e.at, e.by ?? null);
    else if (e.action === LETTER_ACTION.downloaded) {
      a.downloadCount += 1;
      if (laterOf(a.lastDownloadedAt, e.at) === e.at) {
        a.lastDownloadedAt = e.at;
        a.lastDownloadedBy = e.by ?? null;
      }
    } else if (e.action === LETTER_ACTION.failed) {
      a.failedCount += 1;
      a.lastFailedAt = laterOf(a.lastFailedAt, e.at);
    }
  }
  for (const l of legacy) noteSent(get(l.key), l.at ?? l.createdAt, l.by ?? null);

  const iso = (d: Date | null) => (d ? d.toISOString() : null);
  return letters.map((l) => {
    const a = acc.get(l.key);
    const status = trackerStatus(a?.sentCount ?? 0, a?.downloadCount ?? 0);
    return {
      key: l.key,
      code: l.code,
      title: l.title,
      section: l.section,
      status,
      sentCount: a?.sentCount ?? 0,
      lastSentAt: iso(a?.lastSentAt ?? null),
      lastSentBy: a?.lastSentBy ?? null,
      downloadCount: a?.downloadCount ?? 0,
      lastDownloadedAt: iso(a?.lastDownloadedAt ?? null),
      lastDownloadedBy: a?.lastDownloadedBy ?? null,
      failedCount: a?.failedCount ?? 0,
      lastFailedAt: iso(a?.lastFailedAt ?? null),
    };
  });
}
