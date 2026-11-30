import { describe, it, expect } from "vitest";
import { evaluateFaceGate, FACE_MATCH_THRESHOLD } from "@/lib/attendance/face-gate";

/**
 * The face gate for web punches. Synthetic values only.
 *
 * Not waived (the default): a matching face is required, exactly as before.
 * Waived (holder of the attendance_face_waiver Hidden Role): the face check is skipped; the punch is GPS only.
 */
describe("evaluateFaceGate", () => {
  it("keeps the threshold at 0.52", () => {
    expect(FACE_MATCH_THRESHOLD).toBe(0.52);
  });

  describe("employee NOT waived", () => {
    it("rejects a punch with no face distance", () => {
      const r = evaluateFaceGate({ waived: false, faceDistance: undefined });
      expect(r.ok).toBe(false);
    });

    it("rejects a face distance at the threshold", () => {
      const r = evaluateFaceGate({ waived: false, faceDistance: 0.52 });
      expect(r.ok).toBe(false);
    });

    it("rejects a face distance above the threshold", () => {
      const r = evaluateFaceGate({ waived: false, faceDistance: 0.6 });
      expect(r.ok).toBe(false);
    });

    it("accepts a matching face as biometric", () => {
      const r = evaluateFaceGate({ waived: false, faceDistance: 0.3 });
      expect(r).toEqual({ ok: true, verifyMethod: "biometric" });
    });
  });

  describe("employee waived", () => {
    it("accepts a punch with no face data as gps_only", () => {
      const r = evaluateFaceGate({ waived: true, faceDistance: undefined });
      expect(r).toEqual({ ok: true, verifyMethod: "gps_only" });
    });

    it("records a matching face as biometric even when waived", () => {
      const r = evaluateFaceGate({ waived: true, faceDistance: 0.3 });
      expect(r).toEqual({ ok: true, verifyMethod: "biometric" });
    });

    it("does not treat a non-matching distance as biometric", () => {
      const r = evaluateFaceGate({ waived: true, faceDistance: 0.9 });
      expect(r).toEqual({ ok: true, verifyMethod: "gps_only" });
    });
  });
});
