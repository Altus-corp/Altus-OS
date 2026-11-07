import "server-only";
import { and, between, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { attendanceLogs, employees, type OrgSettings } from "@/db/schema";
import { getOrgSettings } from "@/lib/queries/org-settings";
import { type AttendanceSchedule } from "@/lib/attendance/schedule";
import { computeDayCode, type DayCodeResult } from "@/lib/attendance/status";
import { foldPunchSessions, type AttendancePunchMark } from "@/lib/attendance/punch-pairs";
import { payableDaysByHours, weekKeyOf } from "@/lib/attendance/hours-rule";
import {
  payrollMonthFor,
  type EmployeePayrollMonth,
} from "@/lib/attendance/payroll-month";
import {
  attendanceScheduleForWeekday,
  isAttendanceGraded,
  isWorkingDay,
  resolveEffectiveConfig,
  toAttendanceSchedule,
  type EffectiveAttendanceConfig,
} from "@/lib/attendance/effective-config";
import { listHolidayDateSet } from "@/lib/queries/holidays";
import { approvedRemoteWorkMapForRange } from "@/lib/attendance/remote-work";
import type { RemoteWorkMode } from "@/db/enums";
import { listEmployeeLeaveForRange, type LeaveRow } from "@/lib/queries/leave";
import { isHalfLeaveDay } from "@/lib/attendance/leave-cycle";
import {
  getCompOffMapForRange,
  type CompOffRangeMaps,
} from "@/lib/queries/comp-off";
import type { AttendanceCode } from "@/db/enums";
import { isOctoberAttendancePolicyDate, octoberPolicyForDays } from "@/lib/attendance/october-policy";

/**
 * Month-status query layer (Attendance Phase A, Task A3).
 *
 * The pure rules engine (`computeDayCode`) grades a single check-in/out pair.
 * This module wraps it with the DB + calendar work: it loads an employee's
 * punches for a month, folds them to one row per day (mirroring
 * `lib/queries/attendance.ts`), walks every calendar day of the month, and
 * applies join-date / weekly-off / "today vs past" context before grading.
 *
 * All date + clock arithmetic is done in the EMPLOYEE'S timezone (default
 * Asia/Kolkata), consistent with how `punchAttendance` pins `log_date` and how
 * `listMyAttendance` reads it back. The server's own timezone (Vercel = UTC)
 * never enters the math.
 */

/** Sentinel code for days before the employee joined — not a real attendance
 *  state, so it sits outside the `AttendanceCode` union. dayValue 0. */
export const NOT_JOINED_CODE = "–" as const;
export type DayCode = AttendanceCode | typeof NOT_JOINED_CODE;

export interface DayRow {
  /** YYYY-MM-DD in the employee's timezone. */
  logDate: string;
  /** Weekday 0=Sun..6=Sat in the employee's timezone. */
  weekday: number;
  inAt: string | null; // "HH:mm" in employee tz, or null
  outAt: string | null;
  isWeeklyOff: boolean;
  code: DayCode;
  dayValue: number;
  /** Immutable daily grade before an October recovery/late-policy overlay. */
  baseCode?: DayCode;
  baseDayValue?: number;
  /** Deterministic policy annotations; original punches remain on this row. */
  recovered?: boolean;
  latePenalty?: boolean;
  late: boolean;
  leftEarly: boolean;
  lateWaived: boolean;
  workedMinutes: number;
  /** Ordered raw punches for session count/detail presentation. */
  punches?: AttendancePunchMark[];
  /** True when this calendar row is later than the caller's local today. */
  future: boolean;
  /**
   * The APPROVED remote-work mode for this day (wfh / field / client_site), or
   * null for an ordinary office day.
   *
   * Presentation only — it never touches the code, the day value or the worked
   * minutes. An approved remote day is a normal working day that happens to be
   * worked elsewhere: it owes the same hours, earns them the same way, and is
   * paid the same. All this carries is the fact that being away was sanctioned,
   * so the calendar can say so instead of showing an unexplained day.
   */
  remoteMode: RemoteWorkMode | null;
}

export interface MonthSummary {
  /** Sum of dayValue across graded (joined) days — the payable day-count. */
  payableDays: number;
  present: number; // code "P"
  absent: number; // code "A"
  halfDay: number; // code "H/D"
  weeklyOff: number; // code "W/O"
  incomplete: number; // code "incomplete"
  /** Un-waived late instances (late && !lateWaived) — the actionable count. */
  late: number;
  /** All late arrivals incl. those waived by a full day. */
  lateRaw: number;
  leftEarly: number;
  lateWaived: number;
  // ── Phase B (B7) calendar/leave/comp-off columns ──────────────────────────
  holiday: number; // code "H"
  holidayPresent: number; // code "HP" (worked a holiday/WO → extra pay)
  holidayHalfDay: number; // code "H-H/D"
  paidLeave: number; // code "PL"
  unpaidLeave: number; // code "LWP"
  compOff: number; // code "CO" (redeemed comp-off)
  /** Total minutes worked across the month (Σ per-day workedMinutes) — powers
   *  the Workforce Intelligence dashboard's hours analytics org-wide. Additive. */
  totalWorkedMinutes: number;
}

export interface EmployeeMonthStatus {
  employeeId: string;
  days: DayRow[];
  summary: MonthSummary;
}

// ── timezone helpers ────────────────────────────────────────────────────────

/** Calendar day (YYYY-MM-DD) of `d` in `tz`. (en-CA => YYYY-MM-DD.) */
function dateInTz(d: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

/** Clock time "HH:mm" (24h) of `d` in `tz`. */
function timeInTz(d: Date, tz: string): string {
  // en-GB with hour12:false yields "HH:mm" (24h, zero-padded).
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

/** Weekday (0=Sun..6=Sat) of a YYYY-MM-DD calendar date. The date is a pure
 *  calendar day (no clock), so UTC midnight is unambiguous. */
function weekdayOfDate(ymd: string): number {
  return new Date(`${ymd}T00:00:00Z`).getUTCDay();
}

/** All YYYY-MM-DD strings in [start, end] inclusive (calendar days). */
function eachDay(start: string, end: string): string[] {
  const out: string[] = [];
  const cur = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  while (cur.getTime() <= last.getTime()) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

function shiftCalendarDay(ymd: string, days: number): string {
  const date = new Date(`${ymd}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** First and last calendar day (YYYY-MM-DD) of a year/month (month is 1-12). */
function monthBounds(year: number, month: number): { first: string; last: string } {
  const mm = String(month).padStart(2, "0");
  const first = `${year}-${mm}-01`;
  // Day 0 of next month = last day of this month.
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const last = `${year}-${mm}-${String(lastDay).padStart(2, "0")}`;
  return { first, last };
}

// ── schedule helpers ────────────────────────────────────────────────────────

/** Company-wide schedule defaults derived from org_settings. */
export function companyDefaults(org: OrgSettings): AttendanceSchedule {
  return {
    lateAfter: org.attLateAfter ?? "10:50",
    earlyBefore: org.attEarlyBefore ?? "19:20",
    fullDayMinutes: Number(org.attFullDayHours ?? 9) * 60,
    halfDayMinutes: Number(org.attHalfDayHours ?? 5) * 60,
  };
}

/** The employee columns the effective-config resolver needs. */
export interface ScheduleEmpColumns {
  workerType?: string | null;
  weeklyOff?: number | null;
  attOfficialStart?: string | null;
  attOfficialEnd?: string | null;
  attLateAfter: string | null;
  attEarlyBefore: string | null;
  attFullDayMinutes?: number | null;
  attHalfDayMinutes?: number | null;
  weeklyTargetMinutes?: number | null;
  // Employee schedule settings (0228). Optional so a caller that has not been
  // updated to select them still compiles — and resolves to the pre-0228
  // behaviour, because an absent value falls back to the column default.
  attendanceApplicable?: boolean | null;
  sat1Working?: boolean | null;
  sat2Working?: boolean | null;
  sat3Working?: boolean | null;
  sat4Working?: boolean | null;
  sat5Working?: boolean | null;
  satOfficialStart?: string | null;
  satOfficialEnd?: string | null;
}

/**
 * Resolve an employee's FULL effective attendance configuration — schedule,
 * daily/weekly targets and the waiver threshold — from their own row.
 *
 * This delegates to `lib/attendance/effective-config.ts`, which is the single
 * source of truth. Crucially it reads `att_official_start` / `att_official_end`
 * (what the Admin Panel actually shows) and derives late-after / early-before
 * from them. The previous implementation read ONLY late-after / early-before,
 * so an admin-configured 19:00 finish silently fell back to the org-wide 19:20
 * and a 19:00 checkout was graded as an early exit.
 */
export function employeeEffectiveConfig(
  emp: ScheduleEmpColumns,
  org: OrgSettings | null,
): EffectiveAttendanceConfig {
  return resolveEffectiveConfig(emp, {
    attLateAfter: org?.attLateAfter ?? null,
    attEarlyBefore: org?.attEarlyBefore ?? null,
    attFullDayHours: org?.attFullDayHours ?? null,
    attHalfDayHours: org?.attHalfDayHours ?? null,
  });
}

/**
 * The grading-only slice of the effective config. Kept as a named export
 * because the grader and the notifier both take this narrower shape.
 *
 * `defaults` is accepted for call-site compatibility but is no longer the
 * source of the per-employee values — the resolver owns that precedence now.
 */
export function employeeSchedule(
  emp: ScheduleEmpColumns,
  defaults: AttendanceSchedule,
): AttendanceSchedule {
  return toAttendanceSchedule(
    resolveEffectiveConfig(emp, {
      attLateAfter: defaults.lateAfter,
      attEarlyBefore: defaults.earlyBefore,
      attFullDayHours: defaults.fullDayMinutes / 60,
      attHalfDayHours: defaults.halfDayMinutes / 60,
    }),
  );
}

/**
 * `employeeSchedule` for a specific weekday (0228): Saturday's own clock when
 * this employee has one, otherwise exactly `employeeSchedule`. Same org
 * defaults, same resolver — the grader and the punch alerts both call this, so
 * a Saturday email and the Saturday day code can never disagree.
 */
export function employeeScheduleForWeekday(
  emp: ScheduleEmpColumns,
  defaults: AttendanceSchedule,
  dayOfWeek: number,
): AttendanceSchedule {
  return attendanceScheduleForWeekday(
    resolveEffectiveConfig(emp, {
      attLateAfter: defaults.lateAfter,
      attEarlyBefore: defaults.earlyBefore,
      attFullDayHours: defaults.fullDayMinutes / 60,
      attHalfDayHours: defaults.halfDayMinutes / 60,
    }),
    dayOfWeek,
  );
}

// ── per-day folding ─────────────────────────────────────────────────────────

interface FoldedDay {
  inAt: string | null;
  outAt: string | null;
  workedMinutes: number;
  openInAt: string | null;
  /**
   * The out-punch was written by the compulsory-punch-out cron, not the person.
   *
   * The cron stamps its out at the CLOCK-IN time, so the pair reads as zero
   * minutes worked. Without this the ordinary three-tier rule grades the day
   * ABSENT — the opposite of the half-day the policy promises. See
   * DayContext.autoClosed in lib/attendance/status.ts.
   */
  autoClosed: boolean;
  punches: AttendancePunchMark[];
}

/** A punch row, as much of it as the grader needs. */
type PunchRow = {
  /** Canonical attendance calendar date, written at punch time. */
  logDate: string;
  kind: "in" | "out";
  loggedAt: Date;
  source?: string | null;
  reason?: string | null;
  recordedById?: string | null;
};

/**
 * Is this the system's auto punch-out?
 *
 * The test moved to `lib/attendance/auto-punch-out.ts` so that the job which
 * WRITES the stamp and the grader which READS it can no longer drift apart —
 * this file used to carry its own copy, with a comment asking future editors to
 * keep the two in step by hand.
 */
/** Fold an employee's raw punches into per-day in/out clocks. `logDate` is the
 * canonical business day; `loggedAt` supplies the clock time in the employee timezone. */
function foldPunches(rows: PunchRow[], tz: string): Map<string, FoldedDay> {
  const sessions = foldPunchSessions(rows, tz);
  return new Map([...sessions.entries()].map(([date, day]) => [date, {
    inAt: day.firstInAt,
    outAt: day.lastOutAt,
    workedMinutes: day.workedMinutes,
    openInAt: day.openInAt,
    autoClosed: day.autoClosed,
    punches: day.punches,
  }]));
}

function emptySummary(): MonthSummary {
  return {
    payableDays: 0,
    present: 0,
    absent: 0,
    halfDay: 0,
    weeklyOff: 0,
    incomplete: 0,
    late: 0,
    lateRaw: 0,
    leftEarly: 0,
    lateWaived: 0,
    holiday: 0,
    holidayPresent: 0,
    holidayHalfDay: 0,
    paidLeave: 0,
    unpaidLeave: 0,
    compOff: 0,
    totalWorkedMinutes: 0,
  };
}

function tally(summary: MonthSummary, r: DayCodeResult): void {
  summary.payableDays += r.dayValue;
  summary.totalWorkedMinutes += r.workedMinutes;
  switch (r.code) {
    case "P":
      summary.present += 1;
      break;
    case "A":
      summary.absent += 1;
      break;
    case "H/D":
      summary.halfDay += 1;
      break;
    case "W/O":
      summary.weeklyOff += 1;
      break;
    case "incomplete":
      summary.incomplete += 1;
      break;
    case "H":
      summary.holiday += 1;
      break;
    case "HP":
      summary.holidayPresent += 1;
      break;
    case "H-H/D":
      summary.holidayHalfDay += 1;
      break;
    case "PL":
      summary.paidLeave += 1;
      break;
    case "LWP":
      summary.unpaidLeave += 1;
      break;
    case "CO":
      summary.compOff += 1;
      break;
  }
  if (r.late) {
    summary.lateRaw += 1;
    if (!r.lateWaived) summary.late += 1;
  }
  if (r.leftEarly) summary.leftEarly += 1;
  if (r.lateWaived) summary.lateWaived += 1;
}

// ── Phase-B day-context helpers ──────────────────────────────────────────────

/**
 * Per-day context inputs the grader needs beyond the punches: the active
 * holiday set, this employee's approved leaves, and their comp-off maps. The
 * batched dashboard path builds these once and slices per employee.
 */
interface DayContextInputs {
  holidaySet: Set<string>;
  /** Approved leaves for THIS employee (already filtered to the employee). */
  leaves: LeaveRow[];
  /** Converted earnedDates for this employee (suppress HP → H/W-O). */
  converted: Set<string>;
  /** Redeemed dates for this employee (grade CO). */
  redeemed: Set<string>;
  /** Approved remote-work dates for this employee → mode. Display only. */
  remote: Map<string, RemoteWorkMode>;
  /**
   * Saturday's grading schedule, when this employee's Saturday has its own
   * clock (0228). Omitted = grade Saturday against `sched`, as before.
   */
  saturdaySched?: AttendanceSchedule;
  /**
   * Last day (YYYY-MM-DD) of the FOLLOWING month to grade as recovery
   * lookahead — see `recoveryLookaheadThrough`. The context above must cover
   * these dates too. Omitted = no lookahead, exactly as before.
   */
  lookaheadThrough?: string | null;
}

/**
 * Calendar days past month end searched for the 3-working-day recovery window.
 * 14 always holds three working days, even across a weekly off and a festival
 * week of holidays.
 */
const RECOVERY_LOOKAHEAD_DAYS = 14;

/**
 * How far into the next month a month's grading must look so a short day near
 * month end can be repaid inside its 3-working-day window (October 2026
 * policy — see `octoberBalanceRecovery`).
 *
 * Null while the month is still running (no next-month day exists yet) and for
 * months before the policy. Otherwise bounded to YESTERDAY: only a finalized day
 * can repay, so nothing later is ever read.
 */
function recoveryLookaheadThrough(last: string, refTodayISO: string): string | null {
  if (!isOctoberAttendancePolicyDate(last)) return null;
  const end = shiftCalendarDay(last, RECOVERY_LOOKAHEAD_DAYS);
  const yesterday = shiftCalendarDay(refTodayISO, -1);
  const through = end < yesterday ? end : yesterday;
  return through > last ? through : null;
}

/** Holidays for the month plus its lookahead, which may run into next year. */
async function holidaySetForGrading(
  year: number,
  lookaheadThrough: string | null,
): Promise<Set<string>> {
  const own = await listHolidayDateSet(year);
  const nextYear = lookaheadThrough ? Number(lookaheadThrough.slice(0, 4)) : year;
  if (nextYear === year) return own;
  const next = await listHolidayDateSet(nextYear);
  return new Set([...own, ...next]);
}

/** What an approved leave says about one date: the kind, and whether it covers
 *  only HALF the day (0208). */
interface LeaveOnDay {
  kind: "paid" | "unpaid";
  half: boolean;
}

/** Which leave covers `ymd`, or null. A date is covered when it falls within an
 *  approved leave's inclusive [startDate,endDate]. Paid wins if (unusually) both
 *  overlap.
 *
 *  `half` is carried through because a half-day boundary must NOT grade as a
 *  full PL — that would credit a whole day while charging the balance half of
 *  one. See lib/attendance/status.halfLeaveDay. */
function leaveOn(ymd: string, leaves: LeaveRow[]): LeaveOnDay | null {
  let unpaid: LeaveOnDay | null = null;
  for (const lv of leaves) {
    if (ymd >= lv.startDate && ymd <= lv.endDate) {
      const half = isHalfLeaveDay(lv, ymd);
      if (lv.kind === "paid") return { kind: "paid", half };
      unpaid = { kind: "unpaid", half };
    }
  }
  return unpaid;
}

// ── core grader ─────────────────────────────────────────────────────────────

interface EmpSlice {
  id: string;
  weeklyOff: number;
  timezone: string;
  joinedAt: Date | null;
  createdAt: Date;
  // Worker type + the official schedule the Admin Panel writes. These are what
  // make grading employee-specific; without them every row fell back to the
  // org-wide defaults regardless of how it was configured.
  workerType: string | null;
  attOfficialStart: string | null;
  attOfficialEnd: string | null;
  attLateAfter: string | null;
  attEarlyBefore: string | null;
  attFullDayMinutes: number | null;
  attHalfDayMinutes: number | null;
  weeklyTargetMinutes: number | null;
  // Employee schedule settings (0228): whether attendance is graded at all,
  // which Saturdays are working days, and Saturday's own clock. Optional so a
  // row that omits them grades exactly as before — every default is the
  // pre-0228 behaviour.
  attendanceApplicable?: boolean | null;
  sat1Working?: boolean | null;
  sat2Working?: boolean | null;
  sat3Working?: boolean | null;
  sat4Working?: boolean | null;
  sat5Working?: boolean | null;
  satOfficialStart?: string | null;
  satOfficialEnd?: string | null;
}

/**
 * Grade one employee's month given their already-folded punches. Pure of the
 * DB so the batched dashboard path can reuse it. `refTodayISO` is "today" in
 * the relevant timezone (YYYY-MM-DD); for the current day we pass the live
 * clock as `refNow` so an in-without-out reads "open". A past day is explicitly
 * marked closed so an unmatched check-in grades Absent with zero worked hours,
 * even if the nightly auto-close job did not write its system out-punch.
 */
function gradeMonth(
  emp: EmpSlice,
  sched: AttendanceSchedule,
  byDay: Map<string, FoldedDay>,
  year: number,
  month: number,
  refTodayISO: string,
  dayCtx: DayContextInputs,
): EmployeeMonthStatus {
  const tz = emp.timezone || "Asia/Kolkata";
  // Resolved once for the month. Weekly off, the Saturday flags, applicability
  // and the day length are all properties of the person, and none of them
  // depend on org settings, so the org-less resolve is exact for all four.
  const cfg = resolveEffectiveConfig(emp);
  const attendanceGraded = isAttendanceGraded(cfg);

  const { first, last } = monthBounds(year, month);
  // The employee's local join day. Fall back to createdAt if joinedAt is null.
  const joinSource = emp.joinedAt ?? emp.createdAt;
  const joinDay = dateInTz(joinSource, tz);

  const days: DayRow[] = [];
  // The following month's first days, graded by the SAME rules but kept out of
  // this month's rows and summary: they exist only so a short day near month
  // end can be repaid inside its 3-working-day window.
  const lookahead: DayRow[] = [];
  const summary = emptySummary();
  // Live clock "HH:mm" in this employee's tz — used only for the refToday row.
  const nowHHmm = timeInTz(new Date(), tz);
  const through = dayCtx.lookaheadThrough && dayCtx.lookaheadThrough > last
    ? dayCtx.lookaheadThrough
    : last;

  for (const ymd of eachDay(first, through)) {
    const rowsFor = ymd > last ? lookahead : days;
    const wd = weekdayOfDate(ymd);
    const folded = byDay.get(ymd) ?? { inAt: null, outAt: null, workedMinutes: 0, openInAt: null, autoClosed: false, punches: [] };

    // Before the employee joined — not a gradeable day.
    if (ymd < joinDay) {
      rowsFor.push({
        logDate: ymd,
        weekday: wd,
        inAt: null,
        outAt: null,
        isWeeklyOff: false,
        code: NOT_JOINED_CODE,
        dayValue: 0,
        baseCode: NOT_JOINED_CODE,
        baseDayValue: 0,
        late: false,
        leftEarly: false,
        lateWaived: false,
        workedMinutes: 0,
        punches: [],
        future: ymd > refTodayISO,
        remoteMode: null,
      });
      continue;
    }

    // A day is OFF — graded W/O, credited a full day, owing no hours — when it
    // is the weekly off, a Saturday this person's flags exclude (0228), or ANY
    // day for someone whose attendance is not applicable (0228). That last case
    // is what makes "not required to punch" true all the way down: no day owes
    // hours, so the hours rule, the reconciliation and the payslip have no
    // absence to find.
    const isWeeklyOff = attendanceGraded
      ? !isWorkingDay(cfg, wd, Number(ymd.slice(8, 10)))
      : true;
    // Saturday grades against its own clock when it has one.
    const daySched = wd === 6 && dayCtx.saturdaySched ? dayCtx.saturdaySched : sched;
    const refNow = ymd === refTodayISO ? nowHHmm : "23:59";

    // ── Phase-B dayContext assembly ──────────────────────────────────────
    const isHoliday = dayCtx.holidaySet.has(ymd);
    const isConverted = dayCtx.converted.has(ymd);
    const isRedeemed = dayCtx.redeemed.has(ymd);

    // Holiday/Weekly-off precedence: a holiday or scheduled weekly off during an
    // approved leave range should NOT consume the leave nor be docked as LWP (an employee
    // is entitled to their weekly off credit). So if it's a holiday or weekly off,
    // we pass leave:null and let the holiday/W-O credit stand.
    // Otherwise the engine's PL/LWP precedence applies.
    const onLeave = isHoliday || isWeeklyOff ? null : leaveOn(ymd, dayCtx.leaves);
    const leave = onLeave?.kind ?? null;
    const leaveHalf = onLeave?.half ?? false;

    let graded: DayCodeResult;
    if (isConverted) {
      // Converted comp-off: this worked holiday/WO had its extra pay REPLACED
      // by a redeemable credit, so it must NOT grade HP. We don't change the
      // engine — instead we grade the day as if NON-worked (in/out null), which
      // yields H (holiday) or W/O (weekly-off), value 1. The matching credit
      // (and any later CO redemption) lives in comp_off_credits.
      graded = computeDayCode(
        { inAt: null, outAt: null },
        daySched,
        { isWeeklyOff, isHoliday, leave, leaveHalf, compOffRedeemed: isRedeemed, policyDate: emp.workerType === "full_time" ? ymd : undefined },
        refNow,
      );
    } else {
      graded = computeDayCode(
        // Not applicable (0228): grade as though unpunched. Every such day is
        // already off, and a real punch on an off day would otherwise grade
        // HP — holiday pay at 2× — for simply turning up.
        attendanceGraded
          ? { inAt: folded.inAt, outAt: folded.outAt, workedMinutes: folded.workedMinutes, openInAt: folded.openInAt }
          : { inAt: null, outAt: null },
        daySched,
        {
          isWeeklyOff,
          isHoliday,
          leave,
          leaveHalf,
          compOffRedeemed: isRedeemed,
          autoClosed: folded.autoClosed,
          dayClosed: ymd < refTodayISO,
          future: ymd > refTodayISO,
          policyDate: emp.workerType === "full_time" ? ymd : undefined,
        },
        refNow,
      );
    }
    if (rowsFor === days) tally(summary, graded);
    rowsFor.push({
      logDate: ymd,
      weekday: wd,
      inAt: folded.inAt,
      outAt: folded.outAt,
      isWeeklyOff,
      code: graded.code,
      dayValue: graded.dayValue,
      baseCode: graded.code,
      baseDayValue: graded.dayValue,
      late: graded.late,
      leftEarly: graded.leftEarly,
      lateWaived: graded.lateWaived,
      workedMinutes: graded.workedMinutes,
      punches: folded.punches,
      future: ymd > refTodayISO,
      remoteMode: dayCtx.remote.get(ymd) ?? null,
    });
  }

  // ── Sir's HOURS RULE (2026-08) ────────────────────────────────────────────
  // `tally` summed each day's own dayValue. Payable days are now derived from
  // WORKED HOURS instead: 9h = 1 day, so 54h earns a full 6-day week and 45h
  // earns 5 days. Credited days (PL / CO / holiday / W-O / holiday-working) keep
  // their own value — see lib/attendance/hours-rule.ts. Days before joining are
  // excluded (NOT_JOINED_CODE is not an ordinary attendance day and carries 0).
  //
  // The "9h = 1 day" divisor is THIS employee's own day length, not a constant:
  // a part-timer's day is 4.5h, so their complete 27h week earns 6 days rather
  // than the 3 it would score against a full-timer's 9h. `resolveEffectiveConfig`
  // needs no org settings for this — the daily target comes from the employee's
  // own scheduled span or their worker-type default.
  const toPolicyDay = (d: DayRow) => ({
    date: d.logDate,
    code: d.code,
    dayValue: d.dayValue,
    workedMinutes: d.workedMinutes,
    late: d.late,
    // The continuous-absence rule concerns Sundays/weekly offs and public
    // holidays only. Approved leave and comp-off never extend an absence spell.
    offDay: d.isWeeklyOff || d.code === "H",
    finalized: !d.future && d.logDate < refTodayISO,
  });
  const octoberPolicy = emp.workerType === "full_time" && isOctoberAttendancePolicyDate(last)
    ? octoberPolicyForDays(
        days.filter((d) => isOctoberAttendancePolicyDate(d.logDate)).map(toPolicyDay),
        // Next month's first days: a short day at month end is repaid from
        // them inside the same 3-working-day window as any other day.
        lookahead.map(toPolicyDay),
      )
    : null;
  if (octoberPolicy) {
    for (const day of days) {
      const outcome = octoberPolicy.outcomes.get(day.logDate);
      if (!outcome) continue;
      day.code = outcome.code as DayCode;
      day.dayValue = outcome.dayValue;
      day.recovered = outcome.recovered;
      day.latePenalty = outcome.latePenalty;
      // A recovery restores hours attendance, but a fourth-and-later late mark
      // remains independently visible and payable as a half day.
      if (outcome.latePenalty) day.lateWaived = false;
    }
    const recalculated = emptySummary();
    for (const day of days) {
      tally(recalculated, {
        code: day.code as AttendanceCode,
        dayValue: day.dayValue,
        late: day.late,
        leftEarly: day.leftEarly,
        lateWaived: day.lateWaived,
        workedMinutes: day.workedMinutes,
      });
    }
    Object.assign(summary, recalculated);
    summary.payableDays = days.filter((d) => !d.future && d.code !== NOT_JOINED_CODE).reduce((total, d) => total + d.dayValue, 0);
  } else {
    const dayMinutes = cfg.dailyTargetMinutes;
    summary.payableDays = payableDaysByHours(
    days
      .filter((d) => d.code !== NOT_JOINED_CODE)
      .map((d) => ({
        weekKey: weekKeyOf(d.logDate),
        code: d.code,
        dayValue: d.dayValue,
        workedMinutes: d.workedMinutes,
      })),
      dayMinutes,
    );
  }

  return { employeeId: emp.id, days, summary };
}

// ── public API ──────────────────────────────────────────────────────────────

/**
 * Full per-day month status for one employee, with a rolled-up summary.
 * `refTodayISO` is "today" (YYYY-MM-DD) — pass the caller's notion of the
 * current day so the live row uses the live clock and past rows use EOD.
 */
export async function getEmployeeMonthStatus(
  employeeId: string,
  year: number,
  month: number,
  refTodayISO: string,
): Promise<EmployeeMonthStatus> {
  const [org, emp] = await Promise.all([
    getOrgSettings(),
    db
      .select({
        id: employees.id,
        weeklyOff: employees.weeklyOff,
        timezone: employees.timezone,
        joinedAt: employees.joinedAt,
        createdAt: employees.createdAt,
        workerType: employees.workerType,
        attOfficialStart: employees.attOfficialStart,
        attOfficialEnd: employees.attOfficialEnd,
        attLateAfter: employees.attLateAfter,
        attEarlyBefore: employees.attEarlyBefore,
        attFullDayMinutes: employees.attFullDayMinutes,
        attHalfDayMinutes: employees.attHalfDayMinutes,
        weeklyTargetMinutes: employees.weeklyTargetMinutes,
        // 0228 — see EmpSlice. Selected here so every surface built on this
        // function (My Salary, the self-view, the KPI bar, the alerts' deduction
        // check) grades Saturdays and applicability the same way.
        attendanceApplicable: employees.attendanceApplicable,
        sat1Working: employees.sat1Working,
        sat2Working: employees.sat2Working,
        sat3Working: employees.sat3Working,
        sat4Working: employees.sat4Working,
        sat5Working: employees.sat5Working,
        satOfficialStart: employees.satOfficialStart,
        satOfficialEnd: employees.satOfficialEnd,
      })
      .from(employees)
      .where(eq(employees.id, employeeId))
      .limit(1)
      .then((r) => r[0]),
  ]);

  if (!emp) {
    return { employeeId, days: [], summary: emptySummary() };
  }

  const tz = emp.timezone || "Asia/Kolkata";
  const { first, last } = monthBounds(year, month);
  // A closed month also reads the next month's first days, so a short day at
  // month end can be repaid inside its recovery window.
  const lookaheadThrough = recoveryLookaheadThrough(last, refTodayISO);
  const rangeEnd = lookaheadThrough ?? last;
  const rows = await db
    .select({
      logDate: attendanceLogs.logDate,
      kind: attendanceLogs.kind,
      loggedAt: attendanceLogs.loggedAt,
      source: attendanceLogs.source,
      reason: attendanceLogs.reason,
      recordedById: attendanceLogs.recordedById,
    })
    .from(attendanceLogs)
    .where(
      and(
        eq(attendanceLogs.employeeId, employeeId),
        // Include one day either side so a session that starts before/ends after
        // this month can still allocate its midnight-split minutes correctly.
        between(attendanceLogs.logDate, shiftCalendarDay(first, -1), shiftCalendarDay(rangeEnd, 1)),
      ),
    );

  // Phase-B calendar/leave/comp-off context. `listHolidayDateSet` is per
  // calendar year; the lookahead may cross into the next one (December).
  const [holidaySet, leaves, compOff, remoteByEmp] = await Promise.all([
    holidaySetForGrading(year, lookaheadThrough),
    listEmployeeLeaveForRange([employeeId], first, rangeEnd),
    getCompOffMapForRange([employeeId], first, rangeEnd),
    // Display only, and fail-soft: a remote-work read that hiccups costs the
    // calendar a badge, never the month's grading or anybody's pay.
    approvedRemoteWorkMapForRange([employeeId], first, last).catch(
      () => new Map<string, Map<string, RemoteWorkMode>>(),
    ),
  ]);

  const defaults = companyDefaults(org);
  const sched = employeeSchedule(emp, defaults);
  const byDay = foldPunches(rows, tz);
  return gradeMonth(emp, sched, byDay, year, month, refTodayISO, {
    saturdaySched: employeeScheduleForWeekday(emp, defaults, 6),
    holidaySet,
    leaves,
    converted: compOff.convertedByEmp.get(employeeId) ?? new Set<string>(),
    redeemed: compOff.redeemedByEmp.get(employeeId) ?? new Set<string>(),
    remote: remoteByEmp.get(employeeId) ?? new Map<string, RemoteWorkMode>(),
    lookaheadThrough,
  });
}

export interface DashboardRow {
  employeeId: string;
  name: string;
  designation: string | null;
  /** Department name for the Workforce Intelligence dashboard's group-by. */
  department: string | null;
  managerId: string | null;
  summary: MonthSummary;
  /**
   * Which record this row's summary came from — "sheet" (frozen HR-sheet month,
   * counts locked) or "app" (graded from real punches). Drives which drill-down
   * dialog opens. Undefined on pure app-native months → treated as "app".
   */
  source?: "sheet" | "app";
  /**
   * Schedule-derived PAYROLL view of the month (spec §13): target hours with
   * weekly offs and declared holidays already removed, hours payable after the
   * weekly rebalancing, and the half-days that survived the monthly grace.
   *
   * Present only on app-graded months. The salary engine reads this instead of
   * multiplying a per-day rate by absent days.
   */
  payroll?: EmployeePayrollMonth;
}

/**
 * The payroll-facing slice of a graded month, per employee.
 *
 * The type and the sequence that builds it now live in
 * lib/attendance/payroll-month.ts, so the three surfaces that derived it
 * independently (this dashboard, the Attendance KPI's "salary lost", the
 * half-day waiver) read one implementation. Re-exported here because this is
 * where every caller already imports it from.
 */
export type { EmployeePayrollMonth };

export interface MonthDashboardFilters {
  /** Restrict to a single weekly-off cohort, if set. */
  weeklyOff?: number;
}

/**
 * Month dashboard: a summary row per ACTIVE employee. Batched to avoid an N+1:
 * ONE punch query, ONE holiday-set load, ONE approved-leave query and ONE
 * comp-off query for the WHOLE month across all employees, then grouped in
 * memory and graded per employee. Phase B holiday/leave/comp-off columns are
 * populated via the shared day-context (B7).
 */
export async function getMonthDashboard(
  year: number,
  month: number,
  refTodayISO: string,
  filters?: MonthDashboardFilters,
): Promise<DashboardRow[]> {
  const { first, last } = monthBounds(year, month);
  // See getEmployeeMonthStatus: a closed month reads its recovery lookahead.
  const lookaheadThrough = recoveryLookaheadThrough(last, refTodayISO);
  const rangeEnd = lookaheadThrough ?? last;

  // First batch: things that DON'T need the employee-id list — org settings,
  // the roster, the month's punches, and the (employee-independent) holiday set.
  const [org, people, allRows, holidaySet] = await Promise.all([
    getOrgSettings(),
    db
      .select({
        id: employees.id,
        name: employees.name,
        weeklyOff: employees.weeklyOff,
        timezone: employees.timezone,
        joinedAt: employees.joinedAt,
        createdAt: employees.createdAt,
        workerType: employees.workerType,
        attOfficialStart: employees.attOfficialStart,
        attOfficialEnd: employees.attOfficialEnd,
        attLateAfter: employees.attLateAfter,
        attEarlyBefore: employees.attEarlyBefore,
        attFullDayMinutes: employees.attFullDayMinutes,
        attHalfDayMinutes: employees.attHalfDayMinutes,
        weeklyTargetMinutes: employees.weeklyTargetMinutes,
        // 0228 — see EmpSlice.
        attendanceApplicable: employees.attendanceApplicable,
        sat1Working: employees.sat1Working,
        sat2Working: employees.sat2Working,
        sat3Working: employees.sat3Working,
        sat4Working: employees.sat4Working,
        sat5Working: employees.sat5Working,
        satOfficialStart: employees.satOfficialStart,
        satOfficialEnd: employees.satOfficialEnd,
        department: employees.department,
        managerId: employees.managerId,
      })
      .from(employees)
      .where(eq(employees.isActive, true))
      .orderBy(employees.name),
    db
    .select({
      employeeId: attendanceLogs.employeeId,
      logDate: attendanceLogs.logDate,
      kind: attendanceLogs.kind,
        loggedAt: attendanceLogs.loggedAt,
        source: attendanceLogs.source,
        reason: attendanceLogs.reason,
        recordedById: attendanceLogs.recordedById,
      })
      .from(attendanceLogs)
      .where(between(attendanceLogs.logDate, shiftCalendarDay(first, -1), shiftCalendarDay(rangeEnd, 1))),
    holidaySetForGrading(year, lookaheadThrough),
  ]);

  // Second batch: leave + comp-off need the resolved employee-id list. ONE
  // query each across ALL employees (still no N+1) — the result maps are then
  // sliced per employee in the grade loop below.
  const allEmpIds = people.map((p) => p.id);
  const [allLeaves, compOff, remoteByEmp]: [
    LeaveRow[],
    CompOffRangeMaps,
    Map<string, Map<string, RemoteWorkMode>>,
  ] = await Promise.all([
    listEmployeeLeaveForRange(allEmpIds, first, rangeEnd),
    getCompOffMapForRange(allEmpIds, first, rangeEnd),
    approvedRemoteWorkMapForRange(allEmpIds, first, last).catch(
      () => new Map<string, Map<string, RemoteWorkMode>>(),
    ),
  ]);

  // Group approved leaves by employee once.
  const leavesByEmp = new Map<string, LeaveRow[]>();
  for (const lv of allLeaves) {
    let arr = leavesByEmp.get(lv.employeeId);
    if (!arr) {
      arr = [];
      leavesByEmp.set(lv.employeeId, arr);
    }
    arr.push(lv);
  }

  const defaults = companyDefaults(org);

  // Group raw punches by employee once.
  const rowsByEmp = new Map<string, PunchRow[]>();
  for (const r of allRows) {
    let arr = rowsByEmp.get(r.employeeId);
    if (!arr) {
      arr = [];
      rowsByEmp.set(r.employeeId, arr);
    }
    arr.push({
      logDate: r.logDate,
      kind: r.kind,
      loggedAt: r.loggedAt,
      source: r.source,
      reason: r.reason,
      recordedById: r.recordedById,
    });
  }

  const out: DashboardRow[] = [];
  for (const p of people) {
    if (filters?.weeklyOff != null && p.weeklyOff !== filters.weeklyOff) {
      continue;
    }
    const tz = p.timezone || "Asia/Kolkata";
    const sched = employeeSchedule(p, defaults);
    const byDay = foldPunches(rowsByEmp.get(p.id) ?? [], tz);
    const { summary, days } = gradeMonth(p, sched, byDay, year, month, refTodayISO, {
      saturdaySched: employeeScheduleForWeekday(p, defaults, 6),
      holidaySet,
      leaves: leavesByEmp.get(p.id) ?? [],
      converted: compOff.convertedByEmp.get(p.id) ?? new Set<string>(),
      redeemed: compOff.redeemedByEmp.get(p.id) ?? new Set<string>(),
      remote: remoteByEmp.get(p.id) ?? new Map<string, RemoteWorkMode>(),
      lookaheadThrough,
    });

    // ── PAYROLL VIEW (spec §13) ──────────────────────────────────────────
    // A second, read-only pass over the SAME graded days — it never alters
    // them. Declared holidays and weekly offs are already excluded because
    // neither grades as an ordinary attendance day, so the target falls
    // automatically in a month that contains one.
    //
    // The sequence lives in lib/attendance/payroll-month.ts. It used to be
    // written out here and twice more in attendance-summary.ts, against the
    // same functions in the same order — and the order is load-bearing, so
    // three copies were three chances for a surface to price a different month
    // than the payslip.
    const { payroll } = payrollMonthFor(days, {
      month: `${year}-${String(month).padStart(2, "0")}`,
      cfg: employeeEffectiveConfig(p, org),
      refTodayISO,
    });

    out.push({
      employeeId: p.id,
      name: p.name,
      designation: null, // Phase B
      department: p.department ?? null,
      managerId: p.managerId ?? null,
      summary,
      payroll,
    });
  }
  return out;
}
