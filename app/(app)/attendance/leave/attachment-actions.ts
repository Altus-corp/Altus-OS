"use server";

import { randomUUID } from "node:crypto";
import { requireUser } from "@/lib/auth/current";
import { rateLimitOrError } from "@/lib/rate-limit";
import { DOCUMENTS_BUCKET, getSupabaseAdmin, storageErrorMessage } from "@/lib/supabase/admin";
import { DUMMY_MODE } from "@/lib/db/dummy-dir";
import {
  checkLeaveFile,
  employeeIdFromLeavePath,
  leaveFileMime,
  leaveObjectPrefix,
  safeLeaveObjectName,
} from "@/lib/attendance/leave-evidence";

type Result<T> = ({ ok: true } & T) | { ok: false; error: string };

export async function createLeaveUploadUrl(input: { fileName: string; size: number }): Promise<Result<{
  direct: boolean;
  bucket: string;
  path: string;
  token: string | null;
}>> {
  const me = await requireUser();
  const limited = rateLimitOrError(me.id, "write");
  if (limited) return limited;
  const check = checkLeaveFile({ name: input.fileName, size: input.size });
  if (!check.ok) return check;

  const path = `${leaveObjectPrefix(me.id)}/${randomUUID()}/${safeLeaveObjectName(input.fileName)}`;
  if (DUMMY_MODE) return { ok: true, direct: false, bucket: DOCUMENTS_BUCKET, path, token: null };

  try {
    const { data, error } = await getSupabaseAdmin().storage.from(DOCUMENTS_BUCKET).createSignedUploadUrl(path);
    if (error || !data) return { ok: false, error: storageErrorMessage(error?.message ?? "Could not start upload.") };
    return { ok: true, direct: true, bucket: DOCUMENTS_BUCKET, path, token: data.token };
  } catch (error) {
    return { ok: false, error: storageErrorMessage(error instanceof Error ? error.message : String(error)) };
  }
}

export async function uploadLeaveFileDirect(form: FormData): Promise<Result<{ path: string }>> {
  const me = await requireUser();
  if (!DUMMY_MODE) return { ok: false, error: "Reload and try the upload again." };
  const file = form.get("file");
  const path = String(form.get("path") ?? "");
  if (!(file instanceof File)) return { ok: false, error: "No file provided." };
  const check = checkLeaveFile(file);
  if (!check.ok) return check;
  if (employeeIdFromLeavePath(path) !== me.id) return { ok: false, error: "Invalid upload target." };
  const { putObject } = await import("@/lib/storage/objects");
  const result = await putObject(
    DOCUMENTS_BUCKET,
    path,
    Buffer.from(await file.arrayBuffer()),
    leaveFileMime(file.name) ?? "application/octet-stream",
  );
  return result.ok ? { ok: true, path } : { ok: false, error: result.error };
}
