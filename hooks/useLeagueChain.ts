"use client";
// ============================================================
// useLeagueChain — the league chain in the browser (site revamp R4).
// ============================================================
// Builds the chain index (lib/leagueChain.ts) for the user's current leagues
// and keeps it where any hook or loader can read it:
//
//   useLeagueChain(leagues)     called once (useAppState): asks
//                               /api/league-chain about every league this
//                               device hasn't met, keeps the answers in
//                               localStorage (a league's place in its chain
//                               never changes), and publishes the index
//   useLeagueChainIndex()       the published index, for hooks that load or
//                               filter per-league rows; `settled` is false
//                               while a league is still being looked up, and
//                               `key` changes whenever a mapping does, so a
//                               loader waits for settled and reloads on key
//   getLeagueChainIndex()       the same, outside React
//
// A renewed league needs no lookup to find last season: Sleeper's own
// previous_league_id on the league gives it, and last season's chain is on
// the device already. The route is still asked, so the new season is saved
// for every device and for the seasons after.
// ============================================================
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { logger } from "../lib/logger";
import { getLocalStorageItem, setLocalStorageItem } from "../lib/hooks/useLocalStorage";
import { LEAGUE_CHAIN_LEAGUES_PER_REQUEST, LEAGUE_CHAIN_RETRY_MS } from "../lib/constants";
import {
  buildLeagueChainIndex, EMPTY_LEAGUE_CHAIN_INDEX,
  type LeagueChainFact, type LeagueChainFacts, type LeagueChainIndex,
} from "../lib/leagueChain";
import type { SleeperLeague } from "../lib/types";

const log = logger("hooks/useLeagueChain");

export const LEAGUE_CHAIN_FACTS_KEY = "leagueChainFacts_v1";

// ── The published index ──────────────────────────────────────

let published: LeagueChainIndex = EMPTY_LEAGUE_CHAIN_INDEX;
const listeners = new Set<() => void>();

export function getLeagueChainIndex(): LeagueChainIndex {
  return published;
}

export function publishLeagueChainIndex(next: LeagueChainIndex): void {
  if (next.key === published.key) return;
  published = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const getServerIndex = () => EMPTY_LEAGUE_CHAIN_INDEX;

export function useLeagueChainIndex(): LeagueChainIndex {
  return useSyncExternalStore(subscribe, getLeagueChainIndex, getServerIndex);
}

// ── Asking the server ────────────────────────────────────────

function isFact(value: unknown): value is LeagueChainFact {
  const f = value as LeagueChainFact | null;
  return !!f && typeof f.leagueId === "string" && typeof f.chainId === "string" && typeof f.season === "string"
    && (f.previousLeagueId === null || typeof f.previousLeagueId === "string");
}

/** The route's answer for `leagueIds` (in requests of LEAGUE_CHAIN_LEAGUES_PER_REQUEST). Throws when a request fails. */
export async function fetchLeagueChainFacts(leagueIds: string[]): Promise<LeagueChainFact[]> {
  const facts: LeagueChainFact[] = [];
  for (let i = 0; i < leagueIds.length; i += LEAGUE_CHAIN_LEAGUES_PER_REQUEST) {
    const res = await fetch("/api/league-chain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leagueIds: leagueIds.slice(i, i + LEAGUE_CHAIN_LEAGUES_PER_REQUEST) }),
    });
    if (!res.ok) throw new Error(`league-chain ${res.status}`);
    const body = (await res.json()) as { facts?: unknown };
    if (Array.isArray(body.facts)) facts.push(...body.facts.filter(isFact));
  }
  return facts;
}

function readStoredFacts(): LeagueChainFacts {
  const stored = getLocalStorageItem<Record<string, unknown>>(LEAGUE_CHAIN_FACTS_KEY, {});
  const out: LeagueChainFacts = {};
  for (const [id, fact] of Object.entries(stored ?? {})) if (isFact(fact) && fact.leagueId === id) out[id] = fact;
  return out;
}

export function useLeagueChain(leagues: readonly SleeperLeague[]): LeagueChainIndex {
  const [facts, setFacts] = useState<LeagueChainFacts>(readStoredFacts);
  // Leagues the route has been asked about this visit (answered or not): they no longer hold `settled` back.
  const [asked, setAsked] = useState<ReadonlySet<string>>(() => new Set());
  const retried = useRef<Set<string>>(new Set());

  // Leagues this device has no saved fact for: never met, or just renewed.
  const unknown = useMemo(
    () => Array.from(new Set(leagues.map((l) => String(l.league_id)))).filter((id) => !facts[id]).sort(),
    [leagues, facts],
  );
  const toAsk = useMemo(() => unknown.filter((id) => !asked.has(id)), [unknown, asked]);
  const toAskKey = toAsk.join(",");

  const mounted = useRef(true);
  const retryTimers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  useEffect(() => {
    mounted.current = true;
    const timers = retryTimers.current;
    return () => {
      mounted.current = false;
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (!toAskKey) return;
    const ids = toAskKey.split(",");
    let cancelled = false;

    const merge = (found: LeagueChainFact[]) => {
      if (found.length === 0) return;
      setFacts((prev) => {
        const next = { ...prev };
        // A saved fact is never replaced: the first answer for a league is the one every row is keyed to.
        for (const fact of found) if (!next[fact.leagueId]) next[fact.leagueId] = fact;
        setLocalStorageItem(LEAGUE_CHAIN_FACTS_KEY, next);
        return next;
      });
    };
    const lookUp = async (askIds: string[]): Promise<LeagueChainFact[]> => {
      try {
        return await fetchLeagueChainFacts(askIds);
      } catch (err) {
        log.warn("league chain lookup failed", { err: String(err), leagues: askIds.length });
        return [];
      }
    };
    void lookUp(ids).then((found) => {
      // A newer league list took over while this was out: it asks for itself.
      if (cancelled || !mounted.current) return;
      merge(found);
      setAsked((prev) => new Set([...prev, ...ids]));
      // Whatever didn't come back (Sleeper was slow, the request failed) is asked about once more,
      // on its own clock: the answer changes the index's key, and the loaders reload.
      const answered = new Set(found.map((f) => f.leagueId));
      const left = ids.filter((id) => !answered.has(id) && !retried.current.has(id));
      if (left.length === 0) return;
      left.forEach((id) => retried.current.add(id));
      const timer = setTimeout(() => {
        retryTimers.current.delete(timer);
        void lookUp(left).then((again) => { if (mounted.current) merge(again); });
      }, LEAGUE_CHAIN_RETRY_MS);
      retryTimers.current.add(timer);
    });
    return () => { cancelled = true; };
  }, [toAskKey]);

  const settled = toAsk.length === 0;
  const index = useMemo(() => buildLeagueChainIndex(leagues, facts, settled), [leagues, facts, settled]);
  useEffect(() => { publishLeagueChainIndex(index); }, [index]);
  return index;
}
