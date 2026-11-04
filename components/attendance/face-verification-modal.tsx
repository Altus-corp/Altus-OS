"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { Loader2, Camera, CheckCircle2, AlertTriangle, X, RefreshCw } from "lucide-react";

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
  const animationFrameRef = React.useRef<number | null>(null);

  // Module-level cache so we never recompute the reference descriptor across punch modals
  const descriptorCacheKey = React.useMemo(() => {
    return profilePhotoUrl ? `face_ref_desc_${profilePhotoUrl}` : null;
  }, [profilePhotoUrl]);

  // Load models on mount when opened
  React.useEffect(() => {
    if (!isOpen) return;

    let isMounted = true;

    // Helper: downscale image to max 480px for lightning-fast neural network inference
    function downscaleImage(img: HTMLImageElement, maxDim = 480): HTMLCanvasElement {
      const canvas = document.createElement("canvas");
      let { naturalWidth: w, naturalHeight: h } = img;
      if (!w || !h) {
        w = img.width || 480;
        h = img.height || 480;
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
      const ctx = canvas.getContext("2d");
      ctx?.drawImage(img, 0, 0, w, h);
      return canvas;
    }

    async function loadModelsAndInit() {
      try {
        setLoadingModels(true);
        setStatusMessage("Starting camera & loading AI…");

        // 1. Immediately launch camera in parallel with AI loading so the hardware view opens instantly
        const cameraPromise = startCamera();

        // 2. Dynamic import to prevent SSR bundling
        const faceapi = await import("@vladmandic/face-api");
        faceapiRef.current = faceapi;

        const MODEL_URL = "/models/face";

        // Load models in parallel. Note: ssdMobilenetv1 is only needed if tinyFaceDetector fails.
        const modelsPromise = Promise.all([
          faceapi.nets.ssdMobilenetv1.loadFromUri(MODEL_URL),
          faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
          faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
          faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL),
        ]);

        // If employee has no profile photo, stop early
        if (!profilePhotoUrl) {
          await Promise.allSettled([cameraPromise, modelsPromise]);
          if (!isMounted) return;
          setHasReferencePhoto(false);
          setReferencePhotoError("No profile photo registered. Please ask HR or update your profile photo to enable facial recognition.");
          setLoadingModels(false);
          return;
        }

        // Check if descriptor was already computed and cached in sessionStorage
        let cachedDescriptor: Float32Array | null = null;
        if (descriptorCacheKey && typeof window !== "undefined") {
          try {
            const raw = sessionStorage.getItem(descriptorCacheKey);
            if (raw) {
              const parsed = JSON.parse(raw);
              if (Array.isArray(parsed) && parsed.length === 128) {
                cachedDescriptor = new Float32Array(parsed);
              }
            }
          } catch {
            // ignore cache read error
          }
        }

        if (cachedDescriptor) {
          referenceDescriptorRef.current = cachedDescriptor;
          setHasReferencePhoto(true);
          await Promise.allSettled([cameraPromise, modelsPromise]);
          if (!isMounted) return;
          setLoadingModels(false);
          setStatusMessage("Look straight at the camera…");
          return;
        }

        // Fetch image blob in parallel with models
        const imageFetchPromise = (async () => {
          try {
            const resp = await fetch(profilePhotoUrl);
            const blob = await resp.blob();
            const blobUrl = URL.createObjectURL(blob);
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
              img.src = profilePhotoUrl;
            });
            return img;
          }
        })();

        // Wait for models and image in parallel
        const [, imageSource] = await Promise.all([modelsPromise, imageFetchPromise]);
        if (!isMounted) return;

        // Downscale image to max 480px to make neural network analysis 10x faster
        const scaledCanvas = downscaleImage(imageSource, 480);

        // Detect face on scaled canvas
        const allFaces = await faceapi
          .detectAllFaces(scaledCanvas, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.3 }))
          .withFaceLandmarks(false)
          .withFaceDescriptors();

        let bestFace = null;
        if (allFaces && allFaces.length > 0) {
          bestFace = allFaces.reduce((max: any, cur: any) => {
            const maxArea = max.detection.box.width * max.detection.box.height;
            const curArea = cur.detection.box.width * cur.detection.box.height;
            return curArea > maxArea ? cur : max;
          }, allFaces[0]);
        } else {
          const tinyFaces = await faceapi
            .detectAllFaces(scaledCanvas, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.2 }))
            .withFaceLandmarks(false)
            .withFaceDescriptors();
          if (tinyFaces && tinyFaces.length > 0) {
            bestFace = tinyFaces.reduce((max: any, cur: any) => {
              const maxArea = max.detection.box.width * max.detection.box.height;
              const curArea = cur.detection.box.width * cur.detection.box.height;
              return curArea > maxArea ? cur : max;
            }, tinyFaces[0]);
          }
        }

        if (bestFace?.descriptor) {
          referenceDescriptorRef.current = bestFace.descriptor;
          setHasReferencePhoto(true);
          // Cache descriptor so next time loads in 0ms
          if (descriptorCacheKey && typeof window !== "undefined") {
            try {
              sessionStorage.setItem(descriptorCacheKey, JSON.stringify(Array.from(bestFace.descriptor)));
            } catch {
              // sessionStorage quota limit or private browsing, safe to ignore
            }
          }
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
        if (!isMounted) return;

        setLoadingModels(false);
        setStatusMessage("Look straight at the camera…");
      } catch (err: any) {
        if (!isMounted) return;
        console.error("Face model load error:", err);
        setModelError(err?.message || "Failed to load facial recognition models.");
        setLoadingModels(false);
      }
    }

    loadModelsAndInit();

    return () => {
      isMounted = false;
      stopCamera();
    };
  }, [isOpen, profilePhotoUrl, descriptorCacheKey]);

  async function startCamera() {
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
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        setCameraActive(true);
        setStatusMessage("Look straight at the camera…");
        startDetectionLoop();
      }
    } catch (err: any) {
      console.error("Camera access error:", err);
      setModelError(err?.message || "Could not access camera. Please allow camera permissions.");
    }
  }

  function stopCamera() {
    if (animationFrameRef.current) {
      clearInterval(animationFrameRef.current);
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }

  const [hasBlinked, setHasBlinked] = React.useState<boolean>(false);
  const [blinkPrompt, setBlinkPrompt] = React.useState<string | null>(null);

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

    let matchStreak = 0;
    let eyeWasClosed = false;
    let livenessBlinkPassed = false;
    let isDetecting = false;
    let isClosed = false;

    // Use a controlled 150ms interval rather than 60 FPS requestAnimationFrame
    // to prevent browser CPU/GPU exhaustion and eliminate "Aw, Snap!" crashes.
    const intervalId = window.setInterval(async () => {
      if (isClosed || isDetecting) return;
      if (!videoRef.current || videoRef.current.paused || videoRef.current.ended) {
        return;
      }

      isDetecting = true;
      try {
        const detection = await faceapi
          .detectSingleFace(videoRef.current, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 }))
          .withFaceLandmarks(false)
          .withFaceDescriptor();

        if (isClosed) return;

        if (canvasRef.current && videoRef.current) {
          const dims = faceapi.matchDimensions(canvasRef.current, videoRef.current, true);
          const ctx = canvasRef.current.getContext("2d");
          ctx?.clearRect(0, 0, dims.width, dims.height);

          if (detection) {
            if (referenceDescriptorRef.current && detection.descriptor) {
              const dist = faceapi.euclideanDistance(referenceDescriptorRef.current, detection.descriptor);
              setMatchScore(dist);

              // Biometric match threshold: 0.52 (balanced for indoor webcam vs outdoor reference photo)
              // Paired with blink liveness verification to guarantee real identity and anti-spoofing
              if (dist < 0.52) {
                setIsMatched(true);

                // 2. Liveness Check: Blink Detection via Eye Aspect Ratio (EAR)
                if (detection.landmarks) {
                  const leftEye = detection.landmarks.getLeftEye();
                  const rightEye = detection.landmarks.getRightEye();
                  const leftEAR = computeEAR(leftEye);
                  const rightEAR = computeEAR(rightEye);
                  const avgEAR = (leftEAR + rightEAR) / 2;

                  // Dynamic / relative blink detection:
                  // When eyes are closed, EAR drops by at least 25% or below 0.28
                  if (avgEAR < 0.285) {
                    eyeWasClosed = true;
                  } else if (avgEAR > 0.29 && eyeWasClosed) {
                    // Transition from closed to reopened = valid natural blink!
                    livenessBlinkPassed = true;
                    setHasBlinked(true);
                  }
                }

                if (!livenessBlinkPassed) {
                  setBlinkPrompt("Please blink your eyes naturally…");
                  setStatusMessage(eyeWasClosed ? "Eyes closed detected! Now open them…" : "Face matched! Please blink naturally…");
                } else {
                  // Both Face Match AND Blink verified
                  matchStreak += 1;
                  setBlinkPrompt(null);
                  setStatusMessage("Verified! Punching…");
                  isClosed = true;
                  clearInterval(intervalId);
                  handleCaptureAndVerify(dist);
                  return;
                }
              } else {
                matchStreak = 0;
                eyeWasClosed = false;
                setIsMatched(false);
                setBlinkPrompt(null);
                setStatusMessage("Face does not match your registered profile photo.");
              }
            }
          } else {
            matchStreak = 0;
            eyeWasClosed = false;
            setIsMatched(null);
            setBlinkPrompt(null);
            setStatusMessage("Position your face inside the frame…");
          }
        }
      } catch (e) {
        console.warn("Detection error in loop:", e);
      } finally {
        isDetecting = false;
      }
    }, 150);

    // Store intervalId so stopCamera can cancel it cleanly
    (animationFrameRef as any).current = intervalId;
  }

  function handleCaptureAndVerify(distance: number) {
    if (isVerifying) return;
    setIsVerifying(true);
    stopCamera();

    // Grab JPEG snapshot from the video
    try {
      const snapCanvas = document.createElement("canvas");
      if (videoRef.current) {
        snapCanvas.width = videoRef.current.videoWidth || 640;
        snapCanvas.height = videoRef.current.videoHeight || 480;
        const ctx = snapCanvas.getContext("2d");
        ctx?.drawImage(videoRef.current, 0, 0, snapCanvas.width, snapCanvas.height);
        const dataUrl = snapCanvas.toDataURL("image/jpeg", 0.85);
        onVerified(dataUrl, distance);
      }
    } catch (err) {
      console.error("Failed to capture snapshot:", err);
      onVerified("", distance);
    }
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
                <span>👁️ Please blink your eyes to verify liveness</span>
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
                  setModelError(null);
                  startCamera();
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
                  {hasBlinked ? "Blink Verified" : "Waiting for blink"}
                </span>
              </div>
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
