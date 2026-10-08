import "server-only";

import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { payingEntities, type Employee } from "@/db/schema";
import { ENTITY_LIST, type EntityId } from "@/lib/hr/entities";

/**
 * Resolve the policy letterhead from the employee's assigned legal entity.
 *
 * The employee row owns the assignment (`paying_entity_id`); the policy entity
 * registry owns the printable slug. Unknown or unassigned rows deliberately
 * fall back to the policy's own configured default rather than pretending they
 * belong to a different legal entity.
 */
export async function policyEntityForEmployee(
  employee: Pick<Employee, "payingEntityId">,
  fallback: EntityId,
): Promise<EntityId> {
  if (!employee.payingEntityId) return fallback;

  const [assigned] = await db
    .select({ name: payingEntities.name })
    .from(payingEntities)
    .where(eq(payingEntities.id, employee.payingEntityId))
    .limit(1);

  return ENTITY_LIST.find((entity) => entity.displayName === assigned?.name)?.id ?? fallback;
}
