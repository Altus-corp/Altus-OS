/**
 * The face-verification gate for web punches.
 *
 * Normally every web punch must carry a face distance below FACE_MATCH_THRESHOLD.
 * An employee who holds the `attendance_face_waiver` Hidden Role (granted by a
 * Super Admin in /admin/security-roles) punches with GPS only: the face check is skipped, the geofence
 * still applies, and the punch is recorded as `gps_only`.
 *
 * Pure function so the decision can be unit-tested without a database.
 */

/** Maximum face distance that counts as a match. Lower is closer. */
export const FACE_MATCH_THRESHOLD = 0.52;

export type FaceGateDecision =
  | { ok: true; verifyMethod: "biometric" | "gps_only" }
  | { ok: false; error: string };

export function evaluateFaceGate(input: {
  waived: boolean;
  faceDistance: number | undefined;
}): FaceGateDecision {
  const matched = input.faceDistance !== undefined && input.faceDistance < FACE_MATCH_THRESHOLD;

  if (input.waived) {
    // Waived employees pass without a face check. A face distance that happens to be
    // sent and matches still counts as biometric.
    return { ok: true, verifyMethod: matched ? "biometric" : "gps_only" };
  }

  if (!matched) {
    return {
      ok: false,
      error: "Facial verification failed. Face does not match registered profile photo.",
    };
  }
  return { ok: true, verifyMethod: "biometric" };
}
