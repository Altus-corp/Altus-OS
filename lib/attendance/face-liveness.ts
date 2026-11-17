/**
 * FACE LIVENESS — the liveness rule for the punch face check.
 *
 * Passes on EITHER of two signals while the face matches:
 *
 * 1. BLINK — eyes closed, then open again, judged against the person's own
 *    open-eye level (EAR baseline) learned this session, so narrow eyes,
 *    glasses and camera angles are not held to one fixed cut-off.
 *
 * 2. HEAD TURN — the head turns to one side and comes back. Measured as where
 *    the nose tip sits between the two eye centres (`yaw`, ~0.5 when facing
 *    the camera). Added because face-api's 68-point landmarks barely move the
 *    eyelid points on many webcams, so a real blink often never registers. A
 *    head turn moves the nose clearly. It also resists a printed photo: tilting
 *    a flat photo shrinks it evenly, so the nose stays centred between the eyes.
 *
 * TOLERANT OF BAD FRAMES. Single frames routinely fail (motion blur, head
 * turned past the detector, a slow PC), so progress only resets after
 * `FACE_MISS_TOLERANCE` bad frames in a row.
 *
 * Pure and client-safe so it can be unit-tested.
 */
/** Eyes count as closed below this fraction of the person's open-eye baseline. */
export const EYE_CLOSED_RATIO = 0.82;
/** Eyes count as re-opened above this fraction of the baseline. */
export const EYE_OPEN_RATIO = 0.9;
/** How fast the baseline follows open-eye frames (exponential moving average). */
export const BASELINE_WEIGHT = 0.2;
/** Faster when eyes read WIDER than the baseline, so a squinting or mid-blink
 *  first frame cannot leave the baseline stuck too low to ever see a blink. */
export const BASELINE_RISE_WEIGHT = 0.5;
/** Head counts as turned once the nose moves this far from its centred position
 *  (fraction of the eye-to-eye distance; roughly a 15° head turn). */
export const YAW_TURN_DELTA = 0.12;
/** …and as back facing the camera within this distance of the centre. */
export const YAW_RETURN_DELTA = 0.06;
/** Consecutive no-face / no-match frames tolerated before progress resets. */
export const FACE_MISS_TOLERANCE = 5;

export interface LivenessState {
  /** The person's learned open-eye EAR for this session; null until first seen. */
  baseline: number | null;
  eyeWasClosed: boolean;
  /** Where the nose sat when the person first faced the camera; null until seen. */
  yawCentre: number | null;
  headWasTurned: boolean;
  missStreak: number;
}

export type LivenessFrame =
  | { kind: "no-face" }
  | { kind: "no-match" }
  | { kind: "match"; ear: number | null; yaw?: number | null };

export type LivenessSignal = "blink" | "turn";

export const INITIAL_LIVENESS: LivenessState = {
  baseline: null,
  eyeWasClosed: false,
  yawCentre: null,
  headWasTurned: false,
  missStreak: 0,
};

function usable(n: number | null | undefined): n is number {
  return n != null && Number.isFinite(n) && n > 0;
}

export function stepLiveness(
  state: LivenessState,
  frame: LivenessFrame,
): { state: LivenessState; blinked: boolean; signal: LivenessSignal | null } {
  if (frame.kind !== "match") {
    const missStreak = state.missStreak + 1;
    return {
      state: missStreak >= FACE_MISS_TOLERANCE
        ? { ...state, eyeWasClosed: false, headWasTurned: false, missStreak }
        : { ...state, missStreak },
      blinked: false,
      signal: null,
    };
  }

  const next: LivenessState = { ...state, missStreak: 0 };
  let signal: LivenessSignal | null = null;

  // ── Head turn and back ──
  const yaw = frame.yaw;
  if (yaw != null && Number.isFinite(yaw)) {
    if (next.yawCentre == null) {
      next.yawCentre = yaw;
    } else {
      const off = Math.abs(yaw - next.yawCentre);
      if (off >= YAW_TURN_DELTA) {
        next.headWasTurned = true;
      } else if (next.headWasTurned && off <= YAW_RETURN_DELTA) {
        next.headWasTurned = false;
        signal = "turn";
      }
    }
  }

  // ── Blink ──
  const ear = frame.ear;
  if (usable(ear)) {
    if (next.baseline == null) {
      // First good frame: learn the baseline, judge nothing yet.
      next.baseline = ear;
      next.eyeWasClosed = false;
    } else {
      const baseline = next.baseline;
      if (ear < baseline * EYE_CLOSED_RATIO) {
        // Closed: do not let a closed frame drag the open-eye baseline down.
        next.eyeWasClosed = true;
      } else {
        const weight = ear > baseline ? BASELINE_RISE_WEIGHT : BASELINE_WEIGHT;
        next.baseline = baseline * (1 - weight) + ear * weight;
        if (next.eyeWasClosed && ear > baseline * EYE_OPEN_RATIO) {
          next.eyeWasClosed = false;
          signal = signal ?? "blink";
        }
      }
    }
  }

  return { state: next, blinked: signal != null, signal };
}

/** Where the nose tip sits between the eye centres: ~0.5 facing the camera,
 *  moving toward 0 or 1 as the head turns. Null when it cannot be measured. */
export function noseYaw(
  leftEye: { x: number; y: number }[],
  rightEye: { x: number; y: number }[],
  noseTip: { x: number; y: number } | undefined,
): number | null {
  if (!noseTip || leftEye.length === 0 || rightEye.length === 0) return null;
  const cx = (pts: { x: number }[]) => pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const l = cx(leftEye);
  const r = cx(rightEye);
  const span = r - l;
  if (!Number.isFinite(span) || Math.abs(span) < 1) return null;
  const yaw = (noseTip.x - l) / span;
  return Number.isFinite(yaw) ? yaw : null;
}
