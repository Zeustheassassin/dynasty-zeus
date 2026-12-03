"use client";
// Scouting → Due now (site revamp R16): its own tab beside Chart Next, where it used to sit three clicks deep under
// Analysis → Grading checks. The dated checks come from ScoutingHub; the data checks read the RB / QB / TE plays and
// the grading report (useGradingDue.ts), so the plays load when this tab opens, as they did for Grading checks.
import { useEffect } from "react";
import type { Prospect, QBPlay, RBPlay, ScoutingGame, TEPlay } from "../../../lib/types";
import type { LoadPositionPlaysFn } from "../../ScoutingHub";
import type { GradingData } from "../../../lib/scouting/aeComponents";
import type { ProspectGameRouteCellsRow } from "../../../lib/scouting/aggregateMerge";
import type { DueItem, DueMarks } from "../../../lib/scouting/dueNow";
import DueNowList, { type DueMarksState } from "./DueNowList";
import { useGradingDue } from "./useGradingDue";

interface Props {
  prospects: Prospect[];
  games: ScoutingGame[];
  qbPlays: QBPlay[];
  rbPlays: RBPlay[];
  tePlays: TEPlay[];
  gameRouteCells: ProspectGameRouteCellsRow[] | null;
  gradingData: GradingData;
  loadPositionPlays: LoadPositionPlaysFn;
  playsReady: boolean;
  dueCalendar: readonly DueItem[];
  dueMarks: DueMarks | null;
  dueMarksState: DueMarksState;
  onMarkDue: (key: string, cycle: string, value: string | null) => Promise<string | null>;
  onUnmarkDue: (key: string, cycle: string) => Promise<string | null>;
}

export default function DueNowTab({
  prospects, games, qbPlays, rbPlays, tePlays, gameRouteCells, gradingData, loadPositionPlays, playsReady,
  dueCalendar, dueMarks, dueMarksState, onMarkDue, onUnmarkDue,
}: Props) {
  // The data checks wait for all three positions' plays (one fetch each a hub load; a no-op once loaded).
  useEffect(() => {
    loadPositionPlays("RB");
    loadPositionPlays("QB");
    loadPositionPlays("TE");
  }, [loadPositionPlays]);
  const { dueItems, pending } = useGradingDue({
    prospects, games, qbPlays, rbPlays, tePlays, gameRouteCells, gradingData, playsReady, dueCalendar, dueMarks,
  });
  return <DueNowList items={dueItems} dataReady={playsReady} marksState={dueMarksState} onMark={onMarkDue} onUnmark={onUnmarkDue} checking={pending} />;
}
