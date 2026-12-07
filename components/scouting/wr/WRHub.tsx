"use client";
import dynamic from "next/dynamic";
import type { ProspectWithStats } from "../../../lib/types";
import type { WRDifficultyModel } from "../../../lib/scouting/aggregateMerge";
import { PositionHubViews, useOpenProspect, type PositionHubProps } from "../shared/PositionHub";
import type { ProspectNumberColumn, ProspectRateColumn } from "../shared/ProspectsTable";
import type { PlayerSharing } from "../shared/hooks/usePlayerShares";

const PlayerChartingBoard = dynamic(() => import("./PlayerChartingBoard"), { ssr: false });

export interface WRHubProps extends PositionHubProps {
  /** The league WR model, for the charting board's per-game SAE badges. */
  wrModel: WRDifficultyModel;
  /** The user's shared player pages (/player/{token}), for the board's Charts tab. */
  playerSharing?: PlayerSharing;
}

// The list's own columns: routes charted, and how often he was open against each coverage.
const WR_NUMBERS: ProspectNumberColumn[] = [
  { id: "routes", label: "Routes", title: "Routes charted", read: (p) => p.total_routes },
];
const openVs = (cov: "man" | "press" | "zone", label: string): ProspectRateColumn => ({
  id: `open_${cov}`, label, title: `Open rate against ${label.toLowerCase()} coverage: routes open of routes run`,
  read: (p: ProspectWithStats) => { const c = p.coverage_stats?.[cov]; return c ? { made: c.open, count: c.count } : null; },
});
const WR_RATES: ProspectRateColumn[] = [openVs("man", "Man"), openVs("press", "Press"), openVs("zone", "Zone")];

export default function WRHub(props: WRHubProps) {
  const { prospectsWithStats, onDataChanged, overviewData, wrModel, playerSharing } = props;
  const page = useOpenProspect(props);
  const wrProspects = prospectsWithStats.filter((p) => p.position === "WR");

  if (page.selected) {
    return (
      <PlayerChartingBoard
        // A fresh board per prospect, so jumping straight to another one re-reads where he lines up.
        key={page.selected.id}
        prospect={page.selected}
        initialGameId={page.startGameId}
        onBack={page.close}
        onDataChanged={onDataChanged}
        overviewData={overviewData}
        allProspects={prospectsWithStats}
        wrModel={wrModel}
        playerSharing={playerSharing}
      />
    );
  }

  return <PositionHubViews position="WR" rolePos="WR" prospects={wrProspects} numbers={WR_NUMBERS} rates={WR_RATES} hub={props} onSelectProspect={page.open} />;
}
