// ============================================================
// Offline: what the model's dynasty value needs past next season (stage 17
// of the 2026-11-29 prediction-model plan; lib/projections/modelValue.ts).
// ============================================================
//   npx jiti scripts/model/fit-model-value.ts [first=2014] [last=2025] [--no-ship]
//
// From every season in .model-data/nflverse (DEFAULT_SCORING), for the
// players who mattered in a season S (MIN_TOTAL points over 4+ games):
//   later    how much each season after S+1 produced next to S+1, by
//            position and age on September 1 of S+1: Σ points in S+k ÷
//            Σ points in S+1 (k = 2..4). Players who retired, lost their
//            job or got hurt count with what they scored (often 0), so the
//            ratio carries attrition, aging and the rest of the regression
//            from S. Smoothed as log ratio = a + b·(age − mid) + c·(age −
//            mid)², weighted by points in S+1; the table ships by age.
//            (The next-season model's own age curve can't be chained: a
//            season good enough to be fitted on is partly luck, so its
//            "step" keeps ~5% of regression a year, which the next-season
//            projection has already taken.)
//   spread   the log spread of a season's total around its projection,
//            for the upside a player near replacement still has: next
//            season's from the year-to-year change (× NEXT_MODEL_EDGE, how
//            much smaller the next-season model's miss on season totals is
//            than "last season's total": 60.8 vs 70.3 in its 2022-2025
//            backtest), and how much it widens each season further out
// Writes lib/projections/models/modelValue.json and a report to
// .model-data/backtest/model-value-<first>-<last>.md.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { computeLeagueFpts, DEFAULT_SCORING } from "../../lib/helpers/scoring";
import type { PlayerGameRow } from "../../lib/nflverse/ingest";
import { AGE_MID } from "../../lib/projections/nextSeason";
import { MODEL_POSITIONS, modelPosition, playedGame, type ModelPosition } from "../../lib/projections/playerLayer";
import type { ModelValueModel } from "../../lib/projections/modelValue";
import { BACKTEST_DIR, loadPlayerGames, loadPlayerIds } from "./history";

const args = process.argv.slice(2);
const noShip = args.includes("--no-ship");
const [first = 2014, last = 2025] = args.filter((a) => /^\d{4}$/.test(a)).map(Number);

/** Points over a season that make a player one the value is about (default scoring). */
const MIN_TOTAL = 50;
const MIN_GAMES = 4;
/** Later seasons fitted (S+2 … S+1+LATER). */
const LATER = 3;
/** Points added before taking logs, so a season of 0 has a finite spread. */
const LOG_PAD = 20;
/** The next-season model's season-total miss ÷ last season's total's (next-season-2022-2025.md: 60.8 / 70.3). */
const NEXT_MODEL_EDGE = 60.8 / 70.3;
const AGE_MIN = 21, AGE_MAX: Record<ModelPosition, number> = { QB: 40, RB: 35, WR: 36, TE: 37 };

const pts = (s: Record<string, number>, pos: ModelPosition) => computeLeagueFpts(s, DEFAULT_SCORING, pos);

interface Season { total: number; games: number; pos: ModelPosition }

function main() {
  const seasons: number[] = [];
  for (let s = first; s <= last; s++) if (fs.existsSync(path.join(process.cwd(), ".model-data", "nflverse", String(s), "player_games.json"))) seasons.push(s);
  const bySeason = new Map<number, Map<string, Season>>();
  const birth = new Map<string, string>();
  for (const S of seasons) {
    for (const i of loadPlayerIds(S)) if (i.birth_date) birth.set(i.gsis_id, i.birth_date);
    const map = new Map<string, Season>();
    for (const g of loadPlayerGames(S) as PlayerGameRow[]) {
      const pos = modelPosition(g.position);
      if (!pos || !playedGame(g)) continue;
      const cur = map.get(g.gsis_id) ?? { total: 0, games: 0, pos };
      cur.total += pts(g.stats ?? {}, pos);
      cur.games += 1;
      map.set(g.gsis_id, cur);
    }
    bySeason.set(S, map);
  }
  const ageAt = (gsis: string, season: number): number | null => {
    const b = birth.get(gsis);
    return b ? (Date.parse(`${season}-09-01`) - Date.parse(b)) / (365.25 * 86400_000) : null;
  };

  const model: ModelValueModel = { builtAt: new Date().toISOString(), trainedOn: seasons, pos: {} as ModelValueModel["pos"] };
  const report: string[] = [
    "```",
    `Model value ${seasons[0]}–${seasons[seasons.length - 1]} (DEFAULT_SCORING; players with ${MIN_TOTAL}+ points over ${MIN_GAMES}+ games in season S)`,
    "",
    "later: Σ points in S+k ÷ Σ points in S+1, by age on September 1 of S+1 (raw by age band, then the smoothed curve shipped)",
  ];

  for (const P of MODEL_POSITIONS) {
    // Pairs (age at S+1, points in S+1, points in S+1+k).
    const rows: { age: number; t1: number; later: (number | null)[]; t0: number }[] = [];
    for (const S of seasons) {
      const cur = bySeason.get(S)!;
      const n1 = bySeason.get(S + 1);
      if (!n1) continue;
      for (const [gsis, s] of cur) {
        if (s.pos !== P || s.total < MIN_TOTAL || s.games < MIN_GAMES) continue;
        const age = ageAt(gsis, S + 1);
        if (age == null) continue;
        const t1 = n1.get(gsis)?.total ?? 0;
        const later: (number | null)[] = [];
        for (let k = 1; k <= LATER; k++) {
          const m = bySeason.get(S + 1 + k);
          later.push(m ? m.get(gsis)?.total ?? 0 : null);
        }
        rows.push({ age, t1, later, t0: s.total });
      }
    }

    // Smoothed log ratio by age: weighted least squares on age bands (one point per band: log Σ later ÷ Σ t1).
    const mid = AGE_MID[P];
    const curves: { a: number; b: number; c: number }[] = [];
    // The ages the bands cover: the curve is read inside them only (a quadratic runs away past its data).
    let lo = Infinity, hi = -Infinity;
    report.push("", `${P} (${rows.length} player-seasons)`);
    for (let k = 1; k <= LATER; k++) {
      const bands = new Map<number, { num: number; den: number; n: number }>();
      for (const r of rows) {
        const v = r.later[k - 1];
        if (v == null) continue;
        const a = Math.min(AGE_MAX[P], Math.max(AGE_MIN, Math.round(r.age)));
        const b = bands.get(a) ?? { num: 0, den: 0, n: 0 };
        b.num += v; b.den += r.t1; b.n += 1;
        bands.set(a, b);
      }
      // Fit log(num/den) = a + b x + c x² with weights den (bands with ≥ 8 players and some points).
      const pts3: { x: number; y: number; w: number }[] = [];
      for (const [a, b] of bands) {
        if (b.n < 8 || !(b.den > 0) || !(b.num > 0)) continue;
        pts3.push({ x: a - mid, y: Math.log(b.num / b.den), w: b.den });
        lo = Math.min(lo, a); hi = Math.max(hi, a);
      }
      const fit = weightedQuadratic(pts3);
      curves.push(fit);
      const raw = [...bands.entries()].sort((x, y) => x[0] - y[0]).filter(([, b]) => b.n >= 8)
        .map(([a, b]) => `${a}: ${(b.num / Math.max(1, b.den)).toFixed(2)} (${b.n})`).join("  ");
      report.push(`  S+${k + 1} raw  ${raw}`);
    }

    const later: ModelValueModel["pos"][ModelPosition]["later"] = [];
    for (let age = AGE_MIN; age <= AGE_MAX[P]; age++) {
      const x = Math.min(hi, Math.max(lo, age)) - mid;
      // Each later season at most the one before (attrition only adds up).
      const k: number[] = [];
      for (const f of curves) k.push(round3(Math.min(k.length ? k[k.length - 1] : 1.6, Math.exp(f.a + f.b * x + f.c * x * x))));
      later.push({ age, k });
    }
    report.push(`  shipped  ${later.filter((l) => l.age % 2 === 1).map((l) => `${l.age}: ${l.k.join(" / ")}`).join("  ")}`);

    // Spread: next season's from the year-to-year change, then the widening per season further out.
    const yoy = rows.map((r) => Math.log((r.t1 + LOG_PAD) / (r.t0 + LOG_PAD)));
    const sdYoy = sd(yoy);
    const sigmaNext = sdYoy * NEXT_MODEL_EDGE;
    const widen: number[] = [];
    for (let k = 1; k <= LATER; k++) {
      const devs: number[] = [];
      for (const r of rows) {
        const v = r.later[k - 1];
        if (v == null || r.t1 < MIN_TOTAL) continue;
        const ratio = later.find((l) => l.age === Math.min(AGE_MAX[P], Math.max(AGE_MIN, Math.round(r.age))))!.k[k - 1];
        devs.push(Math.log((v + LOG_PAD) / (ratio * r.t1 + LOG_PAD)));
      }
      // Var(total S+1+k around its projection from a perfect S+1) = k × per-season widening².
      widen.push(sd(devs) / Math.sqrt(k));
    }
    const sigmaYear = round3(mean(widen));
    model.pos[P] = { later, sigmaNext: round3(sigmaNext), sigmaYear };
    report.push(`  spread: year-to-year ${sdYoy.toFixed(3)} → next season ${sigmaNext.toFixed(3)} (× ${NEXT_MODEL_EDGE.toFixed(3)}); per season further out ${widen.map((w) => w.toFixed(3)).join(" / ")} → ${sigmaYear}`);
  }
  report.push("```");

  fs.mkdirSync(BACKTEST_DIR, { recursive: true });
  const reportFile = path.join(BACKTEST_DIR, `model-value-${seasons[0]}-${seasons[seasons.length - 1]}.md`);
  fs.writeFileSync(reportFile, report.join("\n"));
  console.log(report.join("\n"));
  console.log(`report → ${reportFile}`);
  if (!noShip) {
    const out = path.join(process.cwd(), "lib", "projections", "models", "modelValue.json");
    fs.writeFileSync(out, JSON.stringify(model, null, 1));
    console.log(`shipped → ${out}`);
  }
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;
const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const sd = (xs: readonly number[]) => {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
};

/** Weighted least squares y = a + b x + c x². */
function weightedQuadratic(points: readonly { x: number; y: number; w: number }[]): { a: number; b: number; c: number } {
  // Normal equations (3×3).
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const T = [0, 0, 0];
  for (const { x, y, w } of points) {
    const f = [1, x, x * x];
    for (let i = 0; i < 3; i++) {
      T[i] += w * f[i] * y;
      for (let j = 0; j < 3; j++) S[i][j] += w * f[i] * f[j];
    }
  }
  const [a, b, c] = solve3(S, T);
  return { a, b, c };
}

function solve3(A: number[][], y: number[]): number[] {
  const m = A.map((row, i) => [...row, y[i]]);
  for (let col = 0; col < 3; col++) {
    let piv = col;
    for (let r = col + 1; r < 3; r++) if (Math.abs(m[r][col]) > Math.abs(m[piv][col])) piv = r;
    [m[col], m[piv]] = [m[piv], m[col]];
    if (Math.abs(m[col][col]) < 1e-12) return [0, 0, 0];
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const f = m[r][col] / m[col][col];
      for (let c = col; c < 4; c++) m[r][c] -= f * m[col][c];
    }
  }
  return [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]];
}

main();
