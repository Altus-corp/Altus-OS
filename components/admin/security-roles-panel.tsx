"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Search, ShieldCheck, UserPlus, X, MapPin, Trash2 } from "lucide-react";
import { fireToast } from "@/lib/toast";

import {
  SECURITY_ROLE_CATEGORIES,
  SECURITY_ROLE_LIST,
  type SecurityRole,
} from "@/lib/auth/security-roles-catalog";
import {
  setSecurityRole,
  saveAllowedLocationAction,
  removeAllowedLocationAction,
} from "@/app/(admin)/admin/security-roles/actions";

type Person = { id: string; name: string; email: string };
type Assignment = { employeeId: string; role: SecurityRole; grantedAt: string | null };
type AllowedLocation = {
  id: string;
  employeeId: string;
  label: string;
  lat: number;
  lng: number;
  radiusM: number;
};

export function SecurityRolesPanel({
  people,
  assignments: initial,
  initialLocations = [],
}: {
  people: Person[];
  assignments: Assignment[];
  initialLocations?: AllowedLocation[];
}) {
  const [role, setRole] = React.useState<SecurityRole>(SECURITY_ROLE_LIST[0]!.key);
  const [assignments, setAssignments] = React.useState(initial);
  const router = useRouter();
  // The server list is the source of truth; every change calls router.refresh() to reload it.
  const locations = initialLocations;
  const [query, setQuery] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  // Edit secondary geofence modal / form state

  const [editingPerson, setEditingPerson] = React.useState<Person | null>(null);
  const [locLabel, setLocLabel] = React.useState("Home");
  const [locCoords, setLocCoords] = React.useState("");
  const [locRadius, setLocRadius] = React.useState(100);

  const selected = SECURITY_ROLE_LIST.find((item) => item.key === role)!;
  const holderIds = new Set(assignments.filter((item) => item.role === role).map((item) => item.employeeId));
  const visible = people.filter((person) =>
    `${person.name} ${person.email}`.toLowerCase().includes(query.toLowerCase()),
  );

  // Any number of extra locations per person, grouped by employee.
  const locsByEmp = React.useMemo(() => {
    const map = new Map<string, AllowedLocation[]>();
    for (const loc of locations) {
      map.set(loc.employeeId, [...(map.get(loc.employeeId) ?? []), loc]);
    }
    return map;
  }, [locations]);

  async function toggle(person: Person) {
    if (busy) return;
    const grant = !holderIds.has(person.id);
    setBusy(person.id);
    try {
      const result = await setSecurityRole({ employeeId: person.id, role, grant });
      if (!result.ok) return fireToast({ message: result.error, type: "error" });
      setAssignments((current) =>
        grant
          ? [...current, { employeeId: person.id, role, grantedAt: new Date().toISOString() }]
          : current.filter((item) => !(item.employeeId === person.id && item.role === role)),
      );
      fireToast({
        message: grant
          ? `${person.name} now has ${selected.label}.`
          : `${selected.label} removed from ${person.name}.`,
        type: "success",
      });
    } finally {
      setBusy(null);
    }
  }

  function openLocationModal(person: Person) {
    setEditingPerson(person);
    setLocLabel("Allowed Location");
    setLocCoords("");
    setLocRadius(100);
  }

  async function handleSaveLocation(e: React.FormEvent) {
    e.preventDefault();
    if (!editingPerson || busy) return;
    setBusy("location-modal");
    try {
      const result = await saveAllowedLocationAction({
        employeeId: editingPerson.id,
        label: locLabel,
        coordsOrUrl: locCoords,
        radiusM: locRadius,
      });
      if (!result.ok) return fireToast({ message: result.error, type: "error" });
      fireToast({
        message: `Added allowed location for ${editingPerson.name}.`,
        type: "success",
      });
      // Reload the server data so the new row has its real id (needed to remove it later).
      router.refresh();
      setLocCoords("");
    } finally {
      setBusy(null);
    }
  }

  async function handleRemoveLocation(person: Person, loc: AllowedLocation) {
    if (busy) return;
    setBusy(`remove-loc-${loc.id}`);
    try {
      const result = await removeAllowedLocationAction({ employeeId: person.id, locationId: loc.id });
      if (!result.ok) return fireToast({ message: result.error, type: "error" });
      router.refresh();
      fireToast({
        message: `Removed allowed location "${loc.label}" for ${person.name}.`,
        type: "success",
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="rounded-2xl border border-hairline bg-white p-3">
        <p className="px-2 pb-2 text-[10px] font-black uppercase tracking-[0.12em] text-ink-muted">
          Roles by module
        </p>
        <div className="max-h-[620px] space-y-4 overflow-y-auto pr-1">
          {SECURITY_ROLE_CATEGORIES.map((category) => {
            const roles = SECURITY_ROLE_LIST.filter((item) => item.category === category);
            return (
              <div key={category}>
                <div className="sticky top-0 z-10 flex items-center justify-between bg-white px-2 py-1.5">
                  <p className="text-[10px] font-black uppercase tracking-[0.12em] text-ink-muted">
                    {category}
                  </p>
                  <span className="rounded-full bg-surface-soft px-2 py-0.5 text-[9px] font-bold text-ink-muted">
                    {roles.length}
                  </span>
                </div>
                <div className="space-y-1">
                  {roles.map((item) => (
                    <button
                      key={item.key}
                      onClick={() => setRole(item.key)}
                      className={`w-full rounded-xl px-3 py-2.5 text-left transition ${
                        role === item.key
                          ? "bg-[#fff0ef] text-[#a80400]"
                          : "text-ink-strong hover:bg-surface-soft"
                      }`}
                    >
                      <span className="block text-[12px] font-bold">{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </aside>

      <section className="rounded-2xl border border-hairline bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck size={20} className="text-[#e10600]" />
              <h2 className="text-[18px] font-black text-ink-strong">{selected.label}</h2>
            </div>
            <p className="mt-1 max-w-2xl text-[12px] text-ink-muted">{selected.blurb}</p>
            <p
              className={`mt-2 text-[11px] font-semibold ${
                selected.enforced ? "text-emerald-700" : "text-amber-700"
              }`}
            >
              {selected.enforced
                ? "Active: this role is enforced now."
                : "Stored and audited: runtime guard migration is pending."}
            </p>
          </div>
          <span className="rounded-full bg-surface-soft px-3 py-1 text-[11px] font-bold text-ink-muted">
            {holderIds.size} holder{holderIds.size === 1 ? "" : "s"}
          </span>
        </div>

        <label className="mt-5 flex items-center gap-2 rounded-xl border border-hairline bg-surface-soft px-3 py-2">
          <Search size={15} className="text-ink-muted" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search active employees"
            className="w-full bg-transparent text-[13px] outline-none"
          />
        </label>

        <div className="mt-3 divide-y divide-hairline rounded-xl border border-hairline">
          {visible.map((person) => {
            const assigned = holderIds.has(person.id);
            const personLocs = locsByEmp.get(person.id) ?? [];
            return (
              <div
                key={person.id}
                className="flex flex-wrap items-center justify-between gap-3 px-3 py-3"
              >
                <div>
                  <p className="text-[13px] font-bold text-ink-strong">{person.name}</p>
                  <p className="text-[11px] text-ink-muted">{person.email}</p>
                  {personLocs.map((item) => (
                    <div key={item.id} className="mt-1 flex items-center gap-1.5 text-[11px] text-emerald-700">
                      <MapPin size={12} />
                      <span className="font-semibold">{item.label}:</span>
                      <span>
                        {item.lat.toFixed(4)}, {item.lng.toFixed(4)} (±{item.radiusM}m)
                      </span>
                    </div>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  {/* Extra punch locations: open the modal to add or remove (no count limit) */}
                  {personLocs.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => openLocationModal(person)}
                      className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-surface-soft px-2.5 py-1.5 text-[11px] font-semibold text-ink-strong hover:bg-surface-raised"
                      title="Manage allowed locations"
                    >
                      <MapPin size={13} />
                      Locations ({personLocs.length})
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openLocationModal(person)}
                      className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-surface-soft px-2.5 py-1.5 text-[11px] font-semibold text-ink-muted hover:bg-surface-raised hover:text-ink-strong"
                    >
                      <MapPin size={13} />
                      + Allow Location
                    </button>
                  )}

                  <button
                    disabled={busy !== null}
                    onClick={() => toggle(person)}
                    className={`inline-flex min-w-[94px] items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[11px] font-black disabled:opacity-50 ${
                      assigned ? "bg-[#fff0ef] text-[#b42318]" : "bg-[#e10600] text-white"
                    }`}
                  >
                    {assigned ? (
                      <>
                        <X size={14} />
                        Remove
                      </>
                    ) : (
                      <>
                        <UserPlus size={14} />
                        Grant
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {visible.length === 0 && (
          <p className="py-10 text-center text-sm text-ink-muted">
            No active employee matches that search.
          </p>
        )}
      </section>

      {/* Modal for setting Secondary Geofence Location (rendered via Portal to avoid stacking/clipping) */}
      {mounted && editingPerson && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-hairline pb-3">
              <div>
                <h3 className="text-base font-bold text-ink-strong">
                  Allowed Punch Locations
                </h3>
                <p className="text-xs text-ink-muted">{editingPerson.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingPerson(null)}
                className="rounded-lg p-1 text-ink-muted hover:bg-surface-soft hover:text-ink-strong"
              >
                <X size={18} />
              </button>
            </div>

            <div className="mt-4 space-y-2">
              <p className="text-xs font-bold text-ink-strong">
                Current locations ({(locsByEmp.get(editingPerson.id) ?? []).length})
              </p>
              {(locsByEmp.get(editingPerson.id) ?? []).length === 0 && (
                <p className="text-[11px] text-ink-muted">No extra locations yet. The office is always allowed.</p>
              )}
              {(locsByEmp.get(editingPerson.id) ?? []).map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-2 rounded-xl border border-hairline px-3 py-2">
                  <div className="text-[11px] text-ink-strong">
                    <span className="font-semibold">{item.label}</span>
                    <span className="text-ink-muted"> · {item.lat.toFixed(4)}, {item.lng.toFixed(4)} · ±{item.radiusM}m</span>
                  </div>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => handleRemoveLocation(editingPerson, item)}
                    className="rounded-lg border border-hairline p-1.5 text-ink-muted hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                    title="Remove this location"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>

            <p className="mt-4 text-xs font-bold text-ink-strong">Add a location</p>
            <form onSubmit={handleSaveLocation} className="mt-2 space-y-4">
              <div>
                <label className="block text-xs font-bold text-ink-strong">Location Label</label>
                <input
                  type="text"
                  value={locLabel}
                  onChange={(e) => setLocLabel(e.target.value)}
                  placeholder="e.g. Home, Field Office"
                  className="mt-1 w-full rounded-xl border border-hairline px-3 py-2 text-sm outline-none focus:border-red-500"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-ink-strong">
                  Coordinates or Google Maps Link
                </label>
                <input
                  type="text"
                  value={locCoords}
                  onChange={(e) => setLocCoords(e.target.value)}
                  placeholder="e.g. 19.1234, 72.8765 or paste Maps URL"
                  className="mt-1 w-full rounded-xl border border-hairline px-3 py-2 text-sm outline-none focus:border-red-500"
                  required
                />
                <p className="mt-1 text-[11px] text-ink-muted">
                  Paste the full Google Maps URL or enter latitude, longitude.
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-ink-strong">Radius (metres)</label>
                <input
                  type="number"
                  min="10"
                  max="50000"
                  value={locRadius}
                  onChange={(e) => setLocRadius(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-hairline px-3 py-2 text-sm outline-none focus:border-red-500"
                  required
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingPerson(null)}
                  className="rounded-xl border border-hairline px-4 py-2 text-xs font-bold text-ink-muted hover:bg-surface-soft"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy !== null}
                  className="rounded-xl bg-[#e10600] px-4 py-2 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {busy ? "Saving..." : "Save Location"}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

