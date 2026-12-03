"use client";
// ============================================================
// useLeagueWants — what each owner in the league on screen wants and has put
// up (site revamp R8; lib/helpers/owners/ownerWants.ts), from the notes the
// user keeps on the League page's owner panels. The League page shows it; the
// Trade screen hands it to the generator and the acceptance read, where an
// offer that meets an ask or takes a block piece gets a set lift.
//
// A level ("WR2") is league-wide: by win-now (redraft) value among the players
// rostered in this league, the dynasty value standing in until redraft values
// have loaded.
// ============================================================
import { useMemo, useState } from "react";
import { useLeague } from "../lib/LeagueContext";
import { usePlayers } from "../lib/PlayersContext";
import { useValues } from "../lib/ValuesContext";
import {
  leagueTiers, leagueWants, wantsLift, isPickRef,
  type OwnerWants, type TeamWants, type WantPiece, type WantsContext, type WantsLift,
} from "../lib/helpers/owners/ownerWants";
import type { BoardWants } from "../lib/helpers/generator/tradeBoard";
import type { EngineAsset } from "../lib/helpers/valueEngine/engine";
import type { OwnerAskNote } from "../lib/helpers/owners/ownerBook";
import { useOwnerTrades, type OwnerNeedNote, type TradeBlockNote } from "./useOwnerBook";

export type LeagueTeamWants = TeamWants<OwnerNeedNote, TradeBlockNote>;

export interface LeagueWantsRead {
  team: LeagueTeamWants;
  /** The generator's view (hooks/useBoardBase.ts). */
  board: BoardWants;
  /** The lift on one offer of the user's: `gives` = what the owner would get. */
  offer: (gives: readonly WantPiece[], asks: readonly WantPiece[]) => WantsLift | null;
}

/** A pick's ref on the block, and as a piece of an offer: `pick:season-round-original roster`. */
export const pickRef = (key: string): string => (isPickRef(key) ? key : `pick:${key}`);

export const assetPiece = (asset: EngineAsset): WantPiece => (asset.kind === "player"
  ? { kind: "player", id: asset.id, label: asset.name }
  : { kind: "pick", id: pickRef(asset.key), label: `${asset.season} round ${asset.round}` });

/** Out, on IR, doubtful: a player an owner "looking for injured players" would want. */
const INJURED = new Set(["IR", "Out", "PUP", "Doubtful", "NFI", "Sus"]);

export interface LeagueWantsArgs {
  uid: string | null | undefined;
  needs: readonly OwnerNeedNote[];
  block: readonly TradeBlockNote[];
  asks: readonly OwnerAskNote[];
  /** Every owned pick in the league (`roster_id` = whose pick it was, `owner_id` = who holds it), when on hand. */
  picks?: readonly { season: string | number; round: number; roster_id: number | string; owner_id?: number | string | null }[];
}

export function useLeagueWants({ uid, needs, block, asks, picks }: LeagueWantsArgs): {
  of: (rosterId: number) => LeagueWantsRead | null;
  ctx: WantsContext;
} {
  const { selectedLeague, rosters } = useLeague();
  const players = usePlayers();
  const { leagueAdjustedRedraftValues, leagueAdjustedFcValues } = useValues();
  const leagueId = selectedLeague?.league_id ? String(selectedLeague.league_id) : "";
  const { trades, adds } = useOwnerTrades(uid);
  const [now] = useState(() => Date.now());

  const ctx = useMemo<WantsContext>(() => {
    const score = Object.keys(leagueAdjustedRedraftValues ?? {}).length > 0 ? leagueAdjustedRedraftValues : leagueAdjustedFcValues;
    const tiers = leagueTiers(rosters.flatMap((r) => (r.players ?? []).map(String)), (id) => players[id]?.position, (id) => Number(score[id] ?? 0), rosters.length || 12);
    return {
      tier: (id) => tiers.get(id) ?? null,
      age: (id) => (players[id]?.age != null ? Number(players[id]!.age) : null),
      injured: (id) => INJURED.has(String(players[id]?.injury_status ?? "")),
    };
  }, [rosters, players, leagueAdjustedRedraftValues, leagueAdjustedFcValues]);

  const teams = useMemo(() => {
    const holder = picks && picks.length > 0 ? new Map(picks.map((p) => [`pick:${p.season}-${p.round}-${Number(p.roster_id)}`, Number(p.owner_id ?? p.roster_id)])) : null;
    return leagueWants({
      rosters: rosters.map((r) => ({ rosterId: Number(r.roster_id), ownerId: r.owner_id ?? null, players: (r.players ?? []).map(String) })),
      needs: needs.filter((n) => n.leagueId === leagueId),
      block: block.filter((b) => b.leagueId === leagueId),
      asks: asks.filter((a) => a.leagueId === leagueId),
      ctx, now,
      gotSince: (rosterId, since) => [
        ...trades.filter((t) => t.leagueId === leagueId && t.at >= since).flatMap((t) => Object.entries(t.adds).filter(([, to]) => Number(to) === rosterId).map(([id]) => id)),
        ...adds.filter((a) => a.leagueId === leagueId && a.rosterId === rosterId && a.at >= since).flatMap((a) => a.players ?? []),
      ],
      pickHolder: holder ? (ref) => holder.get(ref) ?? null : undefined,
    });
  }, [rosters, needs, block, asks, leagueId, ctx, now, trades, adds, picks]);

  const reads = useMemo(() => {
    const nameOf = (p: WantPiece) => (p.kind === "player" ? players[p.id]?.full_name ?? p.label ?? p.id : p.label ?? p.id);
    const out = new Map<number, LeagueWantsRead>();
    for (const [rosterId, team] of teams) {
      const wants: OwnerWants = team.wants;
      const offer: LeagueWantsRead["offer"] = (gives, asked) => wantsLift(wants, gives, asked, ctx, nameOf);
      out.set(rosterId, {
        team, offer,
        board: {
          gives: (asset) => offer([assetPiece(asset)], []) != null,
          asks: (asset) => wants.block.has(assetPiece(asset).id),
          read: (give, ask) => offer(give.map(assetPiece), ask.map(assetPiece)),
        },
      });
    }
    return out;
  }, [teams, ctx, players]);

  return useMemo(() => ({ of: (rosterId: number) => reads.get(Number(rosterId)) ?? null, ctx }), [reads, ctx]);
}
