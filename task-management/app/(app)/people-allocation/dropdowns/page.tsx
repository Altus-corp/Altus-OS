import { requireUser } from "@/lib/auth/current";
import { PageShell } from "@/components/layout/page-shell";
import { listAllParticipants } from "@/lib/queries/people-allocation";
import { canDeleteParticipant, canEditParticipant } from "@/lib/hh/access";
import { withRetry } from "@/lib/db/with-timeout";
import { DropdownMasterTable } from "@/components/people-allocation/dropdown-master-table";
import { AllocationHero } from "../hero";

/**
 * HAND-HOLDING › DROPDOWN — the lists every picker in the room reads from.
 *
 * Open to everyone in the module, editable by Admin and Ruchita: seeing which
 * options exist is part of using the room, but changing them moves values that
 * saved rows already hold, which is the roster owners' call. The panel disables
 * its controls, and the server actions refuse independently — a hidden button
 * is a courtesy, not a permission.
 */
export const dynamic = "force-dynamic";

export default async function DropdownsPage() {
  const me = await requireUser();

  // The room's timeout/retry budget: a bounced pooled connection must fail
  // fast rather than hang the page on its skeleton. Not `as const` — withRetry
  // takes a mutable number[].
  const budget: { timeoutMs: number[]; attempts: number } = { timeoutMs: [6000, 12000], attempts: 2 };
  const rows = await withRetry(() => listAllParticipants("dropdown_master"), { ...budget, label: "hh.dropdown-master" });

  return (
    <PageShell width="wide">
      <AllocationHero
        title="DropDown Master"
        blurb="The module's people in one master list — employees, interns, their call type and batch."
      />
      <DropdownMasterTable
        rows={rows}
        canEdit={canEditParticipant(me)}
        canDelete={canDeleteParticipant(me)}
      />
    </PageShell>
  );
}
