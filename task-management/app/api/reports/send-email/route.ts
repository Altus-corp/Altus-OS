import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, employees } from "@/lib/db";
import { requireUser } from "@/lib/auth/current";
import { rateLimitOrError } from "@/lib/rate-limit";
import { getResend, FROM, clampSubject, companyBcc } from "@/lib/email/resend";
import { renderSectionPdf } from "@/lib/reports/section-pdf";
import { isSectionReport, reportFilename } from "@/lib/reports/section-report";

/**
 * POST /api/reports/send-email
 *
 * Renders one dashboard section's current view and mails it as a PDF
 * attachment. Same payload as the download route, plus the recipient's employee
 * id — so the two exports are byte-identical documents and the emailed copy can
 * never differ from the downloaded one.
 *
 * THE RECIPIENT'S ADDRESS IS READ SERVER-SIDE from the employee row, never
 * taken from the request. A client-supplied `to` would turn an authenticated
 * dashboard button into an open relay that sends branded Altus mail anywhere.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BRAND = "#E10600";

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
}

export async function POST(req: Request) {
  try {
    const me = await requireUser();

    const limited = rateLimitOrError(me.id, "write");
    if (limited) return NextResponse.json({ error: limited.error }, { status: 429 });

    const body = (await req.json()) as { employeeId?: unknown; report?: unknown };
    if (typeof body.employeeId !== "string" || !body.employeeId) {
      return NextResponse.json({ error: "Pick someone to send this to." }, { status: 400 });
    }
    if (!isSectionReport(body.report)) {
      return NextResponse.json({ error: "Invalid report payload" }, { status: 400 });
    }
    const report = body.report;

    const [recipient] = await db
      .select({
        name: employees.name,
        email: employees.email,
        officialEmail: employees.officialEmail,
        isActive: employees.isActive,
      })
      .from(employees)
      .where(eq(employees.id, body.employeeId))
      .limit(1);

    if (!recipient || !recipient.isActive) {
      return NextResponse.json({ error: "That person is not on the active roster." }, { status: 404 });
    }
    // The official address when there is one — it is the company mailbox this
    // report belongs in — falling back to the login address.
    const to = recipient.officialEmail?.trim() || recipient.email;
    if (!to) {
      return NextResponse.json(
        { error: `${recipient.name} has no email address on file.` },
        { status: 422 },
      );
    }

    const resend = getResend();
    if (!resend) {
      return NextResponse.json(
        { error: "Email is not configured (no Resend key)." },
        { status: 503 },
      );
    }

    const now = new Date();
    const pdf = await renderSectionPdf(report, now);
    const filename = reportFilename(report.title, now);

    const metaRows = report.meta
      .map(
        (m) =>
          `<tr><td style="padding:2px 12px 2px 0;color:#64748b;font-size:13px">${esc(m.label)}</td>` +
          `<td style="padding:2px 0;color:#0f172a;font-size:13px;font-weight:600">${esc(m.value)}</td></tr>`,
      )
      .join("");

    const { error } = await resend.emails.send({
      from: FROM,
      to,
      ...companyBcc(),
      subject: clampSubject(`${report.title} — Altus Corp Dashboard`),
      html: `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:560px">
  <div style="height:4px;background:${BRAND};border-radius:2px"></div>
  <h1 style="font-size:19px;color:#0f172a;margin:20px 0 4px">${esc(report.title)}</h1>
  ${report.subtitle ? `<p style="font-size:13px;color:#64748b;margin:0 0 16px">${esc(report.subtitle)}</p>` : ""}
  <p style="font-size:14px;color:#0f172a;margin:0 0 16px">Hi ${esc(recipient.name)}, here is your ${esc(report.title)} snapshot from the Altus Corp dashboard.</p>
  ${report.summary ? `<p style="font-size:14px;font-weight:700;color:#0f172a;margin:0 0 12px">${esc(report.summary)}</p>` : ""}
  ${metaRows ? `<table style="border-collapse:collapse;margin:0 0 18px">${metaRows}</table>` : ""}
  <p style="font-size:13px;color:#64748b;margin:0">The full table is attached as <strong>${esc(filename)}</strong>.</p>
  <p style="font-size:11px;color:#94a3b8;margin:22px 0 0">Sent by ${esc(me.name)} from the Altus Corp Dashboard · Private &amp; Confidential</p>
</div>`,
      attachments: [{ filename, content: pdf.toString("base64") }],
    });

    if (error) {
      return NextResponse.json({ error: error.message ?? "Send failed" }, { status: 502 });
    }
    // The address goes back so the toast can name it — "sent" with no recipient
    // is the kind of confirmation nobody trusts.
    return NextResponse.json({ ok: true, to, filename });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not send the report" },
      { status: 500 },
    );
  }
}
