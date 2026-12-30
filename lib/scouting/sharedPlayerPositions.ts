// Builds the shared player pages of QBs, RBs and TEs (lib/scouting/sharedPlayer.ts) from
// their charted plays, each position with its own numbers (the user, 2026-12-07, on the
// mock-ups they approved): a QB's on-target rate of graded throws, an RB's success rate of
// carries, a TE's routes and blocks. The WR page has its own builder (sharedPlayerBuild.ts),
// which reads the per-game route cells.
//
// One source for every count on a page: his plays in his sample games (sampleGames.ts),
// what the Charts tab and the prospect report read. The rules are the report's
// (overviewStats.ts): a graded throw (isGradedThrow), a carry (isRBRun), Man holding press,
// Double as charted or tagged.
//
// Colours: thirds against every charted prospect at the position with enough in the same box
// (computeRadarTier, the Charts tab's rule). Percentiles: percentileRanks itself, run over
// each page's slices, so a number the report also shows ranks the same on both, and a
// fewer-is-better share (stuffed runs) is ranked sample-adjusted as it is there.

import type { ProspectWithStats, QBPlay, RBPlay, RouteType, ScoutingGame, TEPlay } from "../types";
import { isGradedThrow, isRBRun, percentileRanks, playsByProspect, rbRunSplitSections, type OverviewPage, type OverviewStat } from "./overviewStats";
import { computeRadarTier, type RadarTier } from "./radarTier";
import { isTaggedPlay } from "./playEra";
import { isCountOnlyRoute } from "./routeVariants";
import { rbRunSplitTotals, shortYardageSituation } from "./rbCarry";
import {
  CELL_TIER_MIN, COVERAGE_RANK_MIN, OVERALL_RANK_MIN, QB_DEPTHS, QB_FIELD_ZONES, QB_RANK_MIN, QB_SITUATIONS, QB_SPLITS, QB_TIER_MIN,
  RB_CONCEPTS, RB_EXTRAS, RB_EXTRA_RANK_MIN, RB_RANK_MIN, RB_ROUTE_KINDS, RB_SITUATIONS, RB_SPLITS, RB_TIER_MIN, ROUTE_TIER_MIN,
  SHARED_COVERAGES, SHARED_ROUTES, TE_BLOCKS, TE_BLOCK_RANK_MIN, TE_BLOCK_TIER_MIN, TE_SPOTS,
  type QBSituationKey, type QBSplitKey, type RBExtraKey, type RBRouteKind, type RBSituationKey, type RBSplitKey,
  type SharedCount, type SharedCoverageKey, type SharedQBReport, type SharedRBReport, type SharedRanked, type SharedTEReport,
  type TEBlockKey, type TESpot,
} from "./sharedPlayer";

export interface PositionPageInputs<P> {
  prospects: readonly ProspectWithStats[];
  /** Every charted play at the position (the hub's lazily loaded rows). */
  plays: readonly P[];
  games: readonly Pick<ScoutingGame, "id" | "prospect_id" | "count_in_sample">[];
}

/** One box of a page: which plays are in it, which of those count as a hit, and what it needs to be coloured or ranked. */
interface Slice<P> {
  key: string;
  in: (p: P) => boolean;
  hit: (p: P) => boolean;
  /** Plays in the box before it gets a colour; none = never coloured. */
  tierMin?: number;
  /** Plays in the box before its rate is ranked; none = never ranked. */
  rankMin?: number;
  /** −1 = fewer is better (a count of bad events). */
  dir?: 1 | -1;
}

interface Measured { n: number; open: number; tier: RadarTier; pctile: number | null }

const rate = (c: { n: number; open: number }) => (c.n > 0 ? (c.open / c.n) * 100 : 0);

/** Every prospect's count in every slice, with its third and its percentile among `ids`. */
function measure<P extends { game_id: string }>(
  ids: readonly string[], plays: ReadonlyMap<string, readonly P[]>, slices: readonly Slice<P>[],
): Map<string, Map<string, Measured>> {
  const counts = new Map<string, Map<string, { n: number; open: number }>>();
  for (const id of ids) {
    const mine = plays.get(id) ?? [];
    const row = new Map<string, { n: number; open: number }>();
    for (const s of slices) {
      let n = 0, open = 0;
      for (const p of mine) {
        if (!s.in(p)) continue;
        n++;
        if (s.hit(p)) open++;
      }
      row.set(s.key, { n, open });
    }
    counts.set(id, row);
  }

  // The report's own ranking, over a page that holds just these slices.
  const stat = (s: Slice<P>, c: { n: number; open: number }): OverviewStat => ({
    key: s.key, label: s.key, value: c.n > 0 ? rate(c) : null, fmt: "pct1", tone: "chart", dir: s.dir ?? 1, n: c.n, minN: s.rankMin ?? 0, tooltip: "",
    ...(s.dir === -1 ? { rare: { chances: c.n } } : {}),
  });
  const ranked = slices.filter((s) => s.rankMin != null);
  const pages = new Map<string, OverviewPage>(ids.map((id) => [id, {
    meta: [], columns: [], main: [{ key: "page", title: null, size: "md", stats: ranked.map((s) => stat(s, counts.get(id)!.get(s.key)!)) }],
  }]));
  const ranks = percentileRanks(pages);

  const out = new Map<string, Map<string, Measured>>(ids.map((id) => [id, new Map()]));
  for (const s of slices) {
    const dir = s.dir ?? 1;
    const min = s.tierMin;
    const dist = min == null ? [] : ids.map((id) => counts.get(id)!.get(s.key)!).filter((c) => c.n >= min && c.n > 0).map((c) => rate(c) * dir);
    for (const id of ids) {
      const c = counts.get(id)!.get(s.key)!;
      out.get(id)!.set(s.key, {
        n: c.n, open: c.open,
        tier: min != null && c.n >= min && c.n > 0 ? computeRadarTier(rate(c) * dir, dist) : "none",
        pctile: ranks.get(s.key)?.get(id) ?? null,
      });
    }
  }
  return out;
}

/** A part's share of each prospect's whole, as a third among those with at least `min` in the part. */
function shareTiers(ids: readonly string[], part: (id: string) => number, whole: (id: string) => number, min: number): Map<string, RadarTier> {
  const share = (id: string) => (part(id) / whole(id)) * 100;
  const able = ids.filter((id) => part(id) >= min && whole(id) > 0);
  const dist = able.map(share);
  const ok = new Set(able);
  return new Map(ids.map((id) => [id, ok.has(id) ? computeRadarTier(share(id), dist) : "none"]));
}

const gamesIn = (plays: readonly { game_id: string }[]) => new Set(plays.map((p) => p.game_id)).size;
const ROUTES = new Set<string>(SHARED_ROUTES);
/** A throw or route with no route marked, or one the tree doesn't know, counts with Other, so the rows add up. */
const routeOf = (r: RouteType | null | undefined): RouteType => (r && ROUTES.has(r) ? r : "other");
const bio = (p: ProspectWithStats, games: number) => ({
  name: p.name, school: p.school ?? "", classYear: p.draft_class_year ?? null, jersey: p.jersey_number || null, ht: p.height || null, wt: p.weight ?? null, games,
});
const cell = (m: Measured): SharedCount => ({ n: m.n, open: m.open, tier: m.tier });
const rankedRow = <K extends string>(key: K, m: Measured): SharedRanked<K> => ({ key, n: m.n, open: m.open, pctile: m.pctile });
const record = <K extends string, V>(keys: readonly K[], of: (k: K) => V): Record<K, V> => Object.fromEntries(keys.map((k) => [k, of(k)])) as Record<K, V>;

// ── QB ───────────────────────────────────────────────────────

const QB_IN: Record<QBSituationKey, (p: QBPlay) => boolean> = {
  man: (p) => p.coverage === "man",
  zone: (p) => p.coverage === "zone",
  clean: (p) => p.pressure === "clean",
  pressured: (p) => !!p.pressure && p.pressure !== "clean",
  on: (p) => p.platform === "on_platform",
  off: (p) => p.platform === "off_platform",
  run: (p) => p.platform === "on_the_run",
};

/** The shared page of every QB with a graded throw in his sample games, by prospect id. */
export function buildSharedQBReports({ prospects, plays, games }: PositionPageInputs<QBPlay>): Map<string, SharedQBReport> {
  const qbs = prospects.filter((p) => p.position === "QB");
  const ids = qbs.map((p) => p.id);
  const all = playsByProspect(plays, games);
  const graded = new Map(ids.map((id) => [id, (all.get(id) ?? []).filter(isGradedThrow)]));
  const onTarget = (p: QBPlay) => p.accuracy === "on_target";
  const depthOf = (p: QBPlay) => p.depth_zone?.split("_")[0];

  const slices: Slice<QBPlay>[] = [{ key: "all", in: () => true, hit: onTarget, rankMin: QB_RANK_MIN.all }];
  for (const k of QB_SITUATIONS) slices.push({ key: `sit:${k}`, in: QB_IN[k], hit: onTarget, rankMin: QB_RANK_MIN[k] });
  const split = (key: string, base: (p: QBPlay) => boolean) => {
    slices.push({ key, in: base, hit: onTarget, tierMin: QB_TIER_MIN });
    for (const k of QB_SPLITS) slices.push({ key: `${key}|${k}`, in: (p) => base(p) && QB_IN[k](p), hit: onTarget, tierMin: QB_TIER_MIN });
  };
  for (const r of SHARED_ROUTES) split(`r:${r}`, (p) => routeOf(p.route_type) === r);
  for (const d of QB_DEPTHS) split(`d:${d}`, (p) => depthOf(p) === d);
  for (const z of QB_FIELD_ZONES) slices.push({ key: `f:${z}`, in: (p) => p.depth_zone === z, hit: onTarget, tierMin: QB_TIER_MIN });
  const measured = measure(ids, graded, slices);

  const out = new Map<string, SharedQBReport>();
  for (const p of qbs) {
    const mine = graded.get(p.id)!;
    if (mine.length === 0) continue;
    const m = measured.get(p.id)!;
    const cov = (key: string) => record<QBSplitKey, SharedCount>(QB_SPLITS, (k) => cell(m.get(`${key}|${k}`)!));
    const total = m.get("all")!;
    out.set(p.id, {
      ...bio(p, gamesIn(mine)), pos: "QB",
      throws: total.n, onTarget: total.open, pctile: total.pctile,
      noDepth: mine.filter((x) => !x.depth_zone).length,
      routeRows: SHARED_ROUTES.map((route) => ({ route, ...cell(m.get(`r:${route}`)!), shareTier: "none" as const, cov: cov(`r:${route}`) })),
      depthRows: QB_DEPTHS.map((depth) => ({ depth, ...cell(m.get(`d:${depth}`)!), cov: cov(`d:${depth}`) })),
      field: QB_FIELD_ZONES.map((zone) => ({ zone, ...cell(m.get(`f:${zone}`)!) })),
      situations: QB_SITUATIONS.map((k) => rankedRow(k, m.get(`sit:${k}`)!)),
    });
  }
  return out;
}

// ── RB ───────────────────────────────────────────────────────

const RB_IN: Record<RBSituationKey, (p: RBPlay) => boolean> = {
  gun: (p) => p.formation === "gun",
  pistol: (p) => p.formation === "pistol",
  uc: (p) => p.formation === "under_center",
  loaded: (p) => p.loaded_box === true,
  light: (p) => p.loaded_box !== true,
  rz: (p) => p.red_zone === true,
  third: (p) => p.third_fourth_down === true,
  // Run with 3 or fewer to go, whatever it gained (rbCarry.ts): the tag alone is off on a 4+ gain since 2026-12-30.
  short: (p) => shortYardageSituation(p) === true,
};
// Graded routes: a count-only sub-route (Love of the Game, routeVariants.ts) is on his route count only.
const isRoute = (p: RBPlay) => p.run_type === "route" && !isCountOnlyRoute(p);
/** A route charted before the buckets, or with none saved, counts with the other routes. */
const kindOf = (p: RBPlay): RBRouteKind => (p.route_type === "flats" || p.route_type === "mid_curl" ? p.route_type : "big_boy_route");

/** The shared page of every RB with a charted carry in his sample games, by prospect id. */
export function buildSharedRBReports({ prospects, plays, games }: PositionPageInputs<RBPlay>): Map<string, SharedRBReport> {
  const rbs = prospects.filter((p) => p.position === "RB");
  const ids = rbs.map((p) => p.id);
  const all = playsByProspect(plays, games);
  const won = (p: RBPlay) => p.success === true;
  const never = () => false;

  const slices: Slice<RBPlay>[] = [
    { key: "all", in: isRBRun, hit: won, rankMin: RB_RANK_MIN.all },
    // Charted with the tags (read off any situation tag: red zone isn't charted for RBs since 2026-12-16).
    { key: "tagged", in: (p) => isRBRun(p) && isTaggedPlay(p, "RB"), hit: never },
    { key: "x:stuffed", in: isRBRun, hit: (p) => p.run_stuff === true, rankMin: RB_EXTRA_RANK_MIN.stuffed, dir: -1 },
    { key: "x:open", in: isRoute, hit: (p) => p.was_open === true, rankMin: RB_EXTRA_RANK_MIN.open },
    { key: "x:targeted", in: isRoute, hit: (p) => p.targeted === true, rankMin: RB_EXTRA_RANK_MIN.targeted },
    { key: "x:passBlock", in: (p) => p.run_type === "pass_block", hit: won, rankMin: RB_EXTRA_RANK_MIN.passBlock },
  ];
  for (const k of RB_SITUATIONS) slices.push({ key: `sit:${k}`, in: (p) => isRBRun(p) && RB_IN[k](p), hit: won, rankMin: RB_RANK_MIN.situation });
  for (const c of RB_CONCEPTS) {
    slices.push({ key: `c:${c}`, in: (p) => p.run_type === c, hit: won, tierMin: RB_TIER_MIN });
    for (const k of RB_SPLITS) slices.push({ key: `c:${c}|${k}`, in: (p) => p.run_type === c && RB_IN[k](p), hit: won, tierMin: RB_TIER_MIN });
  }
  for (const k of RB_ROUTE_KINDS) {
    slices.push({ key: `k:${k}`, in: (p) => isRoute(p) && kindOf(p) === k, hit: (p) => p.was_open === true });
    slices.push({ key: `kt:${k}`, in: (p) => isRoute(p) && kindOf(p) === k, hit: (p) => p.targeted === true });
  }
  const measured = measure(ids, all, slices);
  const n = (id: string, key: string) => measured.get(id)!.get(key)!.n;
  const mix = new Map(RB_CONCEPTS.map((c) => [c, shareTiers(ids, (id) => n(id, `c:${c}`), (id) => n(id, "all"), RB_TIER_MIN)]));
  // The run splits rank as the report's own stats (ss_zone, yc_zone ...), so both read the same percentile.
  const splitRanks = percentileRanks(new Map<string, OverviewPage>(ids.map((id) => [id, { meta: [], columns: [], main: rbRunSplitSections(all.get(id) ?? []) }])));

  const out = new Map<string, SharedRBReport>();
  for (const p of rbs) {
    const m = measured.get(p.id)!;
    const total = m.get("all")!;
    if (total.n === 0) continue;
    const mine = all.get(p.id) ?? [];
    out.set(p.id, {
      ...bio(p, gamesIn(mine)), pos: "RB",
      snaps: mine.length, carries: total.n, success: total.open, pctile: total.pctile, tagged: m.get("tagged")!.n,
      conceptRows: RB_CONCEPTS.map((concept) => ({
        concept, ...cell(m.get(`c:${concept}`)!), shareTier: mix.get(concept)!.get(p.id)!,
        cov: record<RBSplitKey, SharedCount>(RB_SPLITS, (k) => cell(m.get(`c:${concept}|${k}`)!)),
      })),
      situations: RB_SITUATIONS.map((k) => rankedRow(k, m.get(`sit:${k}`)!)),
      extras: RB_EXTRAS.map((k) => rankedRow<RBExtraKey>(k, m.get(`x:${k}`)!)),
      splits: rbRunSplitTotals(mine).map((t) => ({
        key: t.key, n: t.carries, open: t.won, pctile: splitRanks.get(`ss_${t.key}`)?.get(p.id) ?? null,
        yardCarries: t.yardCarries, yards: t.yards, ypcPctile: splitRanks.get(`yc_${t.key}`)?.get(p.id) ?? null,
      })),
      routeKinds: RB_ROUTE_KINDS.map((kind) => ({ kind, n: m.get(`k:${kind}`)!.n, open: m.get(`k:${kind}`)!.open, targeted: m.get(`kt:${kind}`)!.open })),
    });
  }
  return out;
}

// ── TE ───────────────────────────────────────────────────────

const TE_COV: Record<SharedCoverageKey, (p: TEPlay) => boolean> = {
  man: (p) => p.coverage === "man" || p.coverage === "press",
  zone: (p) => p.coverage === "zone",
  press: (p) => p.coverage === "press",
  double: (p) => p.double_coverage === true || p.coverage === "double",
};
const isTERoute = (p: TEPlay) => p.play_type === "route_run" && !isCountOnlyRoute(p);
const isBlock = (p: TEPlay) => p.play_type === "run_block" || p.play_type === "pass_block";
const TE_BLOCK_IN: Record<TEBlockKey, (p: TEPlay) => boolean> = {
  all: () => true,
  run: (p) => p.play_type === "run_block",
  pass: (p) => p.play_type === "pass_block",
  inline: (p) => p.block_type === "inline",
  move: (p) => p.block_type === "movement",
  dl: (p) => p.blocked_defender === "dl",
  lb: (p) => p.blocked_defender === "lb",
  db: (p) => p.blocked_defender === "db",
};
const TE_SPOT_IN: Record<TESpot, (p: TEPlay) => boolean> = {
  inline: (p) => p.positioning === "inline",
  slot: (p) => p.positioning === "slot",
  wide: (p) => p.positioning === "wide",
  wing: (p) => p.positioning === "wing_back" || p.positioning === "full_back" || p.positioning === "running_back",
};

/** The shared page of every TE with a charted route in his sample games, by prospect id. */
export function buildSharedTEReports({ prospects, plays, games }: PositionPageInputs<TEPlay>): Map<string, SharedTEReport> {
  const tes = prospects.filter((p) => p.position === "TE");
  const ids = tes.map((p) => p.id);
  const all = playsByProspect(plays, games);
  const open = (p: TEPlay) => p.was_open === true;
  const won = (p: TEPlay) => p.block_success === true;
  const never = () => false;

  const slices: Slice<TEPlay>[] = [
    { key: "all", in: isTERoute, hit: open, rankMin: OVERALL_RANK_MIN },
    { key: "unmarked", in: (p) => isTERoute(p) && !p.coverage && p.double_coverage !== true, hit: never },
    { key: "tagged", in: (p) => isBlock(p) && p.blocked_defender != null, hit: never },
  ];
  for (const k of SHARED_COVERAGES) slices.push({ key: `cov:${k}`, in: (p) => isTERoute(p) && TE_COV[k](p), hit: open, rankMin: COVERAGE_RANK_MIN[k] });
  for (const r of SHARED_ROUTES) {
    const on = (p: TEPlay) => isTERoute(p) && routeOf(p.route_type) === r;
    slices.push({ key: `r:${r}`, in: on, hit: open, tierMin: ROUTE_TIER_MIN });
    for (const k of SHARED_COVERAGES) slices.push({ key: `r:${r}|${k}`, in: (p) => on(p) && TE_COV[k](p), hit: open, tierMin: CELL_TIER_MIN });
  }
  for (const k of TE_BLOCKS) slices.push({ key: `b:${k}`, in: (p) => isBlock(p) && TE_BLOCK_IN[k](p), hit: won, rankMin: TE_BLOCK_RANK_MIN });
  for (const sp of TE_SPOTS) {
    slices.push({ key: `s:${sp}`, in: TE_SPOT_IN[sp], hit: never });
    slices.push({ key: `s:${sp}|routes`, in: (p) => isTERoute(p) && TE_SPOT_IN[sp](p), hit: open, tierMin: TE_BLOCK_TIER_MIN });
    slices.push({ key: `s:${sp}|run`, in: (p) => p.play_type === "run_block" && TE_SPOT_IN[sp](p), hit: won, tierMin: TE_BLOCK_TIER_MIN });
    slices.push({ key: `s:${sp}|pass`, in: (p) => p.play_type === "pass_block" && TE_SPOT_IN[sp](p), hit: won, tierMin: TE_BLOCK_TIER_MIN });
  }
  const measured = measure(ids, all, slices);
  const n = (id: string, key: string) => measured.get(id)!.get(key)!.n;
  const shares = new Map(SHARED_ROUTES.map((r) => [r, shareTiers(ids, (id) => n(id, `r:${r}`), (id) => n(id, "all"), ROUTE_TIER_MIN)]));

  const out = new Map<string, SharedTEReport>();
  for (const p of tes) {
    const m = measured.get(p.id)!;
    const total = m.get("all")!;
    if (total.n === 0) continue;
    const mine = all.get(p.id) ?? [];
    out.set(p.id, {
      ...bio(p, gamesIn(mine)), pos: "TE",
      routes: total.n, open: total.open, pctile: total.pctile, unmarked: m.get("unmarked")!.n,
      routeRows: SHARED_ROUTES.map((route) => ({
        route, ...cell(m.get(`r:${route}`)!), shareTier: shares.get(route)!.get(p.id)!,
        cov: record<SharedCoverageKey, SharedCount>(SHARED_COVERAGES, (k) => cell(m.get(`r:${route}|${k}`)!)),
      })),
      coverage: SHARED_COVERAGES.map((k) => rankedRow(k, m.get(`cov:${k}`)!)),
      snaps: mine.length, blocksTagged: m.get("tagged")!.n,
      blocks: TE_BLOCKS.map((k) => rankedRow(k, m.get(`b:${k}`)!)),
      spots: TE_SPOTS.map((spot) => ({
        spot, n: m.get(`s:${spot}`)!.n,
        routes: cell(m.get(`s:${spot}|routes`)!), run: cell(m.get(`s:${spot}|run`)!), pass: cell(m.get(`s:${spot}|pass`)!),
      })),
    });
  }
  return out;
}
