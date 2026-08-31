import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";

/**
 * HAND-HOLDING · AUTO-DELETE sweep (migration 0220).
 *
 * Removes a participant once their engagement is genuinely over. THREE things
 * must all be true — this is the whole contract, and no two of them are enough:
 *
 *   1. the participant's BATCH HAS ENDED,
 *   2. the participant's OWN END DATE HAS PASSED, and
 *   3. auto-delete is ENABLED on that row.
 *
 * A passed end date alone never deletes anybody. Somebody who finished early
 * inside a batch that is still running stays until the batch itself is done.
 *
 * WHAT "THE BATCH HAS ENDED" MEANS. Batches are not rows anywhere — a batch is
 * a (product, batch number) pair written on the participants who belong to it,
 * so the only honest reading of "ended" is: nobody in that batch is still
 * running. A batch-mate whose end date is in the future keeps the batch open;
 * so does one with NO end date, because an unknown end is not a passed one.
 *
 * SCOPED TO origin = 'participants' on BOTH sides. DropDown Master rows carry a
 * batch number and never carry dates, so leaving them in the batch scan would
 * make every batch look permanently open (their null end date reads as "still
 * running") and this sweep would delete nothing, ever.
 *
 * NO BATCH, NO SWEEP. Retainer and Eco System have no batches, so condition 1
 * can never be satisfied for them and they are never auto-deleted. That is the
 * literal rule, and it errs toward keeping data.
 *
 * Manual deletion is untouched and unrelated — see deleteParticipant, which is
 * permission-checked and offers an Undo. This one is a scheduled sweep with no
 * Undo, which is exactly why the conditions are this narrow.
 *
 * Dates resolve in Asia/Kolkata, like the rest of the app: the sweep runs on
 * the team's calendar day, not the server's UTC one.
 *
 * Dry run: add ?dry=1 to see what WOULD be deleted, changing nothing.
 * Auth: `Authorization: Bearer <CRON_SECRET>` (Vercel Cron sets this).
 * Scheduled daily in vercel.json.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface SweptRow {
  id: string;
  name: string;
  section: string | null;
  batch_no: string | null;
  end_date: string | null;
}

/** Today, on the team's calendar. */
const TODAY = sql`(now() AT TIME ZONE 'Asia/Kolkata')::date`;

/**
 * The rows that satisfy all three conditions. Shared by the dry run and the
 * delete so the preview can never describe a different set than the sweep acts
 * on.
 */
const ELIGIBLE = sql`
  SELECT c.id, c.name, c.section, c.batch_no, c.end_date
    FROM pa_entries c
   WHERE c.origin = 'participants'
     AND c.auto_delete_after_end_date          -- 3. enabled on this row
     AND c.end_date IS NOT NULL
     AND c.end_date < ${TODAY}                 -- 2. this row's end date passed
     AND c.section IS NOT NULL
     AND c.batch_no IS NOT NULL
     AND NOT EXISTS (                          -- 1. nobody in the batch is left
           SELECT 1
             FROM pa_entries s
            WHERE s.origin = 'participants'
              AND s.section = c.section
              AND s.batch_no = c.batch_no
              AND (s.end_date IS NULL OR s.end_date >= ${TODAY})
         )
`;

async function handle(request: Request): Promise<NextResponse> {
  // Constant-shape rejection — never reveal whether CRON_SECRET is set.
  const expected = process.env.CRON_SECRET;
  const header = request.headers.get("authorization");
  if (!expected || header !== `Bearer ${expected}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const dry = new URL(request.url).searchParams.get("dry") === "1";

  try {
    if (dry) {
      const rows = (await db.execute(ELIGIBLE)) as unknown as SweptRow[];
      return NextResponse.json({ ok: true, dryRun: true, wouldDelete: rows.length, rows });
    }

    // One statement: the eligibility scan and the delete see the same snapshot,
    // so a row cannot become ineligible between being chosen and being removed.
    // pa_calls hangs off pa_entries with ON DELETE CASCADE and goes with it.
    const deleted = (await db.execute(sql`
      DELETE FROM pa_entries e
       WHERE e.id IN (${ELIGIBLE})
      RETURNING e.id, e.name, e.section, e.batch_no, e.end_date
    `)) as unknown as SweptRow[];

    // Logged because there is no Undo behind this. If somebody asks tomorrow
    // where a participant went, the answer has to exist somewhere.
    if (deleted.length > 0) {
      console.info(
        "[cron/hh-auto-delete] swept",
        deleted.length,
        deleted.map((r) => `${r.name} · ${r.section ?? "—"} batch ${r.batch_no ?? "—"} ended ${r.end_date}`),
      );
    }

    return NextResponse.json({ ok: true, deleted: deleted.length, rows: deleted });
  } catch (err) {
    console.error("[cron/hh-auto-delete] failed", err);
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}

export async function GET(request: Request): Promise<NextResponse> {
  return handle(request);
}
export async function POST(request: Request): Promise<NextResponse> {
  return handle(request);
}
