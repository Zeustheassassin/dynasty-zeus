"use client";
// The grading report, its chance checks and the Due now list built from them (site revamp R16): one hook for the
// two places that need them, Analysis → Grading checks (the report's tables, each tag's place against the bar) and
// the Due now tab (the dated checks plus the data checks, which read the same report and chance results).
//
// Only one of the two is on screen at a time, so the background chance checks (useChanceChecks.ts) run once, and
// a finished check is kept in this browser either way.
import { useMemo } from "react";
import type { Prospect, QBPlay, RBPlay, ScoutingGame, TEPlay } from "../../../lib/types";
import { buildGradingReport, chanceJobs, type GradingReport } from "../../../lib/scouting/gradingChecks";
import type { GradingData } from "../../../lib/scouting/aeComponents";
import type { ProspectGameRouteCellsRow } from "../../../lib/scouting/aggregateMerge";
import { dataItems, type ChanceResults, type DueItem, type DueMarks } from "../../../lib/scouting/dueNow";
import { useChanceChecks } from "./useChanceChecks";

export interface GradingInputs {
  prospects: Prospect[];
  games: ScoutingGame[];
  qbPlays: QBPlay[];
  rbPlays: RBPlay[];
  tePlays: TEPlay[];
  gameRouteCells: ProspectGameRouteCellsRow[] | null;
  gradingData: GradingData;
  /** The RB / QB / TE plays have all loaded, so the chance checks and the data checks can run. */
  playsReady: boolean;
}

/** The chance checks so far, and whether more are coming: the plays are still loading, or checks are still running. */
export interface ChanceView { results: ChanceResults; state: "loading" | "running" | "idle" }

const NO_MARKS: DueMarks = new Map();

export function useGradingDue(input: GradingInputs & {
  /** The dated checks (ScoutingHub, lib/scouting/dueNow.ts calendarItems and sleeperLinkItems). */
  dueCalendar: readonly DueItem[];
  dueMarks: DueMarks | null;
}): { report: GradingReport; chance: ChanceView; pending: number; dueItems: DueItem[] } {
  const { prospects, games, qbPlays, rbPlays, tePlays, gameRouteCells, gradingData, playsReady, dueCalendar, dueMarks } = input;
  const report = useMemo(
    () => buildGradingReport({ prospects, games, qbPlays, rbPlays, tePlays, gameRouteCells, gradingData }),
    [prospects, games, qbPlays, rbPlays, tePlays, gameRouteCells, gradingData],
  );
  // The chance check for every tag and sub-route that's off and better held out in most folds: the slow part of
  // the bar, run in the background.
  const jobs = useMemo(
    () => (playsReady ? chanceJobs({ prospects, games, qbPlays, rbPlays, tePlays, gameRouteCells, gradingData }, report) : []),
    [playsReady, prospects, games, qbPlays, rbPlays, tePlays, gameRouteCells, gradingData, report],
  );
  const checks = useChanceChecks(jobs);
  const chance = useMemo<ChanceView>(
    () => ({ results: checks.results, state: !playsReady ? "loading" : checks.pending > 0 ? "running" : "idle" }),
    [checks.results, checks.pending, playsReady],
  );
  // The data checks read the plays, so they wait for all three positions'.
  const dueItems = useMemo(
    () => [
      ...dueCalendar,
      ...(playsReady
        ? dataItems({ report, games, qbPlays, rbPlays, tePlays, routeTagCells: gradingData.routeTagCells, chance: checks.results }, dueMarks ?? NO_MARKS)
        : []),
    ],
    [dueCalendar, playsReady, report, games, qbPlays, rbPlays, tePlays, gradingData.routeTagCells, dueMarks, checks.results],
  );
  return { report, chance, pending: checks.pending, dueItems };
}
