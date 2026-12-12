// ============================================================
// Player comps: the fingerprint's numbers (player comps C1, 2026-12-11). Offline.
// ============================================================
//   npx jiti scripts/model/fit-player-comps.ts [--refresh] [--write] [--quick]
//
// Fits lib/scouting/models/playerComps.json, the numbers behind "which of my
// charted prospects is used most like this one" (lib/scouting/playerComps.ts),
// on the account's own in-app charting (compsData.ts reads it read-only;
// --refresh reads it again). Nothing is written to the database.
//
// Per position, over the prospects with COMP_MIN_GAMES in-app games
// (compsFit.ts has the method):
//
//   1. each mix          a prospect's own two halves of games against two
//                        prospects' halves: how much of the mix is the player
//                        (its reliability, and how sure that is from leaving
//                        each prospect out in turn), the prior that follows,
//                        and each category's half-to-half correlation.
//   2. the weights       reliability at the usual sample, each group once;
//                        a mix under 0.3 is not read, nor one that under half
//                        the position's prospects have the plays for.
//   3. the check         profile a prospect from one half: where does his own
//                        other half rank among everyone's? With the fitted
//                        numbers, with numbers measured on other prospects
//                        only (5 folds), with even weights, and with each
//                        group on its own.
//   4. the matches       what the 0–100 match and its tiers look like on the
//                        full samples, and every prospect's closest three.
//   5. how good (C3)     the same test on the "how good" measures
//                        (compQuality.ts: points above expected, and the
//                        charted rates the AE Score counts): which repeat,
//                        their priors and weights, and what the results match
//                        looks like on the full samples. Then the test that
//                        keeps the results out of the match: is a prospect's
//                        own other half found more often on use and results
//                        together than on use alone? (The app ranks on use.)
//
// A position with under FIT_MIN_PLAYERS prospects is not fitted: even weights
// and a default prior, and the app shows no comps for it (COMP_MIN_POOL).
//
// --write saves the model; without it only the report is written
// (.model-data/backtest/player-comps.md, git-ignored: it names prospects).
// ============================================================
import fs from "node:fs";
import path from "node:path";
import {
  COMP_GROUPS, COMP_MIN_GAMES, COMP_MIN_POOL, COMP_POSITIONS, COMP_QUALITY, COMP_TIERS, buildCompPool, closestComps, compDistance, compMixes, compPlayers,
  matchFromDistance, compTier, qbGameTallies, qualityMeasures, qualityModel, rbGameTallies, teGameTallies, wrGameTallies,
  type CompPlayer, type CompPosition, type CompQualityModel, type CompTally, type QualityTally,
} from "../../lib/scouting/playerComps";
import { qualityGameTallies, type QualitySources } from "../../lib/scouting/compQuality";
import { BACKTEST_DIR } from "./history";
import { loadCompsCharting } from "./compsData";
import {
  MIN_MEASURED_SHARE, MIN_RELIABILITY, defaultModel, heldOut, identify, isRead, leaveOneOut, leaveOneOutQuality, measureMixes, measureQuality, median,
  modelFromMeasures, reweighted, type FitModel, type FitPlayer, type Identified, type MixMeasure, type QualityMeasure,
} from "./compsFit";

const args = process.argv.slice(2);
const REFRESH = args.includes("--refresh");
const WRITE = args.includes("--write");
const DEALS = args.includes("--quick") ? 40 : 300;
const FOLDS = 5;
/** Prospects a position needs for its numbers to be measured (the app's own floor for showing comps). */
const FIT_MIN_PLAYERS = COMP_MIN_POOL;
const MODEL_FILE = path.resolve(__dirname, "../../lib/scouting/models/playerComps.json");

const pct = (x: number) => (Number.isFinite(x) ? `${Math.round(100 * x)}%` : "—");
const f2 = (x: number | null) => (x == null || !Number.isFinite(x) ? "—" : x.toFixed(2));
const round = (x: number, dp: number) => Number(x.toFixed(dp));

const data = loadCompsCharting(REFRESH);
const nameOf = new Map(data.prospects.map((p) => [p.id, p.name]));

const tallies: Record<CompPosition, Map<string, CompTally>> = {
  QB: qbGameTallies(data.qbPlays),
  RB: rbGameTallies(data.rbPlays),
  TE: teGameTallies(data.tePlays),
  WR: wrGameTallies({ alignment: data.alignment, routeCells: data.routeCells, routeCounts: data.routeCounts }),
};

const qualitySources: QualitySources = {
  rbPlays: data.rbPlays, qbPlays: data.qbPlays, tePlays: data.tePlays, alignment: data.alignment, routeCells: data.routeCells,
  routeCounts: data.routeCounts, games: data.games, routeTagCells: data.routeTagCells,
};
const results: Record<CompPosition, Map<string, QualityTally>> = {
  QB: qualityGameTallies("QB", qualitySources),
  RB: qualityGameTallies("RB", qualitySources),
  TE: qualityGameTallies("TE", qualitySources),
  WR: qualityGameTallies("WR", qualitySources),
};

const lines: string[] = [];
const say = (s = "") => { lines.push(s); console.log(s); };

say(`# Player comps: the fingerprint's numbers`);
say();
say(`Charting read ${data.fetchedAt.slice(0, 10)}; in-app games only (created from 2026-05-01); ${DEALS} random deals of each prospect's games into halves.`);

const idRow = (label: string, r: Identified) =>
  `| ${label} | ${pct(r.first)} | ${pct(r.top3)} | ${r.meanRank.toFixed(1)} | ${pct(r.chance)} |`;

function measureTable(position: CompPosition, measures: readonly MixMeasure[], model: FitModel, se: ReadonlyMap<string, number>) {
  const labels = new Map(compMixes(position).map((m) => [m.key, m]));
  say(`| Mix | Prospects | Plays (half / full) | Reliability (half, ± its standard error) | Prior (plays) | Reliability (full) | Weight | Half-to-half r by category |`);
  say(`|---|---|---|---|---|---|---|---|`);
  for (const m of measures) {
    const spec = labels.get(m.key)!;
    const cats = m.cats.map((c, i) => `${spec.cats[i][1]} ${pct(c.share)} r ${f2(c.r)}`).join(" · ");
    say(`| ${spec.label} (${m.group}) | ${m.players.toFixed(0)} | ${m.halfPlays.toFixed(0)} / ${m.fullPlays.toFixed(0)} | ${f2(m.halfReliability)} ± ${f2(se.get(m.key) ?? null)} | ${m.prior >= 5000 ? "—" : m.prior.toFixed(0)} | ${f2(m.reliability)} | ${pct(model.mixes[m.key].weight)} | ${cats} |`);
  }
}

/** A measure's number for a table: points above expected, or a rate in percent. */
const num = (position: CompPosition, key: string, x: number | null): string => {
  if (x == null || !Number.isFinite(x)) return "—";
  const spec = qualityMeasures(position).find((m) => m.key === key);
  return spec?.kind === "above" ? `${x >= 0 ? "+" : ""}${(100 * x).toFixed(1)}` : `${(100 * x).toFixed(1)}%`;
};

function qualityTable(position: CompPosition, measures: readonly QualityMeasure[], q: CompQualityModel | null, pool: number, se: ReadonlyMap<string, number>) {
  const specs = new Map(COMP_QUALITY[position].flatMap((g) => g.measures.map((m) => [m.key, { spec: m, group: g.label }] as const)));
  say(`| Measure | Prospects | Reps (half / full) | Pool (mean, SD) | Reliability (half, ± its standard error) | Half-to-half r | Prior (reps) | Reliability (full) | Weight | Read |`);
  say(`|---|---|---|---|---|---|---|---|---|---|`);
  for (const m of measures) {
    const { spec, group } = specs.get(m.key)!;
    const mm = q?.measures[m.key];
    const read = !mm ? "—" : mm.weight > 0 ? "counted" : mm.shown ? "shown (a slice)"
      : isRead(m, pool) ? "repeats, its measure doesn't"
      : m.reliability >= MIN_RELIABILITY ? `too few prospects (under ${pct(MIN_MEASURED_SHARE)} of ${pool})` : "not read";
    say(`| ${spec.label}${m.slice ? " (slice)" : ""} (${group}; ${spec.of}) | ${m.players.toFixed(0)} | ${m.halfPlays.toFixed(0)} / ${m.fullPlays.toFixed(0)} | ${num(position, m.key, m.mean)}, ${(100 * m.sd).toFixed(1)} | ${f2(m.halfReliability)} ± ${f2(se.get(m.key) ?? null)} | ${f2(m.r)} | ${m.prior >= 5000 ? "—" : m.prior.toFixed(0)} | ${f2(m.reliability)} | ${mm ? pct(mm.weight) : "—"} | ${read} |`);
  }
}

const out: Record<string, unknown> = {};

for (const position of COMP_POSITIONS) {
  const all: CompPlayer[] = compPlayers(position, data.prospects, data.games, tallies[position], results[position]);
  const players: FitPlayer[] = all.filter((p) => p.games.length >= COMP_MIN_GAMES);
  const games = players.reduce((s, p) => s + p.games.length, 0);
  say();
  say(`## ${position}: ${players.length} prospects with ${COMP_MIN_GAMES}+ in-app games (${games} games; ${all.filter((p) => p.games.length > 0).length} prospects with any)`);
  say();
  if (players.length < 3) {
    say(`Too few to read at all.`);
    out[position] = { fitted: false, typical: 1, mixes: Object.fromEntries(compMixes(position).map((m) => [m.key, { weight: 0, prior: 40, scale: 0 }])), fit: { players: players.length, games } };
    continue;
  }
  const measures = measureMixes(position, players, DEALS);
  const quality = measureQuality(position, players, DEALS);
  const fit = players.length >= FIT_MIN_PLAYERS;
  const model: FitModel = fit ? modelFromMeasures(position, players, measures, quality) : defaultModel(position, players);
  const unmeasured = measures.filter((m) => m.reliability >= MIN_RELIABILITY && !isRead(m, players.length));
  if (fit && unmeasured.length) {
    const labels = new Map(compMixes(position).map((m) => [m.key, m.label]));
    say(`Not read though it reads reliable, because under ${pct(MIN_MEASURED_SHARE)} of the ${players.length} prospects have the plays to measure it: ${unmeasured.map((m) => `${labels.get(m.key)} (${m.players.toFixed(0)} prospects)`).join(", ")}.`);
    say();
  }
  if (!fit) say(`Under ${FIT_MIN_PLAYERS} prospects: NOT fitted (even weights, default prior; the app shows no ${position} comps yet). The measures below are a first look only.`);
  measureTable(position, measures, model, leaveOneOut(position, players, Math.min(DEALS, 60)));
  say();

  // 3. The check.
  say(`Own other half among everyone's other halves:`);
  say();
  say(`| Read with | First | In the first 3 | Mean place | Chance |`);
  say(`|---|---|---|---|---|`);
  const fitted = identify(position, players, () => model, DEALS);
  say(idRow(fit ? "The fitted numbers" : "Even weights, default prior", fitted));
  let held: Identified | null = null;
  if (fit) {
    held = heldOut(position, players, FOLDS, DEALS);
    say(idRow(`Measured on other prospects (${FOLDS} folds)`, held));
    const even = reweighted(position, players, model, (_m, _g, size) => 1 / size);
    say(idRow("Even weights (every mix kept, each group once)", identify(position, players, () => even, DEALS)));
  }
  for (const g of COMP_GROUPS[position]) {
    if (!g.mixes.some((m) => model.mixes[m.key].weight > 0)) { say(`| ${g.label} alone | not read | | | |`); continue; }
    const alone = reweighted(position, players, model, (m, group) => (group === g.key ? model.mixes[m].weight : 0));
    say(idRow(`${g.label} alone`, identify(position, players, () => alone, DEALS)));
  }
  say();

  // 4. The matches on full samples.
  const pool = buildCompPool(position, all, model);
  const pairs: number[] = [];
  for (let i = 0; i < pool.profiles.length; i++) for (let j = i + 1; j < pool.profiles.length; j++) {
    const d = compDistance(position, model, pool.profiles[i], pool.profiles[j]);
    if (d) pairs.push(matchFromDistance(d.distance, model.typical));
  }
  const forced = { ...pool, ready: true };
  const tops = pool.profiles.map((p) => ({ p, comps: closestComps(forced, p.id, 3) }));
  const best = tops.map((t) => t.comps[0]?.match).filter((x): x is number => x != null);
  const tierShare = (xs: readonly number[]) => COMP_TIERS.map((t) => `${t.tier} ${pct(xs.filter((x) => compTier(x) === t.tier).length / Math.max(1, xs.length))}`).join(" · ");
  say(`Match on full samples: a usual pair is at distance ${model.typical.toFixed(2)} (match 50). All ${pairs.length} pairs: ${tierShare(pairs)}.`);
  say(`A prospect's own two halves of games read a median match of ${fitted.ownMatch.toFixed(0)} with each other (half the sample each, so a full sample would read higher).`);
  say(`Each prospect's closest comp: median ${median(best).toFixed(0)}, lowest ${Math.min(...best).toFixed(0)}, highest ${Math.max(...best).toFixed(0)}; ${tierShare(best)}.`);
  say();
  say(`| Prospect | Games | Closest | 2nd | 3rd | What the closest shares |`);
  say(`|---|---|---|---|---|---|`);
  for (const t of tops.sort((a, b) => (b.comps[0]?.match ?? 0) - (a.comps[0]?.match ?? 0))) {
    const cell = (i: number) => (t.comps[i] ? `${nameOf.get(t.comps[i].id)} ${t.comps[i].match.toFixed(0)}` : "—");
    const shared = (t.comps[0]?.shared ?? []).map((s) => `${s.label} ${pct(s.his)} / ${pct(s.theirs)} (pool ${pct(s.pool)})`).join("; ");
    say(`| ${nameOf.get(t.p.id)} | ${t.p.games} | ${cell(0)} | ${cell(1)} | ${cell(2)} | ${shared} |`);
  }

  // 5. How good.
  say();
  say(`### ${position}: how good`);
  say();
  const q = qualityModel(model);
  qualityTable(position, quality, model.quality ?? null, players.length, leaveOneOutQuality(position, players, Math.min(DEALS, 60)));
  say();
  let heldResults: Identified | null = null, heldBoth: Identified | null = null;
  if (!fit) {
    say(`Not fitted: no results side for ${position} yet. The measures above are a first look only.`);
  } else if (!q) {
    say(`No measure is read (it takes ${MIN_RELIABILITY} at the usual sample, measured on at least ${pct(MIN_MEASURED_SHARE)} of the prospects): no results side for ${position} yet. Comps stay on use alone.`);
  } else {
    const resultPairs: number[] = [];
    const ranked = pool.profiles.map((p) => ({ p, comps: closestComps(forced, p.id, pool.profiles.length) }));
    for (const r of ranked) for (const c of r.comps) if (c.id > r.p.id && c.results?.match != null) resultPairs.push(c.results.match);
    say(`Results match on full samples: a usual pair is at distance ${q.typical.toFixed(2)} (match 50). All ${resultPairs.length} pairs with a results match: ${tierShare(resultPairs)}.`);
    say();
    say(`Should the results be part of the match? Own other half among everyone's other halves:`);
    say();
    say(`| Read with | First | In the first 3 | Mean place | Chance |`);
    say(`|---|---|---|---|---|`);
    say(idRow("Use alone (the match as shown)", fitted));
    say(idRow("Results alone", identify(position, players, () => model, DEALS, 2, "results")));
    say(idRow(`Use and results as one (results at ${pct(model.resultsShare ?? 0)})`, identify(position, players, () => model, DEALS, 2, "both")));
    heldResults = heldOut(position, players, FOLDS, DEALS, 3, "results");
    heldBoth = heldOut(position, players, FOLDS, DEALS, 3, "both");
    if (held) say(idRow(`Use alone, measured on other prospects (${FOLDS} folds)`, held));
    say(idRow(`Results alone, measured on other prospects (${FOLDS} folds)`, heldResults));
    say(idRow(`Use and results as one, measured on other prospects (${FOLDS} folds)`, heldBoth));
    say();
    if (held) {
      say(heldBoth.first > held.first
        ? `Held out, use and results together find his other half more often than use alone (${pct(heldBoth.first)} against ${pct(held.first)}): a reason to look at ranking on both.`
        : `Held out, use and results together find his other half no more often than use alone (${pct(heldBoth.first)} against ${pct(held.first)}): the match stays on use, the results beside it.`);
      say();
    }
    const shown = qualityMeasures(position).filter((m) => q.measures[m.key]?.shown);
    say(`| Prospect | ${shown.map((m) => `${m.label} (${m.of})`).join(" | ")} | Closest on use | Their results match |`);
    say(`|---|${shown.map(() => "---|").join("")}---|---|`);
    for (const r of ranked.sort((a, b) => (nameOf.get(a.p.id) ?? "").localeCompare(nameOf.get(b.p.id) ?? ""))) {
      const mine = r.p.quality;
      const cells = shown.map((m) => (mine && mine.n[m.key] >= m.min ? `${num(position, m.key, mine.raw[m.key])} (${mine.n[m.key]})` : "—"));
      const top = r.comps[0];
      say(`| ${nameOf.get(r.p.id)} | ${cells.join(" | ")} | ${top ? `${nameOf.get(top.id)} ${top.match.toFixed(0)}` : "—"} | ${top?.results?.match != null ? top.results.match.toFixed(0) : "—"} |`);
    }
  }

  const mq = model.quality;
  out[position] = {
    fitted: model.fitted,
    typical: round(model.typical, 4),
    mixes: Object.fromEntries(Object.entries(model.mixes).map(([k, m]) => [k, { weight: round(m.weight, 4), prior: round(m.prior, 1), scale: round(m.scale, 5) }])),
    ...(mq ? {
      quality: {
        typical: round(mq.typical, 4),
        measures: Object.fromEntries(Object.entries(mq.measures).map(([k, m]) => [k, { weight: round(m.weight, 4), prior: round(m.prior, 1), scale: round(m.scale, 7), shown: m.shown, reliability: round(m.reliability, 2) }])),
      },
    } : {}),
    fit: {
      players: players.length, games,
      ...(held ? { first: round(held.first, 3), chance: round(held.chance, 3) } : {}),
      ...(heldResults ? { resultsFirst: round(heldResults.first, 3), resultsChance: round(heldResults.chance, 3) } : {}),
      ...(heldBoth ? { useAndResultsFirst: round(heldBoth.first, 3) } : {}),
    },
  };
}

fs.mkdirSync(BACKTEST_DIR, { recursive: true });
const report = path.join(BACKTEST_DIR, "player-comps.md");
fs.writeFileSync(report, lines.join("\n") + "\n");
console.log(`\nreport: ${report}`);
if (WRITE) {
  fs.writeFileSync(MODEL_FILE, JSON.stringify({ fittedAt: new Date().toISOString().slice(0, 10), charting: data.fetchedAt.slice(0, 10), positions: out }, null, 2) + "\n");
  console.log(`model: ${MODEL_FILE}`);
}
