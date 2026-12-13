"use client";
// ============================================================
// useAllLeagueBoards — the Finder's board in every league the user is in, one
// list (stage 28 of the 2026-11-30 Trade Finder rework plan; pure part in
// lib/helpers/generator/allLeagues.ts).
//
//   • Built league by league, owner by owner, with a tick between owners (the
//     same run as one league's board, hooks/useTradeBoard.ts), in the user's
//     Sleeper order. Nothing runs until the All leagues view is first opened.
//   • Each league's result is kept on the device (localStorage, per Sleeper
//     user) with the time it was built, so the list is there at once on the
//     next visit. A kept board older than ALL_LEAGUES_FRESH_MS, or built
//     before a stance, lane or ignore-list change, is rebuilt in the
//     background while the old one stays on screen; Rebuild redoes them all.
//   • Offers sent, answered or discarded since a board was built leave the
//     list at once (the offer log's memory, read fresh on every render).
//   • A player search (buy him wherever another owner has him, or sell him
//     wherever the user does) is a run of its own over just those leagues:
//     the board with every offer asking for him / giving him, so a league
//     shows an offer only where one fits the user's team there. Not kept.
// ============================================================
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePlayers } from "../lib/PlayersContext";
import { useValues } from "../lib/ValuesContext";
import { getLocalStorageItem, setLocalStorageItem } from "../lib/hooks/useLocalStorage";
import { activeDirectionLane } from "../lib/helpers/dispositions";
import { getSleeperLeagueOrder } from "../lib/helpers/leagueOrder";
import { oddsFromSaved, newestSim } from "../lib/helpers/direction/appDirections";
import { startTradeBoard } from "../lib/helpers/generator/tradeBoard";
import { offerMemory, type OfferMemory } from "../lib/helpers/generator/offerMemory";
import { keptPlayers, lowPlayers } from "../lib/helpers/generator/stances";
import { leagueLastWeek, type OwnerHolds } from "../lib/helpers/generator/holds";
import type { SendPace } from "../lib/helpers/generator/sendPace";
import {
  ALL_LEAGUES_FRESH_MS, ALL_LEAGUES_KEEP, boardIsFresh, draftStamp, leagueBoardSetup, offerOf,
  type AllLeagueContext, type AllLeagueOffer, type LeagueBoardSummary, type LeagueSource,
} from "../lib/helpers/generator/allLeagues";
import type { PlayerStances } from "../lib/helpers/generator/stances";
import type {
  CachedSimRow, CommittedSimsByLeague, FcTrendEntry, LeagueExpiringBlocks, LeagueMgmtData, LeagueOverviewEntry, SleeperLeague, TradeAttempt,
} from "../lib/types";
import { useDirectionOutlook, useSharedOdds } from "./useLeagueDirections";
import { useDraftCapital } from "./useDraftCapital";
import { useDraftNightState } from "../lib/DraftNightContext";

// v2 (R9): offers carry the other owner's standing and odds; boards kept before it are built again.
const STORE_PREFIX = "allLeagueBoards_v2:";
/** How many offers a player search keeps per league. */
const SEARCH_KEEP = 2;
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

export type PlayerSearch = { mode: "buy" | "sell"; playerId: string };

export interface AllLeagueBoardsArgs {
  /** The All leagues view has been opened (nothing is built before). */
  enabled: boolean;
  leagues: readonly SleeperLeague[];
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  /** The user's Sleeper id: whose roster in each league, and whose kept boards. */
  userId: string | null;
  committedSimsByLeague: CommittedSimsByLeague;
  leagueSimCache: Record<string, Record<number, CachedSimRow>>;
  attempts: readonly TradeAttempt[];
  discards: LeagueExpiringBlocks;
  stances: PlayerStances;
  /** Each owner's hold on one of his players, league by league (lib/helpers/generator/holds.ts). */
  ownerHolds?: OwnerHolds;
  /** How many offers the user has sent an owner lately (lib/helpers/generator/sendPace.ts). */
  paceOf?: (leagueId: string, rosterId: number) => SendPace;
  ignoredOwnerIds: readonly string[];
  mgmt?: LeagueMgmtData;
  /** A league's activity grade, everything on record (null: too little to grade): D or F = no dues paid ahead. */
  gradeOf?: (leagueId: string) => string | null;
  nflState?: { week: number; season_type: string; season: string } | null;
  fcTrendData?: readonly FcTrendEntry[] | null;
  /** Completed trades between an owner and the user (the owner book), null while the trades are read. */
  deals: (leagueId: string, rosterId: number) => number | null;
  search: PlayerSearch | null;
}

export interface SearchResult {
  search: PlayerSearch;
  /** Every league searched, in Sleeper order: its best offers (none = nothing fits the user's team there). */
  leagues: { leagueId: string; leagueName: string; offers: AllLeagueOffer[]; closed?: number | null }[];
  done: boolean;
}

export interface AllLeagueBoards {
  /** The kept boards, in Sleeper order. */
  boards: LeagueBoardSummary[];
  /** Offers the log holds back now (sent, answered lately, discarded): leave them off any list. */
  hidden: (offer: AllLeagueOffer) => boolean;
  /** The run under way (null when idle). */
  progress: { done: number; total: number; league: string } | null;
  /** Leagues the user is in, and how many are ready to build (rosters read). */
  leagueCount: number;
  /** Why nothing can be built yet (null: ready). */
  waiting: string | null;
  search: SearchResult | null;
  rebuild: () => void;
}

interface Stored { expiresAt: number; signature: string; boards: Record<string, LeagueBoardSummary> }

/** What every kept board was built on beyond the league itself: a change rebuilds them all. */
function signatureOf(stances: PlayerStances, lanes: Record<string, unknown>, ignored: readonly string[]): string {
  const s = Object.keys(stances).sort().map((id) => `${id}:${stances[id]?.stance}`).join(",");
  return `${s}|${JSON.stringify(lanes)}|${[...ignored].sort().join(",")}`;
}

export function useAllLeagueBoards(args: AllLeagueBoardsArgs): AllLeagueBoards {
  const { enabled, leagues, leagueOverviewData, userId, search } = args;
  const players = usePlayers();
  const { rawFcValues, rawRedraftValues, pickFcValues, directionLanes, directionClock } = useValues();
  const { week, season } = directionClock;
  const { outlook, ready: outlookReady } = useDirectionOutlook(week, enabled);
  const leagueIds = useMemo(() => leagues.map((l) => String(l.league_id)), [leagues]);
  const shared = useSharedOdds(enabled ? leagueIds : [], season, week);
  const { picks: draftPicks, ready: capitalReady } = useDraftCapital(enabled ? season : null);

  // Draft night: each league's rookie draft, and where the ones under way stand (a new pick rebuilds that league).
  // P4: a rookie practice the app follows stands in for its league's draft (the Finder follows a practice).
  const { followed: nights } = useDraftNightState();
  const draftStamps = useMemo(() => [...nights.values()].map(draftStamp).filter(Boolean).sort().join(","), [nights]);

  const storeKey = userId ? `${STORE_PREFIX}${userId}` : null;
  const signature = useMemo(() => signatureOf(args.stances, directionLanes, args.ignoredOwnerIds), [args.stances, directionLanes, args.ignoredOwnerIds]);
  // The kept boards: read from the device when the view first opens (and for another Sleeper user), then each
  // league as its new board lands.
  const onDevice = useMemo(() => (enabled && storeKey ? getLocalStorageItem<Stored | null>(storeKey, null) : null), [enabled, storeKey]);
  const [landed, setLanded] = useState<{ key: string; stored: Stored } | null>(null);
  const kept = landed && landed.key === storeKey ? landed.stored : onDevice;

  // The user's roster in each league, in Sleeper order.
  const sources = useMemo<LeagueSource[]>(() => {
    if (!userId) return [];
    const order = getSleeperLeagueOrder(leagues as SleeperLeague[]);
    const out: LeagueSource[] = [];
    for (const league of leagues) {
      const entry = leagueOverviewData[String(league.league_id)];
      if (!entry?.rosters?.length) continue;
      const mine = entry.rosters.find((r) => r.owner_id === userId || (r.co_owners ?? []).includes(userId));
      if (!mine) continue;
      out.push({ league: entry.league, rosters: entry.rosters, picks: entry.picks, userMap: entry.userMap, myRosterId: Number(mine.roster_id), tradedPicks: entry.tradedPicks, drafts: entry.drafts });
    }
    return out.sort((a, b) => (order.get(String(a.league.league_id)) ?? 0) - (order.get(String(b.league.league_id)) ?? 0));
  }, [leagues, leagueOverviewData, userId]);

  const trend30 = useMemo(() => {
    const t = args.fcTrendData;
    if (!t || t.length === 0) return null;
    const out: Record<string, number> = {};
    for (const e of t) out[e.sleeperId] = e.trend30Day;
    return out;
  }, [args.fcTrendData]);

  const haveValues = Object.keys(rawFcValues).length > 0;
  const waiting = !userId ? "Sign in to Sleeper to read your leagues."
    : sources.length === 0 ? "Reading your leagues’ rosters…"
    : !haveValues ? "Loading player values…"
    : !outlookReady || shared == null || !capitalReady ? "Reading the projection model’s saves and every league’s odds…"
    : null;

  // Everything a build reads, current at the moment it runs (a run doesn't restart because an offer was logged).
  const ctx = useMemo<AllLeagueContext | null>(() => (waiting ? null : {
    players, rawDynasty: rawFcValues, rawRedraft: rawRedraftValues, pickValues: pickFcValues, outlook, week, season,
    sim: (leagueId, rosterIds) => newestSim(rosterIds, oddsFromSaved(args.leagueSimCache[leagueId], args.committedSimsByLeague[leagueId]), shared?.[leagueId]),
    lane: (leagueId) => activeDirectionLane(directionLanes[leagueId]),
    trend30, draftPicks, deals: args.deals,
    stances: args.stances, attempts: args.attempts, discards: args.discards, ownerHolds: args.ownerHolds, paceOf: args.paceOf, ignoredOwnerIds: args.ignoredOwnerIds,
    mgmt: args.mgmt, gradeOf: args.gradeOf, nflState: args.nflState, now: 0,
    night: (leagueId) => nights.get(leagueId) ?? null,
  }), [nights, waiting, players, rawFcValues, rawRedraftValues, pickFcValues, outlook, week, season, args.leagueSimCache, args.committedSimsByLeague, shared,
    directionLanes, trend30, draftPicks, args.deals, args.stances, args.attempts, args.discards, args.ownerHolds, args.paceOf, args.ignoredOwnerIds, args.mgmt, args.gradeOf, args.nflState]);
  const ctxRef = useRef<AllLeagueContext | null>(ctx);
  const sourcesRef = useRef(sources);
  // Declared before the runs below, so a run started in the same commit reads this render's inputs.
  useEffect(() => { ctxRef.current = ctx; sourcesRef.current = sources; }, [ctx, sources]);

  const [rebuildToken, setRebuildToken] = useState(0);
  const [forceAll, setForceAll] = useState(false);
  const rebuild = useCallback(() => { setForceAll(true); setRebuildToken((t) => t + 1); }, []);
  const [progress, setProgress] = useState<AllLeagueBoards["progress"]>(null);
  const [searchResult, setSearchResult] = useState<SearchResult | null>(null);
  const runId = useRef(0);
  const ready = enabled && !waiting && !!storeKey;

  /** One league's board, owner by owner. Null when the run was dropped. */
  const buildOne = useCallback(async (
    src: LeagueSource, ctx: AllLeagueContext, live: () => boolean, extra: { keep: number; mustGet?: string[]; mustGive?: string[]; only?: number[] },
  ): Promise<LeagueBoardSummary | null> => {
    const leagueId = String(src.league.league_id);
    const base = { leagueId, leagueName: src.league.name, builtAt: ctx.now, offers: [] as AllLeagueOffer[], typicalChance: 0, direction: null };
    const setup = leagueBoardSetup(src, ctx);
    if (setup.kind === "closed") return { ...base, closed: setup.deadline };
    if (setup.kind === "unread") return { ...base, unread: true };
    const input = {
      ...setup.input, limit: extra.keep, mustGet: extra.mustGet, mustGive: extra.mustGive,
      partners: extra.only ? setup.input.partners?.filter((p) => extra.only!.includes(p)) : setup.input.partners,
    };
    const run = startTradeBoard(input);
    for (const partner of run.partners) {
      run.runPartner(partner);
      await tick();
      if (!live()) return null;
    }
    const board = run.result();
    const d = setup.engine.team(src.myRosterId)?.direction ?? null;
    return {
      ...base,
      stamp: draftStamp(ctx.night?.(leagueId)),
      direction: d ? { label: d.label, lane: d.lane, targetYear: d.targetYear } : null,
      typicalChance: Math.round(board.typicalChance * 10_000) / 10_000,
      offers: board.trades.map((t) => offerOf(t, { leagueId, leagueName: src.league.name, myRosterId: src.myRosterId, ownerName: setup.ownerName, dealsKnown: setup.dealsKnown, rosters: src.rosters })),
    };
  }, []);

  // The kept boards: rebuild the stale ones, league by league, keeping each as it lands.
  useEffect(() => {
    if (!ready || search) return;
    const id = ++runId.current;
    let cancelled = false;
    const live = () => !cancelled && id === runId.current;
    (async () => {
      await tick();
      if (!ctxRef.current || !live()) return;
      const now = Date.now();
      const keptNow = getLocalStorageItem<Stored | null>(storeKey!, null);
      const redoAll = forceAll || keptNow?.signature !== signature;
      // The old boards stay on screen while the new ones are read; each league's is replaced as it lands.
      const boards: Record<string, LeagueBoardSummary> = { ...(keptNow?.boards ?? {}) };
      const todo = sourcesRef.current.filter((s) => {
        const b = boards[String(s.league.league_id)];
        // A pick made in the league's rookie draft since the board was built makes it stale at once.
        return redoAll || !b || !boardIsFresh(b, now) || (b.stamp ?? null) !== draftStamp(ctxRef.current?.night?.(String(s.league.league_id)));
      });
      if (todo.length === 0) { setProgress(null); setForceAll(false); return; }
      for (let i = 0; i < todo.length; i++) {
        const src = todo[i];
        setProgress({ done: i, total: todo.length, league: src.league.name });
        const current = ctxRef.current;
        if (!current) return;
        const built = await buildOne(src, { ...current, now: Date.now() }, live, { keep: ALL_LEAGUES_KEEP });
        if (!built || !live()) return;
        boards[built.leagueId] = built;
        // Leagues the user has left drop off at the next save.
        const inLeagues = new Set(sourcesRef.current.map((s) => String(s.league.league_id)));
        for (const key of Object.keys(boards)) if (!inLeagues.has(key)) delete boards[key];
        const stored: Stored = { expiresAt: Date.now() + 4 * ALL_LEAGUES_FRESH_MS, signature, boards: { ...boards } };
        setLocalStorageItem(storeKey!, stored);
        setLanded({ key: storeKey!, stored });
      }
      if (live()) { setProgress(null); setForceAll(false); }
    })();
    return () => { cancelled = true; setProgress(null); };
  }, [ready, search, storeKey, signature, rebuildToken, forceAll, buildOne, draftStamps]);

  // A player search: just the leagues he is in, the board with every offer asking for him (buy) or giving him (sell).
  const searchKey = search ? `${search.mode}:${search.playerId}` : null;
  useEffect(() => {
    if (!ready || !search) return;
    const id = ++runId.current;
    let cancelled = false;
    const live = () => !cancelled && id === runId.current;
    (async () => {
      await tick();
      const ctx = ctxRef.current;
      if (!ctx || !live()) return;
      const targets = sourcesRef.current.flatMap((src) => {
        const holder = src.rosters.find((r) => (r.players ?? []).includes(search.playerId));
        if (!holder) return [];
        const mine = Number(holder.roster_id) === src.myRosterId;
        if (search.mode === "sell" ? !mine : mine) return [];
        return [{ src, holder: Number(holder.roster_id) }];
      });
      const result: SearchResult = { search, leagues: [], done: false };
      setSearchResult({ ...result });
      for (let i = 0; i < targets.length; i++) {
        const { src, holder } = targets[i];
        setProgress({ done: i, total: targets.length, league: src.league.name });
        const built = await buildOne(src, { ...ctx, now: Date.now() }, live, search.mode === "buy"
          ? { keep: SEARCH_KEEP, mustGet: [search.playerId], only: [holder] }
          : { keep: SEARCH_KEEP, mustGive: [search.playerId] });
        if (!built || !live()) return;
        result.leagues.push({ leagueId: built.leagueId, leagueName: built.leagueName, offers: built.offers, ...(built.closed !== undefined ? { closed: built.closed } : {}) });
        setSearchResult({ ...result, leagues: [...result.leagues] });
      }
      if (live()) { setProgress(null); setSearchResult({ ...result, done: true }); }
    })();
    return () => { cancelled = true; setProgress(null); };
    // `search` is read through its key: a new object for the same search doesn't start again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, searchKey, buildOne]);

  // What the log holds back now, per league (fresh on every change to the log), and the holds set since a board was
  // kept: a player of the user's held or on Want, one on Avoid or the "lower than market" list, or one an owner
  // holds, takes the offers with him off the list at once.
  const memories = useMemo(() => {
    const out = new Map<string, OfferMemory>();
    const now = Date.now();
    for (const src of sources) {
      const leagueId = String(src.league.league_id);
      out.set(leagueId, offerMemory({
        leagueId, attempts: args.attempts, discards: args.discards[leagueId] ?? null, k: 1.45,
        lastWeek: leagueLastWeek(src.league), ownerHolds: args.ownerHolds?.[leagueId] ?? null, now,
      }));
    }
    return out;
  }, [sources, args.attempts, args.discards, args.ownerHolds]);
  const marks = useMemo(() => { const now = Date.now(); return { kept: keptPlayers(args.stances, now), low: lowPlayers(args.stances, now) }; }, [args.stances]);
  const hidden = useCallback((o: AllLeagueOffer) => {
    const memory = memories.get(o.leagueId);
    if (memory?.skip.has(o.key)) return true;
    if (o.give.some((p) => p.kind === "player" && marks.kept.has(p.id))) return true;
    return o.get.some((p) => p.kind === "player" && (marks.low.has(p.id) || !!memory?.avoid(o.partnerRosterId, p.id)));
  }, [memories, marks]);

  const boards = useMemo(() => {
    if (!kept) return [];
    const order = new Map(sources.map((s, i) => [String(s.league.league_id), i]));
    return Object.values(kept.boards).filter((b) => order.has(b.leagueId)).sort((a, b) => order.get(a.leagueId)! - order.get(b.leagueId)!);
  }, [kept, sources]);

  // A search's result shows only while that search is the one asked for.
  const shownSearch = searchResult && search && searchResult.search.mode === search.mode && searchResult.search.playerId === search.playerId ? searchResult : null;
  return { boards, hidden, progress, leagueCount: sources.length, waiting: enabled ? waiting : null, search: shownSearch, rebuild };
}
