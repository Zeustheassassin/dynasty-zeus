"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { sleeperApi } from "../lib/sleeperApi";
import { logger } from "../lib/logger";
import { withConcurrency } from "../lib/concurrency";
import { draftStage, draftTradesSource, isListedDraft, type ListedDraft } from "../lib/helpers/myDrafts";
import type { SleeperDraftPick, SleeperLeague, SleeperTradedPick } from "../lib/types";

const log = logger("hooks/useMyDrafts");

/** How often the All My Drafts tab checks Sleeper while it's open and the browser tab is visible:
 *  every 2 minutes (the user, 2026-11-28: slow drafts don't need a check every minute, "every
 *  couple minutes"). Each check is 1 call plus 2 per draft with a new pick; Refresh checks now. */
export const MY_DRAFTS_POLL_MS = 120_000;
/** A draft that hasn't started has no picks to watch; its league's traded picks are read again
 *  (through the browser's 10-minute copy) this often, for a pick traded before the draft. */
export const MY_DRAFTS_PRE_RECHECK_MS = 10 * 60_000;
/** With no draft under way the app-wide watch (draft night, Finder rework stage 29) checks only this often: a
 *  draft that starts shows up within a quarter of an hour, and from January to the first draft the app spends four
 *  Sleeper calls an hour on it instead of thirty. */
export const MY_DRAFTS_IDLE_MS = 15 * 60_000;
const FETCH_CONCURRENCY = 4;

/** What's held for one draft: its picks and its pick trades (the league's for a rookie draft, the draft's own for a
 *  startup: draftTradesSource), as of `key`. */
export interface MyDraftEntry {
  /** The draft's stage and last pick time when these were read: a new pick (or a start / finish)
   *  changes it, and only then is the draft read again. */
  key: string;
  picks: SleeperDraftPick[];
  tradedPicks: SleeperTradedPick[];
  fetchedAt: number;
}

// Held for the page's life, outside React, so leaving the tab and coming back (or opening a
// draft's Live Draft Board and returning) doesn't ask Sleeper for every draft's picks again.
const held = new Map<string, MyDraftEntry>();

/** Tests only: forget every held draft. */
export function resetMyDraftsCache(): void {
  held.clear();
}

export const myDraftEntryKey = (d: Pick<ListedDraft, "status" | "last_picked">): string =>
  `${draftStage(d.status)}|${Number(d.last_picked) || ""}`;

/** Whether a draft has to be read again: never read, a new pick (or a start / finish) since, or
 *  not started and its traded picks are older than MY_DRAFTS_PRE_RECHECK_MS. */
export function needsRead(d: ListedDraft, entry: MyDraftEntry | undefined, now: number): boolean {
  if (!entry || entry.key !== myDraftEntryKey(d)) return true;
  return draftStage(d.status) === "pre" && now - entry.fetchedAt >= MY_DRAFTS_PRE_RECHECK_MS;
}

export interface MyDraftsCheck {
  /** The user's drafts in the leagues the app lists, rookie drafts and startups (row kind), as Sleeper gave them this
   *  check. */
  drafts: ListedDraft[];
  /** Each draft's picks and traded picks (the last good read; a draft read for the first time
   *  that failed has none). */
  entries: ReadonlyMap<string, MyDraftEntry>;
  /** Drafts that couldn't be read this check; they're tried again on the next one. */
  failed: string[];
  /** How many drafts were read this check (each is up to 2 Sleeper calls on top of the list's 1). */
  read: number;
  checkedAt: number;
}

/**
 * One check: Sleeper's list of every draft the user is in for the season (1 call, straight from
 * Sleeper), then each draft that changed since it was last read: its picks (straight from
 * Sleeper) and its pick trades (straight from Sleeper while it's drafting; through the caches
 * before it starts): the league's traded picks for a rookie draft, the draft's own for a startup
 * (startup draft plan S1). A finished draft is read once. `fresh` (the Refresh button) reads
 * every unfinished draft again, skipping the caches. Throws when the list itself fails.
 */
export async function checkMyDrafts(
  userId: string,
  season: string,
  leagueIds: ReadonlySet<string>,
  opts: { fresh?: boolean; now?: () => number } = {},
): Promise<MyDraftsCheck> {
  const now = opts.now ?? Date.now;
  const listed = await sleeperApi.getUserDrafts(userId, season);
  const drafts = (Array.isArray(listed) ? (listed as ListedDraft[]) : []).filter((d) => isListedDraft(d, leagueIds));
  if (opts.fresh) {
    for (const d of drafts) if (draftStage(d.status) !== "done") held.delete(d.draft_id);
  }
  const startedAt = now();
  const toRead = drafts.filter((d) => needsRead(d, held.get(d.draft_id), startedAt));
  const failed: string[] = [];
  await withConcurrency(toRead, async (d) => {
    const stage = draftStage(d.status);
    try {
      const fresh = stage === "live" || opts.fresh === true;
      const [picks, tradedPicks] = await Promise.all([
        stage === "pre" ? Promise.resolve([] as SleeperDraftPick[]) : sleeperApi.getDraftPicksFresh(d.draft_id),
        stage === "done"
          ? Promise.resolve([] as SleeperTradedPick[])
          : draftTradesSource(d) === "draft"
            ? sleeperApi.getDraftTradedPicks(d.draft_id, fresh)
            : sleeperApi.getLeagueTradedPicks(d.league_id, fresh),
      ]);
      held.set(d.draft_id, { key: myDraftEntryKey(d), picks: Array.isArray(picks) ? picks : [], tradedPicks, fetchedAt: now() });
    } catch (err) {
      failed.push(d.draft_id);
      log.warn("draft read failed", { draftId: d.draft_id, err: String(err) });
    }
  }, FETCH_CONCURRENCY);
  const entries = new Map<string, MyDraftEntry>();
  for (const d of drafts) {
    const e = held.get(d.draft_id);
    if (e) entries.set(d.draft_id, e);
  }
  return { drafts, entries, failed, read: toRead.length, checkedAt: now() };
}

export interface UseMyDraftsReturn {
  check: MyDraftsCheck | null;
  /** The last check's list failed (what was read before stays on screen). */
  error: string | null;
  refreshing: boolean;
  /** Read every unfinished draft again, skipping the caches. */
  refresh: () => void;
}

/**
 * All My Drafts (stage 5 of the 2026-11-27 positional value plan): checks every rookie draft the
 * user is in, once when `enabled` turns on and then every MY_DRAFTS_POLL_MS while the browser tab
 * is visible. A check costs 1 Sleeper call plus up to 2 for each draft with a new pick, so 36 slow
 * drafts cost a couple of calls a minute (the list every 2 min, the rest picks); the Live Draft Board's way
 * (drafts + picks every 30s for one league) would be ~290 a minute across 36. `enabled` = outside
 * Weeks 1–17: the All My Drafts tab while it is open, and since stage 29 of the Finder rework one
 * watch for the whole app (draft night); the two share what they have read (`held`). `idleMs`:
 * while no draft is under way, a timed check is skipped until this long after the last one (0 =
 * every poll, the tab's own pace).
 */
export function useMyDrafts(
  userId: string | null,
  season: string,
  leagues: readonly Pick<SleeperLeague, "league_id">[],
  enabled: boolean,
  idleMs = 0,
): UseMyDraftsReturn {
  const [state, setState] = useState<{ key: string; check: MyDraftsCheck | null; error: string | null }>({ key: "", check: null, error: null });
  const [refreshing, setRefreshing] = useState(false);
  const runRef = useRef<((fresh: boolean) => void) | null>(null);
  // Read by the timer, so a change of pace doesn't start the watch over.
  const idleRef = useRef(idleMs);
  useEffect(() => { idleRef.current = idleMs; }, [idleMs]);
  const leagueKey = leagues.map((l) => l.league_id).sort().join(",");
  // What the held check is for: another user, season or league list starts over.
  const key = `${userId ?? ""}|${season}|${leagueKey}`;

  useEffect(() => {
    if (!enabled || !userId || typeof document === "undefined") return;
    const leagueIds = new Set(leagueKey ? leagueKey.split(",") : []);
    let cancelled = false;
    let running = false;
    let pendingFresh: boolean | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    // The last check: when it ran, and whether a draft was under way in it.
    let lastAt = 0, lastLive = true;
    const due = () => lastLive || !(idleRef.current > 0) || Date.now() - lastAt >= idleRef.current;

    const run = async (fresh: boolean): Promise<void> => {
      if (running) {
        // One check at a time; a Refresh pressed during a poll runs right after it.
        pendingFresh = (pendingFresh ?? false) || fresh;
        return;
      }
      running = true;
      try {
        const check = await checkMyDrafts(userId, season, leagueIds, { fresh });
        lastAt = Date.now();
        lastLive = check.drafts.some((d) => draftStage(d.status) === "live");
        if (!cancelled) setState({ key, check, error: null });
      } catch (err) {
        log.warn("drafts check failed", { err: String(err) });
        if (!cancelled) setState((s) => ({ key, check: s.key === key ? s.check : null, error: "Sleeper didn't answer for your drafts." }));
      } finally {
        running = false;
        if (fresh && !cancelled) setRefreshing(false);
        const next = pendingFresh;
        pendingFresh = null;
        if (next != null && !cancelled) void run(next);
      }
    };
    runRef.current = (fresh) => { void run(fresh); };

    const start = () => { if (timer === null) timer = setInterval(() => { if (due()) void run(false); }, MY_DRAFTS_POLL_MS); };
    const stop = () => { if (timer !== null) { clearInterval(timer); timer = null; } };
    const onVisibility = () => {
      if (document.visibilityState === "visible") { if (due()) void run(false); start(); } else stop();
    };
    if (document.visibilityState === "visible") { void run(false); start(); }
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
      runRef.current = null;
    };
  }, [enabled, userId, season, leagueKey, key]);

  const refresh = useCallback(() => {
    if (!runRef.current) return;
    setRefreshing(true);
    runRef.current(true);
  }, []);

  const current = state.key === key;
  return { check: current ? state.check : null, error: current ? state.error : null, refreshing, refresh };
}
