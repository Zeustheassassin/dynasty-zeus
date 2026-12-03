"use client";
// ============================================================
// useLeagueCheck — the reads behind Management → League check (site revamp R12)
// ============================================================
//   useLeagueCheckFacts   one league's public record from /api/league-check
//                         (about 15 seconds the first time; the answer is kept
//                         for the visit, in memory and in sessionStorage, so
//                         Back, Forward and a reload don't read Sleeper again)
//   useMemberLeagues      a Sleeper username → that member's dynasty leagues
//   usePreviousOwners     the user's own leagues: who owned each team a season
//                         ago (one rosters read a league through the app's own
//                         Sleeper proxy, once a visit), for "changed owners"
// ============================================================
import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { sleeperApi } from "../lib/sleeperApi";
import { logger } from "../lib/logger";
import { loadLiveLeagues, previousLeagueIdOf } from "../lib/leagueChain";
import { isDynastyLeague } from "../lib/helpers/leagueType";
import type { LeagueCheckFacts } from "../lib/helpers/leagueCheck";
import type { SleeperLeague } from "../lib/types";

const log = logger("hooks/useLeagueCheck");

// ── One league's facts ───────────────────────────────────────

/** A check is kept this long (a league's record moves by a trade or two a day). */
export const LEAGUE_CHECK_KEEP_MS = 30 * 60 * 1000;
const STORE_PREFIX = "dz:leagueCheck:";

export type LeagueCheckState =
  | { status: "loading" }
  | { status: "ready"; facts: LeagueCheckFacts }
  | { status: "failed"; why: string };

const kept = new Map<string, { at: number; promise: Promise<LeagueCheckFacts> }>();
/** Forget every kept check (tests). */
export const clearLeagueChecks = () => kept.clear();

function stored(leagueId: string): LeagueCheckFacts | null {
  try {
    const raw = sessionStorage.getItem(STORE_PREFIX + leagueId);
    if (!raw) return null;
    const facts = JSON.parse(raw) as LeagueCheckFacts;
    return facts && Date.now() - Number(facts.readAt) < LEAGUE_CHECK_KEEP_MS ? facts : null;
  } catch {
    return null;
  }
}

class CheckError extends Error {}

async function fetchFacts(leagueId: string): Promise<LeagueCheckFacts> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new CheckError("Sign in again to check a league.");
  let res: Response;
  try {
    res = await fetch(`/api/league-check/${encodeURIComponent(leagueId)}`, { headers: { Authorization: `Bearer ${session.access_token}` } });
  } catch {
    throw new CheckError("The check couldn't reach the app. Check your connection and try again.");
  }
  if (res.status === 404) throw new CheckError("Sleeper has no league with that id.");
  if (res.status === 429) throw new CheckError("That's a lot of checks in a row. Try again in a few minutes.");
  if (res.status === 401) throw new CheckError("Sign in again to check a league.");
  if (!res.ok) throw new CheckError("Sleeper didn't answer. Try again in a minute.");
  const facts = (await res.json()) as LeagueCheckFacts;
  try { sessionStorage.setItem(STORE_PREFIX + leagueId, JSON.stringify(facts)); } catch { /* no room: memory still holds it */ }
  return facts;
}

function loadFacts(leagueId: string, fresh: boolean): Promise<LeagueCheckFacts> {
  if (!fresh) {
    const hit = kept.get(leagueId);
    if (hit && Date.now() - hit.at < LEAGUE_CHECK_KEEP_MS) return hit.promise;
    const saved = stored(leagueId);
    if (saved) {
      const promise = Promise.resolve(saved);
      kept.set(leagueId, { at: Number(saved.readAt), promise });
      return promise;
    }
  }
  const promise = fetchFacts(leagueId);
  kept.set(leagueId, { at: Date.now(), promise });
  promise.catch(() => { if (kept.get(leagueId)?.promise === promise) kept.delete(leagueId); });
  return promise;
}

/** The facts for `leagueId` (null = nothing asked for), and a way to read them again from Sleeper. */
export function useLeagueCheckFacts(leagueId: string | null): { state: LeagueCheckState | null; recheck: () => void } {
  const [result, setResult] = useState<{ leagueId: string; turn: number; state: LeagueCheckState } | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!leagueId) return;
    let cancelled = false;
    loadFacts(leagueId, turn > 0).then(
      (facts) => { if (!cancelled) setResult({ leagueId, turn, state: { status: "ready", facts } }); },
      (err: unknown) => {
        if (!(err instanceof CheckError)) log.error("league check failed", { err: String(err) });
        if (!cancelled) setResult({ leagueId, turn, state: { status: "failed", why: err instanceof CheckError ? err.message : "The league couldn't be read. Try again in a minute." } });
      },
    );
    return () => { cancelled = true; };
  }, [leagueId, turn]);
  const recheck = useCallback(() => setTurn((t) => t + 1), []);
  if (!leagueId) return { state: null, recheck };
  // Anything held is for another league or an earlier read: this one is still on its way.
  const state: LeagueCheckState = result && result.leagueId === leagueId && result.turn === turn ? result.state : { status: "loading" };
  return { state, recheck };
}

// ── A member's leagues ───────────────────────────────────────

export type MemberLeaguesState =
  | { status: "loading" }
  | { status: "ready"; name: string; leagues: SleeperLeague[]; /** Leagues of theirs that aren't dynasty. */ others: number }
  | { status: "failed"; why: string };

export function useMemberLeagues(username: string | null): MemberLeaguesState | null {
  const [result, setResult] = useState<{ username: string; state: MemberLeaguesState } | null>(null);
  useEffect(() => {
    if (!username) return;
    let cancelled = false;
    (async (): Promise<MemberLeaguesState> => {
      const user = await sleeperApi.getUserByUsername(username).catch(() => null);
      if (!user?.user_id) return { status: "failed", why: `Sleeper has no member called "${username}".` };
      const all = await loadLiveLeagues<SleeperLeague>((season) => sleeperApi.getUserLeagues(user.user_id, season));
      const leagues = all.filter(isDynastyLeague);
      return { status: "ready", name: user.display_name || user.username || username, leagues, others: all.length - leagues.length };
    })().then(
      (state) => { if (!cancelled) setResult({ username, state }); },
      (err: unknown) => {
        log.error("member leagues read failed", { err: String(err) });
        if (!cancelled) setResult({ username, state: { status: "failed", why: "Sleeper didn't answer. Try again in a minute." } });
      },
    );
    return () => { cancelled = true; };
  }, [username]);
  if (!username) return null;
  return result && result.username === username ? result.state : { status: "loading" };
}

// ── Who owned each team a season ago (the user's own leagues) ──

/** League id → roster id → last season's owner (null = nobody). A league with no season before maps to null. */
export type PreviousOwners = Record<string, Record<string, string | null> | null>;

const previousKept = new Map<string, Promise<Record<string, string | null> | null>>();
/** Forget the kept reads (tests). */
export const clearPreviousOwners = () => previousKept.clear();

function loadPreviousOwners(previousLeagueId: string): Promise<Record<string, string | null> | null> {
  let hit = previousKept.get(previousLeagueId);
  if (!hit) {
    hit = sleeperApi.getLeagueRosters(previousLeagueId).then(
      (rosters) => (Array.isArray(rosters) && rosters.length
        ? Object.fromEntries(rosters.map((r) => [String(r.roster_id), r.owner_id ? String(r.owner_id) : null]))
        : null),
      (err: unknown) => {
        log.warn("last season's rosters unreadable", { err: String(err) });
        previousKept.delete(previousLeagueId);
        return null;
      },
    );
    previousKept.set(previousLeagueId, hit);
  }
  return hit;
}

/** Filled in league by league as the reads land; a league not in the answer yet is still being read. */
export function usePreviousOwners(leagues: readonly Pick<SleeperLeague, "league_id" | "previous_league_id">[], enabled = true): PreviousOwners {
  const [owners, setOwners] = useState<PreviousOwners>({});
  const key = leagues.map((l) => `${l.league_id}>${previousLeagueIdOf(l.previous_league_id) ?? ""}`).join("|");
  useEffect(() => {
    if (!enabled || !key) return;
    let cancelled = false;
    for (const pair of key.split("|")) {
      const [leagueId, previous] = pair.split(">");
      const read = previous ? loadPreviousOwners(previous) : Promise.resolve(null);
      void read.then((map) => { if (!cancelled) setOwners((prev) => (leagueId in prev && prev[leagueId] === map ? prev : { ...prev, [leagueId]: map })); });
    }
    return () => { cancelled = true; };
  }, [key, enabled]);
  return owners;
}
