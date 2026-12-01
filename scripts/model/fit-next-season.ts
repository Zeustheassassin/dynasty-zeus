// ============================================================
// Offline: fit the next-season model (stage 14 of the 2026-11-29 prediction-
// model plan; lib/projections/nextSeason.ts), grade it on held-out seasons,
// and write the shipped model.
// ============================================================
//   npx jiti scripts/model/fit-next-season.ts [firstTest=2022] [lastTest=2025] [--no-ship] [--lambda=10]
//
// A pair = one player's season S (4+ games) and his season S+1. For each
// test season T (rolling: pairs whose S+1 is before T train), every stat's
// ridge and the games ridge are fit and season T is projected from T−1.
// Team next season = his week-1 roster status in S+1 (active, inactive,
// reserve), else the team of his first game. Vacated work = the target /
// carry shares of the players who left his team since season S minus the
// shares (on their old teams) of the veterans who arrived, weighted by
// alignment overlap (PFF: wide / slot / inline / backfield; the plain
// version and none are fit too and graded next to it). Rookies arriving
// aren't in it (stage 16).
// Graded (DEFAULT_SCORING), top 200 of season S by points (QB 32 / RB 56 /
// WR 80 / TE 32, 8+ games):
//   points per game   players with 6+ games in T: the model next to last
//                     season's points per game and a 2 : 1 average of his
//                     last two seasons
//   games, total      everyone in the pool (a player who never played in T
//                     counts as 0)
// Writes lib/projections/models/nextSeason.json (fit on every pair; the age
// curves inside) unless --no-ship, and .model-data/backtest/next-season-<first>-<last>.md.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { computeLeagueFpts, DEFAULT_SCORING } from "../../lib/helpers/scoring";
import type { PlayerGameRow } from "../../lib/nflverse/ingest";
import { fitRidge } from "../../lib/projections/linearModel";
import {
  AGE_MID, GAMES_FEATURES, gamesFeatures, NEXT_COMPONENTS, NEXT_FEATURES, NEXT_MIN_GAMES, nextSeasonFeatures, projectNextSeason, seasonLine, SEASON_GAMES,
  type NextSeasonInput, type NextSeasonModel, type SeasonLine,
} from "../../lib/projections/nextSeason";
import { pffPlayerKey, pffRoleIndex } from "../../lib/projections/pffRoles";
import { MODEL_POSITIONS, modelPosition, type ModelPosition } from "../../lib/projections/playerLayer";
import { BACKTEST_DIR, HISTORY_FROM, loadPffRoleRows, loadPlayerGames, loadPlayerIds, loadRosterStatus, pffIdIndex } from "./history";

const args = process.argv.slice(2);
const [firstTest = 2022, lastTest = 2025] = args.filter((a) => /^\d{4}$/.test(a)).map(Number);
const NO_SHIP = args.includes("--no-ship");
const LAMBDA = Number(args.find((a) => a.startsWith("--lambda="))?.slice("--lambda=".length) ?? 10);
/** Pairs train only when his season S was worth this many points (--min-total): the fit is for players who matter. */
const MIN_TOTAL = Number(args.find((a) => a.startsWith("--min-total="))?.slice("--min-total=".length) ?? 0);
/** Seasons until an older pair counts half (--half-life, default 2 like the player layer's group averages; 0 = every
 *  pair the same): the league drifts (scoring fell after 2021: the fit ran +0.85 and +0.51 points a game high on
 *  2022 and 2023, −0.25 / +0.29 on 2024 / 2025), so the newest pairs say most about next season. Held out, 2 trims
 *  the lean from +0.35 to +0.26 at the same miss (2.94). */
const HALF_LIFE = Number(args.find((a) => a.startsWith("--half-life="))?.slice("--half-life=".length) ?? 2);
const MODEL_FILE = path.resolve(__dirname, "../../lib/projections/models/nextSeason.json");
const POOL: Record<ModelPosition, number> = { QB: 32, RB: 56, WR: 80, TE: 32 };
type Vacancy = "overlap" | "plain" | "none";
const VACANCIES: readonly Vacancy[] = ["overlap", "plain", "none"];

const pts = (s: Record<string, number>, pos: ModelPosition) => computeLeagueFpts(s, DEFAULT_SCORING, pos);
const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const mae = (xs: readonly number[]) => mean(xs.map(Math.abs));

/** One player's season S, and what's needed to pair it with S+1. */
interface PlayerSeason {
  gsis: string; season: number; pos: ModelPosition; line: SeasonLine;
  /** The team of his last game, and his shares of its targets and carries over the season. */
  team: string; tgtShare: number; carryShare: number;
  /** Where he lined up on pass snaps: wide / slot / inline / backfield (sums to 1). */
  align: [number, number, number, number];
}

interface Pair {
  S: number; gsis: string; pos: ModelPosition; cur: PlayerSeason; next: SeasonLine | null;
  input: Record<Vacancy, NextSeasonInput>;
}

const DEFAULT_ALIGN: Record<ModelPosition, [number, number, number, number]> = { QB: [0, 0, 0, 0], RB: [0, 0, 0, 1], WR: [0.7, 0.3, 0, 0], TE: [0.1, 0.3, 0.6, 0] };
const overlap = (a: readonly number[], b: readonly number[]) => a.reduce((s, x, i) => s + Math.min(x, b[i]), 0);

async function main() {
  const t0 = Date.now();
  const seasons: number[] = [];
  for (let s = HISTORY_FROM; s <= lastTest; s++) seasons.push(s);
  const byPff = pffIdIndex(seasons);
  const pff = pffRoleIndex(seasons.flatMap((s) => loadPffRoleRows(s, byPff)));

  // Every player-season.
  const all = new Map<string, PlayerSeason>(); // `${season}|${gsis}`
  const birth = new Map<string, string>(), rookieYear = new Map<string, number>();
  const teamNext = new Map<string, string | null>(); // `${season}|${gsis}` → his team going into `season`
  for (const S of seasons) {
    const rows = loadPlayerGames(S);
    for (const i of loadPlayerIds(S)) {
      if (i.birth_date) birth.set(i.gsis_id, i.birth_date);
      if (i.rookie_year != null) rookieYear.set(i.gsis_id, i.rookie_year);
    }
    const byPlayer = new Map<string, PlayerGameRow[]>();
    const teamTgt = new Map<string, number>(), teamCar = new Map<string, number>();
    for (const g of rows) {
      if (!modelPosition(g.position) || !g.team) continue;
      (byPlayer.get(g.gsis_id) ?? byPlayer.set(g.gsis_id, []).get(g.gsis_id)!).push(g);
      teamTgt.set(g.team, (teamTgt.get(g.team) ?? 0) + (g.stats?.rec_tgt ?? 0));
      teamCar.set(g.team, (teamCar.get(g.team) ?? 0) + (g.stats?.rush_att ?? 0));
    }
    for (const r of loadRosterStatus(S)) {
      if (r.week !== 1) continue;
      teamNext.set(`${S}|${r.gsis_id}`, r.status === "ACT" || r.status === "INA" || r.status === "RES" || r.status === "SUS" ? r.team : null);
    }
    for (const [gsis, list] of byPlayer) {
      list.sort((a, b) => a.week - b.week);
      const line = seasonLine(list);
      const pos = modelPosition(list[list.length - 1].position);
      if (!line || !pos) continue;
      if (!teamNext.has(`${S}|${gsis}`)) teamNext.set(`${S}|${gsis}`, list[0].team ?? null);
      const team = list[list.length - 1].team!;
      const own = list.filter((g) => g.team === team);
      let wide = 0, slot = 0, inline = 0;
      for (const g of list) {
        const r = pff.players.get(pffPlayerKey(S, g.week, gsis));
        if (r) { wide += r.wide; slot += r.slot; inline += r.inline; }
      }
      const snaps = wide + slot + inline;
      all.set(`${S}|${gsis}`, {
        gsis, season: S, pos, line, team,
        tgtShare: own.reduce((s, g) => s + (g.stats?.rec_tgt ?? 0), 0) / Math.max(1, teamTgt.get(team) ?? 0),
        carryShare: own.reduce((s, g) => s + (g.stats?.rush_att ?? 0), 0) / Math.max(1, teamCar.get(team) ?? 0),
        align: pos === "RB" || pos === "QB" || snaps < 20 ? DEFAULT_ALIGN[pos] : [wide / snaps, slot / snaps, inline / snaps, 0],
      });
    }
  }

  // Pairs S → S+1, with each team's departures and arrivals.
  const pairs: Pair[] = [];
  for (const S of seasons) {
    if (S + 1 > lastTest) continue;
    const cur = [...all.values()].filter((p) => p.season === S);
    const nextTeamOf = (p: PlayerSeason) => teamNext.get(`${S + 1}|${p.gsis}`) ?? null;
    const left = new Map<string, PlayerSeason[]>(), came = new Map<string, PlayerSeason[]>();
    for (const p of cur) {
      const to = nextTeamOf(p);
      if (to === p.team) continue;
      (left.get(p.team) ?? left.set(p.team, []).get(p.team)!).push(p);
      if (to) (came.get(to) ?? came.set(to, []).get(to)!).push(p);
    }
    for (const p of cur) {
      if (p.line.games < NEXT_MIN_GAMES) continue;
      const to = nextTeamOf(p);
      const team = to ?? p.team;
      const vac = (weight: (o: PlayerSeason) => number, share: (o: PlayerSeason) => number) =>
        (left.get(team) ?? []).filter((o) => o.gsis !== p.gsis).reduce((s, o) => s + share(o) * weight(o), 0) -
        (came.get(team) ?? []).filter((o) => o.gsis !== p.gsis).reduce((s, o) => s + share(o) * weight(o), 0);
      const catcher = (o: PlayerSeason) => (o.pos === "QB" || p.pos === "QB" ? 0 : 1);
      const back = (o: PlayerSeason) => (o.pos === "RB" && p.pos === "RB" ? 1 : 0);
      const b = birth.get(p.gsis);
      const base: Omit<NextSeasonInput, "vacTgt" | "vacCarry"> = {
        pos: p.pos, age: b ? (Date.parse(`${S + 1}-09-01`) - Date.parse(b)) / (365.25 * 86400_000) : null, secondYear: rookieYear.get(p.gsis) === S,
        cur: p.line, prev: all.get(`${S - 1}|${p.gsis}`)?.line ?? null, moved: !!to && to !== p.team,
      };
      const vacCarry = vac(back, (o) => o.carryShare);
      pairs.push({
        S, gsis: p.gsis, pos: p.pos, cur: p, next: all.get(`${S + 1}|${p.gsis}`)?.line ?? null,
        input: {
          overlap: { ...base, vacTgt: vac((o) => catcher(o) * overlap(p.align, o.align), (o) => o.tgtShare), vacCarry },
          plain: { ...base, vacTgt: vac(catcher, (o) => o.tgtShare), vacCarry },
          none: { ...base, vacTgt: 0, vacCarry: 0 },
        },
      });
    }
  }
  console.log(`${all.size} player-seasons, ${pairs.length} pairs ${seasons[0]}→${seasons[0] + 1} … ${lastTest - 1}→${lastTest} · ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  function fit(train: readonly Pair[], vacancy: Vacancy): NextSeasonModel {
    const pos = {} as NextSeasonModel["pos"];
    const newest = Math.max(...train.map((p) => p.S));
    const recency = (p: Pair) => (HALF_LIFE > 0 ? Math.pow(0.5, (newest - p.S) / HALF_LIFE) : 1);
    for (const P of MODEL_POSITIONS) {
      const list = train.filter((p) => p.pos === P && pts(p.cur.line.perGame, P) * p.cur.line.games >= MIN_TOTAL);
      const played = list.filter((p) => p.next && p.next.games >= NEXT_MIN_GAMES);
      const meanOf: Record<string, number> = {};
      const stats: NextSeasonModel["pos"][ModelPosition]["stats"] = {};
      for (const stat of NEXT_COMPONENTS[P]) {
        let num = 0, den = 0;
        for (const p of list) { num += recency(p) * p.cur.line.games * (p.cur.line.perGame[stat] ?? 0); den += recency(p) * p.cur.line.games; }
        meanOf[stat] = den > 0 ? num / den : 0;
        stats[stat] = fitRidge([...NEXT_FEATURES], played.map((p) => nextSeasonFeatures(p.input[vacancy], stat, meanOf[stat])), played.map((p) => p.next!.perGame[stat] ?? 0), LAMBDA, played.map((p) => recency(p) * p.next!.games));
      }
      const games = fitRidge([...GAMES_FEATURES], list.map((p) => gamesFeatures(p.input[vacancy])), list.map((p) => p.next?.games ?? 0), LAMBDA, list.map(recency));
      pos[P] = { mean: meanOf, stats, games, curve: [] };
    }
    const model: NextSeasonModel = { builtAt: new Date().toISOString(), trainedOn: [...new Set(train.map((p) => p.S + 1))].sort(), pos };
    // The age curve: the average trained-on player's line (so nothing pulls it toward the average) projected at every
    // age. step = his points per game at that age ÷ the season before; mult = that step ÷ the step at the position's
    // middle age (the same season's line, a different birthday). Chaining the steps into a career curve doesn't work:
    // the average player in the pairs loses ~5% a season at any age (a season good enough to be here is partly luck).
    for (const P of MODEL_POSITIONS) {
      const list = train.filter((p) => p.pos === P && pts(p.cur.line.perGame, P) * p.cur.line.games >= MIN_TOTAL && p.next && p.next.games >= NEXT_MIN_GAMES);
      const avg: Record<string, number> = {};
      let w = 0;
      for (const p of list) { w += p.next!.games; for (const [k, v] of Object.entries(p.cur.line.perGame)) avg[k] = (avg[k] ?? 0) + v * p.next!.games; }
      for (const k of Object.keys(avg)) avg[k] /= Math.max(1, w);
      const typical: SeasonLine = { games: Math.round(mean(list.map((p) => p.cur.line.games))), perGame: avg, late: avg };
      const base = pts(avg, P);
      const step = (age: number) => pts(projectNextSeason(model, { pos: P, age, secondYear: false, cur: typical, prev: typical, moved: false, vacTgt: 0, vacCarry: 0 }).st, P) / base;
      const ages: number[] = [];
      for (let a = 21; a <= (P === "QB" ? 38 : 35); a++) ages.push(a);
      const mid = step(AGE_MID[P]);
      model.pos[P].curve = ages.map((age) => ({ age, mult: Math.round((step(age) / mid) * 1000) / 1000, step: Math.round(step(age) * 1000) / 1000 }));
    }
    return model;
  }

  // ── The folds ───────────────────────────────────────────────
  interface Graded { T: number; pos: ModelPosition; model: Record<Vacancy, { ppg: number; games: number }>; last: { ppg: number; games: number }; two: number; real: { ppg: number; games: number } | null }
  const graded: Graded[] = [];
  for (let T = firstTest; T <= lastTest; T++) {
    const train = pairs.filter((p) => p.S + 1 < T);
    const test = pairs.filter((p) => p.S + 1 === T);
    if (train.length === 0 || test.length === 0) continue;
    const models = Object.fromEntries(VACANCIES.map((v) => [v, fit(train, v)])) as Record<Vacancy, NextSeasonModel>;
    for (const P of MODEL_POSITIONS) {
      const pool = test.filter((p) => p.pos === P && p.cur.line.games >= 8)
        .sort((a, b) => pts(b.cur.line.perGame, P) * b.cur.line.games - pts(a.cur.line.perGame, P) * a.cur.line.games).slice(0, POOL[P]);
      for (const p of pool) {
        const last = pts(p.cur.line.perGame, P);
        const prev = p.input.none.prev;
        graded.push({
          T, pos: P,
          model: Object.fromEntries(VACANCIES.map((v) => { const l = projectNextSeason(models[v], p.input[v]); return [v, { ppg: pts(l.st, P), games: l.games }]; })) as Graded["model"],
          last: { ppg: last, games: p.cur.line.games }, two: prev ? (2 * last + pts(prev.perGame, P)) / 3 : last,
          real: p.next ? { ppg: pts(p.next.perGame, P), games: p.next.games } : null,
        });
      }
    }
    console.log(`test ${T}: trained on ${train.length} pairs, ${test.length} to project`);
  }

  const out: string[] = [`Next season ${firstTest}–${lastTest} (each season projected from the one before by a fit on earlier pairs; DEFAULT_SCORING; ridge λ ${LAMBDA}; trained on seasons worth ${MIN_TOTAL}+ points${HALF_LIFE > 0 ? `; an older pair counts half every ${HALF_LIFE} seasons` : ""})`];
  const table = (list: readonly Graded[], name: string) => {
    const played = list.filter((g) => g.real && g.real.games >= 6);
    const ppg = (f: (g: Graded) => number) => mae(played.map((g) => f(g) - g.real!.ppg)).toFixed(2);
    const bias = mean(played.map((g) => g.model.overlap.ppg - g.real!.ppg));
    const total = (f: (g: Graded) => number) => mae(list.map((g) => f(g) - (g.real ? g.real.ppg * g.real.games : 0))).toFixed(1);
    const games = (f: (g: Graded) => number) => mae(list.map((g) => f(g) - (g.real?.games ?? 0))).toFixed(2);
    out.push(`  ${name.padEnd(4)} points per game (n ${played.length}): model ${ppg((g) => g.model.overlap.ppg)} (bias ${bias >= 0 ? "+" : ""}${bias.toFixed(2)}) · plain vacancy ${ppg((g) => g.model.plain.ppg)} · no vacancy ${ppg((g) => g.model.none.ppg)} · last season ${ppg((g) => g.last.ppg)} · last two 2 : 1 ${ppg((g) => g.two)}`);
    out.push(`       games (n ${list.length}): model ${games((g) => g.model.overlap.games)} · last season's games ${games((g) => g.last.games)} · everyone 17 ${games(() => SEASON_GAMES)}` +
      ` | season total: model ${total((g) => g.model.overlap.ppg * g.model.overlap.games)} · last season's total ${total((g) => g.last.ppg * g.last.games)} · last points per game × the model's games ${total((g) => g.last.ppg * g.model.overlap.games)}`);
  };
  out.push("");
  table(graded, "all");
  for (const P of MODEL_POSITIONS) table(graded.filter((g) => g.pos === P), P);
  // Where the lean comes from: the model's points per game minus the real ones, by the season projected.
  out.push("", "The model's lean by season projected (model − real points per game, players with 6+ games; last season − real next to it):");
  for (let T = firstTest; T <= lastTest; T++) {
    const list = graded.filter((g) => g.T === T && g.real && g.real.games >= 6);
    if (list.length === 0) continue;
    const lean = (sel: readonly Graded[], f: (g: Graded) => number) => { const v = mean(sel.map((g) => f(g) - g.real!.ppg)); return `${v >= 0 ? "+" : ""}${v.toFixed(2)}`; };
    out.push(`  ${T}  all ${lean(list, (g) => g.model.overlap.ppg)} (last season ${lean(list, (g) => g.last.ppg)}) · ${MODEL_POSITIONS.map((P) => `${P} ${lean(list.filter((g) => g.pos === P), (g) => g.model.overlap.ppg)}`).join(" · ")}`);
  }

  const shipped = fit(pairs, "overlap");
  out.push("", `Age curves (fit on every pair; next season's points per game for the same season's line at each age ÷ the same at the middle age, and in brackets ÷ his season before; middle ages ${MODEL_POSITIONS.map((P) => `${P} ${AGE_MID[P]}`).join(", ")}):`);
  for (const P of MODEL_POSITIONS) out.push(`  ${P}  ${shipped.pos[P].curve.filter((c) => c.age % 2 === 0 || c.age === 21).map((c) => `${c.age}: ${c.mult.toFixed(2)} [${c.step.toFixed(2)}]`).join("  ")}`);
  out.push("", "Vacated work's weight (fit on every pair; the stat's change per touch a game opened up at his spots):");
  for (const P of ["RB", "WR", "TE"] as const) {
    out.push(`  ${P}  ${NEXT_COMPONENTS[P].filter((s) => s === "rec_tgt" || s === "rush_att").map((stat) => {
      const m = shipped.pos[P].stats[stat];
      const j = m.features.indexOf("vacated");
      return `${stat} ${(m.sds[j] > 1e-9 ? m.beta[j] / m.sds[j] : 0).toFixed(3)}`;
    }).join(" · ")}`);
  }

  const text = out.join("\n");
  console.log("\n" + text);
  fs.writeFileSync(path.join(BACKTEST_DIR, `next-season-${firstTest}-${lastTest}.md`), "```\n" + text + "\n```\n");
  if (NO_SHIP) { console.log("\n--no-ship: nextSeason.json left as it is"); return; }
  fs.writeFileSync(MODEL_FILE, JSON.stringify(shipped, (_k, v) => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v)) + "\n");
  console.log(`\nSaved ${path.relative(process.cwd(), MODEL_FILE)} (${(fs.statSync(MODEL_FILE).size / 1024).toFixed(0)} KB) · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
