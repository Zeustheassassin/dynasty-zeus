"use client";
// Home's league tiles (site revamp R13, the R0 Home board; lib/helpers/home/leagueTiles.ts for the
// order and the numbers). A tile opens its league's page.
import { useMemo } from "react";
import type { CachedSimRow, CommittedSimsByLeague, LeagueMgmtData, LeagueOverviewEntry, SleeperLeague, SleeperUser } from "../../lib/types";
import type { SitePhase } from "../../lib/siteNav";
import { orderTiles, standingsRank, tileFigures, type TileData } from "../../lib/helpers/home/leagueTiles";
import { getMyOneOhOneOdds } from "../LeagueHub/overviewTabHelpers";
import { useMyLeagueDirections } from "../../hooks/useLeagueDirections";
import { useLeagueActivity, leagueActivityTitle } from "../../hooks/useOwnerBook";
import { useAuth } from "../../lib/AuthContext";
import GradeBadge from "../ui/GradeBadge";
import { Avatar } from "../ui/Media";
import { CrownIcon } from "../shell/icons";
import Skeleton from "../ui/Skeleton";

export default function LeagueTiles({
  user, leagues, phase, leagueOverviewData, loaded, committedSimsByLeague, leagueSimCache, leagueMgmtData, onSelectLeague, onOpenAllLeagues,
}: {
  user: SleeperUser;
  leagues: readonly SleeperLeague[];
  phase: SitePhase;
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  loaded: boolean;
  committedSimsByLeague: CommittedSimsByLeague;
  leagueSimCache: Record<string, Record<number, CachedSimRow>>;
  leagueMgmtData: LeagueMgmtData;
  onSelectLeague: (leagueId: string) => void;
  onOpenAllLeagues: () => void;
}) {
  const myRosterIdByLeague = useMemo(() => {
    const map: Record<string, number> = {};
    for (const [leagueId, entry] of Object.entries(leagueOverviewData)) {
      const mine = entry.rosters?.find((r) => r.owner_id === user.user_id || (r.co_owners ?? []).includes(user.user_id));
      if (mine) map[leagueId] = Number(mine.roster_id);
    }
    return map;
  }, [user.user_id, leagueOverviewData]);
  // The same read League Overview shows (same saved sims, same values), so the two can't disagree.
  const { byLeague: directions } = useMyLeagueDirections({ leagueOverviewData, myRosterIdByLeague, committedSimsByLeague, leagueSimCache });
  const { supabaseUser } = useAuth();
  const activity = useLeagueActivity(supabaseUser?.id, leagueOverviewData);

  const tiles = useMemo(() => {
    const list: TileData[] = [];
    for (const league of leagues) {
      const id = league.league_id;
      const entry = leagueOverviewData[id];
      const rosterId = myRosterIdByLeague[id];
      if (!entry || rosterId == null) continue;
      const mine = entry.rosters.find((r) => Number(r.roster_id) === rosterId);
      const committed = committedSimsByLeague[id]?.[rosterId];
      const cached = leagueSimCache[id]?.[rosterId];
      const d = directions[id] ?? null;
      // The odds Direction read (the newer of the saved run and the weekly history), so the chip and the numbers
      // under it can't come from different runs; before Direction is in, the saved run.
      const simTitle = d && d.years[0].titleSource === "sim" ? d.years[0].title : null;
      const playoffOdds = d?.playoffOdds ?? committed?.playoffOdds ?? cached?.playoff_odds ?? null;
      const titleOdds = simTitle ?? (cached ? Number(cached.title_odds) || 0 : null);
      const { odds: oneOhOne } = getMyOneOhOneOdds({
        leagueSeason: league.season, myRosterId: rosterId, picks: entry.picks ?? [], rosters: entry.rosters,
        userMap: entry.userMap, committedRows: committedSimsByLeague[id], cachedRows: leagueSimCache[id], hasSim: !!(committed ?? cached),
      });
      list.push({
        leagueId: id, name: league.name, avatar: league.avatar ?? null, direction: d,
        playoffOdds, titleOdds, oneOhOne,
        record: { wins: mine?.settings?.wins ?? 0, losses: mine?.settings?.losses ?? 0, ties: mine?.settings?.ties ?? 0 },
        rank: standingsRank(entry.rosters, rosterId), teams: entry.rosters.length,
      });
    }
    return orderTiles(list, phase);
  }, [leagues, leagueOverviewData, myRosterIdByLeague, committedSimsByLeague, leagueSimCache, directions, phase]);

  return (
    // Named apart from the sidebar's "Your leagues" landmark.
    <section aria-label="League tiles">
      <div className="mb-3.5 mt-9 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-[16px] font-semibold">Your leagues</h2>
        <span className="min-w-0 flex-1 text-[12px] text-ink-3">
          {phase === "season" ? "In season: best playoff odds first" : "Out of season: by direction, Dynasty first"}
        </span>
        <button type="button" onClick={onOpenAllLeagues} className="text-[13px] font-semibold text-ink-2 hover:text-white">
          All {leagues.length} leagues
        </button>
      </div>
      {!loaded && tiles.length === 0 ? (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(250px,100%),1fr))] gap-3.5">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-40" />)}
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(250px,100%),1fr))] gap-3.5">
          {tiles.map((t) => {
            const f = tileFigures(t, phase);
            const a = activity[t.leagueId];
            return (
              <button
                key={t.leagueId}
                type="button"
                onClick={() => onSelectLeague(t.leagueId)}
                className="flex flex-col gap-4 rounded-[14px] border border-line bg-card p-4 text-left transition hover:border-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold"
              >
                <span className="flex w-full items-center gap-2.5">
                  <Avatar avatar={t.avatar} name={t.name} size={26} />
                  <span className="min-w-0 flex-1 truncate text-[14px] font-semibold" title={t.name}>{t.name}</span>
                  {leagueMgmtData[t.leagueId]?.commissioner && (
                    <span className="shrink-0 text-gold" role="img" aria-label="You are commissioner" title="You are commissioner"><CrownIcon /></span>
                  )}
                  <GradeBadge grade={a?.grade ?? null} title={leagueActivityTitle(a)} />
                </span>
                <span className="flex w-full items-end gap-3">
                  <span className="min-w-0 flex-1">
                    <span className="block font-display text-[42px] font-semibold leading-none tabular-nums">{f.big}</span>
                    <span className="mt-1.5 block text-[12px] text-ink-3">{f.bigLabel}</span>
                  </span>
                  <span className="text-right">
                    <span className="block font-display text-[24px] font-semibold leading-none tabular-nums">{f.side}</span>
                    <span className="mt-1.5 block text-[12px] text-ink-3">{f.sideLabel}</span>
                  </span>
                </span>
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="shrink-0 whitespace-nowrap text-[12px] tabular-nums text-ink-2">{f.record}</span>
                  {f.chip && (
                    <span className="inline-flex h-6 min-w-0 items-center truncate rounded-full border border-line-strong px-2.5 text-[12px] font-medium text-ink-2">{f.chip}</span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
