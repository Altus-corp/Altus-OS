import * as XLSX from "xlsx";
import { requireAdmin } from "@/lib/auth/current";
import { parseTaskFilters } from "@/lib/task-filters";
import { listTasksForExport } from "@/lib/queries/tasks";
import { MAX_EXPORT_ROWS, EXPORT_TOO_LARGE } from "@/lib/exports/csv";
import {
  RICH_EXPORT_HEADERS,
  toRichRowArray,
  richExportFilename,
} from "@/lib/exports/tasks-rich";
import { defaultScopeId } from "@/lib/auth/default-scope";
import { apiViewDenial } from "@/lib/permissions/api-guard";

/**
 * GET /tasks/export.xlsx
 *
 * Admin-only XLSX export of the current /tasks view. Shares query-param
 * parsing with /tasks/export (CSV) so the FilterBar can fan out to all
 * three formats. Columns are humanized (status labels, priority labels,
 * MMM d, yyyy dates) rather than raw enum/ISO values — see lib/exports/tasks-rich.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  // The MODULE gate. A route handler renders no layout, so `requirePathView`
  // never runs for it: without this, revoking a module hides its screen while
  // this endpoint keeps answering. First in the body, so a denied caller is
  // refused before the handler does any work (rendering, mailing, Chromium).
  const denial = await apiViewDenial(request);
  if (denial) return denial;
  // Admin-only. requireAdmin throws if not an admin → renders error.tsx
  // (HTTP 500). We catch and re-respond as a clean 403 below.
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

  // Read one above the cap so we can detect overrun and return 422.
  const rows = await listTasksForExport(filters, {
    limit: MAX_EXPORT_ROWS + 1,
  });

  if (rows.length > MAX_EXPORT_ROWS) {
    return Response.json(
      {
        error: EXPORT_TOO_LARGE,
        cap: MAX_EXPORT_ROWS,
        totalRows: rows.length,
      },
      { status: 422 },
    );
  }

  const aoa: (string | number)[][] = [
    [...RICH_EXPORT_HEADERS],
    ...rows.map(toRichRowArray),
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  // Column widths matched to RICH_EXPORT_HEADERS
  ws["!cols"] = [
    { wch: 12 }, // Task ID
    { wch: 26 }, // Client Name
    { wch: 30 }, // Title
    { wch: 20 }, // Subject / Category
    { wch: 45 }, // Description
    { wch: 30 }, // Notes
    { wch: 15 }, // Status
    { wch: 16 }, // Approval Status
    { wch: 14 }, // Approval Level
    { wch: 16 }, // Priority
    { wch: 20 }, // Doer (Assignee)
    { wch: 18 }, // Department
    { wch: 20 }, // Initiator (Raised By)
    { wch: 20 }, // Created By
    { wch: 20 }, // Approver (Manager)
    { wch: 20 }, // Approved By
    { wch: 20 }, // Created At
    { wch: 14 }, // Start Date
    { wch: 14 }, // Due Date
    { wch: 18 }, // Revised Target Date
    { wch: 20 }, // Completed At
    { wch: 20 }, // Approved At
    { wch: 15 }, // Estimated Time
    { wch: 16 }, // Actual Time Spent
    { wch: 14 }, // Work Sessions
    { wch: 18 }, // Rework / Rejections
    { wch: 20 }, // Checklist Progress
    { wch: 16 }, // Recurring
    { wch: 25 }, // Tags
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Tasks");

  const buffer: Buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "content-type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${richExportFilename("xlsx")}"`,
      "cache-control": "no-store",
    },
  });
}
