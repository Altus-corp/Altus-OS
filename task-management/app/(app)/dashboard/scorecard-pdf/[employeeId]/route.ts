import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/current";
import { loadEmployeeScorecard } from "@/lib/queries/employee-scorecard";
import { renderScorecardPdf } from "@/lib/dashboard/scorecard-pdf";
import { scorecardFilename } from "@/lib/dashboard/scorecard-filename";

/**
 * The open-work PDF as a download.
 *
 * A ROUTE rather than a server action because the browser has to receive real
 * bytes with a Content-Disposition — an action returns a serialised value, and
 * shipping a PDF through it means base64 in the RSC payload and reassembling a
 * Blob on the client for no gain.
 *
 * This exists for the WhatsApp flow: no URL scheme can attach a file to a
 * WhatsApp message, so the sender downloads the report here and attaches it in
 * the app alongside the pre-filled text.
 *
 * Auth is required and the response is explicitly uncacheable — it is one named
 * person's task list, and it must not sit in a shared or browser cache.
 */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ employeeId: string }> },
) {
  try {
    await requireUser();
    const { employeeId } = await ctx.params;

    if (!/^[0-9a-f-]{36}$/i.test(employeeId)) {
      return NextResponse.json({ error: "Invalid employee id" }, { status: 400 });
    }

    const card = await loadEmployeeScorecard(employeeId);
    if (!card) return NextResponse.json({ error: "Employee not found" }, { status: 404 });

    const pdf = await renderScorecardPdf(card);
    // Uint8Array, not the Buffer directly: BodyInit does not accept Node's
    // Buffer type in the edge/web Response signature.
    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${scorecardFilename(card.employeeName, card.generatedAt)}"`,
        "Cache-Control": "no-store, max-age=0",
      },
    });
  } catch (err) {
    console.error("[scorecard-pdf] failed:", err);
    return NextResponse.json({ error: "Could not build the report" }, { status: 500 });
  }
}
