import { requireUser } from "@/lib/auth/current";
import { PageShell } from "@/components/layout/page-shell";
import { listAmbassadors, listAmbassadorCalls } from "@/lib/queries/people-allocation";
import { AmbassadorsScreen } from "@/components/people-allocation/ambassadors-screen";
import { withRetry } from "@/lib/db/with-timeout";
import { AllocationHero } from "../hero";

/**
 * PEOPLE ALLOCATION › AMBASSADORS — its own rail entry and its own route, and
 * the home of the Reporting structure (manager → reporting members).
 * Deliberately holds no link to clients or the four allocation categories.
 */
export const dynamic = "force-dynamic";

export default async function AmbassadorsPage() {
  await requireUser();
  // Same timeout/retry budget as the room's other pages. Against the Supabase
  // transaction pooler a warm instance can be handed a connection the pooler
  // already bounced; a query on that dead socket neither resolves NOR throws, so
  // an unguarded await hangs the page on its skeleton forever -- the "stuck on
  // Loading..." this page was showing. The retry builds a FRESH query promise,
  // which checks out a healthy connection.
  //
  // Not `as const`: withRetry takes a mutable number[], and a readonly tuple is
  // not assignable to it.
  const budget: { timeoutMs: number[]; attempts: number } = { timeoutMs: [6000, 12000], attempts: 2 };
  const [rows, calls] = await Promise.all([
    withRetry(() => listAmbassadors(), { ...budget, label: "hh.ambassadors" }),
    withRetry(() => listAmbassadorCalls(), { ...budget, label: "hh.ambassadorCalls" }),
  ]);

  return (
    <PageShell width="wide">
      <AllocationHero title="Ambassadors" blurb="Kept separate from the client allocation categories." />
      <AmbassadorsScreen rows={rows} calls={calls} />

      {/* Reporting lives HERE rather than in a rail entry of its own: it is a
          view of the same people, not a separate room. */}
    </PageShell>
  );
}
