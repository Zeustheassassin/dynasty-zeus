// ============================================================
// Player comps C4: measure the "projects like" numbers on the account's own
// charting (lib/scouting/compProjection.ts). Read-only on the database.
// ============================================================
//   npx jiti scripts/model/fit-comp-projection.ts [--refresh] [--write] [--quick]
//
// --refresh reads the charting again (compsData.ts: the plays and views, and
//           the prospect, game and PFF rows the role buckets read); without
//           it the saved copy in .model-data/comps/ is used.
// --write   saves lib/scouting/models/compProjection.json; without it only
//           the report is written (.model-data/backtest/comp-projection.md,
//           git-ignored: it names prospects).
// --quick   40 deals instead of 300.
//
// What it does, per position (compsProjectionFit.ts is the method):
//   1. Every prospect's role buckets on all his games, as the hub works them
//      out. The pool is those who can be a comp (role confidence above low).
//   2. Each prospect's games dealt into two halves, DEALS times, and the
//      buckets worked out on each half: how far a reading repeats.
//   3. The weights, each reading's usual gap, the usual pair's distance.
//   4. The check: profile a prospect from one half and rank everyone's other
//      halves; how often is his own first, read on numbers measured without him.
//   5. The closest comps on full samples.
//
// Every game the role buckets read is dealt, the April import included: the
// buckets read them (route and coverage totals are real there; press and
// alignment are in-app only, roleFitWR.ts), and the drafted 2026 receivers
// are mostly import games.
//
// The Build part of the match (height, weight, the 40: lib/scouting/
// compBuild.ts, 2026-12-23) is NOT fitted here: a build is the same in both
// halves of a prospect's games, so the half test can't weigh it. Its share is
// chosen (BUILD_SHARE), its scales are read off the pool in the browser, and
// every number below, the check included, is the charting alone.
// ============================================================
import fs from "node:fs";
import path from "node:path";
import { buildWRModel } from "../../lib/scouting/aggregateMerge";
import { COMP_MIN_POOL, COMP_POSITIONS, COMP_TIERS, compTier, matchFromDistance, type CompPosition } from "../../lib/scouting/playerComps";
import {
  PROJECTION_GROUPS, canBeProjectionComp, projectionDistance, projectionMeasures, projectionValues, prospectProjection, type ProjectionModel,
} from "../../lib/scouting/compProjection";
import { ROLES, roleLabel, type RoleFit } from "../../lib/scouting/roleFit";
import { draftRoundLabel, UNDRAFTED_ROUND } from "../../lib/draftRound";
import { BACKTEST_DIR } from "./history";
import { loadCompsCharting, loadCompsRoleData } from "./compsData";
import { MIN_MEASURED_SHARE, MIN_RELIABILITY, median, seeded } from "./compsFit";
import {
  heldOutProjection, identifyProjection, leaveOneOutProjection, measureProjection, projectionModelFrom, projectionRead, roleFitsOver,
  type HalfDeal, type RoleSources, type Values,
} from "./compsProjectionFit";

const args = process.argv.slice(2);
const REFRESH = args.includes("--refresh");
const WRITE = args.includes("--write");
const DEALS = args.includes("--quick") ? 40 : 300;
const FOLDS = 5;
/** A position is shown only when the check, read on numbers measured without him, finds a prospect's own other half
 *  this many times as often as a guess would. Under it the match would mostly rank luck (TE on 2026-12-11). */
const PASS_OVER_CHANCE = 1.5;
const MODEL_FILE = path.resolve(__dirname, "../../lib/scouting/models/compProjection.json");

const pct = (x: number) => (Number.isFinite(x) ? `${Math.round(100 * x)}%` : "—");
const f2 = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? "—" : x.toFixed(2));
const round = (x: number, dp: number) => Number(x.toFixed(dp));

const charting = loadCompsCharting(REFRESH);
const roles = loadCompsRoleData(REFRESH);
const src: RoleSources = {
  prospects: roles.prospects, games: roles.games, routeStats: roles.routeStats, pffGames: roles.pffGames, pffSeasons: roles.pffSeasons,
  rbPlays: charting.rbPlays, qbPlays: charting.qbPlays, tePlays: charting.tePlays,
  routeCells: charting.routeCells, alignment: charting.alignment, routeTagCells: charting.routeTagCells,
};
const wrModel = buildWRModel(src.routeCells, src.games, src.routeTagCells);
const prospect = new Map(src.prospects.map((p) => [p.id, p]));
const nameOf = (id: string) => prospect.get(id)?.name ?? id;

const lines: string[] = [];
const say = (s = "") => { lines.push(s); console.log(s); };

// 1. Full samples.
const full = roleFitsOver(src, wrModel);

// 2. The deals: each prospect's games shuffled, the first half to A.
const gamesOf = new Map<string, string[]>();
for (const g of [...src.games].sort((a, b) => a.id.localeCompare(b.id))) {
  const list = gamesOf.get(g.prospect_id) ?? [];
  list.push(g.id);
  gamesOf.set(g.prospect_id, list);
}
const rand = seeded(1);
const halves: { a: Map<string, RoleFit>; b: Map<string, RoleFit> }[] = [];
const t0 = Date.now();
for (let k = 0; k < DEALS; k++) {
  const inA = new Set<string>();
  for (const ids of gamesOf.values()) {
    const order = ids.map((id) => ({ id, r: rand() })).sort((x, y) => x.r - y.r);
    // An odd game goes to either half.
    const cut = Math.floor(order.length / 2) + (order.length % 2 === 1 && rand() < 0.5 ? 1 : 0);
    for (const x of order.slice(0, cut)) inA.add(x.id);
  }
  halves.push({ a: roleFitsOver(src, wrModel, (id) => inA.has(id)), b: roleFitsOver(src, wrModel, (id) => !inA.has(id)) });
  if ((k + 1) % 20 === 0) console.error(`deal ${k + 1} of ${DEALS} (${Math.round((Date.now() - t0) / 1000)}s)`);
}

say(`# Player comps: projects like`);
say();
say(`Charting read ${roles.fetchedAt.slice(0, 10)}. ${DEALS} deals of each prospect's games into two halves. A reading is read at ${MIN_RELIABILITY}+ reliability at the full sample, measured on at least ${pct(MIN_MEASURED_SHARE)} of the pool.`);

const out: Record<string, unknown> = {};

for (const position of COMP_POSITIONS as readonly CompPosition[]) {
  const fits = new Map([...full].filter(([, f]) => f.pos === position));
  const eligible = new Map([...fits].filter(([, f]) => canBeProjectionComp(f)));
  const values = new Map<string, Values>([...eligible].map(([id, f]) => [id, projectionValues(position, f)]));
  const drafted = [...eligible.keys()].filter((id) => prospect.get(id)?.draft_round != null && prospect.get(id)?.draft_round !== UNDRAFTED_ROUND).length;
  const byClass = new Map<number, number>();
  for (const id of eligible.keys()) { const y = prospect.get(id)!.draft_class_year; byClass.set(y, (byClass.get(y) ?? 0) + 1); }
  say();
  say(`## ${position}: ${eligible.size} prospects can be a comp (${fits.size} have role buckets; ${drafted} drafted; by class ${[...byClass].sort((a, b) => a[0] - b[0]).map(([y, n]) => `${y}: ${n}`).join(", ")})`);
  say();
  if (eligible.size < 3) { say(`Too few to read at all.`); continue; }

  // Only prospects who can be a comp on their full sample are measured, on the halves where both halves have buckets.
  const deals: HalfDeal[] = halves.map((h) => {
    const a = new Map<string, Values>(), b = new Map<string, Values>();
    for (const id of eligible.keys()) {
      const fa = h.a.get(id), fb = h.b.get(id);
      if (!fa || !fb) continue;
      a.set(id, projectionValues(position, fa));
      b.set(id, projectionValues(position, fb));
    }
    return { a, b };
  });
  const measured = measureProjection(position, deals);
  const model: ProjectionModel = projectionModelFrom(position, values, measured);
  const se = leaveOneOutProjection(position, deals.slice(0, Math.min(DEALS, 40)), [...eligible.keys()]);
  const enough = eligible.size >= COMP_MIN_POOL && model.fitted;
  if (eligible.size < COMP_MIN_POOL) say(`Under ${COMP_MIN_POOL} prospects: NOT fitted (the app shows no ${position} "projects like" comps yet). The readings below are a first look only.`);

  const label = new Map<string, string>();
  for (const r of ROLES[position]) label.set(`role.${r.key}`, r.label);
  for (const f of fits.values()) for (const m of projectionMeasures(position)) {
    if (m.group === "skill" && !label.has(m.key) && f.features[m.id]) label.set(m.key, `${f.features[m.id]!.label}${f.features[m.id]!.kind === "usage" ? " (usage: left out)" : ""}`);
  }
  say(`On a half of his games ${measured.pool.toFixed(0)} of them have buckets on both halves (a deal's average).`);
  say();
  say(`| Reading | Group | Prospects | Own halves' gap | Two prospects' gap | Reliability on a half ± SE | At the full sample | Weight |`);
  say(`|---|---|---|---|---|---|---|---|`);
  for (const m of measured.measures) {
    if (!(m.players > 0)) continue;
    const g = PROJECTION_GROUPS.find((x) => x.key === m.group)!.label;
    const w = model.measures[m.key].weight;
    const why = w > 0 ? pct(w) : m.reliability >= MIN_RELIABILITY && !projectionRead(m, measured.pool) ? "too few prospects" : "not read";
    say(`| ${label.get(m.key) ?? m.key} | ${g} | ${m.players.toFixed(0)} | ${Math.sqrt(m.self).toFixed(3)} | ${Math.sqrt(m.other).toFixed(3)} | ${f2(m.halfReliability)} ± ${f2(se.get(m.key))} | ${f2(m.reliability)} | ${why} |`);
  }
  say();

  say(`Own other half among everyone's other halves:`);
  say();
  say(`| Read with | First | In the first 3 | Mean place | Chance |`);
  say(`|---|---|---|---|---|`);
  const row = (name: string, r: { first: number; top3: number; meanPlace: number; chance: number }) =>
    `| ${name} | ${pct(r.first)} | ${pct(r.top3)} | ${r.meanPlace.toFixed(1)} | ${pct(r.chance)} |`;
  const fitted = identifyProjection(position, deals, () => model);
  say(row("The fitted numbers", fitted));
  const held = enough ? heldOutProjection(position, values, deals, FOLDS) : null;
  if (held) say(row(`Measured on other prospects (${FOLDS} folds)`, held));
  const fit = held != null && held.first >= PASS_OVER_CHANCE * held.chance;
  for (const g of PROJECTION_GROUPS) {
    const alone: ProjectionModel = {
      ...model,
      measures: Object.fromEntries(projectionMeasures(position).map((m) => [m.key, { ...model.measures[m.key], weight: m.group === g.key ? model.measures[m.key].weight : 0 }])),
    };
    if (!Object.values(alone.measures).some((m) => m.weight > 0)) { say(`| ${g.label} alone | not read | | | |`); continue; }
    say(row(`${g.label} alone`, identifyProjection(position, deals, () => alone)));
  }
  say();
  if (held) {
    say(fit
      ? `Shown: measured on other prospects, his own other half comes first ${(held.first / held.chance).toFixed(1)} times as often as a guess (it takes ${PASS_OVER_CHANCE}).`
      : `NOT shown: measured on other prospects, his own other half comes first ${(held.first / held.chance).toFixed(1)} times as often as a guess (it takes ${PASS_OVER_CHANCE}), so the match would mostly rank luck.`);
    say();
  }

  // 5. Full samples.
  const ids = [...values.keys()];
  const pairs: number[] = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const d = projectionDistance(position, model, values.get(ids[i])!, values.get(ids[j])!);
    if (d) pairs.push(matchFromDistance(d.distance, model.typical));
  }
  const tierShare = (xs: readonly number[]) => COMP_TIERS.map((t) => `${t.tier} ${pct(xs.filter((x) => compTier(x) === t.tier).length / Math.max(1, xs.length))}`).join(" · ");
  const forced: ProjectionModel = { ...model, fitted: true };
  const tops = [...fits.keys()].map((id) => ({ id, state: prospectProjection(position, fits, id, forced, 3) }));
  const best = tops.flatMap((t) => (t.state.kind === "comps" && eligible.has(t.id) ? [t.state.comps[0].match] : []));
  say(`Match on full samples: a usual pair is at distance ${model.typical.toFixed(2)} (match 50). All ${pairs.length} pairs: ${tierShare(pairs)}.`);
  say(`A prospect's own two halves of games read a median match of ${fitted.ownMatch.toFixed(0)} with each other (half the sample each, so a full sample would read higher).`);
  if (best.length) say(`Each prospect's closest comp: median ${median(best).toFixed(0)}, lowest ${Math.min(...best).toFixed(0)}, highest ${Math.max(...best).toFixed(0)}; ${tierShare(best)}.`);
  say();
  const pick = (id: string) => {
    const p = prospect.get(id)!;
    return p.draft_round == null ? `${p.draft_class_year}` : p.draft_round === UNDRAFTED_ROUND ? `${p.draft_class_year} undrafted` : `${p.draft_class_year} ${draftRoundLabel(p.draft_round)} rd`;
  };
  say(`| Prospect | Class | Projects as | Sample | Closest | 2nd | 3rd |`);
  say(`|---|---|---|---|---|---|---|`);
  for (const t of tops.sort((a, b) => nameOf(a.id).localeCompare(nameOf(b.id)))) {
    const f = fits.get(t.id)!;
    const comps = t.state.kind === "comps" ? t.state.comps : [];
    const cell = (i: number) => (comps[i] ? `${nameOf(comps[i].id)} ${comps[i].match.toFixed(0)} (${comps[i].role}; ${pick(comps[i].id)})` : "—");
    say(`| ${nameOf(t.id)} | ${pick(t.id)} | ${roleLabel(f)} | ${f.sample.n} ${f.sample.unit}${f.confidence === "low" ? " (thin)" : ""} | ${cell(0)} | ${cell(1)} | ${cell(2)} |`);
  }

  out[position] = {
    fitted: fit,
    typical: round(model.typical, 4),
    measures: Object.fromEntries(Object.entries(model.measures).map(([k, m]) => [k, { weight: round(m.weight, 4), scale: round(m.scale, 6), reliability: round(m.reliability, 2) }])),
    fit: {
      players: eligible.size,
      ...(held ? { first: round(held.first, 3), chance: round(held.chance, 3) } : {}),
      ownMatch: round(fitted.ownMatch, 0),
    },
  };
}

fs.mkdirSync(BACKTEST_DIR, { recursive: true });
const report = path.join(BACKTEST_DIR, "comp-projection.md");
fs.writeFileSync(report, lines.join("\n") + "\n");
console.log(`\nreport: ${report}`);
if (WRITE) {
  fs.writeFileSync(MODEL_FILE, JSON.stringify({ fittedAt: new Date().toISOString().slice(0, 10), charting: roles.fetchedAt.slice(0, 10), positions: out }, null, 2) + "\n");
  console.log(`model: ${MODEL_FILE}`);
}
