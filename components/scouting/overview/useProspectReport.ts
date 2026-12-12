"use client";
import { useEffect, useMemo } from "react";
import type { ProspectWithStats } from "../../../lib/types";
import type { PffTotals } from "../../../lib/pff/totals";
import type { DraftPickRow } from "../../../lib/nflDraft";
import { pffPos } from "../../../lib/pff/stats";
import type { CompositePos } from "../../../lib/scouting/aeComposite";
import type { DynastyWeights } from "../../../lib/scouting/dynastyScore";
import { dynastyScores, isCompositePos, scoreViewsFrom, type ProspectScoresInput, type ScoreView } from "../../../lib/scouting/prospectScores";
import { roleDynastyScores, type RoleDynasty } from "../../../lib/scouting/roleDynasty";
import { consensusHistory, type ConsensusHistory, type ConsensusUpload } from "../../../lib/scouting/consensusHistory";
import { overviewPagesFor, percentileRanks, type OverviewPage } from "../../../lib/scouting/overviewStats";
import type { ProspectGameAlignmentRow } from "../../../lib/scouting/aggregateMerge";
import type { PlayerSharing } from "../shared/hooks/usePlayerShares";
import { useDynastyWeights, useProspectScores, type UseProspectScoresReturn } from "../shared/hooks/useProspectScores";
import { productionPage } from "./production";

/** Everything the report pages read, all from ScoutingHub (the Big Board's inputs). */
export interface OverviewData extends ProspectScoresInput {
  pffTotals?: Map<string, PffTotals>;
  /** Stored NFL draft results (useDraftPicks), for Dynasty+ rookie competition. */
  draftPicks?: readonly DraftPickRow[];
  loadPositionPlays: (pos: "RB" | "QB" | "TE") => void;
  /** Every position's plays have loaded, so the scores are final. */
  scoresReady: boolean;
  /** Which positions' plays have loaded (a position hub waits on its own). */
  playsLoaded?: { RB: boolean; QB: boolean; TE: boolean };
  /** The user's shared player pages (/player/{token}): the Overview's Share player page button. */
  playerSharing?: PlayerSharing;
  /** Each WR game's alignment over every snap (migration 060): the Closest prospects card's "where he lines up".
   *  Absent or empty: WRs are compared on their routes, targets and coverage alone. */
  gameAlignment?: readonly ProspectGameAlignmentRow[];
  /** The kept consensus big board uploads (migration 139): his rank's move on the Dynasty+ tile. */
  consensusUploads?: readonly ConsensusUpload[];
}

export interface UseProspectReportReturn {
  /** The prospect, once the hub's list has him. */
  p: ProspectWithStats | null;
  /** His position, when it's one the report covers. */
  pos: CompositePos | null;
  /** Every score, from the same hook as the Big Board. */
  scores: UseProspectScoresReturn;
  /** Live AE Scores (with the draft-day snapshot alongside for drafted classes). */
  views: Map<string, ScoreView>;
  /** The Dynasty weights saved on the Big Board. */
  weights: DynastyWeights;
  /** Overview page per prospect at his position, and their percentiles. */
  pages: Map<string, OverviewPage>;
  ranks: Map<string, Map<string, number>>;
  /** Production page (PFF numbers) per prospect at his position, and their percentiles. */
  production: Map<string, OverviewPage>;
  productionRanks: Map<string, Map<string, number>>;
  /** Dynasty by role (WR X / Z / Slot) per prospect: a pre-draft read, never ranked or sorted on. */
  roleDynasty: Map<string, RoleDynasty>;
  /** The hub's data, every position's plays included, has loaded. */
  ready: boolean;
  /** The hub's list of every prospect. */
  prospects: ProspectWithStats[];
  /** Every prospect's rank on each kept consensus upload (consensusHistory.ts). */
  consensus: ConsensusHistory;
}

/**
 * A prospect's report data: his scores (useProspectScores, so they match the
 * Big Board), his Overview and Production numbers, and the pools their
 * percentile chips rank against. Loads every position's plays on mount, since
 * the AE Score pools every position.
 */
export function useProspectReport(prospectId: string, data: OverviewData): UseProspectReportReturn {
  const { prospects, games, rbPlays, qbPlays, tePlays, pffTotals, loadPositionPlays, scoresReady } = data;

  useEffect(() => {
    loadPositionPlays("RB");
    loadPositionPlays("QB");
    loadPositionPlays("TE");
  }, [loadPositionPlays]);

  const scores = useProspectScores(data);
  const { weights } = useDynastyWeights();
  const p = useMemo(() => prospects.find((x) => x.id === prospectId) ?? null, [prospects, prospectId]);
  const pos = p && isCompositePos(p.position) ? p.position : null;

  const views = useMemo(
    () => scoreViewsFrom(prospects, scores.liveScores, "live", new Date()),
    [prospects, scores.liveScores],
  );

  // Dynasty by role reads every scored WR's Dynasty at the saved weights (the pool's spread).
  const roleDynasty = useMemo(() => {
    const dynasty = dynastyScores(prospects, views, scores.hsClass, weights);
    return roleDynastyScores(prospects, views, dynasty, scores.roleFits, scores.composite);
  }, [prospects, views, scores.hsClass, weights, scores.roleFits, scores.composite]);

  const pffVals = scores.pffVals;
  const pffGames = useMemo(
    () => new Map([...(pffTotals ?? new Map<string, PffTotals>())].map(([id, t]) => [id, t.games])),
    [pffTotals],
  );
  const pages = useMemo(
    () => overviewPagesFor({ prospectId, prospects, games, qbPlays, rbPlays, tePlays, pffVals, pffGames, qbFull: scores.qbFull }),
    [prospectId, prospects, games, qbPlays, rbPlays, tePlays, pffVals, pffGames, scores.qbFull],
  );
  const ranks = useMemo(() => percentileRanks(pages), [pages]);

  const position = p?.position ?? null;
  const production = useMemo(() => {
    const out = new Map<string, OverviewPage>();
    const pp = position ? pffPos(position) : null;
    if (!pp) return out;
    for (const x of prospects) if (x.position === position) out.set(x.id, productionPage(pp, pffVals.get(x.id) ?? {}));
    return out;
  }, [position, prospects, pffVals]);
  const productionRanks = useMemo(() => percentileRanks(production), [production]);

  const keptUploads = data.consensusUploads;
  const consensus = useMemo(() => consensusHistory(keptUploads ?? [], prospects), [keptUploads, prospects]);

  return { p, pos, scores, views, weights, pages, ranks, production, productionRanks, roleDynasty, ready: scoresReady, prospects, consensus };
}
