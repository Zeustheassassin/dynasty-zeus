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
// It feeds no score.
import MODEL_JSON from "./models/compProjection.json";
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

export interface ProjectionMeasure {
  /** "role.x", "skill.press". */
  key: string;
  group: ProjectionGroup;
  /** The role key, or the feature key in the role fit. */
  id: string;
}

/** Every reading a profile can carry: each role with a recipe, then each feature a recipe counts (a gate alone
 *  is not a reading: it only cuts; RESTATED ones are left out). The last-resort role (WR Special Teams) is 100 minus
 *  the others, so it adds nothing. */
export function projectionMeasures(position: CompPosition): ProjectionMeasure[] {
  const out: ProjectionMeasure[] = ROLES[position].filter((r) => !r.remainder).map((r) => ({ key: `role.${r.key}`, group: "role", id: r.key }));
  const seen = new Set<string>(RESTATED[position] ?? []);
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
 *  something) is left out, and so is a feature he has no reading for. */
export function projectionValues(position: CompPosition, fit: RoleFit): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of projectionMeasures(position)) {
    if (m.group === "role") {
      const match = matchFor(fit, m.id as RoleKey);
      if (match) out[m.key] = match.pct / 100;
    } else {
      const f = fit.features[m.id];
      if (f && f.kind !== "usage") out[m.key] = f.fit;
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

export interface ProjectionMatch {
  id: string;
  match: number;
  tier: CompTier;
  coverage: number;
  /** Each group's own match, best first. */
  groups: { key: ProjectionGroup; label: string; match: number }[];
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
  | { kind: "comps"; pool: number; thin: boolean; role: string; sample: { n: number; unit: string }; comps: ProjectionMatch[] };

export function prospectProjection(
  position: CompPosition, fits: ReadonlyMap<string, RoleFit>, id: string,
  /** Null = the position has no saved numbers. */
  model: ProjectionModel | null | undefined = PROJECTION_MODEL[position], limit = 5,
  /** Offer only these as comps (C5: the ones who have reached the NFL). The pool and the gates before `none` don't change. */
  among?: (id: string) => boolean,
): ProspectProjection {
  const pool = [...fits].filter(([, f]) => f.pos === position && canBeProjectionComp(f));
  const n = pool.length;
  if (n < COMP_MIN_POOL) return { kind: "pool_small", pool: n };
  if (!model || !model.fitted) return { kind: "not_fitted", pool: n };
  const mine = fits.get(id);
  if (!mine || mine.pos !== position) return { kind: "no_role", pool: n };
  const me = projectionValues(position, mine);
  const comps: ProjectionMatch[] = [];
  for (const [otherId, fit] of pool) {
    if (otherId === id || (among && !among(otherId))) continue;
    const d = projectionDistance(position, model, me, projectionValues(position, fit));
    if (!d) continue;
    const match = matchFromDistance(d.distance, model.typical);
    const groups = PROJECTION_GROUPS.flatMap((g) => {
      const gd = d.byGroup[g.key];
      return gd == null ? [] : [{ key: g.key, label: g.label, match: matchFromDistance(gd, model.typical) }];
    }).sort((x, y) => y.match - x.match);
    comps.push({
      id: otherId, match, tier: compTier(match), coverage: d.coverage, groups, role: roleLabel(fit),
      roles: roleRows(position, mine, fit), ...traits(position, mine, fit), sample: fit.sample, confidence: fit.confidence,
    });
  }
  if (!comps.length) return { kind: "none", pool: n };
  comps.sort((a, b) => b.match - a.match || a.id.localeCompare(b.id));
  return { kind: "comps", pool: n, thin: !canBeProjectionComp(mine), role: roleLabel(mine), sample: mine.sample, comps: comps.slice(0, limit) };
}
