"use client";
import { useConfirm } from "../../lib/ConfirmContext";
import { Fragment, useState, useMemo, useRef, useEffect } from "react";
import type { ProspectWithStats, Prospect, RouteType, ScoutingGame, RBPlay, QBPlay, TEPlay, AEScoreLock, BoardScores } from "../../lib/types";
import { getLocalStorageItem, setLocalStorageItem } from "@/lib/hooks/useLocalStorage";
import {
  MIN_POOL,
  QB_FULL_TRUST, RB_FULL_TRUST, WR_ALL_FULL_TRUST, WR_CORE_FULL_TRUST, POSITION_BASELINE,
} from "../../lib/scouting/aeComposite";
import {
  PRIME_END_AGE, REFERENCE_ROOKIE_AGE,
  WEIGHT_MIN, WEIGHT_STEP, weightMax, gapDockLine,
  type DynastyBreakdown, type DynastyWeights,
} from "../../lib/scouting/dynastyScore";
import { type ProspectAge } from "../../lib/scouting/prospectAge";
import { DRAFT_ROUND_CHOICES, UNDRAFTED_ROUND, draftCapitalLabel, draftRoundLabel } from "../../lib/draftRound";
import type { DraftPickRow, DraftResultUpdate } from "../../lib/nflDraft";
import type { LandingSaved } from "../../lib/scouting/teamLanding";
import { landingLines } from "../../lib/scouting/landingSpot";
import { PRO_DAY_ADJUST, RB_SPEED_FLOOR, fortyDisplay } from "../../lib/scouting/speedFloor";
import { LIGHT_INSIDE } from "../../lib/scouting/lightInsideFlag";
import { QB_TRAIT_KEYS, missingQBTraits } from "../../lib/scouting/qbTraits";
import PostDraftTab from "./PostDraftTab";
import { classDraftedBy, makeLock } from "../../lib/scouting/scoreLock";
import type { ProspectGameRouteCellsRow } from "../../lib/scouting/aggregateMerge";
import { contextWhat, HEADLINE_LABEL, type HeadlineKey, type MetricContext } from "../../lib/scouting/contextGrading";
import { COV } from "../../lib/scouting/gameContext";
import { SEASON_DECAY } from "../../lib/scouting/seasonWeight";
import { POS_COLOR } from "../../lib/uiTheme";
import { levelRuleText, matchFor, noLevelReached, roleFitTooltip, roleLabel, roleTagRuleText, standAloneRuleText, versatileLeadText, versatileRuleText, type RoleFit } from "../../lib/scouting/roleFit";
import {
  parseGrade, formatGrade, gradeColor, gradeDelta, gradeTier, gradeTierRange, dynastyGradeCurveText, dynastyPlusGradeCurveText,
  GRADE_MIN, GRADE_MAX, GRADE_TIERS, type GradeField,
} from "../../lib/scouting/prospectGrade";
import { changedPreGrades, mirroredPreGrade } from "../../lib/scouting/preGradeMirror";
import { changedPostGrades, mirroredPostGrade } from "../../lib/scouting/postGradeMirror";
import { realignRanks, type RankUpdate } from "../../lib/scouting/realignRanks";
import { compareKind, compareRank, postDraftRanks, type CompareKind, type PostDraftRank } from "../../lib/scouting/postDraftRanks";
import { allClassRanks, type AllClassRank } from "../../lib/scouting/allClassRanks";
import { isUnrankInput, unrankUpdates } from "../../lib/scouting/rankReorder";
import { fmtVal, type ColDef } from "./stats/StatsTableShell";
import { pffCols, PFF_ALL_TAB_KEY, PFF_BOARD_KEYS, QB_STYLE_BOARD_COLS } from "./stats/pffCols";
import type { PffTotals, PffValues } from "../../lib/pff/totals";
import { pffPos } from "../../lib/pff/stats";
import { EMPTY_GRADING_DATA, type GradingData } from "../../lib/scouting/aeComponents";
import {
  COMPOSITE_HEADLINE, COMPOSITE_POS, isCompositePos, scoreViewsFrom, dynastyScores, aeScoreMissingReason, SAMPLE_UNIT,
  type AEKey, type AEMaps, type ScoreView, type ScoreViewMode,
} from "../../lib/scouting/prospectScores";
import { useProspectScores, useDynastyWeights } from "./shared/hooks/useProspectScores";
import { useAppSettingsContext } from "../../lib/AppSettingsContext";
import { SAMPLE_FULL, SAMPLE_TIERS, samplePct, sampleSizes, sampleText, type SampleSize } from "../../lib/scouting/sampleSize";
import { CHARTED_PLAYS, chartedCounts, isChartedPos, type ChartedCounts } from "../../lib/scouting/chartedCounts";
import { countsInSample } from "../../lib/scouting/sampleGames";
import { boardScoresKey, buildBoardScores, changedBoardScores, type BoardScoresValue } from "../../lib/scouting/boardScores";
import { roleDynastyScores } from "../../lib/scouting/roleDynasty";
import { buildSharedBoardRows, sharedBoardKey, type BoardShare, type SharedBoardInputs, type SharedBoardRow } from "../../lib/scouting/sharedBoard";
import type { SamplePlays } from "../../lib/scouting/aggregateMerge";
import { measuredShort, measuredTitle } from "../../lib/scouting/measuredSize";
import BoardShareControl from "./BoardShareControl";
import ClassPicker from "./shared/ClassPicker";
import { AllStarChip, CollegeStatusChip } from "./ProspectRowMeta";
import StatusFilterPicker from "./status/StatusFilterPicker";
import { passesStatusFilter, shownAllStar, shownOrSenior, statusCycle, type StatusFilter } from "../../lib/scouting/collegeStatus";
import Segmented, { SEARCH_CLASS } from "../ui/Segmented";
import { buttonClass } from "../ui/Button";
import { useRememberedState } from "../../lib/hooks/useRememberedState";
import ConsensusPanel from "./consensus/ConsensusPanel";
import ScoreRulesDialog from "./ScoreRulesDialog";
import type { CompositePos } from "../../lib/scouting/aeComposite";
import { classConsensusAt, consensusStatus, notOnConsensusTitle, projectedCapitalLabel, projectedUndraftedLabel } from "../../lib/scouting/consensusBoard";
import { consensusHistory, consensusMarkLines, consensusMarks, type ConsensusKeep } from "../../lib/scouting/consensusHistory";
import type { ConsensusSaveResult, ConsensusUploadsView } from "./shared/hooks/useConsensusUploads";

type LoadPositionPlaysFn = (pos: "RB" | "QB" | "TE") => void;

type BoardTab = "all" | "QB" | "RB" | "WR" | "TE" | "post";

// One column per Above-Expected metric (AEKey, prospectScores.ts). The All tab
// shows every headline column (a row fills only its own position's); a
// position tab shows its own headline metrics plus, for QB and RB, the
// Analysis tables' breakdown columns (`breakdown: true`, never on All). `group`
// is the header band each column sits under. Tooltips match the Analysis
// tables' so the two describe each metric the same way.
interface AEColumn {
  key: AEKey;
  label: string;
  pos: "QB" | "RB" | "WR" | "TE";
  group: "Above Exp" | "AAE Breakdown" | "SRAE Breakdown";
  breakdown?: true;
  tooltip: string;
}
const AE_COLUMNS: AEColumn[] = [
  { key: "aae",     label: "AAE",     pos: "QB", group: "Above Exp", tooltip: "Accuracy Above Expected — each throw judged against throws like it (all situation tags stacked). Min. 25 graded passes. Older seasons count a little less." },
  { key: "srae",    label: "SRAE",    pos: "RB", group: "Above Exp", tooltip: "Success Rate Above Expected — each run judged against runs like it (formation and loaded box stacked; on tagged runs also hit behind the line, short yardage, 3rd/4th down). Runs charted before the tags, with down and distance filled in from the play-by-play: short yardage only. Min. 15 runs. Older seasons count a little less." },
  { key: "sae",     label: "SAE",     pos: "WR", group: "Above Exp", tooltip: "Success (Open) Rate Above Expected — each route judged against routes like it (route, coverage incl. press, each route's own coverage effect, slot/outside, on/off line stacked; on tagged routes also double coverage, red zone and the switched-on sub-routes). Min. 15 routes. Older seasons count a little less." },
  { key: "csae",    label: "cSAE",    pos: "WR", group: "Above Exp", tooltip: "Core-Route SAE — same as SAE, but excludes Go (Nine) and Screen routes. Min. 15 core routes. Older seasons count a little less." },
  { key: "te_saer", label: "TE-SAER", pos: "TE", group: "Above Exp", tooltip: "Route SAE — Open Rate Above Expected, each route judged against routes like it (route and coverage incl. press, plus how that route plays against that coverage, borrowed from WR routes). Zone routes count in full, man / press at 0.7. Min. 15 rated routes. Older seasons count a little less." },
  { key: "te_saeb", label: "TE-SAEB", pos: "TE", group: "Above Exp", tooltip: "Block SAE — Block Success Above Expected, each block judged against blocks like it (run/pass, movement/inline, positioning stacked; on tagged blocks also who he blocked, red zone, short yardage, 3rd/4th down by pass/run). Min. 15 rated blocks. Older seasons count a little less." },
  { key: "aae_out",   label: "Outside",      pos: "QB", group: "AAE Breakdown", breakdown: true, tooltip: "AAE on outside throws (left or right third of the field), each judged against throws like it. Min. 10 such throws." },
  { key: "aae_in",    label: "Inside",       pos: "QB", group: "AAE Breakdown", breakdown: true, tooltip: "AAE on inside throws (middle third of the field), each judged against throws like it. Min. 10 such throws." },
  { key: "aae_deep",  label: "Deep",         pos: "QB", group: "AAE Breakdown", breakdown: true, tooltip: "AAE on deep throws (20+ yds), each judged against throws like it. Min. 10 such throws." },
  { key: "aae_mid",   label: "Intermediate", pos: "QB", group: "AAE Breakdown", breakdown: true, tooltip: "AAE on intermediate throws (10–20 yds), each judged against throws like it. Min. 10 such throws." },
  { key: "aae_short", label: "Short",        pos: "QB", group: "AAE Breakdown", breakdown: true, tooltip: "AAE on short throws (under 10 yds), each judged against throws like it. Min. 10 such throws." },
  { key: "srae_out",  label: "Outside",      pos: "RB", group: "SRAE Breakdown", breakdown: true, tooltip: "SRAE on outside runs (outside zone + outside man gap), each judged against outside runs like it (formation and loaded box stacked; tagged runs also hit behind the line, short yardage, 3rd/4th down). Min. 10 such runs." },
  { key: "srae_in",   label: "Inside",       pos: "RB", group: "SRAE Breakdown", breakdown: true, tooltip: "SRAE on inside runs (inside zone + inside man gap), each judged against inside runs like it (formation and loaded box stacked; tagged runs also hit behind the line, short yardage, 3rd/4th down). Min. 10 such runs." },
  { key: "srae_zone", label: "Zone",         pos: "RB", group: "SRAE Breakdown", breakdown: true, tooltip: "SRAE on zone runs (outside + inside zone), each judged against zone runs like it (formation and loaded box stacked; tagged runs also hit behind the line, short yardage, 3rd/4th down). Min. 10 such runs." },
  { key: "srae_mg",   label: "Man Gap",      pos: "RB", group: "SRAE Breakdown", breakdown: true, tooltip: "SRAE on man gap runs (outside + inside man gap), each judged against man gap runs like it (formation and loaded box stacked; tagged runs also hit behind the line, short yardage, 3rd/4th down). Min. 10 such runs." },
];

const PFF_BAND_TOOLTIP =
  "PFF's numbers over exactly the games you charted (never season totals). Counts add up game by game; " +
  "rates come from those sums (YPRR = PFF yards ÷ PFF routes); grades are PFF's own grade for those games. " +
  "Import or refresh in Scouting → PFF Links. The results you don't chart yourself (BTT%, TWP%, QB rushing, " +
  "YCO/A, YPRR, YAC) are part of the AE Score; grades aren't.";

const signed = (v: number, dp: number) => `${v >= 0 ? "+" : ""}${v.toFixed(dp)}`;

// Live scores, or a drafted class's scores as they stood at the draft
// (lib/scouting/scoreLock.ts). Per browser, a viewing preference.
const SCORE_VIEW_KEY = "bigBoardScoreView";
// How long the Dynasty sliders must sit still before the draft board's scores save.
const BOARD_SCORES_DELAY_MS = 1000;

// The scores the Realign ranks buttons order by.
type RealignBy = "dynasty" | "plus";
const REALIGN_LABEL: Record<RealignBy, string> = { dynasty: "Dynasty", plus: "Dynasty+" };

const WEIGHT_SLIDERS: { key: keyof DynastyWeights; label: string; hint: string }[] = [
  { key: "age",   label: "Age",   hint: "How much the career window (prime seasons left) counts" },
  { key: "size",  label: "Size",  hint: "How much size counts: RBs and WRs carrying more weight for their height gain, lean and very light ones lose" },
  { key: "speed", label: "Speed", hint: `How much an RB's speed floor counts: an RB whose Speed Score (weight × 200 ÷ 40⁴, a pro-day 40 +${PRO_DAY_ADJUST.toFixed(2)}) is under ${RB_SPEED_FLOOR.none} loses up to ${Math.abs(RB_SPEED_FLOOR.value).toFixed(1)} at 1×, all of it at ${RB_SPEED_FLOOR.full} and under. Never a bonus, and off once his class is drafted (May 1 of the draft year), when draft capital prices his speed in. No WR floor: from past combines, slow WRs hit as often as their draft pick says, while slow RBs fall short of theirs` },
  { key: "lightInside", label: "Light Inside", hint: `How much an RB's light-inside-runner red flag counts: an RB with the Inside tag (above average on inside runs, below on outside ones) on a light frame (pounds per inch of height, on his weigh-in when there is one) loses up to ${Math.abs(LIGHT_INSIDE.value).toFixed(1)} at 1×, all of it at ${LIGHT_INSIDE.full.toFixed(2)} lb per inch and under, none from ${LIGHT_INSIDE.none.toFixed(2)} (at 5'10": 189 lb and under / 196 and up). Halved to ${Math.abs(LIGHT_INSIDE.draftedValue).toFixed(2)} once his class is drafted. Never a bonus` },
  { key: "rushing", label: "QB Rushing", hint: "How much a QB's rushing counts: rushing yards per game over his PFF full seasons (carries × yards per carry, no TDs), 0 at the college median (26) up to +0.3 at 62+ at 1×, only as much as his passing allows (none in the bottom third of charted QBs, all of it in the top third)" },
  { key: "draft", label: "Draft", hint: "How much draft capital counts in Dynasty Score Plus: by overall pick, or the round's average when no pick is set" },
  { key: "gap", label: "Gap", hint: "How much a gap between his tape and his draft capital costs in Dynasty Score Plus: this share of the gap between his Dynasty Score and his draft capital (at the Draft slider's weight) comes off, so a player ranks high only when both agree. Never a bonus. 0 = off (the two are simply added); at 1 the higher of the two adds nothing" },
  { key: "landing", label: "Landing", hint: "How much his team's room counts in Dynasty Score Plus (2027 classes on): rookie competition (the players at his position his team drafted ahead of him; WRs and Move TEs count against each other), the established veterans ahead of him, and his path by year 2 (Post-Draft tab)" },
  { key: "role", label: "Role", hint: "How much role standing counts in Dynasty Score Plus (2027 classes on): where he ranks among his class's players at the role he'll play (Will Play (Post), else his best role bucket), up to ±0.25 at 1×" },
  { key: "offense", label: "Offense", hint: "How much his NFL offense counts in Dynasty Score Plus (2027 classes on): his starting QB's passing grade (not for a QB) and pass-heavy / balanced / run-heavy (Post-Draft tab), up to ±0.3 at 1×" },
];

// ── The table's shape (site revamp R18: the board in the site's look) ──
// The four columns that stay put when the board slides sideways: the drag handle, the rank, the sample dot, the name.
const W_GRIP = 28;
const W_RANK = 60;
const W_SMP = 48;
const L_RANK = W_GRIP;
const L_SMP = W_GRIP + W_RANK;
const L_NAME = W_GRIP + W_RANK + W_SMP;
const STICKY_TD = "sticky z-10 bg-card group-hover:bg-raised";
// The name stays put from a tablet up; on a phone it slides with the rest, or the four pinned columns would fill the screen.
const STICKY_NAME_TD = "sm:sticky z-10 bg-card group-hover:bg-raised";

/** The column bands. Columns hides a whole band; Core shows each band's `core` columns, Expanded all of them. */
type BandId = "rank" | "postrank" | "grade" | "draft" | "scores" | "charted" | "identity" | "role" | "ae" | "pff" | "style";
const BAND_NAMES: { id: BandId; label: string }[] = [
  { id: "rank", label: "Other rank" },
  { id: "postrank", label: "Post / pre-draft rank" },
  { id: "grade", label: "Grades" },
  { id: "draft", label: "NFL draft round" },
  { id: "scores", label: "Scores" },
  { id: "charted", label: "Charted" },
  { id: "identity", label: "Bio" },
  { id: "role", label: "Role" },
  { id: "ae", label: "Above expected" },
  { id: "pff", label: "PFF" },
  { id: "style", label: "QB style" },
];
interface BoardCol {
  head: React.ReactNode;
  cell: (p: ProspectWithStats) => React.ReactNode;
  /** Shown in Core (Expanded shows every column). */
  core?: boolean;
}
interface BoardBand { id: BandId; band: string; bandTitle?: string; cols: BoardCol[] }
/** Remembered on this device, like the site's other tables. */
interface BoardMemory { view: "core" | "expanded"; hidden: BandId[] }
const NO_BOARD_MEMORY: BoardMemory = { view: "core", hidden: [] };
export const BIG_BOARD_MEMORY_KEY = "table:scouting-big-board";

// Derived per-prospect values the sort reads.
interface SortContext {
  aeScores: Map<string, ScoreView>;
  dynasty: Map<string, DynastyBreakdown>;
  ages: Map<string, ProspectAge>;
  roles: Map<string, RoleFit>;
  pff: Map<string, PffValues>;
  samples: Map<string, SampleSize>;
  /** Charted games / snaps / throws-runs-routes (chartedCounts.ts). */
  counts: Map<string, ChartedCounts>;
  /** Pre grades that mirror the Dynasty Score (preGradeMirror.ts); the stored grade elsewhere. */
  preGrades: Map<string, number>;
  /** Post grades that mirror Dynasty+ once he's drafted (postGradeMirror.ts); the stored grade elsewhere. */
  postGrades: Map<string, number>;
  /** Each prospect's place in his class by Dynasty+ (postDraftRanks.ts); none without a Dynasty+ score. */
  postRanks: Map<string, PostDraftRank>;
  /** With Class on All, each prospect's place across every class by Pre grade (allClassRanks.ts), which OVR and
   *  POS then read and sort by; null with one class picked, where they are his saved ranks in it. */
  allClass: Map<string, AllClassRank> | null;
  /** The board's clock, for whether a class's draft is over (PostRk before it, PreRk after; compareRank). */
  now: Date;
}

type SortKey =
  | "pre_draft_grade" | "post_draft_grade" | "grade_delta"
  | "personal_rank" | "overall_rank"
  | "post_overall_rank" | "post_personal_rank" | "move_overall" | "move_personal"
  | "sample" | "charted_games" | "charted_snaps" | "charted_plays" | "ae_score" | "dynasty" | "dynasty_plus" | "role" | "name" | "school" | "conference" | "draft_class_year" | "height" | "weight" | "forty" | "age" | "position"
  | "total_routes" | "total_games" | "targets" | "catches" | "drops"
  | "success_rate" | "target_rate" | "adj_success_above_exp" | `ae_${AEKey}`
  | "pct_left" | "pct_right" | "pct_slot" | "pct_backfield"
  | "depth_behind_los" | "depth_on_los" | "total_snaps"
  | "cvg_man" | "cvg_man_catch" | "cvg_zone" | "cvg_zone_catch"
  | "cvg_double" | "cvg_double_catch" | "cvg_press" | "cvg_press_catch"
  | `rt_${RouteType}_count` | `rt_${RouteType}_targets` | `rt_${RouteType}_catches` | `rt_${RouteType}_rate`
  | "cvg_man_rate" | "cvg_zone_rate" | "cvg_press_rate"
  | "open_pct_slot" | "open_pct_slot_on" | "open_pct_slot_off"
  | "open_pct_right" | "open_pct_right_on" | "open_pct_right_off"
  | "open_pct_left" | "open_pct_left_on" | "open_pct_left_off"
  | "open_pct_backfield"
  | `pff_${string}`
;

interface Props {
  prospects: ProspectWithStats[];
  loading: boolean;
  onSelectProspect: (p: Prospect) => void;
  onUpdateRank: (id: string, rank: number) => Promise<void>;
  onUpdateOverallRank: (id: string, rank: number) => Promise<void>;
  /** Persist a pre/post draft grade (1.0-100.0, one decimal) or null to clear it. */
  onUpdateGrade: (id: string, field: GradeField, grade: number | null) => Promise<void>;
  /** Persist the NFL draft round (1–7, UNDRAFTED_ROUND) or null; false if the write failed. */
  onUpdateDraftRound: (id: string, round: number | null) => Promise<boolean>;
  draftYearFilter: number | null;
  setDraftYearFilter: (y: number | null) => void;
  // Raw plays + games are lazy-loaded by ScoutingHub. The board triggers
  // load via loadPositionPlays on mount and uses the resulting plays to
  // compute the Above-Expected columns (AAE / SRAE / TE-SAER / TE-SAEB; WR's
  // SAE / cSAE arrive pre-aggregated on the prospect).
  games: ScoutingGame[];
  rbPlays: RBPlay[];
  qbPlays: QBPlay[];
  tePlays: TEPlay[];
  loadPositionPlays: LoadPositionPlaysFn;
  /** Per-game WR route cells (migration 058), for the AE Score's opponent
   *  adjustment. Null when the view didn't load. */
  gameRouteCells?: ProspectGameRouteCellsRow[] | null;
  /** Every lazy input has loaded, so a score is safe to freeze. */
  scoresReady?: boolean;
  /** Save a drafted prospect's frozen AE Score; false if the write failed. */
  onLockAEScore?: (id: string, lock: AEScoreLock) => Promise<boolean>;
  /** Stored NFL draft results (migration 090), for Dynasty+ rookie competition. */
  draftPicks?: readonly DraftPickRow[];
  /** Read the stored draft results again (after the Post-Draft tab loads a year). */
  onReloadDraftPicks?: () => void;
  /** Write actual draft results (round, pick, team) to prospects; resolves with how many failed. */
  onApplyDraftResults?: (updates: readonly DraftResultUpdate[]) => Promise<number>;
  /** Save a prospect's Will Play (Post) (a role key, or "" for not set); false if the write failed. */
  onUpdateWillPlayPost?: (id: string, value: string) => Promise<boolean>;
  /** Save prospects' Dynasty+ team inputs (prospects.landing_inputs, migration 091); resolves with how many failed. */
  onSaveLandingInputs?: (updates: readonly { id: string; next: LandingSaved | null }[]) => Promise<number>;
  /** None of the hub's loads failed, so the scores are complete enough to save
   *  for the draft board. */
  inputsComplete?: boolean;
  /** Save prospects' draft-board scores (prospects.board_scores, migration 068)
   *  in one call; false if the write failed. */
  onSaveBoardScores?: (scores: Record<string, BoardScores>) => Promise<boolean>;
  /** Save the Pre grades that mirror the Dynasty Score (migration 098) in one
   *  call; false if the write failed. */
  onSavePreGrades?: (grades: ReadonlyMap<string, number>) => Promise<boolean>;
  /** Save the Post grades that mirror Dynasty+ (migration 138) in one call;
   *  false if the write failed. */
  onSavePostGrades?: (grades: ReadonlyMap<string, number>) => Promise<boolean>;
  /** Set many prospects' OVR / position ranks in one call (migration 098), for
   *  Realign ranks and its Undo; false if the write failed. Without it the
   *  buttons don't show. */
  onSetRanks?: (updates: ReadonlyMap<string, RankUpdate>) => Promise<boolean>;
  /** PFF over each prospect's charted games (ScoutingHub). */
  pffTotals?: Map<string, PffTotals>;
  /** PFF game rows and the migration-064 views, for the AE Score's per-player
   *  components (lib/scouting/aeComponents.ts). */
  gradingData?: GradingData;
  /** Exact QB / RB / TE sample plays (prospect_sample_counts, migration 102),
   *  for a shared board's Sample % under the dot's sample floor. */
  samplePlays?: ReadonlyMap<string, SamplePlays>;
  /** The user's shared board links by class year (migration 105); null while
   *  loading. Without it (and onSaveBoardShare) the Share button doesn't show. */
  boardShares?: ReadonlyMap<number, BoardShare> | null;
  /** The shared links' table isn't there yet (migration 105 not applied). */
  boardSharesMissing?: boolean;
  /** Save one class's shared board rows; resolves with its link token, or null
   *  if the write failed. */
  onSaveBoardShare?: (year: number, rows: SharedBoardRow[]) => Promise<string | null>;
  /** Mark a prospect Redacted on shared links (prospects.share_redacted,
   *  migration 105), or clear it; false if the write failed. Without it the
   *  toggle beside each name doesn't show. */
  onSetShareRedacted?: (id: string, redacted: boolean) => Promise<boolean>;
  /** Save one class's consensus big board ranks ({ prospect id: rank }; migration 109) and keep the
   *  upload (migration 139). Without it the Consensus board button doesn't show. */
  onSaveConsensus?: (year: number, ranks: ReadonlyMap<string, number>, keep: ConsensusKeep) => Promise<ConsensusSaveResult>;
  /** The kept consensus uploads (migration 139): Rising / Falling in the Consensus board panel and the
   *  ▲ ▼ beside a projected Dynasty+. Without it nothing moves. */
  consensusUploads?: ConsensusUploadsView;
  /** The position the board shows (null: every position, or the Post-draft view), for the hub's
   *  "Charting by class" panel to follow. Told on every change and again on mount. */
  onPositionChange?: (pos: "QB" | "RB" | "WR" | "TE" | null) => void;
}

/** The rank band's heading for the classes in view: PostRk while their drafts are ahead, PreRk once they are over,
 *  both when the board mixes the two (Class: All). */
function compareHeading(kinds: ReadonlySet<CompareKind>) {
  const post = kinds.has("post") || kinds.size === 0;
  const pre = kinds.has("pre");
  const postWords = (scope: string) => `PostRk (a class whose NFL draft is still ahead): his place ${scope} by Dynasty+, worked out here and not saved. Before the draft Dynasty+ prices his projected pick. No Dynasty+ score, no rank`;
  const preWords = "PreRk (a class whose NFL draft is over): the rank he held when round 1 started (the draft-eve record, frozen then). A class drafted before that record existed (2026) has none";
  return {
    label: post && pre ? "Post/PreRk" : pre ? "PreRk" : "PostRk",
    band: post && pre ? "Post / pre-draft rank" : pre ? "Pre-draft rank" : "Post-draft rank",
    rankTitle: (scope: string) => [post ? postWords(scope) : null, pre ? preWords : null].filter(Boolean).join(". "),
    moveTitle: (primary: string) => [
      post ? `Before the draft: ${primary} less PostRk, how many places Dynasty+ moves him from the rank he holds now` : null,
      pre ? `After the draft: PreRk less ${primary}, how far you moved him once the picks were in` : null,
    ].filter(Boolean).join(". ") + ". ▲ climbs, ▼ falls; opens biggest climb first",
  };
}

function getSortValue(
  p: ProspectWithStats,
  key: SortKey,
  aeMaps: AEMaps,
  ctx: SortContext,
): number | string | null {
  const BIG = 99999;
  // Ungraded sorts to the bottom in both directions' natural reading: -BIG keeps
  // it off the top of a descending (best-first) grade sort. Pre reads the
  // Dynasty mirror where there is one, as the cell shows; Post the Dynasty+ one.
  const pre = ctx.preGrades.get(p.id) ?? p.pre_draft_grade;
  if (key === "pre_draft_grade") return pre ?? -BIG;
  const post = ctx.postGrades.get(p.id) ?? p.post_draft_grade;
  if (key === "post_draft_grade") return post ?? -BIG;
  if (key === "grade_delta") return gradeDelta(pre, post) ?? -BIG;
  // Class on All: the ladder across every class; one without a place on it sorts last, as an unranked one does.
  if (key === "personal_rank") return (ctx.allClass ? ctx.allClass.get(p.id)?.position : p.personal_rank) ?? BIG;
  if (key === "overall_rank") return (ctx.allClass ? ctx.allClass.get(p.id)?.overall : p.overall_rank) ?? BIG;
  // PostRk before his class's draft is over, PreRk after, and the move; none (or no rank now) sinks both ways.
  if (key === "post_overall_rank") return compareRank(p, ctx.postRanks.get(p.id), "overall", ctx.now).rank;
  if (key === "post_personal_rank") return compareRank(p, ctx.postRanks.get(p.id), "position", ctx.now).rank;
  if (key === "move_overall") return compareRank(p, ctx.postRanks.get(p.id), "overall", ctx.now).move;
  if (key === "move_personal") return compareRank(p, ctx.postRanks.get(p.id), "position", ctx.now).move;
  if (key === "name") return p.name;
  // Share of a full sample; a position without one (none charted) sinks both ways.
  if (key === "sample") return ctx.samples.get(p.id)?.share ?? null;
  // Charted counts; still loading (or a position without them) sinks both ways.
  if (key === "charted_games") return ctx.counts.get(p.id)?.games ?? null;
  if (key === "charted_snaps") return ctx.counts.get(p.id)?.snaps ?? null;
  if (key === "charted_plays") return ctx.counts.get(p.id)?.plays ?? null;
  // Unscored (under the floor, or a position not in the score yet) sinks both ways.
  if (key === "ae_score") return ctx.aeScores.get(p.id)?.score ?? null;
  if (key === "dynasty") return ctx.dynasty.get(p.id)?.dynasty ?? null;
  if (key === "dynasty_plus") return ctx.dynasty.get(p.id)?.plus ?? null;
  // Groups each role together; no role (under the floor) sinks both ways.
  if (key === "role") { const f = ctx.roles.get(p.id); return f ? roleLabel(f) : null; }
  // null, not -BIG: on the All tab most rows have no value for a given AE
  // column (other positions), and the sort sinks those in both directions.
  if (key.startsWith("ae_")) return aeMaps[key.slice(3) as AEKey].get(p.id) ?? null;
  // PFF over the charted games; none sinks both ways.
  if (key.startsWith("pff_")) return ctx.pff.get(p.id)?.[key] ?? null;
  if (key === "school") return p.school;
  if (key === "conference") return p.conference ?? "";
  if (key === "position") return p.position;
  if (key === "draft_class_year") return p.draft_class_year;
  if (key === "height") return p.height || "ZZZ";
  if (key === "weight") return p.weight ?? BIG;
  // On the combine's scale (a pro day +0.05), a projection where there's no
  // real 40, fastest first; neither sinks both ways.
  if (key === "forty") return fortyDisplay(p)?.sortValue ?? null;
  if (key === "age") return ctx.ages.get(p.id)?.years ?? BIG;
  if (key === "total_routes") return p.total_routes;
  if (key === "total_games") return p.sample_games ?? p.total_games;
  if (key === "targets") return p.targets;
  if (key === "catches") return p.catches;
  if (key === "drops") return p.drops;
  if (key === "success_rate") return p.success_rate ?? -BIG;
  if (key === "target_rate") return p.target_rate ?? -BIG;
  if (key === "adj_success_above_exp") return p.adj_success_above_exp ?? -BIG;
  if (key === "pct_left") return p.pct_left ?? -BIG;
  if (key === "pct_right") return p.pct_right ?? -BIG;
  if (key === "pct_slot") return p.pct_slot ?? -BIG;
  if (key === "pct_backfield") return p.pct_backfield ?? -BIG;
  if (key === "depth_behind_los") return p.depth_behind_los;
  if (key === "depth_on_los") return p.depth_on_los;
  if (key === "total_snaps") return p.total_snaps;
  if (key === "cvg_man") return p.coverage_stats.man.count;
  if (key === "cvg_man_catch") return p.coverage_stats.man.catches;
  if (key === "cvg_zone") return p.coverage_stats.zone.count;
  if (key === "cvg_zone_catch") return p.coverage_stats.zone.catches;
  if (key === "cvg_double") return p.coverage_stats.double.count;
  if (key === "cvg_double_catch") return p.coverage_stats.double.catches;
  if (key === "cvg_press") return p.coverage_stats.press.count;
  if (key === "cvg_press_catch") return p.coverage_stats.press.catches;
  if (key === "cvg_man_rate") { const s = p.coverage_stats.man; return s.count > 0 ? s.open / s.count : -BIG; }
  if (key === "cvg_zone_rate") { const s = p.coverage_stats.zone; return s.count > 0 ? s.open / s.count : -BIG; }
  if (key === "cvg_press_rate") { const s = p.coverage_stats.press; return s.count > 0 ? s.open / s.count : -BIG; }
  if (key === "open_pct_slot") return p.open_pct_slot ?? -BIG;
  if (key === "open_pct_slot_on") return p.open_pct_slot_on_line ?? -BIG;
  if (key === "open_pct_slot_off") return p.open_pct_slot_off_line ?? -BIG;
  if (key === "open_pct_right") return p.open_pct_right ?? -BIG;
  if (key === "open_pct_right_on") return p.open_pct_right_on_line ?? -BIG;
  if (key === "open_pct_right_off") return p.open_pct_right_off_line ?? -BIG;
  if (key === "open_pct_left") return p.open_pct_left ?? -BIG;
  if (key === "open_pct_left_on") return p.open_pct_left_on_line ?? -BIG;
  if (key === "open_pct_left_off") return p.open_pct_left_off_line ?? -BIG;
  if (key === "open_pct_backfield") return p.open_pct_backfield ?? -BIG;
  if (key.startsWith("rt_")) {
    const parts = key.split("_");
    const stat = parts[parts.length - 1] as "count" | "targets" | "catches" | "rate";
    const rt = parts.slice(1, -1).join("_") as RouteType;
    if (stat === "rate") { const rs = p.route_stats[rt]; return rs && rs.count > 0 ? rs.open / rs.count : -BIG; }
    return p.route_stats[rt]?.[stat as "count" | "targets" | "catches"] ?? 0;
  }
  return 0;
}

export default function BigBoard({
  prospects,
  loading,
  onSelectProspect,
  onUpdateRank,
  onUpdateOverallRank,
  onUpdateGrade,
  onUpdateDraftRound,
  draftYearFilter,
  setDraftYearFilter,
  games,
  rbPlays,
  qbPlays,
  tePlays,
  loadPositionPlays,
  gameRouteCells = null,
  scoresReady = false,
  onLockAEScore,
  inputsComplete = true,
  onSaveBoardScores,
  onSavePreGrades,
  onSavePostGrades,
  onSetRanks,
  pffTotals,
  gradingData = EMPTY_GRADING_DATA,
  draftPicks,
  onReloadDraftPicks,
  onApplyDraftResults,
  onUpdateWillPlayPost,
  onSaveLandingInputs,
  samplePlays,
  boardShares,
  boardSharesMissing = false,
  onSaveBoardShare,
  onSetShareRedacted,
  onSaveConsensus,
  consensusUploads,
  onPositionChange,
}: Props) {
  const confirm = useConfirm();
  // Trigger lazy load of all three position plays the first time the
  // board renders. ScoutingHub no-ops if a position is already loaded
  // for the current games key, so this is safe to call repeatedly.
  useEffect(() => {
    loadPositionPlays("RB");
    loadPositionPlays("QB");
    loadPositionPlays("TE");
  }, [loadPositionPlays]);

  // Every score the board shows, computed by the same hook the prospect
  // Overview page uses (lib/scouting/prospectScores.ts), so the two always agree.
  // The AE columns keep the unadjusted values; the AE Score (and the Dynasty
  // scores built on it) take the opponent-strength and context adjustments.
  const {
    aeMaps, composite, compositeInputs, countOnlyRoutes, opponent, contextInfo,
    gameTiers, contextCov, liveScores, gamesByTier, defenseFaced, hsClass, recruitsReady, ages, roleFits, standings, pffVals, landing, rushing,
  } = useProspectScores({ prospects, games, rbPlays, qbPlays, tePlays, gameRouteCells, gradingData, pffTotals, draftPicks });

  const [scoreMode, setScoreMode] = useState<ScoreViewMode>(() =>
    getLocalStorageItem<ScoreViewMode>(SCORE_VIEW_KEY, "live") === "draft" ? "draft" : "live");
  function chooseScoreMode(mode: ScoreViewMode) {
    setScoreMode(mode);
    setLocalStorageItem(SCORE_VIEW_KEY, mode);
  }

  // AE Score per prospect: live (the composite plus a WR's alignment penalty,
  // from the hook; what draft-day snapshots save), or "As of draft"
  // (prospectScores.ts scoreViewsFrom). The penalty is part of the AE Score,
  // so Dynasty and Dynasty+ carry it.
  const scoreViews = useMemo(
    () => scoreViewsFrom(prospects, liveScores, scoreMode, new Date()),
    [prospects, liveScores, scoreMode],
  );

  // Snapshot each drafted prospect's AE Score the first time it's scored, once
  // every lazy input has landed: the draft-day record behind "As of draft".
  // One attempt per prospect per visit; a failed write (migration 059 not
  // applied) just means no snapshot.
  const lockAttemptedRef = useRef(new Set<string>());
  useEffect(() => {
    if (!scoresReady || !onLockAEScore) return;
    const now = new Date();
    const toLock = prospects.filter((p) =>
      classDraftedBy(p.draft_class_year, now) && !p.ae_score_lock && !lockAttemptedRef.current.has(p.id)
      && liveScores.has(p.id));
    if (toLock.length === 0) return;
    for (const p of toLock) lockAttemptedRef.current.add(p.id);
    void (async () => {
      for (const p of toLock) {
        const live = liveScores.get(p.id)!;
        await onLockAEScore(p.id, makeLock({ score: live.score, components: live.components, alignment: live.alignment, middle: live.middle, traits: live.traits, baseline: live.baseline }, now));
      }
    })();
  }, [scoresReady, prospects, liveScores, onLockAEScore]);

  const [boardTab, setBoardTab] = useState<BoardTab>("all");
  // Tell the hub which position is in view (its "Charting by class" panel follows it).
  useEffect(() => {
    onPositionChange?.(boardTab === "all" || boardTab === "post" ? null : boardTab);
  }, [boardTab, onPositionChange]);
  // All board sorts by overall_rank; position boards sort by personal_rank
  const [sortKey, setSortKey] = useState<SortKey>("overall_rank");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [search, setSearch] = useState("");

  const [editingRankId, setEditingRankId] = useState<string | null>(null);
  const [rankInput, setRankInput] = useState("");
  const [savingRankId, setSavingRankId] = useState<string | null>(null);

  // Grade editing is keyed by (id, field) because a row has two gradeable
  // cells — keying by id alone would open both at once.
  const [editingGrade, setEditingGrade] = useState<{ id: string; field: GradeField } | null>(null);
  const [gradeInput, setGradeInput] = useState("");
  const [savingGradeId, setSavingGradeId] = useState<string | null>(null);

  // The Round column used to keep a per-device projected round in
  // localStorage ("nflDraftRound", or rounds inside the older "nflDraftInfo"
  // map). It now reads and writes prospects.draft_round, so a round is the same
  // on every device and feeds Dynasty Score Plus. This moves any old local
  // rounds into the database once. A prospect that already has a database
  // round keeps it. Written entries leave localStorage; a failed write stays
  // for the next visit. "nflDraftInfo" itself is left alone: it also holds the
  // retired Draft Hub editor's Sleeper-id entries (draft board sync Stage 3
  // reads NFL draft slots from the prospect instead).
  const migratedRoundsRef = useRef(false);
  useEffect(() => {
    if (loading || prospects.length === 0 || migratedRoundsRef.current) return;
    migratedRoundsRef.current = true;
    const direct = getLocalStorageItem<Record<string, number>>("nflDraftRound", {});
    const local: Record<string, number> = { ...direct };
    if (Object.keys(direct).length === 0) {
      const legacy = getLocalStorageItem<Record<string, { round?: number | null }>>("nflDraftInfo", {});
      for (const [id, v] of Object.entries(legacy)) if (v && typeof v.round === "number") local[id] = v.round;
    }
    const byId = new Map(prospects.map((p) => [p.id, p]));
    const pending = Object.entries(local).filter(([id, rd]) =>
      byId.get(id)?.draft_round == null && byId.has(id) && DRAFT_ROUND_CHOICES.includes(rd));
    if (pending.length === 0 && Object.keys(direct).length === 0) return;
    void (async () => {
      const keep: Record<string, number> = {};
      for (const [id, rd] of pending) if (!(await onUpdateDraftRound(id, rd))) keep[id] = rd;
      setLocalStorageItem("nflDraftRound", keep);
    })();
  }, [loading, prospects, onUpdateDraftRound]);


  // The Dynasty sliders, saved to the account (the same on every device); the Overview page reads the same weights.
  const { weights, setWeight, reset: resetWeights } = useDynastyWeights();
  const weightsSavedTo = useAppSettingsContext().saveState;

  // Dynasty Score (+ Plus) for every prospect with an AE Score.
  const dynasty = useMemo(
    () => dynastyScores(prospects, scoreViews, hsClass, weights, { landing, rushing, roleFits }),
    [prospects, scoreViews, hsClass, weights, landing, rushing, roleFits],
  );

  // Each class's last consensus upload (consensusBoard.ts, migration 109): who
  // has no projected Dynasty+ because the list doesn't name him.
  const consensusAt = useMemo(() => classConsensusAt(prospects), [prospects]);
  // Every prospect's rank on each kept upload (consensusHistory.ts, migration 139).
  const keptUploads = consensusUploads?.uploads;
  const consensusHist = useMemo(() => consensusHistory(keptUploads ?? [], prospects), [keptUploads, prospects]);
  const [consensusOpen, setConsensusOpen] = useState(false);
  // The Rules popout's position (scoreRules.ts), or null when closed.
  const [rulesPos, setRulesPos] = useState<CompositePos | null>(null);
  // Core or Expanded and the hidden bands (remembered); what the toolbar's three buttons have open (not remembered).
  const [boardMemory, setBoardMemory] = useRememberedState<BoardMemory>(BIG_BOARD_MEMORY_KEY, NO_BOARD_MEMORY);
  const expanded = boardMemory.view === "expanded";
  const hiddenBands = useMemo(() => new Set<BandId>(boardMemory.hidden ?? []), [boardMemory.hidden]);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [keyOpen, setKeyOpen] = useState(false);
  // The position the board was on, for coming back from Post-draft.
  const [lastPositionTab, setLastPositionTab] = useState<Exclude<BoardTab, "post">>("all");

  // Each prospect's charted sample against his position's full sample
  // (sampleSize.ts): the dot beside the rank. Always live, in either score view.
  const samples = useMemo(() => sampleSizes(prospects, compositeInputs, countOnlyRoutes), [prospects, compositeInputs, countOnlyRoutes]);
  // Imported games each prospect has set aside (sampleGames.ts), for the dot's tooltip.
  const setAsideBy = useMemo(() => {
    const m = new Map<string, number>();
    for (const g of games) if (!countsInSample(g)) m.set(g.prospect_id, (m.get(g.prospect_id) ?? 0) + 1);
    return m;
  }, [games]);

  // Charted games, snaps and throws / runs / routes (chartedCounts.ts), counted
  // as the Analysis tables count them. QB / RB / TE wait for their plays.
  const counts = useMemo(
    () => chartedCounts(prospects, games, { qb: qbPlays, rb: rbPlays, te: tePlays }, scoresReady),
    [prospects, games, qbPlays, rbPlays, tePlays, scoresReady],
  );

  // The draft board's scores (prospects.board_scores, migration 068;
  // boardScores.ts): Dynasty, Dynasty+ and the sample dot as of this visit.
  // Always live, whatever this screen shows, at the
  // sliders' weights. Saved once every input has landed (the plays, the hub's
  // other loads, the 247 index behind estimated ages), changed rows only, in
  // one call. A slider drag settles first, leaving the board saves anything
  // still pending, and saves run one after another so an older one can't land
  // last.
  const liveViews = useMemo(() => scoreViewsFrom(prospects, liveScores, "live", new Date()), [prospects, liveScores]);
  const savedDynasty = useMemo(
    () => dynastyScores(prospects, liveViews, hsClass, weights, { landing, rushing, roleFits }),
    [prospects, liveViews, hsClass, weights, landing, rushing, roleFits],
  );
  // A WR's X / Z / Slot reads go with them (D7b): his role fits and Dynasty by role
  // (the pool read once here, as the prospect report reads it), for the depth chart's
  // out-of-position flag (lib/outOfPosition.ts).
  const savedRoles = useMemo(
    () => ({ fits: roleFits, byRole: roleDynastyScores(prospects, liveViews, savedDynasty, roleFits, composite) }),
    [prospects, liveViews, savedDynasty, roleFits, composite],
  );
  const boardScores = useMemo(
    () => buildBoardScores(prospects, savedDynasty, samples, weights, savedRoles),
    [prospects, savedDynasty, samples, weights, savedRoles],
  );
  const canSaveScores = scoresReady && inputsComplete && recruitsReady && onSaveBoardScores != null;
  // What this visit has written (or is writing), by boardScoresKey.
  const savedScoresRef = useRef(new Map<string, string | null>());
  const pendingScoresRef = useRef<Map<string, BoardScoresValue> | null>(null);
  const saveChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const flushScoresRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (!canSaveScores || !onSaveBoardScores) return;
    const changed = changedBoardScores(prospects, boardScores, savedScoresRef.current);
    pendingScoresRef.current = changed.size ? changed : null;
    if (!changed.size) return;
    const flush = () => {
      const rows = pendingScoresRef.current;
      pendingScoresRef.current = null;
      if (!rows) return;
      const before = new Map([...rows.keys()].map((id) => [id, savedScoresRef.current.get(id)]));
      for (const [id, v] of rows) savedScoresRef.current.set(id, boardScoresKey(v));
      const savedAt = new Date().toISOString();
      const payload = Object.fromEntries([...rows].map(([id, v]) => [id, { ...v, saved_at: savedAt }]));
      saveChainRef.current = saveChainRef.current
        .then(() => onSaveBoardScores(payload))
        .catch(() => false)
        .then((ok) => {
          if (ok) return;
          // Failed: forget them, so the next change tries again.
          for (const [id, prev] of before) {
            if (prev === undefined) savedScoresRef.current.delete(id);
            else savedScoresRef.current.set(id, prev);
          }
        });
    };
    flushScoresRef.current = flush;
    const timer = setTimeout(flush, BOARD_SCORES_DELAY_MS);
    return () => clearTimeout(timer);
  }, [canSaveScores, prospects, boardScores, onSaveBoardScores]);
  useEffect(() => () => flushScoresRef.current(), []);

  // The Pre grade mirrors the live Dynasty Score on the curve, drafted classes
  // too (preGradeMirror.ts). Prospects without a Dynasty Score aren't in
  // here: their stored grade shows.
  const mirroredPre = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of prospects) {
      const g = mirroredPreGrade(savedDynasty.get(p.id)?.dynasty);
      if (g != null) m.set(p.id, g);
    }
    return m;
  }, [prospects, savedDynasty]);
  const preGradeOf = (p: ProspectWithStats) => mirroredPre.get(p.id) ?? p.pre_draft_grade;

  // Save the mirrored grades to prospects.pre_draft_grade (migration 098), so
  // the report and the charting pages show them too: behind the same gate as
  // the draft board's scores, once the sliders settle, changed rows only, in
  // one call. A grade this visit already tried isn't sent again until it
  // changes, so a failed write doesn't retry on every render.
  const canSavePre = scoresReady && inputsComplete && recruitsReady && onSavePreGrades != null;
  const triedPreRef = useRef(new Map<string, number>());
  useEffect(() => {
    if (!canSavePre || !onSavePreGrades) return;
    const changed = changedPreGrades(prospects, mirroredPre, triedPreRef.current);
    if (!changed.size) return;
    const timer = setTimeout(() => {
      for (const [id, g] of changed) triedPreRef.current.set(id, g);
      void onSavePreGrades(changed);
    }, BOARD_SCORES_DELAY_MS);
    return () => clearTimeout(timer);
  }, [canSavePre, prospects, mirroredPre, onSavePreGrades]);

  // The Post grade mirrors the live Dynasty+ once he's drafted, on its curve
  // (postGradeMirror.ts, prospectGrade.ts gradeFromDynastyPlus): a projected
  // Dynasty+ gives none. Saved like the Pre grade, to post_draft_grade
  // (migration 138).
  const mirroredPost = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of prospects) {
      const d = savedDynasty.get(p.id);
      const g = mirroredPostGrade(d?.plus, d?.projected != null || d?.projectedUndrafted === true);
      if (g != null) m.set(p.id, g);
    }
    return m;
  }, [prospects, savedDynasty]);
  const postGradeOf = (p: ProspectWithStats) => mirroredPost.get(p.id) ?? p.post_draft_grade;
  const canSavePost = scoresReady && inputsComplete && recruitsReady && onSavePostGrades != null;
  const triedPostRef = useRef(new Map<string, number>());
  useEffect(() => {
    if (!canSavePost || !onSavePostGrades) return;
    const changed = changedPostGrades(prospects, mirroredPost, triedPostRef.current);
    if (!changed.size) return;
    const timer = setTimeout(() => {
      for (const [id, g] of changed) triedPostRef.current.set(id, g);
      void onSavePostGrades(changed);
    }, BOARD_SCORES_DELAY_MS);
    return () => clearTimeout(timer);
  }, [canSavePost, prospects, mirroredPost, onSavePostGrades]);

  // ── Shared boards (sharedBoard.ts, migration 105) ─────────────
  // A shared link shows one class's All board as this screen has it. Each
  // shared class's rows are rebuilt from the same values the cells read and
  // saved whenever they change, behind the same gate as the draft board's
  // scores (every input loaded), once the sliders settle, one save after
  // another. Leaving the board saves anything still pending.
  const canSaveShares = scoresReady && inputsComplete && recruitsReady;
  const shareInputs = useMemo<SharedBoardInputs>(
    () => ({ samples, samplePlays, counts, preGrades: mirroredPre, postGrades: mirroredPost, ages }),
    [samples, samplePlays, counts, mirroredPre, mirroredPost, ages],
  );
  const sharedRows = useMemo(() => {
    const m = new Map<number, SharedBoardRow[]>();
    if (!boardShares || !canSaveShares) return m;
    for (const year of boardShares.keys()) m.set(year, buildSharedBoardRows(prospects, year, shareInputs));
    return m;
  }, [boardShares, canSaveShares, prospects, shareInputs]);
  const shareChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const flushSharesRef = useRef<() => void>(() => {});
  useEffect(() => {
    flushSharesRef.current = () => {};
    if (!onSaveBoardShare || !boardShares) return;
    const changed = [...sharedRows].filter(([year, rows]) => {
      const saved = boardShares.get(year);
      return saved != null && sharedBoardKey(rows) !== sharedBoardKey(saved.rows);
    });
    if (changed.length === 0) return;
    let flushed = false;
    const flush = () => {
      if (flushed) return;
      flushed = true;
      for (const [year, rows] of changed) {
        shareChainRef.current = shareChainRef.current.then(() => onSaveBoardShare(year, rows)).catch(() => null);
      }
    };
    flushSharesRef.current = flush;
    const timer = setTimeout(flush, BOARD_SCORES_DELAY_MS);
    return () => clearTimeout(timer);
  }, [sharedRows, boardShares, onSaveBoardShare]);
  useEffect(() => () => flushSharesRef.current(), []);
  const createShare = async (year: number): Promise<string | null> => {
    if (!onSaveBoardShare) return null;
    const rows = buildSharedBoardRows(prospects, year, shareInputs);
    const run = shareChainRef.current.then(() => onSaveBoardShare(year, rows)).catch(() => null);
    shareChainRef.current = run;
    return run;
  };

  // The post-draft rank (postDraftRanks.ts): each class in Dynasty+ order, as
  // the Dynasty+ column shows it, overall and within each position. Worked out
  // here, never saved; set beside the rank he holds now to see who moves.
  const postRanks = useMemo(
    () => postDraftRanks(prospects, (id) => dynasty.get(id)?.plus),
    [prospects, dynasty],
  );

  // One clock for the visit: whether a class's draft is over decides PostRk or PreRk (compareRank).
  const [boardNow] = useState(() => new Date());

  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const topScrollRef = useRef<HTMLDivElement>(null);
  const topSpacerRef = useRef<HTMLDivElement>(null);
  const tableScrollRef = useRef<HTMLDivElement>(null);

  const years = useMemo(() => {
    const s = new Set(prospects.map((p) => p.draft_class_year));
    return Array.from(s).sort((a, b) => a - b);
  }, [prospects]);

  // Class on All (allClassRanks.ts): OVR and POS are saved per class, so every class's #1 would sit side by
  // side. There they read one ladder across the classes, by Pre grade as its column shows it: every position
  // together for OVR, within his position for POS. Read only (there is no saved rank across classes to
  // write); pick a class to see and change his rank in it. A board with one class has nothing to merge.
  const classRanks = useMemo(
    () => allClassRanks(prospects, (p) => mirroredPre.get(p.id) ?? p.pre_draft_grade),
    [prospects, mirroredPre],
  );
  const acrossClasses = draftYearFilter == null && years.length > 1;

  const sortCtx = useMemo<SortContext>(
    () => ({ aeScores: scoreViews, dynasty, ages, roles: roleFits, pff: pffVals, samples, counts, preGrades: mirroredPre, postGrades: mirroredPost, postRanks, allClass: acrossClasses ? classRanks : null, now: boardNow }),
    [scoreViews, dynasty, ages, roleFits, pffVals, samples, counts, mirroredPre, mirroredPost, postRanks, acrossClasses, classRanks, boardNow],
  );

  // Declared / Returning / Transferred this cycle (migration 140): the chip after a name, and the filter.
  const [statusCycleNow] = useState(() => statusCycle(new Date()));
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  const sorted = useMemo(() => {
    let list = prospects;
    if (boardTab !== "all") list = list.filter((p) => p.position === boardTab);
    if (draftYearFilter) list = list.filter((p) => p.draft_class_year === draftYearFilter);
    if (statusFilter !== "all") list = list.filter((p) => passesStatusFilter(p, statusFilter, statusCycleNow));
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter((p) => p.name.toLowerCase().includes(q) || p.school.toLowerCase().includes(q));
    }
    return [...list].sort((a, b) => {
      const va = getSortValue(a, sortKey, aeMaps, sortCtx);
      const vb = getSortValue(b, sortKey, aeMaps, sortCtx);
      if (va === null || vb === null) return va === vb ? 0 : va === null ? 1 : -1;
      if (typeof va === "number" && typeof vb === "number")
        return sortDir === "asc" ? va - vb : vb - va;
      return sortDir === "asc"
        ? String(va).localeCompare(String(vb))
        : String(vb).localeCompare(String(va));
    });
  }, [prospects, boardTab, draftYearFilter, statusFilter, statusCycleNow, search, sortKey, sortDir, aeMaps, sortCtx]);

  useEffect(() => {
    const table = tableScrollRef.current;
    if (!table || !topSpacerRef.current) return;
    topSpacerRef.current.style.width = `${table.scrollWidth}px`;
    const ro = new ResizeObserver(() => {
      if (topSpacerRef.current) topSpacerRef.current.style.width = `${table.scrollWidth}px`;
    });
    ro.observe(table);
    return () => ro.disconnect();
  }, [sorted]);

  // ── Realign ranks (realignRanks.ts) ──────────────────────────
  // Puts the classes on screen (the Class filter, every class on All) in
  // Dynasty or Dynasty+ order, as the board shows them: on the All tab OVR and
  // every position's rank, on a position tab that position's rank only. Asks
  // first, writes in one all-or-nothing call, and offers Undo until the next
  // rank change. The search box doesn't narrow it.
  const [realignNote, setRealignNote] = useState<{ text: string; undo: Map<string, RankUpdate> | null; failed?: boolean } | null>(null);
  const [realigning, setRealigning] = useState(false);
  const realignScope = useMemo(() => ({
    classes: draftYearFilter ? [draftYearFilter] : years,
    position: boardTab === "all" || boardTab === "post" ? null : boardTab,
  }), [draftYearFilter, years, boardTab]);
  // How many in scope have each score: a button with none is off.
  const realignScored = useMemo(() => {
    const classes = new Set(realignScope.classes);
    const n = { dynasty: 0, plus: 0 };
    for (const p of prospects) {
      if (!classes.has(p.draft_class_year) || (realignScope.position && p.position !== realignScope.position)) continue;
      const d = dynasty.get(p.id);
      if (d?.dynasty != null) n.dynasty++;
      if (d?.plus != null) n.plus++;
    }
    return n;
  }, [prospects, dynasty, realignScope]);
  const realignWhat = (() => {
    const c = realignScope.classes;
    const yrs = c.length <= 1 ? `${c[0] ?? ""}` : `${c.slice(0, -1).join(", ")} and ${c[c.length - 1]}`;
    return realignScope.position ? `the ${yrs} ${realignScope.position}s` : `the ${yrs} class${c.length > 1 ? "es" : ""}`;
  })();

  async function realign(by: RealignBy) {
    if (!onSetRanks) return;
    const label = REALIGN_LABEL[by];
    const plan = realignRanks(
      prospects,
      (id) => (by === "dynasty" ? dynasty.get(id)?.dynasty : dynasty.get(id)?.plus),
      realignScope,
    );
    if (plan.updates.size === 0) {
      setRealignNote({ text: `${realignWhat[0].toUpperCase()}${realignWhat.slice(1)} already rank in ${label} order.`, undo: null });
      return;
    }
    const n = plan.updates.size;
    const body = [
      realignScope.position
        ? "Position rank only: OVR stays as it is."
        : `OVR and every position's rank${realignScope.classes.length > 1 ? ", each class on its own" : ""}.`,
      `The ${plan.scored} with a ${label} score go first, best first` +
        (plan.unscoredRanked ? `; the ${plan.unscoredRanked} ranked without one follow in their current order.` : "."),
      `${n} prospect${n === 1 ? " gets a new rank" : "s get new ranks"}. You can undo it right after.`,
    ].join("\n");
    if (!(await confirm({ title: `Realign ${realignWhat} by ${label}?`, body, confirmLabel: "Realign" }))) return;
    setRealigning(true);
    const ok = await onSetRanks(plan.updates);
    setRealigning(false);
    if (!ok) {
      setRealignNote({ text: "Couldn't save the new ranks (is migration 098 applied?). Nothing changed.", undo: null, failed: true });
      return;
    }
    setRealignNote({ text: `Realigned ${realignWhat} by ${label}: ${n} prospect${n === 1 ? "" : "s"} moved.`, undo: plan.before });
    // Show the new order.
    setSortKey(realignScope.position ? "personal_rank" : "overall_rank");
    setSortDir("asc");
  }

  async function undoRealign() {
    const undo = realignNote?.undo;
    if (!onSetRanks || !undo) return;
    setRealigning(true);
    const ok = await onSetRanks(undo);
    setRealigning(false);
    setRealignNote(ok
      ? { text: "Undone: the ranks are back as they were.", undo: null }
      : { text: "Couldn't undo (the save failed). Try again.", undo, failed: true });
  }

  function toggleSort(k: SortKey) {
    if (sortKey === k) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    // AE, PFF, the Composite scores, the sample dot, the charted counts and the
    // rank move open best-first (most tape, biggest climb first); every other
    // column opens ascending. (A PFF
    // column where lower is better, e.g. TWP%, opens ascending.)
    else {
      setSortKey(k);
      const pffLowerBetter = k.startsWith("pff_") && pffColumnDefs.find((c) => c.key === k)?.colorDir === -1;
      const bestFirst = k === "sample" || k.startsWith("move_") || k.startsWith("charted_") || k.startsWith("ae_") || k.startsWith("dynasty") || k.startsWith("pff_");
      setSortDir(pffLowerBetter ? "asc" : bestFirst ? "desc" : "asc");
    }
  }

  // A column header: tap to sort. Metric names keep their own case (cSAE is not SAE); the rest are upper case
  // like the site's other tables.
  function th(label: string, key: SortKey, title?: string, keepCase = false) {
    const active = sortKey === key;
    return (
      <th
        key={key}
        title={title}
        onClick={() => toggleSort(key)}
        className={`cursor-pointer select-none whitespace-nowrap px-3 py-2.5 text-center text-[12px] font-semibold transition hover:text-white ${
          keepCase ? "" : "uppercase tracking-[.06em]"
        } ${active ? "text-ink" : "text-ink-3"}`}
      >
        {label}{active ? (sortDir === "asc" ? "↑" : "↓") : ""}
      </th>
    );
  }

  function stickyTh(label: string, key: SortKey, leftPx: number, widthPx: number, title?: string, align = "text-center", pin = "sticky") {
    const active = sortKey === key;
    return (
      <th
        key={key}
        title={title}
        onClick={() => toggleSort(key)}
        style={{ left: leftPx, minWidth: widthPx, width: widthPx }}
        className={`${pin} z-20 cursor-pointer select-none whitespace-nowrap bg-card px-3 py-2.5 text-[12px] font-semibold uppercase tracking-[.06em] transition hover:text-white ${align} ${
          active ? "text-ink" : "text-ink-3"
        }`}
      >
        {label}{active ? (sortDir === "asc" ? "↑" : "↓") : ""}
      </th>
    );
  }

  // ── Above-Expected cell renderer ──────────────────────────────
  // Color-coded green/red on sign. A metric that doesn't apply to the row's
  // position stays blank, so "—" keeps meaning "applies, but under the sample
  // floor". `cls` carries the column's border so cells line up with headers.
  function aeCell(p: ProspectWithStats, col: AEColumn, cls: string) {
    if (p.position !== col.pos) return <td key={col.key} className={`${tdBase} ${cls}`} />;
    const v = aeMaps[col.key].get(p.id);
    if (v == null) {
      return <td key={col.key} className={`${tdBase} text-slate-600 ${cls}`}>—</td>;
    }
    const color = v >= 0 ? "text-emerald-400" : "text-red-400";
    return (
      <td key={col.key} className={`${tdBase} ${color} font-medium ${cls}`}>
        {v >= 0 ? "+" : ""}{v.toFixed(1)}
      </td>
    );
  }

  // ── PFF cells ─────────────────────────────────────────────────
  // PFF's numbers over exactly the charted games. "—" says why it's empty.
  function pffCell(p: ProspectWithStats, c: ColDef, cls: string) {
    const v = pffVals.get(p.id)?.[c.key];
    if (v == null) {
      const t = pffTotals?.get(p.id);
      const why = !t ? "No charted games linked to PFF (Scouting → PFF Links)"
        : t.games === 0 ? "PFF stats not imported yet (Scouting → PFF Links)"
        : t.seasonsCurrent < t.seasons ? "PFF stats out of date (a game link changed): refresh in Scouting → PFF Links"
        : "No PFF data for this";
      return <td key={c.key} className={`${tdBase} text-slate-600 ${cls}`} title={why}>—</td>;
    }
    const t = pffTotals?.get(p.id);
    const title = t ? `${c.tooltip ?? c.label} · ${t.games} of ${t.linked} linked charted game${t.linked === 1 ? "" : "s"}` : c.tooltip;
    return <td key={c.key} className={`${tdBase} text-slate-300 ${cls}`} title={title}>{fmtVal(v, c.fmt)}</td>;
  }

  // ── QB style cells ────────────────────────────────────────────
  // Mid 10+ (PFF full seasons) and Reads (charted), each with its sample.
  function styleCell(p: ProspectWithStats, c: ColDef, cls: string) {
    const vals = pffVals.get(p.id);
    const v = vals?.[c.key];
    if (v == null) {
      const why = c.key === "pff_qs_reads" ? "No charted throws from a read" : "No PFF full seasons yet (Scouting → PFF Links → Refresh QB stats)";
      return <td key={c.key} className={`${tdBase} text-slate-600 ${cls}`} title={why}>—</td>;
    }
    const n = vals?.[`${c.key}_n`];
    const of = c.key === "pff_qs_mid10" ? "attempts past the line" : c.key === "pff_qs_held" ? "dropbacks" : "throws from a read";
    return <td key={c.key} className={`${tdBase} text-slate-300 ${cls}`} title={`${c.tooltip} · ${n ?? 0} ${of}`}>{fmtVal(v, c.fmt)}</td>;
  }

  // ── AE Score cell ─────────────────────────────────────────────
  // "—" for a prospect under the position's sample floor, or at a position
  // without enough charted prospects to join the score yet; the tooltip says
  // which. A scored cell's tooltip walks through the math.
  function scoreCell(p: ProspectWithStats) {
    const cls = `${tdBase} border-l border-slate-800`;
    if (!isCompositePos(p.position)) return <td className={cls} />;
    const sc = scoreViews.get(p.id);
    if (!sc) {
      return <td className={`${cls} text-slate-600`} title={aeScoreMissingReason(composite, p.position)}>—</td>;
    }
    const lines = sc.components.map((c) => {
      // A table's adder (RB run stuffs): added on top, 0 near the average rate.
      if (c.banded && c.contribution != null) {
        return `${c.label} ${c.text ?? signed(c.ae, 2)} · ${Math.round(c.reliability * 100)}% taken as real · ` +
          `${c.via ?? ""} → your table adds ${signed(c.contribution, 2)}`;
      }
      // RB / WR blocking through field time: added on top, 0 for an average blocker.
      if (c.additive && c.contribution != null) {
        return `${c.label} ${c.text ?? signed(c.ae, 2)} · ${Math.round(c.reliability * 100)}% taken as real → ${signed(c.z, 2)} · ` +
          `field time ${c.via ?? ""} → adds ${signed(c.contribution, 2)}`;
      }
      // An additive piece (fumbles): added on top, 0 at the pool's rate.
      if (c.additive) {
        return `${c.label} ${c.text ?? signed(c.ae, 2)} · ${Math.round(c.reliability * 100)}% taken as real · ` +
          `added on top: ${c.weight} × ${signed(c.z, 2)} = ${signed(c.weight * c.z, 2)}`;
      }
      // A per-player component (PFF result, charted rate, tag stat): its value
      // as shown, and its weight after trust.
      if (c.perPlayer) {
        return `${c.label} ${c.text ?? signed(c.ae, 2)} · ${Math.round(c.reliability * 100)}% taken as real · ` +
          `weight ${c.weight} × ${Math.round(c.reliability * 100)}% = ${(c.effectiveWeight ?? 0).toFixed(2)} → ${signed(c.z, 2)}`;
      }
      const ctx = contextInfo[COMPOSITE_HEADLINE[c.key] ?? "qb_aae"];
      const what = contextWhat(ctx, !!COMPOSITE_HEADLINE[c.key]);
      const ae = c.rawAe != null
        ? `${signed(c.rawAe, 1)} (${signed(c.ae - c.rawAe, 1)} for ${what}) = ${signed(c.ae, 1)}`
        : signed(c.ae, 1);
      const fieldTime = c.contribution != null ? ` · field time ${c.via ?? ""} → adds ${signed(c.contribution, 2)}` : "";
      return `${c.label} ${ae} on ${c.n} ${SAMPLE_UNIT[c.key] ?? "plays"} · ` +
        `${Math.round(c.reliability * 100)}% taken as real${fullAt(p.position, c.key)} · ${p.position} spread ±${c.tau.toFixed(1)} → ${signed(c.z, 2)}${fieldTime}`;
    });
    if (sc.lockedAt) {
      lines.push(`As of draft: frozen ${new Date(sc.lockedAt).toLocaleDateString()}, the ${p.draft_class_year} class's draft-day score`);
    } else if (sc.atDraft) {
      lines.push(`At draft: ${signed(sc.atDraft.score, 2)} (locked ${new Date(sc.atDraft.lockedAt).toLocaleDateString()})`);
    }
    if (sc.alignment) lines.push(`Alignment: ${sc.alignment.label} → ${signed(sc.alignment.value, 2)}`);
    if (sc.middle) lines.push(`Middle of the field: ${sc.middle.label} → ${signed(sc.middle.value, 2)}`);
    if (sc.traits) lines.push(`Trait grades: ${sc.traits.label} → ${signed(sc.traits.value, 2)}`);
    if (sc.baseline) lines.push(`${p.position} baseline: every ${p.position} sits ${Math.abs(sc.baseline).toFixed(1)} ${sc.baseline < 0 ? "lower" : "higher"} → ${signed(sc.baseline, 2)}`);
    const mix = gamesByTier.get(p.id);
    if (mix && p.position !== "QB") lines.push(`Charted opponents: ${mix.P4} P4 · ${mix.G5} G5 · ${mix.FCS} FCS`);
    const sos = defenseFaced.get(p.id);
    if (sos) lines.push(`Opponent defenses: SP+ ${sos.avg.toFixed(1)} allowed per game on average (charted pool ${contextCov.spRef.toFixed(1)}; lower is tougher), ${sos.games} game${sos.games === 1 ? "" : "s"}`);
    const after = [sc.alignment && "the alignment penalty", sc.middle && "the middle-of-the-field adjustment", sc.traits?.graded && "the trait grades", sc.baseline && `the ${p.position} baseline`].filter(Boolean).join(" and ");
    const head = `${signed(sc.score, 2)} true-talent SDs vs the average charted ${p.position}${after ? `, after ${after}` : ""}`;
    const title = [head, ...lines].join("\n");
    const color = sc.score >= 0 ? "text-emerald-400" : "text-red-400";
    return (
      <td className={`${cls} ${color} font-semibold`} title={title}>
        {signed(sc.score, 2)}
        {sc.lockedAt && <span className="ml-0.5 text-[12px] opacity-70" aria-label="locked">🔒</span>}
      </td>
    );
  }

  // ── 40 cell ───────────────────────────────────────────────────
  // His real 40, else a projection greyed with ~ (shown only, never scored).
  function fortyCell(p: ProspectWithStats) {
    const f = fortyDisplay(p);
    return (
      <td className={`${tdBase} border-r border-slate-800 ${f?.projected ? "text-slate-600 italic" : "text-slate-400"}`} title={f?.title}>
        {f?.text ?? "—"}
      </td>
    );
  }

  // ── Dynasty / Dynasty Plus cells ──────────────────────────────
  // "—" without an AE Score (the skill base), or for Plus before a round is
  // set and with no consensus rank to project one. A Plus projected from his
  // consensus rank carries a P; one his class's upload left off reads as
  // undrafted and carries NC; one who joined the class since the upload shows
  // an NC? chip (not checked). The tooltip walks through each piece at the
  // current slider weights.
  function dynastyCell(p: ProspectWithStats, plus: boolean) {
    const cls = `${tdBase} ${plus ? "border-r border-slate-800" : ""}`;
    if (!isCompositePos(p.position)) return <td className={cls} />;
    const d = dynasty.get(p.id);
    if (!d) return <td className={`${cls} text-slate-600`} title="Needs an AE Score first">—</td>;
    if (plus && d.plus == null) {
      const cs = consensusStatus(p, consensusAt);
      if (cs && cs.kind !== "ranked") {
        return (
          <td className={`${cls} text-slate-600`} title={notOnConsensusTitle(cs, p.draft_class_year)}>
            <span className="rounded border border-slate-700 px-1 text-[12px] font-semibold text-slate-500">{cs.kind === "off" ? "NC" : "NC?"}</span>
            <span className="sr-only">{cs.kind === "off" ? " not on the consensus board" : " not checked against the consensus board"}</span>
          </td>
        );
      }
      return <td className={`${cls} text-slate-600`} title="Set the NFL draft round, or upload the consensus big board (Consensus board above), to see Dynasty Score Plus">—</td>;
    }
    const pos = p.position;
    const lines = [`AE Score ${signed(d.aeScore, 2)}`];
    if (d.rookieAge && d.window != null) {
      const left = Math.max(0, PRIME_END_AGE[pos] - d.rookieAge.years);
      lines.push(
        `Age ${d.rookieAge.years.toFixed(1)} as a rookie${d.rookieAge.estimated ? " (est. from HS class)" : ""}: ` +
        `${left.toFixed(1)} prime seasons left vs ${PRIME_END_AGE[pos] - REFERENCE_ROOKIE_AGE} typical → ${signed(weights.age * d.window, 2)}`,
      );
    } else {
      lines.push("Age unknown → +0.00");
    }
    if (d.flags.length) for (const f of d.flags) lines.push(`Size: ${f.label} → ${signed(weights.size * f.value, 2)}`);
    else lines.push("Size: no flag → +0.00");
    if (d.speed) lines.push(`Speed: ${d.speed.label} → ${signed(weights.speed * d.speed.value, 2)}`);
    else if (pos === "RB") {
      const proj = p.forty_projected != null
        ? ` (${p.forty_projected_from ?? "projected"} projects ${Number(p.forty_projected).toFixed(2)}; projections don't count)` : "";
      lines.push(`Speed: no 40 time yet${proj} → +0.00`);
    }
    if (d.lightInside) lines.push(`Red flag: ${d.lightInside.label} → ${signed(weights.lightInside * d.lightInside.value, 2)}`);
    if (d.rushing) lines.push(`Rushing: ${d.rushing.label} → ${signed(weights.rushing * d.rushing.value, 2)}`);
    lines.push(`= Dynasty ${signed(d.dynasty, 2)}`);
    // The tape-vs-draft dock (dynastyScore.ts capitalGapDock), right under the capital it is measured against.
    const gapLine = plus ? gapDockLine(d, weights) : null;
    // His consensus rank's move since the last kept upload (consensusHistory.ts): ▲ ▼ only when it left the picks
    // the old rank was averaged over, the trail in the tooltip either way.
    const marks = plus && d.projected ? consensusMarks(consensusHist, p, d.projected.rank)
      : plus && d.projectedUndrafted ? consensusMarks(consensusHist, p, null) : null;
    const moved = marks?.last?.real ? marks.last : null;
    if (plus && d.draftCapital != null && d.projected) {
      lines.push(`Projected: ${projectedCapitalLabel(d.projected.rank, p.position, p.consensus_at)} → ${signed(weights.draft * d.draftCapital, 2)}`);
      lines.push(...consensusMarkLines(marks));
      if (gapLine) lines.push(gapLine);
      lines.push("Capital only: the landing spot waits for his real pick, which replaces this");
      lines.push(`= Dynasty+ ${signed(d.plus!, 2)} (projected)`);
    } else if (plus && d.draftCapital != null && d.projectedUndrafted) {
      lines.push(`NC: ${projectedUndraftedLabel(p.consensus_at)} → ${signed(weights.draft * d.draftCapital, 2)}`);
      lines.push(...consensusMarkLines(marks));
      if (gapLine) lines.push(gapLine);
      lines.push("His real round replaces this");
      lines.push(`= Dynasty+ ${signed(d.plus!, 2)} (projected undrafted)`);
    } else if (plus && d.draftCapital != null) {
      lines.push(`Drafted: ${draftCapitalLabel(p.draft_round!, p.draft_pick, p.position)} → ${signed(weights.draft * d.draftCapital, 2)}`);
      if (gapLine) lines.push(gapLine);
      lines.push(...landingLines(d.landing, p.draft_class_year, weights));
      lines.push(`= Dynasty+ ${signed(d.plus!, 2)}`);
    }
    const v = plus ? d.plus! : d.dynasty;
    const color = v >= 0 ? "text-emerald-400" : "text-red-400";
    // The light-inside red flag (lightInsideFlag.ts) shows as a flag beside the score while its slider is on.
    const flagged = d.lightInside != null && weights.lightInside > 0;
    return (
      <td className={`${cls} ${color} font-semibold`} title={lines.join("\n")}>
        {flagged && <span className="text-red-500 mr-1" aria-hidden="true">⚑</span>}
        {flagged && <span className="sr-only">Red flag: light inside runner. </span>}
        {signed(v, 2)}
        {plus && d.projected && <sup className="ml-0.5 text-[12px] font-semibold text-sky-400" aria-label="projected">P</sup>}
        {plus && d.projectedUndrafted && <sup className="ml-0.5 text-[12px] font-semibold text-slate-400" aria-label="projected undrafted, not on the consensus board">NC</sup>}
        {moved && (moved.kind === "up" || moved.kind === "new"
          ? <span className="ml-0.5 text-[12px] text-emerald-400" aria-label="rising on the consensus board">▲</span>
          : <span className="ml-0.5 text-[12px] text-red-400" aria-label="falling on the consensus board">▼</span>)}
      </td>
    );
  }
  // ── Role cell ─────────────────────────────────────────────────
  // The best-case role ("X", or "X / Z" on a near tie) with a V for
  // Versatile; the tooltip lists every role's match and why.
  function roleCell(p: ProspectWithStats) {
    const cls = `${tdBase} border-l border-r border-slate-800`;
    const fit = roleFits.get(p.id);
    if (!fit) {
      return <td className={`${cls} text-slate-600`} title={isCompositePos(p.position) ? "Not enough tape for a role yet" : undefined}>—</td>;
    }
    // Greyed when it's uncertain: little tape, a headline not proven yet ("X?",
    // an X without in-app press reps), or an RB who reached no level.
    const weak = fit.confidence === "low" || matchFor(fit, fit.best)?.proven === false || noLevelReached(fit);
    return (
      <td className={`${cls} font-medium ${weak ? "text-slate-500" : "text-slate-200"}`} title={roleFitTooltip(fit)}>
        {roleLabel(fit)}
        {fit.versatile && <span className="ml-1 px-1 rounded bg-teal-900/60 text-teal-300 text-[12px] font-semibold">V</span>}
      </td>
    );
  }
  // ── Sample dot ────────────────────────────────────────────────
  // How much of a full sample is charted (sampleSize.ts): green full, yellow
  // 50–99.9%, orange 25–49.9%, red under 25%. The tooltip gives the count.
  function sampleCell(p: ProspectWithStats) {
    const s = samples.get(p.id);
    const style = { left: L_SMP, minWidth: W_SMP, width: W_SMP };
    const cls = `${STICKY_TD} text-center`;
    if (!s) return <td style={style} className={cls} />;
    const t = SAMPLE_TIERS.find((x) => x.tier === s.tier)!;
    const how = s.tier === "full" ? "full" : `${samplePct(s.n ?? 0, s.full)}% of full`;
    const aside = setAsideBy.get(p.id) ?? 0;
    const asideText = aside > 0 ? ` (${aside} imported game${aside === 1 ? "" : "s"} set aside)` : "";
    return (
      <td style={style} className={cls} title={`Sample ${how}: ${sampleText(s)}${asideText}`}>
        <span role="img" aria-label={`Sample: ${t.label}`} className={`inline-block w-2.5 h-2.5 rounded-full align-middle ${t.dot}`} />
      </td>
    );
  }
  // ── Charted counts ────────────────────────────────────────────
  // Games, snaps and the position's own plays (chartedCounts.ts). "…" while a
  // QB / RB / TE's plays are still loading; blank for a position without them.
  function countCell(p: ProspectWithStats, which: "games" | "snaps" | "plays") {
    const c = counts.get(p.id);
    if (!c || !isChartedPos(p.position)) return <td className={tdBase} />;
    const v = c[which];
    if (v == null) return <td className={`${tdBase} text-slate-600`} title={`Loading the ${p.position} plays…`}>…</td>;
    const title = which === "games" ? `${v} game${v === 1 ? "" : "s"} charted`
      : which === "snaps" ? `${v} snap${v === 1 ? "" : "s"} charted`
      : `${v} ${CHARTED_PLAYS[p.position].unit}`;
    return <td className={`${tdBase} tabular-nums ${v === 0 ? "text-slate-600" : "text-slate-300"}`} title={title}>{v}</td>;
  }
  const chartedPlaysHeader = (() => {
    if (boardTab !== "all" && isChartedPos(boardTab)) return { label: CHARTED_PLAYS[boardTab].label, tooltip: CHARTED_PLAYS[boardTab].tooltip };
    return {
      label: "Thr/Run/Rt",
      tooltip: "Each position's own plays: QB throws, RB runs, WR and TE routes. " +
        (["QB", "RB", "WR", "TE"] as const).map((pos) => `${pos}: ${CHARTED_PLAYS[pos].tooltip}`).join(" "),
    };
  })();

  const sampleTooltip =
    "Sample: how much of a full sample you've charted. Full: " +
    COMPOSITE_POS.map((pos) => `${pos} ${SAMPLE_FULL[pos].full} ${SAMPLE_UNIT[SAMPLE_FULL[pos].key] ?? "plays"}`).join(" · ") +
    ". Green full · yellow 50–99.9% · orange 25–49.9% · red under 25%. Sets the dots only (the AE Score keeps its own full-trust ceilings). " +
    "Always the live charting, in either score view.";

  const roleTooltip =
    "Role: the best-case NFL role from the charting plus height and weight (Analysis → Role Fit has every role's match %). " +
    "WR / TE / QB: two roles within 5 points read \"A / B\", the higher-ceiling one first. \"?\" = not proven yet (an X needs 10+ in-app press reps). " +
    `WR: ${versatileLeadText("WR")} ` +
    `TE: ${standAloneRuleText("TE")} ` +
    `RB: ${levelRuleText("RB")} ${roleTagRuleText("RB")} ` +
    `V = Versatile: a WR ${versatileRuleText("WR")}, a TE ${versatileRuleText("TE")} (none for RB or QB: Three-down, Creator and Dual-threat already mean all-round). Greyed = little tape, or not proven yet. Feeds only Dynasty+ (role standing, 2027 classes on).`;

  const dynastyTooltip =
    "Dynasty Score: the AE Score plus a career-window adjustment for age (prime seasons left at rookie " +
    `age vs a typical ${REFERENCE_ROOKIE_AGE}-year-old rookie; primes end RB ${PRIME_END_AGE.RB}, WR ${PRIME_END_AGE.WR}, ` +
    `TE ${PRIME_END_AGE.TE}, QB ${PRIME_END_AGE.QB}), size (RB and WR pounds per inch of height vs the position's typical, plus WRs under 175 lb), ` +
    `an RB's speed floor (Speed Score under ${RB_SPEED_FLOOR.none}, never a bonus, off once his class is drafted), ` +
    `an RB's light-inside red flag ⚑ (the Inside tag on a frame under ${LIGHT_INSIDE.none.toFixed(2)} lb per inch, up to ${LIGHT_INSIDE.value}, ${LIGHT_INSIDE.draftedValue} once drafted) and a QB's rushing. Weighted by the sliders.`;
  const preGradeTooltip =
    `Pre-draft grade: mirrors the Dynasty Score on a curve (${dynastyGradeCurveText()}, straight lines between) ` +
    "in every class, drafted ones too. Read only while it mirrors. " +
    "A prospect without a Dynasty Score keeps the grade you type.";
  const postGradeTooltip =
    `Post-draft grade: mirrors Dynasty+ once he's drafted (${dynastyPlusGradeCurveText()}). ` +
    "Dynasty+ is first set on the Dynasty Score's scale, so Post less Pre is how far the draft and landing spot moved him. " +
    "None while his Dynasty+ is projected from the consensus board. Read only while it mirrors; without a Dynasty+ it keeps the grade you type. " +
    "A first fit on the 2026 class, to re-check after the 2027 draft.";
  const dynastyPlusTooltip =
    "Dynasty Score Plus: the Dynasty Score plus draft capital (initial opportunity), from 1st round +2.0 " +
    "to Undrafted −2.0 at the default 2× weight. Shows once the NFL draft round is set. " +
    "2027 classes on, plus the landing spot: rookie competition (Landing slider) and role standing, his rank among his class's players at the role he'll play (Role slider; set Will Play (Post) on the Post-Draft tab).";

  // Where a metric's sample counts in full (aeComposite.ts trustAt), for the tooltip.
  function fullAt(pos: string, key: string): string {
    if (!isCompositePos(pos)) return "";
    const m = composite.positions[pos].metrics.find((x) => x.key === key);
    return m?.fullTrustAt != null ? ` (full at ${m.fullTrustAt} ${SAMPLE_UNIT[key] ?? "plays"})` : "";
  }

  // Each position's true spread, or how far it is from joining the score.
  const compositeStatus = COMPOSITE_POS.map((pos) => {
    const pc = composite.positions[pos];
    const m = pc.metrics[0];
    if (pc.ready) return `${pos} ±${m.tau!.toFixed(1)} pts (${m.qualified}${m.floored ? ", at the spread floor" : ""}${m.held ? ", held there" : ""}${m.heldSpread ? ", measured before the season units" : ""})`;
    return m.qualified >= MIN_POOL ? `${pos} out, no spread beyond noise (${m.qualified})` : `${pos} joins at ${MIN_POOL} (${m.qualified} now)`;
  }).join(" · ");
  // Opponent-strength status: how much easier a G5 / FCS rep counts, by
  // position, and any opponent names that couldn't be matched to a team.
  const pts = (x: number) => (x * 100).toFixed(1);
  const effectText = (pos: "WR" | "TE" | "RB") => {
    const e = opponent[pos];
    if (e.source === "none") return null;
    const size = e.effects.G5 === e.effects.FCS ? `${pts(e.effects.G5)}` : `G5 ${pts(e.effects.G5)} / FCS ${pts(e.effects.FCS)}`;
    const how = e.source === "measured" ? `measured, ${e.prospects} players` : e.source;
    return `${pos} −${size} pts per G5/FCS rep (${how})`;
  };
  // Headline metrics judged against opponent defense SP+ instead (contextGrading.ts).
  const spText = (Object.values(contextInfo) as MetricContext[])
    .filter((c) => c.opponent === "sp" && c.fit && c.fit.beta.opp_def_sp != null)
    .map((c) => `${HEADLINE_LABEL[c.key as HeadlineKey] ?? c.key} by opp. defense SP+ (${(c.fit!.beta.opp_def_sp * 100).toFixed(2)} pts per SP+ pt)`);
  // Season units on top (contextGrading.ts SEASON_UNITS_ON): the line matchup per step of matchup, coverage per grade pt.
  const unitText = (Object.values(contextInfo) as MetricContext[])
    .filter((c) => c.fit && (c.units?.length ?? 0) > 0)
    .flatMap((c) => c.fit!.specs.filter((s) => s.key === COV.lineFront7 || s.key === COV.oppCoverage)
      .map((s) => `${HEADLINE_LABEL[c.key as HeadlineKey] ?? c.key} by ${s.key === COV.lineFront7 ? "line matchup" : "opp. coverage"} (${(c.fit!.beta[s.key] * 100).toFixed(2)} pts per ${s.unit}${s.applyWeight != null && s.applyWeight !== 1 ? `, counted at ${s.applyWeight === 0.5 ? "half" : `${Math.round(s.applyWeight * 100)}%`}` : ""})`));
  const opponentStatus = !gameRouteCells
    ? "the per-game WR route data (migration 058) didn't load"
    : [...spText, ...unitText, effectText("WR"), effectText("TE"), effectText("RB"), "QB not adjusted"].filter(Boolean).join(" · ") || "not enough games vs G5/FCS yet";
  const unrecognized = [...gameTiers.unrecognized].map(([name, n]) => `${name}${n > 1 ? ` (${n})` : ""}`);

  const compositeTooltip =
    "AE Score: each prospect's headline Above-Expected, discounted for sample size and put in " +
    "true-talent SDs vs the average charted prospect at the position, so it compares across " +
    "positions. WR blends cSAE 70% and SAE 30%; TE reads TE-SAER (zone routes in full, man / press at 0.7) at the snap share his blocking (TE-SAEB) earns. " +
    "RB SRAE counts his runs in the NFL's mix (inside zone 37%, outside zone 19.5%, inside gap 28%, outside gap 15.5%; " +
    "zone vs gap from PFF's NFL data), each run type moved from his own share by how many he ran; the SRAE column keeps every run as charted. " +
    "Each position's score also takes in, per player and weighted by how far his sample is trusted: your charting no AE reads " +
    "(QB sacks under pressure; RB blocking, run stuffs, drops, open on routes; WR drops), " +
    "PFF's results over the charted games where you don't chart (QB BTT%, TWP%, rushing; RB YCO/A, missed tackles, 10+ yard runs, 15+ of 10+, YPRR; WR/TE YPRR, contested catches, missed tackles after the catch; WR YAC; RB and QB fumbles), " +
    "and the tag-only stats once enough tagged plays exist. A player without one keeps his score as it was. " +
    "Opponent strength is taken out (the AE columns keep it): WR cSAE and SAE, QB sacks under pressure, QB PFF fumbles and WR PFF YPRR by the opponent's defensive SP+, " +
    "everything else but QB AAE by the opponent's P4 / G5 / FCS tier; QB AAE, QB PFF BTT%, WR drops and RB PFF YPRR by the game's weather too. " +
    "Each passed a held-out test (Analysis → Grading checks); supporting cast is shown, never scored. " +
    `Older seasons count a little less, here and in the AE columns (each season back ×${SEASON_DECAY}). ` +
    "WRs lined up 75%+ on one side (or, milder, in the slot) lose up to 0.5 (0.2), most at 95%. " +
    `Small samples are discounted until full trust: WR at ${WR_ALL_FULL_TRUST} total / ${WR_CORE_FULL_TRUST} core routes, ` +
    `QB at ${QB_FULL_TRUST} throws, RB at ${RB_FULL_TRUST} runs (TE's ceiling is matched to WR's). ` +
    `RBs sit ${Math.abs(POSITION_BASELINE.RB ?? 0).toFixed(1)} lower across the board, to keep them from crowding the top. ` +
    `True spread: ${compositeStatus}.`;

  // The PFF band: a position tab's key PFF numbers, or the offense grade on All.
  const pffColumnDefs: ColDef[] = (() => {
    const pos = boardTab === "all" ? null : pffPos(boardTab);
    if (!pos) {
      const grade = pffCols("WR").find((c) => c.key === PFF_ALL_TAB_KEY)!;
      return [{ ...grade, label: "PFF Grade" }];
    }
    const cols = pffCols(pos);
    return PFF_BOARD_KEYS[pos]
      .map((k) => cols.find((c) => c.key === k)!)
      .filter(Boolean)
      .map((c) => (c.key === PFF_ALL_TAB_KEY ? { ...c, label: "Grade" } : c));
  })();

  // The QB tab's style band, after PFF's: middle of the field over full
  // seasons and the charted read rate (qbStyle.ts).
  const styleColumnDefs: ColDef[] = boardTab === "QB" ? QB_STYLE_BOARD_COLS : [];

  const rankUpdater = boardTab === "all" ? onUpdateOverallRank : onUpdateRank;
  const rankField = (p: ProspectWithStats) => boardTab === "all" ? p.overall_rank : p.personal_rank;
  // The rank each column shows: his saved rank in his class, or his place across every class with Class on All.
  const shownOverall = (p: ProspectWithStats) => (acrossClasses ? classRanks.get(p.id)?.overall : p.overall_rank) ?? null;
  const shownPosition = (p: ProspectWithStats) => (acrossClasses ? classRanks.get(p.id)?.position : p.personal_rank) ?? null;
  const shownRank = (p: ProspectWithStats) => (boardTab === "all" ? shownOverall(p) : shownPosition(p));

  async function commitRank(id: string) {
    // 0 takes him off this tab's rank (POS, or OVR on All); the ladder below
    // him moves up one, in one all-or-nothing call.
    if (isUnrankInput(rankInput)) {
      const updates = unrankUpdates(prospects, id, boardTab === "all" ? "overall_rank" : "personal_rank");
      if (updates.size > 0 && onSetRanks) {
        setRealignNote(null);
        setSavingRankId(id);
        await onSetRanks(updates);
        setSavingRankId(null);
      }
      setEditingRankId(null);
      return;
    }
    const nr = parseInt(rankInput, 10);
    if (!rankInput || isNaN(nr) || nr < 1) { setEditingRankId(null); return; }
    setRealignNote(null); // an Undo now would undo this edit too
    setSavingRankId(id);
    await rankUpdater(id, nr);
    setSavingRankId(null);
    setEditingRankId(null);
  }

  // ── Grade cells (pre-draft / post-draft, 1.0-100.0) ──────────
  // Click to edit, Enter or blur to commit, Escape to cancel, empty to clear
  // back to ungraded. Parsing, clamping and the one-decimal rounding all live
  // in lib/scouting/prospectGrade, so whatever is written already satisfies the
  // numeric(4,1) 1-100 CHECK on the column rather than bouncing off it.
  async function commitGrade(id: string, field: GradeField, current: number | null) {
    const parsed = parseGrade(gradeInput);
    setEditingGrade(null);
    // undefined = unparseable text; equal value = nothing to write.
    if (parsed === undefined || parsed === current) return;
    setSavingGradeId(id);
    await onUpdateGrade(id, field, parsed);
    setSavingGradeId(null);
  }

  function gradeCell(p: ProspectWithStats, field: GradeField) {
    // Pre mirrors the Dynasty Score, Post mirrors Dynasty+ once he's drafted: read only.
    const isPre = field === "pre_draft_grade";
    const mirrored = (isPre ? mirroredPre : mirroredPost).get(p.id);
    if (mirrored != null) {
      const saved = savedDynasty.get(p.id)!;
      const t = gradeTier(mirrored)!;
      const source = isPre
        ? `Mirrors Dynasty ${signed(saved.dynasty, 2)} on the curve (${dynastyGradeCurveText()})`
        : `Mirrors Dynasty+ ${signed(saved.plus!, 2)} on the curve (${dynastyPlusGradeCurveText()})`;
      return (
        <td
          className={`${tdBase} border-r border-slate-800`}
          onClick={(e) => e.stopPropagation()}
          title={`${source}\n${t.label} (${gradeTierRange(t)})`}
        >
          <span className={`px-1 font-semibold ${gradeColor(mirrored)}`}>{formatGrade(mirrored)}</span>
        </td>
      );
    }
    const value = p[field];
    const isEditing = editingGrade?.id === p.id && editingGrade.field === field;
    const label = field === "pre_draft_grade" ? "Pre-draft" : "Post-draft";
    const tier = gradeTier(value);
    return (
      <td
        className={`${tdBase} border-r border-slate-800`}
        onClick={(e) => {
          e.stopPropagation();
          setEditingGrade({ id: p.id, field });
          setGradeInput(value != null ? `${value}` : "");
        }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* The editor is type=text, not number: a number input reports "" for a
            half-typed "88.", so mirroring e.target.value into state loses the
            decimal mid-entry and a blur right then would clear the grade. */}
        {isEditing ? (
          <input
            autoFocus type="text" inputMode="decimal"
            aria-label={`${label} grade for ${p.name} (${GRADE_MIN}-${GRADE_MAX})`}
            className="w-14 px-0.5 py-0.5 bg-slate-800 border border-blue-500 rounded text-white font-semibold text-xs focus:outline-none text-center"
            value={gradeInput}
            onChange={(e) => setGradeInput(e.target.value)}
            onBlur={() => commitGrade(p.id, field, value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitGrade(p.id, field, value);
              if (e.key === "Escape") setEditingGrade(null);
            }}
            onClick={(e) => e.stopPropagation()}
          />
        ) : (
          <span
            title={tier ? `${tier.label} (${gradeTierRange(tier)})` : undefined}
            className={`cursor-text hover:bg-slate-800 px-1 rounded font-semibold ${gradeColor(value)} ${savingGradeId === p.id ? "animate-pulse" : ""}`}
          >
            {formatGrade(value)}
          </span>
        )}
      </td>
    );
  }

  // PostRk (his place in his class by Dynasty+) until his class's draft is over, then PreRk (the rank he held going
  // into it); overall on All, at his position on a position tab (compareRank).
  const compareOf = (p: ProspectWithStats) =>
    compareRank(p, postRanks.get(p.id), boardTab === "all" ? "overall" : "position", boardNow);
  function postRankCell(p: ProspectWithStats) {
    const { kind, rank } = compareOf(p);
    const title = kind === "post" ? "Post-draft rank: his place by Dynasty+" : "Pre-draft rank: the rank he held when round 1 started";
    return <td title={title} className={`${tdBase} tabular-nums ${rank ? "font-semibold text-ink" : "text-ink-3"}`}>{rank ? `#${rank}` : "—"}</td>;
  }

  // Move: before the draft, the rank he holds now less PostRk (a climb on Dynasty+); after it, PreRk less the rank
  // he holds now (how far the user moved him once the picks were in). Up (green) is a climb either way.
  function rankMoveCell(p: ProspectWithStats) {
    const d = compareOf(p).move;
    if (d == null) return <td className={`${tdBase} text-slate-600`}>—</td>;
    const color = d > 0 ? "text-emerald-400" : d < 0 ? "text-red-400" : "text-slate-400";
    return (
      <td className={`${tdBase} font-medium tabular-nums ${color}`}>
        {d > 0 ? `▲${d}` : d < 0 ? `▼${-d}` : "="}
      </td>
    );
  }

  // How far the landing spot moved him: post - pre, blank until both exist.
  function gradeDeltaCell(p: ProspectWithStats) {
    const d = gradeDelta(preGradeOf(p), postGradeOf(p));
    if (d == null) return <td className={`${tdBase} text-slate-600 border-r border-slate-800`}>—</td>;
    const color = d > 0 ? "text-emerald-400" : d < 0 ? "text-red-400" : "text-slate-400";
    return (
      <td className={`${tdBase} border-r border-slate-800 font-medium ${color}`}>
        {d > 0 ? "+" : ""}{d.toFixed(1)}
      </td>
    );
  }

  // NFL Draft cell: the round the player was drafted in (1st–7th or
  // Undrafted), saved to prospects.draft_round. "—" clears it.
  function draftCell(p: ProspectWithStats) {
    const rd = p.draft_round;
    return (
      <td
        className="px-1.5 py-1 text-center whitespace-nowrap border-r border-slate-800"
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <select
          aria-label={`NFL draft round for ${p.name}`}
          value={rd ?? ""}
          onChange={(e) => { void onUpdateDraftRound(p.id, e.target.value ? Number(e.target.value) : null); }}
          className={`bg-card text-[13px] rounded px-1 py-0.5 cursor-pointer focus:outline-none border ${
            rd == null ? "text-slate-600 border-transparent hover:border-slate-700"
              : rd === UNDRAFTED_ROUND ? "text-slate-400 font-medium border-slate-700"
              : "text-indigo-300 font-medium border-indigo-700/50"
          }`}
        >
          <option value="">—</option>
          {DRAFT_ROUND_CHOICES.map((r) => (
            <option key={r} value={r}>{draftRoundLabel(r)}</option>
          ))}
        </select>
      </td>
    );
  }

  async function handleDrop(targetId: string, targetIndex: number) {
    if (!draggingId || draggingId === targetId) { setDraggingId(null); setDragOverId(null); return; }
    const draggedP = prospects.find((p) => p.id === draggingId);
    const targetP = prospects.find((p) => p.id === targetId);
    if (!draggedP || !targetP) return;
    setRealignNote(null); // an Undo now would undo this move too
    setSavingRankId(draggingId);
    // Fall back to the TARGET row's own on-screen position (not the dragged
    // item's rank) when the target is unranked — using the dragged item's own
    // rank here made dropping onto an unranked row a silent no-op, since that
    // "fallback" was just re-assigning the dragged item its existing rank.
    await rankUpdater(draggingId, rankField(targetP) ?? targetIndex + 1);
    setSavingRankId(null);
    setDraggingId(null);
    setDragOverId(null);
  }

  const tdBase = "px-3 py-2.5 text-center whitespace-nowrap text-[13px]";
  // The sticky Name column, a little wider when it carries the Redact eye.
  const NAME_W = onSetShareRedacted ? 236 : 220;

  // ── Redacted on shared links (prospects.share_redacted) ───────
  // The eye beside his name: amber when the shared link hides who he is
  // ("Redacted", no school / age / height / weight). His row here is unchanged.
  function redactToggle(p: ProspectWithStats) {
    const on = p.share_redacted === true;
    return (
      <button
        type="button"
        aria-pressed={on}
        aria-label={on ? `Show ${p.name} on shared boards` : `Redact ${p.name} on shared boards`}
        title={on
          ? "Redacted on shared links: they read \"Redacted\" with no school, age, height or weight (rank, sample, counts and grades still show). Click to show him."
          : "Redact on shared links: hide who he is (name, school, age, height, weight); his rank, sample, counts and grades still show"}
        onClick={(e) => { e.stopPropagation(); void onSetShareRedacted?.(p.id, !on); }}
        onMouseDown={(e) => e.stopPropagation()}
        className={`ml-1 align-middle inline-flex rounded p-0.5 transition ${on ? "text-amber-400 hover:text-amber-300" : "text-slate-700 hover:text-slate-400"}`}
      >
        <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className="h-3 w-3">
          <path fillRule="evenodd" clipRule="evenodd" d="M3.28 2.22a.75.75 0 0 0-1.06 1.06l14.5 14.5a.75.75 0 1 0 1.06-1.06l-1.745-1.745a10.029 10.029 0 0 0 3.3-4.38 1.651 1.651 0 0 0 0-1.185A10.004 10.004 0 0 0 9.999 3a9.956 9.956 0 0 0-4.744 1.194L3.28 2.22ZM7.752 6.69l1.092 1.092a2.5 2.5 0 0 1 3.374 3.373l1.091 1.092a4 4 0 0 0-5.557-5.557Z" />
          <path d="m10.748 13.93 2.523 2.523a9.987 9.987 0 0 1-3.27.547c-4.258 0-7.894-2.66-9.337-6.41a1.651 1.651 0 0 1 0-1.186A10.007 10.007 0 0 1 2.839 6.02L6.07 9.252a4 4 0 0 0 4.678 4.678Z" />
        </svg>
      </button>
    );
  }

  // ── A QB's trait grades not all in (prospects.qb_traits, qbTraits.ts) ───────
  // A gold count beside his name until all seven are graded: a blank counts 0 on
  // his AE Score, so it mustn't pass for a grade. Only once he has a game logged
  // (the user, 2026-12-09: "dont need it for guys i havent done any games on
  // yet"). Clicking opens his page.
  function traitsMark(p: ProspectWithStats) {
    if (!(p.total_games > 0)) return null;
    const graded = QB_TRAIT_KEYS.length - missingQBTraits(p.qb_traits).length;
    if (graded === QB_TRAIT_KEYS.length) return null;
    return (
      <button
        type="button"
        title={`Trait grades: ${graded} of ${QB_TRAIT_KEYS.length} graded. Grade him at the top of his Chart Game tab.`}
        aria-label={`${p.name}: ${graded} of ${QB_TRAIT_KEYS.length} trait grades entered`}
        onClick={(e) => { e.stopPropagation(); onSelectProspect(p); }}
        onMouseDown={(e) => e.stopPropagation()}
        className="ml-1 inline-flex flex-shrink-0 items-center rounded border border-gold/50 px-1 text-[11px] font-semibold leading-[16px] tabular-nums text-gold hover:bg-raised"
      >
        T {graded}/{QB_TRAIT_KEYS.length}
      </button>
    );
  }

  // Shared sticky row cells (drag handle + rank + sample + name)
  function stickyRowCells(p: ProspectWithStats) {
    const isSaving = savingRankId === p.id;
    const rank = rankField(p);
    // Class on All: his place across every class, read only (no grip, no typed rank, no drag).
    if (acrossClasses) {
      const across = shownRank(p);
      const who = boardTab === "all" ? "prospects" : `${boardTab}s`;
      const inClass = rank ? `#${rank}` : "unranked";
      const title = across
        ? `#${across} of every class's ${who}, by Pre grade. In the ${p.draft_class_year} class: ${inClass}. Pick a class to change his rank in it.`
        : `No Pre grade, so no place across the classes. In the ${p.draft_class_year} class: ${inClass}. Pick a class to change his rank in it.`;
      return (
        <>
          <td style={{ left: 0, minWidth: W_GRIP, width: W_GRIP }} className={`${STICKY_TD} px-1`} />
          <td style={{ left: L_RANK, minWidth: W_RANK, width: W_RANK }} className={`${STICKY_TD} text-center`} title={title}
            onClick={(e) => e.stopPropagation()}>
            <span className={`px-1 font-display text-[18px] font-semibold leading-none tabular-nums ${across ? "text-ink" : "text-ink-3"}`}>
              {across ? `#${across}` : "—"}
            </span>
          </td>
          {stickyNameCells(p)}
        </>
      );
    }
    return (
      <>
        <td style={{ left: 0, minWidth: W_GRIP, width: W_GRIP }}
          className={`${STICKY_TD} cursor-grab px-1 text-center text-line-strong active:cursor-grabbing`}
          onClick={(e) => e.stopPropagation()}>⠿</td>
        <td style={{ left: L_RANK, minWidth: W_RANK, width: W_RANK }}
          className={`${STICKY_TD} text-center`}
          onClick={(e) => { e.stopPropagation(); setEditingRankId(p.id); setRankInput(rank ? `${rank}` : ""); }}>
          {editingRankId === p.id ? (
            <input autoFocus type="number" min={0} title="0 removes his rank"
              className="w-12 rounded border border-line-strong bg-ground px-0.5 py-0.5 text-center text-[13px] font-semibold text-ink focus:border-ink-3 focus:outline-none"
              value={rankInput}
              onChange={(e) => setRankInput(e.target.value)}
              onBlur={() => commitRank(p.id)}
              onKeyDown={(e) => { if (e.key === "Enter") commitRank(p.id); if (e.key === "Escape") setEditingRankId(null); }}
              onClick={(e) => e.stopPropagation()} />
          ) : (
            <span className={`cursor-text rounded px-1 font-display text-[18px] font-semibold leading-none tabular-nums hover:bg-selected ${rank ? "text-ink" : "text-ink-3"} ${isSaving ? "animate-pulse" : ""}`}>
              {rank ? `#${rank}` : "—"}
            </span>
          )}
        </td>
        {stickyNameCells(p)}
      </>
    );
  }

  // The sample dot and the name: the same after either rank cell.
  function stickyNameCells(p: ProspectWithStats) {
    return (
      <>
        {sampleCell(p)}
        <td style={{ left: L_NAME, minWidth: NAME_W, width: NAME_W }}
          className={`${STICKY_NAME_TD} whitespace-nowrap px-3 py-2 text-left`}>
          <span className="flex items-center gap-1">
            <span className="min-w-0">
              {/* His name opens his page (the row does too; the button makes it plain, and reachable by keyboard). */}
              <button
                type="button"
                title={`Open ${p.name}'s page`}
                onClick={(e) => { e.stopPropagation(); onSelectProspect(p); }}
                onMouseDown={(e) => e.stopPropagation()}
                className="block max-w-full cursor-pointer truncate text-left text-[14px] font-semibold text-ink underline-offset-2 hover:underline focus-visible:underline"
              >
                {p.name}
              </button>
              {/* Core has no Pos or School column: they sit under the name. */}
              {!expanded && <span className="block truncate text-[12px] text-ink-3">{p.position} · {p.school}</span>}
            </span>
            <CollegeStatusChip status={shownOrSenior(p, statusCycleNow)} />
            <AllStarChip invite={shownAllStar(p, statusCycleNow)} />
            {p.position === "QB" && traitsMark(p)}
            {onSetShareRedacted && redactToggle(p)}
          </span>
        </td>
      </>
    );
  }

  function rowProps(p: ProspectWithStats, i: number) {
    const isDragging = draggingId === p.id;
    const isDragOver = dragOverId === p.id;
    // Class on All shows a worked-out ladder: a row can't be dragged to a new place on it.
    if (acrossClasses) {
      return {
        onClick: () => onSelectProspect(p),
        className: "group cursor-pointer border-b border-line transition last:border-b-0 hover:bg-raised",
      };
    }
    return {
      draggable: true,
      onDragStart: () => setDraggingId(p.id),
      onDragOver: (e: React.DragEvent) => { e.preventDefault(); setDragOverId(p.id); },
      onDragLeave: () => setDragOverId(null),
      onDrop: () => handleDrop(p.id, i),
      onDragEnd: () => { setDraggingId(null); setDragOverId(null); },
      onClick: () => onSelectProspect(p),
      className: `group cursor-pointer border-b border-line transition last:border-b-0 hover:bg-raised ${isDragging ? "opacity-40" : ""} ${isDragOver ? "border-t-2 border-t-ink-3 bg-selected" : ""}`,
    };
  }

  const scrollWrapper = (tableNode: React.ReactNode) => (
    <div className="border-t border-line">
      <div
        ref={topScrollRef}
        className="overflow-x-auto [&::-webkit-scrollbar]:h-2 [&::-webkit-scrollbar-track]:bg-slate-900 [&::-webkit-scrollbar-thumb]:bg-slate-600 [&::-webkit-scrollbar-thumb]:rounded hover:[&::-webkit-scrollbar-thumb]:bg-slate-400"
        onScroll={() => { if (tableScrollRef.current) tableScrollRef.current.scrollLeft = topScrollRef.current!.scrollLeft; }}
      >
        <div ref={topSpacerRef} style={{ height: 1 }} />
      </div>
      <div
        ref={tableScrollRef}
        // relative: Core's band row is kept for screen readers only (absolutely positioned), and must stay in this box.
        className="relative overflow-x-auto [&::-webkit-scrollbar]:h-2 [&::-webkit-scrollbar-track]:bg-slate-900 [&::-webkit-scrollbar-thumb]:bg-slate-600 [&::-webkit-scrollbar-thumb]:rounded hover:[&::-webkit-scrollbar-thumb]:bg-slate-400"
        onScroll={() => { if (topScrollRef.current) topScrollRef.current.scrollLeft = tableScrollRef.current!.scrollLeft; }}
      >
        {tableNode}
      </div>
    </div>
  );

  // ── Unified board (All + each position tab) ────────────────
  // Every tab shares this layout. The All tab ranks by overall_rank (OVR), showing PosRk as a read-only readout; each
  // position tab ranks by personal_rank (POS), showing OVR as the readout. Core shows the columns read most (grades,
  // round, the three scores, games charted, age and size, with position and school under the name); Expanded adds
  // every other column under its band, a line between bands. Columns hides a whole band in either view.
  function renderStandardTable() {
    const isAll = boardTab === "all";
    const primaryLabel = isAll ? "OVR" : "POS";
    const primaryKey: SortKey = isAll ? "overall_rank" : "personal_rank";
    const secondaryLabel = isAll ? "PosRk" : "OVR";
    const secondaryGroup = isAll ? "Pos Rank" : "OVR";
    const secondaryKey: SortKey = isAll ? "personal_rank" : "overall_rank";
    const secondaryValue = (p: ProspectWithStats) => (isAll ? shownPosition(p) : shownOverall(p));
    // Class on All: both ranks are his place across every class, which the headers say.
    const acrossWho = isAll ? "prospects" : `${boardTab}s`;
    const primaryTitle = acrossClasses
      ? `His place among every class's ${acrossWho}, by Pre grade, worked out here and not saved. No Pre grade, no place. Pick a class to see and change his rank in it`
      : undefined;
    const secondaryTitle = acrossClasses
      ? `His place among every class's ${isAll ? "players at his position" : "prospects, every position together"}, by Pre grade`
      : undefined;
    const postKey: SortKey = isAll ? "post_overall_rank" : "post_personal_rank";
    const moveKey: SortKey = isAll ? "move_overall" : "move_personal";
    const scopeWords = isAll ? "in his class" : `among his class's ${boardTab}s`;
    const compareHead = compareHeading(
      new Set((draftYearFilter ? [draftYearFilter] : years).map((y) => compareKind(y, boardNow))),
    );
    const aeCols = isAll
      ? AE_COLUMNS.filter((c) => !c.breakdown)
      : AE_COLUMNS.filter((c) => c.pos === boardTab);
    // Above Exp bands: one per run of consecutive columns sharing a group.
    const aeRuns: { group: AEColumn["group"]; cols: AEColumn[] }[] = [];
    for (const c of aeCols) {
      const run = aeRuns[aeRuns.length - 1];
      if (run?.group === c.group) run.cols.push(c);
      else aeRuns.push({ group: c.group, cols: [c] });
    }

    const plan: BoardBand[] = [
      { id: "rank", band: secondaryGroup, cols: [{
        core: true,
        head: th(secondaryLabel, secondaryKey, secondaryTitle),
        cell: (p) => { const sv = secondaryValue(p); return <td className={`${tdBase} text-ink-3`}>{sv ? `#${sv}` : "—"}</td>; },
      }] },
      { id: "postrank", band: compareHead.band, cols: [
        { core: true, head: th(compareHead.label, postKey, compareHead.rankTitle(scopeWords)), cell: postRankCell },
        { core: true, head: th("Move", moveKey, compareHead.moveTitle(acrossClasses ? "his rank in his class" : primaryLabel)), cell: rankMoveCell },
      ] },
      { id: "grade", band: "Grade", cols: [
        { core: true, head: th("Pre", "pre_draft_grade", preGradeTooltip), cell: (p) => gradeCell(p, "pre_draft_grade") },
        { core: true, head: th("Post", "post_draft_grade", postGradeTooltip), cell: (p) => gradeCell(p, "post_draft_grade") },
        { head: th("Δ", "grade_delta"), cell: gradeDeltaCell },
      ] },
      { id: "draft", band: "NFL Draft", cols: [{
        core: true,
        head: <th className="select-none whitespace-nowrap px-3 py-2.5 text-center text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">Round</th>,
        cell: draftCell,
      }] },
      { id: "scores", band: "Composite", cols: [
        { core: true, head: th("Dynasty", "dynasty", dynastyTooltip), cell: (p) => dynastyCell(p, false) },
        { core: true, head: th("Dynasty+", "dynasty_plus", dynastyPlusTooltip), cell: (p) => dynastyCell(p, true) },
        { core: true, head: th("AE Score", "ae_score", compositeTooltip), cell: scoreCell },
      ] },
      { id: "charted", band: "Charted", cols: [
        { core: true, head: th("Games", "charted_games", "Games charted"), cell: (p) => countCell(p, "games") },
        { head: th("Snaps", "charted_snaps", "Every play charted for him, whatever he did on it (runs, blocks, sacks and decoys included)"), cell: (p) => countCell(p, "snaps") },
        { head: th(chartedPlaysHeader.label, "charted_plays", chartedPlaysHeader.tooltip), cell: (p) => countCell(p, "plays") },
      ] },
      { id: "identity", band: "Identity", cols: [
        ...(isAll ? [{
          head: th("Pos", "position"),
          cell: (p: ProspectWithStats) => <td className={`${tdBase} font-semibold ${POS_COLOR[p.position] ?? "text-slate-400"}`}>{p.position}</td>,
        }] : []),
        { head: th("School", "school"), cell: (p) => <td className={`${tdBase} text-slate-400`}>{p.school}</td> },
        { head: th("Yr", "draft_class_year"), cell: (p) => <td className={`${tdBase} text-slate-400`}>{p.draft_class_year}</td> },
        { core: true, head: th("Age", "age"), cell: (p) => {
          const age = ages.get(p.id);
          return (
            <td className={`${tdBase} tabular-nums text-slate-400`} title={age?.estimated ? "Estimated from the HS class year" : undefined}>
              {age ? `${age.estimated ? "~" : ""}${Math.floor(age.years)}` : "—"}
            </td>
          );
        } },
        { core: true, head: th("Ht", "height"), cell: (p) => <td className={`${tdBase} text-slate-400`} title={measuredTitle(p) ?? undefined}>{p.height || "—"}</td> },
        { core: true, head: th("Wt", "weight"), cell: (p) => (
          <td className={`${tdBase} tabular-nums text-slate-400`} title={measuredTitle(p) ?? undefined}>
            {p.weight ?? "—"}
            {/* Measured size (migration 108): the source as a chip, the listed size in the tooltip. */}
            {measuredShort(p) && <sup className="ml-0.5 text-[12px] font-semibold text-violet-400">{measuredShort(p)}</sup>}
          </td>
        ) },
        { head: th("40", "forty", `40-yard dash (Edit Bio, or Fill 40s on Prospect Data). PD = a pro day, hand-timed: it sorts as +${PRO_DAY_ADJUST.toFixed(2)} on the combine's scale. ~ = projected, greyed: shown only. Only an RB's real 40 counts, in the Dynasty Score (the Speed slider)`), cell: fortyCell },
      ] },
      { id: "role", band: "Role Fit", cols: [{ head: th("Role", "role", roleTooltip), cell: roleCell }] },
      ...aeRuns.map((run): BoardBand => ({
        id: "ae", band: run.group,
        cols: run.cols.map((c) => ({ head: th(c.label, `ae_${c.key}`, c.tooltip, true), cell: (p: ProspectWithStats) => aeCell(p, c, "") })),
      })),
      ...(pffColumnDefs.length > 0 ? [{
        id: "pff" as const, band: "PFF (charted games)", bandTitle: PFF_BAND_TOOLTIP,
        cols: pffColumnDefs.map((c) => ({ head: th(c.label, c.key as SortKey, c.tooltip, true), cell: (p: ProspectWithStats) => pffCell(p, c, "") })),
      }] : []),
      ...(styleColumnDefs.length > 0 ? [{
        id: "style" as const, band: "QB Style", bandTitle: "How he plays: Mid 10+ over PFF's full college seasons, Reads from your charting",
        cols: styleColumnDefs.map((c) => ({ head: th(c.label, c.key as SortKey, c.tooltip, true), cell: (p: ProspectWithStats) => styleCell(p, c, "") })),
      }] : []),
    ];
    const bands = plan
      .filter((b) => !hiddenBands.has(b.id))
      .map((b, i) => ({ ...b, key: `${b.id}-${i}`, cols: b.cols.filter((c) => expanded || c.core) }))
      .filter((b) => b.cols.length > 0);

    return scrollWrapper(
      // Every cell's own side borders are off: a band's first column draws the one line between bands (Expanded).
      <table className="w-full border-collapse text-[13px] [&_td]:border-x-0 [&_th]:border-x-0" style={{ minWidth: "max-content" }}>
        <colgroup>
          <col /><col /><col /><col />
          {bands.flatMap((b) => b.cols.map((_, j) => (
            <col key={`${b.key}-${j}`} className={expanded && j === 0 ? "border-l border-line" : undefined} />
          )))}
        </colgroup>
        <thead>
          {/* The band names: read in Expanded, kept for screen readers in Core (its columns are few and plain). */}
          <tr className={expanded ? "border-b border-line" : "sr-only"}>
            <th className="sticky left-0 z-20 bg-card" style={{ minWidth: W_GRIP }} />
            <th style={{ left: L_RANK, minWidth: W_RANK }} className="sticky z-20 bg-card" />
            <th style={{ left: L_SMP, minWidth: W_SMP }} className="sticky z-20 bg-card" />
            <th style={{ left: L_NAME, minWidth: NAME_W }} className="z-20 bg-card sm:sticky" />
            {bands.map((b) => (
              <th key={b.key} colSpan={b.cols.length} title={b.bandTitle} className="whitespace-nowrap px-3 py-2 text-center text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">{b.band}</th>
            ))}
          </tr>
          <tr className="border-b border-line">
            <th className="sticky left-0 z-20 bg-card px-1 text-center text-line-strong" style={{ minWidth: W_GRIP, width: W_GRIP }}>⠿</th>
            {stickyTh(primaryLabel, primaryKey, L_RANK, W_RANK, primaryTitle)}
            {stickyTh("Smp", "sample", L_SMP, W_SMP, sampleTooltip)}
            {stickyTh("Name", "name", L_NAME, NAME_W, undefined, "text-left", "sm:sticky")}
            {bands.flatMap((b) => b.cols.map((c, j) => <Fragment key={`${b.key}-${j}`}>{c.head}</Fragment>))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((p, i) => (
            <tr key={p.id} {...rowProps(p, i)}>
              {stickyRowCells(p)}
              {bands.flatMap((b) => b.cols.map((c, j) => <Fragment key={`${b.key}-${j}`}>{c.cell(p)}</Fragment>))}
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  const POSITION_TABS: { key: Exclude<BoardTab, "post">; label: string }[] = [
    { key: "all", label: "All" },
    { key: "QB",  label: "QB" },
    { key: "RB",  label: "RB" },
    { key: "WR",  label: "WR" },
    { key: "TE",  label: "TE" },
  ];
  function selectTab(key: BoardTab) {
    setBoardTab(key);
    if (key !== "post") { setLastPositionTab(key); setSortKey(key === "all" ? "overall_rank" : "personal_rank"); setSortDir("asc"); }
  }
  // Weights away from 1.00×, for the line under the toolbar (the sliders themselves are in Tools).
  const weightsMoved = WEIGHT_SLIDERS.filter((w) => weights[w.key] !== 1);
  const weightSummary = weightsMoved.length === 0
    ? "all 1.00×"
    : `${weightsMoved.map((w) => `${w.label} ${weights[w.key].toFixed(2)}×`).join(", ")}${weightsMoved.length < WEIGHT_SLIDERS.length ? ", the rest 1.00×" : ""}`;
  const panelGrid = "grid gap-x-8 gap-y-5 border-t border-line px-4 py-4 [grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr))]";
  const panelHead = "text-[14px] font-semibold text-ink";
  const panelText = "mt-1 text-[13px] leading-relaxed text-ink-3";
  const toolbarButton = (open: boolean) => `${buttonClass("secondary")} ${open ? "bg-selected" : ""}`;

  // Board or Post-draft: the first thing in the toolbar of whichever is open (follow-up F4: Post-draft draws its
  // own card with this switch at its start, where it used to sit under an empty Big Board card).
  const boardSwitch = (
    <Segmented
      label="Board or post-draft"
      value={boardTab === "post" ? "post" : "board"}
      onChange={(v) => selectTab(v === "post" ? "post" : lastPositionTab)}
      options={[{ id: "board", label: "Board" }, { id: "post", label: "Post-draft" }]}
    />
  );

  return (
    <div>
      {/* Post-draft loads a class's NFL draft results, sets each drafted player's Will Play (Post), and shows
          Dynasty+ rookie competition and role standing. */}
      {boardTab === "post" ? (
        <PostDraftTab
          toolbarStart={boardSwitch}
          prospects={prospects}
          draftPicks={draftPicks ?? []}
          dynasty={dynasty}
          weights={weights}
          roleFits={roleFits}
          standings={standings}
          onReloadDraftPicks={onReloadDraftPicks}
          onApplyDraftResults={onApplyDraftResults}
          onUpdateWillPlayPost={onUpdateWillPlayPost}
          onSaveLandingInputs={onSaveLandingInputs}
          samples={samples}
          samplesReady={scoresReady}
        />
      ) : (
      /* One card: the toolbar, what Tools / Key / Columns open, then the board (the mock-up the user approved
         2026-12-03). The two legends, the help lines and the weight sliders that used to sit above the table are
         behind Key and Tools. */
      <section aria-label="Big Board" className="rounded-[14px] border border-line bg-card">
        <div className="flex flex-wrap items-center gap-2.5 px-4 py-3.5">
          {boardSwitch}
              <Segmented
                label="Position"
                value={boardTab}
                onChange={selectTab}
                options={POSITION_TABS.map((t) => {
                  const n = t.key === "all" ? null : prospects.filter((p) => p.position === t.key).length;
                  return { id: t.key, label: n == null ? t.label : <>{t.label} <span className="font-normal text-ink-3" title={`${n} ${t.label} prospects`}>{n}</span></> };
                })}
              />
              <ClassPicker years={years} value={draftYearFilter} onChange={setDraftYearFilter} />
              <input
                className={`${SEARCH_CLASS} w-48`}
                aria-label="Search name or school"
                placeholder="Name or school"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <StatusFilterPicker value={statusFilter} onChange={setStatusFilter} />
              <span className="flex-1" />
              <Segmented
                label="Columns shown"
                value={boardMemory.view}
                onChange={(view) => setBoardMemory((m) => ({ ...m, view }))}
                options={[{ id: "core", label: "Core" }, { id: "expanded", label: "Expanded" }]}
              />
              <button type="button" aria-expanded={columnsOpen} onClick={() => setColumnsOpen((o) => !o)} className={toolbarButton(columnsOpen)}>Columns</button>
              <button type="button" aria-expanded={toolsOpen} onClick={() => setToolsOpen((o) => !o)} className={toolbarButton(toolsOpen)}>Tools</button>
              <button type="button" aria-expanded={keyOpen} onClick={() => setKeyOpen((o) => !o)} className={toolbarButton(keyOpen)}>Key</button>
        </div>

            {columnsOpen && (
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line px-4 py-3 text-[13px] text-ink-2">
                <span className="text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">Show</span>
                {BAND_NAMES.map((b) => (
                  <label key={b.id} className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      className="accent-gold"
                      checked={!hiddenBands.has(b.id)}
                      onChange={() => setBoardMemory((m) => ({ ...m, hidden: m.hidden.includes(b.id) ? m.hidden.filter((x) => x !== b.id) : [...m.hidden, b.id] }))}
                    />
                    {b.label}
                  </label>
                ))}
                <span className="text-[12px] text-ink-3">Core shows grades, round, scores, games, age and size; Expanded every column.</span>
              </div>
            )}

            {toolsOpen && (
              <div className={panelGrid}>
                {onSetRanks && (
                  <div role="group" aria-label="Realign ranks">
                    <h3 className={panelHead}>Realign ranks</h3>
                    <p className={panelText}>Re-rank {realignWhat}, best first. Asks first; Undo after.</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {(["dynasty", "plus"] as const).map((by) => {
                        const label = REALIGN_LABEL[by];
                        const none = realignScored[by] === 0;
                        return (
                          <button
                            key={by}
                            type="button"
                            disabled={realigning || none}
                            onClick={() => { void realign(by); }}
                            title={none
                              ? (by === "plus" ? `No Dynasty+ in ${realignWhat} yet: it needs the NFL draft round or a consensus upload` : `No Dynasty Score in ${realignWhat} yet`)
                              : `Rank ${realignWhat} by ${label}, best first (${boardTab === "all" ? "OVR and position ranks" : "position rank only"}). Asks first; Undo after.`}
                            className={buttonClass("secondary", "sm")}
                          >By {label}</button>
                        );
                      })}
                    </div>
                  </div>
                )}
                {onSaveConsensus && (
                  <div>
                    <h3 className={panelHead}>Consensus board</h3>
                    <p className={panelText}>Upload a class&apos;s consensus big board: until his real pick is set, a matched player&apos;s rank is his projected pick in Dynasty+. Every upload is kept: who is rising or falling, and the names not on your lists.</p>
                    <button
                      type="button"
                      onClick={() => setConsensusOpen((o) => !o)}
                      aria-expanded={consensusOpen}
                      title="Upload a consensus big board CSV for a class: until his real pick is set, each matched player's rank is his projected pick in Dynasty+ (draft capital only, the picks within 25% of it averaged). Also: Rising / Falling between uploads, and the list's names not on your lists."
                      className={`mt-2 ${buttonClass("secondary", "sm")} ${consensusOpen ? "bg-selected" : ""}`}
                    >Consensus board</button>
                  </div>
                )}
                {boardShares !== undefined && onSaveBoardShare && (
                  <div>
                    <h3 className={panelHead}>Share this board</h3>
                    <p className={panelText}>A link to the class on screen as it stands now. The eye beside a name redacts him on it.</p>
                    <div className="mt-2">
                      <BoardShareControl
                        year={draftYearFilter}
                        share={draftYearFilter != null ? boardShares?.get(draftYearFilter) : undefined}
                        status={boardSharesMissing ? "missing" : boardShares ? "ready" : "loading"}
                        ready={canSaveShares}
                        onCreate={createShare}
                      />
                    </div>
                  </div>
                )}
                <div role="group" aria-label="Score rules">
                  <h3 className={panelHead}>Score rules</h3>
                  <p className={panelText}>Every piece of a position&apos;s AE Score, Dynasty Score and Dynasty+, with its size and whether it&apos;s on.</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {COMPOSITE_POS.map((pos) => (
                      <button
                        key={pos}
                        type="button"
                        onClick={() => setRulesPos(pos)}
                        aria-label={`Rules for ${pos}`}
                        title={`Every piece of the ${pos} AE Score, Dynasty Score and Dynasty+, with its size and whether it's on`}
                        className={buttonClass("secondary", "sm")}
                      >{pos}</button>
                    ))}
                  </div>
                </div>
                <div className="[grid-column:1/-1]">
                  <div className="flex items-center gap-3">
                    <h3 className={panelHead}>Dynasty weights</h3>
                    <button type="button" onClick={resetWeights} className={buttonClass("ghost", "sm")}>Reset</button>
                    {weightsSavedTo === "account" && <span className="text-[12px] text-ink-3">Saved to your account: the same on every device.</span>}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-2.5 text-[13px] text-ink-2">
                    {WEIGHT_SLIDERS.map((w) => (
                      <label key={w.key} className="flex items-center gap-2" title={w.hint}>
                        <span className="w-[84px]">{w.label}</span>
                        <input
                          type="range" min={WEIGHT_MIN} max={weightMax(w.key)} step={WEIGHT_STEP}
                          value={weights[w.key]}
                          onChange={(e) => setWeight(w.key, Number(e.target.value))}
                          aria-label={`${w.label} weight`}
                          className="w-24 accent-gold"
                        />
                        <span className={`w-11 tabular-nums ${weights[w.key] !== 1 ? "font-semibold text-ink" : "text-ink-3"}`}>{weights[w.key].toFixed(2)}×</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {onSaveConsensus && consensusOpen && (
              <div className="border-t border-line px-4 py-4">
                <ConsensusPanel
                  prospects={prospects}
                  years={years}
                  defaultYear={draftYearFilter}
                  dynasty={dynasty}
                  weights={weights}
                  onSave={onSaveConsensus}
                  history={consensusHist}
                  uploadsStatus={consensusUploads?.status ?? "missing"}
                  onRemoveUpload={consensusUploads?.remove}
                  onClose={() => setConsensusOpen(false)}
                />
              </div>
            )}

            {keyOpen && (
              <div className={panelGrid}>
                <div>
                  <h3 className={panelHead}>Grade tiers (Pre and Post)</h3>
                  {/* The colours the Pre / Post grade cells use. */}
                  <ul aria-label="Grade tiers" className="mt-2 space-y-1.5 text-[13px]">
                    {GRADE_TIERS.map((t) => (
                      <li key={t.label} className="flex items-center gap-2 whitespace-nowrap">
                        <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-sm ${t.swatch}`} />
                        <span className={`font-semibold ${t.text}`}>{t.label}</span>
                        <span className="tabular-nums text-ink-3">{gradeTierRange(t)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3 className={panelHead}>Smp: how much of him is charted</h3>
                  {/* The Smp column's dots. */}
                  <ul aria-label="Sample size" title={sampleTooltip} className="mt-2 space-y-1.5 text-[13px]">
                    {SAMPLE_TIERS.map((t) => (
                      <li key={t.tier} className="flex items-center gap-2 whitespace-nowrap">
                        <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-full ${t.dot}`} />
                        <span className="text-ink-2">{t.label}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3 className={panelHead}>Working the board</h3>
                  <p className={panelText}>Click a name to open his page · Drag rows to reorder · Click rank or a grade to edit (1.0–100.0; Pre mirrors Dynasty, Post mirrors Dynasty+ once drafted) · Click any column header to sort · A chip after a name is his status this cycle (Declared, Returning, a transfer&apos;s new school or Portal){onSetShareRedacted ? " · The eye beside a name redacts him on shared links" : ""}{consensusAt.size > 0 ? " · Dynasty+ P = projected from the consensus board · NC = not on it, projected undrafted" : ""}{consensusHist.uploads.length > 1 ? " · ▲ ▼ = his consensus rank moved past the picks it was averaged over since the last upload" : ""}</p>
                  <p className={panelText}>Scores: Live sharpens as you chart more. As of draft shows a drafted class&apos;s scores as they stood at its draft (🔒).</p>
                </div>
                <div className="[grid-column:1/-1]">
                  <h3 className={panelHead}>The scores right now</h3>
                  <p className={panelText}>AE Score true spread: {compositeStatus}</p>
                  <p className={panelText}>
                    Opponent strength (scores only): {opponentStatus}
                    {unrecognized.length > 0 && (
                      <span className="text-gold" title="Rename the opponent, or link the game in Scouting → PFF Links: a name matched to a PFF game there is remembered for your other games.">
                        {" "}· Unrecognized opponents: {unrecognized.join(", ")}
                      </span>
                    )}
                  </p>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-4 py-2.5 text-[13px]">
              <span className="text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">Scores</span>
              <Segmented
                label="Score view"
                value={scoreMode}
                onChange={chooseScoreMode}
                options={[{ id: "live", label: "Live" }, { id: "draft", label: "As of draft" }]}
              />
              <button type="button" onClick={() => setToolsOpen(true)} title="The Dynasty weights (open Tools to move them)" className="text-left text-ink-3 hover:text-white">
                Weights: {weightSummary}
              </button>
              {unrecognized.length > 0 && (
                <button type="button" onClick={() => setKeyOpen(true)} className="font-semibold text-gold hover:underline">
                  {unrecognized.length} {unrecognized.length === 1 ? "opponent" : "opponents"} not recognized
                </button>
              )}
              <span className="flex-1" />
              <span className="text-ink-3">{sorted.length} prospects</span>
            </div>

            {realignNote && (
              <p role="status" className={`border-t border-line px-4 py-2.5 text-[13px] ${realignNote.failed ? "text-bad" : "text-ink-2"}`}>
                {realignNote.text}
                {realignNote.undo && (
                  <button onClick={() => { void undoRealign(); }} disabled={realigning}
                    className="ml-2 font-semibold underline hover:text-white disabled:opacity-40">Undo</button>
                )}
                <button onClick={() => setRealignNote(null)} aria-label="Dismiss" className="ml-2 text-ink-3 hover:text-white">×</button>
              </p>
            )}

            {loading ? (
              <div className="border-t border-line px-4 py-12 text-center text-[14px] text-ink-3">Loading…</div>
            ) : sorted.length === 0 ? (
              <div className="border-t border-line px-4 py-12 text-center text-[14px] text-ink-3">No prospects match your filters.</div>
            ) : (
              renderStandardTable()
            )}
      </section>
      )}
      {rulesPos && <ScoreRulesDialog pos={rulesPos} weights={weights} onClose={() => setRulesPos(null)} />}
    </div>
  );
}
