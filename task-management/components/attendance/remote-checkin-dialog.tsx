"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  Home, Building2, MapPinned, MoreHorizontal, LocateFixed, Loader2,
  Camera, Check, LogIn, LogOut, CalendarDays, MapPin, MessageSquareText,
  ShieldCheck, Info, ArrowRight, type LucideIcon,
} from "lucide-react";
import { fireToast } from "@/lib/toast";
import { punchRemote } from "@/app/(app)/attendance/actions";
import {
  DialogFooter,
  DialogHead,
  Field,
  FieldRow,
  FIELD_RING,
  GHOST_BTN,
  GHOST_BTN_RING,
  Notice,
  PRIMARY_BTN,
  PRIMARY_BTN_STYLE,
  SectionHeading,
  Segmented,
  StaticValue,
  TEXTAREA_CLASS,
} from "./request-ui";

/**
 * REMOTE WORK — compact redesign (spec §17/§19/§20).
 *
 * ── WHAT CHANGED, AND WHAT DID NOT ─────────────────────────────────────────
 * Only the presentation. The submitted payload is byte-for-byte what it was:
 * `kind`, `workMode`, `reason`, `lat`/`lng`/`accuracyM` and `photo`, posted to
 * the same `punchRemote` server action, which still enforces the geofence-free
 * remote path, the week-loss acknowledgement gate and the one-punch-per-kind
 * rule. Nothing here decides anything.
 *
 * The old card was a 500px column of full-width blocks under a tall gradient
 * banner. This is the same six inputs in paired rows under a one-line header,
 * in roughly half the vertical space, using the shared field atoms so it reads
 * as the same application as Leave.
 *
 * ── HONEST LABELS ──────────────────────────────────────────────────────────
 * This surface RECORDS a remote day; it does not request one. There is no
 * scheduled date, no time range, no repeat and no approval step in this build,
 * so the header says what it does rather than promising a review that will
 * never come. The date row states the day being logged instead of asking for
 * one, because the action always stamps today.
 */

const MODES: { key: string; label: string; Icon: LucideIcon; hint: string }[] = [
  { key: "wfh", label: "Work from Home", Icon: Home, hint: "e.g. Home broadband is up; joining every call as usual" },
  { key: "client_site", label: "Client Site", Icon: Building2, hint: "e.g. At Sharma & Co for the audit walkthrough till 4 PM" },
  { key: "field", label: "On Field", Icon: MapPinned, hint: "e.g. Bank visit for the RTGS mandate, back by 3 PM" },
  { key: "other", label: "Other", Icon: MoreHorizontal, hint: "e.g. Working from the Andheri co-working space today" },
];

/** "30 Aug 2026" for the header's date line — no timezone drift. */
function todayLabel(): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(new Date());
}

export function RemoteCheckInDialog({
  hasCheckedIn,
  hasCheckedOut,
  onClose,
}: {
  hasCheckedIn: boolean;
  hasCheckedOut: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [mounted, setMounted] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [kind, setKind] = React.useState<"in" | "out">(hasCheckedIn && !hasCheckedOut ? "out" : "in");
  const [mode, setMode] = React.useState("wfh");
  const [reason, setReason] = React.useState("");
  const [photo, setPhoto] = React.useState<File | null>(null);
  const [photoUrl, setPhotoUrl] = React.useState<string | null>(null);
  const [loc, setLoc] = React.useState<{ lat: number; lng: number; acc: number } | null>(null);
  const [locBusy, setLocBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => setMounted(true), []);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);
  React.useEffect(() => () => { if (photoUrl) URL.revokeObjectURL(photoUrl); }, [photoUrl]);

  function getLocation() {
    if (!navigator.geolocation) {
      fireToast({ message: "Location not supported on this device.", type: "error" });
      return;
    }
    setLocBusy(true);
    navigator.geolocation.getCurrentPosition(
      (p) => { setLoc({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }); setLocBusy(false); },
      () => { setLocBusy(false); fireToast({ message: "Couldn't get location — allow access and retry.", type: "error" }); },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 10000 },
    );
  }

  function pickPhoto(f: File | null) {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    setPhoto(f);
    setPhotoUrl(f ? URL.createObjectURL(f) : null);
  }

  async function submit() {
    if (busy) return;
    setError(null);
    // The same three requirements the server enforces, checked here first so
    // the answer arrives before the upload rather than after it.
    if (!loc) return setError("Capture your location first — tap Get location.");
    if (!reason.trim()) return setError("Add a short note so the record explains itself.");
    if (!photo) return setError("Attach a photo as evidence.");

    setBusy(true);
    const fd = new FormData();
    fd.set("kind", kind);
    fd.set("workMode", mode);
    fd.set("reason", reason.trim());
    fd.set("lat", String(loc.lat));
    fd.set("lng", String(loc.lng));
    fd.set("accuracyM", String(loc.acc));
    fd.set("photo", photo);
    const res = await punchRemote(fd);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    fireToast({ message: `Remote ${kind === "in" ? "check-in" : "check-out"} logged`, type: "success" });
    router.refresh();
    onClose();
  }

  if (!mounted) return null;
  const canOut = hasCheckedIn && !hasCheckedOut;
  const activeMode = MODES.find((m) => m.key === mode) ?? MODES[0]!;

  return createPortal(
    <div
      className="fixed inset-0 z-[190] flex items-center justify-center p-4"
      style={{ background: "rgba(15,23,42,0.5)", backdropFilter: "blur(3px)" }}
      onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}
      role="dialog"
      aria-modal="true"
      aria-label="Remote Work"
    >
      <div
        className="wg-rise flex max-h-[92vh] w-full max-w-[540px] flex-col overflow-hidden rounded-[16px] bg-surface-card"
        style={{ boxShadow: "0 28px 70px -34px rgba(15,23,42,0.55), inset 0 0 0 1px var(--color-hairline)" }}
      >
        <DialogHead
          icon={Home}
          title="Remote Work"
          subtitle="Log a WFH, Client Site or On Field day — location and a photo are recorded as evidence."
          onClose={() => !busy && onClose()}
        />

        <div className="flex flex-col gap-3 overflow-y-auto px-4 pb-3">
          <section>
            <SectionHeading icon={CalendarDays} label="The day" />
            <FieldRow>
              <Field label="Date">
                {/* Stated, not asked: the action always stamps today. */}
                <StaticValue icon={CalendarDays}>Today · {todayLabel()}</StaticValue>
              </Field>
              <Field label="Punch">
                <div className="flex h-[34px] items-center">
                  <Segmented
                    ariaLabel="Check in or check out"
                    value={kind}
                    onChange={setKind}
                    options={[
                      { value: "in", label: "Check In", icon: LogIn, disabled: hasCheckedIn },
                      { value: "out", label: "Check Out", icon: LogOut, disabled: !canOut },
                    ]}
                  />
                </div>
              </Field>
            </FieldRow>

            <div className="mt-2.5">
              <Field label="Remote work type" required>
                <div className="grid grid-cols-4 gap-1.5 max-[480px]:grid-cols-2">
                  {MODES.map((m) => {
                    const on = mode === m.key;
                    return (
                      <button
                        key={m.key}
                        type="button"
                        onClick={() => setMode(m.key)}
                        aria-pressed={on}
                        className="inline-flex h-[34px] items-center justify-center gap-1.5 rounded-[9px] px-2 text-[12px] font-bold transition"
                        style={
                          on
                            ? {
                                background: "color-mix(in srgb, var(--color-altus-red) 10%, transparent)",
                                color: "var(--color-altus-red-deep, #A80400)",
                                boxShadow: "inset 0 0 0 1.5px var(--color-altus-red)",
                              }
                            : {
                                background: "var(--color-surface-card)",
                                color: "var(--color-ink-muted)",
                                boxShadow: "inset 0 0 0 1px var(--color-hairline)",
                              }
                        }
                      >
                        <m.Icon size={13} strokeWidth={2.4} className="shrink-0" />
                        <span className="truncate">{m.label}</span>
                      </button>
                    );
                  })}
                </div>
              </Field>
            </div>
          </section>

          <section>
            <SectionHeading icon={ShieldCheck} label="Evidence" />
            <FieldRow>
              <Field label="Location" required>
                {loc ? (
                  <div
                    className="flex h-[34px] items-center gap-1.5 rounded-[9px] px-2.5 text-[12.5px] font-semibold text-ink-strong"
                    style={{ background: "var(--color-surface-soft)", boxShadow: "inset 0 0 0 1px var(--color-hairline)" }}
                  >
                    <Check size={13} strokeWidth={2.8} className="shrink-0" style={{ color: "#15803d" }} />
                    <span className="truncate tabular-nums">
                      {loc.lat.toFixed(4)}, {loc.lng.toFixed(4)}
                    </span>
                    <span className="ml-auto shrink-0 text-[10.5px] font-medium text-ink-subtle">
                      ±{Math.round(loc.acc)}m
                    </span>
                    <button
                      type="button"
                      onClick={getLocation}
                      className="shrink-0 text-[11px] font-bold text-[color:var(--color-altus-red-deep,#A80400)]"
                    >
                      Redo
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={getLocation}
                    disabled={locBusy}
                    className="inline-flex h-[34px] w-full items-center justify-center gap-1.5 rounded-[9px] text-[12.5px] font-bold transition disabled:opacity-60"
                    style={{
                      background: "var(--color-surface-card)",
                      color: "var(--color-altus-red-deep, #A80400)",
                      boxShadow: "inset 0 0 0 1.5px color-mix(in srgb, var(--color-altus-red) 45%, transparent)",
                    }}
                  >
                    {locBusy ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <LocateFixed size={13} strokeWidth={2.5} />
                    )}
                    {locBusy ? "Locating…" : "Get location"}
                  </button>
                )}
              </Field>

              <Field label="Photo" required>
                <label
                  className="relative flex h-[34px] cursor-pointer items-center gap-2 rounded-[9px] px-2 text-[12.5px] font-semibold"
                  style={{ background: "var(--color-surface-card)", ...FIELD_RING }}
                >
                  {photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={photoUrl} alt="" className="size-[22px] shrink-0 rounded-[5px] object-cover" />
                  ) : (
                    <Camera size={14} strokeWidth={2.3} className="shrink-0 text-ink-subtle" />
                  )}
                  <span className={`min-w-0 flex-1 truncate ${photo ? "text-ink-strong" : "font-normal text-ink-subtle"}`}>
                    {photo ? photo.name : "Take or choose a photo"}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={(e) => pickPhoto(e.target.files?.[0] ?? null)}
                    className="absolute inset-0 cursor-pointer opacity-0"
                    aria-label="Photo evidence"
                  />
                </label>
              </Field>
            </FieldRow>
          </section>

          <section>
            <SectionHeading icon={MessageSquareText} label="Context" />
            <Field label="Notes" htmlFor="remote-note" required>
              <textarea
                id="remote-note"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={500}
                rows={2}
                /* §19 — a real example, matched to the mode that is selected,
                   so the guidance changes with the answer it is guiding. */
                placeholder={activeMode.hint}
                className={TEXTAREA_CLASS}
                style={FIELD_RING}
              />
            </Field>
          </section>

          {error && (
            <Notice icon={Info} tone="error">
              {error}
            </Notice>
          )}
        </div>

        <DialogFooter
          note={
            <span className="inline-flex items-center gap-1">
              <MapPin size={11} strokeWidth={2.4} />
              Recorded against today with your location and photo.
            </span>
          }
        >
          <button
            type="button"
            onClick={() => !busy && onClose()}
            className={GHOST_BTN}
            style={GHOST_BTN_RING}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={busy}
            className={PRIMARY_BTN}
            style={PRIMARY_BTN_STYLE}
          >
            {busy ? <Loader2 size={13} className="animate-spin" /> : <ArrowRight size={13} strokeWidth={2.6} />}
            {busy ? "Logging…" : `Log ${kind === "in" ? "check-in" : "check-out"}`}
          </button>
        </DialogFooter>
      </div>
    </div>,
    document.body,
  );
}
