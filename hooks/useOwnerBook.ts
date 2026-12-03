"use client";
// ============================================================
// useOwnerBook — the owner profiles (stage 22 of the 2026-11-30 Finder
// rework plan) for the screens that show them: the Trade Hub's Owners tab
// (the selected league in full) and the league activity grades on the
// Dashboard and League Overview.
// ============================================================
//   loadOwnerMoves   every completed trade, waiver claim and free-agent pickup
//                    the league-transactions cron has cached for the user over
//                    the grade's overall window (slim columns: rosters, adds,
//                    drops, picks, who proposed), one paged read kept
//                    OWNER_TRADES_CACHE_MS and shared by every screen
//   useLineupWeeks   the lineups-set weeks (league_lineup_weeks, migration
//                    126), after asking the server once a visit to fill in any
//                    finished week it hasn't read (POST /api/grades/lineups)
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
import { buildOwnerBook, seasonStart, type LeagueActivity, type OwnerAdd, type OwnerAskKind, type OwnerAskNote, type OwnerBook, type OwnerLeagueInput, type OwnerLineupWeek, type OwnerTrade, type OwnerTradePick, type OwnerPlayerInfo } from "../lib/helpers/owners/ownerBook";
import { OWNER_MODEL } from "../lib/helpers/owners/ownerModel";
import { GRADE_MODEL, type GradePart } from "../lib/helpers/owners/grades";
import type { LineupWeekMark } from "../lib/helpers/owners/lineupMarks";
import { getStoredPickValue } from "../lib/helpers/picks";
import { pickMarketAt } from "../lib/helpers/valueEngine/appEngine";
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
  /** trade / waiver / free_agent (absent on rows read as trades only). */
  type?: string | null;
}

/** The trades in the rows, once each (a row's `updated` is when it went through). */
export function ownerTradesFromRows(rows: readonly TradeRow[]): OwnerTrade[] {
  const seen = new Set<string>();
  const out: OwnerTrade[] = [];
  for (const r of rows) {
    if (r.status && r.status !== "complete") continue;
    if (r.type && r.type !== "trade") continue;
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

/** The waiver claims and free-agent pickups in the rows: one add per transaction and roster that got a player. */
export function ownerAddsFromRows(rows: readonly TradeRow[]): OwnerAdd[] {
  const seen = new Set<string>();
  const out: OwnerAdd[] = [];
  for (const r of rows) {
    if (r.type !== "waiver" && r.type !== "free_agent") continue;
    if (r.status && r.status !== "complete") continue;
    const at = Number(r.updated) || Number(r.created);
    for (const rosterId of new Set(Object.values(r.adds ?? {}).map(Number))) {
      const key = `${r.league_id}|${r.transaction_id}|${rosterId}`;
      if (seen.has(key) || !Number.isFinite(rosterId)) continue;
      seen.add(key);
      out.push({ leagueId: String(r.league_id), at, rosterId });
    }
  }
  return out;
}

export interface OwnerMoves { trades: OwnerTrade[]; adds: OwnerAdd[] }

export const OWNER_TRADES_CACHE_MS = 10 * 60 * 1000;
const tradesCache = new Map<string, { at: number; promise: Promise<OwnerMoves> }>();
/** Forget the cached reads (tests). */
export const clearOwnerTradesCache = () => { tradesCache.clear(); lineupCache.clear(); };

/** Moves from far enough back for the grade's overall window (and so this season's habits and the 180-day appetite read). */
export function ownerTradesSince(now: number): number {
  return Math.min(seasonStart(now), now - (OWNER_MODEL.lookbackDays + 10) * DAY, now - GRADE_MODEL.overallDays * DAY);
}

export function loadOwnerMoves(uid: string, now = Date.now()): Promise<OwnerMoves> {
  // Trades made under a league's earlier season count for the league as it is now (a team keeps its roster id
  // through a renewal): the read is re-keyed through the league chain, and kept per chain.
  const chain = getLeagueChainIndex();
  const cacheKey = `${uid}|${chain.key}`;
  const hit = tradesCache.get(cacheKey);
  if (hit && Date.now() - hit.at < OWNER_TRADES_CACHE_MS) return hit.promise;
  const since = ownerTradesSince(now);
  const promise = selectAll<TradeRow>((from, to) => supabase.from("league_transactions_cache")
    .select("transaction_id, league_id, created, updated:payload->status_updated, rosters:payload->roster_ids, adds:payload->adds, drops:payload->drops, picks:payload->draft_picks, creator:payload->>creator, status:payload->>status, type:payload->>type")
    .eq("user_id", uid).in("payload->>type", ["trade", "waiver", "free_agent"]).gte("created", since)
    .order("transaction_id").range(from, to).overrideTypes<TradeRow[], { merge: false }>())
    .then((rows) => {
      const homed = rehomeLeagueRows(rows, chain);
      return { trades: ownerTradesFromRows(homed), adds: ownerAddsFromRows(homed) };
    });
  tradesCache.set(cacheKey, { at: Date.now(), promise });
  promise.catch(() => { if (tradesCache.get(cacheKey)?.promise === promise) tradesCache.delete(cacheKey); });
  return promise;
}

const NO_ADDS: OwnerAdd[] = [];

export function useOwnerTrades(uid: string | null | undefined): { trades: OwnerTrade[]; adds: OwnerAdd[]; ready: boolean; error: string | null; at: number } {
  const [state, setState] = useState<{ uid: string | null; trades: OwnerTrade[]; adds: OwnerAdd[]; error: string | null; at: number }>({ uid: null, trades: [], adds: NO_ADDS, error: null, at: 0 });
  const chainKey = useLeagueChainIndex().key;
  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    loadOwnerMoves(uid).then(
      ({ trades, adds }) => { if (!cancelled) setState({ uid, trades, adds, error: null, at: Date.now() }); },
      (err: unknown) => {
        log.error("owner trades read failed", { err: String(err) });
        if (!cancelled) setState({ uid, trades: [], adds: NO_ADDS, error: "Couldn't read the league trades.", at: Date.now() });
      },
    );
    return () => { cancelled = true; };
  }, [uid, chainKey]);
  const current = !!uid && state.uid === uid;
  return { trades: current ? state.trades : [], adds: current ? state.adds : NO_ADDS, ready: current, error: current ? state.error : null, at: state.at };
}

// ── Lineups set, by week (Grades v2) ─────────────────────────

interface LineupRow { league_id: string; season: string; week: number; marks: LineupWeekMark[] | null }
const lineupCache = new Map<string, { at: number; promise: Promise<OwnerLineupWeek[]> }>();
const LINEUP_FILL_KEY = "dz:lineupFill";
/** The server is asked to fill in missing weeks once in this long (a new week finishes once a week). */
const LINEUP_FILL_EVERY_MS = 6 * 60 * 60 * 1000;
/** Calls in a row while the server still reports weeks it ran out of time for (the first fill of a season). */
const LINEUP_FILL_MAX_CALLS = 4;

/** The saved weeks, each under the league as it is now. Empty when the table isn't there yet (migration 126). */
export function loadLineupWeeks(uid: string): Promise<OwnerLineupWeek[]> {
  const chain = getLeagueChainIndex();
  const cacheKey = `${uid}|${chain.key}`;
  const hit = lineupCache.get(cacheKey);
  if (hit && Date.now() - hit.at < OWNER_TRADES_CACHE_MS) return hit.promise;
  const promise = selectAll<LineupRow>((from, to) => supabase.from("league_lineup_weeks")
    .select("league_id, season, week, marks").eq("user_id", uid)
    .order("league_id").order("week").range(from, to).overrideTypes<LineupRow[], { merge: false }>())
    .then(
      (rows) => rehomeLeagueRows(rows, chain).map((r) => ({ leagueId: String(r.league_id), season: String(r.season), week: Number(r.week), marks: Array.isArray(r.marks) ? r.marks : [] })),
      (err: unknown) => {
        log.warn("lineup weeks unreadable (migration 126 not applied?)", { err: String(err) });
        return [];
      },
    );
  lineupCache.set(cacheKey, { at: Date.now(), promise });
  return promise;
}

/** Asks the server to read any finished week it hasn't yet. True when rows were added. */
async function fillLineupWeeks(): Promise<boolean> {
  let added = false;
  for (let call = 0; call < LINEUP_FILL_MAX_CALLS; call++) {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return added;
    const res = await fetch("/api/grades/lineups", { method: "POST", headers: { Authorization: `Bearer ${session.access_token}` } });
    if (!res.ok) { log.warn("lineup fill refused", { status: res.status }); return added; }
    const answer = (await res.json()) as { table?: boolean; added?: number; pending?: number };
    if (Number(answer.added) > 0) added = true;
    // No table yet, nothing left, or nothing got done this call (Sleeper is down): stop asking for now.
    if (!answer.table || !(Number(answer.pending) > 0) || !(Number(answer.added) > 0)) return added;
  }
  return added;
}

const NO_WEEKS: OwnerLineupWeek[] = [];

export function useLineupWeeks(uid: string | null | undefined): OwnerLineupWeek[] {
  const [state, setState] = useState<{ uid: string | null; weeks: OwnerLineupWeek[] }>({ uid: null, weeks: NO_WEEKS });
  const chain = useLeagueChainIndex();
  useEffect(() => {
    if (!uid || !chain.settled) return;
    let cancelled = false;
    const read = () => loadLineupWeeks(uid).then((weeks) => { if (!cancelled) setState({ uid, weeks }); });
    void read();
    // Once a visit (and at most every LINEUP_FILL_EVERY_MS): have the server fill in the weeks finished since.
    let last = 0;
    try { last = Number(sessionStorage.getItem(LINEUP_FILL_KEY)) || 0; } catch { /* no storage: ask */ }
    if (Date.now() - last > LINEUP_FILL_EVERY_MS) {
      try { sessionStorage.setItem(LINEUP_FILL_KEY, String(Date.now())); } catch { /* fine */ }
      fillLineupWeeks().then(
        (added) => { if (added) { lineupCache.clear(); void read(); } },
        (err: unknown) => log.warn("lineup fill failed", { err: String(err) }),
      );
    }
    return () => { cancelled = true; };
  }, [uid, chain.key, chain.settled]);
  return uid && state.uid === uid ? state.weeks : NO_WEEKS;
}

/** A traded pick's market value today. A pick already used (its season is no longer priced) reads as the same
 *  round of the nearest class that is, at its slot's place in the round (lib/helpers/owners/tradeResults.ts). */
export function pickValueToday(pickValues: Record<string, number>, pick: OwnerTradePick, teams: number): number {
  const slot = typeof pick.slot === "string" && pick.slot.includes(".") ? pick.slot : undefined;
  const direct = getStoredPickValue(pickValues, { season: pick.season, round: pick.round, slot });
  if (direct > 0) return direct;
  const place = slot ? Number(slot.split(".")[1]) : NaN;
  for (let ahead = 1; ahead <= 3; ahead++) {
    const season = String(Number(pick.season) + ahead);
    const v = pickMarketAt(pickValues, { season, round: pick.round }, Number.isFinite(place) && place > 0 ? place : null, teams);
    if (v > 0) return v;
  }
  return 0;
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

/** A grade part in words: "Trades B (5.1 a team a year)". `perTeam` = a league's part. */
export function gradePartText(p: GradePart, perTeam = false): string {
  const unit = perTeam ? "a team a year" : "a year";
  const pct = `${Math.round(p.value * 100)}%`;
  if (p.key === "trades") return `Trades ${p.grade} (${p.value.toFixed(1)} ${unit})`;
  if (p.key === "waivers") return `Waiver moves ${p.grade} (${Math.round(p.value)} ${unit})`;
  if (p.key === "lineups") return `Lineups ${p.grade} (set ${pct} of weeks)`;
  return `Answers ${p.grade} (${pct} of your offers)`;
}

/** One line for a league's grade. */
export function leagueActivityTitle(a: LeagueActivity | undefined): string {
  if (!a) return "Reading the league's activity";
  const read = a.activity.overall.read;
  if (!read) return `${a.trades} trades this season: too little on record to grade`;
  const recent = a.recentGrade && a.recentGrade !== a.grade ? ` Last 6 months: ${a.recentGrade}.` : "";
  return `League grade ${read.grade}: ${read.parts.map((p) => gradePartText(p, true)).join(" · ")}. Trades count most.${recent}`;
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
  /** FantasyCalc's pick values: with `values`, turns on the trade results. */
  pickValues?: Record<string, number>;
}

export function useOwnerBook(input: UseOwnerBookInput): { book: OwnerBook | null; ready: boolean; error: string | null } {
  // The book's clock is when the trades were read (re-read every OWNER_TRADES_CACHE_MS on a new mount).
  const { trades, adds, ready, error, at } = useOwnerTrades(input.uid);
  const lineupWeeks = useLineupWeeks(input.uid);
  const { leagueOverviewData, players, values, myOwnerId, attempts, notes, odds, detailLeagueIds, pickValues } = input;
  const detailKey = (detailLeagueIds ?? []).join(",");
  const book = useMemo(() => {
    if (!ready) return null;
    const leagues = overviewLeagues(leagueOverviewData);
    if (!leagues.length) return null;
    const teamsOf = new Map(leagues.map((l) => [l.leagueId, l.rosters.length]));
    return buildOwnerBook({
      leagues, trades, adds, lineupWeeks, now: at, players, values, odds, attempts, notes, myOwnerId: myOwnerId ?? null,
      detailLeagues: new Set(detailKey ? detailKey.split(",") : []),
      pickValue: pickValues && Object.keys(pickValues).length ? (pick, leagueId) => pickValueToday(pickValues, pick, teamsOf.get(leagueId) ?? 12) : undefined,
    });
  }, [ready, trades, adds, lineupWeeks, at, leagueOverviewData, players, values, odds, attempts, notes, myOwnerId, detailKey, pickValues]);
  return { book, ready, error };
}
