// ============================================================
// Offline: the rest-of-season backtest (stage 14 of the 2026-11-29
// prediction-model plan) and the finish odds' fitted spreads.
// ============================================================
//   npx jiti scripts/model/ros-backtest.ts [firstTest=2022] [lastTest=2025] [--asof=3,6,9,12,15] [--no-ship]
//
// For each test season S (rolling folds: the player model, team layer and
// chance-to-play fit on the seasons before it, as in availability-
// backtest.ts) and each as-of week A, history is cut off before week A:
// player and team rows of weeks < A, the schedule with later games' scores,
// starting QBs and lines blanked (week A keeps its line), week A's depth
// chart standing in for every later week's (the live tables hold the latest
// chart for the weeks ahead), weather only through week A, week A's roster
// status as Sleeper's directory and its injury report. Then the live run
// for week A and lib restOfSeason.ts for every week after it, exactly what
// the cron does.
// The miss-rate and return curves (availability.json: a few rates by
// position and injury type) are the shipped ones, fit on 2018–2025.
//
// Graded on what happened in weeks A…18 (DEFAULT_SCORING):
//   totals     expected points still to come vs the points he scored, top
//              200 by the projection (QB 32 / RB 56 / WR 80 / TE 32), next to
//              "this week's line every week" (what the Simulator did before:
//              the same chances to play, no opponents) and his recent points
//              per game × the same chances; the fantasy-playoff weeks alone
//   by week    the line given he plays vs what he scored when he played, by
//              how far ahead the week is; and the line without the matchup
//              (÷ the matchup number): what the schedule adds
//   chances    predicted chance to play vs how often he did, by weeks ahead
// And fits the season simulation (lib outlook.ts simulateFinish): per
// position how far a player's rest-of-season points per game land from the
// projection (one draw per player) and a single game's spread around that,
// and how much a missed week carries into the next; then checks the finish
// odds on each season with the other seasons' numbers (predicted P(top 12)
// vs how often it happened). Ships lib/projections/models/seasonSim.json
// (all seasons) unless --no-ship; writes .model-data/backtest/ros-<first>-<last>.md.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { computeLeagueFpts, DEFAULT_SCORING } from "../../lib/helpers/scoring";
import type { DepthChartRow, GameRow } from "../../lib/nflverse/ingest";
import type { AvailabilityModel } from "../../lib/projections/availability";
import shippedAvailability from "../../lib/projections/models/availability.json";
import {
  liveTeamGames, prepareModel, projectWeek, withLiveStarters, type DirectoryPlayer, type ModelInputs, type ReportDetail,
} from "../../lib/projections/modelRun";
import {
  AHEAD_BUCKETS, aheadBucket, aheadScaleOf, compactLine, qbJobFactor, FINISH_CUTS, PLAYOFF_WEEKS, simulateFinish, simulatePlays, normalInv, type RosRow, type SeasonSimModel,
} from "../../lib/projections/outlook";
import { makeRng } from "../../lib/projections/gameSim";
import { pffRoleIndex } from "../../lib/projections/pffRoles";
import { MODEL_POSITIONS, modelPosition, playedGame, type ModelPosition, type PlayerLayerModel } from "../../lib/projections/playerLayer";
import { projectRestOfSeason, scaleLine } from "../../lib/projections/restOfSeason";
import type { ContextGroup } from "../../lib/projections/teamContext";
import {
  BACKTEST_DIR, HISTORY_FROM, loadDepthCharts, loadGames, loadPffRoleRows, loadPlayerGames, loadPlayerIds, loadTeamGames, pffIdIndex, rollingFolds,
} from "./history";
import { buildTeamLayerModel, prepare as prepareTeam, type Choice } from "./teamLayerFit";
import { archiveWeather, offlineContext } from "./contextData";
import {
  activeRates, designationTable, durabilityTagFrom, fitPost, fitPre, hurtHistory, seasonData, usageModel, usageRows, type SeasonData,
} from "./fit-availability";

const args = process.argv.slice(2);
const [firstTest = 2022, lastTest = 2025] = args.filter((a) => /^\d{4}$/.test(a)).map(Number);
const AS_OF = (args.find((a) => a.startsWith("--asof="))?.slice("--asof=".length) ?? "3,6,9,12,15").split(",").map(Number).filter((n) => n >= 1);
const NO_SHIP = args.includes("--no-ship");
const GROUPS: ContextGroup[] = ["weather", "qb"];
const MODEL_FILE = path.resolve(__dirname, "../../lib/projections/models/seasonSim.json");
const POOL: Record<ModelPosition, number> = { QB: 32, RB: 56, WR: 80, TE: 32 };
const SHIPPED = shippedAvailability as unknown as AvailabilityModel;

const fp = (stats: Record<string, number> | undefined, pos: ModelPosition) => (stats ? computeLeagueFpts(stats, DEFAULT_SCORING, pos) : 0);
const round4 = (x: number) => Math.round(x * 10000) / 10000;
const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : NaN);

/** The fold's chance-to-play model (as availability-backtest.ts), with the shipped miss-rate and return curves. */
function foldAvailability(data: readonly SeasonData[], train: readonly number[], test: number, usage: ReturnType<typeof usageRows>): AvailabilityModel {
  const obs = data.filter((d) => train.includes(d.season)).flatMap((d) => d.obs);
  const pre = fitPre(obs);
  return {
    builtAt: new Date().toISOString(), trainedOn: [...train],
    pre: { intercept: pre.fit.intercept, features: pre.fit.features, coef: pre.fit.coef }, outRate: round4(pre.outRate), doubtfulRate: round4(pre.doubtfulRate),
    active: activeRates(obs), post: fitPost(obs), usage: usageModel(usage.filter((r) => r.season !== test)), designation: designationTable(obs),
    missAhead: SHIPPED.missAhead, ageLift: SHIPPED.ageLift, returnHazard: SHIPPED.returnHazard, durability: SHIPPED.durability,
    ...(SHIPPED.unlisted ? { unlisted: SHIPPED.unlisted } : {}),
  };
}

// ── What one as-of run leaves behind ─────────────────────────

/** One game ahead of one player: the line given he plays, his chance, and what happened. */
interface Entry { j: number; w: number; line: number; raw: number; p: number; p0: number; mu: number | null; played: boolean; actual: number }

interface PlayerRun {
  season: number; asOf: number; gsis: string; pos: ModelPosition;
  entries: Entry[];
  /** Every point he scored in weeks ≥ A (any team), and in the playoff weeks. */
  actualTotal: number; actualPlayoff: number;
  /** Benchmarks' per-game numbers: this week's line, his recent points per game. */
  carry: number; recent: number | null;
  inPool: boolean;
}

interface AsOfRun { season: number; asOf: number; rows: RosRow[]; players: PlayerRun[]; seasonTotals: Map<string, { pos: ModelPosition; pts: number }> }

async function main() {
  const t0 = Date.now();
  const seasons: number[] = [];
  for (let s = HISTORY_FROM; s <= lastTest; s++) seasons.push(s);
  const data = seasons.map(seasonData);
  const usage = usageRows(data);
  const hurt = hurtHistory(data);
  const by = <T extends { season: number }>(load: (s: number) => T[]) => new Map(seasons.map((s) => [s, load(s)]));
  const rowsBy = by(loadPlayerGames), gamesBy = by(loadGames), chartsBy = by(loadDepthCharts), teamRowsBy = by(loadTeamGames);
  const idsBy = new Map(seasons.map((s) => [s, loadPlayerIds(s)]));
  const allRows = seasons.flatMap((s) => rowsBy.get(s)!), allGames = seasons.flatMap((s) => gamesBy.get(s)!), allTeamRows = seasons.flatMap((s) => teamRowsBy.get(s)!);
  const byPff = pffIdIndex(seasons);
  const pff = pffRoleIndex(seasons.flatMap((s) => loadPffRoleRows(s, byPff)));
  const context = offlineContext({ games: allGames, teamRows: allTeamRows, playerRows: allRows, groups: GROUPS });
  const weatherAll = archiveWeather(allGames).byGame;
  const teamP = prepareTeam(seasons, context, GROUPS);
  const choicesFile = JSON.parse(fs.readFileSync(path.join(BACKTEST_DIR, "team-layer-2022-2025.json"), "utf8")) as { foldChoices: Record<string, Record<string, Record<"alone" | "vegas", Choice[]>>> };
  const label = GROUPS.join(" + ");
  console.log(`history loaded · ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  const runs: AsOfRun[] = [];
  for (const fold of rollingFolds(firstTest, lastTest)) {
    const S = fold.test;
    const modelFile = path.join(BACKTEST_DIR, `player-layer-model-${S}.json`);
    if (!fs.existsSync(modelFile)) throw new Error(`run fit-player-layer.ts first (${S})`);
    const model = JSON.parse(fs.readFileSync(modelFile, "utf8")) as PlayerLayerModel;
    const choices = choicesFile.foldChoices[label]?.[String(S)];
    if (!choices) throw new Error(`no saved team-layer choices for "${label}" ${S} (run fit-team-layer.ts)`);
    const teamModel = buildTeamLayerModel(teamP, fold.train, choices);
    const avail = foldAvailability(data, fold.train, S, usage);
    const d = data.find((x) => x.season === S)!;
    const seasonRows = rowsBy.get(S)!, seasonGames = gamesBy.get(S)!;
    const lastWeek = Math.max(...seasonGames.map((g) => g.week));
    // What happened: week|gsis → points; everyone's season total.
    const truth = new Map<string, number>();
    const seasonTotals = new Map<string, { pos: ModelPosition; pts: number }>();
    for (const g of seasonRows) {
      const pos = modelPosition(g.position);
      if (!pos || !playedGame(g)) continue;
      const pts = fp(g.stats, pos);
      truth.set(`${g.week}|${g.gsis_id}`, pts);
      const t = seasonTotals.get(g.gsis_id) ?? seasonTotals.set(g.gsis_id, { pos, pts: 0 }).get(g.gsis_id)!;
      t.pts += pts;
    }
    const sleeperOf = new Map(idsBy.get(S)!.filter((i) => i.sleeper_id).map((i) => [i.gsis_id, i.sleeper_id!]));

    for (const A of AS_OF.filter((a) => a <= lastWeek)) {
      const t1 = Date.now();
      const before = <T extends { season: number; week: number }>(list: readonly T[]) => list.filter((r) => r.week < A);
      const blank = (g: GameRow): GameRow => ({
        ...g, away_score: null, home_score: null, away_qb_gsis: null, home_qb_gsis: null, away_qb_name: null, home_qb_name: null, temp: null, wind: null,
        ...(g.week === A ? {} : { spread_line: null, total_line: null, away_moneyline: null, home_moneyline: null }),
      });
      const games = [...(gamesBy.get(S - 1) ?? []), ...seasonGames.map((g) => (g.week < A ? g : blank(g)))];
      // Week A's chart (else the team's latest before it) stands in for every later week's.
      const seasonCharts = chartsBy.get(S)!;
      const latest = new Map<string, DepthChartRow>();
      for (const c of seasonCharts) if (c.week <= A && (!latest.has(c.team) || latest.get(c.team)!.week < c.week)) latest.set(c.team, c);
      const charts = [...(chartsBy.get(S - 1) ?? []), ...seasonCharts.filter((c) => c.week <= A)];
      for (const c of latest.values()) for (let w = Math.max(A, c.week) + 1; w <= lastWeek; w++) charts.push({ ...c, week: w });
      const weather = new Map(games.filter((g) => g.season < S || g.week <= A).map((g) => [g.game_id, weatherAll.get(g.game_id) ?? null]));
      const inputs: ModelInputs = {
        season: S, rows: [...(rowsBy.get(S - 1) ?? []), ...before(seasonRows)], games, teamRows: [...(teamRowsBy.get(S - 1) ?? []), ...before(teamRowsBy.get(S)!)],
        charts, pff, ids: idsBy.get(S)!, context: { history: null, callerRows: context.callerRows, weather },
      };
      const ctx = prepareModel(teamModel, model, inputs);

      const directory: Record<string, DirectoryPlayer> = {};
      for (const r of d.rosterBy.values()) {
        if (r.week !== A) continue;
        const sid = sleeperOf.get(r.gsis_id);
        if (!sid) continue;
        const onTeam = r.status === "ACT" || r.status === "INA" || r.status === "RES" || r.status === "SUS";
        const birth = d.birth.get(r.gsis_id);
        directory[sid] = {
          team: onTeam ? r.team : null, injury_status: r.status === "RES" ? "IR" : r.status === "SUS" ? "Sus" : null,
          age: birth ? (Date.parse(`${S}-09-01`) - Date.parse(birth)) / (365.25 * 86400_000) : null,
        };
      }
      const report = new Map<string, ReportDetail>();
      const lastReport = new Map<string, string | null>();
      for (const [k, r] of d.injBy) {
        const w = Number(k.split("|")[0]);
        if (w === A) report.set(r.gsis_id, r);
        if (w === A - 1) lastReport.set(r.gsis_id, r.report_status);
      }
      const weekGames = games.filter((g) => g.season === S && g.week === A).map((g) => ({ gameId: g.game_id, home: g.home_team, away: g.away_team }));
      const live = liveTeamGames(ctx, { week: A, games: weekGames, directory, report, availability: avail, lastReport });
      const current = projectWeek(withLiveStarters(ctx, live.toProject).ctx, live.toProject, { reasons: false, availability: live.availability }).players;
      const ros = projectRestOfSeason(ctx, {
        week: A, lastWeek, directory, report, lastReport, availability: avail, current, tagOf: (id) => durabilityTagFrom(hurt, S, id),
      });

      // His recent points per game: his last up to 8 games before week A (this season, then last).
      const recentOf = (gsis: string, pos: ModelPosition): number | null => {
        const list = (ctx.obs.get(gsis) ?? []).slice(-8);
        if (list.length === 0) return null;
        const rowOf = new Map(inputs.rows.filter((r) => r.gsis_id === gsis).map((r) => [`${r.season}|${r.week}`, r]));
        return mean(list.map((o) => fp(rowOf.get(`${o.season}|${o.week}`)?.stats, pos)));
      };
      const expected = (r: RosRow) => r.weeks.reduce((s, w) => s + w.p * fp(w.st, r.pos), 0);
      const pool = new Set<string>();
      for (const pos of MODEL_POSITIONS) {
        for (const r of ros.rows.filter((x) => x.pos === pos).sort((a, b) => expected(b) - expected(a)).slice(0, POOL[pos])) pool.add(r.gsis);
      }
      const players: PlayerRun[] = ros.rows.filter((r) => r.weeks.length > 0).map((r) => {
        const entries: Entry[] = r.weeks.map((w) => {
          const actual = truth.get(`${w.w}|${r.gsis}`);
          const line = fp(w.st, r.pos);
          return { j: w.w - A, w: w.w, line, raw: line, p: w.p, p0: w.p, mu: w.mu ?? null, played: actual != null, actual: actual ?? 0 };
        });
        let actualTotal = 0, actualPlayoff = 0;
        for (let w = A; w <= lastWeek; w++) {
          const pts = truth.get(`${w}|${r.gsis}`) ?? 0;
          actualTotal += pts;
          if (PLAYOFF_WEEKS.includes(w)) actualPlayoff += pts;
        }
        return {
          season: S, asOf: A, gsis: r.gsis, pos: r.pos, entries, actualTotal, actualPlayoff, carry: entries[0].line,
          recent: pool.has(r.gsis) ? recentOf(r.gsis, r.pos) : null, inPool: pool.has(r.gsis),
        };
      });
      runs.push({ season: S, asOf: A, rows: ros.rows, players, seasonTotals });
      console.log(`${S} as of week ${A}: ${ros.rows.length} players, ${ros.info.teamGames} team-games ahead, ${ros.info.flips} flips · ${((Date.now() - t1) / 1000).toFixed(1)} s`);
    }
  }

  // ── The scale by position and weeks ahead: each season's lines × the other seasons' real ÷ projected ──
  const scaleFrom = (keep: (season: number) => boolean): Record<ModelPosition, number[]> => Object.fromEntries(MODEL_POSITIONS.map((P) => [P, AHEAD_BUCKETS.map((_, b) => {
    let real = 0, line = 0;
    for (const r of runs) {
      if (!keep(r.season)) continue;
      for (const p of r.players) if (p.inPool && p.pos === P) for (const e of p.entries) if (e.played && e.j >= 1 && aheadBucket(e.j) === b) { real += e.actual; line += e.raw; }
    }
    return line > 0 ? round4(real / line) : 1;
  })])) as Record<ModelPosition, number[]>;
  const rawLean: string[] = ["", "Real ÷ projected points when he played, before the scale (top 200; this is what the scale is):"];
  {
    const all = scaleFrom(() => true);
    for (const P of MODEL_POSITIONS) rawLean.push(`  ${P}  ${AHEAD_BUCKETS.map((b, i) => `${b} ahead ${all[P][i].toFixed(3)}`).join(" · ")}`);
  }
  for (const r of runs) {
    const scale = scaleFrom((s) => s !== r.season);
    for (const p of r.players) for (const e of p.entries) e.line = e.raw * aheadScaleOf(scale, p.pos, e.j);
    r.rows = r.rows.map((row) => ({ ...row, weeks: row.weeks.map((w) => { const k = aheadScaleOf(scale, row.pos, w.w - r.asOf); return k === 1 ? w : { ...w, st: compactLine(scaleLine(w.st, k)) }; }) }));
  }

  // ── A QB's chance of keeping the job: each season's chances × the other seasons' fit ──
  const JOB_EDGES = [14, 17];
  const jobTier = (line: number) => { const i = JOB_EDGES.findIndex((e) => line < e); return i < 0 ? JOB_EDGES.length : i; };
  /** Per tier, the weekly hazard h that makes Σ chance × (1 − h)^weeks ahead = the games the QBs played. */
  const jobFrom = (keep: (season: number) => boolean): NonNullable<SeasonSimModel["qbJob"]> => {
    const hazard = [0, 1, 2].map((tier) => {
      const es = runs.filter((r) => keep(r.season)).flatMap((r) => r.players.filter((p) => p.inPool && p.pos === "QB" && jobTier(p.carry) === tier).flatMap((p) => p.entries.filter((e) => e.j >= 1)));
      const real = es.reduce((x, e) => x + (e.played ? 1 : 0), 0);
      const expected = (h: number) => es.reduce((x, e) => x + e.p0 * Math.pow(1 - h, e.j), 0);
      if (es.length === 0 || expected(0) <= real) return 0;
      let lo = 0, hi = 0.3;
      for (let it = 0; it < 40; it++) { const mid = (lo + hi) / 2; if (expected(mid) > real) lo = mid; else hi = mid; }
      return round4((lo + hi) / 2);
    });
    return { edges: JOB_EDGES, hazard };
  };
  for (const r of runs) {
    const job = jobFrom((s) => s !== r.season);
    const lineOf = new Map(r.players.filter((p) => p.pos === "QB").map((p) => [p.gsis, p.carry]));
    for (const p of r.players) if (p.pos === "QB") for (const e of p.entries) e.p = e.p0 * qbJobFactor(job, p.carry, e.j);
    r.rows = r.rows.map((row) => (row.pos !== "QB" || !lineOf.has(row.gsis) ? row
      : { ...row, weeks: row.weeks.map((w) => ({ ...w, p: w.p * qbJobFactor(job, lineOf.get(row.gsis)!, w.w - r.asOf) })) }));
  }

  // ── Grades ──────────────────────────────────────────────────
  const out: string[] = [`Rest of season ${firstTest}–${lastTest}, as of weeks ${AS_OF.join(", ")} (each season projected by fits on the seasons before it; DEFAULT_SCORING)`];
  const pooled = runs.flatMap((r) => r.players.filter((p) => p.inPool));
  const mae = (xs: readonly number[]) => mean(xs.map(Math.abs));
  const totalsLine = (list: readonly PlayerRun[], weeks: (e: Entry) => boolean, actual: (p: PlayerRun) => number) => {
    const sum = (p: PlayerRun, per: (e: Entry) => number) => p.entries.filter(weeks).reduce((s, e) => s + e.p * per(e), 0);
    const ros = list.map((p) => sum(p, (e) => e.line) - actual(p));
    const carry = list.map((p) => sum(p, () => p.carry) - actual(p));
    const recent = list.map((p) => sum(p, () => p.recent ?? p.carry) - actual(p));
    const flat = list.map((p) => sum(p, (e) => (e.mu ? e.line / e.mu : e.line)) - actual(p));
    return `n ${String(list.length).padStart(5)} · model ${mae(ros).toFixed(1)} (bias ${mean(ros) >= 0 ? "+" : ""}${mean(ros).toFixed(1)}) · no matchups ${mae(flat).toFixed(1)} · this week's line every week ${mae(carry).toFixed(1)} (bias ${mean(carry) >= 0 ? "+" : ""}${mean(carry).toFixed(1)}) · recent points per game ${mae(recent).toFixed(1)} (bias ${mean(recent) >= 0 ? "+" : ""}${mean(recent).toFixed(1)})`;
  };
  out.push("", "Total points still to come (miss per player, top 200 by the projection; the benchmarks use the model's chances to play):");
  out.push(`  all            ${totalsLine(pooled, () => true, (p) => p.actualTotal)}`);
  for (const pos of MODEL_POSITIONS) out.push(`  ${pos.padEnd(14)} ${totalsLine(pooled.filter((p) => p.pos === pos), () => true, (p) => p.actualTotal)}`);
  for (const A of AS_OF) out.push(`  ${`as of week ${A}`.padEnd(14)} ${totalsLine(pooled.filter((p) => p.asOf === A), () => true, (p) => p.actualTotal)}`);
  out.push("", `Fantasy-playoff weeks (${PLAYOFF_WEEKS.join(", ")}) total, as-of weeks before them:`);
  out.push(`  all            ${totalsLine(pooled.filter((p) => p.asOf < PLAYOFF_WEEKS[0]), (e) => PLAYOFF_WEEKS.includes(e.w), (p) => p.actualPlayoff)}`);

  const HORIZONS: [string, (j: number) => boolean][] = [["this week", (j) => j === 0], ["1 ahead", (j) => j === 1], ["2–4 ahead", (j) => j >= 2 && j <= 4], ["5–8 ahead", (j) => j >= 5 && j <= 8], ["9+ ahead", (j) => j >= 9]];
  out.push("", "One game, given he played (miss per player-game, top 200):");
  for (const [name, keep] of HORIZONS) {
    const es = pooled.flatMap((p) => p.entries.filter((e) => keep(e.j) && e.played).map((e) => ({ e, p })));
    if (es.length === 0) continue;
    const m = (f: (x: { e: Entry; p: PlayerRun }) => number) => mae(es.map((x) => f(x) - x.e.actual)).toFixed(2);
    out.push(`  ${name.padEnd(12)} n ${String(es.length).padStart(6)} · model ${m((x) => x.e.line)} · no matchups ${m((x) => (x.e.mu ? x.e.line / x.e.mu : x.e.line))} · this week's line ${m((x) => x.p.carry)} · recent points per game ${m((x) => x.p.recent ?? x.p.carry)}`);
  }
  out.push("", "Chance to play (top 200; predicted vs how often he played):");
  for (const [name, keep] of HORIZONS) {
    const es = pooled.flatMap((p) => p.entries.filter((e) => keep(e.j)));
    if (es.length === 0) continue;
    const lo = es.filter((e) => e.p < 0.8), hi = es.filter((e) => e.p >= 0.8);
    const part = (list: Entry[]) => (list.length ? `${(100 * mean(list.map((e) => e.p))).toFixed(1)}% → ${(100 * mean(list.map((e) => (e.played ? 1 : 0)))).toFixed(1)}% (${list.length})` : "–");
    out.push(`  ${name.padEnd(12)} all ${part(es)} · healthy (80%+) ${part(hi)} · in doubt ${part(lo)}`);
  }

  // Diagnostics: where the lines and chances lean.
  out.push(...rawLean);
  out.push("", "Real ÷ projected points when he played, after the scale (each season with the other seasons' scale):");
  for (const P of MODEL_POSITIONS) {
    out.push(`  ${P}  ` + HORIZONS.map(([name, keep]) => {
      const es = pooled.filter((p) => p.pos === P).flatMap((p) => p.entries.filter((e) => keep(e.j) && e.played));
      return `${name} ${(es.reduce((s, e) => s + e.actual, 0) / Math.max(1e-9, es.reduce((s, e) => s + e.line, 0))).toFixed(3)}`;
    }).join(" · "));
  }
  out.push("  by the size of his line, 2+ weeks ahead: " + MODEL_POSITIONS.map((P) => `${P} ` + ([[0, 8], [8, 14], [14, 99]] as const).map(([lo, hi]) => {
    const es = pooled.filter((p) => p.pos === P).flatMap((p) => p.entries.filter((e) => e.j >= 2 && e.played && e.line >= lo && e.line < hi));
    return `${lo}–${hi === 99 ? "" : hi}: ${(es.reduce((s, e) => s + e.actual, 0) / Math.max(1e-9, es.reduce((s, e) => s + e.line, 0))).toFixed(3)}`;
  }).join(", ")).join(" · "));
  out.push("  chance to play by position, 1+ weeks ahead before week 18 (predicted → played; expected games − real games per player-run): " + MODEL_POSITIONS.map((P) => {
    const runsP = pooled.filter((p) => p.pos === P);
    const es = runsP.flatMap((p) => p.entries.filter((e) => e.j >= 1 && e.w < 18));
    const gap = mean(runsP.map((p) => p.entries.filter((e) => e.j >= 1).reduce((x, e) => x + e.p - (e.played ? 1 : 0), 0)));
    const by = (lo: number, hi: number) => { const l = es.filter((e) => e.j >= lo && e.j <= hi); return l.length ? `${(100 * mean(l.map((e) => e.p))).toFixed(0)} → ${(100 * mean(l.map((e) => (e.played ? 1 : 0)))).toFixed(0)}` : "–"; };
    return `${P} +1: ${by(1, 1)}, +2–4: ${by(2, 4)}, +5–8: ${by(5, 8)}, +9: ${by(9, 99)} (${gap >= 0 ? "+" : ""}${gap.toFixed(2)} games)`;
  }).join(" · "));
  out.push("  QBs by the size of this week's line, 1+ weeks ahead (predicted → played; real ÷ projected when he played): " + ([[0, 14], [14, 17], [17, 99]] as const).map(([lo, hi]) => {
    const runsQ = pooled.filter((p) => p.pos === "QB" && p.carry >= lo && p.carry < hi);
    const es = runsQ.flatMap((p) => p.entries.filter((e) => e.j >= 1));
    const pl = es.filter((e) => e.played);
    return `${lo}–${hi === 99 ? "" : hi}: ${(100 * mean(es.map((e) => e.p))).toFixed(0)} → ${(100 * mean(es.map((e) => (e.played ? 1 : 0)))).toFixed(0)}, ${(pl.reduce((x, e) => x + e.actual, 0) / Math.max(1e-9, pl.reduce((x, e) => x + e.line, 0))).toFixed(3)} (${runsQ.length})`;
  }).join(" · "));
  out.push("  healthy players' chance by weeks ahead (predicted → played): " + [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map((j) => {
    const es = pooled.flatMap((p) => p.entries.filter((e) => e.j === j && e.p >= 0.8 && e.w < 18));
    return es.length ? `${j}: ${(100 * mean(es.map((e) => e.p))).toFixed(0)} → ${(100 * mean(es.map((e) => (e.played ? 1 : 0)))).toFixed(0)}` : "";
  }).filter(Boolean).join(" · "));
  {
    const es = pooled.flatMap((p) => p.entries.filter((e) => e.j >= 1 && e.w === 18));
    out.push(`  week 18 (1+ ahead): ${(100 * mean(es.map((e) => e.p))).toFixed(1)}% → ${(100 * mean(es.map((e) => (e.played ? 1 : 0)))).toFixed(1)}% (${es.length})`);
  }

  // ── The season simulation's spreads ─────────────────────────
  interface Spread { season: number; pos: ModelPosition; asOf: number; ratio: number; lines: number[]; resid: number[] }
  const spreads: Spread[] = [];
  for (const p of pooled) {
    const es = p.entries.filter((e) => e.played);
    const lineSum = es.reduce((s, e) => s + e.line, 0);
    if (es.length < 3 || lineSum < 5 * es.length) continue;
    const ratio = es.reduce((s, e) => s + e.actual, 0) / lineSum;
    const fix = Math.sqrt(es.length / (es.length - 1));
    spreads.push({ season: p.season, pos: p.pos, asOf: p.asOf, ratio, lines: es.map((e) => e.line), resid: es.map((e) => fix * (e.actual - ratio * e.line)) });
  }
  /** Each player-run's games ahead (after week A) for the miss persistence: chances and what happened. */
  const sequences = pooled.map((p) => ({ season: p.season, p: p.entries.filter((e) => e.j >= 1).map((e) => e.p), played: p.entries.filter((e) => e.j >= 1).map((e) => (e.played ? 1 : 0)) }))
    .filter((s) => s.p.length >= 4);
  const PHIS = [0, 0.3, 0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95];
  function fitSim(keep: (season: number) => boolean): SeasonSimModel & { notes: Record<string, string> } {
    const pos = {} as SeasonSimModel["pos"];
    const notes: Record<string, string> = {};
    for (const P of MODEL_POSITIONS) {
      const list = spreads.filter((s) => s.pos === P && keep(s.season));
      // One game's spread: |residual| × √(π/2) regressed on the line.
      let sx = 0, sy = 0, sxx = 0, sxy = 0, n = 0;
      for (const s of list) s.lines.forEach((x, k) => { const y = Math.abs(s.resid[k]) * Math.sqrt(Math.PI / 2); sx += x; sy += y; sxx += x * x; sxy += x * y; n++; });
      const b = Math.max(0, (n * sxy - sx * sy) / Math.max(1e-9, n * sxx - sx * sx));
      const a = Math.max(0, (sy - b * sx) / Math.max(1, n));
      // How far his points per game land from the projection, past what the games' own noise explains.
      const ratios = list.map((s) => s.ratio);
      const mu = mean(ratios);
      const variance = mean(ratios.map((r) => (r - mu) ** 2));
      const noise = mean(list.map((s) => s.lines.reduce((v, x) => v + (a + b * x) ** 2, 0) / s.lines.reduce((v, x) => v + x, 0) ** 2));
      pos[P] = { talentSd: round4(Math.sqrt(Math.max(0, variance - noise))), weekSd: [round4(a), round4(b)] };
      notes[P] = `${list.length} player-runs · real ÷ projected points per game: mean ${mu.toFixed(3)}, spread ${Math.sqrt(variance).toFixed(3)} (the games' own noise ${Math.sqrt(noise).toFixed(3)})`;
    }
    const seqs = sequences.filter((s) => keep(s.season));
    const realVar = mean(seqs.map((s) => (s.played.reduce((x: number, y) => x + y, 0) - s.p.reduce((x, y) => x + y, 0)) ** 2));
    let best = { phi: 0, gap: Infinity, sim: 0 };
    for (const phi of PHIS) {
      const rng = makeRng(7);
      const plays = new Uint8Array(32);
      let acc = 0, m = 0;
      for (const s of seqs) {
        const thr = s.p.map(normalInv);
        const exp = s.p.reduce((x, y) => x + y, 0);
        for (let i = 0; i < 40; i++) {
          simulatePlays(thr, phi, rng.normal, plays);
          let g = 0;
          for (let k = 0; k < thr.length; k++) g += plays[k];
          acc += (g - exp) ** 2;
          m++;
        }
      }
      const sim = acc / Math.max(1, m);
      if (Math.abs(sim - realVar) < best.gap) best = { phi, gap: Math.abs(sim - realVar), sim };
    }
    notes.phi = `${seqs.length} player-runs · games played vs expected, squared miss ${realVar.toFixed(2)}; simulated at ${best.phi}: ${best.sim.toFixed(2)}`;
    return { builtAt: new Date().toISOString(), trainedOn: seasons.filter((s) => s >= firstTest && keep(s)), pos, phi: best.phi, scale: scaleFrom(keep), qbJob: jobFrom(keep), notes };
  }
  const shipped = fitSim(() => true);
  out.push("", "The season simulation's spreads (all seasons):");
  for (const P of MODEL_POSITIONS) out.push(`  ${P}: how he turns out ±${(100 * shipped.pos[P].talentSd).toFixed(1)}% · one game's spread ${shipped.pos[P].weekSd[0].toFixed(2)} + ${shipped.pos[P].weekSd[1].toFixed(3)} × his line · ${shipped.notes[P]}`);
  out.push(`  a missed week carries into the next: ${shipped.phi} · ${shipped.notes.phi}`);
  out.push(`  a starting QB loses the job, per week ahead, by his line this week: ${shipped.qbJob!.hazard.map((h, i) => `${i === 0 ? `under ${JOB_EDGES[0]}` : i < JOB_EDGES.length ? `${JOB_EDGES[i - 1]}–${JOB_EDGES[i]}` : `${JOB_EDGES[i - 1]}+`}: ${(100 * h).toFixed(1)}%`).join(" · ")}`);
  out.push("  how he turns out, by as-of week (real ÷ projected points per game, spread): " + AS_OF.map((A) => {
    const list = spreads.filter((s) => s.asOf === A).map((s) => s.ratio);
    return `wk ${A} ${Math.sqrt(mean(list.map((r) => (r - mean(list)) ** 2))).toFixed(3)} (${list.length})`;
  }).join(" · "));

  // ── The finish odds, each season with the other seasons' spreads ──
  const BUCKETS = [0, 0.1, 0.3, 0.5, 0.7, 0.9, 1.0001];
  const cal = FINISH_CUTS.map(() => BUCKETS.slice(0, -1).map(() => ({ n: 0, p: 0, hit: 0 })));
  const brier = FINISH_CUTS.map(() => ({ model: 0, naive: 0, n: 0 }));
  let rankMiss = 0, rankN = 0;
  for (const run of runs) {
    const { notes: _notes, ...sim } = fitSim((s) => s !== run.season);
    const odds = simulateFinish(run.rows, DEFAULT_SCORING, sim, { sims: 1000, seed: run.season * 100 + run.asOf });
    // Real finishes: everyone at the position by his season's points.
    const realRank = new Map<string, number>();
    for (const P of MODEL_POSITIONS) {
      [...run.seasonTotals].filter(([, t]) => t.pos === P).sort((a, b) => b[1].pts - a[1].pts).forEach(([id], i) => realRank.set(id, i + 1));
    }
    for (const [gsis, o] of odds) {
      const real = realRank.get(gsis) ?? 999;
      if (o.rank <= 36) { rankMiss += Math.abs(o.medianRank - real); rankN++; }
      FINISH_CUTS.forEach((cut, c) => {
        if (o.rank > cut * 3) return;
        const p = o.top[c], hit = real <= cut ? 1 : 0;
        const b = BUCKETS.findIndex((edge, i) => p >= edge && p < BUCKETS[i + 1]);
        cal[c][b].n++; cal[c][b].p += p; cal[c][b].hit += hit;
        brier[c].model += (p - hit) ** 2;
        brier[c].naive += ((o.rank <= cut ? 1 : 0) - hit) ** 2;
        brier[c].n++;
      });
    }
  }
  out.push("", "Finish odds for the season (each season simulated with the other seasons' spreads; players inside 3× the cut by expected points):");
  FINISH_CUTS.forEach((cut, c) => {
    out.push(`  top ${String(cut).padEnd(3)} predicted → happened: ${cal[c].map((b, i) => `${Math.round(BUCKETS[i] * 100)}–${Math.min(100, Math.round(BUCKETS[i + 1] * 100))}%: ${b.n ? `${(100 * b.p / b.n).toFixed(0)}% → ${(100 * b.hit / b.n).toFixed(0)}% (${b.n})` : "–"}`).join("   ")}`);
    out.push(`          squared miss ${(brier[c].model / brier[c].n).toFixed(4)} vs ${(brier[c].naive / brier[c].n).toFixed(4)} calling it by today's rank (yes / no)`);
  });
  out.push(`  median finish vs the real one, the top 36 by expected points: off by ${(rankMiss / Math.max(1, rankN)).toFixed(1)} places on average`);

  const text = out.join("\n");
  console.log("\n" + text);
  fs.writeFileSync(path.join(BACKTEST_DIR, `ros-${firstTest}-${lastTest}.md`), "```\n" + text + "\n```\n");
  if (NO_SHIP) { console.log(`\n--no-ship: ${path.basename(MODEL_FILE)} left as it is · ${((Date.now() - t0) / 1000).toFixed(1)} s`); return; }
  const { notes: _n, ...model } = shipped;
  fs.writeFileSync(MODEL_FILE, JSON.stringify(model, null, 1) + "\n");
  console.log(`\nSaved ${path.relative(process.cwd(), MODEL_FILE)} · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
