// ============================================================
// The offer loop (stage 28a of the 2026-11-30 Trade Finder rework plan).
// Pure. What happens after an offer goes out or comes in:
//
//   attemptTrade      a logged offer as the engine reads a trade, so the
//                     Finder and the Calculator can judge it where it sits
//                     (an offer the user got, his counter to one of the
//                     user's)
//   waitingOffers     the offers other owners sent that the user has not
//                     answered yet
//   receivedVerdict   what the checker said of an offer the user got, kept
//                     with the logged row (trade_attempts.prediction) the
//                     way an offer the user sends keeps its chance of a yes:
//                     the Finder report card can then check the calls
//
// The Attempted Trades "Countered" form this replaced rebuilt the other
// owner's counter by hand and said nothing about whether it was any good.
// A counter is now opened in the Calculator as "An offer I got", where the
// received-offer checker reads it (./offerCheck.ts checkOffer).
// ============================================================

import type { TradeAttempt } from "../../types";
import type { DirectionPick } from "../direction/pickSlots";
import { pickKeyOf, type TradeInput } from "../valueEngine/engine";
import type { OfferCheck } from "./offerCheck";
import { GENERATOR_MODEL } from "./tradeBoard";

type AttemptPieces = Pick<TradeAttempt, "partner_roster_id" | "give_players" | "give_picks" | "receive_players" | "receive_picks">;

/**
 * A logged offer as a trade (a = the user). Null when a pick in it is no longer in the league's list (it was used in
 * a draft, or the row is from another season). Players are passed as logged: the engine says so itself when one has
 * left the roster he was on.
 */
export function attemptTrade(attempt: AttemptPieces, myRosterId: number, picks: readonly DirectionPick[]): TradeInput | null {
  const byKey = new Map(picks.map((p) => [pickKeyOf(p), p]));
  const picksOf = (list: TradeAttempt["give_picks"]): DirectionPick[] | null => {
    const out: DirectionPick[] = [];
    for (const p of list ?? []) {
      const hit = byKey.get(String(p.key));
      if (!hit) return null;
      out.push(hit);
    }
    return out;
  };
  const give = picksOf(attempt.give_picks), get = picksOf(attempt.receive_picks);
  if (!give || !get) return null;
  const a = { rosterId: myRosterId, players: (attempt.give_players ?? []).map((p) => String(p.player_id)), picks: give };
  const b = { rosterId: Number(attempt.partner_roster_id), players: (attempt.receive_players ?? []).map((p) => String(p.player_id)), picks: get };
  if (a.players.length + a.picks.length === 0 || b.players.length + b.picks.length === 0) return null;
  return { a, b };
}

/** Does every piece of the trade still sit where the offer has it? (A player traded or cut since makes the read stale.) */
export function tradeStillStands(trade: TradeInput, rosters: readonly { roster_id: number | string; players?: readonly string[] | null }[]): boolean {
  const held = (rosterId: number) => new Set((rosters.find((r) => Number(r.roster_id) === rosterId)?.players ?? []).map(String));
  const mine = held(trade.a.rosterId), his = held(trade.b.rosterId);
  return trade.a.players.every((id) => mine.has(String(id))) && trade.b.players.every((id) => his.has(String(id)))
    && trade.a.picks.every((p) => Number(p.owner_id) === trade.a.rosterId) && trade.b.picks.every((p) => Number(p.owner_id) === trade.b.rosterId);
}

/** The offers other owners sent in this league that still wait on the user, newest first. */
export function waitingOffers(attempts: readonly TradeAttempt[], leagueId: string): TradeAttempt[] {
  return attempts
    .filter((a) => String(a.league_id) === leagueId && a.initiated_by === "THEM" && a.status === "PENDING")
    .sort((x, y) => Date.parse(y.attempted_at) - Date.parse(x.attempted_at));
}

/** What is kept with an offer the user got (trade_attempts.prediction; `r` tells it from an offer he sent). */
export interface ReceivedVerdict {
  r: 1;
  /** The generator's cuts as fitted (generator.json's `fitted`). */
  v: string;
  /** What the checker said. */
  kind: "accept" | "counter" | "decline";
  /** What the offer is worth to the user's team, and the bar an offer has to clear. */
  gain: number;
  bar: number;
  /** The user's market edge (share of the bigger package, best piece weighted), and how far behind he may come out. */
  edge: number;
  line: number;
  /** What it is worth to the other owner's team, and the chance he would have said yes had the user sent it. */
  theirs: number;
  chance: number;
  /** The cuts on the user's side it tripped. */
  trips: string[];
}

const round = (x: number, digits: number) => { const f = Math.pow(10, digits); return Math.round(x * f) / f; };

/** Null for an offer the user is making: that one keeps the chance of a yes instead (hooks/useAcceptance.ts). */
export function receivedVerdict(check: OfferCheck | null, fitted: string = GENERATOR_MODEL.fitted): ReceivedVerdict | null {
  if (!check || check.from !== "them") return null;
  if (check.kind !== "accept" && check.kind !== "counter" && check.kind !== "decline") return null;
  const { offer } = check;
  return {
    r: 1, v: fitted, kind: check.kind,
    gain: Math.round(offer.gain.total), bar: Math.round(offer.bars.gain),
    edge: round(offer.read.a.market.edge, 4), line: round(offer.bars.allowedBehind, 4),
    theirs: Math.round(offer.theirs.total), chance: round(offer.chance, 4),
    trips: check.why.map((w) => w.code),
  };
}

export const isReceivedVerdict = (p: unknown): p is ReceivedVerdict =>
  !!p && typeof p === "object" && (p as { r?: unknown }).r === 1 && typeof (p as { kind?: unknown }).kind === "string";

export const VERDICT_LABEL: Readonly<Record<ReceivedVerdict["kind"], string>> = { accept: "Accept", counter: "Counter", decline: "Decline" };
