// ============================================================
// Offline: does the kind of tight end a team drafts (receiving / blocking)
// change next season's lines? (2026-12-28, after the mock draft's TE kind:
// lib/depthChartBuilder.ts TeKind.) Measure first, as D1 did
// (depth-chart-measure.ts): nothing ships from here.
// ============================================================
//   npx jiti scripts/model/te-kind-measure.ts [firstTest=2022] [lastTest=2025] [--line=0.5]
//
// The user, 12/28: "if i think a team targets a move TE he will more likely be
// taking on recieving snaps and a Blocking TE might help the run game
// slightly". Today every tight end a team drafts counts the same in "rookies
// in" (nextSeason.ts `rk`: the draft capital arriving at a player's own
// position on his next team).
//
// The label: each tight end drafted 2019–2025 by how he was used over his
// first two seasons (PFF's offense report): run-block snaps ÷ (run-block snaps
// + routes run). At or over --line (0.5: more run blocks than routes) =
// blocking, under it = receiving; under 100 of the two together = unknown
// (kept as capital of no kind). It is a rate, not a volume, so a rookie who
// took targets from the veteran isn't "receiving" for that reason. It is
// still read from the seasons being projected, where his mark is a guess made
// in the spring: like D1's Week-1 chart, this is the most the mark can add.
//
// The pairs and the fit are fit-next-season.ts's shipped ones (season S → S+1,
// rookies in included). Each held-out season T is projected by a fit on the
// pairs before it. Arms, each next to the base, paired by player:
//   TE   split         + the blocking capital arriving at tight end, as its own
//                      term (on top of all of it): does a blocking rookie cost
//                      the veterans less than a receiving one?
//        drop, refit   rookies in without the blocking capital, fit and read
//        drop, read    the shipped fit, read without the blocking capital
//                      (what could ship with no refit)
//   WR   TE in         + all tight end capital arriving on his team
//        receiving TE  + the receiving tight end capital only
//   RB   TE in         + all tight end capital arriving on his team
//        blocking TE   + the blocking tight end capital only
// Also, without any model: the team's lead tight end and lead back from one
// season to the next, by what tight end the team drafted that spring.
// Writes .model-data/backtest/te-kind-<first>-<last>.md.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { computeLeagueFpts, DEFAULT_SCORING } from "../../lib/helpers/scoring";
import type { PlayerGameRow } from "../../lib/nflverse/ingest";
import { fitRidge, predictLinear, type LinearModel } from "../../lib/projections/linearModel";
import {
  draftCapital, GAMES_FEATURES, gamesFeatures, NEXT_COMPONENTS, NEXT_FEATURES, NEXT_MIN_GAMES, nextSeasonFeatures, rookieOwnShare, rookiePriorLine,
  seasonLine, SEASON_GAMES, SHRINK_GAMES, type NextSeasonInput, type RookiePrior, type SeasonLine,
} from "../../lib/projections/nextSeason";
import { rosterMoves, seasonShares, vacatedWork, type Align } from "../../lib/projections/offseason";
import { pffRoleIndex } from "../../lib/projections/pffRoles";
import { MODEL_POSITIONS, modelPosition, type ModelPosition } from "../../lib/projections/playerLayer";
import { BACKTEST_DIR, HISTORY_FROM, loadPffRoleRows, loadPlayerGames, loadPlayerIds, loadRosterStatus, pffIdIndex } from "./history";
import { loadDraftPicks } from "./rookieData";

const args = process.argv.slice(2);
const [firstTest = 2022, lastTest = 2025] = args.filter((a) => /^\d{4}$/.test(a)).map(Number);
const LINE = Number(args.find((a) => a.startsWith("--line="))?.slice("--line=".length) ?? 0.5);
/** Routes + run-block snaps over his first two seasons it takes to call a tight end one kind. */
const MIN_USED = 100;
// fit-next-season.ts's defaults, so the base arm is the shipped model.
const LAMBDA = 10, HALF_LIFE = 2, ROOKIE_FULL = 10, ROOKIE_MAX_PICK = 64, ROOKIE_TOP_PICK = 8;
const ROOKIE_POSITIONS: readonly ModelPosition[] = ["RB", "WR"];
const POOL: Record<ModelPosition, number> = { QB: 32, RB: 56, WR: 80, TE: 32 };

const pts = (s: Record<string, number>, pos: ModelPosition) => computeLeagueFpts(s, DEFAULT_SCORING, pos);
const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const mae = (xs: readonly number[]) => mean(xs.map(Math.abs));
const sign = (v: number, d = 2) => `${v >= 0 ? "+" : ""}${v.toFixed(d)}`;

type Arm = "base" | "split" | "drop, refit" | "drop, read" | "TE in" | "receiving TE" | "blocking TE";
/** The arms that mean something at a position (elsewhere an arm is the base). */
const ARMS_AT: Record<ModelPosition, readonly Arm[]> = {
  QB: ["base"], TE: ["base", "split", "drop, refit", "drop, read"], WR: ["base", "TE in", "receiving TE"], RB: ["base", "TE in", "blocking TE"],
};

interface PlayerSeason { gsis: string; season: number; pos: ModelPosition; line: SeasonLine; team: string; tgtShare: number; carryShare: number; align: Align }
/** The tight end capital a team spent in a spring, by kind. */
interface TeCapital { all: number; block: number; rec: number; unknown: number; names: string[] }
interface Pair {
  S: number; gsis: string; name: string; pos: ModelPosition; cur: PlayerSeason; next: SeasonLine | null; input: NextSeasonInput;
  /** His S+1 team. */
  team: string; moved: boolean; te: TeCapital;
}

async function main() {
  const t0 = Date.now();
  const seasons: number[] = [];
  for (let s = HISTORY_FROM; s <= lastTest; s++) seasons.push(s);
  const byPff = pffIdIndex(seasons);
  const pff = pffRoleIndex(seasons.flatMap((s) => loadPffRoleRows(s, byPff)));
  const picks = loadDraftPicks();

  // ── The label ───────────────────────────────────────────────
  const used = new Map<string, { routes: number; run: number }>(); // `${season}|${gsis}`
  for (const [key, r] of pff.players) {
    const [season, , gsis] = key.split("|");
    const t = used.get(`${season}|${gsis}`) ?? used.set(`${season}|${gsis}`, { routes: 0, run: 0 }).get(`${season}|${gsis}`)!;
    t.routes += r.routes; t.run += r.runSnaps;
  }
  const kindOf = new Map<string, { kind: "block" | "rec" | null; blk: number | null; n: number }>(); // gsis
  for (const d of picks) {
    if (d.pos !== "TE" || !d.gsis_id) continue;
    const a = used.get(`${d.season}|${d.gsis_id}`), b = used.get(`${d.season + 1}|${d.gsis_id}`);
    const routes = (a?.routes ?? 0) + (b?.routes ?? 0), run = (a?.run ?? 0) + (b?.run ?? 0);
    const blk = routes + run > 0 ? run / (routes + run) : null;
    kindOf.set(d.gsis_id, { kind: blk == null || routes + run < MIN_USED ? null : blk >= LINE ? "block" : "rec", blk, n: routes + run });
  }
  const teCapital = new Map<string, TeCapital>(); // `${season}|${team}`
  for (const d of picks) {
    if (d.pos !== "TE") continue;
    const key = `${d.season}|${d.team}`;
    const t = teCapital.get(key) ?? teCapital.set(key, { all: 0, block: 0, rec: 0, unknown: 0, names: [] }).get(key)!;
    const c = draftCapital(d.pick), k = d.gsis_id ? kindOf.get(d.gsis_id)?.kind ?? null : null;
    t.all += c;
    if (k === "block") t.block += c; else if (k === "rec") t.rec += c; else t.unknown += c;
    t.names.push(`${d.name ?? "?"} (#${d.pick}, ${k ?? "unknown"})`);
  }
  const NO_TE: TeCapital = { all: 0, block: 0, rec: 0, unknown: 0, names: [] };

  // ── The pairs, as fit-next-season.ts makes them ─────────────
  const all = new Map<string, PlayerSeason>();
  const birth = new Map<string, string>(), rookieYear = new Map<string, number>(), pickOf = new Map<string, number>(), nameOf = new Map<string, string>();
  const lastStatus = new Map<string, { week: number; status: string }>();
  const teamNext = new Map<string, string | null>();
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
  }

  const pairs: Pair[] = [];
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
        rookiesIn: picks.filter((d) => d.season === S + 1 && d.team === team && d.pos === p.pos).reduce((s, d) => s + draftCapital(d.pick), 0),
      };
      pairs.push({
        S, gsis: p.gsis, name: nameOf.get(p.gsis) ?? p.gsis, pos: p.pos, cur: p, next: all.get(`${S + 1}|${p.gsis}`)?.line ?? null, input,
        team, moved: !!to && to !== p.team, te: teCapital.get(`${S + 1}|${team}`) ?? NO_TE,
      });
    }
  }

  // ── What each arm reads ─────────────────────────────────────
  /** The arm's extra term for a pair (null = none: the base's features). */
  const extraOf = (p: Pair, arm: Arm): number | null => {
    if (!ARMS_AT[p.pos].includes(arm)) return null;
    switch (arm) {
      case "split": return p.te.block;
      case "TE in": return p.te.all;
      case "receiving TE": return p.te.rec;
      case "blocking TE": return p.te.block;
      default: return null;
    }
  };
  /** The input the arm reads: "drop" takes the blocking capital out of a tight end's rookies in. */
  const inputOf = (p: Pair, arm: Arm): NextSeasonInput =>
    p.pos === "TE" && (arm === "drop, refit" || arm === "drop, read") ? { ...p.input, rookiesIn: Math.max(0, (p.input.rookiesIn ?? 0) - p.te.block) } : p.input;
  /** The arm whose fit an arm is read with. */
  const fitArm = (arm: Arm): Arm => (arm === "drop, read" ? "base" : arm);
  const hasExtra = (arm: Arm, pos: ModelPosition) => ARMS_AT[pos].includes(arm) && ["split", "TE in", "receiving TE", "blocking TE"].includes(arm);
  const statVec = (p: Pair, arm: Arm, stat: string, m: number, input: NextSeasonInput) => {
    const base = nextSeasonFeatures(input, stat, m);
    if (!hasExtra(arm, p.pos)) return base;
    const raw = input.cur.perGame[stat] ?? 0;
    const cur = (input.cur.games * raw + SHRINK_GAMES * m) / (input.cur.games + SHRINK_GAMES);
    const e = extraOf(p, arm) ?? 0;
    return [...base, e * m, e * cur];
  };
  const gamesVec = (p: Pair, arm: Arm, input: NextSeasonInput) => (hasExtra(arm, p.pos) ? [...gamesFeatures(input), extraOf(p, arm) ?? 0] : gamesFeatures(input));
  console.log(`${pairs.length} pairs ${seasons[0]}→${seasons[0] + 1} … ${lastTest - 1}→${lastTest} · ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  // ── The fit (fit-next-season.ts's, with the arm's term) ──────
  interface PosFit { mean: Record<string, number>; stats: Record<string, LinearModel>; games: LinearModel; rookie?: RookiePrior }
  function fitPos(train: readonly Pair[], arm: Arm, P: ModelPosition): PosFit {
    const newest = Math.max(...train.map((p) => p.S));
    const recency = (p: Pair) => Math.pow(0.5, (newest - p.S) / HALF_LIFE);
    const list = train.filter((p) => p.pos === P);
    const played = list.filter((p) => p.next && p.next.games >= NEXT_MIN_GAMES);
    const extra = hasExtra(arm, P);
    const meanOf: Record<string, number> = {}, stats: Record<string, LinearModel> = {};
    for (const stat of NEXT_COMPONENTS[P]) {
      let num = 0, den = 0;
      for (const p of list) { num += recency(p) * p.cur.line.games * (p.cur.line.perGame[stat] ?? 0); den += recency(p) * p.cur.line.games; }
      meanOf[stat] = den > 0 ? num / den : 0;
      stats[stat] = fitRidge([...NEXT_FEATURES, ...(extra ? ["x_te", "x_te_cur"] : [])], played.map((p) => statVec(p, arm, stat, meanOf[stat], inputOf(p, arm))), played.map((p) => p.next!.perGame[stat] ?? 0), LAMBDA, played.map((p) => recency(p) * p.next!.games));
    }
    const names = [...GAMES_FEATURES, ...(extra ? ["x_te"] : [])];
    const gamesFit = (drop: readonly string[]) => fitRidge(names, list.map((p) => gamesVec(p, arm, inputOf(p, arm)).map((v, j) => (drop.includes(names[j]) ? 0 : v))), list.map((p) => p.next?.games ?? 0), LAMBDA, list.map(recency));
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
    return { mean: meanOf, stats, games, ...(second.length >= 20 && ROOKIE_POSITIONS.includes(P) ? { rookie: prior } : {}) };
  }

  /** nextSeason.ts projectNextSeason, step for step (no lost season, no chart), with the arm's term. */
  function project(m: PosFit, p: Pair, arm: Arm): { ppg: number; games: number; st: Record<string, number> } {
    const x = inputOf(p, arm);
    const st: Record<string, number> = {};
    for (const stat of NEXT_COMPONENTS[x.pos]) st[stat] = Math.max(0, predictLinear(m.stats[stat], statVec(p, fitArm(arm), stat, m.mean[stat] ?? 0, x)));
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
    const games = Math.max(0, Math.min(SEASON_GAMES, predictLinear(m.games, gamesVec(p, fitArm(arm), forGames)), predictLinear(m.games, gamesVec(p, fitArm(arm), healthy))));
    return { ppg: pts(st, x.pos), games, st };
  }

  // ── The folds ───────────────────────────────────────────────
  interface Graded { T: number; p: Pair; inPool: boolean; pred: Partial<Record<Arm, { ppg: number; games: number }>>; real: { ppg: number; games: number } | null }
  const graded: Graded[] = [];
  for (let T = firstTest; T <= lastTest; T++) {
    const train = pairs.filter((p) => p.S + 1 < T), test = pairs.filter((p) => p.S + 1 === T);
    if (train.length === 0 || test.length === 0) continue;
    const fits = new Map<string, PosFit>();
    for (const P of MODEL_POSITIONS) for (const arm of ARMS_AT[P]) if (fitArm(arm) === arm) fits.set(`${P}|${arm}`, fitPos(train, arm, P));
    const pool = new Set<Pair>();
    for (const P of MODEL_POSITIONS) {
      test.filter((p) => p.pos === P && p.cur.line.games >= 8)
        .sort((a, b) => pts(b.cur.line.perGame, P) * b.cur.line.games - pts(a.cur.line.perGame, P) * a.cur.line.games)
        .slice(0, POOL[P]).forEach((p) => pool.add(p));
    }
    for (const p of test) {
      graded.push({
        T, p, inPool: pool.has(p),
        pred: Object.fromEntries(ARMS_AT[p.pos].map((a) => [a, project(fits.get(`${p.pos}|${fitArm(a)}`)!, p, a)])),
        real: p.next ? { ppg: pts(p.next.perGame, p.pos), games: p.next.games } : null,
      });
    }
    console.log(`test ${T}: trained on ${train.length} pairs, ${test.length} projected`);
  }

  // ── The report ──────────────────────────────────────────────
  const labelled = [...kindOf.values()];
  const drafted = picks.filter((d) => d.pos === "TE" && d.season > HISTORY_FROM && d.season <= lastTest);
  const kindCount = (k: "block" | "rec" | null, maxPick = 999) => drafted.filter((d) => d.pick <= maxPick && (d.gsis_id ? kindOf.get(d.gsis_id)?.kind ?? null : null) === k).length;
  const out: string[] = [
    `The kind of tight end a team drafts, next season ${firstTest}–${lastTest} (each season projected from the one before by a fit on earlier pairs; fit-next-season.ts's shipped model with rookies in; DEFAULT_SCORING)`,
    `${pairs.length} pairs. Tight ends drafted ${HISTORY_FROM + 1}–${lastTest}: ${drafted.length}. Blocking = run-block snaps ÷ (run-block snaps + routes) of ${LINE} or more over his first two seasons (${MIN_USED}+ of the two): ${kindCount("block")} blocking, ${kindCount("rec")} receiving, ${kindCount(null)} unknown; in rounds 1–3 (picks 1–100): ${kindCount("block", 100)} blocking, ${kindCount("rec", 100)} receiving, ${kindCount(null, 100)} unknown.`,
    `(${labelled.length} drafted tight ends read in all.)`,
  ];
  const real = (g: Graded) => (g.real ? g.real.ppg * g.real.games : 0);
  const errs = (list: readonly Graded[], arm: Arm, what: "ppg" | "games" | "total") => list.map((g) => {
    const v = g.pred[arm]!;
    return what === "ppg" ? v.ppg - g.real!.ppg : what === "games" ? v.games - (g.real?.games ?? 0) : v.ppg * v.games - real(g);
  });
  const cell = (list: readonly Graded[], arm: Arm, what: "ppg" | "games" | "total") => {
    const d = what === "total" ? 1 : 2;
    const a = errs(list, arm, what), b = errs(list, "base", what);
    const m = mae(a);
    if (arm === "base") return `${m.toFixed(d)}`;
    const gain = a.map((e, i) => Math.abs(b[i]) - Math.abs(e));
    const g = mean(gain), se = Math.sqrt(mean(gain.map((x) => (x - g) ** 2)) / Math.max(1, gain.length - 1));
    return `${m.toFixed(d)} (${sign(g, d)} ± ${(2 * se).toFixed(d)}${Math.abs(g) > 2 * se ? (g > 0 ? " better" : " worse") : ""})`;
  };
  const table = (list: readonly Graded[], P: ModelPosition, name: string) => {
    const played = list.filter((g) => g.real && g.real.games >= 6);
    out.push(`  ${name} (n ${list.length}; ${played.length} with 6+ games)`);
    if (list.length === 0) return;
    for (const arm of ARMS_AT[P]) {
      const e = errs(played, arm, "ppg"), lean = mean(e);
      const se = Math.sqrt(mean(e.map((x) => (x - lean) ** 2)) / Math.max(1, e.length - 1));
      out.push(`    ${arm.padEnd(14)} points a game ${cell(played, arm, "ppg").padEnd(30)} games ${cell(list, arm, "games").padEnd(30)} season total ${cell(list, arm, "total").padEnd(28)} lean ${sign(lean)} ± ${(2 * se).toFixed(2)}`);
    }
  };
  out.push("", "Miss (mean absolute error) per arm; in brackets the gain over the base, paired by player, ± twice its standard error (\"better\" / \"worse\" only past that). Lean = projected − real points a game (minus = the line ran low), ± twice its standard error.");
  const ROUND_4 = draftCapital(140);
  for (const P of ["TE", "WR", "RB"] as const) {
    const list = graded.filter((g) => g.p.pos === P);
    out.push("", `${P}:`);
    table(list.filter((g) => g.inPool), P, `the top ${POOL[P]} of season S`);
    table(list, P, "every pair (4+ games in season S)");
    table(list.filter((g) => g.p.te.block >= ROUND_4), P, "his team drafted a blocking tight end in rounds 1–4 that spring");
    table(list.filter((g) => g.p.te.rec >= ROUND_4), P, "his team drafted a receiving tight end in rounds 1–4 that spring");
    table(list.filter((g) => g.inPool && g.p.te.all >= ROUND_4), P, `the top ${POOL[P]}, his team drafted any tight end in rounds 1–4`);
  }

  // What the terms are worth, fit on every pair.
  out.push("", "What the terms are worth (fit on every pair; for a player at the position's average of the stat, a pick-50 tight end arriving, capital 0.30):");
  const eff = (f: LinearModel, names: readonly string[], x: readonly number[]) => names.reduce((s, n, k) => { const j = f.features.indexOf(n); return s + (j >= 0 && f.sds[j] > 1e-9 ? (f.beta[j] * x[k]) / f.sds[j] : 0); }, 0);
  const C = draftCapital(50);
  {
    const split = fitPos(pairs, "split", "TE"), base = fitPos(pairs, "base", "TE");
    for (const stat of ["rec_tgt", "rec_yd"]) {
      const m = split.mean[stat];
      const any = eff(split.stats[stat], ["rk", "rk_cur"], [C * m, C * m]), blk = eff(split.stats[stat], ["x_te", "x_te_cur"], [C * m, C * m]);
      out.push(`  TE ${stat} ${m.toFixed(1)} a game: a receiving one ${sign(any, 2)}, a blocking one ${sign(any + blk, 2)} (the blocking term alone ${sign(blk, 2)}); the shipped fit, any kind ${sign(eff(base.stats[stat], ["rk", "rk_cur"], [C * base.mean[stat], C * base.mean[stat]]), 2)}`);
    }
    out.push(`  TE games: a receiving one ${sign(eff(split.games, ["rk"], [C]), 2)}, a blocking one ${sign(eff(split.games, ["rk"], [C]) + eff(split.games, ["x_te"], [C]), 2)}`);
    for (const [P, arm, stats] of [["WR", "TE in", ["rec_tgt", "rec_yd"]], ["WR", "receiving TE", ["rec_tgt", "rec_yd"]], ["RB", "TE in", ["rush_att", "rush_yd", "rush_td"]], ["RB", "blocking TE", ["rush_att", "rush_yd", "rush_td"]]] as const) {
      const f = fitPos(pairs, arm, P);
      out.push(`  ${P}, ${arm}: ${stats.map((stat) => `${stat} ${f.mean[stat].toFixed(2)} a game ${sign(eff(f.stats[stat], ["x_te", "x_te_cur"], [C * f.mean[stat], C * f.mean[stat]]), 3)}`).join(" · ")} · games ${sign(eff(f.games, ["x_te"], [C]), 2)}`);
    }
  }

  // ── No model: the lead tight end and the lead back, season to season ──
  out.push("", "No model: a team's lead player from season S to S+1 (stayed on the team, 8+ games in S and 6+ in S+1), by the tight end it drafted in rounds 1–4 that spring. Mean change, ± twice its standard error:");
  const change = (list: readonly Pair[], f: (l: SeasonLine) => number) => {
    const d = list.map((p) => f(p.next!) - f(p.cur.line));
    const m = mean(d), se = Math.sqrt(mean(d.map((x) => (x - m) ** 2)) / Math.max(1, d.length - 1));
    return d.length ? `${sign(m, 2)} ± ${(2 * se).toFixed(2)}` : "-";
  };
  const lead = (P: ModelPosition, share: (p: Pair) => number) => pairs.filter((p) => {
    if (p.pos !== P || p.moved || p.cur.line.games < 8 || !p.next || p.next.games < 6) return false;
    return !pairs.some((q) => q.S === p.S && q.pos === P && q.cur.team === p.cur.team && share(q) > share(p));
  });
  const groups: [string, (p: Pair) => boolean][] = [
    ["a receiving tight end", (p) => p.te.rec >= ROUND_4 && p.te.block < ROUND_4],
    ["a blocking tight end", (p) => p.te.block >= ROUND_4 && p.te.rec < ROUND_4],
    ["none in rounds 1–4", (p) => p.te.all < ROUND_4],
  ];
  const leadTe = lead("TE", (p) => p.cur.tgtShare), leadRb = lead("RB", (p) => p.cur.carryShare);
  const ypc = (l: SeasonLine) => ((l.perGame.rush_att ?? 0) > 0 ? (l.perGame.rush_yd ?? 0) / l.perGame.rush_att : 0);
  for (const [name, sel] of groups) {
    const te = leadTe.filter(sel), rb = leadRb.filter(sel);
    out.push(`  ${name.padEnd(22)} lead TE (n ${String(te.length).padStart(3)}): targets a game ${change(te, (l) => l.perGame.rec_tgt ?? 0)}, points a game ${change(te, (l) => pts(l.perGame, "TE"))} · lead RB (n ${String(rb.length).padStart(3)}): yards a carry ${change(rb, ypc)}, rush yards a game ${change(rb, (l) => l.perGame.rush_yd ?? 0)}, points a game ${change(rb, (l) => pts(l.perGame, "RB"))}`);
  }
  out.push("", "Blocking tight ends drafted in rounds 1–4 (the teams the blocking arms read):");
  out.push("  " + drafted.filter((d) => d.pick <= 140 && d.gsis_id && kindOf.get(d.gsis_id)?.kind === "block").map((d) => `${d.season} ${d.team} ${d.name} #${d.pick} (${kindOf.get(d.gsis_id!)!.blk!.toFixed(2)})`).join("; "));

  const text = out.join("\n");
  console.log("\n" + text);
  fs.mkdirSync(BACKTEST_DIR, { recursive: true });
  fs.writeFileSync(path.join(BACKTEST_DIR, `te-kind-${firstTest}-${lastTest}${LINE === 0.5 ? "" : `-line${LINE}`}.md`), "```\n" + text + "\n```\n");
  console.log(`\n${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
