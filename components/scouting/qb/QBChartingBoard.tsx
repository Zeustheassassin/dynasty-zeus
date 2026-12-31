"use client";
import { useState, useEffect, useMemo } from "react";
import { supabase } from "../../../lib/supabaseclient";
import { fetchAllRows } from "../../../lib/scouting/fetchPlays";
import { logger } from "../../../lib/logger";

const log = logger("scouting/qb/QBChartingBoard");
import ChartingBoard from "../shared/ChartingBoard";
import { QBTraitGradesPanel, QBTraitsChip, useQBTraits } from "./QBTraitGrades";
import { SampleTotalLabel, SetAsideMark } from "../shared/SampleSwitch";
import type { OverviewData } from "../overview/ProspectOverview";
import { usePffGameLog } from "../pff/usePffGameLog";
import { useGameContextLog } from "../context/useGameContextLog";
import GameContextPanel from "../context/GameContextPanel";
import { PffLogBar, PffLogCells, PffLogFooter, PffLogHeaders } from "../pff/PffGameLogColumns";
import {
  BoardEmpty, Choice, ChoicePair, ChoiceRow, LogRow, LoggerCard, LoggerPanel, PlayRowActions, playRowClass,
  signed, type ChoiceTone,
} from "../shared/boardParts";
import { PlayList, type PlayKind } from "../shared/PlayList";
import { HEAD_ROW, LABEL, ROW, SectionCard, TABLE, TABLE_BOX, TD, TH } from "../shared/look";
import type { ChartingBoardConfig } from "../shared/ChartingBoard";
import { useChartingState } from "../shared/hooks/useChartingState";
import { chartedSpans } from "../../../lib/scouting/gameCharted";
import { usePlayTags } from "../shared/hooks/usePlayTags";
import PlayTagControls, { PlayTagBadges } from "../shared/PlayTagControls";
import RouteVariantPicker, { RouteVariantMark } from "../shared/RouteVariantPicker";
import { useRouteVariant } from "../shared/hooks/useRouteVariant";
import type { ThrowDepthRow } from "../../../lib/scouting/routeVariants";
import type { PlayFacts } from "../../../lib/scouting/playTags";
import QBPlayerCharts from "./QBPlayerCharts";
import QbPlayByPlayBar from "./QbPlayByPlayBar";
import { useQbPlayByPlay } from "./useQbPlayByPlay";
import { qbMarks, throwLine, throwLinePayload, type QbPbpPlay, type QbPbpQueue, type ThrowLine } from "../../../lib/scouting/qbPlayByPlay";
import { buildQBBaselines, resolveBaselines, computeQBAAEForPlays, isQBGradedThrow } from "../../../lib/scouting/aboveExpected";
import { inSample, sampleSwitchFor, setAsideGameIds } from "../../../lib/scouting/sampleGames";
import type {
  Prospect,
  ProspectWithStats,
  ScoutingGame,
  QBPlay,
  QBSnapPosition,
  QBPlayType,
  QBTiming,
  QBAccuracy,
  QBCompletion,
  QBIntType,
  QBTargetPos,
  QBDepthZone,
  QBPlatform,
  QBPlatformSide,
  QBPressure,
  QBPressureHandling,
  QBTouch,
  RouteType,
} from "../../../lib/types";
import { ROUTE_TYPES } from "../shared/chartingConstants";
import { pct, fmtPct } from "../shared/chartingTypes";
import QBOverviewPanel from "./QBOverviewPanel";
import {
  SNAP_POSITIONS,
  PLAY_TYPES,
  TIMINGS,
  ACCURACIES,
  PLATFORMS,
  PLATFORM_SIDES,
  PRESSURES,
  PRESSURE_HANDLINGS,
  DEPTH_ROWS,
  INT_TYPES,
  intTypeShort,
  onTargetColor,
  QB_PLAY_DEFAULTS,
} from "./qbConstants";

const QB_CONFIG: ChartingBoardConfig = {
  positionLabel: "QB",
  accentColor: "blue",
  rolePos: "QB",
};

interface Props {
  prospect: Prospect;
  /** Open on Chart Game with this game picked (Scouting → Unwatched); omitted = Overview. */
  initialGameId?: string | null;
  onBack: () => void;
  onDataChanged: () => void;
  /** ScoutingHub's data for the Overview page (scores, percentiles). */
  overviewData: OverviewData;
  allProspects: ProspectWithStats[];
  allGames: ScoutingGame[];
}

// Short display labels for the play log
const SNAP_SHORT: Record<QBSnapPosition, string> = { shotgun: "SG", pistol: "PS", under_center: "UC" };
const PLAY_SHORT: Record<QBPlayType, string>     = { run: "RUN", rpo: "RPO", pass: "PASS" };
// The play list's filter (the user, 2026-12-22): the kind of play as a whole.
const QB_PLAY_KINDS: PlayKind<QBPlayType>[] = [
  { key: "pass", label: "Pass" },
  { key: "rpo",  label: "RPO" },
  { key: "run",  label: "Run" },
];
const qbPlayKind = (p: QBPlay): QBPlayType => p.play_type;
const TIMING_SHORT: Record<QBTiming, string>     = { first_option: "1st", second_option: "2nd+", checkdown: "CK", extended_play: "EXT", scramble: "SCR", sack: "SCK", throw_away: "TA" };
// Pressure and platform (the user, 2026-12-09): the usual pick (Clean Pocket, On Platform) reads muted, the rest stands out.
const PRESSURE_SHORT: Record<QBPressure, string> = { clean: "CP", mid: "MP", backside: "BSP", front_side: "FSP" };
const PLATFORM_SHORT: Record<QBPlatform, string> = { on_platform: "OnP", off_platform: "OffP", on_the_run: "OTR" };
const ACC_SHORT: Record<QBAccuracy, string>      = { on_target: "OT", high: "HI", low: "LO", in_front: "IF", behind: "BH", tipped_ball: "TIP" };
const DEPTH_SHORT: Record<QBDepthZone, string>   = {
  deep_left: "DL", deep_center: "DC", deep_right: "DR",
  mid_left:  "ML", mid_center:  "MC", mid_right:  "MR",
  short_left:"SL", short_center:"SC", short_right:"SR",
};
// A depth cell's row, for the sub-route that goes with it (routeVariants.ts depthRouteVariant).
const depthRowOf = (zone: QBDepthZone | null): ThrowDepthRow | null => (zone ? (zone.split("_")[0] as ThrowDepthRow) : null);

export default function QBChartingBoard({ prospect, initialGameId, onBack, onDataChanged, overviewData, allProspects, allGames }: Props) {
  // Position-specific play state
  const [plays, setPlays]                   = useState<QBPlay[]>([]);
  // League-wide QB plays (across all charted prospects) — used to build the
  // baselines for the per-dimension AAE breakdown panel. Fetched once when
  // the board mounts; small (~MB-scale at full league) and not in a hot path.
  const [leaguePlays, setLeaguePlays]       = useState<QBPlay[]>([]);
  // A fresh play opens on QB_PLAY_DEFAULTS (Shotgun / Pass / 1st Option / Clean
  // Pocket / On Platform / Touch Correct, and a WR / U10 Center / On Target /
  // Caught / Zone throw); the charter changes whatever's off.
  const [snapPos, setSnapPos]               = useState<QBSnapPosition>(QB_PLAY_DEFAULTS.snapPosition);
  const [playType, setPlayType]             = useState<QBPlayType>(QB_PLAY_DEFAULTS.playType);
  const [timing, setTiming]                 = useState<QBTiming | null>(QB_PLAY_DEFAULTS.timing);
  const [accuracy, setAccuracy]             = useState<QBAccuracy | null>(QB_PLAY_DEFAULTS.accuracy);
  const [completion, setCompletion]         = useState<QBCompletion | null>(QB_PLAY_DEFAULTS.completion);
  const [intType, setIntType]               = useState<QBIntType | null>(null);
  // Tipped-ball INTs only: was it the receiver's fault? A record only (no
  // grade reads it); defaults to No, so the charter only clicks when it was.
  const [intReceiverFault, setIntReceiverFault] = useState(false);
  const [targetPos, setTargetPos]           = useState<QBTargetPos | null>(QB_PLAY_DEFAULTS.targetPos);
  const [depthZone, setDepthZone]           = useState<QBDepthZone | null>(QB_PLAY_DEFAULTS.depthZone);
  const [routeType, setRouteType]           = useState<RouteType | null>(null);
  // The receiver's sub-route under the route (data collection only, lib/scouting/routeVariants.ts).
  const variant = useRouteVariant(null);
  const [coverage, setCoverage]             = useState<"man" | "zone" | null>(QB_PLAY_DEFAULTS.coverage);
  const [platform, setPlatform]             = useState<QBPlatform | null>(QB_PLAY_DEFAULTS.platform);
  const [platformSide, setPlatformSide]     = useState<QBPlatformSide | null>(null);
  const [pressure, setPressure]             = useState<QBPressure | null>(QB_PLAY_DEFAULTS.pressure);
  const [pressureHandling, setPressureHandling] = useState<QBPressureHandling | null>(null);
  // Default "correct" so the charter only clicks when something's off — saves
  // a click on every throw. Resets back to "correct" after each log.
  const [touch, setTouch]                   = useState<QBTouch>(QB_PLAY_DEFAULTS.touch);
  const [playNotes, setPlayNotes]           = useState("");
  const [savingPlay, setSavingPlay]         = useState(false);
  const [playError, setPlayError]           = useState<string | null>(null);
  const [editingPlayId, setEditingPlayId]   = useState<string | null>(null);
  // The play-by-play line the form is marked from (null: the board's own fresh play), and what it was last marked for.
  const [premarkId, setPremarkId]           = useState<string | null>(null);
  const [pbpSeen, setPbpSeen]               = useState("");
  // The throw's line in the play-by-play, saved with it (migration 148): its air yards and yards after the catch.
  const [line, setLine]                     = useState<ThrowLine | null>(null);

  // Shared state via hook
  const cs = useChartingState(prospect, {
    onDataChanged,
    initialGameId,
    onDeleteGamePlays: (id) => setPlays((p) => p.filter((pl) => pl.game_id !== id)),
  });
  const { tab, games, selectedGameId, loading, showAddGame, newGame, savingGame, gameError,
          editBio, bio, savingBio,
          onTabChange, onSelectGame, onToggleAddGame, onNewGameChange,
          onAddGame, onDeleteGame, onUpdateGame, onToggleEditBio, onBioChange, onSaveBio } = cs;
  // PFF's numbers for each charted game (Games tab).
  const pff = usePffGameLog(prospect.id, games, cs.markDataDirty);
  // Each charted game's context (opponent defense, weather, cast) and the user's calls (Games tab).
  const gameContext = useGameContextLog(prospect.id, games, cs.setGames, cs.markDataDirty);
  // His seven overall trait grades (qbTraits.ts): the header chip and the top of Chart Game.
  const traits = useQBTraits(prospect, cs.markDataDirty);

  // Load plays when games change (paginated past the 1000-row PostgREST cap).
  useEffect(() => {
    if (games.length === 0) return;
    const ids = games.map((g) => g.id);
    fetchAllRows<QBPlay>((from, to) =>
      supabase.from("qb_plays").select("*").in("game_id", ids).order("created_at").range(from, to)
    )
      .then((rows) => setPlays(rows))
      .catch((err) => log.error("qb_plays load failed", { err: String(err) }));
  }, [games]);

  // Load league-wide QB plays ONCE on mount for the AAE breakdown baselines,
  // paginated past the 1000-row cap. Previously this re-downloaded the entire
  // qb_plays table on every play logged ([plays.length] dep) for almost no
  // accuracy gain — one prospect's throw barely moves a league-wide mean.
  useEffect(() => {
    fetchAllRows<QBPlay>((from, to) =>
      supabase.from("qb_plays").select("*").order("created_at").range(from, to)
    )
      .then((rows) => setLeaguePlays(rows))
      .catch((err) => log.error("qb_plays league load failed", { err: String(err) }));
  }, []);

  const gamePlays    = useMemo(() => plays.filter((p) => p.game_id === selectedGameId), [plays, selectedGameId]);
  // Per-play tags (migration 062): new plays write all of them, an edit of an
  // older play writes none.
  const tags = usePlayTags("QB", selectedGameId, gamePlays);

  // Header + games-log-footer stats. The full Overview computation now lives
  // inside QBOverviewPanel; this minimal memo only keeps what the surrounding
  // chrome (header bar, games log totals row) still reads.
  // His sample: every game but an imported one he has set aside (sampleGames.ts).
  // The career numbers read it; the per-game ones read every game.
  const sampleAside = useMemo(() => setAsideGameIds(games), [games]);
  const samplePlays = useMemo(() => inSample(plays, sampleAside), [plays, sampleAside]);
  const sampleGameCount = games.length - sampleAside.size;
  const sampleSwitch = useMemo(() => sampleSwitchFor("QB", games, plays, isQBGradedThrow), [games, plays]);

  const headerStats = useMemo(() => {
    const plays = samplePlays;
    const passRpoPlays = plays.filter((p) => p.play_type !== "run");
    const thrownPlays  = passRpoPlays.filter((p) => p.timing !== "scramble" && p.timing !== "sack" && p.timing !== "throw_away");
    const gradedThrows = thrownPlays.filter((p) => p.accuracy !== "tipped_ball");
    const onTargetCt   = gradedThrows.filter((p) => p.accuracy === "on_target").length;
    return {
      totalPlays: plays.length,
      thrown: thrownPlays.length,
      onTargetPct: pct(onTargetCt, gradedThrows.length),
    };
  }, [samplePlays]);

  // Per-game play counts
  // When each game was charted: the day its plays were saved (the date on each game's row).
  const gameCharted = useMemo(() => chartedSpans(plays), [plays]);
  const gamePlayCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of plays) map[p.game_id] = (map[p.game_id] ?? 0) + 1;
    return map;
  }, [plays]);

  // Per-game accuracy by field depth (short/mid/deep). Mirrors headerStats'
  // "thrownPlays" population (play_type !== run, excludes scramble/sack/throw_away)
  // so the per-game and career numbers agree.
  const gameStats = useMemo(() => {
    const empty = () => ({ short: { count: 0, onTarget: 0 }, mid: { count: 0, onTarget: 0 }, deep: { count: 0, onTarget: 0 } });
    const map: Record<string, ReturnType<typeof empty>> = {};
    for (const p of plays) {
      if (p.play_type === "run") continue;
      if (p.timing === "scramble" || p.timing === "sack" || p.timing === "throw_away") continue;
      if (!p.depth_zone) continue;
      const zone = p.depth_zone.split("_")[0] as "short" | "mid" | "deep";
      if (!map[p.game_id]) map[p.game_id] = empty();
      map[p.game_id][zone].count++;
      if (p.accuracy === "on_target") map[p.game_id][zone].onTarget++;
    }
    return map;
  }, [plays]);

  // Per-game AAE (Accuracy Above Expected) — a quick "this game looked
  // good/bad" read. Deliberately ungated (no QB_MIN_SAMPLE floor): single-game
  // samples are always small, that's expected here. Resolved baselines are
  // built once from leaguePlays (already fetched for the Overview AAE panel)
  // and reused for every game.
  const qbResolvedBaselines = useMemo(() => resolveBaselines(buildQBBaselines(leaguePlays)), [leaguePlays]);
  const perGameAae = useMemo(() => {
    const map: Record<string, number | null> = {};
    for (const g of games) {
      const gp = plays.filter((p) => p.game_id === g.id);
      map[g.id] = computeQBAAEForPlays(gp, qbResolvedBaselines);
    }
    return map;
  }, [plays, games, qbResolvedBaselines]);

  const needPassFields = playType === "rpo" || playType === "pass";
  const noThrowTimings: QBTiming[] = ["scramble", "sack", "throw_away"];
  const needThrowFields = needPassFields && timing !== null && !noThrowTimings.includes(timing);
  // Pressure is required for every pass/rpo play once a timing is picked; Clean
  // Pocket is one of the options, so charters must always declare the rush picture.
  const needPressureFields = needPassFields && timing !== null;
  // Handling sub-section is only required when there actually was pressure.
  const needPressureHandling = needPressureFields && pressure !== null && pressure !== "clean";
  // Platform applies only to plays that ended with a throw; sacks/scrambles/throw-aways
  // don't have a meaningful platform read.
  const needPlatformFields = needThrowFields;
  const needPlatformSide = needPlatformFields && platform === "on_the_run";
  // Only a tipped-ball pick carries the receiver's-fault call (DB CHECK, 066).
  const tippedInt = needThrowFields && completion === "interception" && intType === "tipped";
  // Which tags apply: play action / better option on every dropback (play
  // action forced on for an RPO), tight window / release on throws, sack fault
  // on sacks, run result on designed runs and scrambles.
  const tagFacts: PlayFacts = {
    dropback: needPassFields,
    rpo: playType === "rpo",
    throw: needThrowFields,
    sack: needPassFields && timing === "sack",
    run: playType === "run" || (needPassFields && timing === "scramble"),
  };
  // The game's play-by-play (the user, 2026-12-30): each of his plays opens marked from the scorer's line for it,
  // the next one in game order. Every play charted for a QB is one of his, so the next is the count charted.
  const matchedEvent = selectedGameId ? gameContext.contexts.get(selectedGameId)?.cfdGameId : null;
  const pbp = useQbPlayByPlay(prospect.name, selectedGameId, matchedEvent != null ? String(matchedEvent) : null);
  const { queueFor } = pbp;
  const queue = useMemo(() => queueFor(gamePlays.length), [queueFor, gamePlays.length]);
  // What the form is marked from has changed under it (another game, the play-by-play or his plays arriving,
  // on / off, who he is, a play logged or deleted): a play not being edited starts again from it. React's
  // "adjust state when an input changes" pattern. Without a play-by-play nothing here ever resets the form.
  const markedFrom = `${pbp.key}|${queue?.next?.id ?? ""}`;
  if (markedFrom !== pbpSeen) {
    setPbpSeen(markedFrom);
    if (editingPlayId === null && (queue?.next || premarkId)) resetForm(queue);
  }

  const canLog =
    !savingPlay &&
    selectedGameId !== null &&
    (!needPassFields || timing !== null) &&
    (!needThrowFields || (accuracy !== null && depthZone !== null && routeType !== null && coverage !== null)) &&
    !(needThrowFields && variant.missing(routeType)) &&
    (!needPressureFields || pressure !== null) &&
    (!needPressureHandling || pressureHandling !== null) &&
    (!needPlatformFields || platform !== null) &&
    (!needPlatformSide || platformSide !== null) &&
    tags.missing(tagFacts).length === 0;

  // After a log, an edit or a Cancel the next play starts blank: the board's
  // opening state, QB_PLAY_DEFAULTS (sticky tags keep their value), then the
  // marks of his next play in the play-by-play when the game has one.
  function resetForm(q: QbPbpQueue | null = queue) {
    setEditingPlayId(null);
    tags.reset();
    setSnapPos(QB_PLAY_DEFAULTS.snapPosition);
    setPlayType(QB_PLAY_DEFAULTS.playType);
    setTiming(QB_PLAY_DEFAULTS.timing);
    fillThrowDefaults();
    setIntType(null);
    setIntReceiverFault(false);
    setRouteType(null);
    variant.reset(null);
    setPlatform(QB_PLAY_DEFAULTS.platform);
    setPlatformSide(null);
    setPressure(QB_PLAY_DEFAULTS.pressure);
    setPressureHandling(null);
    setTouch(QB_PLAY_DEFAULTS.touch);
    setPlayNotes("");
    setPremarkId(q?.next?.id ?? null);
    setLine(null);
    if (q?.next) applyMarks(q.next);
  }

  // The scorer's line for his next play, set over the fresh play (qbPlayByPlay.ts qbMarks). A sack, a likely
  // throw-away and a run have no throw; each mark stays a normal button.
  function applyMarks(p: QbPbpPlay) {
    const m = qbMarks(p);
    if (m.gun) setSnapPos("shotgun");
    if (m.playType === "run" || m.timing !== null) {
      setPlayType(m.playType);
      setTiming(m.timing);
      setAccuracy(null);
      setCompletion(null);
      setTargetPos(null);
      setDepthZone(null);
      setCoverage(null);
      setPlatform(null);
      if (m.playType === "run") setPressure(null);
      return;
    }
    applyThrowMarks(p);
  }

  // Where the ball went and what came of it, over the throw's defaults.
  function applyThrowMarks(p: QbPbpPlay) {
    const m = qbMarks(p);
    if (m.completion) setCompletion(m.completion);
    if (m.targetPos) setTargetPos(m.targetPos);
    if (m.depthZone) setDepthZone(m.depthZone);
    setLine(throwLine(p));
  }

  // The throw the form was marked from, for when a play marked as a throw-away (or switched to a run and back)
  // turns out to be a throw: its marks come back with the defaults.
  const premarkedThrow = premarkId !== null && queue?.next?.id === premarkId && queue.next.kind === "throw" ? queue.next : null;

  // The fresh play's throw (QB_PLAY_DEFAULTS): WR / U10 Center / On Target /
  // Caught / Zone. Route Type has no default.
  function fillThrowDefaults() {
    setTargetPos(QB_PLAY_DEFAULTS.targetPos);
    setDepthZone(QB_PLAY_DEFAULTS.depthZone);
    setAccuracy(QB_PLAY_DEFAULTS.accuracy);
    setCompletion(QB_PLAY_DEFAULTS.completion);
    setCoverage(QB_PLAY_DEFAULTS.coverage);
  }

  function startEditPlay(pl: QBPlay) {
    setEditingPlayId(pl.id);
    tags.startEdit(pl);
    setSnapPos(pl.snap_position);
    setPlayType(pl.play_type);
    setTiming(pl.timing);
    setAccuracy(pl.accuracy);
    setCompletion(pl.completion);
    setIntType(pl.int_type);
    setIntReceiverFault(pl.int_receiver_fault ?? false);
    setTargetPos(pl.target_pos);
    setDepthZone(pl.depth_zone);
    setRouteType(pl.route_type);
    if (pl.route_type) variant.startEdit(pl.route_variant);
    else variant.reset(null);
    setCoverage(pl.coverage);
    setPlatform(pl.platform);
    setPlatformSide(pl.platform_side);
    setPressure(pl.pressure);
    setPressureHandling(pl.pressure_handling);
    // Backfill old NULLs to "correct" — same default behaviour as a new play —
    // so editing an old row doesn't silently flip its touch reading once saved.
    setTouch(pl.touch ?? "correct");
    setPlayNotes(pl.play_notes ?? "");
    // The play's saved line, kept through the edit while its depth row is (saveEditedPlay).
    setLine(pl.air_yards != null ? { airYards: pl.air_yards, endZone: false, yardsAfterCatch: pl.yards_after_catch ?? null } : null);
  }

  function handlePlayTypeChange(pt: QBPlayType) {
    // Pass and RPO share the same downstream fields, so toggling between them
    // preserves the bottom section. Only crossing the run boundary resets it:
    // into a run everything clears, back into a dropback it starts on the
    // fresh play's 1st Option / Clean Pocket / On Platform again.
    const crossesRun = pt === "run" || playType === "run";
    const dropback = pt !== "run";
    setPlayType(pt);
    if (crossesRun) {
      setTiming(dropback ? QB_PLAY_DEFAULTS.timing : null);
      if (dropback) {
        fillThrowDefaults();
        if (premarkedThrow) applyThrowMarks(premarkedThrow);
      } else {
        setAccuracy(null);
        setCompletion(null);
        setTargetPos(null);
        setDepthZone(null);
        setCoverage(null);
      }
      setIntType(null);
      setRouteType(null);
      variant.reset(null);
      setPlatform(dropback ? QB_PLAY_DEFAULTS.platform : null);
      setPlatformSide(null);
      setPressure(dropback ? QB_PLAY_DEFAULTS.pressure : null);
      setPressureHandling(null);
    }
  }

  function handleTimingChange(t: QBTiming) {
    // Coming out of a sack / scramble / throw-away (which cleared the platform
    // and the throw) into a throw: the platform starts On Platform and the
    // throw on its defaults again. Between two throw timings the picks stay.
    const fromNoThrow = timing === null || noThrowTimings.includes(timing);
    setTiming(t);
    if (!noThrowTimings.includes(t) && fromNoThrow && platform === null) {
      setPlatform(QB_PLAY_DEFAULTS.platform);
      setPlatformSide(null);
    }
    if (!noThrowTimings.includes(t) && fromNoThrow) {
      fillThrowDefaults();
      if (premarkedThrow) applyThrowMarks(premarkedThrow);
    }
    if (noThrowTimings.includes(t)) {
      setAccuracy(null);
      setCompletion(null);
      setIntType(null);
      setTargetPos(null);
      setDepthZone(null);
      setRouteType(null);
      variant.reset(null);
      setCoverage(null);
      // Platform only applies to throws, so clear when we move into a non-throw timing.
      setPlatform(null);
      setPlatformSide(null);
    }
    // Pressure is required for all timings — carry the previously-chosen value forward.
  }

  function handlePressureChange(p: QBPressure) {
    setPressure((prev) => (prev === p ? null : p));
    // Switching to (or unselecting) Clean Pocket implies no handling action; clear it
    // so the DB CHECK constraint stays satisfied and the sub-section hides cleanly.
    if (p === "clean" || pressure === p) setPressureHandling(null);
  }

  function handlePlatformChange(p: QBPlatform) {
    setPlatform((prev) => (prev === p ? null : p));
    // Any move away from "on_the_run" — or unselecting it — clears the side sub-pick.
    if (p !== "on_the_run" || platform === p) setPlatformSide(null);
  }

  async function logPlay() {
    if (!selectedGameId || !canLog) return;
    setPlayError(null);
    setSavingPlay(true);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setPlayError("Not logged in."); setSavingPlay(false); return; }

    const isPass = needPassFields;
    const isThrow = needThrowFields;

    const { data, error } = await supabase.from("qb_plays").insert({
      user_id: user.id,
      game_id: selectedGameId,
      snap_position: snapPos,
      play_type: playType,
      timing:     isPass  ? timing    : null,
      accuracy:   isThrow ? accuracy   : null,
      completion: isThrow ? completion : null,
      int_type:   isThrow ? intType    : null,
      int_receiver_fault: tippedInt ? intReceiverFault : null,
      target_pos: isThrow ? targetPos  : null,
      depth_zone: isThrow ? depthZone  : null,
      route_type: isThrow ? routeType : null,
      route_variant: isThrow ? variant.value : null,
      coverage:   isThrow ? coverage  : null,
      platform:           isThrow ? platform : null,
      platform_side:      isThrow && platform === "on_the_run" ? platformSide : null,
      pressure:           isPass  ? pressure : null,
      pressure_handling:  isPass && pressure && pressure !== "clean" ? pressureHandling : null,
      touch:              isThrow ? touch : null,
      ...throwLinePayload(isThrow ? line : null, depthZone, completion),
      ...tags.payload(tagFacts),
      play_notes: playNotes || null,
    }).select().single();

    if (error) { setPlayError(error.message); }
    else if (data) {
      setPlays((prev) => [...prev, data as QBPlay]);
      resetForm(pbp.queueFor(gamePlays.length + 1));
      cs.markDataDirty();
    }
    setSavingPlay(false);
  }

  async function saveEditedPlay() {
    if (!editingPlayId || !canLog) return;
    setPlayError(null);
    setSavingPlay(true);
    const isPass = needPassFields;
    const isThrow = needThrowFields;
    // The saved line stays with an edited throw while its depth row does; a row moved in the edit drops the yards.
    const before = plays.find((p) => p.id === editingPlayId);
    const editedRowKept = before?.depth_zone != null && depthZone != null && before.depth_zone.split("_")[0] === depthZone.split("_")[0];
    const { data, error } = await supabase.from("qb_plays").update({
      snap_position: snapPos,
      play_type: playType,
      timing:     isPass  ? timing     : null,
      accuracy:   isThrow ? accuracy   : null,
      completion: isThrow ? completion : null,
      int_type:   isThrow ? intType    : null,
      int_receiver_fault: tippedInt ? intReceiverFault : null,
      target_pos: isThrow ? targetPos  : null,
      depth_zone: isThrow ? depthZone  : null,
      route_type: isThrow ? routeType  : null,
      route_variant: isThrow ? variant.value : null,
      coverage:   isThrow ? coverage   : null,
      platform:           isThrow ? platform : null,
      platform_side:      isThrow && platform === "on_the_run" ? platformSide : null,
      pressure:           isPass  ? pressure : null,
      pressure_handling:  isPass && pressure && pressure !== "clean" ? pressureHandling : null,
      touch:              isThrow ? touch : null,
      ...(isThrow && line && editedRowKept
        ? { air_yards: line.airYards, yards_after_catch: completion === "caught" ? line.yardsAfterCatch : null }
        : { air_yards: null, yards_after_catch: null }),
      // No tag columns at all when the play predates the tags.
      ...tags.payload(tagFacts),
      play_notes: playNotes || null,
    }).eq("id", editingPlayId).select().single();
    if (error) { setPlayError(error.message); }
    else if (data) {
      setPlays((prev) => prev.map((p) => p.id === editingPlayId ? data as QBPlay : p));
      resetForm();
      cs.markDataDirty();
    }
    setSavingPlay(false);
  }

  async function deletePlay(id: string) {
    if (editingPlayId === id) resetForm();
    const { error } = await supabase.from("qb_plays").delete().eq("id", id);
    if (error) {
      log.error("qb_plays delete failed", { err: error.message });
      setPlayError("Couldn't delete that play — please try again.");
      return;
    }
    setPlays((prev) => prev.filter((p) => p.id !== id));
    cs.markDataDirty();
  }

  // Skip: the queued play isn't on the tape. Back: the form is a play ahead of it.
  function stepQueue(by: 1 | -1) {
    const next = pbp.skip + by;
    pbp.setSkip(next);
    if (editingPlayId === null) resetForm(pbp.queueFor(gamePlays.length, next));
  }

  return (
    <ChartingBoard
      prospect={prospect}
      config={QB_CONFIG}
      overviewData={overviewData}
      gamePlayCounts={gamePlayCounts} gameCharted={gameCharted}
      tab={tab} games={games} selectedGameId={selectedGameId} loading={loading}
      showAddGame={showAddGame} newGame={newGame} savingGame={savingGame} gameError={gameError}
      editBio={editBio} bio={bio} savingBio={savingBio}
      onBack={onBack}
      onTabChange={onTabChange} onSelectGame={onSelectGame} onToggleAddGame={onToggleAddGame}
      onNewGameChange={onNewGameChange} onAddGame={onAddGame} onDeleteGame={onDeleteGame} onRechartGame={async (id) => { if (await cs.onRechartGame(id)) pbp.resetSkip(id); }} onUpdateGame={onUpdateGame}
      onToggleEditBio={onToggleEditBio} onBioChange={onBioChange} onSaveBio={onSaveBio}
      sampleSwitch={sampleSwitch} onSetCountInSample={cs.onSetCountInSample} sampleError={cs.sampleError}
      renderGameBadge={(g) => {
        const zs = gameStats[g.id];
        const hasStats = !!zs && (["short", "mid", "deep"] as const).some((k) => zs[k].count > 0);
        const aae = signed(perGameAae[g.id] ?? null);
        return (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {hasStats && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 whitespace-nowrap text-[12px]">
                {(["short", "mid", "deep"] as const).map((zone) => {
                  const s = zs![zone];
                  return (
                    <div key={zone} className="flex flex-col items-center">
                      <span className="capitalize text-ink-3">
                        {zone} <span className="font-semibold text-ink-2">
                          {s.count > 0 ? `${Math.round((s.onTarget / s.count) * 100)}%` : "—"}
                        </span>
                      </span>
                      <span className="tabular-nums text-ink-3">{s.count > 0 ? `${s.onTarget}/${s.count}` : "—"}</span>
                    </div>
                  );
                })}
              </div>
            )}
            <div className={`flex-shrink-0 whitespace-nowrap text-[12px] font-semibold ${aae.tone === "good" ? "text-good" : aae.tone === "bad" ? "text-bad" : "text-ink-3"}`}>
              AAE {aae.text}
            </div>
            <div className="flex-shrink-0 text-[12px] tabular-nums text-ink-2">{gamePlayCounts[g.id] ?? 0}pl</div>
          </div>
        );
      }}
      headerChips={<QBTraitsChip grades={traits.grades} onOpen={() => onTabChange("chart")} />}
      chartTop={<QBTraitGradesPanel name={prospect.name} state={traits} />}
      renderHeaderStats={() => (
        <>
          <div>{headerStats.totalPlays} plays · {sampleGameCount} games</div>
          {headerStats.onTargetPct !== null && (
            <div className={onTargetColor(headerStats.onTargetPct)}>
              {headerStats.onTargetPct}% on target
            </div>
          )}
        </>
      )}
      renderBreakdown={() => (
        <QBOverviewPanel
          plays={samplePlays}
          leaguePlays={leaguePlays}
          games={games}
          loading={loading}
        />
      )}
      renderPlayLogger={(sg) => (
        !sg ? (
          <BoardEmpty>Select or add a game to start logging plays.</BoardEmpty>
        ) : (
          <LoggerCard game={sg} meta={`${gamePlays.length} plays`}>
            <QbPlayByPlayBar pbp={pbp} queue={queue} editing={editingPlayId !== null} onStep={stepQueue} />

            {/* The user's charting order (2026-10-23): situation, alignment (snap), play type,
                the read and the pocket, where the ball went, then what happened. */}
            <PlayTagControls tags={tags} facts={tagFacts} part="situation" accent="blue" />

            {/* 1. Snap Position, 2. Play Type */}
            <ChoicePair>
              <ChoiceRow label="Snap Position" wrap={false}>
                {SNAP_POSITIONS.map(({ key, label }) => (
                  <Choice key={key} on={snapPos === key} onClick={() => setSnapPos(key)}>{label}</Choice>
                ))}
              </ChoiceRow>
              <ChoiceRow label="Play Type" wrap={false}>
                {PLAY_TYPES.map(({ key, label }) => (
                  <Choice key={key} on={playType === key} onClick={() => handlePlayTypeChange(key)}>{label}</Choice>
                ))}
              </ChoiceRow>
            </ChoicePair>
            <PlayTagControls tags={tags} facts={tagFacts} part="play" step="playType" accent="blue" />

            {/* 3. Timing — only for RPO / Pass */}
            {needPassFields && (
              <div className="space-y-2">
                <ChoiceRow label="Timing" needed={timing === null}>
                  {TIMINGS.map(({ key, label }) => (
                    <Choice key={key} on={timing === key}
                      tone={key === "sack" ? "bad" : key === "throw_away" || key === "scramble" ? "mid" : "good"}
                      onClick={() => handleTimingChange(key)}>
                      {label}
                    </Choice>
                  ))}
                </ChoiceRow>
                <PlayTagControls tags={tags} facts={tagFacts} part="play" step="read" accent="blue" />
              </div>
            )}

            {/* 4. Pressure — required for every pass/rpo timing */}
            {needPressureFields && (
              <LoggerPanel title="Pocket">
                <ChoiceRow label="Pressure" needed={pressure === null}>
                  {PRESSURES.map(({ key, label, tone }) => (
                    <Choice key={key} on={pressure === key} tone={tone} onClick={() => handlePressureChange(key)}>{label}</Choice>
                  ))}
                </ChoiceRow>
                {needPressureHandling && (
                  <ChoiceRow label="Pressure Handling" needed={pressureHandling === null}>
                    {PRESSURE_HANDLINGS.map(({ key, label }) => (
                      <Choice key={key} on={pressureHandling === key}
                        tone={key === "backpedal" ? "bad" : key === "step_up" ? "good" : "mid"}
                        onClick={() => setPressureHandling((h) => h === key ? null : key)}>
                        {label}
                      </Choice>
                    ))}
                  </ChoiceRow>
                )}
                <PlayTagControls tags={tags} facts={tagFacts} part="play" step="pressure" accent="blue" />
              </LoggerPanel>
            )}

            {/* 5-8. Throw details — only when timing is set and not scramble */}
            {needThrowFields && (
              <LoggerPanel title="The throw">
                {/* Target Position */}
                <ChoiceRow label="Target Position" wrap={false}>
                  {(["rb", "wr", "te"] as QBTargetPos[]).map((pos) => (
                    <Choice key={pos} on={targetPos === pos} onClick={() => setTargetPos((p) => p === pos ? null : pos)}>
                      {pos.toUpperCase()}
                    </Choice>
                  ))}
                </ChoiceRow>

                {/* Route Type */}
                <div>
                  <ChoiceRow label="Route Type" needed={routeType === null}>
                    {ROUTE_TYPES.map((rt) => (
                      <Choice key={rt} dense on={routeType === rt} className="capitalize"
                        onClick={() => { const next = routeType === rt ? null : rt; variant.pickRoute(next, routeType, depthRowOf(depthZone)); setRouteType(next); }}>
                        {rt}
                      </Choice>
                    ))}
                  </ChoiceRow>
                  <RouteVariantPicker route={routeType} variant={variant} board="QB" accent="blue" />
                </div>

                {/* Depth / Location 3×3 grid */}
                <div>
                  <div className={`mb-2 ${LABEL} ${depthZone === null ? "!text-gold" : ""}`}>Depth / Location</div>
                  <table className="w-full border-separate border-spacing-1 text-[13px]">
                    <thead>
                      <tr>
                        <th className="w-px" />
                        {["Left", "Center", "Right"].map((l) => (
                          <th key={l} className="pb-0.5 text-center text-[12px] font-semibold text-ink-3">{l}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {DEPTH_ROWS.map(({ label, depths }) => (
                        <tr key={label}>
                          <td className="whitespace-nowrap pr-2 text-right text-[12px] text-ink-3">{label}</td>
                          {depths.map(({ key, loc }) => (
                            <td key={key}>
                              <Choice dense on={depthZone === key} className="w-full"
                                onClick={() => { const next = depthZone === key ? null : key; setDepthZone(next); variant.followDepth(routeType, depthRowOf(next)); }}>
                                {loc}
                              </Choice>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Platform */}
                <div className="space-y-3">
                  <ChoiceRow label="Platform" needed={platform === null}>
                    {PLATFORMS.map(({ key, label }) => (
                      <Choice key={key} on={platform === key} onClick={() => handlePlatformChange(key)}>{label}</Choice>
                    ))}
                  </ChoiceRow>
                  {needPlatformSide && (
                    <ChoiceRow label="Run Direction" wrap={false} needed={platformSide === null}>
                      {PLATFORM_SIDES.map(({ key, label }) => (
                        <Choice key={key} dense on={platformSide === key} onClick={() => setPlatformSide((s) => s === key ? null : key)}>{label}</Choice>
                      ))}
                    </ChoiceRow>
                  )}
                </div>

                {/* Accuracy */}
                <ChoiceRow label="Accuracy" needed={accuracy === null}>
                  {ACCURACIES.map(({ key, label, tone }) => (
                    <Choice key={key} on={accuracy === key} tone={tone} onClick={() => setAccuracy((a) => a === key ? null : key)}>{label}</Choice>
                  ))}
                </ChoiceRow>

                {/* Touch — feathered vs fastball read. Defaults to "correct";
                    flip to "incorrect" when the velocity didn't fit the throw. */}
                <ChoiceRow label="Touch" wrap={false}>
                  {([
                    { key: "correct",   label: "Correct",   tone: "good" },
                    { key: "incorrect", label: "Incorrect", tone: "bad" },
                  ] as { key: QBTouch; label: string; tone: ChoiceTone }[]).map(({ key, label, tone }) => (
                    <Choice key={key} on={touch === key} tone={tone} onClick={() => setTouch(key)}>{label}</Choice>
                  ))}
                </ChoiceRow>

                <PlayTagControls tags={tags} facts={tagFacts} part="play" step="throw" accent="blue" />

                {/* Completion */}
                <div className="space-y-3">
                  <ChoiceRow label="Result">
                    {([
                      { key: "caught",       label: "Caught",       tone: "good" },
                      { key: "incomplete",   label: "Incomplete",   tone: "bad" },
                      { key: "interception", label: "Interception", tone: "bad" },
                    ] as { key: QBCompletion; label: string; tone: ChoiceTone }[]).map(({ key, label, tone }) => (
                      <Choice key={key} on={completion === key} tone={tone}
                        onClick={() => {
                          setCompletion((c) => c === key ? null : key);
                          if (key !== "interception") setIntType(null);
                        }}>
                        {label}
                      </Choice>
                    ))}
                  </ChoiceRow>
                  {/* INT sub-type */}
                  {completion === "interception" && (
                    <div className="space-y-3 border-l-2 border-line-strong pl-3">
                      <ChoiceRow label="INT Type">
                        {INT_TYPES.map(({ key, label }) => (
                          <Choice key={key} dense on={intType === key} tone="bad"
                            onClick={() => { setIntType((t) => t === key ? null : key); setIntReceiverFault(false); }}>
                            {label}
                          </Choice>
                        ))}
                      </ChoiceRow>
                      {/* Tipped pick: was it the receiver's fault? A record only */}
                      {intType === "tipped" && (
                        <ChoiceRow label={`${(targetPos ?? "wr").toUpperCase()} Fault`} hint="for the record; doesn't change any grade" wrap={false}>
                          {([
                            { value: true,  label: "Yes", tone: "good" },
                            { value: false, label: "No",  tone: "bad" },
                          ] as { value: boolean; label: string; tone: ChoiceTone }[]).map(({ value, label, tone }) => (
                            <Choice key={label} dense on={intReceiverFault === value} tone={tone} onClick={() => setIntReceiverFault(value)}>
                              {label}
                            </Choice>
                          ))}
                        </ChoiceRow>
                      )}
                    </div>
                  )}
                </div>

                {/* Coverage */}
                <ChoiceRow label="Coverage" wrap={false} needed={coverage === null}>
                  {(["man", "zone"] as const).map((cvg) => (
                    <Choice key={cvg} on={coverage === cvg} className="capitalize" onClick={() => setCoverage((c) => c === cvg ? null : cvg)}>
                      {cvg}
                    </Choice>
                  ))}
                </ChoiceRow>
              </LoggerPanel>
            )}

            <PlayTagControls tags={tags} facts={tagFacts} part="play" accent="blue" />

            <LogRow editing={editingPlayId !== null} onCancelEdit={() => resetForm()} note={playNotes} onNote={setPlayNotes}
              saving={savingPlay} onLog={logPlay} onSaveEdit={saveEditedPlay} error={playError}
              disabled={!canLog} />

            {/* Logged plays for this game */}
            {gamePlays.length > 0 && (
              <PlayList key={sg.id} plays={gamePlays} kinds={QB_PLAY_KINDS} kindOf={qbPlayKind}>
                {(pl, n) => (
                  <div key={pl.id} className={playRowClass(editingPlayId === pl.id)}>
                    <span className="w-5 flex-shrink-0 tabular-nums text-ink-3">{n}</span>
                    <span className="font-semibold text-ink-3">{SNAP_SHORT[pl.snap_position]}</span>
                    <span className="font-bold text-ink">{PLAY_SHORT[pl.play_type]}</span>
                    {pl.timing && (
                      <span className={pl.timing === "sack" ? "text-bad" : pl.timing === "scramble" ? "text-gold" : undefined}>
                        {TIMING_SHORT[pl.timing]}
                      </span>
                    )}
                    {pl.pressure && (
                      <span className={pl.pressure === "clean" ? "text-ink-3" : "text-gold"}
                        title={PRESSURES.find((p) => p.key === pl.pressure)?.label}>
                        {PRESSURE_SHORT[pl.pressure]}
                      </span>
                    )}
                    {pl.platform && (
                      <span className={pl.platform === "on_platform" ? "text-ink-3" : "text-ink"}
                        title={PLATFORMS.find((p) => p.key === pl.platform)?.label}>
                        {PLATFORM_SHORT[pl.platform]}
                      </span>
                    )}
                    {pl.accuracy && (
                      <span className={
                        pl.accuracy === "on_target" ? "text-good"
                        : pl.accuracy === "tipped_ball" ? "text-gold"
                        : "text-bad"
                      }>
                        {ACC_SHORT[pl.accuracy]}
                      </span>
                    )}
                    {pl.target_pos && <span className="font-semibold uppercase text-ink">{pl.target_pos}</span>}
                    {pl.completion === "caught"       && <span className="font-bold text-good">C</span>}
                    {pl.completion === "incomplete"   && <span className="font-bold">INC</span>}
                    {pl.completion === "interception" && (
                      <span className="font-bold text-bad">
                        INT{intTypeShort(pl.int_type) ? ` (${intTypeShort(pl.int_type)})` : ""}
                      </span>
                    )}
                    {pl.int_receiver_fault && (
                      <span className="text-good">{(pl.target_pos ?? "wr").toUpperCase()} fault</span>
                    )}
                    {pl.depth_zone && <span>{DEPTH_SHORT[pl.depth_zone]}</span>}
                    {pl.air_yards != null && (
                      <span className="text-ink-3">{pl.air_yards} air{pl.yards_after_catch != null ? ` · ${pl.yards_after_catch} after` : ""}</span>
                    )}
                    {pl.route_type && <span className="capitalize text-ink">{pl.route_type}</span>}
                    <RouteVariantMark route={pl.route_type} variant={pl.route_variant} />
                    {pl.coverage && <span className="capitalize text-ink-3">{pl.coverage}</span>}
                    <PlayTagBadges play={pl} position="QB" />
                    {pl.play_notes && <span className="truncate text-ink-3">{pl.play_notes}</span>}
                    <PlayRowActions n={n} editing={editingPlayId === pl.id}
                      onEdit={() => editingPlayId === pl.id ? resetForm() : startEditPlay(pl)} onDelete={() => deletePlay(pl.id)} />
                  </div>
                )}
              </PlayList>
            )}
          </LoggerCard>
        )
      )}
      renderGamesTable={() => (
        loading ? (
          <BoardEmpty>Loading…</BoardEmpty>
        ) : games.length === 0 ? (
          <BoardEmpty>No games charted yet.</BoardEmpty>
        ) : (
          <div className="space-y-4">
            <SectionCard id="qb-games" title="Games" count={games.length} note={<PffLogBar log={pff} gameCount={games.length} />}>
              <div className={TABLE_BOX}>
                <table className={TABLE}>
                  <thead>
                    <tr className={HEAD_ROW}>
                      <th className={TH}>Season</th>
                      <th className={TH}>Opponent</th>
                      <th className={TH}>Type</th>
                      <th className={`${TH} text-right`}>Plays</th>
                      <th className={`${TH} text-right`}>Throws</th>
                      <th className={`${TH} text-right`}>On-Target%</th>
                      <PffLogHeaders pos="QB" />
                    </tr>
                  </thead>
                  <tbody>
                    {games.map((g) => {
                      const gp       = plays.filter((p) => p.game_id === g.id);
                      // Match the aggregate `thrownPlays` filter — sacks and throw-aways
                      // have null accuracy and would otherwise drag on-target% down.
                      const thrown   = gp.filter((p) => p.play_type !== "run" && p.timing !== "scramble" && p.timing !== "sack" && p.timing !== "throw_away");
                      const graded   = thrown.filter((p) => p.accuracy !== "tipped_ball");
                      const onTgt    = graded.filter((p) => p.accuracy === "on_target").length;
                      const otPct    = pct(onTgt, graded.length);
                      return (
                        <tr key={g.id} className={ROW}>
                          <td className={`${TD} tabular-nums`}>{g.season_year}</td>
                          <td className={`${TD} font-semibold text-ink`}>{g.opponent}<SetAsideMark game={g} /></td>
                          <td className={`${TD} capitalize text-ink-3`}>{g.game_type}</td>
                          <td className={`${TD} text-right tabular-nums`}>{gp.length}</td>
                          <td className={`${TD} text-right tabular-nums`}>{thrown.length}</td>
                          <td className={`${TD} text-right font-semibold tabular-nums ${onTargetColor(otPct)}`}>
                            {fmtPct(otPct)}
                          </td>
                          <PffLogCells pos="QB" row={pff.rowFor(g)} whyEmpty={pff.whyEmpty(g)} />
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-line-strong font-semibold text-ink">
                      <td colSpan={3} className={TD}><SampleTotalLabel games={games} /></td>
                      <td className={`${TD} text-right tabular-nums`}>{headerStats.totalPlays}</td>
                      <td className={`${TD} text-right tabular-nums`}>{headerStats.thrown}</td>
                      <td className={`${TD} text-right tabular-nums ${onTargetColor(headerStats.onTargetPct)}`}>
                        {fmtPct(headerStats.onTargetPct)}
                      </td>
                      <PffLogFooter pos="QB" totals={pff.totals} />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </SectionCard>
            <GameContextPanel position={"QB"} games={games} log={gameContext} />
          </div>
        )
      )}
      renderCharts={() => (
        <QBPlayerCharts prospect={prospect} allProspects={allProspects} allGames={allGames} leaguePlays={leaguePlays} />
      )}
    />
  );
}
