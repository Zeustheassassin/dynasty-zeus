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
// aren't in it (stage 16); D3 (2026-12-13) adds them as their own term:
// the draft capital his next team spent at his position that spring (every
// position), and for QBs and RBs a second fit with his place on his next
// team's Week-1 chart (scripts/model/depth-chart-measure.ts measured both;
// the live model reads the user's chart in its place, at CHART_TRUST).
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
  AGE_MID, CHART_FEATURES, CHART_GAMES_FEATURES, chartFlags, chartStatFeatures, draftCapital, GAMES_FEATURES, gamesFeatures, LOST_MIN_GAMES, NEXT_COMPONENTS, NEXT_FEATURES, NEXT_MIN_GAMES, nextSeasonFeatures, projectNextSeason, seasonLine, SEASON_GAMES,
  type ChartPlace, type LostSeason, type NextSeasonInput, type NextSeasonModel, type RookiePrior, type SeasonLine,
} from "../../lib/projections/nextSeason";
import { rosterMoves, seasonShares, vacatedWork, type Align } from "../../lib/projections/offseason";
import { pffRoleIndex } from "../../lib/projections/pffRoles";
import { chartTiers, MODEL_POSITIONS, modelPosition, playedGame, type ModelPosition } from "../../lib/projections/playerLayer";
import { BACKTEST_DIR, HISTORY_FROM, loadDepthCharts, loadPffRoleRows, loadPlayerGames, loadPlayerIds, loadRosterStatus, pffIdIndex } from "./history";
import { loadDraftPicks } from "./rookieData";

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
/** An early pick's own rookie games count for games ÷ this of his line, the rest his draft slot's (--rookie-full; 0 =
 *  no blend). Picked on the cut-short test below (--rookie-fulls lists the values it compares). */
const ROOKIE_FULL = Number(args.find((a) => a.startsWith("--rookie-full="))?.slice("--rookie-full=".length) ?? 10);
const ROOKIE_KS = (args.find((a) => a.startsWith("--rookie-fulls="))?.slice("--rookie-fulls=".length) ?? "0,6,8,10,12,14,17").split(",").map(Number).filter((k) => k >= 0);
/** The blend stops after this pick (round 2: lateness() and the rookie model's EARLY_PICK use the same line). */
const ROOKIE_MAX_PICK = 64;
/** A pick above this one reads as this one in the draft slot's line (--rookie-top; 1 = no cap): the line is fitted on
 *  almost nobody above it and runs away there (RookiePrior.topPick). */
const ROOKIE_TOP_PICK = Number(args.find((a) => a.startsWith("--rookie-top="))?.slice("--rookie-top=".length) ?? 8);
/** The positions the draft slot's line is kept for (--rookie-pos): where the cut-short test below shows it lowers the
 *  miss. Measured 2026-12-05 on 2022-2025, rounds 1-2, every cut, no blend → G 10: RB 4.52 → 3.29 (n 18), WR 2.89 →
 *  2.79 (n 105); QB 3.34 → 3.36 (n 36: nothing gained) and TE 3.04 → 3.59 (n 33: worse), so neither has it. The test
 *  itself always reads all four. */
const ROOKIE_POSITIONS = (args.find((a) => a.startsWith("--rookie-pos="))?.slice("--rookie-pos=".length) ?? "RB,WR").split(",").filter(Boolean);
/** The lost seasons are read from this season on (the pairs start at HISTORY_FROM; a lost season needs only a
 *  player's lines and his roster status). */
const LOST_FROM = 2015;
/** The lost-season markdown is fitted for these positions together: one alone has too few who came back (5
 *  quarterbacks since 2016). Running backs and receivers came back at about 0.78 of the line their season before
 *  pointed to in every fold, quarterbacks and tight ends at about 1. */
const LOST_GROUPS: readonly (readonly ModelPosition[])[] = [["RB", "WR"], ["QB", "TE"]];
/** A group with fewer lost seasons that came back than this reads every position's rate (the by-position read). */
const LOST_MIN_N = 10;
/** The cut-short test: a full rookie year read as if only its first games had been played. */
const CUTS = [4, 6, 8] as const;
/** How much of the chart fit's line a place on the user's chart gets, per position (D3). Measured 2026-12-13
 *  (depth-chart-measure.ts, "D3: his chart at a weight"), top 200 season total: at QB, w 0.5 gains 7.6 points on a
 *  right chart, 5.1 on one wrong about 1 player in 5 and −1.4 (inside chance) on one wrong about half; w 1 gains more
 *  only on a chart that is right (−8.1 on the half-wrong one). At RB the gain is gone at 1 in 5 wrong (+0.2 ± 1.0 at
 *  w 0.5), so the RB order isn't read (0). WR and TE have no chart fit (D1: no gain). D6 moves these with his record. */
const CHART_TRUST: Record<ModelPosition, number> = { QB: 0.5, RB: 0, WR: 0, TE: 0 };
/** The positions with a chart fit. */
const CHART_POSITIONS: readonly ModelPosition[] = ["QB", "RB"];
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
  align: Align;
}

interface Pair {
  S: number; gsis: string; pos: ModelPosition; cur: PlayerSeason; next: SeasonLine | null;
  input: Record<Vacancy, NextSeasonInput>;
  /** His place on his S+1 team's Week-1 chart (null = not listed: the position's average flags). */
  week1: ChartPlace | null;
}

async function main() {
  const t0 = Date.now();
  const seasons: number[] = [];
  for (let s = HISTORY_FROM; s <= lastTest; s++) seasons.push(s);
  const byPff = pffIdIndex(seasons);
  const pff = pffRoleIndex(seasons.flatMap((s) => loadPffRoleRows(s, byPff)));

  // Every player-season.
  const all = new Map<string, PlayerSeason>(); // `${season}|${gsis}`
  // The seasons before HISTORY_FROM, read only for the lost seasons below (no pair is made from them).
  const older = new Map<string, PlayerSeason>();
  const birth = new Map<string, string>(), rookieYear = new Map<string, number>();
  // His overall draft pick, and his roster status in the last regular-season week he has one (RES = a reserve list).
  const pickOf = new Map<string, number>();
  // Each player's listed position and name (a rookie who never played has no game row to read them from).
  const listed = new Map<string, { pos: ModelPosition | null; name: string | null }>();
  const lastStatus = new Map<string, { week: number; status: string }>(); // `${season}|${gsis}`
  const teamNext = new Map<string, string | null>(); // `${season}|${gsis}` → his team going into `season`
  // A rookie's games in the order he played them (the cut-short test reads the first few).
  const rookieGames = new Map<string, PlayerGameRow[]>(); // `${season}|${gsis}`
  // Each season's Week-1 charts (team → gsis → place) and its draft picks (D3).
  const week1Chart = new Map<number, Map<string, ReturnType<typeof chartTiers>>>();
  const picks = loadDraftPicks();
  const lineSeasons: number[] = [];
  for (let s = Math.min(LOST_FROM, HISTORY_FROM); s <= lastTest; s++) lineSeasons.push(s);
  for (const S of lineSeasons) {
    const rows = loadPlayerGames(S);
    for (const i of loadPlayerIds(S)) {
      if (i.birth_date) birth.set(i.gsis_id, i.birth_date);
      if (i.rookie_year != null) rookieYear.set(i.gsis_id, i.rookie_year);
      if (i.draft_number != null) pickOf.set(i.gsis_id, i.draft_number);
      const pos = modelPosition(i.position ?? "");
      if (pos || !listed.has(i.gsis_id)) listed.set(i.gsis_id, { pos, name: i.name ?? null });
    }
    // Teams, shares and alignment: the same function the cron runs live (lib/projections/offseason.ts).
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
      if (S < HISTORY_FROM) { older.set(`${S}|${gsis}`, { ...share, season: S, line }); continue; }
      all.set(`${S}|${gsis}`, { ...share, season: S, line });
      if (rookieYear.get(gsis) === S) rookieGames.set(`${S}|${gsis}`, list.filter(playedGame));
    }
    if (S >= HISTORY_FROM) week1Chart.set(S, new Map(loadDepthCharts(S).filter((c) => c.week === 1).map((c) => [c.team, chartTiers(c.chart)])));
  }
  const placeOn = (season: number, team: string, gsis: string, pos: ModelPosition): ChartPlace | null => {
    const at = week1Chart.get(season)?.get(team)?.get(gsis);
    return !at || at.pos !== pos || at.tier === 0 ? null : (at.tier as ChartPlace);
  };
  const rookiesInOf = (season: number, team: string, pos: ModelPosition) =>
    picks.filter((d) => d.season === season && d.team === team && d.pos === pos).reduce((s, d) => s + draftCapital(d.pick), 0);

  // Pairs S → S+1, with each team's departures and arrivals.
  const pairs: Pair[] = [];
  for (const S of seasons) {
    if (S + 1 > lastTest) continue;
    const cur = [...all.values()].filter((p) => p.season === S);
    const nextTeamOf = (p: PlayerSeason) => teamNext.get(`${S + 1}|${p.gsis}`) ?? null;
    const moves = rosterMoves(cur, (p) => teamNext.get(`${S + 1}|${p.gsis}`) ?? null);
    for (const p of cur) {
      if (p.line.games < NEXT_MIN_GAMES) continue;
      const to = nextTeamOf(p);
      const team = to ?? p.team;
      const overlap = vacatedWork(p, team, moves, "overlap"), plain = vacatedWork(p, team, moves, "plain");
      const b = birth.get(p.gsis);
      const base: Omit<NextSeasonInput, "vacTgt" | "vacCarry"> = {
        pos: p.pos, age: b ? (Date.parse(`${S + 1}-09-01`) - Date.parse(b)) / (365.25 * 86400_000) : null, secondYear: rookieYear.get(p.gsis) === S,
        cur: p.line, prev: all.get(`${S - 1}|${p.gsis}`)?.line ?? null, moved: !!to && to !== p.team,
        // Read for a player coming off his rookie season only (nextSeasonFeatures / gamesFeatures).
        pick: rookieYear.get(p.gsis) === S ? pickOf.get(p.gsis) ?? null : null,
        // Finished the season on a reserve list: the live run's "on injured reserve".
        reserve: lastStatus.get(`${S}|${p.gsis}`)?.status === "RES",
        // D3: the draft capital his S+1 team spent at his position that spring.
        rookiesIn: rookiesInOf(S + 1, team, p.pos),
      };
      pairs.push({
        S, gsis: p.gsis, pos: p.pos, cur: p, next: all.get(`${S + 1}|${p.gsis}`)?.line ?? null, week1: placeOn(S + 1, team, p.gsis, p.pos),
        input: {
          overlap: { ...base, ...overlap },
          plain: { ...base, ...plain },
          none: { ...base, vacTgt: 0, vacCarry: 0 },
        },
      });
    }
  }
  // Early picks with under NEXT_MIN_GAMES rookie games (none at all included): no pair, and until 2026-12-05 no line.
  // Each gets one from his draft slot's line and whatever he did play.
  interface Thin { S: number; gsis: string; pos: ModelPosition; name: string; input: NextSeasonInput; next: SeasonLine | null }
  const thin: Thin[] = [];
  for (const [gsis, S] of rookieYear) {
    const pick = pickOf.get(gsis), pos = listed.get(gsis)?.pos;
    if (S < seasons[0] || S + 1 > lastTest || pick == null || pick > ROOKIE_MAX_PICK || !pos) continue;
    const line = all.get(`${S}|${gsis}`)?.line ?? null;
    if (line && line.games >= NEXT_MIN_GAMES) continue;
    const b = birth.get(gsis);
    thin.push({
      S, gsis, pos, name: listed.get(gsis)?.name ?? gsis, next: all.get(`${S + 1}|${gsis}`)?.line ?? null,
      input: {
        pos, age: b ? (Date.parse(`${S + 1}-09-01`) - Date.parse(b)) / (365.25 * 86400_000) : null, secondYear: true,
        cur: line ?? { games: 0, perGame: {}, late: {} }, prev: null, moved: false, vacTgt: 0, vacCarry: 0, pick,
        reserve: lastStatus.get(`${S}|${gsis}`)?.status === "RES",
      },
    });
  }
  // Veterans who lost season S (startup draft plan M1, 2026-12-10): LOST_MIN_GAMES+ games in S−1, under
  // NEXT_MIN_GAMES in S, and on a reserve list in the last week of S that lists him. No pair is made from them
  // (season S has no line to read), so until M1 they had no next-season line. Read from 2015 on: the class is small.
  interface Lost {
    S: number; gsis: string; pos: ModelPosition; name: string; curGames: number; back: PlayerSeason; before: SeasonLine | null; next: SeasonLine | null;
    age: number | null; moved: boolean; rookieBack: boolean; pick: number | null;
  }
  const lost: Lost[] = [];
  const seasonOf = (S: number, gsis: string) => all.get(`${S}|${gsis}`) ?? older.get(`${S}|${gsis}`) ?? null;
  for (const b of [...older.values(), ...all.values()]) {
    const S = b.season + 1;
    if (S + 1 > lastTest || b.line.games < LOST_MIN_GAMES) continue;
    const cur = seasonOf(S, b.gsis)?.line ?? null;
    if (cur && cur.games >= NEXT_MIN_GAMES) continue;
    const status = lastStatus.get(`${S}|${b.gsis}`)?.status;
    if (status !== "RES" && status !== "PUP") continue;
    const bd = birth.get(b.gsis), to = teamNext.get(`${S + 1}|${b.gsis}`) ?? null;
    lost.push({
      S, gsis: b.gsis, pos: b.pos, name: listed.get(b.gsis)?.name ?? b.gsis, curGames: cur?.games ?? 0, back: b, before: seasonOf(S - 2, b.gsis)?.line ?? null,
      next: seasonOf(S + 1, b.gsis)?.line ?? null, age: bd ? (Date.parse(`${S + 1}-09-01`) - Date.parse(bd)) / (365.25 * 86400_000) : null,
      moved: !!to && to !== b.team, rookieBack: rookieYear.get(b.gsis) === b.season, pick: pickOf.get(b.gsis) ?? null,
    });
  }
  console.log(`${all.size} player-seasons, ${pairs.length} pairs ${seasons[0]}→${seasons[0] + 1} … ${lastTest - 1}→${lastTest}, ${lost.length} lost seasons · ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  /** `everyPosition`: keep the draft slot's line for all four positions (the cut-short test reads each). */
  function fit(train: readonly Pair[], vacancy: Vacancy, everyPosition = false): NextSeasonModel {
    const pos = {} as NextSeasonModel["pos"];
    const rkMean = {} as Record<ModelPosition, number>;
    const avg = { QB: { top: 0, deep: 0 }, RB: { top: 0, deep: 0 }, WR: { top: 0, deep: 0 }, TE: { top: 0, deep: 0 } } as Record<ModelPosition, { top: number; deep: number }>;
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
      // A high pick who missed games can only get games back for it. Where a position's few such players fit the other
      // way (tight ends: a handful of early picks with a short rookie year), the term is left out for that position.
      const gamesFit = (drop: readonly string[]) => fitRidge([...GAMES_FEATURES],
        list.map((p) => gamesFeatures(p.input[vacancy]).map((v, j) => (drop.includes(GAMES_FEATURES[j]) ? 0 : v))), list.map((p) => p.next?.games ?? 0), LAMBDA, list.map(recency));
      let games = gamesFit([]);
      if (games.beta[games.features.indexOf("sy_capital_missed")] < 0) games = gamesFit(["sy_capital_missed"]);
      // What second-year players went on to do by where they were drafted: each stat a game in year two as a line
      // on draft capital (weighted least squares over the second-year pairs, by games played and recency).
      const second = played.filter((p) => p.input[vacancy].secondYear);
      const prior: RookiePrior = { full: ROOKIE_FULL, maxPick: ROOKIE_MAX_PICK, topPick: ROOKIE_TOP_PICK, stats: {} };
      for (const stat of NEXT_COMPONENTS[P]) {
        let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
        for (const p of second) {
          const w = recency(p) * p.next!.games, x = draftCapital(p.input[vacancy].pick), y = p.next!.perGame[stat] ?? 0;
          sw += w; sx += w * x; sy += w * y; sxx += w * x * x; sxy += w * x * y;
        }
        const den = sw * sxx - sx * sx;
        const b = den > 1e-9 ? (sw * sxy - sx * sy) / den : 0;
        prior.stats[stat] = { a: sw > 0 ? (sy - b * sx) / sw : meanOf[stat], b };
      }
      pos[P] = { mean: meanOf, stats, games, curve: [], ...(second.length >= 20 && (everyPosition || ROOKIE_POSITIONS.includes(P)) ? { rookie: prior } : {}) };
      // D3: the chart fit, the same terms + his place on the Week-1 chart (a player it doesn't list reads as the
      // position's average place, so "missing from the chart" never reads as "no games").
      if (CHART_POSITIONS.includes(P)) {
        const listed = list.filter((p) => p.week1 != null);
        avg[P] = { top: mean(listed.map((p) => (p.week1 === 1 ? 1 : 0))), deep: mean(listed.map((p) => (p.week1 === 3 ? 1 : 0))) };
        const fl = (p: Pair) => chartFlags(p.week1, avg[P]);
        const cStats: Record<string, ReturnType<typeof fitRidge>> = {};
        for (const stat of NEXT_COMPONENTS[P]) {
          cStats[stat] = fitRidge([...NEXT_FEATURES, ...CHART_FEATURES], played.map((p) => [...nextSeasonFeatures(p.input[vacancy], stat, meanOf[stat]), ...chartStatFeatures(p.input[vacancy], stat, meanOf[stat], fl(p))]),
            played.map((p) => p.next!.perGame[stat] ?? 0), LAMBDA, played.map((p) => recency(p) * p.next!.games));
        }
        const names = [...GAMES_FEATURES, ...CHART_GAMES_FEATURES];
        const cGamesFit = (drop: readonly string[]) => fitRidge(names,
          list.map((p) => [...gamesFeatures(p.input[vacancy]), fl(p).top, fl(p).deep].map((v, j) => (drop.includes(names[j]) ? 0 : v))), list.map((p) => p.next?.games ?? 0), LAMBDA, list.map(recency));
        let cGames = cGamesFit([]);
        if (cGames.beta[cGames.features.indexOf("sy_capital_missed")] < 0) cGames = cGamesFit(["sy_capital_missed"]);
        pos[P].chart = { stats: cStats, games: cGames };
      }
      rkMean[P] = mean(list.map((p) => p.input[vacancy].rookiesIn ?? 0));
    }
    const model: NextSeasonModel = {
      builtAt: new Date().toISOString(), trainedOn: [...new Set(train.map((p) => p.S + 1))].sort(),
      rookiesIn: { mean: rkMean }, chart: { trust: { ...CHART_TRUST }, avg }, pos,
    };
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
  interface Graded { T: number; pos: ModelPosition; charted: { ppg: number; games: number }; model: Record<Vacancy, { ppg: number; games: number }>; last: { ppg: number; games: number }; two: number; real: { ppg: number; games: number } | null }
  const graded: Graded[] = [];
  // Outside the pool (it needs 8+ games): the short seasons, graded since 2026-12-03, when the user found the model
  // marking down every player who had been hurt. Season total, model − real.
  interface Short { T: number; group: string; model: number; real: number }
  const shorts: Short[] = [];
  // The cut-short test (2026-12-05): every second-year player with 9+ rookie games and 6+ the next season, projected
  // from his first 4, 6 and 8 rookie games alone and from the whole year, at each blend weight. Points a game.
  interface Cut { T: number; pos: ModelPosition; early: boolean; cut: number | "full"; real: number; pred: number[] }
  const cuts: Cut[] = [];
  // The real short rookie years (4-8 games) and the same blend weights: season totals.
  const realShort: Array<{ early: boolean; real: number; pred: number[] }> = [];
  const thinRows: Array<{ T: number; name: string; pos: ModelPosition; pick: number; games: number; reserve: boolean; ppg: number; g: number; realPpg: number; realG: number }> = [];
  // The lost seasons: the line as the app makes it (projectNextSeason with `lost`), under each way of marking it down.
  interface LostRow { T: number; l: Lost; real: { ppg: number; games: number } | null; ppg: Record<string, number>; games: Record<string, number>; notes: string }
  const lostRows: LostRow[] = [];
  /** `before`: also hand it the season before the one read (the daily run holds two seasons, so the app can't). */
  const lostInput = (l: Lost, before = false): NextSeasonInput => ({
    pos: l.pos, age: l.age, secondYear: l.rookieBack, cur: l.back.line, prev: before ? l.before : null, moved: l.moved, vacTgt: 0, vacCarry: 0,
    pick: l.rookieBack ? l.pick : null, reserve: true, lost: { games: l.curGames, perGame: {} },
  });
  const unmarked = (m: NextSeasonModel): NextSeasonModel => ({ ...m, lost: undefined });
  /** The markdown: what the lost seasons in `train` that came back posted next to the unmarked line, per group. */
  const lostTerm = (m: NextSeasonModel, train: readonly Lost[], groups: readonly (readonly ModelPosition[])[]): LostSeason => {
    const plain = unmarked(m);
    const back = train.filter((l) => l.next && l.next.games >= NEXT_MIN_GAMES).map((l) => ({ l, pred: pts(projectNextSeason(plain, lostInput(l)).st, l.pos), real: pts(l.next!.perGame, l.pos) }));
    const ratio = (list: typeof back) => {
      let num = 0, den = 0;
      for (const b of list) { const w = b.l.next!.games; num += w * b.pred * b.real; den += w * b.pred * b.pred; }
      return den > 0 ? Math.min(1, num / den) : 1;
    };
    const every = ratio(back);
    const term: LostSeason = { minGames: LOST_MIN_GAMES, rate: { QB: every, RB: every, WR: every, TE: every }, n: { QB: back.length, RB: back.length, WR: back.length, TE: back.length } };
    for (const group of groups) {
      const list = back.filter((b) => group.includes(b.l.pos));
      if (list.length < LOST_MIN_N) continue;
      for (const P of group) { term.rate[P] = ratio(list); term.n[P] = list.length; }
    }
    return term;
  };
  const LOST_READS = ["no markdown", "one markdown", "by position", "shipped"] as const;
  /** Every lost season in `testList`, each markdown fitted on `trainList` only. */
  const gradeLost = (m: NextSeasonModel, trainList: readonly Lost[], testList: readonly Lost[], T: number, into: LostRow[]) => {
    const terms: Record<(typeof LOST_READS)[number], LostSeason | undefined> = {
      "no markdown": undefined, "one markdown": lostTerm(m, trainList, []), "by position": lostTerm(m, trainList, MODEL_POSITIONS.map((P) => [P])), shipped: lostTerm(m, trainList, LOST_GROUPS),
    };
    const rates = (term: LostSeason | undefined) => (term ? MODEL_POSITIONS.map((P) => `${P} ${term.rate[P].toFixed(2)}`).join(" ") : "");
    for (const l of testList) {
      const shipped = projectNextSeason({ ...m, lost: terms.shipped }, lostInput(l));
      const ppg: Record<string, number> = { "the season before": pts(l.back.line.perGame, l.pos) };
      for (const read of LOST_READS) ppg[read] = pts(projectNextSeason({ ...m, lost: terms[read] }, lostInput(l)).st, l.pos);
      ppg["shipped + the season before that"] = pts(projectNextSeason({ ...m, lost: terms.shipped }, lostInput(l, true)).st, l.pos);
      into.push({
        T, l, real: l.next ? { ppg: pts(l.next.perGame, l.pos), games: l.next.games } : null, ppg,
        // The games fit as it stands (the games he did play, the season before's line, every missed game an injury),
        // next to the same fit reading the season before as if it were the one just played.
        games: { shipped: shipped.games, "as the season before": projectNextSeason(unmarked(m), { ...lostInput(l), lost: undefined, reserve: false }).games },
        notes: `one markdown ${terms["one markdown"]!.rate.RB.toFixed(2)} · by position ${rates(terms["by position"])} · shipped ${rates(terms.shipped)} (${LOST_GROUPS.map((g) => `${g.join("/")} from ${terms.shipped!.n[g[0]]}`).join(", ")})`,
      });
    }
  };
  const withK = (m: NextSeasonModel, k: number): NextSeasonModel => ({
    ...m, pos: Object.fromEntries(MODEL_POSITIONS.map((P) => [P, { ...m.pos[P], ...(m.pos[P].rookie ? { rookie: { ...m.pos[P].rookie!, full: k } } : {}) }])) as NextSeasonModel["pos"],
  });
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
        const c = projectNextSeason(models.overlap, { ...p.input.overlap, ...(p.week1 != null ? { chart: { place: p.week1, label: "Week 1", team: "" } } : {}) });
        graded.push({
          T, pos: P, charted: { ppg: pts(c.st, P), games: c.games },
          model: Object.fromEntries(VACANCIES.map((v) => { const l = projectNextSeason(models[v], p.input[v]); return [v, { ppg: pts(l.st, P), games: l.games }]; })) as Graded["model"],
          last: { ppg: last, games: p.cur.line.games }, two: prev ? (2 * last + pts(prev.perGame, P)) / 3 : last,
          real: p.next ? { ppg: pts(p.next.perGame, P), games: p.next.games } : null,
        });
      }
    }
    for (const p of test) {
      const x = p.input.overlap, ppgNow = pts(p.cur.line.perGame, p.pos);
      const groups: string[] = [];
      if (x.reserve && ppgNow >= 8) groups.push("finished on a reserve list, 8+ points a game");
      if (p.cur.line.games <= 8 && ppgNow >= 8) groups.push("4–8 games at 8+ points a game");
      if (x.secondYear && x.pick != null && x.pick <= 64) groups.push(p.cur.line.games <= 8 ? "rounds 1–2 after a 4–8 game rookie year" : "rounds 1–2 after a longer rookie year");
      if (x.secondYear && (x.pick == null || x.pick > 64)) groups.push("round 3 on or undrafted after a rookie year");
      if (groups.length === 0) continue;
      const l = projectNextSeason(models.overlap, x);
      const real = p.next ? pts(p.next.perGame, p.pos) * p.next.games : 0;
      for (const group of groups) shorts.push({ T, group, model: pts(l.st, p.pos) * l.games, real });
    }
    // Every round is read with the blend here, so the test can say where it should stop.
    const everyRound = (m: NextSeasonModel): NextSeasonModel => ({ ...m, pos: Object.fromEntries(MODEL_POSITIONS.map((P) => [P, { ...m.pos[P], ...(m.pos[P].rookie ? { rookie: { ...m.pos[P].rookie!, maxPick: 999 } } : {}) }])) as NextSeasonModel["pos"] });
    const tested = fit(train, "overlap", true);
    const byK = ROOKIE_KS.map((k) => everyRound(withK(tested, k)));
    // The real short rookie years are read as shipped: the positions and rounds the blend is kept for.
    const shippedK = ROOKIE_KS.map((k) => withK(models.overlap, k));
    for (const p of test) {
      const x = p.input.overlap;
      if (!x.secondYear) continue;
      const early = x.pick != null && x.pick <= 64;
      const ppgOf = (input: NextSeasonInput) => byK.map((m) => pts(projectNextSeason(m, input).st, p.pos));
      if (p.cur.line.games <= 8) {
        realShort.push({ early, real: p.next ? pts(p.next.perGame, p.pos) * p.next.games : 0, pred: shippedK.map((m) => { const l = projectNextSeason(m, x); return pts(l.st, p.pos) * l.games; }) });
      }
      if (!p.next || p.next.games < 6) continue;
      const real = pts(p.next.perGame, p.pos);
      cuts.push({ T, pos: p.pos, early, cut: "full", real, pred: ppgOf(x) });
      const rows = rookieGames.get(`${p.S}|${p.gsis}`) ?? [];
      if (rows.length < 9) continue;
      for (const n of CUTS) {
        const line = seasonLine(rows.slice(0, n));
        if (line) cuts.push({ T, pos: p.pos, early, cut: n, real, pred: ppgOf({ ...x, cur: line, reserve: false }) });
      }
    }
    gradeLost(models.overlap, lost.filter((l) => l.S + 1 < T), lost.filter((l) => l.S + 1 === T), T, lostRows);
    for (const t of thin) {
      // Only where the draft slot's line is kept: no other position gets a line from under four games.
      if (t.S + 1 !== T || !models.overlap.pos[t.pos].rookie) continue;
      const l = projectNextSeason(models.overlap, t.input);
      thinRows.push({ T, name: t.name, pos: t.pos, pick: t.input.pick ?? 0, games: t.input.cur.games, reserve: !!t.input.reserve, ppg: pts(l.st, t.pos), g: l.games, realPpg: t.next ? pts(t.next.perGame, t.pos) : 0, realG: t.next?.games ?? 0 });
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
    out.push(`       with the real Week-1 chart at the shipped weight (${MODEL_POSITIONS.map((P) => `${P} ${CHART_TRUST[P]}`).join(", ")}; D3: the live model reads the user's chart there): points per game ${ppg((g) => g.charted.ppg)} · games ${games((g) => g.charted.games)} · season total ${total((g) => g.charted.ppg * g.charted.games)}`);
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

  out.push("", "Short seasons, injuries and draft picks (every pair, not just the pool; season total, model − real):");
  for (const group of [...new Set(shorts.map((x) => x.group))].sort()) {
    const list = shorts.filter((x) => x.group === group);
    const lean = mean(list.map((x) => x.model - x.real));
    out.push(`  ${group.padEnd(48)} n ${String(list.length).padStart(4)} · miss ${mae(list.map((x) => x.model - x.real)).toFixed(1)} · lean ${lean >= 0 ? "+" : ""}${lean.toFixed(1)} (model ${mean(list.map((x) => x.model)).toFixed(0)}, real ${mean(list.map((x) => x.real)).toFixed(0)})`);
  }

  out.push("", `A rookie year cut short (second-year players with 9+ rookie games and 6+ the next season, projected from their first games only; points a game, miss and lean (model − real); an early pick's own games count for games ÷ G of his line, the rest his draft slot's; G 0 = no blend; shipped at G = ${ROOKIE_FULL}, rounds 1–2 only: the later rounds are shown as if it applied to them):`);
  const kHead = ROOKIE_KS.map((k) => `G ${k}`.padStart(13)).join("");
  for (const early of [true, false]) {
    out.push(`  ${early ? "rounds 1–2" : "round 3 on and undrafted"}${" ".repeat(early ? 22 : 8)}${kHead}`);
    for (const cut of [...CUTS, "full" as const]) {
      const list = cuts.filter((c) => c.early === early && c.cut === cut);
      if (list.length === 0) continue;
      const cell = (j: number) => { const lean = mean(list.map((c) => c.pred[j] - c.real)); return `${mae(list.map((c) => c.pred[j] - c.real)).toFixed(2)} (${lean >= 0 ? "+" : ""}${lean.toFixed(2)})`.padStart(13); };
      out.push(`    ${(cut === "full" ? "the whole year" : `first ${cut} games`).padEnd(16)} n ${String(list.length).padStart(3)}  ${ROOKIE_KS.map((_, j) => cell(j)).join("")}`);
    }
  }
  for (const P of MODEL_POSITIONS) {
    const list = cuts.filter((c) => c.pos === P && c.cut !== "full" && c.early);
    if (list.length === 0) continue;
    out.push(`  ${P}, rounds 1–2, every cut (n ${list.length}): ${ROOKIE_KS.map((k, j) => `G ${k} ${mae(list.map((c) => c.pred[j] - c.real)).toFixed(2)}`).join(" · ")}`);
  }
  out.push(`  The real short rookie years (4–8 games; season total, miss and lean; as shipped: ${ROOKIE_POSITIONS.join(" and ")}, rounds 1–2):`);
  for (const early of [true, false]) {
    const list = realShort.filter((r) => r.early === early);
    if (list.length === 0) continue;
    out.push(`    ${(early ? "rounds 1–2" : "round 3 on and undrafted").padEnd(26)} n ${String(list.length).padStart(3)} · real ${mean(list.map((r) => r.real)).toFixed(0)} · ${ROOKIE_KS.map((k, j) => { const lean = mean(list.map((r) => r.pred[j] - r.real)); return `G ${k} ${mae(list.map((r) => r.pred[j] - r.real)).toFixed(1)} (${lean >= 0 ? "+" : ""}${lean.toFixed(1)})`; }).join(" · ")}`);
  }

  out.push("", `Rounds 1–2 with under ${NEXT_MIN_GAMES} rookie games, none included (no line before 2026-12-05; now the draft slot's line with whatever he played, and the games fit read past the seasons it was fitted on):`);
  for (const r of thinRows) out.push(`    ${r.T} ${r.name.slice(0, 22).padEnd(22)} ${r.pos} pick ${String(r.pick).padStart(2)} · ${r.games} rookie game${r.games === 1 ? " " : "s"}${r.reserve ? " (reserve)" : "          "} · model ${r.ppg.toFixed(1)} a game × ${r.g.toFixed(1)} = ${(r.ppg * r.g).toFixed(0).padStart(3)} · real ${r.realPpg.toFixed(1)} × ${r.realG} = ${(r.realPpg * r.realG).toFixed(0).padStart(3)}`);
  if (thinRows.length > 0) {
    const d = thinRows.map((r) => r.ppg * r.g - r.realPpg * r.realG);
    out.push(`    n ${thinRows.length} · season total: model ${mean(thinRows.map((r) => r.ppg * r.g)).toFixed(0)}, real ${mean(thinRows.map((r) => r.realPpg * r.realG)).toFixed(0)}, miss ${mae(d).toFixed(1)}, lean ${mean(d) >= 0 ? "+" : ""}${mean(d).toFixed(1)} · games: model ${mean(thinRows.map((r) => r.g)).toFixed(1)}, real ${mean(thinRows.map((r) => r.realG)).toFixed(1)}`);
  }

  const shipped = fit(pairs, "overlap");
  shipped.lost = lostTerm(shipped, lost, LOST_GROUPS);
  // The same on every lost season since LOST_FROM: the lines from the fit on every pair (none of these players'
  // return seasons is in a pair: a lost season has no line to pair), each return season's markdown fitted on the others.
  const lostEvery: LostRow[] = [];
  for (const T of [...new Set(lost.map((l) => l.S + 1))].sort()) gradeLost(shipped, lost.filter((l) => l.S + 1 !== T), lost.filter((l) => l.S + 1 === T), T, lostEvery);

  const lostTable = (name: string, list: readonly LostRow[]) => {
    if (list.length === 0) return;
    const played = list.filter((r) => r.real && r.real.games >= NEXT_MIN_GAMES);
    const cell = (d: readonly number[]) => (d.length ? `${mae(d).toFixed(d.length && Math.abs(mean(d)) >= 10 ? 1 : 2)} (${mean(d) >= 0 ? "+" : ""}${mean(d).toFixed(Math.abs(mean(d)) >= 10 ? 1 : 2)})` : "–");
    const realTotal = (r: LostRow) => (r.real ? r.real.ppg * r.real.games : 0);
    out.push(`  ${name}: n ${list.length} (real ${mean(list.map((r) => r.real?.games ?? 0)).toFixed(1)} games, ${mean(list.map(realTotal)).toFixed(0)} points), ${played.length} back for ${NEXT_MIN_GAMES}+ games (real ${played.length ? mean(played.map((r) => r.real!.ppg)).toFixed(1) : "–"} a game)`);
    out.push(`      points a game  ${Object.keys(list[0].ppg).map((key) => `${key} ${cell(played.map((r) => r.ppg[key] - r.real!.ppg))}`).join(" · ")}`);
    out.push(`      games          ${Object.keys(list[0].games).map((key) => `${key} ${cell(list.map((r) => r.games[key] - (r.real?.games ?? 0)))}`).join(" · ")}`);
    out.push(`      season total   ${LOST_READS.map((read) => `${read} ${cell(list.map((r) => r.ppg[read] * r.games.shipped - realTotal(r)))}`).join(" · ")} · no markdown, games as the season before ${cell(list.map((r) => r.ppg["no markdown"] * r.games["as the season before"] - realTotal(r)))} · the season before's total ${cell(list.map((r) => r.ppg["the season before"] * r.l.back.line.games - realTotal(r)))} · no line ${cell(list.map((r) => -realTotal(r)))}`);
  };
  const lostTables = (rows: readonly LostRow[]) => {
    lostTable("all", rows);
    for (const floor of [6, 8, 12]) lostTable(`${floor}+ points a game the season before`, rows.filter((r) => r.ppg["the season before"] >= floor));
    const strong = rows.filter((r) => r.ppg["the season before"] >= 8);
    for (const [name, lo, hi] of [["27 and under at his return", 0, 28], ["28–30", 28, 31], ["31 and over", 31, 99]] as const) lostTable(`8+ points a game, ${name}`, strong.filter((r) => r.l.age != null && r.l.age >= lo && r.l.age < hi));
    for (const P of MODEL_POSITIONS) lostTable(`8+ points a game, ${P}`, strong.filter((r) => r.l.pos === P));
    lostTable("8+ points a game, no game in the lost season", strong.filter((r) => r.l.curGames === 0));
    lostTable("8+ points a game, 1–3 games in it", strong.filter((r) => r.l.curGames > 0));
    out.push("    The markdown each return season was read with:");
    for (const T of [...new Set(rows.map((r) => r.T))].sort()) out.push(`      ${T}: ${rows.find((r) => r.T === T)!.notes}`);
  };
  out.push("", `Veterans who lost a season (${LOST_MIN_GAMES}+ games the season before, under ${NEXT_MIN_GAMES} in it, on a reserve list at its end; no line before 2026-12-10). The line is the season before read by the fit as the season just played, at the age he comes back at, × a markdown; games are the games fit with the games he did play, the season before's line and every missed game an injury. Miss and lean (model − real); the markdown is "shipped" = ${LOST_GROUPS.map((g) => g.join(" and ")).join(" together, ")} together.`);
  out.push(`  Shipped (fit on every lost season ${Math.min(...lost.map((l) => l.S))}–${Math.max(...lost.map((l) => l.S))}, n ${lost.length}): ${MODEL_POSITIONS.map((P) => `${P} ×${shipped.lost!.rate[P].toFixed(3)} (from ${shipped.lost!.n[P]})`).join(" · ")}`);
  out.push("", `  Held out, rolling (returns ${firstTest}–${lastTest}: the lines from the fit on earlier pairs, the markdown from earlier lost seasons):`);
  lostTables(lostRows);
  out.push("    The 8+ points a game ones:");
  for (const r of lostRows.filter((x) => x.ppg["the season before"] >= 8)) {
    out.push(`      ${r.T} ${r.l.name.slice(0, 22).padEnd(22)} ${r.l.pos} age ${r.l.age?.toFixed(0) ?? " ?"} · ${r.l.curGames} g in the lost season · before ${r.ppg["the season before"].toFixed(1)} × ${r.l.back.line.games} · model ${r.ppg.shipped.toFixed(1)} × ${r.games.shipped.toFixed(1)} = ${(r.ppg.shipped * r.games.shipped).toFixed(0)} · real ${r.real ? `${r.real.ppg.toFixed(1)} × ${r.real.games} = ${(r.real.ppg * r.real.games).toFixed(0)}` : "never played"}`);
  }
  out.push("", `  Every lost season (returns ${Math.min(...lost.map((l) => l.S + 1))}–${lastTest}: the lines from the fit on every pair, each return season's markdown from the other seasons):`);
  lostTables(lostEvery);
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
