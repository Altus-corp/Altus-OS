/**
 * FACE LIVENESS — the liveness rule for the punch face check.
 *
 * PASSES ONLY ON A HEAD TURN (signal 2) while the face matches. Blinks are
 * still tracked and reported as `signal: "blink"`, but `blinked` (= passed)
 * is true only for a turn — photo landmark jitter faked blinks.
 *
 * 1. BLINK — eyes closed, then open again, judged against the person's own
 *    open-eye level (EAR baseline) learned this session, so narrow eyes,
 *    glasses and camera angles are not held to one fixed cut-off.
 *
 * 2. HEAD TURN — the head turns to one side and comes back. Measured as where
 *    the nose tip sits between the two eye centres (`yaw`, ~0.5 when facing
 *    the camera). Added because face-api's 68-point landmarks barely move the
 *    eyelid points on many webcams, so a real blink often never registers.
 *
 * PHOTO / SCREEN REJECTION. Turning a flat photo or phone screen at an angle
 * ALSO shifts the nose between the eyes on camera (perspective), so yaw alone
 * was fooled by a photo. Two checks use the one thing a flat picture cannot
 * fake — depth:
 *
 *  · `depth`: how far the nose tip (point 30) sits off the straight line from
 *    the top of the nose (27) to the chin (8). Any view of a FLAT picture keeps
 *    straight lines straight, so on a photo this barely moves however it is
 *    turned. On a real head the nose sticks out, so a real turn pushes the tip
 *    off that line. A turn only counts if depth moved in proportion to yaw.
 *  · `aspect`: face height (27→8) over eye-to-eye span. A real blink does not
 *    change it; tilting a photo back to squash the eyes does. A "closed" frame
 *    only counts while the aspect is near the person's own.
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
/** A turn needs the nose to leave the bridge–chin line by at least this
 *  fraction of the eye span… */
export const DEPTH_MIN = 0.03;
/** …and by at least this share of the yaw change. A flat photo turned at an
 *  angle shows yaw change with almost no depth change. */
export const DEPTH_TO_YAW_RATIO = 0.3;
/** A closed-eye frame only counts while the face aspect stays within this
 *  fraction of its open-eye value (tilting a photo back changes it). */
export const BLINK_ASPECT_TOLERANCE = 0.1;

export interface LivenessState {
  /** The person's learned open-eye EAR for this session; null until first seen. */
  baseline: number | null;
  eyeWasClosed: boolean;
  /** Where the nose sat when the person first faced the camera; null until seen. */
  yawCentre: number | null;
  headWasTurned: boolean;
  /** Nose-off-the-bridge–chin-line value when facing the camera. */
  depthCentre: number | null;
  /** Largest yaw and depth change seen during the current turn. */
  turnPeakYaw: number;
  turnPeakDepth: number;
  /** Face height / eye span on open-eye frames (moving average). */
  aspectBase: number | null;
  missStreak: number;
}

export type LivenessFrame =
  | { kind: "no-face" }
  | { kind: "no-match" }
  | {
      kind: "match";
      ear: number | null;
      yaw?: number | null;
      /** From `faceDepthAndAspect`. Without `depth` a head turn never counts. */
      depth?: number | null;
      aspect?: number | null;
    };

export type LivenessSignal = "blink" | "turn";

export const INITIAL_LIVENESS: LivenessState = {
  baseline: null,
  eyeWasClosed: false,
  yawCentre: null,
  headWasTurned: false,
  depthCentre: null,
  turnPeakYaw: 0,
  turnPeakDepth: 0,
  aspectBase: null,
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
        ? { ...state, eyeWasClosed: false, headWasTurned: false, turnPeakYaw: 0, turnPeakDepth: 0, missStreak }
        : { ...state, missStreak },
      blinked: false,
      signal: null,
    };
  }

  const next: LivenessState = { ...state, missStreak: 0 };
  let signal: LivenessSignal | null = null;

  // ── Head turn and back (only a solid, 3-D head counts) ──
  const yaw = frame.yaw;
  const depth = frame.depth;
  const hasDepth = depth != null && Number.isFinite(depth);
  if (yaw != null && Number.isFinite(yaw)) {
    if (next.yawCentre == null) {
      next.yawCentre = yaw;
      if (hasDepth) next.depthCentre = depth;
    } else {
      if (next.depthCentre == null && hasDepth && !next.headWasTurned) next.depthCentre = depth;
      const off = Math.abs(yaw - next.yawCentre);
      const depthOff = hasDepth && next.depthCentre != null ? Math.abs(depth - next.depthCentre) : 0;
      if (off >= YAW_TURN_DELTA) {
        next.headWasTurned = true;
        next.turnPeakYaw = Math.max(next.turnPeakYaw, off);
        next.turnPeakDepth = Math.max(next.turnPeakDepth, depthOff);
      } else if (next.headWasTurned && off <= YAW_RETURN_DELTA) {
        // Real head: the nose left the bridge–chin line along with the yaw.
        // Flat photo/screen: yaw moved but depth did not — reject silently.
        const solid =
          next.turnPeakDepth >= DEPTH_MIN &&
          next.turnPeakDepth >= next.turnPeakYaw * DEPTH_TO_YAW_RATIO;
        next.headWasTurned = false;
        next.turnPeakYaw = 0;
        next.turnPeakDepth = 0;
        if (solid) signal = "turn";
      }
    }
  }

  // ── Blink ──
  const ear = frame.ear;
  const aspect = frame.aspect;
  const hasAspect = usable(aspect);
  // Same face shape as on open-eye frames? (An unknown shape is not penalised.)
  const shapeSteady =
    !hasAspect || next.aspectBase == null ||
    Math.abs(aspect / next.aspectBase - 1) <= BLINK_ASPECT_TOLERANCE;
  if (usable(ear)) {
    if (next.baseline == null) {
      // First good frame: learn the baseline, judge nothing yet.
      next.baseline = ear;
      next.eyeWasClosed = false;
      if (hasAspect) next.aspectBase = aspect;
    } else {
      const baseline = next.baseline;
      if (ear < baseline * EYE_CLOSED_RATIO) {
        // Closed: do not let a closed frame drag the open-eye baseline down.
        // Eyes that only look closed because the whole face got squashed (a
        // photo tilted back) are not a blink.
        if (shapeSteady) next.eyeWasClosed = true;
      } else {
        if (hasAspect) {
          next.aspectBase = next.aspectBase == null
            ? aspect
            : next.aspectBase * (1 - BASELINE_WEIGHT) + aspect * BASELINE_WEIGHT;
        }
        const weight = ear > baseline ? BASELINE_RISE_WEIGHT : BASELINE_WEIGHT;
        next.baseline = baseline * (1 - weight) + ear * weight;
        if (next.eyeWasClosed && ear > baseline * EYE_OPEN_RATIO) {
          next.eyeWasClosed = false;
          signal = signal ?? "blink";
        }
      }
    }
  }

  // ONLY the depth-checked head turn passes. A blink is still tracked (for the
  // live readout) but never passes on its own: on a still photo, landmark
  // jitter of a pixel or two on the eyelids reads as "closed → open", so a
  // photo held to the camera passed instantly on a fake blink (2026-11-17).
  return { state: next, blinked: signal === "turn", signal };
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

type Pt = { x: number; y: number };

/** Depth and shape cues from the 68 landmarks (see the header). `depth` is the
 *  signed distance of the nose tip (30) from the line top-of-nose (27) → chin
 *  (8); `aspect` is that line's length. Both are divided by the eye-to-eye
 *  span so they do not change with distance from the camera. */
export function faceDepthAndAspect(
  positions: Pt[],
): { depth: number | null; aspect: number | null } {
  const none = { depth: null, aspect: null };
  if (positions.length < 68) return none;
  const eyeCentre = (from: number) => {
    const pts = positions.slice(from, from + 6);
    return {
      x: pts.reduce((s, p) => s + p.x, 0) / 6,
      y: pts.reduce((s, p) => s + p.y, 0) / 6,
    };
  };
  const l = eyeCentre(36);
  const r = eyeCentre(42);
  const span = Math.hypot(r.x - l.x, r.y - l.y);
  const a = positions[27];
  const b = positions[8];
  const p = positions[30];
  if (!a || !b || !p) return none;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (!Number.isFinite(span) || span < 1 || !Number.isFinite(len) || len < 1) return none;
  const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  return { depth: cross / len / span, aspect: len / span };
}
