import "server-only";
import type { ApprovalTokenView } from "@/lib/approval/tokens";

/**
 * WS-7 · approval-action registry.
 *
 * After the public approve route atomically BURNS a token, it looks up the
 * handler for the token's `kind` and runs it. The handler performs the domain
 * mutation and returns a human message for the success page. Keeping this a
 * static, importable map (rather than runtime `register()` calls) means it's
 * serverless-safe and typecheck-verifiable — the WS-5 sibling just fills in the
 * body of `confirmAttendanceApproval` below.
 *
 * Contract: a handler NEVER throws for an expected failure — it returns
 * `{ ok: false, ... }`. The route wraps it in a try/catch as a backstop.
 */

export interface ApprovalHandlerResult {
  ok: boolean;
  /** Short heading for the result page, e.g. "Attendance confirmed". */
  title: string;
  /** One-line explanation shown under the heading. */
  message: string;
}

export type ApprovalHandler = (
  token: ApprovalTokenView,
) => Promise<ApprovalHandlerResult>;

// Empty: the only registered kind was the attendance Monday confirmation,
// removed with the attendance module. The plumbing stays so a future one-click
// approval only has to add its entry here.
const APPROVAL_HANDLERS: Record<string, ApprovalHandler> = {};

export function getApprovalHandler(kind: string): ApprovalHandler | null {
  return APPROVAL_HANDLERS[kind] ?? null;
}
