// ============================================================
// Offline: how the Season Simulator should score a fantasy team's week when
// its players' strengths come from the projection model (stage 13 of the
// 2026-11-29 prediction-model plan).
// ============================================================
//   npx jiti scripts/model/sim-team-backtest.ts [season=2026] [lastWeek=11]
//
// Real fantasy weeks: every dynasty league of every linked Sleeper account
// (user_sleeper_links, read-only psql), each team-week's rostered players
// and real points (Sleeper matchups, paced). Projections: the model's retro
// lines (projection_model_rows of the season's retro saves: projected from the
// games before the week, who suited up known) and RotoWire's last pre-game
// line (projection_week_finals "sleeper", the server sim's consensus). Both
// read only players who suited up (the retro run knows who did), so the
// comparison is about the level of a lineup, not who sat.
//
// Per team-week with 2+ earlier scored weeks:
//   P   the best lineup's projected points (the sim's lineupScore before the
//       blend), with the league's scoring
//   M   the team's weighted mean of earlier weeks (the last 4 count twice),
//       what the sim blends toward
//   blend weight h: (1 − h)·P + h·M, graded by MAE / RMSE against the real
//       team score per weeks-played bucket, next to the sim's current rule
//   spread: the model's simulated games (gameSim, 1,000 per game) summed
//       over the best lineup, rescaled to the blended mean: share of real
//       scores under the 20th / over the 80th percentile and real ÷
//       simulated SD; the same for the sim's normal (its weeklyStdDev rule
//       before the history blend)
// Writes .model-data/backtest/sim-team-<season>.md.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { BACKTEST_DIR, dbUrl, queryJson } from "./history";
import { computeLeagueFpts, DEFAULT_SCORING } from "../../lib/helpers/scoring";
import { pickLineupSlots } from "../../lib/helpers/lineup";
import { isDynastyLeague } from "../../lib/helpers/leagueType";
import { gamesOf, scoreDraws, simulateGame, type PlayerDraws, type WeekSimRow } from "../../lib/projections/gameSim";
import { RANGES_MODEL } from "../../lib/projections/rangesModel";
import { isReportPosition } from "../../lib/projections/reportCard";
import type { SleeperLeague, SleeperMatchup } from "../../lib/types";

const args = process.argv.slice(2).filter((a) => /^\d+$/.test(a)).map(Number);
const SEASON = args[0] ?? 2026;
const LAST_WEEK = args[1] ?? 11;
const SIMS = 1000;
const H_GRID = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sleeper<T>(url: string): Promise<T | null> {
  for (let attempt = 0; attempt < 4; attempt++) {
    await sleep(260);
    try {
      const res = await fetch(`https://api.sleeper.app/v1${url}`);
      if (res.status === 429) { await sleep(5000); continue; }
      if (!res.ok) return null;
      return (await res.json()) as T;
    } catch {
      await sleep(1000);
    }
  }
  return null;
}

interface RetroRow { week: number; gsis_id: string; sleeper_id: string | null; position: string; team: string; game_id: string | null; stats: Record<string, number> }
interface FinalRow { week: number; sleeper_id: string; position: string; stats: Record<string, number> }

const histRule = (n: number) => (n >= 4 ? Math.min(0.65, 0.4 + (n - 4) * 0.0625) : 0);
const bucketOf = (n: number) => (n <= 3 ? "2–3" : n <= 5 ? "4–5" : n <= 7 ? "6–7" : "8+");

interface Obs {
  n: number;
  actual: number;
  pModel: number;
  pRw: number;
  m: number;
  /** The model's lineup total per simulated game (null: some starter without draws). */
  draws: Float32Array | null;
  /** The sim's normal SD rule (before the history blend), on the RotoWire lineup. */
  rwSd: number;
  histSd: number;
}

async function main() {
  const url = dbUrl();
  const links = queryJson<{ sleeper_user_id: string }>(url, `select json_agg(t) from (select distinct sleeper_user_id from user_sleeper_links where sleeper_user_id is not null) t`);
  const leagues = new Map<string, SleeperLeague>();
  for (const l of links) {
    const list = (await sleeper<SleeperLeague[]>(`/user/${l.sleeper_user_id}/leagues/nfl/${SEASON}`)) ?? [];
    for (const lg of list) if (isDynastyLeague(lg)) leagues.set(lg.league_id, lg);
  }
  console.log(`${leagues.size} dynasty leagues across ${links.length} linked accounts`);

  const retro = queryJson<RetroRow>(url, `select json_agg(t) from (
    select r.week, x.gsis_id, x.sleeper_id, x.position, x.team, x.game_id, x.stats
    from projection_model_rows x join projection_model_runs r on r.id = x.run_id
    where r.season = ${SEASON} and r.kind = 'retro' and r.week <= ${LAST_WEEK}) t`);
  const finals = queryJson<FinalRow>(url, `select json_agg(t) from (
    select week, sleeper_id, position, stats from projection_week_finals
    where season = ${SEASON} and source = 'sleeper' and week <= ${LAST_WEEK}) t`);
  console.log(`${retro.length} retro model rows, ${finals.length} RotoWire finals`);

  // Per week: model line by Sleeper id, RotoWire line by Sleeper id, the week's simulated games.
  const modelBy = new Map<number, Map<string, RetroRow>>();
  for (const r of retro) if (r.sleeper_id && isReportPosition(r.position)) (modelBy.get(r.week) ?? modelBy.set(r.week, new Map()).get(r.week)!).set(r.sleeper_id, r);
  const rwBy = new Map<number, Map<string, FinalRow>>();
  for (const f of finals) (rwBy.get(f.week) ?? rwBy.set(f.week, new Map()).get(f.week)!).set(f.sleeper_id, f);
  const drawsBy = new Map<number, Map<string, PlayerDraws>>();
  const t0 = Date.now();
  for (let week = 1; week <= LAST_WEEK; week++) {
    const rows: WeekSimRow[] = retro.filter((r) => r.week === week && r.game_id && isReportPosition(r.position))
      .map((r) => ({ id: r.gsis_id, gameId: r.game_id!, team: r.team, pos: r.position as WeekSimRow["pos"], stats: r.stats, pPlay: 1 }));
    const bySleeper = new Map<string, PlayerDraws>();
    const gsisToSleeper = new Map(retro.filter((r) => r.week === week && r.sleeper_id).map((r) => [r.gsis_id, r.sleeper_id!]));
    for (const g of gamesOf(rows)) for (const d of simulateGame(RANGES_MODEL, g, { sims: SIMS, seed: week })) {
      const sid = gsisToSleeper.get(d.id);
      if (sid) bySleeper.set(sid, d);
    }
    drawsBy.set(week, bySleeper);
  }
  console.log(`simulated ${LAST_WEEK} weeks in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  // Played weeks' matchups don't change: kept on disk so a rerun calls Sleeper only for new weeks.
  const cacheFile = path.join(BACKTEST_DIR, `sim-team-matchups-${SEASON}.json`);
  const cache: Record<string, { week: number; m: SleeperMatchup[] }[]> = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, "utf8")) : {};
  const obs: Obs[] = [];
  let li = 0;
  for (const league of leagues.values()) {
    li++;
    const scoring = league.scoring_settings ?? DEFAULT_SCORING;
    const slots = (league.roster_positions ?? []).filter((s) => !["BN", "IR", "TAXI"].includes(s));
    const weeks: { week: number; m: SleeperMatchup[] }[] = cache[league.league_id] ?? [];
    for (let week = weeks.length + 1; week <= LAST_WEEK; week++) weeks.push({ week, m: (await sleeper<SleeperMatchup[]>(`/league/${league.league_id}/matchups/${week}`)) ?? [] });
    cache[league.league_id] = weeks;
    if (li % 10 === 0) console.log(`  ${li} / ${leagues.size} leagues`);
    const past = new Map<number, number[]>();
    for (const { week, m } of weeks) {
      const model = modelBy.get(week) ?? new Map();
      const rw = rwBy.get(week) ?? new Map();
      const draws = drawsBy.get(week) ?? new Map();
      for (const e of m) {
        const rid = Number(e.roster_id);
        const pts = Number(e.points ?? 0);
        const before = past.get(rid) ?? [];
        if (pts > 0 && before.length >= 2) {
          // Players who suited up (the retro run lists them), each source's points.
          const pool = (e.players ?? []).filter((id) => model.has(id)).map((id) => {
            const mr = model.get(id)!;
            const fr = rw.get(id);
            return {
              id, position: mr.position,
              model: computeLeagueFpts(mr.stats, scoring, mr.position),
              rw: fr ? computeLeagueFpts(fr.stats, scoring, fr.position) : 0,
            };
          });
          const lineup = (key: "model" | "rw") => {
            const sorted = [...pool].sort((a, b) => b[key] - a[key]);
            const picked = pickLineupSlots(slots, sorted, (p) => p.position).filter((i) => i >= 0).map((i) => sorted[i]);
            const used = new Set(picked.map((p) => p.id));
            const bench = sorted.filter((p) => !used.has(p.id)).slice(0, 5).reduce((s, p) => s + p[key], 0);
            return { picked, total: picked.reduce((s, p) => s + p[key], 0), bench };
          };
          const lm = lineup("model"), lr = lineup("rw");
          const recentN = Math.min(4, before.length);
          const w = before.map((_, i) => (i >= before.length - recentN ? 2 : 1));
          const wsum = w.reduce((s, x) => s + x, 0);
          const mean = before.reduce((s, v, i) => s + v * w[i], 0) / wsum;
          const varW = before.reduce((s, v, i) => s + w[i] * (v - mean) ** 2, 0) / wsum;
          let total: Float32Array | null = new Float32Array(SIMS);
          for (const p of lm.picked) {
            const d = draws.get(p.id);
            if (!d) { total = null; break; }
            const s = scoreDraws(d, scoring);
            for (let k = 0; k < SIMS; k++) total[k] += s[k];
          }
          obs.push({
            n: before.length, actual: pts, pModel: lm.total, pRw: lr.total, m: mean, draws: total,
            rwSd: Math.max(8, lr.total * 0.16 + lr.bench * 0.08), histSd: Math.max(6, Math.sqrt(varW)),
          });
        }
        if (pts > 0) past.set(rid, [...before, pts]);
      }
    }
  }

  fs.mkdirSync(BACKTEST_DIR, { recursive: true });
  fs.writeFileSync(cacheFile, JSON.stringify(cache));

  const out: string[] = [];
  out.push(`Season ${SEASON}, weeks 3–${LAST_WEEK}: ${obs.length} team-weeks in ${leagues.size} dynasty leagues (players who suited up only)`);
  const buckets = ["2–3", "4–5", "6–7", "8+", "all"];
  const sel = (b: string) => (b === "all" ? obs : obs.filter((o) => bucketOf(o.n) === b));
  const err = (list: Obs[], f: (o: Obs) => number) => {
    let a = 0, s = 0;
    for (const o of list) { const e = f(o) - o.actual; a += Math.abs(e); s += e * e; }
    return { mae: a / Math.max(1, list.length), rmse: Math.sqrt(s / Math.max(1, list.length)) };
  };
  const fmt = (x: number) => x.toFixed(2);
  for (const src of ["model", "rw"] as const) {
    const P = (o: Obs) => (src === "model" ? o.pModel : o.pRw);
    out.push("", `${src === "model" ? "Model (retro)" : "RotoWire"} lineups — MAE by blend weight h toward the past mean (rows: weeks played)`);
    out.push(`  bucket   n     ${H_GRID.map((h) => `h=${h.toFixed(1)}`.padStart(8)).join("")}   sim rule   bias(P)`);
    for (const b of buckets) {
      const list = sel(b);
      if (!list.length) continue;
      const cells = H_GRID.map((h) => fmt(err(list, (o) => (1 - h) * P(o) + h * o.m).mae).padStart(8)).join("");
      const rule = err(list, (o) => (1 - histRule(o.n)) * P(o) + histRule(o.n) * o.m).mae;
      const bias = list.reduce((s, o) => s + (o.actual - P(o)), 0) / list.length;
      out.push(`  ${b.padEnd(6)} ${String(list.length).padStart(5)} ${cells}   ${fmt(rule).padStart(8)}   ${bias >= 0 ? "+" : ""}${fmt(bias)}`);
    }
    const ratio = obs.reduce((s, o) => s + o.actual, 0) / obs.reduce((s, o) => s + P(o), 0);
    out.push(`  real ÷ projected over all: ${ratio.toFixed(3)}`);
    // A level fix (× c on the projection) with the blend: all team-weeks.
    out.push(`  with a level fix c (rows) × h (columns), all team-weeks:`);
    for (const c of [0.95, 1, 1.02, 1.04, 1.06]) {
      out.push(`    c=${c.toFixed(2)}  ${H_GRID.map((h) => fmt(err(obs, (o) => (1 - h) * c * P(o) + h * o.m).mae).padStart(8)).join("")}`);
    }
    // Weeks 2–3 alone (the sim's rule blends nothing before 4).
    out.push(`  the rule "h from 2 weeks played" vs the sim's (from 4): ${fmt(err(obs, (o) => 0.7 * P(o) + 0.3 * o.m).mae)} (h=0.3 flat) vs ${fmt(err(obs, (o) => (1 - histRule(o.n)) * P(o) + histRule(o.n) * o.m).mae)}`);
  }

  // Spread: the model's draws vs the real score, rescaled to the blend at the best overall h.
  const bestH = (P: (o: Obs) => number) => H_GRID.reduce((best, h) => (err(obs, (o) => (1 - h) * P(o) + h * o.m).mae < err(obs, (o) => (1 - best) * P(o) + best * o.m).mae ? h : best), 0);
  const hm = bestH((o) => o.pModel);
  const withDraws = obs.filter((o) => o.draws);
  let under = 0, over = 0, zs = 0, zn = 0, drawSd = 0, residSd = 0;
  for (const o of withDraws) {
    const d = o.draws!;
    let sum = 0;
    for (let k = 0; k < d.length; k++) sum += d[k];
    const dm = sum / d.length;
    const target = (1 - hm) * o.pModel + hm * o.m;
    const scale = dm > 0 ? target / dm : 1;
    const sorted = Float32Array.from(d).map((x) => x * scale).sort();
    const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))];
    if (o.actual < q(0.2)) under++;
    if (o.actual > q(0.8)) over++;
    let v = 0;
    for (let k = 0; k < sorted.length; k++) v += (sorted[k] - target) ** 2;
    const sd = Math.sqrt(v / sorted.length);
    drawSd += sd; residSd += (o.actual - target) ** 2;
    zs += ((o.actual - target) / sd) ** 2; zn++;
  }
  out.push("", `Spread, model draws over the best lineup rescaled to h=${hm.toFixed(1)} (${withDraws.length} team-weeks with every starter drawn):`);
  out.push(`  real under the 20th ${(100 * under / Math.max(1, withDraws.length)).toFixed(1)}%, over the 80th ${(100 * over / Math.max(1, withDraws.length)).toFixed(1)}%; mean draw SD ${fmt(drawSd / Math.max(1, withDraws.length))}, real RMS miss ${fmt(Math.sqrt(residSd / Math.max(1, withDraws.length)))}, RMS z ${fmt(Math.sqrt(zs / Math.max(1, zn)))}`);
  // The sim's normal today (RotoWire lineup, its sd rule then the history blend), as a reference.
  const hr = bestH((o) => o.pRw);
  let u2 = 0, o2 = 0, z2 = 0;
  for (const o of obs) {
    const n = o.n;
    const sd = n >= 6 ? o.histSd : n >= 3 ? o.rwSd * (1 - (n - 2) / 4) + o.histSd * ((n - 2) / 4) : o.rwSd;
    const target = (1 - hr) * o.pRw + hr * o.m;
    const z = (o.actual - target) / (sd * 0.82);
    if (z < -0.8416) u2++;
    if (z > 0.8416) o2++;
    z2 += z * z;
  }
  out.push(`  the sim's normal today (RotoWire lineup at h=${hr.toFixed(1)}, SD × 0.82): under the 20th ${(100 * u2 / obs.length).toFixed(1)}%, over the 80th ${(100 * o2 / obs.length).toFixed(1)}%, RMS z ${fmt(Math.sqrt(z2 / obs.length))}`);

  const text = out.join("\n");
  console.log(text);
  fs.mkdirSync(BACKTEST_DIR, { recursive: true });
  fs.writeFileSync(path.join(BACKTEST_DIR, `sim-team-${SEASON}.md`), "```\n" + text + "\n```\n");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
