import "server-only";
import { getObjectBytes } from "@/lib/storage/objects";
import { DOCUMENTS_BUCKET } from "@/lib/supabase/admin";
import { storedLogoPath } from "@/lib/billing/logo-ref";
import type { InvoiceViewModel } from "@/lib/billing/view-model";

/**
 * An uploaded billing logo ("storage:…") as a data: URL, so a page, the PDF
 * and the sheet renderer can draw it without a public link to the bucket.
 * Any other value (a /public path, null) is returned unchanged. A missing or
 * unreadable object degrades to null — the document then prints the name.
 */
export async function inlineStoredLogo(ref: string | null | undefined): Promise<string | null> {
  const path = storedLogoPath(ref);
  if (!path) return ref?.trim() || null;
  try {
    const bytes = await getObjectBytes(DOCUMENTS_BUCKET, path);
    if (!bytes) return null;
    const mime = /\.png$/i.test(path) ? "image/png" : "image/jpeg";
    return `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
  } catch {
    return null;
  }
}

/** The view model with an uploaded seller logo inlined. */
export async function withInlineLogo(vm: InvoiceViewModel): Promise<InvoiceViewModel> {
  if (!storedLogoPath(vm.seller.logoUrl)) return vm;
  return { ...vm, seller: { ...vm.seller, logoUrl: await inlineStoredLogo(vm.seller.logoUrl) } };
}
