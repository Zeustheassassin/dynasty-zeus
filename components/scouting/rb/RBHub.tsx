"use client";
import { useMemo } from "react";
import dynamic from "next/dynamic";
import type { ScoutingGame, RBPlay, RBRunTypeStat } from "../../../lib/types";
import { PositionHubViews, useOpenProspect, type PositionHubProps } from "../shared/PositionHub";
import type { ProspectRateColumn } from "../shared/ProspectsTable";

type RBRunTypeKey = "outside_zone" | "inside_zone" | "outside_man_gap" | "inside_man_gap";
const RUN_TYPE_COLS: { key: RBRunTypeKey; label: string }[] = [
  { key: "outside_zone",    label: "Out Zone" },
  { key: "inside_zone",     label: "In Zone" },
  { key: "outside_man_gap", label: "Out Gap" },
  { key: "inside_man_gap",  label: "In Gap" },
];

const RBChartingBoard = dynamic(() => import("./RBChartingBoard"), { ssr: false });

export interface RBHubProps extends PositionHubProps {
  games: ScoutingGame[];
  rbPlays: RBPlay[];
  rbRunTypeStatsByProspect: Map<string, Record<RBRunTypeKey, RBRunTypeStat>>;
}

export default function RBHub(props: RBHubProps) {
  const { prospectsWithStats, onDataChanged, overviewData, games, rbPlays, rbRunTypeStatsByProspect } = props;
  const page = useOpenProspect(props);
  const rbProspects = prospectsWithStats.filter((p) => p.position === "RB");

  // The list's own columns: his success rate on each run scheme.
  const rates = useMemo<ProspectRateColumn[]>(() => RUN_TYPE_COLS.map(({ key, label }) => ({
    id: `run_${key}`, label, title: `Success rate on ${label.toLowerCase()} runs: successful runs of runs charted`,
    read: (p) => { const s = rbRunTypeStatsByProspect.get(p.id)?.[key]; return s ? { made: s.success, count: s.count } : null; },
  })), [rbRunTypeStatsByProspect]);

  if (page.selected) {
    return (
      <RBChartingBoard
        // A fresh board per prospect, so stepping to the next one (his page's previous / next) starts clean.
        key={page.selected.id}
        prospect={page.selected}
        initialGameId={page.startGameId}
        onBack={page.close}
        onDataChanged={onDataChanged}
        overviewData={overviewData}
        allProspects={rbProspects}
        allGames={games}
        leaguePlays={rbPlays}
      />
    );
  }

  return <PositionHubViews position="RB" rolePos="RB" prospects={rbProspects} rates={rates} hub={props} onSelectProspect={page.open} />;
}
