"use client";
import { Fragment, useState, useEffect, useMemo, useRef } from "react";
import { supabase } from "../../../lib/supabaseclient";
import { fetchAllRows } from "../../../lib/scouting/fetchPlays";
import { logger } from "../../../lib/logger";

const log = logger("scouting/rb/RBChartingBoard");
import PlayerNotesList from "../PlayerNotesList";
import ChartingBoard from "../shared/ChartingBoard";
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
import { BLURB, FIELD_SM, HEAD_ROW, LABEL, ROW, SectionCard, TABLE, TABLE_BOX, TD, TH } from "../shared/look";
import type { ChartingBoardConfig } from "../shared/ChartingBoard";
import { useChartingState } from "../shared/hooks/useChartingState";
import { usePlayTags } from "../shared/hooks/usePlayTags";
import PlayTagControls, { PlayTagBadges } from "../shared/PlayTagControls";
import type { PlayFacts } from "../../../lib/scouting/playTags";
import { pct } from "../shared/chartingTypes";
import { ROUTE_LABELS, ROUTE_TYPES as TREE_ROUTES } from "../shared/chartingConstants";
import RouteVariantPicker, { RouteVariantMark } from "../shared/RouteVariantPicker";
import { useRouteVariant } from "../shared/hooks/useRouteVariant";
import { isCountOnlyRoute, NOT_OPEN_SUB_ROUTES, routeVariantSpec } from "../../../lib/scouting/routeVariants";
import { RB_BACKFIELD_ROUTES, RB_ROUTE_RUN_DEFAULT, rbBucketFor, rbRouteOffered } from "../../../lib/scouting/rbRouteTree";
import { isRBBlock, isRBCarry, usualRBPlay, type UsualRBPlay } from "../../../lib/scouting/usualAlignment";
import RBPlayerCharts from "./RBPlayerCharts";
import PlayByPlayBar from "./PlayByPlayBar";
import { usePlayByPlay } from "./usePlayByPlay";
import { chartedSpans } from "../../../lib/scouting/gameCharted";
import { carryLine, runMarks, runTagValues, type CarryLine, type PbpQueue } from "../../../lib/scouting/playByPlay";
import { buildRBBaselines, computeRBAboveExpectedForPlays, isKnownRun } from "../../../lib/scouting/aboveExpected";
import { inSample, sampleSwitchFor, setAsideGameIds } from "../../../lib/scouting/sampleGames";
import type {
  Prospect,
  ProspectWithStats,
  ScoutingGame,
  RBPlay,
  RBFormation,
  RBRunType,
  RBRouteType,
  RouteType,
} from "../../../lib/types";

// A "run play" is a designed carry — excludes pass-block, run-block, decoy, and
// pure route plays. Single source of truth so the aggregate Run Att (footer) and
// the per-game Run Att / Suc% can't disagree (they previously used different sets).
const isRunPlay = (p: RBPlay): boolean =>
  p.run_type !== "pass_block" &&
  p.run_type !== "run_block" &&
  p.run_type !== "decoy" &&
  p.run_type !== "route";

// The play list's filter (the user, 2026-12-22): the kind of play as a whole, not which run it was.
type RBPlayKind = "carry" | "route" | "pass_block" | "run_block" | "decoy";
const RB_PLAY_KINDS: PlayKind<RBPlayKind>[] = [
  { key: "carry",      label: "Carries" },
  { key: "route",      label: "Routes" },
  { key: "pass_block", label: "Pass block" },
  { key: "run_block",  label: "Run block" },
  { key: "decoy",      label: "Decoy" },
];
const rbPlayKind = (p: RBPlay): RBPlayKind =>
  p.run_type === "route" || p.run_type === "pass_block" || p.run_type === "run_block" || p.run_type === "decoy" ? p.run_type : "carry";

const FORMATIONS: { key: RBFormation; label: string }[] = [
  { key: "gun",          label: "Gun" },
  { key: "pistol",       label: "Pistol" },
  { key: "under_center", label: "Under Center" },
];

// The three RB route buckets (rb_plays.route_type). Route labels only: the stored keys predate
// the 2026-10-07 rename (Mid Curl, Flats, Big Boy Route), so charted plays keep their route with
// no migration. `short` is the play-log tag. Other is not a catch-all: it is the old Big Boy
// Route, the hardest part of an RB's tree (everything a WR would run, plus wheels, angles and
// seams). The Receiving bucket scores it. Since migration 077 the board asks the route off the
// WR / TE tree instead and saves its bucket from it (lib/scouting/rbRouteTree.ts).
const ROUTE_TYPES: { key: RBRouteType; label: string; short: string }[] = [
  { key: "mid_curl",      label: "Curl/Screen",  short: "Curl/Scr" },
  { key: "flats",         label: "Flat/Options", short: "Flat/Opt" },
  { key: "big_boy_route", label: "Other",        short: "Other" },
];

const RB_CONFIG: ChartingBoardConfig = {
  positionLabel: "RB",
  accentColor: "green",
  rolePos: "RB",
};

interface RunTypeStat {
  attempts: number;
  successes: number;
  successPct: number | null;
  loadedBox: number;
  loadedBoxPct: number | null;
  loadedBoxSuccesses: number;
  loadedBoxSuccessPct: number | null;
}

function computeRunTypeStat(plays: RBPlay[]): RunTypeStat {
  const attempts = plays.length;
  const successes = plays.filter((p) => p.success === true).length;
  const lb = plays.filter((p) => p.loaded_box);
  return {
    attempts,
    successes,
    successPct: pct(successes, attempts),
    loadedBox: lb.length,
    loadedBoxPct: pct(lb.length, attempts),
    loadedBoxSuccesses: lb.filter((p) => p.success === true).length,
    loadedBoxSuccessPct: pct(lb.filter((p) => p.success === true).length, lb.length),
  };
}

function mergeRunTypeStats(a: RunTypeStat, b: RunTypeStat): RunTypeStat {
  const attempts = a.attempts + b.attempts;
  const successes = a.successes + b.successes;
  const lb = a.loadedBox + b.loadedBox;
  const lbSuc = a.loadedBoxSuccesses + b.loadedBoxSuccesses;
  return {
    attempts, successes, successPct: pct(successes, attempts),
    loadedBox: lb, loadedBoxPct: pct(lb, attempts),
    loadedBoxSuccesses: lbSuc, loadedBoxSuccessPct: pct(lbSuc, lb),
  };
}

// Success against his lines, unchanged from the board's first look (follow-up F5 kept them): 55%+ green, 40%+ gold,
// under red; with a loaded box, 50%+ green, else red.
const sucTone = (v: number | null) => v === null ? "text-ink-3" : v >= 55 ? "text-good" : v >= 40 ? "text-gold" : "text-bad";
const hardTone = (v: number | null) => v === null ? "text-ink-3" : v >= 50 ? "text-good" : "text-bad";

function StatRow({ label, s, indent }: { label: string; s: RunTypeStat; indent?: boolean }) {
  return (
    <tr className={ROW}>
      <td className={TD}>{indent ? <SubRowName>{label}</SubRowName> : <span className="font-semibold text-ink">{label}</span>}</td>
      <td className={`${TD} text-right tabular-nums`}>{s.attempts || "—"}</td>
      <td className={`${TD} text-right font-semibold tabular-nums ${sucTone(s.successPct)}`}>
        {s.successPct !== null ? `${s.successPct}%` : "—"}
      </td>
      <td className={`${TD} text-right tabular-nums`}>
        {s.loadedBox > 0 ? `${s.loadedBox}` : "—"}
        {s.loadedBoxPct !== null && <span className="ml-1 text-ink-3">({s.loadedBoxPct}%)</span>}
      </td>
      <td className={`${TD} text-right font-semibold tabular-nums ${hardTone(s.loadedBoxSuccessPct)}`}>
        {s.loadedBoxSuccessPct !== null ? `${s.loadedBoxSuccessPct}%` : "—"}
      </td>
    </tr>
  );
}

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
  leaguePlays: RBPlay[];
}

const DOWN_LABELS: Record<number, string> = { 1: "1st", 2: "2nd", 3: "3rd", 4: "4th" };

// The run schemes the per-game success rates are split by (Outside/Inside Zone, Outside/Inside Gap).
const RUN_TYPE_KEYS = ["outside_zone", "inside_zone", "outside_man_gap", "inside_man_gap"] as const;
const RUN_TYPE_LABELS: { key: typeof RUN_TYPE_KEYS[number]; label: string }[] = [
  { key: "outside_zone",    label: "Out Zone" },
  { key: "inside_zone",     label: "In Zone" },
  { key: "outside_man_gap", label: "Out Gap" },
  { key: "inside_man_gap",  label: "In Gap" },
];

export default function RBChartingBoard({ prospect, initialGameId, onBack, onDataChanged, overviewData, allProspects, allGames, leaguePlays }: Props) {
  // Position-specific play state
  const [plays, setPlays]                         = useState<RBPlay[]>([]);
  const [formation, setFormation]                 = useState<RBFormation>("gun");
  const [runType, setRunType]                     = useState<RBRunType>("outside_zone");
  const [success, setSuccess]                     = useState<boolean | null>(null);
  const [loadedBox, setLoadedBox]                 = useState(false);
  // Broken tackles and explosive runs aren't charted any more (2026-10-07):
  // PFF's missed tackles and 10+ yard runs score them. Old plays keep their
  // stored broken_tackle / explosive_play; new ones take the DB default.
  const [runStuff, setRunStuff]                   = useState(false);
  // A carry's line in the play-by-play, saved with it (migration 147): what the run gained, which he can
  // correct or type in ("" = not known), and the down and yards to go it was run on (the scorer's only).
  const [yards, setYards]                         = useState("");
  const [carrySpot, setCarrySpot]                 = useState<Pick<CarryLine, "down" | "distance"> | null>(null);
  // Split out wide at the snap: asked with the formation on every play, RB by default.
  const [alignedAsWr, setAlignedAsWr]             = useState(false);
  // The route off the WR / TE tree and its sub-route (migration 077). The bucket is
  // only set while editing a play charted before the tree, which may keep it.
  const [routeDetail, setRouteDetail]             = useState<RouteType | null>(null);
  const variant = useRouteVariant(null);
  const [rbRouteType, setRbRouteType]             = useState<RBRouteType | null>(null);
  const [rbWasOpen, setRbWasOpen]                 = useState(false);
  const [rbTargeted, setRbTargeted]               = useState(false);
  const [rbOutcome, setRbOutcome]                 = useState<"caught" | "drop" | "incomplete" | null>(null);
  const [playNotes, setPlayNotes]                 = useState("");
  const [savingPlay, setSavingPlay]               = useState(false);
  const [playError, setPlayError]                 = useState<string | null>(null);
  const [editingPlayId, setEditingPlayId]         = useState<string | null>(null);
  // The play-by-play play the form's marks came from (a queued carry, or a catch on a route); null = none.
  const [premarkId, setPremarkId]                 = useState<string | null>(null);
  const [pbpSeen, setPbpSeen]                     = useState("");
  // His usual play once it is counted (the ref below says whether it has been; this copy is the one the form
  // reads, since the form is also reset while rendering, where a ref can't be read).
  const [usualPlay, setUsualPlay]                 = useState<UsualRBPlay | null | undefined>(undefined);
  // His usual play (lib/scouting/usualAlignment.ts usualRBPlay: formation, alignment,
  // carry and its result), counted once from his plays when the board opens and
  // kept for every play while it stays open, like the WR / TE usual alignment
  // (the user, 2026-11-18); null = none charted, undefined = not loaded yet.
  const usual = useRef<UsualRBPlay | null | undefined>(undefined);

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

  // Load plays when games change (paginated past the 1000-row PostgREST cap).
  useEffect(() => {
    if (games.length === 0) return;
    const ids = games.map((g) => g.id);
    fetchAllRows<RBPlay>((from, to) =>
      supabase.from("rb_plays").select("*").in("game_id", ids).order("created_at").range(from, to)
    )
      .then((rows) => {
        setPlays(rows);
        if (usual.current === undefined) {
          const u = usualRBPlay(rows);
          usual.current = u;
          setUsualPlay(u);
          if (u) {
            setFormation(u.formation);
            setAlignedAsWr(u.alignedAsWr);
            if (u.runType) { setRunType(u.runType); setSuccess(u.success); }
          }
        }
      })
      .catch((err) => log.error("rb_plays load failed", { err: String(err) }));
  }, [games]);

  const gamePlays = useMemo(() => plays.filter((p) => p.game_id === selectedGameId), [plays, selectedGameId]);

  // Per-play tags (migration 062): new plays write all of them, an edit of an
  // older play writes none. Hit behind the line / missed read on carries,
  // broken tackle on a catch. (The loss reason on a failed pass block came off
  // 2026-12-29, playEra.ts.)
  const tags = usePlayTags("RB", selectedGameId, gamePlays);
  const isCarry = runType !== "pass_block" && runType !== "run_block" && runType !== "decoy" && runType !== "route";
  const tagFacts: PlayFacts = {
    run: isCarry,
    catch: runType === "route" && rbTargeted && rbOutcome === "caught",
  };
  const tagsMissing = tags.missing(tagFacts).length > 0;
  // Other has no default sub-route: it's picked before Log Play.
  const variantMissing = runType === "route" && variant.missing(routeDetail);
  // A route's bucket: from the tree route, or the one an older play was charted with.
  const routeBucket = routeDetail ? rbBucketFor(routeDetail, variant.value) : rbRouteType;

  // The game's play-by-play (the user, 2026-12-23): each carry opens marked from the scorer's line for it, his
  // next one in game order. A play charted as anything else leaves that carry waiting (pbpQueue).
  const matchedEvent = selectedGameId ? gameContext.contexts.get(selectedGameId)?.cfdGameId : null;
  const pbp = usePlayByPlay(prospect.name, selectedGameId, matchedEvent != null ? String(matchedEvent) : null);
  const { queueFor } = pbp;
  const queue = useMemo(() => queueFor(gamePlays), [queueFor, gamePlays]);
  // What the form is marked from has changed under it (another game, the play-by-play or his plays arriving,
  // on / off, who he is, a carry logged or deleted): a play not being edited starts again from it. React's
  // "adjust state when an input changes" pattern. Without a play-by-play nothing here ever resets the form.
  const markedFrom = `${pbp.key}|${queue?.nextRun?.id ?? ""}|${queue?.dueCatch?.id ?? ""}|${usualPlay !== undefined}`;
  if (markedFrom !== pbpSeen) {
    setPbpSeen(markedFrom);
    if (editingPlayId === null && (queue?.nextRun || premarkId)) resetPlayForm(queue);
  }

  // His sample: every game but an imported one he has set aside (sampleGames.ts).
  // The career numbers below read it; the per-game ones read every game.
  const sampleAside = useMemo(() => setAsideGameIds(games), [games]);
  const samplePlays = useMemo(() => inSample(plays, sampleAside), [plays, sampleAside]);
  const sampleGameCount = games.length - sampleAside.size;
  const sampleSwitch = useMemo(() => sampleSwitchFor("RB", games, plays, isKnownRun), [games, plays]);

  // ── Aggregate stats ───────────────────────────────────────────
  const stats = useMemo(() => {
    const plays = samplePlays;
    const runPlays = plays.filter(isRunPlay);
    // His route count reads every route run; the rates and the route breakdown read the graded ones: a count-only
    // sub-route (Love of the Game, routeVariants.ts COUNT_ONLY_SUB_ROUTES) is left out of them.
    const allRouteRuns = plays.filter((p) => p.run_type === "route");
    const routeRuns = allRouteRuns.filter((p) => !isCountOnlyRoute(p));
    const runAttempts = runPlays.length;

    // Formation breakdown (run plays only, not block/decoy/route plays)
    const formationStats = (["gun", "pistol", "under_center"] as RBFormation[]).reduce((acc, f) => {
      const fp = plays.filter((p) => p.formation === f && isRunPlay(p));
      const suc = fp.filter((p) => p.success === true).length;
      acc[f] = { attempts: fp.length, successes: suc, successPct: pct(suc, fp.length) };
      return acc;
    }, {} as Record<RBFormation, { attempts: number; successes: number; successPct: number | null }>);

    // Run type breakdown
    const outsideManGap = computeRunTypeStat(plays.filter((p) => p.run_type === "outside_man_gap"));
    const insideManGap  = computeRunTypeStat(plays.filter((p) => p.run_type === "inside_man_gap"));
    const outsideZone   = computeRunTypeStat(plays.filter((p) => p.run_type === "outside_zone"));
    const insideZone    = computeRunTypeStat(plays.filter((p) => p.run_type === "inside_zone"));
    const passBlock     = computeRunTypeStat(plays.filter((p) => p.run_type === "pass_block"));
    const runBlock      = computeRunTypeStat(plays.filter((p) => p.run_type === "run_block"));
    const decoyPlays    = plays.filter((p) => p.run_type === "decoy");
    const manGap        = mergeRunTypeStats(outsideManGap, insideManGap);
    const zoneAttempt   = mergeRunTypeStats(outsideZone, insideZone);

    // Post-play flag (% of run attempts only)
    const runStuff      = runPlays.filter((p) => p.run_stuff).length;

    // Route run stats
    const routeTargets  = routeRuns.filter((p) => p.targeted).length;
    const routeCatches  = routeRuns.filter((p) => p.targeted && p.success === true).length;
    const routeDrops    = routeRuns.filter((p) => p.targeted && p.success === false).length;
    const routeOpen     = routeRuns.filter((p) => p.was_open).length;

    // Route type breakdown: each bucket, with the tree routes saved in it under it
    // (migration 077, data collection only) and "Not split" for the routes charted
    // before the tree once any are split.
    type RouteRow = { routes: number; open: number; targets: number; catches: number };
    const routeRow = (rp: RBPlay[]): RouteRow => ({
      routes:  rp.length,
      open:    rp.filter((p) => p.was_open).length,
      targets: rp.filter((p) => p.targeted).length,
      catches: rp.filter((p) => p.targeted && p.success === true).length,
    });
    const routeByType = ROUTE_TYPES.map((r) => r.key).reduce((acc, rt) => {
      const rp = routeRuns.filter((p) => p.route_type === rt);
      const byTree = new Map<string, RBPlay[]>();
      for (const p of rp) {
        if (!p.route_detail) continue;
        const key = `${p.route_detail}|${p.route_variant ?? ""}`;
        byTree.set(key, [...(byTree.get(key) ?? []), p]);
      }
      const tree = [...byTree.entries()].map(([key, tp]) => {
        const spec = routeVariantSpec(tp[0].route_detail, tp[0].route_variant);
        const route = ROUTE_LABELS[tp[0].route_detail as RouteType];
        return { key, label: spec ? `${route} · ${spec.label}` : route, ...routeRow(tp) };
      }).sort((a, b) => b.routes - a.routes);
      const unsplit = rp.filter((p) => !p.route_detail);
      acc[rt] = { ...routeRow(rp), tree, unsplit: tree.length > 0 && unsplit.length > 0 ? routeRow(unsplit) : null };
      return acc;
    }, {} as Record<RBRouteType, RouteRow & { tree: (RouteRow & { key: string; label: string })[]; unsplit: RouteRow | null }>);

    return {
      totalPlays: plays.length,
      runAttempts,
      passBlockAttempts: passBlock.attempts,
      runBlockAttempts: runBlock.attempts,
      decoyAttempts: decoyPlays.length,
      routeAttempts: allRouteRuns.length,
      gradedRoutes: routeRuns.length,
      routeTargets,
      routeCatches,
      routeDrops,
      routeOpen,
      routeByType,
      formationStats,
      runTypes: { outsideManGap, insideManGap, outsideZone, insideZone, passBlock, runBlock },
      manGap,
      zoneAttempt,
      flags: {
        runStuff:      { count: runStuff,      pct: pct(runStuff,      runAttempts) },
      },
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

  // Per-game success rate by run scheme (RUN_TYPE_KEYS, above the component).
  const gameStats = useMemo(() => {
    const empty = () => Object.fromEntries(RUN_TYPE_KEYS.map((k) => [k, { count: 0, success: 0 }])) as Record<typeof RUN_TYPE_KEYS[number], { count: number; success: number }>;
    const map: Record<string, ReturnType<typeof empty>> = {};
    for (const p of plays) {
      if (!(RUN_TYPE_KEYS as readonly string[]).includes(p.run_type)) continue;
      const key = p.run_type as typeof RUN_TYPE_KEYS[number];
      if (!map[p.game_id]) map[p.game_id] = empty();
      map[p.game_id][key].count++;
      if (p.success === true) map[p.game_id][key].success++;
    }
    return map;
  }, [plays]);

  // Per-game SRAE (Success Rate Above Expected) — a quick "this game looked
  // good/bad" read. Deliberately ungated (no MIN_SAMPLE floor): single-game
  // samples are always small, that's expected here. The league baseline is
  // built once from leaguePlays (already fetched for the career badge) and
  // reused for every game.
  const rbBaselines = useMemo(() => buildRBBaselines(leaguePlays), [leaguePlays]);
  const perGameSrae = useMemo(() => {
    const map: Record<string, number | null> = {};
    for (const g of games) {
      const gp = plays.filter((p) => p.game_id === g.id);
      map[g.id] = computeRBAboveExpectedForPlays(gp, rbBaselines);
    }
    return map;
  }, [plays, games, rbBaselines]);

  // `q` = where the play-by-play stands for the play the form is about to hold. After a log, an edit or a delete
  // it is worked out from the new list of plays (the one on screen is a render behind).
  function resetPlayForm(q: PbpQueue | null = queue) {
    const run = q?.nextRun ?? null;
    const marks = run ? runMarks(run) : null;
    setEditingPlayId(null);
    setPremarkId(run?.id ?? null);
    tags.reset(marks ? runTagValues(marks) : undefined);
    // Each play starts on his usual play (usual), else Gun / RB / Outside Zone, no result; a queued carry of
    // the play-by-play then sets what it knows: the result, Run Stuff, its tags, and Gun when the scorer says so.
    setFormation(marks?.gun ? "gun" : usualPlay?.formation ?? "gun");
    setRunType(usualPlay?.runType ?? "outside_zone");
    setSuccess(marks ? marks.success : usualPlay?.runType ? usualPlay.success : null);
    setLoadedBox(false);
    setRunStuff(marks ? marks.runStuff : false);
    takeLine(run ? carryLine(run) : null);
    setAlignedAsWr(usualPlay?.alignedAsWr ?? false);
    setRouteDetail(null);
    variant.reset(null);
    setRbRouteType(null);
    setRbWasOpen(false);
    setRbTargeted(false);
    setRbOutcome(null);
    setPlayNotes("");
  }

  // The form's line: a queued carry's, a carry being edited's, or none.
  function takeLine(line: { down?: number | null; distance?: number | null; yards?: number | null } | null) {
    setYards(line?.yards != null ? String(line.yards) : "");
    setCarrySpot(line?.down != null && line.distance != null ? { down: line.down, distance: line.distance } : null);
  }

  // What a play saves of it: a carry its line (yards as typed, when they are a whole number a run can gain),
  // anything else nothing.
  function linePayload(carry: boolean): { down: number | null; distance: number | null; yards: number | null } {
    const typed = yards.trim() === "" ? null : Number(yards);
    const gained = typed != null && Number.isInteger(typed) && typed >= -99 && typed <= 100 ? typed : null;
    return carry
      ? { down: carrySpot?.down ?? null, distance: carrySpot?.distance ?? null, yards: gained }
      : { down: null, distance: null, yards: null };
  }

  // Split out wide offers the whole WR / TE tree; back in the backfield, a route
  // only a WR-aligned back runs is cleared.
  function pickAlignment(wide: boolean) {
    setAlignedAsWr(wide);
    if (routeDetail && !rbRouteOffered(routeDetail, wide)) {
      setRouteDetail(null);
      variant.reset(null);
    }
  }

  // Switching kind of play (carry, block, anything else) picks that kind's
  // starting result: a carry his usual carry result, a block Success (the user,
  // 2026-11-19), a decoy none. Within a kind (carry to carry, Pass Block to Run
  // Block) the result already picked stays.
  function pickRunType(rt: RBRunType) {
    const kind = (t: RBRunType) => (isRBCarry(t) ? "carry" : isRBBlock(t) ? "block" : "other");
    if (kind(rt) !== kind(runType)) {
      const run = editingPlayId === null && isRBCarry(rt) ? queue?.nextRun ?? null : null;
      if (run) markCarry(run);
      else {
        setSuccess(isRBCarry(rt) ? usualPlay?.success ?? null : isRBBlock(rt) ? true : null);
        dropCarryMarks();
      }
    }
    setRunType(rt);
  }

  // A play switched to a carry takes the queued carry's marks (they were dropped when it was switched away).
  function markCarry(run: NonNullable<PbpQueue["nextRun"]>) {
    const marks = runMarks(run);
    setSuccess(marks.success);
    setRunStuff(marks.runStuff);
    for (const [column, value] of Object.entries(runTagValues(marks))) tags.set(column, value);
    if (marks.gun) setFormation("gun");
    takeLine(carryLine(run));
    setPremarkId(run.id);
  }

  // The form is no longer the queued carry (he switched it to a block, a route or a decoy): that carry's
  // situation isn't this play's, so its marks come off and wait for his next carry (the user, 2026-12-23).
  function dropCarryMarks() {
    if (premarkId === null || premarkId !== queue?.nextRun?.id) return;
    for (const column of Object.keys(runTagValues(runMarks(queue.nextRun)))) tags.set(column, false);
    setRunStuff(false);
    takeLine(null);
    setPremarkId(null);
  }

  // Route Run starts on Flat · True Flat, open (RB_ROUTE_RUN_DEFAULT), when no
  // route is picked yet; coming back to it keeps the picks. Re-clicking it is a no-op.
  function pickRouteRun() {
    if (runType === "route") return;
    setRunType("route");
    setSuccess(null);
    setRbOutcome(null);
    if (!routeDetail && !rbRouteType) {
      setRouteDetail(RB_ROUTE_RUN_DEFAULT.route);
      variant.reset(RB_ROUTE_RUN_DEFAULT.route);
      setRbWasOpen(RB_ROUTE_RUN_DEFAULT.open);
    }
    if (editingPlayId !== null) return;
    dropCarryMarks();
    // A catch of his comes before his next carry: this route may be it, so it starts as Targeted, Caught.
    const due = queue?.dueCatch;
    if (due) {
      setRbTargeted(true);
      setRbOutcome("caught");
      setPremarkId(due.id);
    }
  }

  // Clicking the route already on clears it. Touching the tree replaces an older
  // play's bucket.
  function pickTreeRoute(rt: RouteType) {
    const next = routeDetail === rt ? null : rt;
    variant.pickRoute(next, routeDetail);
    setRouteDetail(next);
    setRbRouteType(null);
  }

  async function logPlay() {
    if (!selectedGameId) return;
    const isRoute = runType === "route";
    const isDecoy = runType === "decoy";
    const isBlockPlay = runType === "pass_block" || runType === "run_block";
    // decoy needs no success; everything else does
    if (!isRoute && !isDecoy && success === null) return;
    if (tagsMissing || variantMissing) return;
    setPlayError(null);
    setSavingPlay(true);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setPlayError("Not logged in."); setSavingPlay(false); return; }
    const { data, error } = await supabase.from("rb_plays").insert({
      user_id: user.id, game_id: selectedGameId,
      formation, run_type: runType,
      success: isRoute ? (rbTargeted ? (rbOutcome === "caught" ? true : rbOutcome === "drop" ? false : null) : null) : isDecoy ? null : success,
      targeted: isRoute ? rbTargeted : false,
      // Every play from migration 077 on, not only routes.
      aligned_as_wr: alignedAsWr,
      route_type: isRoute ? (routeBucket ?? null) : null,
      route_detail: isRoute ? routeDetail : null,
      route_variant: isRoute && routeDetail ? variant.value : null,
      was_open: isRoute ? rbWasOpen : false,
      loaded_box: (isRoute || isBlockPlay || isDecoy) ? false : loadedBox,
      // Unblocked defender isn't charted since 2026-12-24 (the user): a new play takes the column's default (false).
      run_stuff: (isRoute || isBlockPlay || isDecoy) ? false : runStuff,
      ...linePayload(isCarry),
      ...tags.payload(tagFacts),
      play_notes: playNotes || null,
    }).select().single();
    if (error) { setPlayError(error.message); }
    else if (data) {
      setPlays((prev) => [...prev, data as RBPlay]);
      resetPlayForm(pbp.queueFor([...gamePlays, data as RBPlay]));
      cs.markDataDirty();
    }
    setSavingPlay(false);
  }

  function startEditPlay(pl: RBPlay) {
    setEditingPlayId(pl.id);
    setPremarkId(null);
    tags.startEdit(pl, {
      run: pl.run_type !== "pass_block" && pl.run_type !== "run_block" && pl.run_type !== "decoy" && pl.run_type !== "route",
      catch: pl.run_type === "route" && pl.targeted === true && pl.success === true,
    });
    setFormation(pl.formation);
    setRunType(pl.run_type);
    setSuccess(pl.run_type !== "route" ? pl.success : null);
    setLoadedBox(pl.loaded_box ?? false);
    setRunStuff(pl.run_stuff ?? false);
    takeLine(pl);
    setAlignedAsWr(pl.aligned_as_wr ?? false);
    setRouteDetail(pl.route_detail ?? null);
    if (pl.route_detail) variant.startEdit(pl.route_variant);
    else variant.reset(null);
    setRbRouteType(pl.route_type ?? null);
    setRbWasOpen(pl.was_open ?? false);
    setRbTargeted(pl.targeted ?? false);
    setRbOutcome(
      pl.run_type === "route" && pl.targeted
        ? pl.success === true ? "caught" : pl.success === false ? "drop" : "incomplete"
        : null
    );
    setPlayNotes(pl.play_notes ?? "");
  }

  async function saveEditedPlay() {
    if (!editingPlayId) return;
    const isRoute = runType === "route";
    const isDecoy = runType === "decoy";
    const isBlockPlay = runType === "pass_block" || runType === "run_block";
    if (!isRoute && !isDecoy && success === null) return;
    if (tagsMissing || variantMissing) return;
    setPlayError(null);
    setSavingPlay(true);
    const { data, error } = await supabase.from("rb_plays").update({
      formation, run_type: runType,
      success: isRoute ? (rbTargeted ? (rbOutcome === "caught" ? true : rbOutcome === "drop" ? false : null) : null) : isDecoy ? null : success,
      targeted: isRoute ? rbTargeted : false,
      aligned_as_wr: alignedAsWr,
      // An older route left off the tree keeps the bucket it was charted with.
      route_type: isRoute ? (routeBucket ?? null) : null,
      route_detail: isRoute ? routeDetail : null,
      route_variant: isRoute && routeDetail ? variant.value : null,
      was_open: isRoute ? rbWasOpen : false,
      loaded_box: (isRoute || isBlockPlay || isDecoy) ? false : loadedBox,
      // An old carry keeps its stored broken tackle / explosive / unblocked defender (none is charted any more);
      // a play edited into a non-carry clears them (they were only ever on carries).
      ...((isRoute || isBlockPlay || isDecoy) ? { broken_tackle: false, explosive_play: false, unblocked_defender: false } : {}),
      run_stuff: (isRoute || isBlockPlay || isDecoy) ? false : runStuff,
      // A carry keeps its line (the yards as they now read); a play edited into a non-carry loses it.
      ...linePayload(isCarry),
      // No tag columns at all when the play predates the tags.
      ...tags.payload(tagFacts),
      play_notes: playNotes || null,
    }).eq("id", editingPlayId).select().single();
    if (error) { setPlayError(error.message); }
    else if (data) {
      setPlays((prev) => prev.map((p) => p.id === editingPlayId ? (data as RBPlay) : p));
      resetPlayForm(pbp.queueFor(gamePlays.map((p) => p.id === editingPlayId ? (data as RBPlay) : p)));
      cs.markDataDirty();
    }
    setSavingPlay(false);
  }

  async function deletePlay(id: string) {
    if (editingPlayId === id) resetPlayForm();
    const { error } = await supabase.from("rb_plays").delete().eq("id", id);
    if (error) {
      log.error("rb_plays delete failed", { err: error.message });
      setPlayError("Couldn't delete that play — please try again.");
      return;
    }
    setPlays((prev) => prev.filter((p) => p.id !== id));
    // A deleted carry (or catch) moves the play-by-play back to it: a form not mid-edit is marked from there.
    const left = gamePlays.filter((p) => p.id !== id);
    const before = queue, after = pbp.queueFor(left);
    const moved = before?.nextRun?.id !== after?.nextRun?.id || before?.dueCatch?.id !== after?.dueCatch?.id;
    if (moved && (editingPlayId === null || editingPlayId === id)) resetPlayForm(after);
    cs.markDataDirty();
  }

  // Skip: the queued carry isn't on the tape. Back: the form is a carry ahead of it.
  function stepQueue(by: 1 | -1) {
    const next = pbp.skip + by;
    pbp.setSkip(next);
    if (editingPlayId === null) resetPlayForm(pbp.queueFor(gamePlays, next));
  }

  return (
    <ChartingBoard
      prospect={prospect}
      config={RB_CONFIG}
      overviewData={overviewData}
      gamePlayCounts={gamePlayCounts} gameCharted={gameCharted}
      tab={tab} games={games} selectedGameId={selectedGameId} loading={loading}
      showAddGame={showAddGame} newGame={newGame} savingGame={savingGame} gameError={gameError}
      editBio={editBio} bio={bio} savingBio={savingBio}
      onBack={onBack}
      onTabChange={onTabChange} onSelectGame={onSelectGame} onToggleAddGame={onToggleAddGame}
      onNewGameChange={onNewGameChange} onAddGame={onAddGame} onDeleteGame={onDeleteGame} onUpdateGame={onUpdateGame}
      onToggleEditBio={onToggleEditBio} onBioChange={onBioChange} onSaveBio={onSaveBio}
      sampleSwitch={sampleSwitch} onSetCountInSample={cs.onSetCountInSample} sampleError={cs.sampleError}
      // A recharted game's pre-marks start from its first carry again (the bar's skipped count is per game).
      onRechartGame={async (id) => { if (await cs.onRechartGame(id)) pbp.resetSkip(id); }}
      renderGameBadge={(g) => {
        const rs = gameStats[g.id];
        const hasStats = !!rs && RUN_TYPE_KEYS.some((k) => rs[k].count > 0);
        const srae = signed(perGameSrae[g.id] ?? null);
        return (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {hasStats && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 whitespace-nowrap text-[12px]">
                {RUN_TYPE_LABELS.map(({ key, label }) => {
                  const s = rs![key];
                  return (
                    <div key={key} className="flex flex-col items-center">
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
            <div className={`flex-shrink-0 whitespace-nowrap text-[12px] font-semibold ${srae.tone === "good" ? "text-good" : srae.tone === "bad" ? "text-bad" : "text-ink-3"}`}>
              SRAE {srae.text}
            </div>
            <div className="flex-shrink-0 text-[12px] tabular-nums text-ink-2">{gamePlayCounts[g.id] ?? 0}pl</div>
          </div>
        );
      }}
      renderHeaderStats={() => (
        <>
          <div>{stats.totalPlays} plays · {sampleGameCount} games</div>
          <div className="text-ink-2">{stats.runAttempts} runs · {stats.routeAttempts} routes</div>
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
                { label: "Run Attempts", value: stats.runAttempts },
                { label: "Pass Block", value: stats.passBlockAttempts },
                { label: "Run Block", value: stats.runBlockAttempts },
                { label: "Decoy", value: stats.decoyAttempts },
                { label: "Games", value: games.length },
              ]} />
              {stats.routeAttempts > 0 && (
                <StatTiles label="His routes" stats={[
                  { label: "Routes", value: stats.routeAttempts },
                  { label: "Open", value: stats.routeOpen },
                  { label: "Targeted", value: stats.routeTargets },
                  { label: "Catches", value: stats.routeCatches },
                ]} />
              )}

              <SectionCard id="rb-formation" title="Formation Breakdown" note="Run plays only. Success 55%+ green, 40%+ gold, under 40% red.">
                <div className={TABLE_BOX}>
                  <table className={TABLE}>
                    <thead>
                      <tr className={HEAD_ROW}>
                        <th className={TH}>Formation</th>
                        <th className={`${TH} text-right`}>Att</th>
                        <th className={`${TH} text-right`}>Suc</th>
                        <th className={`${TH} text-right`}>Suc%</th>
                      </tr>
                    </thead>
                    <tbody>
                      {FORMATIONS.map(({ key, label }) => {
                        const f = stats.formationStats[key];
                        return (
                          <tr key={key} className={ROW}>
                            <td className={`${TD} font-semibold text-ink`}>{label}</td>
                            <td className={`${TD} text-right tabular-nums`}>{f.attempts || "—"}</td>
                            <td className={`${TD} text-right tabular-nums`}>{f.successes || "—"}</td>
                            <td className={`${TD} text-right font-semibold tabular-nums ${sucTone(f.successPct)}`}>
                              {f.successPct !== null ? `${f.successPct}%` : "—"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </SectionCard>

              <SectionCard id="rb-run-types" title="Run Type Breakdown"
                note="LB = Loaded Box · Suc% = success / attempts. With a loaded box, 50%+ is green.">
                <div className={TABLE_BOX}>
                  <table className={`${TABLE} min-w-[460px]`}>
                    <thead>
                      <tr className={HEAD_ROW}>
                        <th className={TH}>Run Type</th>
                        <th className={`${TH} text-right`}>Att</th>
                        <th className={`${TH} text-right`}>Suc%</th>
                        <th className={`${TH} border-l border-line text-right`}>LB (n%)</th>
                        <th className={`${TH} text-right`}>LB Suc%</th>
                      </tr>
                    </thead>
                    <tbody>
                      <StatRow label="Man Gap"         s={stats.manGap} />
                      <StatRow label="Outside Man Gap" s={stats.runTypes.outsideManGap} indent />
                      <StatRow label="Inside Man Gap"  s={stats.runTypes.insideManGap}  indent />
                      <StatRow label="Zone Attempt"    s={stats.zoneAttempt} />
                      <StatRow label="Outside Zone"    s={stats.runTypes.outsideZone} indent />
                      <StatRow label="Inside Zone"     s={stats.runTypes.insideZone}  indent />
                      <StatRow label="Pass Block"      s={stats.runTypes.passBlock} />
                      <StatRow label="Run Block"       s={stats.runTypes.runBlock} />
                    </tbody>
                  </table>
                </div>
              </SectionCard>

              {/* Route Type Breakdown */}
              {stats.routeAttempts > 0 && (
                <SectionCard id="rb-routes" title="Route Type Breakdown" note="Each bucket, with the tree routes saved in it under it.">
                  <div className={TABLE_BOX}>
                    <table className={TABLE}>
                      <thead>
                        <tr className={HEAD_ROW}>
                          <th className={TH}>Route</th>
                          <th className={`${TH} text-right`}>Routes</th>
                          <th className={`${TH} text-right`}>Open</th>
                          <th className={`${TH} text-right`}>Targeted</th>
                          <th className={`${TH} text-right`}>Catches</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ROUTE_TYPES.map(({ key, label }) => {
                          const r = stats.routeByType[key];
                          const catchPct = r.targets > 0 ? ((r.catches / r.targets) * 100).toFixed(0) : null;
                          // Tree routes saved in this bucket (data collection only), then "Not split".
                          const subRows = [
                            ...r.tree.map((t) => ({ key: t.key, label: t.label, row: t })),
                            ...(r.unsplit ? [{ key: "unsplit", label: "Not split", row: r.unsplit }] : []),
                          ];
                          return (
                            <Fragment key={key}>
                            <tr className={ROW}>
                              <td className={`${TD} font-semibold text-ink`}>{label}</td>
                              <td className={`${TD} text-right tabular-nums`}>{r.routes || "—"}</td>
                              <td className={`${TD} text-right tabular-nums`}>{r.open > 0 ? r.open : "—"}</td>
                              <td className={`${TD} text-right tabular-nums`}>{r.targets > 0 ? r.targets : "—"}</td>
                              <td className={`${TD} text-right tabular-nums`}>
                                {r.catches > 0 ? (
                                  <span className="font-semibold text-ink">
                                    {r.catches}
                                    {catchPct !== null && <span className="ml-1 font-normal text-ink-3">({catchPct}%)</span>}
                                  </span>
                                ) : "—"}
                              </td>
                            </tr>
                            {subRows.map(({ key: sk, label: sl, row }) => (
                              <tr key={`${key}-${sk}`} className={ROW}>
                                <td className={TD}><SubRowName>{sl}</SubRowName></td>
                                <td className={`${TD} text-right tabular-nums`}>{row.routes}</td>
                                <td className={`${TD} text-right tabular-nums`}>{row.open || "—"}</td>
                                <td className={`${TD} text-right tabular-nums`}>{row.targets || "—"}</td>
                                <td className={`${TD} text-right tabular-nums`}>{row.catches || "—"}</td>
                              </tr>
                            ))}
                            </Fragment>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="border-t border-line-strong font-semibold text-ink">
                          <td className={TD}>Total</td>
                          <td className={`${TD} text-right tabular-nums`}>{stats.gradedRoutes}</td>
                          <td className={`${TD} text-right tabular-nums`}>{stats.routeOpen > 0 ? stats.routeOpen : "—"}</td>
                          <td className={`${TD} text-right tabular-nums`}>{stats.routeTargets > 0 ? stats.routeTargets : "—"}</td>
                          <td className={`${TD} text-right tabular-nums`}>{stats.routeCatches > 0 ? stats.routeCatches : "—"}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </SectionCard>
              )}

              {/* Play outcome flag */}
              {stats.runAttempts > 0 && (
                <SectionCard id="rb-flags" title="Play Outcome Flags" count={`% of ${stats.runAttempts} run attempts`}>
                  <div className="flex flex-wrap items-center gap-x-8 gap-y-3 border-t border-line px-4 py-4">
                    <div>
                      <div className={LABEL}>Run Stuff</div>
                      <div className="mt-1 font-display text-[28px] font-bold leading-none tabular-nums text-ink">{stats.flags.runStuff.count}</div>
                      <div className="mt-1 text-[12px] text-ink-3">{stats.flags.runStuff.pct !== null ? `${stats.flags.runStuff.pct}%` : "—"}</div>
                    </div>
                    <p className={`max-w-xl ${BLURB}`}>
                      Broken tackles and explosive runs come from PFF (missed tackles, 10+ and 15+ yard runs): see the PFF columns on the Games tab.
                    </p>
                  </div>
                </SectionCard>
              )}

              {/* Play Notes */}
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
            <PlayByPlayBar pbp={pbp} queue={queue} carryForm={isCarry} routeForm={runType === "route"}
              editing={editingPlayId !== null} onStep={stepQueue} />

            {/* The user's charting order (2026-10-23): situation, alignment, play type, what he did, what happened. */}
            <PlayTagControls tags={tags} facts={tagFacts} part="situation" accent="green" />

            {/* Alignment: formation, and split out wide (every play, RB by default) */}
            <ChoicePair>
              <ChoiceRow label="Formation" wrap={false}>
                {FORMATIONS.map((f) => (
                  <Choice key={f.key} on={formation === f.key} onClick={() => setFormation(f.key)}>{f.label}</Choice>
                ))}
              </ChoiceRow>
              <ChoiceRow label="Aligned at Snap" wrap={false}>
                <Choice on={!alignedAsWr} onClick={() => pickAlignment(false)}>RB</Choice>
                <Choice on={alignedAsWr} onClick={() => pickAlignment(true)}>WR Split Out</Choice>
              </ChoiceRow>
            </ChoicePair>

            {/* Play Type: run plays and pass plays in their own boxes, one click either way */}
            <div>
              <div className={`mb-2 ${LABEL}`}>Play Type</div>
              <div className="grid grid-cols-1 gap-2 lg:grid-cols-[2fr_1fr]">
                <div className="space-y-2 rounded-[12px] border border-line bg-ground/60 p-2.5">
                  <div className="text-[12px] font-semibold text-ink-2">Run Play</div>
                  <div className="flex flex-wrap gap-2">
                    <div className="min-w-[10rem] flex-1">
                      <div className="mb-1 text-[12px] text-ink-3">Man Gap</div>
                      <div className="flex gap-1.5">
                        {(["outside_man_gap", "inside_man_gap"] as RBRunType[]).map((rt) => (
                          <Choice key={rt} dense on={runType === rt} onClick={() => pickRunType(rt)}>
                            {rt === "outside_man_gap" ? "Outside" : "Inside"}
                          </Choice>
                        ))}
                      </div>
                    </div>
                    <div className="min-w-[10rem] flex-1">
                      <div className="mb-1 text-[12px] text-ink-3">Zone</div>
                      <div className="flex gap-1.5">
                        {(["outside_zone", "inside_zone"] as RBRunType[]).map((rt) => (
                          <Choice key={rt} dense on={runType === rt} onClick={() => pickRunType(rt)}>
                            {rt === "outside_zone" ? "Outside" : "Inside"}
                          </Choice>
                        ))}
                      </div>
                    </div>
                  </div>
                  <Choice dense on={runType === "run_block"} className="w-full" onClick={() => pickRunType("run_block")}>Run Block</Choice>
                </div>
                <div className="flex flex-col gap-2 rounded-[12px] border border-line bg-ground/60 p-2.5">
                  <div className="text-[12px] font-semibold text-ink-2">Pass Play</div>
                  <div className="flex gap-1.5">
                    <Choice dense on={runType === "route"} onClick={pickRouteRun}>Route Run</Choice>
                    <Choice dense on={runType === "pass_block"} onClick={() => pickRunType("pass_block")}>Pass Block</Choice>
                  </div>
                </div>
              </div>
              <Choice dense on={runType === "decoy"} tone="mid" className="mt-2 w-full" onClick={() => pickRunType("decoy")}>Decoy</Choice>
            </div>

            {/* Route play UI */}
            {runType === "route" ? (
              <LoggerPanel title="Route Run Options">
                {/* The route off the WR / TE tree: the backfield routes, or every route split out wide. */}
                <div>
                  <ChoiceRow label="Route" hint={alignedAsWr ? "split out wide: full route tree" : "from the backfield"}>
                    {(alignedAsWr ? TREE_ROUTES : RB_BACKFIELD_ROUTES).map((rt) => (
                      <Choice key={rt} dense on={routeDetail === rt} onClick={() => pickTreeRoute(rt)}>
                        {ROUTE_LABELS[rt]}
                      </Choice>
                    ))}
                  </ChoiceRow>
                  <RouteVariantPicker route={routeDetail} variant={variant} board="RB" accent="green"
                    onPick={(key) => { if (NOT_OPEN_SUB_ROUTES.has(key)) setRbWasOpen(false); }} />
                  {!routeDetail && rbRouteType && (
                    <div className="mt-2 text-[12px] text-ink-3">
                      Charted before the route tree as {ROUTE_TYPES.find((r) => r.key === rbRouteType)?.label}. Pick a route to replace it, or leave it.
                    </div>
                  )}
                </div>
                <ChoicePair three={rbTargeted}>
                  <ChoiceRow label="Open on Play?" wrap={false}>
                    <Choice on={rbWasOpen} onClick={() => setRbWasOpen(true)}>Yes</Choice>
                    <Choice on={!rbWasOpen} tone="bad" onClick={() => setRbWasOpen(false)}>No</Choice>
                  </ChoiceRow>
                  <ChoiceRow label="Targeted?" wrap={false}>
                    <Choice on={rbTargeted} onClick={() => setRbTargeted(true)}>Yes</Choice>
                    <Choice on={!rbTargeted} tone="bad" onClick={() => { setRbTargeted(false); setRbOutcome(null); }}>No</Choice>
                  </ChoiceRow>
                  {rbTargeted && (
                    <ChoiceRow label="Outcome" wrap={false} needed={rbOutcome === null}>
                      <Choice on={rbOutcome === "caught"} onClick={() => setRbOutcome("caught")}>Caught ✓</Choice>
                      <Choice on={rbOutcome === "drop"} tone="bad" onClick={() => setRbOutcome("drop")}>Drop ✗</Choice>
                      <Choice on={rbOutcome === "incomplete"} tone="bad" onClick={() => setRbOutcome("incomplete")}>Incomplete</Choice>
                    </ChoiceRow>
                  )}
                </ChoicePair>
                <PlayTagControls tags={tags} facts={tagFacts} part="play" step="catch" accent="green" />
              </LoggerPanel>
            ) : runType === "pass_block" || runType === "run_block" ? (
              /* Pass Block / Run Block — Success/Fail. Both count as one blocking rate (chartedComponents.ts RB_BLOCKING). */
              <ChoiceRow label="Result" wrap={false} needed={success === null}>
                <Choice on={success === true} className="!h-12" onClick={() => setSuccess(true)}>✓ SUCCESS</Choice>
                <Choice on={success === false} tone="bad" className="!h-12" onClick={() => setSuccess(false)}>✗ FAIL</Choice>
              </ChoiceRow>
            ) : runType === "decoy" ? (
              <LoggerNote>Decoy — no additional options. Click Log Play to record.</LoggerNote>
            ) : (
              <>
                {/* Context toggles — run plays only */}
                {/* Unblocked Defender? sat beside it until 2026-12-24 (the user took the mark out as a whole). */}
                <ChoiceRow label="Loaded Box?" wrap={false}>
                  <Choice on={loadedBox} tone="mid" onClick={() => setLoadedBox(true)}>Yes</Choice>
                  <Choice on={!loadedBox} onClick={() => setLoadedBox(false)}>No</Choice>
                </ChoiceRow>

                {/* Success / Fail */}
                <ChoiceRow label="Result" wrap={false} needed={success === null}>
                  <Choice on={success === true} className="!h-12" onClick={() => { setSuccess(true); setRunStuff(false); }}>✓ SUCCESS</Choice>
                  <Choice on={success === false} tone="bad" className="!h-12" onClick={() => setSuccess(false)}>✗ FAIL</Choice>
                </ChoiceRow>

                {/* What the run gained: the play-by-play's line fills it, and it is his to correct. For yards per carry. */}
                <label className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className={LABEL}>Yards gained</span>
                  <input type="number" inputMode="numeric" step={1} min={-99} max={100} aria-label="Yards gained" className={`${FIELD_SM} w-20 tabular-nums`}
                    value={yards} onChange={(e) => setYards(e.target.value)} placeholder="—" />
                  <span className="text-[12px] text-ink-3">
                    {carrySpot ? `${DOWN_LABELS[carrySpot.down] ?? `Down ${carrySpot.down}`} & ${carrySpot.distance} in the play-by-play` : "Not known: left out of his yards per carry"}
                  </span>
                </label>

                {/* Post-play flags, then the carry's tags (hit behind the line, missed read) */}
                <div className="space-y-2">
                  <ChoiceRow label="Play Flags" hint="select if yes" wrap={false}>
                    {/* A stuffed run is always a Fail (the user, 2026-11-19): checking it flips the result. */}
                    <Choice on={runStuff} tone="bad" dense onClick={() => { if (!runStuff) setSuccess(false); setRunStuff(!runStuff); }}>
                      Run Stuff
                    </Choice>
                  </ChoiceRow>
                  <PlayTagControls tags={tags} facts={tagFacts} part="play" step="run" accent="green" />
                </div>
              </>
            )}

            <PlayTagControls tags={tags} facts={tagFacts} part="play" accent="green" />

            <LogRow editing={editingPlayId !== null} onCancelEdit={() => resetPlayForm()} note={playNotes} onNote={setPlayNotes}
              saving={savingPlay} onLog={logPlay} onSaveEdit={saveEditedPlay} error={playError}
              disabled={savingPlay || (runType !== "route" && runType !== "decoy" && success === null) || (runType === "route" && rbTargeted && rbOutcome === null) || tagsMissing || variantMissing} />

            {/* Recent plays */}
            {gamePlays.length > 0 && (
              <PlayList key={sg.id} plays={gamePlays} kinds={RB_PLAY_KINDS} kindOf={rbPlayKind}>
                {(pl, n) => {
                  const rtLabel: Record<RBRunType, string> = {
                    outside_man_gap: "OG", inside_man_gap: "IG",
                    outside_zone: "OZ", inside_zone: "IZ",
                    pass_block: "PB", run_block: "RB", decoy: "DCY", route: "Route",
                  };
                  const fLabel: Record<RBFormation, string> = { gun: "Gun", pistol: "Pst", under_center: "UC" };
                  const isRoute = pl.run_type === "route";
                  return (
                    <div key={pl.id} className={playRowClass(editingPlayId === pl.id)}>
                      <span className="w-5 flex-shrink-0 tabular-nums text-ink-3">{n}</span>
                      <span>{fLabel[pl.formation]}</span>
                      {pl.aligned_as_wr && <span className="text-ink-3" title="Split out wide">WR</span>}
                      <span className="font-semibold text-ink">{rtLabel[pl.run_type]}</span>
                      {isRoute ? (
                        <>
                          {pl.route_detail ? (
                            <>
                              <span className="text-ink" title={`Saved as ${ROUTE_TYPES.find((r) => r.key === pl.route_type)?.label ?? "no bucket"}`}>
                                {ROUTE_LABELS[pl.route_detail]}
                              </span>
                              <RouteVariantMark route={pl.route_detail} variant={pl.route_variant} />
                            </>
                          ) : pl.route_type && (
                            <span className="text-[12px] text-ink">
                              {ROUTE_TYPES.find((r) => r.key === pl.route_type)?.short}
                            </span>
                          )}
                          {pl.was_open && <span className="text-good">Open</span>}
                          {pl.targeted
                            ? pl.success === true ? <span className="text-good">✓</span>
                              : pl.success === false ? <span className="text-bad">Drop</span>
                              : <span>Inc</span>
                            : <span className="text-ink-3">—</span>}
                        </>
                      ) : (
                        <>
                          {pl.loaded_box && <span className="text-gold">LB</span>}
                          <span className={pl.success ? "text-good" : "text-bad"}>{pl.success ? "✓" : "✗"}</span>
                          {pl.yards != null && <span className="tabular-nums text-ink-2" title="Yards gained">{pl.yards} yd</span>}
                          {pl.broken_tackle && <span>BT</span>}
                          {pl.explosive_play && <span className="text-good">EXP</span>}
                          {pl.run_stuff && <span className="text-bad">STF</span>}
                        </>
                      )}
                      <PlayTagBadges play={pl} position="RB" />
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
            <SectionCard id="rb-games" title="Games" count={games.length} note={<PffLogBar log={pff} gameCount={games.length} />}>
              <div className={TABLE_BOX}>
                <table className={TABLE}>
                  <thead>
                    <tr className={HEAD_ROW}>
                      <th className={TH}>Season</th>
                      <th className={TH}>Opponent</th>
                      <th className={TH}>Type</th>
                      <th className={`${TH} text-right`}>Plays</th>
                      <th className={`${TH} text-right`}>Run Att</th>
                      <th className={`${TH} text-right`}>Routes</th>
                      <th className={`${TH} text-right`}>Suc%</th>
                      <PffLogHeaders pos="RB" />
                    </tr>
                  </thead>
                  <tbody>
                    {games.map((g) => {
                      const gPlays = plays.filter((p) => p.game_id === g.id);
                      const runs = gPlays.filter(isRunPlay);
                      const routes = gPlays.filter((p) => p.run_type === "route");
                      const suc = runs.filter((p) => p.success === true).length;
                      const sucPct = runs.length > 0 ? Number(((suc / runs.length) * 100).toFixed(0)) : null;
                      return (
                        <tr key={g.id} className={ROW}>
                          <td className={`${TD} tabular-nums`}>{g.season_year}</td>
                          <td className={`${TD} font-semibold text-ink`}>{g.opponent}<SetAsideMark game={g} /></td>
                          <td className={`${TD} capitalize text-ink-3`}>{g.game_type}</td>
                          <td className={`${TD} text-right tabular-nums`}>{gPlays.length}</td>
                          <td className={`${TD} text-right tabular-nums`}>{runs.length}</td>
                          <td className={`${TD} text-right tabular-nums ${routes.length > 0 ? "" : "text-ink-3"}`}>{routes.length > 0 ? routes.length : "—"}</td>
                          <td className={`${TD} text-right font-semibold tabular-nums ${sucTone(sucPct)}`}>
                            {sucPct !== null ? `${sucPct}%` : "—"}
                          </td>
                          <PffLogCells pos="RB" row={pff.rowFor(g)} whyEmpty={pff.whyEmpty(g)} />
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-line-strong font-semibold text-ink">
                      <td colSpan={3} className={TD}><SampleTotalLabel games={games} /></td>
                      <td className={`${TD} text-right tabular-nums`}>{stats.totalPlays}</td>
                      <td className={`${TD} text-right tabular-nums`}>{stats.runAttempts}</td>
                      <td className={`${TD} text-right tabular-nums`}>{stats.routeAttempts || "—"}</td>
                      <td className={TD} />
                      <PffLogFooter pos="RB" totals={pff.totals} />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </SectionCard>
            <GameContextPanel position={"RB"} games={games} log={gameContext} />
          </div>
        )
      )}
      renderCharts={() => (
        <RBPlayerCharts prospect={prospect} allProspects={allProspects} allGames={allGames} leaguePlays={leaguePlays} />
      )}
    />
  );
}
