import { requireUser } from "@/lib/auth/current";
import { PageShell } from "@/components/layout/page-shell";
import { ALLOCATION_CATEGORIES } from "@/db/enums";
import { listAllParticipants, listHhCalls } from "@/lib/queries/people-allocation";
import { canDeleteParticipant, canEditParticipant } from "@/lib/hh/access";
import { withRetry } from "@/lib/db/with-timeout";
import { ParticipantsTable } from "@/components/people-allocation/participants-table";
import { ParticipantKpis } from "@/components/people-allocation/participant-kpis";
import { HidePageScrollbar } from "@/components/people-allocation/hide-page-scrollbar";
import { AllocationHero } from "../hero";

/**
 * HAND-HOLDING › ALL PARTICIPANTS — every participant in the module in one
 * list, PS and BSS included, rather than split across each person's sections.
 *
 * Counts EXCLUDE nothing except where the card says so: "Active" is the
 * not-on-hold subset, and Total Hours follows the same rule the dashboard uses
 * — a participant on hold takes no weekly hours.
 */
export const dynamic = "force-dynamic";


export default async function AllParticipantsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireUser();
  // ?add=ps — the sidebar's All Participants submenu picking a product.
  const sp = await searchParams;
  const rawAdd = Array.isArray(sp.add) ? sp.add[0] : sp.add;
  const addSection = ALLOCATION_CATEGORIES.some((c) => c.code === rawAdd) ? rawAdd : undefined;

  // Same timeout/retry budget as the room's other pages: a bounced pooled
  // connection must fail fast rather than hang the page on its skeleton.
  // Not `as const`: withRetry takes a mutable number[], and a readonly tuple
  // is not assignable to it.
  const budget: { timeoutMs: number[]; attempts: number } = { timeoutMs: [6000, 12000], attempts: 2 };
  const [participants, calls] = await Promise.all([
    withRetry(() => listAllParticipants(), { ...budget, label: "hh.participants" }),
    withRetry(() => listHhCalls(), { ...budget, label: "hh.calls" }),
  ]);

  return (
    <PageShell
      width="wide"
      /* Fixed viewport height + overflow-hidden, so the LIST scrolls instead of
         the document. Scoped to THIS page via className -- ChromeShell is
         min-h-dvh (document-scroll) and PageShell backs 67 pages, so neither
         can be constrained globally without changing scrolling app-wide.
         dvh, not vh: matches ChromeShell and survives the mobile URL bar. */
      className="flex h-dvh flex-col overflow-hidden"
    >
      {/* No scrollbar on this page — it scrolls by touchpad, wheel and keys. */}
      <HidePageScrollbar />
      <AllocationHero title="All Participants" blurb="Every participant across the module, PS and BSS included." />

      {/* The totals band — each tile opens the records behind its number. */}
      <ParticipantKpis participants={participants} calls={calls} />

      {/* flex-1 min-h-0: hands the table every pixel the hero and cards did not
          take, and nothing more. min-h-0 is the load-bearing half. */}
      <div className="flex min-h-0 flex-1 flex-col">
        <ParticipantsTable
          participants={participants}
          canEdit={canEditParticipant(me)}
          canDelete={canDeleteParticipant(me)}
          addSection={addSection}
        />
      </div>
    </PageShell>
  );
}
