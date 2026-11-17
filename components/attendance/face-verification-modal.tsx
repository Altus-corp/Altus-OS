"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { Loader2, Camera, CheckCircle2, AlertTriangle, X, RefreshCw } from "lucide-react";
import { INITIAL_LIVENESS, faceDepthAndAspect, noseYaw, stepLiveness, type LivenessState } from "@/lib/attendance/face-liveness";

/** Detection cadence. Ticks are skipped while a detection is still running, so a
 *  slow PC simply runs as fast as it can; a fast one samples often enough to
 *  catch a natural (100–150 ms) blink. */
const DETECT_INTERVAL_MS = 80;
/** TinyFaceDetector input size: the face is close to a webcam, so 224 keeps
 *  detection accurate while roughly halving the work of 320. */
// 320, not lower: a smaller input gives a coarser face crop and pushes genuine
// matches over the 0.52 distance threshold.
const DETECT_INPUT_SIZE = 320;
/** Eye-tracking frames only need a face box for the landmark net (which crops
 *  and resizes to 112 px itself), so a smaller, faster detector input is fine. */
const EYE_TRACK_INPUT_SIZE = 224;
/** Re-run the face match at least every N eye-tracking frames… */
const IDENTITY_RECHECK_EVERY = 4;
/** …and never count a blink against a match older than this. */
const IDENTITY_MAX_AGE_MS = 1500;
const MODEL_URL = "/models/face";
// v3: v2 entries could hold a reference taken from a wrong light-detector box
// and must never be reused.
const DESCRIPTOR_CACHE_PREFIX = "face_ref_desc_v3_";

/** Hand control back to the browser for one frame so it can paint (spinner,
 *  camera picture) between heavy steps instead of freezing until all are done. */
function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => setTimeout(resolve, 0));
    else setTimeout(resolve, 0);
  });
}

/** Load each net only if it is not already in memory, one at a time with a
 *  paint in between — parallel loads compiled every model in one long freeze. */
type LoadableNet = { isLoaded: boolean; loadFromUri: (uri: string) => Promise<void> };
/** In-flight loads, shared so the idle preload and an open never load one net twice. */
const netLoads = new Map<LoadableNet, Promise<void>>();
async function loadNets(_faceapi: unknown, nets: LoadableNet[]) {
  for (const net of nets) {
    if (net.isLoaded) continue;
    let pending = netLoads.get(net);
    if (!pending) {
      pending = net.loadFromUri(MODEL_URL).finally(() => netLoads.delete(net));
      netLoads.set(net, pending);
    }
    await pending;
    await yieldToBrowser();
  }
}

/**
 * WARM-UP. The first time each net runs after a page load, the GPU (WebGL)
 * compiles its shader programs on the main thread — a 5–10 s freeze on office
 * PCs, which used to land right after Check In was pressed ("Look straight at
 * the camera…" with no score). Running every net once on a blank canvas during
 * the idle preload does that compile while the person is still reading the
 * page. Both detector input sizes are warmed: programs are shape-specific.
 */
let warmUpDone: Promise<void> | null = null;
function warmUpNets(faceapi: any): Promise<void> {
  if (warmUpDone) return warmUpDone;
  warmUpDone = (async () => {
    const frame = document.createElement("canvas");
    frame.width = 320;
    frame.height = 240;
    const crop = document.createElement("canvas");
    crop.width = 150;
    crop.height = 150;
    for (const c of [frame, crop]) {
      const ctx = c.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#808080";
        ctx.fillRect(0, 0, c.width, c.height);
      }
    }
    for (const inputSize of [DETECT_INPUT_SIZE, EYE_TRACK_INPUT_SIZE]) {
      await faceapi.nets.tinyFaceDetector.locateFaces(frame, new faceapi.TinyFaceDetectorOptions({ inputSize, scoreThreshold: 0.5 }));
      await yieldToBrowser();
    }
    await faceapi.nets.faceLandmark68Net.detectLandmarks(crop);
    await yieldToBrowser();
    await faceapi.nets.faceRecognitionNet.computeFaceDescriptor(crop);
    await yieldToBrowser();
  })().catch(() => {
    warmUpDone = null; // allow a later retry; the live check still works cold
  });
  return warmUpDone;
}

/** Downscale to at most `maxDim` px: detection on a small canvas is much faster. */
function downscaleImage(img: HTMLImageElement, maxDim = 480): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  let { naturalWidth: w, naturalHeight: h } = img;
  if (!w || !h) {
    w = img.width || maxDim;
    h = img.height || maxDim;
  }
  if (w > maxDim || h > maxDim) {
    if (w > h) {
      h = Math.round((h * maxDim) / w);
      w = maxDim;
    } else {
      w = Math.round((w * maxDim) / h);
      h = maxDim;
    }
  }
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d")?.drawImage(img, 0, 0, w, h);
  return canvas;
}

async function loadProfileImage(url: string): Promise<HTMLImageElement> {
  try {
    const resp = await fetch(url);
    const blobUrl = URL.createObjectURL(await resp.blob());
    const img = new Image();
    await new Promise((res, rej) => {
      img.onload = res;
      img.onerror = rej;
      img.src = blobUrl;
    });
    return img;
  } catch {
    const img = new Image();
    img.crossOrigin = "anonymous";
    await new Promise((res, rej) => {
      img.onload = res;
      img.onerror = () => rej(new Error("Unable to load profile photo image."));
      img.src = url;
    });
    return img;
  }
}

/**
 * The person's reference face from their profile photo — the one thing every
 * live match is compared with, so it uses the ACCURATE detector (SSD); the
 * light detector at a low threshold can lock onto a wrong box and give a
 * reference nobody can match. Light detector only as a fallback for photos SSD
 * cannot read. In-flight work is shared per photo URL, so the idle preload and
 * an open never analyse the same photo twice. Resolves null when no face found;
 * rejects when the photo or a model cannot be loaded.
 */
const referenceJobs = new Map<string, Promise<Float32Array | null>>();
function computeReferenceDescriptor(faceapi: any, url: string): Promise<Float32Array | null> {
  const running = referenceJobs.get(url);
  if (running) return running;
  const job = (async () => {
    const [image] = await Promise.all([
      loadProfileImage(url),
      loadNets(faceapi, [faceapi.nets.faceLandmark68Net, faceapi.nets.faceRecognitionNet]),
    ]);
    await loadNets(faceapi, [faceapi.nets.ssdMobilenetv1]);
    await yieldToBrowser();
    const canvas = downscaleImage(image, 480);
    const largest = (faces: any[] | undefined) =>
      faces && faces.length > 0
        ? faces.reduce((max: any, cur: any) =>
            cur.detection.box.width * cur.detection.box.height > max.detection.box.width * max.detection.box.height ? cur : max,
          faces[0])
        : null;
    let best = largest(
      await faceapi
        .detectAllFaces(canvas, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.3 }))
        .withFaceLandmarks(false)
        .withFaceDescriptors(),
    );
    if (!best) {
      await loadNets(faceapi, [faceapi.nets.tinyFaceDetector]);
      best = largest(
        await faceapi
          .detectAllFaces(canvas, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.2 }))
          .withFaceLandmarks(false)
          .withFaceDescriptors(),
      );
    }
    return (best?.descriptor as Float32Array | undefined) ?? null;
  })().finally(() => referenceJobs.delete(url));
  referenceJobs.set(url, job);
  return job;
}

/**
 * DIAGNOSTIC TRACE (temporary). Seconds since page load at which the idle
 * preload reached each step, shown on the face screen so a slow step can be
 * identified from one screenshot. Remove once the face check is settled.
 */
const preloadTrace: { step: string; at: number }[] = [];
function tracePreload(step: string) {
  preloadTrace.push({ step, at: performance.now() / 1000 });
}
function preloadSummary(): string {
  if (preloadTrace.length === 0) return "preload: not started";
  return "preload: " + preloadTrace.map((t) => `${t.step} ${t.at.toFixed(1)}s`).join(" · ");
}

function readCachedDescriptor(key: string | null): Float32Array | null {
  if (!key || typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length === 128 ? new Float32Array(parsed) : null;
  } catch {
    return null; // storage blocked / corrupt entry: recompute
  }
}

function writeCachedDescriptor(key: string | null, descriptor: Float32Array) {
  if (!key || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(Array.from(descriptor)));
  } catch {
    // quota / private browsing: safe to ignore, it is only a speed-up
  }
}

interface FaceVerificationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onVerified: (evidenceBase64: string, distance: number) => void;
  profilePhotoUrl?: string | null;
  kind: "in" | "out";
}

export function FaceVerificationModal({
  isOpen,
  onClose,
  onVerified,
  profilePhotoUrl,
  kind,
}: FaceVerificationModalProps) {
  const [mounted, setMounted] = React.useState(false);
  const [loadingModels, setLoadingModels] = React.useState(true);
  const [modelError, setModelError] = React.useState<string | null>(null);
  const [cameraActive, setCameraActive] = React.useState(false);
  const [statusMessage, setStatusMessage] = React.useState("Initializing AI models…");
  const [isVerifying, setIsVerifying] = React.useState(false);
  const [matchScore, setMatchScore] = React.useState<number | null>(null);
  const [isMatched, setIsMatched] = React.useState<boolean | null>(null);
  const [retryKey, setRetryKey] = React.useState(0);
  const [timingLine, setTimingLine] = React.useState<string | null>(null);
  /** Records the first detection of an open into the timing line, then clears. */
  const firstFrameTraceRef = React.useRef<((hasFace: boolean) => boolean) | null>(null);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  const [hasReferencePhoto, setHasReferencePhoto] = React.useState<boolean>(false);
  const [referencePhotoError, setReferencePhotoError] = React.useState<string | null>(null);

  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const faceapiRef = React.useRef<any>(null);
  const referenceDescriptorRef = React.useRef<Float32Array | null>(null);
  const loopRef = React.useRef<number | null>(null);
  // HANG FIX 1: face checking may only start once BOTH the camera is playing
  // AND the models + reference face are ready. Whichever finishes last starts
  // it (maybeStartLoop). Before, the camera usually won the race, the loop saw
  // no models, returned, and never started — live video, nothing happening.
  const modelsReadyRef = React.useRef(false);
  // HANG FIX 2: refs, not state. The modal stays mounted between punches, so a
  // state flag set during the first punch was still true on the next open and
  // silently swallowed the verified punch ("Verified! Punching…" forever).
  const verifyingRef = React.useRef(false);
  // Bumped on every open; async work from an earlier open checks it and bails.
  const sessionRef = React.useRef(0);

  // Module-level cache so we never recompute the reference descriptor across punch modals
  const descriptorCacheKey = React.useMemo(() => {
    // Keyed by the exact photo URL: a new profile photo gets a new URL and is
    // analysed afresh (see DESCRIPTOR_CACHE_PREFIX for the version bump).
    return profilePhotoUrl ? `${DESCRIPTOR_CACHE_PREFIX}${profilePhotoUrl}` : null;
  }, [profilePhotoUrl]);

  // PRELOAD. The modal is mounted (closed) on the attendance page, so warm the
  // face check while the person is still reading the page: load face-api and
  // the three light nets when the browser is idle, compile them (warm-up), and
  // analyse the profile photo if this browser has no saved reference face yet.
  // By the time Check In is pressed everything is usually ready.
  React.useEffect(() => {
    if (!profilePhotoUrl || typeof window === "undefined") return;
    let cancelled = false;
    const run = async () => {
      try {
        tracePreload("start");
        const faceapi = await import("@vladmandic/face-api");
        if (cancelled) return;
        await loadNets(faceapi, [
          faceapi.nets.tinyFaceDetector,
          faceapi.nets.faceLandmark68Net,
          faceapi.nets.faceRecognitionNet,
        ]);
        tracePreload("models");
        if (cancelled) return;
        await warmUpNets(faceapi);
        tracePreload("warm");
        if (cancelled) return;
        if (readCachedDescriptor(descriptorCacheKey)) {
          tracePreload("photo(saved)");
          return;
        }
        // No saved reference in this browser yet: analyse the profile photo now,
        // in the background, instead of after Check In is pressed.
        const reference = await computeReferenceDescriptor(faceapi, profilePhotoUrl);
        if (reference) writeCachedDescriptor(descriptorCacheKey, reference);
        tracePreload(reference ? "photo" : "photo(no face)");
      } catch (err) {
        // Only a speed-up: the open path loads everything itself.
        tracePreload(`failed: ${err instanceof Error ? err.message.slice(0, 60) : "error"}`);
      }
    };
    // Safari has no requestIdleCallback; fall back to a short timer there.
    const hasIdle = typeof window.requestIdleCallback === "function";
    const handle = hasIdle
      ? window.requestIdleCallback(() => void run(), { timeout: 1500 })
      : window.setTimeout(() => void run(), 1500);
    return () => {
      cancelled = true;
      if (hasIdle) window.cancelIdleCallback(handle);
      else window.clearTimeout(handle);
    };
  }, [profilePhotoUrl, descriptorCacheKey]);

  // Load models on mount when opened
  React.useEffect(() => {
    if (!isOpen) return;

    let isMounted = true;
    sessionRef.current += 1;
    const session = sessionRef.current;

    // Every open starts clean — nothing carries over from the previous punch.
    // (The on-screen state is reset in this effect's cleanup, i.e. on close.)
    modelsReadyRef.current = false;
    verifyingRef.current = false;
    referenceDescriptorRef.current = null;

    function markModelsReady() {
      if (!isMounted || sessionRef.current !== session) return;
      traceOpen("ready");
      let frameSeen = false;
      // Logs the first frame and the first frame with a face; returns true once done.
      firstFrameTraceRef.current = (hasFace: boolean) => {
        if (!frameSeen) {
          frameSeen = true;
          traceOpen(hasFace ? "first face" : "first frame");
          return hasFace;
        }
        if (hasFace) traceOpen("first face");
        return hasFace;
      };
      modelsReadyRef.current = true;
      maybeStartLoop();
    }

    const openedAt = performance.now();
    const openSteps: string[] = [];
    function traceOpen(step: string) {
      if (!isMounted) return;
      openSteps.push(`${step} ${((performance.now() - openedAt) / 1000).toFixed(1)}s`);
      setTimingLine(`${preloadSummary()}
open: ${openSteps.join(" · ")}`);
    }

    async function loadModelsAndInit() {
      try {
        traceOpen("start");
        setLoadingModels(true);
        setStatusMessage("Starting camera & loading AI…");

        // 1. Immediately launch camera in parallel with AI loading so the hardware view opens instantly
        const cameraPromise = startCamera(session);

        // If employee has no profile photo, stop early — before any model work.
        if (!profilePhotoUrl) {
          await cameraPromise;
          if (!isMounted) return;
          setHasReferencePhoto(false);
          setReferencePhotoError("No profile photo registered. Please ask HR or update your profile photo to enable facial recognition.");
          setLoadingModels(false);
          return;
        }

        // Let the browser paint the spinner and the camera picture before the
        // heavy work starts (the page used to freeze with a stuck spinner).
        await yieldToBrowser();

        // 2. Dynamic import to prevent SSR bundling
        const faceapi = await import("@vladmandic/face-api");
        faceapiRef.current = faceapi;
        if (!isMounted) return;

        // FREEZE FIX: load only the three LIGHT models the live check needs, and
        // only if they are not already in memory from an earlier open. The heavy
        // ssdMobilenetv1 (~5 MB, the main freeze) is loaded lazily, and only if
        // the light detector cannot find a face in the profile photo.
        const modelsPromise = loadNets(faceapi, [
          faceapi.nets.tinyFaceDetector,
          faceapi.nets.faceLandmark68Net,
          faceapi.nets.faceRecognitionNet,
        ]);

        // Reference face cached in localStorage (survives browser restarts),
        // keyed by the photo URL — so the photo is analysed once per photo, not
        // once per browser session.
        const cachedDescriptor = readCachedDescriptor(descriptorCacheKey);

        if (cachedDescriptor) {
          referenceDescriptorRef.current = cachedDescriptor;
          setHasReferencePhoto(true);
          traceOpen("photo(saved)");
          // A model that failed to load must surface as an error, not leave a
          // loop that fails silently on every frame — so await, not allSettled.
          await modelsPromise;
          traceOpen("models");
          await cameraPromise;
          traceOpen("camera");
          if (!isMounted) return;
          setLoadingModels(false);
          setStatusMessage("Look straight at the camera…");
          markModelsReady();
          return;
        }

        // Reference face: shared with the idle preload, which usually computed
        // it already; if it is still running, this waits for that same work.
        setStatusMessage("Analysing your profile photo…");
        await modelsPromise;
        traceOpen("models");
        await yieldToBrowser();
        if (!isMounted) return;
        const reference = await computeReferenceDescriptor(faceapi, profilePhotoUrl);
        traceOpen("photo");
        if (!isMounted) return;

        if (reference) {
          referenceDescriptorRef.current = reference;
          setHasReferencePhoto(true);
          writeCachedDescriptor(descriptorCacheKey, reference);
        } else {
          setHasReferencePhoto(false);
          setReferencePhotoError(
            `AI could not detect a face in the image at: ${profilePhotoUrl}. Please make sure the photo shows a clear frontal face.`
          );
          setLoadingModels(false);
          return;
        }

        // Ensure camera finished opening
        await cameraPromise;
        traceOpen("camera");
        if (!isMounted) return;

        setLoadingModels(false);
        setStatusMessage("Look straight at the camera…");
        markModelsReady();
      } catch (err: any) {
        traceOpen(`error: ${String(err?.message ?? err).slice(0, 60)}`);
        if (!isMounted) return;
        console.error("Face model load error:", err);
        setModelError(err?.message || "Failed to load facial recognition models.");
        setLoadingModels(false);
      }
    }

    loadModelsAndInit();

    return () => {
      isMounted = false;
      // Invalidate this open so a camera still starting is released, not attached.
      sessionRef.current += 1;
      stopCamera();
      // Reset the screen so the next open (next punch, or Retry) starts clean.
      setIsVerifying(false);
      setHasBlinked(false);
      setLiveReading(null);
      setTimingLine(null);
      firstFrameTraceRef.current = null;
      setBlinkPrompt(null);
      setIsMatched(null);
      setMatchScore(null);
      setModelError(null);
      setReferencePhotoError(null);
      setHasReferencePhoto(false);
    };
  }, [isOpen, profilePhotoUrl, descriptorCacheKey, retryKey]);

  async function startCamera(session: number) {
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Camera not supported on this browser or connection is insecure (HTTPS required).");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });
      // The modal was closed (or reopened) while the camera was starting:
      // release it instead of leaving the webcam light on.
      if (sessionRef.current !== session) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        setCameraActive(true);
        setStatusMessage("Look straight at the camera…");
        maybeStartLoop();
      }
    } catch (err: any) {
      console.error("Camera access error:", err);
      setModelError(err?.message || "Could not access camera. Please allow camera permissions.");
    }
  }

  /** Start face checking only when camera AND models are both ready (either order). */
  function maybeStartLoop() {
    if (loopRef.current != null) return;
    if (!modelsReadyRef.current || !faceapiRef.current || !referenceDescriptorRef.current) return;
    const video = videoRef.current;
    if (!video || !streamRef.current || video.paused || video.ended) return;
    startDetectionLoop();
  }

  function stopCamera() {
    if (loopRef.current != null) {
      clearInterval(loopRef.current);
      loopRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }

  const [hasBlinked, setHasBlinked] = React.useState<boolean>(false);
  const [blinkPrompt, setBlinkPrompt] = React.useState<string | null>(null);
  // Live eye / head-turn numbers shown under the match score, so a failed
  // liveness check can be diagnosed from one screenshot.
  const [liveReading, setLiveReading] = React.useState<{ ear: number | null; earBase: number | null; turn: number | null; depth: number | null } | null>(null);

  // Eye Aspect Ratio (EAR) helper to compute eye open/closed ratio from 6 2D landmarks
  function computeEAR(eye: { x: number; y: number }[]) {
    if (!eye || eye.length < 6) return 0.3;
    const p0 = eye[0]!;
    const p1 = eye[1]!;
    const p2 = eye[2]!;
    const p3 = eye[3]!;
    const p4 = eye[4]!;
    const p5 = eye[5]!;
    // vertical distances
    const v1 = Math.hypot(p1.x - p5.x, p1.y - p5.y);
    const v2 = Math.hypot(p2.x - p4.x, p2.y - p4.y);
    // horizontal distance
    const h = Math.hypot(p0.x - p3.x, p0.y - p3.y);
    return (v1 + v2) / (2.0 * (h || 1));
  }

  function startDetectionLoop() {
    const faceapi = faceapiRef.current;
    if (!faceapi || !videoRef.current) return;

    // Per-open liveness progress (see lib/attendance/face-liveness.ts): the
    // person's own open-eye baseline, and tolerance for single bad frames.
    let liveness: LivenessState = INITIAL_LIVENESS;
    let isDetecting = false;
    let isClosed = false;
    // BLINK SPEED. The recognition net (descriptor) is the slowest step; running
    // it every frame spaced frames 200–400 ms apart on office PCs, so a ~150 ms
    // blink was usually missed. After a match, most frames run landmarks only
    // (eyes), and identity is re-checked every IDENTITY_RECHECK_EVERY frames.
    // A blink only counts while the last identity check is a match and recent.
    let lastMatchAt = 0;
    let lastDist = 1;
    let framesSinceIdentity = 0;

    // A controlled interval rather than 60 FPS requestAnimationFrame prevents
    // CPU/GPU exhaustion ("Aw, Snap!"); ticks are skipped while a detection is
    // still running, so slow PCs self-throttle.
    const intervalId = window.setInterval(async () => {
      if (isClosed || isDetecting) return;
      if (!videoRef.current || videoRef.current.paused || videoRef.current.ended) {
        return;
      }

      isDetecting = true;
      try {
        const identityFresh = Date.now() - lastMatchAt < IDENTITY_MAX_AGE_MS;
        const needIdentity = !identityFresh || framesSinceIdentity >= IDENTITY_RECHECK_EVERY;

        const detection: any = needIdentity
          ? await faceapi
              .detectSingleFace(videoRef.current, new faceapi.TinyFaceDetectorOptions({ inputSize: DETECT_INPUT_SIZE, scoreThreshold: 0.5 }))
              .withFaceLandmarks(false)
              .withFaceDescriptor()
          : await faceapi
              .detectSingleFace(videoRef.current, new faceapi.TinyFaceDetectorOptions({ inputSize: EYE_TRACK_INPUT_SIZE, scoreThreshold: 0.5 }))
              .withFaceLandmarks(false);

        if (isClosed) return;
        if (firstFrameTraceRef.current?.(!!detection)) firstFrameTraceRef.current = null;

        if (canvasRef.current && videoRef.current) {
          const dims = faceapi.matchDimensions(canvasRef.current, videoRef.current, true);
          const ctx = canvasRef.current.getContext("2d");
          ctx?.clearRect(0, 0, dims.width, dims.height);
        }

        if (!detection || (needIdentity && !detection.descriptor) || !referenceDescriptorRef.current) {
          liveness = stepLiveness(liveness, { kind: "no-face" }).state;
          setIsMatched(null);
          setBlinkPrompt(null);
          setStatusMessage("Position your face inside the frame…");
          return;
        }

        if (needIdentity) {
          const dist = faceapi.euclideanDistance(referenceDescriptorRef.current, detection.descriptor);
          setMatchScore(dist);
          framesSinceIdentity = 0;

          // Biometric match threshold: 0.52 (balanced for indoor webcam vs outdoor reference photo)
          // Paired with blink liveness verification to guarantee real identity and anti-spoofing
          if (dist >= 0.52) {
            lastMatchAt = 0;
            liveness = stepLiveness(liveness, { kind: "no-match" }).state;
            setIsMatched(false);
            setBlinkPrompt(null);
            setStatusMessage("Face does not match your registered profile photo.");
            return;
          }
          lastMatchAt = Date.now();
          lastDist = dist;
        } else {
          framesSinceIdentity += 1;
        }
        const dist = lastDist;

        setIsMatched(true);
        let ear: number | null = null;
        let yaw: number | null = null;
        let depth: number | null = null;
        let aspect: number | null = null;
        if (detection.landmarks) {
          const leftEye = detection.landmarks.getLeftEye();
          const rightEye = detection.landmarks.getRightEye();
          ear = (computeEAR(leftEye) + computeEAR(rightEye)) / 2;
          // getNose() is points 27–35; index 3 is the nose tip (point 30).
          yaw = noseYaw(leftEye, rightEye, detection.landmarks.getNose()[3]);
          // Depth/shape cues that a flat photo or screen cannot fake.
          ({ depth, aspect } = faceDepthAndAspect(detection.landmarks.positions));
        }
        const step = stepLiveness(liveness, { kind: "match", ear, yaw, depth, aspect });
        liveness = step.state;
        setLiveReading({
          ear,
          earBase: liveness.baseline,
          turn: yaw != null && liveness.yawCentre != null ? Math.abs(yaw - liveness.yawCentre) : null,
          depth: depth != null && liveness.depthCentre != null ? Math.abs(depth - liveness.depthCentre) : null,
        });

        if (!step.blinked) {
          setBlinkPrompt("Blink, or turn your head slightly and back…");
          setStatusMessage(
            liveness.eyeWasClosed
              ? "Eyes closed detected! Now open them…"
              : liveness.headWasTurned
                ? "Turn detected! Now face the camera again…"
                : "Face matched! Blink, or turn your head slightly and back…",
          );
          return;
        }

        // Both Face Match AND Blink verified
        setHasBlinked(true);
        setBlinkPrompt(null);
        setStatusMessage("Verified! Punching…");
        isClosed = true;
        clearInterval(intervalId);
        if (loopRef.current === intervalId) loopRef.current = null;
        handleCaptureAndVerify(dist);
      } catch (e) {
        console.warn("Detection error in loop:", e);
      } finally {
        isDetecting = false;
      }
    }, DETECT_INTERVAL_MS);

    loopRef.current = intervalId;
  }

  function handleCaptureAndVerify(distance: number) {
    if (verifyingRef.current) return;
    verifyingRef.current = true;
    setIsVerifying(true);

    // Grab the JPEG snapshot BEFORE stopping the camera — once the tracks are
    // stopped the video frame can be blank.
    let dataUrl = "";
    try {
      const video = videoRef.current;
      if (video) {
        const snapCanvas = document.createElement("canvas");
        snapCanvas.width = video.videoWidth || 640;
        snapCanvas.height = video.videoHeight || 480;
        snapCanvas.getContext("2d")?.drawImage(video, 0, 0, snapCanvas.width, snapCanvas.height);
        dataUrl = snapCanvas.toDataURL("image/jpeg", 0.85);
      }
    } catch (err) {
      console.error("Failed to capture snapshot:", err);
    }
    stopCamera();
    onVerified(dataUrl, distance);
  }

  if (!mounted || !isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/85 p-4 backdrop-blur-md animate-in fade-in">
      <div className="relative w-full max-w-md overflow-hidden rounded-3xl bg-[#131720] text-white shadow-2xl border border-white/10">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-red-600/20 text-red-500">
              <Camera size={19} strokeWidth={2.5} />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">Face Recognition</h3>
              <p className="text-xs text-slate-400 capitalize">
                Verifying identity for Check-{kind}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-2 text-slate-400 hover:bg-white/10 hover:text-white transition"
          >
            <X size={18} />
          </button>
        </div>

        {/* Video / Camera View */}
        <div className="relative aspect-[4/3] w-full bg-black overflow-hidden flex items-center justify-center">
          <video
            ref={videoRef}
            playsInline
            muted
            className="absolute inset-0 h-full w-full object-cover transform -scale-x-100"
          />
          <canvas
            ref={canvasRef}
            className="absolute inset-0 h-full w-full object-cover transform -scale-x-100 pointer-events-none"
          />

          {/* Oval Face Guide Overlay with Dynamic Feedback */}
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div
              className={`h-64 w-48 rounded-[50%] border-2 transition-all duration-300 shadow-[0_0_0_9999px_rgba(0,0,0,0.55)] ${
                isMatched === true
                  ? hasBlinked
                    ? "border-emerald-400 shadow-[0_0_25px_rgba(52,211,153,0.6)] scale-105"
                    : "border-amber-400 shadow-[0_0_20px_rgba(251,191,36,0.5)]"
                  : isMatched === false
                  ? "border-rose-500 border-dashed"
                  : "border-white/50 border-dashed"
              }`}
            />
          </div>

          {/* Blink Prompt Banner */}
          {blinkPrompt && (
            <div className="absolute top-4 left-4 right-4 z-20 flex items-center justify-center">
              <div className="flex items-center gap-2 rounded-full bg-amber-500/90 px-4 py-1.5 text-xs font-bold text-black shadow-lg backdrop-blur animate-bounce">
                <span>👁️ Blink, or turn your head slightly and back</span>
              </div>
            </div>
          )}

          {/* Missing Profile Photo Overlay */}
          {referencePhotoError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/95 gap-3 p-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-600/20 text-red-500">
                <AlertTriangle size={28} />
              </div>
              <h4 className="text-sm font-bold text-white">Profile Photo Required</h4>
              <p className="text-xs text-slate-300 leading-relaxed max-w-xs">
                {referencePhotoError}
              </p>
              <button
                type="button"
                onClick={onClose}
                className="mt-2 rounded-xl bg-white/10 px-5 py-2 text-xs font-bold text-white hover:bg-white/20 transition"
              >
                Close
              </button>
            </div>
          )}

          {/* Loading Overlay */}
          {loadingModels && !referencePhotoError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/80 gap-3 px-6 text-center">
              <Loader2 size={32} className="animate-spin text-red-500" />
              <p className="text-sm font-semibold text-slate-200">{statusMessage}</p>
            </div>
          )}

          {/* Error Overlay */}
          {modelError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/90 gap-3 px-6 text-center">
              <AlertTriangle size={36} className="text-amber-500" />
              <p className="text-sm font-semibold text-rose-300">{modelError}</p>
              <button
                type="button"
                onClick={() => {
                  // Re-run the whole setup (models + reference + camera), not
                  // just the camera — a failed model load used to stay stuck.
                  setModelError(null);
                  setRetryKey((k) => k + 1);
                }}
                className="mt-2 inline-flex items-center gap-2 rounded-xl bg-white/10 px-4 py-2 text-xs font-bold text-white hover:bg-white/20 transition"
              >
                <RefreshCw size={14} /> Retry
              </button>
            </div>
          )}
        </div>

        {/* Status Bar */}
        <div className="flex flex-col gap-2 p-5 bg-[#171c26]">
          <div className="flex items-center gap-2.5">
            {isVerifying ? (
              <CheckCircle2 size={18} className="text-emerald-400 shrink-0" />
            ) : referencePhotoError ? (
              <AlertTriangle size={16} className="text-red-500 shrink-0" />
            ) : (
              <Loader2 size={16} className="animate-spin text-red-500 shrink-0" />
            )}
            <p className="text-xs font-medium text-slate-300 truncate">
              {referencePhotoError ? "Biometric comparison blocked" : statusMessage}
            </p>
          </div>

          {timingLine && (
            <p className="whitespace-pre-wrap break-words font-mono text-[10px] leading-snug text-slate-500">{timingLine}</p>
          )}

          {matchScore !== null && (
            <div className="flex items-center justify-between text-[11px] text-slate-400 border-t border-white/5 pt-2">
              <div className="flex items-center gap-1.5">
                <span>Biometric Match:</span>
                <span className={matchScore < 0.52 ? "font-bold text-emerald-400" : "font-bold text-amber-400"}>
                  {matchScore < 0.52 ? "Matched" : "No Match"} ({matchScore.toFixed(2)})
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span>Liveness:</span>
                <span className={hasBlinked ? "font-bold text-emerald-400" : "font-bold text-amber-400"}>
                  {hasBlinked ? "Liveness Verified" : "Waiting for blink / turn"}
                </span>
              </div>
            </div>
          )}
          {liveReading && (
            <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono">
              <span>
                eyes {liveReading.ear != null ? liveReading.ear.toFixed(3) : "–"} / base{" "}
                {liveReading.earBase != null ? liveReading.earBase.toFixed(3) : "–"}
              </span>
              <span>turn {liveReading.turn != null ? liveReading.turn.toFixed(2) : "–"} / 0.12</span>
              <span>depth {liveReading.depth != null ? liveReading.depth.toFixed(3) : "–"}</span>
            </div>
          )}

          <div className="mt-2 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-xl bg-white/5 py-2.5 text-xs font-bold text-slate-300 hover:bg-white/10 transition"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
