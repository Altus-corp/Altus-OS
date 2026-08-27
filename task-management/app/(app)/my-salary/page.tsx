import { redirect } from "next/navigation";
import { DashboardHeader } from "@/components/layout/header";
import { PageCommandBar } from "@/components/layout/page-command-bar";
import { getCurrentEmployee, guardNotCandidate } from "@/lib/auth/current";
import { loadMySalaryMonths } from "@/lib/salary/my-salary";
import { MySalaryView } from "@/components/salary/my-salary-view";

export const dynamic = "force-dynamic";

/**
 * My Salary — the employee's OWN pay, self-service. Any signed-in employee can
 * open it; it loads ONLY their own salary-breakup rows (never anyone else's).
 * The full admin Salary module lives in the Accounts room. More self-service
 * sections can be added here later.
 */
export default async function MySalaryPage() {
  const me = await getCurrentEmployee();
  if (!me) redirect("/login");
  guardNotCandidate(me);

  // The open month is computed live from the payroll engine; closed months come
  // from their stored run; anything older falls back to the legacy breakup rows.
  // See lib/salary/my-salary.ts for why the page no longer reads one table.
  const months = await loadMySalaryMonths(me.id, me.workerType);

  return (
    <>
      <DashboardHeader generatedAt={new Date()} />
      <main className="w-full px-8 pt-6 pb-8 max-md:px-4 max-md:pt-5 max-md:pb-6">
        <PageCommandBar
          title="My Salary"
          hint="Your monthly pay, deductions and attendance — visible only to you."
        />

        <MySalaryView months={months} />
      </main>
    </>
  );
}
