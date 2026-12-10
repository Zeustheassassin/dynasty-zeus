"use client";
import { memo, useCallback, useMemo } from "react";
import { usePlayers } from "../../lib/PlayersContext";
import { useLeague } from "../../lib/LeagueContext";
import { useValues } from "../../lib/ValuesContext";
import { CURRENT_YEAR, getLeaguePositionalBaseline, getRosterPositionalStrength } from "../../lib/helpers";
import { pickDispositionKey } from "../../lib/helpers/dispositions";
import { activeStance, THEIR_STANCES, type PlayerStances, type Stance } from "../../lib/helpers/generator/stances";
import { StancePicker } from "../shared/StancePicker";
import { OwnerHoldPicker } from "../shared/OwnerHoldPicker";
import { activeOwnerHold, type OwnerHold, type OwnerHoldEntry } from "../../lib/helpers/generator/holds";
import { ContractChips } from "../contracts/ContractSituation";
import { PlayerName } from "../../lib/PlayerCardContext";
import { FIELD, LABEL } from "../scouting/shared/look";
import {
  PicksCard, RoleGroups, RoomCard, RoomFacts, RosterEmpty, RosterRow,
  ROSTER_GRID, ROSTER_ROLE_ORDER, rosterRole, type RosterRole,
} from "../roster/RosterCards";
import type { SleeperUser, SleeperTradedPick, SleeperPlayer } from "../../lib/types";

const POSITIONS = ["QB", "RB", "WR", "TE"] as const;
type Position = typeof POSITIONS[number];

interface OppRostersTabProps {
  user: SleeperUser | null;
  allPicks: SleeperTradedPick[];
  oppRosterOwnerId: string;
  setOppRosterOwnerId: (id: string) => void;
  /** The user's stance on players, every league (lib/helpers/generator/stances.ts). Left out on a read-only view. */
  playerStances?: PlayerStances;
  onSetPlayerStance?: (playerId: string, stance: Stance | null) => void;
  /** Inside the League page (site revamp R5): the owner is chosen there, so the picker here is left out. */
  embedded?: boolean;
  /** This league's owner holds ("<roster>:<player>" → hold; holds.ts) and the setter. Absent: no hold picker. */
  ownerHolds?: Readonly<Record<string, OwnerHoldEntry>>;
  onSetOwnerHold?: (rosterId: number, playerId: string, hold: OwnerHold | null) => void;
  /** The page's clock (days left on a hold). */
  now?: number;
}

function OppRostersTab({
  user,
  allPicks,
  oppRosterOwnerId,
  setOppRosterOwnerId,
  playerStances,
  onSetPlayerStance,
  embedded = false,
  ownerHolds,
  onSetOwnerHold,
  now = 0,
}: OppRostersTabProps) {
  const players = usePlayers();
  const { selectedLeague, rosters, users } = useLeague();
  // This league's values, the number the user's own roster shows for the same player (RostersTab's adjVal); until
  // 2026-12-07 this roster read the market's value off the player map, so a tight end in a TE-premium league read
  // one number here and another on the user's side, and the room ranks were worked out on the market's values.
  const { leagueAdjustedFcValues } = useValues();
  const adjVal = useCallback(
    (p: { player_id: string; value?: number | null }) => leagueAdjustedFcValues[p.player_id] ?? p.value ?? 0,
    [leagueAdjustedFcValues]
  );

  const oppRoster = useMemo(
    () => rosters.find((r) => r.owner_id === oppRosterOwnerId),
    [rosters, oppRosterOwnerId]
  );

  const oppGrouped = useMemo(() => {
    const g: Record<Position, Array<SleeperPlayer & { role: RosterRole }>> = { QB: [], RB: [], WR: [], TE: [] };
    if (!oppRoster || !players) return g;
    (oppRoster.players || []).forEach((id: string) => {
      const p = players[id];
      if (!p) return;
      const pos = p.position as Position;
      if (!g[pos]) return;
      g[pos].push({ ...p, role: rosterRole(oppRoster, id) });
    });
    (Object.keys(g) as Position[]).forEach((pos) => {
      g[pos].sort((a, b) => {
        const rd = ROSTER_ROLE_ORDER[a.role] - ROSTER_ROLE_ORDER[b.role];
        return rd !== 0 ? rd : adjVal(b) - adjVal(a);
      });
    });
    return g;
  }, [oppRoster, players, adjVal]);

  // Each room's rank from the same baseline the user's roster reads (the Direction profile's positionRanks:
  // getLeaguePositionalBaseline on the league's values), so the two rosters' ranks are ranks in one list.
  const positionRankByPos = useMemo(() => {
    const map: Partial<Record<Position, number>> = {};
    if (!oppRoster || !rosters.length || !players) return map;
    const baseline = getLeaguePositionalBaseline({
      rosters, players, positions: [...POSITIONS],
      dynastyValueForPlayer: (id: string) => leagueAdjustedFcValues[id] ?? players[id]?.value ?? 0,
    });
    for (const r of getRosterPositionalStrength(Number(oppRoster.roster_id), baseline)) map[r.pos as Position] = r.rank;
    return map;
  }, [oppRoster, rosters, players, leagueAdjustedFcValues]);

  // The picks card's lines, a band per season: this season's picks by their slot, later ones by their round.
  const oppPicksByYear = useMemo(() => {
    if (!oppRoster) return [];
    const owned = allPicks.filter((p) => p.owner_id === oppRoster.roster_id);
    const years = Array.from(new Set(owned.map((p) => String(p.season)))).sort();
    return years
      .map((year) => ({
        year,
        picks: owned
          .filter((p) => p.season === year)
          .sort((a, b) => {
            if (a.round !== b.round) return a.round - b.round;
            return (a.pick_no || 0) - (b.pick_no || 0);
          })
          .map((pick) => ({
            key: pickDispositionKey(pick),
            label: ((pick.season === CURRENT_YEAR || pick.kicker) && pick.slot) || `${pick.round}${["th", "st", "nd", "rd"][pick.round] || "th"}`,
            from: pick.roster_id !== oppRoster.roster_id ? users[pick.roster_id] || null : null,
            kicker: pick.kicker?.name ?? null,
          })),
      }))
      .filter((g) => g.picks.length > 0);
  }, [oppRoster, allPicks, users]);

  if (!selectedLeague || !rosters.length) return (
    <p className="text-[13px] text-ink-3">Select a league from Rosters &amp; Rules first to view opponent rosters.</p>
  );

  const totalPicks = oppPicksByYear.reduce((s, g) => s + g.picks.length, 0);

  return (
    <div>
      {!embedded && (
        <div className="mb-3 flex flex-wrap items-center gap-2.5">
          <label htmlFor="opp-roster-owner" className={LABEL}>{selectedLeague.name}</label>
          <select
            id="opp-roster-owner"
            value={oppRosterOwnerId}
            onChange={(e) => setOppRosterOwnerId(e.target.value)}
            className={FIELD}
          >
            <option value="">Select an owner</option>
            {rosters
              .filter((r) => r.owner_id && r.owner_id !== user?.user_id)
              .map((r) => (
                <option key={r.roster_id} value={r.owner_id}>
                  {users[r.owner_id] || r.owner_id}
                </option>
              ))}
          </select>
        </div>
      )}

      {oppRosterOwnerId && !oppRoster && (
        <p className="text-[13px] text-ink-3">Roster not found.</p>
      )}

      {oppRoster && (
        <div className={ROSTER_GRID}>
          {POSITIONS.map((pos) => {
            const list = oppGrouped[pos];
            const totalValue = list.reduce((s, p) => s + adjVal(p), 0);
            const ages = list.map((p) => Number(p.age)).filter((a) => Number.isFinite(a) && a > 0);
            const avgAge = ages.length ? ages.reduce((s, a) => s + a, 0) / ages.length : null;
            return (
              <RoomCard
                key={pos}
                label={`${pos} room`}
                title={pos}
                rank={positionRankByPos[pos] ?? 0}
                teamCount={rosters.length}
                facts={<RoomFacts totalValue={totalValue} avgAge={avgAge} />}
              >
                {list.length === 0 ? (
                  <RosterEmpty>No players</RosterEmpty>
                ) : (
                  <RoleGroups players={list}>
                    {(p) => (
                      <RosterRow
                        key={p.player_id}
                        name={<PlayerName id={p.player_id} name={p.full_name} />}
                        value={adjVal(p)}
                        chips={<ContractChips sleeperId={p.player_id} compact />}
                        controls={(onSetPlayerStance || onSetOwnerHold) && (
                          <>
                            {onSetPlayerStance && (
                              <StancePicker
                                entry={activeStance(playerStances, p.player_id)}
                                options={THEIR_STANCES}
                                onChange={(stance) => onSetPlayerStance(p.player_id, stance)}
                                playerName={p.full_name}
                              />
                            )}
                            {onSetOwnerHold && (
                              <OwnerHoldPicker
                                entry={activeOwnerHold(ownerHolds, Number(oppRoster.roster_id), p.player_id, now)}
                                onChange={(hold) => onSetOwnerHold(Number(oppRoster.roster_id), p.player_id, hold)}
                                playerName={p.full_name}
                                ownerName={users[oppRoster.owner_id] ?? undefined}
                                now={now}
                              />
                            )}
                          </>
                        )}
                      />
                    )}
                  </RoleGroups>
                )}
              </RoomCard>
            );
          })}
          <PicksCard count={totalPicks} years={oppPicksByYear} />
        </div>
      )}
    </div>
  );
}

export default memo(OppRostersTab);
