import "server-only";
import { and, between, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { attendanceLogs, employees, salaryBreakup, salaryProfiles } from "@/db/schema";
import { weekKeyOf } from "@/lib/attendance/hours-rule";
import {
  resolveEffectiveConfig,
  type EffectiveAttendanceConfig,
} from "@/lib/attendance/effective-config";
import { reconcileMonth, monthKeyOf } from "@/lib/attendance/hour-balance";
import { getOrgSettings } from "@/lib/queries/org-settings";
import {
  getEmployeeMonthStatus,
  withProfileTarget,
  NOT_JOINED_CODE,
  type DayRow,
  type EmployeeMonthStatus,
} from "@/lib/queries/attendance-status";
import {
  summarize,
  type AttendanceSummary,
  type SummaryDay,
} from "@/lib/attendance/summary";
import { mondayOf, currentWeekStart, istYmd } from "@/lib/weekly-goals/week";

/**
 * Self-view attendance summary — the personal "how am I doing / how much salary
 * did I lose" numbers Sir wants every employee to see on their punch screen.
 *
 * We DON'T re-query raw punches for the graded picture: we lean entirely on
 * `getEmployeeMonthStatus` (which already folds punches → graded per-day rows)
 * for the current and prior months, then feed the shared pure `summarize`
 * engine. On top of that graded base this module layers the hours picture
 * (worked vs due), the "days forgiven" figures, and the remote-work day counts —
 * each from the SAME source of truth the salary engine and the punch flow use,
 * so the KPI bar can never quietly disagree with the payslip.
 */

/** Codes that are NOT an expected working day: weekly off, holiday, approved
 *  leave, comp-off. They don't count toward the working-day denominator, don't
 *  earn marks, and are skipped by `summarize`. */
const OFF_CODES = new Set(["W/O", "H", "PL", "CO", "LWP"]);

/** Remote work modes stored on `attendance_logs.work_mode` (migration 0127).
 *  "office" and "other" are deliberately excluded — they are not an
 *  outside-office day. `client_site` is the ONE spelling used everywhere; there
 *  is no "client_side". */
const REMOTE_MODES = ["wfh", "client_site", "field"] as const;

/**
 * One period on the KPI bar: the graded summary plus the hours picture, the
 * forgiveness figures, and the remote-day counts.
 *
 * `AttendanceSummary` is left alone — the salary engine and the report emails
 * read it too, and none of them want these fields. The KPI bar's extras are
 * layered on here instead.
 */
export interface SelfPeriod extends AttendanceSummary {
  /** Target for the WHOLE period: every non-off day in it × the daily target. */
  requiredHours: number;
  /** Target for the days that have already ELAPSED — the benchmark the balance
   *  is measured against, so a Monday morning is not judged against a full week. */
  requiredElapsedHours: number;
  /** requiredHours − workedHours, floored at 0. What is left of the target. */
  hoursToGo: number;
  /** PLUS-MINUS HOURS — worked minus what was due on days already elapsed.
   *  SIGNED: positive is surplus/overtime, negative is hours to recover. */
  hoursBalance: number;
  /** Days worked on a holiday or weekly off (code "HP"), already paid double. */
  extraDaysWorked: number;
  /** Half-days that cost nothing: the 3-per-month allowance plus any the
   *  weekly-hours waiver absorbed. MONTH-SCOPED — the allowance resets monthly —
   *  so a week view reports its containing month's figure. */
  graceDays: number;
  /** Days an admin explicitly waived off (salary_breakup.waive_off_days). */
  condonedDays: number;
  /** Approved days away from the office, by mode (attendance_logs.work_mode). */
  wfhDays: number;
  fieldDays: number;
  clientSiteDays: number;
}

/** The four selectable periods. A named union rather than `keyof` the summary,
 *  so callers can enumerate the periods without picking up non-period keys. */
export type SelfPeriodKey = "thisWeek" | "thisMonth" | "lastMonth" | "last3Months";

export interface SelfAttendanceSummary {
  thisWeek: SelfPeriod;
  thisMonth: SelfPeriod;
  lastMonth: SelfPeriod;
  /** Rolling trend: this month-to-date + the two prior full months, evaluated
   *  as ONE span so the weekly waiver stays intact across month borders. */
  last3Months: SelfPeriod;

  // ── WHICH MONTH THESE NUMBERS DESCRIBE ───────────────────────────────────
  // The tiles used to be able to say only "this month" because the anchor was
  // always today. It is now whatever month the page's selector is on, so the
  // labels have to travel with the numbers — a tile reading "This Month" over
  // June's figures is worse than no tile.
  /** yyyy-mm the `thisMonth` tile describes. */
  month: string;
  /** "August 2026". */
  monthLabel: string;
  /** yyyy-mm the `lastMonth` tile describes (the month before `month`). */
  prevMonth: string;
  prevMonthLabel: string;
  /** "3 months to Aug 2026" — what `last3Months` actually spans. */
  trailingLabel: string;
  /** Is `month` the live month? False ⇒ the week period is not inside it. */
  isCurrentMonth: boolean;
}

/**
 * The summary PLUS the graded month it was built from.
 *
 * The attendance page needs both, and reading the month twice (once here, once
 * for the calendar) is four duplicate queries on the app's hottest page — the
 * punch rows, the holiday set, the approved leaves and the comp-off maps. The
 * loader hands its own copy back instead.
 */
export interface SelfAttendanceResult {
  summary: SelfAttendanceSummary;
  /** The anchor month, already graded. Reuse it; do not re-read it. */
  monthStatus: EmployeeMonthStatus;
  /**
   * THIS employee's resolved schedule and targets — including a custom weekly
   * target, wherever it is stored.
   *
   * Handed back for the same reason the graded month is: the page used to
   * resolve its own config from whatever employee row it happened to be
   * holding, which did not carry the pay-side weekly target. A 30-hour
   * part-timer therefore saw "27h" on their schedule card while the KPI bar
   * beside it had already graded them against 30. One resolution, one answer.
   */
  config: EffectiveAttendanceConfig;
}

/** (year, month 1-12) shifted back `n` calendar months, wrap-safe. */
function monthBack(year: number, month: number, n: number): { year: number; month: number } {
  const idx = year * 12 + (month - 1) - n;
  return { year: Math.floor(idx / 12), month: (idx % 12) + 1 };
}

/** A day counts toward the FULL-month working-day denominator when it is a real,
 *  joined, non-off day (Present/Absent/Half/Incomplete/Holiday-worked). */
function isWorkingDay(row: DayRow): boolean {
  return row.code !== NOT_JOINED_CODE && !OFF_CODES.has(row.code);
}

/** A day the employee is EXPECTED to work: not a weekly off, not a holiday, not
 *  leave, not before joining. This is the denominator that makes "Effective Days
 *  Worked" and the hours target exclude holidays and weekly offs. */
function isRequiredDay(row: DayRow): boolean {
  return !row.isWeeklyOff && !OFF_CODES.has(row.code) && row.code !== NOT_JOINED_CODE;
}

/** Map a graded month-status row onto the pure summary engine's per-day shape.
 *  Off / holiday / leave / pre-join days are marked `offDay` so `summarize`
 *  excludes them from working days and from the mark tallies. */
function toSummaryDay(row: DayRow, todayIso: string): SummaryDay {
  const offDay =
    row.isWeeklyOff || OFF_CODES.has(row.code) || row.code === NOT_JOINED_CODE;
  return {
    date: row.logDate,
    weekKey: mondayOf(row.logDate),
    offDay,
    elapsed: row.logDate <= todayIso,
    result: {
      // `summarize` only reads `result` for non-off, elapsed days; the pre-join
      // sentinel "–" is always offDay, so this cast is safe.
      code: row.code as SummaryDay["result"]["code"],
      dayValue: row.dayValue,
      late: row.late,
      leftEarly: row.leftEarly,
      lateWaived: row.lateWaived,
      workedMinutes: row.workedMinutes,
    },
  };
}

/** Per-day rupee rate for a month: monthlyGross ÷ that month's full working-day
 *  count. Returns 0 when there's no CTC or no working days (never divide-by-0). */
function perDayRateFor(days: DayRow[], monthlyGross: number): number {
  const workingDays = days.filter(isWorkingDay).length;
  if (monthlyGross <= 0 || workingDays <= 0) return 0;
  return monthlyGross / workingDays;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Distinct remote-work DAYS in [from,to], counted per mode. A day is counted
 *  once per mode even if it carries both an in- and an out-punch. */
type RemoteRow = { logDate: string; workMode: string | null };
function remoteCounts(rows: RemoteRow[], from: string, to: string) {
  const wfh = new Set<string>();
  const field = new Set<string>();
  const clientSite = new Set<string>();
  for (const r of rows) {
    if (!r.workMode || r.logDate < from || r.logDate > to) continue;
    if (r.workMode === "wfh") wfh.add(r.logDate);
    else if (r.workMode === "field") field.add(r.logDate);
    else if (r.workMode === "client_site") clientSite.add(r.logDate);
  }
  return { wfhDays: wfh.size, fieldDays: field.size, clientSiteDays: clientSite.size };
}

/** `ymd` + n days, UTC so it never drifts across a DST boundary. */
function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** Last day (YYYY-MM-DD) of a given year/month (month 1-12). */
function lastDayOfMonth(year: number, month: number): string {
  const day = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Layer the hours picture, the forgiveness figures and the remote-day counts
 * onto a graded summary.
 *
 * `periodRows` is the WHOLE period (future days included) and drives the target;
 * only elapsed days drive the shortfall. Counting the target from elapsed days
 * alone would make a Monday morning read "0h / 9h" on a six-day week and call it
 * complete by Tuesday.
 */
function enrich(
  base: AttendanceSummary,
  periodRows: DayRow[],
  todayIso: string,
  dailyTargetHours: number,
  remote: { wfhDays: number; fieldDays: number; clientSiteDays: number },
  forgiven: { graceDays: number; condonedDays: number },
): SelfPeriod {
  const requiredDays = periodRows.filter(isRequiredDay);
  const requiredHours = round1(requiredDays.length * dailyTargetHours);
  const requiredElapsedHours = round1(
    requiredDays.filter((d) => d.logDate <= todayIso).length * dailyTargetHours,
  );
  // Signed, and derived ONCE so nothing downstream can disagree about it.
  const hoursBalance = round1(base.workedHours - requiredElapsedHours);

  return {
    ...base,
    requiredHours,
    requiredElapsedHours,
    hoursToGo: round1(Math.max(0, requiredHours - base.workedHours)),
    hoursBalance,
    // "HP" is the code for a day worked on a holiday or weekly off. Counted from
    // the period's own rows so each period answers for itself.
    extraDaysWorked: periodRows.filter((d) => d.code === "HP").length,
    ...forgiven,
    ...remote,
  };
}

/** "2026-08" → "August 2026". */
function monthLabelOf(ym: string): string {
  const [y, m] = ym.split("-").map(Number) as [number, number];
  return new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** "2026-08" → "Aug 2026" — the short form the trailing-window label uses. */
function shortMonthLabelOf(ym: string): string {
  const [y, m] = ym.split("-").map(Number) as [number, number];
  return new Intl.DateTimeFormat("en-IN", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** A "YYYY-MM" the caller can be trusted with, or null. */
export function parseMonthKey(v: string | null | undefined): string | null {
  if (!v || !/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) return null;
  const year = Number(v.slice(0, 4));
  // A sane window: the app's data starts in 2026 and nobody browses to 3000.
  return year >= 2000 && year <= 2100 ? v : null;
}

export interface SelfAttendanceOptions {
  /**
   * The month the page's selector is on, "YYYY-MM". Defaults to the live month,
   * which is exactly what every caller got before this parameter existed.
   *
   * A FUTURE month is clamped back to the live one: there is no attendance to
   * report for a month that has not happened, and a hand-typed `?month=2031-04`
   * must not produce a page of confident zeroes.
   */
  month?: string | null;
}

export async function getSelfAttendanceSummary(
  employeeId: string,
  opts: SelfAttendanceOptions = {},
): Promise<SelfAttendanceSummary> {
  return (await loadSelfAttendance(employeeId, opts)).summary;
}

export async function loadSelfAttendance(
  employeeId: string,
  opts: SelfAttendanceOptions = {},
): Promise<SelfAttendanceResult> {
  const today = istYmd(new Date());
  const liveMonthKey = today.slice(0, 7);

  // ── THE ANCHOR ───────────────────────────────────────────────────────────
  // Everything below is relative to this month rather than to "now", which is
  // the whole of the historical-month feature: the same code path serves August
  // and serves June, so the two can never be computed differently.
  const requested = parseMonthKey(opts.month);
  const anchorMonth = requested && requested <= liveMonthKey ? requested : liveMonthKey;
  const isCurrentMonth = anchorMonth === liveMonthKey;

  const [curYear, curMonth] = anchorMonth.split("-").map(Number) as [number, number];

  // The reference day the month is graded against. For the live month that is
  // today (so future days stay ungraded); for a past month it is that month's
  // last day — the SAME convention `lastMonth` has always been graded with, so
  // browsing to June shows precisely the numbers June's own tiles showed.
  const todayIso = isCurrentMonth ? today : lastDayOfMonth(curYear, curMonth);

  const lastYear = curMonth === 1 ? curYear - 1 : curYear;
  const lastMonthNum = curMonth === 1 ? 12 : curMonth - 1;
  // The month before last — the third slice of the "Last 3 Months" trend.
  const m2 = monthBack(curYear, curMonth, 2);

  // The widest span any period covers — one read for the remote-work days.
  const spanFrom = `${m2.year}-${String(m2.month).padStart(2, "0")}-01`;
  const spanTo = lastDayOfMonth(curYear, curMonth);

  // Salary profile → monthly gross for the rupee reduction. Absent profile ⇒ 0.
  const [profile, emp, remoteRows, thisMonthStatus, lastMonthStatus, m2Status] = await Promise.all([
    db
      .select({ annualCtc: salaryProfiles.annualCtc })
      .from(salaryProfiles)
      .where(eq(salaryProfiles.employeeId, employeeId))
      .limit(1)
      .then((r) => r[0] ?? null),
    db
      .select({
        name: employees.name,
        workerType: employees.workerType,
        weeklyOff: employees.weeklyOff,
        attOfficialStart: employees.attOfficialStart,
        attOfficialEnd: employees.attOfficialEnd,
        attLateAfter: employees.attLateAfter,
        attEarlyBefore: employees.attEarlyBefore,
        attFullDayMinutes: employees.attFullDayMinutes,
        attHalfDayMinutes: employees.attHalfDayMinutes,
        weeklyTargetMinutes: employees.weeklyTargetMinutes,
        // A custom weekly target stored on the pay side (30h rather than 27h).
        // Joined onto the read that was already happening.
        profileWeeklyTargetHours: salaryProfiles.weeklyTargetHours,
      })
      .from(employees)
      .leftJoin(salaryProfiles, eq(salaryProfiles.employeeId, employees.id))
      .where(eq(employees.id, employeeId))
      .limit(1)
      .then((r) => r[0] ?? null),
    // Remote-work days: real check-in punches carrying a work mode. The remote
    // check-in IS an auto-present punch (see api/mobile/attendance/remote), so
    // the mode on the log is the record of where the day was worked — there is
    // no separate approval step in this build to gate on.
    db
      .select({
        logDate: attendanceLogs.logDate,
        workMode: attendanceLogs.workMode,
      })
      .from(attendanceLogs)
      .where(
        and(
          eq(attendanceLogs.employeeId, employeeId),
          between(attendanceLogs.logDate, spanFrom, spanTo),
          inArray(attendanceLogs.workMode, REMOTE_MODES as unknown as string[]),
        ),
      ),
    getEmployeeMonthStatus(employeeId, curYear, curMonth, todayIso),
    // The whole prior month is elapsed — grade it against its last day.
    getEmployeeMonthStatus(
      employeeId,
      lastYear,
      lastMonthNum,
      lastDayOfMonth(lastYear, lastMonthNum),
    ),
    getEmployeeMonthStatus(employeeId, m2.year, m2.month, lastDayOfMonth(m2.year, m2.month)),
  ]);

  const annualCtc = profile ? Number(profile.annualCtc) : 0;
  const monthlyGross = annualCtc > 0 ? annualCtc / 12 : 0;

  // THE EMPLOYEE'S OWN SCHEDULE, from the one resolver the grader and the salary
  // engine already share — so the KPI bar and the payslip agree on what a day is
  // worth for every worker archetype (a part-timer's day is 4.5h, not 9h).
  const org = await getOrgSettings().catch(() => null);
  const cfg = resolveEffectiveConfig(emp ? withProfileTarget(emp) : {}, {
    attLateAfter: org?.attLateAfter ?? null,
    attEarlyBefore: org?.attEarlyBefore ?? null,
    attFullDayHours: org?.attFullDayHours ?? null,
    attHalfDayHours: org?.attHalfDayHours ?? null,
  });
  const dailyTargetHours = round1(cfg.dailyTargetMinutes / 60);

  const remote = (remoteRows ?? []) as RemoteRow[];

  /**
   * GRACE for one month, via the SAME reconciliation the salary engine runs.
   * Both forgiveness routes count: the 3-per-month allowance (`warnedHalfDays`)
   * and half-days the weekly-hours waiver absorbed (`waiverAbsorbedHalfDays`) —
   * which deliberately do not consume a grace slot, so adding them is the only
   * way the employee sees every half-day that cost them nothing.
   */
  const graceForMonth = (rows: DayRow[], monthKey: string): number => {
    const graded = rows
      .filter((d) => monthKeyOf(d.logDate) === monthKey && d.logDate <= todayIso)
      .map((d) => ({
        date: d.logDate,
        weekKey: weekKeyOf(d.logDate),
        code: d.code,
        dayValue: d.dayValue,
        workedMinutes: d.workedMinutes,
        late: d.late,
        leftEarly: d.leftEarly,
      }));
    if (!graded.length) return 0;
    const r = reconcileMonth(graded, {
      month: monthKey,
      weeklyTargetMinutes: cfg.weeklyTargetMinutes,
      waiverThresholdMinutes: cfg.waiverThresholdMinutes,
      workingDaysPerWeek: cfg.workingDaysPerWeek,
    });
    return r.warnedHalfDays + r.waiverAbsorbedHalfDays;
  };

  // CONDONED — days an admin explicitly waived off. Read from salary_breakup,
  // which is where that decision is already recorded. This build keys the
  // breakup on employee NAME (there is no employee_id column), so we match on
  // the name; a rename would silently drop the figure, which is why it is
  // fail-soft — a missing waive-off read costs one number, never the page.
  const condonedByMonth = new Map<string, number>();
  if (emp?.name) {
    try {
      const waived = await db
        .select({ month: salaryBreakup.month, days: salaryBreakup.waiveOffDays })
        .from(salaryBreakup)
        .where(eq(salaryBreakup.employeeName, emp.name));
      for (const w of waived) {
        const key = String(w.month).slice(0, 7);
        condonedByMonth.set(key, (condonedByMonth.get(key) ?? 0) + Number(w.days ?? 0));
      }
    } catch {
      /* fail-soft */
    }
  }
  const condonedFor = (...months: string[]) =>
    months.reduce((n, m) => n + (condonedByMonth.get(m) ?? 0), 0);

  const thisMonthRate = perDayRateFor(thisMonthStatus.days, monthlyGross);
  const lastMonthRate = perDayRateFor(lastMonthStatus.days, monthlyGross);

  const mKey = (y: number, mo: number) => `${y}-${String(mo).padStart(2, "0")}`;
  const monthFrom = `${mKey(curYear, curMonth)}-01`;
  const monthTo = lastDayOfMonth(curYear, curMonth);
  const lastFrom = `${mKey(lastYear, lastMonthNum)}-01`;
  const lastTo = lastDayOfMonth(lastYear, lastMonthNum);

  // ── This month ──
  const thisMonth = enrich(
    summarize(
      thisMonthStatus.days.map((d) => toSummaryDay(d, todayIso)),
      thisMonthRate,
      cfg.dailyTargetMinutes,
    ),
    thisMonthStatus.days,
    todayIso,
    dailyTargetHours,
    remoteCounts(remote, monthFrom, monthTo),
    {
      graceDays: graceForMonth(thisMonthStatus.days, mKey(curYear, curMonth)),
      condonedDays: condonedFor(mKey(curYear, curMonth)),
    },
  );

  // ── Last month ──
  const lastMonth = enrich(
    summarize(
      lastMonthStatus.days.map((d) => toSummaryDay(d, todayIso)),
      lastMonthRate,
      cfg.dailyTargetMinutes,
    ),
    lastMonthStatus.days,
    todayIso,
    dailyTargetHours,
    remoteCounts(remote, lastFrom, lastTo),
    {
      graceDays: graceForMonth(lastMonthStatus.days, mKey(lastYear, lastMonthNum)),
      condonedDays: condonedFor(mKey(lastYear, lastMonthNum)),
    },
  );

  // ── This week (Mon → today) — may straddle last & this month, so draw the
  //    week's days from BOTH loaded statuses. The WHOLE week (Mon–Sun) sets the
  //    target; only elapsed days are graded, so the target does not shrink as
  //    the week goes on. Reduction uses this month's rate. ──
  // For the live month this is the week in progress. For a past month there is
  // no "current" week inside it, so we take that month's LAST week — an honest
  // figure rather than a stale one — and the page hides the tab anyway
  // (`isCurrentMonth` is false), so it is never presented as "this week".
  const weekStart = isCurrentMonth ? currentWeekStart() : mondayOf(todayIso);
  const weekEnd = addDays(weekStart, 6);
  const allWeekRows = [...lastMonthStatus.days, ...thisMonthStatus.days].filter(
    (d) => d.logDate >= weekStart && d.logDate <= weekEnd,
  );
  const weekRows = allWeekRows.filter((d) => d.logDate <= todayIso);
  const thisWeek = enrich(
    summarize(
      weekRows.map((d) => toSummaryDay(d, todayIso)),
      thisMonthRate,
      cfg.dailyTargetMinutes,
    ),
    allWeekRows,
    todayIso,
    dailyTargetHours,
    remoteCounts(remote, weekStart, weekEnd),
    // The grace allowance resets MONTHLY, so a week reports the month it sits in.
    {
      graceDays: graceForMonth(thisMonthStatus.days, mKey(curYear, curMonth)),
      condonedDays: condonedFor(mKey(curYear, curMonth)),
    },
  );

  // ── Last 3 months — one span (weeks stay intact across month borders).
  //    Future days in the current month are skipped by `summarize` (not elapsed).
  //    Rupee reduction uses this month's rate (monthly gross is constant). ──
  const last3Rows = [...m2Status.days, ...lastMonthStatus.days, ...thisMonthStatus.days];
  const last3Months = enrich(
    summarize(
      last3Rows.map((d) => toSummaryDay(d, todayIso)),
      thisMonthRate,
      cfg.dailyTargetMinutes,
    ),
    last3Rows,
    todayIso,
    dailyTargetHours,
    remoteCounts(remote, spanFrom, spanTo),
    {
      graceDays:
        graceForMonth(m2Status.days, mKey(m2.year, m2.month)) +
        graceForMonth(lastMonthStatus.days, mKey(lastYear, lastMonthNum)) +
        graceForMonth(thisMonthStatus.days, mKey(curYear, curMonth)),
      condonedDays: condonedFor(
        mKey(m2.year, m2.month),
        mKey(lastYear, lastMonthNum),
        mKey(curYear, curMonth),
      ),
    },
  );

  const prevMonth = mKey(lastYear, lastMonthNum);
  return {
    summary: {
      thisWeek,
      thisMonth,
      lastMonth,
      last3Months,
      month: anchorMonth,
      monthLabel: monthLabelOf(anchorMonth),
      prevMonth,
      prevMonthLabel: monthLabelOf(prevMonth),
      trailingLabel: `3 months to ${shortMonthLabelOf(anchorMonth)}`,
      isCurrentMonth,
    },
    // Handed back so the caller renders the calendar and the weekly
    // reconciliation from THESE graded days instead of loading the month again.
    monthStatus: thisMonthStatus,
    config: cfg,
  };
}
