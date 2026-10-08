import type { LucideIcon } from "lucide-react";
import {
  UserSearch,
  ClipboardCheck,
  Briefcase,
  UserCheck,
  DoorOpen,
  LogOut,
  CalendarDays,
  ScrollText,
  LifeBuoy,
  FolderOpen,
  Target,
  Receipt,
  ClipboardList,
  BookUser,
  FolderArchive,
  Package,
  LayoutDashboard,
} from "lucide-react";

import { HR_STAGES, hrItemHref } from "@/lib/hr/lifecycle";

/**
 * The HR console's navigation model — the module rail (left) and the step list
 * (middle) of the three-column HR workspace.
 *
 * This is a VIEW over lib/hr/lifecycle.ts, never a second source of truth: the
 * six lifecycle stages and every step inside them are read straight from
 * HR_STAGES, so a change there flows into the console with no edit here. What
 * this file adds is the console's own taxonomy — the standalone HR surfaces
 * (Holiday List, Policies, HR Help Desk, …) that sit alongside the lifecycle in
 * the rail but aren't part of the employee journey.
 */

export type HrConsoleSubModule = {
  id: string;
  title: string;
  blurb: string;
  Icon: LucideIcon;
  href: string;
  /** Approved letter code, when this is a catalogue letter. */
  code?: string;
  /** Lives outside /hr — opening it leaves the console shell behind. */
  external: boolean;
};

export type HrConsoleModule = {
  id: string;
  title: string;
  Icon: LucideIcon;
  /** Set when the module IS the destination (it has no inner steps). */
  href?: string;
  external: boolean;
  subModules: HrConsoleSubModule[];
};

/**
 * The console layout wraps /hr/* only. Anything else — /support, /policies,
 * /communications — is a real HR surface that simply lives at its own top-level
 * route, so selecting it navigates out of the three-column shell. The list marks
 * those so the UI can badge them rather than pretending they open inline.
 */
export function isOutsideConsole(href: string): boolean {
  return !href.startsWith("/hr");
}

/**
 * The old /hr landing opened the all-policies sheet from a `?policies=1` query
 * param. The console replaces that landing, so the param has nothing to open —
 * point the step at the real policies route instead. Remapped HERE rather than
 * in lifecycle.ts so the stage pages and letter rail keep their existing links.
 */
const HREF_OVERRIDES: Record<string, string> = {
  "/hr?policies=1": "/policies",
};

/** The design's rail icons for the six lifecycle stages. */
const STAGE_ICONS: Record<string, LucideIcon> = {
  "pre-interview": UserSearch,
  "post-interview": ClipboardCheck,
  "pre-joining": Briefcase,
  "post-joining": UserCheck,
  during: DoorOpen,
  exit: LogOut,
};

const lifecycleModules: HrConsoleModule[] = HR_STAGES.map((stage) => ({
  id: stage.slug,
  title: stage.title,
  Icon: STAGE_ICONS[stage.slug] ?? stage.Icon,
  external: false,
  subModules: stage.items.map((item) => {
    const raw = hrItemHref(stage.slug, item);
    const href = HREF_OVERRIDES[raw] ?? raw;
    return {
      id: `${stage.slug}/${item.slug}`,
      title: item.label,
      blurb: item.blurb,
      Icon: item.Icon,
      href,
      code: item.code,
      external: isOutsideConsole(href),
    };
  }),
}));

/** The standalone HR surfaces — no inner steps, the rail row IS the link. */
const standalone: Array<{ id: string; title: string; Icon: LucideIcon; href: string }> = [
  // The console's real front door. Keep it in this rail's own source rather
  // than the shared module nav: HR renders HrModuleRail, not MainNav.
  { id: "dashboard", title: "Dashboard", Icon: LayoutDashboard, href: "/hr" },
  { id: "directory", title: "Directory", Icon: BookUser, href: "/hr/directory" },
  /* THREE SURFACES LEFT THIS RAIL ON 2026-09-12.
       Job Description → Operations  (/operations/job-description)
       Broadcasts      → Operations  (/communications)
       Salary Slip     → Employees   (/salary-slip)
     Their routes moved too where they had to: anything under app/(app)/hr/ is
     wrapped in the HR console shell, so a rail row elsewhere would have opened a
     page still wearing HR's chrome. The old paths redirect.

     A FOURTH LEFT ON 2026-09-17:
       Recruitment JDs → Operations  (/operations/masters/recruitment-jd)
     It is a master — the JD we advertise a role with — so the account holder put
     it beside the other two job-description masters. Same rule as the three
     above: the route moved out of app/(app)/hr/ and the old path redirects. */
  { id: "holiday-list", title: "Holiday List", Icon: CalendarDays, href: "/hr/holidays" },
  { id: "policies", title: "Policies", Icon: ScrollText, href: "/policies" },
  // "HR Help Desk", not "Help Desk" (2026-09-12): there is more than one help
  // desk in the company's vocabulary, and a rail row inside HR that claims the
  // generic name is the one people raise IT tickets on.
  { id: "help-desk", title: "HR Help Desk", Icon: LifeBuoy, href: "/support" },
  { id: "hr-record", title: "HR Record", Icon: FolderOpen, href: "/hr/record" },
  // Address Book + Asset Register (0227) — office registers, not lifecycle steps.
  { id: "address-book", title: "Address Book", Icon: BookUser, href: "/hr/address-book" },
  { id: "asset-register", title: "Asset Register", Icon: Package, href: "/hr/assets" },
  { id: "kpi-management", title: "KPI Management", Icon: Target, href: "/hr/kpi" },
  // The HR-wide forms register is a mode inside HR Record, not a second module.
  // Per-person ZIP download + the scheduled Google Drive save (0225). HR admins only.
  { id: "records-backup", title: "Records Backup", Icon: FolderArchive, href: "/hr/records-backup" },
];

export const HR_CONSOLE_MODULES: HrConsoleModule[] = [
  ...lifecycleModules,
  ...standalone.map((m) => ({
    id: m.id,
    title: m.title,
    Icon: m.Icon,
    href: m.href,
    external: isOutsideConsole(m.href),
    subModules: [] as HrConsoleSubModule[],
  })),
];

/** Compare a pathname against an href, ignoring any query string on the href. */
function matches(pathname: string, href: string): boolean {
  const path = href.split("?")[0] ?? href;
  // `/hr` is the console dashboard, not a parent module: matching it as a
  // prefix would make Dashboard swallow every lifecycle route under `/hr/*`.
  return pathname === path || (path !== "/hr" && pathname.startsWith(path + "/"));
}

/**
 * Which module + step the current route sits in. Steps are checked before
 * module hrefs so a step always wins over its module's own landing route, and
 * the LONGEST matching step wins so /hr/letters/<key> can't be shadowed by a
 * shorter prefix.
 */
export function locateHrRoute(pathname: string): {
  module: HrConsoleModule | null;
  subModule: HrConsoleSubModule | null;
} {
  // A standalone module whose href is EXACTLY this route wins outright — that
  // rail row is the destination, so the rail should light it up. Checked ahead
  // of the step scan below because one lifecycle step (Pre-Joining → "Policy
  // Signatures") points at the same /policies route: without this, standing on
  // the standalone Policies module would highlight Pre-Joining instead.
  // Exact-match only, so prefix cases still fall through to the ordinary
  // module scan further down and nothing else changes.
  for (const mod of HR_CONSOLE_MODULES) {
    const href = mod.href ? (mod.href.split("?")[0] ?? mod.href) : null;
    if (href && href === pathname) return { module: mod, subModule: null };
  }

  let best: { module: HrConsoleModule; subModule: HrConsoleSubModule } | null = null;
  for (const mod of HR_CONSOLE_MODULES) {
    for (const sub of mod.subModules) {
      if (!matches(pathname, sub.href)) continue;
      const len = (sub.href.split("?")[0] ?? sub.href).length;
      const bestLen = best ? (best.subModule.href.split("?")[0] ?? "").length : -1;
      if (len > bestLen) best = { module: mod, subModule: sub };
    }
  }
  if (best) return best;

  for (const mod of HR_CONSOLE_MODULES) {
    if (mod.href && matches(pathname, mod.href)) return { module: mod, subModule: null };
  }
  // The stage sub-hub itself (/hr/<stage>) has no step of its own.
  for (const mod of HR_CONSOLE_MODULES) {
    if (mod.subModules.length > 0 && matches(pathname, `/hr/${mod.id}`)) {
      return { module: mod, subModule: null };
    }
  }
  return { module: null, subModule: null };
}
