# Attendance — face verification getting stuck

- **Date:** 2026-11-16
- **Branch:** `bugfix/attendance-face-stuck` (from `origin/main` @ `e6231b52`)
- **Status:** Implemented, unit-tested, awaiting preview verification and review.

## Problems fixed

Hang bugs in `components/attendance/face-verification-modal.tsx`:

1. **Face checking never started.** The camera and the face models load in
   parallel; the detection loop was started from the camera path and returned
   early when the models were not loaded yet. Camera usually won → live video,
   "Look straight at the camera…" forever. Now `maybeStartLoop()` runs from
   both paths and starts the loop only when camera **and** models + reference
   face are ready.
2. **Second punch stuck on "Verified! Punching…".** The modal stays mounted
   between punches; the `isVerifying` state from the previous punch stayed true
   and swallowed the next verified punch. Now a per-open ref guards submission,
   and on-screen state resets on every close.
3. **One bad frame wiped blink progress.** Now tolerated for up to 5 bad
   frames in a row (`lib/attendance/face-liveness.ts`).

Also: Retry re-runs the whole setup (a failed model load used to stay stuck);
a model load failure in the cached-descriptor path now shows an error instead
of a silently failing loop; a camera that finishes starting after the modal
closed is released; the evidence snapshot is taken before the camera stops.

Blink reliability:

- **Per-person baseline.** EAR is compared with the person's own open-eye level
  learned during the session (closed < 78% of baseline, open > 90%), replacing
  the fixed 0.285/0.29 cut-off that some eyes/glasses/angles could never pass.
- **More frequent checks.** Interval 150 → 80 ms (ticks skip while a detection
  runs, so slow PCs self-throttle); TinyFaceDetector input 320 → 224.

Page freeze on open (spinner stops rotating — main thread blocked), found on
preview review:

- The heavy `ssdMobilenetv1` (~5 MB) is no longer loaded on every open. Only
  the three light models load; SSD loads lazily only if the light detector
  finds no face in the profile photo.
- Nets already in memory are not reloaded; nets load one at a time with a paint
  in between (`loadNets`, `yieldToBrowser`), and the browser gets a frame
  before each heavy step so the spinner and camera keep drawing.
- Reference face descriptor cached in `localStorage` (key
  `face_ref_desc_v2_<photo URL>`) instead of `sessionStorage`, so the profile
  photo is analysed once per photo, not once per browser session. Note: this
  keeps a 128-number face embedding of the employee's own profile photo in
  that browser's storage until the photo changes.
- First-ever open on a PC still pays a one-time model download + GPU shader
  compile; moving face-api to a Web Worker would remove that remaining stall.

## Not changed

Match threshold (0.52), reference photo source, server-side punch handling,
evidence upload. No timeout/fallback (option C) — not requested.

## Files

- `components/attendance/face-verification-modal.tsx`
- `lib/attendance/face-liveness.ts` (new, pure)
- `tests/unit/face-liveness.test.ts` (new, 11 cases)

## Database / security

None.

## Testing

- `npx vitest run tests/unit/face-liveness.test.ts` — 11/11 pass.
- ESLint on changed files — 0 errors; the same 2 warnings the original file had.
- `tsc --noEmit` — pass.
- Camera/model behaviour needs manual checking on the preview (real webcam).

## Rollback

Revert the branch commit. No data involved.
