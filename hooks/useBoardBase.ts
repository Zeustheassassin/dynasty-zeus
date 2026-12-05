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
import type { AugmentedPick, FcTrendEntry, LeagueExpiringBlocks, LeagueMgmtRow, SleeperRoster, TradeAttempt } from "../lib/types";
import { usePlayers } from "../lib/PlayersContext";
import { useLeague } from "../lib/LeagueContext";
import { useMyRoster } from "../lib/RosterContext";
import { appPicks } from "../lib/helpers/direction/appDirections";
import { getRosterSlotSummary } from "../lib/helpers/rosterSlots";
import { YOUNG_YEARS, type ValueEngine } from "../lib/helpers/valueEngine/engine";
import { leagueDues } from "../lib/helpers/generator/leagueDues";
import { offerMemory, type OfferMemory } from "../lib/helpers/generator/offerMemory";
import { keptPlayers, lowPlayers, stanceShift, type PlayerStances } from "../lib/helpers/generator/stances";
import { leagueLastWeek, type OwnerHolds } from "../lib/helpers/generator/holds";
import type { BoardBaseInput } from "../lib/helpers/generator/offerCheck";
import { rookieOnlyTaxi } from "../lib/helpers/generator/tradeBoard";
import type { UseAcceptance } from "./useAcceptance";
import { useValueEngine } from "./useValueEngine";
import { useLeagueDraftNight } from "../lib/DraftNightContext";
import { pickShare } from "../lib/helpers/draftNight/draftNight";

const NO_BLOCKS: Record<string, string> = {};

export interface BoardBaseArgs {
  allPicks: AugmentedPick[];
  fcTrendData?: readonly FcTrendEntry[] | null;
  /** The offer log (every league's rows may be in it). */
  attempts: readonly TradeAttempt[];
  discardedTrades: LeagueExpiringBlocks;
  playerStances: PlayerStances;
  /** Each owner's hold on one of his players, league by league (holds.ts): he isn't asked for that player. */
  ownerHolds?: OwnerHolds;
  /** What the acceptance model knows of an owner (hooks/useAcceptance.ts): the same facts a saved prediction uses. */
  ownerFacts: UseAcceptance["owner"];
  ignoredOwnerIds: readonly string[];
  /** The Management Hub's row for the league on screen (dues, paid years, the rule on dues for traded picks).
   *  Undefined = not handed in: no dues are read. Null = the league has no row: the rule is assumed. */
  mgmt?: LeagueMgmtRow | null;
  /** The league's activity grade, everything on record (null: too little to grade, or not read): at D or F no offer
   *  has the user pay dues ahead (leagueDues.ts). */
  leagueGrade?: string | null;
  /** Every roster's Roster Crunch with its weight for the week (lib/helpers/generator/rosterCuts.ts leagueCrunch). */
  crunch?: BoardBaseInput["crunch"] | null;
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
  /** The league's dues as the generator counts them (null: no rule on dues for traded picks, or none read). */
  dues: ReturnType<typeof leagueDues>;
  /** The league's last fantasy week (holds.ts leagueLastWeek): a "this season" hold and a decline's end with it. */
  lastWeek: number;
}

export function useBoardBase({ allPicks, fcTrendData, attempts, discardedTrades, playerStances, ownerHolds, ownerFacts, ignoredOwnerIds, mgmt, leagueGrade, crunch }: BoardBaseArgs): BoardBase {
  const players = usePlayers();
  const { selectedLeague, rosters } = useLeague();
  const { myRoster } = useMyRoster();
  const engine = useValueEngine(allPicks, fcTrendData);
  const leagueId = selectedLeague?.league_id ? String(selectedLeague.league_id) : "";
  const myRosterId = myRoster ? Number(myRoster.roster_id) : null;
  const [now] = useState(() => Date.now());
  const dues = useMemo(() => (mgmt === undefined ? null : leagueDues(mgmt, undefined, leagueGrade ?? null)), [mgmt, leagueGrade]);
  // The league's rookie draft, read for the user (draft night, stage 29): the slot premium on this class's picks.
  const night = useLeagueDraftNight(leagueId);

  const lastWeek = leagueLastWeek(selectedLeague);
  const leagueHolds = ownerHolds?.[leagueId] ?? null;
  const memory = useMemo(
    () => offerMemory({ leagueId, attempts, discards: discardedTrades[leagueId] ?? NO_BLOCKS, k: engine?.k ?? 1.45, lastWeek, ownerHolds: leagueHolds, now }),
    [leagueId, attempts, discardedTrades, engine?.k, lastWeek, leagueHolds, now]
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
      // What he asked for and what he put up (site revamp R8): a set lift on the chance of an offer that meets either.
      wants: (rosterId) => ownerFacts(rosterId).wants ?? null,
      young: (id) => (players[id]?.years_exp ?? 99) <= YOUNG_YEARS,
      openSpots: (rosterId) => open.get(rosterId) ?? null,
      // The offseason's cuts too, more of them as the deadline nears (the user's 12/03 ask).
      crunch: crunch ?? undefined,
      shift: stanceShift(playerStances, mine, now),
      // A player the user holds (not trading him for now) or wants isn't offered from the user's roster; one on
      // Avoid or the "lower than market" list isn't asked for from any roster.
      keep: keptPlayers(playerStances, now),
      noAsk: lowPlayers(playerStances, now),
      // The day prices are read on: the coming price moves count on the user's side of every read (price timing).
      at: now,
      // League dues paid ahead for picks more than a year out (the user's rule of 2026-12-02).
      dues,
      // What a pick of the class being drafted is worth to the user next to its price (0 with no draft read).
      slot: night && night.reads.size > 0 ? (asset) => (asset.kind === "pick" ? pickShare(night, asset) : 0) : undefined,
      skip: memory.skip, avoid: memory.avoid, avoidGive: memory.avoidGive, priced: memory.priced, tweak: memory.tweak,
      // A rookie-only taxi squad is filled with the user's picks: none goes for a pick from a later draft.
      taxiRookies: rookieOnlyTaxi(selectedLeague),
    };
  }, [engine, selectedLeague, myRosterId, myRoster, rosters, players, allPicks, ownerFacts, playerStances, now, memory, dues, night, crunch]);

  return { engine, input, memory, partners, ignored, leagueId, myRosterId, now, dues, lastWeek };
}
