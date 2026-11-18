# Attendance — face verification getting stuck

- **Date:** 2026-11-16
- **Branch:** `bugfix/attendance-face-stuck` (from `origin/main` @ `e6231b52`)
- **Status:** #52 live; match regression fixed on `bugfix/attendance-face-match-regression`, awaiting merge.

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

## Follow-up — face match regression (branch `bugfix/attendance-face-match-regression`)

PR #52 went live (`85a528c0`) and faces then stopped matching. Two causes:

1. The reference face from the profile photo was taken with the light
   TinyFaceDetector (score threshold 0.2, largest box). It can lock onto a
   wrong box, producing a reference nobody matches — and that bad reference was
   then cached in `localStorage` and reused on every punch.
2. Live detector input was lowered 320 → 224, giving coarser crops and higher
   distances near the 0.52 threshold.

Fix: reference photo uses SSD MobileNet first again (TinyFaceDetector 320 only
as fallback, exactly as before #52). SSD is loaded only on a cache miss — once
per photo per browser — so the per-open freeze fix is kept. Cache key bumped
`face_ref_desc_v2_` → `face_ref_desc_v3_` so bad cached references are ignored.
Live input back to 320. Liveness, hang fixes and threshold unchanged.

Testing: ESLint 0 errors (same 2 warnings), `tsc --noEmit` pass. Needs a real
webcam check on the preview.

### Blink not captured (same branch, preview review)

Cause: every frame ran the recognition net (slowest step), so frames were
200–400 ms apart and a ~150 ms blink was usually missed; and the 78% closed
cut-off was strict for webcam landmarks.

Fix: after a match, most frames run detector + landmarks only (input 224) to
track the eyes; the face match (input 320 + descriptor) re-runs every 4 frames
and whenever the last match is older than 1.5 s, so a blink only counts against
a fresh match. Closed cut-off 0.78 → 0.82 of baseline; baseline rises faster
(weight 0.5) when eyes read wider, so a squinting first frame cannot pin it low.
Tests: face-liveness 13/13.

### Head turn as alternative liveness + on-screen readout (PR #54)

Blink still not captured on the preview: face-api's 68-point landmarks barely
move the eyelid points on many webcams, so EAR hardly changes on a real blink.
`stepLiveness` now also passes on a head turn to one side and back
(`noseYaw`: nose-tip x between eye centres; turned at ≥0.12 off the learned
centre, back at ≤0.06). A flat photo tilted keeps the nose centred, so this is
not easier to spoof than a blink. Prompts updated ("Blink, or turn your head
slightly and back"). A small mono readout under the match score shows live
EAR / baseline and turn / 0.12 for diagnosis from a screenshot.
Tests: face-liveness 21/21.

Known: reference-photo analysis (SSD, cache miss) freezes the page for a few
seconds on first open per photo per browser origin — each preview URL is a new
origin, so every new preview pays it. Removing it needs a Web Worker or a
server-stored reference (owner decision; the latter stores a biometric).

### Slow face check — model files not cacheable (branch `bugfix/attendance-face-model-caching`, 2026-11-17)

Cause: `/models/face/*` (face-api weights, ~12 MB: recognition 6.4 MB, SSD
5.6 MB) was NOT excluded from the `proxy.ts` matcher (only image/font/css
extensions were). Every model file request ran the full auth proxy (Firebase
session verify, two-step pass check) as a function invocation, and the
responses could not be served from cache, so each punch re-fetched them slowly.

Fix:
- `proxy.ts`: `models/` added to the matcher's excluded prefixes. No app route
  exists under `/models` (verified: only `public/models/face`). The files are
  public open-source weights — no auth needed. Test added in
  `tests/unit/proxy-matcher.test.ts`.
- `next.config.ts`: `Cache-Control: public, max-age=2592000` for
  `/models/face/:file*`. If a model file is ever replaced, rename the folder
  and update `MODEL_URL`.
- Modal: idle preload on the attendance page (face-api + three light nets; SSD
  files pre-downloaded, not compiled, when no reference is cached). `loadNets`
  shares in-flight loads so preload + open never load a net twice.

Security impact: model weights now load without a session — they are public
library files; no employee data involved. All other routes unchanged.
- Warm-up (same PR): preview showed a 5–10 s freeze on "Look straight at the
  camera…" every open — WebGL compiling each net's shaders on its first run
  per page load. `warmUpNets` runs tiny detector (320 and 224), landmarks and
  recognition once on a blank canvas during the idle preload (started within
  1.5 s of page load), so the compile happens before Check In is pressed.
  If Check In is pressed within the first seconds, the compile still happens
  then. Removing the compile freeze entirely needs a Web Worker.
- Reference photo in the preload (same PR): "Analysing your profile photo…"
  (SSD on a cache miss) now runs in the idle preload too. Extracted to the
  module-level `computeReferenceDescriptor(faceapi, url)` (SSD first, tiny 320
  fallback — unchanged logic), shared per URL so preload and open never
  analyse twice; the open path awaits the same in-flight job if the preload is
  still running. Result cached as before (`face_ref_desc_v3_`).
- Diagnostic timing line (temporary, same PR): small mono text under the
  status shows the idle preload's steps (seconds since page load) and the
  open's steps (seconds since open: photo saved/computed, models, camera,
  ready, first frame, first face). Used to find the slow step on real PCs;
  remove `preloadTrace` / `timingLine` once the face check is settled.

## Follow-up 2026-11-17 — photo/screen spoof (branch `bugfix/attendance-face-photo-spoof`)

**Reported:** turning a photo of the employee in front of the camera passed
the head-turn check and punched. **Cause:** perspective on a flat picture also
moves the nose between the eyes, and yaw was the only turn signal.

**Change** (`lib/attendance/face-liveness.ts`, wired in
`components/attendance/face-verification-modal.tsx`):
- `faceDepthAndAspect(positions)` — `depth` = nose tip (30) offset from the
  top-of-nose (27) → chin (8) line; `aspect` = that line / eye span. A flat
  picture keeps straight lines straight under any viewing angle, so its depth
  does not change; a real nose sticks out, so a real turn changes it.
- A turn now counts only if peak depth change ≥ `DEPTH_MIN` (0.03) and ≥
  `DEPTH_TO_YAW_RATIO` (0.3) × peak yaw change. No depth reading → no turn.
- A closed-eye frame only counts if `aspect` is within
  `BLINK_ASPECT_TOLERANCE` (10%) of the open-eye value (blocks tilting a
  photo back to fake a blink).
- Live readout gains `depth x.xxx` for tuning on real webcams.

**Tests:** `tests/unit/face-liveness.test.ts` (29) — includes a simulated
camera: flat photo turned 30° → depth change < 0.005; real head turned 20° →
clears both thresholds.

**Limits / next:** thresholds come from geometry, not from field data — verify
on the preview with a real face (must still pass) and a photo/phone screen
(must fail) before production. A video replay of the person blinking is not
blocked; that needs server-side or hardware liveness.

**Update (same day, preview test):** a photo held to the camera still passed
instantly, on a fake BLINK: landmark jitter of a pixel or two on a still
photo's eyelids reads as "closed then open". A blink no longer passes on its
own; `stepLiveness` returns `blinked` (= passed) only for a depth-checked
turn, and the prompt now says "Turn your head to one side, then back".
Blinks are still tracked for the readout. Tests: 32.

## Production release 2026-11-18 — photo/screen spoof fix (PR #58)

- Approved by the repository owner after testing preview
  `altus-etqk205ig-altus-corp1.vercel.app` (real face passed, photo rejected).
- Merged as `74312329` on `origin/main`; deployed with `vercel deploy --prod`
  → `https://altus-bu2c3gmf8-altus-corp1.vercel.app`, aliased to
  os.altuscorp.in (Ready, site responds 200).
- Release contents vs previous production (`8970e2d4`): PR #58 only.
- Migrations: none.
- Rollback: `vercel promote altus-5ybtk6iry-altus-corp1.vercel.app --scope altus-corp1`.
- Still open: PR #57 (no half-day email for an Absent day) — not in this release.
