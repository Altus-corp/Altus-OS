import { requireAdmin } from "@/lib/auth/current";
import { parseTaskFilters } from "@/lib/task-filters";
import { listTasksForExport } from "@/lib/queries/tasks";
import {
  csvResponse,
  exportFilename,
  MAX_EXPORT_ROWS,
} from "@/lib/exports/csv";
import { defaultScopeId } from "@/lib/auth/default-scope";
import { apiViewDenial } from "@/lib/permissions/api-guard";

/**
 * GET /tasks/export
 *
 * Streams the current /tasks (or /archived) view as a CSV download using
 * the unified `csvResponse` helper from `lib/exports/csv`. Query params
 * mirror `parseTaskFilters` exactly — start, end, status, emp, initiator,
 * dept, prio, subj, id — plus an `archived=1` flag for the /archived view.
 *
 * Auth + scoping: any signed-in employee can hit this endpoint. Non-admins
 * are scoped to "assigned to me" by default via `parseTaskFilters`'s
 * `defaultDoerId` option — the same rule the page applies — so a non-admin
 * exporter only ever sees their own filtered task list.
 *
 * Hard cap: reads up to `MAX_EXPORT_ROWS + 1` so `csvResponse` can detect
 * overrun and return 422 `EXPORT_TOO_LARGE` without buffering megabytes.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EXPORT_HEADERS = [
  "task_id",
  "client_name",
  "title",
  "subject",
  "description",
  "notes",
  "status",
  "approval_status",
  "approval_level",
  "priority",
  "doer",
  "department",
  "initiator",
  "created_by",
  "approver",
  "approved_by",
  "created_at",
  "start_date",
  "due_at",
  "revised_target_date",
  "completed_at",
  "approved_at",
  "estimated_minutes",
  "actual_seconds",
  "session_count",
  "rejection_count",
  "checklist_summary",
  "recurrence",
  "tags",
  "updated_at",
];

const iso = (d: Date | null | undefined): string =>
  d ? d.toISOString() : "";

export async function GET(request: Request): Promise<Response> {
  // The MODULE gate. A route handler renders no layout, so `requirePathView`
  // never runs for it: without this, revoking a module hides its screen while
  // this endpoint keeps answering. First in the body, so a denied caller is
  // refused before the handler does any work (rendering, mailing, Chromium).
  const denial = await apiViewDenial(request);
  if (denial) return denial;
  // Admin-only — UI hides the CSV button for non-admins; this guard
  // prevents direct-URL access. requireAdmin throws if not admin →
  // we re-respond as a clean 403 (matches the XLSX + PDF route shape).
  let me;
  try {
    me = await requireAdmin();
  } catch {
    return new Response("Forbidden", { status: 403 });
  }

  const url = new URL(request.url);
  const sp: Record<string, string> = {};
  for (const [k, v] of url.searchParams.entries()) sp[k] = v;

  const archived = sp.archived === "1" || sp.archived === "true";
  // The export must match the list it was taken from, to the row.
  const filters = parseTaskFilters(sp, archived, {
    defaultDoerId: defaultScopeId(me),
  });

  // Read one above the cap so csvResponse can detect overrun and return 422.
  const rows = await listTasksForExport(filters, {
    limit: MAX_EXPORT_ROWS + 1,
  });

  return csvResponse({
    filename: exportFilename("tasks"),
    headers: EXPORT_HEADERS,
    rows: rows.map((t) => [
      t.taskNo ? `#${t.taskNo}` : (t.shortId ? `#${t.shortId}` : t.id),
      t.client || t.title,
      t.title,
      t.subject ?? "",
      t.description ?? "",
      t.notes ?? "",
      t.status,
      t.approvalStatus ?? "",
      t.approvalLevel ?? "none",
      t.priority,
      t.doerName ?? "",
      t.department ?? "",
      t.initiatorName ?? "",
      t.creatorName ?? "",
      t.approverName ?? "",
      t.approvedByName ?? "",
      iso(t.createdAt),
      iso(t.startsAt),
      iso(t.dueAt),
      iso(t.revisedTargetDate),
      iso(t.completedAt),
      iso(t.approvedAt),
      t.estimatedMinutes !== null ? String(t.estimatedMinutes) : "",
      String(t.totalActiveSeconds),
      String(t.sessionCount),
      String(t.rejectionCount),
      t.checklistSummary ?? "",
      t.recurrence ?? "",
      t.tags && t.tags.length > 0 ? t.tags.join("; ") : "",
      iso(t.updatedAt),
    ]),
  });
}
