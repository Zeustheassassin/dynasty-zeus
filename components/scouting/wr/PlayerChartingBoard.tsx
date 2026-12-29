"use client";
import { Fragment, useState, useEffect, useMemo, useRef } from "react";
import { supabase } from "../../../lib/supabaseclient";
import { logger } from "../../../lib/logger";

const log = logger("scouting/PlayerChartingBoard");
import PlayerNotesList from "../PlayerNotesList";
import PlayerCharts from "./PlayerCharts";
import type {
  Prospect,
  ProspectWithStats,
  RoutePlay,
  RouteType,
  Alignment,
} from "../../../lib/types";
import { ROUTE_TYPES } from "../shared/chartingConstants";
import ChartingBoard, { type ChartingBoardConfig } from "../shared/ChartingBoard";
import { SampleTotalLabel, SetAsideMark } from "../shared/SampleSwitch";
import type { OverviewData } from "../overview/ProspectOverview";
import { useChartingState } from "../shared/hooks/useChartingState";
import { chartedSpans } from "../../../lib/scouting/gameCharted";
import { usePlayTags } from "../shared/hooks/usePlayTags";
import PlayTagControls, { PlayTagBadges } from "../shared/PlayTagControls";
import RouteVariantPicker, { RouteVariantMark } from "../shared/RouteVariantPicker";
import { useRouteVariant } from "../shared/hooks/useRouteVariant";
import { isCountOnlyRoute, NOT_OPEN_SUB_ROUTES, splitByRouteVariant } from "../../../lib/scouting/routeVariants";
import { usualWRAlignment } from "../../../lib/scouting/usualAlignment";
import type { PlayFacts } from "../../../lib/scouting/playTags";
import { computeSAEForPlays, computeCoreSAEForPlays, type WRDifficultyModel } from "../../../lib/scouting/aggregateMerge";
import { inSample, sampleGames, sampleSwitchFor, setAsideGameIds } from "../../../lib/scouting/sampleGames";

// A WR's sample play: a route run (his SAE sample, the Big Board dot's count).
// A count-only sub-route (Love of the Game) adds to his routes and nothing else: every rate, split and score below
// reads it as No Route Run (routeVariants.ts COUNT_ONLY_SUB_ROUTES).
const isWRGradedRoute = (p: RoutePlay) => !p.no_route_run && !isCountOnlyRoute(p);
// His sample (the imported-games switch's half sample) counts every route run, count-only ones included, as his route count does.
const isWRRouteRun = (p: RoutePlay) => !p.no_route_run;
import { usePffGameLog } from "../pff/usePffGameLog";
import { useGameContextLog } from "../context/useGameContextLog";
import GameContextPanel from "../context/GameContextPanel";
import { PffLogBar, PffLogCells, PffLogFooter, PffLogHeaders } from "../pff/PffGameLogColumns";
import {
  BoardEmpty, Choice, ChoicePair, ChoiceRow, LogRow, LoggerCard, LoggerPanel, PlayRowActions, StatTiles,
  SubRowName, playRowClass, signed,
} from "../shared/boardParts";
import { PlayList, type PlayKind } from "../shared/PlayList";
import { BLURB, HEAD_ROW, LABEL, ROW, SectionCard, TABLE, TABLE_BOX, TD, TH } from "../shared/look";

// Double is a tag now (migration 072), on top of the coverage. A route charted
// as Double coverage before that keeps its button while it's being edited.
// A route rep's pre-filled picks (the user, 2026-12-09): Zone coverage, Got Open Yes.
// The board opens on them and every reset (Log Play, Save Edit, Cancel) goes back to them.
const WR_ROUTE_DEFAULTS = { coverage: "zone", wasOpen: true } as const;

const COVERAGES: { key: string; label: string }[] = [
  { key: "man", label: "Man" },
  { key: "zone", label: "Zone" },
  { key: "press", label: "Press" },
];
const LEGACY_DOUBLE = { key: "double", label: "Double (old)" };

// The play list's filter (the user, 2026-12-22). A WR's plays are all routes, so the kinds are what came of the
// route: thrown to, not thrown to, or no route run.
type WRPlayKind = "targeted" | "not_targeted" | "no_route";
const WR_PLAY_KINDS: PlayKind<WRPlayKind>[] = [
  { key: "targeted",     label: "Targeted" },
  { key: "not_targeted", label: "Not targeted" },
  { key: "no_route",     label: "No route run" },
];
const wrPlayKind = (p: RoutePlay): WRPlayKind => p.no_route_run ? "no_route" : p.targeted ? "targeted" : "not_targeted";
const ALIGNMENTS: { key: Alignment; label: string }[] = [
  { key: "left",      label: "Left" },
  { key: "right",     label: "Right" },
  { key: "slot",      label: "Slot" },
  { key: "backfield", label: "Backfield" },
];

interface Props {
  prospect: Prospect;
  /** Open on Chart Game with this game picked (Scouting → Unwatched); omitted = Overview. */
  initialGameId?: string | null;
  onBack: () => void;
  onDataChanged: () => void;
  /** ScoutingHub's data for the Overview page (scores, percentiles). */
  overviewData: OverviewData;
  allProspects: ProspectWithStats[];
  /** The league WR difficulty model, built by ScoutingHub (the same one the
   *  SAE / cSAE columns use), for the per-game SAE badges. */
  wrModel: WRDifficultyModel;
}

export default function PlayerChartingBoard({ prospect, initialGameId, onBack, onDataChanged, overviewData, allProspects, wrModel }: Props) {
  const [plays, setPlays] = useState<RoutePlay[]>([]);


  // Play form state. Every play starts as No Route Run (the user, 10/23); Route Run
  // opens on Curl.
  const [noRouteRun, setNoRouteRun]   = useState(true);
  const [routeType, setRouteType]     = useState<RouteType>("curl");
  // Sub-route (migration 073; the grading reads only the switched-on ones, tagCorrection.ts ENABLED_SUB_ROUTES): starts on the route's default.
  const variant = useRouteVariant("curl");
  // Where he lines up most (`usual`, below) once his plays load; Right on the line until
  // then, or with none charted.
  const [alignment, setAlignment]     = useState<Alignment>("right");
  const [onLine, setOnLine]           = useState(true);
  const [coverage, setCoverage]       = useState<string>(WR_ROUTE_DEFAULTS.coverage);
  const [wasOpen, setWasOpen]         = useState<boolean>(WR_ROUTE_DEFAULTS.wasOpen);
  const [targeted, setTargeted]       = useState(false);
  const [playOutcome, setPlayOutcome] = useState<"caught" | "drop" | "incomplete" | null>(null);
  const [editingPlayId, setEditingPlayId] = useState<string | null>(null);
  // No yards entry: yards come from PFF (game log, stats table). Old typed
  // yards stay in route_plays.yards; nothing reads or rewrites them.
  const [playNotes, setPlayNotes]     = useState("");
  const [savingPlay, setSavingPlay]   = useState(false);
  const [playError, setPlayError]     = useState<string | null>(null);
  // Where he lines up most (lib/scouting/usualAlignment.ts), counted once from his plays when
  // the board opens and kept for every play while it stays open (the user, 10/23); null = none
  // charted, undefined = not loaded yet.
  const usual = useRef<ReturnType<typeof usualWRAlignment> | undefined>(undefined);

  const wrConfig: ChartingBoardConfig = {
    positionLabel: prospect.position ?? "WR",
    accentColor: "blue",
    rolePos: "WR",
  };

  const cs = useChartingState(prospect, {
    onDataChanged,
    initialGameId,
    onDeleteGamePlays: (id) => setPlays((p) => p.filter((pl) => pl.game_id !== id)),
  });
  const { tab, games, selectedGameId, loading, showAddGame, newGame, savingGame, gameError,
          editBio, bio, savingBio, onTabChange, onSelectGame, onToggleAddGame, onNewGameChange,
          onAddGame, onDeleteGame, onUpdateGame, onToggleEditBio, onBioChange, onSaveBio } = cs;
  // PFF's numbers for each charted game (Games tab, play list header).
  const pff = usePffGameLog(prospect.id, games, cs.markDataDirty);
  // Each charted game's context (opponent defense, weather, cast) and the user's calls (Games tab).
  const gameContext = useGameContextLog(prospect.id, games, cs.setGames, cs.markDataDirty);

  useEffect(() => {
    if (games.length === 0) return;
    const ids = games.map((g) => g.id);
    (async () => {
      const allPlays: RoutePlay[] = [];
      const PAGE = 1000;
      let from = 0;
      while (true) {
        const { data } = await supabase.from("route_plays").select("*").in("game_id", ids).order("created_at").range(from, from + PAGE - 1);
        allPlays.push(...(data ?? []));
        if (!data || data.length < PAGE) break;
        from += PAGE;
      }
      setPlays(allPlays);
      if (usual.current === undefined) {
        usual.current = usualWRAlignment(allPlays);
        if (usual.current) { setAlignment(usual.current.alignment); setOnLine(usual.current.onLine); }
      }
    })();
  }, [games]);

  const gamePlays = useMemo(
    () => plays.filter((p) => p.game_id === selectedGameId),
    [plays, selectedGameId],
  );

  // Per-play tags (migration 062): new plays write all of them, an edit of an
  // older play writes none. Release vs press needs a pick on every press
  // route; Double on any route; the catch
  // difficulty tags (078) on every target, sideline on a catch, the reason on
  // an incompletion.
  const tags = usePlayTags("WR", selectedGameId, gamePlays);
  const tagFacts: PlayFacts = {
    route: !noRouteRun,
    press: !noRouteRun && coverage === "press",
    target: !noRouteRun && targeted,
    incompletion: !noRouteRun && targeted && playOutcome === "incomplete",
    catch: !noRouteRun && targeted && playOutcome === "caught",
  };
  const tagsMissing = tags.missing(tagFacts).length > 0;
  const variantMissing = !noRouteRun && variant.missing(routeType);

  // His sample: every game but an imported one he has set aside (sampleGames.ts),
  // as prospect_route_stats counts it. The career numbers read it; the per-game
  // ones read every game.
  const sampleAside = useMemo(() => setAsideGameIds(games), [games]);
  const samplePlays = useMemo(() => inSample(plays, sampleAside), [plays, sampleAside]);
  const sampleGameList = useMemo(() => sampleGames(games), [games]);
  const sampleSwitch = useMemo(() => sampleSwitchFor("WR", games, plays, isWRRouteRun), [games, plays]);

  const stats = useMemo(() => {
    const plays = samplePlays;
    const games = sampleGameList;
    // His route count reads every route run; everything else reads the graded ones (no count-only sub-route).
    const totalRoutes = plays.filter((p) => !p.no_route_run).length;
    const routePlays  = plays.filter(isWRGradedRoute);
    const gradedRoutes = routePlays.length;
    const totalSnaps  = plays.length;

    // Contested catches aren't charted here since 2026-11-10 (PFF's count).
    let tgt = 0, ctch = 0, drops = 0;
    for (const g of games) {
      if (g.summary_targets != null) {
        tgt += g.summary_targets;
        ctch += g.summary_catches ?? 0;
        drops += g.summary_drops ?? 0;
      } else {
        const gPlays = routePlays.filter((p) => p.game_id === g.id);
        tgt += gPlays.filter((p) => p.targeted).length;
        ctch += gPlays.filter((p) => p.targeted && p.success).length;
        drops += gPlays.filter((p) => p.targeted && p.success === false).length;
      }
    }

    const leftN   = plays.filter((p) => p.alignment === "left").length;
    const rightN  = plays.filter((p) => p.alignment === "right").length;
    const slotN   = plays.filter((p) => p.alignment === "slot").length;
    const bfN     = plays.filter((p) => p.alignment === "backfield").length;
    const onLineN = plays.filter((p) => p.on_line).length;
    const totalOpen = routePlays.filter((p) => p.was_open).length;

    type RouteRow = { count: number; open: number; targets: number; catches: number; successRate: string | null };
    const routeRow = (rtPlays: RoutePlay[]): RouteRow => {
      const rtOpen = rtPlays.filter((p) => p.was_open).length;
      return {
        count: rtPlays.length, open: rtOpen,
        targets: rtPlays.filter((p) => p.targeted).length,
        catches: rtPlays.filter((p) => p.targeted && p.success).length,
        successRate: ((rtOpen / rtPlays.length) * 100).toFixed(0) + "%",
      };
    };
    // Each route with its sub-routes under it (the grading reads only the switched-on ones, tagCorrection.ts ENABLED_SUB_ROUTES), and the
    // routes charted before sub-routes as "Not split" once any are split.
    const routeStats: Partial<Record<RouteType, RouteRow & {
      variants: (RouteRow & { key: string; label: string; yards?: string })[];
      unsplit: RouteRow | null;
    }>> = {};
    for (const rt of ROUTE_TYPES) {
      const rtPlays = routePlays.filter((p) => p.route_type === rt);
      if (rtPlays.length === 0) continue;
      const { splits, unsplit } = splitByRouteVariant(rt, rtPlays);
      routeStats[rt] = {
        ...routeRow(rtPlays),
        variants: splits.map((sp) => ({ key: sp.spec.key, label: sp.spec.label, yards: sp.spec.yards, ...routeRow(sp.plays) })),
        unsplit: splits.length > 0 && unsplit.length > 0 ? routeRow(unsplit) : null,
      };
    }

    const cvgStats = (["man", "zone", "double", "press"] as const).map((cvg) => {
      // Press is a subtype of Man — fold press routes into Man's count and
      // open/target/catch totals so the Man% reflects all man-style coverage.
      // Press still appears as its own bucket. Total route count is unchanged
      // (press is counted once in routePlays.length).
      const cvgPlays = cvg === "man"
        ? routePlays.filter((p) => p.coverage === "man" || p.coverage === "press")
        : cvg === "double"
          // The tag (on top of man / zone / press), or the old Double coverage.
          ? routePlays.filter((p) => p.double_coverage === true || p.coverage === "double")
          : routePlays.filter((p) => p.coverage === cvg);
      const cvgOpen  = cvgPlays.filter((p) => p.was_open).length;
      const cvgTgt   = cvgPlays.filter((p) => p.targeted).length;
      const cvgCtch  = cvgPlays.filter((p) => p.targeted && p.success).length;
      return {
        label: cvg === "double" ? "Double" : cvg.charAt(0).toUpperCase() + cvg.slice(1),
        count: cvgPlays.length, open: cvgOpen, targets: cvgTgt, catches: cvgCtch,
        successRate: cvgPlays.length > 0 ? ((cvgOpen / cvgPlays.length) * 100).toFixed(0) + "%" : null,
      };
    }).filter((c) => c.count > 0);

    const snapPct  = (n: number) => (totalSnaps  > 0 ? ((n / totalSnaps)  * 100).toFixed(1) : null);
    const routePct = (n: number) => (gradedRoutes > 0 ? ((n / gradedRoutes) * 100).toFixed(1) : null);
    const openRate  = gradedRoutes > 0 ? ((totalOpen / gradedRoutes) * 100).toFixed(1) : null;
    const catchRate = tgt > 0 ? ((ctch / tgt) * 100).toFixed(1) : null;

    return {
      totalSnaps, totalRoutes, gradedRoutes, total: gradedRoutes,
      targets: tgt, catches: ctch, drops,
      openRate, catchRate, successRate: openRate,
      targetRate: routePct(tgt),
      pctLeft: snapPct(leftN), pctRight: snapPct(rightN), pctSlot: snapPct(slotN), pctBf: snapPct(bfN),
      pctOnLine: snapPct(onLineN),
      pctOffLine: totalSnaps > 0 ? (((totalSnaps - onLineN) / totalSnaps) * 100).toFixed(1) : null,
      routeStats, cvgStats,
    };
  }, [samplePlays, sampleGameList]);

  const gameStats = useMemo(() => {
    const map: Record<string, {
      snaps: number; routes: number; targets: number; catches: number;
      man: number; manOpen: number; press: number; pressOpen: number; zone: number; zoneOpen: number;
    }> = {};
    for (const p of plays) {
      if (!map[p.game_id]) map[p.game_id] = {
        snaps: 0, routes: 0, targets: 0, catches: 0,
        man: 0, manOpen: 0, press: 0, pressOpen: 0, zone: 0, zoneOpen: 0,
      };
      map[p.game_id].snaps++;
      if (!p.no_route_run) map[p.game_id].routes++;
      if (isWRGradedRoute(p)) {
        if (p.targeted) map[p.game_id].targets++;
        if (p.targeted && p.success) map[p.game_id].catches++;
        if (p.coverage === "man") { map[p.game_id].man++; if (p.was_open) map[p.game_id].manOpen++; }
        else if (p.coverage === "press") { map[p.game_id].press++; if (p.was_open) map[p.game_id].pressOpen++; }
        else if (p.coverage === "zone") { map[p.game_id].zone++; if (p.was_open) map[p.game_id].zoneOpen++; }
      }
    }
    return map;
  }, [plays]);

  // Per-game SAE (Success/Open Rate Above Expected) — a quick "this game
  // looked good/bad" read. Deliberately ungated (no 15-route floor): a
  // single-game sample is always small, that's expected here. Expected comes
  // from the league difficulty model (built once by ScoutingHub), with the
  // game's coverage era deciding which press definition its routes are
  // judged under.
  const perGameSae = useMemo(() => {
    const map: Record<string, number | null> = {};
    for (const g of games) {
      const gp = plays.filter((p) => p.game_id === g.id);
      map[g.id] = computeSAEForPlays(gp, wrModel, g);
    }
    return map;
  }, [plays, games, wrModel]);
  // Same badge, but with Go (nine) and Screen routes dropped from the sample —
  // see computeCoreSAEForPlays for why those two get excluded.
  const perGameCoreSae = useMemo(() => {
    const map: Record<string, number | null> = {};
    for (const g of games) {
      const gp = plays.filter((p) => p.game_id === g.id);
      map[g.id] = computeCoreSAEForPlays(gp, wrModel, g);
    }
    return map;
  }, [plays, games, wrModel]);

  // When each game was charted: the day its plays were saved (the date on each game's row).
  const gameCharted = useMemo(() => chartedSpans(plays), [plays]);
  const gamePlayCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of plays) map[p.game_id] = (map[p.game_id] ?? 0) + 1;
    return map;
  }, [plays]);

  async function logPlay() {
    if (!selectedGameId || tagsMissing || variantMissing) return;
    setPlayError(null); setSavingPlay(true);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setPlayError("Not logged in."); setSavingPlay(false); return; }
    const { data, error } = await supabase.from("route_plays").insert({
      user_id: user.id, game_id: selectedGameId,
      no_route_run: noRouteRun,
      route_type: noRouteRun ? "other" : routeType,
      route_variant: noRouteRun ? null : variant.value,
      alignment, on_line: onLine,
      coverage: noRouteRun ? "" : coverage,
      was_open: noRouteRun ? false : wasOpen,
      targeted: noRouteRun ? false : targeted,
      success: (!noRouteRun && targeted) ? (playOutcome === "caught" ? true : playOutcome === "drop" ? false : null) : null,
      // contested: not charted since 2026-11-10 (PFF's count); the column's default false.
      ...tags.payload(tagFacts),
      play_notes: playNotes,
    }).select().single();
    if (error) { setPlayError(error.message); }
    else if (data) {
      setPlays((prev) => [...prev, data as RoutePlay]);
      // The next play starts blank: the board's opening state (sticky tags keep their value).
      resetForm();
      cs.markDataDirty();
    }
    setSavingPlay(false);
  }

  function resetForm() {
    setEditingPlayId(null); setNoRouteRun(true); setRouteType("curl"); variant.reset("curl");
    setAlignment(usual.current?.alignment ?? "right"); setOnLine(usual.current?.onLine ?? true);
    setCoverage(WR_ROUTE_DEFAULTS.coverage); setWasOpen(WR_ROUTE_DEFAULTS.wasOpen); setTargeted(false);
    setPlayOutcome(null); setPlayNotes("");
    tags.reset();
  }

  function startEditPlay(pl: RoutePlay) {
    tags.startEdit(pl);
    // A No Route Run play's "other" is a placeholder, not a route charted before sub-routes.
    if (pl.no_route_run) variant.reset(pl.route_type);
    else variant.startEdit(pl.route_variant);
    setEditingPlayId(pl.id); setNoRouteRun(pl.no_route_run); setRouteType(pl.route_type);
    setAlignment(pl.alignment); setOnLine(pl.on_line); setCoverage(pl.coverage ?? "");
    setWasOpen(pl.was_open); setTargeted(pl.targeted);
    setPlayOutcome(pl.targeted ? (pl.success === true ? "caught" : pl.success === false ? "drop" : "incomplete") : null);
    setPlayNotes(pl.play_notes ?? "");
  }

  async function saveEditedPlay() {
    if (!editingPlayId || tagsMissing || variantMissing) return;
    setPlayError(null); setSavingPlay(true);
    const { data, error } = await supabase.from("route_plays").update({
      no_route_run: noRouteRun, route_type: noRouteRun ? "other" : routeType,
      route_variant: noRouteRun ? null : variant.value,
      alignment, on_line: onLine, coverage: noRouteRun ? "" : coverage,
      was_open: noRouteRun ? false : wasOpen, targeted: noRouteRun ? false : targeted,
      success: (!noRouteRun && targeted) ? (playOutcome === "caught" ? true : playOutcome === "drop" ? false : null) : null,
      // contested isn't written: an older play keeps what was charted.
      // No tag columns at all when the play predates the tags.
      ...tags.payload(tagFacts),
      play_notes: playNotes,
    }).eq("id", editingPlayId).select().single();
    if (error) { setPlayError(error.message); }
    else if (data) { setPlays((prev) => prev.map((p) => p.id === editingPlayId ? (data as RoutePlay) : p)); resetForm(); cs.markDataDirty(); }
    setSavingPlay(false);
  }

  async function deletePlay(id: string) {
    if (editingPlayId === id) resetForm();
    const { error } = await supabase.from("route_plays").delete().eq("id", id);
    if (error) {
      log.error("route_plays delete failed", { err: error.message });
      setPlayError("Couldn't delete that play — please try again.");
      return;
    }
    setPlays((prev) => prev.filter((p) => p.id !== id));
    cs.markDataDirty();
  }

  return (
    <ChartingBoard
      prospect={prospect} config={wrConfig} overviewData={overviewData} gamePlayCounts={gamePlayCounts} gameCharted={gameCharted}
      tab={tab} games={games} selectedGameId={selectedGameId} loading={loading}
      showAddGame={showAddGame} newGame={newGame} savingGame={savingGame} gameError={gameError}
      editBio={editBio} bio={bio} savingBio={savingBio} onBack={onBack}
      onTabChange={onTabChange} onSelectGame={onSelectGame} onToggleAddGame={onToggleAddGame}
      onNewGameChange={onNewGameChange} onAddGame={onAddGame} onDeleteGame={onDeleteGame} onRechartGame={cs.onRechartGame} onUpdateGame={onUpdateGame}
      onToggleEditBio={onToggleEditBio} onBioChange={onBioChange} onSaveBio={onSaveBio}
      sampleSwitch={sampleSwitch} onSetCountInSample={cs.onSetCountInSample} sampleError={cs.sampleError}
      renderGameBadge={(g) => {
        const gs = gameStats[g.id] ?? { routes: 0, targets: 0, catches: 0, man: 0, manOpen: 0, press: 0, pressOpen: 0, zone: 0, zoneOpen: 0 };
        // Success rate WITHIN that coverage (% of snaps against it where he got open) — not
        // how often that coverage was seen. No attempts against a coverage → "—", not 0%.
        const cvgCols = [
          { label: "Man",   count: gs.man,   open: gs.manOpen },
          { label: "Press", count: gs.press, open: gs.pressOpen },
          { label: "Zone",  count: gs.zone,  open: gs.zoneOpen },
        ];
        const sae = perGameSae[g.id] ?? null;
        const coreSae = perGameCoreSae[g.id] ?? null;
        const saeS = signed(sae);
        const coreS = signed(coreSae);
        return (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {/* Man/Press/Zone success rate: the second line of the game row (F5) has room for it everywhere */}
            {gs.routes > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 whitespace-nowrap text-[12px]">
                {cvgCols.map((c) => (
                  <div key={c.label} className="flex flex-col items-center">
                    <span className="text-ink-3">
                      {c.label} <span className="font-semibold text-ink-2">
                        {c.count > 0 ? `${Math.round((c.open / c.count) * 100)}%` : "—"}
                      </span>
                    </span>
                    <span className="tabular-nums text-ink-3">{c.count > 0 ? `${c.open}/${c.count}` : "—"}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="flex flex-shrink-0 flex-col items-end whitespace-nowrap" title="Core-Route SAE — excludes Go & Screen routes">
              <span className={`text-[12px] font-semibold ${coreS.tone === "good" ? "text-good" : coreS.tone === "bad" ? "text-bad" : "text-ink-3"}`}>
                cSAE {coreS.text}
              </span>
            </div>
            <div className={`flex-shrink-0 whitespace-nowrap text-[12px] font-semibold ${saeS.tone === "good" ? "text-good" : saeS.tone === "bad" ? "text-bad" : "text-ink-3"}`}>
              SAE {saeS.text}
            </div>
            <div className="text-right text-[12px] tabular-nums">
              <div className="text-ink-2">{gs.routes}r</div>
              <div className="text-ink-3">{gs.catches}/{gs.targets}</div>
            </div>
          </div>
        );
      }}
      renderHeaderStats={() => (
        <>
          <div>{stats.totalSnaps} snaps · {stats.totalRoutes} routes · {sampleGameList.length} games</div>
          {stats.successRate && <div className="text-ink-2">{stats.successRate}% open</div>}
        </>
      )}
      renderBreakdown={() => (
        <div className="space-y-4">
          {loading ? (
            <BoardEmpty>Loading…</BoardEmpty>
          ) : stats.totalRoutes === 0 ? (
            <BoardEmpty>No routes charted yet. Go to &quot;Chart Game&quot; to start logging plays.</BoardEmpty>
          ) : (
            <>
              <StatTiles label="His charting in numbers" stats={[
                { label: "Snaps", value: stats.totalSnaps },
                { label: "Routes", value: stats.totalRoutes },
                { label: "Games", value: games.length },
                { label: "Targets", value: stats.targets },
                { label: "Catches", value: stats.catches },
                { label: "Drops", value: stats.drops },
              ]} />
              {(() => {
                const coreSae = signed(allProspects.find((p) => p.id === prospect.id)?.core_sae ?? null);
                return (
                  <StatTiles label="His rates" stats={[
                    { label: "Open Rate (SRVC)", value: stats.openRate ? `${stats.openRate}%` : "—", note: "got open / total routes" },
                    { label: "Catch Rate", value: stats.catchRate ? `${stats.catchRate}%` : "—", note: `${stats.catches} caught / ${stats.targets} targeted` },
                    { label: "Target Rate", value: stats.targetRate ? `${stats.targetRate}%` : "—", note: `${stats.targets} / ${stats.gradedRoutes} routes${stats.gradedRoutes < stats.totalRoutes ? " (ex. Love of the Game)" : ""}` },
                    { label: "Core SAE", value: coreSae.text, tone: coreSae.tone, note: "vs. expected, ex. Go & Screen",
                      title: "Open Rate Above Expected, excluding Go (Nine) and Screen routes. Each route is judged against routes like it (route, coverage incl. press, each route's own coverage effect, slot/outside, on/off line). Min. 15 core routes." },
                  ]} />
                );
              })()}

              <SectionCard id="wr-route-breakdown" title="Route Breakdown" note="Att · Times Open · Open% (SRVC). Sub-routes under their route.">
                <div className={TABLE_BOX}>
                  <table className={TABLE}>
                    <thead>
                      <tr className={HEAD_ROW}>
                        <th className={TH}>Route</th>
                        <th className={`${TH} text-right`}>Att</th>
                        <th className={`${TH} text-right`}>Open</th>
                        <th className={`${TH} text-right`}>Tgt</th>
                        <th className={`${TH} text-right`}>Rec</th>
                        <th className={`${TH} text-right`}>Open%</th>
                        <th className={`${TH} text-right`}>% of Routes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ROUTE_TYPES
                        .filter((rt) => stats.routeStats[rt])
                        .sort((a, b) => (stats.routeStats[b]?.count ?? 0) - (stats.routeStats[a]?.count ?? 0))
                        .map((rt) => {
                          const rs = stats.routeStats[rt]!;
                          // Sub-routes under their route, then "Not split".
                          const subRows = [
                            ...rs.variants.map((v) => ({ key: v.key, label: v.label, yards: v.yards, row: v })),
                            ...(rs.unsplit ? [{ key: "unsplit", label: "Not split", yards: undefined, row: rs.unsplit }] : []),
                          ];
                          return (
                            <Fragment key={rt}>
                            <tr className={ROW}>
                              <td className={`${TD} font-semibold capitalize text-ink`}>{rt}</td>
                              <td className={`${TD} text-right tabular-nums`}>{rs.count}</td>
                              <td className={`${TD} text-right tabular-nums`}>{rs.open || "—"}</td>
                              <td className={`${TD} text-right tabular-nums`}>{rs.targets || "—"}</td>
                              <td className={`${TD} text-right tabular-nums`}>{rs.catches || "—"}</td>
                              <td className={`${TD} text-right font-semibold tabular-nums`}>
                                {rs.successRate
                                  ? <span className={parseInt(rs.successRate) >= 55 ? "text-good" : "text-bad"}>{rs.successRate}</span>
                                  : <span className="text-ink-3">—</span>}
                              </td>
                              <td className={`${TD} text-right tabular-nums text-ink-3`}>
                                {stats.total > 0 ? ((rs.count / stats.total) * 100).toFixed(0) : 0}%
                              </td>
                            </tr>
                            {subRows.map(({ key, label, yards, row }) => (
                              <tr key={`${rt}-${key}`} className={ROW}>
                                <td className={TD}><SubRowName extra={yards}>{label}</SubRowName></td>
                                <td className={`${TD} text-right tabular-nums`}>{row.count}</td>
                                <td className={`${TD} text-right tabular-nums`}>{row.open || "—"}</td>
                                <td className={`${TD} text-right tabular-nums`}>{row.targets || "—"}</td>
                                <td className={`${TD} text-right tabular-nums`}>{row.catches || "—"}</td>
                                <td className={`${TD} text-right tabular-nums`}>{row.successRate ?? "—"}</td>
                                <td className={`${TD} text-right tabular-nums text-ink-3`}>
                                  {stats.total > 0 ? ((row.count / stats.total) * 100).toFixed(0) : 0}%
                                </td>
                              </tr>
                            ))}
                            </Fragment>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              </SectionCard>

              {stats.cvgStats.length > 0 && (
                <SectionCard id="wr-coverage-breakdown" title="Coverage Breakdown" note="Routes · Open · Open% (SRVC). Man counts his press routes too.">
                  <div className={TABLE_BOX}>
                    <table className={TABLE}>
                      <thead>
                        <tr className={HEAD_ROW}>
                          <th className={TH}>Coverage</th>
                          <th className={`${TH} text-right`}>Routes</th>
                          <th className={`${TH} text-right`}>Times Open</th>
                          <th className={`${TH} text-right`}>Targets</th>
                          <th className={`${TH} text-right`}>Open%</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stats.cvgStats.map((c) => (
                          <tr key={c.label} className={ROW}>
                            <td className={`${TD} font-semibold text-ink`}>vs. {c.label}</td>
                            <td className={`${TD} text-right tabular-nums`}>{c.count}</td>
                            <td className={`${TD} text-right tabular-nums`}>{c.open || "—"}</td>
                            <td className={`${TD} text-right tabular-nums`}>{c.targets || "—"}</td>
                            <td className={`${TD} text-right font-semibold tabular-nums ${c.successRate ? (parseInt(c.successRate) >= 55 ? "text-good" : "text-bad") : "text-ink-3"}`}>{c.successRate ?? "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </SectionCard>
              )}

              {(() => {
                const pws = allProspects.find((p) => p.id === prospect.id);
                const chartedPlays = plays.filter(isWRGradedRoute);
                function alignCounts(al: string, lineFilter?: boolean) {
                  const subset = chartedPlays.filter((p) => p.alignment === al && (lineFilter === undefined || p.on_line === lineFilter));
                  return { routes: subset.length, open: subset.filter((p) => p.was_open).length };
                }
                const openRows = [
                  { label: "Slot",      bfOnly: false, total: pws?.open_pct_slot  ?? null, onLinePct: pws?.open_pct_slot_on_line  ?? null, offLinePct: pws?.open_pct_slot_off_line  ?? null, onLine: alignCounts("slot",  true), offLine: alignCounts("slot",  false), all: alignCounts("slot")      },
                  { label: "Right",     bfOnly: false, total: pws?.open_pct_right ?? null, onLinePct: pws?.open_pct_right_on_line ?? null, offLinePct: pws?.open_pct_right_off_line ?? null, onLine: alignCounts("right", true), offLine: alignCounts("right", false), all: alignCounts("right")     },
                  { label: "Left",      bfOnly: false, total: pws?.open_pct_left  ?? null, onLinePct: pws?.open_pct_left_on_line  ?? null, offLinePct: pws?.open_pct_left_off_line  ?? null, onLine: alignCounts("left",  true), offLine: alignCounts("left",  false), all: alignCounts("left")      },
                  { label: "Backfield", bfOnly: true,  total: pws?.open_pct_backfield ?? null, onLinePct: null, offLinePct: null, onLine: { routes: 0, open: 0 }, offLine: { routes: 0, open: 0 }, all: alignCounts("backfield") },
                ];
                const hasAnyOpen = openRows.some((r) => r.total !== null);
                // Open% against his lines: 55+ green, 40+ gold, under 40 red (unchanged since the boards' first look).
                const openTone = (v: number | null) => v === null ? "text-ink-3" : v >= 55 ? "text-good" : v >= 40 ? "text-gold" : "text-bad";
                return (
                  <SectionCard id="wr-alignment" title="Alignment & Depth">
                    <div className="grid grid-cols-2 gap-4 border-t border-line px-4 py-4 sm:grid-cols-6">
                      {[
                        { label: "LWR (Left)", value: stats.pctLeft },
                        { label: "RWR (Right)", value: stats.pctRight },
                        { label: "Slot", value: stats.pctSlot },
                        { label: "Backfield", value: stats.pctBf },
                        { label: "On the Line", value: stats.pctOnLine, bar: false },
                        { label: "Off the Line", value: stats.pctOffLine, bar: false },
                      ].map((a) => (
                        <div key={a.label}>
                          <div className={LABEL}>{a.label}</div>
                          <div className="mt-1 font-display text-[22px] font-semibold leading-none tabular-nums text-ink">{a.value ? `${a.value}%` : "—"}</div>
                          {a.value && a.bar !== false && (
                            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-selected">
                              <div className="h-full rounded-full bg-ink-3" style={{ width: `${a.value}%` }} />
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                    {hasAnyOpen && (
                      <>
                        <p className={`border-t border-line px-4 pt-3 ${BLURB}`}>Open% by alignment, charted plays only.</p>
                        <div className={`${TABLE_BOX} mt-2`}>
                          <table className={TABLE}>
                            <thead>
                              <tr className={HEAD_ROW}>
                                <th className={TH}>Alignment</th>
                                <th className={`${TH} text-right`}>On Line Routes</th>
                                <th className={`${TH} text-right`}>Open</th>
                                <th className={`${TH} text-right`}>Open%</th>
                                <th className={`${TH} text-right`}>Off Line Routes</th>
                                <th className={`${TH} text-right`}>Open</th>
                                <th className={`${TH} text-right`}>Open%</th>
                              </tr>
                            </thead>
                            <tbody>
                              {openRows.map((r) => (
                                <tr key={r.label} className={ROW}>
                                  <td className={`${TD} font-semibold text-ink`}>{r.label}</td>
                                  {r.bfOnly ? (
                                    <>
                                      <td className={`${TD} text-right tabular-nums`}>{r.all.routes || "—"}</td>
                                      <td className={`${TD} text-right tabular-nums`}>{r.all.open || "—"}</td>
                                      <td className={`${TD} text-right font-semibold tabular-nums ${openTone(r.total)}`}>{r.total !== null ? `${r.total}%` : "—"}</td>
                                      <td className={`${TD} text-right text-ink-3`} colSpan={3}>no line in the backfield</td>
                                    </>
                                  ) : (
                                    <>
                                      <td className={`${TD} text-right tabular-nums`}>{r.onLine.routes || "—"}</td>
                                      <td className={`${TD} text-right tabular-nums`}>{r.onLine.open || "—"}</td>
                                      <td className={`${TD} text-right font-semibold tabular-nums ${openTone(r.onLinePct)}`}>{r.onLinePct !== null ? `${r.onLinePct}%` : "—"}</td>
                                      <td className={`${TD} text-right tabular-nums`}>{r.offLine.routes || "—"}</td>
                                      <td className={`${TD} text-right tabular-nums`}>{r.offLine.open || "—"}</td>
                                      <td className={`${TD} text-right font-semibold tabular-nums ${openTone(r.offLinePct)}`}>{r.offLinePct !== null ? `${r.offLinePct}%` : "—"}</td>
                                    </>
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </>
                    )}
                  </SectionCard>
                );
              })()}

              {games.some((g) => g.notes?.trim()) && (
                <SectionCard id="wr-game-notes" title="Game Notes">
                  <div className="space-y-3 border-t border-line px-4 py-4">
                    {games.filter((g) => g.notes?.trim()).map((g) => (
                      <div key={g.id} className="border-l-2 border-line-strong pl-3">
                        <div className="mb-0.5 text-[12px] text-ink-3">{g.season_year} vs {g.opponent}</div>
                        <div className="whitespace-pre-wrap text-[14px] text-ink-2">{g.notes}</div>
                      </div>
                    ))}
                  </div>
                </SectionCard>
              )}

              <PlayerNotesList
                totalPlays={stats.totalSnaps}
                notes={plays.map((p) => p.play_notes).filter((n): n is string => !!(n?.trim()))}
              />
            </>
          )}
        </div>
      )}
      renderPlayLogger={(sg) => (
        !sg ? (
          <BoardEmpty>Select or add a game to start logging routes.</BoardEmpty>
        ) : (
          <LoggerCard game={sg} meta={`${gamePlays.length} snaps · ${gamePlays.filter((p) => !p.no_route_run).length} routes`}>
            {/* The user's charting order (2026-10-23): situation, alignment, play type, the route, then what happened. */}
            <PlayTagControls tags={tags} facts={tagFacts} part="situation" accent="blue" tall />

            <ChoicePair>
              <ChoiceRow label="Alignment" wrap={false}>
                {ALIGNMENTS.map((a) => (
                  <Choice key={a.key} on={alignment === a.key} onClick={() => setAlignment(a.key)}>{a.label}</Choice>
                ))}
              </ChoiceRow>
              <ChoiceRow label="Line" wrap={false}>
                <Choice on={onLine} onClick={() => setOnLine(true)}>On</Choice>
                <Choice on={!onLine} onClick={() => setOnLine(false)}>Off</Choice>
              </ChoiceRow>
            </ChoicePair>

            <div>
              <ChoiceRow label="Play Type" wrap={false}>
                <Choice on={!noRouteRun} onClick={() => setNoRouteRun(false)}>Route Run</Choice>
                <Choice on={noRouteRun} tone="mid" onClick={() => setNoRouteRun(true)}>No Route Run</Choice>
              </ChoiceRow>
              {noRouteRun && <p className="mt-1.5 text-[13px] text-ink-3">Run play / blocking: counts as a snap on field. Only alignment and line are recorded.</p>}
            </div>

            {!noRouteRun && (
              <div>
                <ChoiceRow label="Route Type">
                  {ROUTE_TYPES.map((rt) => (
                    <Choice key={rt} on={routeType === rt} className="capitalize"
                      onClick={() => { variant.pickRoute(rt, routeType); setRouteType(rt); }}>
                      {rt}
                    </Choice>
                  ))}
                </ChoiceRow>
                <RouteVariantPicker route={routeType} variant={variant} board="WR" accent="blue" tall
                  onPick={(key) => { if (NOT_OPEN_SUB_ROUTES.has(key)) setWasOpen(false); }} />
              </div>
            )}

            {!noRouteRun && (
              <div className="space-y-2">
                <ChoiceRow label="Coverage" wrap={false}>
                  {(coverage === "double" ? [...COVERAGES, LEGACY_DOUBLE] : COVERAGES).map((cv) => (
                    <Choice key={cv.key} on={coverage === cv.key} onClick={() => setCoverage((c) => c === cv.key ? "" : cv.key)}>
                      {cv.label}
                    </Choice>
                  ))}
                </ChoiceRow>
                <PlayTagControls tags={tags} facts={tagFacts} part="play" step="coverage" accent="blue" tall />
              </div>
            )}

            {!noRouteRun && (
              <ChoicePair>
                <ChoiceRow label="Got Open?" wrap={false}>
                  <Choice on={wasOpen} onClick={() => setWasOpen(true)}>Yes</Choice>
                  <Choice on={!wasOpen} tone="bad" onClick={() => setWasOpen(false)}>No</Choice>
                </ChoiceRow>
                <ChoiceRow label="Targeted?" wrap={false}>
                  <Choice on={targeted} onClick={() => setTargeted(true)}>Yes</Choice>
                  <Choice on={!targeted} tone="bad" onClick={() => { setTargeted(false); setPlayOutcome(null); }}>No</Choice>
                </ChoiceRow>
              </ChoicePair>
            )}

            {!noRouteRun && targeted && (
              <LoggerPanel>
                <ChoiceRow label="Outcome" wrap={false} needed={playOutcome === null}>
                  <Choice on={playOutcome === "caught"} onClick={() => setPlayOutcome("caught")}>Caught ✓</Choice>
                  <Choice on={playOutcome === "drop"} tone="bad" onClick={() => setPlayOutcome("drop")}>Drop ✗</Choice>
                  <Choice on={playOutcome === "incomplete"} tone="bad" onClick={() => setPlayOutcome("incomplete")}>Incomplete</Choice>
                </ChoiceRow>
                <PlayTagControls tags={tags} facts={tagFacts} part="play" step="target" accent="blue" tall />
              </LoggerPanel>
            )}

            <PlayTagControls tags={tags} facts={tagFacts} part="play" accent="blue" tall />

            <LogRow editing={editingPlayId !== null} onCancelEdit={resetForm} note={playNotes} onNote={setPlayNotes}
              saving={savingPlay} onLog={logPlay} onSaveEdit={saveEditedPlay} error={playError}
              disabled={savingPlay || (!noRouteRun && targeted && playOutcome === null) || tagsMissing || variantMissing} />

            {gamePlays.length > 0 && (
              <PlayList key={sg.id} plays={gamePlays} kinds={WR_PLAY_KINDS} kindOf={wrPlayKind} extra={(() => {
                const r = pff.rowFor(sg);
                return r ? <span title="PFF's numbers for this game (yards come from PFF)">PFF: {r.receptions ?? 0} rec · {r.rec_yards ?? 0} yds on {r.targets ?? 0} tgt</span> : null;
              })()}>
                {(pl, n) => (
                  <div key={pl.id} className={playRowClass(editingPlayId === pl.id)}>
                    <span className="w-5 flex-shrink-0 tabular-nums text-ink-3">{n}</span>
                    {pl.no_route_run
                      ? <span className="font-semibold text-gold">aligned</span>
                      : <span className="font-semibold capitalize text-ink">{pl.route_type}</span>}
                    {!pl.no_route_run && <RouteVariantMark route={pl.route_type} variant={pl.route_variant} />}
                    <span className="uppercase text-ink-3">{pl.alignment[0]}</span>
                    <span className="text-ink-3">{pl.on_line ? "OL" : "Off"}</span>
                    {!pl.no_route_run && pl.coverage && (
                      <span className="capitalize" title={`Coverage: ${pl.coverage}`}>
                        {pl.coverage === "double" ? "Dbl" : pl.coverage === "press" ? "Prs" : pl.coverage}
                      </span>
                    )}
                    {!pl.no_route_run && (
                      <span className={pl.was_open ? "text-good" : "text-ink-3"} title={pl.was_open ? "Got open" : "Covered"}>
                        {pl.was_open ? "Open" : "Cvrd"}
                      </span>
                    )}
                    {!pl.no_route_run && (pl.targeted ? (
                      pl.success === true ? <span className="text-good" title="Targeted: caught">Tgt ✓</span>
                        : pl.success === false ? <span className="text-bad" title="Targeted: drop">Tgt ✗</span>
                        : <span title="Targeted: incomplete">Tgt inc</span>
                    ) : <span className="text-ink-3" title="Not targeted">Not Tgt</span>)}
                    <PlayTagBadges play={pl} position="WR" />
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
          <BoardEmpty>No games charted yet. Go to &quot;Chart Game&quot; to add one.</BoardEmpty>
        ) : (
          <div className="space-y-4">
            <SectionCard id="wr-games" title="Games" count={games.length} note={<PffLogBar log={pff} gameCount={games.length} />}>
              <div className={TABLE_BOX}>
                <table className={TABLE}>
                  <thead>
                    <tr className={HEAD_ROW}>
                      <th className={TH}>Season</th><th className={TH}>Opponent</th>
                      <th className={TH}>Type</th><th className={`${TH} text-right`}>Routes</th>
                      <th className={`${TH} text-right`}>Targets</th><th className={`${TH} text-right`}>Catches</th>
                      <PffLogHeaders pos="WR" />
                    </tr>
                  </thead>
                  <tbody>
                    {games.map((g) => {
                      const gs = gameStats[g.id] ?? { routes: 0, targets: 0, catches: 0 };
                      return (
                        <tr key={g.id} className={ROW}>
                          <td className={`${TD} tabular-nums`}>{g.season_year}</td>
                          <td className={`${TD} font-semibold text-ink`}>{g.opponent}<SetAsideMark game={g} /></td>
                          <td className={`${TD} capitalize text-ink-3`}>{g.game_type}</td>
                          <td className={`${TD} text-right tabular-nums`}>{gs.routes}</td>
                          <td className={`${TD} text-right tabular-nums`}>{gs.targets}</td>
                          <td className={`${TD} text-right tabular-nums`}>{gs.catches}</td>
                          <PffLogCells pos="WR" row={pff.rowFor(g)} whyEmpty={pff.whyEmpty(g)} />
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-line-strong font-semibold text-ink">
                      <td colSpan={3} className={TD}><SampleTotalLabel games={games} /></td>
                      <td className={`${TD} text-right tabular-nums`}>{stats.totalRoutes}</td>
                      <td className={`${TD} text-right tabular-nums`}>{stats.targets}</td>
                      <td className={`${TD} text-right tabular-nums`}>{stats.catches}</td>
                      <PffLogFooter pos="WR" totals={pff.totals} />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </SectionCard>
            <GameContextPanel position={prospect.position} games={games} log={gameContext} />
          </div>
        )
      )}
      renderCharts={() => {
        const current = allProspects.find((p) => p.id === prospect.id);
        if (!current) return <BoardEmpty>Loading prospect data…</BoardEmpty>;
        return <PlayerCharts prospect={current} allProspects={allProspects} />;
      }}
    />
  );
}
