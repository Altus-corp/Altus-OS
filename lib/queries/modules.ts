import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { compensationApprovals, employees, moduleSubmissions } from "@/db/schema";
import type { ModuleKey } from "@/lib/forms/modules";

export interface ModuleSubmissionRow {
  id: string;
  module: string;
  employeeId: string;
  employeeName: string;
  fields: Record<string, string>;
  adminFields: Record<string, string>;
  status: string;
  decidedByName: string | null;
  decidedAt: Date | null;
  createdAt: Date;
}

function isMissingDatabaseRelation(error: unknown): boolean {
  const candidate = error as { code?: unknown; cause?: { code?: unknown } } | null;
  return candidate?.code === "42P01" || candidate?.cause?.code === "42P01";
}

/**
 * Submissions for a module, newest first — everyone's for admins, mine only
 * otherwise. Archived rows excluded unless requested.
 */
export async function listModuleSubmissions(opts: {
  module: ModuleKey;
  employeeId: string;
  isAdmin: boolean;
  /** A manager's self + transitive reports. Server-provided only. */
  visibleEmployeeIds?: string[];
  archived?: boolean;
}): Promise<ModuleSubmissionRow[]> {
  const rows = await db
    .select({
      id: moduleSubmissions.id,
      module: moduleSubmissions.module,
      employeeId: moduleSubmissions.employeeId,
      employeeName: employees.name,
      fields: moduleSubmissions.fields,
      adminFields: moduleSubmissions.adminFields,
      status: moduleSubmissions.status,
      decidedAt: moduleSubmissions.decidedAt,
      createdAt: moduleSubmissions.createdAt,
    })
    .from(moduleSubmissions)
    .innerJoin(employees, eq(moduleSubmissions.employeeId, employees.id))
    .where(
      and(
        eq(moduleSubmissions.module, opts.module),
        eq(moduleSubmissions.archived, opts.archived ?? false),
        opts.isAdmin
          ? undefined
          : opts.visibleEmployeeIds && opts.visibleEmployeeIds.length > 0
            ? inArray(moduleSubmissions.employeeId, opts.visibleEmployeeIds)
            : eq(moduleSubmissions.employeeId, opts.employeeId),
      ),
    )
    .orderBy(desc(moduleSubmissions.createdAt))
    .limit(300);

  // Reimbursements are now decided through the audited compensation workflow,
  // but older source rows may still carry `pending`. Prefer the audited status
  // when available so existing decisions are reflected immediately. If an older
  // environment has not installed that additive table yet, retain the legacy
  // status and keep the page readable.
  const reimbursementStatuses = new Map<string, string>();
  if (opts.module === "reimbursement" && rows.length > 0) {
    try {
      const approvals = await db
        .select({ subjectId: compensationApprovals.subjectId, status: compensationApprovals.status })
        .from(compensationApprovals)
        .where(and(eq(compensationApprovals.kind, "reimbursement"), inArray(compensationApprovals.subjectId, rows.map((row) => row.id))));
      for (const approval of approvals) reimbursementStatuses.set(approval.subjectId, approval.status);
    } catch (error) {
      if (!isMissingDatabaseRelation(error)) throw error;
    }
  }

  return rows.map((r) => ({
    ...r,
    status: reimbursementStatuses.get(r.id) ?? r.status,
    decidedByName: null,
  }));
}
