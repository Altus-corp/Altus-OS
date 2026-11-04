import { requireUser } from "@/lib/auth/current";
import { accessFor } from "@/lib/auth/workspace-access";
import { canAccessWorkspace } from "@/lib/workspaces";
import { apiViewDenial } from "@/lib/permissions/api-guard";
import { buildBillingDocumentTemplate } from "@/lib/billing/template-builder";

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

  const buffer = await buildBillingDocumentTemplate();

  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="Altus-Billing-Documents-Template.xlsx"`,
      "cache-control": "no-store",
    },
  });
}
