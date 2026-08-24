"use server";

import { z } from "zod";
import { requireUser } from "@/lib/auth/current";
import { rateLimitOrError } from "@/lib/rate-limit";
import { loadEmployeeScorecard } from "@/lib/queries/employee-scorecard";
import { renderScorecardPdf } from "@/lib/dashboard/scorecard-pdf";
import { sendScorecardEmail } from "@/lib/email/scorecard-email";
// NOT declared here: a "use server" module may only export async functions, so
// a sync helper alongside the actions fails the build (tsc does not catch it).
import { scorecardFilename } from "@/lib/dashboard/scorecard-filename";

const Input = z.object({ employeeId: z.string().uuid() });

/**
 * The scorecard SUMMARY for the modal — counts plus the message text the
 * WhatsApp link carries. No PDF here: the modal opens instantly and the
 * document is fetched only if the reader actually asks for it.
 */
export async function getScorecardSummary(employeeId: string): Promise<
  | {
      ok: true;
      employeeName: string;
      employeeEmail: string | null;
      department: string | null;
      pendingCount: number;
      overdueCount: number;
      dueTodayCount: number;
      criticalCount: number;
      whatsappText: string;
    }
  | { ok: false; error: string }
> {
  try {
    const me = await requireUser();
    const limited = rateLimitOrError(me.id, "read");
    if (limited) return { ok: false, error: limited.error };

    const parsed = Input.safeParse({ employeeId });
    if (!parsed.success) return { ok: false, error: "Invalid input" };

    const card = await loadEmployeeScorecard(parsed.data.employeeId);
    if (!card) return { ok: false, error: "Employee not found." };

    // The message is built SERVER-side so the text in the link is the same
    // text the PDF was rendered from — a client-assembled summary could drift
    // from the document it is sent alongside.
    const top = card.tasks.slice(0, 5).map((t) => {
      const sla =
        t.overdueDays === null
          ? t.dueLabel
          : t.overdueDays > 0
            ? `${t.overdueDays}d overdue`
            : t.overdueDays === 0
              ? "due today"
              : t.dueLabel;
      return `• ${t.description} (${sla})`;
    });

    const whatsappText = [
      `Hi ${card.employeeName}, here is your open-work summary from the Altus WMS dashboard.`,
      "",
      `Pending: ${card.pendingCount}`,
      `Overdue: ${card.overdueCount}`,
      `Due today: ${card.dueTodayCount}`,
      `Critical: ${card.criticalCount}`,
      ...(top.length > 0 ? ["", "Most urgent:", ...top] : []),
      ...(card.tasks.length > top.length
        ? ["", `(+${card.tasks.length - top.length} more — see the attached PDF.)`]
        : []),
    ].join("\n");

    return {
      ok: true,
      employeeName: card.employeeName,
      employeeEmail: card.employeeEmail,
      department: card.department,
      pendingCount: card.pendingCount,
      overdueCount: card.overdueCount,
      dueTodayCount: card.dueTodayCount,
      criticalCount: card.criticalCount,
      whatsappText,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Failed to load." };
  }
}

/**
 * Render the report and mail it to the employee, PDF attached.
 *
 * Awaited rather than fired-and-forgotten: the caller shows a result toast, and
 * "sent" has to mean the provider accepted it. A background dispatch here would
 * report success for mail that silently never left.
 */
export async function emailScorecard(employeeId: string): Promise<
  { ok: true; to: string; employeeName: string } | { ok: false; error: string }
> {
  try {
    const me = await requireUser();
    // WRITE bucket, not read: this leaves the system and cannot be undone.
    const limited = rateLimitOrError(me.id, "write");
    if (limited) return { ok: false, error: limited.error };

    const parsed = Input.safeParse({ employeeId });
    if (!parsed.success) return { ok: false, error: "Invalid input" };

    const card = await loadEmployeeScorecard(parsed.data.employeeId);
    if (!card) return { ok: false, error: "Employee not found." };
    if (!card.employeeEmail) {
      return { ok: false, error: `${card.employeeName} has no email address on file.` };
    }

    const pdf = await renderScorecardPdf(card);
    const res = await sendScorecardEmail({
      to: card.employeeEmail,
      card,
      filename: scorecardFilename(card.employeeName, card.generatedAt),
      pdf,
      senderName: me.name ?? null,
    });
    if (!res.ok) return { ok: false, error: res.error ?? "Send failed." };

    return { ok: true, to: card.employeeEmail, employeeName: card.employeeName };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Send failed." };
  }
}
