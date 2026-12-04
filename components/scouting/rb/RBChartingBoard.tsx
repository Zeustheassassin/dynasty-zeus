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
import type { ChartingBoardConfig } from "../shared/ChartingBoard";
import { useChartingState } from "../shared/hooks/useChartingState";
import { usePlayTags } from "../shared/hooks/usePlayTags";
import PlayTagControls, { PlayTagBadges } from "../shared/PlayTagControls";
import type { PlayFacts } from "../../../lib/scouting/playTags";
import { pct } from "../shared/chartingTypes";
import { ROUTE_LABELS, ROUTE_TYPES as TREE_ROUTES } from "../shared/chartingConstants";
import RouteVariantPicker, { RouteVariantMark } from "../shared/RouteVariantPicker";
import { useRouteVariant } from "../shared/hooks/useRouteVariant";
import { routeVariantSpec } from "../../../lib/scouting/routeVariants";
import { RB_BACKFIELD_ROUTES, RB_ROUTE_RUN_DEFAULT, rbBucketFor, rbRouteOffered } from "../../../lib/scouting/rbRouteTree";
import { isRBBlock, isRBCarry, usualRBPlay, type UsualRBPlay } from "../../../lib/scouting/usualAlignment";
import RBPlayerCharts from "./RBPlayerCharts";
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
  unblocked: number;
  unblockedPct: number | null;
  unblockedSuccesses: number;
  unblockedSuccessPct: number | null;
}

function computeRunTypeStat(plays: RBPlay[]): RunTypeStat {
  const attempts = plays.length;
  const successes = plays.filter((p) => p.success === true).length;
  const lb = plays.filter((p) => p.loaded_box);
  const ub = plays.filter((p) => p.unblocked_defender);
  return {
    attempts,
    successes,
    successPct: pct(successes, attempts),
    loadedBox: lb.length,
    loadedBoxPct: pct(lb.length, attempts),
    loadedBoxSuccesses: lb.filter((p) => p.success === true).length,
    loadedBoxSuccessPct: pct(lb.filter((p) => p.success === true).length, lb.length),
    unblocked: ub.length,
    unblockedPct: pct(ub.length, attempts),
    unblockedSuccesses: ub.filter((p) => p.success === true).length,
    unblockedSuccessPct: pct(ub.filter((p) => p.success === true).length, ub.length),
  };
}

function mergeRunTypeStats(a: RunTypeStat, b: RunTypeStat): RunTypeStat {
  const attempts = a.attempts + b.attempts;
  const successes = a.successes + b.successes;
  const lb = a.loadedBox + b.loadedBox;
  const lbSuc = a.loadedBoxSuccesses + b.loadedBoxSuccesses;
  const ub = a.unblocked + b.unblocked;
  const ubSuc = a.unblockedSuccesses + b.unblockedSuccesses;
  return {
    attempts, successes, successPct: pct(successes, attempts),
    loadedBox: lb, loadedBoxPct: pct(lb, attempts),
    loadedBoxSuccesses: lbSuc, loadedBoxSuccessPct: pct(lbSuc, lb),
    unblocked: ub, unblockedPct: pct(ub, attempts),
    unblockedSuccesses: ubSuc, unblockedSuccessPct: pct(ubSuc, ub),
  };
}

function StatRow({ label, s, indent }: { label: string; s: RunTypeStat; indent?: boolean }) {
  const successColor = s.successPct !== null
    ? s.successPct >= 55 ? "text-emerald-400" : s.successPct >= 40 ? "text-amber-400" : "text-red-400"
    : "text-slate-600";
  return (
    <tr className="border-b border-slate-800/60 hover:bg-slate-800/30">
      <td className={`py-2 pr-2 text-sm font-medium ${indent ? "pl-5 text-slate-400 text-xs" : "text-white"}`}>
        {indent && <span className="text-slate-600 mr-1">↳</span>}{label}
      </td>
      <td className="py-2 px-2 text-right text-sm text-blue-400">{s.attempts || "—"}</td>
      <td className={`py-2 px-2 text-right text-sm font-semibold ${successColor}`}>
        {s.successPct !== null ? `${s.successPct}%` : "—"}
      </td>
      <td className="py-2 px-2 text-right text-xs text-slate-400">
        {s.loadedBox > 0 ? `${s.loadedBox}` : "—"}
        {s.loadedBoxPct !== null && <span className="text-slate-600 ml-1">({s.loadedBoxPct}%)</span>}
      </td>
      <td className={`py-2 px-2 text-right text-xs font-medium ${s.loadedBoxSuccessPct !== null ? (s.loadedBoxSuccessPct >= 50 ? "text-emerald-400" : "text-red-400") : "text-slate-600"}`}>
        {s.loadedBoxSuccessPct !== null ? `${s.loadedBoxSuccessPct}%` : "—"}
      </td>
      <td className="py-2 px-2 text-right text-xs text-slate-400">
        {s.unblocked > 0 ? `${s.unblocked}` : "—"}
        {s.unblockedPct !== null && <span className="text-slate-600 ml-1">({s.unblockedPct}%)</span>}
      </td>
      <td className={`py-2 pl-2 text-right text-xs font-medium ${s.unblockedSuccessPct !== null ? (s.unblockedSuccessPct >= 50 ? "text-emerald-400" : "text-red-400") : "text-slate-600"}`}>
        {s.unblockedSuccessPct !== null ? `${s.unblockedSuccessPct}%` : "—"}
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
  const [unblockedDefender, setUnblockedDefender] = useState(false);
  // Broken tackles and explosive runs aren't charted any more (2026-10-07):
  // PFF's missed tackles and 10+ yard runs score them. Old plays keep their
  // stored broken_tackle / explosive_play; new ones take the DB default.
  const [runStuff, setRunStuff]                   = useState(false);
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
  // the loss reason on a failed pass block, broken tackle on a catch.
  const tags = usePlayTags("RB", selectedGameId, gamePlays);
  const isCarry = runType !== "pass_block" && runType !== "run_block" && runType !== "decoy" && runType !== "route";
  const tagFacts: PlayFacts = {
    run: isCarry,
    passProLoss: runType === "pass_block" && success === false,
    catch: runType === "route" && rbTargeted && rbOutcome === "caught",
  };
  const tagsMissing = tags.missing(tagFacts).length > 0;
  // Other has no default sub-route: it's picked before Log Play.
  const variantMissing = runType === "route" && variant.missing(routeDetail);
  // A route's bucket: from the tree route, or the one an older play was charted with.
  const routeBucket = routeDetail ? rbBucketFor(routeDetail, variant.value) : rbRouteType;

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
    const routeRuns = plays.filter((p) => p.run_type === "route");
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
      routeAttempts: routeRuns.length,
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

  function resetPlayForm() {
    setEditingPlayId(null);
    tags.reset();
    // Each play starts on his usual play (usual), else Gun / RB / Outside Zone, no result.
    setFormation(usual.current?.formation ?? "gun");
    setRunType(usual.current?.runType ?? "outside_zone");
    setSuccess(usual.current?.runType ? usual.current.success : null);
    setLoadedBox(false);
    setUnblockedDefender(false);
    setRunStuff(false);
    setAlignedAsWr(usual.current?.alignedAsWr ?? false);
    setRouteDetail(null);
    variant.reset(null);
    setRbRouteType(null);
    setRbWasOpen(false);
    setRbTargeted(false);
    setRbOutcome(null);
    setPlayNotes("");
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
    if (kind(rt) !== kind(runType)) setSuccess(isRBCarry(rt) ? usual.current?.success ?? null : isRBBlock(rt) ? true : null);
    setRunType(rt);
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
      unblocked_defender: (isRoute || isBlockPlay || isDecoy) ? false : unblockedDefender,
      run_stuff: (isRoute || isBlockPlay || isDecoy) ? false : runStuff,
      ...tags.payload(tagFacts),
      play_notes: playNotes || null,
    }).select().single();
    if (error) { setPlayError(error.message); }
    else if (data) {
      setPlays((prev) => [...prev, data as RBPlay]);
      resetPlayForm();
      cs.markDataDirty();
    }
    setSavingPlay(false);
  }

  function startEditPlay(pl: RBPlay) {
    setEditingPlayId(pl.id);
    tags.startEdit(pl);
    setFormation(pl.formation);
    setRunType(pl.run_type);
    setSuccess(pl.run_type !== "route" ? pl.success : null);
    setLoadedBox(pl.loaded_box ?? false);
    setUnblockedDefender(pl.unblocked_defender ?? false);
    setRunStuff(pl.run_stuff ?? false);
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
      unblocked_defender: (isRoute || isBlockPlay || isDecoy) ? false : unblockedDefender,
      // An old carry keeps its stored broken tackle / explosive; a play
      // edited into a non-carry clears them (they were only ever on carries).
      ...((isRoute || isBlockPlay || isDecoy) ? { broken_tackle: false, explosive_play: false } : {}),
      run_stuff: (isRoute || isBlockPlay || isDecoy) ? false : runStuff,
      // No tag columns at all when the play predates the tags.
      ...tags.payload(tagFacts),
      play_notes: playNotes || null,
    }).eq("id", editingPlayId).select().single();
    if (error) { setPlayError(error.message); }
    else if (data) {
      setPlays((prev) => prev.map((p) => p.id === editingPlayId ? (data as RBPlay) : p));
      resetPlayForm();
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
    cs.markDataDirty();
  }

  return (
    <ChartingBoard
      prospect={prospect}
      config={RB_CONFIG}
      overviewData={overviewData}
      gamePlayCounts={gamePlayCounts}
      tab={tab} games={games} selectedGameId={selectedGameId} loading={loading}
      showAddGame={showAddGame} newGame={newGame} savingGame={savingGame} gameError={gameError}
      editBio={editBio} bio={bio} savingBio={savingBio}
      onBack={onBack}
      onTabChange={onTabChange} onSelectGame={onSelectGame} onToggleAddGame={onToggleAddGame}
      onNewGameChange={onNewGameChange} onAddGame={onAddGame} onDeleteGame={onDeleteGame} onUpdateGame={onUpdateGame}
      onToggleEditBio={onToggleEditBio} onBioChange={onBioChange} onSaveBio={onSaveBio}
      sampleSwitch={sampleSwitch} onSetCountInSample={cs.onSetCountInSample} sampleError={cs.sampleError}
      renderGameBadge={(g) => {
        const rs = gameStats[g.id];
        const hasStats = !!rs && RUN_TYPE_KEYS.some((k) => rs[k].count > 0);
        const srae = perGameSrae[g.id] ?? null;
        return (
          <div className="flex items-center gap-3">
            {hasStats && (
              <div className="hidden md:flex items-center gap-3 text-[12px] whitespace-nowrap">
                {RUN_TYPE_LABELS.map(({ key, label }) => {
                  const s = rs![key];
                  return (
                    <div key={key} className="flex flex-col items-center">
                      <span className="text-slate-500">
                        {label} <span className="text-slate-300 font-medium">
                          {s.count > 0 ? `${Math.round((s.success / s.count) * 100)}%` : "—"}
                        </span>
                      </span>
                      <span className="text-slate-600">{s.count > 0 ? `${s.success}/${s.count}` : "—"}</span>
                    </div>
                  );
                })}
              </div>
            )}
            <div className={`text-[12px] font-semibold whitespace-nowrap flex-shrink-0 ${srae == null ? "text-slate-600" : srae >= 0 ? "text-emerald-400" : "text-red-400"}`}>
              SRAE {srae == null ? "—" : `${srae >= 0 ? "+" : ""}${srae.toFixed(1)}`}
            </div>
            <div className="text-xs text-green-400 flex-shrink-0">{gamePlayCounts[g.id] ?? 0}pl</div>
          </div>
        );
      }}
      renderHeaderStats={() => (
        <>
          <div>{stats.totalPlays} plays · {sampleGameCount} games</div>
          <div className="text-green-400">{stats.runAttempts} runs · {stats.routeAttempts} routes</div>
        </>
      )}
      renderBreakdown={() => (
        <div className="space-y-5">
          {loading ? (
            <div className="text-slate-500 text-sm text-center py-8">Loading…</div>
          ) : stats.totalPlays === 0 ? (
            <div className="text-slate-500 text-sm text-center py-8">
              No plays charted yet. Go to &quot;Chart Game&quot; to start logging.
            </div>
          ) : (
            <>
              {/* Summary cards */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                {[
                  { label: "Total Plays",  value: stats.totalPlays,        color: "text-blue-400" },
                  { label: "Run Attempts", value: stats.runAttempts,       color: "text-green-400" },
                  { label: "Pass Block",   value: stats.passBlockAttempts, color: "text-purple-400" },
                  { label: "Run Block",    value: stats.runBlockAttempts,  color: "text-orange-400" },
                  { label: "Decoy",        value: stats.decoyAttempts,     color: "text-amber-500" },
                  { label: "Routes",       value: stats.routeAttempts,     color: "text-blue-300" },
                  { label: "Open",         value: stats.routeOpen,         color: "text-emerald-300" },
                  { label: "Targeted",     value: stats.routeTargets,      color: "text-amber-400" },
                  { label: "Catches",      value: stats.routeCatches,      color: "text-emerald-400" },
                  { label: "Games",        value: games.length,            color: "text-slate-300" },
                ].map((s) => (
                  <div key={s.label} className="p-3 bg-slate-900 rounded-lg border border-slate-800">
                    <div className="text-xs text-slate-500 mb-1">{s.label}</div>
                    <div className={`text-xl font-bold ${s.color}`}>{s.value}</div>
                  </div>
                ))}
              </div>

              {/* Formation breakdown */}
              <div className="p-4 bg-slate-900 rounded-lg border border-slate-800">
                <div className="text-xs text-slate-500 mb-3">Formation Breakdown</div>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-800 text-xs text-slate-600">
                      <th className="text-left pb-1.5 pr-3">Formation</th>
                      <th className="text-right pb-1.5 px-2">Att</th>
                      <th className="text-right pb-1.5 px-2">Suc</th>
                      <th className="text-right pb-1.5 pl-2">Suc%</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {FORMATIONS.map(({ key, label }) => {
                      const f = stats.formationStats[key];
                      const color = f.successPct !== null
                        ? f.successPct >= 55 ? "text-emerald-400" : f.successPct >= 40 ? "text-amber-400" : "text-red-400"
                        : "text-slate-600";
                      return (
                        <tr key={key} className="hover:bg-slate-800/30">
                          <td className="py-2 pr-3 text-white font-medium">{label}</td>
                          <td className="py-2 px-2 text-right text-blue-400">{f.attempts || "—"}</td>
                          <td className="py-2 px-2 text-right text-slate-300">{f.successes || "—"}</td>
                          <td className={`py-2 pl-2 text-right font-semibold ${color}`}>
                            {f.successPct !== null ? `${f.successPct}%` : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Run type matrix */}
              <div className="p-4 bg-slate-900 rounded-lg border border-slate-800">
                <div className="text-xs text-slate-500 mb-3">Run Type Breakdown</div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm min-w-[620px]">
                    <thead>
                      <tr className="border-b border-slate-800 text-xs text-slate-600">
                        <th className="text-left pb-1.5 pr-2">Run Type</th>
                        <th className="text-right pb-1.5 px-2">Att</th>
                        <th className="text-right pb-1.5 px-2">Suc%</th>
                        <th className="text-right pb-1.5 px-2 text-teal-600">LB (n%)</th>
                        <th className="text-right pb-1.5 px-2 text-teal-600">LB Suc%</th>
                        <th className="text-right pb-1.5 px-2 text-orange-700">UB (n%)</th>
                        <th className="text-right pb-1.5 pl-2 text-orange-700">UB Suc%</th>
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
                  <div className="mt-2 flex gap-4 text-[12px] text-slate-600">
                    <span><span className="text-teal-600">LB</span> = Loaded Box</span>
                    <span><span className="text-orange-700">UB</span> = Unblocked Defender</span>
                    <span>Suc% = success / attempts</span>
                  </div>
                </div>
              </div>

              {/* Route Type Breakdown */}
              {stats.routeAttempts > 0 && (
                <div className="p-4 bg-slate-900 rounded-lg border border-slate-800">
                  <div className="text-xs text-slate-500 mb-3">Route Type Breakdown</div>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-800 text-xs text-slate-600">
                        <th className="text-left pb-1.5 pr-2">Route</th>
                        <th className="text-right pb-1.5 px-2">Routes</th>
                        <th className="text-right pb-1.5 px-2 text-emerald-600">Open</th>
                        <th className="text-right pb-1.5 px-2 text-amber-600">Targeted</th>
                        <th className="text-right pb-1.5 pl-2 text-blue-400">Catches</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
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
                          <tr className="hover:bg-slate-800/30">
                            <td className="py-2 pr-2 text-sm font-medium text-white">{label}</td>
                            <td className="py-2 px-2 text-right text-sm text-blue-400">{r.routes || "—"}</td>
                            <td className="py-2 px-2 text-right text-sm text-emerald-400">{r.open > 0 ? r.open : "—"}</td>
                            <td className="py-2 px-2 text-right text-sm text-amber-400">{r.targets > 0 ? r.targets : "—"}</td>
                            <td className="py-2 pl-2 text-right text-sm">
                              {r.catches > 0 ? (
                                <span className="text-blue-400 font-semibold">
                                  {r.catches}
                                  {catchPct !== null && <span className="text-slate-500 font-normal ml-1">({catchPct}%)</span>}
                                </span>
                              ) : "—"}
                            </td>
                          </tr>
                          {subRows.map(({ key: sk, label: sl, row }) => (
                            <tr key={`${key}-${sk}`} className="hover:bg-slate-800/30 text-xs text-slate-400">
                              <td className="py-1 pr-2 pl-4 whitespace-nowrap">
                                <span className="text-slate-600 mr-1" aria-hidden="true">↳</span>{sl}
                              </td>
                              <td className="py-1 px-2 text-right">{row.routes}</td>
                              <td className="py-1 px-2 text-right">{row.open || "—"}</td>
                              <td className="py-1 px-2 text-right">{row.targets || "—"}</td>
                              <td className="py-1 pl-2 text-right">{row.catches || "—"}</td>
                            </tr>
                          ))}
                          </Fragment>
                        );
                      })}
                      {/* Total row */}
                      <tr className="border-t border-slate-700 text-xs text-slate-500 font-medium">
                        <td className="pt-2 pr-2">Total</td>
                        <td className="pt-2 px-2 text-right text-blue-400">{stats.routeAttempts}</td>
                        <td className="pt-2 px-2 text-right text-emerald-400">{stats.routeOpen > 0 ? stats.routeOpen : "—"}</td>
                        <td className="pt-2 px-2 text-right text-amber-400">{stats.routeTargets > 0 ? stats.routeTargets : "—"}</td>
                        <td className="pt-2 pl-2 text-right text-blue-400">{stats.routeCatches > 0 ? stats.routeCatches : "—"}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}

              {/* Play outcome flag */}
              {stats.runAttempts > 0 && (
                <div className="p-4 bg-slate-900 rounded-lg border border-slate-800">
                  <div className="text-xs text-slate-500 mb-3">Play Outcome Flags <span className="text-slate-700">(% of {stats.runAttempts} run attempts)</span></div>
                  <div className="grid grid-cols-3 gap-3">
                    <div className="p-3 bg-slate-800/50 rounded-lg text-center">
                      <div className="text-xs text-slate-500 mb-1">Run Stuff</div>
                      <div className="text-xl font-bold text-red-400">{stats.flags.runStuff.count}</div>
                      <div className="text-xs text-slate-500 mt-0.5">{stats.flags.runStuff.pct !== null ? `${stats.flags.runStuff.pct}%` : "—"}</div>
                    </div>
                    <div className="col-span-2 p-3 text-xs text-slate-500 self-center">
                      Broken tackles and explosive runs come from PFF (missed tackles, 10+ and 15+ yard runs): see the PFF columns on the Games tab.
                    </div>
                  </div>
                </div>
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
          <div className="text-slate-500 text-sm text-center py-12">Select or add a game to start logging plays.</div>
        ) : (
          <div className="space-y-4">
            <div className="text-sm font-medium text-slate-300">
              Logging: <span className="text-white">{sg.season_year} vs {sg.opponent}</span>
              <span className="ml-2 text-green-400 text-xs">{gamePlays.length} plays</span>
            </div>

            {/* The user's charting order (2026-10-23): situation, alignment, play type, what he did, what happened. */}
            <PlayTagControls tags={tags} facts={tagFacts} part="situation" accent="green" />

            {/* Alignment: formation, and split out wide (every play, RB by default) */}
            <div className="flex flex-wrap gap-4">
              <div className="flex-1 whitespace-nowrap">
                <div className="text-xs text-slate-500 mb-2">Formation</div>
                <div className="flex gap-2">
                  {FORMATIONS.map((f) => (
                    <button key={f.key} onClick={() => setFormation(f.key)}
                      className={`flex-1 whitespace-nowrap px-4 py-2 rounded text-sm font-medium transition ${formation === f.key ? "bg-green-700 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex-1 whitespace-nowrap">
                <div className="text-xs text-slate-500 mb-2">Aligned at Snap</div>
                <div className="flex gap-2">
                  <button onClick={() => pickAlignment(false)} aria-pressed={!alignedAsWr}
                    className={`flex-1 whitespace-nowrap px-4 py-2 rounded text-sm font-medium transition ${!alignedAsWr ? "bg-green-700 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                    RB
                  </button>
                  <button onClick={() => pickAlignment(true)} aria-pressed={alignedAsWr}
                    className={`flex-1 whitespace-nowrap px-4 py-2 rounded text-sm font-medium transition ${alignedAsWr ? "bg-green-700 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                    WR Split Out
                  </button>
                </div>
              </div>
            </div>

            {/* Play Type: run plays and pass plays in their own boxes, one click either way */}
            <div>
              <div className="text-xs text-slate-500 mb-2">Play Type</div>
              <div className="space-y-2">
                <div className="p-2 bg-slate-900 border border-slate-800 rounded-lg space-y-2">
                  <div className="text-xs text-green-500/80 font-medium uppercase tracking-wider">Run Play</div>
                  <div className="flex flex-wrap gap-2">
                    <div className="flex-1 min-w-[10rem]">
                      <div className="text-[12px] text-slate-600 mb-1 font-medium uppercase tracking-wider">Man Gap</div>
                      <div className="flex gap-2">
                        {(["outside_man_gap", "inside_man_gap"] as RBRunType[]).map((rt) => (
                          <button key={rt} onClick={() => pickRunType(rt)}
                            className={`flex-1 py-2 rounded text-xs font-medium transition ${runType === rt ? "bg-green-700 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                            {rt === "outside_man_gap" ? "Outside" : "Inside"}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex-1 min-w-[10rem]">
                      <div className="text-[12px] text-slate-600 mb-1 font-medium uppercase tracking-wider">Zone</div>
                      <div className="flex gap-2">
                        {(["outside_zone", "inside_zone"] as RBRunType[]).map((rt) => (
                          <button key={rt} onClick={() => pickRunType(rt)}
                            className={`flex-1 py-2 rounded text-xs font-medium transition ${runType === rt ? "bg-green-700 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                            {rt === "outside_zone" ? "Outside" : "Inside"}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                  <button onClick={() => pickRunType("run_block")}
                    className={`w-full py-2 rounded text-sm font-medium transition ${runType === "run_block" ? "bg-green-700 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                    Run Block
                  </button>
                </div>
                <div className="p-2 bg-slate-900 border border-slate-800 rounded-lg space-y-2">
                  <div className="text-xs text-blue-400/80 font-medium uppercase tracking-wider">Pass Play</div>
                  <div className="flex gap-2">
                    <button onClick={pickRouteRun}
                      className={`flex-1 py-2 rounded text-sm font-medium transition ${runType === "route" ? "bg-green-700 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                      Route Run
                    </button>
                    <button onClick={() => pickRunType("pass_block")}
                      className={`flex-1 py-2 rounded text-sm font-medium transition ${runType === "pass_block" ? "bg-green-700 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                      Pass Block
                    </button>
                  </div>
                </div>
                <button onClick={() => pickRunType("decoy")}
                  className={`w-full py-2 rounded text-sm font-medium transition ${runType === "decoy" ? "bg-amber-500 text-slate-950" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                  Decoy
                </button>
              </div>
            </div>

            {/* Route play UI */}
            {runType === "route" ? (
              <div className="space-y-3 p-3 bg-slate-900/60 rounded-lg border border-blue-900/50">
                <div className="text-xs text-blue-400 font-medium">Route Run Options</div>
                {/* The route off the WR / TE tree: the backfield routes, or every route split out wide. */}
                <div>
                  <div className="text-xs text-slate-500 mb-2">
                    Route <span className="text-slate-600">{alignedAsWr ? "· split out wide: full route tree" : "· from the backfield"}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(alignedAsWr ? TREE_ROUTES : RB_BACKFIELD_ROUTES).map((rt) => (
                      <button key={rt} onClick={() => pickTreeRoute(rt)}
                        className={`flex-1 whitespace-nowrap px-3 py-1.5 rounded text-xs font-medium transition ${routeDetail === rt ? "bg-green-700 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                        {ROUTE_LABELS[rt]}
                      </button>
                    ))}
                  </div>
                  <RouteVariantPicker route={routeDetail} variant={variant} board="RB" accent="green" />
                  {!routeDetail && rbRouteType && (
                    <div className="mt-2 text-[12px] text-slate-500">
                      Charted before the route tree as {ROUTE_TYPES.find((r) => r.key === rbRouteType)?.label}. Pick a route to replace it, or leave it.
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-4">
                  <div className="flex-1 whitespace-nowrap">
                    <div className="text-xs text-slate-500 mb-2">Open on Play?</div>
                    <div className="flex gap-1.5">
                      <button onClick={() => setRbWasOpen(true)}
                        className={`flex-1 whitespace-nowrap px-3 h-9 rounded text-xs font-medium transition ${rbWasOpen ? "bg-green-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                        Yes
                      </button>
                      <button onClick={() => setRbWasOpen(false)}
                        className={`flex-1 whitespace-nowrap px-3 h-9 rounded text-xs font-medium transition ${!rbWasOpen ? "bg-red-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                        No
                      </button>
                    </div>
                  </div>
                  <div className="flex-1 whitespace-nowrap">
                    <div className="text-xs text-slate-500 mb-2">Targeted?</div>
                    <div className="flex gap-1.5">
                      <button onClick={() => setRbTargeted(true)}
                        className={`flex-1 whitespace-nowrap px-3 h-9 rounded text-xs font-medium transition ${rbTargeted ? "bg-green-700 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                        Yes
                      </button>
                      <button onClick={() => { setRbTargeted(false); setRbOutcome(null); }}
                        className={`flex-1 whitespace-nowrap px-3 h-9 rounded text-xs font-medium transition ${!rbTargeted ? "bg-red-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                        No
                      </button>
                    </div>
                  </div>
                  {rbTargeted && (
                    <div className="flex-1 whitespace-nowrap">
                      <div className="text-xs text-slate-500 mb-2">Outcome</div>
                      <div className="flex gap-1.5">
                        <button onClick={() => setRbOutcome("caught")}
                          className={`flex-1 whitespace-nowrap px-4 h-9 rounded text-xs font-bold transition ${rbOutcome === "caught" ? "bg-green-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                          Caught ✓
                        </button>
                        <button onClick={() => setRbOutcome("drop")}
                          className={`flex-1 whitespace-nowrap px-4 h-9 rounded text-xs font-bold transition ${rbOutcome === "drop" ? "bg-red-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                          Drop ✗
                        </button>
                        <button onClick={() => setRbOutcome("incomplete")}
                          className={`flex-1 whitespace-nowrap px-4 h-9 rounded text-xs font-bold transition ${rbOutcome === "incomplete" ? "bg-red-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                          Incomplete
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                <PlayTagControls tags={tags} facts={tagFacts} part="play" step="catch" accent="green" />
              </div>
            ) : runType === "pass_block" || runType === "run_block" ? (
              /* Pass Block / Run Block — Success/Fail, then why a pass block was lost */
              <div className="space-y-3">
                <div>
                  <div className="text-xs text-slate-500 mb-2">Result</div>
                  <div className="flex gap-3">
                    <button onClick={() => setSuccess(true)}
                      className={`flex-1 py-3 rounded-lg text-sm font-bold transition ${success === true ? "bg-green-600 text-white ring-2 ring-green-400" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                      ✓ SUCCESS
                    </button>
                    <button onClick={() => setSuccess(false)}
                      className={`flex-1 py-3 rounded-lg text-sm font-bold transition ${success === false ? "bg-red-600 text-white ring-2 ring-red-400" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                      ✗ FAIL
                    </button>
                  </div>
                </div>
                <PlayTagControls tags={tags} facts={tagFacts} part="play" step="block" accent="green" />
              </div>
            ) : runType === "decoy" ? (
              <div className="p-3 bg-slate-900/60 rounded-lg border border-slate-700/50 text-xs text-slate-500">
                Decoy — no additional options. Click Log Play to record.
              </div>
            ) : (
              <>
                {/* Context toggles — run plays only */}
                <div className="flex flex-wrap gap-3">
                  <div className="flex-1 whitespace-nowrap">
                    <div className="text-xs text-slate-500 mb-2">Loaded Box?</div>
                    <div className="flex gap-1.5">
                      <button onClick={() => setLoadedBox(true)} className={`flex-1 whitespace-nowrap px-3 h-9 rounded text-xs font-medium transition ${loadedBox ? "bg-amber-500 text-slate-950" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>Yes</button>
                      <button onClick={() => setLoadedBox(false)} className={`flex-1 whitespace-nowrap px-3 h-9 rounded text-xs font-medium transition ${!loadedBox ? "bg-green-700 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>No</button>
                    </div>
                  </div>
                  <div className="flex-1 whitespace-nowrap">
                    <div className="text-xs text-slate-500 mb-2">Unblocked Defender?</div>
                    <div className="flex gap-1.5">
                      <button onClick={() => setUnblockedDefender(true)} className={`flex-1 whitespace-nowrap px-3 h-9 rounded text-xs font-medium transition ${unblockedDefender ? "bg-red-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>Yes</button>
                      <button onClick={() => setUnblockedDefender(false)} className={`flex-1 whitespace-nowrap px-3 h-9 rounded text-xs font-medium transition ${!unblockedDefender ? "bg-green-700 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>No</button>
                    </div>
                  </div>
                </div>

                {/* Success / Fail */}
                <div>
                  <div className="text-xs text-slate-500 mb-2">Result</div>
                  <div className="flex gap-3">
                    <button onClick={() => { setSuccess(true); setRunStuff(false); }}
                      className={`flex-1 py-3 rounded-lg text-sm font-bold transition ${success === true ? "bg-green-600 text-white ring-2 ring-green-400" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                      ✓ SUCCESS
                    </button>
                    <button onClick={() => setSuccess(false)}
                      className={`flex-1 py-3 rounded-lg text-sm font-bold transition ${success === false ? "bg-red-600 text-white ring-2 ring-red-400" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                      ✗ FAIL
                    </button>
                  </div>
                </div>

                {/* Post-play flags, then the carry's tags (hit behind the line, missed read) */}
                <div className="space-y-2">
                  <div className="text-xs text-slate-500">Play Flags <span className="text-slate-700">(select if yes)</span></div>
                  <div className="flex gap-2">
                    {/* A stuffed run is always a Fail (the user, 2026-11-19): checking it flips the result. */}
                    <button onClick={() => { if (!runStuff) setSuccess(false); setRunStuff(!runStuff); }} aria-pressed={runStuff}
                      className={`flex-1 py-2 rounded text-xs font-medium transition ${runStuff ? "bg-red-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                      Run Stuff
                    </button>
                  </div>
                  <PlayTagControls tags={tags} facts={tagFacts} part="play" step="run" accent="green" />
                </div>
              </>
            )}

            <PlayTagControls tags={tags} facts={tagFacts} part="play" accent="green" />

            {/* Notes + log */}
            {editingPlayId && (
              <div className="flex items-center gap-2 px-3 py-1.5 bg-amber-900/30 border border-amber-700/50 rounded text-xs text-amber-300">
                <span>✎</span>
                <span>Editing play — make changes above then save</span>
                <button onClick={resetPlayForm} className="ml-auto text-amber-400 hover:text-white transition">Cancel</button>
              </div>
            )}
            <div className="flex gap-2">
              <input className="flex-1 px-3 py-2 bg-slate-800 border border-slate-700 rounded text-white text-sm placeholder-slate-500 focus:outline-none focus:border-green-500"
                placeholder="Play note (optional)" value={playNotes} onChange={(e) => setPlayNotes(e.target.value)} />
              {editingPlayId ? (
                <button onClick={saveEditedPlay}
                  disabled={savingPlay || (runType !== "route" && runType !== "decoy" && success === null) || (runType === "route" && rbTargeted && rbOutcome === null) || tagsMissing || variantMissing}
                  className="px-5 py-2 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-sm rounded font-medium transition whitespace-nowrap">
                  {savingPlay ? "…" : "Save Edit"}
                </button>
              ) : (
                <button onClick={logPlay}
                  disabled={savingPlay || (runType !== "route" && runType !== "decoy" && success === null) || (runType === "route" && rbTargeted && rbOutcome === null) || tagsMissing || variantMissing}
                  className="px-5 py-2 bg-green-700 hover:bg-green-600 disabled:opacity-50 text-white text-sm rounded font-medium transition">
                  {savingPlay ? "…" : "Log Play"}
                </button>
              )}
            </div>
            {playError && <p className="text-red-400 text-xs">{playError}</p>}

            {/* Recent plays */}
            {gamePlays.length > 0 && (
              <div>
                <div className="text-xs text-slate-500 mb-2">Plays This Game ({gamePlays.length})</div>
                <div className="max-h-48 overflow-y-auto space-y-1 pr-1">
                  {[...gamePlays].reverse().map((pl, i) => {
                    const rtLabel: Record<RBRunType, string> = {
                      outside_man_gap: "OG", inside_man_gap: "IG",
                      outside_zone: "OZ", inside_zone: "IZ",
                      pass_block: "PB", run_block: "RB", decoy: "DCY", route: "Route",
                    };
                    const fLabel: Record<RBFormation, string> = { gun: "Gun", pistol: "Pst", under_center: "UC" };
                    const isRoute = pl.run_type === "route";
                    return (
                      <div key={pl.id} className={`flex items-center gap-2 px-3 py-1.5 rounded text-xs transition ${
                        editingPlayId === pl.id
                          ? "bg-amber-900/40 border border-amber-700/60"
                          : "bg-slate-900 border border-transparent"
                      }`}>
                        <span className="text-slate-500 w-5 flex-shrink-0">{gamePlays.length - i}</span>
                        <span className="text-slate-400">{fLabel[pl.formation]}</span>
                        {pl.aligned_as_wr && <span className="text-blue-300" title="Split out wide">WR</span>}
                        <span className={`font-medium ${isRoute ? "text-blue-400" : "text-white"}`}>{rtLabel[pl.run_type]}</span>
                        {isRoute ? (
                          <>
                            {pl.route_detail ? (
                              <>
                                <span className="text-blue-300" title={`Saved as ${ROUTE_TYPES.find((r) => r.key === pl.route_type)?.label ?? "no bucket"}`}>
                                  {ROUTE_LABELS[pl.route_detail]}
                                </span>
                                <RouteVariantMark route={pl.route_detail} variant={pl.route_variant} />
                              </>
                            ) : pl.route_type && (
                              <span className="text-blue-300 text-[12px]">
                                {ROUTE_TYPES.find((r) => r.key === pl.route_type)?.short}
                              </span>
                            )}
                            {pl.was_open && <span className="text-emerald-300">Open</span>}
                            {pl.targeted
                              ? pl.success === true ? <span className="text-emerald-400">✓</span>
                                : pl.success === false ? <span className="text-red-400">Drop</span>
                                : <span className="text-slate-400">Inc</span>
                              : <span className="text-slate-600">—</span>}
                          </>
                        ) : (
                          <>
                            {pl.loaded_box && <span className="text-teal-400">LB</span>}
                            {pl.unblocked_defender && <span className="text-orange-400">UB</span>}
                            <span className={pl.success ? "text-emerald-400" : "text-red-400"}>{pl.success ? "✓" : "✗"}</span>
                            {pl.broken_tackle && <span className="text-amber-400">BT</span>}
                            {pl.explosive_play && <span className="text-emerald-300">EXP</span>}
                            {pl.run_stuff && <span className="text-red-300">STF</span>}
                          </>
                        )}
                        <PlayTagBadges play={pl} position="RB" />
                        {pl.play_notes && <span className="text-slate-500 truncate">{pl.play_notes}</span>}
                        <div className="ml-auto flex items-center gap-1.5 flex-shrink-0">
                          <button
                            onClick={() => editingPlayId === pl.id ? resetPlayForm() : startEditPlay(pl)}
                            className={`px-2 py-0.5 rounded text-xs transition ${editingPlayId === pl.id ? "text-amber-400 hover:text-white" : "text-slate-600 hover:text-amber-400"}`}
                          >✎</button>
                          <button onClick={() => deletePlay(pl.id)} className="text-slate-700 hover:text-red-400">✕</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )
      )}
      renderGamesTable={() => (
        <div>
          {loading ? (
            <div className="text-slate-500 text-sm text-center py-8">Loading…</div>
          ) : games.length === 0 ? (
            <div className="text-slate-500 text-sm text-center py-8">No games charted yet.</div>
          ) : (
            <div>
            <PffLogBar log={pff} gameCount={games.length} />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-800 text-left text-xs text-slate-500">
                    <th className="pb-2 pr-4">Season</th>
                    <th className="pb-2 pr-4">Opponent</th>
                    <th className="pb-2 pr-4">Type</th>
                    <th className="pb-2 pr-4 text-right">Plays</th>
                    <th className="pb-2 pr-4 text-right">Run Att</th>
                    <th className="pb-2 pr-4 text-right">Routes</th>
                    <th className="pb-2 pr-4 text-right">Suc%</th>
                    <PffLogHeaders pos="RB" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-900">
                  {games.map((g) => {
                    const gPlays = plays.filter((p) => p.game_id === g.id);
                    const runs = gPlays.filter(isRunPlay);
                    const routes = gPlays.filter((p) => p.run_type === "route");
                    const suc = runs.filter((p) => p.success === true).length;
                    const sucPct = runs.length > 0 ? ((suc / runs.length) * 100).toFixed(0) : null;
                    return (
                      <tr key={g.id} className="hover:bg-slate-900/50 transition">
                        <td className="py-2 pr-4 text-slate-300">{g.season_year}</td>
                        <td className="py-2 pr-4 text-white font-medium">{g.opponent}<SetAsideMark game={g} /></td>
                        <td className="py-2 pr-4 text-slate-400 capitalize">{g.game_type}</td>
                        <td className="py-2 pr-4 text-right text-blue-400">{gPlays.length}</td>
                        <td className="py-2 pr-4 text-right text-green-400">{runs.length}</td>
                        {routes.length > 0
                          ? <td className="py-2 pr-4 text-right text-blue-300">{routes.length} routes</td>
                          : <td className="py-2 pr-4 text-right text-slate-700">—</td>}
                        <td className={`py-2 pr-4 text-right font-medium ${sucPct !== null ? (parseInt(sucPct) >= 55 ? "text-emerald-400" : parseInt(sucPct) >= 40 ? "text-amber-400" : "text-red-400") : "text-slate-600"}`}>
                          {sucPct !== null ? `${sucPct}%` : "—"}
                        </td>
                        <PffLogCells pos="RB" row={pff.rowFor(g)} whyEmpty={pff.whyEmpty(g)} />
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-700 text-xs text-slate-500 font-medium">
                    <td colSpan={3} className="pt-2"><SampleTotalLabel games={games} /></td>
                    <td className="pt-2 text-right text-blue-400">{stats.totalPlays}</td>
                    <td className="pt-2 text-right text-green-400">{stats.runAttempts}</td>
                    <td className="pt-2 pr-4 text-right text-slate-400">—</td>
                    <td className="pt-2 pr-4" />
                    <PffLogFooter pos="RB" totals={pff.totals} />
                  </tr>
                </tfoot>
              </table>
            </div>
            <GameContextPanel position={"RB"} games={games} log={gameContext} />
            </div>
          )}
        </div>
      )}
      renderCharts={() => (
        <RBPlayerCharts prospect={prospect} allProspects={allProspects} allGames={allGames} leaguePlays={leaguePlays} />
      )}
    />
  );
}
