"use client";
import { useMemo } from "react";
import dynamic from "next/dynamic";
import type { ScoutingGame, TEPlay, CoverageStat, TEBlockStat } from "../../../lib/types";
import { PositionHubViews, useOpenProspect, type PositionHubProps } from "../shared/PositionHub";
import type { ProspectRateColumn } from "../shared/ProspectsTable";

type TECoverageKey = "man" | "zone" | "press" | "double";
type TEBlockKey = "inline" | "movement";
const COVERAGE_COLS: { key: TECoverageKey; label: string }[] = [
  { key: "man",   label: "Man" },
  { key: "press", label: "Press" },
  { key: "zone",  label: "Zone" },
];
const BLOCK_COLS: { key: TEBlockKey; label: string }[] = [
  { key: "inline",   label: "Inline" },
  { key: "movement", label: "Move" },
];

const TEChartingBoard = dynamic(() => import("./TEChartingBoard"), { ssr: false });

export interface TEHubProps extends PositionHubProps {
  games: ScoutingGame[];
  tePlays: TEPlay[];
  teCoverageStatsByProspect: Map<string, Record<TECoverageKey, CoverageStat>>;
  teBlockStatsByProspect: Map<string, Record<TEBlockKey, TEBlockStat>>;
}

export default function TEHub(props: TEHubProps) {
  const { prospectsWithStats, onDataChanged, overviewData, games, tePlays, teCoverageStatsByProspect, teBlockStatsByProspect } = props;
  const page = useOpenProspect(props);
  const teProspects = prospectsWithStats.filter((p) => p.position === "TE");

  // The list's own columns: how often he was open against each coverage, then his blocking by alignment.
  const rates = useMemo<ProspectRateColumn[]>(() => [
    ...COVERAGE_COLS.map(({ key, label }): ProspectRateColumn => ({
      id: `open_${key}`, label, title: `Open rate against ${label.toLowerCase()} coverage: routes open of routes run`,
      read: (p) => { const s = teCoverageStatsByProspect.get(p.id)?.[key]; return s ? { made: s.open, count: s.count } : null; },
    })),
    ...BLOCK_COLS.map(({ key, label }): ProspectRateColumn => ({
      id: `block_${key}`, label, title: `Blocking success ${key === "inline" ? "in line" : "on the move"}: successful blocks of blocks charted`,
      read: (p) => { const s = teBlockStatsByProspect.get(p.id)?.[key]; return s ? { made: s.success, count: s.count } : null; },
    })),
  ], [teCoverageStatsByProspect, teBlockStatsByProspect]);

  if (page.selected) {
    return (
      <TEChartingBoard
        // A fresh board per prospect, so jumping straight to another one re-reads where he lines up.
        key={page.selected.id}
        prospect={page.selected}
        initialGameId={page.startGameId}
        onBack={page.close}
        onDataChanged={onDataChanged}
        overviewData={overviewData}
        allProspects={teProspects}
        allGames={games}
        leaguePlays={tePlays}
      />
    );
  }

  return <PositionHubViews position="TE" rolePos="TE" prospects={teProspects} rates={rates} hub={props} onSelectProspect={page.open} />;
}
