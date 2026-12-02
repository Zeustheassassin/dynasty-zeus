"use client";
import { useRefreshSpot } from "../../lib/RefreshSpotContext";
import React from "react";
import {
  getRosterDirectionProfile,
  getCommitmentNameColor,
  isFuturePaid,
  LINEUP_DELTA_FLOOR,
} from "../../lib/helpers";
import { usePlayers } from "../../lib/PlayersContext";
import { useLeague } from "../../lib/LeagueContext";
import { useValues } from "../../lib/ValuesContext";
import { refreshAllLeagueRosters, getMyOneOhOneOdds } from "./overviewTabHelpers";
import { useMyLeagueDirections } from "../../hooks/useLeagueDirections";
import { DIRECTION_ORDER, directionShort } from "../../lib/helpers/direction/teamDirection";
import { DirectionBadge } from "../shared/DirectionCard";
import DataTable, { type Column } from "../ui/DataTable";
import GradeBadge from "../ui/GradeBadge";
import Button from "../ui/Button";
import { Avatar } from "../ui/Media";
import { CrownIcon } from "../shell/icons";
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
  /** When every league's rosters were last read (the top bar's "Updated X ago"). */
  updatedAt?: number | null;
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
  updatedAt = null,
}: OverviewTabProps) {
  const players = usePlayers();
  const { selectedLeague } = useLeague();
  const {
    leagueAdjustedFcValues: calcFcValues,
    leagueAdjustedRedraftValues: redraftValues,
    pickFcValues,
  } = useValues();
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

  // Loads on its own (site revamp R2: no Load buttons), once per visit to the tab.
  const autoLoadedRef = React.useRef(false);
  React.useEffect(() => {
    if (autoLoadedRef.current || leagueOverviewLoaded || loadingLeagueOverview) return;
    autoLoadedRef.current = true;
    void loadLeagueOverview();
    void loadRedraftValues();
  }, [leagueOverviewLoaded, loadingLeagueOverview, loadLeagueOverview, loadRedraftValues]);

  // The top bar's refresh (site revamp R2): this screen's own roster refresh, once every 5 minutes.
  useRefreshSpot({
    id: "league-overview",
    label: "Clear the roster cache and re-read every league from Sleeper",
    updatedAt: updatedAt ?? lastRefreshedAt,
    busy: refreshingRosters,
    disabled: onCooldown,
    disabledNote: onCooldown
      ? `Refresh is limited to once every 5 minutes (Sleeper rosters already refresh on their own that often); again in ${Math.ceil(cooldownRemainingMs / 60000)} min`
      : undefined,
    onRefresh: () => { void handleRefreshAllRosters(); },
  });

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
    const bucketDiff = orderOf(a) - orderOf(b);
    if (bucketDiff !== 0) return bucketDiff;
    if (b.playoffOdds !== a.playoffOdds) return b.playoffOdds - a.playoffOdds;
    if (a.dynRank !== b.dynRank) return a.dynRank - b.dynRank;
    return a.league.name.localeCompare(b.league.name);
  });
  }, [leagues, leagueOverviewData, user, calcFcValues, redraftValues, pickFcValues, players, committedSimsByLeague, leagueSimCache, mountedAt, leagueMgmtData, directions]);

  // T/F/S flags shown per league. Every row reserves room for the most any league shows, so the
  // dots stay in one column.
  const flaggedEarlyLocks = (leagueId: string): EarlyLockStatus[] =>
    (leagueLineupStatus[leagueId]?.earlyLocks ?? []).filter((e) => e.stake >= EARLY_LOCK_STAKE_MIN);
  const earlyLockSlots = Math.max(0, ...leagueRows.map((row) => flaggedEarlyLocks(row.league.league_id).length));

  type Row = (typeof leagueRows)[number];
  const rankCell = (rank: number | null | undefined, n: number) =>
    rank == null ? <span className="text-ink-3">–</span> : <>{rank}<span className="text-ink-3">/{n}</span></>;
  const openLeague = (row: Row, tab: LeagueHubTab) => { loadRoster(row.league); setLeagueHubTab(tab); };
  // The one table (site revamp R2), to the R0 mock-up: Core = the columns read most; Expanded
  // adds the three-season ranks, Max PF, Paid Future and the picks.
  const columns: Column<Row>[] = [
    {
      id: "league", label: "League", align: "left", firstDir: "asc",
      sortValue: (row) => row.league.name.toLowerCase(),
      className: "max-w-[300px]",
      render: (row) => {
        const lineupStatus = leagueLineupStatus[row.league.league_id];
        const earlyLocks = flaggedEarlyLocks(row.league.league_id);
        // Lineup: red dot = a swap worth more than 3 points (losing points), gold dot = a smaller
        // swap to make (something to do), none = set. "!" = a questionable starter with no
        // backup left once inactives are out. T / F / S = part of the change plays Thursday /
        // Friday / Saturday and locks at that kickoff.
        const dot = !lineupStatus || lineupStatus.isOptimal || lineupStatus.delta < LINEUP_DELTA_FLOOR
          ? null
          : lineupStatus.delta > 3 ? "bg-bad" : "bg-gold";
        const riskLabel = lineupStatus && lineupStatus.pivotRiskCount > 0
          ? `${lineupStatus.pivotRiskCount} questionable starter${lineupStatus.pivotRiskCount === 1 ? "" : "s"} with no backup left once inactives are announced`
          : null;
        const mgmt = leagueMgmtData[row.league.league_id];
        return (
          <span className="flex min-w-0 items-center gap-2.5">
            <Avatar avatar={row.league.avatar} name={row.league.name} size={26} />
            <button
              type="button"
              className={`min-w-0 truncate text-left font-semibold hover:underline ${row.nameColor || "text-ink"}`}
              onClick={() => openLeague(row, "ROSTERS")}
              title={row.league.name}
            >
              {row.league.name}
            </button>
            {mgmt?.commissioner && (
              <span className="shrink-0 text-gold" role="img" aria-label="You are commissioner" title="You are commissioner"><CrownIcon /></span>
            )}
            {earlyLockSlots > 0 && earlyLocks.map(({ day, stake, moves }) => {
              const { letter, name } = EARLY_LOCK_TAGS[day];
              const text = `${name} game: ${moves.length > 0 ? `move ${moves.join(", ")}` : "make a lineup move"} before kickoff (+${stake.toFixed(1)} pts)`;
              return (
                <span key={day} role="img" aria-label={text} title={text} className="shrink-0 text-[12px] font-bold leading-none text-gold">{letter}</span>
              );
            })}
            {dot && lineupStatus && (
              <span
                role="img"
                aria-label={`${lineupStatus.swapCount} lineup swap${lineupStatus.swapCount === 1 ? "" : "s"} to make (+${lineupStatus.delta.toFixed(1)} pts)`}
                title={`${lineupStatus.swapCount} lineup swap${lineupStatus.swapCount === 1 ? "" : "s"} to make (+${lineupStatus.delta.toFixed(1)} pts)`}
                className={`size-2 shrink-0 rounded-full ${dot}`}
              />
            )}
            {riskLabel && (
              <span role="img" aria-label={riskLabel} title={riskLabel} className="shrink-0 text-[12px] font-bold leading-none text-gold">!</span>
            )}
          </span>
        );
      },
    },
    {
      id: "record", label: "Record",
      sortValue: (row) => { const g = row.record.wins + row.record.losses + row.record.ties; return g ? (row.record.wins + row.record.ties / 2) / g : null; },
      render: (row) => <>{row.record.wins}–{row.record.losses}{row.record.ties > 0 ? `–${row.record.ties}` : ""}</>,
    },
    {
      id: "direction", label: "Direction", align: "left", firstDir: "asc",
      sortValue: (row) => (row.direction ? DIRECTION_ORDER[row.direction.label] : null),
      render: (row) => row.direction ? (
        <span className="flex items-center gap-2" title={row.direction.why.join("\n")}>
          <DirectionBadge direction={row.direction} />
          <span className="max-w-[160px] truncate text-[12px] text-ink-3">{directionShort(row.direction)}</span>
        </span>
      ) : <span className="text-ink-3">…</span>,
    },
    ...(["Now", "Next", "Yr 3"] as const).map((name, k): Column<Row> => ({
      id: `year${k}`, label: name, core: false, firstDir: "asc",
      note: k === 0
        ? "Rank by lineup strength this season: the model's rest-of-season points, best lineup."
        : k === 1 ? "Rank by projected lineup strength next season, picks counted." : "Rank by projected lineup strength the season after, picks counted.",
      sortValue: (row) => row.direction?.years[k].rank ?? null,
      render: (row) => rankCell(row.direction?.years[k].rank, row.n),
    })),
    {
      id: "standing", label: "Stnd", name: "Standing", firstDir: "asc",
      sortValue: (row) => row.standRank,
      render: (row) => rankCell(row.standRank, row.n),
    },
    {
      id: "maxpf", label: "Max PF", core: false, firstDir: "asc",
      note: "Where your Max PF ranks: the points you would have scored with your best lineup every week. Leagues use it to set the draft order for teams that miss the playoffs.",
      sortValue: (row) => row.maxPfRank,
      render: (row) => rankCell(row.maxPfRank, row.n),
    },
    {
      id: "playoff", label: "Playoffs", name: "Playoff odds",
      note: "Your playoff odds from this league's last season sim. Under it, how long ago the sim ran.",
      sortValue: (row) => (row.hasCachedSim ? row.playoffOdds : null),
      render: (row) => row.hasCachedSim ? (
        <span className="inline-flex flex-col items-end leading-tight">
          <span className="font-semibold text-ink">{row.playoffOdds}%</span>
          {row.simAge !== null && (
            <span className={`text-[12px] ${row.simAge > 48 ? "text-bad" : "text-ink-3"}`}>
              {row.simAge < 1 ? "just now" : row.simAge < 24 ? `${row.simAge}h ago` : `${Math.round(row.simAge / 24)}d ago`}
            </span>
          )}
        </span>
      ) : (
        <button type="button" className="text-[12px] font-semibold text-ink-2 hover:text-white hover:underline" onClick={() => openLeague(row, "SIMULATOR")}>
          Run sim
        </button>
      ),
    },
    {
      id: "oneOhOne", label: "1.01", name: "1.01 odds",
      note: "Your chance of holding the 1.01 in next year's rookie draft, from every 1st you own in it.",
      sortValue: (row) => row.oneOhOneOdds,
      render: (row) => row.oneOhOneOdds === null
        ? <span className="text-ink-3">–</span>
        : <span className={row.oneOhOneOdds > 0 ? "text-ink" : "text-ink-3"} title={row.oneOhOneTitle}>{row.oneOhOneOdds}%</span>,
    },
    {
      id: "grade", label: "Grade", name: "League grade", firstDir: "asc",
      note: "How active the league is: trades, with the last six months counted most. A to F, the same badge as the sidebar.",
      sortValue: (row) => activity[row.league.league_id]?.grade ?? null,
      render: (row) => {
        const a = activity[row.league.league_id];
        return <span className="inline-flex justify-end"><GradeBadge grade={a?.grade ?? null} title={a ? leagueActivityTitle(a) : undefined} /></span>;
      },
    },
    {
      id: "paidFuture", label: "Paid future", core: false, firstDir: "desc",
      sortValue: (row) => (row.paidFuture ? 1 : 0),
      render: (row) => row.paidFuture ? <span className="text-good">Paid</span> : <span className="text-ink-3">–</span>,
    },
    {
      id: "ownFirst", label: "Own 1st", core: false, firstDir: "desc",
      note: "Whether you still hold your own 1st in the next rookie draft.",
      sortValue: (row) => (row.ownFirst ? 1 : 0),
      render: (row) => row.ownFirst ? <span className="text-good">Yes</span> : <span className="text-bad">No</span>,
    },
    { id: "firsts", label: "1sts", core: false, sortValue: (row) => row.totalFirsts, render: (row) => row.totalFirsts },
    { id: "seconds", label: "2nds", core: false, sortValue: (row) => row.totalSeconds, render: (row) => row.totalSeconds },
    { id: "thirds", label: "3rds", core: false, sortValue: (row) => row.totalThirds, render: (row) => row.totalThirds },
  ];

  if (loadingLeagueOverview && !leagueOverviewLoaded) return <p className="text-sm text-blue-400">Loading league data…</p>;
  if (!leagues.length) return <p className="text-sm text-slate-500">No leagues found.</p>;


  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 flex-wrap">
        <Button onClick={handleRunAllSims} disabled={simQueue.length > 0}>
          {simQueue.length > 0 ? "Simulating…" : "Run All Sims"}
        </Button>
        {simProgress && (
          <div className="flex-1 flex items-center gap-2 min-w-0">
            <div className="flex-1 h-1.5 bg-slate-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-500 rounded-full transition-all duration-300"
                style={{ width: `${(simProgress.done / simProgress.total) * 100}%` }}
              />
            </div>
            <span
              className="text-[12px] text-slate-400 whitespace-nowrap"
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
            <span className="text-[12px] text-slate-400 whitespace-nowrap">
              {rosterRefreshProgress.done === rosterRefreshProgress.total
                ? `Done — ${rosterRefreshProgress.total} leagues refreshed`
                : `${rosterRefreshProgress.done} / ${rosterRefreshProgress.total} leagues`}
            </span>
          </div>
        )}
      </div>

      <DataTable
        id="league-overview"
        label="Every league"
        rows={leagueRows}
        rowKey={(row) => row.league.league_id}
        columns={columns}
        rowClass={(row) => (simQueue[0] === row.league.league_id ? "outline outline-1 -outline-offset-1 outline-line-strong" : "")}
        sortedNote="Sorted by direction, then playoff odds"
        emptyText="No leagues with your team yet."
      />
    </div>
  );
}

export default React.memo(OverviewTab);
