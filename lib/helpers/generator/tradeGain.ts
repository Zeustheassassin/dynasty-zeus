// ============================================================
// What a trade is worth to a team (stage 24 of the 2026-11-30 Trade Finder
// rework plan). Pure. One number, on the market's scale, built from the
// value engine's read of the trade (../valueEngine/engine.ts):
//
//   lineup   the change in the team's expected lineup points a week in each
//            of the three seasons × how much that season counts for the team,
//            turned into value at the model's own rate (one point a week for
//            one season = 17 × the model's value per point). A team built to
//            win now counts this season most; a seller counts the last of the
//            three most; a tanking team counts this season's points against
//            itself (reverse Max PF sets the draft order), but only where
//            they can change that order (2026-12-04, the engine's race for
//            the first pick, SideRead.race: a team that already projects
//            last by a cushion gains nothing from fewer points, and neither
//            does one too far over the next team down to get under it).
//   later    what the pieces are worth past those three seasons (a player's
//            later seasons by the model, a pick's price beyond what it adds
//            inside them), counted at the same rate the team counts the third
//            season: a seller values it most, a team on its last run least.
//   resale   the two packages at the market's price, best piece weighted
//            (packageValue.ts), at half weight: what the team could turn the
//            pieces back into ("market value second", the 11/30 call on 4.11).
//   timing   the user's side only (stage 27): which way the market's price
//            of each piece has moved over the next two months from this
//            point of the year (../priceTiming/priceTiming.ts), what comes
//            in less what goes out, counted at the share the user's lane
//            allows. The other owner isn't read as timing the market.
//   cornerstone  a first-round NFL pick in his first two seasons is read at
//            least as a pick is (isCornerstone, stage 28a), and since stage A
//            of the 2026-12-04 answers plan any player 24 or under who isn't
//            falling on the market (tradeBoard.ts heldYoung): the top-up for
//            the ones a team gets, less the ones it gives; and what letting
//            a cornerstone quarterback go costs a user's team that isn't
//            pushing.
//   slot     the user's side only (stage 29, ../draftNight/slotWorth.ts): a
//            pick of the class being drafted is worth more to the user than
//            its price when a player their board has far above the market
//            should still be there, and less when the players the market
//            likes there are low on their board. What comes in less what
//            goes out. The other owner is read at the market's price.
//   dues     the league dues a team would have to pay ahead to give a pick
//            more than a year out (stage 28a, ./leagueDues.ts): a cost.
//   window   the user's side only (2026-12-04, tradeBoard.ts pastWindow): a
//            pick the user gets that their window has no use for (any pick
//            for a team trying to win, since that evening; one that drafts after
//            the season a later window opens in for any other) is marked
//            down to a share of what it reads as. A
//            cost. `later` counts a pick's price past the three seasons at
//            the rate the team counts its third season, whatever year the
//            pick drafts in, so a team built for next season read a 2029
//            first at more than its price and its own 28-year-old starter,
//            whose value sits in this season, at less: every board for a
//            Build team said "sell the starter for far picks". The user:
//            "if i am looking to be super competitive in 2027 then picks
//            that arrive in 2028 are essentially minimal value compared to
//            a player who will still be capeable in 2028".
//   floor    a player the team's best lineup leaves out in a season still
//            counts for FLOOR_SHARE of what that season of his is worth: he
//            is depth, and he can be traded on. Without it a pick counts at
//            its full price on every roster and a good player only where he
//            starts, and every deep team's board says "sell players for
//            picks". It also books what a trade does to the players it never
//            touches: the backup who becomes a starter stops being spare, and
//            the starter a new arrival pushes to the bench becomes spare.
//
// A team whose seasons count 40 / 35 / 25 (Direction's Dynasty weights, the
// same shape as the model's own 0.8 a season) reads a player who starts for
// it at the model's value: nothing is invented, value is only moved toward
// the seasons the team is built for. That is where both teams can gain from
// one trade: a pick is worth more to a seller than to a team on its last
// run, and a 29-year-old starter the other way round.
//
// The model's value of a player is taken half-way to the market's (the
// model is one season old and has known leans); a first- or second-year
// player the model has under the market stays at the market's price (the
// model can't see what he hasn't shown yet).
// ============================================================

import { VALUE_DECAY } from "../../projections/modelValue";
import { ordinal } from "../math";
import { pickLineupSlots } from "../lineup";
import type { ModelPosition } from "../../projections/playerLayer";
import type { TeamDirection } from "../direction/teamDirection";
import type { EngineAsset, PlayerAsset, SideRead, TankRace, ValueEngine } from "../valueEngine/engine";

const SEASON_WEEKS = 17;
/** The weights at which a team reads value the way the model does (Direction's Dynasty weights, D5). */
export const NEUTRAL_WEIGHTS: readonly [number, number, number] = [40, 35, 25];
/** How an owner with a likely buyer's / seller's odds counts the three seasons (Contender's and Rebuilding's weights). */
export const BUYER_WEIGHTS: readonly [number, number, number] = [50, 30, 20];
export const SELLER_WEIGHTS: readonly [number, number, number] = [10, 30, 60];
/** How much of a typical team's value sits past the three seasons, next to the three (the model's two later seasons
 *  at 0.8 a season on the third's 25: 25 × (0.8 + 0.64) ÷ 100). */
export const LATER_MASS = (NEUTRAL_WEIGHTS[2] * (VALUE_DECAY + VALUE_DECAY * VALUE_DECAY)) / 100;
/** The model's value of a player counts this much next to the market's. */
export const MODEL_SHARE = 0.5;
/** The market's package edge counts this much next to the use the team gets from the pieces. */
export const RESALE_SHARE = 0.5;
/** A season of a player the team's best lineup leaves out counts for this share of what it is worth. */
export const FLOOR_SHARE = 0.65;
/** Value per point above replacement when no model save could be read (the market stand-in's own rate: a point a
 *  week over a team's whole horizon ≈ 425 of dynasty value). */
export const STAND_IN_SCALE = 7.4;
/** With no model line and no peer to read from: the share of a player's value past the three seasons. */
const DEFAULT_LATER_SHARE = 0.3;
/**
 * A young cornerstone (stage 28a; the user on Fernando Mendoza, 2026-12-01: "a long term cornerstone for a rebuilding
 * team given his age and insulation being the 1.01"): a player in his first or second NFL season who was taken in
 * the first round. The user named a first-overall quarterback; the first round and every position are this file's
 * reading of "age and insulation". A team reads him at least as kindly as a pick: his whole value at the rate it
 * counts value past the three seasons, which is where nearly all of a pick's value sits. Without it a seller's
 * weights (10 / 30 / 60) count a pick at about 1.7 times its price and a rookie quarterback at about 1.1 times
 * his, and every rebuilding board sells the rookie for picks.
 */
export const CORNERSTONE_YEARS = 1;
export const CORNERSTONE_PICK = 32;
export const isCornerstone = (asset: EngineAsset): asset is PlayerAsset =>
  asset.kind === "player" && asset.draftPick != null && asset.draftPick >= 1 && asset.draftPick <= CORNERSTONE_PICK
  && asset.yearsExp != null && asset.yearsExp <= CORNERSTONE_YEARS;

export interface TimeProfile {
  /** How much each of the three seasons counts, as fractions that add up to 1. */
  weights: readonly [number, number, number];
  /** This season's points count against the team, as far as they move its draft slot (SideRead.race). */
  tank: boolean;
  /** Each season's weight next to the neutral team's, and the same for value past the three, made to add up to the
   *  neutral team's total: the profile moves value between seasons, it doesn't add any. */
  season: readonly [number, number, number];
  later: number;
}

/** `lean`: how far the weights are taken from the neutral team's toward the ones given (1 = all the way). */
export function timeProfile(weights: readonly [number, number, number], tank: boolean, lean = 1): TimeProfile {
  const total = weights[0] + weights[1] + weights[2] || 1;
  const neutral = NEUTRAL_WEIGHTS.map((x) => x / 100) as [number, number, number];
  const w = neutral.map((n, i) => Math.max(0.01, n + lean * (weights[i] / total - n))) as [number, number, number];
  const raw = w.map((x, i) => x / neutral[i]) as [number, number, number];
  const norm = (1 + LATER_MASS) / (1 + LATER_MASS * raw[2]);
  return { weights: w, tank, season: [raw[0] * norm, raw[1] * norm, raw[2] * norm], later: raw[2] * norm };
}

/** The user's own team: Direction's weights (the lane, or the one the user set by hand). */
export function ownProfile(direction: TeamDirection | null): TimeProfile {
  return timeProfile(direction?.weights ?? NEUTRAL_WEIGHTS, !!direction?.tank);
}

/** Another owner: how owners in his spot have traded (`likely`, from playoff odds), not the lane, which is the user's
 *  own rule (stage 20: teams labeled Fringe took the picks in only a third of their pick-for-player trades). */
export function otherProfile(direction: TeamDirection | null, lean = 1): TimeProfile {
  if (!direction) return timeProfile(NEUTRAL_WEIGHTS, false);
  if (direction.tanking || direction.likely === "seller") return timeProfile(SELLER_WEIGHTS, direction.tank || direction.tanking, lean);
  if (direction.likely === "buyer") return timeProfile(BUYER_WEIGHTS, false, lean);
  return timeProfile(NEUTRAL_WEIGHTS, false);
}

export interface GainRead {
  /** Everything below added up: what the trade is worth to the team, on the market's scale. */
  total: number;
  /** The lineup change in each of the three seasons, as value, at this team's weights. */
  seasons: [number, number, number];
  lineup: number;
  /** Value past the three seasons, in − out, at this team's rate. */
  later: number;
  /** The market's package edge at half weight. */
  resale: number;
  /** The resale floor: the change in what the players outside the team's best lineup count for (GainContext.spareOf). */
  fit: number;
  /** What a dropped player costs when the trade brings more players than the roster has room for. */
  dropCost: number;
  /** The user's own stance on the pieces (Want / Avoid / Selling / Keep): what he gets counted at his price for
   *  them, less the same for what he gives. 0 for the other owner, and with no stance set. */
  stance: number;
  /** Price timing: the coming two months' price moves of what the user gets, less the same for what he gives, at
   *  the share his lane allows. 0 for the other owner, and when no date was given. */
  timing: number;
  /** Young cornerstones (isCornerstone) read at least as a pick is: the top-up for the ones the team gets, less
   *  the same for the ones it gives; and, on the user's side, what letting a cornerstone quarterback go costs a team
   *  that isn't pushing (GeneratorModel.cornerstonePremium). 0 when no cornerstone moves. */
  cornerstone: number;
  /** The slot premium: what the picks the user gets are worth to them over (or under) the market's price, by who on
   *  their board should still be there, less the same for the picks they give. 0 for the other owner, and when no
   *  draft is read. */
  slot: number;
  /** League dues the team would have to pay ahead to give the picks it gives (tradeBoard.ts duesSeasons), as value.
   *  A cost: taken off the total. 0 with no picks far enough out, and when no rule was read. */
  dues: number;
  /** What the picks the user gets that draft after the season their team is built for are marked down by
   *  (tradeBoard.ts pastWindow, GeneratorModel.window). A cost: taken off the total. 0 for the other owner, with no
   *  such pick, and for a team whose window is open now or isn't in sight. */
  window: number;
}

export interface GainContext {
  /** Market value per point above replacement (the model's dynasty scale). */
  scale: number;
  /** Value of one lineup point a week for one season at full weight. */
  pointValue: number;
  /** What a piece is worth past the three seasons, before any team's rate. */
  laterOf: (asset: EngineAsset) => number;
  /** The value a player is read at: the model's half-way to the market's. */
  worthOf: (asset: EngineAsset) => number;
  /** What a roster's spare players count for: each season a player sits outside the best lineup, FLOOR_SHARE of what
   *  that season of his is worth at the team's rate (his price less the part past the three seasons, split by his
   *  points a week in each). Availability is left out: the lineup is filled once a season, best first. */
  spareOf: (playerIds: readonly string[], profile: TimeProfile, floorShare?: number) => number;
}

/**
 * The pieces every gain is built from, once per engine. `young`: a first- or second-year player (the model's value
 * never pulls him under the market's). `shift`: a price multiplier on every read of a piece, both teams' (1 = none).
 * The board doesn't pass it: the user's Want / Avoid / Selling / Keep stances count on his own side only, through
 * `stanceValue` below.
 */
export function gainContext(engine: ValueEngine, opts: { young?: (id: string) => boolean; shift?: (asset: EngineAsset) => number; modelShare?: number } = {}): GainContext {
  const modelShare = opts.modelShare ?? MODEL_SHARE;
  const scale = engine.values && engine.values.dynastyScale > 0 ? engine.values.dynastyScale : STAND_IN_SCALE;
  const pointValue = SEASON_WEEKS * scale;
  // The engine's three seasons: in season, the rest of this one + the model's first two; out of season, its first three.
  const firstLater = engine.mode === "ros" ? 2 : 3;
  const share = (id: string): number | null => {
    const v = engine.values?.values.get(id);
    if (!v || !(v.dynastyPar > 0)) return null;
    let later = 0;
    v.seasonsAbove.forEach((above, k) => { if (k >= firstLater) later += above * Math.pow(VALUE_DECAY, k); });
    return Math.min(1, later / v.dynastyPar);
  };
  // A player with no model line takes the middle share of the players around his age at his position.
  let peers: Map<string, number> | null = null;
  const peerShare = (pos: ModelPosition, age: number | null): number => {
    if (!peers) {
      const lists = new Map<string, number[]>();
      for (const id of engine.values?.values.keys() ?? []) {
        const s = share(id), p = s != null ? engine.player(id) : null;
        if (s == null || !p) continue;
        for (const key of [`${p.pos}|${p.age == null ? "?" : Math.round(p.age)}`, `${p.pos}|?`]) {
          const list = lists.get(key) ?? [];
          list.push(s);
          lists.set(key, list);
        }
      }
      peers = new Map();
      for (const [key, list] of lists) { list.sort((a, b) => a - b); peers.set(key, list[Math.floor(list.length / 2)]); }
    }
    return peers.get(`${pos}|${age == null ? "?" : Math.round(age)}`) ?? peers.get(`${pos}|?`) ?? DEFAULT_LATER_SHARE;
  };
  const worthOf = (asset: EngineAsset): number => {
    const stance = opts.shift?.(asset) ?? 1;
    if (asset.kind === "pick") return asset.market * stance;
    if (asset.model == null) return asset.market * stance;
    if (asset.model < asset.market && opts.young?.(asset.id)) return asset.market * stance;
    return (modelShare * asset.model + (1 - modelShare) * asset.market) * stance;
  };
  const laterCache = new Map<string, number>();
  const laterOf = (asset: EngineAsset): number => {
    const key = asset.kind === "pick" ? `p:${asset.key}` : asset.id;
    const hit = laterCache.get(key);
    if (hit != null) return hit;
    let out: number;
    if (asset.kind === "pick") {
      // The market's price less what the pick adds inside the three seasons, read the way a neutral team reads it.
      const inside = pointValue * (asset.adds[0] + (NEUTRAL_WEIGHTS[1] / NEUTRAL_WEIGHTS[0]) * asset.adds[1] + (NEUTRAL_WEIGHTS[2] / NEUTRAL_WEIGHTS[0]) * asset.adds[2]);
      out = Math.max(0, worthOf(asset) - inside);
    } else {
      out = worthOf(asset) * (share(asset.id) ?? peerShare(asset.pos, asset.age));
    }
    laterCache.set(key, out);
    return out;
  };
  const insideCache = new Map<string, [number, number, number]>();
  const insideOf = (asset: PlayerAsset): [number, number, number] => {
    const hit = insideCache.get(asset.id);
    if (hit) return hit;
    const inside = Math.max(0, worthOf(asset) - laterOf(asset));
    const parts = asset.perWeek.map((w, y) => Math.max(0, w) * (NEUTRAL_WEIGHTS[y] / NEUTRAL_WEIGHTS[0]));
    const total = parts[0] + parts[1] + parts[2];
    const out = (total > 0 ? parts.map((p) => (inside * p) / total) : NEUTRAL_WEIGHTS.map((n) => (inside * n) / 100)) as [number, number, number];
    insideCache.set(asset.id, out);
    return out;
  };
  const spareOf = (playerIds: readonly string[], profile: TimeProfile, floorShare: number = FLOOR_SHARE): number => {
    if (!(floorShare > 0)) return 0;
    const assets = playerIds.map((id) => engine.player(id)).filter((a): a is PlayerAsset => !!a);
    let spare = 0;
    for (const y of [0, 1, 2] as const) {
      const order = assets.filter((a) => a.perWeek[y] > 0).sort((a, b) => b.perWeek[y] - a.perWeek[y] || a.id.localeCompare(b.id));
      const seated = new Set(pickLineupSlots(engine.slots, order, (a) => a.pos).filter((i) => i >= 0).map((i) => order[i].id));
      for (const a of assets) if (!seated.has(a.id)) spare += insideOf(a)[y] * profile.season[y];
    }
    return floorShare * spare;
  };
  return { scale, pointValue, laterOf, worthOf, spareOf };
}

/** What the trade is worth to one side, read at `profile`. */
export function sideGain(side: SideRead, profile: TimeProfile, ctx: GainContext, opts: { dropCost?: number; resaleShare?: number; fit?: number; stance?: number; timing?: number; cornerstone?: number; dues?: number; slot?: number; window?: number } = {}): GainRead {
  const d = [side.now, side.lineup.years[1], side.lineup.years[2]];
  const neutral0 = NEUTRAL_WEIGHTS[0];
  const rate = (y: 0 | 1 | 2) => ctx.pointValue * (NEUTRAL_WEIGHTS[y] / neutral0) * profile.season[y];
  // A tanking team: only the part of this season's change that still moves its draft slot counts, and against it.
  const seasons: [number, number, number] = [
    rate(0) * (profile.tank ? -(side.race ? side.race.now : d[0]) : d[0]),
    rate(1) * d[1],
    rate(2) * d[2],
  ];
  const lineup = seasons[0] + seasons[1] + seasons[2];
  let laterIn = 0, laterOut = 0;
  for (const a of side.gets) laterIn += ctx.laterOf(a);
  for (const a of side.gives) laterOut += ctx.laterOf(a);
  const later = profile.later * (laterIn - laterOut);
  const resale = (opts.resaleShare ?? RESALE_SHARE) * (side.market.gets - side.market.gives);
  const dropCost = opts.dropCost ?? 0, fit = opts.fit ?? 0, stance = opts.stance ?? 0, timing = opts.timing ?? 0, cornerstone = opts.cornerstone ?? 0, dues = opts.dues ?? 0, slot = opts.slot ?? 0, window = opts.window ?? 0;
  return { total: lineup + later + resale + fit + stance + timing + cornerstone + slot - dropCost - dues - window, seasons, lineup, later, resale, fit, dropCost, stance, timing, cornerstone, slot, dues, window };
}

/**
 * The race for the first pick in a sentence, for a team this season's points count against (SideRead.race; the cards
 * and the Calculator's read show it). `you`: the user's own team. Null with no race read.
 */
export function tankRaceText(race: TankRace | null | undefined, you: boolean): string | null {
  if (!race) return null;
  const pts = (x: number) => Math.round(Math.abs(x)).toLocaleString("en-US");
  const who = you ? "You" : "This team", it = you ? "you" : "it";
  if (race.weeks === 0) return "The regular season is over, so Max PF and the draft order are set: points this season count for nothing either way.";
  const left = `${race.weeks} regular-season week${race.weeks === 1 ? "" : "s"} to play`;
  const s = you ? "" : "s";
  if (race.over == null) {
    // Nobody projects under it.
    const by = race.under ?? 0;
    if (by >= race.cushion) {
      const room = pts(by - race.cushion);
      return race.now > 0
        ? `${who} already project${s} last in Max PF by ${pts(by)} points with ${left}. This adds more than the ${room} ${it} could add and stay safely there.`
        : `${who} already project${s} last in Max PF by ${pts(by)} points with ${left}: fewer points add nothing, and ${it} could add ${room} and stay safely there.`;
    }
    return `${who} project${s} last in Max PF by only ${pts(by)} points with ${left}: fewer points count until ${it} ${you ? "are" : "is"} ${pts(race.cushion)} under the next team (${pts(race.cushion - by)} to go), and for nothing past that.`;
  }
  const up = race.under != null ? ` and ${pts(race.under)} under the next one up` : "";
  return `${who} project${s} ${ordinal(race.place)}-lowest of ${race.teams} in Max PF with ${left}: ${pts(race.over)} points over the next team down${up}. This season's points count only within ${pts(race.cushion)} points of a team, either way: past that they can't change the draft order.`;
}

/**
 * How much more a cornerstone counts to a team than his own read says. `own`: what moving him by himself reads as to
 * the team (lineup points, value past them and depth), as the size of the move: what getting him adds, or what
 * giving him costs. The top-up takes that to his whole value at the team's rate for later seasons, and is 0 when
 * the team already reads him that high (a team pushing for this season, for which he starts). `young`: the player is
 * one owners hold as young (tradeBoard.ts heldYoung, stage A of the 2026-12-04 answers plan), read the same way
 * whatever round he was drafted in.
 */
export function cornerstoneTopUp(asset: EngineAsset, own: number, profile: TimeProfile, ctx: GainContext, young = false): number {
  if (asset.kind !== "player" || (!young && !isCornerstone(asset))) return 0;
  return Math.max(0, ctx.worthOf(asset) * profile.later - own);
}

/**
 * The user's stance on a list of pieces, as value: (his multiplier − 1) × what each is read at. A piece he wants at
 * 1.25× is worth a quarter more to him than the read says; one he is selling at 0.8× a fifth less. Added for what he
 * gets, taken off for what he gives, and only on his own side of a trade: the other owner never sees it.
 */
export function stanceValue(assets: readonly EngineAsset[], ctx: GainContext, shift: ((asset: EngineAsset) => number) | undefined): number {
  if (!shift) return 0;
  let out = 0;
  for (const a of assets) {
    const m = shift(a);
    if (m !== 1 && Number.isFinite(m)) out += (m - 1) * ctx.worthOf(a);
  }
  return out;
}
