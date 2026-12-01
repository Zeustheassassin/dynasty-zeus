"use client";
// ============================================================
// UserScoutHub — read-only "User Scout" view
// ============================================================
// Type any Sleeper username and inspect that user's leagues exactly
// like the League Hub (multi-league direction/ranks table + per-league
// Power Rankings, Standings, Rosters & Rules, Opponent Rosters, Season
// Simulator) — WITHOUT connecting them or touching the logged-in
// account. All data is read-only (see hooks/useSpyState.ts).
// ============================================================
import { useMemo, useState } from "react";
import { AppProviders } from "../app/providers/AppProviders";
import { useSpyState } from "../hooks/useSpyState";
import { useDirectionOutlook } from "../hooks/useLeagueDirections";
import { appLeagueDirections, oddsFromSimulation } from "../lib/helpers/direction/appDirections";
import { DIRECTION_ORDER, directionShort } from "../lib/helpers/direction/teamDirection";
import { getCurrentNflWeek } from "../lib/helpers/season";
import { DirectionBadge } from "./shared/DirectionCard";
import { useLeagueTabState } from "./LeagueHub/hooks/useLeagueTabState";
import {
  getRosterDirectionProfile,
} from "../lib/helpers";
import PowerRankingsTab from "./LeagueHub/PowerRankingsTab";
import OppRostersTab from "./LeagueHub/OppRostersTab";
import RostersTab from "./LeagueHub/RostersTab";
import StandingsTab from "./league/StandingsTab";
import SimulatorTab from "./LeagueHub/SimulatorTab";
import type {
  SleeperPlayer, SleeperNFLState, AugmentedPick,
  LeagueHubTab, ProjectionRow, RookieBoardPlayer,
} from "../lib/types";
import type { PlayerUsage } from "../hooks/usePlayerStats";
import type { SimModel } from "../lib/projections/simModel";
import type { LeagueAssetDispositions, LeagueExpiringBlocks } from "../lib/types";

// This view is explicitly read-only (see header comment) — spied rosters never touch the
// logged-in account's real dispositions, so RostersTab/OppRostersTab get a stable empty
// map and a no-op setter rather than the app's real leaguePlayerTags/handleSetAssetDisposition.
const SPY_NO_TAGS: LeagueAssetDispositions = {};
const SPY_NOOP_SET_DISPOSITION = () => {};
// Same read-only contract for the newer "No Interest" block — a spied user's Finder
// suggestions aren't a thing this view shows, but OppRostersTab always renders the picker.
const SPY_NO_BLOCKS: LeagueExpiringBlocks = {};
const SPY_NOOP_SET_NO_INTEREST = () => {};

interface UserScoutHubProps {
  players: Record<string, SleeperPlayer>;
  nflState: SleeperNFLState | null;
  projectionData: ProjectionRow[];
  projectionWeek: number;
  playerStats: Record<string, PlayerUsage> | null;
  rookies: RookieBoardPlayer[];
  /** The projection model when the lineup tools use it (stage 13): each league's sim scores it with its own scoring. */
  simModel?: SimModel | null;
}

const SPY_TABS: Array<{ id: LeagueHubTab; label: string }> = [
  { id: "ROSTERS", label: "Rosters & Rules" },
  { id: "OPP_ROSTERS", label: "Opponent Rosters" },
  { id: "POWER_RANKINGS", label: "Power Rankings" },
  { id: "STANDINGS", label: "Standings" },
  { id: "SIMULATOR", label: "Season Simulator" },
];

const GRID =
  "grid grid-cols-[minmax(180px,1.4fr)_minmax(170px,1.1fr)_48px_48px_48px_56px_56px_64px] gap-2 items-center px-1";

export default function UserScoutHub({
  players, nflState, projectionData, projectionWeek, playerStats, rookies, simModel = null,
}: UserScoutHubProps) {
  const spy = useSpyState({ players, nflState, projectionData, projectionWeek, playerStats, rookies, simModel });
  const tabState = useLeagueTabState();
  const [leagueHubTab, setLeagueHubTab] = useState<LeagueHubTab>("ROSTERS");
  const [input, setInput] = useState("");

  const {
    targetUser, targetLeagues, lookup, lookupLoading, lookupError, reset,
    pickFcValues, redraftValues,
    leagueOverviewData, loadingLeagueOverview, leagueOverviewLoaded,
    spyPlayoffByLeague, spyOddsByLeague, simProgress, simRunning, runAllSpySims,
    selectedSpyLeague, selectSpyLeague, clearSelectedLeague, loadingLeague, spyLeagueBundle,
  } = spy;

  // The rebuilt Direction (Finder rework stage 20): a league simulated here reads its odds; one that hasn't been
  // is read from lineup strength alone. No lane calls in a read-only view.
  const week = getCurrentNflWeek(nflState);
  const season = Number(nflState?.season) || new Date().getUTCFullYear();
  const directionClock = useMemo(() => ({ week, season }), [week, season]);
  const { outlook, ready: directionReady } = useDirectionOutlook(week);
  const spyDirections = useMemo(() => {
    if (!spyLeagueBundle || !directionReady) return null;
    return appLeagueDirections({
      league: spyLeagueBundle.league, rosters: spyLeagueBundle.rosters, picks: spyLeagueBundle.allPicks, players, outlook, week, season,
      sim: oddsFromSimulation(spyLeagueBundle.selectedLeagueSimulation),
      dynastyValue: (id: string) => spyLeagueBundle.leagueAdjustedFcValues[id] ?? players[id]?.value ?? 0,
      redraftValues: spyLeagueBundle.leagueAdjustedRedraftValues, pickValues: pickFcValues,
    });
  }, [spyLeagueBundle, directionReady, outlook, week, season, players, pickFcValues]);
  const spyDirectionAdjusted = useMemo(() => {
    const base = spyLeagueBundle?.selectedLeagueDirectionAdjusted ?? null;
    const rosterId = spyLeagueBundle?.myRoster?.roster_id;
    const mine = rosterId != null ? spyDirections?.teams.get(Number(rosterId)) : undefined;
    return base && mine ? { ...base, direction: mine } : base;
  }, [spyLeagueBundle, spyDirections]);

  const overviewRows = useMemo(() => {
    if (!targetUser) return [];
    return targetLeagues
      .map((league) => {
        const entry = leagueOverviewData[league.league_id];
        if (!entry) return null;
        const lr = entry.rosters;
        const ownedPicks: AugmentedPick[] = entry.picks || [];
        const myRosterId = lr.find((r) => r.owner_id === targetUser.user_id)?.roster_id;
        if (myRosterId == null) return null;
        const profile = getRosterDirectionProfile({
          rosterId: myRosterId,
          rosters: lr,
          ownedPicks,
          players,
          pickValues: pickFcValues,
          redraftValues,
          dynastyValueForPlayer: (id: string) => players[id]?.value ?? 0,
        });
        if (!profile) return null;
        const playoffOdds = spyPlayoffByLeague[league.league_id];
        const hasSim = playoffOdds != null;
        const saved = spyOddsByLeague[league.league_id];
        const direction = directionReady ? appLeagueDirections({
          league, rosters: lr, picks: ownedPicks, players, outlook, week, season,
          sim: saved ? { odds: new Map(Object.entries(saved).map(([rid, o]) => [Number(rid), o])) } : null,
          dynastyValue: (id: string) => players[id]?.value ?? 0, redraftValues, pickValues: pickFcValues,
        })?.teams.get(Number(myRosterId)) ?? null : null;
        return {
          league,
          ...profile,
          direction,
          playoffOdds: playoffOdds ?? 0,
          hasSim,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => {
        const d = (a.direction ? DIRECTION_ORDER[a.direction.label] : 999) - (b.direction ? DIRECTION_ORDER[b.direction.label] : 999);
        if (d !== 0) return d;
        if (b.playoffOdds !== a.playoffOdds) return b.playoffOdds - a.playoffOdds;
        if (a.dynRank !== b.dynRank) return a.dynRank - b.dynRank;
        return a.league.name.localeCompare(b.league.name);
      });
  }, [targetUser, targetLeagues, leagueOverviewData, players, pickFcValues, redraftValues, spyPlayoffByLeague, spyOddsByLeague, directionReady, outlook, week, season]);

  const submit = () => { if (input.trim() && !lookupLoading) lookup(input); };

  // ── Username search bar (always visible) ──────────────────────────────────
  const searchBar = (
    <div className="flex gap-2 items-center flex-wrap">
      <input
        className="p-2 rounded bg-slate-800 border border-slate-700 text-sm flex-1 min-w-[200px]"
        placeholder="Enter any Sleeper username to scout"
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
      />
      <button
        onClick={submit}
        disabled={lookupLoading || !input.trim()}
        className="bg-blue-600 hover:bg-blue-500 px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
      >
        {lookupLoading ? "Looking up…" : "Scout User"}
      </button>
      {targetUser && (
        <button
          onClick={() => { reset(); setInput(""); }}
          className="px-3 py-2 rounded text-sm bg-slate-700 hover:bg-slate-600"
        >
          Clear
        </button>
      )}
    </div>
  );

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-5">
      <div>
        <h2 className="text-lg font-bold mb-1">User Scout</h2>
        <p className="text-xs text-slate-500 mb-3">
          Read-only. Looking someone up never changes your own Sleeper connection or data.
        </p>
        {searchBar}
        {lookupError && <div className="mt-2 text-sm text-red-400">{lookupError}</div>}
      </div>

      {!targetUser && !lookupLoading && (
        <div className="text-sm text-slate-500 border border-dashed border-slate-800 rounded-xl p-8 text-center">
          Enter a Sleeper username above to inspect their dynasty leagues, rosters, power rankings, and playoff odds.
        </div>
      )}

      {targetUser && (
        <>
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="text-sm text-slate-300">
              Scouting <span className="font-semibold text-white">{targetUser.display_name}</span>
              <span className="text-slate-500"> · {targetLeagues.length} dynasty league{targetLeagues.length === 1 ? "" : "s"}</span>
            </div>
            {selectedSpyLeague && (
              <button
                onClick={clearSelectedLeague}
                className="text-xs text-blue-400 hover:text-blue-300"
              >
                ← All leagues
              </button>
            )}
          </div>

          {/* ── Drill-down: one league rendered through the real LeagueHub tabs ── */}
          {selectedSpyLeague ? (
            loadingLeague || !spyLeagueBundle ? (
              <p className="text-sm text-blue-400">Loading {selectedSpyLeague.name}…</p>
            ) : (
              <AppProviders
                supabaseUser={null}
                players={players}
                selectedLeague={spyLeagueBundle.league}
                rosters={spyLeagueBundle.rosters}
                users={spyLeagueBundle.users}
                leagueAdjustedFcValues={spyLeagueBundle.leagueAdjustedFcValues}
                leagueAdjustedRedraftValues={spyLeagueBundle.leagueAdjustedRedraftValues}
                pickFcValues={pickFcValues}
                selectedLeagueDirection={spyLeagueBundle.selectedLeagueDirection}
                selectedLeagueDirectionAdjusted={spyDirectionAdjusted}
                selectedLeagueDirections={spyDirections}
                directionClock={directionClock}
                selectedLeagueSimulation={spyLeagueBundle.selectedLeagueSimulation}
                selectedLeagueDynamicPickValues={{}}
                myRoster={spyLeagueBundle.myRoster}
              >
                <div className="space-y-4">
                  <div className="text-sm font-semibold text-slate-200">{spyLeagueBundle.league.name}</div>
                  {/* Sub-tab nav */}
                  <div className="flex flex-wrap gap-1.5">
                    {SPY_TABS.map((t) => (
                      <button
                        key={t.id}
                        onClick={() => setLeagueHubTab(t.id)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-full border transition ${
                          leagueHubTab === t.id
                            ? "border-blue-500 text-blue-400 bg-blue-900/30"
                            : "border-slate-700 text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  {leagueHubTab === "ROSTERS" && (
                    <RostersTab
                      leagues={targetLeagues}
                      user={targetUser}
                      picks={spyLeagueBundle.picks}
                      leagueSearch={tabState.leagueSearch}
                      setLeagueSearch={tabState.setLeagueSearch}
                      freeAgents={spyLeagueBundle.freeAgents}
                      setSelectedLeague={(lg) => { if (lg) selectSpyLeague(lg); else clearSelectedLeague(); }}
                      loadRoster={(lg) => selectSpyLeague(lg)}
                      leaguePlayerTags={SPY_NO_TAGS}
                      onSetAssetDisposition={SPY_NOOP_SET_DISPOSITION}
                    />
                  )}
                  {leagueHubTab === "OPP_ROSTERS" && (
                    <OppRostersTab
                      user={targetUser}
                      allPicks={spyLeagueBundle.allPicks}
                      oppRosterOwnerId={tabState.oppRosterOwnerId}
                      setOppRosterOwnerId={tabState.setOppRosterOwnerId}
                      leaguePlayerTags={SPY_NO_TAGS}
                      onSetAssetDisposition={SPY_NOOP_SET_DISPOSITION}
                      noInterestPlayers={SPY_NO_BLOCKS}
                      onSetNoInterest={SPY_NOOP_SET_NO_INTEREST}
                    />
                  )}
                  {leagueHubTab === "POWER_RANKINGS" && (
                    <PowerRankingsTab
                      nflState={nflState}
                      user={targetUser}
                      allPicks={spyLeagueBundle.allPicks}
                      loadingCalcValues={false}
                      prSortKey={tabState.prSortKey}
                      setPrSortKey={tabState.setPrSortKey}
                      prSortAsc={tabState.prSortAsc}
                      setPrSortAsc={tabState.setPrSortAsc}
                      prPopup={tabState.prPopup}
                      setPrPopup={tabState.setPrPopup}
                      prMode={tabState.prMode}
                      setPrMode={tabState.setPrMode}
                      ignoredOwnerIds={[]}
                      toggleIgnoredOwner={() => {}}
                      setPlayerProfileId={() => {}}
                    />
                  )}
                  {leagueHubTab === "STANDINGS" && (
                    <StandingsTab standings={spyLeagueBundle.standings} />
                  )}
                  {leagueHubTab === "SIMULATOR" && (
                    <SimulatorTab
                      user={targetUser}
                      loadingLeagueWeeklyMatchups={false}
                    />
                  )}
                </div>
              </AppProviders>
            )
          ) : (
            /* ── Multi-league overview table ── */
            <div className="space-y-3">
              <div className="flex items-center gap-3 flex-wrap">
                <button
                  onClick={runAllSpySims}
                  disabled={simRunning || !targetLeagues.length}
                  className="text-[11px] font-semibold px-3 py-1 rounded-full border border-blue-600 text-blue-400 hover:bg-blue-900/40 transition disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  {simRunning ? "Simulating…" : "Run All Sims"}
                </button>
                {simProgress && (
                  <div className="flex-1 flex items-center gap-2 min-w-0">
                    <div className="flex-1 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-blue-500 rounded-full transition-all duration-300"
                        style={{ width: `${(simProgress.done / simProgress.total) * 100}%` }}
                      />
                    </div>
                    <span className="text-[10px] text-slate-400 whitespace-nowrap">
                      {simProgress.done === simProgress.total
                        ? `Done — ${simProgress.total} leagues updated`
                        : `${simProgress.done} / ${simProgress.total}`}
                    </span>
                  </div>
                )}
              </div>

              {loadingLeagueOverview && !leagueOverviewLoaded ? (
                <p className="text-sm text-blue-400">Loading league data…</p>
              ) : !targetLeagues.length ? (
                <p className="text-sm text-slate-500">No dynasty leagues found.</p>
              ) : (
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 overflow-x-auto">
                  <div className="min-w-[740px]">
                    <div className={`${GRID} text-[10px] uppercase tracking-wide text-slate-500 mb-1 pb-2 border-b border-slate-800`}>
                      <span>League</span>
                      <span>Direction</span>
                      <span className="text-center" title="Rank by lineup strength this season">Now</span>
                      <span className="text-center" title="Rank by projected lineup strength next season, picks counted">Next</span>
                      <span className="text-center" title="Rank by projected lineup strength the season after, picks counted">Yr 3</span>
                      <span className="text-center">Stnd</span>
                      <span className="text-center">MaxPF</span>
                      <span className="text-center">Playoff%</span>
                    </div>
                    <div className="space-y-0.5">
                      {overviewRows.map((row) => (
                        <div key={row.league.league_id} className={`${GRID} text-xs py-1.5 rounded hover:bg-slate-800/40 transition`}>
                          <button
                            className="min-w-0 text-sm text-slate-200 font-medium text-left truncate hover:text-blue-400 transition"
                            onClick={() => selectSpyLeague(row.league)}
                          >
                            {row.league.name}
                          </button>
                          <div className="min-w-0">
                            {row.direction ? (
                              <>
                                <DirectionBadge direction={row.direction} />
                                <div className="mt-0.5 text-[10px] text-slate-500 truncate" title={row.direction.why.join("\n")}>{directionShort(row.direction)}</div>
                              </>
                            ) : (
                              <span className="text-[10px] text-slate-600">…</span>
                            )}
                          </div>
                          {[0, 1, 2].map((k) => (
                            <span key={k} className="text-center text-slate-300">
                              {row.direction ? <>{row.direction.years[k].rank}<span className="text-slate-600">/{row.n}</span></> : <span className="text-slate-600">—</span>}
                            </span>
                          ))}
                          <span className="text-center text-slate-300">{row.standRank}<span className="text-slate-600">/{row.n}</span></span>
                          <span className="text-center text-slate-300">{row.maxPfRank}<span className="text-slate-600">/{row.n}</span></span>
                          <div className="text-center">
                            {row.hasSim ? (
                              <div className={`font-mono font-semibold ${row.playoffOdds >= 50 ? "text-emerald-400" : row.playoffOdds >= 25 ? "text-amber-400" : "text-red-400"}`}>
                                {row.playoffOdds}%
                              </div>
                            ) : (
                              <button
                                className="text-[10px] text-blue-500 hover:text-blue-400 transition"
                                onClick={() => selectSpyLeague(row.league)}
                              >
                                view →
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
