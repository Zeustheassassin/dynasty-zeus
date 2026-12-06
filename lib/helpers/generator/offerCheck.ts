// ============================================================
// The Calculator on the engine (stage 26 of the 2026-11-30 Trade Finder
// rework plan). Pure. One offer, typed into the Calculator or received from
// another owner, read the way the Finder reads its own (./tradeBoard.ts
// readOffer), and what the generator can build around it:
//
//   checkOffer     the verdict: for an offer the user is making, would the
//                  Finder show it (and if not, every cut it trips with its
//                  numbers: the why-not tool, 13.5); for one the user got,
//                  accept, counter or decline (the received-offer checker,
//                  14.2)
//   nearbyOffers   offers close to this one that pass every cut: one piece
//                  added, left out or swapped, and the generator's own offers
//                  for the same pieces of his or the same pieces of the
//                  user's (counter help, 9.7)
//   targetPair     a fair and a strong offer for one player of his (target
//                  mode, 9.5: "no lowball")
//   whoPaysMost    the best offer from each owner for one piece of the
//                  user's (9.6)
//
// The old Calculator verdict (plain sums, a star discount, a drop cost and a
// 100-point "even" band) is gone: stage 19 measured that summed value says
// nothing about a yes, and the engine prices the best piece, the lineups and
// the drop itself.
// ============================================================

import { ACCEPT_MODEL } from "../acceptance/acceptanceModel";
import { pickKeyOf, type EngineAsset, type TradeInput, type TradeSideInput } from "../valueEngine/engine";
import type { DirectionPick } from "../direction/pickSlots";
import {
  bestPiece, buildTradeBoard, heldYoung, lateForYoung, sellerVetWhy, slotsAt, unneededAt, lateShare, lateVetWhy, type QbCount, type QbRoomWhy, offerContext, pastWindow, pieceKey, readOffer, tradeFingerprint, tradeLook, winsSoon, GENERATOR_MODEL, PRICED_STEP, LATE_AGE,
  type BoardInput, type BoardTrade, type GeneratorModel, type LateVetWhy, type OfferRead, type RejectReason, type TradeBoard,
} from "./tradeBoard";
import { isCornerstone } from "./tradeGain";

/** What the Calculator, the Finder and the target searches share: every generator input but the owners and the
 *  pieces every offer has to carry. */
export type BoardBaseInput = Omit<BoardInput, "partners" | "mustGive" | "mustGet" | "exactGive" | "probe" | "limit">;

/** Who made the offer: the user (would he say yes, would the Finder show it) or the other owner (should the user). */
export type OfferFrom = "me" | "them";

export type VerdictKind = "send" | "longShot" | "dont" | "accept" | "counter" | "decline";

export interface OfferWhy { code: RejectReason; text: string }

export interface OfferCheck {
  offer: OfferRead;
  from: OfferFrom;
  kind: VerdictKind;
  headline: string;
  summary: string;
  /** Each cut the offer trips, in plain words with its numbers (the why-not tool). Only the ones that matter for who
   *  made it: a received offer isn't judged on his chance or on what it does for him. */
  why: OfferWhy[];
  /** A received offer that reads as a loss for his team: he may know something. */
  caution: string | null;
  /** This exact offer is out, was answered lately, or was discarded on the board. */
  held: boolean;
}

const pct = (x: number): string => `${Math.round(Math.abs(x) * 100)}%`;
const num = (x: number): string => Math.round(x).toLocaleString("en-US");
const signed = (x: number): string => `${x >= 0 ? "+" : "−"}${num(Math.abs(x))}`;
const chancePct = (x: number): string => (x < 0.095 ? `${(x * 100).toFixed(1).replace(/\.0$/, "")}%` : `${Math.round(x * 100)}%`);

/** Why offers were left off a board, in the user's words (the Finder's "What was looked at" and the target searches). */
export const CUT_TEXT: Readonly<Record<RejectReason, string>> = {
  lowball: "would have read as a lowball to him",
  userBehind: "left you too far behind on the market",
  chance: "had too small a chance of a yes",
  gain: "weren't worth an offer to your team",
  theirGain: "weren't worth an offer to his team",
  senseless: "made no sense for his direction",
  lateVet: "brought back an aging player your team isn't built for",
  longShot: "were long shots without a big enough gain",
  skipped: "are already out, were answered lately, or were discarded",
  unread: "passed the first look but weren't among the best for that owner",
  small: "were too small to be worth an offer",
  priced: "weren't a better offer after he said no over the price",
  tweak: "were an offer he turned down with only your picks changed",
  laterPick: "gave one of your picks for a pick from a later draft",
  farPick: "brought back, as the main piece, a pick your team's window has no use for",
  qbRoom: "left a quarterback room too full or too thin, yours or his",
  lateForYoung: "gave a young player for a late pick (the back half of the 2nd round or later), yours or his",
  posNeed: "brought a tight end to a team already set there, yours or his",
  sellerVet: "sent a second-contract running back, or a main piece of 26 or older, to an owner who is selling",
  duesWall: "had you pay league dues ahead in a league that grades D or worse, or one you are leaving",
};

/** A board's most common cuts, most first ("unread" left out: it isn't a reason). */
export function topCuts(board: TradeBoard, n = 3): { code: RejectReason; count: number; text: string }[] {
  return (Object.entries(board.stats.rejected) as [RejectReason, number][])
    .filter(([code, count]) => count > 0 && code !== "unread")
    .sort((x, y) => y[1] - x[1])
    .slice(0, n)
    .map(([code, count]) => ({ code, count, text: CUT_TEXT[code] }));
}

/** The order a "don't send" verdict names its first reason in: what he would think first, then what the user would. */
const SEND_ORDER: readonly RejectReason[] = ["tweak", "senseless", "theirGain", "lowball", "userBehind", "qbRoom", "sellerVet", "posNeed", "lateForYoung", "farPick", "duesWall", "gain", "lateVet", "laterPick", "priced", "small", "chance"];
const SEND_HEADLINE: Partial<Record<RejectReason, string>> = {
  senseless: "Makes no sense for him",
  theirGain: "Nothing in it for him",
  lowball: "Reads as a lowball",
  userBehind: "You'd overpay",
  gain: "Not worth it to your team",
  lateVet: "An aging player your team isn't built for",
  priced: "Not better than the offer he turned down",
  tweak: "Nearly the offer he turned down",
  laterPick: "A pick for a later pick",
  farPick: "A pick your window has no use for",
  qbRoom: "The quarterback room says no",
  lateForYoung: "A young player for a late pick",
  posNeed: "He doesn't need that position",
  sellerVet: "Wrong timeline for a seller",
  duesWall: "Dues ahead you shouldn’t pay",
  small: "Too small to matter",
  chance: "Long shot",
};
/** The cuts that matter when the other owner made the offer: what it does for the user's team. */
/** Not the quarterback room: an offer the user got can be worth taking and moving on, and the gain already reads a
 *  fourth QB as spare and a lost starter as lost points. The room rules what the Finder builds and what he sends. */
const RECEIVED_CUTS: readonly RejectReason[] = ["gain", "userBehind", "lateVet"];

const POSITION_WORD: Readonly<Record<string, string>> = { QB: "quarterback", RB: "running back", WR: "receiver", TE: "tight end" };

/** Why one player is an aging veteran to a team built for `target`, in a sentence that starts with his name. */
export function lateVetText(name: string, why: LateVetWhy, target: number | string, pos?: string): string {
  switch (why) {
    case "age": return `${name} is a ${POSITION_WORD[pos ?? ""] ?? "player"} aged ${LATE_AGE[pos ?? ""] ?? "past his position's line"} or older: out for a team built for a later season, whether he starts or not`;
    case "starter": return `${name} is unlikely to still start in ${target}`;
    case "backup": return `${name} isn't a starter today, and even a starter of his age is unlikely to be one in ${target}`;
  }
}

function lateLines(o: OfferRead, engine: BoardBaseInput["engine"]): string[] {
  const dir = o.read.a.direction;
  const out: string[] = [];
  for (const a of o.read.a.gets) {
    const why = lateVetWhy(engine, a, dir);
    if (why && a.kind === "player") out.push(lateVetText(a.name, why, dir?.targetYear ?? "the season your team is built for", a.pos));
  }
  return out;
}

/** The picks past the user's window in what they get, as a sentence for the gain's line ("" with none). */
function windowNote(o: OfferRead, model: GeneratorModel, engine: BoardBaseInput["engine"]): string {
  if (!(o.gain.window > 1)) return "";
  const dir = o.read.a.direction;
  if (!dir) return "";
  const late = o.read.a.gets.flatMap((a) => (a.kind === "pick" && pastWindow(engine, a, dir) ? [a.season] : []));
  const seasons = [...new Set(late)].sort((x, y) => x - y);
  const why = winsSoon(dir)
    ? `a pick scores no points for a team built to win in ${dir.targetYear}`
    : `${late.length === 1 ? "it drafts" : "they draft"} after ${dir.targetYear}, the season your team is built for`;
  return ` That counts the ${seasons.join(" and ")} pick${late.length === 1 ? "" : "s"} you get at ${Math.round(model.window.share * 100)}%: ${why} (−${num(o.gain.window)}).`;
}

/** The young players the user would give, by name (the gain already counts them: tradeGain.ts isCornerstone,
 *  tradeBoard.ts heldYoung). */
const cornerstonesGiven = (o: OfferRead, model: GeneratorModel): string[] =>
  o.read.a.gives.flatMap((a) => (a.kind === "player" && (isCornerstone(a) || heldYoung(a, model.youth)) ? [a.name] : []));

/** Where owners' prices differ from the market's on an offer: the young players held over it, the late picks under it,
 *  and the market's own edge ("" when they read the same). */
function ownersNote(o: OfferRead, model: GeneratorModel, teams: number): string {
  if (Math.abs(o.seenEdge - o.read.a.market.edge) < 0.005) return "";
  const all = [...o.read.a.gives, ...o.read.a.gets];
  const young = all.flatMap((a) => (a.kind === "player" && heldYoung(a, model.youth) ? [a.name] : []));
  const late = all.filter((a) => a.kind === "pick" && lateShare(a, model.latePick, teams) < 1).length;
  // No young player is named with the premium at nothing (2026-12-05): owners' prices then differ only on late picks.
  const held = young.length > 0 && model.youth.premium > 0 ? `${young.join(" and ")} held ${Math.round(model.youth.premium * 100)}% over the market as ${young.length === 1 ? "a young player" : "young players"}; ` : "";
  const picks = late > 0 ? `${late === 1 ? "a late pick" : `${late} late picks`} under it; ` : "";
  return ` (${held}${picks}on the market alone, ${o.read.a.market.edge >= 0 ? "you +" : "him +"}${pct(o.read.a.market.edge)})`;
}

/** What a trade does to one quarterback room, in a sentence (tradeBoard.ts qbRoomBreak). `out` / `inn`: what that
 *  team gives and gets. */
export function qbRoomText(why: QbRoomWhy, you: boolean, before: QbCount, out: QbCount, inn: QbCount, starterRank: number, model: GeneratorModel): string {
  const rule = model.qbRoom;
  const holds = you ? "You hold" : "He holds", whom = you ? "you" : "him";
  const qbs = (n: number) => `${n} quarterback${n === 1 ? "" : "s"}`;
  switch (why) {
    case "full":
      return `${holds} ${qbs(before.capable)} among the league's ${rule.capableRank} most valuable already: this adds ${inn.capable - out.capable > 1 ? `${inn.capable - out.capable} more` : "another"} without sending one back.`;
    case "third":
      return `${holds} ${qbs(before.capable)} among the league's ${rule.capableRank} most valuable: a third has to be elite (a top-${rule.eliteRank} QB) or a cheap starter (${rule.cheap.toLocaleString("en-US")} or less on the market).`;
    case "short": {
      const after = before.starters - out.starters + inn.starters;
      return `This leaves ${whom} with ${after === 0 ? "no quarterback" : qbs(after)} among the league's ${starterRank} most valuable (${rule.starterPerTeam} a team), in a league that starts two.`;
    }
  }
}

/** One cut in plain words, with the numbers behind it. */
export function whyText(code: RejectReason, o: OfferRead, base: BoardBaseInput): string {
  const model = base.model ?? GENERATOR_MODEL, accept = base.acceptModel ?? ACCEPT_MODEL;
  const { bars } = o;
  switch (code) {
    case "lowball":
      return `He would come out ${pct(o.seenEdge)} behind at owners' prices, best piece weighted${ownersNote(o, model, base.rosters.length || 12)}. The line is ${pct(model.maxBehind)} at owners' prices: past it the other owner is giving up too much to say yes.`;
    case "userBehind":
      return `You would come out ${pct(o.seenEdge)} behind at owners' prices${ownersNote(o, model, base.rosters.length || 12)}; your line is ${pct(bars.allowedBehind)}${bars.pushing ? " (it widens as a trade adds title odds)" : ""}.`;
    case "chance":
      return `A ${chancePct(o.chance)} chance of a yes is under half of a typical offer of yours (${chancePct(accept.base.rate)}).`;
    case "gain": {
      const kept = o.gain.cornerstone < -1 ? cornerstonesGiven(o, model) : [];
      const note = kept.length > 0
        ? ` That counts ${kept.join(" and ")} as ${kept.length === 1 ? "a young player" : "young players"}: read at least as a pick is${!bars.pushing && model.cornerstonePremium > 0 ? `, and a first-round quarterback in his first two seasons goes only for ${Math.round(model.cornerstonePremium * 100)}% over that` : ""} (${signed(o.gain.cornerstone)}).`
        : "";
      return `Worth ${signed(o.gain.total)} to your team by its direction; an offer needs ${num(bars.gain)}.${note}${windowNote(o, model, base.engine)}`;
    }
    case "duesWall": {
      const picks = o.read.a.gives.filter((a) => a.kind === "pick").map((a) => (a.kind === "pick" ? a.season : "")).filter(Boolean);
      const seasons = [...new Set(picks)].sort().join(" and ");
      if (o.read.a.direction?.leaving) return `Giving your ${seasons ? `${seasons} ` : ""}pick${picks.length === 1 ? "" : "s"} has you pay this league's dues ahead for a season you haven't paid, and you marked the league Leaving: no dues are paid for a season you won't play.`;
      return `Giving your ${seasons ? `${seasons} ` : ""}pick${picks.length === 1 ? "" : "s"} has you pay this league's dues ahead for a season you haven't paid, and the league grades ${base.dues?.grade ?? "D or worse"} on activity: in a league that may not last, no dues are paid ahead.`;
    }
    case "farPick": {
      const main = bestPiece(o.read.a.gets);
      const dir = o.read.a.direction;
      const target = dir?.targetYear;
      const share = Math.round(model.window.share * 100);
      if (winsSoon(dir)) return `The main piece you get is a ${main?.kind === "pick" ? main.season : ""} pick, and your team is built to win in ${target}: a pick scores no points in time for that, so it isn't taken as the main return, and counts for ${share}% of what it would to a team with no window in sight.`;
      return `The main piece you get is a ${main?.kind === "pick" ? main.season : "later"} pick, and your team is built for ${target ?? "an earlier season"}: a pick that drafts after that isn't taken as the main return, and counts for ${share}% of what it would to a team with no window in sight.`;
    }
    case "small":
      return `The bigger side is worth ${num(bars.big)} on the market: under ${num(model.minPackage)} it is a waiver-wire swap.`;
    case "theirGain":
      return `Worth ${signed(o.theirs.total)} to his team, read the way owners in his spot trade; he needs ${num(bars.theirs)} to have a reason to say yes.`;
    case "senseless":
      return `Makes no sense for his team: ${o.read.b.senseless ?? "it works against his direction"}.`;
    case "lateVet": {
      const lines = lateLines(o, base.engine);
      const target = o.read.a.direction?.targetYear;
      if (lines.length === 0) return `The main piece you get is unlikely to still start in ${target ?? "the season your team is built for"}, and your team isn't pushing for this season.`;
      return `${lines.join(". ")}. Your team isn't pushing for this season.`;
    }
    case "priced":
      return `He said no to these pieces of his over the price lately: only an offer at least ${Math.round(PRICED_STEP * 100)}% better than that one goes back.`;
    case "tweak": {
      const days = o.tweakAt != null && base.at != null ? Math.max(0, Math.floor((base.at - o.tweakAt) / 86_400_000)) : null;
      const when = days == null ? "lately" : days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
      return `He turned this offer down ${when} with other picks of yours in it, and these are no better. The same offer with the picks changed gets the same answer: go back with a better pick, one more piece or a different player.`;
    }
    case "laterPick":
      return base.taxiRookies
        ? "This league's taxi squad takes rookies only, so your picks are how you fill it: one of them is not given for a pick from a later draft."
        : "One of your picks would come back as a pick from a later draft: the same kind of piece, further off. No offer is built on that swap.";
    case "lateForYoung": {
      const teams = base.rosters.length || 12;
      const young = (assets: readonly EngineAsset[]) => assets.flatMap((a) => (a.kind === "player" && heldYoung(a, model.youth) ? [a.name] : []));
      const lines: string[] = [];
      const one = (gives: readonly EngineAsset[], gets: readonly EngineAsset[], you: boolean) => {
        if (!lateForYoung(gives, gets, model, teams)) return;
        const main = bestPiece(gets);
        const pick = main?.kind === "pick" ? `a ${main.season} ${main.round === 2 ? "2nd" : main.round === 3 ? "3rd" : `${main.round}th`}${main.slot ? ` (around ${main.round}.${String(Math.round(main.slot.slot)).padStart(2, "0")})` : ""}` : "a late pick";
        lines.push(`${you ? "You" : "He"} would give ${young(gives).join(" and ")} for ${pick} as the main piece back: owners don't trade a young player for a pick past the first half of the 2nd round unless he is falling on the market.`);
      };
      one(o.read.a.gives, o.read.a.gets, true);
      one(o.read.a.gets, o.read.a.gives, false);
      return lines.join(" ");
    }
    case "posNeed": {
      const lines: string[] = [];
      const one = (rosterId: number, gets: readonly EngineAsset[], gives: readonly EngineAsset[], you: boolean) => {
        const p = unneededAt(base.engine, rosterId, gets, gives, model.posNeed);
        if (!p) return;
        const n = slotsAt(base.engine.slots, p.pos);
        lines.push(`${you ? "You already hold" : "He already holds"} ${n === 1 ? "a" : n} ${POSITION_WORD[p.pos] ?? p.pos}${n === 1 ? "" : "s"} worth at least ${p.name}'s price, as many as the league starts: ${p.name} would only play flex or sit, and none of that position goes back.`);
      };
      one(o.read.a.rosterId, o.read.a.gets, o.read.a.gives, true);
      one(o.read.b.rosterId, o.read.a.gives, o.read.a.gets, false);
      return lines.join(" ");
    }
    case "sellerVet": {
      const why = sellerVetWhy(o.read.a.gives, o.read.b.direction, model.sellerVet);
      if (why === "rb") {
        const rb = o.read.a.gives.find((a) => a.kind === "player" && a.pos === "RB" && a.age != null && a.age >= model.sellerVet.rbAge);
        return `His team is selling, and ${rb?.kind === "player" ? `${rb.name} is a ${rb.age}-year-old running back` : "a running back in it is on his second contract"}: an owner selling doesn't take a second-contract running back.`;
      }
      const main = bestPiece(o.read.a.gives);
      return `His team is selling, and the main piece he gets${main?.kind === "player" ? `, ${main.name}, is ${main.age}` : " is 26 or older"}: an owner selling wants younger players or picks back.`;
    }
    case "qbRoom": {
      const q = o.qbRoom;
      if (!q) return "";
      const lines: string[] = [];
      if (q.mine) lines.push(qbRoomText(q.mine, true, q.mineBefore, q.gives, q.gets, q.starterRank, model));
      if (q.his) lines.push(qbRoomText(q.his, false, q.hisBefore, q.gets, q.gives, q.starterRank, model));
      return lines.join(" ");
    }
    default:
      return "";
  }
}

/**
 * The verdict on one offer. `from`: who made it. Null when the engine can't read the trade (a piece it doesn't know,
 * an empty side).
 */
export function checkOffer(base: BoardBaseInput, trade: TradeInput, from: OfferFrom): OfferCheck | null {
  const offer = readOffer(base, trade);
  if (!offer) return null;
  const giveKeys = [...offer.read.a.gives.map(pieceKey)], getKeys = [...offer.read.a.gets.map(pieceKey)];
  const held = !!base.skip?.has(tradeFingerprint(trade.b.rosterId, giveKeys, getKeys));
  const tripped = (codes: readonly RejectReason[]) => codes.filter((c) => offer.trips.includes(c)).map((code) => ({ code, text: whyText(code, offer, base) }));

  if (from === "me") {
    const why = tripped(SEND_ORDER);
    if (why.length === 0) {
      return { offer, from, kind: "send", headline: "Worth sending", summary: "The Finder would show this one: worth an offer to both teams, at a fair price, with a real chance of a yes.", why, caution: null, held };
    }
    if (why.every((w) => w.code === "chance")) {
      return { offer, from, kind: "longShot", headline: "Long shot", summary: "Worth it to both teams at a fair price, but the chance of a yes is low.", why, caution: null, held };
    }
    return { offer, from, kind: "dont", headline: SEND_HEADLINE[why[0].code] ?? "Not worth sending", summary: "The Finder would leave this one out:", why, caution: null, held };
  }

  // He made the offer: his chance and his side don't decide it, what it does for the user's team does.
  const why = tripped(RECEIVED_CUTS);
  const forHim = offer.trips.filter((c) => c === "theirGain" || c === "senseless" || c === "lowball");
  const caution = forHim.length > 0
    ? `It reads as a loss for his team (${forHim.includes("lowball") ? `${pct(offer.read.b.market.edge)} behind on the market` : `worth ${signed(offer.theirs.total)} to him`}). Check the news on what you would get before saying yes.`
    : null;
  if (why.length === 0) {
    return { offer, from, kind: "accept", headline: "Accept", summary: `Worth ${signed(offer.gain.total)} to your team by its direction, and you aren't further behind on the market than your line.`, why, caution, held };
  }
  if (offer.gain.total <= 0 || why.some((w) => w.code === "lateVet")) {
    // An aging player is a no whatever else comes with him; a cost to the team is a no as it stands.
    const summary = offer.gain.total <= 0 ? `It costs your team ${num(-offer.gain.total)} by its direction.` : "It brings back what your team isn't built for.";
    return { offer, from, kind: "decline", headline: "Decline", summary, why, caution, held };
  }
  return { offer, from, kind: "counter", headline: "Counter", summary: `Worth ${signed(offer.gain.total)} to your team, but not enough as it stands. A counter below keeps it close.`, why, caution, held };
}

// ── Offers close to one ──────────────────────────────────────

/** How an offer close to the one in the Calculator differs from it. */
export type NearbyChange =
  | { kind: "add"; side: "give" | "get"; piece: EngineAsset }
  | { kind: "drop"; side: "give" | "get"; piece: EngineAsset }
  | { kind: "swap"; side: "give" | "get"; out: EngineAsset; piece: EngineAsset }
  /** The generator's offers for the same pieces of his ("get") or the same pieces of the user's ("give"). */
  | { kind: "rebuild"; keep: "give" | "get" };

export interface NearbyOffer {
  key: string;
  partnerRosterId: number;
  trade: TradeInput;
  give: EngineAsset[];
  get: EngineAsset[];
  change: NearbyChange;
  offer: OfferRead;
}

/** The generator with no caps on the board: every offer that passes, best first (target searches read all of them). */
export const wideModel = (model: GeneratorModel = GENERATOR_MODEL): GeneratorModel => ({
  ...model, caps: { partner: 999, asked: 999, given: 999, sameAsk: 999 }, limit: 400, pool: 0,
});

/** The most pieces a side may carry in an offer built here (the 11/30 call on 9.1: ask for 2, a 3rd only as a
 *  throw-in; give at most 3). */
const MAX_SIDE = 3;
/** The pieces of each roster tried one at a time, most valuable first. */
const TWEAK_POOL = 12;

interface RosterPiece { key: string; asset: EngineAsset; player: string | null; pick: DirectionPick | null }

function piecesOf(base: BoardBaseInput, rosterId: number): RosterPiece[] {
  const model = base.model ?? GENERATOR_MODEL;
  const out: RosterPiece[] = [];
  for (const id of base.engine.team(rosterId)?.players ?? []) {
    const asset = base.engine.player(id);
    if (asset && asset.market >= model.minPiece) out.push({ key: asset.id, asset, player: id, pick: null });
  }
  for (const p of base.picks) {
    if (Number(p.owner_id) !== Number(rosterId)) continue;
    const asset = base.engine.pick(p);
    if (asset.market >= model.minPiece) out.push({ key: pieceKey(asset), asset, player: null, pick: p });
  }
  return out.sort((a, b) => b.asset.market - a.asset.market || a.key.localeCompare(b.key));
}

const sideKeys = (side: TradeSideInput): string[] =>
  [...side.players, ...side.picks.map((p) => `pick:${pickKeyOf(p)}`)].map(String);
const sideCount = (side: TradeSideInput): number => side.players.length + side.picks.length;
const withPiece = (side: TradeSideInput, p: RosterPiece): TradeSideInput =>
  p.player ? { ...side, players: [...side.players, p.player] } : { ...side, picks: [...side.picks, p.pick!] };
const withoutKey = (side: TradeSideInput, key: string): TradeSideInput => ({
  ...side,
  players: side.players.filter((id) => String(id) !== key),
  picks: side.picks.filter((p) => `pick:${pickKeyOf(p)}` !== key),
});

/**
 * Offers close to `trade` that pass every cut, best first (chance² × what it is worth to the user, the board's own
 * order). One piece added, left out or swapped on either side, and the generator's own offers for the same pieces of
 * his or the same pieces of the user's. The offer itself is never in the list.
 */
export function nearbyOffers(base: BoardBaseInput, trade: TradeInput, limit = 4): NearbyOffer[] {
  const { engine } = base;
  const me = trade.a.rosterId, him = trade.b.rosterId;
  const ctx = offerContext(base);
  const startKey = tradeFingerprint(him, sideKeys(trade.a), sideKeys(trade.b));
  const found = new Map<string, NearbyOffer>();
  const consider = (next: TradeInput, change: NearbyChange) => {
    if (sideCount(next.a) === 0 || sideCount(next.b) === 0 || sideCount(next.a) > MAX_SIDE || sideCount(next.b) > MAX_SIDE) return;
    const key = tradeFingerprint(him, sideKeys(next.a), sideKeys(next.b));
    if (key === startKey || found.has(key) || base.skip?.has(key)) return;
    const offer = readOffer(base, next, ctx);
    if (!offer || offer.trips.length > 0) return;
    found.set(key, { key, partnerRosterId: him, trade: next, give: offer.read.a.gives, get: offer.read.a.gets, change, offer });
  };

  const inA = new Set(sideKeys(trade.a)), inB = new Set(sideKeys(trade.b));
  const mine = piecesOf(base, me).filter((p) => !inA.has(p.key) && !base.keep?.has(p.key) && !base.avoidGive?.(him, p.key)).slice(0, TWEAK_POOL);
  const his = piecesOf(base, him).filter((p) => !inB.has(p.key) && !base.avoid?.(him, p.key)).slice(0, TWEAK_POOL);
  const assetOf = (side: TradeInput["a"], key: string): EngineAsset | null => {
    if (!key.startsWith("pick:")) return engine.player(key);
    const pick = side.picks.find((p) => `pick:${pickKeyOf(p)}` === key);
    return pick ? engine.pick(pick) : null;
  };

  for (const p of his) consider({ a: trade.a, b: withPiece(trade.b, p) }, { kind: "add", side: "get", piece: p.asset });
  for (const p of mine) consider({ a: withPiece(trade.a, p), b: trade.b }, { kind: "add", side: "give", piece: p.asset });
  for (const key of inA) {
    const out = assetOf(trade.a, key);
    if (!out) continue;
    consider({ a: withoutKey(trade.a, key), b: trade.b }, { kind: "drop", side: "give", piece: out });
    for (const p of mine) consider({ a: withPiece(withoutKey(trade.a, key), p), b: trade.b }, { kind: "swap", side: "give", out, piece: p.asset });
  }
  for (const key of inB) {
    const out = assetOf(trade.b, key);
    if (!out) continue;
    consider({ a: trade.a, b: withoutKey(trade.b, key) }, { kind: "drop", side: "get", piece: out });
    for (const p of his) consider({ a: trade.a, b: withPiece(withoutKey(trade.b, key), p) }, { kind: "swap", side: "get", out, piece: p.asset });
  }

  // The generator's own offers around the same pieces: what else gets his pieces, what else his asks could bring.
  const wide = wideModel(base.model);
  const rebuild = (keep: "give" | "get", must: string[]) => {
    if (must.length === 0 || must.length > (keep === "get" ? 2 : 3)) return;
    const board = buildTradeBoard({ ...base, model: wide, partners: [him], ...(keep === "get" ? { mustGet: must } : { mustGive: must }) });
    for (const t of board.trades) {
      if (t.key === startKey || found.has(t.key)) continue;
      const offer = readOffer(base, t.input, ctx);
      if (!offer || offer.trips.length > 0) continue;
      found.set(t.key, { key: t.key, partnerRosterId: him, trade: t.input, give: t.give, get: t.get, change: { kind: "rebuild", keep }, offer });
    }
  };
  rebuild("get", [...inB]);
  rebuild("give", [...inA]);

  // Best first; two offers that look the same on a card (a pick swapped for its twin) show once.
  const looks = new Set<string>();
  const out: NearbyOffer[] = [];
  for (const n of [...found.values()].sort((x, y) => y.offer.score - x.offer.score || x.key.localeCompare(y.key))) {
    const look = tradeLook(him, n.give, n.get);
    if (looks.has(look)) continue;
    looks.add(look);
    out.push(n);
    if (out.length >= limit) break;
  }
  return out;
}

// ── Target mode and who pays most ────────────────────────────

/** Why no offer can ask for this player of his, before anything is built (null: nothing stands in the way). */
export function targetBlock(base: BoardBaseInput, partnerRosterId: number, playerId: string): string | null {
  const model = base.model ?? GENERATOR_MODEL;
  const asset = base.engine.player(playerId);
  if (!asset) return "The engine has no read of him.";
  if (asset.market < model.minPiece) return `He is worth ${num(asset.market)} on the market: under ${num(model.minPiece)} a piece is never asked for.`;
  if (base.avoid?.(partnerRosterId, playerId)) return `${asset.name}'s owner said he won't sell him, on an offer you marked declined: the board leaves him alone while that timer runs.`;
  const me = base.engine.team(base.myRosterId);
  const late = model.lateVetRule && me?.direction?.lane !== "push" ? lateVetWhy(base.engine, asset, me?.direction ?? null) : null;
  if (late) return `${lateVetText(asset.name, late, me?.direction?.targetYear ?? "the season your team is built for", asset.pos)}, and your team isn't pushing for this season: no offer for him is built.`;
  return null;
}

/** Fair = about even on the market (the user no more than this far either way). */
export const FAIR_BAND = 0.05;

/**
 * A fair and a strong offer from a board built for one player of his (`mustGet`): fair = the board's best offer
 * about even on the market (its best offer when none is); strong = the likeliest yes of the rest, when it is likelier
 * than the fair one. Every offer on the board has passed every cut, so neither is a lowball.
 */
export function targetPair(board: TradeBoard): { fair: BoardTrade | null; strong: BoardTrade | null; count: number } {
  const all = [...board.trades, ...board.pool].sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
  if (all.length === 0) return { fair: null, strong: null, count: 0 };
  const fair = all.find((t) => Math.abs(t.read.a.market.edge) <= FAIR_BAND) ?? all[0];
  let strong: BoardTrade | null = null;
  for (const t of all) {
    if (t === fair || !(t.chance > fair.chance)) continue;
    if (!strong || t.chance > strong.chance || (t.chance === strong.chance && t.score > strong.score)) strong = t;
  }
  return { fair, strong, count: all.length };
}

/**
 * The generator for "who pays most" (the user's 12/01 call was left to the app: the market's question). Every bar
 * that is about the user is taken off: the chance of a yes, the long-shot rule and the gain to the user's own team.
 * What stays is what makes a price one he could pay: he comes out no further behind on the market than the lowball
 * line, the trade is worth an offer to his team by his direction, it isn't senseless for him, and the user is never
 * handed an aging player his team isn't built for. Every offer for the one piece is read in full.
 */
export const payModel = (model: GeneratorModel = GENERATOR_MODEL): GeneratorModel => ({
  ...wideModel(model), minChanceShare: 0, topGainShare: 1, minGain: -1e9, minGainShare: -1e9, perPartner: 150, perAsk: 150,
});

/** From a board built for one piece of the user's and nothing else (`mustGive` + `exactGive`, `payModel`): each
 *  owner's biggest return for it on the market, best piece weighted, the owner who hands over most first. */
export function whoPaysMost(board: TradeBoard): BoardTrade[] {
  const best = new Map<number, BoardTrade>();
  const pays = (t: BoardTrade): number => t.read.a.market.gets;
  for (const t of [...board.trades, ...board.pool]) {
    const held = best.get(t.partnerRosterId);
    if (!held || pays(t) > pays(held) || (pays(t) === pays(held) && t.chance > held.chance)) best.set(t.partnerRosterId, t);
  }
  return [...best.values()].sort((a, b) => pays(b) - pays(a) || a.key.localeCompare(b.key));
}

/** Would the Finder's own board show this offer (every bar on, the user's included)? The mark on a who-pays-most row. */
export function passesBoard(base: BoardBaseInput, trade: BoardTrade): boolean {
  const offer = readOffer(base, trade.input);
  return !!offer && offer.trips.length === 0;
}
