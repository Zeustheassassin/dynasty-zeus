"use client";
// One "Updated X ago · Refresh" spot, top right, on every screen (site revamp R2; R0 rules
// board). The screen on show says what a refresh re-reads and when its data was last read; the
// top bar shows that and the one Refresh button. The screens' own Refresh buttons are gone.
//
// The shell registers the base refresh (every league's rosters and Sleeper's player map); a
// screen that reads something else registers its own while it is open, and the newest
// registration wins until it closes.
//
//   useRefreshSpot({ id: "gameday", label: "Re-read every matchup", updatedAt, busy, onRefresh });
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

export interface RefreshSpot {
  /** Unique per registering screen. */
  id: string;
  /** What a refresh re-reads (shown on hover, read by screen readers). */
  label: string;
  /** When the screen's data was last read (ms), or null if unknown. */
  updatedAt: number | null;
  busy: boolean;
  onRefresh: () => void;
  /** Can't refresh now (e.g. a cooldown); say why in disabledNote. */
  disabled?: boolean;
  disabledNote?: string;
}

interface Registry {
  register: (spot: RefreshSpot) => void;
  unregister: (id: string) => void;
}

const RegistryCtx = createContext<Registry | null>(null);
const CurrentCtx = createContext<RefreshSpot | null>(null);

export function RefreshSpotProvider({ children }: { children: ReactNode }) {
  // Registration order: the last one is on show.
  const [spots, setSpots] = useState<RefreshSpot[]>([]);
  const registry = useMemo<Registry>(() => ({
    register: (spot) =>
      setSpots((prev) => {
        const i = prev.findIndex((s) => s.id === spot.id);
        if (i === -1) return [...prev, spot];
        const next = prev.slice();
        next[i] = spot;
        return next;
      }),
    unregister: (id) => setSpots((prev) => prev.filter((s) => s.id !== id)),
  }), []);
  const current = spots.length ? spots[spots.length - 1] : null;
  return (
    <RegistryCtx.Provider value={registry}>
      <CurrentCtx.Provider value={current}>{children}</CurrentCtx.Provider>
    </RegistryCtx.Provider>
  );
}

/** Put this screen's refresh in the top bar while it is open. Pass null to show nothing of its own. */
export function useRefreshSpot(spot: RefreshSpot | null): void {
  const registry = useContext(RegistryCtx);
  // The latest onRefresh without re-registering on every render.
  const onRefreshRef = useRef(spot?.onRefresh);
  useEffect(() => { onRefreshRef.current = spot?.onRefresh; });
  const id = spot?.id ?? null;
  const { label, updatedAt, busy, disabled, disabledNote } = spot ?? { label: "", updatedAt: null, busy: false, disabled: false, disabledNote: undefined };
  useEffect(() => {
    if (!registry || id == null) return;
    registry.register({ id, label, updatedAt, busy, disabled, disabledNote, onRefresh: () => onRefreshRef.current?.() });
  }, [registry, id, label, updatedAt, busy, disabled, disabledNote]);
  useEffect(() => {
    if (!registry || id == null) return;
    return () => registry.unregister(id);
  }, [registry, id]);
}

/** The refresh on show (the top bar reads it). */
export function useCurrentRefreshSpot(): RefreshSpot | null {
  return useContext(CurrentCtx);
}

/** "just now", "2 min ago", "3 hr ago", "2 days ago". */
export function agoText(updatedAt: number, now: number): string {
  const s = Math.max(0, Math.round((now - updatedAt) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}
