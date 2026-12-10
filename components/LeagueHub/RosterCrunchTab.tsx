"use client";
import { useRefreshSpot } from "../../lib/RefreshSpotContext";
import React, { useEffect, useMemo } from "react";
import { usePlayers } from "../../lib/PlayersContext";
import { useValues } from "../../lib/ValuesContext";
import { useDirectionOutlook } from "../../hooks/useLeagueDirections";
import { getSleeperLeagueOrder } from "../../lib/helpers/leagueOrder";
import { DANGER_CUSHION, getRosterCrunch, hasValues, type RosterCrunch } from "../../lib/helpers/rosterCrunch";
import { leagueValues } from "../../lib/helpers/scoringValue";
import DataTable, { type Column } from "../ui/DataTable";
import { Avatar } from "../ui/Media";
import type {
  SleeperLeague,
  SleeperUser,
  LeagueOverviewEntry,
  LeagueHubTab,
} from "../../lib/types";

interface RosterCrunchTabProps {
  leagues: SleeperLeague[];
  user: SleeperUser | null;
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  loadingLeagueOverview: boolean;
  leagueOverviewLoaded: boolean;
  loadLeagueOverview: () => Promise<void>;
  /** When the rosters were last read (the top bar's "Updated X ago"). */
  updatedAt?: number | null;
  onRefresh: () => Promise<void>;
  refreshing: boolean;
  loadRoster: (league: SleeperLeague) => void;
  setLeagueHubTab: (tab: LeagueHubTab) => void;
  openPlayer: (id: string) => void;
}

interface Row {
  league: SleeperLeague;
  crunch: RosterCrunch;
}

const ROUND_LABELS = ["1st", "2nd", "3rd", "4th", "5th", "6th"];

const WHERE_LABEL = { ACTIVE: "", IR: " · IR", TAXI: " · Taxi" } as const;

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** The whole count spelled out, shown on hover over the Cut number. */
function cutTitle({ active, ir, taxi, picks, taxiFillable, taxiShort, waiverRoomCut, mustCut }: RosterCrunch): string {
  const lines = [
    `${active.filled} active + ${ir.filled} IR + ${taxi.filled} taxi + ${plural(picks, "pick")} = ${active.filled + ir.filled + taxi.filled + picks}`,
    `Room next season: ${active.cap} active + ${taxiFillable} taxi = ${active.cap + taxiFillable}`,
  ];
  if (taxiShort > 0) {
    lines.push(`Taxi is ${taxiShort} short.`);
  }
  if (waiverRoomCut > 0) {
    lines.push(`Includes 1 extra cut to open a spot for a free agent rookie, or buy ${plural(taxiShort, "more pick")} instead.`);
  }
  lines.push(`${mustCut} must be cut or traded.`);
  return lines.join("\n");
}

function RosterCrunchTab({
  leagues,
  user,
  leagueOverviewData,
  loadingLeagueOverview,
  leagueOverviewLoaded,
  loadLeagueOverview,
  updatedAt = null,
  onRefresh,
  refreshing,
  loadRoster,
  setLeagueHubTab,
  openPlayer,
}: RosterCrunchTabProps) {
  const players = usePlayers();
  // Each league's list is read on that league's own values (leagueValues, the number its roster shows): the market's
  // values (the app loads them when this tab opens) and the model's next-season lines. Nothing is listed until both
  // are in, so a list never shows on the flat stand-in for a moment and then reorders.
  const { rawFcValues, rawRedraftValues, directionClock } = useValues();
  const { outlook, ready: linesReady } = useDirectionOutlook(directionClock.week);
  const marketIn = useMemo(() => hasValues(rawFcValues), [rawFcValues]);
  const valuesReady = marketIn && linesReady;
  // The top bar's refresh (site revamp R2).
  useRefreshSpot({
    id: "roster-crunch",
    label: "Re-read every league's rosters and picks",
    updatedAt,
    busy: loadingLeagueOverview || refreshing,
    onRefresh: () => { void onRefresh(); },
  });

  useEffect(() => {
    if (!leagueOverviewLoaded && !loadingLeagueOverview && leagues.length > 0 && user) {
      loadLeagueOverview();
    }
  }, [leagueOverviewLoaded, loadingLeagueOverview, leagues.length, user, loadLeagueOverview]);

  const rows = useMemo<Row[]>(() => {
    if (!user || !players || !valuesReady) return [];
    const order = getSleeperLeagueOrder(leagues);
    const result: Row[] = [];
    for (const league of leagues) {
      const entry = leagueOverviewData[league.league_id];
      const myRoster = entry?.rosters.find((r) => r.owner_id === user.user_id);
      if (!myRoster || !entry.tradedPicks || !entry.drafts) continue;
      const values = leagueValues({
        dynasty: rawFcValues, redraft: rawRedraftValues, players, league, rosterCount: entry.rosters.length, next: outlook?.next ?? null,
      }).dynasty;
      result.push({
        league,
        crunch: getRosterCrunch(league, myRoster, entry.rosters, entry.tradedPicks, entry.drafts, players, values, undefined, entry.startup),
      });
    }
    return result.sort((a, b) => (order.get(a.league.league_id) ?? 0) - (order.get(b.league.league_id) ?? 0));
  }, [user, players, valuesReady, rawFcValues, rawRedraftValues, outlook, leagues, leagueOverviewData]);

  const roundColumns = Math.max(0, ...rows.map((row) => row.crunch.picksByRound.length));
  const draftSeasons = new Set(rows.map((row) => row.crunch.draftSeason));
  const draftLabel = draftSeasons.size === 1 ? `${[...draftSeasons][0]} draft` : "the next draft";

  const columns: Column<Row>[] = [
    {
      id: "league", label: "League", align: "left", firstDir: "asc", className: "max-w-[260px]",
      sortValue: (row) => row.league.name.toLowerCase(),
      render: ({ league, crunch }) => (
        <span className="flex min-w-0 items-center gap-2.5">
          <Avatar avatar={league.avatar} name={league.name} size={26} />
          <button
            type="button"
            onClick={() => { loadRoster(league); setLeagueHubTab("ROSTERS"); }}
            title={`${crunch.draftSeason} draft. Open this league's roster.`}
            className="min-w-0 truncate text-left font-semibold text-ink hover:underline"
          >
            {league.name}
          </button>
        </span>
      ),
    },
    {
      id: "cut", label: "Cut", name: "Must cut or trade",
      note: "Players (and picks) to cut or trade to fit under the limit once IR players come back and the rookie class arrives. Tap a number for the count.",
      sortValue: (row) => row.crunch.mustCut,
      render: ({ crunch }) => (
        <span className={`font-semibold tabular-nums ${crunch.mustCut > 0 ? "text-bad" : "text-good"}`} title={cutTitle(crunch)}>
          {crunch.mustCut > 0 ? crunch.mustCut : "0, fits"}
        </span>
      ),
    },
    {
      id: "danger", label: `In danger (+${DANGER_CUSHION})`, name: "Players in danger", align: "left",
      note: `Who goes first, lowest value first, on each league's own values (its scoring counted). Red: must be cut or traded. Grey: the ${DANGER_CUSHION} next names. Everyone listed shows a Danger mark on the league's roster until their value lifts them off the list.`,
      sortValue: (row) => row.crunch.danger.length,
      render: ({ crunch }) => crunch.danger.length === 0 ? <span className="text-ink-3">–</span> : (
        <span className="flex flex-wrap gap-x-4 gap-y-1 py-1">
          {crunch.danger.map((entry) => (
            <span key={entry.playerId} className="inline-flex flex-col leading-tight">
              <button
                type="button"
                onClick={() => openPlayer(entry.playerId)}
                className={`text-left font-semibold hover:underline ${entry.cushion ? "text-ink-2" : "text-bad"}`}
              >
                {players?.[entry.playerId]?.full_name ?? entry.playerId}
              </button>
              <span className="text-[12px] text-ink-3">
                {players?.[entry.playerId]?.position} · {entry.value.toLocaleString()}{WHERE_LABEL[entry.where]}
              </span>
            </span>
          ))}
        </span>
      ),
    },
    {
      id: "picks", label: "Picks", name: `Picks in ${draftLabel}`,
      note: `Your picks in ${draftLabel}, every round; Expanded shows them round by round.`,
      sortValue: (row) => row.crunch.picks,
      render: ({ crunch }) => <span className="tabular-nums text-ink-2">{crunch.picks}</span>,
    },
    ...ROUND_LABELS.slice(0, roundColumns).map((label, i): Column<Row> => ({
      id: `round${i + 1}`, label, name: `${label} round picks`, core: false,
      sortValue: (row) => row.crunch.picksByRound[i] ?? null,
      render: ({ crunch }) => {
        const count = crunch.picksByRound[i];
        return count === undefined ? <span className="text-ink-3">N/A</span> : <span className={count === 0 ? "text-ink-3" : "text-ink-2"}>{count}</span>;
      },
    })),
    {
      id: "taxi", label: "Taxi", name: "Taxi spots",
      note: "Taxi spots next season. Short: spots the roster and picks can't fill without a free agent. Aging off: on taxi now but past the league's experience limit next season, so they must be activated.",
      sortValue: (row) => row.crunch.taxi.cap,
      render: ({ crunch }) => (
        <span
          className="whitespace-nowrap tabular-nums text-ink-2"
          title={crunch.taxiAgingOff.length > 0 ? `Past the limit next season, must be activated: ${crunch.taxiAgingOff.map((id) => players?.[id]?.full_name ?? id).join(", ")}` : undefined}
        >
          {crunch.taxi.cap}
          {crunch.taxiShort > 0 && <span className="ml-1.5 text-[12px] font-semibold text-gold">{crunch.taxiShort} short</span>}
          {crunch.taxiAgingOff.length > 0 && <span className="ml-1.5 text-[12px] text-ink-3">{crunch.taxiAgingOff.length} aging off</span>}
        </span>
      ),
    },
    {
      id: "rookiesOnly", label: "Rookies only", core: false,
      note: "Sleeper's Allow Non-Rookies For Taxi turned off: a player on taxi can stay until the limit, but only a rookie can be added.",
      sortValue: (row) => (row.crunch.rookiesOnly ? 1 : 0),
      render: ({ crunch }) => crunch.rookiesOnly ? <span className="font-semibold text-ink">Yes</span> : <span className="text-ink-3">No</span>,
    },
    {
      id: "expLimit", label: "Exp limit", name: "Taxi experience limit", core: false,
      note: "Sleeper's Taxi Squad Years Experience Limit: a player past it must be activated.",
      sortValue: (row) => (row.crunch.taxiYearsLimit === 0 ? 99 : row.crunch.taxiYearsLimit),
      render: ({ crunch }) => <span className="whitespace-nowrap text-ink-2">{crunch.taxiYearsLimit === 0 ? "No max" : plural(crunch.taxiYearsLimit, "yr")}</span>,
    },
  ];

  if (!user || leagues.length === 0) {
    return (
      <div className="py-12 text-center text-sm text-ink-3">
        Connect a Sleeper account with leagues to see your Roster Crunch.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-[13px] text-ink-3">
        Who has to go once IR players come back and your next rookie class arrives, lowest value first. Year round.
      </p>
      <DataTable
        id="roster-crunch"
        label="Roster crunch in every league"
        rows={rows}
        rowKey={(row) => row.league.league_id}
        columns={columns}
        sortedNote="In your Sleeper order"
        emptyText={loadingLeagueOverview || !valuesReady ? "Loading rosters and values…" : "No rosters loaded yet."}
      />
    </div>
  );
}

export default React.memo(RosterCrunchTab);
