"use client";
import { useMemo } from "react";
import type { SleeperRoster, LeagueOverviewEntry, CommittedSimsByLeague, CachedSimRow, LeagueMgmtData } from "../../lib/types";
import { useDashboardPlayoffOdds, type LeagueRosterKey } from "../../hooks/useDashboardPlayoffOdds";
import { MultiPointSparkline } from "../charts/MultiPointSparkline";
import { getCommitmentNameColor, getFuturePaidBadge } from "../../lib/helpers";
import { useMyLeagueDirections } from "../../hooks/useLeagueDirections";
import { DIRECTION_LABELS, directionColor, directionShort } from "../../lib/helpers/direction/teamDirection";
import { DirectionBadge } from "../shared/DirectionCard";
import { ActivityGradeChip } from "../shared/ActivityGradeChip";
import { useLeagueActivity, leagueActivityTitle } from "../../hooks/useOwnerBook";
import { useAuth } from "../../lib/AuthContext";
import { sortByPlayoffOdds } from "./teamSummaryHelpers";
import { CardButton } from "../ui/Card";
import Badge from "../ui/Badge";
import EmptyState from "../ui/EmptyState";
import Skeleton from "../ui/Skeleton";

export interface DashboardLeagueEntry {
  leagueId?: string;
  leagueName?: string;
  roster: SleeperRoster | null;
}

interface TeamSummaryGridProps {
  entries: DashboardLeagueEntry[];
  loading: boolean;
  onSelectLeague: (leagueId: string) => void;
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  committedSimsByLeague: CommittedSimsByLeague;
  leagueSimCache: Record<string, Record<number, CachedSimRow>>;
  leagueMgmtData: LeagueMgmtData;
}

// Cross-league "my teams" summary (A7) — one card per connected league,
// record from the already-loaded roster (allLeagueData, read off the League
// Overview's roster fetch) plus a playoff-odds trend sparkline sourced
// from Phase F's league_simulation_history table. No new per-league fetch
// beyond the batched odds-history read. Also shows each league's Direction
// (the rebuilt read, Finder rework stage 20: useMyLeagueDirections) and the
// lane it puts the team in, once leagueOverviewData and the model's saves load.
export default function TeamSummaryGrid({ entries, loading, onSelectLeague, leagueOverviewData, committedSimsByLeague, leagueSimCache, leagueMgmtData }: TeamSummaryGridProps) {
  const oddsKeys = useMemo(() => {
    const keys: LeagueRosterKey[] = [];
    entries.forEach((e) => {
      if (e.leagueId && e.roster) keys.push({ leagueId: e.leagueId, rosterId: e.roster.roster_id });
    });
    return keys;
  }, [entries]);
  const { historyByLeague } = useDashboardPlayoffOdds(oddsKeys);

  const myRosterIdByLeague = useMemo(() => {
    const map: Record<string, number> = {};
    entries.forEach((e) => {
      if (e.leagueId && e.roster) map[e.leagueId] = e.roster.roster_id;
    });
    return map;
  }, [entries]);

  // The card's own displayed "X% playoff / Y% title odds" line used to read
  // straight from the weekly league_simulation_history cron snapshot — a
  // different simulation run (its own random seed, its own day) than the
  // account's own saved run (the server's sims since the site revamp's R6), so the two numbers
  // could legitimately disagree and did, confusingly. Same precedence fix
  // as playoffOddsByLeague above: prefer the live commit, then the Supabase
  // sim cache (both written together by saveSimulationToSupabase, so their
  // playoff/title odds always come from the same run), and only fall back
  // to the cron snapshot for a league the user has never run a sim for.
  const latestSimByLeague = useMemo(() => {
    const map: Record<string, { playoffOdds: number; titleOdds: number }> = {};
    Object.entries(myRosterIdByLeague).forEach(([leagueId, rosterId]) => {
      const committedRow = committedSimsByLeague[leagueId]?.[rosterId];
      const cachedSimRow = leagueSimCache[leagueId]?.[rosterId];
      if (committedRow || cachedSimRow) {
        map[leagueId] = {
          playoffOdds: committedRow?.playoffOdds ?? cachedSimRow?.playoff_odds ?? 0,
          titleOdds: cachedSimRow?.title_odds ?? 0,
        };
      }
    });
    return map;
  }, [myRosterIdByLeague, committedSimsByLeague, leagueSimCache]);

  // The same read League Overview shows (same saved sims, same values), so the two can't disagree.
  const { byLeague: directions } = useMyLeagueDirections({ leagueOverviewData, myRosterIdByLeague, committedSimsByLeague, leagueSimCache });
  const { supabaseUser } = useAuth();
  const activity = useLeagueActivity(supabaseUser?.id, leagueOverviewData);

  const directionTally = useMemo(() => {
    const counts: Partial<Record<string, number>> = {};
    Object.values(directions).forEach((d) => {
      counts[d.label] = (counts[d.label] ?? 0) + 1;
    });
    return DIRECTION_LABELS
      .map((label) => ({ label, count: counts[label] ?? 0 }))
      .filter((row) => row.count > 0);
  }, [directions]);

  // Best-record-first instead of whatever order allLeagueData happened to load in (previously
  // a hodgepodge, effectively alphabetical-ish) — mirrors the same live-commit-then-sim-cache-
  // then-cron precedence the card itself displays below, so the ordering always matches the
  // number shown.
  // The odds a tile shows: the reading Direction used for the league (the newer of the user's saved run and the
  // shared weekly history), so the label and the numbers under it can't come from different runs; before Direction
  // is in, the saved run, then the history's last week.
  const latestOdds = useMemo(() => {
    const map: Record<string, { playoffOdds: number; titleOdds: number }> = {};
    entries.forEach((entry) => {
      if (!entry.leagueId) return;
      const d = directions[entry.leagueId];
      const history = historyByLeague[entry.leagueId];
      const cronLatest = history && history.length > 0 ? history[history.length - 1] : null;
      const latest = d && d.playoffOdds != null && d.years[0].titleSource === "sim"
        ? { playoffOdds: d.playoffOdds, titleOdds: d.years[0].title }
        : latestSimByLeague[entry.leagueId] ?? cronLatest;
      if (latest) map[entry.leagueId] = { playoffOdds: latest.playoffOdds, titleOdds: latest.titleOdds };
    });
    return map;
  }, [entries, directions, historyByLeague, latestSimByLeague]);

  const sortedEntries = useMemo(() => {
    return sortByPlayoffOdds(
      entries.map((entry) => ({ entry, playoffOdds: entry.leagueId ? latestOdds[entry.leagueId]?.playoffOdds : undefined }))
    );
  }, [entries, latestOdds]);

  if (loading && entries.length === 0) {
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <EmptyState>Connect your Sleeper account to see a summary of every league you&apos;re in.</EmptyState>
    );
  }

  return (
    <div className="space-y-3">
      {directionTally.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {directionTally.map(({ label, count }) => (
            <Badge key={label} className={`gap-1.5 py-1 ${directionColor(label)}`}>
              {label}
              <span className="opacity-80">×{count}</span>
            </Badge>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {sortedEntries.map((entry, idx) => {
          const history = entry.leagueId ? historyByLeague[entry.leagueId] : undefined;
          const latest = entry.leagueId ? latestOdds[entry.leagueId] : undefined;
          const settings = entry.roster?.settings;
          const direction = entry.leagueId ? directions[entry.leagueId] : undefined;
          const mgmtRow = entry.leagueId ? leagueMgmtData[entry.leagueId] : undefined;
          const nameColor = getCommitmentNameColor(mgmtRow);
          const paidBadge = getFuturePaidBadge(mgmtRow);
          return (
            <CardButton
              // Falls back to the array index (not just leagueName) so two
              // entries missing leagueId that also share a leagueName don't
              // collide onto the same key.
              key={entry.leagueId ?? `${entry.leagueName ?? "league"}-${idx}`}
              onClick={() => entry.leagueId && onSelectLeague(entry.leagueId)}
            >
              <div className="flex items-start justify-between gap-2">
                <div className={`truncate text-sm font-semibold ${nameColor || "text-white"}`}>{entry.leagueName ?? "League"}</div>
                {direction && <DirectionBadge direction={direction} className="shrink-0" />}
              </div>
              <div className="mt-2 flex items-center justify-between">
                <span className="min-w-0 truncate text-sm text-slate-300">
                  <span className="font-mono">{settings ? `${settings.wins}-${settings.losses}${settings.ties > 0 ? `-${settings.ties}` : ""}` : "—"}</span>
                  {direction && <span className="ml-2 text-xs text-slate-400">{directionShort(direction)}</span>}
                </span>
                {history && history.length >= 2 && (
                  <MultiPointSparkline values={history.map((h) => h.playoffOdds)} higherIsBetter />
                )}
              </div>
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="text-xs text-slate-300">
                  {latest
                    ? `${latest.playoffOdds.toFixed(0)}% playoff · ${latest.titleOdds.toFixed(0)}% title odds`
                    : "No simulator history yet"}
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {entry.leagueId && activity[entry.leagueId] && (
                    <ActivityGradeChip prefix="Trades" grade={activity[entry.leagueId].grade} title={leagueActivityTitle(activity[entry.leagueId])} />
                  )}
                  {paidBadge && (
                    <span className={`shrink-0 text-[12px] font-semibold px-1.5 py-0.5 rounded-full border ${paidBadge.colorClass}`}>
                      {paidBadge.label}
                    </span>
                  )}
                </span>
              </div>
            </CardButton>
          );
        })}
      </div>
    </div>
  );
}
