import { z } from "zod";
import { PUNCH_REASONS, WORKER_TYPES } from "@/db/enums";

// Pure (DB-free) zod schemas for the admin punch-management actions
// (Attendance Phase A, Task A4). Kept out of the "use server" action file so
// they can be unit-tested without pulling in the DB / server-only chain.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

const dateField = z.string().regex(DATE_RE, "Date must be YYYY-MM-DD");
const timeField = z.string().regex(TIME_RE, "Time must be HH:mm");
const kindField = z.enum(["in", "out"]);

/** Admin creates/overwrites a single in/out punch for an employee+day. */
export const AdminUpsertPunch = z
  .object({
    employeeId: z.string().uuid(),
    logDate: dateField,
    kind: kindField,
    timeHHmm: timeField,
    reason: z.enum(PUNCH_REASONS),
  })
  .strict();
export type AdminUpsertPunchInput = z.infer<typeof AdminUpsertPunch>;

/** Admin edits the existing in/out times for an employee+day. At least one of
 *  inHHmm / outHHmm must be supplied. */
export const AdminEditDayTimes = z
  .object({
    employeeId: z.string().uuid(),
    logDate: dateField,
    inHHmm: timeField.optional(),
    outHHmm: timeField.optional(),
  })
  .strict()
  .refine((v) => v.inHHmm != null || v.outHHmm != null, {
    message: "Provide a check-in or check-out time to edit.",
  });
export type AdminEditDayTimesInput = z.infer<typeof AdminEditDayTimes>;

/** Admin deletes a single in/out punch for an employee+day. */
export const AdminDeletePunch = z
  .object({
    employeeId: z.string().uuid(),
    logDate: dateField,
    kind: kindField,
  })
  .strict();
export type AdminDeletePunchInput = z.infer<typeof AdminDeletePunch>;

const sessionTimeField = timeField.refine((value) => {
  const [hours, minutes] = value.split(":").map(Number);
  return hours != null && minutes != null && hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59;
}, "Enter a real 24-hour time");

const AdminAttendanceSession = z.object({
  inHHmm: sessionTimeField,
  outHHmm: sessionTimeField.nullable(),
});

/** Authorized report editor replaces one day's ordered attendance sessions. */
export const AdminReplaceDaySessions = z
  .object({
    employeeId: z.string().uuid(),
    logDate: dateField,
    sessions: z.array(AdminAttendanceSession).max(3, "A day can contain at most 3 sessions."),
    reason: z.enum(PUNCH_REASONS),
  })
  .strict()
  .superRefine((value, ctx) => {
    let previousOut = -1;
    let crossedMidnight = false;

    value.sessions.forEach((session, index) => {
      const minutes = (time: string) => {
        const [hours, mins] = time.split(":").map(Number);
        return (hours ?? 0) * 60 + (mins ?? 0);
      };

      let start = minutes(session.inHHmm);
      // If we already crossed midnight, or start rolls over midnight relative to previousOut
      if (crossedMidnight || (previousOut >= 14 * 60 && start <= 12 * 60)) {
        crossedMidnight = true;
        start += 24 * 60;
      }

      if (start <= previousOut) {
        ctx.addIssue({
          code: "custom",
          path: ["sessions", index, "inHHmm"],
          message: "Sessions must be in time order and cannot overlap.",
        });
      }

      if (session.outHHmm == null) {
        if (index !== value.sessions.length - 1) {
          ctx.addIssue({
            code: "custom",
            path: ["sessions", index, "outHHmm"],
            message: "Only the final session may be left open.",
          });
        }
        return;
      }

      let end = minutes(session.outHHmm);
      if (crossedMidnight || (start >= 14 * 60 && end <= 12 * 60)) {
        crossedMidnight = true;
        end += 24 * 60;
      }

      if (end <= start) {
        ctx.addIssue({
          code: "custom",
          path: ["sessions", index, "outHHmm"],
          message: "Check-out must be later than check-in.",
        });
      }
      previousOut = end;
    });
  });
export type AdminReplaceDaySessionsInput = z.infer<typeof AdminReplaceDaySessions>;

/**
 * Admin sets an employee's attendance schedule (Task A5). `weeklyOff` is an
 * int 0..6 (0=Sun). The four time overrides are optional HH:mm strings; pass
 * an empty string or null to CLEAR an override back to the company default.
 */
const scheduleOverrideField = z
  .union([timeField, z.literal(""), z.null()])
  .optional();

// Worker-type + pay fields ride along on the schedule save. Minutes are ints
// (nullable → clears the override); money/hours are non-negative numbers stored
// on salary_profiles (nullable). All optional so an older caller that only sends
// the schedule keeps working.
const minutesField = z
  .union([z.number().int().nonnegative(), z.null()])
  .optional();
const moneyField = z
  .union([z.number().nonnegative(), z.null()])
  .optional();

export const UpdateEmployeeSchedule = z
  .object({
    employeeId: z.string().uuid(),
    weeklyOff: z.number().int().min(0, "Weekly off must be 0..6").max(6, "Weekly off must be 0..6"),
    attOfficialStart: scheduleOverrideField,
    attLateAfter: scheduleOverrideField,
    attOfficialEnd: scheduleOverrideField,
    attEarlyBefore: scheduleOverrideField,
    // Worker classification (drives pay basis + attendance grading downstream).
    workerType: z.enum(WORKER_TYPES).optional(),
    // employees.* minute overrides.
    attFullDayMinutes: minutesField,
    attHalfDayMinutes: minutesField,
    weeklyTargetMinutes: minutesField,
    // salary_profiles.* pay rates.
    monthlyPayAtTarget: moneyField,
    weeklyTargetHours: moneyField,
    monthlyFee: moneyField,
  })
  .strict();
export type UpdateEmployeeScheduleInput = z.infer<typeof UpdateEmployeeSchedule>;
