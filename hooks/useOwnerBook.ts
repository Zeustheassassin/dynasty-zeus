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
//   the offseason    asked once per league and device (POST /api/grades/trades):
//   fill             the cron kept only the newest 200 moves an account a run,
//                    so a league's record began months after it rolled over;
//                    the server reads each league's offseason from Sleeper and
//                    saves what the account doesn't hold, and the trades are
//                    read again
//   useLineupWeeks   the lineups-set weeks (league_lineup_weeks, migration
//                    126), after asking the server once a visit to fill in any
//                    finished week it hasn't read (POST /api/grades/lineups)
//   useOwnerAsks     the asks the user notes by hand (finder_temp_blocks kind
//                    OWNER_ASK, block_key "rosterId|kind|ref"; they expire on
//                    their own: 60 days for a player he'll move, 45 for a
//                    player / pick / position he asked for)
//   useOwnerBook     buildOwnerBook over the League Overview's rosters; where it
//                    grades trades (pick values given) it also reads who was
//                    taken with each traded pick whose draft is over
//                    (useDraftSelections), so every screen's book counts a
//                    used pick as the same player
// ============================================================
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { selectAll } from "../lib/supabasePages";
import { logger } from "../lib/logger";
import { getLocalStorageItem, setLocalStorageItem } from "../lib/hooks/useLocalStorage";
import { addDays } from "../lib/helpers/dispositions";
import { getLeagueChainIndex, useLeagueChainIndex } from "./useLeagueChain";
import { chainLeagueIds, rehomeLeagueRows } from "../lib/leagueChain";
import { buildOwnerBook, type LeagueActivity, type OwnerAdd, type OwnerAskKind, type OwnerAskNote, type OwnerBook, type OwnerLineupWeek, type OwnerTrade, type OwnerPlayerInfo } from "../lib/helpers/owners/ownerBook";
import { ownerAddsFromRows, ownerTradesFromRows, type OwnerMoveRow } from "../lib/helpers/owners/ownerMoves";
import { OWNER_MODEL } from "../lib/helpers/owners/ownerModel";
import type { GradePart } from "../lib/helpers/owners/grades";
import { isNeedKey, needDays, NEED_DAYS, type NeedKey } from "../lib/helpers/owners/ownerWants";
import type { LineupWeekMark } from "../lib/helpers/owners/lineupMarks";
import { overviewLeagues, ownerTradesSince, pickValueToday } from "../lib/helpers/owners/ownerBookInput";
import { draftsToRead, pickPlayerLookup, type DraftToRead } from "../lib/helpers/owners/pickSelections";
import { useDraftSelections } from "./useDraftSelections";
import type { LeagueOverviewEntry, TradeAttempt } from "../lib/types";

const log = logger("hooks/useOwnerBook");

// ── The cached league trades ─────────────────────────────────

// The rows → trades / adds readers are pure and shared with the League check's server read
// (lib/helpers/owners/ownerMoves.ts).
type TradeRow = OwnerMoveRow;
export { ownerTradesFromRows, ownerAddsFromRows };
// What the book is built from, kept where a script or the server can import it.
export { overviewLeagues, ownerTradesSince, pickValueToday };

export interface OwnerMoves { trades: OwnerTrade[]; adds: OwnerAdd[] }

export const OWNER_TRADES_CACHE_MS = 10 * 60 * 1000;
const tradesCache = new Map<string, { at: number; promise: Promise<OwnerMoves> }>();
/** Forget the cached reads (tests). */
export const clearOwnerTradesCache = () => { tradesCache.clear(); lineupCache.clear(); };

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

// ── The offseason fill (2026-12-19; lib/server/offseasonTransactions.ts) ──
// The trade results go back to the day a league rolled over into this season; the moves the cron kept began months
// later. Each league is asked about once per device: the server reads its offseason from Sleeper and saves what the
// account doesn't hold. The leagues done are kept here, so a visit with nothing left to ask makes no call.

/** League ids whose offseason is on record, as far as this device knows (localStorage). */
export const OFFSEASON_FILLED_KEY = "offseasonFilled_v1";
const OFFSEASON_FILL_KEY = "dz:offseasonFill";
/** With leagues still to fill (Sleeper was down, the save failed), the server is asked again once in this long. */
const OFFSEASON_FILL_EVERY_MS = 6 * 60 * 60 * 1000;
/** Calls in a row while the server still reports leagues it ran out of time for. */
const OFFSEASON_FILL_MAX_CALLS = 4;
/** The fill under way, shared by every screen that reads the trades. */
let offseasonFill: Promise<boolean> | null = null;

/** Tests only: forget a fill under way. */
export const resetOffseasonFill = () => { offseasonFill = null; };

/** Asks the server to fill these leagues' offseasons. True when rows were added. */
function fillOffseason(leagueIds: string[]): Promise<boolean> {
  offseasonFill ??= (async () => {
    let added = false;
    let left = leagueIds;
    for (let call = 0; call < OFFSEASON_FILL_MAX_CALLS && left.length > 0; call++) {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) break;
      const res = await fetch("/api/grades/trades", {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ leagueIds: left }),
      });
      if (!res.ok) { log.warn("offseason fill refused", { status: res.status }); break; }
      const answer = (await res.json()) as { done?: unknown; added?: number };
      const done = new Set(Array.isArray(answer.done) ? answer.done.map(String) : []);
      if (Number(answer.added) > 0) added = true;
      // Nothing got done this call (Sleeper is down): stop asking for now.
      if (done.size === 0) break;
      setLocalStorageItem(OFFSEASON_FILLED_KEY, [...new Set([...getLocalStorageItem<string[]>(OFFSEASON_FILLED_KEY, []), ...done])]);
      left = left.filter((id) => !done.has(id));
    }
    return added;
  })().finally(() => { offseasonFill = null; });
  return offseasonFill;
}

export function useOwnerTrades(uid: string | null | undefined): { trades: OwnerTrade[]; adds: OwnerAdd[]; ready: boolean; error: string | null; at: number } {
  const [state, setState] = useState<{ uid: string | null; trades: OwnerTrade[]; adds: OwnerAdd[]; error: string | null; at: number }>({ uid: null, trades: [], adds: NO_ADDS, error: null, at: 0 });
  const chain = useLeagueChainIndex();
  const chainKey = chain.key;
  // Counts the fills that added rows: the trades are read again after one.
  const [filled, setFilled] = useState(0);
  useEffect(() => {
    if (!uid || !chain.settled) return;
    const stored = getLocalStorageItem<string[]>(OFFSEASON_FILLED_KEY, []);
    const have = new Set(Array.isArray(stored) ? stored : []);
    const missing = [...chain.leagues.keys()].filter((id) => !have.has(id));
    if (!missing.length) return;
    let run = offseasonFill;
    if (!run) {
      let last = 0;
      try { last = Number(sessionStorage.getItem(OFFSEASON_FILL_KEY)) || 0; } catch { /* no storage: ask */ }
      if (Date.now() - last <= OFFSEASON_FILL_EVERY_MS) return;
      try { sessionStorage.setItem(OFFSEASON_FILL_KEY, String(Date.now())); } catch { /* fine */ }
      run = fillOffseason(missing);
    }
    let cancelled = false;
    run.then(
      (added) => {
        if (!added) return;
        tradesCache.clear();
        if (!cancelled) setFilled((n) => n + 1);
      },
      (err: unknown) => log.warn("offseason fill failed", { err: String(err) }),
    );
    return () => { cancelled = true; };
  }, [uid, chain]);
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
  }, [uid, chainKey, filled]);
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

/**
 * One kind of hand note in finder_temp_blocks, kept on the device and saved to the account. `follows`: the notes
 * follow a league through a renewal (read through the league chain); false = only the league's current season's
 * rows are read, so they start over when it renews (the trade block: Sleeper wipes its own).
 */
function useExpiringNotes(uid: string | null | undefined, kind: string, storageKey: string, follows: boolean) {
  const [blocks, setBlocks] = useState<AskBlocks>(() => getLocalStorageItem<AskBlocks>(storageKey, {}));
  const chain = useLeagueChainIndex();
  useEffect(() => {
    if (!uid || !chain.settled) return;
    let cancelled = false;
    supabase.from("finder_temp_blocks").select("league_id, block_key, expires_at")
      .eq("user_id", uid).eq("kind", kind)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) { log.error("owner notes read failed", { kind, err: error.message }); return; }
        const next: AskBlocks = {};
        const raw = (data ?? []) as Array<{ league_id: string; block_key: string; expires_at: string }>;
        const rows = follows ? rehomeLeagueRows(raw, getLeagueChainIndex(), { oldestFirst: true }) : raw;
        for (const row of rows) {
          (next[String(row.league_id)] ??= {})[String(row.block_key)] = row.expires_at;
        }
        setBlocks(next);
        setLocalStorageItem(storageKey, next);
      });
    return () => { cancelled = true; };
  }, [uid, kind, storageKey, follows, chain.key, chain.settled]);

  const put = useCallback((leagueId: string, key: string, until: string) => {
    setBlocks((prev) => {
      const next = { ...prev, [leagueId]: { ...(prev[leagueId] ?? {}), [key]: until } };
      setLocalStorageItem(storageKey, next);
      return next;
    });
    if (!uid) return;
    supabase.from("finder_temp_blocks")
      .upsert({ user_id: uid, league_id: leagueId, kind, block_key: key, expires_at: until }, { onConflict: "user_id,league_id,kind,block_key" })
      .then(({ error }) => { if (error) log.error("owner note save failed", { kind, err: error.message }); });
  }, [uid, kind, storageKey]);

  const drop = useCallback((leagueId: string, key: string) => {
    setBlocks((prev) => {
      const league = { ...(prev[leagueId] ?? {}) };
      delete league[key];
      const next = { ...prev, [leagueId]: league };
      setLocalStorageItem(storageKey, next);
      return next;
    });
    if (!uid) return;
    // Every season of the league: a note that follows the league may sit under the id it had before a renewal.
    const ids = follows ? chainLeagueIds(getLeagueChainIndex(), leagueId) : [leagueId];
    supabase.from("finder_temp_blocks").delete()
      .eq("user_id", uid).in("league_id", ids).eq("kind", kind).eq("block_key", key)
      .then(({ error }) => { if (error) log.error("owner note remove failed", { kind, err: error.message }); });
  }, [uid, kind, storageKey, follows]);

  return { blocks, put, drop };
}

// ── Needs and the trade block (site revamp R8; lib/helpers/owners/ownerWants.ts) ──

export const OWNER_NEED_KIND = "OWNER_NEED";
export const TRADE_BLOCK_KIND = "TRADE_BLOCK";
const NEEDS_KEY = "ownerNeeds_v1";
const BLOCK_KEY = "ownerTradeBlock_v1";
/** A need's free text sits in the key after this marker. */
const NEED_NOTE = "NOTE";

/** A need noted for an owner: a one-tap ask, or free text (`need` null). */
export interface OwnerNeedNote { leagueId: string; rosterId: number; ownerId: string; need: NeedKey | null; text: string; expires: string }
/** A piece an owner has put on the block: a player's id or `pick:season-round-original roster`, with an optional asking note. */
export interface TradeBlockNote { leagueId: string; rosterId: number; ownerId: string; ref: string; note: string; expires: string }

/** "rosterId|ownerId|NEED" or "rosterId|ownerId|NOTE|free text": the owner id rides along because a team can change
 *  hands (89 of 404 did in a year), and a need is the owner's, not the roster's. */
export const ownerNeedKey = (rosterId: number, ownerId: string, need: NeedKey | null, text = "") =>
  need ? `${rosterId}|${ownerId}|${need}` : `${rosterId}|${ownerId}|${NEED_NOTE}|${text}`;
export function parseOwnerNeedKey(leagueId: string, key: string, expires: string): OwnerNeedNote | null {
  const [rid, ownerId, need, ...rest] = key.split("|");
  if (!Number.isFinite(Number(rid)) || !ownerId || !need) return null;
  if (need === NEED_NOTE) {
    const text = rest.join("|");
    return text ? { leagueId, rosterId: Number(rid), ownerId, need: null, text, expires } : null;
  }
  return isNeedKey(need) ? { leagueId, rosterId: Number(rid), ownerId, need, text: "", expires } : null;
}

/** "rosterId|ownerId|ref|asking note". */
export const tradeBlockKey = (rosterId: number, ownerId: string, ref: string, note = "") => `${rosterId}|${ownerId}|${ref}|${note}`;
export function parseTradeBlockKey(leagueId: string, key: string, expires: string): TradeBlockNote | null {
  const [rid, ownerId, ref, ...rest] = key.split("|");
  if (!Number.isFinite(Number(rid)) || !ownerId || !ref) return null;
  return { leagueId, rosterId: Number(rid), ownerId, ref, note: rest.join("|"), expires };
}

const parseAll = <T,>(blocks: AskBlocks, parse: (leagueId: string, key: string, expires: string) => T | null, now: number): T[] => {
  const out: T[] = [];
  for (const [lid, keys] of Object.entries(blocks)) {
    for (const [key, expires] of Object.entries(keys)) {
      if (!(Date.parse(expires) > now)) continue;
      const note = parse(lid, key, expires);
      if (note) out.push(note);
    }
  }
  return out;
};

export function useOwnerAsks(uid: string | null | undefined) {
  const asks = useExpiringNotes(uid, OWNER_ASK_KIND, ASKS_KEY, true);
  const needStore = useExpiringNotes(uid, OWNER_NEED_KIND, NEEDS_KEY, true);
  const blockStore = useExpiringNotes(uid, TRADE_BLOCK_KIND, BLOCK_KEY, false);
  // Read once: an expired note drops out on the next visit, not mid-screen.
  const [now] = useState(() => Date.now());

  const notes = useMemo<OwnerAskNote[]>(() => {
    const out: OwnerAskNote[] = [];
    for (const [lid, keys] of Object.entries(asks.blocks)) {
      for (const [key, expires] of Object.entries(keys)) {
        const note = parseOwnerAskKey(lid, key, expires);
        if (note) out.push(note);
      }
    }
    return out;
  }, [asks.blocks]);
  const needs = useMemo(() => parseAll(needStore.blocks, parseOwnerNeedKey, now), [needStore.blocks, now]);
  const block = useMemo(() => parseAll(blockStore.blocks, parseTradeBlockKey, now), [blockStore.blocks, now]);

  const { put: putAsk, drop: dropAsk } = asks;
  const addAsk = useCallback((leagueId: string, rosterId: number, kind: OwnerAskKind, ref: string) => {
    putAsk(leagueId, ownerAskKey(rosterId, kind, ref), addDays(kind === "move" ? OWNER_MODEL.asks.moveDays : OWNER_MODEL.asks.positionDays));
  }, [putAsk]);
  const removeAsk = useCallback((leagueId: string, rosterId: number, kind: OwnerAskKind, ref: string) => {
    dropAsk(leagueId, ownerAskKey(rosterId, kind, ref));
  }, [dropAsk]);

  const { put: putNeed, drop: dropNeed } = needStore;
  /** Notes a need (or free text, `need` null) for the owner of a roster; noting it again restarts its days. */
  const addNeed = useCallback((leagueId: string, rosterId: number, ownerId: string, need: NeedKey | null, text = "") => {
    const clean = text.replace(/\|/g, "/").trim().slice(0, 140);
    if (!need && !clean) return;
    putNeed(leagueId, ownerNeedKey(rosterId, ownerId, need, clean), addDays(need ? needDays(need) : NEED_DAYS));
  }, [putNeed]);
  const removeNeed = useCallback((leagueId: string, rosterId: number, ownerId: string, need: NeedKey | null, text = "") => {
    dropNeed(leagueId, ownerNeedKey(rosterId, ownerId, need, text));
  }, [dropNeed]);

  const { put: putBlock, drop: dropBlock } = blockStore;
  /** Puts a piece on an owner's block until `until` (lib/helpers/owners/ownerWants.ts blockUntil); a new asking
   *  note replaces the old one. */
  const setBlock = useCallback((leagueId: string, rosterId: number, ownerId: string, ref: string, until: number, note = "", oldNote: string | null = null) => {
    const clean = note.replace(/\|/g, "/").trim().slice(0, 140);
    if (oldNote != null && oldNote !== clean) dropBlock(leagueId, tradeBlockKey(rosterId, ownerId, ref, oldNote));
    putBlock(leagueId, tradeBlockKey(rosterId, ownerId, ref, clean), new Date(until).toISOString());
  }, [putBlock, dropBlock]);
  const removeBlock = useCallback((leagueId: string, rosterId: number, ownerId: string, ref: string, note = "") => {
    dropBlock(leagueId, tradeBlockKey(rosterId, ownerId, ref, note));
  }, [dropBlock]);

  return { notes, addAsk, removeAsk, needs, addNeed, removeNeed, block, setBlock, removeBlock };
}

// ── The book ─────────────────────────────────────────────────

const NO_PLAYERS: Record<string, OwnerPlayerInfo> = {};
const NO_VALUES: Record<string, number> = {};
const NO_DRAFTS: DraftToRead[] = [];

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
  /** Each league's own dynasty values (ownerBook.ts leagueValues): what belongs to one league is read on them. */
  leagueValues?: Readonly<Record<string, Readonly<Record<string, number>>>>;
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
  const { leagueOverviewData, players, values, leagueValues, myOwnerId, attempts, notes, odds, detailLeagueIds, pickValues } = input;
  const detailKey = (detailLeagueIds ?? []).join(",");
  // A book that grades trades counts a pick whose draft is over as the player taken with it: the finished rookie
  // drafts those picks were used in, read once per device (useDraftSelections). Until a draft is read its picks are
  // priced as picks, so on a device's first visit the grades settle a moment after they first show.
  const gradesTrades = !!pickValues && Object.keys(pickValues).length > 0;
  const drafts = useMemo(() => (gradesTrades && ready ? draftsToRead(leagueOverviewData, trades) : NO_DRAFTS), [gradesTrades, ready, leagueOverviewData, trades]);
  const selections = useDraftSelections(drafts);
  const pickPlayer = useMemo(() => (drafts.length ? pickPlayerLookup(drafts, selections) : undefined), [drafts, selections]);
  const book = useMemo(() => {
    if (!ready) return null;
    const leagues = overviewLeagues(leagueOverviewData);
    if (!leagues.length) return null;
    const teamsOf = new Map(leagues.map((l) => [l.leagueId, l.rosters.length]));
    return buildOwnerBook({
      leagues, trades, adds, lineupWeeks, now: at, players, values, leagueValues, odds, attempts, notes, myOwnerId: myOwnerId ?? null,
      detailLeagues: new Set(detailKey ? detailKey.split(",") : []),
      pickValue: pickValues && Object.keys(pickValues).length ? (pick, leagueId) => pickValueToday(pickValues, pick, teamsOf.get(leagueId) ?? 12) : undefined,
      pickPlayer,
    });
  }, [ready, trades, adds, lineupWeeks, at, leagueOverviewData, players, values, leagueValues, odds, attempts, notes, myOwnerId, detailKey, pickValues, pickPlayer]);
  return { book, ready, error };
}
