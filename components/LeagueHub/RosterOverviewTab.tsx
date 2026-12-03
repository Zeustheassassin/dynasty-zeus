"use client";
import { useRefreshSpot } from "../../lib/RefreshSpotContext";
import React, { useEffect, useMemo } from "react";
import { usePlayers } from "../../lib/PlayersContext";
import { getRosterSlotSummary } from "../../lib/helpers/rosterSlots";
import { getSleeperLeagueOrder } from "../../lib/helpers/leagueOrder";
import DataTable, { type Column } from "../ui/DataTable";
import { Avatar } from "../ui/Media";
import type {
  SleeperLeague,
  SleeperUser,
  LeagueOverviewEntry,
  LeagueHubTab,
  TeamGameState,
} from "../../lib/types";

interface RosterOverviewTabProps {
  leagues: SleeperLeague[];
  user: SleeperUser | null;
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  loadingLeagueOverview: boolean;
  leagueOverviewLoaded: boolean;
  leagueOverviewUpdatedAt: number | null;
  loadLeagueOverview: () => Promise<void>;
  /** Refresh button: every league's rosters past both roster caches AND Sleeper's current player
   *  map (/api/players?fresh=1) — IR-Eligible / IR Stale depend on both. */
  onRefresh: () => Promise<void>;
  refreshing: boolean;
  loadRoster: (league: SleeperLeague) => void;
  setLeagueHubTab: (tab: LeagueHubTab) => void;
  openPlayer: (id: string) => void;
  /** This week's NFL scoreboard — IR-Eligible leaves out players whose game has kicked off
   *  (Sleeper locks them until the week turns over). */
  scheduleByTeam: Record<string, TeamGameState>;
}

interface Row {
  leagueId: string;
  leagueName: string;
  league: SleeperLeague;
  active: { filled: number; cap: number };
  ir: { filled: number; cap: number };
  taxi: { filled: number; cap: number };
  unflaggedInjuries: number;
  staleIR: number;
  /** Of staleIR, how many are locked (game kicked off) until the week turns over. */
  staleIRLocked: number;
  topFreeAgents: string[];
}

/** A slot count's colour: over the limit is bad; open active spots are something to fill (gold); else plain. */
function fillClass(filled: number, cap: number, openIsTodo: boolean): string {
  if (cap <= 0) return "text-ink-3";
  if (filled > cap) return "font-semibold text-bad";
  if (filled < cap && openIsTodo) return "text-gold";
  return "text-ink-2";
}

function Fill({ fill, openIsTodo = false }: { fill: { filled: number; cap: number }; openIsTodo?: boolean }) {
  if (fill.cap <= 0) return <span className="text-ink-3">–</span>;
  const over = fill.filled - fill.cap;
  return (
    <span className={`tabular-nums ${fillClass(fill.filled, fill.cap, openIsTodo)}`}>
      {fill.filled} / {fill.cap}
      {over > 0 && <span className="ml-1 text-[12px]">{over} over</span>}
    </span>
  );
}

function RosterOverviewTab({
  leagues,
  user,
  leagueOverviewData,
  loadingLeagueOverview,
  leagueOverviewLoaded,
  leagueOverviewUpdatedAt,
  loadLeagueOverview,
  onRefresh,
  refreshing,
  loadRoster,
  setLeagueHubTab,
  openPlayer,
  scheduleByTeam,
}: RosterOverviewTabProps) {
  const players = usePlayers();
  // The top bar's refresh (site revamp R2).
  useRefreshSpot({
    id: "roster-overview",
    label: "Re-read every league's rosters and Sleeper's current injury designations",
    updatedAt: leagueOverviewUpdatedAt,
    busy: loadingLeagueOverview || refreshing,
    onRefresh: () => { void onRefresh(); },
  });


  // The market's order (best first) on the raw, non-league-adjusted player values: this view spans many leagues at
  // once, so no one league's scoring is applied. Until stage 29 of the Finder rework this was the user's Personal
  // rankings order, which was retired (the user's F5).
  const marketOrder = useMemo(() => {
    if (!players) return [];
    return Object.values(players)
      .filter((p) => ["QB", "RB", "WR", "TE"].includes(p.position) && (p.value ?? 0) > 0)
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
      .map((p) => p.player_id);
  }, [players]);

  useEffect(() => {
    if (
      !leagueOverviewLoaded &&
      !loadingLeagueOverview &&
      leagues.length > 0 &&
      user
    ) {
      loadLeagueOverview();
    }
  }, [
    leagueOverviewLoaded,
    loadingLeagueOverview,
    leagues.length,
    user,
    loadLeagueOverview,
  ]);

  const rows = useMemo<Row[]>(() => {
    if (!user) return [];
    const result: Row[] = [];
    for (const league of leagues) {
      const entry = leagueOverviewData[league.league_id];
      if (!entry) continue;
      const myRoster = entry.rosters.find((r) => r.owner_id === user.user_id);
      if (!myRoster) continue;

      // Counts and IR flags come from the same helper the To-Do hub's roster items use
      // (lib/helpers/rosterSlots.ts): IR-Eligible = eligible players still active while an IR
      // slot is open and their game hasn't kicked off; IR Stale = IR players Sleeper no longer
      // lists as eligible, with how many of them are locked until next week.
      const slots = getRosterSlotSummary(league, myRoster, players, scheduleByTeam);

      const leagueRosteredIds = new Set<string>();
      entry.rosters.forEach((r) => (r.players ?? []).forEach((pid) => leagueRosteredIds.add(pid)));
      const topFreeAgents = marketOrder.filter((id) => !leagueRosteredIds.has(id)).slice(0, 2);

      result.push({
        leagueId: league.league_id,
        leagueName: league.name,
        league,
        active: slots.active,
        ir: slots.ir,
        taxi: slots.taxi,
        unflaggedInjuries: slots.irEligibleIds.length,
        staleIR: slots.staleIrIds.length,
        staleIRLocked: slots.staleIrLockedIds.length,
        topFreeAgents,
      });
    }
    // The user's Sleeper order (N-16), as the sidebar lists them.
    const order = getSleeperLeagueOrder(leagues);
    result.sort((a, b) => (order.get(a.leagueId) ?? 0) - (order.get(b.leagueId) ?? 0));
    return result;
  }, [user, leagues, leagueOverviewData, players, marketOrder, scheduleByTeam]);

  const columns = useMemo((): Column<Row>[] => [
    {
      id: "league", label: "League", align: "left", firstDir: "asc", className: "max-w-[280px]",
      sortValue: (row) => row.leagueName.toLowerCase(),
      render: (row) => (
        <span className="flex min-w-0 items-center gap-2.5">
          <Avatar avatar={row.league.avatar} name={row.leagueName} size={26} />
          <button
            type="button"
            className="min-w-0 truncate text-left font-semibold text-ink hover:underline"
            onClick={() => { loadRoster(row.league); setLeagueHubTab("ROSTERS"); }}
            title={`Open ${row.leagueName}'s roster`}
          >
            {row.leagueName}
          </button>
        </span>
      ),
    },
    {
      id: "active", label: "Active", note: "Active roster spots filled, of the league's limit. Gold: a spot is open. Red: over the limit.",
      sortValue: (row) => (row.active.cap > 0 ? row.active.filled - row.active.cap : null),
      render: (row) => <Fill fill={row.active} openIsTodo />,
    },
    { id: "ir", label: "IR", sortValue: (row) => (row.ir.cap > 0 ? row.ir.filled - row.ir.cap : null), render: (row) => <Fill fill={row.ir} /> },
    { id: "taxi", label: "Taxi", sortValue: (row) => (row.taxi.cap > 0 ? row.taxi.filled - row.taxi.cap : null), render: (row) => <Fill fill={row.taxi} /> },
    {
      id: "irEligible", label: "IR-Eligible", name: "IR-eligible on the active roster",
      note: "IR-eligible players still on the active roster, with an IR spot open (move them to IR). Leaves out players whose game this week has kicked off: Sleeper locks them until the week turns over.",
      sortValue: (row) => row.unflaggedInjuries,
      render: (row) => row.unflaggedInjuries > 0 ? <span className="font-semibold text-gold">{row.unflaggedInjuries}</span> : <span className="text-ink-3">–</span>,
    },
    {
      id: "irStale", label: "IR Stale", name: "No longer IR-eligible",
      note: "Players in your IR spots whose status no longer qualifies for IR (Sleeper blocks moves until they come off). Locked: his game this week has kicked off, so he can't be moved until the week turns over.",
      sortValue: (row) => row.staleIR,
      render: (row) => row.staleIR > 0 ? (
        <span className="whitespace-nowrap font-semibold text-bad">
          {row.staleIR}
          {row.staleIRLocked > 0 && <span className="font-normal text-[12px] text-ink-3"> · {row.staleIRLocked} locked</span>}
        </span>
      ) : <span className="text-ink-3">–</span>,
    },
    {
      id: "freeAgents", label: "Top free agents", align: "left", className: "max-w-[320px]",
      note: "The two best players nobody in the league has, by market value.",
      render: (row) => row.topFreeAgents.length === 0 ? <span className="text-ink-3">–</span> : (
        <span className="flex min-w-0 flex-wrap gap-x-3">
          {row.topFreeAgents.map((id) => (
            <button key={id} type="button" className="truncate text-left text-ink-2 hover:text-white hover:underline" onClick={() => openPlayer(id)}>
              {players?.[id]?.full_name ?? id}
            </button>
          ))}
        </span>
      ),
    },
  ], [loadRoster, setLeagueHubTab, openPlayer, players]);

  if (!user || leagues.length === 0) {
    return (
      <div className="py-12 text-center text-sm text-ink-3">
        Connect a Sleeper account with leagues to see your Roster Overview.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-[13px] text-ink-3">
        Active, IR and taxi spots in every league, IR-eligible players still on your active roster, and IR players who&apos;ve lost their eligibility.
      </p>
      <DataTable
        id="roster-overview"
        label="Rosters in every league"
        rows={rows}
        rowKey={(row) => row.leagueId}
        columns={columns}
        sortedNote="In your Sleeper order"
        emptyText={leagueOverviewLoaded ? "No rosters loaded yet." : "Loading rosters…"}
      />
    </div>
  );
}

export default React.memo(RosterOverviewTab);
