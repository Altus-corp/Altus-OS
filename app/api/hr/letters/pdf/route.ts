import { requireUser } from "@/lib/auth/current";
import { isHrStaff } from "@/lib/hr/access";
import { apiViewDenial } from "@/lib/permissions/api-guard";
import { rateLimitOrError } from "@/lib/rate-limit";
import { getLetter } from "@/lib/hr/letters/registry";
import type { ContentKind } from "@/lib/hr/letters/rich";
import { normalizeGender, type Gender } from "@/lib/hr/pronouns";
import { afterResponse } from "@/lib/after";
import { recordLetterEvent } from "@/lib/hr/letters/send-tracking";

export const dynamic = "force-dynamic";

/** A safe, quoted-string filename for Content-Disposition (no header injection). */
function safePdfName(raw: string | undefined): string {
  const base = (raw || "letter").replace(/[^a-zA-Z0-9._-]/g, "-").slice(0, 80) || "letter";
  return base.endsWith(".pdf") ? base : `${base}.pdf`;
}

interface LetterPdfBody {
  key?: string;
  entity?: string;
  values?: Record<string, string>;
  date?: string;
  /** Candidate gender — resolves pronoun/salutation tokens for structured PDFs. */
  gender?: Gender;
  /** When "rich", render `bodyHtml` via headless Chromium instead of pdfkit. */
  contentKind?: ContentKind;
  /** The free-form TipTap HTML for a rich letter (required when rich). */
  bodyHtml?: string;
  /** Optional uploaded scanned-signature image (data URL) for the sign-off. */
  signatureImage?: string;
  /** WHO signs, when HR picked explicitly in the editor. Omitted -> the
   *  template's own rule. Threaded so an exported PDF matches the preview. */
  signatory?: "director" | "hr";
  /** Shrink the letter step by step until it fits one A4 page. */
  fitOnePage?: boolean;
  /** The employee the letter is for, when one is attached in the editor —
   *  recorded as a DOWNLOAD on their HR Record letter tracker. */
  employeeId?: string;
}

/**
 * POST /api/hr/letters/pdf — render a filled HR letter to a downloadable PDF on
 * the selected paying-entity letterhead. Auth-gated. Its only write is a
 * DOWNLOAD event for the attached employee's letter tracker (after the response).
 * The heavy pdfkit renderer is imported LAZILY so it stays server-runtime only.
 */
export async function POST(req: Request): Promise<Response> {
  // AUTHZ: HR letters are an HR-STAFF function. This route previously gated on
  // requireUser() only, so ANY authenticated employee could POST arbitrary
  // `bodyHtml` (contentKind:"rich") and have it rendered in server-side headless
  // Chromium — an SSRF + private-file-read + Chromium-DoS hole (the rich path is
  // the crown jewel). Match the sibling issue/email routes: require HR staff, and
  // rate-limit (Chromium is the heaviest op in the app).
  let me;
  try {
    me = await requireUser();
  } catch {
    return new Response("Unauthorized", { status: 401 });
  }
  // The MODULE gate, before the HR-staff gate below. `isHrStaff` admits the
  // whole department; the matrix is what lets an administrator revoke Letters
  // from one person inside it.
  const denial = await apiViewDenial(req);
  if (denial) return denial;

  const limited = rateLimitOrError(me.id, "write");
  if (limited) return new Response("Too many requests", { status: 429 });
  if (!(await isHrStaff(me))) {
    return new Response("Forbidden", { status: 403 });
  }

  let body: LetterPdfBody;
  try {
    body = (await req.json()) as LetterPdfBody;
  } catch {
    return new Response("Invalid JSON body", { status: 400 });
  }

  // Record a successful download for the attached employee, after the PDF is
  // on its way (never slows or fails the download). Only real letter keys.
  const actorId = me.id;
  const noteDownload = (key: string | undefined) => {
    if (!key || !getLetter(key) || typeof body.employeeId !== "string") return;
    const recipientEmployeeId = body.employeeId;
    afterResponse(() => recordLetterEvent({ kind: "downloaded", letterKey: key, recipientEmployeeId, actorId }));
  };

  /* ---- Rich ("Edit freely") letters → headless-Chromium renderer ---- */
  if (body.contentKind === "rich" && body.bodyHtml) {
    try {
      const { renderRichLetterPdf } = await import("@/lib/hr/letters/render-rich");
      const pdf = await renderRichLetterPdf({
        entity: body.entity ?? "",
        bodyHtml: body.bodyHtml,
        fitOnePage: body.fitOnePage === true,
      });
      const filename = safePdfName(body.key);
      noteDownload(body.key);
      return new Response(new Uint8Array(pdf), {
        headers: {
          "content-type": "application/pdf",
          "content-disposition": `attachment; filename="${filename}"`,
        },
      });
    } catch {
      return new Response("Failed to render PDF", { status: 500 });
    }
  }

  /* ---- Structured letters → existing pdfkit renderer (unchanged) ---- */
  const template = body.key ? getLetter(body.key) : undefined;
  if (!template) return new Response("Unknown letter", { status: 404 });

  try {
    const { renderLetterPdf } = await import("@/lib/hr/letters/pdf");
    const pdf = await renderLetterPdf({
      template,
      entity: body.entity ?? null,
      values: body.values ?? {},
      date: body.date,
      gender: normalizeGender(body.gender),
      signatureImage: body.signatureImage,
      signatory: body.signatory,
      fitOnePage: body.fitOnePage === true,
    });
    const filename = safePdfName(template.key);
    noteDownload(template.key);
    return new Response(new Uint8Array(pdf), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch {
    return new Response("Failed to render PDF", { status: 500 });
  }
}
