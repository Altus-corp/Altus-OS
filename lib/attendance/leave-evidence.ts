/** Client-safe rules for documents attached to leave requests. */

export const LEAVE_FILE_MAX_BYTES = 25 * 1024 * 1024;
export const LEAVE_MAX_FILES = 5;

const ALLOWED: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

export const LEAVE_ACCEPT_ATTR = [
  ...Object.keys(ALLOWED).map((ext) => `.${ext}`),
  "image/*",
  "application/pdf",
].join(",");

export type LeaveAttachmentKind =
  | "supporting_document"
  | "medical_certificate"
  | "on_behalf_proof";

export interface LeaveUploadRef {
  path: string;
  fileName: string;
  mime: string | null;
  size: number;
  kind: LeaveAttachmentKind;
}

export function leaveFileMime(name: string): string | null {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return ALLOWED[ext] ?? null;
}

export function checkLeaveFile(file: { name: string; size: number }) {
  if (!file.name.trim()) return { ok: false as const, error: "That file has no name." };
  if (!leaveFileMime(file.name)) {
    return { ok: false as const, error: "Use a JPG, PNG, WEBP, HEIC, PDF, DOC or DOCX file." };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false as const, error: `“${file.name}” is empty.` };
  }
  if (file.size > LEAVE_FILE_MAX_BYTES) {
    return { ok: false as const, error: `“${file.name}” is larger than 25 MB.` };
  }
  return { ok: true as const };
}

export function safeLeaveObjectName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^[._-]+/, "").slice(0, 120);
  return /[a-zA-Z0-9]/.test(cleaned) ? cleaned : "file";
}

export function leaveObjectPrefix(employeeId: string): string {
  return `leave-evidence/${employeeId}`;
}

export function employeeIdFromLeavePath(path: string): string | null {
  return /^leave-evidence\/([0-9a-f-]{36})\/[^/]+\/[^/]+$/i.exec(path)?.[1] ?? null;
}
