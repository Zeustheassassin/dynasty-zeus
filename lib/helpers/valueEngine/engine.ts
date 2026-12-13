// ============================================================
// The value engine (stage 21 of the 2026-11-30 Trade Finder rework plan).
// Pure: one league in; every player and pick as an asset, every team's
// lineup, and any two-team trade read from both sides out. Nothing here
// decides whether a trade is shown or sent: the owner profiles (stage 22),
// the acceptance fit (23) and the generator (24) read these numbers.
// ============================================================
//   market        FantasyCalc's price, the league's own adjustment applied by
//                 the caller. A package is (Σ vᵏ)^(1/k) (./packageValue.ts):
//                 what the other owner sees. No balance gate, no fair cap.
//   lineup        each team's expected lineup points a week with every
//                 player's chance to play counted (./lineupPoints.ts): the
//                 rest of this season week by week (the fantasy-playoff weeks
//                 apart), next season and the one after; picks add what a
//                 rookie taken at their projected slot adds (the league's own
//                 curve, ./slotCurve.ts). A trade's read is the change, for
//                 both teams.
//   weighted      those changes × how much each season counts for the team
//                 (Direction's weights, D5). For a tanking team this
//                 season's points count against it (reverse Max PF), but
//                 only as far as they move it toward last place: see the
//                 race below.
//   race          the race for the first pick (2026-12-04; the user: "when
//                 i am tanking the computer truely trys to drop as many
//                 points as possible but in reality all i need to be is 1
//                 point less than 11th place to get the 1.01 pick"). The
//                 teams that miss the playoffs draft in reverse order of
//                 Max PF over the regular season, so this season's points
//                 matter to a tanking team only where they can change that
//                 order: within a cushion of another team's Max PF. A team
//                 that projects last by the cushion gains nothing from
//                 fewer points and loses nothing from more until they eat
//                 it; a team a long way over the next one down gains
//                 nothing either (it can't get there). Each team's Max PF
//                 so far (Sleeper's `ppts`) plus its expected lineup over
//                 the regular-season weeks left, against every other team
//                 that can still miss the playoffs. Nothing counts once the
//                 regular season is over.
//   title         the season in play, in two parts (./titleGuide.ts, fitted on
//                 the Simulator 2026-12-08): the team's playoff odds moved
//                 by its change over the regular-season weeks left (more
//                 weeks left, more of a move; none for a team already in or
//                 out), and its chance of winning the bracket once in moved
//                 by its change in the fantasy-playoff weeks (less for a
//                 favorite with a bye than for a team with three close games
//                 to win) and, while regular-season weeks are left, by the
//                 seeding they decide, the league's odds made to add up
//                 again. With no
//                 saved Simulator odds for the league: the projected title
//                 share × e^(beta × the change ÷ the league's average
//                 lineup), as the shares themselves are built. A guide; the
//                 Simulator preview is the full answer.
//   model         the projection model's own dynasty value for each player
//                 (modelValue.ts) and each pick (the rookie its slot should
//                 bring, over the same seasons, on the same scale): where the
//                 user's gain is hunted.
//   seasons left  the chance a player is still a starter in the season a team
//                 is built for (./seasonsLeft.ts), in place of age lines
//   flags         what the numbers alone would hide: a price the model
//                 doesn't back, a fading starter, a short season behind a
//                 line, a contract that ends, a market spike, no model line
// ============================================================

import { computeLeagueFpts } from "../scoring";
import { pickLineupSlots } from "../lineup";
import {
  modelValues, playerSeasons, SHORT_SEASON_GAMES, VALUE_DECAY, type ModelValueModel, type ModelValueResult, type PlayerSeasons,
} from "../../projections/modelValue";
import { PLAYOFF_WEEKS, type NextSeasonRow, type RosRow } from "../../projections/outlook";
import { MODEL_POSITIONS, type ModelPosition } from "../../projections/playerLayer";
import { LAST_LINEUP_WEEK, type Horizons } from "../direction/horizons";
import { DIRECTION_MODEL, type LeagueDirections } from "../direction/leagueDirection";
import { curveAt, pickAdds, readOf, type DirectionPick, type SlotRead } from "../direction/pickSlots";
import type { DirectionModel, TeamDirection } from "../direction/teamDirection";
import { expectedLineup, type Seat } from "./lineupPoints";
import { VALUE_ENGINE_MODEL, type StartTier, type ValueEngineModel } from "./model";
import { marketRead, type MarketRead } from "./packageValue";
import { seasonsLeft, startChance } from "./seasonsLeft";
import { titleOddsAfter, TITLE_GUIDE_MODEL, type TitleGuideModel } from "./titleGuide";
import type { SlotCurvePoint } from "./slotCurve";

const SEASON_WEEKS = 17;
/** A price the model doesn't back: market value from EMPTY_FLOOR up with the model under EMPTY_RATIO of it. */
export const EMPTY_FLOOR = 1000;
export const EMPTY_RATIO = 0.5;
/** A market spike: up SPIKE_RISE or more in 30 days with the model under SPIKE_RATIO of the price. */
export const SPIKE_RISE = 0.2;
export const SPIKE_RATIO = 0.7;
/** The fantasy-playoff weeks count this many times in a live team's rest of season (the 11/30 call on 8.1). */
export const PLAYOFF_WEIGHT = 2;
/** Points a week this season from which a gain is worth flagging on a team better off without them. */
export const TANK_POINTS_FLAG = 1;
/**
 * The cushion in the race for the first pick: a team is "safely under" another when it projects under it in Max PF
 * by this many points for each regular-season week left, the weeks added the way independent weeks add (× √weeks:
 * 30 with one week to play, 42 with two, 112 before a 14-week season); safely over it by the same; and in between,
 * its chance of finishing under runs in a straight line (even when the two project level). 30 is about how far
 * apart two teams' weekly Max PF land from their projections (each about 21 points a week), so a team at the
 * cushion really finishes under the other about five times in six. A call, not a fit: the user's words were "1
 * point less", said of the final standings.
 */
export const TANK_CUSHION = 30;
/** A team at or over these playoff odds isn't in the race for the first pick: it won't draft with the teams that miss. */
export const RACE_PLAYOFF_ODDS = 50;
/** Under this chance of starting in the season a team is built for, a starter is the wrong main piece for it. */
export const TARGET_START_CHANCE = 0.4;
/** A fading starter: under FADING_CHANCE of still being one FADING_SEASONS seasons from now. */
export const FADING_SEASONS = 2;
export const FADING_CHANCE = 0.35;
/** First- and second-year players (Sleeper's years_exp 0 and 1) are never read as an empty price. */
export const YOUNG_YEARS = 1;
/** A seller who gives up this many lineup points a week two seasons out for points now has it backwards. */
export const FUTURE_COST_FLAG = 0.5;
/** A rookie's fourth season next to his third (the rookie model stops at three). */
const FOURTH_SEASON = 0.9;

export type AssetFlagCode = "empty" | "fading" | "short" | "noLine" | "contract" | "spike";
export interface AssetFlag { code: AssetFlagCode; text: string }

export interface PlayerAsset {
  kind: "player";
  id: string;
  name: string;
  pos: ModelPosition;
  age: number | null;
  /** Sleeper's years_exp (0 = a rookie), when the directory has it. */
  yearsExp?: number | null;
  /** His overall pick in the NFL draft, when the caller knows it (null / absent: undrafted, or not known). */
  draftPick?: number | null;
  market: number;
  /** The model's dynasty and redraft value on the market's scale (null = no model line). */
  model: number | null;
  modelRedraft: number | null;
  /** Expected points a week he gives a lineup in the three seasons (chance to play counted). */
  perWeek: [number, number, number];
  /** What he is this season (null: a rookie row, or no next-season line). */
  tier: StartTier | null;
  /** Expected seasons as a starter after this one (null with no tier). */
  seasonsLeft: number | null;
  /** A quarterback who is a backup in the NFL next season (outlook.ts shareTeamQbGames). Absent: not one, or no read. */
  backup?: boolean;
  /** A rookie's chance of a top season within three years. */
  hit: number | null;
  /** The market's move over the last 30 days as a share of where he was (−0.2 = a fifth off his price; FantasyCalc's
   *  trend). Absent or null: no trend read. */
  trend?: number | null;
  flags: AssetFlag[];
}

export interface PickAsset {
  kind: "pick";
  /** `${season}-${round}-${original roster}`. */
  key: string;
  season: number;
  round: number;
  rosterId: number;
  slot: SlotRead | null;
  /** A kicker pick: the kicker who stands for it (it came from no team; `rosterId` is its place in the round). */
  kicker?: string;
  /** The market's price over the slot's range, and at the range's worse and better ends. */
  market: number;
  marketLo: number;
  marketHi: number;
  /** What the rookie it should bring is worth by the model, on the market's scale (null: no model, or no slot). */
  model: number | null;
  /** P(the rookie taken there has a top season within three years). */
  hit: number | null;
  /** Points a week above a replacement starter it adds in each of the three seasons. */
  adds: [number, number, number];
}

export type EngineAsset = PlayerAsset | PickAsset;

export interface LineupRead {
  /** Expected lineup points a week in the three seasons, picks included. */
  years: [number, number, number];
  /** The rest of this season and its fantasy-playoff weeks (null out of season, or with none ahead). */
  ros: number | null;
  playoffs: number | null;
  /** The regular-season weeks left, the weeks before the first fantasy-playoff week (null out of season, or with
   *  none left): with `playoffs`, the two changes the title guide reads. */
  regular: number | null;
}

export interface TradeSideInput {
  rosterId: number;
  /** What this side gives. */
  players: readonly string[];
  picks: readonly DirectionPick[];
}
export interface TradeInput { a: TradeSideInput; b: TradeSideInput }

export type SideFlagCode = "tankPoints" | "mainEmpty" | "mainLate" | "roster" | "noLine";
export interface SideFlag { code: SideFlagCode; text: string }

/** Where a team stands in the race for the first pick (reverse Max PF among the teams that miss the playoffs), and
 *  what a trade does to it. Points are regular-season totals, not points a week, except `now`. */
export interface TankRace {
  /** Regular-season weeks still to play: the weeks Max PF still moves in (0: the order is set). */
  weeks: number;
  /** How far under (or over) another team is safely so (TANK_CUSHION × √weeks). */
  cushion: number;
  /** The teams in the race, this one included: the ones that can still miss the playoffs. */
  teams: number;
  /** Where the team projects among them by Max PF, before the trade: 1 = the lowest (the first pick). */
  place: number;
  /** How far it projects over the next team down, and under the next team up, before the trade (null: no such
   *  team: it projects lowest, or highest). */
  over: number | null;
  under: number | null;
  /** The part of the trade's change this season that still moves the team's draft slot, in points a week on
   *  `SideRead.now`'s scale: under 0 = a better slot, over 0 = a worse one. The change in how many of the others it
   *  should finish under (each one's chance: 1 from the cushion under it, 0 from the cushion over it, a straight
   *  line between), a whole place counting as the two cushions of points it takes. 0 for a team that is safely
   *  under or over every other team before and after, however many points move. */
  now: number;
}

export interface SideRead {
  rosterId: number;
  direction: TeamDirection | null;
  gives: EngineAsset[];
  gets: EngineAsset[];
  market: MarketRead;
  /** The change in expected lineup points a week. */
  lineup: LineupRead;
  before: LineupRead;
  /** This season's change as the team counts it: a live team's fantasy-playoff weeks count PLAYOFF_WEIGHT times. */
  now: number;
  /** The race for the first pick, read for a team this season's points count against (TankRace). Null or absent: the
   *  race can't be read (no Max PF for the rosters, or no weekly lines), and every point counts as before. */
  race?: TankRace | null;
  /** The lineup changes × how much each season counts for this team, points a week. */
  weighted: number;
  /** Title odds this season, percent (a guide). Null when the league has no reading. */
  title: { before: number; after: number } | null;
  /** The model's value of what it gets and gives (the market's value where the model has none), and the difference. */
  model: { gives: number; gets: number; edge: number; covered: boolean };
  /** Players in − players out. */
  rosterDelta: number;
  flags: SideFlag[];
  /** Set when the trade makes no sense for this team's direction (the rework's only never-show). */
  senseless: string | null;
}

export interface TradeRead { a: SideRead; b: SideRead; k: number }

export interface EngineInput {
  /** The league's starting slots the model can fill (teamOutlook.ts modelLineupSlots). */
  slots: readonly string[];
  scoring: Record<string, number>;
  /** `settings`: Sleeper's Max PF to date (`ppts` + `ppts_decimal` hundredths), read in season for the race for the
   *  first pick. A roster without it (a test, a league built by hand) leaves the race unread. */
  rosters: readonly { roster_id: number | string; players?: readonly string[] | null; settings?: { ppts?: number | null; ppts_decimal?: number | null } | null }[];
  /** Every owned pick in the league. */
  picks: readonly DirectionPick[];
  directions: LeagueDirections;
  /** The lines Direction was built on (the stand-in when no model save could be read). */
  horizons: Horizons;
  /** The model's saves (null = the market stand-in). */
  outlook: { ros: readonly RosRow[]; next: readonly NextSeasonRow[] } | null;
  market: {
    player: (id: string) => number;
    redraft: (id: string) => number;
    /** A pick's price at a place in its round (null = the round's average). */
    pickAt: (pick: DirectionPick, place: number | null) => number;
  };
  info: (id: string) => { name?: string | null; position?: string | null; age?: number | null; yearsExp?: number | null; draftPick?: number | null } | undefined;
  /** The league's own pick curve (./slotCurve.ts leagueSlotCurve). */
  curve: readonly SlotCurvePoint[];
  /** The market's 30-day change in a player's value (FantasyCalc's trend). */
  trend30?: (id: string) => number | null | undefined;
  playoffWeeks?: readonly number[];
  /** The NFL week (0 or absent: no season under way). Read only when the lines carry no weeks (the market stand-in in
   *  season), for the regular-season weeks left. */
  week?: number | null;
  /** The title-odds guide's numbers (./titleGuide.ts). */
  titleGuide?: TitleGuideModel;
  model?: ValueEngineModel;
  modelValue?: ModelValueModel | null;
  directionModel?: DirectionModel;
}

export interface ValueEngine {
  season: number;
  mode: "ros" | "next";
  source: "model" | "market";
  k: number;
  /** The seasons the three lineup numbers are for. */
  seasons: [number, number, number];
  /** The league's starting slots the lineups are filled in. */
  slots: readonly string[];
  player: (id: string) => PlayerAsset | null;
  pick: (pick: DirectionPick) => PickAsset;
  team: (rosterId: number) => { lineup: LineupRead; direction: TeamDirection | null; players: readonly string[] } | null;
  /** The chance a player is a starter in a season (null with no tier). `as`: read him as if he were this tier today
   *  (a backup read as kindly as a starter of his age: the aging-veteran rule for players who don't start). */
  startChanceIn: (id: string, season: number, as?: StartTier) => number | null;
  readTrade: (trade: TradeInput) => TradeRead | null;
  /** The model's values behind the assets (null on the stand-in). */
  values: ModelValueResult | null;
  /** The league's Direction the engine was built on (W8: an offer's three seasons are read on this one, so never on
   *  another league's). */
  directions: LeagueDirections;
}

interface Line { line: number; p: number }
interface Period { year: 0 | 1 | 2; playoff: boolean; week: number | null }

const pct = (x: number): string => `${Math.round(100 * x)}%`;
const fmt = (x: number): string => Math.round(x).toLocaleString("en-US");
export const pickKeyOf = (p: Pick<DirectionPick, "season" | "round" | "roster_id">): string => `${p.season}-${p.round}-${Number(p.roster_id)}`;

const CONTRACT_NOTE: Readonly<Record<string, string>> = {
  expiring: "His contract ends after this season: his team next season is a guess",
  goes: "Read as leaving his team after this season",
  freeAgent: "A free agent: no team for next season yet",
  unsigned: "Unsigned: no line for next season",
};

export function buildValueEngine(input: EngineInput): ValueEngine {
  const model = input.model ?? VALUE_ENGINE_MODEL;
  const directionModel = input.directionModel ?? DIRECTION_MODEL;
  const { slots, scoring, directions, horizons, curve } = input;
  const mode = directions.mode, season = directions.season;
  const nextSeason = mode === "ros" ? season + 1 : season;
  const playoffWeeks = input.playoffWeeks ?? PLAYOFF_WEEKS;
  const rosters = input.rosters.map((r) => ({
    id: Number(r.roster_id), players: [...(r.players ?? [])],
    maxPf: r.settings?.ppts != null && Number.isFinite(Number(r.settings.ppts)) ? Number(r.settings.ppts) + (Number(r.settings.ppts_decimal) || 0) / 100 : null,
  }));
  const n = rosters.length;
  const usingModel = horizons.source === "model" && !!input.outlook && input.outlook.next.length > 0;
  const dirCurve: DirectionModel["slotCurve"] = curve.map((c) => ({ par: c.par }));

  // ── Lines, period by period ──
  const periods: Period[] = [];
  const lines = new Map<string, { pos: ModelPosition; byPeriod: (Line | null)[] }>();
  const seasonsById = new Map<string, PlayerSeasons>();
  const nextRowById = new Map<string, NextSeasonRow>();
  let values: ModelValueResult | null = null;
  if (usingModel) {
    const ros = mode === "ros" ? input.outlook!.ros : [];
    const weeks = new Set<number>();
    for (const r of ros) for (const wk of r.weeks) if (wk.w <= LAST_LINEUP_WEEK) weeks.add(wk.w);
    const weekList = [...weeks].sort((a, b) => a - b);
    for (const w of weekList) periods.push({ year: 0, playoff: playoffWeeks.includes(w), week: w });
    const firstSeasonPeriod = periods.length;
    const seasonYears: (0 | 1 | 2)[] = mode === "ros" ? [1, 2] : [0, 1, 2];
    for (const year of seasonYears) periods.push({ year, playoff: false, week: null });
    const blank = () => new Array<Line | null>(periods.length).fill(null);
    for (const r of ros) {
      if (!r.sleeperId) continue;
      const entry = lines.get(r.sleeperId) ?? { pos: r.pos, byPeriod: blank() };
      for (const wk of r.weeks) {
        const i = weekList.indexOf(wk.w);
        if (i >= 0) entry.byPeriod[i] = { line: computeLeagueFpts(wk.st, scoring, r.pos), p: wk.p };
      }
      lines.set(r.sleeperId, entry);
    }
    for (const r of input.outlook!.next) if (r.sleeperId) nextRowById.set(r.sleeperId, r);
    const list = playerSeasons(ros, input.outlook!.next, scoring, input.modelValue ?? null);
    for (const p of list) {
      seasonsById.set(p.id, p);
      if (p.seasons.length === 0) continue;
      const entry = lines.get(p.id) ?? { pos: p.pos, byPeriod: blank() };
      const later = nextRowById.get(p.id)?.rookie?.later ?? [];
      seasonYears.forEach((_, k) => {
        const total = p.seasons[k] ?? 0;
        const games = k === 0 ? p.nextGames ?? 0 : later[k - 1]?.games ?? p.nextGames ?? 0;
        const chance = Math.min(1, Math.max(0, games / SEASON_WEEKS));
        entry.byPeriod[firstSeasonPeriod + k] = chance > 0 && total > 0 ? { line: total / (SEASON_WEEKS * chance), p: chance } : null;
      });
      lines.set(p.id, entry);
    }
    const marketDynasty: Record<string, number> = {}, marketRedraft: Record<string, number> = {};
    for (const p of list) { marketDynasty[p.id] = input.market.player(p.id) || 0; marketRedraft[p.id] = input.market.redraft(p.id) || 0; }
    values = modelValues({ players: list, slots, teams: Math.max(1, n), marketDynasty, marketRedraft, model: input.modelValue ?? null });
  } else {
    for (const year of [0, 1, 2] as const) periods.push({ year, playoff: false, week: null });
    for (const [id, h] of horizons.byId) lines.set(id, { pos: h.pos, byPeriod: h.w.map((w) => (w > 0 ? { line: w, p: 1 } : null)) });
  }

  // ── Who is a starter this season: the league's lineups filled from everyone's next-season points a game ──
  // A quarterback who is a backup in the NFL (outlook.ts shareTeamQbGames: behind another on his team, or too little
  // production over two seasons) is never seated: his points a game are what he scores when he plays, and he plays
  // when the starter doesn't.
  const tierById = new Map<string, StartTier>();
  if (usingModel) {
    const pool = [...seasonsById.values()].filter((p) => (p.nextPpg ?? 0) > 0 && !p.rookie).sort((a, b) => (b.nextPpg ?? 0) - (a.nextPpg ?? 0));
    const seatable = pool.filter((p) => !nextRowById.get(p.id)?.backup);
    const leagueSlots: string[] = [];
    for (let t = 0; t < Math.max(1, n); t++) leagueSlots.push(...slots);
    const seated = new Set(pickLineupSlots(leagueSlots, seatable, (p) => p.pos).filter((i) => i >= 0).map((i) => seatable[i].id));
    for (const pos of MODEL_POSITIONS) {
      const at = pool.filter((p) => p.pos === pos);
      const starters = at.filter((p) => seated.has(p.id));
      const top = Math.ceil(starters.length / 3);
      at.forEach((p) => tierById.set(p.id, seated.has(p.id) ? (starters.indexOf(p) < top ? 2 : 1) : 0));
    }
  }
  // His age on September 1 of the season before next: what the seasons-left table is read at.
  const baseAge = (id: string): number | null => {
    const age = seasonsById.get(id)?.age ?? null;
    return age != null ? age - 1 : input.info(id)?.age ?? null;
  };
  const startChanceIn = (id: string, target: number, as?: StartTier): number | null => {
    const own = tierById.get(id), p = seasonsById.get(id);
    if (own == null || !p) return null;
    const tier = as ?? own;
    return startChance(model, p.pos, tier, baseAge(id), target - (nextSeason - 1));
  };

  // Players the model has no next-season line for: Direction's stand-in fills their later seasons here too.
  if (usingModel && horizons.standIn) {
    for (const id of horizons.standIn) {
      const h = horizons.byId.get(id);
      if (!h) continue;
      const entry = lines.get(id) ?? { pos: h.pos, byPeriod: new Array<Line | null>(periods.length).fill(null) };
      periods.forEach((period, i) => { if (period.week == null && !entry.byPeriod[i] && h.w[period.year] > 0) entry.byPeriod[i] = { line: h.w[period.year], p: 1 }; });
      lines.set(id, entry);
    }
  }

  // How the model reads each position next to the market: the middle model ÷ market value among the players priced
  // at EMPTY_FLOOR or more (the model has tight ends above the market and receivers under it, by design).
  let ratios: Partial<Record<ModelPosition, number>> | null = null;
  const positionRatio = (): Partial<Record<ModelPosition, number>> => {
    if (ratios) return ratios;
    ratios = {};
    if (!values || !(values.dynastyScale > 0)) return ratios;
    for (const pos of MODEL_POSITIONS) {
      const list: number[] = [];
      for (const p of seasonsById.values()) {
        if (p.pos !== pos || p.seasons.length === 0) continue;
        const market = input.market.player(p.id) || 0;
        if (market >= EMPTY_FLOOR) list.push((values.values.get(p.id)?.dynasty ?? 0) / market);
      }
      list.sort((a, b) => a - b);
      if (list.length >= 5) ratios[pos] = list[Math.floor(list.length / 2)];
    }
    return ratios;
  };

  // ── Assets ──
  const yearOf = (id: string, year: 0 | 1 | 2): number => {
    const entry = lines.get(id);
    if (!entry) return 0;
    let total = 0, count = 0;
    periods.forEach((period, i) => {
      if (period.year !== year) return;
      count++;
      const l = entry.byPeriod[i];
      if (l) total += l.line * l.p;
    });
    return count ? total / count : 0;
  };
  const playerCache = new Map<string, PlayerAsset | null>();
  const player = (id: string): PlayerAsset | null => {
    const hit = playerCache.get(id);
    if (hit !== undefined) return hit;
    const info = input.info(id);
    const entry = lines.get(id);
    const pos = (entry?.pos ?? info?.position ?? null) as ModelPosition | null;
    if (!pos || !MODEL_POSITIONS.includes(pos)) { playerCache.set(id, null); return null; }
    const market = input.market.player(id) || 0;
    const mv = values?.values.get(id) ?? null;
    const p = seasonsById.get(id);
    const row = nextRowById.get(id);
    const tier = tierById.get(id) ?? null;
    const name = info?.name ?? p?.name ?? id;
    const flags: AssetFlag[] = [];
    // No next-season line = no model value (not a value of nothing): the market's stands in wherever one is needed.
    const modelValue = mv && values && values.dynastyScale > 0 && (p?.seasons.length ?? 0) > 0 ? mv.dynasty : null;
    const short = !!p && !p.rookie && p.baseGames != null && p.baseGames < SHORT_SEASON_GAMES && (p.nextPpg ?? 0) > 0;
    const young = (info?.yearsExp ?? 9) <= YOUNG_YEARS || !!p?.rookie;
    if (usingModel && modelValue == null && market >= EMPTY_FLOOR / 2) {
      flags.push({ code: "noLine", text: horizons.standIn?.has(id) ? "No next-season line from the model (no season to project from): the market's value stands in" : "No model line: the market's value only" });
    }
    // A price the model doesn't back, next to how it reads his position: not a starter's short season (a known reason
    // the line is low: he missed time) and not a first- or second-year player (the market is pricing what he hasn't
    // shown yet). An NFL backup's short season is no such reason: he played little because he is a backup.
    const backup = !!row?.backup;
    const ratioCut = EMPTY_RATIO * (positionRatio()[pos] ?? 1);
    if (modelValue != null && market >= EMPTY_FLOOR && !(short && !backup) && !young && modelValue < ratioCut * market) {
      flags.push({ code: "empty", text: `Priced at ${fmt(market)}; the model sees ${fmt(modelValue)} in him, far under how it reads other ${pos}s at that price` });
    }
    const trend = input.trend30?.(id) ?? 0;
    if (modelValue != null && market >= EMPTY_FLOOR && trend > 0 && market - trend > 0 && trend / (market - trend) >= SPIKE_RISE && modelValue < SPIKE_RATIO * market) {
      flags.push({ code: "spike", text: `Up ${pct(trend / (market - trend))} on the market in 30 days; the model hasn't followed` });
    }
    const inTwo = (tier ?? 0) >= 1 && p ? startChance(model, p.pos, tier!, baseAge(id), FADING_SEASONS) : null;
    if (inTwo != null && inTwo < FADING_CHANCE) {
      flags.push({ code: "fading", text: `A starter now with a ${pct(inTwo)} chance of still being one in ${nextSeason - 1 + FADING_SEASONS}` });
    }
    if (short && p && market >= EMPTY_FLOOR) {
      flags.push({ code: "short", text: p.lost
        ? `Lost this season to injury (${p.baseGames === 0 ? "no game" : `${p.baseGames} game${p.baseGames === 1 ? "" : "s"}`}): his line is read from last season, a year on`
        : `Only ${p.baseGames} game${p.baseGames === 1 ? "" : "s"} this season behind his line` });
    }
    if (row?.status && CONTRACT_NOTE[row.status]) flags.push({ code: "contract", text: CONTRACT_NOTE[row.status] });
    const asset: PlayerAsset = {
      kind: "player", id, name, pos, age: info?.age ?? (p?.age != null ? Math.floor(p.age - 1) : null), yearsExp: info?.yearsExp ?? null, draftPick: info?.draftPick ?? null, market,
      model: modelValue, modelRedraft: mv && values && values.redraftScale > 0 ? mv.redraft : null,
      perWeek: [yearOf(id, 0), yearOf(id, 1), yearOf(id, 2)],
      tier, seasonsLeft: tier != null && p ? seasonsLeft(model, p.pos, tier, baseAge(id)) : null, backup,
      hit: row?.rookie?.hit ?? null,
      trend: input.trend30 && market - trend > 0 ? trend / (market - trend) : null,
      flags,
    };
    playerCache.set(id, asset);
    return asset;
  };

  const overallOf = (round: number, place: number) => (round - 1) * n + place;
  const mixed = (read: SlotRead, fn: (place: number) => number): number => 0.25 * fn(read.lo) + 0.5 * fn(read.slot) + 0.25 * fn(read.hi);
  const priceAt = (p: DirectionPick, place: number): number => {
    const lo = Math.floor(place), hi = Math.ceil(place);
    const a = input.market.pickAt(p, lo);
    return hi === lo ? a : a + (input.market.pickAt(p, hi) - a) * (place - lo);
  };
  const hitAt = (overall: number): number => {
    if (curve.length === 0 || !(overall >= 1) || overall > curve.length) return 0;
    const lo = Math.floor(overall), hi = Math.min(curve.length, lo + 1);
    return curve[lo - 1].hit + (curve[hi - 1].hit - curve[lo - 1].hit) * (overall - lo);
  };
  const pickCache = new Map<string, PickAsset>();
  const pick = (p: DirectionPick): PickAsset => {
    const key = pickKeyOf(p);
    const cached = pickCache.get(key);
    if (cached) return cached;
    const read = readOf(p, directions.pickSlots);
    const round = Number(p.round);
    const market = read ? mixed(read, (place) => priceAt(p, place)) : input.market.pickAt(p, null);
    // Valued as of the day the rookie arrives: his first four seasons, each later one counting VALUE_DECAY of the one
    // before, and nothing taken off for the wait (the user's V5: a future pick is discounted only by how unsure its
    // slot is, which the range already carries).
    let modelValue: number | null = null;
    if (read && values && values.dynastyScale > 0 && Number(p.season) >= nextSeason && curve.length > 0) {
      let par = 0;
      for (let i = 0; i <= 3; i++) {
        const year = Math.min(2, i) as 0 | 1 | 2;
        const perWeek = mixed(read, (place) => curveAt(dirCurve, overallOf(round, place), year)) * (i === 3 ? FOURTH_SEASON : 1);
        par += perWeek * SEASON_WEEKS * Math.pow(VALUE_DECAY, i);
      }
      modelValue = Math.round(par * values.dynastyScale);
    }
    const asset: PickAsset = {
      kind: "pick", key, season: Number(p.season), round, rosterId: Number(p.roster_id), slot: read,
      market: Math.round(market), marketLo: Math.round(read ? priceAt(p, read.hi) : market), marketHi: Math.round(read ? priceAt(p, read.lo) : market),
      model: modelValue, hit: read && curve.length > 0 ? mixed(read, (place) => hitAt(overallOf(round, place))) : null,
      adds: pickAdds(p, read, n, season, dirCurve),
      ...(p.kicker ? { kicker: p.kicker } : {}),
    };
    pickCache.set(key, asset);
    return asset;
  };

  // ── Teams ──
  const seatsAt = (ids: readonly string[], i: number): Seat[] => {
    const out: Seat[] = [];
    for (const id of ids) {
      const entry = lines.get(id);
      const l = entry?.byPeriod[i];
      if (entry && l) out.push({ pos: entry.pos, line: l.line, p: l.p });
    }
    return out;
  };
  const perPeriod = (ids: readonly string[]): number[] => periods.map((_, i) => expectedLineup(slots, seatsAt(ids, i)));
  const hasWeeks = periods.some((p) => p.week != null);
  const lineupOf = (byPeriod: readonly number[], adds: readonly [number, number, number]): LineupRead => {
    const avg = (test: (p: Period) => boolean): number | null => {
      let total = 0, count = 0;
      periods.forEach((p, i) => { if (test(p)) { total += byPeriod[i]; count++; } });
      return count ? total / count : null;
    };
    const years = [0, 1, 2].map((y) => (avg((p) => p.year === y) ?? 0) + adds[y]) as [number, number, number];
    const first = playoffWeeks.length ? Math.min(...playoffWeeks) : PLAYOFF_WEEKS[0];
    return {
      years, ros: hasWeeks ? avg((p) => p.week != null) : null, playoffs: hasWeeks ? avg((p) => p.week != null && p.playoff) : null,
      regular: hasWeeks ? avg((p) => p.week != null && !p.playoff && p.week < first) : null,
    };
  };
  const owned = new Map<number, DirectionPick[]>(rosters.map((r) => [r.id, []]));
  for (const p of input.picks) owned.get(Number(p.owner_id))?.push(p);
  const addsOf = (list: readonly DirectionPick[]): [number, number, number] => {
    const out: [number, number, number] = [0, 0, 0];
    for (const p of list) { const a = pick(p).adds; out[0] += a[0]; out[1] += a[1]; out[2] += a[2]; }
    return out;
  };
  interface Base { players: string[]; picks: DirectionPick[]; byPeriod: number[]; adds: [number, number, number]; lineup: LineupRead }
  const bases = new Map<number, Base>();
  const baseOf = (rosterId: number): Base | null => {
    const hit = bases.get(rosterId);
    if (hit) return hit;
    const roster = rosters.find((r) => r.id === rosterId);
    if (!roster) return null;
    const picks = owned.get(rosterId) ?? [];
    const byPeriod = perPeriod(roster.players), adds = addsOf(picks);
    const base: Base = { players: roster.players, picks, byPeriod, adds, lineup: lineupOf(byPeriod, adds) };
    bases.set(rosterId, base);
    return base;
  };

  // The league's average lineup this season, on the engine's own scale (a change is read as a share of it, the way
  // beta was fitted on Direction's strengths).
  let meanLineup: number | null = null;
  const leagueMean = (): number => {
    if (meanLineup != null) return meanLineup;
    const list = rosters.map((r) => baseOf(r.id)?.lineup.years[0] ?? 0).filter((s) => s > 0);
    meanLineup = list.length ? list.reduce((s, v) => s + v, 0) / list.length : 0;
    return meanLineup;
  };

  /** The year-0 change that counts: in season, a live team's playoff weeks count PLAYOFF_WEIGHT times. */
  const year0Change = (before: readonly number[], after: readonly number[], adds0: number, alive: boolean): number => {
    let total = 0, weight = 0;
    periods.forEach((p, i) => {
      if (p.year !== 0) return;
      const w = alive && p.playoff ? PLAYOFF_WEIGHT : 1;
      total += w * (after[i] - before[i]); weight += w;
    });
    return (weight ? total / weight : 0) + adds0;
  };

  // ── This season's change for the title guide (./titleGuide.ts) ──
  // The regular-season weeks left move the playoff odds, the fantasy-playoff weeks the chance of winning the bracket.
  // Lines with no weeks in them (no season under way, or the market stand-in): the season's one change for both.
  const firstPlayoffWeekOf = (): number => (playoffWeeks.length ? Math.min(...playoffWeeks) : PLAYOFF_WEEKS[0]);
  const year0Split = (before: readonly number[], after: readonly number[], adds0: number): { regular: number; bracket: number } => {
    const first = firstPlayoffWeekOf();
    let regular = 0, regularWeeks = 0, bracket = 0, bracketWeeks = 0;
    periods.forEach((p, i) => {
      if (p.year !== 0 || p.week == null) return;
      if (p.playoff) { bracket += after[i] - before[i]; bracketWeeks++; }
      else if (p.week < first) { regular += after[i] - before[i]; regularWeeks++; }
    });
    const whole = year0Change(before, after, adds0, false);
    return {
      regular: regularWeeks ? regular / regularWeeks + adds0 : hasWeeks ? 0 : whole,
      bracket: bracketWeeks ? bracket / bracketWeeks + adds0 : whole,
    };
  };
  /** Regular-season weeks still to play (the whole regular season before it starts). */
  const regularWeeksLeft = (): number => {
    const first = firstPlayoffWeekOf();
    if (hasWeeks) return periods.filter((p) => p.year === 0 && p.week != null && p.week < first).length;
    const week = Number(input.week) || 0;
    return mode === "ros" && week > 0 ? Math.max(0, first - week) : Math.max(0, first - 1);
  };
  const titleGuide = input.titleGuide ?? TITLE_GUIDE_MODEL;
  // The Simulator's odds for every team (title and playoff): the two-part guide. Otherwise the projected shares.
  const titleFromSim = directions.teams.size > 0 && [...directions.teams.values()].every((t) => t.years[0].titleSource === "sim" && t.playoffOdds != null);

  // ── The race for the first pick (see the header) ──
  // In season: Max PF so far + the expected lineup in each regular-season week left. Out of season: the coming
  // season's lineup over its regular-season weeks, nothing banked. `span` puts a change in regular-season points on
  // `now`'s scale (points a week over everything left of the season, the fantasy-playoff weeks included: those
  // weeks don't move Max PF, so a point shed in them counts for nothing).
  interface Race { weeks: number; span: number; cushion: number; points: (byPeriod: readonly number[], adds0: number) => number; teams: { id: number; proj: number; rival: boolean }[] }
  let raceRead: Race | null | undefined;
  const raceOf = (): Race | null => {
    if (raceRead !== undefined) return raceRead;
    raceRead = null;
    const firstPlayoffWeek = playoffWeeks.length ? Math.min(...playoffWeeks) : PLAYOFF_WEEKS[0];
    const idx: number[] = [];
    let weeks = 0, span = 0, perIndex = 1;
    if (mode === "ros") {
      if (!hasWeeks || rosters.some((r) => r.maxPf == null)) return null;
      periods.forEach((p, i) => {
        if (p.year !== 0) return;
        span++;
        if (p.week != null && p.week < firstPlayoffWeek) idx.push(i);
      });
      weeks = idx.length;
    } else {
      periods.forEach((p, i) => { if (p.year === 0) idx.push(i); });
      if (idx.length !== 1) return null;
      weeks = Math.max(0, firstPlayoffWeek - 1); perIndex = weeks; span = SEASON_WEEKS;
    }
    if (!(span > 0)) return null;
    const points = (byPeriod: readonly number[], adds0: number): number => {
      let total = 0;
      for (const i of idx) total += byPeriod[i];
      return perIndex * total + weeks * adds0;
    };
    const teams: Race["teams"] = [];
    for (const r of rosters) {
      const base = baseOf(r.id);
      if (!base) return null;
      const odds = mode === "ros" ? directions.teams.get(r.id)?.playoffOdds ?? null : null;
      teams.push({ id: r.id, proj: (mode === "ros" ? r.maxPf ?? 0 : 0) + points(base.byPeriod, base.adds[0]), rival: odds == null || odds < RACE_PLAYOFF_ODDS });
    }
    raceRead = { weeks, span, cushion: TANK_CUSHION * Math.sqrt(weeks), points, teams };
    return raceRead;
  };
  /** One team's race before and after a trade with `otherId` (whose own points move too: it may be the team to get under). */
  const tankRace = (
    rosterId: number, base: Base, next: { byPeriod: number[]; adds: [number, number, number] },
    otherId: number, otherBase: Base, otherNext: { byPeriod: number[]; adds: [number, number, number] }
  ): TankRace | null => {
    const race = raceOf();
    const mine = race?.teams.find((t) => t.id === rosterId);
    if (!race || !mine) return null;
    const moved = race.points(next.byPeriod, next.adds[0]) - race.points(base.byPeriod, base.adds[0]);
    const otherMoved = race.points(otherNext.byPeriod, otherNext.adds[0]) - race.points(otherBase.byPeriod, otherBase.adds[0]);
    const c = race.cushion;
    // The chance of finishing under a team it projects `d` points over (under 0: under it).
    const chance = (d: number): number => (c > 0 ? Math.min(1, Math.max(0, (c - d) / (2 * c))) : d < 0 ? 1 : 0);
    let under0 = 0, under1 = 0, rivals = 0, place = 1;
    let over: number | null = null, under: number | null = null;
    for (const t of race.teams) {
      if (t.id === rosterId || !t.rival) continue;
      rivals++;
      const d0 = mine.proj - t.proj, d1 = d0 + moved - (t.id === otherId ? otherMoved : 0);
      under0 += chance(d0); under1 += chance(d1);
      if (d0 > 0) { place++; if (over == null || d0 < over) over = d0; }
      else if (under == null || -d0 < under) under = -d0;
    }
    if (rivals === 0) return null;
    // Places lost (over 0) or gained, each as the two cushions of points a place takes, on `now`'s scale.
    const now = race.weeks > 0 ? ((under0 - under1) * 2 * c) / race.span : 0;
    return { weeks: race.weeks, cushion: c, teams: rivals + 1, place, over, under, now };
  };

  const readTrade = (trade: TradeInput): TradeRead | null => {
    const baseA = baseOf(trade.a.rosterId), baseB = baseOf(trade.b.rosterId);
    if (!baseA || !baseB || trade.a.rosterId === trade.b.rosterId) return null;
    const assetsOf = (side: TradeSideInput): EngineAsset[] => [
      ...side.players.map(player).filter((a): a is PlayerAsset => !!a),
      ...side.picks.map(pick),
    ];
    const aGives = assetsOf(trade.a), bGives = assetsOf(trade.b);
    const after = (base: Base, gives: TradeSideInput, gets: TradeSideInput) => {
      const out = new Set(gives.players);
      const players = [...base.players.filter((id) => !out.has(id)), ...gets.players.filter((id) => !base.players.includes(id))];
      const outPicks = new Set(gives.picks.map(pickKeyOf));
      const picks = [...base.picks.filter((p) => !outPicks.has(pickKeyOf(p))), ...gets.picks];
      const byPeriod = perPeriod(players), adds = addsOf(picks);
      return { byPeriod, adds, lineup: lineupOf(byPeriod, adds) };
    };
    const afterA = after(baseA, trade.a, trade.b), afterB = after(baseB, trade.b, trade.a);

    // Title odds this season, both teams moved at once.
    const titleAfter = new Map<number, number>();
    const dirA = directions.teams.get(trade.a.rosterId) ?? null, dirB = directions.teams.get(trade.b.rosterId) ?? null;
    const change0 = (base: Base, next: { byPeriod: number[]; adds: [number, number, number] }) => year0Change(base.byPeriod, next.byPeriod, next.adds[0] - base.adds[0], false);
    const meanStrength = leagueMean();
    if (meanStrength > 0 && titleFromSim) {
      const split = new Map<number, { regular: number; bracket: number }>([
        [trade.a.rosterId, year0Split(baseA.byPeriod, afterA.byPeriod, afterA.adds[0] - baseA.adds[0])],
        [trade.b.rosterId, year0Split(baseB.byPeriod, afterB.byPeriod, afterB.adds[0] - baseB.adds[0])],
      ]);
      const after = titleOddsAfter([...directions.teams].map(([id, t]) => ({
        id, title: t.years[0].title, playoff: t.playoffOdds ?? 0,
        regular: (split.get(id)?.regular ?? 0) / meanStrength, bracket: (split.get(id)?.bracket ?? 0) / meanStrength,
      })), regularWeeksLeft(), titleGuide);
      for (const [id, v] of after) titleAfter.set(id, v);
    } else if (meanStrength > 0 && directions.teams.size > 0) {
      const shift = new Map<number, number>([[trade.a.rosterId, change0(baseA, afterA)], [trade.b.rosterId, change0(baseB, afterB)]]);
      let total = 0;
      const raw = new Map<number, number>();
      for (const [id, t] of directions.teams) {
        const v = t.years[0].title * Math.exp(directionModel.beta.now * ((shift.get(id) ?? 0) / meanStrength));
        raw.set(id, v); total += v;
      }
      if (total > 0) for (const [id, v] of raw) titleAfter.set(id, (100 * v) / total);
    }

    const side = (
      rosterId: number, direction: TeamDirection | null, base: Base, next: { byPeriod: number[]; adds: [number, number, number]; lineup: LineupRead },
      gives: EngineAsset[], gets: EngineAsset[], givesInput: TradeSideInput, getsInput: TradeSideInput,
      otherId: number, otherBase: Base, otherNext: { byPeriod: number[]; adds: [number, number, number] }
    ): SideRead => {
      const delta: LineupRead = {
        years: [0, 1, 2].map((y) => next.lineup.years[y] - base.lineup.years[y]) as [number, number, number],
        ros: next.lineup.ros != null && base.lineup.ros != null ? next.lineup.ros - base.lineup.ros : null,
        playoffs: next.lineup.playoffs != null && base.lineup.playoffs != null ? next.lineup.playoffs - base.lineup.playoffs : null,
        regular: next.lineup.regular != null && base.lineup.regular != null ? next.lineup.regular - base.lineup.regular : null,
      };
      const weights = direction?.weights ?? ([34, 33, 33] as const);
      const alive = !!direction && !direction.slim && !direction.tank;
      const now = year0Change(base.byPeriod, next.byPeriod, next.adds[0] - base.adds[0], alive);
      // A tanking team is better off with fewer points this season: the same weight, the other way, for the part of
      // the change that still moves its draft slot (all of it when the race can't be read).
      const race = tankRace(rosterId, base, next, otherId, otherBase, otherNext);
      const against = race ? race.now : now;
      const weighted = ((direction?.tank ? -against : now) * weights[0] + weights[1] * delta.years[1] + weights[2] * delta.years[2]) / 100;
      // Players at the model's value (the market's where it has none). Picks at the market's: the rookie model's
      // range has no star in it, so its pick values run under the market's for every round past the first, and
      // counting them here would call every pick sold a win.
      const valueOf = (a: EngineAsset) => (a.kind === "player" ? a.model ?? a.market : a.market);
      const modelGives = gives.reduce((s, a) => s + valueOf(a), 0), modelGets = gets.reduce((s, a) => s + valueOf(a), 0);
      const covered = [...gives, ...gets].every((a) => a.kind === "pick" || a.model != null);
      const rosterDelta = getsInput.players.length - givesInput.players.length;

      const flags: SideFlag[] = [];
      let senseless: string | null = null;
      const main = [...gets].sort((x, y) => y.market - x.market)[0] ?? null;
      const target = direction ? `${direction.targetYear}${direction.targetOpen ? " or later" : ""}` : "";
      if (direction?.tank && against >= TANK_POINTS_FLAG) {
        flags.push({ code: "tankPoints", text: race
          ? `Adds ${now.toFixed(1)} points a week this season to a team better off scoring fewer: enough to cost it ground in the draft order (the lowest Max PF drafts first)`
          : `Adds ${now.toFixed(1)} points a week this season to a team better off scoring fewer (reverse Max PF sets the draft order)` });
      }
      if (main?.kind === "player") {
        if (main.flags.some((f) => f.code === "empty" || f.code === "spike")) {
          flags.push({ code: "mainEmpty", text: `${main.name} is the best piece coming back, and the market prices him well above what the model sees` });
        }
        const chance = direction ? startChanceIn(main.id, direction.targetYear) : null;
        if (direction && direction.targetYear > season && (main.tier ?? 0) >= 1 && chance != null && chance < TARGET_START_CHANCE) {
          flags.push({ code: "mainLate", text: `${main.name} has a ${pct(chance)} chance of still starting in ${target}, the season this team is built for` });
        }
      }
      // The one never-show. Judged on how owners in this spot really trade (`likely`, or a team read as tanking), not
      // on the lane, which is the user's own rule: a team out of this season's race that pays with later seasons
      // for points now.
      if (direction && (direction.likely === "seller" || direction.tanking) && now >= TANK_POINTS_FLAG && delta.years[2] <= -FUTURE_COST_FLAG) {
        senseless = `Out of this season's race, and it would give up ${Math.abs(delta.years[2]).toFixed(1)} points a week in ${season + 2} for ${now.toFixed(1)} now`;
      }
      if (rosterDelta > 0) flags.push({ code: "roster", text: `Takes ${rosterDelta} more player${rosterDelta === 1 ? "" : "s"} than it gives: roster spots needed` });
      if (usingModel && !covered) flags.push({ code: "noLine", text: "A piece has no model line: its market value stands in" });

      const before = direction?.years[0].title;
      const afterTitle = titleAfter.get(rosterId);
      return {
        rosterId, direction, gives, gets,
        market: marketRead(gives.map((a) => a.market), gets.map((a) => a.market), model.packageK),
        lineup: delta, before: base.lineup, now, race, weighted,
        title: before != null && afterTitle != null ? { before, after: afterTitle } : null,
        model: { gives: modelGives, gets: modelGets, edge: modelGets - modelGives, covered },
        rosterDelta, flags, senseless,
      };
    };
    return {
      a: side(trade.a.rosterId, dirA, baseA, afterA, aGives, bGives, trade.a, trade.b, trade.b.rosterId, baseB, afterB),
      b: side(trade.b.rosterId, dirB, baseB, afterB, bGives, aGives, trade.b, trade.a, trade.a.rosterId, baseA, afterA),
      k: model.packageK,
    };
  };

  return {
    season, mode, source: usingModel ? "model" : "market", k: model.packageK,
    seasons: [season, season + 1, season + 2], slots,
    player, pick, startChanceIn, readTrade, values, directions,
    team: (rosterId) => {
      const base = baseOf(rosterId);
      return base ? { lineup: base.lineup, direction: directions.teams.get(rosterId) ?? null, players: base.players } : null;
    },
  };
}
