"use client";

import * as React from "react";
import { saveColumnOrder } from "@/app/(app)/table-prefs-actions";
import { localOrderKey, sameOrder } from "@/lib/table-prefs/core";

/**
 * App-wide store for "which order has THIS user put each table's columns in".
 *
 * Mounted once by the app layout with the employee id + every arrangement that
 * user has saved, so any table anywhere renders in their own order on the FIRST
 * paint — no per-table fetch and no prop-threading through ~100 components.
 *
 * It is a real EXTERNAL STORE (a ref + per-key listeners), not React state, for
 * two reasons: dragging one table must not re-render every other table in the
 * app, and `useSyncExternalStore` then gives each table a server snapshot and a
 * client snapshot for free — which is exactly how the localStorage fallback
 * below avoids a hydration mismatch.
 *
 * WRITES are optimistic and go three places, in this order:
 *   1. this store  → every table sharing the key updates instantly,
 *   2. localStorage → the arrangement survives a reload even if the server
 *      write is still in flight or the user is offline,
 *   3. the server  → so it follows them to another browser or device.
 * A failed server write is deliberately silent: the layout is already applied
 * and cached locally, and snapping a user's columns back mid-drag would be a
 * far worse outcome than a preference that syncs late.
 */

type Ctx = {
  employeeId: string;
  /**
   * CLIENT snapshot — the saved order, falling back to this device's local
   * mirror when the server had nothing for that table (a failed read, or a row
   * that has not reached this device yet). Memoised, so repeated calls return
   * the same array reference and `useSyncExternalStore` stays stable.
   */
  getClient: (tableKey: string) => string[] | undefined;
  /** SERVER snapshot — the saved order only. Never touches localStorage. */
  getServer: (tableKey: string) => string[] | undefined;
  /** Persist a new order for a table (optimistic; see above). */
  set: (tableKey: string, order: string[]) => void;
  /** Subscribe to changes for one table. Returns an unsubscribe fn. */
  subscribe: (tableKey: string, fn: () => void) => () => void;
};

const ColumnPrefsContext = React.createContext<Ctx | null>(null);

export function ColumnPrefsProvider({
  employeeId,
  initial,
  children,
}: {
  employeeId: string;
  initial: Record<string, string[]>;
  children: React.ReactNode;
}) {
  // Refs, not state: a drag must re-render only the table whose key changed.
  const store = React.useRef<Record<string, string[]>>(initial);
  const listeners = React.useRef(new Map<string, Set<() => void>>());
  // Read-through cache of this device's mirror. Holds `undefined` for keys with
  // no local entry too, so a miss is looked up once rather than on every render.
  const localCache = React.useRef(new Map<string, string[] | undefined>());

  const notify = React.useCallback((tableKey: string) => {
    for (const fn of listeners.current.get(tableKey) ?? []) fn();
  }, []);

  // Re-seed if the server sends a different user or a fresher map (e.g. after a
  // full navigation). Without this, switching accounts in one tab would leave
  // the previous person's arrangements in memory.
  React.useEffect(() => {
    store.current = initial;
    localCache.current.clear();
    for (const set of listeners.current.values()) for (const fn of set) fn();
  }, [initial, employeeId]);

  const subscribe = React.useCallback((tableKey: string, fn: () => void) => {
    let set = listeners.current.get(tableKey);
    if (!set) {
      set = new Set();
      listeners.current.set(tableKey, set);
    }
    set.add(fn);
    return () => {
      set.delete(fn);
    };
  }, []);

  const getServer = React.useCallback(
    (tableKey: string) => store.current[tableKey],
    [],
  );

  const getClient = React.useCallback(
    (tableKey: string): string[] | undefined => {
      const fromServer = store.current[tableKey];
      if (fromServer) return fromServer;
      const cache = localCache.current;
      if (cache.has(tableKey)) return cache.get(tableKey);
      let parsed: string[] | undefined;
      try {
        const raw = localStorage.getItem(localOrderKey(employeeId, tableKey));
        const val: unknown = raw ? JSON.parse(raw) : null;
        if (Array.isArray(val)) {
          parsed = val.filter((v): v is string => typeof v === "string");
        }
      } catch {
        /* private mode / malformed entry — defaults are fine */
      }
      cache.set(tableKey, parsed);
      return parsed;
    },
    [employeeId],
  );

  const set = React.useCallback(
    (tableKey: string, order: string[]) => {
      const prev = store.current[tableKey];
      if (prev && sameOrder(prev, order)) return; // no-op drag — don't write
      store.current = { ...store.current, [tableKey]: order };
      localCache.current.delete(tableKey); // the server map now wins for this key
      notify(tableKey);

      try {
        localStorage.setItem(
          localOrderKey(employeeId, tableKey),
          JSON.stringify(order),
        );
      } catch {
        /* private mode / quota — the server write below is the real store */
      }
      void saveColumnOrder(tableKey, order).catch(() => {
        /* stays applied locally; see the note at the top of this file */
      });
    },
    [employeeId, notify],
  );

  const value = React.useMemo<Ctx>(
    () => ({ employeeId, getClient, getServer, set, subscribe }),
    [employeeId, getClient, getServer, set, subscribe],
  );

  return (
    <ColumnPrefsContext.Provider value={value}>
      {children}
    </ColumnPrefsContext.Provider>
  );
}

/**
 * The store, or null when a table renders outside the provider (a standalone
 * dialog, a print route, a test). Callers fall back to the default order and
 * simply don't offer dragging — a table must still render without the provider.
 */
export function useColumnPrefs(): Ctx | null {
  return React.useContext(ColumnPrefsContext);
}
