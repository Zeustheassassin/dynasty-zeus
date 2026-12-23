// Player comps C4 (2026-12-11): "projects like". Which of the user's own
// prospects at the position has the most similar profile for the next level.
//
// The user, after C3 ("used like", playerComps.ts): "i feel like the comp tool
// you made matches these players much more on How they are used and what they
// faced rather than Matching there success rates on certain routes and there
// projected positioning at the pro level", then: "i am much more looking for
// the comp tool to basically say These players have the most simular profiles
// for the next level. So that eventually i can look at someone and be like OOO
// his profile really matches these 3 recievers who had a ton of success at the
// NFL level".
//
// The profile is the one the app already has: his role buckets (roleFit.ts).
// Nothing is scored again here, so a comp always agrees with the Role columns
// on the Big Board.
//   - Projected role: his match % at every role of the position (X, Z, Slot,
//     Gadget; Three-down, Zone, ...), as the user's recipes grade them, size
//     drop included.
//   - How he wins: the skill and build readings under those roles (vs press,
//     vs man, the route groups, 50/50 balls, yards after the catch; a back's
//     zone and gap runs, pass protection, hands; ...), each already pulled to
//     average for its sample. Where he lined up (a usage reading) is left to
//     "used like".
//   - Build (2026-12-23, compBuild.ts): his height, weight and 40, the best on
//     file (listed sizes and a projected 40 until he is measured and timed).
//     The user: "I still think we primarily want to pair the players by the
//     charting results (what they are good at) but I dont need a 6'5" Power
//     slot paired in with a 5'8" Speed Slot even if they have success at the
//     same routes. Its a completly different proto type WR." It is BUILD_SHARE
//     of the match and the charting (the two groups above) the rest. A back's
//     "Build" reading in his role buckets (his weight) is left out of How he
//     wins, so his weight counts once.
//
// Who is compared: every prospect at the position with role buckets, whatever
// his class, so the drafted 2026 class is in the pool. A prospect on a thin
// sample (role confidence "low") sits near average on everything and would
// "match" every average player, so he can have comps but is never offered as
// one.
//
// Two profiles' distance: each reading's squared gap over the pool's usual one
// (`scale`), averaged at its `weight`; match = 100 x 0.5^((distance / typical)^2)
// as in playerComps.ts (100 = the same profile, 50 = a usual pair). The weights
// are measured, not chosen (scripts/model/fit-comp-projection.ts writes
// models/compProjection.json): each prospect's games are dealt into two halves
// and his role buckets worked out on each; a reading counts as far as a
// prospect's two halves agree more than two prospects' do, each of the two
// groups counting once. A reading under MIN_RELIABILITY there is not read.
//
// With the build: total = (1 - BUILD_SHARE) x (charting distance / typical)^2
// + BUILD_SHARE x (build distance / its typical)^2, over the pool's usual
// total (its median pair, worked out on the pool as it stands), so 50 is still
// a usual pair. A pair with no size or 40 in common counts a usual build gap.
// The share is chosen, not measured: a build is the same in both halves of a
// prospect's games, so the half test can't weigh it (and the fit's check stays
// on the charting alone).
//
// It feeds no score.
import MODEL_JSON from "./models/compProjection.json";
import { BUILD_SHARE, buildDistance, buildModel, type BuildKey, type BuildModel, type CompBuild } from "./compBuild";
import { COMP_MIN_POOL, compTier, matchFromDistance, type CompPosition, type CompTier } from "./playerComps";
import { ROLES, matchFor, roleInfo, roleLabel, type BucketRecipe, type RoleConfidence, type RoleFit, type RoleKey } from "./roleFit";
import { QB_MIN_THROWS, QB_RECIPES } from "./roleFitQB";
import { RB_MIN_RUNS, RB_RECIPES } from "./roleFitRB";
import { TE_MIN_SNAPS, TE_RECIPES } from "./roleFitTE";
import { WR_MIN_ROUTES, WR_RECIPES } from "./roleFitWR";

export const PROJECTION_RECIPES: Record<CompPosition, readonly BucketRecipe[]> = { QB: QB_RECIPES, RB: RB_RECIPES, WR: WR_RECIPES, TE: TE_RECIPES };

/** What a prospect needs charted before he has role buckets at all. */
export const PROJECTION_MIN: Record<CompPosition, { n: number; unit: string }> = {
  QB: { n: QB_MIN_THROWS, unit: "graded throws" },
  RB: { n: RB_MIN_RUNS, unit: "runs" },
  WR: { n: WR_MIN_ROUTES, unit: "routes" },
  TE: { n: TE_MIN_SNAPS, unit: "snaps" },
};

/** A pair is compared when it has readings for at least this share of the weight. */
export const PROJECTION_MIN_COVERAGE = 0.5;

export type ProjectionGroup = "role" | "skill";
export const PROJECTION_GROUPS: readonly { key: ProjectionGroup; label: string }[] = [
  { key: "role", label: "Projected role" },
  { key: "skill", label: "How he wins" },
];

/** Readings a recipe counts that only restate another one in the profile: its reverse (a back "not good in pass
 *  protection" beside his pass protection, "stuffed" beside "not stuffed") or the weaker of two already there (a back's
 *  weaker run scheme, a tight end's weaker side). Left out, so a skill counts once and "both do it well" reads one way. */
const RESTATED: Partial<Record<CompPosition, readonly string[]>> = {
  RB: ["passProWeak", "recvWeak", "stuffed", "schemeMin"],
  TE: ["bothMin"],
};

/** Readings a recipe counts that are his build (a back's weight): the Build part reads it (compBuild.ts), so it is
 *  not also one of the skills. */
const BODY: Partial<Record<CompPosition, readonly string[]>> = { RB: ["build"] };

export interface ProjectionMeasure {
  /** "role.x", "skill.press". */
  key: string;
  group: ProjectionGroup;
  /** The role key, or the feature key in the role fit. */
  id: string;
}

/** Every reading a profile can carry: each role with a recipe, then each feature a recipe counts (a gate alone
 *  is not a reading: it only cuts; RESTATED and BODY ones are left out). The last-resort role (WR Special Teams) is 100 minus
 *  the others, so it adds nothing. */
export function projectionMeasures(position: CompPosition): ProjectionMeasure[] {
  const out: ProjectionMeasure[] = ROLES[position].filter((r) => !r.remainder).map((r) => ({ key: `role.${r.key}`, group: "role", id: r.key }));
  const seen = new Set<string>([...(RESTATED[position] ?? []), ...(BODY[position] ?? [])]);
  for (const recipe of PROJECTION_RECIPES[position]) {
    for (const ing of recipe.ingredients) {
      if (seen.has(ing.feature)) continue;
      seen.add(ing.feature);
      out.push({ key: `skill.${ing.feature}`, group: "skill", id: ing.feature });
    }
  }
  return out;
}

/** A prospect's readings, 0 to 1, keyed as projectionMeasures. A usage feature (where he lined up, how often he ran
 *  something) is left out, so is his build (the Build part's), and so is a feature he has no reading for. */
export function projectionValues(position: CompPosition, fit: RoleFit): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of projectionMeasures(position)) {
    if (m.group === "role") {
      const match = matchFor(fit, m.id as RoleKey);
      if (match) out[m.key] = match.pct / 100;
    } else {
      const f = fit.features[m.id];
      if (f && f.kind === "skill") out[m.key] = f.fit;
    }
  }
  return out;
}

export interface ProjectionMeasureModel {
  /** Its share of the distance (0 = not read). */
  weight: number;
  /** The pool's usual squared gap in this reading. */
  scale: number;
  /** Its reliability at the pool's usual sample: the share of a gap between two prospects that is the player. */
  reliability: number;
}
export interface ProjectionModel {
  /** False = too few prospects to measure: nothing is shown. */
  fitted: boolean;
  /** The distance of a usual pair: match 50. */
  typical: number;
  measures: Record<string, ProjectionMeasureModel>;
  /** How the fit checked it: a prospect's own other half of games ranked first of everyone's (`first`, measured on
   *  other prospects; `chance` = a guess), and what his own two halves read with each other (`ownMatch`). */
  fit?: { players: number; first?: number; chance?: number; ownMatch?: number };
}

export const PROJECTION_MODEL: Partial<Record<CompPosition, ProjectionModel>> =
  (MODEL_JSON as unknown as { positions: Partial<Record<CompPosition, ProjectionModel>> }).positions;

export interface ProjectionDistance {
  /** 0 = the same profile, `typical` = a usual pair. */
  distance: number;
  /** The share of the model's weight both have a reading for. */
  coverage: number;
  /** Each group's own distance (null when the pair shares none of its readings). */
  byGroup: Record<ProjectionGroup, number | null>;
}

/** Two profiles' distance, or null when they share readings for under PROJECTION_MIN_COVERAGE of the weight. */
export function projectionDistance(
  position: CompPosition, model: ProjectionModel, a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>,
): ProjectionDistance | null {
  let sum = 0, weight = 0, all = 0;
  const part: Record<ProjectionGroup, { sum: number; weight: number }> = { role: { sum: 0, weight: 0 }, skill: { sum: 0, weight: 0 } };
  for (const m of projectionMeasures(position)) {
    const mm = model.measures[m.key];
    if (!mm || !(mm.weight > 0) || !(mm.scale > 0)) continue;
    all += mm.weight;
    const x = a[m.key], y = b[m.key];
    if (x == null || y == null) continue;
    const d = (x - y) ** 2 / mm.scale;
    sum += mm.weight * d;
    weight += mm.weight;
    part[m.group].sum += mm.weight * d;
    part[m.group].weight += mm.weight;
  }
  if (!(all > 0) || weight / all < PROJECTION_MIN_COVERAGE) return null;
  const of = (g: ProjectionGroup) => (part[g].weight > 0 ? Math.sqrt(part[g].sum / part[g].weight) : null);
  return { distance: Math.sqrt(sum / weight), coverage: weight / all, byGroup: { role: of("role"), skill: of("skill") } };
}

/** One reading both sit clear of average on (shared), or that sets them apart (differs). */
export interface ProjectionTrait {
  key: string;
  label: string;
  /** Each one's reading as the role fit words it: "+6.2 pts on 48 routes". */
  his: string;
  theirs: string;
  hisFit: number;
  theirFit: number;
  /** Shared: 1 = both above average, -1 = both below. Differs: 1 = he is the better of the two, -1 = the comp. */
  side: 1 | -1;
}

export interface ProjectionRoleRow { role: RoleKey; label: string; his: number; theirs: number }

/** The build part of one comp: both builds, and what the two were compared on. */
export interface ProjectionBuild {
  /** 100 = the same build, 50 = as far apart as two builds at the position usually are. */
  match: number;
  his: CompBuild;
  theirs: CompBuild;
  /** The readings both have. */
  read: BuildKey[];
}

export interface ProjectionMatch {
  id: string;
  match: number;
  tier: CompTier;
  coverage: number;
  /** The charting alone (projected role and how he wins): the match with no build part. */
  charting: number;
  /** Each part's own match, best first. */
  groups: { key: ProjectionGroup | "build"; label: string; match: number }[];
  /** Absent when the position has no build part, or the two have no size or 40 in common. */
  build?: ProjectionBuild;
  /** The comp's role as the Big Board names it ("X / Z"). */
  role: string;
  /** Both players' match % at the roles either reads highest at, his highest first. */
  roles: ProjectionRoleRow[];
  shared: ProjectionTrait[];
  differs: ProjectionTrait[];
  /** The comp's sample behind his buckets. */
  sample: { n: number; unit: string };
  confidence: RoleConfidence;
}

/** Average is 0.5; the scales were set so the best tenth at a reading sit near 0.8. Clear of average = 0.1 away. */
const SHARED_EDGE = 0.1;
const SHARED_MAX = 4;
const DIFFERS_GAP = 0.25;
const DIFFERS_MAX = 2;
const ROLE_ROWS = 4;

function traits(position: CompPosition, me: RoleFit, other: RoleFit): { shared: ProjectionTrait[]; differs: ProjectionTrait[] } {
  const shared: (ProjectionTrait & { rank: number })[] = [], differs: (ProjectionTrait & { rank: number })[] = [];
  const said = new Set<string>();
  for (const m of projectionMeasures(position)) {
    if (m.group !== "skill") continue;
    const a = me.features[m.id], b = other.features[m.id];
    if (!a || !b || a.kind === "usage" || b.kind === "usage") continue;
    // A reading built from another (WR "wins as an X" from his X routes) repeats its words: say it once.
    const words = `${a.display}|${b.display}`;
    if (said.has(words)) continue;
    const row = { key: m.key, label: a.label, his: a.display, theirs: b.display, hisFit: a.fit, theirFit: b.fit };
    const da = a.fit - 0.5, db = b.fit - 0.5;
    if (Math.sign(da) === Math.sign(db) && Math.min(Math.abs(da), Math.abs(db)) >= SHARED_EDGE) {
      shared.push({ ...row, side: da > 0 ? 1 : -1, rank: Math.min(Math.abs(da), Math.abs(db)) });
      said.add(words);
    } else if (Math.abs(a.fit - b.fit) >= DIFFERS_GAP) {
      differs.push({ ...row, side: a.fit > b.fit ? 1 : -1, rank: Math.abs(a.fit - b.fit) });
      said.add(words);
    }
  }
  const top = (xs: (ProjectionTrait & { rank: number })[], n: number): ProjectionTrait[] =>
    xs.sort((x, y) => y.rank - x.rank || x.key.localeCompare(y.key)).slice(0, n).map((x) => ({
      key: x.key, label: x.label, his: x.his, theirs: x.theirs, hisFit: x.hisFit, theirFit: x.theirFit, side: x.side,
    }));
  return { shared: top(shared, SHARED_MAX), differs: top(differs, DIFFERS_MAX) };
}

function roleRows(position: CompPosition, me: RoleFit, other: RoleFit): ProjectionRoleRow[] {
  const rows: ProjectionRoleRow[] = [];
  for (const r of ROLES[position]) {
    if (r.remainder) continue;
    const a = matchFor(me, r.key), b = matchFor(other, r.key);
    if (a && b) rows.push({ role: r.key, label: roleInfo(r.key).label, his: a.pct, theirs: b.pct });
  }
  return rows.sort((x, y) => Math.max(y.his, y.theirs) - Math.max(x.his, x.theirs)).slice(0, ROLE_ROWS).sort((x, y) => y.his - x.his);
}

/** A prospect can be offered as a comp once his buckets rest on more than a thin sample. */
export const canBeProjectionComp = (fit: RoleFit): boolean => fit.confidence !== "low";

/**
 * What his page shows, in the order it is checked:
 * - `pool_small`: under COMP_MIN_POOL prospects at the position can be a comp.
 * - `not_fitted`: there are enough, but the fit hasn't been run on the position (models/compProjection.json).
 * - `no_role`: he has no role buckets yet (under PROJECTION_MIN).
 * - `none`: nobody shares enough readings with him.
 * - `comps`: the closest, best first. `thin` = his own buckets rest on a thin sample, so he reads near average.
 * `pool` is the prospects who can be a comp, him included when he can.
 */
export type ProspectProjection =
  | { kind: "pool_small"; pool: number }
  | { kind: "not_fitted"; pool: number }
  | { kind: "no_role"; pool: number }
  | { kind: "none"; pool: number }
  | {
      kind: "comps"; pool: number; thin: boolean; role: string; sample: { n: number; unit: string }; comps: ProjectionMatch[];
      /** The build part, when the position has one: his own build (null = nothing on file) and how the pool's stand. */
      build?: { his: CompBuild | null; have: BuildModel["have"]; read: BuildKey[] };
    };

const medianOf = (xs: number[]): number => {
  if (!xs.length) return 1;
  xs.sort((x, y) => x - y);
  const mid = xs.length >> 1;
  return xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
};

export function prospectProjection(
  position: CompPosition, fits: ReadonlyMap<string, RoleFit>, id: string,
  /** Null = the position has no saved numbers. */
  model: ProjectionModel | null | undefined = PROJECTION_MODEL[position], limit = 5,
  /** Offer only these as comps (C5: the ones who have reached the NFL). The pool and the gates before `none` don't change. */
  among?: (id: string) => boolean,
  /** Every prospect's build (compBuild.ts). Without it the match is the charting alone. */
  builds?: ReadonlyMap<string, CompBuild>,
): ProspectProjection {
  const pool = [...fits].filter(([, f]) => f.pos === position && canBeProjectionComp(f));
  const n = pool.length;
  if (n < COMP_MIN_POOL) return { kind: "pool_small", pool: n };
  if (!model || !model.fitted) return { kind: "not_fitted", pool: n };
  const mine = fits.get(id);
  if (!mine || mine.pos !== position) return { kind: "no_role", pool: n };
  const me = projectionValues(position, mine);
  const values = new Map(pool.map(([pid, f]) => [pid, projectionValues(position, f)]));
  const bm = builds ? buildModel(pool.flatMap(([pid]) => { const b = builds.get(pid); return b ? [b] : []; })) : null;
  // A pair's total: the charting, and with a build part the build at BUILD_SHARE (1 = a usual pair on each).
  const pair = (a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>, ba: CompBuild | undefined, bb: CompBuild | undefined) => {
    const d = projectionDistance(position, model, a, b);
    if (!d) return null;
    const chart = (d.distance / model.typical) ** 2;
    if (!bm) return { d, bd: null, total: chart };
    const bd = ba && bb ? buildDistance(bm.scale, ba, bb) : null;
    // No size or 40 in common: a usual build gap, so an unknown build neither helps nor costs.
    return { d, bd, total: (1 - BUILD_SHARE) * chart + BUILD_SHARE * (bd ? (bd.distance / bm.typical) ** 2 : 1) };
  };
  // With a build part the usual pair's total is no longer 1: read it off the pool, so 50 stays a usual pair.
  let usual = 1;
  if (bm) {
    const totals: number[] = [];
    for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) {
      const p = pair(values.get(pool[i][0])!, values.get(pool[j][0])!, builds!.get(pool[i][0]), builds!.get(pool[j][0]));
      if (p) totals.push(p.total);
    }
    usual = medianOf(totals) || 1;
  }
  const myBuild = builds?.get(id);
  const comps: ProjectionMatch[] = [];
  for (const [otherId, fit] of pool) {
    if (otherId === id || (among && !among(otherId))) continue;
    const theirBuild = builds?.get(otherId);
    const p = pair(me, values.get(otherId)!, myBuild, theirBuild);
    if (!p) continue;
    const { d, bd } = p;
    const charting = matchFromDistance(d.distance, model.typical);
    const match = bm ? matchFromDistance(Math.sqrt(p.total / usual), 1) : charting;
    const build: ProjectionBuild | undefined = bm && bd && myBuild && theirBuild
      ? { match: matchFromDistance(bd.distance, bm.typical), his: myBuild, theirs: theirBuild, read: bd.read } : undefined;
    const groups: ProjectionMatch["groups"] = PROJECTION_GROUPS.flatMap((g) => {
      const gd = d.byGroup[g.key];
      return gd == null ? [] : [{ key: g.key, label: g.label, match: matchFromDistance(gd, model.typical) }];
    });
    if (build) groups.push({ key: "build", label: "Build", match: build.match });
    groups.sort((x, y) => y.match - x.match);
    comps.push({
      id: otherId, match, tier: compTier(match), coverage: d.coverage, charting, groups, ...(build ? { build } : {}), role: roleLabel(fit),
      roles: roleRows(position, mine, fit), ...traits(position, mine, fit), sample: fit.sample, confidence: fit.confidence,
    });
  }
  if (!comps.length) return { kind: "none", pool: n };
  comps.sort((a, b) => b.match - a.match || a.id.localeCompare(b.id));
  return {
    kind: "comps", pool: n, thin: !canBeProjectionComp(mine), role: roleLabel(mine), sample: mine.sample, comps: comps.slice(0, limit),
    ...(bm ? { build: { his: myBuild ?? null, have: bm.have, read: (Object.keys(bm.scale) as BuildKey[]).filter((k) => bm.scale[k] > 0) } } : {}),
  };
}
