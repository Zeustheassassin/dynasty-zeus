"use client";
// ============================================================
// A faster read of one startup under way (startup draft plan S6, 2026-12-10).
// ============================================================
// The app's one draft watch (hooks/useMyDrafts.ts) reads every draft every 2
// minutes, the user's call for 36 slow rookie drafts. A startup on screen
// wants more: a pick a minute or less near the clock, and pick trades "galore"
// (the user, 12/09). So while the Startup Board is open on a startup that is
// drafting or paused, and the browser tab is visible, its picks and its own
// traded picks are read straight from Sleeper every STARTUP_LIVE_POLL_MS: 2
// calls each time for the one league, the Live Draft Board's pace (its drafts
// and picks every 30 s). The watch keeps the draft's status (a start, a pause,
// the end): a startup the watch sees finished is read no more.
// ============================================================
import { useCallback, useEffect, useRef, useState } from "react";
import { logger } from "../lib/logger";
import { sleeperApi } from "../lib/sleeperApi";
import type { SleeperDraftPick, SleeperTradedPick } from "../lib/types";

const log = logger("hooks/useLiveStartupDraft");

export const STARTUP_LIVE_POLL_MS = 30_000;

export interface LiveStartupRead {
  draftId: string;
  picks: SleeperDraftPick[];
  tradedPicks: SleeperTradedPick[];
  readAt: number;
}

export interface UseLiveStartupDraftReturn {
  /** The last read of this draft (null: none yet, or the draft isn't under way). */
  read: LiveStartupRead | null;
  /** The last read failed (the one before stays). */
  error: boolean;
  busy: boolean;
  /** Read now. */
  refresh: () => void;
}

/** Reads `draftId`'s picks and traded picks every STARTUP_LIVE_POLL_MS while `live` and the browser tab is visible. */
export function useLiveStartupDraft(draftId: string | null, live: boolean): UseLiveStartupDraftReturn {
  const [state, setState] = useState<{ read: LiveStartupRead | null; error: boolean }>({ read: null, error: false });
  const [busy, setBusy] = useState(false);
  const runRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!draftId || !live || typeof document === "undefined") return;
    let cancelled = false;
    let running = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    const run = async () => {
      if (running) return;
      running = true;
      try {
        const [picks, tradedPicks] = await Promise.all([
          sleeperApi.getDraftPicksFresh(draftId),
          sleeperApi.getDraftTradedPicks(draftId, true),
        ]);
        if (!cancelled) setState({ read: { draftId, picks: Array.isArray(picks) ? picks : [], tradedPicks, readAt: Date.now() }, error: false });
      } catch (err) {
        log.warn("startup read failed", { draftId, err: String(err) });
        if (!cancelled) setState((s) => ({ read: s.read, error: true }));
      } finally {
        running = false;
        if (!cancelled) setBusy(false);
      }
    };
    runRef.current = () => { void run(); };
    const start = () => { if (timer === null) timer = setInterval(() => { void run(); }, STARTUP_LIVE_POLL_MS); };
    const stop = () => { if (timer !== null) { clearInterval(timer); timer = null; } };
    const onVisibility = () => {
      if (document.visibilityState === "visible") { void run(); start(); } else stop();
    };
    if (document.visibilityState === "visible") { void run(); start(); }
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
      runRef.current = null;
    };
  }, [draftId, live]);

  const refresh = useCallback(() => {
    if (!runRef.current) return;
    setBusy(true);
    runRef.current();
  }, []);
  const read = state.read && state.read.draftId === draftId && live ? state.read : null;
  return { read, error: live && state.error, busy, refresh };
}
