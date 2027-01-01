"use client";
// ============================================================
// Scouting (site revamp R16, 2026-12-03: the new look, Due now beside Chart Next, the two Recruits tabs as one,
// and the tab remembered for the visit). What each tab does is unchanged.
// ============================================================
import Tabs from "./ui/Tabs";
import Segmented from "./ui/Segmented";
import { buttonClass } from "./ui/Button";
import { useRememberedState } from "../lib/hooks/useRememberedState";
import { ScoutingNavContext, prospectPlace, type ScoutingNav } from "./scouting/shared/ScoutingNav";
import { useVisitTab } from "../lib/hooks/useVisitTab";
import { SCOUTING_TABS, type ScoutingTab } from "../lib/siteNav";
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import dynamic from "next/dynamic";
import { supabase } from "../lib/supabaseclient";
import { selectAllSettled } from "../lib/supabasePages";
import { logger } from "../lib/logger";
import { useLatestRequest } from "../hooks/useLatestRequest";
import type {
  AEScoreLock,
  BoardScores,
  Prospect,
  ProspectWithStats,
  ScoutingGame,
  RBPlay,
  QBPlay,
  TEPlay,
  QBDepthZoneStat,
  RBRunTypeStat,
  TEBlockStat,
  CoverageStat,
} from "../lib/types";
import type { GradeField } from "../lib/scouting/prospectGrade";
import {
  buildProspectsWithStats,
  type SamplePlays,
  buildWRModel,
  type ProspectRouteStatsRow,
  type ProspectGameRouteCellsRow,
  type ProspectGameAlignmentRow,
  type ProspectGameRouteTagCellsRow,
} from "../lib/scouting/aggregateMerge";
import type { ProspectGameRouteCountsRow } from "../lib/scouting/chartedComponents";
import type { GradingData } from "../lib/scouting/aeComponents";
import { buildPffTotals } from "../lib/pff/totals";
import { fetchPffRows, isMissingPffTables, type PffRows } from "./scouting/pff/pffClient";
import { fetchGameContextData, isMissingContextTables } from "./scouting/context/contextClient";
import { EMPTY_CONTEXT_DATA, type GameContextData } from "../lib/scouting/gameContext";
import type { OverviewData } from "./scouting/overview/ProspectOverview";
import { useDraftPicks } from "./scouting/shared/hooks/useDraftPicks";
import { usePlayerShares } from "./scouting/shared/hooks/usePlayerShares";
import { useConsensusUploads, type ConsensusSaveResult } from "./scouting/shared/hooks/useConsensusUploads";
import type { ConsensusKeep } from "../lib/scouting/consensusHistory";
import { buildSharedPlayerReports } from "../lib/scouting/sharedPlayerBuild";
import { buildSharedQBReports, buildSharedRBReports, buildSharedTEReports } from "../lib/scouting/sharedPlayerPositions";
import type { SharedPlayerReport } from "../lib/scouting/sharedPlayer";
import type { DraftResultUpdate } from "../lib/nflDraft";
import type { LandingSaved } from "../lib/scouting/teamLanding";
import type { RankUpdate } from "../lib/scouting/realignRanks";
import {
  alreadyLoggedWarning, chartedGamesByProspect, countUnwatched, sameGamesLogged, tapeSourceSuggestions, unwatchedByProspect,
} from "../lib/scouting/unwatchedGames";
import { addGame, deleteGameIfUnwatched } from "../lib/scouting/unwatchedWrites";
import { readyToChart } from "../lib/scouting/readyToChart";
import { hubHeaderBreakdown } from "../lib/scouting/hubHeaderCounts";
import ClassCountsPanel from "./scouting/ClassCountsPanel";
import { parseSharedBoardRows, type BoardShare, type SharedBoardRow } from "../lib/scouting/sharedBoard";
import { calendarItems, markKey, sleeperLinkItems, slowTapeOpen, type DueMark } from "../lib/scouting/dueNow";
import { applyConsensusSave } from "../lib/scouting/consensusBoard";
import { buildChartNext, scoutingClassYear } from "../lib/scouting/chartNext";
import type { DueMarksState } from "./scouting/stats/DueNowList";
import { useSleeperLinks } from "./scouting/sleeper/useSleeperLinks";
import { useCollegeStatus, type ProspectFieldPatch } from "./scouting/status/useCollegeStatus";
import { collegeStatusItems, type StatusWrite } from "../lib/scouting/collegeStatus";
import { DECL_SKIP_ITEM, skipMarkCycle, type ListPlayer } from "../lib/scouting/declarationLists";

const log = logger("ScoutingHub");

export interface GameSnapStatsRow {
  game_id: string;
  prospect_id: string;
  snaps_charted: number;
}

export type LazyPosition = "RB" | "QB" | "TE";
export type LoadPositionPlaysFn = (pos: LazyPosition) => void;

interface PosSnapsRow {
  prospect_id: string;
  total_snaps: number;
}

type QBZoneKey = "short" | "mid" | "deep";
type RBRunTypeKey = "outside_zone" | "inside_zone" | "outside_man_gap" | "inside_man_gap";
type TECoverageKey = "man" | "zone" | "press" | "double";
type TEBlockKey = "inline" | "movement";

interface QbThresholdRow {
  prospect_id: string;
  total_snaps: number;
  total_throws: number;
  // jsonb_object_agg only includes keys that had at least one play — partial, not full.
  depth_zone_stats_raw: Partial<Record<QBZoneKey, QBDepthZoneStat>> | null;
}

interface TeThresholdRow {
  prospect_id: string;
  total_snaps: number;
  total_routes: number;
  coverage_stats_raw: Partial<Record<TECoverageKey, CoverageStat>> | null;
  block_stats_raw: Partial<Record<TEBlockKey, TEBlockStat>> | null;
}

interface RbRunTypeRow {
  prospect_id: string;
  run_type_stats_raw: Partial<Record<RBRunTypeKey, RBRunTypeStat>> | null;
}

// prospect_sample_counts (migration 102).
interface SampleCountsRow {
  prospect_id: string;
  qb_graded_throws: number;
  rb_known_runs: number;
  te_rated_routes: number;
}

// Each QB / RB / TE prospect's sample plays for Fully Charted (the Big Board
// sample dot's count, aggregateMerge SamplePlays). Before migration 102 is
// applied (`rows` null): the closest counts the older views have, QB balls
// thrown, RB runs and TE routes.
function samplePlaysFrom(
  rows: readonly SampleCountsRow[] | null,
  qb: readonly QbThresholdRow[], rb: readonly RbRunTypeRow[], te: readonly TeThresholdRow[],
): Map<string, SamplePlays> {
  if (rows) {
    return new Map(rows.map((r) => [r.prospect_id, { QB: r.qb_graded_throws, RB: r.rb_known_runs, TE: r.te_rated_routes }]));
  }
  const m = new Map<string, SamplePlays>();
  const add = (id: string, s: SamplePlays) => m.set(id, { ...m.get(id), ...s });
  for (const r of qb) add(r.prospect_id, { QB: r.total_throws ?? 0 });
  for (const r of rb) add(r.prospect_id, { RB: Object.values(r.run_type_stats_raw ?? {}).reduce((s, x) => s + (x?.count ?? 0), 0) });
  for (const r of te) add(r.prospect_id, { TE: r.total_routes ?? 0 });
  return m;
}

const fillZoneStats = (raw: Partial<Record<QBZoneKey, QBDepthZoneStat>> | null | undefined): Record<QBZoneKey, QBDepthZoneStat> => ({
  short: raw?.short ?? { count: 0, onTarget: 0 },
  mid:   raw?.mid   ?? { count: 0, onTarget: 0 },
  deep:  raw?.deep  ?? { count: 0, onTarget: 0 },
});

const fillRunTypeStats = (raw: Partial<Record<RBRunTypeKey, RBRunTypeStat>> | null | undefined): Record<RBRunTypeKey, RBRunTypeStat> => ({
  outside_zone:    raw?.outside_zone    ?? { count: 0, success: 0 },
  inside_zone:     raw?.inside_zone     ?? { count: 0, success: 0 },
  outside_man_gap: raw?.outside_man_gap ?? { count: 0, success: 0 },
  inside_man_gap:  raw?.inside_man_gap  ?? { count: 0, success: 0 },
});

const fillTeCoverageStats = (raw: Partial<Record<TECoverageKey, CoverageStat>> | null | undefined): Record<TECoverageKey, CoverageStat> => ({
  man:    raw?.man    ?? { count: 0, open: 0, catches: 0 },
  zone:   raw?.zone   ?? { count: 0, open: 0, catches: 0 },
  press:  raw?.press  ?? { count: 0, open: 0, catches: 0 },
  double: raw?.double ?? { count: 0, open: 0, catches: 0 },
});

const fillBlockStats = (raw: Partial<Record<TEBlockKey, TEBlockStat>> | null | undefined): Record<TEBlockKey, TEBlockStat> => ({
  inline:   raw?.inline   ?? { count: 0, success: 0 },
  movement: raw?.movement ?? { count: 0, success: 0 },
});

// Paginate a *_plays table by game_id IN (...) until exhausted. Used by
// the lazy-fetch hook below — these are the same fetches that previously
// ran inside AnalysisHub (lifted up when the retired Games Charted log
// shared them; kept here, one fetch per parent reload).
async function fetchPlaysByGame<T>(
  table: "rb_plays" | "qb_plays" | "te_plays",
  gameIds: string[],
): Promise<T[]> {
  if (gameIds.length === 0) return [];
  // Chunk the game-id IN list so the request URL stays well under the
  // gateway's URI-length limit. With hundreds of 36-char UUIDs a single
  // .in() produces a >20k-char URL that PostgREST/Kong intermittently
  // rejects (414), which is why QB/RB/TE analysis used to load blank.
  const CHUNK = 80;
  const PAGE = 1000;
  const all: T[] = [];
  for (let i = 0; i < gameIds.length; i += CHUNK) {
    const idsChunk = gameIds.slice(i, i + CHUNK);
    let from = 0;
    while (true) {
      const { data, error } = await supabase.from(table).select("*").in("game_id", idsChunk).range(from, from + PAGE - 1);
      if (error) { log.error(`${table} load`, { msg: error.message }); throw error; }
      all.push(...((data ?? []) as T[]));
      if (!data || data.length < PAGE) break;
      from += PAGE;
    }
  }
  return all;
}

// prospect_game_route_cells (migration 058), paged. Throws on error, which
// includes the view not existing.
async function fetchGameRouteCells(): Promise<ProspectGameRouteCellsRow[]> {
  const PAGE = 1000;
  const all: ProspectGameRouteCellsRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("prospect_game_route_cells")
      .select("prospect_id,game_id,cells")
      .order("game_id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    all.push(...((data ?? []) as ProspectGameRouteCellsRow[]));
    if (!data || data.length < PAGE) return all;
  }
}

// prospect_game_alignment (migration 060), paged. Throws on error, which
// includes the view not existing.
async function fetchGameAlignment(): Promise<ProspectGameAlignmentRow[]> {
  const PAGE = 1000;
  const all: ProspectGameAlignmentRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("prospect_game_alignment")
      .select("prospect_id,game_id,snaps,slot_on,slot_off,left_on,left_off,right_on,right_off,backfield")
      .order("game_id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    all.push(...((data ?? []) as ProspectGameAlignmentRow[]));
    if (!data || data.length < PAGE) return all;
  }
}

// Every logged game, paged: PostgREST returns at most 1000 rows a request, and
// games are logged at ~50 a week (799 on 2026-11-16). Newest season first, as
// before, with id breaking ties so pages never overlap or skip. Throws on error.
async function fetchAllGames(): Promise<ScoutingGame[]> {
  const PAGE = 1000;
  const all: ScoutingGame[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("scouting_games")
      .select("*")
      .order("season_year", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    all.push(...((data ?? []) as ScoutingGame[]));
    if (!data || data.length < PAGE) return all;
  }
}

// A per-game view (migration 022: prospect_game_snap_stats; 064:
// prospect_game_route_counts / prospect_game_route_tag_cells), paged. Throws on
// error, which includes the view not existing.
async function fetchGameView<T>(view: string, select: string): Promise<T[]> {
  const PAGE = 1000;
  const all: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from(view)
      .select(select)
      .order("game_id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    all.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) return all;
  }
}

// A 064 view failed to load: before the migration is applied that's expected
// (warn), anything else is an error. Either way only its numbers go blank.
function logView064(what: string, error: { message?: string; code?: string }) {
  const missing = error.code === "42P01" || error.code === "PGRST205" || /does not exist|could not find/i.test(error.message ?? "");
  if (missing) log.warn(`${what} view missing (apply migration 064); ${what === "prospect_game_route_counts" ? "charted WR hands component" : "WR tag stats and tag correction"} blank`);
  else log.error(`${what} load`, { msg: error.message, code: error.code });
}

const WRHub = dynamic(() => import("./scouting/wr/WRHub"), { ssr: false });
const RBHub = dynamic(() => import("./scouting/rb/RBHub"), { ssr: false });
const QBHub = dynamic(() => import("./scouting/qb/QBHub"), { ssr: false });
const TEHub = dynamic(() => import("./scouting/te/TEHub"), { ssr: false });
const BigBoard = dynamic(() => import("./scouting/BigBoard"), { ssr: false });
const AnalysisHub = dynamic(() => import("./scouting/stats/AnalysisHub"), { ssr: false });
const CompareProspectsTab = dynamic(() => import("./scouting/stats/CompareProspectsTab"), { ssr: false });
const RecruitsTab = dynamic(() => import("./scouting/RecruitsTab"), { ssr: false });
const RecruitStatsTab = dynamic(() => import("./scouting/RecruitStatsTab"), { ssr: false });
const PffLinksTab = dynamic(() => import("./scouting/pff/PffLinksTab"), { ssr: false });
const UnwatchedTab = dynamic(() => import("./scouting/UnwatchedTab"), { ssr: false });
const SleeperLinksTab = dynamic(() => import("./scouting/sleeper/SleeperLinksTab"), { ssr: false });
const CollegeStatusTab = dynamic(() => import("./scouting/status/CollegeStatusTab"), { ssr: false });
const ChartNextTab = dynamic(() => import("./scouting/ChartNextTab"), { ssr: false });
const DueNowTab = dynamic(() => import("./scouting/stats/DueNowTab"), { ssr: false });

// R16: Due now has its own tab beside Chart Next (it was Analysis → Grading checks → Due now), and Recruit
// Statistics is a view inside Recruits. The list is lib/siteNav.ts's (the tab rides in the address).
type HubTab = ScoutingTab;
type PositionTab = "WR" | "RB" | "QB" | "TE";
const RECRUIT_VIEWS = ["list", "years"] as const;
type RecruitView = typeof RECRUIT_VIEWS[number];

const POSITIONS: PositionTab[] = ["QB", "RB", "WR", "TE"];

// The tabs that take the class picker; "Charting by class" follows the class picked on these alone.
const CLASS_PICKER_TABS: ReadonlySet<HubTab> = new Set<HubTab>(["prospects", "big_board", "chart_next", "analysis", "unwatched"]);

const POSITION_LABELS: Record<PositionTab, string> = {
  QB: "Quarterback",
  RB: "Running Back",
  WR: "Wide Receiver",
  TE: "Tight End",
};

const POSITION_TABS: readonly PositionTab[] = ["QB", "RB", "WR", "TE"];

export default function ScoutingHub({ tab: routedTab, onTabChange, prospectRequest = null, onProspectRequestTaken }: {
  /** The tab, from the address (app/hooks/useHubRouting.ts). Without it the screen keeps its own, for the visit. */
  tab?: ScoutingTab;
  onTabChange?: (tab: ScoutingTab) => void;
  /** A prospect to open (the search, site revamp R17): his board once the prospects have loaded. A new object each
   *  time, so asking for the same one again reopens him. The caller puts the screen on the Prospects tab. */
  prospectRequest?: { id: string } | null;
  onProspectRequestTaken?: () => void;
} = {}) {
  // The tab, the position and the Recruits view are remembered for the visit (site revamp R16; the user, N-13); the
  // tab is also in the address when the app routes it, so Back and Forward walk it.
  const [ownTab, setOwnTab] = useVisitTab<HubTab>({ row: "scouting-tab" }, SCOUTING_TABS, "prospects");
  const tab = routedTab ?? ownTab;
  const setTab = onTabChange ?? setOwnTab;
  const [positionTab, setPositionTab] = useVisitTab<PositionTab>({ row: "scouting-position" }, POSITION_TABS, "WR");
  const [recruitView, setRecruitView] = useVisitTab<RecruitView>({ row: "scouting-recruits" }, RECRUIT_VIEWS, "list");
  const [pendingProspect, setPendingProspect] = useState<Prospect | null>(null);
  // With pendingProspect: open his board on Chart Game with this game picked (Unwatched tab).
  const [pendingGameId, setPendingGameId] = useState<string | null>(null);
  // The tab a prospect's board was opened from (the Big Board, Chart Next, Analysis, Unwatched): his board's Back
  // returns there. Cleared when the tab or the position is changed by hand.
  const [returnTab, setReturnTab] = useState<HubTab | null>(null);
  // The prospect whose page is open (his board tells the hub through ScoutingNav): the hub's title, class counts
  // and tab rows step aside while it is, so his page starts at the top (site revamp R18).
  const [openedProspect, setOpenedProspect] = useState<Prospect | null>(null);
  // The class-by-position grid of charting counts is closed until asked for (one line sums the class instead).
  const [countsOpen, setCountsOpen] = useRememberedState<boolean>("scouting:class-counts-open", false);
  const [prospects, setProspects] = useState<Prospect[]>([]);
  // The search's prospect (R17), taken once the prospects are on hand.
  const [takenProspectRequest, setTakenProspectRequest] = useState<{ id: string } | null>(null);
  if (prospectRequest && prospectRequest !== takenProspectRequest && prospects.length > 0) {
    setTakenProspectRequest(prospectRequest);
    const wanted = prospects.find((p) => p.id === prospectRequest.id);
    if (wanted) {
      setPendingProspect(wanted);
      setPendingGameId(null);
      setPositionTab(wanted.position as PositionTab);
    }
  }
  useEffect(() => {
    if (prospectRequest && prospectRequest === takenProspectRequest) onProspectRequestTaken?.();
  }, [prospectRequest, takenProspectRequest, onProspectRequestTaken]);
  // Stored NFL draft results (migration 090) for Dynasty+ rookie competition.
  const { picks: draftPicks, reload: reloadDraftPicks } = useDraftPicks();
  const [games, setGames] = useState<ScoutingGame[]>([]);
  const [routeStatsRows, setRouteStatsRows] = useState<ProspectRouteStatsRow[]>([]);
  const [gameSnapStatsRows, setGameSnapStatsRows] = useState<GameSnapStatsRow[]>([]);
  // The games or their play counts didn't load: the Unwatched tab says so
  // rather than calling every game unwatched (or none).
  const [unwatchedLoadFailed, setUnwatchedLoadFailed] = useState(false);
  // Tape sources saved this session (Unwatched tab, migration 101), over the
  // loaded games' own. Kept apart from `games` so a save doesn't recompute
  // everything built from the games; a newer save is always the latest value.
  const [tapeEdits, setTapeEdits] = useState<ReadonlyMap<string, string | null>>(new Map());
  const [posSnapsRows, setPosSnapsRows] = useState<PosSnapsRow[]>([]);
  // Each QB / RB / TE prospect's sample plays, for Fully Charted (samplePlaysFrom).
  const [samplePlaysByProspect, setSamplePlaysByProspect] = useState<Map<string, SamplePlays>>(new Map());
  // Full-career success-rate breakdowns for the Prospects-list badges (Phase 3) —
  // side-channel Maps like samplePlaysByProspect above, kept out of
  // ProspectWithStats/buildProspectsWithStats (that pipeline is WR-specific).
  const [qbDepthZoneStatsByProspect, setQbDepthZoneStatsByProspect] =
    useState<Map<string, Record<QBZoneKey, QBDepthZoneStat>>>(new Map());
  const [rbRunTypeStatsByProspect, setRbRunTypeStatsByProspect] =
    useState<Map<string, Record<RBRunTypeKey, RBRunTypeStat>>>(new Map());
  const [teCoverageStatsByProspect, setTeCoverageStatsByProspect] =
    useState<Map<string, Record<TECoverageKey, CoverageStat>>>(new Map());
  const [teBlockStatsByProspect, setTeBlockStatsByProspect] =
    useState<Map<string, Record<TEBlockKey, TEBlockStat>>>(new Map());
  const [loading, setLoading] = useState(true);
  const [draftYearFilter, setDraftYearFilter] = useState<number | null>(null);
  // The Big Board's position (null: All, or Post-draft), for "Charting by class" to follow.
  const [boardPosition, setBoardPosition] = useState<PositionTab | null>(null);
  // The user's shared Big Board links by class year (migration 105); null
  // while loading. boardSharesMissing: the table isn't there yet.
  const [boardShares, setBoardShares] = useState<ReadonlyMap<number, BoardShare> | null>(null);
  const [boardSharesMissing, setBoardSharesMissing] = useState(false);
  // Done marks on Analysis → Grading checks → Due now (migration 106), by
  // markKey(check, cycle); null while loading or when they didn't load.
  const [dueMarks, setDueMarks] = useState<ReadonlyMap<string, DueMark> | null>(null);
  const [dueMarksState, setDueMarksState] = useState<DueMarksState>("loading");
  // "Today" for the dated checks, fixed for the visit.
  const [dueNow] = useState(() => new Date());

  // Lazy-loaded raw plays for RB/QB/TE. Triggered by AnalysisHub when it
  // needs the data — fetched at most once per parent
  // reload (cache key = joined game ids string).
  const [rbPlays, setRbPlays] = useState<RBPlay[]>([]);
  const [qbPlays, setQbPlays] = useState<QBPlay[]>([]);
  const [tePlays, setTePlays] = useState<TEPlay[]>([]);
  const fetchedPlaysRef = useRef<{ RB: string | null; QB: string | null; TE: string | null }>({ RB: null, QB: null, TE: null });
  // Per-game WR route cells (migration 058). They feed WR SAE / cSAE (each
  // route season-weighted by its game, see seasonWeight.ts) and the AE Score's
  // opponent adjustment, so they load with everything else. Null after a
  // failed load: WR SAE / cSAE show "—" and WR isn't opponent-adjusted.
  const [gameRouteCells, setGameRouteCells] = useState<ProspectGameRouteCellsRow[] | null>(null);
  // Per-game WR alignment over every play (migration 060), for the WR stats'
  // Lined Up columns. Empty after a failed load: those columns show "—".
  const [gameAlignment, setGameAlignment] = useState<ProspectGameAlignmentRow[]>([]);
  // The user's PFF stats for charted games (migration 063). Empty after a failed
  // load (or before 063 is applied): the PFF columns show "—".
  const [pffRows, setPffRows] = useState<PffRows>({ games: [], seasons: [] });
  // Migration 064: each WR game's charted receiving counts (the AE Score's
  // charted hands component) and its TAGGED routes by situation
  // and tag (WR tag stats, the WR tag correction, the Grading checks). Empty
  // after a failed load (or before 064 is applied): only those go blank.
  const [routeCounts, setRouteCounts] = useState<ProspectGameRouteCountsRow[]>([]);
  const [routeTagCells, setRouteTagCells] = useState<ProspectGameRouteTagCellsRow[]>([]);
  // Migration 065: each charted game's CFD game, weather, SP+ and supporting cast.
  const [contextData, setContextData] = useState<GameContextData>(EMPTY_CONTEXT_DATA);
  // Whether each lazy play load has landed. The Big Board only snapshots a
  // drafted prospect's AE Score once all three have, so it never saves a
  // half-computed score. (The route cells arrive with the hub's own load.)
  const [playsLoaded, setPlaysLoaded] = useState({ RB: false, QB: false, TE: false });
  const scoresReady = playsLoaded.RB && playsLoaded.QB && playsLoaded.TE;
  // No load in the last loadAll failed. A failed load blanks only what it
  // feeds, but the scores then differ from a full load's, so the Big Board
  // doesn't save the draft board's scores from them.
  const [inputsComplete, setInputsComplete] = useState(false);
  // What a shared player page reads (prospects, games, route stats, route cells, tagged routes) loaded whole.
  const [playerPageInputsOk, setPlayerPageInputsOk] = useState(false);
  const { begin: beginLoad, isCurrent: isLoadCurrent } = useLatestRequest();
  const mountedRef = useRef(false);

  const loadAll = useCallback(async () => {
    // Reloads come from several places (initial mount, list edits, a charting board flushing its
    // writes) and can overlap. Only the newest may commit — otherwise a slow older reload lands
    // last and overwrites fresher rows.
    const seq = beginLoad();
    setLoading(true);
    try {
      const [
        { data: pData, error: pErr },
        { data: gData, error: gErr },
        { data: rsData, error: rsErr },
        { rows: cellData, error: cellErr },
        { rows: alignData, error: alignErr },
        { data: gssData, error: gssErr },
        { data: rbStatsData, error: rbStatsErr },
        { data: qbStatsData, error: qbStatsErr },
        { data: teStatsData, error: teStatsErr },
        { rows: pffData, error: pffErr },
        { rows: countData, error: countErr },
        { rows: tagCellData, error: tagCellErr },
        { rows: contextRows, error: contextErr },
        { data: sampleData, error: sampleErr },
      ] = await Promise.all([
        // Paged, as the games are: one request stops at 1,000 rows (668 prospects on 2026-12-23, ~150 added a
        // month), and past that the unranked ones would drop off the end unseen. id breaks ties. The per-prospect
        // views below (one row a prospect) are paged for the same reason.
        selectAllSettled((from, to) => supabase.from("prospects").select("*")
          .order("personal_rank", { ascending: true, nullsFirst: false }).order("id").range(from, to)),
        fetchAllGames().then(
          (rows) => ({ data: rows, error: null }),
          (error: { message?: string; code?: string; details?: string; hint?: string }) => ({ data: null, error }),
        ),
        selectAllSettled((from, to) => supabase.from("prospect_route_stats").select("*").order("prospect_id").range(from, to)),
        // WR SAE / cSAE, per game (migration 058). Its own query, so a failure only
        // blanks SAE / cSAE instead of failing prospect_route_stats too.
        fetchGameRouteCells().then(
          (rows) => ({ rows, error: null }),
          (error: { message?: string; code?: string }) => ({ rows: null, error }),
        ),
        // WR alignment over every play (migration 060). Its own query too, so a
        // failure only blanks the Lined Up columns.
        fetchGameAlignment().then(
          (rows) => ({ rows, error: null }),
          (error: { message?: string; code?: string }) => ({ rows: [] as ProspectGameAlignmentRow[], error }),
        ),
        // Paged like the games (one row per logged game), so the Unwatched tab
        // never mistakes a game past the first 1000 for one with no plays.
        fetchGameView<GameSnapStatsRow>("prospect_game_snap_stats", "game_id,prospect_id,snaps_charted").then(
          (rows) => ({ data: rows, error: null }),
          (error: { message?: string; code?: string; details?: string; hint?: string }) => ({ data: null, error }),
        ),
        selectAllSettled((from, to) => supabase.from("prospect_rb_stats").select("prospect_id,total_snaps,run_type_stats_raw").order("prospect_id").range(from, to)),
        selectAllSettled((from, to) => supabase.from("prospect_qb_stats").select("prospect_id,total_snaps,total_throws,depth_zone_stats_raw").order("prospect_id").range(from, to)),
        selectAllSettled((from, to) => supabase.from("prospect_te_stats").select("prospect_id,total_snaps,total_routes,coverage_stats_raw,block_stats_raw").order("prospect_id").range(from, to)),
        // PFF stats (migration 063). Its own query, so a failure only blanks the PFF columns.
        fetchPffRows().then(
          (rows) => ({ rows, error: null }),
          (error: unknown) => ({ rows: { games: [], seasons: [] } as PffRows, error }),
        ),
        // Migration 064, each its own query (a failure only blanks what it feeds).
        fetchGameView<ProspectGameRouteCountsRow>("prospect_game_route_counts", "prospect_id,game_id,routes,targets,catches,drops").then(
          (rows) => ({ rows, error: null }),
          (error: { message?: string; code?: string }) => ({ rows: [] as ProspectGameRouteCountsRow[], error }),
        ),
        fetchGameView<ProspectGameRouteTagCellsRow>("prospect_game_route_tag_cells", "prospect_id,game_id,cells").then(
          (rows) => ({ rows, error: null }),
          (error: { message?: string; code?: string }) => ({ rows: [] as ProspectGameRouteTagCellsRow[], error }),
        ),
        // Game context (migration 065). Its own query, so a failure only blanks the context.
        fetchGameContextData().then(
          (rows) => ({ rows, error: null }),
          (error: unknown) => ({ rows: EMPTY_CONTEXT_DATA, error }),
        ),
        // Sample plays for Fully Charted (migration 102). Its own query: before
        // 102, Fully Charted reads the older views' counts instead.
        selectAllSettled((from, to) => supabase.from("prospect_sample_counts").select("prospect_id,qb_graded_throws,rb_known_runs,te_rated_routes").order("prospect_id").range(from, to)),
      ]);
      if (!isLoadCurrent(seq)) return; // superseded by a newer reload
      if (pErr) log.error("prospects load", { msg: pErr.message, code: pErr.code, details: pErr.details, hint: pErr.hint });
      if (gErr) log.error("games load", { msg: gErr.message, code: gErr.code, details: gErr.details, hint: gErr.hint });
      if (rsErr) log.error("prospect_route_stats load", { msg: rsErr.message, code: rsErr.code, details: rsErr.details, hint: rsErr.hint });
      if (cellErr) log.error("prospect_game_route_cells load (WR SAE/cSAE blank, WR AE Score not opponent-adjusted)", { msg: cellErr.message, code: cellErr.code });
      if (alignErr) log.error("prospect_game_alignment load (WR Lined Up columns blank; is migration 060 applied?)", { msg: alignErr.message, code: alignErr.code });
      if (gssErr) log.error("prospect_game_snap_stats load", { msg: gssErr.message, code: gssErr.code, details: gssErr.details, hint: gssErr.hint, raw: JSON.stringify(gssErr) });
      if (rbStatsErr) log.error("prospect_rb_stats load", { msg: rbStatsErr.message });
      if (qbStatsErr) log.error("prospect_qb_stats load", { msg: qbStatsErr.message });
      if (teStatsErr) log.error("prospect_te_stats load", { msg: teStatsErr.message });
      if (pffErr) {
        if (isMissingPffTables(pffErr)) log.warn("PFF stats tables missing (apply migration 063); PFF columns blank");
        else log.error("PFF stats load (PFF columns blank)", { msg: String(pffErr) });
      }
      if (countErr) logView064("prospect_game_route_counts", countErr);
      if (tagCellErr) logView064("prospect_game_route_tag_cells", tagCellErr);
      if (contextErr) {
        if (isMissingContextTables(contextErr)) log.warn("game context tables missing (apply migration 065); context blank");
        else log.error("game context load (context blank)", { msg: String(contextErr) });
      }
      if (sampleErr) {
        const missing = sampleErr.code === "42P01" || sampleErr.code === "PGRST205" || /does not exist|could not find/i.test(sampleErr.message ?? "");
        if (missing) log.warn("prospect_sample_counts missing (apply migration 102); Fully Charted reads the older view counts");
        else log.error("prospect_sample_counts load (Fully Charted reads the older view counts)", { msg: sampleErr.message, code: sampleErr.code });
      }

      // Reset lazy-fetch cache so a parent reload re-fetches plays the
      // next time AnalysisHub needs them.
      fetchedPlaysRef.current = { RB: null, QB: null, TE: null };
      setPlaysLoaded({ RB: false, QB: false, TE: false });
      setRbPlays([]);
      setQbPlays([]);
      setTePlays([]);

      setProspects((pData ?? []) as Prospect[]);
      setGames((gData ?? []) as ScoutingGame[]);
      setRouteStatsRows((rsData ?? []) as ProspectRouteStatsRow[]);
      setGameRouteCells(cellData);
      setGameAlignment(alignData);
      setPffRows(pffData);
      setRouteCounts(countData);
      setRouteTagCells(tagCellData);
      setContextData(contextRows);
      setInputsComplete(!(pErr || gErr || rsErr || cellErr || alignErr || gssErr || rbStatsErr || qbStatsErr || teStatsErr
        || pffErr || countErr || tagCellErr || contextErr));
      setPlayerPageInputsOk(!(pErr || gErr || rsErr || cellErr || tagCellErr));
      setGameSnapStatsRows(gssData ?? []);
      setUnwatchedLoadFailed(Boolean(gErr || gssErr));
      const rbRows = (rbStatsData ?? []) as RbRunTypeRow[];
      const qbRows = (qbStatsData ?? []) as QbThresholdRow[];
      const teRows = (teStatsData ?? []) as TeThresholdRow[];
      setPosSnapsRows([
        ...((rbStatsData ?? []) as PosSnapsRow[]),
        ...qbRows.map(({ prospect_id, total_snaps }) => ({ prospect_id, total_snaps })),
        ...teRows.map(({ prospect_id, total_snaps }) => ({ prospect_id, total_snaps })),
      ]);
      setSamplePlaysByProspect(samplePlaysFrom(sampleErr ? null : (sampleData ?? []) as SampleCountsRow[], qbRows, rbRows, teRows));
      setQbDepthZoneStatsByProspect(new Map(qbRows.map((r) => [r.prospect_id, fillZoneStats(r.depth_zone_stats_raw)])));
      setRbRunTypeStatsByProspect(new Map(rbRows.map((r) => [r.prospect_id, fillRunTypeStats(r.run_type_stats_raw)])));
      setTeCoverageStatsByProspect(new Map(teRows.map((r) => [r.prospect_id, fillTeCoverageStats(r.coverage_stats_raw)])));
      setTeBlockStatsByProspect(new Map(teRows.map((r) => [r.prospect_id, fillBlockStats(r.block_stats_raw)])));
    } catch (e) {
      log.error("loadAll", { msg: String(e) });
      if (isLoadCurrent(seq)) { setInputsComplete(false); setPlayerPageInputsOk(false); }
    } finally {
      if (isLoadCurrent(seq)) setLoading(false);
    }
  }, [beginLoad, isLoadCurrent]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // What the position hubs / charting boards call as `onDataChanged`. A board flushes its pending
  // writes as it unmounts — which includes this whole hub unmounting (navigating to another hub),
  // and reloading a hub that is going away would just burn ~8 queries. (React runs a deleted
  // tree's passive cleanups parent-first, so mountedRef is already false by then.)
  const reloadHub = useCallback(() => {
    if (mountedRef.current) void loadAll();
  }, [loadAll]);

  // Lazy-fetch the raw plays for one position. Idempotent per parent
  // reload — repeated calls with the same games no-op. Fetch results land
  // via the .then() callback so this fn itself can be safely invoked from
  // a child useEffect (no synchronous setState inside an effect body).
  const gameIdsKey = games.map((g) => g.id).join(",");
  const loadPositionPlays = useCallback<LoadPositionPlaysFn>((pos) => {
    if (loading || games.length === 0) return;
    if (fetchedPlaysRef.current[pos] === gameIdsKey) return;
    fetchedPlaysRef.current[pos] = gameIdsKey;
    const ids = games.map((g) => g.id);
    // On failure, clear the cache marker so the next activation retries
    // rather than sticking on a blank table until a full hub reload.
    const onErr = () => { fetchedPlaysRef.current[pos] = null; };
    const loaded = () => setPlaysLoaded((prev) => ({ ...prev, [pos]: true }));
    if (pos === "RB") fetchPlaysByGame<RBPlay>("rb_plays", ids).then((rows) => { setRbPlays(rows); loaded(); }).catch(onErr);
    else if (pos === "QB") fetchPlaysByGame<QBPlay>("qb_plays", ids).then((rows) => { setQbPlays(rows); loaded(); }).catch(onErr);
    else if (pos === "TE") fetchPlaysByGame<TEPlay>("te_plays", ids).then((rows) => { setTePlays(rows); loaded(); }).catch(onErr);
  }, [loading, games, gameIdsKey]);

  // Lazy-fetch league-wide plays for the active position sub-tab too — the new
  // per-prospect "Charts" radar (H1) needs the same all-charted-prospects pool
  // AnalysisHub already uses for percentile tiering, not just the selected
  // prospect's own games.
  useEffect(() => {
    if (positionTab === "RB" || positionTab === "QB" || positionTab === "TE") {
      loadPositionPlays(positionTab);
    }
  }, [positionTab, loadPositionPlays]);

  // The WR difficulty model (coverage judged per definition era), fit once per
  // load. It feeds the SAE / cSAE columns and the WR charting board's per-game
  // badges, so both judge routes the same way.
  const wrModel = useMemo(() => buildWRModel(gameRouteCells ?? [], games, routeTagCells), [gameRouteCells, games, routeTagCells]);

  // Server-aggregated path: merge view rows + per-game route cells (WR SAE's
  // difficulty model, season-weighted by the games) into ProspectWithStats.
  // Replaces the per-snap JS reduce.
  // PFF over each prospect's charted games (lib/pff/totals.ts): Analysis,
  // Compare and the Big Board's PFF columns.
  const pffTotals = useMemo(() => buildPffTotals(games, pffRows.games, pffRows.seasons), [games, pffRows]);
  // The AE Score's per-player components and the tag stats read these
  // (lib/scouting/aeComponents.ts).
  const gradingData = useMemo<GradingData>(
    () => ({ pffGameRows: pffRows.games, routeCounts, routeTagCells, context: contextData, pffSeasonDepth: pffRows.depth ?? [] }),
    [pffRows, routeCounts, routeTagCells, contextData],
  );

  const prospectsWithStats = useMemo(
    (): ProspectWithStats[] =>
      buildProspectsWithStats(prospects, routeStatsRows, gameRouteCells ?? [], games, {
        samplePlaysByProspect,
      }, wrModel, gameAlignment, routeTagCells, pffTotals),
    [prospects, routeStatsRows, gameRouteCells, games, samplePlaysByProspect, wrModel, gameAlignment, routeTagCells, pffTotals],
  );

  // Every prospect's shared player page (/player/{token}, migration 135) as the app reads it now. A position's
  // pages are null until what they read has loaded whole, so a half-loaded hub never rewrites a page already
  // shared: the WRs' come from the route cells the hub always loads, the QBs', RBs' and TEs' from their plays,
  // which load on demand. The hook saves a shared page again whenever it reads differently.
  const wrPlayerReports = useMemo(
    () => (loading || !playerPageInputsOk || !gameRouteCells ? null
      : buildSharedPlayerReports({ prospects: prospectsWithStats, gameCells: gameRouteCells, tagCells: routeTagCells, games })),
    [loading, playerPageInputsOk, prospectsWithStats, gameRouteCells, routeTagCells, games],
  );
  const qbPlayerReports = useMemo(
    () => (loading || !playsLoaded.QB ? null : buildSharedQBReports({ prospects: prospectsWithStats, plays: qbPlays, games })),
    [loading, playsLoaded.QB, prospectsWithStats, qbPlays, games],
  );
  const rbPlayerReports = useMemo(
    () => (loading || !playsLoaded.RB ? null : buildSharedRBReports({ prospects: prospectsWithStats, plays: rbPlays, games })),
    [loading, playsLoaded.RB, prospectsWithStats, rbPlays, games],
  );
  const tePlayerReports = useMemo(
    () => (loading || !playsLoaded.TE ? null : buildSharedTEReports({ prospects: prospectsWithStats, plays: tePlays, games })),
    [loading, playsLoaded.TE, prospectsWithStats, tePlays, games],
  );
  const playerReports = useMemo(() => {
    if (!wrPlayerReports && !qbPlayerReports && !rbPlayerReports && !tePlayerReports) return null;
    const out = new Map<string, SharedPlayerReport>();
    for (const pages of [wrPlayerReports, qbPlayerReports, rbPlayerReports, tePlayerReports]) {
      if (pages) for (const [id, page] of pages) out.set(id, page);
    }
    return out;
  }, [wrPlayerReports, qbPlayerReports, rbPlayerReports, tePlayerReports]);
  const playerPagesReady = useMemo(
    () => ({ WR: wrPlayerReports != null, QB: qbPlayerReports != null, RB: rbPlayerReports != null, TE: tePlayerReports != null }),
    [wrPlayerReports, qbPlayerReports, rbPlayerReports, tePlayerReports],
  );
  const playerSharing = usePlayerShares(playerReports, playerPagesReady);
  // A QB, RB or TE with a shared page: load his position's plays whenever Scouting is open, so his page is
  // kept up to date from any tab, not only after a visit to his board.
  const sharedPlayPositions = useMemo(() => {
    const out = new Set<"QB" | "RB" | "TE">();
    for (const s of playerSharing.shares.values()) if (s.report.pos !== "WR") out.add(s.report.pos);
    return [...out].sort().join(",");
  }, [playerSharing.shares]);
  useEffect(() => {
    for (const pos of sharedPlayPositions.split(",")) {
      if (pos === "QB" || pos === "RB" || pos === "TE") loadPositionPlays(pos);
    }
  }, [sharedPlayPositions, loadPositionPlays]);

  async function handleAddProspect(data: Omit<Prospect, "id" | "user_id" | "created_at" | "updated_at">) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { log.error("add prospect", { msg: "not authenticated" }); return; }
    const { data: inserted, error } = await supabase
      .from("prospects")
      .insert({ ...data, user_id: user.id })
      .select()
      .single();
    if (error) { log.error("add prospect", { msg: error.message }); return; }
    if (inserted) setProspects((prev) => [...prev, inserted as Prospect]);
  }

  // Pre/post-draft scout grade (1.0–100.0, one decimal; null clears it).
  // Optimistic: the cell repaints immediately, and a failed write rolls the
  // row back so the board can't show a grade the database doesn't have.
  async function handleUpdateGrade(id: string, field: GradeField, grade: number | null) {
    const previous = prospects.find((p) => p.id === id)?.[field] ?? null;
    setProspects((prev) => prev.map((p) => p.id === id ? { ...p, [field]: grade } : p));
    const { error } = await supabase
      .from("prospects")
      .update({ [field]: grade, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) {
      log.error("update prospect grade", { msg: error.message, field });
      setProspects((prev) => prev.map((p) => p.id === id ? { ...p, [field]: previous } : p));
    }
  }

  // NFL draft round: 1–7, UNDRAFTED_ROUND (8), or null before the draft. Same
  // optimistic write-and-roll-back as the grades. Resolves false on a failed
  // write so the Big Board's one-time localStorage migration keeps that entry.
  async function handleUpdateDraftRound(id: string, round: number | null): Promise<boolean> {
    const previous = prospects.find((p) => p.id === id)?.draft_round ?? null;
    setProspects((prev) => prev.map((p) => p.id === id ? { ...p, draft_round: round } : p));
    const { error } = await supabase
      .from("prospects")
      .update({ draft_round: round, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) {
      log.error("update prospect draft round", { msg: error.message });
      setProspects((prev) => prev.map((p) => p.id === id ? { ...p, draft_round: previous } : p));
      return false;
    }
    return true;
  }

  // Chart Next's Not charting button and its Put back (2027-01-01): his charting
  // status to Not Charting, or back to Undecided (a charted game then reads as
  // Partial Chart by itself, deriveChartingDecision). The same optimistic
  // write-and-roll-back; resolves false on a failed write.
  async function handleSetNotCharting(target: Prospect, notCharting: boolean): Promise<boolean> {
    const id = target.id;
    const next: Prospect["charting_decision"] = notCharting ? "not_charting" : "pending";
    const previous = prospects.find((p) => p.id === id)?.charting_decision ?? "pending";
    setProspects((prev) => prev.map((p) => p.id === id ? { ...p, charting_decision: next } : p));
    const { error } = await supabase
      .from("prospects")
      .update({ charting_decision: next, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) {
      log.error("set prospect not charting", { msg: error.message, code: error.code });
      setProspects((prev) => prev.map((p) => p.id === id ? { ...p, charting_decision: previous } : p));
      return false;
    }
    return true;
  }

  // Will Play (Post): the role bucket he'll play on his NFL team (its key, or
  // "" for not set), from the Big Board's Post-Draft tab. Dynasty+ ranks his
  // role standing there. Optimistic; rolls back and resolves false on error.
  async function handleUpdateWillPlayPost(id: string, value: string): Promise<boolean> {
    const previous = prospects.find((p) => p.id === id)?.will_play_post ?? "";
    setProspects((prev) => prev.map((p) => p.id === id ? { ...p, will_play_post: value } : p));
    const { error } = await supabase
      .from("prospects")
      .update({ will_play_post: value, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) {
      log.error("update Will Play (Post)", { msg: error.message, code: error.code });
      setProspects((prev) => prev.map((p) => p.id === id ? { ...p, will_play_post: previous } : p));
      return false;
    }
    return true;
  }

  // The NFL draft's actual results for many prospects at once (the Big Board's
  // Post-Draft tab): round, overall pick and team. Optimistic per prospect; a
  // failed write rolls that prospect back. Resolves with how many failed.
  async function handleApplyDraftResults(updates: readonly DraftResultUpdate[]): Promise<number> {
    const before = new Map(prospects.map((p) => [p.id, { draft_round: p.draft_round, draft_pick: p.draft_pick, draft_team: p.draft_team }]));
    const byId = new Map(updates.map((u) => [u.id, u]));
    setProspects((prev) => prev.map((p) => {
      const u = byId.get(p.id);
      return u ? { ...p, draft_round: u.draft_round, draft_pick: u.draft_pick, draft_team: u.draft_team } : p;
    }));
    const stamp = new Date().toISOString();
    const results = await Promise.all(updates.map(async (u) => {
      const { error } = await supabase
        .from("prospects")
        .update({ draft_round: u.draft_round, draft_pick: u.draft_pick, draft_team: u.draft_team, updated_at: stamp })
        .eq("id", u.id);
      if (error) log.error("apply draft result", { msg: error.message });
      return error ? u.id : null;
    }));
    const failed = new Set(results.filter((id): id is string => id != null));
    if (failed.size) {
      setProspects((prev) => prev.map((p) => (failed.has(p.id) ? { ...p, ...before.get(p.id) } : p)));
    }
    return failed.size;
  }

  // Dynasty+'s team inputs (prospects.landing_inputs, migration 091) for one
  // or many prospects: a saved PFF room, or the user's vets ahead / QB grade /
  // offense / path, from the Big Board's Post-Draft tab. Each update is the
  // whole new value. Optimistic per prospect; a failed write rolls that one
  // back. Resolves with how many failed.
  async function handleSaveLandingInputs(updates: readonly { id: string; next: LandingSaved | null }[]): Promise<number> {
    const before = new Map(prospects.map((p) => [p.id, p.landing_inputs ?? null]));
    const byId = new Map(updates.map((u) => [u.id, u.next]));
    setProspects((prev) => prev.map((p) => (byId.has(p.id) ? { ...p, landing_inputs: byId.get(p.id)! } : p)));
    const stamp = new Date().toISOString();
    const results = await Promise.all(updates.map(async (u) => {
      const { error } = await supabase
        .from("prospects")
        .update({ landing_inputs: u.next, updated_at: stamp })
        .eq("id", u.id);
      if (error) log.error("save landing inputs (is migration 091 applied?)", { msg: error.message, code: error.code });
      return error ? u.id : null;
    }));
    const failed = new Set(results.filter((id): id is string => id != null));
    if (failed.size) {
      setProspects((prev) => prev.map((p) => (failed.has(p.id) ? { ...p, landing_inputs: before.get(p.id) ?? null } : p)));
    }
    return failed.size;
  }

  // Freeze a drafted prospect's AE Score (prospects.ae_score_lock, migration
  // 059). Optimistic; a failed write (e.g. the migration not applied yet) rolls
  // back, and the board keeps scoring that prospect live.
  async function handleLockAEScore(id: string, lock: AEScoreLock): Promise<boolean> {
    setProspects((prev) => prev.map((p) => p.id === id ? { ...p, ae_score_lock: lock } : p));
    const { error } = await supabase.from("prospects").update({ ae_score_lock: lock }).eq("id", id);
    if (error) {
      log.error("lock prospect AE Score (needs migration 059)", { msg: error.message });
      setProspects((prev) => prev.map((p) => p.id === id ? { ...p, ae_score_lock: null } : p));
      return false;
    }
    return true;
  }

  // Position rank: #1 WR, #1 QB, etc. — scoped to same position + draft class
  async function handleUpdateRank(id: string, targetRank: number) {
    const clamp = Math.max(1, targetRank);
    const mover = prospects.find((p) => p.id === id);
    if (!mover) return;

    const rankedOthers = prospects
      .filter((p) => p.personal_rank != null && p.id !== id
        && p.draft_class_year === mover.draft_class_year
        && p.position === mover.position)
      .sort((a, b) => (a.personal_rank ?? 0) - (b.personal_rank ?? 0));

    rankedOthers.splice(Math.min(clamp - 1, rankedOthers.length), 0, mover);

    const rankMap = new Map<string, number>(rankedOthers.map((p, i) => [p.id, i + 1]));
    const changed = rankedOthers.filter((p) => p.personal_rank !== rankMap.get(p.id));
    setProspects((prev) => prev.map((p) => rankMap.has(p.id) ? { ...p, personal_rank: rankMap.get(p.id)! } : p));

    await Promise.all(
      changed.map((p) =>
        supabase.from("prospects").update({ personal_rank: rankMap.get(p.id), updated_at: new Date().toISOString() }).eq("id", p.id)
      )
    );
  }

  // Overall rank: #1 across all positions within a draft class. The draft
  // board's order comes from it, so the move is one all-or-nothing call
  // (migration 068's move_prospect_overall_rank): the server moves him and
  // renumbers the class 1..N, and a failure can't leave the class half
  // renumbered. The board repaints at once; the server's ranks replace that
  // guess if they differ, and a failed call puts the old ranks back.
  async function handleUpdateOverallRank(id: string, targetRank: number) {
    const clamp = Math.max(1, targetRank);
    const mover = prospects.find((p) => p.id === id);
    if (!mover) return;
    const cls = mover.draft_class_year;

    const rankedOthers = prospects
      .filter((p) => p.overall_rank != null && p.id !== id && p.draft_class_year === cls)
      .sort((a, b) => (a.overall_rank ?? 0) - (b.overall_rank ?? 0));

    rankedOthers.splice(Math.min(clamp - 1, rankedOthers.length), 0, mover);

    const rankMap = new Map<string, number>(rankedOthers.map((p, i) => [p.id, i + 1]));
    const previous = new Map(prospects.filter((p) => p.draft_class_year === cls).map((p) => [p.id, p.overall_rank]));
    setProspects((prev) => prev.map((p) => rankMap.has(p.id) ? { ...p, overall_rank: rankMap.get(p.id)! } : p));

    const { data, error } = await supabase.rpc("move_prospect_overall_rank", { p_id: id, p_rank: clamp });
    if (error) {
      log.error("move prospect overall rank (needs migration 068)", { msg: error.message, code: error.code });
      setProspects((prev) => prev.map((p) => previous.has(p.id) ? { ...p, overall_rank: previous.get(p.id) ?? null } : p));
      return;
    }
    const server = new Map(((data ?? []) as { prospect_id: string; new_rank: number }[]).map((r) => [r.prospect_id, r.new_rank]));
    const differs = [...previous.keys()].some((pid) => (server.get(pid) ?? null) !== (rankMap.get(pid) ?? previous.get(pid) ?? null));
    if (differs) {
      setProspects((prev) => prev.map((p) => p.draft_class_year === cls ? { ...p, overall_rank: server.get(p.id) ?? null } : p));
    }
  }

  // Many prospects' OVR / position ranks in one all-or-nothing call (migration
  // 098's set_prospect_ranks): the Big Board's Realign ranks buttons and their
  // Undo. A field left out of an update keeps its value. The board repaints at
  // once; a failed call puts the old ranks back. False on a failed write.
  async function handleSetRanks(updates: ReadonlyMap<string, RankUpdate>): Promise<boolean> {
    if (updates.size === 0) return true;
    const before = new Map(prospects.filter((p) => updates.has(p.id))
      .map((p) => [p.id, { overall_rank: p.overall_rank, personal_rank: p.personal_rank }]));
    setProspects((prev) => prev.map((p) => (updates.has(p.id) ? { ...p, ...updates.get(p.id) } : p)));
    const { error } = await supabase.rpc("set_prospect_ranks", { p_ranks: Object.fromEntries(updates) });
    if (error) {
      log.error("set prospect ranks (needs migration 098)", { msg: error.message, code: error.code });
      setProspects((prev) => prev.map((p) => (before.has(p.id) ? { ...p, ...before.get(p.id) } : p)));
      return false;
    }
    return true;
  }

  // Pre-draft grades that mirror the Dynasty Score (lib/scouting/preGradeMirror.ts),
  // from the Big Board, many in one call (migration 098's
  // save_prospect_pre_grades). Put into state once written, so the report and
  // the charting pages show them; a failed write changes nothing. Stable, like
  // handleSaveBoardScores.
  const handleSavePreGrades = useCallback(async (grades: ReadonlyMap<string, number>): Promise<boolean> => {
    const { error } = await supabase.rpc("save_prospect_pre_grades", { p_grades: Object.fromEntries(grades) });
    if (error) {
      log.error("save mirrored pre-draft grades (needs migration 098)", { msg: error.message, code: error.code });
      return false;
    }
    setProspects((prev) => prev.map((p) => (grades.has(p.id) ? { ...p, pre_draft_grade: grades.get(p.id)! } : p)));
    return true;
  }, []);

  // Post-draft grades that mirror Dynasty+ once he's drafted
  // (lib/scouting/postGradeMirror.ts), the same way: migration 138's
  // save_prospect_post_grades.
  const handleSavePostGrades = useCallback(async (grades: ReadonlyMap<string, number>): Promise<boolean> => {
    const { error } = await supabase.rpc("save_prospect_post_grades", { p_grades: Object.fromEntries(grades) });
    if (error) {
      log.error("save mirrored post-draft grades (needs migration 138)", { msg: error.message, code: error.code });
      return false;
    }
    setProspects((prev) => prev.map((p) => (grades.has(p.id) ? { ...p, post_draft_grade: grades.get(p.id)! } : p)));
    return true;
  }, []);

  // The user's shared Big Board links (migration 105), once per visit. Owner-only
  // RLS: only their own rows come back.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { data, error } = await supabase.from("big_board_shares").select("class_year,token,rows,updated_at");
      if (cancelled) return;
      if (error) {
        const missing = error.code === "42P01" || error.code === "PGRST205" || /does not exist|could not find/i.test(error.message ?? "");
        if (missing) log.warn("big_board_shares missing (apply migration 105); Share board is off");
        else log.error("big_board_shares load (Share board is off)", { msg: error.message, code: error.code });
        setBoardSharesMissing(missing);
        return;
      }
      const rows = (data ?? []) as { class_year: number; token: string; rows: unknown; updated_at: string }[];
      setBoardShares(new Map(rows.map((r) => [r.class_year, {
        classYear: r.class_year, token: r.token, rows: parseSharedBoardRows(r.rows), updatedAt: r.updated_at,
      }])));
    })();
    return () => { cancelled = true; };
  }, []);

  // The user's Due now marks (migration 106), once per visit. Owner-only RLS.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { data, error } = await supabase.from("scouting_due_marks").select("item_key,cycle,value,done_at");
      if (cancelled) return;
      if (error) {
        const missing = error.code === "42P01" || error.code === "PGRST205" || /does not exist|could not find/i.test(error.message ?? "");
        if (missing) log.warn("scouting_due_marks missing (apply migration 106); Due now can't mark checks done");
        else log.error("scouting_due_marks load", { msg: error.message, code: error.code });
        setDueMarksState(missing ? "missing" : "failed");
        return;
      }
      const rows = (data ?? []) as { item_key: string; cycle: string; value: string | null; done_at: string }[];
      setDueMarks(new Map(rows.map((r) => [markKey(r.item_key, r.cycle), { doneAt: r.done_at, value: r.value }])));
      setDueMarksState("ok");
    })();
    return () => { cancelled = true; };
  }, []);

  // Mark a Due now check done for a cycle (marking again moves its date), with
  // a choice or null. Resolves to an error message, or null.
  const markDue = useCallback(async (key: string, cycle: string, value: string | null): Promise<string | null> => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return "Not signed in";
    const doneAt = new Date().toISOString();
    const { error } = await supabase
      .from("scouting_due_marks")
      .upsert({ user_id: user.id, item_key: key, cycle, value, done_at: doneAt }, { onConflict: "user_id,item_key,cycle" });
    if (error) {
      log.error("save due mark (needs migration 106)", { msg: error.message, code: error.code });
      return "Couldn't save (is migration 106 applied?)";
    }
    setDueMarks((prev) => new Map(prev ?? []).set(markKey(key, cycle), { doneAt, value }));
    return null;
  }, []);
  const unmarkDue = useCallback(async (key: string, cycle: string): Promise<string | null> => {
    const { error } = await supabase.from("scouting_due_marks").delete().eq("item_key", key).eq("cycle", cycle);
    if (error) {
      log.error("remove due mark", { msg: error.message, code: error.code });
      return "Couldn't undo";
    }
    setDueMarks((prev) => {
      const next = new Map(prev ?? []);
      next.delete(markKey(key, cycle));
      return next;
    });
    return null;
  }, []);

  // Save one class's shared board rows (creates its link the first time) and
  // keep them as saved, so the Big Board only writes again when they change.
  // Resolves with the link token, or null on a failed write. Stable, so the
  // Big Board's save delay isn't restarted by every render here.
  const handleSaveBoardShare = useCallback(async (year: number, rows: SharedBoardRow[]): Promise<string | null> => {
    const { data, error } = await supabase.rpc("save_big_board_share", { p_class_year: year, p_rows: rows });
    if (error || typeof data !== "string") {
      log.error("save shared board (needs migration 105)", { year, msg: error?.message, code: error?.code });
      return null;
    }
    const share: BoardShare = { classYear: year, token: data, rows, updatedAt: new Date().toISOString() };
    setBoardShares((prev) => new Map(prev ?? []).set(year, share));
    return data;
  }, []);

  // Redacted on shared Big Board links (prospects.share_redacted, migration
  // 105). Optimistic; a failed write (e.g. 105 not applied) rolls back, so the
  // board never shows him hidden while the link still shows him.
  const handleSetShareRedacted = useCallback(async (id: string, redacted: boolean): Promise<boolean> => {
    setProspects((prev) => prev.map((p) => (p.id === id ? { ...p, share_redacted: redacted } : p)));
    const { error } = await supabase.from("prospects").update({ share_redacted: redacted }).eq("id", id);
    if (error) {
      log.error("set share_redacted (needs migration 105)", { msg: error.message, code: error.code });
      setProspects((prev) => prev.map((p) => (p.id === id ? { ...p, share_redacted: !redacted } : p)));
      return false;
    }
    return true;
  }, []);

  // One class's consensus big board ranks: every QB / RB / WR / TE in the class
  // gets his rank or null, all or nothing, and the upload is kept in the same
  // call (migration 139's save_prospect_consensus_upload; before it, migration
  // 109's save_prospect_consensus and nothing kept: useConsensusUploads). State
  // takes the same values and the time the save stamped (consensusBoard.ts
  // applyConsensusSave), so Dynasty+ projects the picks at once and a
  // prospect's newest point lines up with the kept upload.
  const consensusUploads = useConsensusUploads();
  const saveConsensusUpload = consensusUploads.save;
  const handleSaveConsensus = useCallback(async (year: number, ranks: ReadonlyMap<string, number>, keep: ConsensusKeep): Promise<ConsensusSaveResult> => {
    const res = await saveConsensusUpload(year, ranks, keep);
    if (res.error == null) setProspects((prev) => applyConsensusSave(prev, year, ranks, res.at));
    return res;
  }, [saveConsensusUpload]);

  // The draft board's scores (prospects.board_scores, migration 068), many
  // prospects in one call. Not mirrored into state: the Big Board tracks what it
  // saved, and the Unwatched tab's order reads them as loaded (a Big Board
  // change shows there on the next page load). False on a failed write.
  // Stable, so the Big Board's save delay isn't restarted by every render here.
  const handleSaveBoardScores = useCallback(async (scores: Record<string, BoardScores>): Promise<boolean> => {
    const { error } = await supabase.rpc("save_prospect_board_scores", { p_scores: scores });
    if (error) {
      log.error("save draft board scores (needs migration 068)", { msg: error.message, code: error.code });
      return false;
    }
    return true;
  }, []);

  const hubTabs: { key: HubTab; label: string }[] = [
    { key: "prospects", label: "Prospects" },
    { key: "big_board", label: "Big Board" },
    { key: "chart_next", label: "Chart Next" },
    { key: "due_now",   label: "Due now" },
    { key: "analysis",  label: "Analysis" },
    { key: "compare",   label: "Compare" },
    { key: "recruits",  label: "Recruits" },
    { key: "pff_links", label: "PFF Links" },
    { key: "sleeper_links", label: "Sleeper Links" },
    { key: "college_status", label: "College status" },
    { key: "unwatched", label: "Unwatched" },
  ];

  // Logged games with no charted plays (Unwatched tab, and the count on its tab).
  const unwatchedGroups = useMemo(
    () => unwatchedByProspect(games, gameSnapStatsRows, prospects),
    [games, gameSnapStatsRows, prospects],
  );
  const unwatchedCount = unwatchedLoadFailed ? 0 : countUnwatched(unwatchedGroups);
  // Each prospect's charted games, for the Prospects lists' "6/8G" (charted /
  // logged). Null when the games or their play counts didn't load: the lists
  // then show the logged count alone, rather than calling every game uncharted.
  const chartedGames = useMemo(
    () => (unwatchedLoadFailed ? null : chartedGamesByProspect(games, gameSnapStatsRows)),
    [unwatchedLoadFailed, games, gameSnapStatsRows],
  );
  // Unranked prospects with logged games and none charted → their PFF grade:
  // the Prospects lists' Rank sort puts them after the ranked ones, best first.
  const readyGrades = useMemo(
    () => readyToChart(prospects, games, chartedGames, pffTotals),
    [prospects, games, chartedGames, pffTotals],
  );
  const classYears = useMemo(
    () => [...new Set(prospects.map((p) => p.draft_class_year))].sort((a, b) => a - b),
    [prospects],
  );

  // Due now's dated checks (lib/scouting/dueNow.ts), with the top-60 goal read
  // off Chart Next for the class being scouted. Their due count badges the
  // Due now tab; the data checks are read there once the plays load.
  const dueCalendar = useMemo(() => {
    const goal = loading ? null : buildChartNext(scoutingClassYear(dueNow), {
      prospects: prospectsWithStats, games, snapCounts: unwatchedLoadFailed ? null : gameSnapStatsRows,
      samplePlays: samplePlaysByProspect, pffTotals, routeCounts,
    }).goals.full;
    return calendarItems(dueNow, dueMarks ?? new Map(), goal, prospects);
  }, [loading, dueNow, prospectsWithStats, games, unwatchedLoadFailed, gameSnapStatsRows, samplePlaysByProspect, pffTotals, routeCounts, dueMarks, prospects]);
  // The Sleeper link (migration 110): re-checked each time the hub loads; sure matches save
  // themselves, and Due now lists what is left to pick (a data check that clears itself).
  const sleeperLinks = useSleeperLinks(prospects, !loading);
  const sleeperDue = useMemo(() => sleeperLinkItems(dueNow, sleeperLinks.list || sleeperLinks.saveState === "missing" ? {
    summaries: [...sleeperLinks.plans.values()].map((p) => ({
      classYear: p.classYear, total: p.rows.length, linked: p.counts.linked, toPick: p.counts.pick, broken: p.counts.broken, listed: p.listed,
    })),
    readAt: sleeperLinks.list?.fetchedAt ?? null,
    missing: sleeperLinks.saveState === "missing",
  } : null), [dueNow, sleeperLinks.list, sleeperLinks.plans, sleeperLinks.saveState]);
  const sleeperToPick = [...sleeperLinks.plans.values()].reduce((n, p) => n + p.counts.pick + p.counts.broken, 0);
  // Declared / Returning / Transferred (migration 140): the portal list is read each time the hub loads and the
  // sure transfers save themselves into the prospects here; Due now lists what is left to settle (clears itself)
  // and the dated declarations check.
  const applyStatusWrites = useCallback((writes: readonly StatusWrite[]) => {
    const byId = new Map(writes.map((w) => [w.id, w.college_status]));
    setProspects((prev) => prev.map((p) => (byId.has(p.id) ? { ...p, college_status: byId.get(p.id) ?? null } : p)));
  }, []);
  const applyFieldPatches = useCallback((patches: ReadonlyMap<string, ProspectFieldPatch>) => {
    setProspects((prev) => prev.map((p) => (patches.has(p.id) ? { ...p, ...patches.get(p.id) } : p)));
  }, []);
  const applyAdded = useCallback((added: readonly Prospect[]) => {
    setProspects((prev) => [...prev, ...added]);
  }, []);
  // The list players he said not to add (Due now marks, item decl_skip; migration 106).
  const declSkipped = useMemo(() => {
    const prefix = `${DECL_SKIP_ITEM}|`;
    return new Set([...(dueMarks?.keys() ?? [])].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)));
  }, [dueMarks]);
  const collegeStatus = useCollegeStatus(prospects, !loading, applyStatusWrites, applyFieldPatches, applyAdded, declSkipped);
  const skipListPlayer = useCallback((pl: ListPlayer) => markDue(DECL_SKIP_ITEM, skipMarkCycle(collegeStatus.cycle, pl.key), null), [markDue, collegeStatus.cycle]);
  const listPlan = collegeStatus.listPlan;
  const listToSettle = listPlan ? listPlan.counts.pick + listPlan.counts.differs + listPlan.counts.conflict + listPlan.newPlayers.length : 0;
  const statusToSettle = (collegeStatus.plan ? collegeStatus.plan.counts.pick + collegeStatus.plan.counts.differs : 0) + collegeStatus.checks.classMoves.length + listToSettle;
  const statusDue = useMemo(() => (loading ? [] : collegeStatusItems(dueNow, {
    cycle: collegeStatus.cycle,
    toPick: collegeStatus.plan?.counts.pick ?? 0,
    differs: collegeStatus.plan?.counts.differs ?? 0,
    classMoves: collegeStatus.checks.classMoves.length,
    schoolMoves: collegeStatus.checks.schoolMoves.length,
    undecided: collegeStatus.checks.undecided.length,
    withStatus: collegeStatus.checks.withStatus.length,
    portal: collegeStatus.portal && collegeStatus.plan ? { fetchedAt: collegeStatus.portal.fetchedAt, listed: collegeStatus.plan.listed } : null,
    lists: listPlan ? {
      toPick: listPlan.counts.pick, differs: listPlan.counts.differs, conflict: listPlan.counts.conflict, notOnLists: listPlan.newPlayers.length,
      filled: listPlan.counts.filled, listed: listPlan.listed,
    } : null,
    missing: collegeStatus.saveState === "missing",
  }, (key, cycle) => dueMarks?.get(markKey(key, cycle)) ?? null)), [loading, dueNow, collegeStatus.cycle, collegeStatus.plan, collegeStatus.checks, collegeStatus.portal, collegeStatus.saveState, dueMarks, listPlan]);
  const dueList = useMemo(() => [...dueCalendar, ...sleeperDue, ...statusDue], [dueCalendar, sleeperDue, statusDue]);
  const dueCount = dueList.filter((i) => i.state === "due").length;
  // The Catapult call made for a class: Chart Next shows its slow-tape conferences.
  const slowTapeShown = useCallback((year: number) => slowTapeOpen(dueMarks, year), [dueMarks]);

  // Unwatched / Chart Next tab → his board, on Chart Game with that game picked.
  const openGame = useCallback((p: Prospect, gameId: string) => {
    setPendingProspect(p);
    setPendingGameId(gameId);
    setReturnTab(tab !== "prospects" ? tab : null);
    setPositionTab(p.position as PositionTab);
    setTab("prospects");
  }, [setPositionTab, setTab, tab]);
  // Big Board, Chart Next or Analysis → his board.
  const openProspect = useCallback((p: Prospect) => {
    setPendingProspect(p);
    setPendingGameId(null);
    setReturnTab(tab !== "prospects" ? tab : null);
    setPositionTab(p.position as PositionTab);
    setTab("prospects");
  }, [setPositionTab, setTab, tab]);
  const openProspectById = useCallback((id: string) => {
    const p = prospects.find((x) => x.id === id);
    if (p) openProspect(p);
  }, [prospects, openProspect]);
  // The previous / next buttons on his page: another prospect's page in its place (Back still returns to where
  // the first one was opened from).
  const stepProspect = useCallback((p: Prospect) => {
    setPendingProspect(p);
    setPendingGameId(null);
    setPositionTab(p.position as PositionTab);
  }, [setPositionTab]);
  // His board's Back: to the tab he was opened from, when there was one.
  const onProspectClosed = useCallback(() => {
    if (!returnTab) return;
    setReturnTab(null);
    setTab(returnTab);
  }, [returnTab, setTab]);
  const onNavigated = useCallback(() => {
    setPendingProspect(null);
    setPendingGameId(null);
  }, []);

  // Where each game's tape is (Unwatched tab).
  const tapeSourceOf = useCallback(
    (g: ScoutingGame) => (tapeEdits.has(g.id) ? tapeEdits.get(g.id)! : g.tape_source ?? null),
    [tapeEdits],
  );
  const tapeSuggestions = useMemo(() => tapeSourceSuggestions(games.map(tapeSourceOf)), [games, tapeSourceOf]);
  const saveTapeSource = useCallback(async (gameId: string, source: string | null): Promise<string | null> => {
    const { error } = await supabase.from("scouting_games").update({ tape_source: source }).eq("id", gameId);
    if (error) {
      log.error("save tape source (needs migration 101)", { msg: error.message, code: error.code });
      return "Couldn't save (is migration 101 applied?)";
    }
    setTapeEdits((prev) => new Map(prev).set(gameId, source));
    return null;
  }, []);
  // Add / delete a game from the Unwatched tab. The list changes at once; the
  // hub then reloads so the views' counts (his games total) catch up, as a
  // board's own add / delete does. Each resolves to an error message, or null.
  const addUnwatchedGame = useCallback(async (
    prospectId: string, form: { year: number; opponent: string; type: string },
  ): Promise<string | null> => {
    const r = await addGame(supabase, prospectId, form, games);
    if (!r.ok) {
      if (r.detail) log.error("add game (Unwatched) failed", { msg: r.detail });
      return r.error;
    }
    setGames((prev) => [...prev, r.value]);
    reloadHub();
    return null;
  }, [games, reloadHub]);
  // The Add form's "already logged" warning: his games with that season and
  // opponent, with each one's charted plays (unwatchedGames.ts).
  const alreadyLogged = useCallback((prospectId: string, year: number, opponent: string): string | null => {
    const matches = sameGamesLogged(games.filter((g) => g.prospect_id === prospectId), year, opponent);
    if (matches.length === 0) return null;
    const snaps = new Map(gameSnapStatsRows.map((r) => [r.game_id, r.snaps_charted]));
    return alreadyLoggedWarning(matches, (id) => (unwatchedLoadFailed ? null : snaps.get(id) ?? 0));
  }, [games, gameSnapStatsRows, unwatchedLoadFailed]);
  // Only a game the server says still has no plays (unwatchedWrites.ts).
  const deleteUnwatchedGame = useCallback(async (gameId: string): Promise<string | null> => {
    const r = await deleteGameIfUnwatched(supabase, gameId);
    if (!r.ok) {
      if (r.detail) log.error("delete game (Unwatched) failed", { msg: r.detail });
      return r.error;
    }
    setGames((prev) => prev.filter((g) => g.id !== gameId));
    reloadHub();
    return null;
  }, [reloadHub]);


  // Charted snaps per prospect, for the header: every game's
  // (prospect_game_snap_stats), a set-aside imported game's included: the
  // header counts tape work, not samples (sampleGames.ts). If that view didn't
  // load, the four prospect_*_stats views' totals (WR's on prospectsWithStats),
  // which leave set-aside games out.
  const snapsByProspect = useMemo(() => {
    const m = new Map<string, number>();
    if (!unwatchedLoadFailed) {
      for (const r of gameSnapStatsRows) {
        if (r.snaps_charted > 0) m.set(r.prospect_id, (m.get(r.prospect_id) ?? 0) + r.snaps_charted);
      }
      return m;
    }
    for (const p of prospectsWithStats) {
      if (p.total_snaps > 0) m.set(p.id, p.total_snaps);
    }
    for (const r of posSnapsRows) {
      if (r.total_snaps > 0) m.set(r.prospect_id, r.total_snaps);
    }
    return m;
  }, [unwatchedLoadFailed, gameSnapStatsRows, prospectsWithStats, posSnapsRows]);

  // Prospects · Full · Partial · Logged · charted Games · charted Snaps, per
  // class and position (lib/scouting/hubHeaderCounts.ts).
  const headerBreakdown = useMemo(
    () => hubHeaderBreakdown(prospectsWithStats, chartedGames, snapsByProspect, POSITIONS),
    [prospectsWithStats, chartedGames, snapsByProspect],
  );

  // One line for the class in view (the class picked, else the class being scouted): its prospects by position.
  // The full class-by-position grid opens from "Charting by class".
  const classSummary = useMemo(() => {
    if (headerBreakdown.length === 0) return null;
    const want = draftYearFilter ?? scoutingClassYear(dueNow);
    const row = headerBreakdown.find((r) => r.year === want) ?? headerBreakdown[0];
    const total = row.positions.reduce((n, r) => n + r.prospects, 0);
    return `${row.year} class · ${total.toLocaleString()} ${total === 1 ? "prospect" : "prospects"} · ${row.positions.map((r) => `${r.pos} ${r.prospects}`).join(" · ")}`;
  }, [headerBreakdown, draftYearFilter, dueNow]);

  // What "Charting by class" shows: the class picked on a tab that has the class picker, and the position the
  // Prospects list or the Big Board has picked (ClassCountsPanel.tsx).
  const countsYear = CLASS_PICKER_TABS.has(tab) ? draftYearFilter : null;
  const countsPos = tab === "prospects" ? positionTab : tab === "big_board" ? boardPosition : null;

  // What a prospect's page reads from the hub (ScoutingNav.tsx).
  const backLabel = returnTab ? hubTabs.find((t) => t.key === returnTab)?.label ?? "Back" : "Prospects";
  const scoutingNav = useMemo<ScoutingNav>(() => ({
    backLabel,
    setOpen: setOpenedProspect,
    place: (p) => prospectPlace(prospectsWithStats, p),
    step: stepProspect,
    collegeStatus: { cycle: collegeStatus.cycle, setStatus: collegeStatus.setStatus, clear: collegeStatus.clear, off: collegeStatus.saveState === "missing" },
  }), [backLabel, prospectsWithStats, stepProspect, collegeStatus.cycle, collegeStatus.setStatus, collegeStatus.clear, collegeStatus.saveState]);

  // A prospect's Overview page: the Big Board's inputs, so its AE Score,
  // Dynasty and percentiles match the board's (useProspectScores).
  const overviewData = useMemo<OverviewData>(() => ({
    prospects: prospectsWithStats, games, rbPlays, qbPlays, tePlays,
    gameRouteCells, gradingData, pffTotals, draftPicks, loadPositionPlays, scoresReady, playsLoaded, playerSharing, gameAlignment,
    consensusUploads: consensusUploads.uploads,
  }), [prospectsWithStats, games, rbPlays, qbPlays, tePlays, gameRouteCells, gradingData, pffTotals, draftPicks, loadPositionPlays, scoresReady, playsLoaded, playerSharing, gameAlignment, consensusUploads.uploads]);

  // The position picker, at the start of the Prospects list's toolbar (site revamp R18: it was a tab row of its
  // own). Each position's count is for the class picked.
  const positionPicker = (
    <Segmented
      label="Position"
      value={positionTab}
      onChange={(pos) => { setReturnTab(null); setPositionTab(pos); }}
      options={POSITION_TABS.map((pos) => {
        const n = prospectsWithStats.filter((p) => p.position === pos && (draftYearFilter == null || p.draft_class_year === draftYearFilter)).length;
        return { id: pos, label: <span title={`${n} ${POSITION_LABELS[pos]} ${n === 1 ? "prospect" : "prospects"}`}>{pos} <span className="font-normal text-ink-3">{n}</span></span> };
      })}
    />
  );

  // Shared props for all position hubs
  const hubProps = {
    overviewData,
    prospectsWithStats,
    loading,
    onAddProspect: handleAddProspect,
    onDataChanged: reloadHub,
    draftYearFilter,
    setDraftYearFilter,
    navigateToProspect: pendingProspect,
    navigateToGameId: pendingGameId,
    onNavigated,
    onProspectClosed,
    positionPicker,
    // League-wide (all charted prospects at that position) data — used by the
    // "Charts" tab's percentile-tiered radar (H1). WRHub ignores these extra
    // props since route_stats already lives on prospectsWithStats.
    games,
    rbPlays,
    qbPlays,
    tePlays,
    // Full-career success-rate breakdowns for the Prospects-list badges (Phase 3).
    qbDepthZoneStatsByProspect,
    rbRunTypeStatsByProspect,
    teCoverageStatsByProspect,
    teBlockStatsByProspect,
    // Charted games per prospect, for the Prospects lists' "6/8G".
    chartedGames,
    // Ready-to-chart prospects' PFF grades, for the lists' Rank sort.
    readyGrades,
  };

  // A prospect's page is open: his board draws the breadcrumb and his card, and the hub's own top goes.
  const pageOpen = tab === "prospects" && openedProspect != null;

  return (
    <div className="w-full px-4 py-6 text-white sm:px-6 lg:px-8">
      {!pageOpen && (
      <>
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
        <h1 className="font-display text-[36px] font-bold uppercase leading-none tracking-[0.02em] text-ink">Scouting</h1>
        <span className="flex-1" />
        {classSummary && <span className="text-[13px] tabular-nums text-ink-2">{classSummary}</span>}
        {headerBreakdown.length > 0 && (
          <button
            type="button"
            aria-expanded={countsOpen}
            aria-controls="scouting-class-counts"
            onClick={() => setCountsOpen((open) => !open)}
            className={`${buttonClass("secondary")} ${countsOpen ? "bg-selected" : ""}`}
          >
            Charting by class
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`transition-transform ${countsOpen ? "rotate-180" : ""}`}><path d="M6 9l6 6 6-6" /></svg>
          </button>
        )}
      </div>
              {/* The charting counts, following the class and position the tab in view has picked. */}
              {countsOpen && headerBreakdown.length > 0 && (
                <ClassCountsPanel id="scouting-class-counts" breakdown={headerBreakdown} year={countsYear} pos={countsPos} />
              )}

      {/* Main tabs: the one tab style (site revamp R2); scrolls sideways on a phone. */}
      <Tabs
        label="Scouting"
        className="mb-5 mt-4"
        active={tab}
        onSelect={(t) => { setReturnTab(null); setTab(t); }}
        tabs={hubTabs.map((t) => ({
          id: t.key,
          label: t.label,
          count: t.key === "due_now" ? dueCount : t.key === "sleeper_links" ? sleeperToPick : t.key === "college_status" ? statusToSettle : t.key === "unwatched" ? unwatchedCount : undefined,
          countNote:
            t.key === "due_now" ? `${dueCount} ${dueCount === 1 ? "check is" : "checks are"} due`
            : t.key === "sleeper_links" ? `${sleeperToPick} ${sleeperToPick === 1 ? "prospect" : "prospects"} to link by hand (Sleeper lists someone like him, not for sure)`
            : t.key === "college_status" ? `${statusToSettle} to settle: a portal or declaration-list match that isn't sure, a declared player not on your lists, or a prospect in the wrong class for his status`
            : t.key === "unwatched" ? `${unwatchedCount} logged ${unwatchedCount === 1 ? "game has" : "games have"} no charted plays`
            : undefined,
        }))}
      />
      </>
      )}

      {/* Content */}
      <ScoutingNavContext.Provider value={scoutingNav}>
      <div>
        {tab === "prospects" && (
          <>
            {/* The position picker sits at the start of the list's toolbar (hubProps.positionPicker). */}

            {positionTab === "WR" && <WRHub {...hubProps} wrModel={wrModel} />}
            {positionTab === "RB" && <RBHub {...hubProps} />}
            {positionTab === "QB" && <QBHub {...hubProps} />}
            {positionTab === "TE" && <TEHub {...hubProps} />}
          </>
        )}

        {tab === "big_board" && (
          <BigBoard
            prospects={prospectsWithStats}
            loading={loading}
            onSelectProspect={openProspect}
            onUpdateRank={handleUpdateRank}
            onUpdateOverallRank={handleUpdateOverallRank}
            onUpdateGrade={handleUpdateGrade}
            onUpdateDraftRound={handleUpdateDraftRound}
            draftYearFilter={draftYearFilter}
            setDraftYearFilter={setDraftYearFilter}
            games={games}
            rbPlays={rbPlays}
            qbPlays={qbPlays}
            tePlays={tePlays}
            loadPositionPlays={loadPositionPlays}
            gameRouteCells={gameRouteCells}
            scoresReady={scoresReady}
            onLockAEScore={handleLockAEScore}
            inputsComplete={inputsComplete}
            onSaveBoardScores={handleSaveBoardScores}
            onSavePreGrades={handleSavePreGrades}
            onSavePostGrades={handleSavePostGrades}
            onSetRanks={handleSetRanks}
            pffTotals={pffTotals}
            gradingData={gradingData}
            draftPicks={draftPicks}
            onReloadDraftPicks={reloadDraftPicks}
            onApplyDraftResults={handleApplyDraftResults}
            onUpdateWillPlayPost={handleUpdateWillPlayPost}
            onSaveLandingInputs={handleSaveLandingInputs}
            samplePlays={samplePlaysByProspect}
            boardShares={boardShares}
            boardSharesMissing={boardSharesMissing}
            onSaveBoardShare={handleSaveBoardShare}
            onSetShareRedacted={handleSetShareRedacted}
            onSaveConsensus={handleSaveConsensus}
            consensusUploads={consensusUploads}
            onPositionChange={setBoardPosition}
          />
        )}

        {tab === "chart_next" && (
          <ChartNextTab
            prospects={prospectsWithStats}
            games={games}
            snapCounts={unwatchedLoadFailed ? null : gameSnapStatsRows}
            samplePlays={samplePlaysByProspect}
            pffTotals={pffTotals}
            routeCounts={routeCounts}
            years={classYears}
            loading={loading}
            draftYearFilter={draftYearFilter}
            setDraftYearFilter={setDraftYearFilter}
            onOpenProspect={openProspect}
            onOpenGame={openGame}
            slowTapeShown={slowTapeShown}
            onSetNotCharting={handleSetNotCharting}
          />
        )}

        {tab === "due_now" && (
          <DueNowTab
            prospects={prospects}
            games={games}
            qbPlays={qbPlays}
            rbPlays={rbPlays}
            tePlays={tePlays}
            gameRouteCells={gameRouteCells}
            gradingData={gradingData}
            loadPositionPlays={loadPositionPlays}
            playsReady={scoresReady}
            dueCalendar={dueList}
            dueMarks={dueMarks}
            dueMarksState={dueMarksState}
            onMarkDue={markDue}
            onUnmarkDue={unmarkDue}
          />
        )}

        {tab === "analysis" && (
          <AnalysisHub
            prospects={prospects}
            prospectsWithStats={prospectsWithStats}
            games={games}
            rbPlays={rbPlays}
            qbPlays={qbPlays}
            tePlays={tePlays}
            loadPositionPlays={loadPositionPlays}
            loading={loading}
            draftYearFilter={draftYearFilter}
            setDraftYearFilter={setDraftYearFilter}
            pffTotals={pffTotals}
            gradingData={gradingData}
            gameRouteCells={gameRouteCells}
            dueCount={dueCount}
            onOpenDueNow={() => setTab("due_now")}
            playsReady={scoresReady}
            onSelectProspect={openProspect}
          />
        )}

        {tab === "compare" && (
          <CompareProspectsTab
            prospects={prospects}
            prospectsWithStats={prospectsWithStats}
            games={games}
            rbPlays={rbPlays}
            qbPlays={qbPlays}
            tePlays={tePlays}
            loadPositionPlays={loadPositionPlays}
            loading={loading}
            pffTotals={pffTotals}
            gradingData={gradingData}
          />
        )}

        {tab === "recruits" && (
          <>
            <div className="mb-4">
              <Segmented
                label="Recruits view"
                value={recruitView}
                onChange={setRecruitView}
                options={[{ id: "list", label: "Class list" }, { id: "years", label: "By year" }]}
              />
            </div>
            {recruitView === "list" ? <RecruitsTab /> : <RecruitStatsTab />}
          </>
        )}

        {tab === "pff_links" && (
          <PffLinksTab onStatsChanged={reloadHub} />
        )}

        {tab === "sleeper_links" && (
          <SleeperLinksTab s={sleeperLinks} defaultYear={scoutingClassYear(dueNow)} />
        )}

        {tab === "college_status" && (
          <CollegeStatusTab s={collegeStatus} onOpenProspect={openProspectById} onSkip={skipListPlayer} skipOff={dueMarksState !== "ok"} />
        )}

        {tab === "unwatched" && (
          <UnwatchedTab
            groups={unwatchedGroups}
            years={classYears}
            loading={loading}
            failed={unwatchedLoadFailed}
            draftYearFilter={draftYearFilter}
            setDraftYearFilter={setDraftYearFilter}
            onOpenGame={openGame}
            tapeSourceOf={tapeSourceOf}
            tapeSuggestions={tapeSuggestions}
            onSaveTapeSource={saveTapeSource}
            prospects={prospects}
            onAddGame={addUnwatchedGame}
            alreadyLogged={alreadyLogged}
            onDeleteGame={deleteUnwatchedGame}
          />
        )}
      </div>
      </ScoutingNavContext.Provider>
    </div>
  );
}
