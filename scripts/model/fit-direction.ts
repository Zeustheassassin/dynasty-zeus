// ============================================================
// Offline: Direction's fitted numbers (stage 20 of the 2026-11-30 Trade
// Finder rework plan; lib/helpers/direction/).
// ============================================================
//   npx jiti scripts/model/fit-direction.ts [--force] [--no-ship] [--saves=dec01]
//
// --saves reads a kept pair of saves (.model-data/direction/outlook-ros.<name>.json
// and outlook-next.<name>.json) in place of the newest: the refit when
// Direction began counting the bench (2026-12-13) was run on the 12/01 saves the
// shipped numbers were fitted on, so the bench is the only thing that moved.
//
// Reads the model's newest rest-of-season and next-season saves (read-only
// psql, kept in .model-data/direction/), the leagues stage 19 downloaded
// (.model-data/finder/leagues, today's rosters), and the rookie model.
//   tau        how far a team's lineup strength lands from its projection:
//              each player's season drawn from modelValue.json's spread (and
//              ROS_SPREAD for the rest of this one), the strength read again
//              (the bench counted: horizons.ts teamStrength), the spread of
//              the result ÷ its average. Players drawn independently, so it
//              leans small.
//   strength   since 2026-12-13 a team's lineup with every player's chance to
//              play counted, the bench filling in (the user: "direction
//              should always count the bench"); until then its best lineup.
//   beta       title share ∝ e^(beta × (lineup strength ÷ league average − 1)).
//              Every real league's teams, at their model strengths, play
//              SEASONS seasons the way the Simulator plays one before any
//              game is in (each week a normal draw around the lineup's
//              points, WEEKLY_CV of it; 14 weeks against shuffled opponents;
//              six make the playoffs, two byes, single games), and beta is
//              the value whose shares match the titles won. `now`: at the
//              strengths as projected (the Simulator's own picture of a
//              season). `next`: one, two and three seasons out, each team's
//              strength first moved by that season's tau, so a later season's
//              share admits how little is settled (without it a team 6%
//              ahead on paper reads as twice as likely to win a title two
//              seasons from now).
//   slotCurve  what a rookie-draft pick adds: each NFL draft class 2021-2026,
//              every QB / RB / WR / TE pick's first three seasons from the
//              rookie model (pick alone: average room, average age), as
//              expected points a week above a replacement starter (12-team
//              Superflex, default scoring, the replacement level of today's
//              next-season lines), counted over the rookie model's own range
//              (bust / median / boom at 30 / 40 / 30%); the class ordered by
//              that, three seasons added up; the curve = the average over the
//              classes of who is k-th, made non-increasing.
// Writes lib/helpers/direction/models/direction.json and a report to
// .model-data/backtest/direction-fit-2026.md.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { DEFAULT_SCORING } from "../../lib/helpers/scoring";
import { modelHorizons, teamStrength, type HorizonLine, type Horizons } from "../../lib/helpers/direction/horizons";
import type { DirectionModel } from "../../lib/helpers/direction/teamDirection";
import { projectedTitleShares } from "../../lib/helpers/direction/teamDirection";
import { ROS_SPREAD, type ModelValueModel } from "../../lib/projections/modelValue";
import { nextRowsFromDb, rosRowFromDb, type NextSeasonRow, type OutlookDbRow, type RosRow } from "../../lib/projections/outlook";
import { MODEL_POSITIONS, type ModelPosition } from "../../lib/projections/playerLayer";
import { projectRookie, EARLY_PICK, type RookieModel } from "../../lib/projections/rookieModel";
import { modelLineupSlots } from "../../lib/projections/teamOutlook";
import { nextWinNowLines, replacementLevels } from "../../lib/projections/winNow";
import modelValueJson from "../../lib/projections/models/modelValue.json";
import rookiesJson from "../../lib/projections/models/rookies.json";
import { loadLeagues } from "./finderData";
import { BACKTEST_DIR, dbUrl, MODEL_DATA } from "./history";
import { loadDraftPicks } from "./rookieData";

const args = process.argv.slice(2);
const force = args.includes("--force");
const noShip = args.includes("--no-ship");
const savesName = args.find((a) => a.startsWith("--saves="))?.split("=")[1] ?? null;
const DIR = path.join(MODEL_DATA, "direction");
const MODEL_VALUE = modelValueJson as unknown as ModelValueModel;
const ROOKIES = rookiesJson as unknown as RookieModel;

const SEASONS = 4000;
/** The Simulator's weekly spread as a share of the lineup's points (simulation.ts: (0.16 × lineup + 0.08 × bench) ×
 *  0.82, plus the injury roll's swings; its model mode lands close to the same). */
const WEEKLY_CV = 0.17;
const REG_WEEKS = 14;
const DRAWS = 400;
const CURVE_PICKS = 60;
const CLASSES = [2021, 2022, 2023, 2024, 2025, 2026];
const STANDARD_SLOTS = ["QB", "RB", "RB", "WR", "WR", "WR", "TE", "FLEX", "FLEX", "SUPER_FLEX"];

// ── Small tools ──────────────────────────────────────────────

function rng(seed: number) {
  let a = seed >>> 0;
  const uniform = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(Math.max(uniform(), 1e-12))) * Math.cos(2 * Math.PI * uniform());
  return { uniform, normal };
}
const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : NaN);
const sd = (xs: readonly number[]) => { const m = mean(xs); return Math.sqrt(mean(xs.map((x) => (x - m) ** 2))); };
const quantile = (xs: readonly number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))]; };
const table = (headers: string[], rows: Array<Array<string | number>>): string[] => [
  `| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`),
];

// ── The model's saves ────────────────────────────────────────

function exportSave(kind: "ros" | "next"): { season: number; week: number; rows: OutlookDbRow[] } {
  if (savesName) return JSON.parse(fs.readFileSync(path.join(DIR, `outlook-${kind}.${savesName}.json`), "utf8"));
  const file = path.join(DIR, `outlook-${kind}.json`);
  if (fs.existsSync(file) && !force) return JSON.parse(fs.readFileSync(file, "utf8"));
  fs.mkdirSync(DIR, { recursive: true });
  const url = dbUrl();
  const sql = `select jsonb_build_object('season', x.season, 'week', x.week, 'rows', coalesce(jsonb_agg(jsonb_build_object(
      'gsis_id', r.gsis_id, 'sleeper_id', r.sleeper_id, 'name', r.name, 'position', r.position, 'team', r.team, 'data', r.data)), '[]'::jsonb))
    from (select season, week, taken_at from projection_outlook_runs where kind = '${kind}' order by season desc, week desc limit 1) x
    join projection_outlook_rows r on r.season = x.season and r.week = x.week and r.kind = '${kind}' and r.taken_at = x.taken_at
    group by x.season, x.week`;
  const res = spawnSync("psql", [url, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-c", "begin transaction read only", "-c", sql, "-c", "rollback"],
    { encoding: "utf8", maxBuffer: 1024 * 1024 * 1024 });
  if (res.status !== 0) throw new Error(`psql failed: ${(res.stderr || "").replace(url, "<db>").slice(0, 500)}`);
  const line = res.stdout.split("\n").find((l) => l.startsWith("{"));
  if (!line) throw new Error(`no ${kind} save found`);
  fs.writeFileSync(file, line);
  return JSON.parse(line);
}

const rosSave = exportSave("ros");
const nextSave = exportSave("next");
const ros: RosRow[] = rosSave.rows.map(rosRowFromDb);
const next: NextSeasonRow[] = nextRowsFromDb(nextSave.rows);
console.log(`saves: rest of season ${rosSave.season} week ${rosSave.week} (${ros.length} rows), next season filed under ${nextSave.season} week ${nextSave.week} (${next.length} rows)`);

// ── Real leagues at their model strengths ────────────────────

interface FitTeam { rosterId: number; players: string[]; strength: [number, number, number] }
interface FitLeague { id: string; slots: string[]; horizons: Horizons; teams: FitTeam[] }

const leagues: FitLeague[] = [];
let mode: "ros" | "next" = "next";
for (const league of loadLeagues().values()) {
  const slots = modelLineupSlots(league.file.league.roster_positions);
  const scoring = { ...DEFAULT_SCORING, ...(league.file.league.scoring_settings ?? {}) };
  const h = modelHorizons({ ros, next, nextSeason: nextSave.season + 1, scoring, model: MODEL_VALUE });
  if (!h || slots.length < 6 || league.file.rosters.length < 8) continue;
  mode = h.mode;
  const teams = league.file.rosters.map((r): FitTeam => {
    const players = (r.players ?? []).map(String);
    return { rosterId: Number(r.roster_id), players, strength: [0, 1, 2].map((y) => teamStrength(slots, players, h, y as 0 | 1 | 2)) as [number, number, number] };
  });
  if (teams.some((t) => !(t.strength[0] > 0))) continue;
  leagues.push({ id: league.id, slots, horizons: h, teams });
}
console.log(`${leagues.length} leagues, ${leagues.reduce((s, l) => s + l.teams.length, 0)} teams, horizon mode "${mode}"`);

// ── beta ─────────────────────────────────────────────────────

/** Titles won over SEASONS seasons at these strengths (the Simulator's preseason picture). */
function playSeasons(projected: readonly number[], seed: number, tau = 0): number[] {
  const n = projected.length;
  const strengths = [...projected];
  const { uniform, normal } = rng(seed);
  const titles = new Array<number>(n).fill(0);
  const game = (a: number, b: number): number => {
    const sa = strengths[a] * (1 + WEEKLY_CV * normal()), sb = strengths[b] * (1 + WEEKLY_CV * normal());
    return sa >= sb ? a : b;
  };
  const order = strengths.map((_, i) => i);
  for (let s = 0; s < SEASONS; s++) {
    if (tau > 0) for (let i = 0; i < n; i++) strengths[i] = projected[i] * Math.max(0.3, 1 + tau * normal());
    const wins = new Array<number>(n).fill(0), pts = new Array<number>(n).fill(0);
    for (let w = 0; w < REG_WEEKS; w++) {
      for (let i = n - 1; i > 0; i--) { const j = Math.floor(uniform() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
      for (let k = 0; k + 1 < n; k += 2) {
        const a = order[k], b = order[k + 1];
        const sa = strengths[a] * (1 + WEEKLY_CV * normal()), sb = strengths[b] * (1 + WEEKLY_CV * normal());
        pts[a] += sa; pts[b] += sb;
        if (sa >= sb) wins[a]++; else wins[b]++;
      }
    }
    const seeds = strengths.map((_, i) => i).sort((a, b) => wins[b] - wins[a] || pts[b] - pts[a]).slice(0, Math.min(6, n));
    let champ: number;
    if (seeds.length < 6) champ = seeds.length >= 4 ? game(game(seeds[0], seeds[3]), game(seeds[1], seeds[2])) : game(seeds[0], seeds[1]);
    else champ = game(game(seeds[0], game(seeds[3], seeds[4])), game(seeds[1], game(seeds[2], seeds[5])));
    titles[champ]++;
  }
  return titles;
}

interface Played { strengths: number[]; titles: number[] }
function fitBeta(played: readonly Played[]): number {
  const loss = (beta: number) => {
    let total = 0;
    for (const p of played) {
      const share = projectedTitleShares(p.strengths, beta);
      p.titles.forEach((t, i) => { total -= t * Math.log(Math.max(share[i] / 100, 1e-9)); });
    }
    return total;
  };
  let lo = 0, hi = 60;
  for (let it = 0; it < 60; it++) {
    const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3;
    if (loss(a) < loss(b)) hi = b; else lo = a;
  }
  return (lo + hi) / 2;
}

const playedByYear = [0, 1, 2].map((y) => leagues.map((l, k): Played => {
  const strengths = l.teams.map((t) => t.strength[y]);
  return { strengths, titles: playSeasons(strengths, 1000 * (y + 1) + k) };
}));
const betaByYear = playedByYear.map(fitBeta);
const beta = fitBeta(playedByYear.flat());
console.log(`beta, strengths as projected: all ${beta.toFixed(2)}; by season ${betaByYear.map((b) => b.toFixed(2)).join(" / ")}`);

// How well a beta's shares match the titles played.
const calibOf = (all: readonly Played[], b0: number) => {
  const buckets = [0, 5, 10, 15, 25, 40, 101];
  const rows: Array<Array<string | number>> = [];
  for (let b = 0; b + 1 < buckets.length; b++) {
    let count = 0, said = 0, won = 0;
    for (const p of all) {
      const share = projectedTitleShares(p.strengths, b0);
      share.forEach((s, i) => { if (s >= buckets[b] && s < buckets[b + 1]) { count++; said += s; won += (100 * p.titles[i]) / SEASONS; } });
    }
    rows.push([`${buckets[b]}–${buckets[b + 1] === 101 ? "100" : buckets[b + 1]}%`, count, count ? (said / count).toFixed(1) + "%" : "–", count ? (won / count).toFixed(1) + "%" : "–"]);
  }
  return rows;
};
const calib = calibOf(playedByYear.flat(), beta);
const spreadByYear = [0, 1, 2].map((y) => mean(leagues.map((l) => { const s = l.teams.map((t) => t.strength[y]); return sd(s) / mean(s); })));

// ── tau ──────────────────────────────────────────────────────

/** A team's lineup strength when every player's season is drawn from his spread: SD ÷ mean. A player's draw moves
 *  his line in every period of the season (each week of the rest of this one alike); his chance to play stays. */
function teamTau(l: FitLeague, t: FitTeam, year: 0 | 1 | 2, sigmaOf: (pos: ModelPosition) => number, seed: number): number {
  const { normal } = rng(seed);
  const totals: number[] = [];
  const periods = l.horizons.periods ?? [];
  const lines = new Map<string, (HorizonLine | null)[]>();
  const drawn: Horizons = { ...l.horizons, lines };
  for (let d = 0; d < DRAWS; d++) {
    lines.clear();
    for (const id of t.players) {
      const h = l.horizons.byId.get(id), own = l.horizons.lines?.get(id);
      if (!h || !own || !(h.w[year] > 0)) continue;
      const sigma = sigmaOf(h.pos);
      const mult = Math.exp(sigma * normal() - (sigma * sigma) / 2);
      lines.set(id, own.map((x, i) => (x && periods[i].year === year ? { line: x.line * mult, p: x.p } : null)));
    }
    totals.push(teamStrength(l.slots, t.players, drawn, year));
  }
  return sd(totals) / mean(totals);
}
const sigmaNext = (k: number) => (pos: ModelPosition) => Math.sqrt(MODEL_VALUE.pos[pos].sigmaNext ** 2 + k * MODEL_VALUE.pos[pos].sigmaYear ** 2);
const sample = leagues.filter((_, i) => i % 3 === 0);
const tauOf = (year: 0 | 1 | 2, sigmaOf: (pos: ModelPosition) => number) =>
  quantile(sample.flatMap((l, k) => l.teams.map((t, i) => teamTau(l, t, year, sigmaOf, 7000 + 100 * k + i))), 0.5);
// Year index → seasons out depends on whether a season is under way.
const tauRos = mode === "ros" ? tauOf(0, () => ROS_SPREAD) : NaN;
const firstNext = mode === "ros" ? 1 : 0;
const tauNext: number[] = [];
for (let k = 0; k < 3; k++) {
  const year = firstNext + k;
  tauNext.push(year <= 2 ? tauOf(year as 0 | 1 | 2, sigmaNext(k)) : NaN);
}
// The season past the three (only its slot range is read): the last step repeated.
for (let k = 0; k < 3; k++) if (!Number.isFinite(tauNext[k])) tauNext[k] = tauNext[k - 1] + (k >= 2 ? tauNext[k - 1] - tauNext[k - 2] : 0);
const tauRosOut = Number.isFinite(tauRos) ? tauRos : tauNext[0] / 2;
console.log(`tau: rest of season ${tauRosOut.toFixed(3)}; seasons out ${tauNext.map((t) => t.toFixed(3)).join(" / ")}`);

// ── beta, later seasons: the same seasons played after each team's strength is moved by that season's tau ──
// One / two seasons out use the strengths projected for them; three out reuses the furthest season on hand.
const playedNext = [0, 1, 2].map((k) => {
  const year = Math.min(2, firstNext + k);
  return leagues.map((l, i): Played => {
    const strengths = l.teams.map((t) => t.strength[year]);
    return { strengths, titles: playSeasons(strengths, 50_000 * (k + 1) + i, tauNext[k]) };
  });
});
const betaNext = playedNext.map(fitBeta);
const calibNext = calibOf(playedNext[0], betaNext[0]);
console.log(`beta, seasons out (with tau): ${betaNext.map((b) => b.toFixed(2)).join(" / ")}`);

// ── slotCurve ────────────────────────────────────────────────

const replacement = replacementLevels(nextWinNowLines(next, DEFAULT_SCORING), STANDARD_SLOTS, 12);
const replWeek = Object.fromEntries(MODEL_POSITIONS.map((p) => [p, replacement[p] / 17])) as Record<ModelPosition, number>;
/** The rookie model's range (bust 20th / median / boom 80th percentile, × his projection) as three outcomes. A
 *  lognormal's tail would have a late pick scoring 60 points a week now and then. */
const RANGE_WEIGHTS = [0.3, 0.4, 0.3];

interface Prospect { name: string | null; pos: ModelPosition; pick: number; par: [number, number, number]; total: number }
const classes = new Map<number, Prospect[]>();
for (const p of loadDraftPicks()) {
  if (!CLASSES.includes(p.season)) continue;
  const line = projectRookie(ROOKIES, { pos: p.pos, pick: p.pick, age: null, ahead: 0, room: null });
  const range = p.pick <= EARLY_PICK ? ROOKIES.pos[p.pos].range.early : ROOKIES.pos[p.pos].range.late;
  const weekly = [line.ppg * line.games, ...line.later.map((l) => line.ppg * l.mult * l.games)].map((pts) => pts / 17);
  const par = [0, 1, 2].map((k) => range.reduce((s, mult, j) => s + RANGE_WEIGHTS[j] * Math.max(0, (weekly[k] ?? 0) * mult - replWeek[p.pos]), 0)) as [number, number, number];
  const list = classes.get(p.season) ?? classes.set(p.season, []).get(p.season)!;
  list.push({ name: p.name, pos: p.pos, pick: p.pick, par, total: par[0] + par[1] + par[2] });
}
for (const list of classes.values()) list.sort((a, b) => b.total - a.total);
const rawCurve: [number, number, number][] = [];
for (let k = 0; k < CURVE_PICKS; k++) {
  const at = [...classes.values()].map((list) => list[k]).filter(Boolean);
  rawCurve.push([0, 1, 2].map((y) => mean(at.map((p) => p.par[y]))) as [number, number, number]);
}
/** Non-increasing by pick (pool adjacent violators), each season on its own. */
function nonIncreasing(values: number[]): number[] {
  const blocks: { sum: number; n: number }[] = [];
  for (const v of values) {
    blocks.push({ sum: v, n: 1 });
    while (blocks.length >= 2 && blocks[blocks.length - 2].sum / blocks[blocks.length - 2].n < blocks[blocks.length - 1].sum / blocks[blocks.length - 1].n) {
      const b = blocks.pop()!;
      blocks[blocks.length - 1].sum += b.sum; blocks[blocks.length - 1].n += b.n;
    }
  }
  return blocks.flatMap((b) => new Array<number>(b.n).fill(b.sum / b.n));
}
const smooth = [0, 1, 2].map((y) => nonIncreasing(rawCurve.map((r) => r[y])));
const slotCurve = rawCurve.map((_, k) => ({ par: [0, 1, 2].map((y) => Math.round(smooth[y][k] * 100) / 100) as [number, number, number] }));

// ── Ship + report ────────────────────────────────────────────

const model: DirectionModel = {
  builtAt: new Date().toISOString().slice(0, 10),
  beta: { now: Math.round(beta * 100) / 100, next: betaNext.map((b) => Math.round(b * 100) / 100) as [number, number, number] },
  tau: { ros: Math.round(tauRosOut * 1000) / 1000, next: tauNext.map((t) => Math.round(t * 1000) / 1000) as [number, number, number] },
  slotCurve,
  notes: {
    leagues: leagues.length, weeklyCv: WEEKLY_CV, seasons: SEASONS, regularSeasonWeeks: REG_WEEKS,
    saves: { ros: `${rosSave.season} week ${rosSave.week}`, next: `${nextSave.season} week ${nextSave.week}` },
    classes: CLASSES, replacementPerWeek: Object.fromEntries(MODEL_POSITIONS.map((p) => [p, Math.round(replWeek[p] * 10) / 10])),
  },
};
if (!noShip) {
  const file = path.resolve(__dirname, "../../lib/helpers/direction/models/direction.json");
  fs.writeFileSync(file, JSON.stringify(model, null, 2) + "\n");
  console.log(`wrote ${file}`);
}

const out: string[] = [
  "# Direction: the fitted numbers", "",
  `Built ${model.builtAt} from ${leagues.length} leagues (${leagues.reduce((s, l) => s + l.teams.length, 0)} teams) at the model's saves: rest of season ${rosSave.season} week ${rosSave.week}, next season filed under ${nextSave.season} week ${nextSave.week}.`, "",
  "## Title share from lineup strength", "",
  `With strengths as projected (the Simulator's picture of a season): beta = **${beta.toFixed(2)}** (fitted on each of the three seasons' strengths alone: ${betaByYear.map((b) => b.toFixed(2)).join(" / ")}). Twice the title odds = ${(100 * Math.log(2) / beta).toFixed(1)}% more lineup points than the other team.`, "",
  `One / two / three seasons out, each team's strength first moved by that season's uncertainty (below): beta = **${betaNext.map((b) => b.toFixed(2)).join(" / ")}**. Twice the odds = ${betaNext.map((b) => (100 * Math.log(2) / b).toFixed(0) + "%").join(" / ")} more lineup points.`, "",
  `Teams' lineup strength within a league, standard deviation ÷ average: ${spreadByYear.map((s) => (100 * s).toFixed(1) + "%").join(" / ")} (the three seasons).`, "",
  "As projected:", "",
  ...table(["Share the formula gives", "Team-seasons", "Its average", "Titles won when played out"], calib), "",
  "One season out:", "",
  ...table(["Share the formula gives", "Team-seasons", "Its average", "Titles won when played out"], calibNext), "",
  "## How far a team lands from its projection", "",
  `Rest of season ${(100 * tauRosOut).toFixed(1)}% of its lineup strength (one standard deviation); one / two / three seasons out ${tauNext.map((t) => (100 * t).toFixed(1) + "%").join(" / ")}.`, "",
  "## What a pick adds", "",
  `Replacement starter, points a week (12-team Superflex, default scoring): ${MODEL_POSITIONS.map((p) => `${p} ${replWeek[p].toFixed(1)}`).join(", ")}.`, "",
  ...table(["Overall pick", "1st season", "2nd", "3rd", "Who was k-th (2026 class)"],
    [1, 2, 3, 4, 6, 8, 10, 12, 16, 20, 24, 30, 36, 48, 60].map((k) => {
      const who = classes.get(2026)?.[k - 1];
      return [k, slotCurve[k - 1].par[0].toFixed(2), slotCurve[k - 1].par[1].toFixed(2), slotCurve[k - 1].par[2].toFixed(2), who ? `${who.name} (${who.pos}, pick ${who.pick})` : "–"];
    })), "",
];
fs.mkdirSync(BACKTEST_DIR, { recursive: true });
const report = path.join(BACKTEST_DIR, "direction-fit-2026.md");
fs.writeFileSync(report, out.join("\n"));
console.log(`report: ${report}`);
