/**
 * THE SECURITY CAPABILITY REGISTRY — one table, one place, no scattered names.
 *
 * Device access control and privileged attendance management are decided HERE
 * and nowhere else. Every guard in `lib/security/*`, every server action and
 * every route handler asks this module; none of them names a person.
 *
 * ── WHY A CAPABILITY TABLE AND NOT `if (email === "manan@…")` ──────────────
 * The brief asks for Manan to reach the WMS from any device, and for exactly
 * three people to administer devices. Written as inline email tests those rules
 * end up copied into every file that needs them, and the copies drift — which is
 * precisely how `ATTENDANCE_ADMIN_EMAILS` and `CLIENT_LOCATION_EDITOR_EMAILS`
 * came to hold different memberships for what began as one idea (see
 * lib/auth/attendance-permissions.ts). A capability is granted once, in the
 * GRANTS table below, and read by name everywhere else. Adding a second person
 * who may work from any device is one line, in one file, visible in review.
 *
 * ── MATCHED ON EMAIL, NOT EMPLOYEE ID ──────────────────────────────────────
 * Same reasoning as the existing allow-lists: employee uuids differ between
 * production and any restored database, and a stale uuid fails SILENTLY — the
 * person simply finds a capability missing with no error to explain why. The
 * address used is `employees.email` (the APP LOGIN), lowercased, never a
 * correspondence address.
 *
 * ── PURE ───────────────────────────────────────────────────────────────────
 * No `server-only`, no I/O. Client components import these to HIDE controls, and
 * hiding a control is presentation, never authorization: every write path calls
 * the predicate again on the server.
 */

/** The capabilities this security system grants. */
export type SecurityCapability =
  /**
   * `device_restriction_required = false`.
   *
   * The holder reaches the WMS from ANY device — no registered-device check at
   * all. Everyone without it is limited to their registered desktop and phone.
   */
  | "device.exempt_from_restriction"
  /**
   * May approve, register, revoke or otherwise change ANY employee's device
   * authorization. Deliberately narrower than `isAdmin` and narrower than
   * `ATTENDANCE_ADMIN_EMAILS`: whoever can register a device against a person
   * can then act as that person, so this is the hinge the whole guarantee turns
   * on.
   */
  | "device.manage"
  /**
   * May modify ANOTHER employee's attendance, past the employee's own 15-minute
   * correction window, and past the monthly lock.
   *
   * NOT granted by `isAdmin`. An ordinary admin or manager holds none of this —
   * that is the point of the capability existing separately.
   */
  | "attendance.manage_others"
  /** May read the attendance change log (the immutable audit trail). */
  | "attendance.view_audit_log"
  /**
   * MASTER ADMIN — may open the permission-management module and change who can
   * see, read and edit any module, sub-module or sub-sub-module.
   *
   * The most powerful capability in the application, because it is the one that
   * decides all the others. Held by exactly two people (the brief: "initially
   * available ONLY to Manan and Rohan").
   *
   * Deliberately SEPARATE from `isSuperAdmin`, even though the two lists happen
   * to hold the same addresses today. Super-admin means "may promote and demote
   * admins"; this means "may rewrite the permission matrix". They coincide now
   * and will not always, and collapsing them would mean a third super-admin
   * silently acquires the permission matrix as a side effect of an unrelated
   * grant.
   */
  | "master_admin.manage"
  /**
   * MAY CREATE, ISSUE AND EMAIL HR LETTERS WITHOUT BEING AN ADMIN.
   *
   * Appointment, increment, experience and full-and-final letters were all
   * gated on `isAdmin`, which is far broader than the job. HR staff who need to
   * send one had to be made full admins — able to manage employees and settings
   * across the whole application — to do it.
   *
   * This is the narrow alternative. Admins and super-admins hold it
   * automatically (nothing about their behaviour changes); anybody else gets it
   * as a grant on their employee record.
   *
   * ── WHY IT IS IN THE DATABASE AND NOT HERE ────────────────────────────────
   * It is `DB_BACKED_CAPABILITIES` in lib/security/capability-grants.ts, for the
   * same reason `master_admin.manage` is: the point of the capability is that an
   * owner can hand it to somebody without a deploy. Granting it through the
   * GRANTS table below would defeat that.
   *
   * Its guards are a page and two route handlers, all already async — which is
   * the precondition for a capability being stored as data (see migration 0226's
   * CHECK constraint; migration 0228 widens it to admit this one).
   */
  | "hr.letters.issue"
  /**
   * EXEMPT FROM THE COMPULSORY DAILY-START GATES.
   *
   * The holder is never blocked from using the WMS by the post-login walls:
   * Start My Day, the committed-items minimum (3 for an individual contributor,
   * 5 for a manager), or the daily-checklist plan gate.
   *
   * ── AN EXCEPTION TO ENFORCEMENT, NOT A REMOVAL OF THE FEATURE ────────────
   * The gates stay exactly as they are for everybody else. This is one
   * predicate consulted inside the gate functions themselves
   * (lib/daily-checklist/gate.ts), so it applies to every caller — the `(app)`
   * layout, the hub, and anything added later — rather than being re-stated at
   * each call site where one copy would eventually be forgotten.
   *
   * It does NOT touch attendance grading. The holder's days are still graded by
   * the same rules as everyone's: not punching still reads as an absence. This
   * capability is about whether the application refuses to open, which is what
   * "must not be required to Start My Day in order to proceed" asks for.
   */
  | "daily_start.exempt"
  /**
   * MAY DELETE A BILLING MASTER ENTITY.
   *
   * The brief: "Deleting an entity must be accessible ONLY to Manan ... Even if
   * another user has Entity Edit, Admin access, File Manage, or other Billing
   * Master permissions, they must NOT be able to delete an entity."
   *
   * ── WHY A CAPABILITY OF ITS OWN, NOT THE FOUNDER ROLE ───────────────────
   * `lib/auth/founder.ts` already knows Manan's address, and testing it would
   * have worked today. But it means "the founder", and this rule is not about
   * being the founder — it is about one irreversible operation on one master.
   * Keyed off the founder, a change of founder silently moves the authority,
   * and a second person who one day needs it could only be added by making
   * them a founder. Here it is one line in this table.
   *
   * ── WHAT MAKES THIS DELETION DIFFERENT ───────────────────────────────────
   * Deleting an entity removes the GST number, bank account and signature that
   * past invoices were issued under, and the brief explicitly permits doing so
   * even when invoices reference it. Nothing else in the Billing Master is
   * unrecoverable; this is, which is why it is the narrowest grant here.
   *
   * Checked against the REAL signed-in person, never the delegated identity —
   * see `requireBillingEntityDelete`.
   */
  | "billing_entity.delete"
  /**
   * MAY CHANGE INCENTIVE ELIGIBILITY — who is on the Incentive Chart.
   *
   * The brief: "Only Manan Vasa can change eligibility." Adding somebody to an
   * incentive is deciding that they may earn money from it, which is why this
   * is narrower than editing the incentive itself: an admin may correct a
   * scheme's amount or description without also choosing who collects it.
   *
   * ── WHY A CAPABILITY, NOT THE FOUNDER ROLE ──────────────────────────────
   * The same reasoning as `billing_entity.delete` above, and it has already
   * been proved right once: keyed off "the founder", a change of founder
   * silently moves the authority, and a second person who one day shares it
   * could only be added by making them a founder. Here it is one line in this
   * table, visible in review. (`canReviewIncentives` in
   * lib/auth/incentive-permissions.ts is the founder test, and it answers a
   * different question — who decides a REQUEST.)
   *
   * Checked against both the real and the effective identity — see
   * `mayManageIncentiveEligibility` in lib/incentive/eligibility-guard.ts.
   */
  | "incentive_eligibility.manage"
  /**
   * May grant TEMPORARY DELEGATED ACCESS to any employee's account, regardless
   * of the reporting hierarchy.
   *
   * A manager does not need this: they may already grant access to their own
   * reports (see `canGrantDelegatedAccessTo`, which reads the org chart). This
   * covers the cases the hierarchy cannot express — a founder testing across
   * teams, or someone standing in while a manager is away.
   */
  | "delegated_access.grant_any"
  /**
   * May change a DCC entry for a day that has CLOSED, for any employee.
   *
   * Everyone else's entries lock at 11:59 pm IST on the day itself (account
   * holder, 2026-09-15; see lib/dcc/entry-lock.ts). Deliberately NOT a
   * super-admin side effect: a second super-admin must not silently be able to
   * rewrite last month's compliance record.
   */
  | "dcc.edit_past_entries"
  /**
   * A DCC KPI this person GIVES is protected: nobody else may delete it — not
   * the Team Lead who manages the owner, not the owner, not another super-admin.
   *
   * Team Leads add and remove KPIs for themselves and their downline, but may
   * not delete one Manan Sir gave (account holder, 2026-09-15; see
   * lib/dcc/item-lock.ts).
   */
  | "dcc.protected_kpi_author"
  /**
   * May change the shared Subject and Client dropdowns — add, rename, reorder,
   * hide or delete — in the Admin Panel and from the task form's "+ Add new".
   *
   * Manan Sir, Jeevan and Rohan only (account holder, 2026-09-15). Deliberately
   * NOT "any admin": every task, goal, checklist and project files under these
   * names, and one careless rename or duplicate splits that history in two.
   */
  | "task_rosters.manage"
  /**
   * MAY SEE AND MAINTAIN EVERY EMPLOYEE'S WCC AND MCC COMPLIANCES.
   *
   * The two checklists are administrative: whoever prepares the roster sets the
   * compliances up, records what was done and keeps them right. That person is
   * an HR admin, a coordinator or an intern handed the job — and is usually NOT
   * the manager of the people on the list.
   *
   * ── WHY IT IS IN THE DATABASE AND NOT HERE ────────────────────────────────
   * It is `DB_BACKED_CAPABILITIES` in lib/security/capability-grants.ts, for the
   * same reason `hr.letters.issue` is: the point is that the owner can hand it
   * to somebody from the employee editor without a deploy. Granting it through
   * the GRANTS table below would defeat that, so no address appears there.
   *
   * ── WHY NOT THE ORG CHART, WHICH ALREADY WORKS ────────────────────────────
   * Making somebody the manager of everyone also decides who approves their
   * attendance and who may hand them tasks, and it records a reporting line that
   * is not true. The narrower lever is the honest one.
   *
   * ── WHAT IT OPENS, AND WHAT IT DOES NOT ──────────────────────────────────
   * See the docstring on `loadComplianceScope` in lib/dcc/access.ts. In short:
   * WCC and MCC only — never the DCC board, the Masters screen or the call log;
   * and never the APPROVER RULING, which is `chainIds` and stays the reporting
   * chain. Running the roster is not being everybody's manager.
   *
   * Its guards are awaited (`isComplianceCoordinator`), which is the precondition
   * for a capability being stored as data — see migration 0226's CHECK and
   * migration 0248 that widens it.
   */
  | "dcc.coordinator";

/**
 * WHO HOLDS WHAT. The single source of truth.
 *
 * Keys are lowercase `employees.email`. To grant or withdraw a capability, edit
 * this table — it is the only place any of these decisions is written down, and
 * a change shows up in code review and in git history.
 */
const GRANTS: Readonly<Record<string, readonly SecurityCapability[]>> = {
  /**
   * Manan Vasa — founder / super-admin (see lib/auth/founder.ts).
   *
   * `device.exempt_from_restriction` is the brief's Manan exception: he signs in
   * from any laptop or phone without registering it. It is a CAPABILITY, not a
   * name test, so a second super-admin who later needs the same thing is added
   * on the line below rather than by touching the enforcement code.
   *
   * `attendance.manage_others` preserves what he already has today: he is a
   * super-admin, and `superAdminSetPunch` has let super-admins edit anyone's
   * attendance since it was written. The brief names Ruchita and Rutvisha and
   * says the capability must not reach "ordinary admins/managers" — Manan is
   * neither, and is separately exempted throughout. Delete this one entry to
   * make the override exactly the two named people.
   */
  "manan@unleashed.in": [
    "device.exempt_from_restriction",
    "device.manage",
    "attendance.manage_others",
    "attendance.view_audit_log",
    "master_admin.manage",
    "delegated_access.grant_any",
    /**
     * The daily-start exemption. Manan does not check in, does not run Start My
     * Day, and is not held at the 5-commitment wall — he uses the WMS without
     * being stopped by the post-login rituals.
     *
     * Granted here, to one address, rather than derived from "is the founder"
     * (lib/auth/founder.ts) or from super-admin: both would make the exemption
     * a side effect of an unrelated fact, so a second founder or a third
     * super-admin would silently acquire it. Adding somebody is one line, in
     * this table, visible in review.
     */
    "daily_start.exempt",
    /**
     * Changes DCC entries for days that have closed, for any employee. Everyone
     * else's entries lock at 11:59 pm IST on the day (account holder,
     * 2026-09-15). Granted to this one address, not to super-admins.
     */
    "dcc.edit_past_entries",
    /**
     * A DCC KPI he gives can be deleted by him alone — Team Leads may add KPIs
     * for their team but not remove his (account holder, 2026-09-15).
     */
    "dcc.protected_kpi_author",
    /** Changes the Subject and Client dropdowns (2026-09-15). */
    "task_rosters.manage",
    /**
     * Deleting a Billing Master entity. THE ONLY HOLDER — the brief names him
     * alone, and deliberately says that Entity Edit, admin rights and File
     * Manage must none of them be enough. Rohan holds `master_admin.manage`
     * and is not on this line; that is the intended asymmetry, not an omission.
     */
    "billing_entity.delete",
    /**
     * Changing who is eligible for an incentive. THE ONLY HOLDER — the brief
     * names him alone, and being an admin with full Incentive Master edit
     * rights is deliberately not enough.
     */
    "incentive_eligibility.manage",
  ],

  /**
   * Rohan Choudhary — MASTER ADMIN + device administrator.
   *
   * The second of the two people the brief names for the permission matrix. He
   * is already a super-admin (lib/auth/super-admin.ts).
   *
   * `device.manage` was DELIBERATELY WITHHELD here until 2026-09-11, and the
   * reason it was withheld still stands, so it is recorded rather than deleted:
   * whoever can register a device against a person can then sign in as that
   * person from it, which makes this grant the hinge the device guarantee turns
   * on (see the `device.manage` docstring above). It was added on an explicit
   * operator instruction, making him the fourth device administrator alongside
   * Manan, Ruchita and Rutvisha.
   *
   * `device.exempt_from_restriction` followed on the same day, for a concrete
   * reason: `device.manage` alone did not let him in. The device gate runs
   * BEFORE capabilities are consulted, so his second browser landed `pending`
   * and he could not reach the screen on which he would have approved it — the
   * deadlock the "Manan exception" exists to avoid, reached by the second
   * person to need it. He is now the second holder of that exception.
   *
   * WHAT IT COSTS, stated plainly: he no longer has to register a device, so a
   * stolen password for this account works from any laptop or phone in the
   * world, with no second factor and no device row to revoke. That is the whole
   * protection the device system provides, waived for this account.
   *
   * NOT granted: `attendance.manage_others` and `attendance.view_audit_log`,
   * which Ruchita and Rutvisha hold. Those are a separate power — editing other
   * people's attendance past the lock — and nothing about administering devices
   * requires them. Grants stay itemised per person rather than bundled into a
   * "master admin role" precisely so one can be added without the others
   * following by accident.
   */
  "rohanchoudhary.altuscorp@gmail.com": [
    "device.exempt_from_restriction",
    "device.manage",
    "master_admin.manage",
    "delegated_access.grant_any",
    /** Changes the Subject and Client dropdowns (2026-09-15). */
    "task_rosters.manage",
    "attendance.view_audit_log",
  ],

  /**
   * Jeevan Bharambe — changes the Subject and Client dropdowns (account holder,
   * 2026-09-15). Not an admin: this opens the Admin Panel's Subjects and Clients
   * screens to him and nothing else (see app/(admin)/admin/layout.tsx).
   */
  "jeevanbharambe.altuscorp@gmail.com": ["task_rosters.manage"],

  /** Ruchita Ambre — device administrator + privileged attendance manager. */
  "ruchitaambre.altuscorp@gmail.com": [
    "device.manage",
    "attendance.manage_others",
    "attendance.view_audit_log",
  ],

  /** Rutvisha Mehta — device administrator + privileged attendance manager. */
  "rutvishamehta.altuscorp@gmail.com": [
    "device.manage",
    "attendance.manage_others",
    "attendance.view_audit_log",
  ],
};

/** Does this person hold this capability? The one question every guard asks. */
export function hasCapability(
  email: string | null | undefined,
  capability: SecurityCapability,
): boolean {
  if (!email) return false;
  return (GRANTS[email.trim().toLowerCase()] ?? []).includes(capability);
}

/**
 * Every address holding a capability — the REVERSE lookup.
 *
 * Exists so a notification can reach "whoever can approve a device" without
 * naming anybody. The alternative is a second hand-maintained list of
 * recipients, which is the same drift this file exists to prevent: someone
 * granted `device.manage` above would silently not be told about the approvals
 * they are now responsible for.
 *
 * Returns EMAILS, not employee ids, because the grants table is keyed on email
 * for the reasons in this file's header. Callers resolve them to employee rows.
 */
export function emailsWithCapability(capability: SecurityCapability): string[] {
  return Object.entries(GRANTS)
    .filter(([, caps]) => caps.includes(capability))
    .map(([email]) => email);
}

/**
 * Is this person subject to the registered-device restriction?
 *
 * The brief's `device_restriction_required` flag, expressed as the absence of an
 * exemption. Phrased POSITIVELY on purpose: the default for an unknown address
 * is `true` (restricted), so a typo in the grants table above fails closed.
 */
export function deviceRestrictionRequired(email: string | null | undefined): boolean {
  return !hasCapability(email, "device.exempt_from_restriction");
}

/** May approve / register / revoke devices for anyone. */
export function canManageDevices(email: string | null | undefined): boolean {
  return hasCapability(email, "device.manage");
}

/** May modify another employee's attendance, and override the time locks. */
export function canManageOthersAttendance(email: string | null | undefined): boolean {
  return hasCapability(email, "attendance.manage_others");
}

/** May read the attendance change log. */
export function canViewAttendanceAuditLog(email: string | null | undefined): boolean {
  return hasCapability(email, "attendance.view_audit_log");
}

/**
 * `isMasterAdmin` USED TO LIVE HERE. It has MOVED — import it from
 * `lib/security/capability-grants.ts`.
 *
 * It is no longer a pure function over `GRANTS`: master-admin membership is now
 * a row in `capability_grants` (migration 0226) so the owner can grant it from
 * the Admin panel without a deploy. Reading that row makes the predicate
 * ASYNC — one `React.cache()`d query per request.
 *
 * ── WHY THERE IS NO FUNCTION HERE TO KEEP OLD IMPORTS COMPILING ─────────────
 * A synchronous `isMasterAdmin` left behind for compatibility would be a TRAP:
 * it compiles, it returns a plausible `false` for a granted master admin, and
 * it fails SILENTLY. That is exactly the failure this file's own header warns
 * about, and it is why `lib/auth/super-admin.ts` removed its predecessor rather
 * than keeping it: "an exported function still implementing the narrower rule is
 * exactly the kind of thing a future caller imports by name and trusts." Let the
 * import fail loudly instead.
 *
 * `GRANTS` above still names the two BOOTSTRAP master admins, and
 * `emailsWithCapability("master_admin.manage")` still returns exactly them — that
 * is the fallback the async reader uses when the table cannot be read, so there
 * is always a way back into the permission matrix.
 */

/** May grant temporary delegated access to ANYONE, bypassing the hierarchy.
 *  Managers get a narrower version from the org chart — see
 *  lib/auth/delegation-permission.ts. */
export function canGrantAnyDelegatedAccess(email: string | null | undefined): boolean {
  return hasCapability(email, "delegated_access.grant_any");
}

/**
 * IS THIS PERSON EXEMPT FROM THE COMPULSORY DAILY-START GATES?
 *
 * Read inside the gate functions in lib/daily-checklist/gate.ts, which is the
 * single place the answer is applied — so the `(app)` layout, the hub and any
 * future caller all inherit it, and the front end cannot disagree with the back
 * end about who is exempt.
 *
 * Fails CLOSED: an unknown or absent address is NOT exempt, so a typo in the
 * grants table leaves the gates fully enforced rather than quietly open.
 */
export function isExemptFromDailyStart(email: string | null | undefined): boolean {
  return hasCapability(email, "daily_start.exempt");
}

/**
 * MAY THIS PERSON CHANGE A DCC ENTRY FOR A DAY THAT HAS CLOSED?
 *
 * Read by the DCC write core (lib/dcc/write.ts), which both the website and the
 * mobile app save through, and by the fill board to show a closed day as open
 * for this person. Fails CLOSED: an unknown address may not edit the past.
 */
export function canEditPastDccEntries(email: string | null | undefined): boolean {
  return hasCapability(email, "dcc.edit_past_entries");
}

/**
 * ARE THE DCC KPIs THIS PERSON GIVES PROTECTED FROM DELETION BY OTHERS?
 *
 * Read by lib/dcc/item-lock.ts. Fails CLOSED toward the ordinary rule: an
 * unknown creator (or a KPI with no recorded creator) is not protected.
 */
export function isProtectedDccKpiAuthor(email: string | null | undefined): boolean {
  return hasCapability(email, "dcc.protected_kpi_author");
}

/**
 * MAY THIS PERSON CHANGE THE SUBJECT AND CLIENT DROPDOWNS?
 *
 * Read by the Admin Panel's Subjects and Clients actions and pages, by the task
 * form's "+ Add new client / subject" (lib/auth/roster-permission.ts), and by
 * the Admin Panel layout. Fails CLOSED: being an admin grants nothing here.
 */
export function canManageTaskRosters(email: string | null | undefined): boolean {
  return hasCapability(email, "task_rosters.manage");
}

export const TASK_ROSTER_REFUSAL = "Only Manan Sir, Jeevan and Rohan can change the Subject and Client lists.";

/**
 * MAY DELETE A BILLING MASTER ENTITY.
 *
 * Read by the server action that performs the delete and, separately, by the
 * page that decides whether to render the control. The action is the boundary:
 * hiding the button is presentation, and the brief asks for both ("Hide the
 * delete action for unauthorized users AND enforce the restriction
 * server-side").
 *
 * Fails CLOSED. An unknown address deletes nothing.
 */
export function canDeleteBillingEntity(email: string | null | undefined): boolean {
  return hasCapability(email, "billing_entity.delete");
}

export const MASTER_ADMIN_REFUSAL =
  "Only the master administrators can change module permissions.";

export const DELEGATED_ACCESS_REFUSAL =
  "You are not authorized to grant temporary access to that account.";

/* ── Refusal messages. Name the CAPABILITY, never the people who hold it. ─── */

export const DEVICE_MANAGE_REFUSAL =
  "Only the device administrators can register, approve or revoke devices.";

export const ATTENDANCE_OTHERS_REFUSAL =
  "You are not authorized to change another employee's attendance.";

export const ATTENDANCE_AUDIT_REFUSAL =
  "You are not authorized to view the attendance change log.";

export const BILLING_ENTITY_DELETE_REFUSAL =
  "Deleting a billing entity is restricted. Entity edit access does not include it.";

/**
 * MAY CHANGE WHO IS ELIGIBLE FOR AN INCENTIVE.
 *
 * Read by the eligibility actions that perform the change and, separately, by
 * the page that decides whether to render the controls. The action is the
 * boundary; hiding a checkbox is presentation.
 *
 * Fails CLOSED. An unknown address changes nobody's eligibility.
 */
export function canManageIncentiveEligibility(email: string | null | undefined): boolean {
  return hasCapability(email, "incentive_eligibility.manage");
}

export const INCENTIVE_ELIGIBILITY_REFUSAL =
  "Only Manan Vasa can change who is eligible for an incentive. Incentive Master edit access does not include it.";
