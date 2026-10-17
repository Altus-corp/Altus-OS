import * as XLSX from "xlsx";
import { requireUser } from "@/lib/auth/current";
import { isFinanceViewer } from "@/lib/auth/finance-access";
import { localDateString } from "@/lib/format";
import { apiViewDenial } from "@/lib/permissions/api-guard";
import {
  getMonthDashboard,
  getEmployeeMonthStatus,
} from "@/lib/queries/attendance-status";
import {
  SUMMARY_HEADERS,
  toSummaryRow,
  matrixHeaders,
  toMatrixRow,
  DAILY_DETAIL_HEADERS,
  toDailyDetailRows,
  toDailyDetailAoaRow,
  attendanceExportFilename,
  monthTitle,
} from "@/lib/exports/attendance-rich";

/**
 * GET /attendance/export.xlsx?y=&m=
 *
 * Admin-only XLSX of the month attendance dashboard. Two sheets:
 *  - "Summary": one humanized row per active employee (Present/Absent/…/Payable).
 *  - "Daily Matrix": Employee × day-of-month → attendance code (P / H/D / A / W/O / …).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_TZ = "Asia/Kolkata";

function resolveYM(url: URL): { year: number; month: number } {
  const todayISO = localDateString(DEFAULT_TZ);
  const [cy, cm] = todayISO.split("-").map(Number);
  const rawY = Number(url.searchParams.get("y"));
  const rawM = Number(url.searchParams.get("m"));
  const year =
    Number.isInteger(rawY) && rawY >= 2000 && rawY <= 2100 ? rawY : (cy ?? 2026);
  const month =
    Number.isInteger(rawM) && rawM >= 1 && rawM <= 12 ? rawM : (cm ?? 1);
  return { year, month };
}

export async function GET(request: Request): Promise<Response> {
  // The MODULE gate. A route handler renders no layout, so `requirePathView`
  // never runs for it: without this, revoking a module hides its screen while
  // this endpoint keeps answering. First in the body, so a denied caller is
  // refused before the handler does any work (rendering, mailing, Chromium).
  const denial = await apiViewDenial(request);
  if (denial) return denial;
  let me;
  try {
    me = await requireUser();
  } catch {
    return new Response("Forbidden", { status: 403 });
  }
  if (!(await isFinanceViewer(me))) return new Response("Forbidden", { status: 403 });

  const url = new URL(request.url);
  const { year, month } = resolveYM(url);
  const todayISO = localDateString(DEFAULT_TZ);

  const rows = await getMonthDashboard(year, month, todayISO);

  // Summary sheet.
  const summaryAoa: (string | number)[][] = [
    [monthTitle(year, month)],
    [...SUMMARY_HEADERS],
    ...rows.map(toSummaryRow),
  ];
  const summaryWs = XLSX.utils.aoa_to_sheet(summaryAoa);
  summaryWs["!cols"] = [
    { wch: 26 },
    ...Array(SUMMARY_HEADERS.length - 1).fill({ wch: 12 }),
  ];

  // Daily matrix sheet — one getEmployeeMonthStatus per employee. Loaded
  // SEQUENTIALLY on purpose: each call itself fans out several queries via
  // Promise.all, so a `Promise.all` over the whole roster (~21 people) would
  // burst ~60+ concurrent queries against a pool of 10 and could starve the
  // protected dashboard path during business hours. An admin export is not
  // latency-critical, so we trade a little wall-clock for pool safety.
  const details: { name: string; detail: Awaited<ReturnType<typeof getEmployeeMonthStatus>> }[] =
    [];
  for (const r of rows) {
    const detail = await getEmployeeMonthStatus(r.employeeId, year, month, todayISO);
    details.push({ name: r.name, detail });
  }
  const matrixAoa: string[][] = [
    matrixHeaders(year, month),
    ...details.map(({ name, detail }) =>
      toMatrixRow(name, detail, year, month),
    ),
  ];
  const matrixWs = XLSX.utils.aoa_to_sheet(matrixAoa);
  matrixWs["!cols"] = [
    { wch: 26 },
    ...Array(matrixAoa[0]!.length - 1).fill({ wch: 4 }),
  ];

  // Normalized daily rows make punch times and worked duration filterable and
  // auditable without replacing the compact status-code matrix.
  const dailyAoa: string[][] = [
    [...DAILY_DETAIL_HEADERS],
    ...toDailyDetailRows(details).map(toDailyDetailAoaRow),
  ];
  const dailyWs = XLSX.utils.aoa_to_sheet(dailyAoa);
  dailyWs["!cols"] = [
    { wch: 26 },
    { wch: 12 },
    { wch: 7 },
    { wch: 11 },
    { wch: 9 },
    { wch: 9 },
    { wch: 9 },
    { wch: 16 },
    { wch: 13 },
    { wch: 16 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, summaryWs, "Summary");
  XLSX.utils.book_append_sheet(wb, matrixWs, "Daily Matrix");
  XLSX.utils.book_append_sheet(wb, dailyWs, "Daily Detail");

  const buffer: Buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "content-type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${attendanceExportFilename(year, month, "xlsx")}"`,
      "cache-control": "no-store",
    },
  });
}
