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
      /* BOTH predicates, matching `listEmployees` above.
    
         This filtered on `isActive` alone, so it was the ONE staff listing that
         did not also filter `account_type = 'employee'` — see the note on
         ACCOUNT_TYPES in db/enums.ts, which states that every staff listing
         does. The result is that CANDIDATE rows (interviewees, who get a real
         employees row so they can log in to an assessment) and SYSTEM accounts
         were selectable in every picker this feeds: assign-doer, reassign,
         the filter bar, the bulk-import grids. Nobody would find them in
         Admin → Employees to deactivate, because that list filters them out.
    
         Aligning it removes people from the dropdowns who were never staff. It
         removes nobody who is. */
      .where(and(eq(employees.isActive, true), isStaffAccount))
      .orderBy(asc(employees.name));
  },
  // Key bumped with the predicate: the old entry holds rows this query would
  // no longer return, and it would keep serving them for the rest of its TTL.
  ["list-employee-options-active-staff"],
  { tags: [CACHE_TAGS.employees], revalidate: 600 },
);
