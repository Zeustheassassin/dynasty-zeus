// ============================================================
// "Makes no sense": the user's own words for why an offer the Finder built
// is wrong, picked from a menu on the card (2026-12-04). Pure: the list of
// reasons, an answer's shape, and the offer as it stood, saved with the
// answer so a later review can say which of the generator's checks let it
// through.
// ============================================================
// The user: "i want something added where its essentially a this makes no
// sense for me or a makes no sense for them with options under why so that
// the finder can learn from its mistakes". The reasons are theirs, nearly
// word for word; a reason about a position or a player names it.
//
// What a pick does today: the offer leaves the board (NO_SENSE_DAYS), the
// answer is saved (finder_feedback, migration 133), and "close to losing
// his job" puts the Avoid stance on that player (./stances.ts; Job at risk
// until 2026-12-05, when the user merged it into Avoid). Nothing here retunes the generator: most of these reasons
// name a check it already has, so each answer is a labelled miss of that
// check, read in bulk by a session (the user: "if i ran thru the trades
// tonight and answered like 500 of them ... would it be able to say hey look
// we need to change the code in this direction").
// ============================================================

import type { EngineAsset } from "../valueEngine/engine";
import type { GainRead } from "./tradeGain";
import { GENERATOR_MODEL, type BoardTrade } from "./tradeBoard";
import type { AllLeagueOffer, LeagueBoardSummary, OfferPiece } from "./allLeagues";

export const NO_SENSE_POSITIONS = ["QB", "RB", "WR", "TE"] as const;
export type NoSensePos = (typeof NO_SENSE_POSITIONS)[number];
export type NoSenseSide = "me" | "them" | "overall";

/** An offer marked "makes no sense" stays off the board this long (a discard: two weeks). A call, not the user's. */
export const NO_SENSE_DAYS = 60;

export interface NoSenseReason {
  side: NoSenseSide;
  code: string;
  label: string;
  /** What the reason has to name: positions, or players of the offer (`from`: the ones the user would get, the ones
   *  they would give, or either). */
  pick?: { kind: "pos" } | { kind: "player"; from: "get" | "give" | "any" };
}

export const NO_SENSE_SIDE_LABEL: Readonly<Record<NoSenseSide, string>> = {
  me: "Makes no sense for me",
  them: "Makes no sense for them",
  overall: "Overall",
};

export const NO_SENSE_REASONS: readonly NoSenseReason[] = [
  { side: "me", code: "overpay", label: "Giving up way too much" },
  { side: "me", code: "pushPicks", label: "I’m pushing: picks don’t score points" },
  { side: "me", code: "pushWeak", label: "I’m pushing and this leaves me weak at…", pick: { kind: "pos" } },
  { side: "me", code: "noRoom", label: "I don’t have the roster space" },
  { side: "me", code: "farPicks", label: "Picks years down the road don’t make sense" },
  { side: "me", code: "sfOneQb", label: "Leaves me with one top-20ish QB, and this is Superflex" },
  { side: "me", code: "tooManyQbs", label: "I have too many QBs already" },
  { side: "me", code: "oldWontStart", label: "He’s old and won’t start for my team", pick: { kind: "player", from: "get" } },
  { side: "me", code: "ownHisFirst", label: "I own his first-round pick: I don’t want to help him contend" },
  { side: "me", code: "injuredContending", label: "He’s injured and I’m contending", pick: { kind: "player", from: "get" } },
  { side: "me", code: "rebuildGivingPicks", label: "I’m rebuilding: giving up picks makes no sense" },
  { side: "me", code: "dontNeed", label: "I don’t need…", pick: { kind: "pos" } },
  { side: "me", code: "fitsTimeline", label: "He fits my timeline: why would I trade him?", pick: { kind: "player", from: "give" } },
  { side: "me", code: "timeline", label: "Wrong timeline" },

  { side: "them", code: "overpay", label: "They’re giving up way too much" },
  { side: "them", code: "pushPicks", label: "They’re pushing: picks don’t score points" },
  { side: "them", code: "pushWeak", label: "They’re pushing and this leaves them weak at…", pick: { kind: "pos" } },
  { side: "them", code: "farPicks", label: "Picks years down the road don’t make sense for them" },
  { side: "them", code: "sfOneQb", label: "Leaves them with 0 or 1 top-20ish QB, and this is Superflex" },
  { side: "them", code: "tankSecondContractRb", label: "They’re tanking: they don’t want second-contract running backs" },
  { side: "them", code: "tooManyQbs", label: "They have too many QBs already" },
  { side: "them", code: "dontNeed", label: "They don’t need…", pick: { kind: "pos" } },
  { side: "them", code: "timeline", label: "Wrong timeline" },

  { side: "overall", code: "duesBadLeague", label: "I’d have to pay years ahead, and this league grades D or worse" },
  { side: "overall", code: "losingJob", label: "He’s close to losing his job", pick: { kind: "player", from: "any" } },
];

export const NO_SENSE_SIDES: readonly NoSenseSide[] = ["me", "them", "overall"];
export const reasonId = (r: Pick<NoSenseReason, "side" | "code">): string => `${r.side}.${r.code}`;
const BY_ID = new Map(NO_SENSE_REASONS.map((r) => [reasonId(r), r]));
export const reasonOf = (a: Pick<NoSenseAnswer, "side" | "code">): NoSenseReason | null => BY_ID.get(reasonId(a)) ?? null;

/** One reason picked for an offer. `pos` / `players`: what it names, when the reason asks for it. */
export interface NoSenseAnswer {
  side: NoSenseSide;
  code: string;
  pos?: NoSensePos[];
  players?: string[];
}

/** The answer names what its reason asks for. */
export function answerReady(a: NoSenseAnswer): boolean {
  const reason = reasonOf(a);
  if (!reason) return false;
  if (reason.pick?.kind === "pos") return (a.pos?.length ?? 0) > 0;
  if (reason.pick?.kind === "player") return (a.players?.length ?? 0) > 0;
  return true;
}

/** The answers worth saving: known reasons that name what they ask for, each once, with nothing a reason doesn't use. */
export function cleanAnswers(answers: readonly NoSenseAnswer[]): NoSenseAnswer[] {
  const out = new Map<string, NoSenseAnswer>();
  for (const a of answers) {
    const reason = reasonOf(a);
    if (!reason || !answerReady(a)) continue;
    const kept: NoSenseAnswer = { side: a.side, code: a.code };
    if (reason.pick?.kind === "pos") kept.pos = NO_SENSE_POSITIONS.filter((p) => a.pos!.includes(p));
    if (reason.pick?.kind === "player") kept.players = [...new Set(a.players!.map(String))];
    out.set(reasonId(a), kept);
  }
  return [...out.values()];
}

/** The players named as close to losing their job (they take the Avoid stance). */
export const jobRiskPlayers = (answers: readonly NoSenseAnswer[]): string[] =>
  [...new Set(answers.filter((a) => a.side === "overall" && a.code === "losingJob").flatMap((a) => a.players ?? []))];

/** An answer in a line: "For me: I’m pushing and this leaves me weak at… QB, RB". */
export function answerText(a: NoSenseAnswer, nameOf: (playerId: string) => string = (id) => id): string {
  const reason = reasonOf(a);
  const named = [...(a.pos ?? []), ...(a.players ?? []).map(nameOf)].join(", ");
  const who = a.side === "me" ? "For me" : a.side === "them" ? "For them" : "Overall";
  return `${who}: ${reason?.label ?? a.code}${named ? ` ${named}` : ""}`;
}

// ── The offer as it stood ────────────────────────────────────

export interface FeedbackPiece {
  kind: "player" | "pick";
  /** A player's id, or a pick's key (`<season>-<round>-<original roster>`). */
  id: string;
  name: string;
  market: number;
  pos?: string;
  age?: number | null;
  yearsExp?: number | null;
  /** What he is this season by the model (2 a top starter … 0 not one; null: no read). */
  tier?: number | null;
  season?: number;
  round?: number;
  /** A player's market move over the last 30 days as a share of where he was (PlayerAsset.trend; saved since
   *  2026-12-05). */
  trend?: number | null;
  /** A pick's expected place in its round (SlotRead.slot; saved since 2026-12-05). */
  slot?: number | null;
}

/** What the generator knew when it showed the offer. The full card's read (`parts`, the directions in full) is there
 *  when the answer came from a league's own board; the All leagues list keeps an offer in short. */
export interface FeedbackSnapshot {
  v: 1;
  from: "league" | "all";
  /** The generator's fit the offer was built with (generator.json `fitted`). */
  model: string;
  season: number | null;
  leagueName: string;
  partnerName: string;
  me: { label: string; lane: string; targetYear: number; targetOpen?: boolean; tank?: boolean; byHand?: boolean } | null;
  him: { label?: string | null; likely?: string; tanking?: boolean } | null;
  give: FeedbackPiece[];
  get: FeedbackPiece[];
  chance: number;
  /** The user's market edge, best piece weighted (positive: the user gets more). */
  edge: number;
  shape: string;
  purpose: string;
  longShot: boolean;
  gain: number;
  theirs: number;
  /** The user's lineup points a week from the trade: this season, then the next two. */
  lineup?: [number, number, number];
  parts?: Record<"now" | "next" | "after" | "later" | "resale" | "fit" | "stance" | "timing" | "cornerstone" | "slot" | "dues" | "window" | "dropCost", number>;
  theirParts?: Record<"lineup" | "later" | "resale" | "fit", number>;
}

/** One saved answer: the offer, why it makes no sense, and how it stood. */
export interface FeedbackEntry {
  leagueId: string;
  partnerRosterId: number;
  /** The offer's key on the board (tradeFingerprint). */
  key: string;
  answers: NoSenseAnswer[];
  offer: FeedbackSnapshot;
}

const r0 = (x: number): number => Math.round(x);
const r1 = (x: number): number => Math.round(x * 10) / 10;
const r4 = (x: number): number => Math.round(x * 10_000) / 10_000;

const pieceOfAsset = (a: EngineAsset, label: (a: Extract<EngineAsset, { kind: "pick" }>) => string): FeedbackPiece =>
  a.kind === "player"
    ? { kind: "player", id: a.id, name: a.name, market: r0(a.market), pos: a.pos, age: a.age, yearsExp: a.yearsExp ?? null, tier: a.tier ?? null, trend: a.trend != null ? Math.round(a.trend * 1000) / 1000 : null }
    : { kind: "pick", id: a.key, name: label(a), market: r0(a.market), season: a.season, round: a.round, slot: a.slot ? Math.round(a.slot.slot * 10) / 10 : null };

const partsOf = (g: GainRead): NonNullable<FeedbackSnapshot["parts"]> => ({
  now: r0(g.seasons[0]), next: r0(g.seasons[1]), after: r0(g.seasons[2]), later: r0(g.later), resale: r0(g.resale), fit: r0(g.fit),
  stance: r0(g.stance), timing: r0(g.timing), cornerstone: r0(g.cornerstone), slot: r0(g.slot), dues: r0(g.dues), window: r0(g.window),
  dropCost: r0(g.dropCost),
});

/** A league board's offer as it stood (the full card). */
export function snapshotOfTrade(
  trade: BoardTrade,
  ctx: { season: number | null; leagueName: string; partnerName: string; pickLabel: (a: Extract<EngineAsset, { kind: "pick" }>, holderRosterId: number) => string; myRosterId: number },
): FeedbackSnapshot {
  const mine = trade.read.a.direction, his = trade.read.b.direction;
  return {
    v: 1, from: "league", model: GENERATOR_MODEL.fitted, season: ctx.season, leagueName: ctx.leagueName, partnerName: ctx.partnerName,
    me: mine ? { label: mine.label, lane: mine.lane, targetYear: mine.targetYear, targetOpen: mine.targetOpen, tank: mine.tank, byHand: !!mine.override } : null,
    him: his ? { label: his.label, likely: his.likely, tanking: his.tanking } : null,
    give: trade.give.map((a) => pieceOfAsset(a, (p) => ctx.pickLabel(p, ctx.myRosterId))),
    get: trade.get.map((a) => pieceOfAsset(a, (p) => ctx.pickLabel(p, trade.partnerRosterId))),
    chance: r4(trade.chance), edge: r4(trade.read.a.market.edge), shape: trade.shape, purpose: trade.purpose, longShot: trade.longShot,
    gain: r0(trade.gain.total), theirs: r0(trade.theirs.total),
    lineup: trade.read.a.lineup.years.map(r1) as [number, number, number],
    parts: partsOf(trade.gain),
    theirParts: { lineup: r0(trade.theirs.lineup), later: r0(trade.theirs.later), resale: r0(trade.theirs.resale), fit: r0(trade.theirs.fit) },
  };
}

const pieceOfOffer = (p: OfferPiece): FeedbackPiece => {
  if (p.kind === "player") return { kind: "player", id: p.id, name: p.name, market: p.market, pos: p.pos, age: p.age };
  const [season, round] = p.key.split("-").map(Number);
  return { kind: "pick", id: p.key, name: p.label, market: p.market, ...(Number.isFinite(season) ? { season } : {}), ...(Number.isFinite(round) ? { round } : {}) };
};

/** An All leagues row as it stood (the offer in short; `board`: the league's kept board, for the user's direction). */
export function snapshotOfOffer(offer: AllLeagueOffer, board: Pick<LeagueBoardSummary, "direction"> | null, season: number | null): FeedbackSnapshot {
  return {
    v: 1, from: "all", model: GENERATOR_MODEL.fitted, season, leagueName: offer.leagueName, partnerName: offer.partnerName,
    me: board?.direction ? { label: board.direction.label, lane: board.direction.lane, targetYear: board.direction.targetYear } : null,
    him: offer.partner ? { label: offer.partner.label ?? null } : null,
    give: offer.give.map(pieceOfOffer), get: offer.get.map(pieceOfOffer),
    chance: offer.chance, edge: offer.edge, shape: offer.shape, purpose: offer.purpose, longShot: offer.longShot,
    gain: offer.gain, theirs: offer.theirs,
    ...(offer.mine ? { lineup: offer.mine } : {}),
  };
}

/** The players of an offer a reason can name, as the menu lists them. */
export interface NoSensePlayer { id: string; name: string; pos: string }
export const playersOfPieces = (pieces: readonly FeedbackPiece[]): NoSensePlayer[] =>
  pieces.flatMap((p) => (p.kind === "player" ? [{ id: p.id, name: p.name, pos: p.pos ?? "" }] : []));
