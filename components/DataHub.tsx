"use client";
import React, { useState } from "react";
import type {
  SleeperLeague, SleeperUser, ProjectionRow, LeagueMateStatEntry, HistoricalSnapshot,
} from "../lib/types";
import type { ShareEntry, ExposureData } from "./DataHub/dataHubTypes";
import RankingsTab from "./DataHub/RankingsTab";
import ValueTrendsTab from "./DataHub/ValueTrendsTab";
import ModelMarketTab from "./DataHub/ModelMarketTab";
import ProjectionsTab from "./DataHub/ProjectionsTab";
import StatProjectionsTab from "./DataHub/StatProjectionsTab";
import LeaguematesTab from "./DataHub/LeaguematesTab";
import DepthChartsTab from "./DataHub/DepthChartsTab";
import ContractsTab from "./DataHub/ContractsTab";
import MySharesTab from "./DataHub/MySharesTab";
import RosterOwnershipTab from "./DataHub/RosterOwnershipTab";
import CompareTab from "./DataHub/CompareTab";
import ErrorBanner from "./ErrorBanner";
import { ACCENT_CLASSES } from "../lib/uiTheme";

// ── Local types ─────────────────────────────────────────────────────────────
// BUY_LOW is no longer a top-level tab — it's a view inside VALUE_TRENDS now
// (same treatment MARKET_PULSE already got), to cut down top-level sub-tabs.
type DataHubTabId = "RANKINGS" | "MODEL_MARKET" | "VALUE_TRENDS" | "PROJECTIONS" | "STAT_PROJECTIONS" | "LEAGUEMATES" | "DEPTH_CHARTS" | "CONTRACTS" | "MY_SHARES" | "ROSTER_CHECK" | "COMPARE";

interface DataHubProps {
  // Navigation
  dataHubTab: DataHubTabId;
  setDataHubTab: (tab: DataHubTabId) => void;

  shares: Record<string, ShareEntry>;
  totalLeagues: number;

  // Roster Ownership Check tab
  loadingAllLeagueData: boolean;
  shareSearch: string;
  setShareSearch: (s: string) => void;
  sharePosition: string;
  setSharePosition: (pos: string) => void;

  // Dynasty/Redraft rankings
  loadingCalcValues: boolean;
  calcValuesError: string | null;
  personalOrdering: string[];
  savePersonalOrdering: (next: string[]) => void;
  setPlayerProfileId: (id: string | null) => void;
  loadingRedraft: boolean;
  redraftError: string | null;

  // Projections tab
  projectionData: ProjectionRow[];
  setProjectionData: React.Dispatch<React.SetStateAction<ProjectionRow[]>>;
  projectionPosFilter: string;
  setProjectionPosFilter: (pos: string) => void;
  projectionWeek: number;
  setProjectionWeek: (week: number) => void;
  setProjectionLoaded: (loaded: boolean) => void;
  loadProjections: (week: number | "season", extraSources?: string[]) => void;
  projectionSeasonYear: number | null;
  projectionSourceStatus: Record<string, boolean>;
  loadingProjections: boolean;
  projectionUsesSeasonFallback: boolean;
  enabledExtraSources: string[];
  toggleExtraSource: (id: string) => void;

  // League mate stats tab
  leagues: SleeperLeague[];
  user: SleeperUser | null;
  // League mate exposure drill-down
  loadUserExposure: (userId: string) => void;
  selectedUserId: string | null;
  externalShares: ExposureData | null;
  loadingShares: boolean;

  // Value trends
  historicalSnapshot: HistoricalSnapshot | null;
  onSaveSnapshot: () => Promise<void>;

  // Model vs Market: 0 outside the regular season
  currentNflWeek: number;
}

// ── Component ──────────────────────────────────────────────────────────────
function DataHub({
  dataHubTab, setDataHubTab,
  shares, totalLeagues,
  loadingAllLeagueData, shareSearch, setShareSearch, sharePosition, setSharePosition,
  loadingCalcValues, calcValuesError,
  personalOrdering, savePersonalOrdering, setPlayerProfileId,
  loadingRedraft, redraftError,
  projectionData, setProjectionData, projectionPosFilter, setProjectionPosFilter,
  projectionWeek, setProjectionWeek, setProjectionLoaded, loadProjections,
  projectionSeasonYear, projectionSourceStatus, loadingProjections, projectionUsesSeasonFallback,
  enabledExtraSources, toggleExtraSource,
  leagues, user,
  loadUserExposure, selectedUserId, externalShares, loadingShares,
  historicalSnapshot, onSaveSnapshot,
  currentNflWeek,
}: DataHubProps) {
  const [dynastyRankPos, setDynastyRankPos] = useState("ALL");
  const [leagueMateStats, setLeagueMateStats] = useState<LeagueMateStatEntry[]>([]);
  const [leagueMateStatsLoaded, setLeagueMateStatsLoaded] = useState(false);
  const [loadingLeagueMateStats, setLoadingLeagueMateStats] = useState(false);
  const [leagueMateSearch, setLeagueMateSearch] = useState("");
  const [leagueMateSort, setLeagueMateSort] = useState<"name" | "total" | "bestball" | "shared">("total");
  return (
    <>
      {/* Sub-tab nav */}
      <nav aria-label="Data Hub" className="flex justify-center border-b border-slate-800 mb-6">
        <div className="flex justify-center gap-1 sm:gap-3 lg:gap-5 text-center flex-wrap">
          {(["MY_SHARES", "ROSTER_CHECK", "RANKINGS", "MODEL_MARKET", "VALUE_TRENDS", "PROJECTIONS", "STAT_PROJECTIONS", "DEPTH_CHARTS", "CONTRACTS", "LEAGUEMATES", "COMPARE"] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setDataHubTab(tab)}
              className={`pb-2 px-1 text-xs sm:text-sm font-semibold transition whitespace-nowrap ${
                dataHubTab === tab
                  ? `border-b-2 border-blue-400 ${ACCENT_CLASSES.text}`
                  : "text-slate-400 hover:text-white"
              }`}
            >
              {tab === "RANKINGS" ? "Rankings" :
               tab === "MODEL_MARKET" ? "Model vs Market" :
               tab === "VALUE_TRENDS" ? "Value Trends" :
               tab === "PROJECTIONS" ? "Projections" :
               tab === "STAT_PROJECTIONS" ? "Stat Detail" :
               tab === "LEAGUEMATES" ? "League Mates" :
               tab === "DEPTH_CHARTS" ? "Depth Charts" :
               tab === "CONTRACTS" ? "Contracts" :
               tab === "MY_SHARES" ? "My Shares" :
               tab === "ROSTER_CHECK" ? "Roster Check" :
               "Compare"}
            </button>
          ))}
        </div>
      </nav>

      {(calcValuesError || redraftError) && (
        <div className="mb-4 space-y-2">
          <ErrorBanner message={calcValuesError} />
          <ErrorBanner message={redraftError} />
        </div>
      )}

      {dataHubTab === "RANKINGS" && (
        <RankingsTab
          dynastyRankPos={dynastyRankPos}
          setDynastyRankPos={setDynastyRankPos}
          loadingCalcValues={loadingCalcValues}
          loadingRedraft={loadingRedraft}
          personalOrdering={personalOrdering}
          savePersonalOrdering={savePersonalOrdering}
          setPlayerProfileId={setPlayerProfileId}
          shares={shares}
          historicalSnapshot={historicalSnapshot}
        />
      )}

      {dataHubTab === "VALUE_TRENDS" && (
        <ValueTrendsTab
          historicalSnapshot={historicalSnapshot}
          onSaveSnapshot={onSaveSnapshot}
          shares={shares}
          user={user}
        />
      )}

      {dataHubTab === "MODEL_MARKET" && (
        <ModelMarketTab shares={shares} totalLeagues={totalLeagues} currentNflWeek={currentNflWeek} setPlayerProfileId={setPlayerProfileId} />
      )}

      {dataHubTab === "PROJECTIONS" && (
        <ProjectionsTab
          projectionData={projectionData}
          setProjectionData={setProjectionData}
          projectionPosFilter={projectionPosFilter}
          setProjectionPosFilter={setProjectionPosFilter}
          projectionWeek={projectionWeek}
          setProjectionWeek={setProjectionWeek}
          setProjectionLoaded={setProjectionLoaded}
          loadProjections={loadProjections}
          projectionSeasonYear={projectionSeasonYear}
          projectionSourceStatus={projectionSourceStatus}
          loadingProjections={loadingProjections}
          projectionUsesSeasonFallback={projectionUsesSeasonFallback}
          enabledExtraSources={enabledExtraSources}
          toggleExtraSource={toggleExtraSource}
          user={user}
        />
      )}

      {dataHubTab === "STAT_PROJECTIONS" && (
        <StatProjectionsTab
          projectionData={projectionData}
          projectionSeasonYear={projectionSeasonYear}
          projectionWeek={projectionWeek}
          loadingProjections={loadingProjections}
        />
      )}

      {dataHubTab === "LEAGUEMATES" && (
        <LeaguematesTab
          leagueMateStats={leagueMateStats}
          setLeagueMateStats={setLeagueMateStats}
          leagueMateStatsLoaded={leagueMateStatsLoaded}
          setLeagueMateStatsLoaded={setLeagueMateStatsLoaded}
          loadingLeagueMateStats={loadingLeagueMateStats}
          setLoadingLeagueMateStats={setLoadingLeagueMateStats}
          leagueMateSearch={leagueMateSearch}
          setLeagueMateSearch={setLeagueMateSearch}
          leagueMateSort={leagueMateSort}
          setLeagueMateSort={setLeagueMateSort}
          loadUserExposure={loadUserExposure}
          selectedUserId={selectedUserId}
          externalShares={externalShares}
          loadingShares={loadingShares}
          leagues={leagues}
          user={user}
        />
      )}

      {dataHubTab === "DEPTH_CHARTS" && <DepthChartsTab />}

      {dataHubTab === "CONTRACTS" && <ContractsTab shares={shares} setPlayerProfileId={setPlayerProfileId} />}

      {dataHubTab === "MY_SHARES" && <MySharesTab shares={shares} totalLeagues={totalLeagues} />}

      {dataHubTab === "ROSTER_CHECK" && (
        <RosterOwnershipTab
          shares={shares}
          loading={loadingAllLeagueData}
          search={shareSearch}
          setSearch={setShareSearch}
          position={sharePosition}
          setPosition={setSharePosition}
        />
      )}

      {dataHubTab === "COMPARE" && <CompareTab setPlayerProfileId={setPlayerProfileId} />}
    </>
  );
}

export default React.memo(DataHub);
