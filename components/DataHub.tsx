"use client";
import Tabs from "./ui/Tabs";
import React from "react";
import dynamic from "next/dynamic";
import type { ShareEntry } from "./DataHub/dataHubTypes";
import type { DataHubTab } from "../app/hooks/useHubRouting";
import type { SleeperLeague, SleeperPlayer } from "../lib/types";
import type { DashboardLeagueEntry } from "../lib/types";
import type { LineupProjections } from "../app/hooks/useLineupProjections";
import type { PlayerStances, Stance } from "../lib/helpers/generator/stances";
import ModelMarketTab from "./DataHub/ModelMarketTab";
import ContractsTab from "./DataHub/ContractsTab";
import DepthChartsTab from "./DataHub/DepthChartsTab";
import MyPlayersTab from "./DataHub/MyPlayersTab";
import ErrorBanner from "./ErrorBanner";
import ErrorBoundary from "./ErrorBoundary";

// ============================================================
// Players (site revamp R10, 2026-12-03): one screen, five tabs.
//   My Players       My Shares and Roster Check as one table
//   Model vs Market  the model's rank beside the market's (the retired Rankings folded in here)
//   Projections      the Projections Hub, unchanged (all six of its tabs and the user's calls); its
//                    scoring follows the league picked in the sidebar
//   Contracts        NFL contracts for the coming season
//   Depth Charts     the user's own projected depth chart for next season (offseason depth chart plan D2,
//                    2026-12-13; editable, unlike the read-only Sleeper view R3 retired)
// R3 (2026-12-02) retired Rankings, Value Trends, Projections, Stat Detail, Depth Charts, League Mates and Compare.
// ============================================================

const ProjectionsHub = dynamic(() => import("./ProjectionsHub"), {
  ssr: false,
  loading: () => <div className="h-64 animate-pulse rounded-[14px] bg-card" />,
});

const TABS: readonly { id: DataHubTab; label: string }[] = [
  { id: "MY_PLAYERS", label: "My Players" },
  { id: "MODEL_MARKET", label: "Model vs Market" },
  { id: "PROJECTIONS", label: "Projections" },
  { id: "CONTRACTS", label: "Contracts" },
  { id: "DEPTH_CHARTS", label: "Depth Charts" },
];

interface DataHubProps {
  dataHubTab: DataHubTab;
  setDataHubTab: (tab: DataHubTab) => void;

  shares: Record<string, ShareEntry>;
  totalLeagues: number;
  loadingAllLeagueData: boolean;
  playerStances: PlayerStances;
  onSetPlayerStance: (playerId: string, stance: Stance | null) => void;

  calcValuesError: string | null;
  openPlayer: (id: string) => void;
  redraftError: string | null;

  // Model vs Market: 0 outside the regular season
  currentNflWeek: number;

  // Projections (the Projections Hub)
  leagues: SleeperLeague[];
  allLeagueData: DashboardLeagueEntry[];
  players: Record<string, SleeperPlayer>;
  selectedLeagueId: string | null;
  playerPageRequest: { id: string } | null;
  onPlayerPageTaken: () => void;
  lineupProjections?: LineupProjections;
}

function DataHub({
  dataHubTab, setDataHubTab,
  shares, totalLeagues, loadingAllLeagueData, playerStances, onSetPlayerStance,
  calcValuesError, openPlayer, redraftError,
  currentNflWeek,
  leagues, allLeagueData, players, selectedLeagueId, playerPageRequest, onPlayerPageTaken, lineupProjections,
}: DataHubProps) {
  return (
    <>
      <Tabs label="Players" className="mb-6" active={dataHubTab} onSelect={setDataHubTab} tabs={TABS} />

      {dataHubTab !== "PROJECTIONS" && (calcValuesError || redraftError) && (
        <div className="mb-4 space-y-2">
          <ErrorBanner message={calcValuesError} />
          <ErrorBanner message={redraftError} />
        </div>
      )}

      {dataHubTab === "MY_PLAYERS" && (
        <MyPlayersTab shares={shares} totalLeagues={totalLeagues} loading={loadingAllLeagueData}
          playerStances={playerStances} onSetPlayerStance={onSetPlayerStance} />
      )}

      {dataHubTab === "MODEL_MARKET" && (
        <ModelMarketTab shares={shares} totalLeagues={totalLeagues} currentNflWeek={currentNflWeek} openPlayer={openPlayer} />
      )}

      {dataHubTab === "PROJECTIONS" && (
        <ErrorBoundary label="Projections">
          <ProjectionsHub
            leagues={leagues}
            allLeagueData={allLeagueData}
            players={players}
            selectedLeagueId={selectedLeagueId}
            pageRequest={playerPageRequest}
            onPageRequestTaken={onPlayerPageTaken}
            lineupProjections={lineupProjections}
          />
        </ErrorBoundary>
      )}

      {dataHubTab === "CONTRACTS" && <ContractsTab shares={shares} openPlayer={openPlayer} />}

      {dataHubTab === "DEPTH_CHARTS" && (
        <ErrorBoundary label="Depth Charts">
          <DepthChartsTab players={players} shares={shares} openPlayer={openPlayer} />
        </ErrorBoundary>
      )}
    </>
  );
}

export default React.memo(DataHub);
