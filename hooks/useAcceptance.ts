"use client";
// ============================================================
// useAcceptance — the acceptance model for the league on screen (stage 23
// of the 2026-11-30 Finder rework plan): the chance the other owner says yes
// to an offer, from the offer's own pieces plus the two things about him the
// fit kept (lib/helpers/acceptance/acceptanceModel.ts):
//
//   deals       completed trades between him and the user, every league the
//               two share (the owner book, read from the cached league trades)
//   capableQbs  how many of the 32 most valuable QBs he holds
//
// `read` works before the league trades have loaded: `deals` is then 0 and
// the result says so (`dealsKnown: false`), which the saved prediction keeps.
// ============================================================
import { useCallback, useMemo } from "react";
import { useAuth } from "../lib/AuthContext";
import { useLeague } from "../lib/LeagueContext";
import { useMyRoster } from "../lib/RosterContext";
import { usePlayers } from "../lib/PlayersContext";
import { useValues } from "../lib/ValuesContext";
import {
  acceptChance, factsFromOffer, toPrediction, CAPABLE_QB_RANK, type AcceptFacts, type AcceptPrediction, type AcceptRead, type OfferShape,
} from "../lib/helpers/acceptance/acceptanceModel";
import { isPredictableOffer } from "../lib/helpers/acceptance/offerLog";
import type { OwnerPlayerInfo } from "../lib/helpers/owners/ownerBook";
import type { LeagueOverviewEntry, TradeAttempt } from "../lib/types";
import { useOwnerBook } from "./useOwnerBook";
import { liftedChance, type WantPiece, type WantsLift } from "../lib/helpers/owners/ownerWants";
import type { BoardWants } from "../lib/helpers/generator/tradeBoard";
import { pickRef, type LeagueWantsRead } from "./useLeagueWants";

const NO_PLAYERS: Record<string, OwnerPlayerInfo> = {};
const NO_VALUES: Record<string, number> = {};
const NO_OVERVIEW: Record<string, LeagueOverviewEntry> = {};

/** The market value of the CAPABLE_QB_RANK-th most valuable QB: at or above it a QB is "capable". */
export function capableQbCut(players: Record<string, { position?: string | null }>, values: Record<string, number>): number {
  const qbs: number[] = [];
  for (const [id, v] of Object.entries(values)) if (v > 0 && players[id]?.position === "QB") qbs.push(v);
  if (qbs.length === 0) return Infinity;
  qbs.sort((a, b) => b - a);
  return qbs[Math.min(CAPABLE_QB_RANK, qbs.length) - 1];
}

export interface AcceptanceResult {
  read: AcceptRead;
  facts: AcceptFacts;
  /** False while the league trades are still being read (a past deal with him can't be seen yet). */
  dealsKnown: boolean;
  /** The lift for meeting what the owner asked for or put up, and the chance with it on (null = none; `read.chance`
   *  stays the model's own number). */
  lift: WantsLift | null;
  chance: number;
}

export type NewAttempt = Omit<TradeAttempt, "id" | "user_id" | "attempted_at" | "resolved_at">;

export interface OwnerFacts {
  deals: number;
  capableQbs: number | null;
  /** False while the league trades are still being read. */
  dealsKnown: boolean;
  /** What he said he wants or has put up, as the generator reads it (null = nothing noted). */
  wants: BoardWants | null;
}

export interface UseAcceptance {
  /** The two things the model knows of an owner in the league on screen: what `read` uses, and what the trade board
   *  is handed (lib/helpers/generator/tradeBoard.ts `owner`), so a card's chance and its saved prediction agree. */
  owner: (partnerRosterId: number) => OwnerFacts;
  /** Completed trades between the user and an owner, every league the two share, read for any league (the Finder's
   *  All leagues board). Null while the league trades are still being read. */
  dealsIn: (leagueId: string, rosterId: number) => number | null;
  /** The chance the owner of `partnerRosterId` says yes to an offer of the user's (null with nothing on a side). */
  read: (partnerRosterId: number | null | undefined, offer: OfferShape) => AcceptanceResult | null;
  /** The offer with the model's chance attached, when it is one the user is sending now. */
  withPrediction: (attempt: NewAttempt) => NewAttempt;
}

/** The pieces of an offer's side the owner's asks can be matched on (those the caller named). */
function wantPieces(players: OfferShape["give_players"], picks: OfferShape["give_picks"]): WantPiece[] {
  const out: WantPiece[] = [];
  for (const p of players) if (p.player_id) out.push({ kind: "player", id: String(p.player_id), label: p.name ?? null });
  for (const p of picks) if (p.key) out.push({ kind: "pick", id: pickRef(String(p.key)), label: p.label ?? null });
  return out;
}

/** `wantsOf`: what each owner in the league on screen wants and has put up (hooks/useLeagueWants.ts). */
export function useAcceptance(
  leagueOverviewData: Record<string, LeagueOverviewEntry> | undefined,
  wantsOf?: (rosterId: number) => LeagueWantsRead | null,
): UseAcceptance {
  const { supabaseUser } = useAuth();
  const { selectedLeague, rosters } = useLeague();
  const { myRoster } = useMyRoster();
  const players = usePlayers();
  const { leagueAdjustedFcValues } = useValues();
  const leagueId = selectedLeague?.league_id ? String(selectedLeague.league_id) : null;
  // The record with each owner only: no player values, no league in full (the Owners tab builds that book).
  const { book } = useOwnerBook({
    uid: supabaseUser?.id ?? null, leagueOverviewData: leagueOverviewData ?? NO_OVERVIEW,
    players: NO_PLAYERS, values: NO_VALUES, myOwnerId: myRoster?.owner_id ?? null,
  });
  const qbCut = useMemo(() => capableQbCut(players, leagueAdjustedFcValues), [players, leagueAdjustedFcValues]);

  const owner = useCallback<UseAcceptance["owner"]>((partnerRosterId) => {
    const roster = rosters.find((r) => Number(r.roster_id) === Number(partnerRosterId));
    const capableQbs = roster && Number.isFinite(qbCut)
      ? (roster.players ?? []).filter((id) => players[id]?.position === "QB" && (leagueAdjustedFcValues[id] ?? 0) >= qbCut).length
      : null;
    const team = leagueId ? book?.team(leagueId, Number(partnerRosterId)) ?? null : null;
    return { deals: team?.deals.anywhere ?? 0, capableQbs, dealsKnown: !!team, wants: wantsOf?.(Number(partnerRosterId))?.board ?? null };
  }, [leagueId, rosters, players, leagueAdjustedFcValues, qbCut, book, wantsOf]);

  const dealsIn = useCallback<UseAcceptance["dealsIn"]>((lid, rosterId) => {
    const team = book?.team(lid, Number(rosterId)) ?? null;
    return book ? team?.deals.anywhere ?? 0 : null;
  }, [book]);

  const read = useCallback<UseAcceptance["read"]>((partnerRosterId, offer) => {
    if (partnerRosterId == null || !leagueId) return null;
    const giving = offer.give_players.length + offer.give_picks.length, asking = offer.receive_players.length + offer.receive_picks.length;
    if (giving === 0 || asking === 0) return null;
    const { deals, capableQbs, dealsKnown } = owner(Number(partnerRosterId));
    const facts = factsFromOffer(offer, { deals, capableQbs });
    const read = acceptChance(facts);
    const lift = wantsOf?.(Number(partnerRosterId))?.offer(wantPieces(offer.give_players, offer.give_picks), wantPieces(offer.receive_players, offer.receive_picks)) ?? null;
    return { read, facts, dealsKnown, lift, chance: liftedChance(read.chance, lift?.lift) };
  }, [leagueId, owner, wantsOf]);

  const withPrediction = useCallback<UseAcceptance["withPrediction"]>((attempt) => {
    if (!isPredictableOffer(attempt) || String(attempt.league_id) !== leagueId) return attempt;
    const result = read(attempt.partner_roster_id, attempt);
    if (!result) return attempt;
    const prediction: AcceptPrediction = { ...toPrediction(result.read, result.facts), ...(result.lift ? { lift: result.lift.lift, fits: result.lift.fits } : {}) };
    return { ...attempt, prediction: result.dealsKnown ? prediction : { ...prediction, deals: -1 } };
  }, [leagueId, read]);

  return { owner, dealsIn, read, withPrediction };
}
