"use client";
// ============================================================
// useOwnerBook — the owner profiles (stage 22 of the 2026-11-30 Finder
// rework plan) for the screens that show them: the Trade Hub's Owners tab
// (the selected league in full) and the league activity grades on the
// Dashboard and League Overview.
// ============================================================
//   loadOwnerTrades  every completed trade the league-transactions cron has
//                    cached for the user since the season began (slim columns:
//                    rosters, adds, drops, picks, who proposed), one paged read
//                    kept OWNER_TRADES_CACHE_MS and shared by every screen
//   useOwnerAsks     the asks the user notes by hand (finder_temp_blocks kind
//                    OWNER_ASK, block_key "rosterId|kind|ref"; they expire on
//                    their own: 60 days for a player he'll move, 45 for a
//                    player / pick / position he asked for)
//   useOwnerBook     buildOwnerBook over the League Overview's rosters
// ============================================================
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { selectAll } from "../lib/supabasePages";
import { logger } from "../lib/logger";
import { getLocalStorageItem, setLocalStorageItem } from "../lib/hooks/useLocalStorage";
import { addDays } from "../lib/helpers/dispositions";
import { getLeagueChainIndex, useLeagueChainIndex } from "./useLeagueChain";
import { chainLeagueIds, rehomeLeagueRows } from "../lib/leagueChain";
import { buildOwnerBook, seasonStart, type LeagueActivity, type OwnerAskKind, type OwnerAskNote, type OwnerBook, type OwnerLeagueInput, type OwnerTrade, type OwnerPlayerInfo } from "../lib/helpers/owners/ownerBook";
import { OWNER_MODEL } from "../lib/helpers/owners/ownerModel";
import type { LeagueOverviewEntry, TradeAttempt } from "../lib/types";

const log = logger("hooks/useOwnerBook");
const DAY = 86_400_000;

// ── The cached league trades ─────────────────────────────────

interface TradeRow {
  transaction_id: string;
  league_id: string;
  created: number;
  updated: number | null;
  rosters: number[] | null;
  adds: Record<string, number> | null;
  drops: Record<string, number> | null;
  picks: OwnerTrade["picks"] | null;
  creator: string | null;
  status: string | null;
}

/** The trades in the rows, once each (a row's `updated` is when it went through). */
export function ownerTradesFromRows(rows: readonly TradeRow[]): OwnerTrade[] {
  const seen = new Set<string>();
  const out: OwnerTrade[] = [];
  for (const r of rows) {
    if (r.status && r.status !== "complete") continue;
    const key = `${r.league_id}|${r.transaction_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      leagueId: String(r.league_id),
      at: Number(r.updated) || Number(r.created),
      rosters: (r.rosters ?? []).map(Number),
      adds: r.adds ?? {},
      drops: r.drops ?? {},
      picks: r.picks ?? [],
      creator: r.creator ?? null,
    });
  }
  return out;
}

export const OWNER_TRADES_CACHE_MS = 10 * 60 * 1000;
const tradesCache = new Map<string, { at: number; promise: Promise<OwnerTrade[]> }>();
/** Forget the cached reads (tests). */
export const clearOwnerTradesCache = () => tradesCache.clear();

/** Trades from far enough back for this season's grades and the 180-day appetite read. */
export function ownerTradesSince(now: number): number {
  return Math.min(seasonStart(now), now - (OWNER_MODEL.lookbackDays + 10) * DAY);
}

export function loadOwnerTrades(uid: string, now = Date.now()): Promise<OwnerTrade[]> {
  // Trades made under a league's earlier season count for the league as it is now (a team keeps its roster id
  // through a renewal): the read is re-keyed through the league chain, and kept per chain.
  const chain = getLeagueChainIndex();
  const cacheKey = `${uid}|${chain.key}`;
  const hit = tradesCache.get(cacheKey);
  if (hit && Date.now() - hit.at < OWNER_TRADES_CACHE_MS) return hit.promise;
  const since = ownerTradesSince(now);
  const promise = selectAll<TradeRow>((from, to) => supabase.from("league_transactions_cache")
    .select("transaction_id, league_id, created, updated:payload->status_updated, rosters:payload->roster_ids, adds:payload->adds, drops:payload->drops, picks:payload->draft_picks, creator:payload->>creator, status:payload->>status")
    .eq("user_id", uid).eq("payload->>type", "trade").gte("created", since)
    .order("transaction_id").range(from, to).overrideTypes<TradeRow[], { merge: false }>())
    .then((rows) => ownerTradesFromRows(rehomeLeagueRows(rows, chain)));
  tradesCache.set(cacheKey, { at: Date.now(), promise });
  promise.catch(() => { if (tradesCache.get(cacheKey)?.promise === promise) tradesCache.delete(cacheKey); });
  return promise;
}

export function useOwnerTrades(uid: string | null | undefined): { trades: OwnerTrade[]; ready: boolean; error: string | null; at: number } {
  const [state, setState] = useState<{ uid: string | null; trades: OwnerTrade[]; error: string | null; at: number }>({ uid: null, trades: [], error: null, at: 0 });
  const chainKey = useLeagueChainIndex().key;
  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    loadOwnerTrades(uid).then(
      (trades) => { if (!cancelled) setState({ uid, trades, error: null, at: Date.now() }); },
      (err: unknown) => {
        log.error("owner trades read failed", { err: String(err) });
        if (!cancelled) setState({ uid, trades: [], error: "Couldn't read the league trades.", at: Date.now() });
      },
    );
    return () => { cancelled = true; };
  }, [uid, chainKey]);
  const current = !!uid && state.uid === uid;
  return { trades: current ? state.trades : [], ready: current, error: current ? state.error : null, at: state.at };
}

// ── Hand-noted asks ──────────────────────────────────────────

export const OWNER_ASK_KIND = "OWNER_ASK";
const ASKS_KEY = "ownerAsks_v1";
const ASK_KINDS: readonly OwnerAskKind[] = ["asked", "move", "position"];

export const ownerAskKey = (rosterId: number, kind: OwnerAskKind, ref: string) => `${rosterId}|${kind}|${ref}`;
export function parseOwnerAskKey(leagueId: string, key: string, expires: string): OwnerAskNote | null {
  const [rid, kind, ...rest] = key.split("|");
  const ref = rest.join("|");
  if (!ref || !ASK_KINDS.includes(kind as OwnerAskKind) || !Number.isFinite(Number(rid))) return null;
  return { leagueId, rosterId: Number(rid), kind: kind as OwnerAskKind, ref, expires };
}

/** leagueId → block key → ISO expires_at (the LeagueExpiringBlocks shape). */
type AskBlocks = Record<string, Record<string, string>>;

export function useOwnerAsks(uid: string | null | undefined) {
  const [blocks, setBlocks] = useState<AskBlocks>(() => getLocalStorageItem<AskBlocks>(ASKS_KEY, {}));
  // Asks follow a league through a renewal (a team keeps its roster id): the read waits for the league chain and
  // lands each row on the league as it is now.
  const chain = useLeagueChainIndex();
  useEffect(() => {
    if (!uid || !chain.settled) return;
    let cancelled = false;
    supabase.from("finder_temp_blocks").select("league_id, block_key, expires_at")
      .eq("user_id", uid).eq("kind", OWNER_ASK_KIND)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) { log.error("owner asks read failed", { err: error.message }); return; }
        const next: AskBlocks = {};
        const rows = rehomeLeagueRows((data ?? []) as Array<{ league_id: string; block_key: string; expires_at: string }>, getLeagueChainIndex(), { oldestFirst: true });
        for (const row of rows) {
          (next[String(row.league_id)] ??= {})[String(row.block_key)] = row.expires_at;
        }
        setBlocks(next);
        setLocalStorageItem(ASKS_KEY, next);
      });
    return () => { cancelled = true; };
  }, [uid, chain.key, chain.settled]);

  const notes = useMemo<OwnerAskNote[]>(() => {
    const out: OwnerAskNote[] = [];
    for (const [lid, keys] of Object.entries(blocks)) {
      for (const [key, expires] of Object.entries(keys)) {
        const note = parseOwnerAskKey(lid, key, expires);
        if (note) out.push(note);
      }
    }
    return out;
  }, [blocks]);

  const addAsk = useCallback((leagueId: string, rosterId: number, kind: OwnerAskKind, ref: string) => {
    const key = ownerAskKey(rosterId, kind, ref);
    const until = addDays(kind === "move" ? OWNER_MODEL.asks.moveDays : OWNER_MODEL.asks.positionDays);
    setBlocks((prev) => {
      const next = { ...prev, [leagueId]: { ...(prev[leagueId] ?? {}), [key]: until } };
      setLocalStorageItem(ASKS_KEY, next);
      return next;
    });
    if (!uid) return;
    supabase.from("finder_temp_blocks")
      .upsert({ user_id: uid, league_id: leagueId, kind: OWNER_ASK_KIND, block_key: key, expires_at: until }, { onConflict: "user_id,league_id,kind,block_key" })
      .then(({ error }) => { if (error) log.error("owner ask save failed", { err: error.message }); });
  }, [uid]);

  const removeAsk = useCallback((leagueId: string, rosterId: number, kind: OwnerAskKind, ref: string) => {
    const key = ownerAskKey(rosterId, kind, ref);
    setBlocks((prev) => {
      const league = { ...(prev[leagueId] ?? {}) };
      delete league[key];
      const next = { ...prev, [leagueId]: league };
      setLocalStorageItem(ASKS_KEY, next);
      return next;
    });
    if (!uid) return;
    // Every season of the league: the ask may sit under the id the league had before a renewal.
    supabase.from("finder_temp_blocks").delete()
      .eq("user_id", uid).in("league_id", chainLeagueIds(getLeagueChainIndex(), leagueId)).eq("kind", OWNER_ASK_KIND).eq("block_key", key)
      .then(({ error }) => { if (error) log.error("owner ask remove failed", { err: error.message }); });
  }, [uid]);

  return { notes, addAsk, removeAsk };
}

// ── The book ─────────────────────────────────────────────────

/** The League Overview's leagues as the book's input. */
export function overviewLeagues(data: Record<string, LeagueOverviewEntry>): OwnerLeagueInput[] {
  return Object.values(data).map(({ league, rosters, userMap, drafts }) => {
    let startupEnd = 0;
    for (const d of drafts ?? []) {
      const rounds = Number(d.settings?.rounds ?? d.rounds ?? 0);
      if (rounds > 6) startupEnd = Math.max(startupEnd, Number(d.last_picked ?? d.start_time ?? 0));
    }
    return {
      leagueId: String(league.league_id),
      name: league.name,
      rosters: rosters.map((r) => ({
        rosterId: Number(r.roster_id), ownerId: r.owner_id ?? null, coOwners: r.co_owners ?? null, players: (r.players ?? []).map(String),
      })),
      names: userMap ?? {},
      startupEnd,
    };
  });
}

const NO_PLAYERS: Record<string, OwnerPlayerInfo> = {};
const NO_VALUES: Record<string, number> = {};

/** Each league's trade activity (grade, trades a team a year) for the Dashboard and League Overview. */
export function useLeagueActivity(uid: string | null | undefined, leagueOverviewData: Record<string, LeagueOverviewEntry>): Record<string, LeagueActivity> {
  const { book } = useOwnerBook({ uid, leagueOverviewData, players: NO_PLAYERS, values: NO_VALUES, myOwnerId: null });
  return useMemo(() => {
    const out: Record<string, LeagueActivity> = {};
    if (!book) return out;
    for (const id of Object.keys(leagueOverviewData)) {
      const a = book.league(id);
      if (a) out[id] = a;
    }
    return out;
  }, [book, leagueOverviewData]);
}

/** One line for a league's grade. */
export function leagueActivityTitle(a: LeagueActivity | undefined): string {
  if (!a) return "Reading the league's trades";
  if (a.tradesPerTeamYear == null) return `${a.trades} trades this season: too early to grade`;
  return `Trade activity: ${a.tradesPerTeamYear.toFixed(1)} trades a team a year at this season's pace (${a.trades} trades, ${a.activeTeams} of ${a.teams} teams). Graded against the leagues the app follows.`;
}

export interface UseOwnerBookInput {
  uid: string | null | undefined;
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  players: Record<string, OwnerPlayerInfo>;
  values: Record<string, number>;
  myOwnerId: string | null | undefined;
  attempts?: readonly TradeAttempt[];
  notes?: readonly OwnerAskNote[];
  odds?: (leagueId: string, rosterId: number) => number | null;
  /** Leagues that get each player's move chance (none = league and owner reads only). */
  detailLeagueIds?: readonly string[];
}

export function useOwnerBook(input: UseOwnerBookInput): { book: OwnerBook | null; ready: boolean; error: string | null } {
  // The book's clock is when the trades were read (re-read every OWNER_TRADES_CACHE_MS on a new mount).
  const { trades, ready, error, at } = useOwnerTrades(input.uid);
  const { leagueOverviewData, players, values, myOwnerId, attempts, notes, odds, detailLeagueIds } = input;
  const detailKey = (detailLeagueIds ?? []).join(",");
  const book = useMemo(() => {
    if (!ready) return null;
    const leagues = overviewLeagues(leagueOverviewData);
    if (!leagues.length) return null;
    return buildOwnerBook({
      leagues, trades, now: at, players, values, odds, attempts, notes, myOwnerId: myOwnerId ?? null,
      detailLeagues: new Set(detailKey ? detailKey.split(",") : []),
    });
  }, [ready, trades, at, leagueOverviewData, players, values, odds, attempts, notes, myOwnerId, detailKey]);
  return { book, ready, error };
}
