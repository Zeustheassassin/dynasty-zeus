"use client";
// What the four position hubs (QB, RB, WR, TE) share (site revamp R18): which prospect's page is open, and the
// Prospects tab's two views of a position, the list (ProspectsTable) and the data sheet, under one toolbar that
// starts with the position picker ScoutingHub hands down. Each hub keeps only what is its own: its charting board
// and its charted rates.
import { useCallback, useEffect, useState, startTransition, type ReactNode } from "react";
import dynamic from "next/dynamic";
import Segmented from "../../ui/Segmented";
import type { OverviewData } from "../overview/ProspectOverview";
import type { Prospect, ProspectWithStats } from "../../../lib/types";
import type { RolePos } from "../../../lib/scouting/roleFit";
import ProspectsTable, { type ProspectNumberColumn, type ProspectRateColumn, type ProspectsPosition } from "./ProspectsTable";

const ProspectRosterSheet = dynamic(() => import("../ProspectRosterSheet"), { ssr: false });

/** The props every position hub takes from ScoutingHub. */
export interface PositionHubProps {
  prospectsWithStats: ProspectWithStats[];
  loading: boolean;
  onAddProspect: (data: Omit<Prospect, "id" | "user_id" | "created_at" | "updated_at">) => Promise<void>;
  onDataChanged: () => void;
  draftYearFilter: number | null;
  setDraftYearFilter: (y: number | null) => void;
  navigateToProspect?: Prospect | null;
  /** With navigateToProspect: open his board on Chart Game with this game picked (Unwatched tab). */
  navigateToGameId?: string | null;
  onNavigated?: () => void;
  /** His board was closed with Back (ScoutingHub returns to the tab he was opened from). */
  onProspectClosed?: () => void;
  /** ScoutingHub's data for the board's Overview page (scores, percentiles). */
  overviewData: OverviewData;
  /** Charted games per prospect (the list's "6/8G"); null = unknown, logged only. */
  chartedGames: ReadonlyMap<string, number> | null;
  /** Ready-to-chart prospects' PFF grades (lib/scouting/readyToChart.ts), for the Rank sort. */
  readyGrades: ReadonlyMap<string, number | null> | null;
  /** The QB / RB / WR / TE picker, drawn at the start of the list's toolbar. */
  positionPicker?: ReactNode;
}

/**
 * The prospect whose page is open in a position hub: picked from the list, or handed over by ScoutingHub (the Big
 * Board, Chart Next, Unwatched, the previous / next buttons on another prospect's page).
 */
export function useOpenProspect({ navigateToProspect, navigateToGameId, onNavigated, onProspectClosed }: Pick<PositionHubProps, "navigateToProspect" | "navigateToGameId" | "onNavigated" | "onProspectClosed">) {
  const [selected, setSelected] = useState<Prospect | null>(null);
  // The game his board opens on (Unwatched tab); null = the board's usual start.
  const [startGameId, setStartGameId] = useState<string | null>(null);

  useEffect(() => {
    if (navigateToProspect) {
      startTransition(() => {
        setSelected(navigateToProspect);
        setStartGameId(navigateToGameId ?? null);
      });
      onNavigated?.();
    }
  }, [navigateToProspect, navigateToGameId, onNavigated]);

  /** His board's Back (the board reloads the hub on unmount if it wrote anything). */
  const close = useCallback(() => {
    setSelected(null);
    setStartGameId(null);
    onProspectClosed?.();
  }, [onProspectClosed]);

  return { selected, startGameId, open: setSelected, close };
}

type HubView = "list" | "roster";

/** A position's games logged, off the stats views. */
export const loggedTotalGames = (p: ProspectWithStats): number => p.total_games ?? 0;

/** The Prospects tab for one position with no prospect open: the list, or the data sheet. */
export function PositionHubViews({
  position, rolePos, prospects, rates, numbers, hub, onSelectProspect,
}: {
  position: ProspectsPosition;
  rolePos: RolePos;
  /** This position's prospects. */
  prospects: ProspectWithStats[];
  rates: readonly ProspectRateColumn[];
  numbers?: readonly ProspectNumberColumn[];
  hub: PositionHubProps;
  onSelectProspect: (p: Prospect) => void;
}) {
  const [view, setView] = useState<HubView>("list");
  const toolbar = (
    <>
      {hub.positionPicker}
      <Segmented
        label="List or data sheet"
        value={view}
        // Coming back from the sheet reloads the hub, so the list shows what was typed there.
        onChange={(v) => { if (v === "list" && view === "roster") hub.onDataChanged(); setView(v); }}
        options={[{ id: "list", label: "List" }, { id: "roster", label: "Data sheet" }]}
      />
    </>
  );

  if (view === "roster") {
    return (
      <div>
        <div className="mb-4 flex flex-wrap items-center gap-2.5">{toolbar}</div>
        <ProspectRosterSheet prospects={prospects} rolePos={rolePos} overviewData={hub.overviewData} onDataChanged={hub.onDataChanged} />
      </div>
    );
  }
  return (
    <ProspectsTable
      position={position}
      prospects={prospects}
      loading={hub.loading}
      toolbarStart={toolbar}
      loggedGames={loggedTotalGames}
      chartedGames={hub.chartedGames}
      readyGrades={hub.readyGrades}
      numbers={numbers}
      rates={rates}
      onSelectProspect={onSelectProspect}
      onAddProspect={hub.onAddProspect}
      onDataChanged={hub.onDataChanged}
      draftYearFilter={hub.draftYearFilter}
      setDraftYearFilter={hub.setDraftYearFilter}
    />
  );
}
