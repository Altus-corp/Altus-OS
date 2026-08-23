"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AccessDialog } from "@/components/people-allocation/access-dialog";
import type { AccessActivity } from "@/lib/queries/people-allocation";

/**
 * HAND-HOLDING › ADMIN PANEL — the Access / Permissions surface, inline.
 *
 * Renders the SAME component the Hand-holding page opens as a modal, in its
 * page variant. One implementation, so the panel and the dialog cannot drift:
 * a change to the role tabs, the fields or the activity table lands on both.
 *
 * The only thing this adds is what a page needs and a modal does not — its
 * Close control goes back to the room rather than dismissing an overlay.
 */
export function AccessPanel({ canEdit, activity }: { canEdit: boolean; activity: AccessActivity[] }) {
  const router = useRouter();

  return (
    <AccessDialog
      variant="page"
      canEdit={canEdit}
      activity={activity}
      // Close and Cancel both leave the panel; there is no overlay to dismiss.
      onClose={() => router.push("/people-allocation")}
    />
  );
}
