"use client";

import { Select } from "@/components/ui/select";
import {
  WORKER_TYPE_LABELS,
  WORKER_TYPES,
  asWorkerType,
  type WorkerType,
} from "@/lib/salary/worker-type";
import { Card, Field, NO_CHANGE, NumberInput, inputClass } from "./primitives";
import { payBasisLabel } from "./schedule-format";

/**
 * WORK PROFILE — the right column of the employee editor, shared verbatim by
 * single and bulk mode.
 *
 * The worker type is the single branch point the SALARY engine reads: it
 * derives the pay basis (see `lib/salary/worker-type.ts`), which in turn decides
 * which rate inputs matter. Nothing here is a second source of truth — the
 * labels below are derived from that resolver, so this panel cannot drift from
 * how someone is actually paid.
 */

const WORKER_TYPE_OPTIONS = WORKER_TYPES.map((w) => ({
  value: w,
  label: WORKER_TYPE_LABELS[w],
}));

export interface ScheduleDraft {
  /** null in bulk mode = "No Change". */
  workerType: WorkerType | null;
}

export interface ScheduleFieldsProps {
  bulk: boolean;
  draft: ScheduleDraft;
  onChange: (patch: Partial<ScheduleDraft>) => void;
  /** Single mode only — the type-specific rate inputs. */
  extras?: React.ReactNode;
  /** In bulk mode, the worker type the summary should preview. */
  previewWorkerType: WorkerType;
}

export function ScheduleFields({
  bulk,
  draft,
  onChange,
  extras,
  previewWorkerType,
}: ScheduleFieldsProps) {
  const wt = draft.workerType ?? previewWorkerType;

  return (
    <>
      <Card title="Work Profile">
        <Field label="Worker Type">
          <Select
            value={draft.workerType ?? (bulk ? NO_CHANGE : wt)}
            onValueChange={(v) =>
              onChange({ workerType: v === NO_CHANGE ? null : asWorkerType(v) })
            }
            options={
              bulk
                ? [{ value: NO_CHANGE, label: "No Change" }, ...WORKER_TYPE_OPTIONS]
                : WORKER_TYPE_OPTIONS
            }
          />
          {/* Dynamic pay basis, straight from the salary resolver. */}
          {draft.workerType || !bulk ? (
            <p className="mt-1.5 text-[12.5px] font-semibold text-ink-subtle">
              Paid as {payBasisLabel(wt)}
            </p>
          ) : null}
        </Field>

        <p className="text-[12.5px] text-ink-subtle" style={{ lineHeight: 1.55 }}>
          The worker type decides how this person is paid. The rate below is the
          only figure salary reads — nothing is duplicated.
        </p>

        {extras}
      </Card>

      <WorkProfileSummaryCard bulk={bulk} draft={draft} workerType={wt} />
    </>
  );
}

/**
 * The live read-back of what was just configured. Deliberately re-derived from
 * the draft on every keystroke rather than stored anywhere: it is a VIEW of the
 * work profile, never a second copy of it.
 */
function WorkProfileSummaryCard({
  bulk,
  draft,
  workerType,
}: {
  bulk: boolean;
  draft: ScheduleDraft;
  workerType: WorkerType;
}) {
  const unchanged = <span className="font-semibold text-ink-subtle">Unchanged</span>;

  return (
    <Card title="Work Profile Summary" tone="muted">
      <div className="space-y-1.5">
        <div className="text-[17px] font-black text-ink-strong">
          {bulk && !draft.workerType ? unchanged : WORKER_TYPE_LABELS[workerType]}
        </div>
        {!bulk || draft.workerType ? (
          <div className="text-[14px] font-bold text-altus-red">
            Paid as {payBasisLabel(workerType)}
          </div>
        ) : null}
      </div>
      {bulk ? (
        <p className="mt-3 text-[12.5px] text-ink-subtle" style={{ lineHeight: 1.55 }}>
          Anything left on <b>No Change</b> keeps each employee&apos;s own value.
        </p>
      ) : null}
    </Card>
  );
}

/** Re-exported so the single-mode extras can share the same input styling. */
export { NumberInput, inputClass };
