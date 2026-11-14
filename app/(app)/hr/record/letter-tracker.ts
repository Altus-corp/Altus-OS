"use server";

import { requireHrStaff } from "@/lib/hr/access";
import { loadLetterTracker } from "@/lib/hr/letters/send-tracking";
import type { LetterTrackerRow } from "@/lib/hr/letters/send-tracking-types";
import { resolvePersonEmployee } from "./resolve-person";

export interface PersonLetterTracker {
  /** False when the person maps to no employee account yet. */
  matched: boolean;
  rows: LetterTrackerRow[];
}

const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);
const EMPTY: PersonLetterTracker = { matched: false, rows: [] };

/**
 * HR Record → Letters: every ready letter for ONE person, with whether it has
 * been Sent, only Downloaded, or Not sent, and how many times. HR-gated and
 * keyed on the id `resolvePersonEmployee` returns, like person-files.ts.
 * Fail-soft to empty so the card never takes the page down.
 */
export async function getPersonLetterTracker(personId: string): Promise<PersonLetterTracker> {
  try {
    await requireHrStaff();
  } catch {
    return EMPTY;
  }
  if (!isUuid(personId)) return EMPTY;
  try {
    const emp = await resolvePersonEmployee(personId);
    if (!emp) return EMPTY;
    return { matched: true, rows: await loadLetterTracker(emp.id) };
  } catch (err) {
    console.error("hr record: letter tracker unavailable", err);
    return EMPTY;
  }
}
