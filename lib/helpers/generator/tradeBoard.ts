// ============================================================
// The trade generator (stage 24 of the 2026-11-30 Trade Finder rework plan).
// Pure: the league's value engine, the user's roster and what is known about
// each other owner in; a ranked board of offers out. The new Finder screen
// (stage 25), the Calculator's target mode (26) and the all-leagues board
// (28) read it. Nothing here is shared with the old Finder.
// ============================================================
// Three reads of every offer, the plan's 11/30 call:
//
//   would he say yes      the acceptance model (../acceptance/acceptanceModel.ts)
//   does it make sense    what the trade is worth to HIS team, read the way
//   for his team          owners in his spot trade (./tradeGain.ts
//                         otherProfile). Under a floor, or `senseless` by the
//                         engine, the offer is never shown
//   does it help the      what it is worth to the user's team, by the user's
//   user                  own Direction
//
// Rank = the chance of a yes, squared, × what the trade is worth to the user.
// The plan's call was chance × gain. The chance is the half that has been
// checked against answers (stage 23, held out by owner); the gain can't be,
// and it runs from a few hundred to several thousand on one board, so in a
// plain product it decides the order almost alone. Squared, the chance
// counts as much as the gain does, which is also the user's own order of
// priorities (fewer offers that are never accepted, then the size of the
// win). The completed trades the generator can rebuild are too few to tell
// the two orders apart (scripts/model/fit-generator.ts section 3): this is
// a call, `chancePower` in models/generator.json.
//
// Two passes, because a full read of a trade costs about half a millisecond
// and a team can be paired with another in tens of thousands of ways:
//
//   1  every shape up to three pieces for two, on numbers that cost nothing:
//      the two packages at the market's price, the acceptance model, and each
//      piece's worth to each team taken one at a time (one engine read a
//      piece). The cuts that need nothing else are applied here.
//   2  the best few per owner are read in full by the engine (the lineups
//      with every piece moved at once), the gains are worked out exactly,
//      and the rest of the cuts are applied.
//
// What is cut, and nothing else (each from the user's answers or a measured
// number in models/generator.json; the old Finder's ~30 scoring terms and
// its gates are gone, HANDOFF §10 lists each one's fate):
//
//   • he is asked to come out further behind on the market than the owner
//     who said yes did in three accepted offers out of four (no lowball; the
//     user: "I wouldn't want the embarrassment"). It is also where the
//     middle half of the user's own sent offers ends, which is the range
//     the acceptance model was fitted on
//   • the user comes out behind on the market by more than the user's own
//     rule allows (5%; a team with a real title shot up to 5% more per title
//     point gained, 25% at most: the answers on 8.2 and 8.4)
//   • the chance of a yes is under half a typical offer's; or under a
//     typical offer's without a gain in the top fifth
//   • the trade is worth too little to the user to be worth an offer
//   • the trade isn't worth an offer to HIS team either (the same bar, read
//     the way owners in his spot trade), or the engine calls it senseless
//     for him. The first run without this bar filled every board with
//     offers like one first-round pick for two: the acceptance model was
//     fitted on offers the user thought worth sending, and says little
//     about ones nobody would send
//   • a team not pushing for this season would get a starter unlikely to
//     still be one in the season it is built for (any piece, since stage 25)
//   • a piece too small next to its side's best piece to be more than padding,
//     or a whole trade too small to be more than a waiver-wire swap
//   • what the offer log says of this owner (stage 25, ./offerMemory.ts): a
//     piece he said he won't sell, a piece of the user's he said he doesn't
//     want, and, after a no over the price, anything for the same pieces
//     that isn't a better offer
// ============================================================

import {
  ACCEPT_MODEL, acceptChance, acceptSide, chanceOf, featuresFromSides, packageAt,
  type AcceptFacts, type AcceptModel, type AcceptPiece, type AcceptRead, type AcceptSide,
} from "../acceptance/acceptanceModel";
import type { DirectionPick } from "../direction/pickSlots";
import { assetTiming } from "../priceTiming/priceTiming";
import { TARGET_START_CHANCE, type EngineAsset, type SideRead, type TradeInput, type TradeRead, type ValueEngine } from "../valueEngine/engine";
import generatorJson from "./models/generator.json";
import {
  gainContext, otherProfile, ownProfile, sideGain, stanceValue, FLOOR_SHARE, RESALE_SHARE, type GainContext, type GainRead, type TimeProfile,
} from "./tradeGain";

export interface GeneratorModel {
  fitted: string;
  /** A piece under this market value is never offered or asked for. */
  minPiece: number;
  /** The bigger of the two packages is worth at least this much: under it a trade is a waiver-wire swap. */
  minPackage: number;
  /** Every piece of a side is worth at least this share of the side's best piece (anything smaller is padding). */
  padShare: number;
  /** He is never asked to come out further behind than this, as a share of the bigger package at the even exponent. */
  maxBehind: number;
  /** How far behind on the market the user may come out: `base`, and for a team with a real title shot `perTitlePoint`
   *  more per title point the trade adds, up to `cap`. */
  userBehind: { base: number; perTitlePoint: number; cap: number };
  /** An offer needs this share of a typical offer's chance, */
  minChanceShare: number;
  /** and one under the typical chance needs a gain in this top share of what passed. */
  topGainShare: number;
  /** Rank = chance^chancePower × gain. */
  chancePower: number;
  /** What a season of a player left outside a team's best lineup counts for (tradeGain.ts FLOOR_SHARE). */
  floorShare: number;
  /** The smallest gain worth an offer: this much, or this share of the bigger package. */
  minGain: number;
  minGainShare: number;
  /** The trade has to be worth at least this share of the bigger package to HIS team, read the way owners in his
   *  spot trade. */
  theirFloorShare: number;
  /** How much of a coming price move counts for the user's team (price timing, stage 27): a team pushing for this
   *  season trades for points first and a resale second; every other lane counts it in full (the user's answer on
   *  V4: flips on rebuilds, sometimes on contenders). */
  timingShare: { push: number; other: number };
  /** A team not pushing for this season never gets a starter unlikely to still be one in the season it is built
   *  for, as the best piece or as any other (the user's standing rule: a team that isn't contending never acquires
   *  an aging veteran; off when other owners' trades are read). Stage 24 checked the best piece only, and the
   *  first live board of stage 25 handed a rebuilding team a 28-year-old running back as the second piece. */
  lateVetRule: boolean;
  /** Offers read in full per owner, and how many of them may ask for the same pieces. */
  perPartner: number;
  perAsk: number;
  /** Two- and three-piece sides are built from each roster's most valuable pieces. */
  pairPool: { give: number; ask: number };
  triplePool: number;
  /** On the board: offers to one owner, offers asking him for the same piece, offers giving the same piece, offers
   *  asking him for exactly the same pieces. */
  caps: { partner: number; asked: number; given: number; sameAsk: number };
  limit: number;
  /** Ranked offers kept behind the board (the next ones up when the user discards). */
  pool: number;
}

export const GENERATOR_MODEL = generatorJson as unknown as GeneratorModel;

export interface BoardOwner {
  /** Completed trades between him and the user, every league the two share (the owner book). */
  deals: number;
  /** How many of the 32 most valuable QBs he holds (null = not known). */
  capableQbs: number | null;
}

export interface BoardInput {
  engine: ValueEngine;
  myRosterId: number;
  rosters: readonly { roster_id: number | string; players?: readonly string[] | null }[];
  /** Every owned pick in the league (what the engine was built on). */
  picks: readonly DirectionPick[];
  owner: (rosterId: number) => BoardOwner;
  /** A first- or second-year player: the model's value never pulls him under the market's. */
  young?: (id: string) => boolean;
  /** The user's stance on a piece as a price multiplier (1 = none). It counts on the user's side only: a piece got
   *  is worth that much more or less to him, a piece given costs him that much more or less (tradeGain.ts
   *  stanceValue). */
  shift?: (asset: EngineAsset) => number;
  /** The user's pieces that are never offered, by key (pieceKey). */
  keep?: ReadonlySet<string>;
  /** His pieces that are not asked for now (he said he won't sell: a decline still on its timer). */
  avoid?: (partnerRosterId: number, key: string) => boolean;
  /** The user's pieces that are not offered to this owner now (he said he doesn't want them). */
  avoidGive?: (partnerRosterId: number, key: string) => boolean;
  /** The package (at the even exponent) this owner already turned down for exactly these pieces of his, when he said
   *  the price was the reason: only a better offer for them is shown (PRICED_STEP over it). Null = none. */
  priced?: (partnerRosterId: number, askKeys: readonly string[]) => number | null;
  /** Offers already out or lately sent (tradeFingerprint). */
  skip?: ReadonlySet<string>;
  /** Only these owners. */
  partners?: readonly number[];
  /** Every offer gives / asks for these pieces (the Calculator's target mode). */
  mustGive?: readonly string[];
  mustGet?: readonly string[];
  /** Open roster spots (null = not known: no drop is counted). */
  openSpots?: (rosterId: number) => number | null;
  /** One offer to follow through the first pass (tradeFingerprint): `TradeBoard.probe` says where it went (the
   *  why-not tool and the offline check). */
  probe?: string;
  /** How the user's team counts the seasons, when it isn't Direction's own read of it (the offline check reads other
   *  owners' trades the way owners in their spot trade). */
  profile?: TimeProfile;
  /** The day prices are read on (UTC ms): with it, the coming two months' price moves count on the user's side
   *  (GainRead.timing). Absent = no timing read (the offline checks, and tests that pin a board). */
  at?: number;
  limit?: number;
  model?: GeneratorModel;
  acceptModel?: AcceptModel;
}

export type TradePurpose = "now" | "next" | "later" | "value" | "tank";
export const PURPOSE_LABEL: Readonly<Record<TradePurpose, string>> = {
  now: "Points this season",
  next: "Next season",
  later: "Later seasons",
  value: "Value",
  tank: "Fewer points now",
};

export interface BoardTrade {
  /** tradeFingerprint: the same offer reads the same key every time. */
  key: string;
  partnerRosterId: number;
  give: EngineAsset[];
  get: EngineAsset[];
  /** The trade as the engine and the Calculator take it (a = the user). */
  input: TradeInput;
  read: TradeRead;
  /** The chance he says yes, and the model's full read of it. */
  chance: number;
  accept: AcceptRead;
  facts: AcceptFacts;
  /** What the trade is worth to the user's team and to his. */
  gain: GainRead;
  theirs: GainRead;
  /** chance^chancePower × gain: the board's order. */
  score: number;
  purpose: TradePurpose;
  /** "2 for 1": what the user gives for what the user gets. */
  shape: string;
  /** Under a typical offer's chance; shown for the size of its gain. */
  longShot: boolean;
}

export type RejectReason =
  | "lowball" | "userBehind" | "chance" | "gain" | "theirGain" | "senseless" | "lateVet" | "longShot" | "skipped" | "unread" | "small" | "priced";

/** After a decline over the price, the next offer for the same pieces has to be worth this much more to him. */
export const PRICED_STEP = 0.05;

export interface TradeBoard {
  /** The board, best first, at most `limit`. */
  trades: BoardTrade[];
  /** The ranked offers behind it. */
  pool: BoardTrade[];
  /** A typical offer's chance (what "about average" means on a card). */
  typicalChance: number;
  /** Where the probed offer went: a cut's name, "unread" (it passed the first pass but wasn't among the best read in
   *  full), "read" (it was read in full), or "not built" (a piece outside the pools, or a shape it doesn't build). */
  probe?: string;
  stats: {
    partners: number;
    /** Pairings looked at in the first pass, offers read in full, offers that passed every cut. */
    considered: number;
    read: number;
    passed: number;
    engineReads: number;
    rejected: Partial<Record<RejectReason, number>>;
  };
}

// ── Pieces and sides ─────────────────────────────────────────

export const pieceKey = (asset: EngineAsset): string => (asset.kind === "pick" ? `pick:${asset.key}` : asset.id);

/** The same offer always reads the same key: the partner, what the user gives, what the user gets. */
export function tradeFingerprint(partnerRosterId: number, giveKeys: readonly string[], getKeys: readonly string[]): string {
  return `${partnerRosterId}|${[...giveKeys].sort().join(",")}|${[...getKeys].sort().join(",")}`;
}

interface Piece {
  key: string;
  asset: EngineAsset;
  market: number;
  /** Price × the move expected over the next two months (0 with no date given). */
  timing: number;
  accept: AcceptPiece;
  playerId: string | null;
  pick: DirectionPick | null;
}

interface Side {
  pieces: Piece[];
  keys: string[];
  /** The package at the even exponent (the engine's) and as the acceptance model reads it. */
  even: number;
  accept: AcceptSide;
  players: number;
  /** The pieces' coming price moves added up, as value. */
  timing: number;
}

function sidesOf(pieces: readonly Piece[], max: 1 | 2 | 3, pairPool: number, triplePool: number, k: number, acceptK: number, padShare: number, must: readonly string[]): Side[] {
  // Most valuable first; a piece every offer has to carry leads, so it is inside every pool.
  const ordered = [...pieces].sort((a, b) => Number(must.includes(b.key)) - Number(must.includes(a.key)) || b.market - a.market || a.key.localeCompare(b.key));
  const out: Side[] = [];
  const push = (list: Piece[]) => {
    if (must.length > 0 && !must.every((key) => list.some((p) => p.key === key))) return;
    const best = list.reduce((m, p) => Math.max(m, p.market), 0);
    if (list.length > 1 && list.some((p) => p.market < padShare * best)) return;
    out.push({
      pieces: list, keys: list.map((p) => p.key),
      even: packageAt(list.map((p) => p.market), k),
      accept: acceptSide(list.map((p) => p.accept), acceptK),
      players: list.filter((p) => p.playerId != null).length,
      timing: list.reduce((s, p) => s + p.timing, 0),
    });
  };
  for (const p of ordered) push([p]);
  if (max >= 2) {
    const pool = ordered.slice(0, pairPool);
    for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) push([pool[i], pool[j]]);
  }
  if (max >= 3) {
    const pool = ordered.slice(0, triplePool);
    for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) for (let l = j + 1; l < pool.length; l++) push([pool[i], pool[j], pool[l]]);
  }
  return out;
}

/** The first pass adds up each piece's worth one at a time, which is rough: his side is only cut there when it reads
 *  this far under the floor (as a share of the bigger package). The full read decides. */
const FIRST_PASS_SLACK = 0.1;

/** How a piece looks on a card: two picks of the same class, round and projected slot are the same piece to the eye. */
const lookOf = (asset: EngineAsset): string =>
  asset.kind === "pick" ? `pick:${asset.season}-${asset.round}-${asset.slot ? Math.round(asset.slot.slot) : "?"}` : asset.id;

/** An offer as it looks on a card: the same for two offers that differ only by a pick swapped for its twin. */
export const tradeLook = (partnerRosterId: number, give: readonly EngineAsset[], get: readonly EngineAsset[]): string =>
  `${partnerRosterId}|${give.map(lookOf).sort().join(",")}|${get.map(lookOf).sort().join(",")}`;

const quantile = (sorted: readonly number[], q: number): number =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))] : 0;

function purposeOf(gain: GainRead, tank: boolean): TradePurpose {
  const parts: Array<[TradePurpose, number]> = [
    [tank ? "tank" : "now", gain.seasons[0]], ["next", gain.seasons[1]], ["later", gain.seasons[2] + gain.later], ["value", gain.resale + gain.timing],
  ];
  parts.sort((a, b) => b[1] - a[1]);
  return parts[0][0];
}

/** The cheapest players a roster would have to cut to fit the trade: their market value added up. */
function dropCostOf(engine: ValueEngine, rosterId: number, gives: readonly string[], gets: readonly string[], open: number | null | undefined): number {
  if (open == null) return 0;
  const over = gets.length - gives.length - Math.max(0, open);
  if (over <= 0) return 0;
  const out = new Set(gives);
  const after = [...(engine.team(rosterId)?.players ?? []).filter((id) => !out.has(id)), ...gets];
  const values = after.map((id) => engine.player(id)?.market ?? 0).sort((a, b) => a - b);
  return values.slice(0, over).reduce((s, v) => s + v, 0);
}

/** A starter today with under TARGET_START_CHANCE of still being one in the season the team is built for. */
export function isLateVet(engine: ValueEngine, asset: EngineAsset, direction: SideRead["direction"]): boolean {
  if (asset.kind !== "player" || !direction || !(direction.targetYear > engine.season) || (asset.tier ?? 0) < 1) return false;
  const chance = engine.startChanceIn(asset.id, direction.targetYear);
  return chance != null && chance < TARGET_START_CHANCE;
}

// ── The resale floor, and each piece by itself ───────────────

type PieceMove = { players: string[]; picks: DirectionPick[] };
const NO_MOVE: PieceMove = { players: [], picks: [] };

const rosterAfter = (engine: ValueEngine, rosterId: number, gives: readonly string[], gets: readonly string[]): string[] => {
  const out = new Set(gives);
  const before = engine.team(rosterId)?.players ?? [];
  return [...before.filter((id) => !out.has(id)), ...gets.filter((id) => !before.includes(id))];
};

/** The resale floor's part of a trade, for each side: what its spare players count for after, less before. */
export function tradeFit(
  engine: ValueEngine, ctx: GainContext, trade: TradeInput, pa: TimeProfile, pb: TimeProfile, floorShare: number = FLOOR_SHARE
): { a: number; b: number } {
  const side = (rosterId: number, profile: TimeProfile, gives: readonly string[], gets: readonly string[]): number => {
    if (gives.length === 0 && gets.length === 0) return 0;
    return ctx.spareOf(rosterAfter(engine, rosterId, gives, gets), profile, floorShare) - ctx.spareOf(engine.team(rosterId)?.players ?? [], profile, floorShare);
  };
  return { a: side(trade.a.rosterId, pa, trade.a.players, trade.b.players), b: side(trade.b.rosterId, pb, trade.b.players, trade.a.players) };
}

/** One piece moved by itself between two teams (`fromA`: a gives it): what that is worth to each, the floor counted. */
function pieceWorth(
  engine: ValueEngine, ctx: GainContext, a: number, b: number, pa: TimeProfile, pb: TimeProfile, move: PieceMove, fromA: boolean, floorShare: number
): { a: number; b: number } {
  const trade: TradeInput = { a: { rosterId: a, ...(fromA ? move : NO_MOVE) }, b: { rosterId: b, ...(fromA ? NO_MOVE : move) } };
  const read = engine.readTrade(trade);
  if (!read) return { a: 0, b: 0 };
  const ga = sideGain(read.a, pa, ctx), gb = sideGain(read.b, pb, ctx);
  const fit = tradeFit(engine, ctx, trade, pa, pb, floorShare);
  return { a: ga.lineup + ga.later + fit.a, b: gb.lineup + gb.later + fit.b };
}

// ── The run ──────────────────────────────────────────────────

interface Candidate { give: Side; ask: Side; chance: number; score: number; key: string }
interface Scored { partnerRosterId: number; give: Side; ask: Side; read: TradeRead; chance: number; gain: GainRead; theirs: GainRead; score: number; key: string }

export interface BoardRun {
  /** The owners to read, in roster order. */
  partners: number[];
  /** Read one owner (the screen yields between owners so a phone stays responsive). */
  runPartner: (rosterId: number) => void;
  /** Rank what has been read so far. */
  result: () => TradeBoard;
}

export function startTradeBoard(input: BoardInput): BoardRun {
  const model = input.model ?? GENERATOR_MODEL;
  const acceptModel = input.acceptModel ?? ACCEPT_MODEL;
  const { engine, myRosterId } = input;
  const ctx: GainContext = gainContext(engine, { young: input.young });
  const me = engine.team(myRosterId);
  const myProfile = input.profile ?? ownProfile(me?.direction ?? null);
  // The user's stance on a side's pieces, as value (0 with none set).
  const stances = new Map<Side, number>();
  const stanceOf = (side: Side): number => {
    if (!input.shift) return 0;
    let hit = stances.get(side);
    if (hit == null) { hit = stanceValue(side.pieces.map((p) => p.asset), ctx, input.shift); stances.set(side, hit); }
    return hit;
  };
  const pushing = me?.direction?.lane === "push";
  // Price timing: what each piece's price is expected to do over the next two months, as value, at the lane's share.
  const teams = input.rosters.length;
  const timingShare = input.at == null ? 0 : pushing ? model.timingShare.push : model.timingShare.other;
  const timingOf = (asset: EngineAsset): number => (timingShare === 0 ? 0 : asset.market * assetTiming(asset, input.at!, teams).change);
  const k = engine.k;
  const base = acceptModel.base.rate;
  const minChance = model.minChanceShare * base;
  const scoreOf = (chance: number, gain: number) => Math.pow(chance, model.chancePower) * gain;
  const stats: TradeBoard["stats"] = { partners: 0, considered: 0, read: 0, passed: 0, engineReads: 0, rejected: {} };
  const reject = (why: RejectReason, n = 1) => { stats.rejected[why] = (stats.rejected[why] ?? 0) + n; };

  const owned = new Map<number, DirectionPick[]>();
  for (const p of input.picks) {
    const id = Number(p.owner_id);
    if (!owned.has(id)) owned.set(id, []);
    owned.get(id)!.push(p);
  }
  const piecesOf = (rosterId: number): Piece[] => {
    const out: Piece[] = [];
    for (const id of engine.team(rosterId)?.players ?? []) {
      const asset = engine.player(id);
      if (!asset || asset.market < model.minPiece) continue;
      out.push({ key: asset.id, asset, market: asset.market, timing: timingOf(asset), accept: { value: asset.market, pick: false, position: asset.pos }, playerId: id, pick: null });
    }
    for (const p of owned.get(rosterId) ?? []) {
      const asset = engine.pick(p);
      if (asset.market < model.minPiece) continue;
      out.push({ key: pieceKey(asset), asset, market: asset.market, timing: timingOf(asset), accept: { value: asset.market, pick: true, position: null }, playerId: null, pick: p });
    }
    return out;
  };
  const sideInput = (rosterId: number, pieces: readonly Piece[]) => ({
    rosterId,
    players: pieces.filter((p) => p.playerId != null).map((p) => p.playerId!),
    picks: pieces.filter((p) => p.pick != null).map((p) => p.pick!),
  });

  const mine = me ? piecesOf(myRosterId).filter((p) => !input.keep?.has(p.key)) : [];
  const giveSides = sidesOf(mine, 3, model.pairPool.give, model.triplePool, k, acceptModel.k, model.padShare, input.mustGive ?? []);
  const scored: Scored[] = [];
  let probe: string | undefined = input.probe ? "not built" : undefined;

  const partners = input.rosters.map((r) => Number(r.roster_id))
    .filter((id) => id !== myRosterId && (!input.partners || input.partners.includes(id)))
    .sort((a, b) => a - b);

  const runPartner = (partnerId: number): void => {
    const him = engine.team(partnerId);
    if (!me || !him || giveSides.length === 0) return;
    // What this owner said he doesn't want is not offered to him again while the timer runs.
    const unwanted = input.avoidGive ? new Set(mine.filter((p) => input.avoidGive!(partnerId, p.key)).map((p) => p.key)) : null;
    const offerSides = unwanted && unwanted.size > 0 ? giveSides.filter((side) => !side.keys.some((key) => unwanted.has(key))) : giveSides;
    if (offerSides.length === 0) return;
    stats.partners++;
    const hisProfile: TimeProfile = otherProfile(him.direction);
    const lateRule = model.lateVetRule && !pushing;
    const his = piecesOf(partnerId).filter((p) => {
      if (input.avoid?.(partnerId, p.key)) return false;
      // A team that isn't pushing never asks for an aging starter, as the main piece or beside one.
      if (lateRule && isLateVet(engine, p.asset, me.direction)) return false;
      return true;
    });
    const askSides = sidesOf(his, 2, model.pairPool.ask, 0, k, acceptModel.k, model.padShare, input.mustGet ?? []);
    if (askSides.length === 0) return;
    const owner = input.owner(partnerId);

    // Each piece's worth to each team, moved by itself: one engine read a piece gives both teams' side of it.
    const single = (p: Piece, fromMe: boolean): { a: number; b: number } => {
      stats.engineReads++;
      const move = sideInput(0, [p]);
      return pieceWorth(engine, ctx, myRosterId, partnerId, myProfile, hisProfile, { players: move.players, picks: move.picks }, fromMe, model.floorShare);
    };
    const worth = new Map<string, { a: number; b: number }>();
    for (const p of new Set(offerSides.flatMap((side) => side.pieces))) worth.set(p.key, single(p, true));
    for (const p of his) worth.set(p.key, single(p, false));
    // A side added up from its pieces, one at a time: what moving it is worth to each team.
    const sums = new Map<Side, { a: number; b: number }>();
    const sumOf = (side: Side): { a: number; b: number } => {
      let hit = sums.get(side);
      if (hit) return hit;
      hit = { a: 0, b: 0 };
      for (const p of side.pieces) { const w = worth.get(p.key); if (w) { hit.a += w.a; hit.b += w.b; } }
      sums.set(side, hit);
      return hit;
    };

    // Pass 1.
    const loose = Math.max(model.userBehind.base, pushing ? model.userBehind.cap : 0);
    const found: Candidate[] = [];
    for (const ask of askSides) {
      const asked = sumOf(ask);
      const turnedDown = input.priced?.(partnerId, ask.keys) ?? null;
      for (const give of offerSides) {
        const given = sumOf(give);
        stats.considered++;
        const big = Math.max(give.even, ask.even);
        if (!(big >= model.minPackage) || !(big > 0)) continue;
        const key = input.probe || input.skip ? tradeFingerprint(partnerId, give.keys, ask.keys) : "";
        const out = (why: RejectReason) => { reject(why); if (input.probe && key === input.probe) probe = why; };
        const userEdge = (ask.even - give.even) / big;
        if (-userEdge < -model.maxBehind) { out("lowball"); continue; }
        if (userEdge < -loose) { out("userBehind"); continue; }
        const chance = chanceOf(featuresFromSides(give.accept, ask.accept, owner.deals, owner.capableQbs), acceptModel);
        if (chance < minChance) { out("chance"); continue; }
        if (turnedDown != null && give.even < turnedDown * (1 + PRICED_STEP)) { out("priced"); continue; }
        const resale = RESALE_SHARE * (ask.even - give.even);
        const gain = asked.a + given.a + resale + stanceOf(ask) - stanceOf(give) + timingShare * (ask.timing - give.timing);
        if (gain < Math.max(model.minGain, model.minGainShare * big) * 0.5) { out("gain"); continue; }
        // The one-piece-at-a-time numbers are rough for his side too: only a clear loss for him is cut here.
        if (asked.b + given.b - resale < (model.theirFloorShare - FIRST_PASS_SLACK) * big) { out("theirGain"); continue; }
        if (input.skip?.has(key)) { out("skipped"); continue; }
        if (input.probe && key === input.probe) probe = "unread";
        found.push({ give, ask, chance, score: scoreOf(chance, gain), key: key || tradeFingerprint(partnerId, give.keys, ask.keys) });
      }
    }
    found.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
    const perAsk = new Map<string, number>();
    const picked: Candidate[] = [];
    for (const c of found) {
      if (picked.length >= model.perPartner) break;
      const askKey = c.ask.keys.join(",");
      const n = perAsk.get(askKey) ?? 0;
      if (n >= model.perAsk) continue;
      perAsk.set(askKey, n + 1);
      picked.push(c);
    }
    reject("unread", found.length - picked.length);

    // Pass 2.
    for (const c of picked) {
      const tradeIn: TradeInput = { a: sideInput(myRosterId, c.give.pieces), b: sideInput(partnerId, c.ask.pieces) };
      const read = engine.readTrade(tradeIn);
      stats.engineReads++; stats.read++;
      if (input.probe && c.key === input.probe) probe = "read";
      if (!read) continue;
      if (read.b.senseless) { reject("senseless"); continue; }
      const big = Math.max(read.a.market.gives, read.a.market.gets);
      const fit = tradeFit(engine, ctx, tradeIn, myProfile, hisProfile, model.floorShare);
      const gain = sideGain(read.a, myProfile, ctx, {
        fit: fit.a,
        dropCost: dropCostOf(engine, myRosterId, tradeIn.a.players, tradeIn.b.players, input.openSpots?.(myRosterId)),
        stance: stanceOf(c.ask) - stanceOf(c.give),
        timing: timingShare * (c.ask.timing - c.give.timing),
      });
      const theirs = sideGain(read.b, hisProfile, ctx, {
        fit: fit.b,
        dropCost: dropCostOf(engine, partnerId, tradeIn.b.players, tradeIn.a.players, input.openSpots?.(partnerId)),
      });
      if (gain.total < Math.max(model.minGain, model.minGainShare * big)) { reject("gain"); continue; }
      if (theirs.total < model.theirFloorShare * big) { reject("theirGain"); continue; }
      const titleGain = read.a.title ? read.a.title.after - read.a.title.before : 0;
      const allowed = pushing
        ? Math.min(model.userBehind.cap, model.userBehind.base + model.userBehind.perTitlePoint * Math.max(0, titleGain))
        : model.userBehind.base;
      if (read.a.market.edge < -allowed) { reject("userBehind"); continue; }
      if (model.lateVetRule && !pushing && read.a.flags.some((f) => f.code === "mainLate")) { reject("lateVet"); continue; }
      scored.push({ partnerRosterId: partnerId, give: c.give, ask: c.ask, read, chance: c.chance, gain, theirs, score: scoreOf(c.chance, gain.total), key: c.key });
    }
  };

  const result = (): TradeBoard => {
    // An offer under a typical offer's chance needs a gain in the top share of everything that passed.
    const gains = scored.map((s) => s.gain.total).sort((a, b) => a - b);
    const topGain = quantile(gains, 1 - model.topGainShare);
    const ranked = scored.filter((s) => {
      if (s.chance >= base || s.gain.total >= topGain) return true;
      reject("longShot");
      return false;
    }).sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
    stats.passed = ranked.length;

    const limit = input.limit ?? model.limit;
    const perPartner = new Map<number, number>(), asked = new Map<string, number>(), given = new Map<string, number>(), askSets = new Map<string, number>(), looks = new Set<string>();
    const shown: Scored[] = [], behind: Scored[] = [];
    for (const s of ranked) {
      const askSet = `${s.partnerRosterId}|${s.ask.keys.join(",")}`;
      const look = tradeLook(s.partnerRosterId, s.give.pieces.map((p) => p.asset), s.ask.pieces.map((p) => p.asset));
      // The same offer to the eye (a pick swapped for its twin) is dropped, not kept behind the board.
      if (looks.has(look)) continue;
      const fits = shown.length < limit
        && (perPartner.get(s.partnerRosterId) ?? 0) < model.caps.partner
        && (askSets.get(askSet) ?? 0) < model.caps.sameAsk
        && s.ask.keys.every((key) => (asked.get(`${s.partnerRosterId}|${key}`) ?? 0) < model.caps.asked)
        && s.give.keys.every((key) => (given.get(key) ?? 0) < model.caps.given);
      if (!fits) { if (behind.length < model.pool) behind.push(s); continue; }
      shown.push(s);
      askSets.set(askSet, (askSets.get(askSet) ?? 0) + 1);
      looks.add(look);
      perPartner.set(s.partnerRosterId, (perPartner.get(s.partnerRosterId) ?? 0) + 1);
      for (const key of s.ask.keys) asked.set(`${s.partnerRosterId}|${key}`, (asked.get(`${s.partnerRosterId}|${key}`) ?? 0) + 1);
      for (const key of s.give.keys) given.set(key, (given.get(key) ?? 0) + 1);
    }
    const finish = (s: Scored): BoardTrade => {
      const owner = input.owner(s.partnerRosterId);
      const facts: AcceptFacts = { gets: s.give.pieces.map((p) => p.accept), gives: s.ask.pieces.map((p) => p.accept), deals: owner.deals, capableQbs: owner.capableQbs };
      const accept = acceptChance(facts, acceptModel);
      return {
        key: s.key, partnerRosterId: s.partnerRosterId,
        give: s.give.pieces.map((p) => p.asset), get: s.ask.pieces.map((p) => p.asset),
        input: { a: sideInput(myRosterId, s.give.pieces), b: sideInput(s.partnerRosterId, s.ask.pieces) },
        read: s.read, chance: accept.chance, accept, facts, gain: s.gain, theirs: s.theirs, score: s.score,
        purpose: purposeOf(s.gain, myProfile.tank), shape: `${s.give.pieces.length} for ${s.ask.pieces.length}`,
        longShot: s.chance < base,
      };
    };
    return { trades: shown.map(finish), pool: behind.map(finish), typicalChance: base, probe, stats: { ...stats, rejected: { ...stats.rejected } } };
  };

  return { partners, runPartner, result };
}

/** The whole board in one go (tests and the offline check; a screen runs owner by owner). */
export function buildTradeBoard(input: BoardInput): TradeBoard {
  const run = startTradeBoard(input);
  for (const id of run.partners) run.runPartner(id);
  return run.result();
}

/** The lines an offer is held to, as `readOffer` worked them out (the why-not tool prints them). */
export interface OfferBars {
  /** The bigger of the two packages at the even exponent. */
  big: number;
  /** The smallest gain to the user's team worth an offer, and to his. */
  gain: number;
  theirs: number;
  /** How far behind on the market the user may come out (a share of the bigger package). */
  allowedBehind: number;
  /** The user's team is pushing for this season (the bar above moves with title odds; aging starters are allowed). */
  pushing: boolean;
}

export type OfferRead = {
  read: TradeRead; chance: number; gain: GainRead; theirs: GainRead; score: number; trips: RejectReason[]; bars: OfferBars;
};

export type OfferInput = Pick<BoardInput, "engine" | "owner" | "young" | "shift" | "openSpots" | "profile" | "model" | "acceptModel" | "priced" | "at"> & { rosters?: BoardInput["rosters"] };

/** The gain context `readOffer` builds, made once for many reads of one engine (the Calculator's nearby offers). */
export const offerContext = (input: Pick<BoardInput, "engine" | "young">): GainContext => gainContext(input.engine, { young: input.young });

/**
 * One offer read the generator's way, whoever built it (the Calculator, a received offer, a real trade in the
 * offline check): the chance, what it is worth to both teams, and which of the board's cuts it would trip.
 * `ctx`: offerContext(input), when many offers are read on one engine.
 */
export function readOffer(input: OfferInput, trade: TradeInput, ctx: GainContext = offerContext(input)): OfferRead | null {
  const model = input.model ?? GENERATOR_MODEL, acceptModel = input.acceptModel ?? ACCEPT_MODEL;
  const { engine } = input;
  const read = engine.readTrade(trade);
  if (!read) return null;
  const me = engine.team(trade.a.rosterId), him = engine.team(trade.b.rosterId);
  const myProfile = input.profile ?? ownProfile(me?.direction ?? null), hisProfile = otherProfile(him?.direction ?? null);
  const pieces = (assets: readonly EngineAsset[]): AcceptPiece[] => assets.map((a) => ({ value: a.market, pick: a.kind === "pick", position: a.kind === "player" ? a.pos : null }));
  const owner = input.owner(trade.b.rosterId);
  const chance = chanceOf(featuresFromSides(acceptSide(pieces(read.a.gives), acceptModel.k), acceptSide(pieces(read.b.gives), acceptModel.k), owner.deals, owner.capableQbs), acceptModel);
  const fit = tradeFit(engine, ctx, trade, myProfile, hisProfile, model.floorShare);
  const pushing = me?.direction?.lane === "push";
  const timingShare = input.at == null ? 0 : pushing ? model.timingShare.push : model.timingShare.other;
  const timingSum = (assets: readonly EngineAsset[]): number => assets.reduce((s, a) => s + a.market * assetTiming(a, input.at!, input.rosters?.length ?? null).change, 0);
  const gain = sideGain(read.a, myProfile, ctx, {
    fit: fit.a, dropCost: dropCostOf(engine, trade.a.rosterId, trade.a.players, trade.b.players, input.openSpots?.(trade.a.rosterId)),
    stance: stanceValue(read.a.gets, ctx, input.shift) - stanceValue(read.a.gives, ctx, input.shift),
    timing: timingShare === 0 ? 0 : timingShare * (timingSum(read.a.gets) - timingSum(read.a.gives)),
  });
  const theirs = sideGain(read.b, hisProfile, ctx, { fit: fit.b, dropCost: dropCostOf(engine, trade.b.rosterId, trade.b.players, trade.a.players, input.openSpots?.(trade.b.rosterId)) });
  const big = Math.max(read.a.market.gives, read.a.market.gets);
  const titleGain = read.a.title ? read.a.title.after - read.a.title.before : 0;
  const allowed = pushing ? Math.min(model.userBehind.cap, model.userBehind.base + model.userBehind.perTitlePoint * Math.max(0, titleGain)) : model.userBehind.base;
  const bars: OfferBars = { big, gain: Math.max(model.minGain, model.minGainShare * big), theirs: model.theirFloorShare * big, allowedBehind: allowed, pushing };
  const trips: RejectReason[] = [];
  if (read.b.market.edge < -model.maxBehind) trips.push("lowball");
  if (read.a.market.edge < -allowed) trips.push("userBehind");
  if (chance < model.minChanceShare * acceptModel.base.rate) trips.push("chance");
  if (gain.total < bars.gain) trips.push("gain");
  if (big < model.minPackage) trips.push("small");
  if (theirs.total < bars.theirs) trips.push("theirGain");
  if (read.b.senseless) trips.push("senseless");
  if (model.lateVetRule && !pushing && (read.a.flags.some((f) => f.code === "mainLate") || read.a.gets.some((a) => isLateVet(engine, a, me?.direction ?? null)))) trips.push("lateVet");
  const turnedDown = input.priced?.(trade.b.rosterId, read.b.gives.map(pieceKey)) ?? null;
  if (turnedDown != null && read.a.market.gives < turnedDown * (1 + PRICED_STEP)) trips.push("priced");
  return { read, chance, gain, theirs, score: Math.pow(chance, model.chancePower) * gain.total, trips, bars };
}
