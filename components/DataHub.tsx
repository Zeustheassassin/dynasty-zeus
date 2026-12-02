"use client";
import Tabs from "./ui/Tabs";
import React from "react";
import type { ShareEntry } from "./DataHub/dataHubTypes";
import type { DataHubTab } from "../app/hooks/useHubRouting";
import ModelMarketTab from "./DataHub/ModelMarketTab";
import ContractsTab from "./DataHub/ContractsTab";
import MySharesTab from "./DataHub/MySharesTab";
import RosterOwnershipTab from "./DataHub/RosterOwnershipTab";
import ErrorBanner from "./ErrorBanner";

// The site revamp's R3 (2026-12-02) retired Rankings, Value Trends (its trade suggestions and Save snapshot; the
// daily value history keeps collecting), Projections, Stat Detail (with its Export CSV), Depth Charts, League Mates
// and Compare. R10 rebuilds the four left as the Players screen.

interface DataHubProps {
  // Navigation
  dataHubTab: DataHubTab;
  setDataHubTab: (tab: DataHubTab) => void;

  shares: Record<string, ShareEntry>;
  totalLeagues: number;

  // Roster Ownership Check tab
  loadingAllLeagueData: boolean;
  shareSearch: string;
  setShareSearch: (s: string) => void;
  sharePosition: string;
  setSharePosition: (pos: string) => void;

  calcValuesError: string | null;
  openPlayer: (id: string) => void;
  redraftError: string | null;

  // Model vs Market: 0 outside the regular season
  currentNflWeek: number;
}

// ── Component ──────────────────────────────────────────────────────────────
function DataHub({
  dataHubTab, setDataHubTab,
  shares, totalLeagues,
  loadingAllLeagueData, shareSearch, setShareSearch, sharePosition, setSharePosition,
  calcValuesError, openPlayer, redraftError,
  currentNflWeek,
}: DataHubProps) {
  return (
    <>
      {/* Sub-tabs: the one tab style (site revamp R2) */}
      <Tabs
        label="Player data"
        className="mb-6"
        active={dataHubTab}
        onSelect={setDataHubTab}
        tabs={([
          ["MY_SHARES", "My Shares"], ["ROSTER_CHECK", "Roster Check"],
          ["MODEL_MARKET", "Model vs Market"], ["CONTRACTS", "Contracts"],
        ] as const).map(([id, label]) => ({ id, label }))}
      />

      {(calcValuesError || redraftError) && (
        <div className="mb-4 space-y-2">
          <ErrorBanner message={calcValuesError} />
          <ErrorBanner message={redraftError} />
        </div>
      )}

      {dataHubTab === "MODEL_MARKET" && (
        <ModelMarketTab shares={shares} totalLeagues={totalLeagues} currentNflWeek={currentNflWeek} openPlayer={openPlayer} />
      )}

      {dataHubTab === "CONTRACTS" && <ContractsTab shares={shares} openPlayer={openPlayer} />}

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
    </>
  );
}

export default React.memo(DataHub);
