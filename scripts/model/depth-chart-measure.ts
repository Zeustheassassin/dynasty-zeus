// ============================================================
// Offline: D1 of the offseason depth chart plan (2026-12-13). Measure first:
// does a depth chart, and do rookies arriving, make next season's lines
// better? Nothing ships from here: the live model (nextSeason.json) is left
// as it is; D3 decides what the projection cron reads.
// ============================================================
//   npx jiti scripts/model/depth-chart-measure.ts [firstTest=2022] [lastTest=2025] [--noise=0.2] [--ship]
//
// The pairs and the fit are fit-next-season.ts's (season S → S+1, 4+ games in
// S, overlap vacancy, ridge λ 10, an older pair half every 2 seasons, the
// draft slot's line for early second-year RBs / WRs), and each held-out
// season T is projected by a fit on the pairs before it. On top of the
// shipped inputs, each arm adds:
//   week-1 chart   his place on his S+1 team's Week-1 depth chart (nflverse:
//                  QB 1 / RB 1 / WR 1-3 / TE 1 = top, the next two at RB /
//                  QB / TE and WR 4-5 = backup, below that = deep;
//                  playerLayer.ts chartTiers). A player the chart doesn't
//                  list (hurt, suspended, cut) reads as his position's
//                  average place, so the arm can't learn "missing from the
//                  chart = no games", which his offseason chart would never
//                  say. The Week-1 chart stands in for his: it is set after
//                  camp and knows who won the job, so it is the most a chart
//                  can add; his, made in the spring, can only add less.
//   noisy chart    the same with one player in N (--noise) given a place
//                  drawn at random from his position's: what a chart that is
//                  wrong about that many players is worth.
//   last season's  his place on his team's chart in the last week of season
//   chart          S (a mover: the average place). What the app can already
//                  read from Sleeper without his chart.
//   rookies in     the draft capital his S+1 team spent on his position that
//                  spring (sum of nextSeason.ts draftCapital over its picks:
//                  pick 3 = 0.80, 32 = 0.38, 100 = 0.18). Not in the shipped
//                  vacated work (fit-next-season.ts: "Rookies arriving aren't
//                  in it").
//   both           week-1 chart + rookies in.
// Each arm's terms, in the stat's own units like sy_late (× the position's
// average of the stat): top, deep, top × this season's number, deep × it;
// rookies in, rookies in × this season's number. The games fit gets top,
// deep and rookies in.
// Graded like fit-next-season.ts (DEFAULT_SCORING): the top 200 of season S
// (QB 32 / RB 56 / WR 80 / TE 32, 8+ games), points per game for those with
// 6+ games in T, games and season total for everyone; then every pair (4+
// games in S), where the backups whose role a chart would change are. Each
// arm's miss next to the base's, paired by player: the gain and twice its
// standard error (a gain inside that is chance).
// Writes .model-data/backtest/depth-chart-<first>-<last>.md. With --ship, also
// lib/projections/models/chartTrust.json (D6, 2026-12-13): the "his chart at
// a weight" table keyed by how often a chart actually puts a player in the
// wrong place (a random place is sometimes the right one, so "1 in 5 given a
// random place" is wrong about fewer than 1 in 5), and the same rate for last
// season's chart. lib/depthChartGrade.ts reads it to turn the user's graded
// record into the weight the model gives his chart.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { computeLeagueFpts, DEFAULT_SCORING } from "../../lib/helpers/scoring";
import type { DepthChartRow, PlayerGameRow } from "../../lib/nflverse/ingest";
import { fitRidge, predictLinear, type LinearModel } from "../../lib/projections/linearModel";
import {
  draftCapital, GAMES_FEATURES, gamesFeatures, NEXT_COMPONENTS, NEXT_FEATURES, NEXT_MIN_GAMES, nextSeasonFeatures, rookieOwnShare, rookiePriorLine,
  seasonLine, SEASON_GAMES, SHRINK_GAMES, type NextSeasonInput, type RookiePrior, type SeasonLine,
} from "../../lib/projections/nextSeason";
import { rosterMoves, seasonShares, vacatedWork, type Align } from "../../lib/projections/offseason";
import { pffRoleIndex } from "../../lib/projections/pffRoles";
import { chartTiers, MODEL_POSITIONS, modelPosition, type ModelPosition } from "../../lib/projections/playerLayer";
import { BACKTEST_DIR, HISTORY_FROM, loadDepthCharts, loadPffRoleRows, loadPlayerGames, loadPlayerIds, loadRosterStatus, pffIdIndex } from "./history";
import { loadDraftPicks } from "./rookieData";

const args = process.argv.slice(2);
const [firstTest = 2022, lastTest = 2025] = args.filter((a) => /^\d{4}$/.test(a)).map(Number);
const NOISE = Number(args.find((a) => a.startsWith("--noise="))?.slice("--noise=".length) ?? 0.2);
const SHIP = args.includes("--ship");
const TRUST_FILE = path.resolve(__dirname, "../../lib/projections/models/chartTrust.json");
// fit-next-season.ts's defaults, so the base arm is the shipped model.
const LAMBDA = 10, HALF_LIFE = 2, ROOKIE_FULL = 10, ROOKIE_MAX_PICK = 64, ROOKIE_TOP_PICK = 8;
const ROOKIE_POSITIONS: readonly ModelPosition[] = ["RB", "WR"];
const POOL: Record<ModelPosition, number> = { QB: 32, RB: 56, WR: 80, TE: 32 };

const pts = (s: Record<string, number>, pos: ModelPosition) => computeLeagueFpts(s, DEFAULT_SCORING, pos);
const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const mae = (xs: readonly number[]) => mean(xs.map(Math.abs));
const sign = (v: number, d = 2) => `${v >= 0 ? "+" : ""}${v.toFixed(d)}`;

/** A place on a chart: 1 top, 2 backup, 3 deep; null = not listed (reads as the position's average). */
type Place = 1 | 2 | 3 | null;
/** One arm's extra inputs for a pair. */
interface Extra { top: number; deep: number; rk: number }
const ARMS = ["base", "week-1 chart", "noisy chart", "last season's chart", "rookies in", "both"] as const;
type Arm = (typeof ARMS)[number];
const EXTRA_STAT = ["x_top", "x_deep", "x_top_cur", "x_deep_cur", "x_rk", "x_rk_cur"] as const;
const EXTRA_GAMES = ["x_top", "x_deep", "x_rk"] as const;

interface PlayerSeason { gsis: string; season: number; pos: ModelPosition; line: SeasonLine; team: string; tgtShare: number; carryShare: number; align: Align }
interface Pair {
  S: number; gsis: string; name: string; pos: ModelPosition; cur: PlayerSeason; next: SeasonLine | null; input: NextSeasonInput;
  week1: Place; lastChart: Place; noisy: Place; rk: number;
}

/** A seeded random (mulberry32): the noisy chart is the same every run. */
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function main() {
  const t0 = Date.now();
  const seasons: number[] = [];
  for (let s = HISTORY_FROM; s <= lastTest; s++) seasons.push(s);
  const byPff = pffIdIndex(seasons);
  const pff = pffRoleIndex(seasons.flatMap((s) => loadPffRoleRows(s, byPff)));
  const picks = loadDraftPicks();

  // ── The pairs, as fit-next-season.ts makes them ─────────────
  const all = new Map<string, PlayerSeason>();
  const birth = new Map<string, string>(), rookieYear = new Map<string, number>(), pickOf = new Map<string, number>(), nameOf = new Map<string, string>();
  const lastStatus = new Map<string, { week: number; status: string }>();
  const teamNext = new Map<string, string | null>();
  // Each season's charts: week 1 by team, and each team's last regular-season week.
  const week1Chart = new Map<string, Map<string, ReturnType<typeof chartTiers>>>(); // season → team → places
  const lastChart = new Map<string, Map<string, ReturnType<typeof chartTiers>>>();
  for (const S of seasons) {
    const rows = loadPlayerGames(S);
    for (const i of loadPlayerIds(S)) {
      if (i.birth_date) birth.set(i.gsis_id, i.birth_date);
      if (i.rookie_year != null) rookieYear.set(i.gsis_id, i.rookie_year);
      if (i.draft_number != null) pickOf.set(i.gsis_id, i.draft_number);
      if (i.name) nameOf.set(i.gsis_id, i.name);
    }
    const shares = seasonShares(rows, S, pff, modelPosition);
    const byPlayer = new Map<string, PlayerGameRow[]>();
    for (const g of rows) {
      if (!modelPosition(g.position) || !g.team) continue;
      (byPlayer.get(g.gsis_id) ?? byPlayer.set(g.gsis_id, []).get(g.gsis_id)!).push(g);
    }
    for (const r of loadRosterStatus(S)) {
      if (r.week <= 18) {
        const key = `${S}|${r.gsis_id}`, seen = lastStatus.get(key);
        if (!seen || r.week >= seen.week) lastStatus.set(key, { week: r.week, status: r.status ?? "" });
      }
      if (r.week !== 1) continue;
      teamNext.set(`${S}|${r.gsis_id}`, r.status === "ACT" || r.status === "INA" || r.status === "RES" || r.status === "SUS" ? r.team : null);
    }
    for (const [gsis, list] of byPlayer) {
      list.sort((a, b) => a.week - b.week);
      const line = seasonLine(list);
      const share = shares.get(gsis);
      if (!line || !share) continue;
      if (!teamNext.has(`${S}|${gsis}`)) teamNext.set(`${S}|${gsis}`, list[0].team ?? null);
      all.set(`${S}|${gsis}`, { ...share, season: S, line });
    }
    const charts: DepthChartRow[] = loadDepthCharts(S);
    const w1 = new Map<string, ReturnType<typeof chartTiers>>(), last = new Map<string, { week: number; tiers: ReturnType<typeof chartTiers> }>();
    for (const c of charts) {
      if (c.week === 1) w1.set(c.team, chartTiers(c.chart));
      if (c.week <= 18 && (!last.has(c.team) || c.week > last.get(c.team)!.week)) last.set(c.team, { week: c.week, tiers: chartTiers(c.chart) });
    }
    week1Chart.set(String(S), w1);
    lastChart.set(String(S), new Map([...last].map(([t, v]) => [t, v.tiers])));
  }
  const placeOf = (tiers: ReturnType<typeof chartTiers> | undefined, gsis: string, pos: ModelPosition): Place => {
    const at = tiers?.get(gsis);
    if (!at || at.pos !== pos || at.tier === 0) return null;
    return at.tier as 1 | 2 | 3;
  };

  const pairs: Pair[] = [];
  let unlistedW1 = 0;
  for (const S of seasons) {
    if (S + 1 > lastTest) continue;
    const cur = [...all.values()].filter((p) => p.season === S);
    const moves = rosterMoves(cur, (p) => teamNext.get(`${S + 1}|${p.gsis}`) ?? null);
    for (const p of cur) {
      if (p.line.games < NEXT_MIN_GAMES) continue;
      const to = teamNext.get(`${S + 1}|${p.gsis}`) ?? null;
      const team = to ?? p.team;
      const b = birth.get(p.gsis);
      const input: NextSeasonInput = {
        pos: p.pos, age: b ? (Date.parse(`${S + 1}-09-01`) - Date.parse(b)) / (365.25 * 86400_000) : null, secondYear: rookieYear.get(p.gsis) === S,
        cur: p.line, prev: all.get(`${S - 1}|${p.gsis}`)?.line ?? null, moved: !!to && to !== p.team,
        pick: rookieYear.get(p.gsis) === S ? pickOf.get(p.gsis) ?? null : null,
        reserve: lastStatus.get(`${S}|${p.gsis}`)?.status === "RES",
        ...vacatedWork(p, team, moves, "overlap"),
      };
      const week1 = placeOf(week1Chart.get(String(S + 1))?.get(team), p.gsis, p.pos);
      if (week1 == null) unlistedW1++;
      const moved = !!to && to !== p.team;
      const rk = picks.filter((d) => d.season === S + 1 && d.team === team && d.pos === p.pos).reduce((s, d) => s + draftCapital(d.pick), 0);
      pairs.push({
        S, gsis: p.gsis, name: nameOf.get(p.gsis) ?? p.gsis, pos: p.pos, cur: p, next: all.get(`${S + 1}|${p.gsis}`)?.line ?? null, input,
        week1, lastChart: moved ? null : placeOf(lastChart.get(String(S))?.get(p.team), p.gsis, p.pos), noisy: week1, rk,
      });
    }
  }
  // The noisy chart: one player in 1/NOISE gets a place drawn from his position's Week-1 places.
  const rand = rng(20261213);
  for (const P of MODEL_POSITIONS) {
    const places = pairs.filter((p) => p.pos === P && p.week1 != null).map((p) => p.week1!);
    for (const p of pairs) if (p.pos === P && p.week1 != null && rand() < NOISE) p.noisy = places[Math.floor(rand() * places.length)];
  }
  // A place nobody listed reads as the position's average (over every pair's Week-1 place).
  const avgFlags = new Map<ModelPosition, { top: number; deep: number }>();
  for (const P of MODEL_POSITIONS) {
    const listed = pairs.filter((p) => p.pos === P && p.week1 != null);
    avgFlags.set(P, { top: mean(listed.map((p) => (p.week1 === 1 ? 1 : 0))), deep: mean(listed.map((p) => (p.week1 === 3 ? 1 : 0))) });
  }
  const flags = (place: Place, pos: ModelPosition) => (place == null ? avgFlags.get(pos)! : { top: place === 1 ? 1 : 0, deep: place === 3 ? 1 : 0 });
  const extraOf = (p: Pair, arm: Arm): Extra => {
    const none = { top: 0, deep: 0, rk: 0 };
    switch (arm) {
      case "base": return none;
      case "week-1 chart": return { ...flags(p.week1, p.pos), rk: 0 };
      case "noisy chart": return { ...flags(p.noisy, p.pos), rk: 0 };
      case "last season's chart": return { ...flags(p.lastChart, p.pos), rk: 0 };
      case "rookies in": return { top: 0, deep: 0, rk: p.rk };
      case "both": return { ...flags(p.week1, p.pos), rk: p.rk };
    }
  };
  const usesChart = (arm: Arm) => arm !== "base" && arm !== "rookies in";
  const usesRk = (arm: Arm) => arm === "rookies in" || arm === "both";
  const statNames = (arm: Arm) => [...NEXT_FEATURES, ...(usesChart(arm) ? EXTRA_STAT.slice(0, 4) : []), ...(usesRk(arm) ? EXTRA_STAT.slice(4) : [])];
  const gamesNames = (arm: Arm) => [...GAMES_FEATURES, ...(usesChart(arm) ? EXTRA_GAMES.slice(0, 2) : []), ...(usesRk(arm) ? EXTRA_GAMES.slice(2) : [])];
  const statVec = (p: Pair, arm: Arm, stat: string, m: number, input = p.input, e: Extra = extraOf(p, arm)) => {
    const base = nextSeasonFeatures(input, stat, m);
    const raw = input.cur.perGame[stat] ?? 0;
    const cur = (input.cur.games * raw + SHRINK_GAMES * m) / (input.cur.games + SHRINK_GAMES);
    return [...base, ...(usesChart(arm) ? [e.top * m, e.deep * m, e.top * cur, e.deep * cur] : []), ...(usesRk(arm) ? [e.rk * m, e.rk * cur] : [])];
  };
  const gamesVec = (p: Pair, arm: Arm, input = p.input, e: Extra = extraOf(p, arm)) => {
    return [...gamesFeatures(input), ...(usesChart(arm) ? [e.top, e.deep] : []), ...(usesRk(arm) ? [e.rk] : [])];
  };
  console.log(`${pairs.length} pairs ${seasons[0]}→${seasons[0] + 1} … ${lastTest - 1}→${lastTest}; ${unlistedW1} not on their Week-1 chart · ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  // ── The fit (fit-next-season.ts's, with the arm's terms) ─────
  interface PosFit { mean: Record<string, number>; stats: Record<string, LinearModel>; games: LinearModel; rookie?: RookiePrior }
  function fit(train: readonly Pair[], arm: Arm): Record<ModelPosition, PosFit> {
    const out = {} as Record<ModelPosition, PosFit>;
    const newest = Math.max(...train.map((p) => p.S));
    const recency = (p: Pair) => Math.pow(0.5, (newest - p.S) / HALF_LIFE);
    for (const P of MODEL_POSITIONS) {
      const list = train.filter((p) => p.pos === P);
      const played = list.filter((p) => p.next && p.next.games >= NEXT_MIN_GAMES);
      const meanOf: Record<string, number> = {}, stats: Record<string, LinearModel> = {};
      for (const stat of NEXT_COMPONENTS[P]) {
        let num = 0, den = 0;
        for (const p of list) { num += recency(p) * p.cur.line.games * (p.cur.line.perGame[stat] ?? 0); den += recency(p) * p.cur.line.games; }
        meanOf[stat] = den > 0 ? num / den : 0;
        stats[stat] = fitRidge(statNames(arm), played.map((p) => statVec(p, arm, stat, meanOf[stat])), played.map((p) => p.next!.perGame[stat] ?? 0), LAMBDA, played.map((p) => recency(p) * p.next!.games));
      }
      const names = gamesNames(arm);
      const gamesFit = (drop: readonly string[]) => fitRidge(names, list.map((p) => gamesVec(p, arm).map((v, j) => (drop.includes(names[j]) ? 0 : v))), list.map((p) => p.next?.games ?? 0), LAMBDA, list.map(recency));
      let games = gamesFit([]);
      if (games.beta[games.features.indexOf("sy_capital_missed")] < 0) games = gamesFit(["sy_capital_missed"]);
      const second = played.filter((p) => p.input.secondYear);
      const prior: RookiePrior = { full: ROOKIE_FULL, maxPick: ROOKIE_MAX_PICK, topPick: ROOKIE_TOP_PICK, stats: {} };
      for (const stat of NEXT_COMPONENTS[P]) {
        let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
        for (const p of second) {
          const w = recency(p) * p.next!.games, x = draftCapital(p.input.pick), y = p.next!.perGame[stat] ?? 0;
          sw += w; sx += w * x; sy += w * y; sxx += w * x * x; sxy += w * x * y;
        }
        const den = sw * sxx - sx * sx;
        const b = den > 1e-9 ? (sw * sxy - sx * sy) / den : 0;
        prior.stats[stat] = { a: sw > 0 ? (sy - b * sx) / sw : meanOf[stat], b };
      }
      out[P] = { mean: meanOf, stats, games, ...(second.length >= 20 && ROOKIE_POSITIONS.includes(P) ? { rookie: prior } : {}) };
    }
    return out;
  }

  /** nextSeason.ts projectNextSeason, step for step (no lost season here), with the arm's terms. */
  function project(fits: Record<ModelPosition, PosFit>, p: Pair, arm: Arm, e: Extra = extraOf(p, arm)): { ppg: number; games: number } {
    const x = p.input, m = fits[x.pos];
    const st: Record<string, number> = {};
    for (const stat of NEXT_COMPONENTS[x.pos]) st[stat] = Math.max(0, predictLinear(m.stats[stat], statVec(p, arm, stat, m.mean[stat] ?? 0, x, e)));
    const own = x.secondYear ? rookieOwnShare(m.rookie, x.cur.games, x.pick) : 1;
    let forGames = x;
    if (own < 1 && m.rookie) {
      const slot = rookiePriorLine(m.rookie, x.pos, x.pick);
      for (const stat of NEXT_COMPONENTS[x.pos]) if (slot[stat] != null && st[stat] != null) st[stat] = own * st[stat] + (1 - own) * slot[stat];
      const perGame = { ...x.cur.perGame };
      for (const [stat, v] of Object.entries(slot)) perGame[stat] = own * (x.cur.perGame[stat] ?? 0) + (1 - own) * v;
      forGames = { ...x, cur: { ...x.cur, perGame } };
    }
    if (st.rec != null && st.rec_tgt != null) st.rec = Math.min(st.rec, st.rec_tgt);
    if (st.pass_cmp != null && st.pass_att != null) { st.pass_cmp = Math.min(st.pass_cmp, st.pass_att); st.pass_inc = st.pass_att - st.pass_cmp; }
    const touches = (s: Record<string, number>) => (s.rush_att ?? 0) + (s.rec ?? 0) + (x.pos === "QB" ? s.pass_att ?? 0 : 0);
    for (const [stat, v] of Object.entries(x.cur.perGame)) {
      if (st[stat] != null || stat.startsWith("bonus_") || !(v > 0)) continue;
      if (stat === "fum" || stat === "fum_lost") { const base = touches(x.cur.perGame); if (base > 0) st[stat] = (v * touches(st)) / base; continue; }
      const parent = stat.startsWith("pass_") ? (x.pos === "QB" ? "pass_att" : null) : stat.startsWith("rec_") ? "rec" : stat.startsWith("rush_") ? "rush_att" : null;
      const base = parent ? x.cur.perGame[parent] ?? 0 : 0;
      if (parent && base > 0 && st[parent] != null) st[stat] = (v * st[parent]) / base;
    }
    const healthy: NextSeasonInput = { ...forGames, reserve: false, cur: { ...forGames.cur, games: SEASON_GAMES, of: undefined } };
    const games = Math.max(0, Math.min(SEASON_GAMES, predictLinear(m.games, gamesVec(p, arm, forGames, e)), predictLinear(m.games, gamesVec(p, arm, healthy, e))));
    return { ppg: pts(st, x.pos), games };
  }

  // ── D3: his chart at a weight (2026-12-13) ──────────────────
  // What ships in D3: the base reads rookies in at every position; for a QB or RB in a room he ordered, the line is
  // (1 − w) × that + w × the "both" fit read with HIS chart. The "both" fit is trained on the real Week-1 charts; his
  // chart is wrong about some players, so here it is read from a chart that gives one listed player in N a random
  // place (N per TRUST_NOISE), each blended at every w. Players the chart doesn't list keep the base line. Also
  // "rookies in, read at the average": the base with every team's capital at the position's average (what the cron
  // reads before the draft where he set no draft add), next to the base without rookies in.
  const TRUST_NOISE = [0, 0.2, 0.35, 0.5] as const;
  const TRUST_W = [0.25, 0.5, 0.75, 1] as const;
  const CHART_POS: readonly ModelPosition[] = ["QB", "RB"];
  const trustPlace = new Map<string, Place[]>(); // `${S}|${gsis}` → place per noise level
  {
    const r2 = rng(17);
    for (const P of MODEL_POSITIONS) {
      const places = pairs.filter((p) => p.pos === P && p.week1 != null).map((p) => p.week1!);
      for (const p of pairs.filter((q) => q.pos === P)) trustPlace.set(`${p.S}|${p.gsis}`, TRUST_NOISE.map((n) => (p.week1 != null && r2() < n ? places[Math.floor(r2() * places.length)] : p.week1)));
    }
  }
  // D6: how often each noisy chart (and last season's) is actually wrong about a listed player's place, per position:
  // the scale the user's graded chart is read on. Listed = on his Week-1 chart (and, for last season's, on that too).
  const wrongRate = (P: ModelPosition, got: (p: Pair) => Place) => {
    const list = pairs.filter((p) => p.pos === P && p.week1 != null && got(p) != null);
    return { wrong: list.filter((p) => got(p) !== p.week1).length / Math.max(1, list.length), n: list.length };
  };
  const realized = new Map(CHART_POS.map((P) => [P, TRUST_NOISE.map((_, i) => wrongRate(P, (p) => trustPlace.get(`${p.S}|${p.gsis}`)![i]))]));
  const lastSeasonWrong = new Map(CHART_POS.map((P) => [P, wrongRate(P, (p) => p.lastChart)]));
  interface TrustGraded { T: number; p: Pair; inPool: boolean; base: { ppg: number; games: number }; rk: { ppg: number; games: number }; avgRk: { ppg: number; games: number }; blend: { ppg: number; games: number }[][]; real: { ppg: number; games: number } | null }
  const trust: TrustGraded[] = [];

  // ── The folds ───────────────────────────────────────────────
  interface Graded { T: number; p: Pair; inPool: boolean; pred: Record<Arm, { ppg: number; games: number }>; real: { ppg: number; games: number } | null }
  const graded: Graded[] = [];
  const shownFits: Partial<Record<Arm, Record<ModelPosition, PosFit>>> = {};
  for (let T = firstTest; T <= lastTest; T++) {
    const train = pairs.filter((p) => p.S + 1 < T), test = pairs.filter((p) => p.S + 1 === T);
    if (train.length === 0 || test.length === 0) continue;
    const fits = Object.fromEntries(ARMS.map((a) => [a, fit(train, a)])) as Record<Arm, Record<ModelPosition, PosFit>>;
    const pool = new Set<Pair>();
    for (const P of MODEL_POSITIONS) {
      test.filter((p) => p.pos === P && p.cur.line.games >= 8)
        .sort((a, b) => pts(b.cur.line.perGame, P) * b.cur.line.games - pts(a.cur.line.perGame, P) * a.cur.line.games)
        .slice(0, POOL[P]).forEach((p) => pool.add(p));
    }
    const rkAvg = new Map(MODEL_POSITIONS.map((P) => [P, mean(train.filter((q) => q.pos === P).map((q) => q.rk))]));
    for (const p of test) {
      const rkOnly = project(fits["rookies in"], p, "rookies in");
      const places = trustPlace.get(`${p.S}|${p.gsis}`)!;
      trust.push({
        T, p, inPool: pool.has(p), base: project(fits.base, p, "base"), rk: rkOnly,
        avgRk: project(fits["rookies in"], p, "rookies in", { top: 0, deep: 0, rk: rkAvg.get(p.pos)! }),
        blend: TRUST_NOISE.map((_, i) => TRUST_W.map((w) => {
          if (!CHART_POS.includes(p.pos) || places[i] == null) return rkOnly;
          const c = project(fits.both, p, "both", { ...flags(places[i], p.pos), rk: p.rk });
          return { ppg: (1 - w) * rkOnly.ppg + w * c.ppg, games: (1 - w) * rkOnly.games + w * c.games };
        })),
        real: p.next ? { ppg: pts(p.next.perGame, p.pos), games: p.next.games } : null,
      });
      graded.push({
        T, p, inPool: pool.has(p), pred: Object.fromEntries(ARMS.map((a) => [a, project(fits[a], p, a)])) as Graded["pred"],
        real: p.next ? { ppg: pts(p.next.perGame, p.pos), games: p.next.games } : null,
      });
    }
    console.log(`test ${T}: trained on ${train.length} pairs, ${test.length} projected`);
  }
  // Every pair, for what each term is worth.
  for (const a of ["week-1 chart", "rookies in"] as const) shownFits[a] = fit(pairs, a);

  // ── The report ──────────────────────────────────────────────
  const out: string[] = [
    `Depth chart and rookies arriving, next season ${firstTest}–${lastTest} (D1 of the offseason depth chart plan; each season projected from the one before by a fit on earlier pairs; fit-next-season.ts's model and settings; DEFAULT_SCORING)`,
    `${pairs.length} pairs; ${unlistedW1} not on their Week-1 chart (read as the position's average place). Noisy chart: 1 listed player in ${(1 / NOISE).toFixed(0)} given a random place.`,
  ];
  const real = (g: Graded) => (g.real ? g.real.ppg * g.real.games : 0);
  const errs = (list: readonly Graded[], arm: Arm, what: "ppg" | "games" | "total") => list.map((g) =>
    what === "ppg" ? g.pred[arm].ppg - g.real!.ppg : what === "games" ? g.pred[arm].games - (g.real?.games ?? 0) : g.pred[arm].ppg * g.pred[arm].games - real(g));
  /** The arm's miss, and its gain over the base paired by player with twice the standard error. */
  const cell = (list: readonly Graded[], arm: Arm, what: "ppg" | "games" | "total") => {
    const d = what === "total" ? 1 : 2;
    const a = errs(list, arm, what), b = errs(list, "base", what);
    const m = mae(a);
    if (arm === "base") return `${m.toFixed(d)}`;
    const gain = a.map((e, i) => Math.abs(b[i]) - Math.abs(e));
    const g = mean(gain), se = Math.sqrt(mean(gain.map((x) => (x - g) ** 2)) / Math.max(1, gain.length - 1));
    return `${m.toFixed(d)} (${sign(g, d)} ± ${(2 * se).toFixed(d)}${Math.abs(g) > 2 * se ? (g > 0 ? " better" : " worse") : ""})`;
  };
  const table = (list: readonly Graded[], name: string) => {
    const played = list.filter((g) => g.real && g.real.games >= 6);
    if (list.length === 0) return;
    out.push(`  ${name} (n ${list.length}; ${played.length} with 6+ games)`);
    for (const arm of ARMS) {
      const lean = mean(errs(played, arm, "ppg"));
      out.push(`    ${arm.padEnd(20)} points a game ${cell(played, arm, "ppg").padEnd(28)} games ${cell(list, arm, "games").padEnd(28)} season total ${cell(list, arm, "total").padEnd(26)} lean ${sign(lean)}`);
    }
  };
  out.push("", "Miss (mean absolute error) per arm; in brackets the gain over the base, paired by player, ± twice its standard error (\"better\" / \"worse\" only past that).");
  out.push("", "The top 200 of season S (fit-next-season.ts's pool):");
  const pool = graded.filter((g) => g.inPool);
  table(pool, "all");
  for (const P of MODEL_POSITIONS) table(pool.filter((g) => g.p.pos === P), P);
  out.push("", "Every pair (4+ games in season S): the backups a chart would move are here");
  table(graded, "all");
  for (const P of MODEL_POSITIONS) table(graded.filter((g) => g.p.pos === P), P);
  out.push("", "Where they disagree with last season, every pair:");
  // A player whose Week-1 place is top but who wasn't his team's top share last season (or moved): a new starter.
  const topShare = (g: Graded) => {
    const mates = pairs.filter((q) => q.S === g.p.S && q.cur.team === g.p.cur.team && q.pos === g.p.pos);
    const share = (q: Pair) => (q.pos === "QB" ? (q.cur.line.perGame.pass_att ?? 0) * q.cur.line.games : q.pos === "RB" ? q.cur.carryShare : q.cur.tgtShare);
    const rank = mates.filter((q) => share(q) > share(g.p)).length + 1;
    return rank <= (g.p.pos === "WR" ? 3 : 1);
  };
  table(graded.filter((g) => g.p.week1 === 1 && (!topShare(g) || g.p.input.moved)), "Week-1 top, but not a top share on his team last season (or moved)");
  table(graded.filter((g) => g.p.week1 != null && g.p.week1 > 1 && topShare(g) && !g.p.input.moved), "a top share last season, below the top on the Week-1 chart");
  table(graded.filter((g) => g.p.rk >= draftCapital(64)), "his team spent a round 1–2 pick at his position that spring");
  table(graded.filter((g) => g.p.week1 == null), "not on the Week-1 chart (the chart arms read the average place)");

  out.push("", "By season projected, the top 200, points a game miss: base | week-1 chart | rookies in | both");
  for (let T = firstTest; T <= lastTest; T++) {
    const list = pool.filter((g) => g.T === T && g.real && g.real.games >= 6);
    if (list.length === 0) continue;
    out.push(`  ${T} (n ${list.length}): ${(["base", "week-1 chart", "rookies in", "both"] as const).map((a) => mae(errs(list, a, "ppg")).toFixed(2)).join(" | ")}`);
  }

  out.push("", "What the terms are worth (fit on every pair; the stat a game, for a player at the position's average of it):");
  for (const P of MODEL_POSITIONS) {
    const key = P === "QB" ? "pass_att" : P === "RB" ? "rush_att" : "rec_tgt";
    const c = shownFits["week-1 chart"]![P], r = shownFits["rookies in"]![P];
    const eff = (f: LinearModel, names: readonly string[], x: readonly number[]) => names.reduce((s, n, k) => { const j = f.features.indexOf(n); return s + (f.sds[j] > 1e-9 ? (f.beta[j] * x[k]) / f.sds[j] : 0); }, 0);
    const avg = c.mean[key];
    const top = eff(c.stats[key], ["x_top", "x_top_cur"], [avg, avg]), deep = eff(c.stats[key], ["x_deep", "x_deep_cur"], [avg, avg]);
    const rk = eff(r.stats[key], ["x_rk", "x_rk_cur"], [0.38 * r.mean[key], 0.38 * r.mean[key]]);
    const gTop = eff(c.games, ["x_top"], [1]), gDeep = eff(c.games, ["x_deep"], [1]), gRk = eff(r.games, ["x_rk"], [0.38]);
    out.push(`  ${P}  ${key} ${avg.toFixed(1)} a game: top ${sign(top, 1)}, deep ${sign(deep, 1)} (next to a backup) · a late first-round pick at his position arriving ${sign(rk, 1)} | games: top ${sign(gTop, 1)}, deep ${sign(gDeep, 1)}, that pick ${sign(gRk, 1)}`);
  }

  out.push("", "D3: his chart at a weight (QB and RB in a room he ordered; trained on the real Week-1 charts, read from one that gives 1 listed player in N a random place; the rest keep the base line). Season total miss, top 200; in brackets the gain over the base with rookies in, ± twice its standard error:");
  const tTotal = (v: { ppg: number; games: number }) => v.ppg * v.games;
  const tReal = (g: TrustGraded) => (g.real ? g.real.ppg * g.real.games : 0);
  const tCell = (list: readonly TrustGraded[], f: (g: TrustGraded) => { ppg: number; games: number }, ref: (g: TrustGraded) => { ppg: number; games: number }) => {
    const a = list.map((g) => tTotal(f(g)) - tReal(g)), b = list.map((g) => tTotal(ref(g)) - tReal(g));
    const gain = a.map((e, i) => Math.abs(b[i]) - Math.abs(e));
    const gm = mean(gain), se = Math.sqrt(mean(gain.map((x) => (x - gm) ** 2)) / Math.max(1, gain.length - 1));
    return `${mae(a).toFixed(1)} (${sign(gm, 1)} ± ${(2 * se).toFixed(1)})`;
  };
  for (const [name, sel] of [["QB + RB", (g: TrustGraded) => CHART_POS.includes(g.p.pos)], ["QB", (g: TrustGraded) => g.p.pos === "QB"], ["RB", (g: TrustGraded) => g.p.pos === "RB"]] as const) {
    const list = trust.filter((g) => g.inPool && sel(g));
    const ref = (g: TrustGraded) => g.rk;
    out.push(`  ${name} (n ${list.length}): base ${mae(list.map((g) => tTotal(g.base) - tReal(g))).toFixed(1)} · rookies in ${mae(list.map((g) => tTotal(ref(g)) - tReal(g))).toFixed(1)}`);
    TRUST_NOISE.forEach((n, i) => out.push(`    chart wrong about ${n === 0 ? "nobody      " : `1 in ${(1 / n).toFixed(1).padEnd(7)}`} ${TRUST_W.map((w, j) => `w ${w}: ${tCell(list, (g) => g.blend[i][j], ref)}`).join(" · ")}`));
  }
  out.push("  How often each chart is actually wrong about a listed player's place (top / backup / deep), every pair (D6 grades his chart on this):");
  for (const P of CHART_POS) {
    const r = realized.get(P)!, l = lastSeasonWrong.get(P)!;
    out.push(`    ${P}: ${TRUST_NOISE.map((n, i) => `1 in ${n === 0 ? "∞" : (1 / n).toFixed(1)} → ${(100 * r[i].wrong).toFixed(1)}%`).join(" · ")} (n ${r[0].n}) · last season's last-week chart ${(100 * l.wrong).toFixed(1)}% (n ${l.n})`);
  }
  // The table the live code reads (D6): per position, per noise row, each weight's gain over the base with rookies
  // in and twice its standard error, top 200 season total.
  const trustTable = {
    builtAt: new Date().toISOString(), tested: [firstTest, lastTest], w: [...TRUST_W], prior: 0.2,
    pos: Object.fromEntries(CHART_POS.map((P) => {
      const list = trust.filter((g) => g.inPool && g.p.pos === P);
      const rows = TRUST_NOISE.map((n, i) => {
        const cells = TRUST_W.map((_, j) => {
          const a = list.map((g) => Math.abs(tTotal(g.rk) - tReal(g)) - Math.abs(tTotal(g.blend[i][j]) - tReal(g)));
          const gm = mean(a), se = Math.sqrt(mean(a.map((x) => (x - gm) ** 2)) / Math.max(1, a.length - 1));
          return { gain: +gm.toFixed(3), se2: +(2 * se).toFixed(3) };
        });
        return { noise: n, wrong: +realized.get(P)![i].wrong.toFixed(4), gain: cells.map((c) => c.gain), se2: cells.map((c) => c.se2) };
      });
      return [P, { n: list.length, listed: realized.get(P)![0].n, rows, lastSeasonWrong: +lastSeasonWrong.get(P)!.wrong.toFixed(4) }];
    })),
  };
  out.push("  Rookies in read at the position's average (before the draft, no draft add) next to the base, top 200 season total:");
  for (const P of MODEL_POSITIONS) {
    const list = trust.filter((g) => g.inPool && g.p.pos === P);
    out.push(`    ${P} (n ${list.length}): ${tCell(list, (g) => g.avgRk, (g) => g.base)}`);
  }

  const text = out.join("\n");
  console.log("\n" + text);
  fs.writeFileSync(path.join(BACKTEST_DIR, `depth-chart-${firstTest}-${lastTest}.md`), "```\n" + text + "\n```\n");
  if (SHIP) {
    fs.writeFileSync(TRUST_FILE, JSON.stringify(trustTable, null, 1) + "\n");
    console.log(`wrote ${path.relative(process.cwd(), TRUST_FILE)}`);
  }
  console.log(`\n${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
