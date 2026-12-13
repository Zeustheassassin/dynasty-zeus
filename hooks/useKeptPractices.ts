"use client";
// ============================================================
// useKeptPractices — every league's practice draft kept on this device, as
// the app's draft watch reads a draft (practice draft plan P4, 2026-12-12).
// ============================================================
// The Startup Board (hooks/usePracticeStartup.ts) and the Live Draft Board
// (hooks/usePracticeRookie.ts) each keep one practice per league in
// localStorage. The watch (hooks/useDraftNight.ts) follows all of them, so
// this reads every listed league's two keys again whenever one of them is
// written (this tab or another), and every 10 minutes so that a practice left
// alone drops out on time (lib/helpers/practiceWatch.ts practicesToFollow).
// Nothing here calls Sleeper or the server.
// ============================================================
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { readRemembered, subscribeRememberedKeys } from "../lib/hooks/useRememberedState";
import { readPracticeSession } from "../lib/helpers/practiceDraft";
import { readRookiePracticeSession } from "../lib/helpers/practiceRookie";
import { watchedRookiePractice, watchedStartupPractice, type WatchedPractice } from "../lib/helpers/practiceWatch";
import { practiceStorageKey } from "./usePracticeStartup";
import { rookiePracticeStorageKey } from "./usePracticeRookie";

/** How often the clock behind "left alone a day" moves. */
export const KEPT_PRACTICES_TICK_MS = 10 * 60_000;

let version = 0;
const subscribe = (cb: () => void) =>
  subscribeRememberedKeys((key) => {
    if (key === "" || key.startsWith("practice:")) {
      version++;
      cb();
    }
  });
const getVersion = () => version;

export interface KeptPractices {
  /** Every kept practice of a listed league that can be read, finished or not. */
  practices: WatchedPractice[];
  /** The clock they are judged by (moves every KEPT_PRACTICES_TICK_MS). */
  now: number;
}

export function useKeptPractices(leagueIds: readonly string[], userId: string | null): KeptPractices {
  const v = useSyncExternalStore(subscribe, getVersion, () => 0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), KEPT_PRACTICES_TICK_MS);
    return () => clearInterval(id);
  }, []);
  const leagueKey = [...leagueIds].sort().join(",");
  const practices = useMemo(() => {
    void v; // read again on every write to a practice key
    if (typeof window === "undefined" || !leagueKey) return [];
    const out: WatchedPractice[] = [];
    for (const id of leagueKey.split(",")) {
      const startup = readPracticeSession(readRemembered(practiceStorageKey(id)), id);
      if (startup) out.push(watchedStartupPractice(startup, userId ?? ""));
      const rookie = readRookiePracticeSession(readRemembered(rookiePracticeStorageKey(id)), id);
      if (rookie) out.push(watchedRookiePractice(rookie, userId ?? ""));
    }
    return out;
  }, [v, leagueKey, userId]);
  return { practices, now };
}
