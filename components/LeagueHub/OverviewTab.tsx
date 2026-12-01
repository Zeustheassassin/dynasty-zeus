"use client";
import React from "react";
import {
  getRosterDirectionProfile,
  getCommitmentNameColor,
  isFuturePaid,
  getPaidFutureDotColor,
  LINEUP_DELTA_FLOOR,
} from "../../lib/helpers";
import { usePlayers } from "../../lib/PlayersContext";
import { useLeague } from "../../lib/LeagueContext";
import { useValues } from "../../lib/ValuesContext";
import { refreshAllLeagueRosters, getMyOneOhOneOdds } from "./overviewTabHelpers";
import { useMyLeagueDirections } from "../../hooks/useLeagueDirections";
import { DIRECTION_ORDER, directionShort } from "../../lib/helpers/direction/teamDirection";
import { DirectionBadge } from "../shared/DirectionCard";
import { ActivityGradeChip } from "../shared/ActivityGradeChip";
import { useLeagueActivity, leagueActivityTitle } from "../../hooks/useOwnerBook";
import { useAuth } from "../../lib/AuthContext";
import type {
  SleeperLeague,
  SleeperUser,
  AugmentedPick,
  LeagueHubTab,
  LeagueMgmtData,
  LeagueLineupStatus,
  EarlyLockDay,
  EarlyLockStatus,
} from "../../lib/types";
import type { CommittedSimsByLeague, CachedSimRow, LeagueOverviewEntry, SimRunProgress } from "../../lib/types";
import { SIM_RUN_WAIT_LABELS, type SimRunWait } from "../../lib/helpers/simRunReadiness";
import { removeLocalStorageItem } from "@/lib/hooks/useLocalStorage";

interface OverviewTabProps {
  leagues: SleeperLeague[];
  user: SleeperUser | null;
  leagueMgmtData: LeagueMgmtData;
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  loadingLeagueOverview: boolean;
  leagueOverviewLoaded: boolean;
  leagueLineupStatus: Record<string, LeagueLineupStatus | null>;
  committedSimsByLeague: CommittedSimsByLeague;
  leagueSimCache: Record<string, Record<number, CachedSimRow>>;
  simQueue: string[];
  simProgress: SimRunProgress | null;
  simRunWait: SimRunWait | null;
  loadRoster: (league: SleeperLeague) => void;
  setLeagueHubTab: (tab: LeagueHubTab) => void;
  loadLeagueOverview: () => Promise<void>;
  loadRedraftValues: () => void;
  handleRunAllSims: () => void;
}

// Cooldown on the manual force-refresh — it bypasses every cache layer, so
// without this a few impatient clicks would hammer Sleeper for every league
// at once. Matches the background poll's ~5m staleness bound (see
// useAppState's loadLeagueOverview interval), so a click that's refused here
// isn't leaving the dots any staler than they'd already be getting refreshed to.
const REFRESH_COOLDOWN_MS = 5 * 60 * 1000;

// The W/T/F/S flags' floor: the same 0.5-point noise floor below which the lineup dot stays green.
const EARLY_LOCK_STAKE_MIN = LINEUP_DELTA_FLOOR;
const EARLY_LOCK_TAGS: Record<EarlyLockDay, { letter: string; name: string }> = {
  Wed: { letter: "W", name: "Wednesday" },
  Thu: { letter: "T", name: "Thursday" },
  Fri: { letter: "F", name: "Friday" },
  Sat: { letter: "S", name: "Saturday" },
};

// Hover text for the Run All Sims progress line: the league being simulated, then any league
// skipped because its data never finished loading (those keep their previous odds).
function simProgressTitle(progress: SimRunProgress, simQueue: string[], leagues: SleeperLeague[]): string | undefined {
  const nameOf = (id: string) => leagues.find((l) => l.league_id === id)?.name ?? id;
  const lines: string[] = [];
  if (simQueue.length > 0) lines.push(`Simulating ${nameOf(simQueue[0])}`);
  if (progress.skipped.length > 0) {
    lines.push(`Skipped (data didn't load, previous odds kept): ${progress.skipped.map(nameOf).join(", ")}`);
  }
  return lines.length ? lines.join("\n") : undefined;
}

function OverviewTab({
  leagues,
  user,
  leagueMgmtData,
  leagueOverviewData,
  loadingLeagueOverview,
  leagueOverviewLoaded,
  leagueLineupStatus,
  committedSimsByLeague,
  leagueSimCache,
  simQueue,
  simProgress,
  simRunWait,
  loadRoster,
  setLeagueHubTab,
  loadLeagueOverview,
  loadRedraftValues,
  handleRunAllSims,
}: OverviewTabProps) {
  const players = usePlayers();
  const { selectedLeague } = useLeague();
  const {
    leagueAdjustedFcValues: calcFcValues,
    leagueAdjustedRedraftValues: redraftValues,
    pickFcValues,
  } = useValues();
  const [sortConfig, setSortConfig] = React.useState<{ key: "league" | "direction" | "playoff" | "oneOhOne"; dir: "asc" | "desc" } | null>(null);
  const toggleSort = React.useCallback((key: "league" | "direction" | "playoff" | "oneOhOne") => {
    setSortConfig((prev) => {
      if (prev?.key === key) return { key, dir: prev.dir === "asc" ? "desc" : "asc" };
      // Playoff% and 1.01% default high-to-low (most useful first); the rest default A-Z / best-to-worst.
      return { key, dir: key === "playoff" || key === "oneOhOne" ? "desc" : "asc" };
    });
  }, []);
  const [refreshingRosters, setRefreshingRosters] = React.useState(false);
  const [rosterRefreshProgress, setRosterRefreshProgress] = React.useState<{ done: number; total: number } | null>(null);
  const [mountedAt] = React.useState(() => Date.now());
  const [lastRefreshedAt, setLastRefreshedAt] = React.useState<number | null>(null);
  const [nowTick, setNowTick] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (lastRefreshedAt === null) return;
    const id = setInterval(() => setNowTick(Date.now()), 15000);
    return () => clearInterval(id);
  }, [lastRefreshedAt]);
  const cooldownRemainingMs = lastRefreshedAt !== null
    ? Math.max(0, REFRESH_COOLDOWN_MS - (nowTick - lastRefreshedAt))
    : 0;
  const onCooldown = cooldownRemainingMs > 0;

  const handleRefreshAllRosters = React.useCallback(async () => {
    if (lastRefreshedAt !== null && Date.now() - lastRefreshedAt < REFRESH_COOLDOWN_MS) return;
    setRefreshingRosters(true);
    const total = leagues.length;
    setRosterRefreshProgress({ done: 0, total });
    // Clear cachedFetch's sleeperCache:* browser layer (the only one since the 2h
    // leagueData_* copy was retired 10/10). The bypass: true flag below also forces
    // the server proxy to skip its Next.js Data Cache.
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith("sleeperCache:")) keysToRemove.push(key);
    }
    keysToRemove.forEach((k) => removeLocalStorageItem(k));
    // Capped at OVERVIEW_REFRESH_ROSTERS_CONCURRENCY leagues at once rather than firing every
    // league's 4 Sleeper calls simultaneously (Sept 22 code-review 50-league-scalability
    // finding, Tier 1 #3) — see overviewTabHelpers.ts.
    await refreshAllLeagueRosters(leagues, () => {
      setRosterRefreshProgress((prev) => prev ? { done: prev.done + 1, total: prev.total } : null);
    });
    // Rebuild the overview table state from the now-fresh cache. Without this,
    // leagueOverviewData stays stale even though the underlying caches updated.
    await loadLeagueOverview();
    if (selectedLeague) await loadRoster(selectedLeague);
    setRefreshingRosters(false);
    setLastRefreshedAt(Date.now());
    const t = setTimeout(() => setRosterRefreshProgress(null), 3000);
    return () => clearTimeout(t);
  }, [leagues, selectedLeague, loadRoster, loadLeagueOverview, lastRefreshedAt]);

  // The rebuilt Direction for the user's team in every league (Finder rework stage 20), from the same saved sims
  // the Playoff% column shows.
  const myRosterIdByLeague = React.useMemo(() => {
    const map: Record<string, number> = {};
    for (const league of leagues) {
      const rosterId = leagueOverviewData[league.league_id]?.rosters.find((r) => r.owner_id === user?.user_id)?.roster_id;
      if (rosterId != null) map[league.league_id] = Number(rosterId);
    }
    return map;
  }, [leagues, leagueOverviewData, user?.user_id]);
  const { byLeague: directions } = useMyLeagueDirections({ leagueOverviewData, myRosterIdByLeague, committedSimsByLeague, leagueSimCache });
  const { supabaseUser } = useAuth();
  const activity = useLeagueActivity(supabaseUser?.id, leagueOverviewData);

  const leagueRows = React.useMemo(() => {
    const orderOf = (row: { direction: (typeof directions)[string] | null }) => (row.direction ? DIRECTION_ORDER[row.direction.label] : 999);
    return leagues.map((league) => {
    const entry = leagueOverviewData[league.league_id];
    if (!entry) return null;
    const lr = entry.rosters;
    const ownedPicks: AugmentedPick[] = entry.picks || [];
    const myRoster = lr.find((r) => r.owner_id === user?.user_id);
    const myRosterId = myRoster?.roster_id;
    if (!myRosterId) return null;
    const record = {
      wins: myRoster?.settings?.wins ?? 0,
      losses: myRoster?.settings?.losses ?? 0,
      ties: myRoster?.settings?.ties ?? 0,
    };
    const profile = getRosterDirectionProfile({
      rosterId: myRosterId,
      rosters: lr,
      ownedPicks,
      players,
      pickValues: pickFcValues,
      redraftValues,
      dynastyValueForPlayer: (id: string) => calcFcValues[id] ?? players[id]?.value ?? 0,
    });
    if (!profile) return null;
    const committedRow = committedSimsByLeague[league.league_id]?.[Number(myRosterId)];
    const cachedSimRow = leagueSimCache[league.league_id]?.[Number(myRosterId)];
    const playoffOdds = committedRow?.playoffOdds ?? cachedSimRow?.playoff_odds ?? 0;
    const hasCachedSim = !!(committedRow ?? cachedSimRow);
    const simAge = cachedSimRow?.computed_at
      ? Math.round((mountedAt - new Date(cachedSimRow.computed_at).getTime()) / (1000 * 60 * 60))
      : null;

    // entry.picks already only spans the next undrafted seasons (this league's
    // draft-complete seasons are pre-filtered out), so the earliest season present
    // is "this season" if its draft hasn't happened yet, else "next season".
    const earliestSeason = ownedPicks.reduce<string>(
      (min, p) => (!min || String(p.season) < min ? String(p.season) : min),
      ""
    );
    const myOwnFirst = ownedPicks.find(
      (p) => Number(p.roster_id) === Number(myRosterId) && String(p.season) === earliestSeason && Number(p.round) === 1
    );
    const ownFirst = !!myOwnFirst && Number(myOwnFirst.owner_id) === Number(myRosterId);
    const myPicks = ownedPicks.filter((p) => Number(p.owner_id) === Number(myRosterId));
    const totalFirsts = myPicks.filter((p) => Number(p.round) === 1).length;
    const totalSeconds = myPicks.filter((p) => Number(p.round) === 2).length;
    const totalThirds = myPicks.filter((p) => Number(p.round) === 3).length;

    const { odds: oneOhOneOdds, title: oneOhOneTitle } = getMyOneOhOneOdds({
      leagueSeason: league.season,
      myRosterId: Number(myRosterId),
      picks: ownedPicks,
      rosters: lr,
      userMap: entry.userMap,
      committedRows: committedSimsByLeague[league.league_id],
      cachedRows: leagueSimCache[league.league_id],
      hasSim: hasCachedSim,
    });

    const mgmtRow = leagueMgmtData[league.league_id];

    return {
      league,
      ...profile,
      record,
      direction: directions[league.league_id] ?? null,
      playoffOdds,
      hasCachedSim,
      simAge,
      oneOhOneOdds,
      oneOhOneTitle,
      ownFirst,
      totalFirsts,
      totalSeconds,
      totalThirds,
      nameColor: getCommitmentNameColor(mgmtRow),
      paidFuture: isFuturePaid(mgmtRow),
    };
  }).filter((x): x is NonNullable<typeof x> => x !== null).sort((a, b) => {
    if (sortConfig) {
      const dirMul = sortConfig.dir === "asc" ? 1 : -1;
      let cmp = 0;
      if (sortConfig.key === "league") {
        cmp = a.league.name.localeCompare(b.league.name);
      } else if (sortConfig.key === "direction") {
        cmp = orderOf(a) - orderOf(b);
      } else if (sortConfig.key === "oneOhOne") {
        cmp = (a.oneOhOneOdds ?? -1) - (b.oneOhOneOdds ?? -1);
      } else {
        cmp = a.playoffOdds - b.playoffOdds;
      }
      if (cmp !== 0) return cmp * dirMul;
      return a.league.name.localeCompare(b.league.name);
    }
    const bucketDiff = orderOf(a) - orderOf(b);
    if (bucketDiff !== 0) return bucketDiff;
    if (b.playoffOdds !== a.playoffOdds) return b.playoffOdds - a.playoffOdds;
    if (a.dynRank !== b.dynRank) return a.dynRank - b.dynRank;
    return a.league.name.localeCompare(b.league.name);
  });
  }, [leagues, leagueOverviewData, user, calcFcValues, redraftValues, pickFcValues, players, committedSimsByLeague, leagueSimCache, mountedAt, leagueMgmtData, sortConfig, directions]);

  // T/F/S flags shown per league. Every row reserves room for the most any league shows, so the
  // dots stay in one column.
  const flaggedEarlyLocks = (leagueId: string): EarlyLockStatus[] =>
    (leagueLineupStatus[leagueId]?.earlyLocks ?? []).filter((e) => e.stake >= EARLY_LOCK_STAKE_MIN);
  const earlyLockSlots = Math.max(0, ...leagueRows.map((row) => flaggedEarlyLocks(row.league.league_id).length));

  if (loadingLeagueOverview && !leagueOverviewLoaded) return <p className="text-sm text-blue-400">Loading league data…</p>;
  if (!leagues.length) return <p className="text-sm text-slate-500">No leagues found.</p>;

  const GRID = "grid grid-cols-[minmax(180px,1.4fr)_52px_minmax(170px,1.1fr)_48px_48px_48px_56px_56px_64px_56px_72px_56px_48px_48px_48px] gap-2 items-center px-1";

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 flex-wrap">
        <button
          onClick={handleRunAllSims}
          disabled={simQueue.length > 0}
          className="text-[11px] font-semibold px-3 py-1 rounded-full border border-blue-600 text-blue-400 hover:bg-blue-900/40 transition disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
        >
          {simQueue.length > 0 ? "Simulating…" : "Run All Sims"}
        </button>
        <button
          onClick={handleRefreshAllRosters}
          disabled={refreshingRosters || onCooldown}
          title={
            onCooldown
              ? `Refresh is limited to once every 5 minutes (Sleeper rosters already auto-refresh on that cadence) — available again in ${Math.ceil(cooldownRemainingMs / 60000)}m`
              : "Clear roster cache and re-fetch all leagues from Sleeper"
          }
          className="flex items-center gap-1 text-[11px] font-semibold px-3 py-1 rounded-full border border-slate-600 text-slate-400 hover:border-slate-400 hover:text-slate-200 transition disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
        >
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" className={`w-3 h-3 ${refreshingRosters ? "animate-spin" : ""}`}>
            <path fillRule="evenodd" d="M13.836 2.477a.75.75 0 0 1 .75.75v3.182a.75.75 0 0 1-.75.75h-3.182a.75.75 0 0 1 0-1.5h1.37l-.84-.841a4.5 4.5 0 0 0-7.08 1.196.75.75 0 1 1-1.31-.734 6 6 0 0 1 9.44-1.595l.842.841V3.227a.75.75 0 0 1 .75-.75Zm-.911 7.5A.75.75 0 0 1 13.199 11a6 6 0 0 1-9.44 1.595l-.842-.841v1.017a.75.75 0 0 1-1.5 0V9.591a.75.75 0 0 1 .75-.75H5.35a.75.75 0 0 1 0 1.5H3.98l.84.841a4.5 4.5 0 0 0 7.08-1.196.75.75 0 0 1 1.025-.009Z" clipRule="evenodd" />
          </svg>
          {refreshingRosters ? "Refreshing…" : onCooldown ? `Refresh again in ${Math.ceil(cooldownRemainingMs / 60000)}m` : "Refresh Rosters"}
        </button>
        {simProgress && (
          <div className="flex-1 flex items-center gap-2 min-w-0">
            <div className="flex-1 h-1.5 bg-slate-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-500 rounded-full transition-all duration-300"
                style={{ width: `${(simProgress.done / simProgress.total) * 100}%` }}
              />
            </div>
            <span
              className="text-[10px] text-slate-400 whitespace-nowrap"
              title={simProgressTitle(simProgress, simQueue, leagues)}
            >
              {simProgress.done === simProgress.total
                ? simProgress.skipped.length > 0
                  ? `Done — ${simProgress.total - simProgress.skipped.length} leagues updated · ${simProgress.skipped.length} skipped`
                  : `Done — ${simProgress.total} leagues updated`
                : `${simProgress.done} / ${simProgress.total}${simRunWait ? ` · ${SIM_RUN_WAIT_LABELS[simRunWait]}` : ""}`}
            </span>
          </div>
        )}
        {rosterRefreshProgress && (
          <div className="flex-1 flex items-center gap-2 min-w-0">
            <div className="flex-1 h-1.5 bg-slate-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-slate-400 rounded-full transition-all duration-300"
                style={{ width: `${(rosterRefreshProgress.done / rosterRefreshProgress.total) * 100}%` }}
              />
            </div>
            <span className="text-[10px] text-slate-400 whitespace-nowrap">
              {rosterRefreshProgress.done === rosterRefreshProgress.total
                ? `Done — ${rosterRefreshProgress.total} leagues refreshed`
                : `${rosterRefreshProgress.done} / ${rosterRefreshProgress.total} leagues`}
            </span>
          </div>
        )}
      </div>

      <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 overflow-x-auto">
        <div className="min-w-[1150px]">
          <div className={`${GRID} text-[10px] uppercase tracking-wide text-slate-500 mb-1 pb-2 border-b border-slate-800`}>
            <button
              type="button"
              onClick={() => toggleSort("league")}
              className="text-left flex items-center gap-0.5 hover:text-slate-300 transition"
            >
              League{sortConfig?.key === "league" && <span>{sortConfig.dir === "asc" ? "▲" : "▼"}</span>}
            </button>
            <span className="text-center">Record</span>
            <button
              type="button"
              onClick={() => toggleSort("direction")}
              className="text-left flex items-center gap-0.5 hover:text-slate-300 transition"
            >
              Direction{sortConfig?.key === "direction" && <span>{sortConfig.dir === "asc" ? "▲" : "▼"}</span>}
            </button>
            <span className="text-center" title="Rank by lineup strength this season (the model's rest-of-season points, best lineup)">Now</span>
            <span className="text-center" title="Rank by projected lineup strength next season, picks counted">Next</span>
            <span className="text-center" title="Rank by projected lineup strength the season after, picks counted">Yr 3</span>
            <span className="text-center">Stnd</span>
            <span className="text-center">MaxPF</span>
            <button
              type="button"
              onClick={() => toggleSort("playoff")}
              className="flex items-center justify-center gap-0.5 hover:text-slate-300 transition"
            >
              Playoff%{sortConfig?.key === "playoff" && <span>{sortConfig.dir === "asc" ? "▲" : "▼"}</span>}
            </button>
            <button
              type="button"
              onClick={() => toggleSort("oneOhOne")}
              title="Chance you hold the 1.01 in next year's rookie draft, from every 1st you own in it"
              className="flex items-center justify-center gap-0.5 hover:text-slate-300 transition"
            >
              1.01%{sortConfig?.key === "oneOhOne" && <span>{sortConfig.dir === "asc" ? "▲" : "▼"}</span>}
            </button>
            <span className="text-center">Paid Future</span>
            <span className="text-center">Own 1st</span>
            <span className="text-center">1sts</span>
            <span className="text-center">2nds</span>
            <span className="text-center">3rds</span>
          </div>
          <div className="space-y-0.5">
            {leagueRows.map((row) => (
              <div
                key={row.league.league_id}
                className={`${GRID} text-xs py-1.5 rounded hover:bg-slate-800/40 transition ${simQueue[0] === row.league.league_id ? "ring-1 ring-blue-700/60" : ""}`}
              >
                <div className="min-w-0 flex items-center gap-1.5">
                  {(() => {
                    const lineupStatus = leagueLineupStatus[row.league.league_id];
                    if (!lineupStatus) return null;
                    // Traffic-light by how much is actually on the table, not just
                    // whether a swap exists — a 0.2-point FLEX tweak isn't worth the
                    // same attention as a 3+ point miss. Green: optimal (or a
                    // sub-0.5 delta — floating-point recompute noise between two
                    // closely-projected players was flipping the dot yellow for
                    // leagues that were actually fine). Yellow: 0.5–3. Red: > 3.
                    const dotColor = lineupStatus.delta > 3
                      ? "bg-red-500"
                      : lineupStatus.delta >= LINEUP_DELTA_FLOOR
                      ? "bg-yellow-500"
                      : "bg-emerald-500";
                    // A risky late-game starter with no bench player left to
                    // swap in is a separate warning from the swap delta — the
                    // lineup can be "optimal" and still be one inactive call
                    // away from a 0.
                    const riskLabel = lineupStatus.pivotRiskCount > 0
                      ? `${lineupStatus.pivotRiskCount} questionable starter${lineupStatus.pivotRiskCount === 1 ? "" : "s"} with no backup left once inactives are announced`
                      : null;
                    // T / F / S: part of the suggested change involves a player in a
                    // Thursday / Friday / Saturday game and locks at that kickoff — fix this
                    // league by then. Each goes away once its game starts (stakes only count
                    // players whose game is still Upcoming).
                    const earlyLocks = flaggedEarlyLocks(row.league.league_id);
                    return (
                      <>
                        {earlyLockSlots > 0 && (
                          <span
                            className="flex justify-end gap-px shrink-0"
                            style={{ width: `${earlyLockSlots * 0.5}rem` }}
                          >
                            {earlyLocks.map(({ day, stake, moves }) => {
                              const { letter, name } = EARLY_LOCK_TAGS[day];
                              const label = `${name} game: ${moves.length > 0 ? `move ${moves.join(", ")}` : "make a lineup move"} before kickoff (+${stake.toFixed(1)} pts)`;
                              return (
                                <span
                                  key={day}
                                  role="img"
                                  aria-label={label}
                                  title={label}
                                  className="text-[10px] font-bold leading-none text-sky-400"
                                >
                                  {letter}
                                </span>
                              );
                            })}
                          </span>
                        )}
                        <span
                          title={
                            lineupStatus.isOptimal
                              ? "Lineup already optimized for this week"
                              : `${lineupStatus.swapCount} lineup swap${lineupStatus.swapCount === 1 ? "" : "s"} recommended (+${lineupStatus.delta.toFixed(1)} pts)`
                          }
                          className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`}
                        />
                        {riskLabel && (
                          <span
                            role="img"
                            aria-label={riskLabel}
                            title={riskLabel}
                            className="text-[10px] font-bold leading-none text-amber-400 shrink-0"
                          >
                            !
                          </span>
                        )}
                      </>
                    );
                  })()}
                  <button
                    className={`min-w-0 text-sm font-medium text-left truncate hover:text-blue-400 transition ${row.nameColor || "text-slate-200"}`}
                    onClick={() => { loadRoster(row.league); setLeagueHubTab("ROSTERS"); }}
                  >
                    {row.league.name}
                  </button>
                  {activity[row.league.league_id] && (
                    <span className="shrink-0"><ActivityGradeChip grade={activity[row.league.league_id].grade} title={leagueActivityTitle(activity[row.league.league_id])} /></span>
                  )}
                </div>
                <span className="text-center text-slate-300 font-mono">
                  {row.record.wins}-{row.record.losses}{row.record.ties > 0 ? `-${row.record.ties}` : ""}
                </span>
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
                  {row.hasCachedSim ? (
                    <>
                      <div className={`font-mono font-semibold ${row.playoffOdds >= 50 ? "text-emerald-400" : row.playoffOdds >= 25 ? "text-amber-400" : "text-red-400"}`}>
                        {row.playoffOdds}%
                      </div>
                      {row.simAge !== null && (
                        <div className={`text-[10px] ${row.simAge > 48 ? "text-orange-500" : "text-slate-600"}`}>
                          {row.simAge < 1 ? "just now" : row.simAge < 24 ? `${row.simAge}h ago` : `${Math.round(row.simAge / 24)}d ago`}
                        </div>
                      )}
                    </>
                  ) : (
                    <button
                      className="text-[10px] text-blue-500 hover:text-blue-400 transition underline-offset-2 hover:underline"
                      onClick={() => { loadRoster(row.league); setLeagueHubTab("SIMULATOR"); }}
                    >
                      run sim →
                    </button>
                  )}
                </div>
                <div className="text-center" title={row.oneOhOneTitle}>
                  {row.oneOhOneOdds === null ? (
                    <span className="text-slate-600">—</span>
                  ) : (
                    <span className={`font-mono font-semibold ${row.oneOhOneOdds > 0 ? "text-slate-200" : "text-slate-600"}`}>
                      {row.oneOhOneOdds}%
                    </span>
                  )}
                </div>
                <div className="flex justify-center" title={row.paidFuture ? "Paid ahead for a future season" : "Not paid ahead"}>
                  <span className={`w-2.5 h-2.5 rounded-full ${getPaidFutureDotColor(row.paidFuture)}`} />
                </div>
                <span className={`text-center font-semibold ${row.ownFirst ? "text-emerald-400" : "text-red-400"}`}>
                  {row.ownFirst ? "Y" : "N"}
                </span>
                <span className="text-center text-slate-300">{row.totalFirsts}</span>
                <span className="text-center text-slate-300">{row.totalSeconds}</span>
                <span className="text-center text-slate-300">{row.totalThirds}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {!leagueOverviewLoaded && !loadingLeagueOverview && (
        <button onClick={() => { loadLeagueOverview(); loadRedraftValues(); }} className="text-[10px] font-semibold border rounded-lg px-2.5 py-1 transition border-slate-700 text-slate-400 hover:text-white hover:border-slate-500">
          Load Overview
        </button>
      )}
    </div>
  );
}

export default React.memo(OverviewTab);
