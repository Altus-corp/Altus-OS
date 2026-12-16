/**
 * SOLE ACCESS — only the employees listed here may sign in to the WMS, and each
 * of them may see only the HR room.
 *
 * Set up by explicit instruction from the account owner (2026-12-16). The
 * employee IDs are hardcoded on that instruction. To restore normal access, set
 * SOLE_ACCESS_ENABLED to false and deploy, or remove the entries.
 *
 * Enforced in four places:
 *   · sign-in — `getSignedInEmployee` treats any other employee as signed out;
 *   · access — `accessFor` gives a listed employee no admin, Super Admin or
 *     department rights, and `canAccessWorkspace` allows only SOLE_ACCESS_ROOM;
 *   · layouts — the (app) and (admin) layouts send a listed employee to the HR
 *     room for every other path, including paths that belong to no room;
 *   · data layer — `requireWorkspace` refuses any room other than HR.
 *
 * Not covered by this module: server actions and route handlers that do not call
 * `requireWorkspace`, and the mobile app's own token login (lib/auth/mobile.ts).
 */

import type { WorkspaceId } from "@/lib/workspaces";

export const SOLE_ACCESS_ENABLED = true;

export const SOLE_ACCESS_ROOM: WorkspaceId = "hr";

export const SOLE_ACCESS_EMPLOYEE_IDS: readonly string[] = [
  "470196fa-95ac-4ba1-9d27-f9ac8a80c360",
  "03820b0e-f529-4597-85cd-b21cda6fcba4",
];

/** Is this employee one of the listed sole-access people? */
export function isSoleAccessEmployee(employeeId: string): boolean {
  return SOLE_ACCESS_ENABLED && SOLE_ACCESS_EMPLOYEE_IDS.includes(employeeId);
}

/** Must this employee be refused sign-in because sole access is on? */
export function soleAccessBlocksSignIn(employeeId: string): boolean {
  return SOLE_ACCESS_ENABLED && !SOLE_ACCESS_EMPLOYEE_IDS.includes(employeeId);
}
