import { describe, expect, it } from "vitest";
import {
  FACE_MISS_TOLERANCE,
  INITIAL_LIVENESS,
  noseYaw,
  stepLiveness,
  type LivenessFrame,
  type LivenessState,
} from "@/lib/attendance/face-liveness";

function run(frames: LivenessFrame[], start: LivenessState = INITIAL_LIVENESS) {
  let state = start;
  let blinked = false;
  for (const frame of frames) {
    const step = stepLiveness(state, frame);
    state = step.state;
    blinked = blinked || step.blinked;
  }
  return { state, blinked };
}

const open = (ear: number): LivenessFrame => ({ kind: "match", ear });

describe("blink detection against the person's own baseline", () => {
  it("detects a normal blink (open → closed → open)", () => {
    expect(run([open(0.32), open(0.31), open(0.2), open(0.31)]).blinked).toBe(true);
  });

  it("detects a blink for naturally narrow eyes the old fixed 0.285/0.29 cut-off could never pass", () => {
    // Open eyes sit at ~0.22 — always "closed" under the old fixed threshold.
    expect(run([open(0.22), open(0.22), open(0.15), open(0.22)]).blinked).toBe(true);
  });

  it("does not treat steady open eyes as a blink", () => {
    expect(run([open(0.3), open(0.29), open(0.31), open(0.3), open(0.3)]).blinked).toBe(false);
  });

  it("does not count a closed frame without reopening", () => {
    expect(run([open(0.3), open(0.18)]).blinked).toBe(false);
  });

  it("learns the baseline on the first frame without judging it", () => {
    const { state, blinked } = run([open(0.3)]);
    expect(blinked).toBe(false);
    expect(state.baseline).toBe(0.3);
  });

  it("does not let a closed frame drag the open-eye baseline down", () => {
    const { state } = run([open(0.3), open(0.15)]);
    expect(state.baseline).toBe(0.3);
  });

  it("catches a partly-sampled blink (eyes ~20% down, as webcams usually see it)", () => {
    expect(run([open(0.3), open(0.3), open(0.24), open(0.3)]).blinked).toBe(true);
  });

  it("recovers when the first frame was a squint, so a later blink still counts", () => {
    // First frame 0.2 (squint) then eyes open at 0.3: baseline must rise fast.
    expect(run([open(0.2), open(0.3), open(0.3), open(0.3), open(0.23), open(0.3)]).blinked).toBe(true);
  });

  it("ignores frames with no eye reading", () => {
    expect(run([open(0.3), { kind: "match", ear: null }, open(0.2), open(0.3)]).blinked).toBe(true);
  });
});

describe("bad frames do not throw away blink progress", () => {
  it("keeps a half-finished blink across a single lost frame", () => {
    expect(run([open(0.3), open(0.18), { kind: "no-face" }, open(0.3)]).blinked).toBe(true);
  });

  it("keeps it across a brief mismatch", () => {
    expect(run([open(0.3), open(0.18), { kind: "no-match" }, { kind: "no-match" }, open(0.3)]).blinked).toBe(true);
  });

  it(`resets after ${FACE_MISS_TOLERANCE} bad frames in a row`, () => {
    const lost = Array.from({ length: FACE_MISS_TOLERANCE }, () => ({ kind: "no-face" }) as LivenessFrame);
    expect(run([open(0.3), open(0.18), ...lost, open(0.3)]).blinked).toBe(false);
  });

  it("a good frame clears the miss streak", () => {
    const { state } = run([open(0.3), { kind: "no-face" }, { kind: "no-face" }, open(0.3)]);
    expect(state.missStreak).toBe(0);
  });
});

describe("head turn as the alternative liveness signal", () => {
  const face = (yaw: number, ear = 0.3): LivenessFrame => ({ kind: "match", ear, yaw });

  it("passes on a turn to one side and back, with eyes never seen to close", () => {
    const steps = [face(0.5), face(0.5), face(0.66), face(0.52)];
    let state = INITIAL_LIVENESS;
    let signal = null;
    for (const f of steps) {
      const s = stepLiveness(state, f);
      state = s.state;
      signal = signal ?? s.signal;
    }
    expect(signal).toBe("turn");
  });

  it("works turning either way", () => {
    expect(run([face(0.5), face(0.36), face(0.49)]).blinked).toBe(true);
  });

  it("does not pass while the head is still turned", () => {
    expect(run([face(0.5), face(0.66), face(0.65)]).blinked).toBe(false);
  });

  it("ignores small head wobble", () => {
    expect(run([face(0.5), face(0.55), face(0.46), face(0.53), face(0.5)]).blinked).toBe(false);
  });

  it("keeps a half-finished turn across a lost frame (face briefly not found mid-turn)", () => {
    expect(run([face(0.5), face(0.66), { kind: "no-face" }, face(0.5)]).blinked).toBe(true);
  });
});

describe("noseYaw", () => {
  const eye = (x: number) => [{ x, y: 0 }, { x: x + 2, y: 0 }];
  it("is ~0.5 with the nose centred between the eyes", () => {
    expect(noseYaw(eye(0), eye(100), { x: 51, y: 50 })).toBeCloseTo(0.5, 2);
  });
  it("moves as the nose moves toward one eye", () => {
    expect(noseYaw(eye(0), eye(100), { x: 71, y: 50 })).toBeCloseTo(0.7, 2);
  });
  it("is null without a nose point or with collapsed eyes", () => {
    expect(noseYaw(eye(0), eye(100), undefined)).toBeNull();
    expect(noseYaw(eye(10), eye(10), { x: 10, y: 0 })).toBeNull();
  });
});
