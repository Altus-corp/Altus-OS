/**
 * FACE LIVENESS — the blink-progress rule for the punch face check.
 *
 * A blink is "eyes closed, then open again" while the face matches.
 *
 * PER-PERSON BASELINE. Eye openness (EAR) differs a lot between people, glasses
 * and camera angles: a fixed "closed below 0.285" cut-off meant some people's
 * OPEN eyes already read as closed (or never read as open), so they could never
 * pass. Instead each session learns the person's own open-eye level and treats
 * a clear DROP from it as closed and a return near it as open.
 *
 * TOLERANT OF BAD FRAMES. Detection runs several times a second and single
 * frames routinely fail (motion blur, a head turn, a slow PC), so one bad frame
 * must not throw away a half-finished blink. Progress only resets after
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
/** Consecutive no-face / no-match frames tolerated before blink progress resets. */
export const FACE_MISS_TOLERANCE = 5;

export interface LivenessState {
  /** The person's learned open-eye EAR for this session; null until first seen. */
  baseline: number | null;
  eyeWasClosed: boolean;
  missStreak: number;
}

export type LivenessFrame =
  | { kind: "no-face" }
  | { kind: "no-match" }
  | { kind: "match"; ear: number | null };

export const INITIAL_LIVENESS: LivenessState = { baseline: null, eyeWasClosed: false, missStreak: 0 };

export function stepLiveness(
  state: LivenessState,
  frame: LivenessFrame,
): { state: LivenessState; blinked: boolean } {
  if (frame.kind !== "match") {
    const missStreak = state.missStreak + 1;
    return {
      state: missStreak >= FACE_MISS_TOLERANCE
        ? { ...state, eyeWasClosed: false, missStreak }
        : { ...state, missStreak },
      blinked: false,
    };
  }

  const ear = frame.ear;
  if (ear == null || !Number.isFinite(ear) || ear <= 0) {
    return { state: { ...state, missStreak: 0 }, blinked: false };
  }

  // First good frame: learn the baseline, judge nothing yet.
  if (state.baseline == null) {
    return { state: { baseline: ear, eyeWasClosed: false, missStreak: 0 }, blinked: false };
  }

  const baseline = state.baseline;
  if (ear < baseline * EYE_CLOSED_RATIO) {
    // Closed: do not let a closed frame drag the open-eye baseline down.
    return { state: { baseline, eyeWasClosed: true, missStreak: 0 }, blinked: false };
  }

  const weight = ear > baseline ? BASELINE_RISE_WEIGHT : BASELINE_WEIGHT;
  const nextBaseline = baseline * (1 - weight) + ear * weight;
  if (state.eyeWasClosed && ear > baseline * EYE_OPEN_RATIO) {
    return { state: { baseline: nextBaseline, eyeWasClosed: false, missStreak: 0 }, blinked: true };
  }
  return { state: { baseline: nextBaseline, eyeWasClosed: state.eyeWasClosed, missStreak: 0 }, blinked: false };
}
