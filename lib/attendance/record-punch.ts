import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { attendanceLogs } from "@/db/schema";
import { localDateString } from "@/lib/format";
import { distanceMeters, evaluateGeofence } from "@/lib/geo";
import { withTimeout, DbTimeoutError } from "@/lib/db/with-timeout";
import type { getOrgSettings } from "@/lib/queries/org-settings";

type OrgSettings = Awaited<ReturnType<typeof getOrgSettings>>;
type PunchLocation = { lat: number; lng: number; accuracyM: number };

/** An employee can start at most three check-in/check-out sessions per day. */
export const MAX_DAILY_PUNCH_PAIRS = 3;

/** Default cooldown in seconds between consecutive punches (e.g. check-in then check-out) */
export const DEFAULT_PUNCH_COOLDOWN_SECONDS = 120; // 2 minutes

export function getPunchCooldownSeconds(): number {
  const envVal = process.env.ATTENDANCE_PUNCH_COOLDOWN_SECONDS;
  if (envVal !== undefined && envVal.trim() !== "") {
    const parsed = parseInt(envVal, 10);
    if (!Number.isNaN(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  return DEFAULT_PUNCH_COOLDOWN_SECONDS;
}

async function validateNextPunch(employeeId: string, logDate: string, kind: "in" | "out"): Promise<string | null> {
  const [todayRows, lastRows] = await Promise.all([
    db
      .select({ kind: attendanceLogs.kind, logDate: attendanceLogs.logDate, loggedAt: attendanceLogs.loggedAt })
      .from(attendanceLogs)
      .where(and(eq(attendanceLogs.employeeId, employeeId), eq(attendanceLogs.logDate, logDate))),
    db
      .select({ kind: attendanceLogs.kind, logDate: attendanceLogs.logDate, loggedAt: attendanceLogs.loggedAt })
      .from(attendanceLogs)
      .where(eq(attendanceLogs.employeeId, employeeId))
      // Tie-break: on identical timestamps the check-out is last ('out' > 'in'),
      // so an auto-closed day (out stamped at the in's time) reads as closed.
      // Matches lib/attendance/punch-order.ts, which the punch screen uses.
      .orderBy(desc(attendanceLogs.loggedAt), desc(attendanceLogs.kind))
      .limit(1),
  ]);
  const last = lastRows[0] ?? null;

  // Anti-rapid / accidental double-punch cooldown (configurable via env ATTENDANCE_PUNCH_COOLDOWN_SECONDS)
  if (last?.loggedAt) {
    const cooldownSec = getPunchCooldownSeconds();
    if (cooldownSec > 0) {
      const elapsedSec = Math.floor((Date.now() - new Date(last.loggedAt).getTime()) / 1000);
      if (elapsedSec < cooldownSec) {
        const remaining = cooldownSec - elapsedSec;
        const mins = Math.floor(remaining / 60);
        const secs = remaining % 60;
        const timeStr = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
        return `Please wait ${timeStr} before recording another punch.`;
      }
    }
  }

  if (kind === "out") return last?.kind === "in" ? null : "Check in before recording a check-out.";
  // An open session strictly within TODAY blocks a second consecutive check-in.
  // If the previous open check-in was from a prior day (e.g. forgotten logout from yesterday),
  // it must not lock the employee out of checking in on a new day.
  if (last?.kind === "in" && last.logDate === logDate) {
    return "Check out before starting another work session.";
  }
  const starts = todayRows.filter((row) => row.kind === "in").length;
  return starts >= MAX_DAILY_PUNCH_PAIRS
    ? `You have completed the maximum of ${MAX_DAILY_PUNCH_PAIRS} check-in/check-out pairs for today.`
    : null;
}

/**
 * Gate 1 — the office geofence, shared verbatim by the web Server Action and
 * the native punch API so the security rule never diverges. When the admin has
 * set office coordinates the punch MUST carry a GPS fix inside
 * `attendance_radius_m`; otherwise location is recorded but never rejected.
 * Returns the distance-to-office (or null when unfenced) on success.
 */
export interface AllowedPunchLocation {
  lat: number;
  lng: number;
  radiusM: number;
  label?: string;
}

/**
 * Gate 1 — geofence evaluation.
 * Evaluates whether the punch location is inside the office geofence OR the employee's
 * configured secondary allowed location (e.g. approved home location).
 * Bypassed entirely when `bypass` is true (e.g. `attendance_punch_anywhere`).
 * Returns distanceM on success (null if unfenced).
 */
export function resolvePunchGeofence(
  settings: OrgSettings,
  location: PunchLocation | undefined,
  bypass = false,
  allowedLocations: AllowedPunchLocation[] = [],
): { ok: true; distanceM: number | null } | { ok: false; error: string } {
  if (bypass) {
    const distanceM = location && settings.officeLat != null && settings.officeLng != null
      ? distanceMeters(location.lat, location.lng, settings.officeLat, settings.officeLng)
      : null;
    return { ok: true, distanceM };
  }
  const officeFenced = settings.officeLat != null && settings.officeLng != null;
  // Any number of extra locations; a punch passes if it is inside any one of them.
  const extraLocations = allowedLocations.filter((loc) => loc.lat != null && loc.lng != null);
  const secondaryFenced = extraLocations.length > 0;

  if (!officeFenced && !secondaryFenced) {
    return { ok: true, distanceM: null };
  }
  if (!location) {
    return {
      ok: false,
      error: "Location is required to punch — please allow location access.",
    };
  }

  // Check 1: Office geofence (if configured)
  let officeVerdict: ReturnType<typeof evaluateGeofence> | null = null;
  let officeDistanceM: number | null = null;
  if (officeFenced) {
    officeDistanceM = distanceMeters(
      location.lat,
      location.lng,
      settings.officeLat!,
      settings.officeLng!,
    );
    officeVerdict = evaluateGeofence(officeDistanceM, location.accuracyM, settings.attendanceRadiusM);
    if (officeVerdict.ok) {
      return { ok: true, distanceM: officeDistanceM };
    }
  }

  // Check 2: Any extra allowed location (if configured). The first one that fits wins.
  let nearestExtra: { distanceM: number; label?: string } | null = null;
  for (const loc of extraLocations) {
    const secDistanceM = distanceMeters(location.lat, location.lng, loc.lat, loc.lng);
    const secVerdict = evaluateGeofence(secDistanceM, location.accuracyM, loc.radiusM);
    if (secVerdict.ok) {
      return { ok: true, distanceM: secDistanceM };
    }
    if (!nearestExtra || secDistanceM < nearestExtra.distanceM) {
      nearestExtra = { distanceM: secDistanceM, label: loc.label };
    }
  }

  // If both failed or only office was checked:
  if (officeVerdict && officeVerdict.reason === "too_imprecise") {
    return {
      ok: false,
      error: `GPS too imprecise (±${Math.round(location.accuracyM)}m). Turn on Precise/High-accuracy location and try again.`,
    };
  }

  if (secondaryFenced && nearestExtra) {
    const locName = nearestExtra.label || "allowed location";
    return {
      ok: false,
      error: `You're not at the office (~${Math.round(officeDistanceM ?? 0)}m away) or at any of your registered locations (nearest: ${locName}, ~${Math.round(nearestExtra.distanceM)}m away). Punches are only permitted at registered locations.`,
    };
  }

  return {
    ok: false,
    error: `You're ~${Math.round(officeVerdict?.effectiveDistanceM ?? 0)}m from the office — punches register only within ${settings.attendanceRadiusM}m.`,
  };
}


export interface PunchVerification {
  verifyMethod: "biometric" | "gps_only" | "none";
  credentialId?: string | null;
  mobileDeviceId?: string | null;
  source?: "self" | "admin";
  // Anti-proxy Phase 2 — device-health attestation captured at the punch.
  integrityVerdict?: string | null; // strong | device | basic | failed | unverified
  mockLocation?: boolean | null;
  anomalyFlags?: string[] | null;
}

/** Cutoff hour (local time) before which overnight punches attribute to the previous calendar day */
export const OVERNIGHT_SHIFT_CUTOFF_HOUR = 6;

/** Helper to add/subtract calendar days from YYYY-MM-DD */
export function shiftDateString(ymd: string, days: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Check if local time is before the overnight cutoff (e.g. between 00:00 and 05:59) */
export function isEarlyMorningHours(date: Date, tz: string, cutoffHour = OVERNIGHT_SHIFT_CUTOFF_HOUR): boolean {
  const hourStr = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    hour12: false,
  }).format(date);
  const hour = parseInt(hourStr, 10);
  return !Number.isNaN(hour) && hour < cutoffHour;
}

/**
 * Determine the canonical logDate for a punch.
 * If the employee has overnight shift permission and punches early morning (before 06:00 AM),
 * we check if they have an active session started on the previous day. If so (or if checking out),
 * the punch attributes to the previous day's shift date.
 */
export async function resolvePunchLogDate(
  employeeId: string,
  now: Date,
  tz: string,
  kind: "in" | "out",
  isOvernightPermitted = false,
): Promise<string> {
  const calendarToday = localDateString(tz);
  if (!isOvernightPermitted) {
    return calendarToday;
  }

  if (!isEarlyMorningHours(now, tz)) return calendarToday;

  // The employee's latest punch overall (same order + tie-break as validateNextPunch).
  const [last] = await db
    .select({ kind: attendanceLogs.kind, logDate: attendanceLogs.logDate })
    .from(attendanceLogs)
    .where(eq(attendanceLogs.employeeId, employeeId))
    .orderBy(desc(attendanceLogs.loggedAt), desc(attendanceLogs.kind))
    .limit(1);

  return pickEarlyMorningLogDate(calendarToday, kind, last ?? null);
}

/**
 * Pure date choice for an overnight-permitted punch made before the cutoff.
 *
 * A check-out belongs to the SAME date as the check-in it closes. Before this,
 * every early-morning check-out was filed under yesterday — so a session that
 * STARTED after midnight (in 00:24, filed today) had its check-out (02:36) filed
 * under yesterday, and the punch screen kept showing today's session as open.
 */
export function pickEarlyMorningLogDate(
  calendarToday: string,
  kind: "in" | "out",
  last: { kind: "in" | "out"; logDate: string } | null,
): string {
  const yesterday = shiftDateString(calendarToday, -1);
  if (last?.kind === "in" && (last.logDate === yesterday || last.logDate === calendarToday)) {
    // Open session: a check-out closes it on its own date; a check-in made while
    // yesterday's session is open stays with that shift (validation refuses it anyway).
    return last.logDate;
  }
  // No open session. A new check-in after midnight starts today's day. An
  // unmatched check-out is refused by validateNextPunch regardless of date.
  return kind === "out" ? yesterday : calendarToday;
}

/**
 * Insert a single attendance punch row for `today` (the caller's timezone-local
 * calendar day — self punches are today-only; backfills go through the audited
 * admin actions). One punch per kind per day; a duplicate maps to a friendly
 * error instead of silently rewriting. Geofence + biometric/device gates run in
 * the caller BEFORE this; this function only commits the row.
 */
export async function insertPunchRow(
  actor: { id: string; timezone: string },
  fields: {
    kind: "in" | "out";
    note?: string | null;
    location?: PunchLocation;
    distanceM: number | null;
    isOvernightShift?: boolean;
    evidencePath?: string | null;
  },
  verification: PunchVerification,
): Promise<{ ok: true; date: string } | { ok: false; error: string }> {
  const tz = actor.timezone || "Asia/Kolkata";
  const now = new Date();
  const today = await resolvePunchLogDate(
    actor.id,
    now,
    tz,
    fields.kind,
    fields.isOvernightShift ?? false,
  );
  const { kind, note, location, distanceM, evidencePath } = fields;
  const sequenceError = await validateNextPunch(actor.id, today, kind);
  if (sequenceError) return { ok: false, error: sequenceError };


  const values = {
    employeeId: actor.id,
    logDate: today,
    kind,
    note: note ? note : null,
    lat: location?.lat ?? null,
    lng: location?.lng ?? null,
    accuracyM: location?.accuracyM ?? null,
    distanceM,
    evidencePath: evidencePath ?? null,
    verifyMethod: verification.verifyMethod,
    credentialId: verification.credentialId ?? null,
    mobileDeviceId: verification.mobileDeviceId ?? null,
    source: verification.source ?? "self",
    integrityVerdict: verification.integrityVerdict ?? null,
    mockLocation: verification.mockLocation ?? null,
    anomalyFlags: verification.anomalyFlags && verification.anomalyFlags.length > 0 ? verification.anomalyFlags : null,
  };
  // The punch write is the single most daily-critical mutation in the app, so it
  // gets the same stale-connection self-heal the read paths have. Against the
  // Supabase txn pooler a warm instance can be handed a bounced connection: the
  // INSERT then neither resolves nor throws — it HANGS on the dead socket (a
  // plain try/catch can't save it). `withTimeout` turns that hang into a fast
  // rejection; we then retry on a FRESH insert promise (→ a different, healthy
  // pooled connection). Genuine errors surface immediately (no spin).
  const budgetsMs = [6000, 10000, 14000];
  let lastErr: unknown;
  for (let attempt = 0; attempt < budgetsMs.length; attempt++) {
    try {
      await withTimeout(
        db.insert(attendanceLogs).values(values),
        budgetsMs[attempt]!,
        "punch-insert",
      );
      return { ok: true, date: today };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("attendance_logs_employee_day_kind_uq")) {
        // First attempt → a genuine second punch for this kind today. A LATER
        // attempt → our own earlier (timed-out/hung) insert actually committed,
        // so the punch DID succeed even though its response never came back.
        return { ok: false, error: "Attendance is being upgraded for multiple daily sessions. Please try again after the migration is applied." };
      }
      lastErr = err;
      // Only a stale-connection HANG is worth retrying; a real error (constraint,
      // bug) won't heal on a fresh connection, so surface it now.
      if (!(err instanceof DbTimeoutError)) break;
    }
  }
  const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
  return { ok: false, error: `Couldn't record your punch — please try again. (${msg})` };
}
