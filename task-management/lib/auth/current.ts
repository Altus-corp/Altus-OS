import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import type { Route } from "next";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { withRetry } from "@/lib/db/with-timeout";
import { employees, type Employee } from "@/db/schema";
import { readSession } from "@/lib/auth/session";
import { isSuperAdmin } from "@/lib/auth/super-admin";

/**
 * Resolves the signed-in employee row, or null if not signed in.
 * Looks up by Firebase UID.  Used inside Server Components / Server Actions.
 *
 * This is the single most-used query in the app — the root layout and every
 * authed request resolve it. It is React-`cache()`d, so the lookup runs at most
 * ONCE per request and the healthy result is reused everywhere.
 *
 * GENEROUS RETRY, not a hard timeout. A hard timeout was tried and reverted:
 * it turned slow-but-fine reads into thrown "We hit a snag" pages under load.
 * But unwrapped, this query is where the app HANGS — against the Supabase
 * pooler a bounced connection neither resolves nor throws, and because every
 * authed request waits on this one lookup, a single dead socket held pages for
 * SEVENTEEN MINUTES (observed, not theoretical).
 *
 * The budgets are deliberately long: a healthy read is under 200ms, so 15s
 * cannot trip on slowness — only on a socket that is never coming back. The
 * retry then builds a FRESH query promise, which checks out a live connection
 * and succeeds, so the usual outcome is a slight delay rather than an error.
 */
export const getCurrentEmployee = cache(async (): Promise<Employee | null> => {
  const claims = await readSession();
  if (!claims) return null;
  const row = await withRetry(
    () => db.query.employees.findFirst({ where: eq(employees.firebaseUid, claims.uid) }),
    { timeoutMs: [15000, 25000], attempts: 2, label: "auth.currentEmployee" },
  );
  return row ?? null;
});

/**
 * The SINGLE login-liveness rule — used by every liveness gate (requireSession,
 * the session-cookie mint, the mobile auth). A real employee is live while
 * `isActive`; a candidate guest-account is live while `candidateActive` (a
 * candidate is always `isActive=false`, so it's excluded from every roster).
 *
 * A SYSTEM account (test / demo logins) follows the SAME hiding pattern as a
 * candidate, for the same reason: it is kept `isActive=false` so that the
 * ~120 roster queries which filter on `is_active = true` exclude it
 * AUTOMATICALLY — attendance boards, DCC rankings, PMS lists, pickers, team
 * views — without every one of them needing its own account_type filter (which
 * is the kind of sweep that always misses one). Its liveness is therefore
 * independent of `isActive`: the account still logs in and works normally.
 */
export function isLoginLive(e: Employee): boolean {
  if (e.accountType === "candidate") return e.candidateActive;
  if (e.accountType === "system") return true;
  return e.isActive;
}

/** True for a candidate guest-account (a job applicant's limited login). */
export function isCandidateAccount(e: Employee): boolean {
  return e.accountType === "candidate";
}

/**
 * Login + liveness ONLY — no role/candidate opinion. Private to this module's
 * guards: the candidate-form guards build on this so they don't inherit
 * requireUser's "candidates get redirected away" fork.
 */
async function requireSession(): Promise<Employee> {
  const e = await getCurrentEmployee();
  if (!e || !isLoginLive(e)) redirect("/login" as Route);
  return e;
}

/**
 * The DEFAULT gate for every normal surface — redirects to /login if absent or
 * not-live, AND forks a candidate guest-account OUT to their form. It can
 * therefore NEVER return a candidate: this is the choke point that keeps
 * candidates out of the entire app (requireAdmin/requireSuperAdmin/
 * requireWorkspace/requireHrStaff all funnel through here). Throws via redirect.
 */
export async function requireUser(): Promise<Employee> {
  const e = await requireSession();
  if (isCandidateAccount(e)) redirect("/candidate/form" as Route);
  return e;
}

/**
 * Gate for the candidate-form surface ONLY. Does NOT call requireUser (that
 * would redirect a candidate away in a loop). A non-candidate is bounced to the
 * hub.
 */
export async function requireCandidate(): Promise<Employee> {
  const e = await requireSession();
  if (!isCandidateAccount(e)) redirect("/hub" as Route);
  return e;
}

/**
 * Reject a candidate for handlers that resolved the employee via
 * `getCurrentEmployee()` directly (bypassing the requireUser choke point). Pass
 * the resolved row; a candidate is redirected to their form.
 */
export function guardNotCandidate(e: Employee): Employee {
  if (isCandidateAccount(e)) redirect("/candidate/form" as Route);
  return e;
}

/**
 * Like requireUser but additionally throws 403 if not admin.
 * Throws an Error so Next renders error.tsx.
 */
export async function requireAdmin(): Promise<Employee> {
  const e = await requireUser();
  if (!e.isAdmin) throw new Error("Forbidden");
  return e;
}

/**
 * Like requireUser but additionally throws 403 unless the signed-in employee is
 * a super-admin (the `SUPER_ADMIN_EMAILS` allow-list). Used to gate the
 * Weekly-Goals review/approve/archive flow — those writes are super-admins only.
 */
export async function requireSuperAdmin(): Promise<Employee> {
  const e = await requireUser();
  if (!isSuperAdmin(e.email)) throw new Error("Forbidden");
  return e;
}

/**
 * Mandatory weekly-goals fill gate (design §11), defense-in-depth for mutating
 * server actions: a user with un-filled current-week goals assigned to them is
 * blocked from POSTing actions until they fill them (the authed layout performs
 * the primary redirect). Applies to EVERYONE — admins and super-admins included.
 *
 * The actual EXISTS check lives in the query layer (`hasUnfilledWeekGoals`,
 * added by the weekly-goals query-layer work); we import it lazily so this guard
 * file has no hard build-time dependency on that module landing first. If the
 * gate module isn't present yet the guard fails open (no-op) rather than break
 * unrelated actions.
 *
 * @param me the already-resolved current employee (callers pass requireUser()'s result).
 * @returns the same employee, for ergonomic chaining; throws "Fill your weekly goals" when gated.
 */
export async function requireWeeklyGoalsFilled(me: Employee): Promise<Employee> {
  // ⚠️ 2026-07-27: gate FORCE-DISABLED. It used to throw "Fill your weekly goals
  // to continue" when the user had unfilled current-week goals — an UNHANDLED
  // throw that bubbled to the error boundary as "We hit a snag." and blocked task
  // creation (createTask + the mobile create path). Consistent with the other
  // daily-flow gates being off, this is now a no-op. To restore, put back the
  // `hasUnfilledWeekGoals(me.id)` check + `throw new Error(...)`.
  return me;
}
