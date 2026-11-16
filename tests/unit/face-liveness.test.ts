import { describe, expect, it } from "vitest";
import {
  FACE_MISS_TOLERANCE,
  INITIAL_LIVENESS,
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
