import "server-only";

import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { employeeAllowedLocations, type EmployeeAllowedLocation } from "@/db/schema";
import { parseMapsLink } from "@/lib/attendance/maps-link";

export type AllowedLocationRow = {
  id: string;
  employeeId: string;
  label: string;
  lat: number;
  lng: number;
  radiusM: number;
};

/** Get the single allowed secondary location for an employee, or null if none. */
export async function getEmployeeAllowedLocation(
  employeeId: string,
): Promise<AllowedLocationRow | null> {
  try {
    const [row] = await db
      .select({
        id: employeeAllowedLocations.id,
        employeeId: employeeAllowedLocations.employeeId,
        label: employeeAllowedLocations.label,
        lat: employeeAllowedLocations.lat,
        lng: employeeAllowedLocations.lng,
        radiusM: employeeAllowedLocations.radiusM,
      })
      .from(employeeAllowedLocations)
      .where(eq(employeeAllowedLocations.employeeId, employeeId))
      .limit(1);

    return row ?? null;
  } catch (err) {
    console.error("[allowed-locations] failed to fetch allowed location", err);
    return null;
  }
}

/** List all allowed secondary locations with employee details (for Admin view). */
export async function listAllEmployeeAllowedLocations(): Promise<
  Array<AllowedLocationRow & { updatedAt: Date }>
> {
  try {
    return await db
      .select({
        id: employeeAllowedLocations.id,
        employeeId: employeeAllowedLocations.employeeId,
        label: employeeAllowedLocations.label,
        lat: employeeAllowedLocations.lat,
        lng: employeeAllowedLocations.lng,
        radiusM: employeeAllowedLocations.radiusM,
        updatedAt: employeeAllowedLocations.updatedAt,
      })
      .from(employeeAllowedLocations);
  } catch (err) {
    console.error("[allowed-locations] failed to list allowed locations", err);
    return [];
  }
}

export type SaveAllowedLocationInput = {
  employeeId: string;
  label?: string;
  /** Direct coordinates or a pasted Google Maps URL */
  coordsOrUrl: string;
  radiusM?: number;
  actorId: string;
};

/** Set or update an employee's secondary allowed location. */
export async function setEmployeeAllowedLocation(
  input: SaveAllowedLocationInput,
): Promise<{ ok: true; location: AllowedLocationRow } | { ok: false; error: string }> {
  const employeeId = input.employeeId.trim();
  if (!employeeId) return { ok: false, error: "Employee is required." };

  const parsed = parseMapsLink(input.coordsOrUrl);
  if (!parsed) {
    return {
      ok: false,
      error:
        "Couldn't read coordinates from that location. Paste a full Google Maps link or enter 'lat, lng'.",
    };
  }

  const radiusM = input.radiusM && input.radiusM >= 10 && input.radiusM <= 50000
    ? Math.round(input.radiusM)
    : 100;
  const label = (input.label ?? "").trim() || "Secondary Location";

  try {
    const [saved] = await db
      .insert(employeeAllowedLocations)
      .values({
        employeeId,
        label,
        lat: parsed.lat,
        lng: parsed.lng,
        radiusM,
        createdById: input.actorId,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: employeeAllowedLocations.employeeId,
        set: {
          label,
          lat: parsed.lat,
          lng: parsed.lng,
          radiusM,
          updatedAt: new Date(),
          createdById: input.actorId,
        },
      })
      .returning({
        id: employeeAllowedLocations.id,
        employeeId: employeeAllowedLocations.employeeId,
        label: employeeAllowedLocations.label,
        lat: employeeAllowedLocations.lat,
        lng: employeeAllowedLocations.lng,
        radiusM: employeeAllowedLocations.radiusM,
      });

    return { ok: true, location: saved! };
  } catch (err) {
    console.error("[allowed-locations] failed to save location", err);
    return { ok: false, error: "Could not save allowed location." };
  }
}

/** Remove an employee's secondary allowed location. */
export async function removeEmployeeAllowedLocation(
  employeeId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await db
      .delete(employeeAllowedLocations)
      .where(eq(employeeAllowedLocations.employeeId, employeeId));
    return { ok: true };
  } catch (err) {
    console.error("[allowed-locations] failed to remove location", err);
    return { ok: false, error: "Could not remove allowed location." };
  }
}
