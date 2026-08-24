import "server-only";
import { getResend, FROM, clampSubject, companyBcc } from "./resend";
import type { EmployeeScorecard } from "@/lib/queries/employee-scorecard";

const BRAND = "#e10600";

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );
}

/**
 * Mail ONE employee their open-work scorecard, with the PDF attached.
 *
 * Same shape as vasa-report-email: Resend, an HTML body, and a Buffer the
 * CALLER built — nothing here touches the database or renders a document, so
 * the send can be tested and reasoned about on its own.
 *
 * The HTML body is a real summary rather than "see attachment": most people
 * read mail on a phone, where opening a PDF is a deliberate act. The top ten
 * rows are inlined so the message is useful without it, and the attachment
 * carries the complete list.
 */
export async function sendScorecardEmail(args: {
  to: string;
  card: EmployeeScorecard;
  filename: string;
  pdf: Buffer;
  senderName?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  const resend = getResend();
  if (!resend) return { ok: false, error: "Email is not configured (no Resend key)." };

  const { card } = args;
  const INLINE = 10;
  const shown = card.tasks.slice(0, INLINE);

  const row = (t: EmployeeScorecard["tasks"][number]) => {
    const late = (t.overdueDays ?? 0) > 0;
    const sla =
      t.overdueDays === null
        ? esc(t.dueLabel)
        : t.overdueDays > 0
          ? `${t.overdueDays}d overdue`
          : t.overdueDays === 0
            ? "Due today"
            : esc(t.dueLabel);
    return `<tr>
      <td style="padding:8px 10px;border-bottom:1px solid #eef2f7;font-size:13px;color:#0f172a">
        ${esc(t.description)}
      </td>
      <td style="padding:8px 10px;border-bottom:1px solid #eef2f7;font-size:12px;color:#64748b;white-space:nowrap">
        ${esc(t.priority)}
      </td>
      <td style="padding:8px 10px;border-bottom:1px solid #eef2f7;font-size:12px;white-space:nowrap;font-weight:${late ? 700 : 400};color:${late ? BRAND : "#64748b"}">
        ${sla}
      </td>
    </tr>`;
  };

  const stat = (label: string, value: number, red = false) =>
    `<td style="padding:10px 12px;text-align:left">
      <div style="font-size:20px;font-weight:800;color:${red && value > 0 ? BRAND : "#0f172a"}">${value}</div>
      <div style="font-size:10px;letter-spacing:1px;color:#64748b;text-transform:uppercase">${label}</div>
    </td>`;

  try {
    const { error } = await resend.emails.send({
      from: FROM,
      to: args.to,
      subject: clampSubject(
        card.overdueCount > 0
          ? `Your open work — ${card.overdueCount} overdue, ${card.pendingCount} pending`
          : `Your open work — ${card.pendingCount} pending`,
      ),
      html: `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:640px;margin:0 auto;color:#1a1a1a">
        <div style="border-bottom:3px solid ${BRAND};padding-bottom:10px;margin-bottom:16px">
          <div style="font-size:12px;font-weight:800;letter-spacing:2px;color:${BRAND};text-transform:uppercase">Altus Corp · WMS</div>
          <h1 style="margin:6px 0 2px;font-size:22px;font-weight:800">Open work — ${esc(card.employeeName)}</h1>
        </div>

        <table style="width:100%;border-collapse:collapse;background:#f8fafc;border-radius:8px;margin:0 0 18px">
          <tr>
            ${stat("Pending", card.pendingCount)}
            ${stat("Overdue", card.overdueCount, true)}
            ${stat("Due today", card.dueTodayCount)}
            ${stat("Critical", card.criticalCount, true)}
          </tr>
        </table>

        ${
          card.tasks.length === 0
            ? `<p style="font-size:14px;line-height:1.6;margin:0 0 14px">Nothing outstanding — no pending tasks against your name.</p>`
            : `<table style="width:100%;border-collapse:collapse">
                <thead>
                  <tr>
                    <th style="padding:6px 10px;text-align:left;font-size:10px;letter-spacing:1px;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e2e8f0">Task</th>
                    <th style="padding:6px 10px;text-align:left;font-size:10px;letter-spacing:1px;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e2e8f0">Priority</th>
                    <th style="padding:6px 10px;text-align:left;font-size:10px;letter-spacing:1px;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e2e8f0">Due</th>
                  </tr>
                </thead>
                <tbody>${shown.map(row).join("")}</tbody>
              </table>
              ${
                card.tasks.length > INLINE
                  ? `<p style="font-size:12.5px;color:#64748b;margin:12px 0 0">
                       Showing the ${INLINE} most urgent of ${card.tasks.length}. The attached PDF has the full list.
                     </p>`
                  : ""
              }`
        }

        ${args.senderName ? `<p style="font-size:12.5px;color:#777;margin:18px 0 0">Sent by ${esc(args.senderName)}.</p>` : ""}
        <p style="margin-top:24px;color:#999;font-size:11px">Sent from the Altus Corp Dashboard.</p>
      </div>`,
      attachments: [{ filename: args.filename, content: args.pdf }],
      ...companyBcc(),
    });
    if (error) return { ok: false, error: typeof error === "string" ? error : "Send failed." };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
