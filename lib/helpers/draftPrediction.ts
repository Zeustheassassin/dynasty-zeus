// ============================================================
// Live draft predictions (stage 6 of the 2026-11-27 positional value plan;
// draft board sync stage 6).
// ============================================================
// The user saw the 2026 predictions come out in the same order every time,
// whatever the roster. Measured on their 35 completed 2026 rookie drafts
// (1,676 picks; rosters rebuilt as they stood when each draft started by
// undoing the saved transactions since; market = the network's 2026 rookie
// drafts; each league held out in turn), 2026-11-28:
//   - The old engine took the best player left on the market 100% of the
//     time: 1000/(place + 1) halves from the 1st to the 2nd player left, and
//     its need multipliers (1.08 … 1.55) never once moved a pick. 35.3% right.
//   - Roster need doesn't predict these drafts: lineup gain, strength at the
//     position against the league, short a startable QB, aging starters all
//     added ~nothing held out (the best, league rank at the position, 0.001 a
//     pick). Left out.
//   - A manager's positional habit from 2023–25 doesn't carry over (its fit
//     came out slightly negative). Left out.
//   - What does predict: the players a manager took in his OTHER drafts of
//     the same class. Counting only his drafts finished before this one
//     started (44% of picks had any), a manager who took a player in every
//     other draft is far likelier to take him again, less so in round 1
//     (people take the consensus at the top, their guys after).
// The model: each available player's score is
//   −MARKET_WEIGHT · ln(market place + RANK_SHIFT) + weight · share
// where share = drafts he took the player in ÷ (drafts that settled the
// player + PRIOR), weight = OWNER_PICK_WEIGHT (ROUND1 in round 1), and a
// draft "settles" a player once it's finished or the player is gone there.
// The prediction is the top score. Held out, with these constants: right
// 39.1% (35.3% before), 62/34/35/26/29% by round (62/27/29/23/19), a whole
// board predicted at the draft's start 20.0% (16.3%); it differs from the
// best available on 17% of picks. With FantasyCalc's order as the market
// instead: 37.9% (34.0%), so one set of constants serves both.
// The user's own slots go down their board (they know their needs: PV-6).
// ============================================================

import type { PredictedPick, RookieBoardPlayer, SleeperDraftPick } from "../types";
import { normalizeRookieName } from "./formatting";

/** How sharply the market's order decides a pick (fit 5.7 on the consensus, 5.4 on FantasyCalc). */
export const PREDICTION_MARKET_WEIGHT = 5.6;
/** Added to the market place before the log, so the 1st and 2nd players left aren't 2× apart. */
export const PREDICTION_RANK_SHIFT = 1;
/** Weight of a manager's share of his other drafts in which he took the player, rounds 2+. */
export const OWNER_PICK_WEIGHT = 7.9;
/** The same in round 1, where managers mostly take the consensus. */
export const OWNER_PICK_WEIGHT_ROUND1 = 4.7;
/** Drafts added to the bottom of the share, so 1 of 1 counts far less than 4 of 4. */
export const OWNER_PICK_PRIOR = 3;
/** A ≤6-round draft counts as a rookie draft when at least this share of its picks are rookies. */
export const ROOKIE_PICK_SHARE_MIN = 0.85;

type PickLike = Pick<SleeperDraftPick, "player_id" | "picked_by" | "metadata">;

/** One of a manager's other rookie drafts this class, as useOwnerRookiePicks read it. */
export interface OtherDraft {
  draftId: string;
  complete: boolean;
  picks: readonly PickLike[];
}

/** What a team's manager(s) did in their other drafts this class. */
export interface OwnerPickSignal {
  /** Other drafts where they've made at least one pick. */
  drafts: number;
  /** Of those, the finished ones: each has settled every player. */
  completeDrafts: number;
  /** Player id → drafts they took him in. */
  took: ReadonlyMap<string, number>;
  /** Player id → drafts under way (with a pick of theirs) where he's already gone. */
  goneInLive: ReadonlyMap<string, number>;
}

const pickName = (p: PickLike): string =>
  normalizeRookieName(`${p.metadata?.first_name ?? ""} ${p.metadata?.last_name ?? ""}`.trim());

/** Whether a draft's picks so far are rookies (a vet or devy draft of 6 rounds or fewer isn't). */
export function isRookiePicks(picks: readonly PickLike[]): boolean {
  if (!picks.length) return false;
  const rookies = picks.filter((p) => String(p.metadata?.years_exp ?? "") === "0").length;
  return rookies / picks.length >= ROOKIE_PICK_SHARE_MIN;
}

/**
 * One team's signal from its managers' other drafts (owner + co-owners). Skips the draft being
 * predicted, drafts that aren't rookie drafts, and drafts where none of them has picked yet.
 * Null when there's nothing to go on.
 */
export function ownerPickSignal(
  ownerIds: readonly string[],
  drafts: readonly OtherDraft[],
  excludeDraftId?: string | null,
): OwnerPickSignal | null {
  const ids = new Set(ownerIds.filter(Boolean).map(String));
  if (!ids.size) return null;
  const took = new Map<string, number>();
  const goneInLive = new Map<string, number>();
  let n = 0, complete = 0;
  for (const d of drafts) {
    if (excludeDraftId && d.draftId === excludeDraftId) continue;
    const mine = d.picks.filter((p) => ids.has(String(p.picked_by)) && p.player_id);
    if (!mine.length || !isRookiePicks(d.picks)) continue;
    n++;
    if (d.complete) complete++;
    else for (const id of new Set(d.picks.map((p) => String(p.player_id)).filter(Boolean))) goneInLive.set(id, (goneInLive.get(id) ?? 0) + 1);
    for (const id of new Set(mine.map((p) => String(p.player_id)))) took.set(id, (took.get(id) ?? 0) + 1);
  }
  return n ? { drafts: n, completeDrafts: complete, took, goneInLive } : null;
}

/** Normalized name → Sleeper id over every pick read, for a board prospect with no Sleeper id yet. */
export function pickNameIds(drafts: readonly OtherDraft[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of drafts) for (const p of d.picks) {
    const name = pickName(p);
    if (name && p.player_id && !out.has(name)) out.set(name, String(p.player_id));
  }
  return out;
}

/** How a manager's other drafts read for one player: took him in `took` of `of` settled drafts. */
export function ownerTookShare(signal: OwnerPickSignal | null | undefined, playerId: string | null | undefined): { took: number; of: number; share: number } {
  if (!signal || !playerId) return { took: 0, of: 0, share: 0 };
  const took = signal.took.get(playerId) ?? 0;
  const of = signal.completeDrafts + (signal.goneInLive.get(playerId) ?? 0);
  return { took, of, share: took / (of + OWNER_PICK_PRIOR) };
}

/** A player's score at a pick: the market place (1 = the market's first) plus the manager's share. */
export function pickScore(marketPlace: number, share: number, round: number): number {
  const w = round === 1 ? OWNER_PICK_WEIGHT_ROUND1 : OWNER_PICK_WEIGHT;
  return -PREDICTION_MARKET_WEIGHT * Math.log(Math.max(1, marketPlace) + PREDICTION_RANK_SHIFT) + w * share;
}

// ── The market's order ──────────────────────────────────────────

export interface MarketOrderInput {
  /** FantasyCalc value (league-adjusted) by the rookie; 0 when none. */
  valueOf: (r: RookieBoardPlayer) => number;
  /** The network consensus's average pick, when that's the market (consensusActive). */
  consensusPickOf: (r: RookieBoardPlayer) => number | undefined;
  consensusActive: boolean;
}

/**
 * The pool in the market's order (unchanged from the old engine): with the network consensus
 * (CONSENSUS_MIN_DRAFTS+ drafts compiled) its average pick first, then FantasyCalc value, ADP and
 * the pool's own order for the rest; without it, FantasyCalc value (ADP a hair's tiebreak), then
 * ADP, then the pool's order.
 */
export function marketOrder(pool: readonly RookieBoardPlayer[], { valueOf, consensusPickOf, consensusActive }: MarketOrderInput): RookieBoardPlayer[] {
  return pool
    .map((r, i) => {
      const consensusPick = consensusActive ? consensusPickOf(r) : undefined;
      const dynVal = valueOf(r);
      const hasAdp = typeof r.adp === "number" && r.adp < 9999;
      let key: number;
      if (consensusPick !== undefined) key = consensusPick;
      else if (consensusActive) key = dynVal > 0 ? 1000 + (10000 - Math.min(dynVal, 9999)) : hasAdp ? 20000 + r.adp : 30000 + i;
      else if (dynVal > 0) key = -dynVal + (hasAdp ? r.adp * 0.01 : 0);
      else if (hasAdp) key = 50000 + r.adp;
      else key = 200000 + i;
      return { r, key, i };
    })
    .sort((a, b) => a.key - b.key || a.i - b.i)
    .map((x) => x.r);
}

/** What the Live Draft Board says about where its predictions stand. */
export interface DraftPredictionView {
  /** The drafting league's other teams with a manager. */
  managers: number;
  /** Of those, the ones with at least one other rookie draft this class read (a pick of theirs in it). */
  managersWithDrafts: number;
  /** Distinct other drafts read. */
  draftsRead: number;
  /** The first read for these managers hasn't come back. */
  loading: boolean;
  error: string | null;
  retry: () => void;
}

// ── The predicted board ─────────────────────────────────────────

/** Why a slot shows the player it does. */
export type PredictionBasis = "board" | "market" | "manager";

export interface PredictDraftInput {
  numTeams: number;
  numRounds: number;
  /** "round.pick" (pick-in-round, as allPicks labels them) → the roster holding it after trades. */
  slotOwner: ReadonlyMap<string, number>;
  /** The user's slots. */
  mySlots: ReadonlySet<string>;
  /** Picks already made, by overall pick number. */
  madeByPickNo: ReadonlyMap<number, { player_id: string }>;
  /** The made pick's player name, for drafted detection by name. */
  nameOfPlayer: (playerId: string) => string | undefined;
  /** Everyone else's pool, in the market's order (marketOrder). */
  market: readonly RookieBoardPlayer[];
  /** The user's slots go down this: their board, then the pool past it. */
  myList: readonly RookieBoardPlayer[];
  /** Place on the user's board (0 off it). */
  boardRankOf: (r: RookieBoardPlayer) => number;
  /** The user's set picks: slot → Sleeper id or name. */
  setPicks: Readonly<Record<string, string>>;
  /** Drafted already: Sleeper ids and `name:<normalized>` keys. */
  drafted: ReadonlySet<string>;
  /** Roster id → its managers' other drafts this class. */
  signals: ReadonlyMap<number, OwnerPickSignal>;
  /** Normalized name → Sleeper id, for pool players with no id. */
  nameIds: ReadonlyMap<string, string>;
}

/**
 * Every unfilled slot's predicted pick, in draft order, each taking its player out of the pool:
 * the user's set pick, else (their slot) the first left on their list, else (anyone else) the top
 * pickScore among the players left. Slots are "round.pick-in-round" (allPicks' labels, which the
 * grid reads): pick k of round r is overall (r − 1) × teams + k, in any draft type.
 */
export function predictDraftPicks(input: PredictDraftInput): Record<string, PredictedPick> {
  const { numTeams, numRounds, slotOwner, mySlots, madeByPickNo, nameOfPlayer, market, myList, boardRankOf, setPicks, drafted, signals, nameIds } = input;
  const usedIds = new Set<string>([...drafted, ...Object.values(setPicks)]);
  const usedNames = new Set<string>();
  for (const made of madeByPickNo.values()) { const n = nameOfPlayer(made.player_id); if (n) usedNames.add(normalizeRookieName(n)); }
  const findPicked = (oid: string) => myList.find((r) => r.player_id === oid || r.name === oid);
  for (const oid of Object.values(setPicks)) { const r = findPicked(oid); if (r?.name) usedNames.add(normalizeRookieName(r.name)); }
  const isUsed = (r: RookieBoardPlayer) => (!!r.player_id && usedIds.has(String(r.player_id))) || (!!r.name && usedNames.has(normalizeRookieName(r.name)));
  const markUsed = (r: RookieBoardPlayer) => { if (r.player_id) usedIds.add(String(r.player_id)); if (r.name) usedNames.add(normalizeRookieName(r.name)); };
  const placeOf = new Map<RookieBoardPlayer, number>(market.map((r, i) => [r, i + 1]));
  const poolRankOf = (r: RookieBoardPlayer): number => {
    const exact = placeOf.get(r);
    if (exact) return exact;
    const i = market.findIndex((m) => (!!r.player_id && m.player_id === r.player_id) || normalizeRookieName(m.name) === normalizeRookieName(r.name));
    return i >= 0 ? i + 1 : 999;
  };
  const idOf = (r: RookieBoardPlayer): string | null => r.player_id ? String(r.player_id) : nameIds.get(normalizeRookieName(r.name)) ?? null;
  const out: Record<string, PredictedPick> = {};
  const entry = (r: RookieBoardPlayer, basis: PredictionBasis, ownerTook: PredictedPick["ownerTook"]): PredictedPick => ({
    name: r.name, position: r.position, team: r.team || "", adp: r.adp ?? 999, player_id: r.player_id,
    boardRank: boardRankOf(r), poolRank: poolRankOf(r), basis, ownerTook,
  });

  for (let round = 1; round <= numRounds; round++) {
    for (let k = 1; k <= numTeams; k++) {
      const slot = `${round}.${String(k).padStart(2, "0")}`;
      const overall = (round - 1) * numTeams + k;
      const made = madeByPickNo.get(overall);
      if (made) {
        if (made.player_id) {
          usedIds.add(String(made.player_id));
          const n = nameOfPlayer(made.player_id);
          if (n) usedNames.add(normalizeRookieName(n));
        }
        continue;
      }
      const set = setPicks[slot];
      if (set) {
        const r = findPicked(set);
        if (r) out[slot] = { ...entry(r, "board", null), poolRank: 0 };
        continue;
      }
      if (mySlots.has(slot)) {
        const r = myList.find((x) => !isUsed(x));
        if (r) { out[slot] = entry(r, "board", null); markUsed(r); }
        continue;
      }
      const rosterId = slotOwner.get(slot);
      const signal = rosterId != null ? signals.get(rosterId) : undefined;
      let best: RookieBoardPlayer | null = null, bestScore = -Infinity, firstLeft: RookieBoardPlayer | null = null, bestTook: PredictedPick["ownerTook"] = null;
      for (let i = 0; i < market.length; i++) {
        const r = market[i];
        if (isUsed(r)) continue;
        if (!firstLeft) firstLeft = r;
        const t = ownerTookShare(signal, idOf(r));
        const s = pickScore(i + 1, t.share, round);
        if (s > bestScore) { best = r; bestScore = s; bestTook = signal ? { took: t.took, of: t.of, drafts: signal.drafts } : null; }
      }
      if (best) {
        out[slot] = entry(best, best !== firstLeft ? "manager" : "market", bestTook);
        markUsed(best);
      }
    }
  }
  return out;
}

/** The pool's place for every rookie, by Sleeper id and by name (REACH / VALUE on made picks). */
export function marketPlaces(market: readonly RookieBoardPlayer[]): { byPlayerId: Record<string, number>; byName: Record<string, number> } {
  const byPlayerId: Record<string, number> = {};
  const byName: Record<string, number> = {};
  market.forEach((r, i) => {
    if (r.player_id) byPlayerId[String(r.player_id)] = i + 1;
    if (r.name) byName[normalizeRookieName(r.name)] = i + 1;
  });
  return { byPlayerId, byName };
}

/**
 * The prediction's tooltip: where the market has him and what the manager did elsewhere. "Of N"
 * counts the manager's other drafts this year that have settled the player (finished, or he's
 * gone there), the bottom of the share.
 */
export function predictionWhy(p: Pick<PredictedPick, "basis" | "poolRank" | "ownerTook" | "boardRank">): string {
  if (p.basis === "board") return p.boardRank > 0 ? `Your board: #${p.boardRank} on it, the first one left.` : "Your board ran out: the market's next one.";
  const market = p.poolRank > 0 && p.poolRank < 999 ? `Market #${p.poolRank}` : "Off the market's list";
  const t = p.ownerTook;
  if (!t || !t.drafts) return `${market}, the best available: none of this manager's other rookie drafts this year to go on.`;
  const drafts = `${t.drafts} other rookie draft${t.drafts === 1 ? "" : "s"} this year`;
  if (p.basis === "manager") return `${market}, over the best available: this manager took him in ${t.took} of ${t.of} (of his ${drafts}, the ones that have settled him).`;
  return t.took > 0
    ? `${market}, the best available; this manager also took him in ${t.took} of ${t.of} (of his ${drafts}).`
    : `${market}, the best available. Nothing in this manager's ${drafts} moves it.`;
}
