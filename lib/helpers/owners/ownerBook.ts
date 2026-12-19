// ============================================================
// Owner profiles (stage 22 of the 2026-11-30 Finder rework plan): what the
// app knows about each other owner in the user's leagues, from the league
// trades the app has cached, the user's own offer log, and the asks the user
// notes by hand. Pure: the hook (hooks/useOwnerBook.ts) reads the data.
//
//   appetite     how often he trades next to a typical owner in his leagues
//                (fitted: his trades here, in his other leagues, the league's
//                pace) and the trades that means in the next 60 days
//   move chance  each player's chance of leaving in a trade within 60 days
//                (fitted: value, place on the roster, age, how he arrived,
//                the owner's appetite, the team's odds, the league's pace;
//                the number the acceptance fit should take)
//   hard to pry  his top 15 whose chance is under 0.6 of a same-value
//                player's at the same time of year (about 6 a team; held out
//                they moved 2.2% of the time against 4.2%; on the user's
//                offers it told nothing beyond the asked piece's value, so
//                it is shown, not scored)
//   asks         from his offers to the user and the user's notes: a player
//                he'll move (60 days, or until he's gone), a player / pick /
//                position he asked for (45 days, or until he trades for one)
//   lately       picks taken and given in his trades of the last 120 days
//                (display: when it and the odds disagree, the odds were right
//                70% of the time, so Direction's `likely` stays the read)
//   habits       his trades this season: how many he proposed, positions in
//                and out, the shape
//   with you     the user's offers to him and his to the user
//   grades       Grades v2 (site revamp R7, ./grades.ts): one grade for an
//                owner across the leagues the user shares with them and one
//                for a league, each overall and for the last six months, from
//                trades (most), waiver moves, lineups set and, for owners,
//                answers to the user's offers
//   results      how his trades 30+ days old turned out at today's values
//                (./tradeResults.ts): a record shown beside the grade, never
//                scored into it
//   his guys     players he holds in several of his leagues (display: owners
//                traded for one 1.08× as often as for anyone else)
// ============================================================

import { appetiteMultiplier, moveChance, relativeMove, FADE_AGE, OWNER_MODEL, type MoveInput } from "./ownerModel";
import type { TradeAttempt } from "../../types";
import { isTradeLogRow } from "../acceptance/offerLog";
import { GRADE_MODEL, gradeRead, lineupWeekTime, yearlyRate, type Grade, type GradeRead } from "./grades";
import { addResult, emptyResults, mergeResults, tradeResult, type ResultsRecord } from "./tradeResults";
import type { LineupWeekMark } from "./lineupMarks";

const DAY = 86_400_000;
export const BEHAVIOR_DAYS = 120;
const MIN_WINDOW_DAYS = 14;
const SKILL = new Set(Object.keys(FADE_AGE));

// ── Input ────────────────────────────────────────────────────

export interface OwnerTradePick { season: string; round: number; roster_id: number; owner_id: number; previous_owner_id: number; /** "1.03" once the draft order was known, else the round. */ slot?: string | null }
/** A waiver claim or free-agent pickup that added a player to a roster. */
export interface OwnerAdd { leagueId: string; at: number; rosterId: number; /** The players it put on the roster, when read. */ players?: readonly string[] }
/** One finished week of one league: who left a lineup unset (league_lineup_weeks, migration 126). */
export interface OwnerLineupWeek { leagueId: string; season: string; week: number; marks: readonly LineupWeekMark[] }
export interface OwnerTrade {
  leagueId: string;
  /** When it went through. */
  at: number;
  rosters: number[];
  /** Player id → the roster that got him / gave him up. */
  adds: Record<string, number>;
  drops: Record<string, number>;
  picks: OwnerTradePick[];
  /** Sleeper user id of whoever sent the accepted offer. */
  creator: string | null;
}
export interface OwnerLeagueInput {
  leagueId: string;
  name: string;
  rosters: Array<{ rosterId: number; ownerId: string | null; coOwners?: readonly string[] | null; players: readonly string[] }>;
  /** Owner id → display name. */
  names: Record<string, string>;
  /** When the startup draft ended (trades before it are slot swaps, not habits); 0 = none on hand. */
  startupEnd: number;
  /** When this season's league was made: the day it rolled over from last season's, or was created (its Sleeper id
   *  says when). The league year the trade results reach back to; 0 or absent = not known (six months then). */
  yearStart?: number;
}
export interface OwnerPlayerInfo { position?: string; age?: number | null; years_exp?: number | null; full_name?: string }
export type OwnerAskKind = "asked" | "move" | "position";
/** A hand-noted ask (finder_temp_blocks kind OWNER_ASK). */
export interface OwnerAskNote { leagueId: string; rosterId: number; kind: OwnerAskKind; ref: string; expires: string }

export interface OwnerBookInput {
  leagues: readonly OwnerLeagueInput[];
  trades: readonly OwnerTrade[];
  now: number;
  players: Record<string, OwnerPlayerInfo>;
  /** Market dynasty values (FantasyCalc's, what the fit was built on): what is read across leagues (the players an
   *  owner holds in several), and a league's values when `leagueValues` has none for it. */
  values: Record<string, number>;
  /**
   * A league's own dynasty values, league id → player → value (lib/helpers/scoringValue.ts leagueValues), where the
   * caller has them. What belongs to one league is read on that league's: a team's players (their order, each one's
   * move chance, hard to pry), the user's players an owner holds elsewhere, and how a trade made there turned out.
   * The League page shows these beside the league's rosters, which are on the same values (league values alignment
   * V2, 2026-12-07; the book read the market's for everything until then).
   */
  leagueValues?: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** A team's playoff odds, percent, as Direction has them (null = no reading). */
  odds?: (leagueId: string, rosterId: number) => number | null;
  attempts?: readonly TradeAttempt[];
  notes?: readonly OwnerAskNote[];
  /** The user's Sleeper id (their own teams are read too, and the user's roster in each league is found by it). */
  myOwnerId?: string | null;
  /** Leagues that get each player's move chance (the costly part). Default: every league. */
  detailLeagues?: ReadonlySet<string>;
  /** Waiver and free-agent adds (the grade's waivers part; none = the part is left out). */
  adds?: readonly OwnerAdd[];
  /** Lineups set by week (the grade's lineups part; none = the part is left out). */
  lineupWeeks?: readonly OwnerLineupWeek[];
  /** A traded pick's market value today (with `values`, turns on the trade results; 0 = unknown). */
  pickValue?: (pick: OwnerTradePick, leagueId: string) => number;
  /** The player taken with a traded pick whose draft is over (./pickSelections.ts): the trade results count the pick
   *  as him, at his value today. Null, or none given = the pick is priced by `pickValue`. */
  pickPlayer?: (pick: OwnerTradePick, leagueId: string) => string | null;
  /** Where the record of trades and adds begins, when the caller knows it (the League check reads a league's own
   *  seasons from Sleeper). Default: the first trade on hand, which is right for the account's cached record of
   *  three dozen leagues and wrong for one quiet league on its own (its one trade would start the clock). */
  recordFrom?: number;
}

// ── Output ───────────────────────────────────────────────────

export type ActivityGrade = Grade;

/** What one stretch of time holds for a team, an owner or a league, and the grade it comes to. */
export interface WindowActivity {
  /** Where the stretch begins (never before the record, or a league's startup draft). */
  from: number;
  /** Trades (a league: every trade in it). */
  trades: number;
  /** A year at this pace (a league: a team a year); null = the stretch is too short to say. */
  tradesYear: number | null;
  adds: number;
  addsYear: number | null;
  /** Finished weeks read, and how many of them the lineup was set. */
  weeks: number;
  weeksSet: number;
  lineups: number | null;
  /** The user's offers that got an answer or went unanswered (owners only), and how many were answered. */
  offers: number;
  answered: number;
  answers: number | null;
  read: GradeRead | null;
}
export interface GradeWindows { overall: WindowActivity; recent: WindowActivity }

export interface PlayerMove {
  id: string;
  value: number;
  /** Chance he leaves the team in a trade within 60 days (an open "he'll move him" ask lifts it). */
  chance: number;
  /** chance ÷ a same-value player's at the same time of year (ownerModel.ts relativeMove). */
  rel: number;
  hard: boolean;
  /** The owner's other leagues (in the user's) that have him, out of how many. */
  heldElsewhere: number;
  otherLeagues: number;
  askedToMove: boolean;
}

export interface OwnerAsk {
  kind: OwnerAskKind;
  /** Player id, a pick's label, or a position. */
  ref: string;
  /** The position it points to (a player's), when known. */
  position: string | null;
  source: "offer" | "note";
  at: number;
  until: number;
}

export interface WithUser {
  sent: number;
  accepted: number;
  countered: number;
  declined: number;
  silent: number;
  /** Offers the user knows he saw and never answered (SEEN_NO_ANSWER): a no he didn't click. */
  seen: number;
  pending: number;
  received: number;
  /** His offers the user said yes to. */
  receivedAccepted: number;
  last: number | null;
}

export interface Habits {
  /** This season's trades (since the later of mid-February, the startup draft and the first cached trade). */
  trades: number;
  proposed: number;
  /** He got fewer pieces than he gave (a consolidation) / more (a split). */
  consolidated: number;
  split: number;
  positionsIn: Record<string, number>;
  positionsOut: Record<string, number>;
  picksIn: number;
  picksOut: number;
  /** Median age now of the players he got / gave. */
  ageIn: number | null;
  ageOut: number | null;
}

export interface Lately {
  trades: number;
  picksIn: number;
  picksOut: number;
  label: "taking picks" | "paying with picks" | "even" | "quiet";
}

export interface TeamOwnerRead {
  leagueId: string;
  rosterId: number;
  ownerId: string | null;
  name: string;
  mine: boolean;
  /** Trades a year on everything on record here (null = too little record to say). */
  tradesYear: number | null;
  /** The grade on this league alone, overall; `recentGrade` = the last six months. */
  grade: ActivityGrade | null;
  recentGrade: ActivityGrade | null;
  activity: GradeWindows;
  /** His trades here 30+ days old, at today's values (empty until values and pick values are on hand). */
  results: ResultsRecord;
  /** × a typical owner in his leagues (1 = typical). */
  appetite: number;
  /** Trades expected in the next 60 days. */
  expected60: number;
  lately: Lately;
  habits: Habits;
  /** Every player worth OWNER_MODEL.hard.minValue+ (detail leagues only). */
  players: Map<string, PlayerMove>;
  hardToPry: PlayerMove[];
  /** The user's players here that this owner holds in another league (sweetener ideas; display only). */
  minesHeHolds: Array<{ id: string; held: number; of: number }>;
  asks: OwnerAsk[];
  withUser: WithUser;
  /** Completed trades between him and the user, from the league trades themselves (not the offer log): here, in
   *  every league the two share, how many of those he proposed, and when the last one went through. */
  deals: Deals;
}

export interface Deals {
  here: number;
  anywhere: number;
  proposedByHim: number;
  last: number | null;
}

export interface OwnerRead {
  ownerId: string;
  name: string;
  teams: TeamOwnerRead[];
  /** Mean of his teams' trades a year. */
  tradesYear: number | null;
  /** One grade across every league the user shares with him, overall; `recentGrade` = the last six months. */
  grade: ActivityGrade | null;
  recentGrade: ActivityGrade | null;
  activity: GradeWindows;
  results: ResultsRecord;
  withUser: WithUser;
  /** Players on 2+ of his rosters in the user's leagues, most leagues first. */
  guys: Array<{ id: string; count: number }>;
}

export interface LeagueActivity {
  leagueId: string;
  /** Trades a team a year on everything on record (null = too little record). */
  tradesPerTeamYear: number | null;
  grade: ActivityGrade | null;
  recentGrade: ActivityGrade | null;
  activity: GradeWindows;
  /** Where the league's graded trades begin (the trade results, not the grade): the league year or six months back,
   *  whichever reaches further, never before the record or the startup draft. */
  resultsFrom: number;
  /** Teams with a trade this season. */
  activeTeams: number;
  teams: number;
  trades: number;
}

export interface OwnerBook {
  /** The first cached trade: nothing before it is seen. */
  dataFrom: number | null;
  /** The book's clock (the moment its trades were read): a trade is graded once it is 30 days older than this. */
  now: number;
  team(leagueId: string, rosterId: number): TeamOwnerRead | null;
  owner(ownerId: string): OwnerRead | null;
  league(leagueId: string): LeagueActivity | null;
  /** Every team read, every league. */
  teams(): TeamOwnerRead[];
}

// ── Helpers ──────────────────────────────────────────────────

/** Mid-February: the new league year (the Super Bowl is the second Sunday of February). */
export function seasonStart(now: number): number {
  const d = new Date(now);
  const year = d.getUTCFullYear();
  const start = Date.UTC(year, 1, 15);
  return now >= start ? start : Date.UTC(year - 1, 1, 15);
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const emptyWithUser = (): WithUser => ({ sent: 0, accepted: 0, countered: 0, declined: 0, silent: 0, seen: 0, pending: 0, received: 0, receivedAccepted: 0, last: null });
function addWithUser(into: WithUser, from: WithUser): void {
  into.sent += from.sent; into.accepted += from.accepted; into.countered += from.countered; into.declined += from.declined;
  into.silent += from.silent; into.seen += from.seen; into.pending += from.pending; into.received += from.received; into.receivedAccepted += from.receivedAccepted;
  if (from.last != null) into.last = Math.max(into.last ?? 0, from.last);
}

// ── The book ─────────────────────────────────────────────────

export function buildOwnerBook(input: OwnerBookInput): OwnerBook {
  const { now, players, values } = input;
  /** The values a league's own reads are made on: its own where the caller has them, else the market's. */
  const valuesIn = (leagueId: string): Readonly<Record<string, number>> => input.leagueValues?.[leagueId] ?? values;
  const windowMs = OWNER_MODEL.windowDays * DAY, lookbackMs = OWNER_MODEL.lookbackDays * DAY;
  const tradesBy = new Map<string, OwnerTrade[]>();
  let dataFrom: number | null = null;
  const leagueById = new Map(input.leagues.map((l) => [l.leagueId, l]));
  for (const t of input.trades) {
    const lg = leagueById.get(t.leagueId);
    if (!lg || t.at > now) continue;
    dataFrom = dataFrom == null ? t.at : Math.min(dataFrom, t.at);
    if (t.at <= lg.startupEnd) continue;
    if (!tradesBy.has(t.leagueId)) tradesBy.set(t.leagueId, []);
    tradesBy.get(t.leagueId)!.push(t);
  }
  for (const list of tradesBy.values()) list.sort((a, b) => a.at - b.at);
  const from0 = input.recordFrom ?? dataFrom ?? now;

  /** A window's start once the league's startup draft and the cache's reach are counted. */
  const startOf = (lg: OwnerLeagueInput, from: number) => Math.max(from, lg.startupEnd, from0);
  const tradesIn = (lgId: string, rid: number, from: number, to: number) =>
    (tradesBy.get(lgId) ?? []).filter((t) => t.at >= from && t.at < to && t.rosters.includes(rid)).length;
  /** Trades per 60 days over [from, now); NaN when the window is too short. */
  const ownPace = (lg: OwnerLeagueInput, rid: number, from: number): number => {
    const start = startOf(lg, from);
    if (now - start < MIN_WINDOW_DAYS * DAY) return NaN;
    return tradesIn(lg.leagueId, rid, start, now) / ((now - start) / windowMs);
  };
  const leaguePace = (lg: OwnerLeagueInput, from: number): number => {
    const start = startOf(lg, from);
    if (now - start < MIN_WINDOW_DAYS * DAY || lg.rosters.length === 0) return NaN;
    let sides = 0;
    for (const t of tradesBy.get(lg.leagueId) ?? []) if (t.at >= start && t.at < now) sides += t.rosters.length;
    return (sides / lg.rosters.length) / ((now - start) / windowMs);
  };

  // Owners' teams, and which players each of an owner's rosters holds.
  const ownerTeams = new Map<string, Array<{ lg: OwnerLeagueInput; rosterId: number; players: ReadonlySet<string> }>>();
  const ownerOf = (r: OwnerLeagueInput["rosters"][number]) => r.ownerId ?? null;
  for (const lg of input.leagues) {
    for (const r of lg.rosters) {
      const o = ownerOf(r);
      if (!o) continue;
      if (!ownerTeams.has(o)) ownerTeams.set(o, []);
      ownerTeams.get(o)!.push({ lg, rosterId: r.rosterId, players: new Set(r.players) });
    }
  }
  const isMine = (r: OwnerLeagueInput["rosters"][number]) =>
    !!input.myOwnerId && (r.ownerId === input.myOwnerId || (r.coOwners ?? []).includes(input.myOwnerId));

  const season0 = seasonStart(now);
  const appetiteOf = new Map<string, number>();
  const teamKey = (lgId: string, rid: number) => `${lgId}|${rid}`;
  const appetiteFor = (lg: OwnerLeagueInput, rid: number, owner: string | null): number => {
    const key = teamKey(lg.leagueId, rid);
    const hit = appetiteOf.get(key);
    if (hit != null) return hit;
    const own = ownPace(lg, rid, now - lookbackMs);
    let value = 1;
    if (Number.isFinite(own)) {
      const recent = ownPace(lg, rid, now - windowMs);
      const others = (owner ? ownerTeams.get(owner) ?? [] : []).filter((t) => t.lg.leagueId !== lg.leagueId)
        .map((t) => ownPace(t.lg, t.rosterId, now - lookbackMs)).filter(Number.isFinite);
      const pace = leaguePace(lg, now - lookbackMs);
      value = appetiteMultiplier({
        ownPace: own, recentPace: Number.isFinite(recent) ? recent : own,
        otherPace: others.length ? others.reduce((a, b) => a + b, 0) / others.length : NaN, otherLeagues: others.length,
        leaguePace: Number.isFinite(pace) ? pace : 1,
      });
    }
    appetiteOf.set(key, value);
    return value;
  };

  // The user's log, by team.
  const attemptsBy = new Map<string, TradeAttempt[]>();
  for (const a of input.attempts ?? []) {
    const k = teamKey(String(a.league_id), Number(a.partner_roster_id));
    if (!attemptsBy.has(k)) attemptsBy.set(k, []);
    attemptsBy.get(k)!.push(a);
  }
  const notesBy = new Map<string, OwnerAskNote[]>();
  for (const n of input.notes ?? []) {
    const k = teamKey(n.leagueId, n.rosterId);
    if (!notesBy.has(k)) notesBy.set(k, []);
    notesBy.get(k)!.push(n);
  }

  // Completed trades with the user: by team, and by owner across every league the two share. Sleeper's own record,
  // so it holds whether or not the user logged the offer (and says who proposed it).
  const dealsHere = new Map<string, { n: number; byHim: number; last: number }>();
  const dealsOwner = new Map<string, { n: number; byHim: number; last: number }>();
  for (const lg of input.leagues) {
    const mine = lg.rosters.find(isMine);
    if (!mine) continue;
    const ownerByRoster = new Map(lg.rosters.map((r) => [r.rosterId, ownerOf(r)]));
    for (const t of tradesBy.get(lg.leagueId) ?? []) {
      if (!t.rosters.includes(mine.rosterId)) continue;
      for (const rid of t.rosters) {
        if (rid === mine.rosterId) continue;
        const owner = ownerByRoster.get(rid) ?? null;
        const byHim = owner != null && t.creator === owner ? 1 : 0;
        for (const [map, key] of [[dealsHere, teamKey(lg.leagueId, rid)], [dealsOwner, owner]] as const) {
          if (key == null) continue;
          const e = map.get(key) ?? { n: 0, byHim: 0, last: 0 };
          e.n++; e.byHim += byHim; e.last = Math.max(e.last, t.at);
          map.set(key, e);
        }
      }
    }
  }

  const reads = new Map<string, TeamOwnerRead>();
  const leagueActs = new Map<string, LeagueActivity>();
  const posOf = (id: string) => players[id]?.position ?? "";

  // ── Grades v2: what each window holds ──
  const G = GRADE_MODEL;
  const addsBy = new Map<string, OwnerAdd[]>();
  for (const a of input.adds ?? []) {
    if (!leagueById.has(a.leagueId) || a.at > now) continue;
    if (!addsBy.has(a.leagueId)) addsBy.set(a.leagueId, []);
    addsBy.get(a.leagueId)!.push(a);
  }
  const weeksBy = new Map<string, Array<{ at: number; marks: readonly LineupWeekMark[] }>>();
  for (const w of input.lineupWeeks ?? []) {
    if (!leagueById.has(w.leagueId)) continue;
    if (!weeksBy.has(w.leagueId)) weeksBy.set(w.leagueId, []);
    weeksBy.get(w.leagueId)!.push({ at: lineupWeekTime(w.season, w.week), marks: w.marks });
  }
  const answersFrom = Date.parse(G.answersFrom);
  const WINDOW_DAYS = { overall: G.overallDays, recent: G.sixMonthDays } as const;
  const share = (n: number, of: number, min: number) => (of >= min && of > 0 ? n / of : null);
  /** A team's window. `owner` keeps weeks a previous owner of the roster played out of his lineups. */
  const teamWindow = (lg: OwnerLeagueInput, rid: number, owner: string | null, days: number): WindowActivity => {
    const from = startOf(lg, now - days * DAY);
    const trades = tradesIn(lg.leagueId, rid, from, now + 1);
    const adds = (addsBy.get(lg.leagueId) ?? []).filter((a) => a.rosterId === rid && a.at >= from).length;
    let weeks = 0, weeksSet = 0;
    for (const w of weeksBy.get(lg.leagueId) ?? []) {
      if (w.at < from || w.at > now) continue;
      const mark = w.marks.find((m) => Number(m.r) === rid);
      if (!mark || (mark.o != null && owner != null && String(mark.o) !== owner)) continue;
      weeks++;
      if (mark.u === 0) weeksSet++;
    }
    let offers = 0, answered = 0;
    for (const a of attemptsBy.get(teamKey(lg.leagueId, rid)) ?? []) {
      const at = Date.parse(a.attempted_at);
      if (!Number.isFinite(at) || at < Math.max(from, answersFrom) || a.initiated_by !== "ME" || isTradeLogRow(a) || a.source === "PREDICTED_DECLINE") continue;
      if (a.status === "ACCEPTED" || a.status === "COUNTERED" || a.status === "DECLINED") { offers++; answered++; }
      // Seen and never answered is a no for the trade, and still an offer he didn't answer.
      else if (a.status === "NO_RESPONSE" || a.status === "SEEN_NO_ANSWER") offers++;
    }
    const w: WindowActivity = {
      from, trades, tradesYear: yearlyRate("trades", trades, from, now), adds,
      addsYear: input.adds ? yearlyRate("waivers", adds, from, now) : null,
      weeks, weeksSet, lineups: share(weeksSet, weeks, G.minLineupWeeks),
      offers, answered, answers: share(answered, offers, G.minAnswers), read: null,
    };
    w.read = gradeRead("owner", { trades: w.tradesYear, waivers: w.addsYear, lineups: w.lineups, answers: w.answers });
    return w;
  };
  const meanOf = (xs: Array<number | null>): number | null => {
    const ys = xs.filter((v): v is number => v != null);
    return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : null;
  };
  /** An owner's window across his teams: rates averaged over the teams, weeks and offers pooled. */
  const ownerWindow = (parts: readonly WindowActivity[]): WindowActivity => {
    const sum = (pick: (w: WindowActivity) => number) => parts.reduce((s, w) => s + pick(w), 0);
    const w: WindowActivity = {
      from: Math.min(...parts.map((p) => p.from)), trades: sum((p) => p.trades), tradesYear: meanOf(parts.map((p) => p.tradesYear)),
      adds: sum((p) => p.adds), addsYear: meanOf(parts.map((p) => p.addsYear)),
      weeks: sum((p) => p.weeks), weeksSet: sum((p) => p.weeksSet), lineups: null,
      offers: sum((p) => p.offers), answered: sum((p) => p.answered), answers: null, read: null,
    };
    w.lineups = share(w.weeksSet, w.weeks, G.minLineupWeeks);
    w.answers = share(w.answered, w.offers, G.minAnswers);
    w.read = gradeRead("owner", { trades: w.tradesYear, waivers: w.addsYear, lineups: w.lineups, answers: w.answers });
    return w;
  };
  const leagueWindow = (lg: OwnerLeagueInput, days: number): WindowActivity => {
    const from = startOf(lg, now - days * DAY);
    const teams = lg.rosters.length;
    let trades = 0, sides = 0;
    for (const t of tradesBy.get(lg.leagueId) ?? []) if (t.at >= from) { trades++; sides += t.rosters.length; }
    const adds = (addsBy.get(lg.leagueId) ?? []).filter((a) => a.at >= from).length;
    let weeks = 0, weeksSet = 0;
    for (const wk of weeksBy.get(lg.leagueId) ?? []) {
      if (wk.at < from || wk.at > now) continue;
      for (const mark of wk.marks) { weeks++; if (mark.u === 0) weeksSet++; }
    }
    const perTeam = (kind: "trades" | "waivers", n: number) => {
      const r = teams ? yearlyRate(kind, n, from, now) : null;
      return r == null ? null : r / teams;
    };
    const w: WindowActivity = {
      from, trades, tradesYear: perTeam("trades", sides), adds, addsYear: input.adds ? perTeam("waivers", adds) : null,
      weeks, weeksSet, lineups: share(weeksSet, weeks, G.minLineupWeeks * Math.max(1, teams)),
      offers: 0, answered: 0, answers: null, read: null,
    };
    w.read = gradeRead("league", { trades: w.tradesYear, waivers: w.addsYear, lineups: w.lineups });
    return w;
  };

  // ── Trade results: every two-team trade 30+ days old, at today's values in the league it was made in ──
  /** Where a league's graded trades begin (2026-12-19, the user: "go back either 6 months OR to the first day of the
   *  league year (the day the league was rolled over into a 2026 league from a 2025 league for example) whichever is
   *  greater"): the day this season's league was made or six months back, whichever reaches further; never before the
   *  record or the startup draft. It was the grade's two years until then. */
  const resultsFrom = (lg: OwnerLeagueInput): number => {
    const sixMonths = now - G.sixMonthDays * DAY;
    const yearStart = Number(lg.yearStart) > 0 ? Number(lg.yearStart) : sixMonths;
    return startOf(lg, Math.min(sixMonths, yearStart));
  };
  const resultsBy = new Map<string, ResultsRecord>();
  if (input.pickValue && Object.keys(values).length > 0) {
    const pickValue = input.pickValue, pickPlayer = input.pickPlayer;
    for (const [lgId, list] of tradesBy) {
      const here = valuesIn(lgId);
      // The same start the screens print as the trades' date window (./leagueTradeTable.ts gradedWindow).
      const from = resultsFrom(leagueById.get(lgId)!);
      for (const t of list) {
        if (t.at < from) continue;
        const result = tradeResult(t, { now, playerValue: (id) => Number(here[id] ?? 0), pickValue, pickPlayer });
        if (!result) continue;
        for (const rid of result.sides.keys()) {
          const key = teamKey(lgId, rid);
          if (!resultsBy.has(key)) resultsBy.set(key, emptyResults());
          addResult(resultsBy.get(key)!, result, rid);
        }
      }
    }
    for (const r of resultsBy.values()) r.trades.sort((x, y) => y.at - x.at);
  }

  for (const lg of input.leagues) {
    const list = tradesBy.get(lg.leagueId) ?? [];
    const seasonFrom = startOf(lg, season0);
    const seasonTrades = list.filter((t) => t.at >= seasonFrom);
    const pace60 = leaguePace(lg, now - lookbackMs);
    const myRoster = lg.rosters.find(isMine) ?? null;
    const detail = !input.detailLeagues || input.detailLeagues.has(lg.leagueId);
    const leagueWindows: GradeWindows = { overall: leagueWindow(lg, WINDOW_DAYS.overall), recent: leagueWindow(lg, WINDOW_DAYS.recent) };
    leagueActs.set(lg.leagueId, {
      leagueId: lg.leagueId,
      tradesPerTeamYear: leagueWindows.overall.tradesYear,
      grade: leagueWindows.overall.read?.grade ?? null,
      recentGrade: leagueWindows.recent.read?.grade ?? null,
      activity: leagueWindows,
      resultsFrom: resultsFrom(lg),
      activeTeams: new Set(seasonTrades.flatMap((t) => t.rosters)).size,
      teams: lg.rosters.length,
      trades: seasonTrades.length,
    });

    for (const r of lg.rosters) {
      const owner = ownerOf(r);
      const rid = r.rosterId;
      const mine = isMine(r);
      const myTrades = seasonTrades.filter((t) => t.rosters.includes(rid));
      const activity: GradeWindows = { overall: teamWindow(lg, rid, owner, WINDOW_DAYS.overall), recent: teamWindow(lg, rid, owner, WINDOW_DAYS.recent) };
      const tradesYear = activity.overall.tradesYear;
      const appetite = appetiteFor(lg, rid, owner);

      // Lately: picks in and out over the last BEHAVIOR_DAYS.
      const lately: Lately = { trades: 0, picksIn: 0, picksOut: 0, label: "quiet" };
      for (const t of list) {
        if (t.at < now - BEHAVIOR_DAYS * DAY || !t.rosters.includes(rid)) continue;
        lately.trades++;
        for (const p of t.picks) {
          if (Number(p.owner_id) === rid) lately.picksIn++;
          if (Number(p.previous_owner_id) === rid) lately.picksOut++;
        }
      }
      lately.label = lately.trades === 0 ? "quiet" : lately.picksIn > lately.picksOut ? "taking picks" : lately.picksIn < lately.picksOut ? "paying with picks" : "even";

      // Habits this season.
      const habits: Habits = { trades: myTrades.length, proposed: 0, consolidated: 0, split: 0, positionsIn: {}, positionsOut: {}, picksIn: 0, picksOut: 0, ageIn: null, ageOut: null };
      const agesIn: number[] = [], agesOut: number[] = [];
      for (const t of myTrades) {
        if (owner && t.creator === owner) habits.proposed++;
        let piecesIn = 0, piecesOut = 0;
        for (const [pid, to] of Object.entries(t.adds)) {
          if (Number(to) !== rid) continue;
          piecesIn++;
          const pos = posOf(pid);
          if (SKILL.has(pos)) habits.positionsIn[pos] = (habits.positionsIn[pos] ?? 0) + 1;
          const age = Number(players[pid]?.age ?? 0);
          if (age > 0) agesIn.push(age);
        }
        for (const [pid, from] of Object.entries(t.drops)) {
          if (Number(from) !== rid) continue;
          piecesOut++;
          const pos = posOf(pid);
          if (SKILL.has(pos)) habits.positionsOut[pos] = (habits.positionsOut[pos] ?? 0) + 1;
          const age = Number(players[pid]?.age ?? 0);
          if (age > 0) agesOut.push(age);
        }
        for (const p of t.picks) {
          if (Number(p.owner_id) === rid) { habits.picksIn++; piecesIn++; }
          if (Number(p.previous_owner_id) === rid) { habits.picksOut++; piecesOut++; }
        }
        if (piecesIn < piecesOut) habits.consolidated++;
        else if (piecesIn > piecesOut) habits.split++;
      }
      habits.ageIn = median(agesIn);
      habits.ageOut = median(agesOut);

      // With the user, and asks from his offers.
      const withUser = emptyWithUser();
      const asks = new Map<string, OwnerAsk>();
      const putAsk = (a: OwnerAsk) => {
        const k = `${a.kind}|${a.ref}`;
        const prev = asks.get(k);
        if (!prev || prev.at < a.at) asks.set(k, a);
      };
      const rosterSet = new Set(r.players);
      const mySet = new Set(myRoster?.players ?? []);
      const ask = OWNER_MODEL.asks;
      for (const a of attemptsBy.get(teamKey(lg.leagueId, rid)) ?? []) {
        const at = Date.parse(a.attempted_at);
        if (!Number.isFinite(at)) continue;
        withUser.last = Math.max(withUser.last ?? 0, at);
        // A completed trade logged from the Trade Log isn't an offer and its "sent by" can't be trusted on old rows:
        // `deals` counts those from the trades themselves.
        if (isTradeLogRow(a)) continue;
        if (a.initiated_by === "ME") {
          if (a.source === "PREDICTED_DECLINE") continue;
          withUser.sent++;
          if (a.status === "ACCEPTED") withUser.accepted++;
          else if (a.status === "COUNTERED") withUser.countered++;
          else if (a.status === "DECLINED") withUser.declined++;
          else if (a.status === "NO_RESPONSE") withUser.silent++;
          else if (a.status === "SEEN_NO_ANSWER") withUser.seen++;
          else if (a.status === "PENDING") withUser.pending++;
          continue;
        }
        withUser.received++;
        if (a.status === "ACCEPTED") withUser.receivedAccepted++;
        // His offer: what he offered (he'll move them) and what he asked the user for.
        for (const p of a.receive_players ?? []) {
          const until = at + ask.moveDays * DAY;
          if (until > now && rosterSet.has(String(p.player_id))) {
            putAsk({ kind: "move", ref: String(p.player_id), position: p.position || posOf(String(p.player_id)) || null, source: "offer", at, until });
          }
        }
        for (const p of a.give_players ?? []) {
          const until = at + ask.positionDays * DAY;
          if (until > now && (!myRoster || mySet.has(String(p.player_id)))) {
            putAsk({ kind: "asked", ref: String(p.player_id), position: p.position || posOf(String(p.player_id)) || null, source: "offer", at, until });
          }
        }
        for (const p of a.give_picks ?? []) {
          const until = at + ask.positionDays * DAY;
          if (until > now) putAsk({ kind: "asked", ref: p.label || p.key, position: null, source: "offer", at, until });
        }
      }
      for (const n of notesBy.get(teamKey(lg.leagueId, rid)) ?? []) {
        const until = Date.parse(n.expires);
        if (!Number.isFinite(until) || until <= now) continue;
        const days = n.kind === "move" ? ask.moveDays : ask.positionDays;
        const at = until - days * DAY;
        if (n.kind === "move" && !rosterSet.has(n.ref)) continue;
        if (n.kind === "asked" && players[n.ref] && myRoster && !mySet.has(n.ref)) continue;
        putAsk({ kind: n.kind, ref: n.ref, position: n.kind === "position" ? n.ref : posOf(n.ref) || null, source: "note", at, until });
      }
      // An ask for a position (or a player at it) closes once he has traded for one there.
      const boughtSince = (pos: string, since: number) => list.some((t) => t.at > since && t.rosters.includes(rid)
        && Object.entries(t.adds).some(([pid, to]) => Number(to) === rid && posOf(pid) === pos));
      const openAsks = [...asks.values()].filter((a) => a.kind === "move" || !a.position || !boughtSince(a.position, a.at))
        .sort((a, b) => b.at - a.at);
      const movingIds = new Set(openAsks.filter((a) => a.kind === "move").map((a) => a.ref));

      // Each player's move chance (detail leagues only).
      const movesMap = new Map<string, PlayerMove>();
      const minesHeHolds: TeamOwnerRead["minesHeHolds"] = [];
      const others = (owner ? ownerTeams.get(owner) ?? [] : []).filter((t) => t.lg.leagueId !== lg.leagueId);
      if (detail) {
        const here = valuesIn(lg.leagueId);
        const valued = r.players.map((id) => ({ id, value: Number(here[id] ?? 0) })).filter((p) => p.value > 0).sort((a, b) => b.value - a.value);
        const top = valued[0]?.value ?? 1;
        const odds = input.odds?.(lg.leagueId, rid);
        const pace = Number.isFinite(pace60) ? pace60 : 1;
        valued.forEach((p, i) => {
          const pos = posOf(p.id);
          if (p.value < OWNER_MODEL.hard.minValue || !SKILL.has(pos)) return;
          let lastIn: number | null = null;
          for (const t of list) if (t.adds[p.id] != null && Number(t.adds[p.id]) === rid) lastIn = t.at;
          const held = others.filter((t) => t.players.has(p.id)).length;
          const mi: MoveInput = {
            value: p.value, rank: i + 1, topValue: top, position: pos, age: Number(players[p.id]?.age ?? 0),
            yearsExp: Number(players[p.id]?.years_exp ?? 0),
            daysSinceTradedFor: lastIn == null ? null : (now - lastIn) / DAY,
            draftedHere: false, heldElsewhere: held, otherLeagues: others.length, appetite,
            playoffOdds: odds == null ? null : odds / 100, leaguePace: pace,
          };
          const base = moveChance(mi);
          const rel = relativeMove(mi, base);
          const askedToMove = movingIds.has(p.id);
          movesMap.set(p.id, {
            id: p.id, value: p.value, chance: askedToMove ? Math.min(0.9, base * ask.moveLift) : base, rel,
            hard: !askedToMove && i < OWNER_MODEL.hard.top && rel < OWNER_MODEL.hard.rel,
            heldElsewhere: held, otherLeagues: others.length, askedToMove,
          });
        });
        if (!mine && myRoster) {
          for (const id of myRoster.players) {
            const held = others.filter((t) => t.players.has(id)).length;
            if (held > 0 && Number(here[id] ?? 0) > 0) minesHeHolds.push({ id, held, of: others.length });
          }
          minesHeHolds.sort((a, b) => b.held - a.held || Number(here[b.id] ?? 0) - Number(here[a.id] ?? 0));
        }
      }
      const hardToPry = [...movesMap.values()].filter((m) => m.hard).sort((a, b) => b.value - a.value);

      reads.set(teamKey(lg.leagueId, rid), {
        leagueId: lg.leagueId, rosterId: rid, ownerId: owner, name: (owner && lg.names[owner]) || `Team ${rid}`, mine,
        tradesYear, grade: activity.overall.read?.grade ?? null, recentGrade: activity.recent.read?.grade ?? null, activity,
        results: resultsBy.get(teamKey(lg.leagueId, rid)) ?? emptyResults(), appetite, expected60: appetite * (Number.isFinite(pace60) ? pace60 : 0),
        lately, habits, players: movesMap, hardToPry, minesHeHolds, asks: openAsks, withUser,
        deals: (() => {
          const here = dealsHere.get(teamKey(lg.leagueId, rid));
          const all = (owner ? dealsOwner.get(owner) : null) ?? here;
          return { here: here?.n ?? 0, anywhere: all?.n ?? 0, proposedByHim: all?.byHim ?? 0, last: all?.last || null };
        })(),
      });
    }
  }

  const ownerReads = new Map<string, OwnerRead>();
  const ownerRead = (ownerId: string): OwnerRead | null => {
    const hit = ownerReads.get(ownerId);
    if (hit) return hit;
    const teams = (ownerTeams.get(ownerId) ?? []).map((t) => reads.get(teamKey(t.lg.leagueId, t.rosterId))).filter((t): t is TeamOwnerRead => !!t);
    if (!teams.length) return null;
    const activity: GradeWindows = { overall: ownerWindow(teams.map((t) => t.activity.overall)), recent: ownerWindow(teams.map((t) => t.activity.recent)) };
    const tradesYear = activity.overall.tradesYear;
    const withUser = emptyWithUser();
    for (const t of teams) addWithUser(withUser, t.withUser);
    const counts = new Map<string, number>();
    for (const t of ownerTeams.get(ownerId) ?? []) for (const id of t.players) counts.set(id, (counts.get(id) ?? 0) + 1);
    const guys = [...counts].filter(([id, c]) => c >= 2 && Number(values[id] ?? 0) > 0)
      .sort((a, b) => b[1] - a[1] || Number(values[b[0]] ?? 0) - Number(values[a[0]] ?? 0)).map(([id, count]) => ({ id, count }));
    const read: OwnerRead = {
      ownerId, name: teams[0].name, teams, tradesYear, grade: activity.overall.read?.grade ?? null, recentGrade: activity.recent.read?.grade ?? null,
      activity, results: mergeResults(teams.map((t) => t.results)), withUser, guys,
    };
    ownerReads.set(ownerId, read);
    return read;
  };

  return {
    dataFrom,
    now,
    team: (leagueId, rosterId) => reads.get(teamKey(leagueId, Number(rosterId))) ?? null,
    owner: ownerRead,
    league: (leagueId) => leagueActs.get(leagueId) ?? null,
    teams: () => [...reads.values()],
  };
}
