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
import { STAND_LABEL, accountWindows, windowShort, windowSortKey } from "../../lib/helpers/direction/threeYears";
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
import type { CommittedSimsByLeague, CachedSimRow, LeagueOverviewEntry, SimRunState, SleeperNFLState } from "../../lib/types";
import { removeLocalStorageItem } from "@/lib/hooks/useLocalStorage";
import { simAgeLabel, simInSeason, simScheduleText, simStaleAfterMs } from "../../lib/helpers/simSchedule";
import { leagueRunAt } from "../../lib/helpers/savedSims";
import { useMinuteClock } from "../../lib/hooks/useMinuteClock";
import Note from "../ui/Note";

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
  /** The Re-run on the server going on, or the last one (site revamp R6). */
  simRun: SimRunState | null;
  /** When the app last asked the server for the sims that are due. */
  lastCatchUpAt: number | null;
  nflState: SleeperNFLState | null;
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

const NO_VALUES: Readonly<Record<string, number>> = {};

// The W/T/F/S flags' floor: the same 0.5-point noise floor below which the lineup dot stays green.
const EARLY_LOCK_STAKE_MIN = LINEUP_DELTA_FLOOR;
const EARLY_LOCK_TAGS: Record<EarlyLockDay, { letter: string; name: string }> = {
  Wed: { letter: "W", name: "Wednesday" },
  Thu: { letter: "T", name: "Thursday" },
  Fri: { letter: "F", name: "Friday" },
  Sat: { letter: "S", name: "Saturday" },
};

/** The Re-run all line's text once it has finished. */
function simRunDoneText(run: SimRunState, leagues: SleeperLeague[]): { text: string; title?: string } {
  const ok = run.total - run.failed.length;
  if (!run.failed.length) return { text: `Done: ${run.total} league${run.total === 1 ? "" : "s"} re-run` };
  const names = run.failed.map((id) => leagues.find((l) => l.league_id === id)?.name ?? id);
  return { text: `Done: ${ok} re-run · ${run.failed.length} didn't finish (they keep their odds)`, title: names.join(", ") };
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
  simRun,
  lastCatchUpAt,
  nflState,
  loadRoster,
  setLeagueHubTab,
  loadLeagueOverview,
  loadRedraftValues,
  handleRunAllSims,
  updatedAt = null,
}: OverviewTabProps) {
  const players = usePlayers();
  const { selectedLeague } = useLeague();
  // Each league's row is read on that league's own values (valuesByLeague); until 2026-12-07 the league on screen's
  // were laid over every league.
  const { valuesByLeague, pickFcValues } = useValues();
  const [refreshingRosters, setRefreshingRosters] = React.useState(false);
  const [rosterRefreshProgress, setRosterRefreshProgress] = React.useState<{ done: number; total: number } | null>(null);
  const now = useMinuteClock();
  const inSeason = simInSeason(nflState);
  const staleAfter = simStaleAfterMs(inSeason);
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
  // With each league's three seasons and window (competitor sweep W7: "his window in each league across the account").
  const { byLeague: directions, yearsByLeague } = useMyLeagueDirections({ leagueOverviewData, myRosterIdByLeague, committedSimsByLeague, leagueSimCache }, { years: true });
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
    const dynasty = valuesByLeague[league.league_id]?.dynasty ?? NO_VALUES;
    const profile = getRosterDirectionProfile({
      rosterId: myRosterId,
      rosters: lr,
      ownedPicks,
      players,
      pickValues: pickFcValues,
      redraftValues: valuesByLeague[league.league_id]?.redraft ?? NO_VALUES,
      dynastyValueForPlayer: (id: string) => dynasty[id] ?? players[id]?.value ?? 0,
    });
    if (!profile) return null;
    const committedRow = committedSimsByLeague[league.league_id]?.[Number(myRosterId)];
    const cachedSimRow = leagueSimCache[league.league_id]?.[Number(myRosterId)];
    const playoffOdds = committedRow?.playoffOdds ?? cachedSimRow?.playoff_odds ?? 0;
    const hasCachedSim = !!(committedRow ?? cachedSimRow);
    const savedRows = leagueSimCache[league.league_id];
    const simAt = leagueRunAt(savedRows) || Math.max(0, ...Object.values(committedSimsByLeague[league.league_id] ?? {}).map((r) => r.savedAt ?? 0)) || null;
    const titleOdds = cachedSimRow ? Number(cachedSimRow.title_odds) || 0 : null;

    // entry.picks already only spans the next undrafted seasons (this league's
    // draft-complete seasons are pre-filtered out), so the earliest season present
    // is "this season" if its draft hasn't happened yet, else "next season".
    const earliestSeason = ownedPicks.reduce<string>(
      (min, p) => (!min || String(p.season) < min ? String(p.season) : min),
      ""
    );
    const myOwnFirst = ownedPicks.find(
      (p) => !p.kicker && Number(p.roster_id) === Number(myRosterId) && String(p.season) === earliestSeason && Number(p.round) === 1
    );
    // A season of kicker picks has no "own" pick: holding any of its 1sts counts.
    const kickerFirst = ownedPicks.some(
      (p) => !!p.kicker && Number(p.owner_id) === Number(myRosterId) && String(p.season) === earliestSeason && Number(p.round) === 1
    );
    const ownFirst = kickerFirst || (!!myOwnFirst && Number(myOwnFirst.owner_id) === Number(myRosterId));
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
      years: yearsByLeague[league.league_id] ?? null,
      playoffOdds,
      hasCachedSim,
      simAt,
      titleOdds,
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
  }, [leagues, leagueOverviewData, user, valuesByLeague, pickFcValues, players, committedSimsByLeague, leagueSimCache, leagueMgmtData, directions, yearsByLeague]);

  // The window across the account: in how many of the leagues on the table the user is in title contention each season.
  const account = React.useMemo(() => accountWindows(leagueRows.flatMap((row) => (row.years ? [row.years] : []))), [leagueRows]);

  const newestRunAt = leagueRows.reduce<number | null>((max, row) => (row.simAt != null && (max == null || row.simAt > max) ? row.simAt : max), null);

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
    {
      id: "window", label: "Window", align: "left", firstDir: "asc",
      note: "The seasons your team is in title contention, of this one and the next two: a title shot, or over the bar but chasing the favorite. The same read as Direction. Hold on a cell for it in words; the league's page has every team's (Outlook → Three years out).",
      sortValue: (row) => (row.years ? windowSortKey(row.years.window) : null),
      render: (row) => row.years ? (
        <span className={`whitespace-nowrap ${row.years.window.seasons.length ? "font-semibold text-ink" : "text-ink-3"}`} title={row.years.window.text}>
          {windowShort(row.years.window)}
        </span>
      ) : <span className="text-ink-3">…</span>,
    },
    ...(["Now", "Next", "Yr 3"] as const).map((name, k): Column<Row> => ({
      id: `year${k}`, label: name, core: false, firstDir: "asc",
      note: (k === 0
        ? "Rank by lineup strength this season: the model's rest-of-season points, the bench filling in for a starter who is out."
        : k === 1 ? "Rank by projected lineup strength next season, the bench and picks counted." : "Rank by projected lineup strength the season after, the bench and picks counted.")
        + " Hold on a cell for where that leaves you (a title shot, chasing, in the mix or out).",
      sortValue: (row) => row.direction?.years[k].rank ?? null,
      render: (row) => {
        const y = row.years?.years[k];
        return <span title={y ? `${y.season}: ${STAND_LABEL[y.stand]}` : undefined}>{rankCell(row.direction?.years[k].rank, row.n)}</span>;
      },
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
      note: `Your playoff odds from this league's last season sim. Under it, how long ago the sim ran (red when it is older than it should be). ${simScheduleText(inSeason)}`,
      sortValue: (row) => (row.hasCachedSim ? row.playoffOdds : null),
      render: (row) => row.hasCachedSim ? (
        <span className="inline-flex flex-col items-end leading-tight">
          <span className="font-semibold text-ink">{row.playoffOdds}%</span>
          {row.simAt != null && (
            <span className={`text-[12px] ${now - row.simAt > staleAfter ? "text-bad" : "text-ink-3"}`}>{simAgeLabel(row.simAt, now)}</span>
          )}
        </span>
      ) : (
        <span className="text-[12px] text-ink-3" title="This league's sim runs on its own within the hour">Soon</span>
      ),
    },
    {
      id: "title", label: "Title", name: "Title odds", core: false,
      note: "Your chance of winning this league's title, from the same sim as Playoffs.",
      sortValue: (row) => row.titleOdds,
      render: (row) => row.titleOdds == null ? <span className="text-ink-3">–</span> : <span className={row.titleOdds > 0 ? "text-ink" : "text-ink-3"}>{row.titleOdds >= 99.5 ? "99%+" : row.titleOdds > 0 && row.titleOdds < 1 ? "<1%" : `${Math.round(row.titleOdds)}%`}</span>,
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
      note: "How active the league is, on everything on record: trades a team a year (they count most), waiver moves and lineups set. A to F, the same badge as the sidebar; hold on it for the parts and the last 6 months.",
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
        <span className="inline-flex items-center gap-1 text-[13px] text-ink-3">
          {simRun?.running
            ? `Re-running ${simRun.kind === "all" ? "every league" : "a league"}…`
            : newestRunAt
              ? <>Odds run on their own · newest run <span className="text-ink-2">{simAgeLabel(newestRunAt, now)}</span></>
              : "Odds run on their own"}
          <Note label="When the sims run" heading="When the sims run">
            {simScheduleText(inSeason)} Re-run all runs every league now, a few at a time (about a minute for every ten leagues).
            {lastCatchUpAt ? ` The app last checked for sims due ${simAgeLabel(lastCatchUpAt, now)}.` : ""}
          </Note>
        </span>
        <Button size="sm" onClick={handleRunAllSims} disabled={!!simRun?.running}>
          {simRun?.running ? "Running…" : "Re-run all"}
        </Button>
        {simRun?.kind === "all" && (
          <div className="flex-1 flex items-center gap-2 min-w-0">
            <div className="flex-1 h-1.5 bg-raised rounded-full overflow-hidden">
              <div
                className="h-full bg-gold rounded-full transition-all duration-300"
                style={{ width: `${(simRun.done / Math.max(1, simRun.total)) * 100}%` }}
              />
            </div>
            <span className="text-[12px] text-ink-3 whitespace-nowrap" title={simRun.running ? undefined : simRunDoneText(simRun, leagues).title}>
              {simRun.running ? `${simRun.done} / ${simRun.total}` : simRunDoneText(simRun, leagues).text}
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

      {account.length > 0 && (
        <p className="inline-flex flex-wrap items-center gap-x-1 text-[13px] text-ink-3">
          <span>In title contention:</span>
          {account.map((a, i) => (
            <span key={a.season}>
              {i > 0 && <span aria-hidden="true"> · </span>}
              <span className="font-semibold text-ink">{a.season}</span> in <span className="text-ink-2">{a.contending} of {a.leagues}</span>
              {a.chasing > 0 && <span> ({a.chasing} chasing)</span>}
            </span>
          ))}
          <Note label="What this counts" heading="Your window, every league">
            In how many of your leagues your team is in title contention each season: a title shot, or over the title bar but chasing the favorite (counted in brackets). It is Direction&apos;s read, so it moves with the sims and the model&apos;s projections. A league you are leaving counts only in its last season. The Window column has each league&apos;s.
          </Note>
        </p>
      )}

      <DataTable
        id="league-overview"
        label="Every league"
        rows={leagueRows}
        rowKey={(row) => row.league.league_id}
        columns={columns}
        sortedNote="Sorted by direction, then playoff odds"
        emptyText="No leagues with your team yet."
      />
    </div>
  );
}

export default React.memo(OverviewTab);
