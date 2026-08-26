import { db, employees } from "@/lib/db";
import { and, asc, eq } from "drizzle-orm";
import { unstable_cache } from "next/cache";
import { CACHE_TAGS } from "@/lib/cache-tags";

/**
 * The canonical "real staff account" filter — excludes candidate guest-accounts
 * (mig 0183) from every roster/list. Candidates are also `is_active=false`, so
 * active-only queries already drop them; this closes the `includeInactive` /
 * unfiltered listers where they'd otherwise leak in.
 */
export const isStaffAccount = eq(employees.accountType, "employee");

/**
 * Returns the employee roster ordered by name.
 *
 * Defaults to ACTIVE-ONLY because the vast majority of callers feed
 * pickers (filter bars, assign-doer, reassign) where deactivated
 * employees should not be selectable. Pass `{ includeInactive: true }`
 * for admin/export views that need the full roster including
 * deactivated rows (e.g. the employees CSV export and the
 * /admin/activity + /admin/notifications recipient filters that can
 * filter on a deactivated user's historical events).
 */
export async function listEmployees(
  opts: { includeInactive?: boolean } = {},
) {
  const q = db.select().from(employees);
  return opts.includeInactive
    ? q.where(isStaffAccount).orderBy(asc(employees.name))
    : q.where(and(eq(employees.isActive, true), isStaffAccount)).orderBy(asc(employees.name));
}

export interface EmployeeOption {
  id: string;
  name: string;
}

/**
 * Slim {id,name} projection for pickers — filter-bar, assign-doer,
 * reassign-doer, etc. The full row from `listEmployees` carries 20+
 * columns including channel-config and timestamps that get serialised
 * into the RSC payload for every page render even though pickers only
 * ever read id + name. Cached with the `employees` tag so the picker
 * payload is one cache hit until an employee row actually changes.
 */
export const listEmployeeOptions = unstable_cache(
  async (): Promise<EmployeeOption[]> => {
    return db
      .select({ id: employees.id, name: employees.name })
      .from(employees)
      .where(eq(employees.isActive, true))
      .orderBy(asc(employees.name));
  },
  ["list-employee-options-active"],
  { tags: [CACHE_TAGS.employees], revalidate: 600 },
);

/**
 * ONE employee row by id, restricted to real staff accounts.
 *
 * The Attendance page's "viewing someone else" subject: every per-person number
 * on that page (schedule, worker type, weekly target, religion-aware holidays)
 * is resolved from the employee's OWN row, so an admin looking at a colleague
 * has to load that row rather than reuse their own. Deactivated staff are NOT
 * filtered out — the picker only offers active people, but a deep link to a
 * leaver's record still has to open for the admin who is auditing it.
 *
 * Returns null when the id is unknown or is a candidate/system account.
 */
export async function getEmployeeRecord(id: string) {
  if (!id) return null;
  const rows = await db
    .select()
    .from(employees)
    .where(and(eq(employees.id, id), isStaffAccount))
    .limit(1);
  return rows[0] ?? null;
}
