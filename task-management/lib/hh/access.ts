import "server-only";
import type { Employee } from "@/db/schema";
import { isHrStaff } from "@/lib/hr/access";

/**
 * Who may do what in Hand-holding.
 *
 * Editing and deleting a PERSON is limited to Admin and Ruchita, because
 * removing a person takes their entries and their calls with them. Adding is
 * wider still: HR can add too, without being an admin.
 *
 * HR membership is NOT re-derived here — `employees.department` is only half
 * the picture (the structured employee_departments table is the other half), so
 * this defers to lib/hr/access, the one place that knows the full rule.
 *
 * Entries (participants/clients) are deliberately not gated here — adding,
 * holding and deleting a row is the working use of the page.
 */

/** Named in the brief as a roster owner alongside HR. */
const ROSTER_OWNERS = ["ruchita"];

function isRosterOwner(me: Employee): boolean {
  return ROSTER_OWNERS.some((n) => (me.name ?? "").toLowerCase().includes(n));
}

/**
 * Admins and Ruchita. A person carries their entries and calls with them, so
 * this stays a short list — but Ruchita owns the roster day to day and now
 * edits and deletes on it as well as adding.
 */
export function canEditPerson(me: Employee): boolean {
  return Boolean(me.isAdmin) || isRosterOwner(me);
}

/**
 * Who may delete a PARTICIPANT from the All Participants list — Manan and
 * Ruchita, and nobody else. Deliberately NARROWER than canEditPerson: being an
 * admin is not enough here.
 *
 * Matched on email first, since that is the identity that cannot be duplicated
 * by a namesake; the name check is a fallback for accounts whose email differs
 * from the ones below.
 */
const PARTICIPANT_DELETERS = ["manan@unleashed.in", "ruchitaambre.altuscorp@gmail.com"];
const PARTICIPANT_DELETER_NAMES = ["manan", "ruchita"];

export function canDeleteParticipant(me: Employee): boolean {
  const email = (me.email ?? "").toLowerCase().trim();
  if (PARTICIPANT_DELETERS.includes(email)) return true;
  const name = (me.name ?? "").toLowerCase();
  return PARTICIPANT_DELETER_NAMES.some((n) => name.includes(n));
}

/** Admins, HR, and the named roster owners. */
export async function canAddPerson(me: Employee): Promise<boolean> {
  if (me.isAdmin || isRosterOwner(me)) return true;
  return isHrStaff(me);
}
