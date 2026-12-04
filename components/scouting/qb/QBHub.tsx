"use client";
import { useMemo } from "react";
import dynamic from "next/dynamic";
import type { ScoutingGame, QBDepthZoneStat } from "../../../lib/types";
import { PositionHubViews, useOpenProspect, type PositionHubProps } from "../shared/PositionHub";
import type { ProspectRateColumn } from "../shared/ProspectsTable";

type QBZoneKey = "short" | "mid" | "deep";
const ZONE_COLS: { key: QBZoneKey; label: string }[] = [
  { key: "short", label: "Short" },
  { key: "mid",   label: "Mid" },
  { key: "deep",  label: "Deep" },
];

const QBChartingBoard = dynamic(() => import("./QBChartingBoard"), { ssr: false });

export interface QBHubProps extends PositionHubProps {
  games: ScoutingGame[];
  qbDepthZoneStatsByProspect: Map<string, Record<QBZoneKey, QBDepthZoneStat>>;
}

export default function QBHub(props: QBHubProps) {
  const { prospectsWithStats, onDataChanged, overviewData, games, qbDepthZoneStatsByProspect } = props;
  const page = useOpenProspect(props);
  const qbProspects = useMemo(() => prospectsWithStats.filter((p) => p.position === "QB"), [prospectsWithStats]);

  // The list's own columns: how often his throws were on target at each depth.
  const rates = useMemo<ProspectRateColumn[]>(() => ZONE_COLS.map(({ key, label }) => ({
    id: `zone_${key}`, label, title: `On-target rate on ${label.toLowerCase()} throws: on target of throws charted`,
    read: (p) => { const s = qbDepthZoneStatsByProspect.get(p.id)?.[key]; return s ? { made: s.onTarget, count: s.count } : null; },
  })), [qbDepthZoneStatsByProspect]);

  if (page.selected) {
    return (
      <QBChartingBoard
        // A fresh board per prospect, so stepping to the next one (his page's previous / next) starts clean.
        key={page.selected.id}
        prospect={page.selected}
        initialGameId={page.startGameId}
        onBack={page.close}
        onDataChanged={onDataChanged}
        overviewData={overviewData}
        allProspects={qbProspects}
        allGames={games}
      />
    );
  }

  return <PositionHubViews position="QB" rolePos="QB" prospects={qbProspects} rates={rates} hub={props} onSelectProspect={page.open} />;
}
