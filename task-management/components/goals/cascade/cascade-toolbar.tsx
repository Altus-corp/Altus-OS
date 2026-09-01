"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { Route } from "next";
import { ChevronLeft, ChevronRight, User } from "lucide-react";
import { fyLabel, type RosterMember } from "./util";

/** Year-board toolbar: pick whose cascade to view + step the financial year. */
export function CascadeToolbar({
  roster,
  viewedEmployeeId,
  fyStartYear,
  canPickEmployee,
}: {
  roster: RosterMember[];
  viewedEmployeeId: string;
  fyStartYear: number;
  canPickEmployee: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();

  function go(next: { emp?: string; fy?: number }) {
    const sp = new URLSearchParams(params.toString());
    if (next.emp !== undefined) sp.set("emp", next.emp);
    if (next.fy !== undefined) sp.set("fy", String(next.fy));
    router.push(`/goals/cascade?${sp.toString()}` as Route);
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      {canPickEmployee && roster.length > 1 && (
        <div className="inline-flex items-center gap-2 rounded-full border border-hairline bg-surface-card px-3 py-1.5">
          <User size={15} className="text-ink-soft" />
          <select
            value={viewedEmployeeId}
            onChange={(e) => go({ emp: e.target.value })}
            className="bg-transparent text-[13.5px] font-bold text-ink-strong outline-none"
          >
            {roster.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* THE HOUSE FY STEPPER. This was the last year control in the module
          still on its own recipe — a rounded-FULL pill with the lighter
          `hairline` border, size-7 circular buttons and a `font-black` label,
          against the squared `rounded-lg` / `hairline-strong` / `border-x` box
          the Yearly, Quarterly, Monthly and Review headers all use. Same
          control, same job, four differences.

          The labels were off too: "Previous year" / "Next year" where every
          other one says "financial year" — which is the distinction that
          matters when the thing being stepped runs Apr–Mar. */}
      <div className="inline-flex items-center overflow-hidden rounded-lg border border-hairline-strong bg-surface-card">
        <button
          type="button"
          onClick={() => go({ fy: fyStartYear - 1 })}
          className="cursor-pointer px-2 py-1.5 text-ink-subtle transition-colors hover:bg-surface-soft hover:text-altus-red"
          aria-label="Previous financial year"
        >
          <ChevronLeft size={15} strokeWidth={2.4} />
        </button>
        <span className="whitespace-nowrap border-x border-hairline-strong px-2.5 py-1.5 text-[13px] font-bold tabular-nums text-ink-strong">
          {fyLabel(fyStartYear)}
        </span>
        <button
          type="button"
          onClick={() => go({ fy: fyStartYear + 1 })}
          className="cursor-pointer px-2 py-1.5 text-ink-subtle transition-colors hover:bg-surface-soft hover:text-altus-red"
          aria-label="Next financial year"
        >
          <ChevronRight size={15} strokeWidth={2.4} />
        </button>
      </div>
    </div>
  );
}
