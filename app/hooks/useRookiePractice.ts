"use client";
// ============================================================
// The Live Draft Board's practice rookie draft, as the board reads it (practice draft plan P3, 2026-12-12).
// ============================================================
// hooks/usePracticeRookie.ts keeps the practice (this browser only); the engine is lib/helpers/practiceRookie.ts.
// This hook stands between them and the board:
//
//   the offer    what a practice of the selected league's next rookie draft would be (its real picks of the class and
//                who holds them; Sleeper's order when it is set, else the app's projected order, else the standings),
//                the market the room would draft off, and why one can't begin when it can't.
//   the board    a practice under way as the Live Draft Board reads a draft: the draft, its picks, the grid's cells,
//                who is gone, the predictions for the picks to come, Top Available.
//   the run      the room's picks since his last one, each with his place among those left, the chance the room gave
//                it, and whether it was the board's predicted pick.
//
// The real draft, its picks, the saved set picks, draft night, alerts and saved drafts never see a practice: the app's
// own values stay the real ones and the Draft screen swaps these in for the board alone (P4 widens it).
// A real draft that has started always wins: the practice is set aside and the board follows the draft.
// ============================================================
import { useCallback, useMemo, useState } from "react";
import { CURRENT_YEAR } from "../../lib/helpers";
import { isDraftedRookie, sameRookie, type draftBoardRookies, type unionRookies } from "../../lib/helpers/draftBoard";
import { marketPlaces, predictDraftPicks, type OwnerPickSignal } from "../../lib/helpers/draftPrediction";
import { normalizeRookieName } from "../../lib/helpers/formatting";
import { draftStage, draftedKeys } from "../../lib/helpers/myDrafts";
import type { PracticeVariance } from "../../lib/helpers/practiceDraft";
import {
  rookieBoardPredictions, rookiePracticeBoardPicks, rookiePracticeClock, rookiePracticeDraft, rookiePracticeFits, rookiePracticeMarket,
  rookiePracticeMarketOrder, rookiePracticePlan, rookiePracticePool, rookiePracticeSetup, rookiePracticeSinceMine, rookiePracticeSleeperPicks,
  type RookieDraftType, type RookieOrderSource, type RookiePracticeClock, type RookiePracticePlan, type RookiePracticePlayer,
} from "../../lib/helpers/practiceRookie";
import { rookieMarketValue } from "../../lib/helpers/rookiePool";
import { newPracticeSeed } from "../../hooks/usePracticeStartup";
import type { UsePracticeRookieReturn } from "../../hooks/usePracticeRookie";
import type {
  AugmentedPick, DraftPoolRanks, DynamicPickValue, PredictedPick, RookieBoardPlayer, SleeperDraft, SleeperDraftPick, SleeperLeague,
  SleeperPlayer, SleeperRoster,
} from "../../lib/types";
import { networkConsensusPicks } from "./useDraftPredictions";

/** What the room would draft off, for the offer's wording. */
export interface RookiePracticeMarketRead {
  /** Rookies of the class the market reads at all. */
  read: number;
  /** Of those, the ones with a FantasyCalc value or a Sleeper ADP. */
  valued: number;
  /** The user's network consensus is the order (its compile is big enough and is this class's). */
  consensus: boolean;
}

export interface RookiePracticeOffer {
  /** The class. */
  season: string | null;
  /** The practice that would be begun (null: there is none to begin; `why` says). */
  plan: RookiePracticePlan | null;
  /** Why a practice can't begin (null: it can). */
  why: string | null;
  market: RookiePracticeMarketRead;
  /** The draft's picks, and how many of them are the user's. */
  picks: number;
  myPicks: number;
}

/** A practice under way as the Live Draft Board reads a draft. */
export interface RookiePracticeBoard {
  draftSettings: SleeperDraft;
  draftPicks: SleeperDraftPick[];
  allPicks: AugmentedPick[];
  draftedPlayerIds: Set<string>;
  predictedDraftPicks: Record<string, PredictedPick>;
  draftPoolRanks: DraftPoolRanks;
  boardRookies: RookieBoardPlayer[];
  myPickList: RookieBoardPlayer[];
  topAvailableRookies: RookieBoardPlayer[];
  /** The team in each board column, column 1 first. */
  headerNames: string[];
  clock: RookiePracticeClock;
}

/** One of the room's picks since his last. */
export interface RookieRunPick {
  pickNo: number;
  slot: string;
  team: string;
  name: string;
  pos: string;
  /** His place among those left on the market when he went. */
  place: number;
  /** The chance the room gave the pick. */
  chance: number | null;
  /** The manager took him in `took` of his `of` other rookie drafts of the class. */
  took: { took: number; of: number } | null;
  /** The board's predicted pick at that moment; null when this was it. */
  boardSaid: string | null;
}

export interface RookiePracticeInfo {
  season: string;
  teams: number;
  rounds: number;
  type: RookieDraftType;
  orderSource: RookieOrderSource;
  variance: PracticeVariance;
  picksMade: number;
  myPicksMade: number;
  /** The room's picks so far, and how many were the board's predicted pick one pick ahead. */
  roomPicks: number;
  boardHits: number;
  /** Other managers with a real rookie draft of the class read. */
  managersRead: number;
}

export interface RookiePracticeChoiceInput {
  seat: number | null;
  type: RookieDraftType;
  variance: PracticeVariance;
}

export interface RookiePracticeView {
  /** The league is loaded and has a team of the user's: there is something to say. */
  ready: boolean;
  /** No practice under way: what one would be. */
  offer: RookiePracticeOffer | null;
  /** A practice is kept but not shown, and why. */
  setAside: string | null;
  /** A practice under way. */
  board: RookiePracticeBoard | null;
  info: RookiePracticeInfo | null;
  run: RookieRunPick[];
  /** Why his last pick couldn't be made. */
  note: string | null;
  begin: (choice: RookiePracticeChoiceInput) => void;
  /** His pick, from the board's lists. */
  draft: (r: Pick<RookieBoardPlayer, "player_id" | "name">) => void;
  runRoom: (to: "one" | "mine" | "end", seat?: "user" | "room") => void;
  back: (to: "myLast" | "one") => void;
  restart: (newRoom: boolean) => void;
  setVariance: (v: PracticeVariance) => void;
  end: () => void;
  /** P4: the picks still to come and who holds them, for Move a pick (null with no practice under way). */
  moves: RookiePracticeMoves | null;
  /** A pick still to come moved to another team by hand. Returns why not, or null when moved. */
  movePick: (pickNo: number, toRosterId: number) => string | null;
}

/** What Move a pick reads (P4). */
export interface RookiePracticeMoves {
  picks: { pickNo: number; slot: string; holder: number }[];
  /** Picks held by a team other than the one they came from. */
  moved: { slot: string; from: number; to: number }[];
  teams: number[];
  /** "You", or the team's name. */
  teamName: (rosterId: number) => string;
}

const NO_SIGNALS: ReadonlyMap<number, OwnerPickSignal> = new Map();
const NO_NAME_IDS: ReadonlyMap<string, string> = new Map();
const NO_MARKET: { market: RookieBoardPlayer[]; read: number; valued: number; consensus: boolean } = { market: [], read: 0, valued: 0, consensus: false };

/** A pool's key for one of the board's rookies: by Sleeper id, else by name. */
function poolKeys(pool: readonly RookiePracticePlayer[]): (r: Pick<RookieBoardPlayer, "player_id" | "name">) => string | null {
  const byId = new Map<string, string>(), byName = new Map<string, string>();
  for (const p of pool) {
    if (p.player_id && !byId.has(p.player_id)) byId.set(p.player_id, p.key);
    const n = normalizeRookieName(p.name);
    if (n && !byName.has(n)) byName.set(n, p.key);
  }
  return (r) => (r.player_id ? byId.get(String(r.player_id)) : undefined) ?? byName.get(normalizeRookieName(r.name)) ?? null;
}

export function useRookiePractice({
  store, boardOpen, userId, selectedLeague, leagueReady, rosters, users, allPicks, players,
  draftSettings, selectedLeagueRookieDraft, classYear, marketPool, boardRookies, myPickList, unvaluedRookieValue,
  leagueAdjustedFcValues, consensusCurrentYear, dynamicPickValues, ownerSignals,
}: {
  /** The league's kept practice (hooks/usePracticeRookie.ts). */
  store: UsePracticeRookieReturn;
  /** The Live Draft Board is the screen open: nothing is worked out otherwise. */
  boardOpen: boolean;
  userId: string | null;
  selectedLeague: SleeperLeague | null;
  /** The rosters and picks held are the selected league's (not the league before a switch). */
  leagueReady: boolean;
  rosters: SleeperRoster[];
  /** Roster id (and owner id) → the team's name. */
  users: Record<string, string>;
  allPicks: AugmentedPick[];
  players: Record<string, SleeperPlayer>;
  /** The draft the Live Draft Board last read, and the league's rookie draft of this season: either may be another
   *  league's or none. */
  draftSettings: SleeperDraft | null;
  selectedLeagueRookieDraft: SleeperDraft | null;
  /** The class the user's board is on (null until it settles). */
  classYear: number | null;
  /** The market's rookies of the board's class and the board's prospects it doesn't list. */
  marketPool: ReturnType<typeof unionRookies>;
  boardRookies: ReturnType<typeof draftBoardRookies>;
  myPickList: ReturnType<typeof unionRookies>;
  /** A rookie FantasyCalc hasn't valued: the pick value at his consensus big board place (simRookies.ts). */
  unvaluedRookieValue: (r: Pick<RookieBoardPlayer, "player_id" | "name">) => number;
  leagueAdjustedFcValues: Record<string, number>;
  consensusCurrentYear: { rows: Array<{ player_name: string; avg_pick_no: number }>; draftCount: number } | null;
  /** Where the app projects each team to pick (`season-round-roster_id`). */
  dynamicPickValues: Record<string, DynamicPickValue>;
  /** The other managers' real rookie drafts of `season`, as the board's predictions read them. */
  ownerSignals: { signals: ReadonlyMap<number, OwnerPickSignal>; nameIds: ReadonlyMap<string, string>; season: string | null };
}): RookiePracticeView {
  const [note, setNote] = useState<string | null>(null);
  const leagueId = selectedLeague?.league_id ?? null;
  const session = store.session;
  const active = boardOpen && leagueReady && !!leagueId && !!userId;

  const myRosterId = useMemo(() => {
    if (!userId) return null;
    const r = rosters.find((x) => x.owner_id === userId || (x.co_owners ?? []).includes(userId));
    return r ? Number(r.roster_id) : null;
  }, [rosters, userId]);

  // The league's rookie drafts the app holds: the board's read and loadRoster's, when they are this league's.
  const leagueDrafts = useMemo(
    () => [draftSettings, selectedLeagueRookieDraft].filter((d): d is SleeperDraft => !!d && d.league_id === leagueId),
    [draftSettings, selectedLeagueRookieDraft, leagueId],
  );

  // What a practice would be. `fit` leaves the board's class out: a practice under way goes by the league alone.
  const plans = useMemo(() => {
    if (!active) return null;
    const season = [...new Set(allPicks.map((p) => String(p.season)))].sort()[0] ?? null;
    const projected = new Map<number, number>();
    for (const r of rosters) {
      const slot = season ? dynamicPickValues[`${season}-1-${r.roster_id}`]?.expectedSlot : undefined;
      if (typeof slot === "number" && Number.isFinite(slot)) projected.set(Number(r.roster_id), slot);
    }
    // A projection is an order only when it puts every team in a place of its own.
    const projectedWhole = projected.size === rosters.length && new Set(projected.values()).size === rosters.length;
    const byRecord = [...rosters].sort((a, b) =>
      (a.settings?.wins ?? 0) - (b.settings?.wins ?? 0) || (a.settings?.fpts ?? 0) - (b.settings?.fpts ?? 0) || a.roster_id - b.roster_id);
    const standing = new Map(byRecord.map((r, i) => [Number(r.roster_id), i + 1]));
    const input = {
      picks: allPicks, rosters, myRosterId, drafts: leagueDrafts, leagueDraftRounds: selectedLeague?.settings?.draft_rounds ?? null,
      projectedSlot: projectedWhole ? (rid: number) => projected.get(rid) ?? null : undefined,
      standingRank: (rid: number) => standing.get(rid) ?? null,
    };
    return { offer: rookiePracticePlan({ ...input, boardClass: classYear }), fit: rookiePracticePlan({ ...input, boardClass: null }) };
  }, [active, allPicks, rosters, myRosterId, leagueDrafts, selectedLeague?.settings?.draft_rounds, dynamicPickValues, classYear]);

  // The market a practice would be begun on: the board's market with a rookie FantasyCalc hasn't valued at his
  // consensus big board place, and nobody in his board's order.
  const market = useMemo(() => {
    if (!active || session) return NO_MARKET;
    const { active: consensus, byName } = networkConsensusPicks(classYear != null && String(classYear) === CURRENT_YEAR ? consensusCurrentYear : null);
    const fc = (r: RookieBoardPlayer) => rookieMarketValue(r, leagueAdjustedFcValues);
    const ordered = rookiePracticeMarketOrder(marketPool, {
      valueOf: (r) => fc(r) || unvaluedRookieValue(r),
      consensusPickOf: (r) => byName[normalizeRookieName(r.name)],
      consensusActive: consensus,
    });
    const valued = marketPool.filter((r) => fc(r) > 0 || (typeof r.adp === "number" && r.adp < 9999)).length;
    return { ...ordered, valued, consensus };
  }, [active, session, classYear, consensusCurrentYear, leagueAdjustedFcValues, marketPool, unvaluedRookieValue]);

  // A real draft of this league that has started: the board is its, and a practice waits.
  const realLive = leagueDrafts.some((d) => draftStage(d.status) === "live");
  const fits = !!session && !!plans?.fit.ok
    && rookiePracticeFits(session.state.setup, { season: plans.fit.plan.season, rosterIds: rosters.map((r) => Number(r.roster_id)), myRosterId });
  const on = active && !!session && fits && !realLive;
  const setAside = !active || !session || on ? null
    : realLive ? "This league's real draft is under way, so the board follows it and the practice kept here is set aside."
      : plans && !plans.fit.ok ? `${plans.fit.why} The practice kept here is set aside.`
        : "The practice kept here no longer fits this league (its class, its teams or your team changed).";

  const offer = useMemo((): RookiePracticeOffer | null => {
    if (!active || !plans || session || realLive) return null;
    const read = { read: market.read, valued: market.valued, consensus: market.consensus };
    if (!plans.offer.ok) return { season: null, plan: null, why: plans.offer.why, market: read, picks: 0, myPicks: 0 };
    const plan = plans.offer.plan;
    const picks = plan.teams * plan.rounds;
    const setup = rookiePracticeSetup(plan, { seed: 0, leagueId: leagueId ?? "" });
    const myPicks = setup.order.filter((o) => o.rosterId === plan.myRosterId).length;
    const why = classYear == null ? "Reading which class your board is on…"
      : market.read < picks
        ? `The market reads ${market.read} rookie${market.read === 1 ? "" : "s"} of the ${plan.season} class and this draft has ${picks} picks. Until FantasyCalc and Sleeper list the class, the room drafts off the consensus big board: upload one in Scouting (Big Board, Consensus board).`
        : null;
    return { season: plan.season, plan, why, market: read, picks, myPicks };
  }, [active, plans, session, realLive, market, classYear, leagueId]);

  const signals = on && session && ownerSignals.season === session.state.setup.season ? ownerSignals.signals : NO_SIGNALS;
  const nameIds = on && session && ownerSignals.season === session.state.setup.season ? ownerSignals.nameIds : NO_NAME_IDS;

  const teamName = useCallback((rid: number): string => users[String(rid)] || `Team ${rid}`, [users]);

  const board = useMemo((): RookiePracticeBoard | null => {
    if (!on || !session) return null;
    const { state, pool } = session;
    const { setup } = state;
    const keyOf = poolKeys(pool);
    const poolByKey = new Map(pool.map((p) => [p.key, p]));
    const draftPicks = rookiePracticeSleeperPicks(state, pool, userId ?? "");
    const nameOfPlayer = (id: string): string | undefined => players[id]?.full_name ?? poolByKey.get(id)?.name;
    const draftedPlayerIds = draftedKeys(draftPicks, nameOfPlayer);
    const marketList = rookiePracticeMarket(pool);
    // His lists as they are today, kept to the practice's pool (it holds the market as it stood when begun), then
    // whoever of the pool has left them since.
    const inPool = (r: RookieBoardPlayer) => keyOf(r) != null;
    const mine = boardRookies.filter(inPool);
    const listed = myPickList.filter(inPool);
    const seen = new Set(listed.map((r) => keyOf(r)));
    const practiceList = [...listed, ...marketList.filter((r) => !seen.has(keyOf(r)))];
    const predictedDraftPicks = predictDraftPicks({
      numTeams: setup.teams, numRounds: setup.rounds,
      slotOwner: new Map(setup.order.map((o) => [o.slot, o.rosterId])),
      mySlots: new Set(setup.order.filter((o) => o.rosterId === setup.myRosterId).map((o) => o.slot)),
      madeByPickNo: new Map(draftPicks.map((p) => [Number(p.pick_no), p])),
      nameOfPlayer, market: marketList, myList: practiceList,
      boardRankOf: (r) => mine.find((b) => sameRookie(b, r))?.boardRank ?? 0,
      setPicks: {}, drafted: draftedPlayerIds, signals, nameIds,
    });
    return {
      draftSettings: rookiePracticeDraft(state), draftPicks, allPicks: rookiePracticeBoardPicks(setup), draftedPlayerIds,
      predictedDraftPicks, draftPoolRanks: marketPlaces(marketList), boardRookies: mine, myPickList: practiceList,
      topAvailableRookies: mine.filter((r) => !isDraftedRookie(r, draftedPlayerIds)).slice(0, 10),
      headerNames: setup.columns.map(teamName), clock: rookiePracticeClock(state),
    };
  }, [on, session, userId, players, boardRookies, myPickList, signals, nameIds, teamName]);

  const read = useMemo((): { info: RookiePracticeInfo; run: RookieRunPick[] } | null => {
    if (!on || !session) return null;
    const { state, pool } = session;
    const { setup } = state;
    const poolByKey = new Map(pool.map((p) => [p.key, p]));
    const said = rookieBoardPredictions(state, pool, { signals, nameIds });
    let roomPicks = 0, boardHits = 0;
    state.picks.forEach((p, i) => { if (p.by === "room") { roomPicks++; if (said[i] === p.key) boardHits++; } });
    const from = rookiePracticeSinceMine(state.picks);
    const run = state.picks.slice(from).map((p, j): RookieRunPick => {
      const i = from + j;
      const player = poolByKey.get(p.key);
      const saidKey = said[i];
      return {
        pickNo: p.pickNo, slot: setup.order[i]?.slot ?? String(p.pickNo), team: teamName(p.rosterId), name: player?.name ?? p.key,
        pos: player?.position ?? "", place: p.place, chance: p.chance, took: p.took ?? null,
        boardSaid: saidKey && saidKey !== p.key ? poolByKey.get(saidKey)?.name ?? null : null,
      };
    });
    return {
      info: {
        season: setup.season, teams: setup.teams, rounds: setup.rounds, type: setup.type, orderSource: setup.orderSource, variance: setup.variance,
        picksMade: state.picks.length, myPicksMade: state.picks.filter((p) => p.by === "me").length, roomPicks, boardHits,
        managersRead: signals.size,
      },
      run,
    };
  }, [on, session, signals, nameIds, teamName]);

  const offerPlan = offer && !offer.why ? offer.plan : null;
  const { begin: storeBegin, take, run: storeRun, back: storeBack, restart: storeRestart, setVariance: storeVariance, end: storeEnd } = store;
  const begin = useCallback((choice: RookiePracticeChoiceInput) => {
    if (!offerPlan || !leagueId) return;
    setNote(null);
    storeBegin(
      rookiePracticeSetup(offerPlan, { seed: newPracticeSeed(), leagueId, seat: choice.seat, type: choice.type, variance: choice.variance, startedAt: Date.now() }),
      rookiePracticePool(market.market),
    );
  }, [offerPlan, leagueId, market.market, storeBegin]);
  const draft = useCallback((r: Pick<RookieBoardPlayer, "player_id" | "name">) => {
    if (!session) return;
    const key = poolKeys(session.pool)(r);
    setNote(key ? take(key) : `${r.name} isn't in this practice's pool: it keeps the market as it stood when the practice began. End it and start another to pick up today's.`);
  }, [session, take]);
  const runRoom = useCallback((to: "one" | "mine" | "end", seat: "user" | "room" = "user") => {
    setNote(null);
    storeRun(to, seat, { signals, nameIds });
  }, [storeRun, signals, nameIds]);
  const back = useCallback((to: "myLast" | "one") => { setNote(null); storeBack(to); }, [storeBack]);
  const restart = useCallback((newRoom: boolean) => { setNote(null); storeRestart(newRoom); }, [storeRestart]);
  const end = useCallback(() => { setNote(null); storeEnd(); }, [storeEnd]);
  const movePick = store.movePick;

  // P4: Move a pick: the picks still to come, who holds each, and the ones held away from where they came from.
  const moves = useMemo((): RookiePracticeMoves | null => {
    if (!on || !session) return null;
    const { setup, picks } = session.state;
    const made = new Set(picks.map((p) => p.pickNo));
    const mine = setup.myRosterId;
    return {
      picks: setup.order.filter((o) => !made.has(o.pickNo)).map((o) => ({ pickNo: o.pickNo, slot: o.slot, holder: o.rosterId })),
      moved: setup.order.filter((o) => o.fromRosterId != null && o.fromRosterId !== o.rosterId).map((o) => ({ slot: o.slot, from: o.fromRosterId!, to: o.rosterId })),
      teams: [...new Set(setup.columns)],
      teamName: (rid) => (rid === mine ? "You" : teamName(rid)),
    };
  }, [on, session, teamName]);

  return useMemo((): RookiePracticeView => ({
    ready: active && myRosterId != null, offer, setAside, board, info: read?.info ?? null, run: read?.run ?? [], note: on ? note : null,
    begin, draft, runRoom, back, restart, setVariance: storeVariance, end, moves, movePick,
  }), [active, myRosterId, offer, setAside, board, read, on, note, begin, draft, runRoom, back, restart, storeVariance, end, moves, movePick]);
}
