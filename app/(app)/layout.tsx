import { Suspense, type ReactNode } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { Route } from "next";
import { requireUser, getDelegation } from "@/lib/auth/current";
import { exportableModules } from "@/lib/modules/backup/access";
import { BACKUP_MODULE_IDS } from "@/lib/modules/backup/registry";
import { ModuleExportBar } from "@/components/modules/module-export-bar";
import { WORKSPACE_LABEL } from "@/lib/workspaces";
import { DeviceRegistrationGate } from "@/components/security/device-registration-gate";
import { isExemptFromDailyStart } from "@/lib/security/capabilities";
import { DelegationBanner } from "@/components/auth/delegation-banner";
import { accessFor } from "@/lib/auth/workspace-access";
import { requirePathView } from "@/lib/permissions/resolve";
import { isSuperAdmin } from "@/lib/auth/super-admin";
import { gateSkipActive } from "@/lib/auth/gate-skip";
import { devAuthBypassEnabled } from "@/lib/auth/dev-bypass";
import { SkipGateButton } from "@/components/layout/skip-gate-button";
import { needsDailyChecklistPlan, needsGoalsPlanCommit } from "@/lib/daily-checklist/gate";
import { planGateOn, managerTaskGateOn, goalsCascadeEnabled, loginPlanGateOn } from "@/lib/goals/flag";
import { DailyChecklistView } from "@/components/daily-checklist/daily-checklist-view";
import { DashboardSidebar } from "@/components/layout/dashboard-sidebar";
import { ChromeShell } from "@/components/layout/chrome-shell";
import { AuraTopBar } from "@/components/layout/aura-top-bar";
import { roomsFor } from "@/lib/aura-rooms";
import { UserMenuServer } from "@/components/header/user-menu-server";
import { NewTaskTrigger } from "@/components/header/new-task-trigger";
import { NotificationBell } from "@/components/header/notification-bell";
import { ModuleFooter } from "@/components/layout/module-footer";
import { ModuleShortcuts } from "@/components/layout/module-shortcuts";
import { KeyboardShortcuts } from "@/components/layout/keyboard-shortcuts";
import { FocusMode } from "@/components/layout/focus-mode";
import { listedModules } from "@/lib/module-theme";
import { visibleModules } from "@/lib/permissions/visible-modules";
import { IdleTimerClient } from "@/components/auth/idle-timer-client";
import { ActivityTracker } from "@/components/logs/activity-tracker";
import { workspaceForPath, canAccessWorkspace, WORKSPACE_LANDING } from "@/lib/workspaces";
import { managerDailyTaskGate, isManagerWithReports } from "@/lib/manager-gates";
import { ManagerDailyTaskGate } from "@/components/manager-gates/manager-daily-task-gate";
import { BroadcastPopup } from "@/components/ecos/broadcast-popup";
import { pendingLockBroadcastForEmployee } from "@/lib/ecos/queries";
import { BroadcastLockGate } from "@/components/communications/broadcast-lock-gate";
import { TaskRealtimeProvider } from "@/components/layout/task-realtime-provider";

export default async function AppLayout({ children }: { children: ReactNode }) {
  // Load directly (no timeout wrapper). A slow read completes; wrapping auth in
  // a hard timeout turned slow-but-fine reads into thrown "We hit a snag" pages.
  const me = await requireUser();

  // `x-pathname` is set by the auth middleware (layouts can't read the path
  // otherwise) → which workspace this page belongs to.
  const pathname = (await headers()).get("x-pathname") ?? "/";
  const ws = workspaceForPath(pathname);

  // Resolved ONCE and reused: the route gate below and the module footer at the
  // bottom both need it, and `accessFor` hits the DB for the employee's
  // departments — computing it twice would double that on every page.
  const access = await accessFor(me);
  const navigationModules = await visibleModules(listedModules(access));

  // Workspace access control: department-restricted rooms (e.g. Sales) are
  // reachable only by super-admins or members of that department. Everyone else
  // is bounced to the hub before the page renders — covers deep links too.
  if (ws && !canAccessWorkspace(ws, access)) {
    redirect("/hub");
  }
  // SOLE ACCESS: every path outside the one allowed room goes there, including
  // paths that belong to no room (`ws` is null for those).
  if (access.soleAccessRoom && ws !== access.soleAccessRoom) {
    redirect(WORKSPACE_LANDING[access.soleAccessRoom] as Route);
  }

  // ── THE PERMISSION MATRIX, ENFORCED FOR EVERY ROUTE IN THE ROOM ──────────
  //
  // Resolved from `x-pathname` and applied HERE, beside the workspace gate,
  // rather than page by page. That is the whole difference between a permission
  // system and a decorative one: there are ~200 routes under `(app)`, and a
  // matrix enforced only on the pages somebody remembered to annotate is a
  // matrix that lets a denied module through by direct URL.
  //
  // `requirePathView` is a no-op for a path the catalogue does not claim, so
  // nothing that has not been deliberately classified starts refusing people.
  // It redirects to the hub, matching the workspace gate above — the person is
  // properly signed in and has done nothing wrong.
  //
  // It does NOT cover server actions; those are POSTs that never render a
  // layout. EDIT is therefore enforced inside the actions themselves
  // (`requireModuleEdit`), which is the only place that can.
  await requirePathView(pathname);

  // The daily ritual gate chain. Policy: a COMPULSORY post-login wall — the daily
  // rituals (plan-your-day / manager duties) must be done before ANY app surface
  // opens, INCLUDING the hub launcher. There is no ungated landing spot: you
  // cannot slip past by going to /hub or any other route. All checks are
  // day-scoped + FAIL-OPEN, so a finished ritual / DB hiccup never traps anyone,
  // and the manager duties have a kill-switch (MANAGER_GATES_OFF).
  //
  // The gate view takes over full-screen and its ritual is filled inline (no
  // navigation), so gating every route is safe — the manager duty routes
  // (/tasks/new, /weekly-goals) stay reachable via the `onDutyRoute` exemption.
  //
  // Daily gate chain. COMPULSORY for everyone (incl. super-admins): the PLAN
  // gate (daily checklist). SKIPPABLE by super-admins ONLY: the MANAGER
  // (assign-tasks) gate — Sir: "me and manan get a skip button on the review and
  // assigning page only, NOT on the daily checklist page". A super-admin's "Skip
  // for today" (sa_gate_skip cookie) bypasses ONLY that. Day-scoped + FAIL-OPEN.
  //
  // ── ONE EXEMPTION, APPLIED TO THE WHOLE CHAIN (0222) ──────────────────────
  // `daily_start.exempt` holders skip every gate below: plan and manager assign.
  // `needsDailyChecklistPlan` and `needsGoalsPlanCommit` already honoured it
  // inside lib/daily-checklist/gate.ts, but the manager gate lives in another
  // module and did not — so the exemption held for some of the chain and not the
  // rest, which is not an exemption.
  //
  // Applied HERE, where the chain is enforced, rather than by editing four gate
  // modules: one place to read, one place to change, and no way for the gates to
  // disagree about who is exempt.
  if (!isExemptFromDailyStart(me.email)) {
    const firstName = me.name.split(" ")[0] ?? me.name;

    const isManager = await isManagerWithReports(me.id).catch(() => false);

    // ── COMPULSORY — PLAN gate. Two implementations, switched by planGateOn():
    //    • NEW (planGateOn on): the redesigned Plan-Your-Day at /my-day with
    //      a role-based minimum (3 IC / 5 manager, design §4). Under-min → send
    //      them to /my-day; the plan route itself is exempt (else it loops).
    //      BOTH the exemption and the target moved with the planner when it
    //      left /goals/plan for the WMS room — they must always name the SAME
    //      path as the page, or the exemption stops matching the redirect and
    //      every gated request bounces forever.
    //    • LEGACY (default, planGateOn off): the daily-checklist plan gate for
    //      non-managers, rendered inline. UNCHANGED — flipping the flag on is the
    //      only thing that swaps behaviour. Counts the same committed-items set
    //      as the client either way, so it can't drift/buffer. ──
    if (planGateOn() && goalsCascadeEnabled()) {
      // `/goals/plan` stays exempt too: it is now a redirect stub to /my-day,
      // and gating it would bounce the request before the stub could forward.
      const onPlanRoute =
        pathname.startsWith("/my-day") || pathname.startsWith("/goals/plan");
      if (!onPlanRoute) {
        const minItems = isManager ? 5 : 3;
        const underMin = await needsGoalsPlanCommit(me, minItems).catch(() => false);
        if (underMin) redirect("/my-day");
      }
    } else if (loginPlanGateOn() && !isManager) {
      // Legacy "commit your day" wall — now OFF by default (Sir). LOGIN_PLAN_GATE_ON=true restores.
      const mustPlan = await needsDailyChecklistPlan(me).catch(() => false);
      if (mustPlan) {
        return <DailyChecklistView employeeId={me.id} greetingName={firstName} mode="gate" />;
      }
    }

    // ── SKIPPABLE by super-admins — the manager duties (assign + review). ──
    const canSkip = isSuperAdmin(me.email);
    const skipDuties = canSkip && (await gateSkipActive(me).catch(() => false));
    const withSkip = (node: ReactNode) => (canSkip ? <>{node}<SkipGateButton /></> : node);
    if (!skipDuties) {
      // MANAGER gate: give each report their daily tasks. Duty routes exempt.
      // Rewired to managerTaskGateOn() (default OFF ⇒ the "manager must assign
      // tasks daily" rule is REMOVED, per design §4). Set MANAGER_TASK_GATE_ON=
      // true to restore it. The legacy MANAGER_GATES_OFF switch no longer gates
      // this branch.
      const onDutyRoute = pathname.startsWith("/tasks/new") || pathname.startsWith("/goals/weekly");
      if (!onDutyRoute && managerTaskGateOn()) {
        const dailyGate = await managerDailyTaskGate(me.id).catch(() => null);
        if (dailyGate && !dailyGate.satisfied) {
          return withSkip(<ManagerDailyTaskGate greetingName={firstName} state={dailyGate} />);
        }
      }
    }
  }

  // ── ECOS "Compliance Lock Mode" — mandatory-broadcast APP-LOCK gate. ──
  // The LAST gate in the chain: after every daily ritual passes, if this
  // employee has an unacknowledged Critical/Emergency broadcast published with
  // `requireLock=true`, replace the whole app with a full-screen lock until they
  // acknowledge it. Acknowledging (in the gate) → router.refresh() → this layout
  // re-runs → the query no longer returns the broadcast → the lock clears.
  //
  // TRIPLE FAIL-OPEN so a DB hiccup can NEVER trap anyone (the app's gates were
  // once disabled after wrongly blocking attendance — we do not repeat that):
  //   1. kill-switch — ECOS_LOCK_OFF=true disables locking entirely. Default OFF
  //      (unset) = locking ACTIVE, since enforcement is the whole point; but it
  //      is trivially disableable if it ever misbehaves in prod.
  //   2. super-admin skip — the SAME `gateSkipActive` helper the manager
  //      gate uses (sa_gate_skip cookie), so a super-admin is never locked out.
  //   3. `pendingLockBroadcastForEmployee` is itself fail-open (returns null on
  //      any error), and we .catch(() => null) on top for a second guarantee.
  //   4. daily-start exemption — the same capability that clears the chain above
  //      clears this. "Not stopped by the post-login rituals" cannot mean
  //      "except the one that replaces the entire app with a lock screen".
  if (
    process.env.ECOS_LOCK_OFF !== "true" &&
    !isExemptFromDailyStart(me.email) &&
    !(await gateSkipActive(me).catch(() => false))
  ) {
    const lock = await pendingLockBroadcastForEmployee(me.id).catch(() => null);
    if (lock) {
      return (
        <BroadcastLockGate
          broadcast={{
            id: lock.id,
            title: lock.title,
            bodyHtml: lock.bodyHtml,
            priority: lock.priority,
            category: lock.category,
            senderName: lock.senderName,
            authorIdentity: lock.authorIdentity,
          }}
        />
      );
    }
  }

  // Auto sign-out after 15 minutes of inactivity → back to the login screen
  // (Sir's policy). On timeout IdleTimerClient revokes the Firebase + DB session
  // and hard-navigates to /login?reason=idle, so the next day starts fresh:
  // login → daily-checklist + weekly-goals gate → hub.
  // Sir's "left → right" layout: every module EXCEPT WMS uses a vertical LEFT-RAIL
  // instead of the top header. The rail is an IN-FLOW flex child so the page
  // (flex-1) is offset by its real width — content can never overlap it. WMS + the
  // hub keep their own top header (no rail).
  //
  // CRITICAL: the show/hide decision is made INSIDE ChromeShell (a client boundary
  // using usePathname), NOT here. This layout is SHARED and does not re-run on soft
  // navigation, so deciding here from the server `x-pathname` left the sidebar stuck
  // to the first-landed route (showing on the hub, missing on modules, only fixed by
  // a reload/HMR). ChromeShell re-evaluates on every client navigation.
  // Soft onboarding nudge — fixed-position + session-dismissible, fetches its own
  // status CLIENT-SIDE after mount (never a query on this SSR/dashboard load
  // path). Floats over any route without touching the chrome/layout branching.
  // TEMPORARY DELEGATED ACCESS — is this request acting as somebody else?
  //
  // Resolved here, in the one layout every (app) route passes through, so the
  // "acting as" banner cannot be missing from a screen. It is a cache hit:
  // `requireUser()` above already resolved the delegation on this request.
  const delegation = await getDelegation();

  return (
    <TaskRealtimeProvider>
      {/* FIRST-LOGIN DEVICE REGISTRATION (0222). Mounted first and outside
          ChromeShell so it covers the whole shell, not a pane of it. Renders
          nothing for an already-registered device, an exempt actor, or with
          enforcement off — see pendingDeviceRegistration. */}
      <DeviceRegistrationGate employee={me} />
      {delegation && (
        <DelegationBanner
          targetName={delegation.target.name}
          delegateName={delegation.delegateName}
          expiresAtIso={delegation.expiresAt.toISOString()}
        />
      )}
      <KeyboardShortcuts />
      <FocusMode />
      {/* Number-row module shortcuts (1–9, 0), the keyboard half of the module
          footer below. Mounted HERE rather than on the hub so the digits the
          footer displays actually work from inside a room — pressing 3 in WMS
          opens the third module. Placed after the gate chain's early returns, so
          a digit can never be used to walk out of a daily ritual. The allow-list
          reuses the layout's single `accessFor` result — no extra query. */}
      {/* `allowed` is `listedModules`, not MODULE_ORDER: the Control Panel is in
          it only for somebody who may enter the room, and it carries no letter,
          so `moduleForShortcut` cannot reach it either way.
          `adminAllowed` carries the standalone ADMIN PANEL entry (Alt+A). It is
          not a workspace, so it cannot travel in `allowed`; `access.isAdmin` is
          the same test the hub card and `/admin`'s own layout guard read. */}
      <ModuleShortcuts
        allowed={navigationModules}
        adminAllowed={access.isAdmin}
      />
      {/* DEV_AUTH_BYPASS=true (.env.local, non-production only) — the idle
          timer is the ONE piece of auth that still bites while the bypass is
          on: the server never redirects, but after 15 idle minutes this client
          hard-navigates to /login?reason=idle, dropping you on the sign-in
          screen anyway. Skipped alongside the rest of auth so the bypass is
          complete. See lib/auth/dev-bypass.ts. */}
      {devAuthBypassEnabled() ? null : <IdleTimerClient timeoutMinutes={15} />}
      {/* The "Please complete your Onboarding Form" nudge was mounted here and
          was REMOVED on the account holder's instruction (2026-09-22): it
          floated over every page in the app. The component still exists at
          components/onboarding/onboarding-nudge.tsx — mount it here again to
          bring it back. The onboarding form itself is untouched, and the Portal
          and HR record still prompt for it where they always did. */}
      {/* Global Logs activity tracker — buffers page visits / record views /
          searches in IndexedDB and flushes them in batches to /api/logs/ingest.
          Renders nothing; keeps the single-session/tab behaviour unchanged. */}
      <ActivityTracker />
      {/* Broadcasts (0215) — a published broadcast flashes as a centre-screen
          popup within ~5s of being sent, on whatever page the recipient is on.
          Mounted here, AFTER the gate chain's early returns, so it can never
          appear stacked on top of a daily ritual or the app-lock takeover; it
          polls client-side and draws nothing until there is one to show. */}
      <BroadcastPopup />
      {/* The app's ONE New Task dialog, mounted above ChromeShell so it exists
          on every (app) route — including the hub and the full-screen HR
          surfaces, neither of which renders a sidebar. It draws nothing; the
          global header +, the rail button and the "N" shortcut all open it by
          dispatching NEW_TASK_OPEN_EVENT. It previously lived inside the
          sidebar, gated to WMS, so those triggers were inert everywhere else. */}
      <NewTaskTrigger />
      {/* The module Export button, in the top bar of whichever room you are in.
          Rendered for the modules THIS person may export and no others; the
          download route checks again. See components/modules/module-export-bar. */}
      <ModuleExportBar
        allowed={[...(await exportableModules(me, BACKUP_MODULE_IDS))]}
        labels={WORKSPACE_LABEL}
      />
      <ChromeShell
        sidebar={<DashboardSidebar />}
        footer={<ModuleFooter access={access} modules={navigationModules} />}
        topBar={
          <AuraTopBar
            rooms={roomsFor(navigationModules)}
            bell={<NotificationBell />}
            userMenu={<UserMenuServer />}
          />
        }
      >
        {children}
      </ChromeShell>
    </TaskRealtimeProvider>
  );
}
