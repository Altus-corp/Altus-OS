import type { ReactNode } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { Route } from "next";
import { requireUser, getDelegation } from "@/lib/auth/current";
import { isSoleAccessEmployee, SOLE_ACCESS_ROOM } from "@/lib/auth/sole-access";
import { WORKSPACE_LANDING } from "@/lib/workspaces";
import { canManageTaskRosters } from "@/lib/security/capabilities";
import { isRosterOnlyPath } from "@/components/admin/roster-nav";
import { isSuperAdmin } from "@/lib/auth/super-admin";
import { AdminShell } from "@/components/admin/admin-shell";
import { DelegationBanner } from "@/components/auth/delegation-banner";
import { ActivityTracker } from "@/components/logs/activity-tracker";
import { DUMMY_MODE } from "@/lib/db/dummy-dir";

// Never cache the admin shell — it is per-user (name/email/avatar) and must be
// resolved fresh on every request so one user's render can never be served to
// another.
export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  // Admins, plus whoever may change the Subject and Client lists
  // (`task_rosters.manage` — Manan Sir, Jeevan and Rohan, 2026-09-15). Everyone
  // else is bounced cleanly to the hub instead of hitting a throwing 403
  // boundary that leaves them stuck with no way out.
  const me = await requireUser();
  // SOLE ACCESS: the admin area is outside the one allowed room.
  if (isSoleAccessEmployee(me.id)) redirect(WORKSPACE_LANDING[SOLE_ACCESS_ROOM] as Route);
  const rosterManager = canManageTaskRosters(me.email);
  const path = (await headers()).get("x-pathname") ?? "";
  const hierarchyPath = path === "/admin/hierarchy" || path.startsWith("/admin/hierarchy/");
  const hierarchyViewer = hierarchyPath && me.accountType === "employee" && me.isActive && me.employmentStatus === "active";
  if (!DUMMY_MODE && !me.isAdmin && !rosterManager && !hierarchyViewer) {
    redirect("/hub");
  }
  // Non-admins may view only Reporting Hierarchy (active employee accounts),
  // plus Subjects/Clients for roster managers. Every other Admin address is
  // rejected here; page-level guards remain in place as well.
  const rosterOnly = !DUMMY_MODE && !me.isAdmin;
  if (rosterOnly) {
    if (hierarchyViewer) {
      // Signed-in employees may view only the active reporting hierarchy here.
    } else if (path && !isRosterOnlyPath(path)) {
      redirect(rosterManager ? "/admin/subjects" : "/hub");
    }
  }
  // The "acting as" banner, for the same reason the (app) layout carries it: a
  // delegated session must never look like an ordinary one, and the Admin Panel
  // is the last place where it should. (A PRIVILEGED account can never be
  // delegated — see isPrivilegedAccount in lib/auth/delegation-permission.ts —
  // but an ordinary admin can, so this branch is reachable.)
  const delegation = await getDelegation();

  // Auto sign-out on idle was removed — sessions persist like a normal app.
  return (
    <>
      {delegation && (
        <DelegationBanner
          targetName={delegation.target.name}
          delegateName={delegation.delegateName}
          expiresAtIso={delegation.expiresAt.toISOString()}
        />
      )}
      <AdminShell
        adminName={me.name}
        adminEmail={me.email}
        avatarUrl={me.avatarUrl}
        canSeeAccounts={isSuperAdmin(me.email)}
        rosterOnly={rosterOnly}
        hierarchyOnly={rosterOnly && hierarchyPath}
      >
        {children}
      </AdminShell>
      {/* The admin panel is a separate layout tree, so it carries its own
          activity tracker — admin page visits land in the same log as the rest
          of the WMS, not a separate one. */}
      <ActivityTracker />
    </>
  );
}
