import { describe, expect, it, vi } from "vitest";
import { resolvePunchGeofence, isEarlyMorningHours, shiftDateString } from "@/lib/attendance/record-punch";
import { parseMapsLink } from "@/lib/attendance/maps-link";

vi.mock("@/lib/db", () => ({ db: {} }));


describe("Geofence allowance: Office OR Secondary Location", () => {
  const officeSettings = {
    officeLat: 19.1000,
    officeLng: 72.8500,
    attendanceRadiusM: 100,
  } as never;

  const homeLocation = {
    lat: 19.2000,
    lng: 72.9000,
    radiusM: 150,
    label: "Home",
  };

  it("permits punches within the office geofence", () => {
    // 10m from office
    const punchNearOffice = {
      lat: 19.10005,
      lng: 72.85005,
      accuracyM: 15,
    };
    const res = resolvePunchGeofence(officeSettings, punchNearOffice, false, [homeLocation]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.distanceM).toBeLessThan(100);
    }
  });

  it("permits punches within the secondary allowed location (Home)", () => {
    // 20m from home
    const punchNearHome = {
      lat: 19.2001,
      lng: 72.9001,
      accuracyM: 15,
    };
    const res = resolvePunchGeofence(officeSettings, punchNearHome, false, [homeLocation]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.distanceM).toBeLessThan(150);
    }
  });

  it("rejects punches far from both office and secondary location", () => {
    // Somewhere 10km away
    const punchElsewhere = {
      lat: 19.3500,
      lng: 73.0000,
      accuracyM: 15,
    };
    const res = resolvePunchGeofence(officeSettings, punchElsewhere, false, [homeLocation]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain("You're not at the office");
      expect(res.error).toContain("Home");
    }
  });

  it("rejects punches far from office when employee has no secondary location", () => {
    const punchNearHome = {
      lat: 19.2001,
      lng: 72.9001,
      accuracyM: 15,
    };
    // No extra locations provided
    const res = resolvePunchGeofence(officeSettings, punchNearHome, false, []);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain("punches register only within 100m");
    }
  });

  it("bypasses all geofences when punch-anywhere role is held", () => {
    const punchAnywhere = {
      lat: 28.6139,
      lng: 77.2090,
      accuracyM: 20,
    };
    const res = resolvePunchGeofence(officeSettings, punchAnywhere, true, []);
    expect(res.ok).toBe(true);
  });

  it("permits a punch at any one of several allowed locations (no count limit)", () => {
    // Synthetic second location, far enough from the first extra location to be a separate place.
    const secondLocation = { lat: 19.3000, lng: 72.9500, radiusM: 150, label: "Client Site" };
    const punchNearSecond = { lat: 19.30005, lng: 72.95005, accuracyM: 15 };
    const res = resolvePunchGeofence(officeSettings, punchNearSecond, false, [homeLocation, secondLocation]);
    expect(res.ok).toBe(true);
  });

  it("rejects a punch outside every allowed location and names the nearest one", () => {
    const secondLocation = { lat: 19.3000, lng: 72.9500, radiusM: 150, label: "Client Site" };
    const punchElsewhere = { lat: 19.3500, lng: 73.0000, accuracyM: 15 };
    const res = resolvePunchGeofence(officeSettings, punchElsewhere, false, [homeLocation, secondLocation]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain("any of your registered locations");
    }
  });
});

describe("Overnight shift time & date resolution", () => {
  it("recognizes early morning hours before 06:00 AM", () => {
    // 02:30 AM IST
    const morning230 = new Date("2026-10-30T02:30:00+05:30");
    expect(isEarlyMorningHours(morning230, "Asia/Kolkata", 6)).toBe(true);

    // 05:59 AM IST
    const morning559 = new Date("2026-10-30T05:59:00+05:30");
    expect(isEarlyMorningHours(morning559, "Asia/Kolkata", 6)).toBe(true);

    // 06:01 AM IST
    const morning601 = new Date("2026-10-30T06:01:00+05:30");
    expect(isEarlyMorningHours(morning601, "Asia/Kolkata", 6)).toBe(false);

    // 23:30 PM IST
    const night2330 = new Date("2026-10-29T23:30:00+05:30");
    expect(isEarlyMorningHours(night2330, "Asia/Kolkata", 6)).toBe(false);
  });

  it("shifts calendar date correctly", () => {
    expect(shiftDateString("2026-10-30", -1)).toBe("2026-10-29");
    expect(shiftDateString("2026-11-01", -1)).toBe("2026-10-31");
    expect(shiftDateString("2026-10-29", 1)).toBe("2026-10-30");
  });

  it("parses maps links or direct coordinates", () => {
    expect(parseMapsLink("19.1234, 72.8765")).toEqual({
      lat: 19.1234,
      lng: 72.8765,
    });
    expect(parseMapsLink("https://maps.google.com/?q=19.1234,72.8765")).toEqual({
      lat: 19.1234,
      lng: 72.8765,
    });
    expect(parseMapsLink("invalid link")).toBeNull();
  });
});
