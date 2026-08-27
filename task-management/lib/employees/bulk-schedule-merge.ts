import { asWorkerType, isHourlyShift, type WorkerType } from "@/lib/salary/worker-type";

/**
 * THE BULK-EDIT MERGE — the one piece of "Edit All" that can silently destroy
 * data, isolated here as a pure function so it can be tested without a database.
 *
 * WHY IT EXISTS: `updateEmployeeWorkProfile` is NOT a sparse patch. It
 * re-derives the salary_profiles rates from whatever it is handed — so calling
 * it with only a worker type would wipe the pay rates for every selected
 * employee. This function turns a sparse admin intent ("change only Worker
 * Type") into the COMPLETE input that action requires, filling every untouched
 * slot from the employee's own current row.
 *
 * THE RULE, in one line: a key absent from `patch` means the employee's current
 * value is carried through verbatim.
 */

/** The employee columns the merge reads. Matches the `employees` row shape. */
export interface CurrentSchedule {
  workerType: string | null;
}

/** The salary_profiles rates, as numeric columns read back over the wire. */
export interface CurrentRates {
  monthlyPayAtTarget: string | null;
  weeklyTargetHours: string | null;
  monthlyFee: string | null;
}

/** The sparse work-profile half of a bulk patch. */
export interface SchedulePatch {
  workerType?: WorkerType;
}

/** The complete input `updateEmployeeWorkProfile` expects. */
export interface MergedSchedule {
  employeeId: string;
  workerType: WorkerType;
  monthlyPayAtTarget: number | null;
  weeklyTargetHours: number | null;
  monthlyFee: number | null;
}

/** numeric column ("3500.00") → number. Blank/garbage → null. */
function numOrNull(v: string | null | undefined): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function mergeScheduleForBulk(
  employeeId: string,
  current: CurrentSchedule,
  rates: CurrentRates | undefined,
  patch: SchedulePatch,
): MergedSchedule {
  const workerType = patch.workerType ?? asWorkerType(current.workerType);

  return {
    employeeId,
    workerType,
    // Rates are CARRIED OVER, never re-derived: the bulk editor does not expose
    // them, so the employee's current value is the correct one. They are nulled
    // only when the new worker type has no use for them, which mirrors exactly
    // what the single-employee editor submits.
    //
    // Both hourly shifts keep their weekly target; only part-time carries a
    // `monthly_pay_at_target` (afternoon shift is paid from a CTC).
    monthlyPayAtTarget:
      workerType === "part_time" ? numOrNull(rates?.monthlyPayAtTarget) : null,
    weeklyTargetHours: isHourlyShift(workerType) ? numOrNull(rates?.weeklyTargetHours) : null,
    monthlyFee: workerType === "project_remote" ? numOrNull(rates?.monthlyFee) : null,
  };
}
