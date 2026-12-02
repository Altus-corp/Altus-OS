import { NextResponse } from "next/server";
import { refreshSalaryMonth, type MonthRefreshResult } from "@/lib/salary/refresh-run";
import { currentMonthKeyOf, previousMonthKey } from "@/lib/salary/period";

/**
 * Daily salary recalculation (approved 2026-12-02).
 *
 * Keeps the stored salary figures current with attendance, leave, holidays and
 * pay settings, so nobody has to press "Recalculate" for a figure to be right.
 * Recalculates the previous month (the one being paid) and the current month, for
 * everyone, using the same writer as the admin's "Refresh … salary" button. That
 * writer never changes `disbursed`, `disbursed_amount` or `approved_by_id`, so
 * payments already recorded are untouched.
 *
 * Auth: `Authorization: Bearer <CRON_SECRET>` (Vercel Cron sets it).
 * Kill switch: SALARY_RECALC_OFF=true makes the job a no-op.
 * Schedule: see vercel.json (daily, 03:00 IST).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function run(request: Request): Promise<NextResponse> {
  const expected = process.env.CRON_SECRET;
  if (!expected || request.headers.get("authorization") !== `Bearer ${expected}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (process.env.SALARY_RECALC_OFF === "true") {
    return NextResponse.json({ ok: true, skipped: "SALARY_RECALC_OFF is set" });
  }

  const now = new Date();
  const months = [previousMonthKey(currentMonthKeyOf(now)), currentMonthKeyOf(now)];

  const results: Record<string, MonthRefreshResult | { error: string }> = {};
  for (const month of months) {
    try {
      results[month] = await refreshSalaryMonth(month, now);
    } catch (err) {
      // Log and keep going: a failure in one month must not stop the other.
      console.error("[salary-recalc] month failed", month, err);
      results[month] = { error: err instanceof Error ? err.message : "unknown error" };
    }
  }

  const failed = Object.values(results).some((r) => "error" in r || (r as MonthRefreshResult).failed > 0);
  return NextResponse.json({ ok: !failed, months, results }, { status: failed ? 500 : 200 });
}

export async function GET(request: Request) {
  return run(request);
}

export async function POST(request: Request) {
  return run(request);
}
