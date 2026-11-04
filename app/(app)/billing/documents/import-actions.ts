"use server";

import { requireWorkspace } from "@/lib/auth/workspace-access";
import { revalidatePath } from "next/cache";
import {
  parseBillingDocumentsWorkbook,
  commitBillingDocumentsImport,
  type CommitBillingImportResult,
} from "@/lib/billing/bulk-import";
import type { BillingImportPreview } from "@/lib/billing/bulk-import-types";
import type { BillingActor } from "@/lib/billing/documents";

const LIST_PATH = "/billing/documents";

async function actor(): Promise<BillingActor> {
  const me = await requireWorkspace("billing");
  return { id: me.id, email: me.email, name: me.name };
}

export async function previewBillingDocumentsImport(formData: FormData): Promise<BillingImportPreview> {
  await actor();
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return {
      rows: [],
      groupedDocumentsCount: 0,
      totalAmount: 0,
      totalTax: 0,
      validCount: 0,
      errorCount: 0,
      fatal: "No file uploaded.",
    };
  }

  const bytes = await file.arrayBuffer();
  return parseBillingDocumentsWorkbook(bytes);
}

export async function commitBillingDocumentsImportAction(formData: FormData): Promise<CommitBillingImportResult> {
  const me = await actor();
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return { ok: false, documentsCreated: 0, linesCreated: 0, allocatedDocNumbers: [], error: "No file uploaded." };
  }

  const bytes = await file.arrayBuffer();
  const preview = await parseBillingDocumentsWorkbook(bytes);
  if (preview.fatal) {
    return { ok: false, documentsCreated: 0, linesCreated: 0, allocatedDocNumbers: [], error: preview.fatal };
  }

  const result = await commitBillingDocumentsImport(preview.rows, me);
  if (result.ok) {
    revalidatePath(LIST_PATH);
  }
  return result;
}
