import { format } from "date-fns";
import { STATUS_LABELS_FALLBACK } from "@/lib/format";
import { PRIORITY_LABELS, type ApprovalStatus } from "@/db/enums";
import type { TaskExportRow } from "@/lib/queries/tasks";

/**
 * Rich-export columns shared between XLSX and PDF task exports.
 *
 * Both routes display human-readable labels (status, priority, approval)
 * and date-fns-formatted dates rather than raw enum values + ISO strings.
 * The CSV export at /tasks/export keeps its raw enum-based payload so
 * downstream automations (Zapier, scripts) aren't broken — these two
 * formats are designed for humans.
 */

import { format } from "date-fns";
import { STATUS_LABELS_FALLBACK } from "@/lib/format";
import { PRIORITY_LABELS, type ApprovalStatus } from "@/db/enums";
import type { TaskExportRow } from "@/lib/queries/tasks";
import { formatMinutesLabel } from "@/lib/tasks/time/types";

/**
 * Rich-export columns shared between XLSX and PDF task exports.
 *
 * Both routes display human-readable labels (status, priority, approval)
 * and date-fns-formatted dates rather than raw enum values + ISO strings.
 * The CSV export at /tasks/export keeps its raw enum-based payload so
 * downstream automations (Zapier, scripts) aren't broken — these two
 * formats are designed for humans.
 */

export const RICH_EXPORT_HEADERS = [
  "Task ID",
  "Client Name",
  "Title",
  "Subject / Category",
  "Description",
  "Notes",
  "Status",
  "Approval Status",
  "Approval Level",
  "Priority",
  "Doer (Assignee)",
  "Department",
  "Initiator (Raised By)",
  "Created By",
  "Approver (Manager)",
  "Approved By",
  "Created At",
  "Start Date",
  "Due Date",
  "Revised Target Date",
  "Completed At",
  "Approved At",
  "Estimated Time",
  "Actual Time Spent",
  "Work Sessions",
  "Rework / Rejections",
  "Checklist Progress",
  "Recurring",
  "Tags",
] as const;

const APPROVAL_LABEL: Record<ApprovalStatus, string> = {
  approved: "Approved",
  not_approved: "Not Approved",
  on_hold: "On Hold",
  cancelled: "Cancelled",
  transferred: "Transferred",
  archived: "Archived",
};

const fmtDate = (d: Date | null | undefined): string =>
  d ? format(d, "dd-MMM-yyyy") : "";

const fmtDateTime = (d: Date | null | undefined): string =>
  d ? format(d, "dd-MMM-yyyy hh:mm a") : "";

export interface RichRow {
  taskId: string;
  clientName: string;
  title: string;
  subject: string;
  description: string;
  notes: string;
  status: string;
  approvalStatus: string;
  approvalLevel: string;
  priority: string;
  doer: string;
  department: string;
  initiator: string;
  createdBy: string;
  approver: string;
  approvedBy: string;
  createdAt: string;
  startDate: string;
  dueDate: string;
  revisedTargetDate: string;
  completedAt: string;
  approvedAt: string;
  estimatedTime: string;
  actualTime: string;
  sessionCount: number;
  rejectionCount: number;
  checklistProgress: string;
  recurring: string;
  tags: string;
}

export function toRichRow(t: TaskExportRow): RichRow {
  const displayId = t.taskNo ? `#${t.taskNo}` : (t.shortId ? `#${t.shortId}` : t.id.slice(0, 8));
  const estimatedTime = t.estimatedMinutes ? formatMinutesLabel(t.estimatedMinutes * 60) : "—";
  const actualTime = t.totalActiveSeconds > 0 ? formatMinutesLabel(t.totalActiveSeconds) : "—";

  return {
    taskId: displayId,
    clientName: t.client || t.title,
    title: t.title,
    subject: t.subject ?? "",
    description: t.description ?? "",
    notes: t.notes ?? "",
    status: STATUS_LABELS_FALLBACK[t.status] ?? t.status,
    approvalStatus: t.approvalStatus ? APPROVAL_LABEL[t.approvalStatus] : "—",
    approvalLevel: t.approvalLevel ? (t.approvalLevel === "none" ? "None" : t.approvalLevel === "manager" ? "Manager" : "Admin") : "None",
    priority: PRIORITY_LABELS[t.priority] ?? t.priority,
    doer: t.doerName ?? "",
    department: t.department ?? "",
    initiator: t.initiatorName ?? "",
    createdBy: t.creatorName ?? "",
    approver: t.approverName ?? "",
    approvedBy: t.approvedByName ?? "",
    createdAt: fmtDateTime(t.createdAt),
    startDate: fmtDate(t.startsAt),
    dueDate: fmtDate(t.dueAt),
    revisedTargetDate: fmtDate(t.revisedTargetDate),
    completedAt: fmtDateTime(t.completedAt),
    approvedAt: fmtDateTime(t.approvedAt),
    estimatedTime,
    actualTime,
    sessionCount: t.sessionCount,
    rejectionCount: t.rejectionCount,
    checklistProgress: t.checklistSummary ?? "—",
    recurring: t.recurrence ? `Yes (${t.recurrence})` : "No",
    tags: t.tags && t.tags.length > 0 ? t.tags.join(", ") : "",
  };
}

/** Positional array variant — preserves the RICH_EXPORT_HEADERS order. */
export function toRichRowArray(t: TaskExportRow): (string | number)[] {
  const r = toRichRow(t);
  return [
    r.taskId,
    r.clientName,
    r.title,
    r.subject,
    r.description,
    r.notes,
    r.status,
    r.approvalStatus,
    r.approvalLevel,
    r.priority,
    r.doer,
    r.department,
    r.initiator,
    r.createdBy,
    r.approver,
    r.approvedBy,
    r.createdAt,
    r.startDate,
    r.dueDate,
    r.revisedTargetDate,
    r.completedAt,
    r.approvedAt,
    r.estimatedTime,
    r.actualTime,
    r.sessionCount,
    r.rejectionCount,
    r.checklistProgress,
    r.recurring,
    r.tags,
  ];
}

export function richExportFilename(
  ext: "xlsx" | "pdf",
  date: Date = new Date(),
): string {
  const iso = date.toISOString().slice(0, 10);
  return `Altus-Corp-Tasks-${iso}.${ext}`;
}
