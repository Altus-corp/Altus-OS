import { describe, expect, it } from "vitest";
import {
  FACE_MISS_TOLERANCE,
  INITIAL_LIVENESS,
  faceDepthAndAspect,
  noseYaw,
  stepLiveness,
  type LivenessFrame,
  type LivenessState,
} from "@/lib/attendance/face-liveness";

function run(frames: LivenessFrame[], start: LivenessState = INITIAL_LIVENESS) {
  let state = start;
  // `blinked` here = any liveness signal DETECTED (blink or turn);
  // `passed` = what the face check actually accepts (a turn only).
  let blinked = false;
  let passed = false;
  for (const frame of frames) {
    const step = stepLiveness(state, frame);
    state = step.state;
    blinked = blinked || step.signal != null;
    passed = passed || step.blinked;
  }
  return { state, blinked, passed };
}

describe("only a head turn passes", () => {
  it("a detected blink alone does NOT pass (photo jitter faked blinks)", () => {
    const r = run([open(0.32), open(0.31), open(0.2), open(0.31)]);
    expect(r.blinked).toBe(true);
    expect(r.passed).toBe(false);
  });

  it("a still photo with eyelid jitter does not pass", () => {
    const jitter = [0.3, 0.29, 0.23, 0.31, 0.24, 0.3, 0.22, 0.3].map((ear) => ({ kind: "match", ear, yaw: 0.5, depth: 0.01 }) as LivenessFrame);
    expect(run(jitter).passed).toBe(false);
  });

  it("a real head turn passes", () => {
    const f = (yaw: number): LivenessFrame => ({ kind: "match", ear: 0.3, yaw, depth: (yaw - 0.5) * 0.6 });
    expect(run([f(0.5), f(0.66), f(0.5)]).passed).toBe(true);
  });
});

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
  // A real head: the nose leaves the bridge–chin line along with the yaw.
  const face = (yaw: number, ear = 0.3): LivenessFrame => ({ kind: "match", ear, yaw, depth: (yaw - 0.5) * 0.6 });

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

describe("a flat photo or screen does not pass", () => {
  it("rejects a turn where yaw moved but depth did not (photo turned at an angle)", () => {
    const photo = (yaw: number): LivenessFrame => ({ kind: "match", ear: 0.3, yaw, depth: 0.001 });
    expect(run([photo(0.5), photo(0.68), photo(0.5)]).blinked).toBe(false);
  });

  it("rejects a turn when depth cannot be measured", () => {
    const noDepth = (yaw: number): LivenessFrame => ({ kind: "match", ear: 0.3, yaw });
    expect(run([noDepth(0.5), noDepth(0.68), noDepth(0.5)]).blinked).toBe(false);
  });

  it("a rejected photo turn leaves the state ready, so a real turn after still passes", () => {
    const photo = (yaw: number): LivenessFrame => ({ kind: "match", ear: 0.3, yaw, depth: 0 });
    const real = (yaw: number): LivenessFrame => ({ kind: "match", ear: 0.3, yaw, depth: (yaw - 0.5) * 0.6 });
    expect(run([photo(0.5), photo(0.68), photo(0.5), real(0.66), real(0.5)]).blinked).toBe(true);
  });

  it("rejects a 'blink' caused by tilting a photo back (whole face squashed)", () => {
    const f = (ear: number, aspect: number): LivenessFrame => ({ kind: "match", ear, aspect });
    expect(run([f(0.3, 1.2), f(0.3, 1.2), f(0.22, 0.95), f(0.3, 1.2)]).blinked).toBe(false);
  });

  it("still passes a real blink, where the face shape stays the same", () => {
    const f = (ear: number, aspect: number): LivenessFrame => ({ kind: "match", ear, aspect });
    expect(run([f(0.3, 1.2), f(0.3, 1.21), f(0.22, 1.19), f(0.3, 1.2)]).blinked).toBe(true);
  });
});

describe("faceDepthAndAspect on a simulated camera", () => {
  // 68 landmarks in 3-D (units ~mm). Only 8, 27, 30 and the eyes (36–47) matter.
  function model(noseDepth: number) {
    const pts = Array.from({ length: 68 }, () => ({ x: 0, y: 20, z: 0 }));
    for (let i = 0; i < 6; i++) {
      pts[36 + i] = { x: -32 + (i - 2.5) * 3, y: 0, z: 0 };
      pts[42 + i] = { x: 32 + (i - 2.5) * 3, y: 0, z: 0 };
    }
    pts[27] = { x: 0, y: -2, z: noseDepth * 0.3 };
    pts[30] = { x: 0, y: 35, z: noseDepth };
    pts[8] = { x: 0, y: 95, z: noseDepth * 0.3 };
    return pts;
  }
  // Rotate about the vertical axis, then perspective-project (camera 350mm away).
  function view(pts: { x: number; y: number; z: number }[], deg: number) {
    const t = (deg * Math.PI) / 180;
    return pts.map((p) => {
      const x = p.x * Math.cos(t) + p.z * Math.sin(t);
      const z = -p.x * Math.sin(t) + p.z * Math.cos(t);
      const s = 600 / (350 - z);
      return { x: 320 + x * s, y: 240 + p.y * s };
    });
  }
  const depthChange = (pts: { x: number; y: number; z: number }[], deg: number) =>
    Math.abs(faceDepthAndAspect(view(pts, deg)).depth! - faceDepthAndAspect(view(pts, 0)).depth!);
  const yawChange = (pts: { x: number; y: number; z: number }[], deg: number) => {
    const yawOf = (v: { x: number; y: number }[]) => noseYaw(v.slice(36, 42), v.slice(42, 48), v[30])!;
    return Math.abs(yawOf(view(pts, deg)) - yawOf(view(pts, 0)));
  };

  it("a flat photo turned 30° shows yaw change but ~zero depth change", () => {
    const photo = model(0);
    expect(yawChange(photo, 30)).toBeGreaterThan(0.01);
    expect(depthChange(photo, 30)).toBeLessThan(0.005);
  });

  it("a real head turned 20° moves depth enough to count", () => {
    const head = model(25);
    expect(yawChange(head, 20)).toBeGreaterThan(0.12);
    expect(depthChange(head, 20)).toBeGreaterThan(Math.max(0.03, yawChange(head, 20) * 0.3));
  });

  it("returns nulls without the full 68 points", () => {
    expect(faceDepthAndAspect([{ x: 0, y: 0 }])).toEqual({ depth: null, aspect: null });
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
