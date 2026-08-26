"use client";

import { useRouter } from "next/navigation";
import type { Route } from "next";
import { ViewingSelect, type ViewingPerson } from "@/components/goals/shared/viewing-select";

/**
 * "Viewing <person>" picker for the Attendance front door — the same control
 * the Goals level boards carry, wired to `/attendance?emp=`.
 *
 * It renders `ViewingSelect` itself rather than a look-alike: the whole point of
 * the request was that switching person here should feel identical to switching
 * person on Yearly Goals, and a second copy of that trigger would drift the
 * moment either one is restyled.
 *
 * Picking YOURSELF drops the param instead of writing `?emp=<me>`, so "my own
 * attendance" always has exactly one URL — the bare `/attendance` everything
 * else in the app links to.
 *
 * `date` (the super-admin Team roster's day) is deliberately NOT carried over:
 * that box only exists on your own view, so preserving its day would be
 * carrying a param nothing on the destination page reads.
 */
export function AttendanceViewingSelect({
  people,
  value,
  viewedName,
  myEmployeeId,
}: {
  people: ViewingPerson[];
  value: string;
  viewedName: string;
  myEmployeeId: string;
}) {
  const router = useRouter();
  return (
    <ViewingSelect
      people={people}
      value={value}
      viewedName={viewedName}
      myEmployeeId={myEmployeeId}
      ariaLabel="View another employee's attendance record"
      onChange={(id) => {
        router.push(
          (id === myEmployeeId
            ? "/attendance"
            : `/attendance?emp=${encodeURIComponent(id)}`) as Route,
        );
      }}
    />
  );
}
