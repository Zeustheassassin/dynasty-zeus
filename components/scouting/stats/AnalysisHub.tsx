"use client";
import { useEffect, useMemo } from "react";
import dynamic from "next/dynamic";
import Tabs from "../../ui/Tabs";
import ClassPicker from "../shared/ClassPicker";
import { useVisitTab } from "../../../lib/hooks/useVisitTab";
import type { Prospect, ProspectWithStats, ScoutingGame, RBPlay, QBPlay, TEPlay } from "../../../lib/types";
import type { LoadPositionPlaysFn } from "../../ScoutingHub";
import type { PffTotals } from "../../../lib/pff/totals";
import { EMPTY_GRADING_DATA, type GradingData } from "../../../lib/scouting/aeComponents";
import { contextExtras as contextExtrasFor } from "./contextCols";
import type { ProspectGameRouteCellsRow } from "../../../lib/scouting/aggregateMerge";

const WRStatsTable = dynamic(() => import("./WRStatsTable"), { ssr: false });
const RBStatsTable = dynamic(() => import("./RBStatsTable"), { ssr: false });
const QBStatsTable = dynamic(() => import("./QBStatsTable"), { ssr: false });
const TEStatsTable = dynamic(() => import("./TEStatsTable"), { ssr: false });
const GradingChecks = dynamic(() => import("./GradingChecks"), { ssr: false });
const ReportCardTab = dynamic(() => import("./ReportCardTab"), { ssr: false });

// The four position tables, plus the Grading checks (Stage 4: tag readiness and
// tests, garbage time, era scale, AE Score components) and the NFL report card
// (prediction model stage 18: drafted classes against their NFL seasons).
type PositionTab = "WR" | "RB" | "QB" | "TE" | "Grading" | "Report";
const POSITION_TABS: readonly PositionTab[] = ["QB", "RB", "WR", "TE", "Grading", "Report"];
const SHORT: Record<PositionTab, string> = { QB: "QB", RB: "RB", WR: "WR", TE: "TE", Grading: "Checks", Report: "NFL" };

interface Props {
  prospects: Prospect[];
  prospectsWithStats: ProspectWithStats[];
  games: ScoutingGame[];
  rbPlays: RBPlay[];
  qbPlays: QBPlay[];
  tePlays: TEPlay[];
  loadPositionPlays: LoadPositionPlaysFn;
  loading: boolean;
  draftYearFilter: number | null;
  setDraftYearFilter: (y: number | null) => void;
  onSelectProspect?: (p: Prospect) => void;
  /** PFF over each prospect's charted games. */
  pffTotals?: Map<string, PffTotals>;
  /** PFF rows and the migration-064 views (tag stats, components, Grading). */
  gradingData?: GradingData;
  /** prospect_game_route_cells (058), for the Grading checks' WR model. */
  gameRouteCells?: ProspectGameRouteCellsRow[] | null;
  /** Checks due now, and the way to their tab (Due now moved out of Grading checks in the site revamp's R16). */
  dueCount?: number;
  onOpenDueNow?: () => void;
  playsReady?: boolean;
}

const POSITION_LABELS: Record<PositionTab, string> = {
  QB: "Quarterback",
  RB: "Running Back",
  WR: "Wide Receiver",
  TE: "Tight End",
  Grading: "Grading checks",
  Report: "NFL report card",
};

const POSITION_DESCRIPTIONS: Record<PositionTab, string> = {
  WR: "Role fit (X · Z · Slot · Gadget · Special Teams) · SAE · Open% by route, alignment, coverage · Target & catch rates",
  RB: "Role fit (Three-down · Zone · Gap/Power · Receiving · Big-play) · SRAE · Success% by run type, formation & box situation · Receiving",
  QB: "Role fit (Creator · Distributor · Vertical · Dual-threat) · AAE · Accuracy by depth, coverage, timing, pressure, platform, handling & route mix · Decision timing breakdown",
  TE: "Role fit (Inline Y · Move · H-back · Blocking) · TE-SAER · Open% by positioning, location & coverage · TE-SAEB · Block success above expected",
  Grading: "Where the grading pieces that wait on data stand: per-play difficulty tags (and their held-out tests), garbage time, the era scale check, and every AE Score component's pool, spread and trust",
  Report: "Each drafted class's board against its players' first three NFL seasons, with their draft picks as the bar: provisional until year 3 is over",
};

export default function AnalysisHub({
  prospects, prospectsWithStats, games, rbPlays, qbPlays, tePlays,
  loadPositionPlays, loading, draftYearFilter, setDraftYearFilter, onSelectProspect, pffTotals,
  gradingData = EMPTY_GRADING_DATA, gameRouteCells = null,
  dueCount = 0, onOpenDueNow, playsReady,
}: Props) {
  // Remembered for the visit (site revamp R16).
  const [posTab, setPosTab] = useVisitTab<PositionTab>({ row: "scouting-analysis" }, POSITION_TABS, "WR");
  // Each prospect's game context (Stage 5), for every table.
  const contextExtras = useMemo(() => contextExtrasFor(prospects, games, gradingData.context), [prospects, games, gradingData.context]);

  // Trigger lazy fetch when a non-WR tab is activated. The fetch lives on
  // ScoutingHub (one fetch per parent reload). Idempotent —
  // calling for a position whose plays already loaded is a no-op.
  useEffect(() => {
    if (posTab === "RB" || posTab === "QB" || posTab === "TE") {
      loadPositionPlays(posTab);
    } else if (posTab === "Grading") {
      loadPositionPlays("RB");
      loadPositionPlays("QB");
      loadPositionPlays("TE");
    }
  }, [posTab, loadPositionPlays]);

  // Derive class-year filter chips from the prospects actually loaded so the
  // list auto-grows each year as new classes are added (and historical classes
  // remain selectable as long as their prospects are still on file).
  const DRAFT_YEARS = useMemo(() => {
    const years = new Set<number>();
    for (const p of prospects) if (p.draft_class_year) years.add(p.draft_class_year);
    return [...years].sort((a, b) => a - b);
  }, [prospects]);

  // The class filter sits at the start of each position table's toolbar (follow-up F4). The Grading checks read
  // every class and the report card picks its own drafted class, so neither shows it.
  const classPicker = <ClassPicker years={DRAFT_YEARS} value={draftYearFilter} onChange={setDraftYearFilter} />;

  return (
    <div>
      <Tabs
        small
        label="Analysis"
        className="mb-3"
        active={posTab}
        onSelect={setPosTab}
        tabs={POSITION_TABS.map((pos) => ({ id: pos, label: POSITION_LABELS[pos], short: SHORT[pos] }))}
      />
      {/* What the tab shows */}
      <p className="mb-4 max-w-5xl text-[13px] leading-relaxed text-ink-3">{POSITION_DESCRIPTIONS[posTab]}</p>

      {/* Stats table */}
      {posTab === "WR" && (
        <WRStatsTable
          prospectsWithStats={prospectsWithStats}
          loading={loading}
          draftYearFilter={draftYearFilter}
          onSelectProspect={onSelectProspect}
          pffTotals={pffTotals}
          contextExtras={contextExtras}
          toolbarStart={classPicker}
          routeTagCells={gradingData.routeTagCells}
        />
      )}
      {posTab === "RB" && (
        <RBStatsTable
          prospects={prospects}
          games={games}
          rbPlays={rbPlays}
          loading={loading}
          draftYearFilter={draftYearFilter}
          onSelectProspect={onSelectProspect}
          pffTotals={pffTotals}
          contextExtras={contextExtras}
          toolbarStart={classPicker}
        />
      )}
      {posTab === "QB" && (
        <QBStatsTable
          prospects={prospects}
          games={games}
          qbPlays={qbPlays}
          loading={loading}
          draftYearFilter={draftYearFilter}
          onSelectProspect={onSelectProspect}
          pffTotals={pffTotals}
          contextExtras={contextExtras}
          toolbarStart={classPicker}
        />
      )}
      {posTab === "TE" && (
        <TEStatsTable
          prospects={prospects}
          games={games}
          tePlays={tePlays}
          loading={loading}
          draftYearFilter={draftYearFilter}
          onSelectProspect={onSelectProspect}
          pffTotals={pffTotals}
          contextExtras={contextExtras}
          toolbarStart={classPicker}
        />
      )}
      {posTab === "Grading" && (
        <GradingChecks
          prospects={prospects}
          games={games}
          qbPlays={qbPlays}
          rbPlays={rbPlays}
          tePlays={tePlays}
          gameRouteCells={gameRouteCells}
          gradingData={gradingData}
          loading={loading}
          playsReady={playsReady}
          onOpenDueNow={onOpenDueNow}
          dueCount={dueCount}
        />
      )}
      {posTab === "Report" && <ReportCardTab prospects={prospects} onSelectProspect={onSelectProspect} />}
    </div>
  );
}
