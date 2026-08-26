import "server-only";
import { assembleMonthInputs, computeForRow } from "./generate";
import { myRuns } from "@/lib/queries/salary";
import { mySalaryBreakup } from "@/lib/queries/salary-breakup";
import { isHourlyShift, asWorkerType, type WorkerType } from "@/lib/attendance/worker-type";
import { localDateString } from "@/lib/format";

/**
 * MY SALARY — what one employee sees about their OWN pay.
 *
 * ── WHY THIS EXISTS ────────────────────────────────────────────────────────
 * The page used to read `salary_breakup` alone — a mirror table written only
 * when an admin clicks Generate Salary. That made it show real rows produced by
 * STALE logic, which is worse than showing nothing: August rows read
 * `present = 0` beside `final_working_days = 5`, `worked_hours = null`, and a
 * figure computed the old day-based way. Plausible, and wrong.
 *
 * ── THREE TIERS, NEWEST FIRST ──────────────────────────────────────────────
 *   1. THE OPEN MONTH   → computed live, right now, through the same
 *      `assembleMonthInputs` + `computeForRow` that Generate Salary uses. The
 *      page and the payslip therefore cannot disagree, and the current month is
 *      never blank waiting on somebody to press a button.
 *   2. CLOSED MONTHS    → the stored `salary_runs` row. A payslip has to keep
 *      saying what it said on the day it was paid; re-deriving it later would
 *      read today's attendance and today's rate, both of which move.
 *   3. OLDER STILL      → the legacy `salary_breakup` row, read-only. Runs only
 *      go back to 2026-04 while the breakup table has 2026-01 onward; without
 *      this tier an employee silently loses months of their own history.
 *
 * A month is only ever taken from ONE tier — the first that has it.
 */

/** One month of an employee's own pay, whichever tier it came from. */
export interface MySalaryMonth {
  /** "2026-08" */
  month: string;
  /** "August 2026" */
  label: string;
  designation: string | null;
  companyName: string | null;
  /** Where the figures came from — drives the "live" badge on the card. */
  source: "live" | "run" | "legacy";

  // Money. `base + overtimeAmount === gross`, always.
  monthlyCtc: number;
  baseAmount: number;
  overtimeAmount: number;
  gross: number;
  pt: number;
  advance: number;
  previousPending: number;
  finalPayment: number;
  salaryGiven: number | null;
  paid: boolean;

  // Hours — populated for the hourly shifts; null for everyone else.
  hourly: boolean;
  workedHours: number | null;
  targetHours: number | null;
  overtimeHours: number;
  hourlyRate: number | null;

  // Days — the classic view, for worker types whose pay does not track hours.
  present: number;
  absent: number;
  halfDay: number;
  finalWorkingDays: number;
  daysInMonth: number;
  remarks: string | null;
}

const num = (v: string | number | null | undefined): number =>
  v == null ? 0 : Number(v) || 0;

function monthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, 1)).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** The month currently in progress, in the company's timezone. */
export function currentMonthKey(now: Date = new Date()): string {
  return localDateString("Asia/Kolkata", now).slice(0, 7);
}

/**
 * Compute the OPEN month live for one employee.
 *
 * `assembleMonthInputs` builds the whole org's inputs in a handful of batched
 * queries and we keep one row — the same cost the admin salary screen already
 * pays. Returns null when the employee has no row (no salary profile yet), which
 * the caller treats as "no live month", never as zero pay.
 *
 * Fail-soft: a live computation that throws must not take down a page whose
 * remaining months are perfectly readable.
 */
async function liveMonth(
  employeeId: string,
  month: string,
  hourly: boolean,
): Promise<MySalaryMonth | null> {
  // BOTH the assembly and the per-row computation sit inside the guard. The
  // docstring above promises a throw here can never take the page down, and
  // computeForRow throws on a malformed row just as readily as the query does.
  let row: Awaited<ReturnType<typeof assembleMonthInputs>>[number] | undefined;
  let b: ReturnType<typeof computeForRow>;
  try {
    const rows = await assembleMonthInputs(month);
    row = rows.find((r) => r.employeeId === employeeId);
    if (!row) return null;
    b = computeForRow(row);
  } catch (err) {
    console.error("[my-salary] live compute failed for", month, err);
    return null;
  }
  const overtimeAmount = b.overtimeAmount ?? 0;

  return {
    month,
    label: monthLabel(month),
    designation: null,
    companyName: null,
    source: "live",
    monthlyCtc: b.monthlyCtc || row.annualCtc / 12,
    // The base is the gross MINUS overtime, so the two lines on screen always
    // add back up to the gross rather than double-counting it.
    baseAmount: b.gross - overtimeAmount,
    overtimeAmount,
    gross: b.gross,
    pt: b.pt,
    advance: b.advances,
    previousPending: b.pendingBalanceIn,
    finalPayment: b.net,
    salaryGiven: null,
    paid: false,
    hourly,
    workedHours: b.workedHours ?? null,
    targetHours: b.targetHours ?? null,
    overtimeHours: b.overtimeHours ?? 0,
    hourlyRate: b.hourlyRate ?? null,
    present: b.payableDays,
    absent: 0,
    halfDay: 0,
    finalWorkingDays: b.effectiveDays,
    daysInMonth: row.daysInMonth,
    remarks: null,
  };
}

/**
 * Every month of this employee's pay, newest first.
 *
 * `workerType` decides only how the month is PRESENTED (hours vs days) — never
 * what it is worth. The money always comes from the payroll engine.
 */
export async function loadMySalaryMonths(
  employeeId: string,
  workerType: string | null | undefined,
  now: Date = new Date(),
): Promise<MySalaryMonth[]> {
  const wt: WorkerType = asWorkerType(workerType);
  const hourly = isHourlyShift(wt);
  const open = currentMonthKey(now);

  // The two stored tiers load independently. If one fails — a column the DB has
  // not been migrated for yet, a stale pooled connection — it costs only its own
  // months and the remaining tiers still render. The merge below already treats
  // an empty tier as "nothing to overwrite", so [] is a complete answer here.
  const [runs, legacy] = await Promise.all([
    myRuns(employeeId).catch((err) => {
      console.error("[my-salary] runs tier failed for", employeeId, err);
      return [];
    }),
    mySalaryBreakup(employeeId).catch((err) => {
      console.error("[my-salary] legacy tier failed for", employeeId, err);
      return [];
    }),
  ]);

  const byMonth = new Map<string, MySalaryMonth>();

  // Tier 3 first, so the better tiers overwrite it rather than the reverse.
  for (const r of legacy) {
    const month = String(r.month).slice(0, 7);
    byMonth.set(month, {
      month,
      label: monthLabel(month),
      designation: r.designation ?? null,
      companyName: r.companyName ?? null,
      source: "legacy",
      monthlyCtc: num(r.monthlyCtc),
      // Legacy rows predate overtime entirely, so everything is base.
      baseAmount: num(r.payableAfterLeave),
      overtimeAmount: 0,
      gross: num(r.payableAfterLeave),
      pt: num(r.pt),
      advance: num(r.advance),
      previousPending: num(r.previousPending),
      finalPayment: num(r.finalPayment),
      salaryGiven: r.salaryGiven == null ? null : num(r.salaryGiven),
      paid: r.paid ?? false,
      hourly: false,
      workedHours: r.workedHours == null ? null : num(r.workedHours),
      targetHours: null,
      overtimeHours: 0,
      hourlyRate: null,
      present: num(r.present),
      absent: num(r.absent),
      halfDay: num(r.halfDay),
      finalWorkingDays: num(r.finalWorkingDays),
      daysInMonth: num(r.daysInMonth),
      remarks: r.remarks ?? null,
    });
  }

  // Tier 2 — the authoritative record of what was generated.
  for (const r of runs) {
    const overtimeAmount = r.overtimeAmount ?? 0;
    byMonth.set(r.month, {
      month: r.month,
      label: monthLabel(r.month),
      designation: r.designationName ?? null,
      companyName: r.payingEntityName ?? null,
      source: "run",
      monthlyCtc: r.annualCtc / 12,
      baseAmount: r.gross - overtimeAmount,
      overtimeAmount,
      gross: r.gross,
      pt: r.pt,
      advance: r.advances,
      previousPending: r.pendingBalanceIn,
      finalPayment: r.netPayable,
      salaryGiven: r.disbursedAmount,
      paid: r.disbursed,
      hourly,
      // NULL on every run generated before the hours engine landed; the view
      // simply omits the hours block rather than printing a confident 0h.
      workedHours: null,
      targetHours: null,
      overtimeHours: r.overtimeHours ?? 0,
      hourlyRate: null,
      present: r.payableDays,
      absent: 0,
      halfDay: 0,
      finalWorkingDays: r.payableDays - r.lateDeductionDays,
      daysInMonth: r.daysInMonth,
      remarks: null,
    });
  }

  // Tier 1 — the open month always wins.
  const live = await liveMonth(employeeId, open, hourly);
  if (live) {
    const prior = byMonth.get(open);
    byMonth.set(open, {
      ...live,
      // Keep the identity + disbursement facts a stored run knows and a live
      // computation cannot: whether this month has already been paid out.
      designation: prior?.designation ?? live.designation,
      companyName: prior?.companyName ?? live.companyName,
      salaryGiven: prior?.salaryGiven ?? null,
      paid: prior?.paid ?? false,
    });
  }

  return [...byMonth.values()].sort((a, b) => b.month.localeCompare(a.month));
}
