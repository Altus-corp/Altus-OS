import "server-only";

import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { employeeAllowedLocations } from "@/db/schema";
import { parseMapsLink } from "@/lib/attendance/maps-link";

export type AllowedLocationRow = {
  id: string;
  employeeId: string;
  label: string;
  lat: number;
  lng: number;
  radiusM: number;
};

/**
 * All extra punch locations for an employee (any number). The office geofence is
 * separate; a punch passes if it is inside the office radius or any of these.
 */
export async function getEmployeeAllowedLocations(
  employeeId: string,
): Promise<AllowedLocationRow[]> {
  try {
    return await db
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
      .orderBy(employeeAllowedLocations.createdAt);
  } catch (err) {
    console.error("[allowed-locations] failed to fetch allowed locations", err);
    return [];
  }
}

/** List all extra punch locations for every employee (Admin view). */
export async function listAllEmployeeAllowedLocations(): Promise<AllowedLocationRow[]> {
  try {
    return await db
      .select({
        id: employeeAllowedLocations.id,
        employeeId: employeeAllowedLocations.employeeId,
        label: employeeAllowedLocations.label,
        lat: employeeAllowedLocations.lat,
        lng: employeeAllowedLocations.lng,
        radiusM: employeeAllowedLocations.radiusM,
      })
      .from(employeeAllowedLocations)
      .orderBy(employeeAllowedLocations.createdAt);
  } catch (err) {
    console.error("[allowed-locations] failed to list allowed locations", err);
    return [];
  }
}

export type AddAllowedLocationInput = {
  employeeId: string;
  label?: string;
  /** Direct coordinates or a pasted Google Maps URL */
  coordsOrUrl: string;
  radiusM?: number;
  actorId: string;
};

/** Add one more extra punch location for an employee. There is no count limit. */
export async function addEmployeeAllowedLocation(
  input: AddAllowedLocationInput,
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
  const label = (input.label ?? "").trim() || "Allowed Location";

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
    console.error("[allowed-locations] failed to add location", err);
    return { ok: false, error: "Could not save allowed location." };
  }
}

/** Remove one extra punch location, scoped to its employee so ids cannot cross people. */
export async function removeEmployeeAllowedLocation(
  locationId: string,
  employeeId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await db
      .delete(employeeAllowedLocations)
      .where(and(
        eq(employeeAllowedLocations.id, locationId),
        eq(employeeAllowedLocations.employeeId, employeeId),
      ));
    return { ok: true };
  } catch (err) {
    console.error("[allowed-locations] failed to remove location", err);
    return { ok: false, error: "Could not remove allowed location." };
  }
}
