"use client";
import { useMemo, useCallback, memo } from "react";
import {
  getLineupSettings,
  getNonStandardRules,
  formatRule,
  groupRules,
  roundScoringValue,
  ordinal,
  CURRENT_YEAR,
} from "../../lib/helpers";
import { usePlayers } from "../../lib/PlayersContext";
import { useLeague } from "../../lib/LeagueContext";
import { useValues } from "../../lib/ValuesContext";
import { useMyRoster } from "../../lib/RosterContext";
import { pickDispositionKey } from "../../lib/helpers/dispositions";
import { buttonClass } from "../ui/Button";
import { CARD, LABEL } from "../scouting/shared/look";
import {
  DangerChip, PicksCard, RoleGroups, RoomCard, RoomFacts, RosterEmpty, RosterRow,
  ROSTER_GRID, ROSTER_ROLE_ORDER, rosterRole, type RosterRole,
} from "../roster/RosterCards";
import { activeStance, MY_STANCES, type PlayerStances, type Stance } from "../../lib/helpers/generator/stances";
import { StancePicker } from "../shared/StancePicker";
import { ContractChips } from "../contracts/ContractSituation";
import { PlayerName } from "../../lib/PlayerCardContext";
import { ShareLinkButton } from "../shared/ShareLinkButton";
import { DirectionBadge } from "../shared/DirectionCard";
import { directionShort } from "../../lib/helpers/direction/teamDirection";
import type { SleeperLeague, SleeperUser, SleeperTradedPick, SleeperPlayer } from "../../lib/types";

const POSITIONS = ["QB", "RB", "WR", "TE"] as const;
type Position = typeof POSITIONS[number];

interface RostersTabProps {
  leagues: SleeperLeague[];
  user: SleeperUser | null;
  picks: SleeperTradedPick[];
  leagueSearch: string;
  setLeagueSearch: (s: string) => void;
  freeAgents: SleeperPlayer[];
  setSelectedLeague: (league: SleeperLeague | null) => void;
  loadRoster: (league: SleeperLeague) => void;
  /** The user's stance on players, every league (lib/helpers/generator/stances.ts). Left out on a read-only view. */
  playerStances?: PlayerStances;
  onSetPlayerStance?: (playerId: string, stance: Stance | null) => void;
  /** Players on this league's Roster Crunch list: they have to be cut or traded before next season. */
  dangerIds?: readonly string[];
  /** Inside the League page (site revamp R5): the league is chosen in the sidebar and the page has its own header,
   *  Direction, share link, scoring rules and free agents, so only the roster and picks show here. */
  embedded?: boolean;
}

/** The league's scoring rules that differ from the standard (the League page's Scoring rules row). */
export function ScoringRules({ scoring }: { scoring: Record<string, number> | null | undefined }) {
  const sections = Object.entries(groupRules(getNonStandardRules(scoring ?? {}))).filter(([, items]) => items.length > 0);
  if (sections.length === 0) return <p className="text-[13px] text-ink-3">Standard scoring: nothing differs.</p>;
  return (
    <div className="space-y-3">
      {sections.map(([section, items]) => (
        <div key={section}>
          <div className="mb-1 text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">{section}</div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {items.map((rule) => {
              const rounded = roundScoringValue(rule.value);
              return (
                <div key={rule.key} className="flex items-center justify-between gap-2 py-0.5 text-[13px]">
                  <span className="truncate text-ink-2">{formatRule(rule.key)}</span>
                  <span className="whitespace-nowrap font-medium tabular-nums text-ink">{rounded > 0 ? `+${rounded}` : rounded}</span>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/** The league's free agents in the market's order for its scoring (the League page's Free agents row). */
export function FreeAgentList({ freeAgents, values, limit = 40 }: { freeAgents: readonly SleeperPlayer[]; values: Record<string, number>; limit?: number }) {
  const sorted = [...freeAgents].sort((a, b) => (values[b.player_id] ?? 0) - (values[a.player_id] ?? 0)).slice(0, limit);
  if (sorted.length === 0) return <p className="text-[13px] text-ink-3">None with a market value.</p>;
  return (
    <div className="grid gap-x-6 sm:grid-cols-2 xl:grid-cols-3">
      {sorted.map((p) => (
        <div key={p.player_id} className="flex min-h-9 items-center justify-between gap-2 border-t border-line text-[13px]">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="w-7 shrink-0 text-[12px] text-ink-3">{p.position}</span>
            <PlayerName id={p.player_id} name={p.full_name} className="text-ink" />
            <ContractChips sleeperId={p.player_id} compact />
          </span>
          <span className="whitespace-nowrap tabular-nums text-ink-2">{(values[p.player_id] ?? p.value ?? 0).toLocaleString()}</span>
        </div>
      ))}
    </div>
  );
}

function RostersTab({
  leagues,
  user,
  picks,
  leagueSearch,
  setLeagueSearch,
  freeAgents,
  setSelectedLeague,
  loadRoster,
  playerStances,
  onSetPlayerStance,
  dangerIds,
  embedded = false,
}: RostersTabProps) {
  const players = usePlayers();
  const { selectedLeague, rosters, users } = useLeague();
  const { myRoster: roster } = useMyRoster();
  const { selectedLeagueDirection, selectedLeagueDirectionAdjusted, leagueAdjustedFcValues } = useValues();
  const dir = selectedLeagueDirectionAdjusted ?? selectedLeagueDirection ?? null;

  // League-adjusted value where available (matches what actually drives sort/rank
  // everywhere else in this component, e.g. the Free Agents order below) — falling
  // back to the player's raw global value so unadjusted players don't show as 0.
  // useCallback (not a plain closure) so its identity only changes with
  // leagueAdjustedFcValues, keeping the useMemo below's deps array accurate.
  const adjVal = useCallback(
    (p: { player_id: string; value?: number | null }) => leagueAdjustedFcValues[p.player_id] ?? p.value ?? 0,
    [leagueAdjustedFcValues]
  );

  const grouped = useMemo(() => {
    const g: Record<Position, Array<SleeperPlayer & { role: RosterRole }>> = { QB: [], RB: [], WR: [], TE: [] };
    if (!roster || !players) return g;
    roster.players?.forEach((id: string) => {
      const p = players[id];
      if (!p) return;
      const pos = p.position as Position;
      if (!g[pos]) return;
      g[pos].push({ ...p, role: rosterRole(roster, id) });
    });
    (Object.keys(g) as Position[]).forEach((pos) => {
      g[pos].sort((a, b) => {
        const roleDiff = ROSTER_ROLE_ORDER[a.role] - ROSTER_ROLE_ORDER[b.role];
        if (roleDiff !== 0) return roleDiff;
        return adjVal(b) - adjVal(a);
      });
    });
    return g;
  }, [roster, players, adjVal]);

  const positionRankByPos = useMemo(() => {
    const map: Partial<Record<Position, number>> = {};
    dir?.positionRanks?.forEach((r) => { map[r.pos as Position] = r.rank; });
    return map;
  }, [dir]);

  // The picks card's lines, a band per season: this season's picks by their slot, later ones by their round.
  const myRosterId = roster?.roster_id != null ? Number(roster.roster_id) : null;
  const picksByYear = useMemo(() => {
    const years = Array.from(new Set(picks.map((p) => String(p.season)))).sort();
    return years
      .map((year) => ({
        year,
        picks: picks
          .filter((p) => p.season === year)
          .sort((a, b) => {
            if (a.round !== b.round) return a.round - b.round;
            return (a.pick_no || 0) - (b.pick_no || 0);
          })
          .map((pick) => ({
            key: pickDispositionKey(pick),
            label: ((pick.season === CURRENT_YEAR || pick.kicker) && pick.slot) || `${pick.round}${["th", "st", "nd", "rd"][pick.round] || "th"}`,
            from: Number(pick.roster_id) === myRosterId ? null : users[pick.roster_id] || users[pick.owner_id] || "Unknown",
            kicker: pick.kicker?.name ?? null,
          })),
      }))
      .filter((g) => g.picks.length > 0);
  }, [picks, myRosterId, users]);

  const teamCount = rosters.length || dir?.n || undefined;
  const hasRules = Object.values(groupRules(getNonStandardRules(selectedLeague?.scoring_settings ?? {}))).some((items) => items.length > 0);

  return (
    <>
      {!embedded && user && leagues.length > 0 && !selectedLeague && (
        <div className="max-w-4xl mx-auto">
          <h2 className="text-xl font-semibold mb-4 text-slate-300">Your Leagues</h2>
          <input
            className="w-full mb-6 px-4 py-3 rounded-xl bg-slate-900 border border-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 placeholder:text-slate-500"
            placeholder="Search leagues..."
            value={leagueSearch}
            onChange={(e) => setLeagueSearch(e.target.value)}
          />
          {leagues
            .filter((l) => l.name.toLowerCase().includes(leagueSearch.toLowerCase()))
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((l) => (
              <div
                key={l.league_id}
                onClick={() => loadRoster(l)}
                className="group bg-slate-900 border border-slate-800 p-4 rounded-xl mb-3 cursor-pointer hover:bg-slate-800 transition flex justify-between items-center"
              >
                <p className="font-medium">{l.name}</p>
                <span className="text-slate-500 group-hover:text-blue-400 transition">→</span>
              </div>
            ))}
        </div>
      )}
      {selectedLeague && roster && (
        <>
          {!embedded && (
            <>
              <button type="button" onClick={() => setSelectedLeague(null)} className={`mb-2 ${buttonClass("ghost", "sm")} px-0`}>← Back</button>
              <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-display text-[26px] font-bold uppercase leading-none tracking-[.02em] text-ink">{selectedLeague.name}</h2>
                  <div className="mt-2 text-[13px] text-ink-3">{roster.settings?.team_name || "Your Team"} · {getLineupSettings(selectedLeague)}</div>
                </div>
                {/* Public read-only page (no tags, no free agents) a friend can open without logging in. */}
                <ShareLinkButton
                  path={`/roster/${selectedLeague.league_id}/${roster.roster_id}`}
                  title={`${selectedLeague.name} roster`}
                  label="Share roster"
                />
              </div>
              {dir && (
                <div className={`${CARD} mb-3`}>
                  <div className="flex items-start justify-between gap-3 px-4 py-3.5">
                    <div className="min-w-0">
                      <div className={LABEL}>Roster direction</div>
                      <div className="mt-1 text-[13px] text-ink-2">{dir.direction?.headline ?? dir.summary}</div>
                    </div>
                    {dir.direction ? (
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <DirectionBadge direction={dir.direction} />
                        <span className="whitespace-nowrap text-[12px] text-ink-3">{directionShort(dir.direction)}</span>
                      </div>
                    ) : (
                      <span className="whitespace-nowrap text-[13px] font-semibold text-ink">{dir.bucket}</span>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-x-3 gap-y-3 border-t border-line px-4 py-3.5 sm:grid-cols-6 lg:grid-cols-8">
                    {[
                      ...(dir.direction
                        ? dir.direction.years.map((y) => ({ label: `${y.season} lineup`, value: ordinal(y.rank) }))
                        : [{ label: "Dynasty", value: ordinal(dir.dynRank) }, { label: "Redraft", value: ordinal(dir.redRank) }]),
                      { label: "Market value", value: ordinal(dir.dynRank) },
                      { label: "Standings", value: ordinal(dir.standRank) },
                      { label: "Max PF", value: ordinal(dir.maxPfRank) },
                      { label: "Core Age", value: dir.coreAge || "-" },
                      { label: "1sts", value: dir.firstRounders },
                    ].map((tile) => (
                      <div key={tile.label} className="min-w-0">
                        <div className={`truncate ${LABEL}`}>{tile.label}</div>
                        <div className="mt-1 font-display text-[20px] font-semibold leading-none tabular-nums text-ink">{tile.value}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {hasRules && (
                <div className={`${CARD} mb-3 px-4 py-3.5`}>
                  <div className="mb-3 text-[16px] font-semibold text-ink">Scoring rules</div>
                  <ScoringRules scoring={selectedLeague.scoring_settings} />
                </div>
              )}
            </>
          )}
          <div className={ROSTER_GRID}>
            {POSITIONS.map((pos) => {
              const list = grouped[pos];
              const totalValue = list.reduce((s, p) => s + adjVal(p), 0);
              const ages = list.map((p) => Number(p.age)).filter((a) => Number.isFinite(a) && a > 0);
              const avgAge = ages.length ? ages.reduce((s, a) => s + a, 0) / ages.length : null;
              return (
                <RoomCard
                  key={pos}
                  label={`${pos} room`}
                  title={pos}
                  rank={positionRankByPos[pos] ?? 0}
                  teamCount={teamCount}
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
                          chips={<>
                            <ContractChips sleeperId={p.player_id} compact />
                            {dangerIds?.includes(p.player_id) && <DangerChip />}
                          </>}
                          controls={onSetPlayerStance && (
                            <StancePicker
                              entry={activeStance(playerStances, p.player_id)}
                              options={MY_STANCES}
                              onChange={(stance) => onSetPlayerStance(p.player_id, stance)}
                              playerName={p.full_name}
                            />
                          )}
                        />
                      )}
                    </RoleGroups>
                  )}
                </RoomCard>
              );
            })}
            <PicksCard count={picks.length} years={picksByYear} />
          </div>
          {!embedded && (
            <div className={`${CARD} mt-3 px-4 py-3.5`}>
              <div className="mb-2 flex items-baseline gap-3">
                <span className="text-[16px] font-semibold text-ink">Free agents</span>
                <span className="text-[13px] text-ink-3">{freeAgents.length}</span>
              </div>
              <FreeAgentList freeAgents={freeAgents} values={leagueAdjustedFcValues} limit={freeAgents.length} />
            </div>
          )}
        </>
      )}
    </>
  );
}

export default memo(RostersTab);
