"use client";
import { Fragment, useState, useEffect, useMemo, useRef } from "react";
import { supabase } from "../../../lib/supabaseclient";
import { fetchAllRows } from "../../../lib/scouting/fetchPlays";
import { logger } from "../../../lib/logger";

const log = logger("scouting/te/TEChartingBoard");
import PlayerNotesList from "../PlayerNotesList";
import type {
  Prospect,
  ProspectWithStats,
  ScoutingGame,
  TEPlay,
  TELocation,
  TEPositioning,
  TEPlayType,
  TEBlockType,
  TECoverage,
  RouteType,
} from "../../../lib/types";
import { ROUTE_LABELS, ROUTE_TYPES } from "../shared/chartingConstants";
import { pct, fmtPct } from "../shared/chartingTypes";
import ChartingBoard, { type ChartingBoardConfig } from "../shared/ChartingBoard";
import { SampleTotalLabel, SetAsideMark } from "../shared/SampleSwitch";
import type { OverviewData } from "../overview/ProspectOverview";
import { usePffGameLog } from "../pff/usePffGameLog";
import { useGameContextLog } from "../context/useGameContextLog";
import GameContextPanel from "../context/GameContextPanel";
import { PffLogBar, PffLogCells, PffLogFooter, PffLogHeaders } from "../pff/PffGameLogColumns";
import {
  BoardEmpty, Choice, ChoicePair, ChoiceRow, LogRow, LoggerCard, LoggerNote, LoggerPanel, PlayRowActions,
  StatTiles, SubRowName, playRowClass, signed,
} from "../shared/boardParts";
import { PlayList, type PlayKind } from "../shared/PlayList";
import { HEAD_ROW, ROW, SectionCard, TABLE, TABLE_BOX, TD, TH } from "../shared/look";
import { useChartingState } from "../shared/hooks/useChartingState";
import { chartedSpans } from "../../../lib/scouting/gameCharted";
import { usePlayTags } from "../shared/hooks/usePlayTags";
import PlayTagControls, { PlayTagBadges } from "../shared/PlayTagControls";
import RouteVariantPicker, { RouteVariantMark } from "../shared/RouteVariantPicker";
import { useRouteVariant } from "../shared/hooks/useRouteVariant";
import { isCountOnlyRoute, NOT_OPEN_SUB_ROUTES, splitByRouteVariant } from "../../../lib/scouting/routeVariants";
import { usualTEAlignment } from "../../../lib/scouting/usualAlignment";
import type { PlayFacts } from "../../../lib/scouting/playTags";
import TEPlayerCharts from "./TEPlayerCharts";
import {
  isTEBlock, teBlockDefaults, tePlayTypeForPositioning, teRetiredTargetFlags, TE_ROUTE_DEFAULTS,
} from "../../../lib/scouting/teChartingDefaults";
import {
  buildTERouteBaselines, computeTERouteAboveExpectedForPlays,
  buildTEBlockBaselines, computeTEBlockAboveExpectedForPlays, isTESampleRoute,
} from "../../../lib/scouting/aboveExpected";
import { inSample, sampleSwitchFor, setAsideGameIds } from "../../../lib/scouting/sampleGames";

const LOCATIONS: { key: TELocation; label: string }[] = [
  { key: "left",      label: "Left" },
  { key: "right",     label: "Right" },
  { key: "backfield", label: "Backfield" },
];

const POSITIONINGS: { key: TEPositioning; label: string }[] = [
  { key: "wide",         label: "Wide" },
  { key: "slot",         label: "Slot" },
  { key: "inline",       label: "Inline" },
  { key: "full_back",    label: "Full Back" },
  { key: "running_back", label: "Running Back" },
  { key: "wing_back",    label: "Wing Back" },
];

type TargetOutcome = "caught" | "dropped" | "incomplete" | null;

// The play list's filter (the user, 2026-12-22): the kind of play as a whole.
const TE_PLAY_KINDS: PlayKind<TEPlayType>[] = [
  { key: "route_run",  label: "Routes" },
  { key: "run_block",  label: "Run block" },
  { key: "pass_block", label: "Pass block" },
  { key: "decoy",      label: "Decoy" },
];
const tePlayKind = (p: TEPlay): TEPlayType => p.play_type;

const TE_CONFIG: ChartingBoardConfig = {
  positionLabel: "TE",
  accentColor: "green",
  rolePos: "TE",
};

// The Breakdown's lines, unchanged from the board's first look (follow-up F5 kept them): a block 75%+ green, 55%+
// gold, under red; open 50%+ green, else gold; a catch 65%+ green, 50%+ gold, under red.
const blockTone = (v: number | null) => v === null ? "text-ink-3" : v >= 75 ? "text-good" : v >= 55 ? "text-gold" : "text-bad";
const openTone = (v: number | null) => v === null ? "text-ink-3" : v >= 50 ? "text-good" : "text-gold";
const catchTone = (v: number | null) => v === null ? "text-ink-3" : v >= 65 ? "text-good" : v >= 50 ? "text-gold" : "text-bad";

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
  leaguePlays: TEPlay[];
}

export default function TEChartingBoard({ prospect, initialGameId, onBack, onDataChanged, overviewData, allProspects, allGames, leaguePlays }: Props) {
  const [plays, setPlays] = useState<TEPlay[]>([]);

  // Play logger form state. Location and positioning: where he lines up most (`usual`, below)
  // once his plays load; Left Inline until then, or with none charted.
  const [location, setLocation]               = useState<TELocation>("left");
  const [positioning, setPositioning]         = useState<TEPositioning>("inline");
  const [playType, setPlayType]               = useState<TEPlayType>("route_run");
  const [blockType, setBlockType]             = useState<TEBlockType | null>(null);
  const [blockSuccess, setBlockSuccess]       = useState<boolean | null>(null);
  const [coverage, setCoverage]               = useState<TECoverage | null>(TE_ROUTE_DEFAULTS.coverage);
  const [routeType, setRouteType]             = useState<RouteType | null>(null);
  // Sub-route (migration 073; the grading reads only the switched-on ones, tagCorrection.ts ENABLED_SUB_ROUTES): a picked route starts on its default.
  const variant = useRouteVariant(null);
  const [wasOpen, setWasOpen]                 = useState<boolean | null>(null);
  const [targeted, setTargeted]               = useState<boolean | null>(TE_ROUTE_DEFAULTS.targeted);
  const [targetOutcome, setTargetOutcome]     = useState<TargetOutcome>(null);
  const [playNotes, setPlayNotes]             = useState("");
  const [savingPlay, setSavingPlay]           = useState(false);
  const [playError, setPlayError]             = useState<string | null>(null);
  const [editingPlayId, setEditingPlayId]     = useState<string | null>(null);
  // Where he lines up most (lib/scouting/usualAlignment.ts), counted once from his plays when
  // the board opens and kept for every play while it stays open (the user, 10/23); null = none
  // charted, undefined = not loaded yet.
  const usual = useRef<ReturnType<typeof usualTEAlignment> | undefined>(undefined);

  const cs = useChartingState(prospect, {
    onDataChanged,
    initialGameId,
    onDeleteGamePlays: (id) => setPlays((p) => p.filter((pl) => pl.game_id !== id)),
  });
  const { tab, games, selectedGameId, loading, showAddGame, newGame, savingGame, gameError,
          editBio, bio, savingBio, onTabChange, onSelectGame, onToggleAddGame, onNewGameChange,
          onAddGame, onDeleteGame, onUpdateGame, onToggleEditBio, onBioChange, onSaveBio } = cs;
  // PFF's numbers for each charted game (Games tab).
  const pff = usePffGameLog(prospect.id, games, cs.markDataDirty);
  // Each charted game's context (opponent defense, weather, cast) and the user's calls (Games tab).
  const gameContext = useGameContextLog(prospect.id, games, cs.setGames, cs.markDataDirty);

  useEffect(() => {
    if (games.length === 0) return;
    const ids = games.map((g) => g.id);
    fetchAllRows<TEPlay>((from, to) =>
      supabase.from("te_plays").select("*").in("game_id", ids).order("created_at").range(from, to)
    )
      .then((rows) => {
        setPlays(rows);
        if (usual.current !== undefined) return;
        usual.current = usualTEAlignment(rows);
        if (usual.current) { setLocation(usual.current.location); setPositioning(usual.current.positioning); }
      })
      .catch((err) => log.error("te_plays load failed", { err: String(err) }));
  }, [games]);

  const gamePlays = useMemo(
    () => plays.filter((p) => p.game_id === selectedGameId),
    [plays, selectedGameId],
  );

  // Per-play tags (migration 062): new plays write all of them, an edit of an
  // older play writes none. Who he blocked on block reps (DL pre-selected),
  // release vs press on press routes, chipped on routes, the catch difficulty
  // tags (078) on every target, sideline on a catch, the reason on an incompletion.
  const tags = usePlayTags("TE", selectedGameId, gamePlays);
  const tagFacts: PlayFacts = {
    block: playType === "run_block" || playType === "pass_block",
    route: playType === "route_run",
    press: playType === "route_run" && coverage === "press",
    target: playType === "route_run" && targeted === true,
    incompletion: playType === "route_run" && targeted === true && targetOutcome === "incomplete",
    catch: playType === "route_run" && targeted === true && targetOutcome === "caught",
  };
  const tagsMissing = tags.missing(tagFacts).length > 0;
  const variantMissing = playType === "route_run" && variant.missing(routeType);

  // His sample: every game but an imported one he has set aside (sampleGames.ts).
  // The career numbers read it; the per-game ones read every game.
  const sampleAside = useMemo(() => setAsideGameIds(games), [games]);
  const samplePlays = useMemo(() => inSample(plays, sampleAside), [plays, sampleAside]);
  const sampleGameCount = games.length - sampleAside.size;
  const sampleSwitch = useMemo(() => sampleSwitchFor("TE", games, plays, isTESampleRoute), [games, plays]);

  const stats = useMemo(() => {
    const plays = samplePlays;
    // His route count reads every route run; every rate and breakdown reads the graded ones: a count-only sub-route
    // (Love of the Game, routeVariants.ts COUNT_ONLY_SUB_ROUTES) is left out of them, as if no route was run.
    const allRoutes  = plays.filter((p) => p.play_type === "route_run");
    const routePlays = allRoutes.filter((p) => !isCountOnlyRoute(p));
    const blockPlays = plays.filter((p) => p.play_type === "run_block" || p.play_type === "pass_block");
    const runBlocks  = plays.filter((p) => p.play_type === "run_block");
    const passBlocks = plays.filter((p) => p.play_type === "pass_block");

    const targets       = routePlays.filter((p) => p.targeted === true);
    const catches       = targets.filter((p) => p.caught === true);
    const drops         = targets.filter((p) => p.dropped === true);
    const openRoutes    = routePlays.filter((p) => p.was_open === true);

    const blockSuc    = blockPlays.filter((p) => p.block_success === true).length;
    const runBlockSuc = runBlocks.filter((p) => p.block_success === true).length;
    const passBlockSuc= passBlocks.filter((p) => p.block_success === true).length;

    const routeRow = (rp: TEPlay[]) => {
      const tgt  = rp.filter((p) => p.targeted === true);
      const ctch = tgt.filter((p) => p.caught === true);
      const open = rp.filter((p) => p.was_open === true);
      return { attempts: rp.length, openPct: pct(open.length, rp.length), targetPct: pct(tgt.length, rp.length), catchPct: pct(ctch.length, tgt.length) };
    };
    // Each route with its sub-routes under it (the grading reads only the switched-on ones, tagCorrection.ts ENABLED_SUB_ROUTES), and the
    // routes charted before sub-routes as "Not split" once any are split.
    const routeBreakdown = ROUTE_TYPES.map((rt) => {
      const rp = routePlays.filter((p) => p.route_type === rt);
      const { splits, unsplit } = splitByRouteVariant(rt, rp);
      const subs = splits.map((sp) => ({ key: sp.spec.key as string, label: sp.spec.label, yards: sp.spec.yards, ...routeRow(sp.plays) }));
      if (splits.length > 0 && unsplit.length > 0) subs.push({ key: "unsplit", label: "Not split", yards: undefined, ...routeRow(unsplit) });
      return { route: rt, ...routeRow(rp), subs };
    }).filter((r) => r.attempts > 0);

    const coverageBreakdown = (["man", "zone", "press", "double"] as TECoverage[]).map((cov) => {
      // Press is a subtype of Man — fold press routes into Man's bucket for the
      // % calc. Press still appears separately. Total routes are unchanged.
      const cp = cov === "man"
        ? routePlays.filter((p) => p.coverage === "man" || p.coverage === "press")
        : cov === "double"
          // The tag (on top of man / zone / press), or the old Double coverage.
          ? routePlays.filter((p) => p.double_coverage === true || p.coverage === "double")
          : routePlays.filter((p) => p.coverage === cov);
      const tgt  = cp.filter((p) => p.targeted === true);
      const ctch = tgt.filter((p) => p.caught === true);
      const open = cp.filter((p) => p.was_open === true);
      return { coverage: cov, attempts: cp.length, openPct: pct(open.length, cp.length), targetPct: pct(tgt.length, cp.length), catchPct: pct(ctch.length, tgt.length) };
    }).filter((c) => c.attempts > 0);

    const posBreakdown = POSITIONINGS.map(({ key, label }) => {
      const pp   = routePlays.filter((p) => p.positioning === key);
      const tgt  = pp.filter((p) => p.targeted === true);
      const ctch = tgt.filter((p) => p.caught === true);
      return { positioning: label, attempts: pp.length, targetPct: pct(tgt.length, pp.length), catchPct: pct(ctch.length, tgt.length) };
    }).filter((p) => p.attempts > 0);

    return {
      totalPlays: plays.length,
      routeAttempts: allRoutes.length,
      blockAttempts: blockPlays.length,
      targets: targets.length,
      catches: catches.length,
      drops: drops.length,
      openRoutes: openRoutes.length,
      openPct:   pct(openRoutes.length, routePlays.length),
      targetPct: pct(targets.length, routePlays.length),
      catchPct:  pct(catches.length, targets.length),
      blockSuc,
      blockSucPct:      pct(blockSuc, blockPlays.length),
      runBlockAttempts: runBlocks.length,
      runBlockSucPct:   pct(runBlockSuc, runBlocks.length),
      passBlockAttempts:passBlocks.length,
      passBlockSucPct:  pct(passBlockSuc, passBlocks.length),
      runMovementAttempts: runBlocks.filter((p) => p.block_type === "movement").length,
      runMovementSucPct:   pct(runBlocks.filter((p) => p.block_type === "movement" && p.block_success).length, runBlocks.filter((p) => p.block_type === "movement").length),
      runInlineAttempts:   runBlocks.filter((p) => p.block_type === "inline").length,
      runInlineSucPct:     pct(runBlocks.filter((p) => p.block_type === "inline" && p.block_success).length, runBlocks.filter((p) => p.block_type === "inline").length),
      passMovementAttempts:passBlocks.filter((p) => p.block_type === "movement").length,
      passMovementSucPct:  pct(passBlocks.filter((p) => p.block_type === "movement" && p.block_success).length, passBlocks.filter((p) => p.block_type === "movement").length),
      passInlineAttempts:  passBlocks.filter((p) => p.block_type === "inline").length,
      passInlineSucPct:    pct(passBlocks.filter((p) => p.block_type === "inline" && p.block_success).length, passBlocks.filter((p) => p.block_type === "inline").length),
      routeBreakdown,
      coverageBreakdown,
      posBreakdown,
    };
  }, [samplePlays]);

  // When each game was charted: the day its plays were saved (the date on each game's row).
  const gameCharted = useMemo(() => chartedSpans(plays), [plays]);
  const gamePlayCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of plays) map[p.game_id] = (map[p.game_id] ?? 0) + 1;
    return map;
  }, [plays]);

  // Per-game coverage success (man/press/zone, on route_run plays) + block
  // success (inline/movement, on run_block/pass_block plays).
  const gameStats = useMemo(() => {
    const emptyCov = () => ({
      man: { count: 0, open: 0 }, zone: { count: 0, open: 0 },
      press: { count: 0, open: 0 }, double: { count: 0, open: 0 },
    });
    const emptyBlk = () => ({ inline: { count: 0, success: 0 }, movement: { count: 0, success: 0 } });
    const cov: Record<string, ReturnType<typeof emptyCov>> = {};
    const blk: Record<string, ReturnType<typeof emptyBlk>> = {};
    for (const p of plays) {
      if (p.play_type === "route_run" && p.coverage && !isCountOnlyRoute(p)) {
        if (!cov[p.game_id]) cov[p.game_id] = emptyCov();
        const c = cov[p.game_id][p.coverage];
        c.count++;
        if (p.was_open) c.open++;
      }
      if ((p.play_type === "run_block" || p.play_type === "pass_block") && p.block_type) {
        if (!blk[p.game_id]) blk[p.game_id] = emptyBlk();
        const b = blk[p.game_id][p.block_type];
        b.count++;
        if (p.block_success) b.success++;
      }
    }
    return { cov, blk };
  }, [plays]);

  // Per-game TE-SAER (route) / TE-SAEB (block) — a quick "this game looked
  // good/bad" read. Deliberately ungated (no MIN_SAMPLE floor): single-game
  // samples are always small, that's expected here. Baselines are built once
  // from leaguePlays (already fetched for the career badges) and reused for
  // every game.
  const teRouteBaselines = useMemo(() => buildTERouteBaselines(leaguePlays), [leaguePlays]);
  const teBlockBaselines = useMemo(() => buildTEBlockBaselines(leaguePlays), [leaguePlays]);
  const perGameSaer = useMemo(() => {
    const map: Record<string, number | null> = {};
    for (const g of games) {
      const gp = plays.filter((p) => p.game_id === g.id);
      map[g.id] = computeTERouteAboveExpectedForPlays(gp, teRouteBaselines);
    }
    return map;
  }, [plays, games, teRouteBaselines]);
  const perGameSaeb = useMemo(() => {
    const map: Record<string, number | null> = {};
    for (const g of games) {
      const gp = plays.filter((p) => p.game_id === g.id);
      map[g.id] = computeTEBlockAboveExpectedForPlays(gp, teBlockBaselines);
    }
    return map;
  }, [plays, games, teBlockBaselines]);

  const playReady = useMemo(() => {
    if (!selectedGameId) return false;
    if (playType === "decoy") return true;
    if (playType === "run_block" || playType === "pass_block") return blockType !== null && blockSuccess !== null;
    if (!coverage || !routeType || wasOpen === null || targeted === null) return false;
    if (targeted && targetOutcome === null) return false;
    return true;
  }, [selectedGameId, playType, blockType, blockSuccess, coverage, routeType, wasOpen, targeted, targetOutcome]);
  const canLog = playReady && !tagsMissing && !variantMissing;

  // The next play starts blank (the user, 10/23): where he lines up most (Left / Inline with
  // none charted), Route Run with the route defaults (lib/scouting/teChartingDefaults.ts).
  // Sticky tags keep their value.
  function resetPlayForm() {
    setEditingPlayId(null);
    tags.reset();
    setLocation(usual.current?.location ?? "left"); setPositioning(usual.current?.positioning ?? "inline");
    setPlayType("route_run");
    setBlockType(null); setBlockSuccess(null);
    setCoverage(TE_ROUTE_DEFAULTS.coverage); setRouteType(null); variant.reset(null); setWasOpen(null);
    setTargeted(TE_ROUTE_DEFAULTS.targeted);
    setTargetOutcome(null); setPlayNotes("");
  }

  // Picking a play type fills its defaults for where he lined up; picking the one already on
  // changes nothing (it used to clear the block picks).
  function selectPlayType(next: TEPlayType, pos: TEPositioning = positioning) {
    if (next === playType && pos === positioning) return;
    setPlayType(next);
    if (isTEBlock(next)) {
      const d = teBlockDefaults(pos);
      setBlockType(d.blockType); setBlockSuccess(d.blockSuccess);
      tags.set("blocked_defender", d.blockedDefender);
    } else {
      setBlockType(null); setBlockSuccess(null);
    }
    if (next === "route_run") {
      setCoverage(TE_ROUTE_DEFAULTS.coverage); setTargeted(TE_ROUTE_DEFAULTS.targeted);
      setTargetOutcome(null);
    }
    if (next === "decoy") {
      setCoverage(null); setRouteType(null); variant.reset(null); setWasOpen(null); setTargeted(null);
      setTargetOutcome(null);
    }
  }

  // Moving him re-reads the defaults: Inline / Wing Back start as a Run Block, and a block rep
  // takes the new alignment's block type and defender (an outcome already picked stays).
  function selectPositioning(next: TEPositioning) {
    if (next === positioning) return;
    setPositioning(next);
    const nextType = tePlayTypeForPositioning(next, playType);
    if (nextType !== playType) { selectPlayType(nextType, next); return; }
    if (isTEBlock(playType)) {
      const d = teBlockDefaults(next);
      setBlockType(d.blockType);
      if (blockSuccess === null) setBlockSuccess(d.blockSuccess);
      tags.set("blocked_defender", d.blockedDefender);
    }
  }

  function startEditPlay(pl: TEPlay) {
    setEditingPlayId(pl.id);
    tags.startEdit(pl);
    setLocation(pl.location);
    setPositioning(pl.positioning);
    setPlayType(pl.play_type);
    setBlockType(pl.block_type ?? null);
    setBlockSuccess(pl.block_success ?? null);
    setCoverage(pl.coverage ?? null);
    setRouteType(pl.route_type ?? null);
    if (pl.play_type === "route_run") variant.startEdit(pl.route_variant);
    else variant.reset(null);
    setWasOpen(pl.was_open ?? null);
    setTargeted(pl.targeted ?? null);
    setTargetOutcome(pl.targeted ? (pl.caught ? "caught" : pl.dropped ? "dropped" : "incomplete") : null);
    setPlayNotes(pl.play_notes ?? "");
  }

  async function saveEditedPlay() {
    if (!editingPlayId || !canLog) return;
    setPlayError(null); setSavingPlay(true);
    const isBlock    = playType === "run_block" || playType === "pass_block";
    const isRoute    = playType === "route_run";
    const isTargeted = isRoute && targeted === true;
    const { data, error } = await supabase.from("te_plays").update({
      location, positioning, play_type: playType,
      block_type: isBlock ? blockType : null, block_success: isBlock ? blockSuccess : null,
      coverage: isRoute ? coverage : null, route_type: isRoute ? routeType : null,
      route_variant: isRoute ? variant.value : null,
      was_open: isRoute ? wasOpen : null, targeted: isRoute ? targeted : null,
      caught: isTargeted ? targetOutcome === "caught" : null,
      dropped: isTargeted ? targetOutcome === "dropped" : null,
      // Contested and broken tackles aren't charted since 2026-11-10 (PFF's counts).
      ...teRetiredTargetFlags(plays.find((p) => p.id === editingPlayId), isTargeted, isTargeted && targetOutcome === "caught"),
      // No tag columns at all when the play predates the tags.
      ...tags.payload(tagFacts),
      play_notes: playNotes || null,
    }).eq("id", editingPlayId).select().single();
    if (error) { setPlayError(error.message); }
    else if (data) { setPlays((prev) => prev.map((p) => p.id === editingPlayId ? (data as TEPlay) : p)); resetPlayForm(); cs.markDataDirty(); }
    setSavingPlay(false);
  }

  async function logPlay() {
    if (!canLog || !selectedGameId) return;
    setPlayError(null); setSavingPlay(true);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setPlayError("Not logged in."); setSavingPlay(false); return; }
    const isBlock    = playType === "run_block" || playType === "pass_block";
    const isRoute    = playType === "route_run";
    const isTargeted = isRoute && targeted === true;
    const { data, error } = await supabase.from("te_plays").insert({
      user_id: user.id, game_id: selectedGameId,
      location, positioning, play_type: playType,
      block_type: isBlock ? blockType : null, block_success: isBlock ? blockSuccess : null,
      coverage: isRoute ? coverage : null, route_type: isRoute ? routeType : null,
      route_variant: isRoute ? variant.value : null,
      was_open: isRoute ? wasOpen : null, targeted: isRoute ? targeted : null,
      caught: isTargeted ? targetOutcome === "caught" : null,
      dropped: isTargeted ? targetOutcome === "dropped" : null,
      // contested_target / contested_catch / broken_tackle: not charted since
      // 2026-11-10 (PFF's counts); the columns' defaults (NULL, NULL, false).
      ...tags.payload(tagFacts),
      play_notes: playNotes || null,
    }).select().single();
    if (error) { setPlayError(error.message); }
    else if (data) { setPlays((prev) => [...prev, data as TEPlay]); resetPlayForm(); cs.markDataDirty(); }
    setSavingPlay(false);
  }

  async function deletePlay(id: string) {
    if (editingPlayId === id) resetPlayForm();
    const { error } = await supabase.from("te_plays").delete().eq("id", id);
    if (error) {
      log.error("te_plays delete failed", { err: error.message });
      setPlayError("Couldn't delete that play — please try again.");
      return;
    }
    setPlays((prev) => prev.filter((p) => p.id !== id));
    cs.markDataDirty();
  }

  return (
    <ChartingBoard
      prospect={prospect} config={TE_CONFIG} overviewData={overviewData} gamePlayCounts={gamePlayCounts} gameCharted={gameCharted}
      tab={tab} games={games} selectedGameId={selectedGameId} loading={loading}
      showAddGame={showAddGame} newGame={newGame} savingGame={savingGame} gameError={gameError}
      editBio={editBio} bio={bio} savingBio={savingBio} onBack={onBack}
      onTabChange={onTabChange} onSelectGame={onSelectGame} onToggleAddGame={onToggleAddGame}
      onNewGameChange={onNewGameChange} onAddGame={onAddGame} onDeleteGame={onDeleteGame} onRechartGame={cs.onRechartGame} onUpdateGame={onUpdateGame}
      onToggleEditBio={onToggleEditBio} onBioChange={onBioChange} onSaveBio={onSaveBio}
      sampleSwitch={sampleSwitch} onSetCountInSample={cs.onSetCountInSample} sampleError={cs.sampleError}
      renderGameBadge={(g) => {
        const cov = gameStats.cov[g.id];
        const blk = gameStats.blk[g.id];
        const hasCov = !!cov && (["man", "press", "zone"] as const).some((k) => cov[k].count > 0);
        const hasBlk = !!blk && (["inline", "movement"] as const).some((k) => blk[k].count > 0);
        const saer = signed(perGameSaer[g.id] ?? null);
        const saeb = signed(perGameSaeb[g.id] ?? null);
        const tone = (t: typeof saer.tone) => (t === "good" ? "text-good" : t === "bad" ? "text-bad" : "text-ink-3");
        return (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {(hasCov || hasBlk) && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 whitespace-nowrap text-[12px]">
                {hasCov && (["man", "press", "zone"] as const).map((k) => {
                  const s = cov![k];
                  return (
                    <div key={k} className="flex flex-col items-center">
                      <span className="capitalize text-ink-3">
                        {k} <span className="font-semibold text-ink-2">
                          {s.count > 0 ? `${Math.round((s.open / s.count) * 100)}%` : "—"}
                        </span>
                      </span>
                      <span className="tabular-nums text-ink-3">{s.count > 0 ? `${s.open}/${s.count}` : "—"}</span>
                    </div>
                  );
                })}
                {hasBlk && ([["inline", "Inline"], ["movement", "Move"]] as const).map(([k, label]) => {
                  const s = blk![k];
                  return (
                    <div key={k} className="flex flex-col items-center">
                      <span className="text-ink-3">
                        {label} <span className="font-semibold text-ink-2">
                          {s.count > 0 ? `${Math.round((s.success / s.count) * 100)}%` : "—"}
                        </span>
                      </span>
                      <span className="tabular-nums text-ink-3">{s.count > 0 ? `${s.success}/${s.count}` : "—"}</span>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="flex flex-shrink-0 items-center gap-1.5 whitespace-nowrap text-[12px] font-semibold">
              <span className={tone(saer.tone)}>TE-SAER {saer.text}</span>
              <span className={tone(saeb.tone)}>TE-SAEB {saeb.text}</span>
            </div>
            <div className="flex-shrink-0 text-[12px] tabular-nums text-ink-2">{gamePlayCounts[g.id] ?? 0}pl</div>
          </div>
        );
      }}
      renderHeaderStats={() => (
        <>
          <div>{stats.totalPlays} plays · {sampleGameCount} games</div>
          <div className="text-ink-2">{stats.routeAttempts} routes · {stats.blockAttempts} blocks</div>
        </>
      )}
      renderBreakdown={() => (
        <div className="space-y-4">
          {loading ? (
            <BoardEmpty>Loading…</BoardEmpty>
          ) : stats.totalPlays === 0 ? (
            <BoardEmpty>No plays charted yet. Go to &quot;Chart Game&quot; to start logging.</BoardEmpty>
          ) : (
            <>
              <StatTiles label="His charting in numbers" stats={[
                { label: "Total Plays", value: stats.totalPlays },
                { label: "Routes", value: stats.routeAttempts },
                { label: "Blocks", value: stats.blockAttempts },
                { label: "Targets", value: stats.targets },
                { label: "Catches", value: stats.catches },
                { label: "Drops", value: stats.drops },
                { label: "Games", value: games.length },
              ]} />

              {stats.routeAttempts > 0 && (
                <StatTiles label="His rates" stats={[
                  { label: "Open Rate", value: fmtPct(stats.openPct) },
                  { label: "Target Rate", value: fmtPct(stats.targetPct) },
                  { label: "Catch Rate", value: fmtPct(stats.catchPct) },
                ]} />
              )}

              {stats.blockAttempts > 0 && (
                <SectionCard id="te-blocking" title="Blocking Breakdown" note="Success rate: 75%+ green, 55%+ gold, under 55% red.">
                  <div className={TABLE_BOX}>
                    <table className={TABLE}>
                      <thead>
                        <tr className={HEAD_ROW}>
                          <th className={TH}>Type</th>
                          <th className={`${TH} text-right`}>Att</th>
                          <th className={`${TH} text-right`}>Suc%</th>
                        </tr>
                      </thead>
                      <tbody>
                        {([
                          { label: "All Blocks", n: stats.blockAttempts, pct: stats.blockSucPct, sub: false },
                          { label: "Run Block", n: stats.runBlockAttempts, pct: stats.runBlockSucPct, sub: false },
                          { label: "Movement", n: stats.runMovementAttempts, pct: stats.runMovementSucPct, sub: true },
                          { label: "Inline", n: stats.runInlineAttempts, pct: stats.runInlineSucPct, sub: true },
                          { label: "Pass Block", n: stats.passBlockAttempts, pct: stats.passBlockSucPct, sub: false },
                          { label: "Movement", n: stats.passMovementAttempts, pct: stats.passMovementSucPct, sub: true },
                          { label: "Inline", n: stats.passInlineAttempts, pct: stats.passInlineSucPct, sub: true },
                        ]).map((r, i) => (i === 0 || r.n > 0) && (
                          <tr key={`${r.label}-${i}`} className={ROW}>
                            <td className={TD}>{r.sub ? <SubRowName>{r.label}</SubRowName> : <span className="font-semibold text-ink">{r.label}</span>}</td>
                            <td className={`${TD} text-right tabular-nums`}>{r.n}</td>
                            <td className={`${TD} text-right font-semibold tabular-nums ${blockTone(r.pct)}`}>{fmtPct(r.pct)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </SectionCard>
              )}

              {stats.routeBreakdown.length > 0 && (
                <SectionCard id="te-routes" title="Route Type Breakdown" note="Open% 50%+ green, else gold. Catch% 65%+ green, 50%+ gold, under 50% red.">
                  <div className={TABLE_BOX}>
                    <table className={`${TABLE} min-w-[420px]`}>
                      <thead>
                        <tr className={HEAD_ROW}>
                          <th className={TH}>Route</th>
                          <th className={`${TH} text-right`}>Att</th>
                          <th className={`${TH} text-right`}>Open%</th>
                          <th className={`${TH} text-right`}>Tgt%</th>
                          <th className={`${TH} text-right`}>Catch%</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stats.routeBreakdown.map((r) => (
                          <Fragment key={r.route}>
                          <tr className={ROW}>
                            <td className={`${TD} font-semibold text-ink`}>{ROUTE_LABELS[r.route]}</td>
                            <td className={`${TD} text-right tabular-nums`}>{r.attempts}</td>
                            <td className={`${TD} text-right tabular-nums ${openTone(r.openPct)}`}>{fmtPct(r.openPct)}</td>
                            <td className={`${TD} text-right tabular-nums`}>{fmtPct(r.targetPct)}</td>
                            <td className={`${TD} text-right font-semibold tabular-nums ${catchTone(r.catchPct)}`}>{fmtPct(r.catchPct)}</td>
                          </tr>
                          {r.subs.map((sub) => (
                            <tr key={`${r.route}-${sub.key}`} className={ROW}>
                              <td className={TD}><SubRowName extra={sub.yards}>{sub.label}</SubRowName></td>
                              <td className={`${TD} text-right tabular-nums`}>{sub.attempts}</td>
                              <td className={`${TD} text-right tabular-nums`}>{fmtPct(sub.openPct)}</td>
                              <td className={`${TD} text-right tabular-nums`}>{fmtPct(sub.targetPct)}</td>
                              <td className={`${TD} text-right tabular-nums`}>{fmtPct(sub.catchPct)}</td>
                            </tr>
                          ))}
                          </Fragment>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </SectionCard>
              )}

              {stats.coverageBreakdown.length > 0 && (
                <SectionCard id="te-coverage" title="Coverage Breakdown">
                  <div className={TABLE_BOX}>
                    <table className={TABLE}>
                      <thead>
                        <tr className={HEAD_ROW}>
                          <th className={TH}>Coverage</th>
                          <th className={`${TH} text-right`}>Att</th>
                          <th className={`${TH} text-right`}>Open%</th>
                          <th className={`${TH} text-right`}>Tgt%</th>
                          <th className={`${TH} text-right`}>Catch%</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stats.coverageBreakdown.map((c) => (
                          <tr key={c.coverage} className={ROW}>
                            <td className={`${TD} font-semibold capitalize text-ink`}>{c.coverage}</td>
                            <td className={`${TD} text-right tabular-nums`}>{c.attempts}</td>
                            <td className={`${TD} text-right tabular-nums ${openTone(c.openPct)}`}>{fmtPct(c.openPct)}</td>
                            <td className={`${TD} text-right tabular-nums`}>{fmtPct(c.targetPct)}</td>
                            <td className={`${TD} text-right font-semibold tabular-nums ${catchTone(c.catchPct)}`}>{fmtPct(c.catchPct)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </SectionCard>
              )}

              {stats.posBreakdown.length > 0 && (
                <SectionCard id="te-positioning" title="Positioning Breakdown (Routes)">
                  <div className={TABLE_BOX}>
                    <table className={TABLE}>
                      <thead>
                        <tr className={HEAD_ROW}>
                          <th className={TH}>Positioning</th>
                          <th className={`${TH} text-right`}>Routes</th>
                          <th className={`${TH} text-right`}>Tgt%</th>
                          <th className={`${TH} text-right`}>Catch%</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stats.posBreakdown.map((p) => (
                          <tr key={p.positioning} className={ROW}>
                            <td className={`${TD} font-semibold text-ink`}>{p.positioning}</td>
                            <td className={`${TD} text-right tabular-nums`}>{p.attempts}</td>
                            <td className={`${TD} text-right tabular-nums`}>{fmtPct(p.targetPct)}</td>
                            <td className={`${TD} text-right font-semibold tabular-nums ${catchTone(p.catchPct)}`}>{fmtPct(p.catchPct)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </SectionCard>
              )}

              <PlayerNotesList
                totalPlays={stats.totalPlays}
                notes={plays.map((p) => p.play_notes).filter((n): n is string => !!(n?.trim()))}
              />
            </>
          )}
        </div>
      )}
      renderPlayLogger={(sg) => (
        !sg ? (
          <BoardEmpty>Select or add a game to start logging plays.</BoardEmpty>
        ) : (
          <LoggerCard game={sg} meta={`${gamePlays.length} plays`}>
            <PlayTagControls tags={tags} facts={tagFacts} part="situation" accent="green" />

            <ChoiceRow label="Location" wrap={false}>
              {LOCATIONS.map((l) => (
                <Choice key={l.key} on={location === l.key} onClick={() => setLocation(l.key)}>{l.label}</Choice>
              ))}
            </ChoiceRow>

            <ChoiceRow label="Positioning">
              {POSITIONINGS.map((p) => (
                <Choice key={p.key} on={positioning === p.key} onClick={() => selectPositioning(p.key)}>{p.label}</Choice>
              ))}
            </ChoiceRow>

            <ChoiceRow label="Play Type" wrap={false}>
              <Choice on={playType === "run_block"} onClick={() => selectPlayType("run_block")}>Run Block</Choice>
              <Choice on={playType === "pass_block"} onClick={() => selectPlayType("pass_block")}>Pass Block</Choice>
              <Choice on={playType === "route_run"} onClick={() => selectPlayType("route_run")}>Route Run</Choice>
              <Choice on={playType === "decoy"} tone="mid" onClick={() => selectPlayType("decoy")}>Decoy</Choice>
            </ChoiceRow>

            {playType === "decoy" && (
              <LoggerNote>Decoy — no additional options. Click Log Play to record.</LoggerNote>
            )}

            {(playType === "run_block" || playType === "pass_block") && (
              <LoggerPanel title="Block Details">
                <ChoiceRow label="Block Type" wrap={false}>
                  {(["movement", "inline"] as TEBlockType[]).map((bt) => (
                    <Choice key={bt} on={blockType === bt} onClick={() => setBlockType(bt)}>
                      {bt.charAt(0).toUpperCase() + bt.slice(1)}
                    </Choice>
                  ))}
                </ChoiceRow>
                <PlayTagControls tags={tags} facts={tagFacts} part="play" step="block" accent="green" />
                <ChoiceRow label="Outcome" wrap={false} needed={blockSuccess === null}>
                  <Choice on={blockSuccess === true} onClick={() => setBlockSuccess(true)}>✓ Success</Choice>
                  <Choice on={blockSuccess === false} tone="bad" onClick={() => setBlockSuccess(false)}>✗ Fail</Choice>
                </ChoiceRow>
              </LoggerPanel>
            )}

            {playType === "route_run" && (
              <LoggerPanel title="Route Details">
                {/* The route he ran first, then what happened (the user's charting order, 2026-10-23). */}
                <div>
                  <ChoiceRow label="Route" needed={routeType === null}>
                    {ROUTE_TYPES.map((rt) => (
                      <Choice key={rt} dense on={routeType === rt} onClick={() => { variant.pickRoute(rt, routeType); setRouteType(rt); }}>
                        {ROUTE_LABELS[rt]}
                      </Choice>
                    ))}
                  </ChoiceRow>
                  <RouteVariantPicker route={routeType} variant={variant} board="TE" accent="green"
                    onPick={(key) => { if (NOT_OPEN_SUB_ROUTES.has(key)) setWasOpen(false); }} />
                </div>
                <PlayTagControls tags={tags} facts={tagFacts} part="play" step="route" accent="green" />
                <ChoiceRow label="Coverage" wrap={false}>
                  {/* Double is a tag now (migration 072); an old Double route keeps its button while edited. */}
                  {(coverage === "double" ? ["man", "zone", "press", "double"] as TECoverage[] : ["man", "zone", "press"] as TECoverage[]).map((cov) => (
                    <Choice key={cov} on={coverage === cov} onClick={() => setCoverage(cov)}>
                      {cov === "double" ? "Double (old)" : cov.charAt(0).toUpperCase() + cov.slice(1)}
                    </Choice>
                  ))}
                </ChoiceRow>
                <PlayTagControls tags={tags} facts={tagFacts} part="play" step="coverage" accent="green" />
                <ChoicePair>
                  <ChoiceRow label="Was He Open?" wrap={false} needed={wasOpen === null}>
                    <Choice on={wasOpen === true} onClick={() => setWasOpen(true)}>Yes</Choice>
                    <Choice on={wasOpen === false} tone="bad" onClick={() => setWasOpen(false)}>No</Choice>
                  </ChoiceRow>
                  <ChoiceRow label="Targeted?" wrap={false} needed={targeted === null}>
                    <Choice on={targeted === true} onClick={() => setTargeted(true)}>Yes</Choice>
                    <Choice on={targeted === false} tone="bad" onClick={() => { setTargeted(false); setTargetOutcome(null); }}>No</Choice>
                  </ChoiceRow>
                </ChoicePair>
                {targeted === true && (
                  <div className="space-y-3 border-l-2 border-line-strong pl-3">
                    <ChoiceRow label="Outcome" wrap={false} needed={targetOutcome === null}>
                      <Choice on={targetOutcome === "caught"} onClick={() => setTargetOutcome("caught")}>✓ Caught</Choice>
                      <Choice on={targetOutcome === "dropped"} tone="bad" onClick={() => setTargetOutcome("dropped")}>✗ Drop</Choice>
                      <Choice on={targetOutcome === "incomplete"} tone="bad" onClick={() => setTargetOutcome("incomplete")}>Incomplete</Choice>
                    </ChoiceRow>
                    <PlayTagControls tags={tags} facts={tagFacts} part="play" step="target" accent="green" />
                  </div>
                )}
              </LoggerPanel>
            )}

            <PlayTagControls tags={tags} facts={tagFacts} part="play" accent="green" />

            <LogRow editing={editingPlayId !== null} onCancelEdit={resetPlayForm} note={playNotes} onNote={setPlayNotes}
              saving={savingPlay} onLog={logPlay} onSaveEdit={saveEditedPlay} error={playError}
              disabled={savingPlay || !canLog} />

            {gamePlays.length > 0 && (
              <PlayList key={sg.id} plays={gamePlays} kinds={TE_PLAY_KINDS} kindOf={tePlayKind}>
                {(pl, n) => {
                  const isBlock = pl.play_type === "run_block" || pl.play_type === "pass_block";
                  const isDecoy = pl.play_type === "decoy";
                  const ptLabel = pl.play_type === "run_block" ? "RB" : pl.play_type === "pass_block" ? "PB" : pl.play_type === "decoy" ? "Dcy" : "Route";
                  const posLabel: Record<TEPositioning, string> = { wide: "Wide", slot: "Slot", inline: "Inl", full_back: "FB", running_back: "RB-pos", wing_back: "WB" };
                  const locLabel: Record<TELocation, string>    = { left: "L", right: "R", backfield: "BF" };
                  return (
                    <div key={pl.id} className={playRowClass(editingPlayId === pl.id)}>
                      <span className="w-5 flex-shrink-0 tabular-nums text-ink-3">{n}</span>
                      <span>{locLabel[pl.location]}</span>
                      <span className="text-ink-3">{posLabel[pl.positioning]}</span>
                      <span className={`font-semibold ${isDecoy ? "text-gold" : "text-ink"}`}>{ptLabel}</span>
                      {isBlock ? (
                        <>
                          {pl.block_type && <span>{pl.block_type === "movement" ? "Mov" : "Inl"}</span>}
                          <span className={pl.block_success ? "text-good" : "text-bad"}>{pl.block_success ? "✓" : "✗"}</span>
                        </>
                      ) : isDecoy ? null : (
                        <>
                          {pl.route_type && <span className="text-ink">{ROUTE_LABELS[pl.route_type]}</span>}
                          <RouteVariantMark route={pl.route_type} variant={pl.route_variant} />
                          {pl.coverage && <span className="capitalize text-ink-3">{pl.coverage}</span>}
                          {pl.was_open ? <span className="text-good">Open</span> : pl.was_open === false ? <span className="text-ink-3">Cvrd</span> : null}
                          {pl.targeted
                            ? pl.caught ? <span className="text-good">✓</span> : pl.dropped ? <span className="text-bad">Drop</span> : <span>Inc</span>
                            : pl.targeted === false ? <span className="text-ink-3">—</span> : null}
                          {pl.contested_target && <span>Con</span>}
                        </>
                      )}
                      {pl.broken_tackle && <span>BT</span>}
                      <PlayTagBadges play={pl} position="TE" />
                      {pl.play_notes && <span className="truncate text-ink-3">{pl.play_notes}</span>}
                      <PlayRowActions n={n} editing={editingPlayId === pl.id}
                        onEdit={() => editingPlayId === pl.id ? resetPlayForm() : startEditPlay(pl)} onDelete={() => deletePlay(pl.id)} />
                    </div>
                  );
                }}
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
            <SectionCard id="te-games" title="Games" count={games.length} note={<PffLogBar log={pff} gameCount={games.length} />}>
              <div className={TABLE_BOX}>
                <table className={TABLE}>
                  <thead>
                    <tr className={HEAD_ROW}>
                      <th className={TH}>Season</th><th className={TH}>Opponent</th>
                      <th className={TH}>Type</th><th className={`${TH} text-right`}>Plays</th>
                      <th className={`${TH} text-right`}>Routes</th><th className={`${TH} text-right`}>Tgts</th>
                      <th className={`${TH} text-right`}>Blocks</th><th className={`${TH} text-right`}>Block Suc%</th>
                      <PffLogHeaders pos="TE" />
                    </tr>
                  </thead>
                  <tbody>
                    {games.map((g) => {
                      const gp     = plays.filter((p) => p.game_id === g.id);
                      const routes = gp.filter((p) => p.play_type === "route_run");
                      const tgts   = routes.filter((p) => p.targeted === true).length;
                      const blocks = gp.filter((p) => p.play_type === "run_block" || p.play_type === "pass_block");
                      const bSuc   = blocks.filter((p) => p.block_success === true).length;
                      const bSucPct= blocks.length > 0 ? Number(((bSuc / blocks.length) * 100).toFixed(0)) : null;
                      return (
                        <tr key={g.id} className={ROW}>
                          <td className={`${TD} tabular-nums`}>{g.season_year}</td>
                          <td className={`${TD} font-semibold text-ink`}>{g.opponent}<SetAsideMark game={g} /></td>
                          <td className={`${TD} capitalize text-ink-3`}>{g.game_type}</td>
                          <td className={`${TD} text-right tabular-nums`}>{gp.length}</td>
                          <td className={`${TD} text-right tabular-nums`}>{routes.length || "—"}</td>
                          <td className={`${TD} text-right tabular-nums`}>{tgts || "—"}</td>
                          <td className={`${TD} text-right tabular-nums`}>{blocks.length || "—"}</td>
                          <td className={`${TD} text-right font-semibold tabular-nums ${blockTone(bSucPct)}`}>
                            {bSucPct !== null ? `${bSucPct}%` : "—"}
                          </td>
                          <PffLogCells pos="TE" row={pff.rowFor(g)} whyEmpty={pff.whyEmpty(g)} />
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-line-strong font-semibold text-ink">
                      <td colSpan={3} className={TD}><SampleTotalLabel games={games} /></td>
                      <td className={`${TD} text-right tabular-nums`}>{stats.totalPlays}</td>
                      <td className={`${TD} text-right tabular-nums`}>{stats.routeAttempts}</td>
                      <td className={`${TD} text-right tabular-nums`}>{stats.targets}</td>
                      <td className={`${TD} text-right tabular-nums`}>{stats.blockAttempts}</td>
                      <td className={`${TD} text-right tabular-nums`}>{fmtPct(stats.blockSucPct)}</td>
                      <PffLogFooter pos="TE" totals={pff.totals} />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </SectionCard>
            <GameContextPanel position={"TE"} games={games} log={gameContext} />
          </div>
        )
      )}
      renderCharts={() => (
        <TEPlayerCharts prospect={prospect} allProspects={allProspects} allGames={allGames} leaguePlays={leaguePlays} />
      )}
    />
  );
}
