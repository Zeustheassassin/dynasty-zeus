"use client";
// ============================================================
// useBoardBase — what every trade search in the Trade Hub is built on (stage
// 26 of the 2026-11-30 Trade Finder rework plan): the league's value engine,
// the user's roster, what is known of each other owner, open roster spots,
// the user's stances, and what the offer log holds back. The Finder's board,
// the Calculator's verdict, its counters, target mode and who pays most all
// read the same input, so a trade reads the same on every screen.
// ============================================================
import { useMemo, useState } from "react";
import type { AugmentedPick, FcTrendEntry, LeagueExpiringBlocks, SleeperRoster, TradeAttempt } from "../lib/types";
import { usePlayers } from "../lib/PlayersContext";
import { useLeague } from "../lib/LeagueContext";
import { useMyRoster } from "../lib/RosterContext";
import { appPicks } from "../lib/helpers/direction/appDirections";
import { getRosterSlotSummary } from "../lib/helpers/rosterSlots";
import { YOUNG_YEARS, type ValueEngine } from "../lib/helpers/valueEngine/engine";
import { offerMemory, type OfferMemory } from "../lib/helpers/generator/offerMemory";
import { stanceShift, type PlayerStances } from "../lib/helpers/generator/stances";
import type { BoardBaseInput } from "../lib/helpers/generator/offerCheck";
import type { UseAcceptance } from "./useAcceptance";
import { useValueEngine } from "./useValueEngine";

const NO_BLOCKS: Record<string, string> = {};

export interface BoardBaseArgs {
  allPicks: AugmentedPick[];
  fcTrendData?: readonly FcTrendEntry[] | null;
  /** The offer log (every league's rows may be in it). */
  attempts: readonly TradeAttempt[];
  discardedTrades: LeagueExpiringBlocks;
  playerStances: PlayerStances;
  /** What the acceptance model knows of an owner (hooks/useAcceptance.ts): the same facts a saved prediction uses. */
  ownerFacts: UseAcceptance["owner"];
  ignoredOwnerIds: readonly string[];
}

export interface BoardBase {
  engine: ValueEngine | null;
  /** Null until the engine and the user's roster are read. */
  input: BoardBaseInput | null;
  memory: OfferMemory;
  /** Every other owner in the league, the ones on the ignore list left out. */
  partners: number[];
  /** The other owners on the ignore list. */
  ignored: SleeperRoster[];
  leagueId: string;
  myRosterId: number | null;
  /** The clock the timers run on, read once when the screen opens. */
  now: number;
}

export function useBoardBase({ allPicks, fcTrendData, attempts, discardedTrades, playerStances, ownerFacts, ignoredOwnerIds }: BoardBaseArgs): BoardBase {
  const players = usePlayers();
  const { selectedLeague, rosters } = useLeague();
  const { myRoster } = useMyRoster();
  const engine = useValueEngine(allPicks, fcTrendData);
  const leagueId = selectedLeague?.league_id ? String(selectedLeague.league_id) : "";
  const myRosterId = myRoster ? Number(myRoster.roster_id) : null;
  const [now] = useState(() => Date.now());

  const memory = useMemo(
    () => offerMemory({ leagueId, attempts, discards: discardedTrades[leagueId] ?? NO_BLOCKS, k: engine?.k ?? 1.45, now }),
    [leagueId, attempts, discardedTrades, engine?.k, now]
  );

  const ignored = useMemo(
    () => rosters.filter((r) => ignoredOwnerIds.includes(r.owner_id) && Number(r.roster_id) !== myRosterId),
    [rosters, ignoredOwnerIds, myRosterId]
  );
  const partners = useMemo(() => {
    const out = new Set(ignored.map((r) => Number(r.roster_id)));
    return rosters.map((r) => Number(r.roster_id)).filter((id) => id !== myRosterId && !out.has(id));
  }, [rosters, ignored, myRosterId]);

  const input = useMemo<BoardBaseInput | null>(() => {
    if (!engine || !selectedLeague || myRosterId == null) return null;
    const mine = new Set(myRoster?.players ?? []);
    const open = new Map<number, number>();
    for (const r of rosters) {
      const { active } = getRosterSlotSummary(selectedLeague, r, players);
      open.set(Number(r.roster_id), Math.max(0, active.cap - active.filled));
    }
    return {
      engine, myRosterId, rosters, picks: appPicks(allPicks),
      owner: (rosterId) => { const o = ownerFacts(rosterId); return { deals: o.deals, capableQbs: o.capableQbs }; },
      young: (id) => (players[id]?.years_exp ?? 99) <= YOUNG_YEARS,
      openSpots: (rosterId) => open.get(rosterId) ?? null,
      shift: stanceShift(playerStances, mine, now),
      // The day prices are read on: the coming price moves count on the user's side of every read (price timing).
      at: now,
      skip: memory.skip, avoid: memory.avoid, avoidGive: memory.avoidGive, priced: memory.priced,
    };
  }, [engine, selectedLeague, myRosterId, myRoster, rosters, players, allPicks, ownerFacts, playerStances, now, memory]);

  return { engine, input, memory, partners, ignored, leagueId, myRosterId, now };
}
