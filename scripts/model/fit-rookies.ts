// ============================================================
// Offline: fit the rookie model (stage 16 of the 2026-11-29 prediction-model
// plan; lib/projections/rookieModel.ts), grade it on held-out draft classes,
// and write the shipped model.
// ============================================================
//   npx jiti scripts/model/fit-rookies.ts [firstTest=2019] [lastTest=2025] [--no-ship] [--lambda=5] [--half-life=2] [--variants]
//
// A row = one QB / RB / WR / TE who entered the league in a class from 2015
// on (rookieData.ts): his pick, his age, the room he walked into, and his
// first three seasons. For each test class T (rolling: classes before T
// train) the fit is made and class T projected:
//   per game    each stat per game he plays: a ridge with a log link on the
//               capital curve (ln pick, straight between two knots, and an
//               undrafted level) and the variant's other inputs, weighted by
//               his games; an older class counts half every --half-life
//               classes
//   games       games of his season's 16 or 17: a ridge with a logit link on
//               the same
// plus, from the pick alone: the hit chance, default-scoring points a game in
// years 1–3 and the later years' games (a held-out class's later years never
// read a season played after its draft).
// Graded (DEFAULT_SCORING), drafted rookies and undrafted ones apart:
//   season total   everyone (never played = 0)
//   points a game  rookies with 6+ games
//   games          everyone
// next to the pick band's average in the classes before T (1–10, 11–32,
// 33–64, 65–105, 106–180, 181+, undrafted). The miss is the mean absolute
// error; a rookie season is lopsided (most land under the average), so a line
// that aims at the average, as these do, carries a small lean next to a
// median. --variants grades every input
// set, incl. one that can't ship (the room weighted by where he really lined
// up as a rookie: what a perfect read of his role would be worth).
// Writes lib/projections/models/rookies.json (fit on every class; range,
// hit chance and years 2–3 inside) unless --no-ship, and
// .model-data/backtest/rookies-<first>-<last>.md.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { computeLeagueFpts, DEFAULT_SCORING } from "../../lib/helpers/scoring";
import type { LinearModel } from "../../lib/projections/linearModel";
import { NEXT_COMPONENTS } from "../../lib/projections/nextSeason";
import { MODEL_POSITIONS, type ModelPosition } from "../../lib/projections/playerLayer";
import {
  EARLY_PICK, projectRookie, rookieFeature, rookieParent, rookieTouches, type RookieInput, type RookieModel, type RookiePositionModel, type RookieRoom,
} from "../../lib/projections/rookieModel";
import { fitGlmRidge } from "./glmFit";
import { BACKTEST_DIR, loadPlayerGames } from "./history";
import { loadRookieRows, type RookieRow } from "./rookieData";

const args = process.argv.slice(2);
const [firstTest = 2019, lastTest = 2025] = args.filter((a) => /^\d{4}$/.test(a)).map(Number);
const NO_SHIP = args.includes("--no-ship");
const VARIANTS = args.includes("--variants");
const LAMBDA = Number(args.find((a) => a.startsWith("--lambda="))?.slice("--lambda=".length) ?? 5);
/** Classes until an older one counts half (--half-life; 0 = every class the same). Rookies do more than they did:
 *  drafted WRs averaged 44 points as rookies in the 2015–2018 classes and 67 since, so the newest classes say most. */
const HALF_LIFE = Number(args.find((a) => a.startsWith("--half-life="))?.slice("--half-life=".length) ?? 2);
const FIRST_CLASS = 2015;
/** The regular season's length (16 games until 2021). */
const seasonGames = (season: number) => (season >= 2021 ? 17 : 16);
const MODEL_FILE = path.resolve(__dirname, "../../lib/projections/models/rookies.json");
/** A hit: a top-N season at the position by points per game (8+ games) within three seasons. */
const HIT_CUT: Record<ModelPosition, number> = { QB: 12, RB: 24, WR: 24, TE: 12 };
const HIT_MIN_GAMES = 8;

const pts = (s: Record<string, number>, pos: ModelPosition) => computeLeagueFpts(s, DEFAULT_SCORING, pos);
const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const mae = (xs: readonly number[]) => mean(xs.map(Math.abs));
const quantile = (xs: readonly number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  if (s.length === 0) return NaN;
  const at = q * (s.length - 1), lo = Math.floor(at), hi = Math.ceil(at);
  return s[lo] + (s[hi] - s[lo]) * (at - lo);
};

const BANDS: [string, (p: number | null) => boolean][] = [
  ["1–10", (p) => p != null && p <= 10], ["11–32", (p) => p != null && p > 10 && p <= 32], ["33–64", (p) => p != null && p > 32 && p <= 64],
  ["65–105", (p) => p != null && p > 64 && p <= 105], ["106–180", (p) => p != null && p > 105 && p <= 180], ["181+", (p) => p != null && p > 180],
  ["undrafted", (p) => p == null],
];
const bandOf = (p: number | null) => BANDS.findIndex(([, f]) => f(p));

/** What a variant feeds the fits. `stat` / `games`: feature names (rookieModel.ts rookieFeature, or one of the extra
 *  test-only ones below). */
interface Variant { name: string; stat: Record<ModelPosition, string[]>; games: Record<ModelPosition, string[]>; room?: "asPlayed"; note?: string }
const CAP = ["lnp", "day2", "day3", "udfa"];
const all = (f: string[]): Record<ModelPosition, string[]> => ({ QB: f, RB: f, WR: f, TE: f });
const plus = (base: Record<ModelPosition, string[]>, f: string[]): Record<ModelPosition, string[]> =>
  Object.fromEntries(Object.entries(base).map(([P, list]) => [P, [...list, ...f]])) as Record<ModelPosition, string[]>;
const SHIPPED_STAT: Record<ModelPosition, string[]> = { QB: CAP, RB: [...CAP, "vac", "top"], WR: [...CAP, "vac"], TE: [...CAP, "wt_late"] };
const SHIPPED_GAMES: Record<ModelPosition, string[]> = { QB: [...CAP, "vac", "top"], RB: [...CAP, "vac", "top"], WR: CAP, TE: CAP };
const VARIANT_LIST: Variant[] = [
  { name: "capital", stat: all(CAP), games: all(CAP) },
  { name: "+ age", stat: all([...CAP, "age"]), games: all([...CAP, "age"]) },
  { name: "+ vacated", stat: all([...CAP, "vac"]), games: all([...CAP, "vac"]) },
  { name: "+ top veteran", stat: all([...CAP, "top"]), games: all([...CAP, "top"]) },
  { name: "+ held", stat: all([...CAP, "held"]), games: all([...CAP, "held"]) },
  { name: "+ ahead", stat: all([...CAP, "ahead"]), games: all([...CAP, "ahead"]) },
  { name: "+ volume", stat: all([...CAP, "vol"]), games: all(CAP) },
  { name: "+ vacated + top", stat: all([...CAP, "vac", "top"]), games: all([...CAP, "vac", "top"]) },
  { name: "+ age + vacated + top + ahead", stat: all([...CAP, "age", "vac", "top", "ahead"]), games: all([...CAP, "age", "vac", "top", "ahead"]) },
  { name: "+ vacated as he lined up (test)", stat: all([...CAP, "vac"]), games: all([...CAP, "vac"]), room: "asPlayed" },
  { name: "+ weight + 40", stat: all([...CAP, "wt", "forty", "no_forty"]), games: all(CAP) },
  { name: "+ weight", stat: all([...CAP, "wt"]), games: all(CAP) },
  { name: "+ weight past round 1", stat: all([...CAP, "wt_late"]), games: all(CAP) },
  // D1 of the offseason depth chart plan (2026-12-13): the rookies arriving with him, and his Week-1 chart place (set
  // after camp: the most a chart made in the spring could know; D4 has the user place each drafted rookie on his).
  { name: "+ rivals", stat: all([...CAP, "rivals"]), games: all([...CAP, "rivals"]) },
  { name: "+ Week-1 chart (test)", stat: all([...CAP, "chart_top", "chart_deep"]), games: all([...CAP, "chart_top", "chart_deep"]) },
  { name: "shipped + rivals", stat: plus(SHIPPED_STAT, ["rivals"]), games: plus(SHIPPED_GAMES, ["rivals"]) },
  { name: "shipped + Week-1 chart (test)", stat: plus(SHIPPED_STAT, ["chart_top", "chart_deep"]), games: plus(SHIPPED_GAMES, ["chart_top", "chart_deep"]) },
];
/** What ships, chosen from the --variants table (the same held-out classes, so the 2–3% the room adds is the upper
 *  end of what to expect): a back's room in his line and games, a receiver's vacated targets in his line, a QB's room
 *  in his games, a tight end's weight past round 1. */
const SHIPPED: Variant = { name: "shipped", stat: SHIPPED_STAT, games: SHIPPED_GAMES };
const CAPITAL_ONLY = CAP;

const inputOf = (r: RookieRow, v: Variant): RookieInput => ({ pos: r.pos, pick: r.pick, age: r.age, ahead: r.ahead, room: v.room === "asPlayed" ? r.roomAsPlayed ?? r.room : r.room, wt: r.wt, forty: r.forty, rivals: r.rivals, chart: r.chart });

async function main() {
  const t0 = Date.now();
  const rows = loadRookieRows(FIRST_CLASS, lastTest);
  console.log(`${rows.length} rookies ${FIRST_CLASS}–${lastTest} (${rows.filter((r) => r.pick != null).length} drafted) · ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  // A hit: a top-N season by points per game at his position (8+ games) in any of his first three seasons.
  const cutLine = new Map<string, number>(); // `${season}|${pos}` → the Nth-best points per game
  for (let s = FIRST_CLASS; s <= lastTest; s++) {
    const by = new Map<string, { pos: ModelPosition; g: number; p: number }>();
    for (const g of loadPlayerGames(s)) {
      const pos = g.position === "FB" ? "RB" : (g.position as ModelPosition);
      if (!MODEL_POSITIONS.includes(pos) || !((g.offense_snaps ?? 0) > 0 || Object.keys(g.stats ?? {}).length > 0)) continue;
      const a = by.get(g.gsis_id) ?? by.set(g.gsis_id, { pos, g: 0, p: 0 }).get(g.gsis_id)!;
      a.g++; a.p += pts(g.stats ?? {}, pos);
    }
    for (const P of MODEL_POSITIONS) {
      const list = [...by.values()].filter((a) => a.pos === P && a.g >= HIT_MIN_GAMES).map((a) => a.p / a.g).sort((a, b) => b - a);
      cutLine.set(`${s}|${P}`, list[HIT_CUT[P] - 1] ?? Infinity);
    }
  }
  const isHit = (r: RookieRow): boolean | null => {
    if (r.y.some((y) => y === undefined)) return null; // three seasons not all played yet
    return r.y.some((y, k) => !!y && y.games >= HIT_MIN_GAMES && pts(y.perGame, r.pos) >= cutLine.get(`${r.S + k}|${r.pos}`)!);
  };

  /** `before`: only seasons before it are read (a class's second and third seasons count once they've been played
   *  by then), so a held-out class's later years aren't projected with seasons that came after its draft. */
  function fit(train: readonly RookieRow[], v: Variant, before: number): { model: RookieModel; vec: (r: RookieRow, names: readonly string[]) => number[] } {
    const pos = {} as RookieModel["pos"];
    const newest = Math.max(...train.map((r) => r.S));
    const recency = (r: RookieRow) => (HALF_LIFE > 0 ? Math.pow(0.5, (newest - r.S) / HALF_LIFE) : 1);
    const share = (r: RookieRow, k: number) => Math.min(1, (r.y[k]?.games ?? 0) / seasonGames(r.S + k));
    const vecFor = (r: RookieRow, names: readonly string[]) => names.map((f) => rookieFeature(f, inputOf(r, v), pos[r.pos]));
    for (const P of MODEL_POSITIONS) {
      const list = train.filter((r) => r.pos === P && r.y[0] !== undefined);
      const rooms = list.map((r) => r.room).filter((x): x is RookieRoom => !!x);
      const room = Object.fromEntries((Object.keys(rooms[0]) as (keyof RookieRoom)[]).map((k) => [k, mean(rooms.map((x) => x[k]))])) as unknown as RookieRoom;
      const ages = list.map((r) => r.age).filter((a): a is number => a != null);
      pos[P] = { stats: {}, games: null as unknown as LinearModel, extras: {}, room, age: mean(ages), wt: mean(list.map((r) => r.wt).filter((x): x is number => x != null)), range: { early: [1, 1, 1], late: [1, 1, 1] }, hit: { cut: HIT_CUT[P], fit: null as unknown as LinearModel }, ppg: null as unknown as LinearModel, later: [] };
      const played = list.filter((r) => r.y[0]);
      const X = played.map((r) => vecFor(r, v.stat[P]));
      const w = played.map((r) => recency(r) * r.y[0]!.games);
      for (const stat of NEXT_COMPONENTS[P]) pos[P].stats[stat] = fitGlmRidge(v.stat[P], X, played.map((r) => Math.max(0, r.y[0]!.perGame[stat] ?? 0)), LAMBDA, "log", w);
      pos[P].games = fitGlmRidge(v.games[P], list.map((r) => vecFor(r, v.games[P])), list.map((r) => share(r, 0)), LAMBDA, "logit", list.map(recency));
      // Everything else a rookie records, as a ratio to its parent stat.
      const sum: Record<string, number> = {};
      const parentSum: Record<string, number> = {};
      for (const r of played) {
        const g = r.y[0]!.games, line = r.y[0]!.perGame;
        for (const [stat, val] of Object.entries(line)) {
          if (NEXT_COMPONENTS[P].includes(stat) || stat.startsWith("bonus_") || stat === "pass_inc") continue;
          const parent = rookieParent(stat, P);
          if (!parent) continue;
          sum[stat] = (sum[stat] ?? 0) + g * val;
        }
        for (const parent of ["pass_att", "rec", "rush_att"]) parentSum[parent] = (parentSum[parent] ?? 0) + g * (line[parent] ?? 0);
        parentSum.touches = (parentSum.touches ?? 0) + g * rookieTouches(line, P);
      }
      for (const [stat, total] of Object.entries(sum)) {
        const base = parentSum[rookieParent(stat, P)!] ?? 0;
        if (base > 0 && total > 0) pos[P].extras[stat] = total / base;
      }
      // Default-scoring points a game in years 1–3 and the later years' games, from pick and age alone.
      pos[P].ppg = fitGlmRidge(CAPITAL_ONLY, played.map((r) => vecFor(r, CAPITAL_ONLY)), played.map((r) => Math.max(0, pts(r.y[0]!.perGame, P))), LAMBDA, "log", w);
      for (const k of [1, 2]) {
        const have = list.filter((r) => r.y[k] !== undefined && r.S + k < before);
        const on = have.filter((r) => r.y[k]);
        pos[P].later.push({
          ppg: fitGlmRidge(CAPITAL_ONLY, on.map((r) => vecFor(r, CAPITAL_ONLY)), on.map((r) => Math.max(0, pts(r.y[k]!.perGame, P))), LAMBDA, "log", on.map((r) => recency(r) * r.y[k]!.games)),
          games: fitGlmRidge(CAPITAL_ONLY, have.map((r) => vecFor(r, CAPITAL_ONLY)), have.map((r) => share(r, k)), LAMBDA, "logit", have.map(recency)),
        });
      }
      const judged = list.filter((r) => r.S + 2 < before).map((r) => ({ r, hit: isHit(r) })).filter((x): x is { r: RookieRow; hit: boolean } => x.hit != null);
      pos[P].hit.fit = fitGlmRidge(CAP, judged.map((x) => vecFor(x.r, CAP)), judged.map((x) => (x.hit ? 1 : 0)), LAMBDA, "logit");
    }
    const model: RookieModel = { builtAt: new Date().toISOString(), trainedOn: [...new Set(train.map((r) => r.S))].sort(), pos };
    return { model, vec: vecFor };
  }

  /** The model's year-1 line for a row under a variant. */
  function predict(f: ReturnType<typeof fit>, r: RookieRow, v: Variant): { ppg: number; games: number } {
    const line = projectRookie(f.model, inputOf(r, v));
    return { ppg: pts(line.st, r.pos), games: line.games };
  }

  // ── The folds ───────────────────────────────────────────────
  interface Graded { T: number; r: RookieRow; pred: Record<string, { ppg: number; games: number }>; band: { ppg: number; games: number; total: number }; real: { ppg: number; games: number } | null }
  const variants = VARIANTS ? [...VARIANT_LIST, SHIPPED] : [VARIANT_LIST[0], SHIPPED];
  const graded: Graded[] = [];
  const ratios: { r: RookieRow; ratio: number }[] = []; // held out: real ÷ projected points a game (4+ games)
  const hitCal: { r: RookieRow; said: number; hit: boolean }[] = [];
  const laterCal: { r: RookieRow; k: number; ppg: number; games: number; real: { ppg: number; games: number } | null }[] = [];
  for (let T = firstTest; T <= lastTest; T++) {
    const train = rows.filter((r) => r.S < T), test = rows.filter((r) => r.S === T && r.y[0] !== undefined);
    if (train.length === 0 || test.length === 0) continue;
    const fits = variants.map((v) => fit(train, v, T));
    const bandMean = new Map<string, { ppg: number; games: number; total: number }>();
    for (const P of MODEL_POSITIONS) BANDS.forEach((_b, b) => {
      const list = train.filter((r) => r.pos === P && bandOf(r.pick) === b && r.y[0] !== undefined);
      const played = list.filter((r) => r.y[0]);
      const gsum = played.reduce((s, r) => s + r.y[0]!.games, 0);
      bandMean.set(`${P}|${b}`, {
        ppg: played.reduce((s, r) => s + r.y[0]!.games * pts(r.y[0]!.perGame, P), 0) / Math.max(1, gsum), games: gsum / Math.max(1, list.length),
        total: played.reduce((s, r) => s + r.y[0]!.games * pts(r.y[0]!.perGame, P), 0) / Math.max(1, list.length),
      });
    });
    const shippedFit = fits[variants.indexOf(SHIPPED)];
    for (const r of test) {
      const pred: Graded["pred"] = {};
      variants.forEach((v, i) => { const p = predict(fits[i], r, v); pred[v.name] = { ppg: p.ppg, games: p.games }; });
      const real = r.y[0] ? { ppg: pts(r.y[0].perGame, r.pos), games: r.y[0].games } : null;
      graded.push({ T, r, pred, band: bandMean.get(`${r.pos}|${bandOf(r.pick)}`)!, real });
      if (real && real.games >= 4 && pred.shipped.ppg > 0) ratios.push({ r, ratio: real.ppg / pred.shipped.ppg });
      const line = projectRookie(shippedFit.model, inputOf(r, SHIPPED));
      const hit = isHit(r);
      if (hit != null) hitCal.push({ r, said: line.hit, hit });
      line.later.forEach((l, i) => {
        const y = r.y[i + 1];
        if (y === undefined) return;
        laterCal.push({ r, k: i + 2, ppg: pred.shipped.ppg * l.mult, games: l.games, real: y ? { ppg: pts(y.perGame, r.pos), games: y.games } : null });
      });
    }
    console.log(`test ${T}: trained on ${train.length}, ${test.length} to project`);
  }

  const out: string[] = [`Rookies ${firstTest}–${lastTest} (each class projected by a fit on the classes before it, ${FIRST_CLASS} on; DEFAULT_SCORING; ridge λ ${LAMBDA}${HALF_LIFE > 0 ? `; an older class counts half every ${HALF_LIFE} classes` : ""})`];
  const total = (g: Graded, p: { ppg: number; games: number }) => p.ppg * p.games - (g.real ? g.real.ppg * g.real.games : 0);
  const table = (list: readonly Graded[], name: string, names: readonly string[]) => {
    const played = list.filter((g) => g.real && g.real.games >= 6);
    out.push(`  ${name} (n ${list.length}, ${played.length} with 6+ games)`);
    out.push(`    ${"pick band's average".padEnd(34)} season total ${mae(list.map((g) => g.band.total - (g.real ? g.real.ppg * g.real.games : 0))).toFixed(1).padStart(5)} · points a game ${mae(played.map((g) => g.band.ppg - g.real!.ppg)).toFixed(2)} · games ${mae(list.map((g) => g.band.games - (g.real?.games ?? 0))).toFixed(2)}`);
    const bandLean = mean(list.map((g) => g.band.total - (g.real ? g.real.ppg * g.real.games : 0)));
    out[out.length - 1] += ` · lean ${bandLean >= 0 ? "+" : ""}${bandLean.toFixed(1)}`;
    for (const v of names) {
      const lean = mean(list.map((g) => total(g, g.pred[v])));
      out.push(`    ${v.padEnd(34)} season total ${mae(list.map((g) => total(g, g.pred[v]))).toFixed(1).padStart(5)} · points a game ${mae(played.map((g) => g.pred[v].ppg - g.real!.ppg)).toFixed(2)} · games ${mae(list.map((g) => g.pred[v].games - (g.real?.games ?? 0))).toFixed(2)} · lean ${lean >= 0 ? "+" : ""}${lean.toFixed(1)}`);
    }
  };
  const names = variants.map((v) => v.name);
  const drafted = graded.filter((g) => g.r.pick != null), undrafted = graded.filter((g) => g.r.pick == null);
  out.push("", "Drafted rookies, year 1 (miss = mean absolute error):");
  table(drafted, "all", names);
  for (const P of MODEL_POSITIONS) table(drafted.filter((g) => g.r.pos === P), P, names);
  if (VARIANTS) {
    out.push("", "By class, points a game miss (6+ games): capital | + vacated | + weight + 40 | + weight | + weight past round 1");
    for (const P of MODEL_POSITIONS) {
      out.push(`  ${P}  ${[...new Set(drafted.map((g) => g.T))].map((T) => {
        const sel = drafted.filter((g) => g.T === T && g.r.pos === P && g.real && g.real.games >= 6);
        const m = (v: string) => mae(sel.map((g) => g.pred[v].ppg - g.real!.ppg)).toFixed(2);
        return `${T} (${sel.length}): ${m("capital")} | ${m("+ vacated")} | ${m("+ weight + 40")} | ${m("+ weight")} | ${m("+ weight past round 1")}`;
      }).join(" · ")}`);
    }
  }
  out.push("", "Undrafted rookies, year 1:");
  table(undrafted, "all", ["capital", "shipped"]);

  out.push("", "The shipped model's lean by pick band (projected − real season total, drafted + undrafted; n):");
  for (const P of MODEL_POSITIONS) {
    out.push(`  ${P}  ${BANDS.map(([b], i) => {
      const list = graded.filter((g) => g.r.pos === P && bandOf(g.r.pick) === i);
      const v = mean(list.map((g) => total(g, g.pred.shipped)));
      const real = mean(list.map((g) => (g.real ? g.real.ppg * g.real.games : 0)));
      return `${b} ${v >= 0 ? "+" : ""}${v.toFixed(0)} of ${real.toFixed(0)} (${list.length})`;
    }).join(" · ")}`);
  }
  out.push("", "…and by class (drafted):");
  for (let T = firstTest; T <= lastTest; T++) {
    const list = drafted.filter((g) => g.T === T);
    if (list.length === 0) continue;
    const lean = (sel: readonly Graded[]) => { const v = mean(sel.map((g) => total(g, g.pred.shipped))); return `${v >= 0 ? "+" : ""}${v.toFixed(1)}`; };
    out.push(`  ${T}  all ${lean(list)} · ${MODEL_POSITIONS.map((P) => `${P} ${lean(list.filter((g) => g.r.pos === P))}`).join(" · ")}`);
  }

  // The range: where the real points a game fell next to the projection (held out).
  out.push("", "Range, held out (rookies with 4+ games): real ÷ projected points a game at the 20th / 50th / 80th percentile (these ship as the range):");
  const shipped = fit(rows, SHIPPED, Infinity);
  for (const P of MODEL_POSITIONS) {
    for (const tier of ["early", "late"] as const) {
      const list = ratios.filter((x) => x.r.pos === P && (tier === "early" ? x.r.pick != null && x.r.pick <= EARLY_PICK : !(x.r.pick != null && x.r.pick <= EARLY_PICK)));
      const q: [number, number, number] = list.length >= 8 ? [quantile(list.map((x) => x.ratio), 0.2), quantile(list.map((x) => x.ratio), 0.5), quantile(list.map((x) => x.ratio), 0.8)] : [0.5, 1, 1.6];
      shipped.model.pos[P].range[tier] = q.map((v) => Math.round(v * 100) / 100) as [number, number, number];
      out.push(`  ${P} ${tier.padEnd(5)} (n ${String(list.length).padStart(3)})  ×${q[0].toFixed(2)} / ×${q[1].toFixed(2)} / ×${q[2].toFixed(2)}`);
    }
  }

  out.push("", "Hit chance, held out (a top-N season by points a game, 8+ games, within three seasons; classes with three seasons played): said → happened (n)");
  for (const P of MODEL_POSITIONS) {
    const list = hitCal.filter((x) => x.r.pos === P);
    const buckets: [string, number, number][] = [["under 5%", 0, 0.05], ["5–15%", 0.05, 0.15], ["15–35%", 0.15, 0.35], ["35–60%", 0.35, 0.6], ["60%+", 0.6, 1.01]];
    const brier = mean(list.map((x) => (x.said - (x.hit ? 1 : 0)) ** 2));
    const base = mean(list.map((x) => (x.hit ? 1 : 0)));
    out.push(`  ${P} top ${HIT_CUT[P]}  ${buckets.map(([b, lo, hi]) => {
      const sel = list.filter((x) => x.said >= lo && x.said < hi);
      return sel.length ? `${b}: ${(100 * mean(sel.map((x) => x.said))).toFixed(0)}% → ${(100 * mean(sel.map((x) => (x.hit ? 1 : 0)))).toFixed(0)}% (${sel.length})` : null;
    }).filter(Boolean).join(" · ")} · squared miss ${brier.toFixed(3)} vs ${(base * (1 - base)).toFixed(3)} calling everyone the average`);
  }

  out.push("", "Years 2 and 3, held out (drafted; from the pick alone, before he has played): season total miss, the pick band's average next to it, and the lean");
  for (const k of [2, 3]) {
    const list = laterCal.filter((x) => x.k === k && x.r.pick != null);
    for (const P of MODEL_POSITIONS) {
      const sel = list.filter((x) => x.r.pos === P);
      const real = (x: (typeof sel)[number]) => (x.real ? x.real.ppg * x.real.games : 0);
      // The band's average in the classes before his, for the same year of a career.
      const bandAvg = (x: (typeof sel)[number]) => {
        const peers = rows.filter((r) => r.S + k - 1 < x.r.S && r.pos === P && bandOf(r.pick) === bandOf(x.r.pick) && r.y[k - 1] !== undefined);
        return mean(peers.map((r) => (r.y[k - 1] ? r.y[k - 1]!.games * pts(r.y[k - 1]!.perGame, P) : 0)));
      };
      const lean = mean(sel.map((x) => x.ppg * x.games - real(x)));
      const byClass = [...new Set(sel.map((x) => x.r.S))].sort().map((S) => { const c = sel.filter((x) => x.r.S === S); const v = mean(c.map((x) => x.ppg * x.games - real(x))); return `${S} ${v >= 0 ? "+" : ""}${v.toFixed(0)}`; }).join(", ");
      const banded = sel.filter((x) => Number.isFinite(bandAvg(x)));
      out.push(`  year ${k} ${P} (n ${sel.length}): model ${mae(sel.map((x) => x.ppg * x.games - real(x))).toFixed(1)} · band ${mae(banded.map((x) => bandAvg(x) - real(x))).toFixed(1)} · lean ${lean >= 0 ? "+" : ""}${lean.toFixed(1)} (by class: ${byClass})`);
    }
  }

  // The capital curves that ship.
  out.push("", "The shipped curves (fit on every class; the average room and age): points a game he plays × games = season total | hit chance | year 2 / year 3 points a game");
  for (const P of MODEL_POSITIONS) {
    out.push(`  ${P}`);
    for (const pick of [1, 5, 10, 20, 32, 50, 64, 100, 140, 200, 250, null]) {
      const line = projectRookie(shipped.model, { pos: P, pick, age: null, ahead: 0, room: null });
      const ppg = pts(line.st, P);
      out.push(`    ${(pick == null ? "undrafted" : `pick ${pick}`).padEnd(10)} ${ppg.toFixed(1).padStart(5)} × ${line.games.toFixed(1).padStart(4)} = ${(ppg * line.games).toFixed(0).padStart(3)} | hit ${(100 * line.hit).toFixed(0).padStart(2)}% | ${line.later.map((l) => `${(ppg * l.mult).toFixed(1)} × ${l.games.toFixed(1)}`).join(" / ")}`);
    }
  }
  out.push("", "What each input is worth in the shipped fit (the line's change for one standard deviation of the input; targets or carries a game for the stat fits, the games fit in log-odds):");
  for (const P of MODEL_POSITIONS) {
    const m: RookiePositionModel = shipped.model.pos[P];
    const key = P === "QB" ? "pass_att" : P === "RB" ? "rush_att" : "rec_tgt";
    const show = (f: LinearModel, pct: boolean) => f.features.filter((n) => !CAP.includes(n)).map((n) => { const b = f.beta[f.features.indexOf(n)]; return `${n} ${pct ? `${b >= 0 ? "+" : ""}${(100 * (Math.exp(b) - 1)).toFixed(0)}%` : b.toFixed(2)}`; }).join(", ") || "capital only";
    out.push(`  ${P}  ${key}: ${show(m.stats[key], true)} · games: ${show(m.games, false)}`);
  }

  const text = out.join("\n");
  console.log("\n" + text);
  fs.writeFileSync(path.join(BACKTEST_DIR, `rookies-${firstTest}-${lastTest}${VARIANTS ? "-variants" : ""}.md`), "```\n" + text + "\n```\n");
  if (NO_SHIP) { console.log("\n--no-ship: rookies.json left as it is"); return; }
  fs.writeFileSync(MODEL_FILE, JSON.stringify(shipped.model, (_k, v) => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v)) + "\n");
  console.log(`\nSaved ${path.relative(process.cwd(), MODEL_FILE)} (${(fs.statSync(MODEL_FILE).size / 1024).toFixed(0)} KB) · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
