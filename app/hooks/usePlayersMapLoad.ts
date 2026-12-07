"use client";
import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { logger } from "../../lib/logger";
import { fetchFantasyCalcValues, withFcValues } from "../../lib/helpers";
import { withFantasyPositions } from "../../lib/helpers/playerPosition";
import { PLAYERS_BACKGROUND_REFRESH_MS } from "../../lib/constants";
import { getLocalStorageItem, setLocalStorageItem } from "@/lib/hooks/useLocalStorage";
import type { FcTrendEntry, SleeperPlayer } from "../../lib/types";
import type { useNflState } from "./useNflState";
import { useVisibilityPolling } from "./useVisibilityPolling";

// The log tag useAppState has always used, kept so the log lines read the same after the split (follow-up F8).
const log = logger("app/page");

// Module-level in-memory player map cache — avoids re-fetching/re-parsing the 6MB Sleeper player
// payload if loadPlayers is called more than once in the same browser session (e.g. strict-mode
// double-invoke in dev, or a Sleeper reconnect event).
let _playersInMemory: Record<string, SleeperPlayer> | null = null;
// When the player map on screen was last pulled from /api/players (0 = not yet). Drives the
// background re-pull past PLAYERS_BACKGROUND_REFRESH_MS, so Sleeper's injury designations — which
// decide every IR-eligibility count — don't sit for the cache's full 24h.
let _playersFetchedAt = 0;
const playersMapIsStale = () =>
  _playersFetchedAt > 0 && Date.now() - _playersFetchedAt >= PLAYERS_BACKGROUND_REFRESH_MS;

/**
 * Loads the Sleeper player map with FantasyCalc's values laid over it, into state that useAppState owns: on mount
 * (this session's copy, then this device's, then /api/players), in the background once the copy is stale, and past
 * every cache on a manual injury refresh. Moved whole out of useAppState (follow-up F8, 2026-12-04).
 */
export function usePlayersMapLoad({ setPlayers, setNflState, setPickFcValues, setFcTrendData }: {
  setPlayers: Dispatch<SetStateAction<Record<string, SleeperPlayer>>>;
  setNflState: ReturnType<typeof useNflState>["setNflState"];
  /** FantasyCalc's pick values as fetched (the user's own pick values are laid over them elsewhere). */
  setPickFcValues: Dispatch<SetStateAction<Record<string, number>>>;
  setFcTrendData: Dispatch<SetStateAction<FcTrendEntry[]>>;
}) {
  // Shared by the mount-time loader below and refreshInjuryReport (Alerts Hub manual refresh):
  // hits /api/players fresh (bypassing the in-memory and localStorage caches entirely, since the
  // whole point of a manual refresh is to pick up injury_status changes those caches would hide
  // for up to a day) and re-merges FC dynasty values so `.value` stays populated for every other
  // surface reading from the shared `players` map.
  const fetchFreshPlayers = useCallback(async (signal?: AbortSignal, opts?: { bypassCache?: boolean }) => {
    const res = await fetch(opts?.bypassCache ? "/api/players?fresh=1" : "/api/players", { signal });
    if (signal?.aborted) return null;
    // A failed upstream still answers with a parseable { players: {}, nflState: null } body. Without
    // these guards that empty map would land in _playersInMemory, which the mount loader treats as
    // "already loaded" for the rest of the session.
    if (!res.ok) throw new Error(`players ${res.status}`);
    const body = await res.json();
    const fetchedRaw: Record<string, SleeperPlayer> | undefined = body?.players;
    if (!fetchedRaw || Object.keys(fetchedRaw).length === 0) throw new Error("players response was empty");
    // /api/players already does this; a response cached before it did (CDN) is caught here.
    const fetched = withFantasyPositions(fetchedRaw);
    _playersFetchedAt = Date.now();
    setNflState(body.nflState);

    // FantasyCalc is only the value overlay — its outage must not block the player map itself.
    let values: Record<string, number> | null = null;
    try {
      const fc = await fetchFantasyCalcValues(2);
      if (signal?.aborted) return null;
      setPickFcValues(fc.pickValues);
      setFcTrendData(fc.trendData);
      values = fc.playerValues;
    } catch (err) {
      if (signal?.aborted) return null;
      log.warn("FantasyCalc values unavailable while loading players", { err: String(err) });
      if (_playersInMemory) {
        // Manual injury refresh during an FC outage: carry the last known values forward instead of
        // blanking every value on a refresh that was only meant to pick up injury changes.
        const carried: Record<string, number> = {};
        for (const [id, player] of Object.entries(_playersInMemory)) if (player?.value) carried[id] = player.value;
        if (Object.keys(carried).length > 0) values = carried;
      }
    }

    const data = values ? withFcValues(fetched, values) : fetched;
    if (values) {
      // Persist / pin only a map that carries values: a value-less one would otherwise be served
      // for the full 24h TTL (or the whole session). Without values the next mount simply retries.
      setLocalStorageItem("playersCache", data);
      setLocalStorageItem("playersCacheAt", Date.now());
      _playersInMemory = data;
    }
    setPlayers(data);
    return data;
  }, [setNflState, setPlayers, setPickFcValues, setFcTrendData]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    // Shown from a cached copy that's past PLAYERS_BACKGROUND_REFRESH_MS: keep it on screen and
    // re-pull /api/players (the normal CDN-cached route, not ?fresh=1) behind it.
    const repullIfStale = () => {
      if (!playersMapIsStale()) return;
      fetchFreshPlayers(signal).catch((err) => {
        if (!signal.aborted) log.warn("background player map refresh failed", { err: String(err) });
      });
    };

    const loadPlayers = async () => {
      // Fast path: already loaded this session — skip localStorage and network entirely
      if (_playersInMemory) {
        setPlayers(_playersInMemory);
        // Pick values and the trend rows are React state too and reset on remount. Until 2026-12-07 this path left
        // them empty, so after a remount every pick was worth 0 (a rebuilding team's market rank fell from 4th to
        // 9th of 12): on every reload in dev, where strict mode runs this effect twice and the first run's answer
        // is dropped. The shared store answers from memory, so this is no extra request.
        fetchFantasyCalcValues(2)
          .then(({ pickValues, trendData }) => {
            if (signal.aborted) return;
            setPickFcValues(pickValues);
            setFcTrendData(trendData);
          })
          .catch((err) => log.warn("FantasyCalc pick values failed on remount", { err: String(err) }));
        // nflState is React state and resets on remount — reload it from the cached route
        fetch('/api/nfl-state', { signal })
          .then(r => r.json()).then((s) => { if (!signal.aborted) setNflState(s); }).catch(() => {});
        repullIfStale();
        return;
      }

      const cached = getLocalStorageItem<Record<string, SleeperPlayer> | null>("playersCache", null);
      const cachedAt = getLocalStorageItem<number>("playersCacheAt", 0);
      const ONE_DAY = 24 * 60 * 60 * 1000;

      if (cached && cachedAt && Date.now() - cachedAt < ONE_DAY) {
        // A map cached before two-way players were normalized (Travis Hunter as DB) is fixed on read.
        const parsedCache = withFantasyPositions(cached);
        const cacheSample = Object.values(parsedCache).find((player) => player && typeof player === "object") as Record<string, unknown> | undefined;
        const hasRookieFields =
          cacheSample &&
          "years_exp" in cacheSample &&
          "search_rank" in cacheSample &&
          "fantasy_positions" in cacheSample &&
          "injury_status" in cacheSample &&
          // Added 2026-09 (healthy-scratch badge + injury summaries) — a cache from
          // before that is refetched rather than served for up to a day without it.
          "injury_body_part" in cacheSample;

        // A cache written during a past FantasyCalc outage holds players with no values at all —
        // treat that as a miss and refetch rather than serving it for the rest of the TTL.
        const hasValues = Object.values(parsedCache).some((player) => (player?.value ?? 0) > 0);

        if (hasRookieFields && hasValues) {
          _playersInMemory = parsedCache;
          _playersFetchedAt = cachedAt;
          setPlayers(parsedCache);
          // Still load pick values and nflState even when players come from cache. The cached
          // `.value`s can be up to a day old, so overlay the current FantasyCalc values as well.
          fetchFantasyCalcValues(2)
            .then(({ playerValues, pickValues, trendData }) => {
              if (signal.aborted) return;
              setPickFcValues(pickValues);
              setFcTrendData(trendData);
              // A manual refresh may already have replaced the map — don't clobber it.
              if (_playersInMemory !== parsedCache) return;
              const merged = withFcValues(parsedCache, playerValues);
              _playersInMemory = merged;
              setPlayers(merged);
            })
            .catch((err) => log.warn("FantasyCalc refresh of cached players failed", { err: String(err) }));
          fetch('/api/nfl-state', { signal })
            .then(r => r.json()).then((s) => { if (!signal.aborted) setNflState(s); }).catch(() => {});
          repullIfStale();
          return;
        }
      }

      // /api/players returns pre-slimmed players + nflState, both server-cached
      await fetchFreshPlayers(signal);
    };

    loadPlayers().catch((err) => { if (!controller.signal.aborted) log.error('loadPlayers failed', { err: String(err) }); });
    return () => controller.abort();
  }, [setNflState, fetchFreshPlayers, setPlayers, setPickFcValues, setFcTrendData]);

  // While the app stays open, re-pull the player map once it passes PLAYERS_BACKGROUND_REFRESH_MS
  // (checked every 5 min, so at 15-20 min old; at most one attempt per 5 min even while
  // /api/players is failing). Same CDN-cached request as above, not ?fresh=1.
  const refreshPlayersIfStale = useCallback(async () => {
    if (!playersMapIsStale()) return;
    try {
      await fetchFreshPlayers();
    } catch (err) {
      log.warn("background player map refresh failed", { err: String(err) });
    }
  }, [fetchFreshPlayers]);
  useVisibilityPolling(refreshPlayersIfStale, 5 * 60 * 1000);

  const [refreshingInjuryReport, setRefreshingInjuryReport] = useState(false);
  const refreshInjuryReport = useCallback(async () => {
    setRefreshingInjuryReport(true);
    try {
      await fetchFreshPlayers(undefined, { bypassCache: true });
    } catch (err) {
      log.error('refreshInjuryReport failed', { err: String(err) });
    } finally {
      setRefreshingInjuryReport(false);
    }
  }, [fetchFreshPlayers]);

  return { fetchFreshPlayers, refreshInjuryReport, refreshingInjuryReport };
}
