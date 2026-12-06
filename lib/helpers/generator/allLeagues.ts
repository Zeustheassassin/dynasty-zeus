// ============================================================
// The all-leagues board (stage 28 of the 2026-11-30 Trade Finder rework
// plan): the Finder's board for every league the user is in, one league at a
// time, merged into one list. Pure: hooks/useAllLeagueBoards.ts runs it.
//
// Each league is read the way the Finder reads the league on screen
// (hooks/useBoardBase.ts): its Direction from the newest saved odds and the
// user's lane call, its value engine, the acceptance model's facts on each
// owner, open roster spots, the user's stances, its dues, and what the
// offer log holds back. Two differences, both because the league isn't on
// screen: values are FantasyCalc's raw prices put on the league's own
// scoring (the selected league's adjusted values are for the selected league
// only), and no league-mate trade intel goes into Direction (the selected
// league's read adds the last trades' picks in and out; every other screen
// that shows all leagues at once, the Dashboard and League Overview, leaves
// them out too).
//
// A board kept between visits is only the offers (`AllLeagueOffer`), plain
// data: enough to show a row, log it as sent with the chance the board gave
// it, and open the league to see the full card.
// ============================================================

import { leagueCrunch } from "./rosterCuts";
import { partnerFacts, type PartnerFacts } from "./partnerFacts";
import type { AugmentedPick, LeagueExpiringBlocks, LeagueMgmtRow, SleeperLeague, SleeperPlayer, SleeperRoster, SleeperDraft, SleeperTradedPick, TradeAttempt } from "../../types";
import { leagueValues } from "../scoringValue";
import { getRosterSlotSummary } from "../rosterSlots";
import { appLeagueDirections, appPicks, type DirectionOutlook, type SimOdds } from "../direction/appDirections";
import { applyLaneOverride, applyLeaving, isLeaving, type DirectionLane } from "../direction/teamDirection";
import { appValueEngine } from "../valueEngine/appEngine";
import { YOUNG_YEARS, type EngineAsset, type ValueEngine } from "../valueEngine/engine";
import { toPrediction, type AcceptPrediction } from "../acceptance/acceptanceModel";
import { leagueDues } from "./leagueDues";
import { offerMemory, type OfferMemory } from "./offerMemory";
import { keptPlayers, lowPlayers, stanceShift, type PlayerStances } from "./stances";
import { leagueLastWeek, type OwnerHolds } from "./holds";
import { AT_LIMIT_OFFERS, type SendPace } from "./sendPace";
import { tradeWindow } from "./tradeWindow";
import { rookieOnlyTaxi, type BoardInput, type BoardTrade, type TradePurpose } from "./tradeBoard";
import { pickIsUsed, pickShare, type LeagueDraftNight } from "../draftNight/draftNight";

/** At most this many offers from one league on the merged list, so one league can't fill it. */
export const ALL_LEAGUES_PER_LEAGUE = 3;
/** How long a kept board counts as fresh: older ones are rebuilt when the view opens. */
export const ALL_LEAGUES_FRESH_MS = 6 * 60 * 60 * 1000;
/** How many offers each league keeps (the merged list takes the best of them). */
export const ALL_LEAGUES_KEEP = 6;

export interface AllLeagueContext {
  /** Sleeper's player map. */
  players: Readonly<Record<string, SleeperPlayer>>;
  /** FantasyCalc's raw dynasty and redraft prices (no league's scoring applied). */
  rawDynasty: Readonly<Record<string, number>>;
  rawRedraft: Readonly<Record<string, number>>;
  pickValues: Record<string, number>;
  outlook: DirectionOutlook | null;
  week: number;
  season: number;
  /** The newest saved odds that cover every roster in the league (the user's own run or the shared week). */
  sim: (leagueId: string, rosterIds: readonly number[]) => SimOdds | null;
  /** The user's own lane call in a league, while it holds. */
  lane: (leagueId: string) => { lane: DirectionLane; until: string } | null;
  trend30?: Readonly<Record<string, number>> | null;
  draftPicks?: Readonly<Record<string, number>> | null;
  /** Completed trades between an owner and the user, every league the two share; null while the trades are read. */
  deals: (leagueId: string, rosterId: number) => number | null;
  stances: PlayerStances;
  attempts: readonly TradeAttempt[];
  discards: LeagueExpiringBlocks;
  /** Each owner's hold on one of his players, league by league (./holds.ts). Absent: none. */
  ownerHolds?: OwnerHolds;
  /** How many offers the user has sent an owner lately (./sendPace.ts): at a limit, one offer to him. Absent: none read. */
  paceOf?: (leagueId: string, rosterId: number) => SendPace;
  ignoredOwnerIds: readonly string[];
  /** The Management Hub's rows by league (undefined: not read, no dues counted). */
  mgmt?: Readonly<Record<string, LeagueMgmtRow>> | null;
  /** A league's activity grade, everything on record (null: too little to grade). A D or F league gets no offer that
   *  has the user pay dues ahead (leagueDues.ts). Absent: none read. */
  gradeOf?: (leagueId: string) => string | null;
  nflState?: { week: number; season_type: string; season: string } | null;
  /** A league's rookie draft, read for the user (draft night, stage 29): the slot premium on its picks, and the picks
   *  already made. Absent: no draft is read. */
  night?: (leagueId: string) => LeagueDraftNight | null;
  now: number;
}

export interface LeagueSource {
  league: SleeperLeague;
  rosters: SleeperRoster[];
  picks: AugmentedPick[];
  userMap: Record<string, string>;
  myRosterId: number;
  /** For the Roster Crunch (absent: today's open spots only). */
  tradedPicks?: SleeperTradedPick[];
  drafts?: SleeperDraft[];
}

export type LeagueBoardSetup =
  | { kind: "ready"; input: BoardInput; engine: ValueEngine; memory: OfferMemory; ownerName: (rosterId: number) => string; dealsKnown: boolean }
  | { kind: "closed"; deadline: number | null }
  | { kind: "unread" };

/** The value of the 32nd most valuable QB in these values: at or above it a QB is "capable" (useAcceptance's cut). */
function qbCut(players: AllLeagueContext["players"], values: Readonly<Record<string, number>>): number {
  const qbs: number[] = [];
  for (const [id, v] of Object.entries(values)) if (v > 0 && players[id]?.position === "QB") qbs.push(v);
  if (qbs.length === 0) return Infinity;
  qbs.sort((a, b) => b - a);
  return qbs[Math.min(32, qbs.length) - 1];
}

/** One league's board input, read the way the Finder reads the league on screen (see the header). */
export function leagueBoardSetup(src: LeagueSource, ctx: AllLeagueContext): LeagueBoardSetup {
  const { league, rosters, myRosterId } = src;
  const leagueId = String(league.league_id);
  const win = tradeWindow(league, ctx.nflState);
  if (!win.open) return { kind: "closed", deadline: win.deadline };
  if (rosters.length < 2) return { kind: "unread" };
  // A league with no scoring read keeps the raw prices (useAppState's rule for the league on screen).
  const scoring = league.scoring_settings;
  // Player by player from the model's lines under this league's scoring (../scoringValue.ts), as the league on
  // screen is read; the flat per-position multipliers when no lines are in.
  const priced = leagueValues({ dynasty: ctx.rawDynasty, redraft: ctx.rawRedraft, players: ctx.players, league: scoring ? league : null, teams: rosters.length, next: ctx.outlook?.next ?? null });
  const dynasty = priced.dynasty, redraft = priced.redraft;
  const rosterIds = rosters.map((r) => Number(r.roster_id));
  const base = {
    league, rosters, picks: src.picks, players: ctx.players, outlook: ctx.outlook, week: ctx.week, season: ctx.season,
    sim: ctx.sim(leagueId, rosterIds),
    dynastyValue: (id: string) => dynasty[id] ?? ctx.players[id]?.value ?? 0,
    redraftValues: redraft, pickValues: ctx.pickValues,
  };
  const directions = appLeagueDirections(base);
  if (!directions) return { kind: "unread" };
  const choice = ctx.lane(leagueId);
  const mine = directions.teams.get(myRosterId);
  if (mine) {
    const laned = choice ? applyLaneOverride(mine, choice.lane, choice.until) : mine;
    // A league marked Leaving on the Management screen: only the season in play counts (applyLeaving).
    directions.teams.set(myRosterId, isLeaving(ctx.mgmt?.[leagueId]?.commitment_status) ? applyLeaving(laned) : laned);
  }
  const engine = appValueEngine({
    ...base, directions, trend30: ctx.trend30, playoffWeekStart: league.settings?.playoff_week_start, draftPicks: ctx.draftPicks,
  });
  if (!engine) return { kind: "unread" };

  const memory = offerMemory({
    leagueId, attempts: ctx.attempts, discards: ctx.discards[leagueId] ?? null, k: engine.k,
    lastWeek: leagueLastWeek(league), ownerHolds: ctx.ownerHolds?.[leagueId] ?? null, now: ctx.now,
  });
  const cut = qbCut(ctx.players, dynasty);
  let dealsKnown = true;
  const owner = (rosterId: number) => {
    const roster = rosters.find((r) => Number(r.roster_id) === rosterId);
    const capableQbs = roster && Number.isFinite(cut)
      ? (roster.players ?? []).filter((id) => ctx.players[id]?.position === "QB" && (dynasty[id] ?? 0) >= cut).length
      : null;
    const deals = ctx.deals(leagueId, rosterId);
    if (deals == null) dealsKnown = false;
    return { deals: deals ?? 0, capableQbs };
  };
  const open = new Map<number, number>();
  for (const r of rosters) {
    const { active } = getRosterSlotSummary(league, r, ctx.players as Record<string, SleeperPlayer>);
    open.set(Number(r.roster_id), Math.max(0, active.cap - active.filled));
  }
  const myPlayers = new Set(rosters.find((r) => Number(r.roster_id) === myRosterId)?.players ?? []);
  const ignored = new Set(ctx.ignoredOwnerIds);
  const partners = rosters
    .filter((r) => Number(r.roster_id) !== myRosterId && !ignored.has(r.owner_id))
    .map((r) => Number(r.roster_id));
  const ownerName = (rosterId: number): string => {
    const roster = rosters.find((r) => Number(r.roster_id) === Number(rosterId));
    return (roster && src.userMap[roster.owner_id]) || `Team ${rosterId}`;
  };
  const night = ctx.night?.(leagueId) ?? null;
  const input: BoardInput = {
    engine, myRosterId, rosters, owner,
    // A pick already made in the league's rookie draft can't be traded any more.
    picks: appPicks(src.picks).filter((p) => !pickIsUsed(night, { season: Number(p.season), round: Number(p.round), rosterId: Number(p.roster_id) })),
    slot: night && night.reads.size > 0 ? (asset) => (asset.kind === "pick" ? pickShare(night, asset) : 0) : undefined,
    young: (id) => (ctx.players[id]?.years_exp ?? 99) <= YOUNG_YEARS,
    openSpots: (rosterId) => open.get(rosterId) ?? null,
    crunch: leagueCrunch({ league, rosters, tradedPicks: src.tradedPicks, drafts: src.drafts }, ctx.players as Record<string, SleeperPlayer>, ctx.nflState) ?? undefined,
    shift: stanceShift(ctx.stances, myPlayers, ctx.now),
    keep: keptPlayers(ctx.stances, ctx.now),
    noAsk: lowPlayers(ctx.stances, ctx.now),
    at: ctx.now,
    dues: ctx.mgmt === undefined ? undefined : leagueDues(ctx.mgmt?.[leagueId] ?? null, undefined, ctx.gradeOf?.(leagueId) ?? null),
    skip: memory.skip, avoid: memory.avoid, avoidGive: memory.avoidGive, priced: memory.priced, tweak: memory.tweak,
    taxiRookies: rookieOnlyTaxi(league),
    partners,
    partnerCap: ctx.paceOf ? (rosterId) => (ctx.paceOf!(leagueId, rosterId).limit ? AT_LIMIT_OFFERS : undefined) : undefined,
  };
  return {
    kind: "ready", input, engine, memory, ownerName,
    // Read after the board has asked about every owner (`owner` sets it).
    get dealsKnown() { return dealsKnown; },
  };
}

// ── What a kept board holds ───────────────────────────────────

export type OfferPiece =
  | { kind: "player"; id: string; name: string; pos: string; age: number | null; market: number }
  | { kind: "pick"; key: string; label: string; market: number };

export interface AllLeagueOffer {
  leagueId: string;
  leagueName: string;
  key: string;
  partnerRosterId: number;
  partnerName: string;
  give: OfferPiece[];
  get: OfferPiece[];
  chance: number;
  /** What the trade is worth to the user's team and to his, and the board's order (chance² × gain). */
  gain: number;
  theirs: number;
  score: number;
  purpose: TradePurpose;
  shape: string;
  longShot: boolean;
  /** The user's market edge with the best piece weighted (positive: the user gets more). */
  edge: number;
  /** The part of the user's gain from the coming price moves (price timing). */
  timing: number;
  /** The acceptance model's read, saved with the offer when it is logged. */
  prediction: AcceptPrediction;
  /** The other owner's standing and odds (R9; absent on boards kept from before it). */
  partner?: PartnerFacts;
  /** The user's lineup points a week from the trade: this season (the rest of it in season), then the next two. */
  mine?: [number, number, number];
  /** What the offer meets of what he said he wants (the R8 notes in the selected league only). */
  fits?: string[];
}

export interface LeagueBoardSummary {
  leagueId: string;
  leagueName: string;
  builtAt: number;
  /** The user's team there, as the board read it. */
  direction: { label: string; lane: string; targetYear: number } | null;
  /** Best first, at most ALL_LEAGUES_KEEP. */
  offers: AllLeagueOffer[];
  /** A typical offer's chance on this board. */
  typicalChance: number;
  /** Where the league's rookie draft stood when the board was built (draftStamp; absent: no draft under way). */
  stamp?: string | null;
  /** Trading is closed for the deadline (its week), or the league couldn't be read. */
  closed?: number | null;
  unread?: boolean;
}

const r4 = (x: number) => Math.round(x * 10_000) / 10_000;

export function pickLabelOf(asset: Extract<EngineAsset, { kind: "pick" }>, holderRosterId: number, ownerName: (rosterId: number) => string): string {
  const slot = asset.slot;
  const base = slot && slot.source === "set"
    ? `${asset.season} ${asset.round}.${String(Math.round(slot.slot)).padStart(2, "0")}`
    : `${asset.season} Rd ${asset.round}`;
  return Number(asset.rosterId) !== Number(holderRosterId) ? `${base} (via ${ownerName(asset.rosterId)})` : base;
}

export function offerOf(
  trade: BoardTrade, league: {
    leagueId: string; leagueName: string; myRosterId: number; ownerName: (rosterId: number) => string; dealsKnown: boolean;
    /** The league's rosters: the other owner's standing on the card. */
    rosters?: Parameters<typeof partnerFacts>[0];
  },
): AllLeagueOffer {
  const piece = (holder: number) => (a: EngineAsset): OfferPiece => a.kind === "player"
    ? { kind: "player", id: a.id, name: a.name, pos: a.pos, age: a.age, market: Math.round(a.market) }
    : { kind: "pick", key: a.key, label: pickLabelOf(a, holder, league.ownerName), market: Math.round(a.market) };
  const prediction = toPrediction(trade.accept, trade.facts);
  return {
    leagueId: league.leagueId, leagueName: league.leagueName, key: trade.key,
    partnerRosterId: trade.partnerRosterId, partnerName: league.ownerName(trade.partnerRosterId),
    give: trade.give.map(piece(league.myRosterId)), get: trade.get.map(piece(trade.partnerRosterId)),
    chance: r4(trade.chance), gain: Math.round(trade.gain.total), theirs: Math.round(trade.theirs.total), score: Math.round(trade.score * 100) / 100,
    purpose: trade.purpose, shape: trade.shape, longShot: trade.longShot,
    edge: r4(trade.read.a.market.edge), timing: Math.round(trade.gain.timing),
    prediction: league.dealsKnown ? prediction : { ...prediction, deals: -1 },
    ...(league.rosters ? { partner: partnerFacts(league.rosters, trade.partnerRosterId, trade.read.b.direction) } : {}),
    mine: trade.read.a.lineup.years.map((v) => Math.round(v * 10) / 10) as [number, number, number],
    ...(trade.wants ? { fits: [...trade.wants.fits] } : {}),
  };
}

/**
 * The merged list: every kept league's offers best first by the board's own order (chance² × gain, on the market's
 * scale in every league), at most `perLeague` from one league. `hidden`: offers the log holds back now (sent or
 * answered since the board was built).
 */
export function mergeAllLeagues(
  boards: readonly LeagueBoardSummary[],
  { limit = 20, perLeague = ALL_LEAGUES_PER_LEAGUE, hidden }: { limit?: number; perLeague?: number; hidden?: (offer: AllLeagueOffer) => boolean } = {},
): AllLeagueOffer[] {
  const all = boards.flatMap((b) => b.offers.filter((o) => !hidden?.(o)));
  all.sort((a, b) => b.score - a.score || a.leagueName.localeCompare(b.leagueName) || a.key.localeCompare(b.key));
  const taken = new Map<string, number>();
  const out: AllLeagueOffer[] = [];
  for (const o of all) {
    const n = taken.get(o.leagueId) ?? 0;
    if (n >= perLeague) continue;
    taken.set(o.leagueId, n + 1);
    out.push(o);
    if (out.length >= limit) break;
  }
  return out;
}

/** The offer as a row of the offer log, sent now from the Finder, with the board's chance (the card's own). */
export function offerAttempt(o: AllLeagueOffer): Omit<TradeAttempt, "id" | "user_id" | "attempted_at" | "resolved_at"> {
  const players = (list: readonly OfferPiece[]) => list.flatMap((p) => (p.kind === "player" ? [{ player_id: p.id, name: p.name, position: p.pos, value: p.market }] : []));
  const picks = (list: readonly OfferPiece[]) => list.flatMap((p) => (p.kind === "pick" ? [{ key: p.key, label: p.label, value: p.market }] : []));
  return {
    league_id: o.leagueId, partner_roster_id: o.partnerRosterId, partner_name: o.partnerName,
    give_players: players(o.give), give_picks: picks(o.give), receive_players: players(o.get), receive_picks: picks(o.get),
    source: "FINDER", initiated_by: "ME", status: "PENDING", counter_details: null, prediction: o.prediction,
  };
}

/**
 * Where a league's rookie draft stands, for a kept board: null with no draft under way, else its picks made. A board
 * built at another stamp is rebuilt (the user's F7: during a draft a board a few hours old is too old).
 */
export function draftStamp(night: LeagueDraftNight | null | undefined): string | null {
  if (!night || (night.row.group !== "clock" && night.row.group !== "drafting")) return null;
  return `${night.row.draftId}:${night.row.made}`;
}

/** A kept board is rebuilt when older than ALL_LEAGUES_FRESH_MS, or built before a change it reads (`since`). */
export const boardIsFresh = (b: Pick<LeagueBoardSummary, "builtAt">, now: number, since = 0): boolean =>
  now - b.builtAt < ALL_LEAGUES_FRESH_MS && b.builtAt >= since;
