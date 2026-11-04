import * as XLSX from "xlsx";
import { requireUser } from "@/lib/auth/current";
import { accessFor, requireWorkspace } from "@/lib/auth/workspace-access";
import { canAccessWorkspace } from "@/lib/workspaces";
import { apiViewDenial } from "@/lib/permissions/api-guard";
import { BILLING_DOCUMENT_TEMPLATE_HEADERS } from "@/lib/billing/bulk-import-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const denial = await apiViewDenial(request);
  if (denial) return denial;

  let me;
  try {
    me = await requireUser();
  } catch {
    return new Response("Forbidden", { status: 403 });
  }

  if (!canAccessWorkspace("billing", await accessFor(me))) {
    return new Response("Forbidden", { status: 403 });
  }

  const wb = XLSX.utils.book_new();
  const sampleRows = [
    [...BILLING_DOCUMENT_TEMPLATE_HEADERS],
    [
      "Tax Invoice",
      "Altus Corp",
      "Sample Client Pvt Ltd",
      new Date().toISOString().slice(0, 10),
      new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10),
      "John Doe",
      "finance@sampleclient.com",
      "+919876543210",
      "27ABCDE1234F1Z5",
      "27",
      "Management Consulting Services",
      "998311",
      1,
      "nos",
      50000,
      0,
      18,
      "Consulting fees for current month",
    ],
  ];

  const ws = XLSX.utils.aoa_to_sheet(sampleRows);
  ws["!cols"] = BILLING_DOCUMENT_TEMPLATE_HEADERS.map(() => ({ wch: 22 }));
  XLSX.utils.book_append_sheet(wb, ws, "Billing Documents");

  const buffer: Buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="Altus-Billing-Documents-Template.xlsx"`,
      "cache-control": "no-store",
    },
  });
}
