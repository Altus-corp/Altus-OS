// Load the HR policy holiday calendar into the `holidays` table — the list the
// ATTENDANCE GRADER actually reads.
//
// ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
// The app kept the company's notified holiday calendar in FOUR places:
//
//   1. `holidays`               — Admin Panel (/admin/holidays).      GRADED ✅
//   2. `event_holidays`         — Monthly Events Master.              GRADED ✅
//   3. lib/hr/holidays-2026.ts  — the HR policy list (/hr/holidays).  NOT GRADED ❌
//   4. scripts/seed-events-holidays.ts — a seeder for (2).
//
// (3) is the list employees are shown as company policy, but nothing ever fed
// it into (1) or (2). The result: of the 21 notified CY2026 holidays, only five
// were visible to grading, so days like Gandhi Jayanti and Diwali were graded
// ABSENT and docked pay, and the "Upcoming Holidays" card skipped straight past
// them to the following January.
//
// This script closes that by making (3) a SOURCE for (1). It does not add a
// fourth read path to the grader — the Admin Panel list stays the one an admin
// edits, and this only fills in what policy already promised.
//
// ── SAFETY ──────────────────────────────────────────────────────────────────
//   · FUTURE DATES ONLY. Anything on or before today is skipped, so already
//     graded months — and any salary already computed from them — are never
//     retroactively rewritten.
//   · IDEMPOTENT. `holidays.holiday_date` is UNIQUE and the insert is
//     ON CONFLICT DO NOTHING, so re-running adds nothing and edits nothing.
//     An admin who has since renamed or deactivated a date keeps their version.
//   · DRY-RUN BY DEFAULT. Prints the plan and writes nothing without --apply.
//
// Usage:
//   pnpm tsx --env-file=.env.local scripts/import-policy-holidays.ts          # preview
//   pnpm tsx --env-file=.env.local scripts/import-policy-holidays.ts --apply  # write

import { db } from "@/lib/db";
import { holidays } from "@/db/schema";
import { HOLIDAYS_2026 } from "@/lib/hr/holidays-2026";

const APPLY = process.argv.includes("--apply");

/** Today in IST, yyyy-mm-dd — the cutoff below which nothing is touched. */
function istToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function ymd(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

async function main() {
  const today = istToday();
  console.log(`Today (IST): ${today}`);
  console.log(`Mode: ${APPLY ? "APPLY (will write)" : "DRY RUN (no writes)"}\n`);

  const candidates = HOLIDAYS_2026.map((h) => ({
    date: ymd(2026, h.month, h.dayNum),
    // The policy name carries qualifiers like "(National Holiday)"; keep the
    // label as written so /admin/holidays matches the policy page verbatim.
    label: h.name,
  })).sort((a, b) => a.date.localeCompare(b.date));

  const future = candidates.filter((c) => c.date > today);
  const past = candidates.length - future.length;

  const existing = new Set(
    (await db.select({ d: holidays.holidayDate }).from(holidays)).map((r) => r.d),
  );

  const toInsert = future.filter((c) => !existing.has(c.date));
  const alreadyThere = future.filter((c) => existing.has(c.date));

  console.log(`Policy holidays in CY2026 : ${candidates.length}`);
  console.log(`  skipped (on/before today): ${past}`);
  console.log(`  already in holidays table: ${alreadyThere.length}`);
  console.log(`  TO INSERT                : ${toInsert.length}\n`);

  if (alreadyThere.length) {
    console.log("Already present (left untouched):");
    for (const c of alreadyThere) console.log(`  = ${c.date}  ${c.label}`);
    console.log("");
  }

  if (!toInsert.length) {
    console.log("Nothing to insert.");
    return;
  }

  console.log("Will insert:");
  for (const c of toInsert) console.log(`  + ${c.date}  ${c.label}`);

  if (!APPLY) {
    console.log("\nDRY RUN — nothing written. Re-run with --apply to insert.");
    return;
  }

  const res = await db
    .insert(holidays)
    .values(toInsert.map((c) => ({ holidayDate: c.date, label: c.label, isActive: true })))
    .onConflictDoNothing({ target: holidays.holidayDate })
    .returning({ d: holidays.holidayDate });

  console.log(`\nInserted ${res.length} holiday row(s).`);
  console.log(
    "Attendance will grade these as Holiday from the next page load; no cache to clear.",
  );
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error("IMPORT FAILED:", e instanceof Error ? e.message : e);
    process.exit(1);
  });
