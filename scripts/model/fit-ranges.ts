// ============================================================
// Offline: fits and grades the per-game simulation (stage 10 of the
// 2026-11-29 prediction-model plan: ranges + correlation).
// ============================================================
//   npx jiti scripts/model/fit-ranges.ts [firstTest=2023] [lastTest=2025] [--no-ship] [--sims=2000] [--variant=vegas]
//
// Reads fit-player-layer.ts's season files (.model-data/backtest/
// player-layer-<S>.json: every season projected by a fit on the seasons
// before it) next to the real lines (.model-data/nflverse). Rolling folds:
// test season S is simulated with numbers fitted on the projected seasons
// before it (2022 … S−1), so 2023–2025 are graded held out. Then the
// shipped fit on every projected season → lib/projections/models/ranges.json.
//
// Graded (DEFAULT_SCORING, players who played; top 200 a week by the model's
// projection, and everyone):
//   coverage     share of real scores under the bust line (20th percentile:
//                want 20%), over the boom line (80th: want 20%), and in the
//                5% tails
//   sharpness    pinball loss at the 20th / 50th / 80th next to the plain
//                bar: his projection + the usual miss for his position and
//                projection size (from the training seasons)
//   odds         spike (1.5× his projection, at least 15 points) and dud (under
//                half his projection, players projected 8+) chances vs. how
//                often they happened
//   stats        the same coverage per stat (targets, catches, yards, TDs)
//   together     how teammates' and opponents' misses move together, real
//                vs. simulated
// Writes .model-data/backtest/ranges-<first>-<last>.{json,md}.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { computeLeagueFpts, DEFAULT_SCORING } from "../../lib/helpers/scoring";
import {
  dudLine, FACTORS, FACTOR_LABEL, makeRng, playedPoints, spikeLine, quantileSorted, scoreDraws, simulateGame, type PlayerDraws, type RangesModel, type SimStat,
} from "../../lib/projections/gameSim";
import { modelPosition, type ModelPosition } from "../../lib/projections/playerLayer";
import { TOP_200 } from "../../lib/projections/reportCard";
import { BACKTEST_DIR, loadPlayerGames, playedGame, playerLayerFile, writeJson, type PlayerLayerSeasonFile } from "./history";
import { fitRangesWithExit as fitRanges, type FitGame, type FitPlayer } from "./rangesFit";

const args = process.argv.slice(2);
const [firstTest = 2023, lastTest = 2025] = args.filter((a) => /^\d{4}$/.test(a)).map(Number);
const SHIP = !args.includes("--no-ship");
const SIMS = Number(args.find((a) => a.startsWith("--sims="))?.slice(7) ?? 2000);
const VARIANT = (args.find((a) => a.startsWith("--variant="))?.slice(10) ?? "vegas") as keyof PlayerLayerSeasonFile["variants"];
const SCORING = DEFAULT_SCORING;
const MODEL_FILE = path.resolve(__dirname, "../../lib/projections/models/ranges.json");

// ── Data ─────────────────────────────────────────────────────

const seasonCache = new Map<number, FitGame[] | null>();
/** A season's games: each offense's players who played and were projected, their projected and real lines. */
function seasonGames(season: number): FitGame[] | null {
  if (seasonCache.has(season)) return seasonCache.get(season)!;
  const file = playerLayerFile(season);
  if (!fs.existsSync(file)) {
    seasonCache.set(season, null);
    return null;
  }
  const weeks = (JSON.parse(fs.readFileSync(file, "utf8")) as PlayerLayerSeasonFile).variants[VARIANT];
  if (!weeks) throw new Error(`${file} has no "${VARIANT}" variant`);
  const games = new Map<string, FitGame>();
  for (const g of loadPlayerGames(season)) {
    const pos = modelPosition(g.position);
    if (!pos || !g.game_id || !g.team || !g.sleeper_id || !playedGame(g)) continue;
    const proj = weeks[String(g.week)]?.[g.sleeper_id];
    if (!proj) continue;
    let game = games.get(g.game_id);
    if (!game) games.set(g.game_id, (game = { gameId: g.game_id, season, week: g.week, teams: [] }));
    let team = game.teams.find((t) => t.team === g.team);
    if (!team) game.teams.push((team = { gameId: g.game_id, season, week: g.week, team: g.team, players: [] }));
    team.players.push({ id: g.sleeper_id, pos, proj, actual: g.stats ?? {} });
  }
  const out = [...games.values()].sort((a, b) => a.week - b.week || a.gameId.localeCompare(b.gameId));
  for (const g of out) g.teams.sort((a, b) => a.team.localeCompare(b.team));
  seasonCache.set(season, out);
  return out;
}

const pts = (stats: Readonly<Record<string, number>>, pos: ModelPosition) => computeLeagueFpts(stats, SCORING, pos);

// ── The plain bar: projection + the usual miss by position and projection size ──

const BUCKET = 3, BUCKET_TOP = 24;
const bucketOf = (proj: number) => Math.min(BUCKET_TOP, Math.max(0, Math.floor(proj / BUCKET) * BUCKET));

interface Bar { q20: number; q50: number; q80: number; spike: number; dud: number }
function plainBar(train: readonly FitGame[]): (pos: ModelPosition, proj: number) => Bar {
  const groups = new Map<string, { miss: number[]; spike: number; dud: number; rated: number }>();
  for (const g of train) for (const t of g.teams) for (const p of t.players) {
    const proj = pts(p.proj, p.pos), real = pts(p.actual, p.pos);
    const key = `${p.pos}|${bucketOf(proj)}`;
    let grp = groups.get(key);
    if (!grp) groups.set(key, (grp = { miss: [], spike: 0, dud: 0, rated: 0 }));
    grp.miss.push(real - proj);
    if (real >= spikeLine(proj)) grp.spike++;
    const dl = dudLine(proj);
    if (dl != null) { grp.rated++; if (real < dl) grp.dud++; }
  }
  const bars = new Map<string, Bar>();
  for (const [key, grp] of groups) {
    const s = Float64Array.from(grp.miss).sort();
    bars.set(key, { q20: quantileSorted(s, 0.2), q50: quantileSorted(s, 0.5), q80: quantileSorted(s, 0.8), spike: grp.spike / s.length, dud: grp.rated ? grp.dud / grp.rated : 0 });
  }
  return (pos, proj) => {
    for (let b = bucketOf(proj); b >= 0; b -= BUCKET) {
      const bar = bars.get(`${pos}|${b}`);
      if (bar) return bar;
    }
    return { q20: 0, q50: 0, q80: 0, spike: 0, dud: 0 };
  };
}

// ── Grading one season ───────────────────────────────────────

const GRADED_STATS: readonly SimStat[] = ["rec_tgt", "rec", "rec_yd", "rec_td", "rush_att", "rush_yd", "rush_td", "pass_att", "pass_yd", "pass_td"];
const MIN_STAT_PROJ: Partial<Record<SimStat, number>> = { rec_tgt: 1, rec: 1, rec_yd: 8, rec_td: 0.05, rush_att: 2, rush_yd: 8, rush_td: 0.05, pass_att: 10, pass_yd: 80, pass_td: 0.3 };

const pitRng = makeRng(77);
/** Where the real value sits among the draws: share below + a random part of the share equal (so a real 0 among
 *  30% simulated 0s lands anywhere in the bottom 30%, as it should). */
function pit(sorted: ArrayLike<number>, x: number): number {
  let lo = 0, hi = sorted.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < x - 1e-6) lo = m + 1; else hi = m; }
  let up = lo;
  while (up < sorted.length && sorted[up] <= x + 1e-6) up++;
  return (lo + (up - lo) * pitRng.uniform()) / sorted.length;
}

const pinball = (q: number, real: number, line: number) => (real >= line ? q * (real - line) : (1 - q) * (line - real));

interface PlayerGrade {
  season: number; week: number; pos: ModelPosition; top200: boolean;
  proj: number; real: number; simMean: number;
  pit: number; q20: number; q50: number; q80: number; spike: number; dud: number;
  /** The spike and dud lines for his projection (dud null: projected too little to rate). */
  spikeLine: number; dudLine: number | null;
  bar: Bar;
  stats: Partial<Record<SimStat, number>>; // PIT per stat
}

interface PairSum { n: number; ab: number; aa: number; bb: number; sab: number; saa: number; sbb: number }
const PAIRS: readonly [string, string, boolean][] = [
  ["QB1", "WR1", false], ["QB1", "WR2", false], ["QB1", "TE1", false], ["QB1", "RB1", false], ["WR1", "WR2", false], ["WR1", "TE1", false], ["RB1", "RB2", false], ["RB1", "WR1", false],
  ["QB1", "QB1", true], ["QB1", "WR1", true], ["QB1", "RB1", true], ["WR1", "WR1", true], ["RB1", "RB1", true], ["RB1", "WR1", true],
];

function gradeSeason(model: RangesModel, games: readonly FitGame[], bar: ReturnType<typeof plainBar>) {
  const grades: PlayerGrade[] = [];
  const pairs = new Map<string, PairSum>();
  // Top 200 a week by the projection.
  const top = new Set<string>();
  const byWeek = new Map<number, { key: string; pos: ModelPosition; proj: number }[]>();
  for (const g of games) for (const t of g.teams) for (const p of t.players) {
    const list = byWeek.get(g.week) ?? byWeek.set(g.week, []).get(g.week)!;
    list.push({ key: `${g.gameId}|${p.id}`, pos: p.pos, proj: pts(p.proj, p.pos) });
  }
  for (const list of byWeek.values()) {
    for (const pos of ["QB", "RB", "WR", "TE"] as const) {
      list.filter((x) => x.pos === pos).sort((a, b) => b.proj - a.proj).slice(0, TOP_200[pos]).forEach((x) => top.add(x.key));
    }
  }
  for (const g of games) {
    const draws = simulateGame(model, { gameId: g.gameId, teams: g.teams.map((t) => ({ team: t.team, players: t.players.map((p) => ({ id: p.id, pos: p.pos, stats: p.proj })) })) }, { sims: SIMS, seed: 10 });
    const byId = new Map(draws.map((d) => [`${d.team}|${d.id}`, d]));
    const fptsOf = new Map<PlayerDraws, Float32Array>();
    const roleOf = new Map<string, { d: PlayerDraws; p: FitPlayer; proj: number; real: number }>();
    g.teams.forEach((t, ti) => {
      const ranked = new Map<ModelPosition, { p: FitPlayer; proj: number }[]>();
      for (const p of t.players) {
        const d = byId.get(`${t.team}|${p.id}`)!;
        const f = scoreDraws(d, SCORING);
        fptsOf.set(d, f);
        const sorted = playedPoints(f, d.played);
        const proj = pts(p.proj, p.pos), real = pts(p.actual, p.pos);
        const sLine = spikeLine(proj), dLine = dudLine(proj);
        let sum = 0, spike = 0, dud = 0;
        for (let i = 0; i < sorted.length; i++) { sum += sorted[i]; if (sorted[i] >= sLine) spike++; if (dLine != null && sorted[i] < dLine) dud++; }
        const stats: Partial<Record<SimStat, number>> = {};
        for (const k of GRADED_STATS) {
          if ((p.proj[k] ?? 0) < (MIN_STAT_PROJ[k] ?? 0)) continue;
          stats[k] = pit(Float32Array.from(d.draws[k]).sort(), p.actual[k] ?? 0);
        }
        grades.push({
          season: g.season, week: g.week, pos: p.pos, top200: top.has(`${g.gameId}|${p.id}`), proj, real, simMean: sum / sorted.length,
          pit: pit(sorted, real), q20: quantileSorted(sorted, 0.2), q50: quantileSorted(sorted, 0.5), q80: quantileSorted(sorted, 0.8),
          spike: spike / sorted.length, dud: dud / sorted.length, spikeLine: sLine, dudLine: dLine, bar: bar(p.pos, proj), stats,
        });
        (ranked.get(p.pos) ?? ranked.set(p.pos, []).get(p.pos)!).push({ p, proj });
      }
      for (const [pos, list] of ranked) {
        list.sort((a, b) => b.proj - a.proj).slice(0, 3).forEach((x, i) => {
          roleOf.set(`${ti}|${pos}${i + 1}`, { d: byId.get(`${t.team}|${x.p.id}`)!, p: x.p, proj: x.proj, real: pts(x.p.actual, x.p.pos) });
        });
      }
    });
    // Pairs: the real misses' products, and the draws' covariance.
    for (const [a, b, opp] of PAIRS) {
      for (let ti = 0; ti < g.teams.length; ti++) {
        const A = roleOf.get(`${ti}|${a}`), B = roleOf.get(`${opp ? 1 - ti : ti}|${b}`);
        if (!A || !B || A === B) continue;
        const key = `${a} – ${opp ? "opposing " : ""}${b}`;
        const s = pairs.get(key) ?? pairs.set(key, { n: 0, ab: 0, aa: 0, bb: 0, sab: 0, saa: 0, sbb: 0 }).get(key)!;
        const ea = A.real - A.proj, eb = B.real - B.proj;
        s.n++; s.ab += ea * eb; s.aa += ea * ea; s.bb += eb * eb;
        const fa = fptsOf.get(A.d)!, fb = fptsOf.get(B.d)!;
        let ma = 0, mb = 0;
        for (let i = 0; i < fa.length; i++) { ma += fa[i]; mb += fb[i]; }
        ma /= fa.length; mb /= fb.length;
        let cab = 0, caa = 0, cbb = 0;
        for (let i = 0; i < fa.length; i++) { const x = fa[i] - ma, y = fb[i] - mb; cab += x * y; caa += x * x; cbb += y * y; }
        s.sab += cab / fa.length; s.saa += caa / fa.length; s.sbb += cbb / fa.length;
      }
    }
  }
  return { grades, pairs };
}

// ── Tables ───────────────────────────────────────────────────

const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
const f2 = (x: number) => x.toFixed(2);
const pad = (s: string, n: number) => s.padEnd(n);
const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);

function coverageLine(label: string, g: readonly PlayerGrade[]): string {
  const n = g.length || 1;
  const share = (f: (x: PlayerGrade) => boolean) => g.filter(f).length / n;
  const pb = (q: number, line: (x: PlayerGrade) => number) => mean(g.map((x) => pinball(q, x.real, line(x))));
  const sim = pb(0.2, (x) => x.q20) + pb(0.5, (x) => x.q50) + pb(0.8, (x) => x.q80);
  const plain = pb(0.2, (x) => x.proj + x.bar.q20) + pb(0.5, (x) => x.proj + x.bar.q50) + pb(0.8, (x) => x.proj + x.bar.q80);
  const brierOn = (rows: readonly PlayerGrade[], p: (x: PlayerGrade) => number, hit: (x: PlayerGrade) => boolean) => mean(rows.map((x) => (p(x) - (hit(x) ? 1 : 0)) ** 2));
  const brier = (p: (x: PlayerGrade) => number, hit: (x: PlayerGrade) => boolean) => brierOn(g, p, hit);
  const rated = g.filter((x) => x.dudLine != null);
  const spiked = (x: PlayerGrade) => x.real >= x.spikeLine, dudded = (x: PlayerGrade) => x.real < x.dudLine!;
  return `${pad(label, 22)} n ${String(g.length).padStart(6)} · under bust ${pct(share((x) => x.pit < 0.2)).padStart(6)} · over boom ${pct(share((x) => x.pit > 0.8)).padStart(6)}` +
    ` · tails ${pct(share((x) => x.pit < 0.05)).padStart(5)} / ${pct(share((x) => x.pit > 0.95)).padStart(5)} · plain bar ${pct(share((x) => x.real < x.proj + x.bar.q20)).padStart(6)} / ${pct(share((x) => x.real > x.proj + x.bar.q80)).padStart(6)}` +
    ` · pinball ${f2(sim)} vs ${f2(plain)} · spike Brier ${mean(g.map((x) => x.spike)).toFixed(3).slice(1)} avg, ${brier((x) => x.spike, spiked).toFixed(4)} vs ${brier((x) => x.bar.spike, spiked).toFixed(4)}` +
    ` · spike said ${pct(mean(g.map((x) => x.spike)))} happened ${pct(g.filter(spiked).length / n)}` +
    ` · dud (n ${rated.length}) ${brierOn(rated, (x) => x.dud, dudded).toFixed(4)} vs ${brierOn(rated, (x) => x.bar.dud, dudded).toFixed(4)} said ${pct(mean(rated.map((x) => x.dud)))} happened ${pct(rated.filter(dudded).length / (rated.length || 1))}` +
    ` · sim avg − projection ${f2(mean(g.map((x) => x.simMean - x.proj)))} · real − projection ${f2(mean(g.map((x) => x.real - x.proj)))}`;
}

function oddsTable(title: string, g: readonly PlayerGrade[], p: (x: PlayerGrade) => number, hit: (x: PlayerGrade) => boolean): string[] {
  const cuts = [0, 0.02, 0.05, 0.1, 0.2, 0.3, 0.45, 0.6, 1.0001];
  const out = [title];
  for (let i = 0; i < cuts.length - 1; i++) {
    const rows = g.filter((x) => p(x) >= cuts[i] && p(x) < cuts[i + 1]);
    if (rows.length < 20) continue;
    out.push(`  said ${pct(cuts[i]).padStart(5)}–${pct(Math.min(1, cuts[i + 1])).padStart(6)}: n ${String(rows.length).padStart(6)} · said ${pct(mean(rows.map(p))).padStart(6)} · happened ${pct(rows.filter(hit).length / rows.length).padStart(6)}`);
  }
  return out;
}

function report(model: RangesModel, grades: readonly PlayerGrade[], pairs: ReadonlyMap<string, PairSum>, title: string): string {
  const out: string[] = [title, ""];
  const top = grades.filter((x) => x.top200);
  out.push("Fantasy points (DEFAULT_SCORING), who played. Want 20% under the bust line and 20% over the boom line, 5% in each tail.");
  out.push(coverageLine("top 200", top));
  for (const pos of ["QB", "RB", "WR", "TE"] as const) out.push(coverageLine(`top 200 ${pos}`, top.filter((x) => x.pos === pos)));
  for (const season of [...new Set(grades.map((x) => x.season))].sort()) out.push(coverageLine(`top 200 ${season}`, top.filter((x) => x.season === season)));
  out.push(coverageLine("everyone", grades));
  for (const pos of ["QB", "RB", "WR", "TE"] as const) out.push(coverageLine(`everyone ${pos}`, grades.filter((x) => x.pos === pos)));
  out.push(coverageLine("deep (past top 200)", grades.filter((x) => !x.top200)));
  out.push("");
  out.push("By projection size (top 200):");
  for (const [lo, hi] of [[0, 6], [6, 10], [10, 14], [14, 18], [18, 99]] as const) out.push(coverageLine(`  projected ${lo}–${hi === 99 ? "+" : hi}`, top.filter((x) => x.proj >= lo && x.proj < hi)));
  out.push("");
  out.push(...oddsTable("Spike odds (1.5× his projection or more, at least 15 points), top 200:", top, (x) => x.spike, (x) => x.real >= x.spikeLine));
  out.push(...oddsTable("Dud odds (under half his projection; players projected 8+), top 200:", top.filter((x) => x.dudLine != null), (x) => x.dud, (x) => x.real < x.dudLine!));
  out.push("");
  out.push("Per stat (players projected a real amount of it): share of real values under the 20th / over the 80th percentile of the draws, and the 5% tails.");
  for (const k of GRADED_STATS) {
    for (const pos of ["QB", "RB", "WR", "TE"] as const) {
      const v = grades.filter((x) => x.pos === pos && x.stats[k] != null).map((x) => x.stats[k]!);
      if (v.length < 300) continue;
      const sh = (f: (p: number) => boolean) => pct(v.filter(f).length / v.length).padStart(6);
      out.push(`  ${pad(k, 9)} ${pos} n ${String(v.length).padStart(6)} · under ${sh((p) => p < 0.2)} · over ${sh((p) => p > 0.8)} · tails ${sh((p) => p < 0.05)} / ${sh((p) => p > 0.95)}`);
    }
  }
  out.push("");
  out.push("Moving together: correlation of the misses (real − projected points), real vs. simulated. Roles by projected points on the team.");
  for (const [key, s] of pairs) {
    const real = s.ab / Math.sqrt(s.aa * s.bb), sim = s.sab / Math.sqrt(s.saa * s.sbb);
    out.push(`  ${pad(key, 22)} n ${String(s.n).padStart(5)} · real ${real >= 0 ? "+" : "−"}${Math.abs(real).toFixed(3)} · simulated ${sim >= 0 ? "+" : "−"}${Math.abs(sim).toFixed(3)}`);
  }
  out.push("");
  out.push(describeModel(model));
  return out.join("\n");
}

function describeModel(m: RangesModel): string {
  const out = [`Fit on ${m.trainedOn.join(", ")}:`];
  out.push(`  spreads (SD of the log): ${Object.entries(m.sigma).map(([k, x]) => `${k} ${x.toFixed(3)}`).join(" · ")}`);
  out.push(`  target split κ ${m.kappa.tgt} · carry split κ ${m.kappa.carry} · yards shape per catch ${JSON.stringify(m.yardShape.rec)} · per carry ${JSON.stringify(m.yardShape.rush)} · TD power rec ${m.tdPower.rec} / rush ${m.tdPower.rush} · early exit ${JSON.stringify(m.exit)} · QB carry shape ${m.qbCarryShape}`);
  out.push("  same offense:");
  FACTORS.forEach((a, i) => out.push(`    ${pad(FACTOR_LABEL[a], 24)} ${m.own[i].map((x) => (x >= 0 ? "+" : "−") + Math.abs(x).toFixed(2)).join(" ")}`));
  out.push("  vs. the opponent's (rows = this offense, columns = the opponent's, same order):");
  FACTORS.forEach((a, i) => out.push(`    ${pad(FACTOR_LABEL[a], 24)} ${m.cross[i].map((x) => (x >= 0 ? "+" : "−") + Math.abs(x).toFixed(2)).join(" ")}`));
  return out.join("\n");
}

// ── Main ─────────────────────────────────────────────────────

function main() {
  const projected: number[] = [];
  for (let s = 2018; s <= lastTest; s++) if (seasonGames(s)) projected.push(s);
  if (projected.length < 2) throw new Error("need at least two projected seasons (run fit-player-layer.ts)");
  console.log(`Projected seasons: ${projected.join(", ")} · variant ${VARIANT} · ${SIMS} simulated games each`);
  const all: PlayerGrade[] = [];
  const pairs = new Map<string, PairSum>();
  const sections: string[] = [];
  let last: RangesModel | null = null;
  for (let test = firstTest; test <= lastTest; test++) {
    const train = projected.filter((s) => s < test);
    const games = seasonGames(test);
    if (!games || train.length === 0) continue;
    const t0 = Date.now();
    const trainGames = train.flatMap((s) => seasonGames(s)!);
    const { seasonRatio: _r, ...model } = fitRanges(trainGames, train);
    last = model;
    const res = gradeSeason(model, games, plainBar(trainGames));
    all.push(...res.grades);
    for (const [k, s] of res.pairs) {
      const t = pairs.get(k) ?? pairs.set(k, { n: 0, ab: 0, aa: 0, bb: 0, sab: 0, saa: 0, sbb: 0 }).get(k)!;
      for (const f of Object.keys(s) as (keyof PairSum)[]) t[f] += s[f];
    }
    console.log(`${test}: fit on ${train.join(", ")} · ${games.length} games, ${res.grades.length} player-games · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    sections.push(`${test} (fit on ${train.join(", ")}): ` + describeModel(model));
  }
  if (!last) throw new Error("no test season had projections");
  const text = report(last, all, pairs, `Ranges, held out ${firstTest}–${lastTest} (each season simulated with numbers fitted on the projected seasons before it)`);
  console.log("\n" + text);
  let shipped: (RangesModel & { seasonRatio?: unknown }) | null = null;
  if (SHIP) {
    const games = projected.flatMap((s) => seasonGames(s)!);
    const { seasonRatio, ...model } = fitRanges(games, projected);
    shipped = model;
    fs.writeFileSync(MODEL_FILE, JSON.stringify(model, null, 1) + "\n");
    console.log(`\nShipped ${MODEL_FILE}\n` + describeModel(model) + `\n  season ratios (real ÷ expected): ${JSON.stringify(seasonRatio)}`);
  }
  const base = path.join(BACKTEST_DIR, `ranges-${firstTest}-${lastTest}`);
  writeJson(`${base}.json`, { builtAt: new Date().toISOString(), sims: SIMS, variant: VARIANT, shipped, pairs: [...pairs], grades: all.map((g) => ({ ...g, bar: undefined, stats: undefined })) });
  fs.writeFileSync(`${base}.md`, "```\n" + text + "\n\n" + sections.join("\n\n") + (shipped ? "\n\nShipped: " + describeModel(shipped) : "") + "\n```\n");
  console.log(`\nSaved ${base}.json and .md`);
}

main();
