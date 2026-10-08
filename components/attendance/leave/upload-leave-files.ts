"use client";

import { getSupabaseClient } from "@/lib/supabase/browser";
import { createLeaveUploadUrl, uploadLeaveFileDirect } from "@/app/(app)/attendance/leave/attachment-actions";
import { checkLeaveFile, type LeaveAttachmentKind, type LeaveUploadRef } from "@/lib/attendance/leave-evidence";

export async function uploadLeaveFiles(files: File[], kind: LeaveAttachmentKind): Promise<LeaveUploadRef[]> {
  const refs: LeaveUploadRef[] = [];
  for (const file of files) {
    const check = checkLeaveFile(file);
    if (!check.ok) throw new Error(check.error);
    const signed = await createLeaveUploadUrl({ fileName: file.name, size: file.size });
    if (!signed.ok) throw new Error(signed.error);
    if (signed.direct && signed.token) {
      const { error } = await getSupabaseClient().storage.from(signed.bucket).uploadToSignedUrl(
        signed.path,
        signed.token,
        file,
        { contentType: file.type || "application/octet-stream" },
      );
      if (error) throw new Error(`Could not upload “${file.name}”: ${error.message}`);
    } else {
      const form = new FormData();
      form.set("file", file);
      form.set("path", signed.path);
      const result = await uploadLeaveFileDirect(form);
      if (!result.ok) throw new Error(result.error);
    }
    refs.push({ path: signed.path, fileName: file.name, mime: file.type || null, size: file.size, kind });
  }
  return refs;
}
