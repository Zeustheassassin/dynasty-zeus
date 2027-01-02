// ============================================================
// The start / sit face-off, worked out by hand (follow-up F2, 2026-12-04).
// Nothing is written: the saved projections are read from Supabase read-only
// (psql, SUPABASE_DB_URL in .env.local) and the rosters from Sleeper's public
// API, and the same code the app runs (lib/projections/faceoff.ts) prints each
// league-week. For checking the app's rows, and for the February refit: every
// call the model and the consensus split, with what each said at the time.
//
//   npx jiti scripts/model/faceoff-check.ts <sleeper user id> [--season=2026]
//       [--weeks=10-12] [--leagues=3] [--calls] [--json=out.json]
//
//   --weeks    the weeks to face off (default: every finished week with saves)
//   --leagues  only the first N dynasty leagues (fewer Sleeper calls)
//   --calls    list every split call, the model's worst misses first
//   --json     also write every league-week's result to a file
//
// Sleeper calls: 2 (the league lists) + 1 a league (rosters) + 1 a league-week.
// ============================================================
import fs from "node:fs";
import {
  buildFaceoffBook, faceoffCalls, faceoffLeagueWeek, faceoffRecord, planFaceoffWeek, tallyCalls, FACEOFF_LAST_WEEK,
  type FaceoffActual, type FaceoffGame, type FaceoffModelRow, type FaceoffRunMeta, type FaceoffSnapMeta, type FaceoffSnapRow, type FaceoffWeekRow,
} from "../../lib/projections/faceoff";
import { isDynastyLeague } from "../../lib/helpers/leagueType";
import type { SleeperLeague, SleeperRoster } from "../../lib/types";
import { dbUrl, queryJson } from "./history";

const SLEEPER = "https://api.sleeper.app/v1";
const args = process.argv.slice(2);
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const sleeperUserId = args.find((a) => !a.startsWith("--"));
if (!sleeperUserId) {
  console.error("usage: npx jiti scripts/model/faceoff-check.ts <sleeper user id> [--season=2026] [--weeks=10-12] [--leagues=3] [--calls] [--json=out.json]");
  process.exit(1);
}
// The NFL season, not the calendar year: January and February belong to the season that started in September.
const season = Number(flag("season") ?? (new Date().getUTCMonth() >= 2 ? new Date().getUTCFullYear() : new Date().getUTCFullYear() - 1));
const weeksArg = flag("weeks");
const [weekFrom, weekTo] = weeksArg ? weeksArg.split("-").map(Number) : [1, FACEOFF_LAST_WEEK];
const leagueCap = Number(flag("leagues") ?? Infinity);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function sleeper<T>(path: string): Promise<T | null> {
  await sleep(150);
  const res = await fetch(`${SLEEPER}${path}`);
  return res.ok ? ((await res.json()) as T) : null;
}

interface Matchup { roster_id: number; starters?: Array<string | null>; players?: string[]; players_points?: Record<string, number | null> }

async function main() {
  const url = dbUrl();
  const q = <T,>(sql: string) => queryJson<T>(url, sql);
  const games = q<FaceoffGame & { week: number }>(`select coalesce(json_agg(g), '[]') from (select game_id, week, kickoff_at, home_team, away_team from nfl_games where season = ${season}) g`);
  const runs = q<FaceoffRunMeta & { week: number }>(`select coalesce(json_agg(r), '[]') from (select id, week, kind, taken_at from projection_model_runs where season = ${season} order by taken_at) r`);
  const snaps = q<FaceoffSnapMeta & { week: number }>(`select coalesce(json_agg(s), '[]') from (select id, week, kind, label, taken_at, sources from projection_snapshots where season = ${season} order by taken_at) s`);

  const all = (await sleeper<SleeperLeague[]>(`/user/${sleeperUserId}/leagues/nfl/${season}`)) ?? [];
  const leagues = all.filter(isDynastyLeague).slice(0, leagueCap);
  console.log(`${leagues.length} dynasty league${leagues.length === 1 ? "" : "s"} in ${season}`);
  const teams = new Map<string, { rosterId: number; taxi: Set<string> }>();
  for (const league of leagues) {
    const rosters = (await sleeper<SleeperRoster[]>(`/league/${league.league_id}/rosters`)) ?? [];
    const mine = rosters.find((r) => String(r.owner_id) === sleeperUserId || (r.co_owners ?? []).map(String).includes(sleeperUserId!));
    if (mine) teams.set(league.league_id, { rosterId: Number(mine.roster_id), taxi: new Set((mine.taxi ?? []).map(String)) });
  }

  const out: FaceoffWeekRow[] = [];
  const now = Date.now();
  for (let week = weekFrom; week <= (weekTo ?? weekFrom); week++) {
    const ofWeek = <T extends { week: number }>(list: T[]) => list.filter((x) => x.week === week);
    const plan = planFaceoffWeek(ofWeek(games), ofWeek(runs), ofWeek(snaps));
    if (!plan || now < plan.lastKickoff + 5 * 3600_000) continue;
    const inList = (ids: string[]) => ids.map((id) => `'${id}'`).join(",");
    const modelRows = q<FaceoffModelRow>(`select coalesce(json_agg(r), '[]') from (select run_id, sleeper_id, name, position, team, kickoff_at, stats, p_play from projection_model_rows where run_id in (${inList(plan.runIds)}) and sleeper_id is not null) r`);
    const snapRows = q<FaceoffSnapRow>(`select coalesce(json_agg(r), '[]') from (select snapshot_id, source, sleeper_id, name, position, team, fpts, stats from projection_snapshot_rows where snapshot_id in (${inList(plan.snapIds)}) and sleeper_id is not null) r`);
    const ruled = plan.kind === "live"
      ? q<{ id: string; ruled_out: Array<{ sleeperId?: string | null }> | null }>(`select coalesce(json_agg(r), '[]') from (select id, inputs->'ruledOut' as ruled_out from projection_model_runs where id in (${inList(plan.runIds)})) r`)
      : [];
    const actuals = q<FaceoffActual>(`select coalesce(json_agg(a), '[]') from (select sleeper_id, position, team, stats from nfl_weekly_actuals where season = ${season} and week = ${week}) a`);
    const book = buildFaceoffBook({
      plan, games: ofWeek(games), runs: ofWeek(runs), modelRows, snapRows, actuals,
      ruledOut: new Map(ruled.map((r) => [r.id, Array.isArray(r.ruled_out) ? r.ruled_out : []])),
    });
    const weekRows: FaceoffWeekRow[] = [];
    for (const league of leagues) {
      const team = teams.get(league.league_id);
      if (!team) continue;
      const matchups = (await sleeper<Matchup[]>(`/league/${league.league_id}/matchups/${week}`)) ?? [];
      const mine = matchups.find((m) => Number(m.roster_id) === team.rosterId);
      if (!mine?.players?.length) continue;
      const result = faceoffLeagueWeek(book, {
        slots: league.roster_positions ?? [], scoring: league.scoring_settings ?? {}, roster: mine.players, starters: mine.starters ?? [],
        points: mine.players_points, taxi: team.taxi,
      });
      if (result) weekRows.push({ leagueId: league.league_id, leagueName: league.name, season, week, kind: plan.kind, result });
    }
    out.push(...weekRows);
    const rec = faceoffRecord(weekRows);
    console.log(`week ${String(week).padStart(2)} ${plan.kind.padEnd(5)} ${plan.windows.length} kickoffs, ${plan.runIds.length} model save(s), ${plan.snapIds.length} outside save(s): `
      + `${rec.w}-${rec.l}-${rec.t} over ${rec.n} leagues, model ${rec.model.toFixed(1)} vs consensus ${rec.consensus.toFixed(1)} (${rec.gap >= 0 ? "+" : ""}${rec.gap.toFixed(1)}), yours ${rec.yours.toFixed(1)}, best ${rec.best.toFixed(1)}`);
  }

  for (const kind of ["live", "retro"] as const) {
    const rows = out.filter((r) => r.kind === kind);
    if (!rows.length) continue;
    const rec = faceoffRecord(rows);
    const calls = faceoffCalls(rows);
    const tally = tallyCalls(calls);
    console.log(`\n${kind.toUpperCase()}: ${rec.w}-${rec.l}-${rec.t} over ${rec.n} league-weeks (same lineup in ${rec.same}); model ${rec.model.toFixed(1)}, consensus ${rec.consensus.toFixed(1)}, `
      + `gap ${rec.gap.toFixed(1)} (${(rec.gap / rec.n).toFixed(2)} a league-week); yours ${rec.yours.toFixed(1)}, best ${rec.best.toFixed(1)}`);
    console.log(`  split calls: ${tally.won}-${tally.lost} of ${tally.n}, ${tally.gap.toFixed(1)} pts`);
    for (const why of ["chance", "no_line", "line", "empty"] as const) {
      const t = tallyCalls(calls.filter((c) => c.why === why));
      if (t.n) console.log(`    ${why.padEnd(8)} ${t.won}-${t.lost} of ${t.n}, ${t.gap.toFixed(1)} pts`);
    }
    for (const slot of [...new Set(calls.map((c) => c.slot))].sort()) {
      const t = tallyCalls(calls.filter((c) => c.slot === slot));
      console.log(`    ${slot.padEnd(8)} ${t.won}-${t.lost} of ${t.n}, ${t.gap.toFixed(1)} pts`);
    }
    if (args.includes("--calls")) {
      const said = (p: (typeof calls)[number]["m"]) => (!p ? "nobody" : `${p.name} ${p.pts.toFixed(1)} [model ${p.ml == null ? "no line" : `${p.me.toFixed(1)}${p.mp != null && p.mp < 1 ? ` = ${p.ml.toFixed(1)} x ${p.mp}` : ""}`}, consensus ${p.ce.toFixed(1)}]`);
      for (const c of [...calls].sort((a, b) => a.gap - b.gap)) {
        console.log(`  W${c.week} ${c.slot.padEnd(5)} ${c.gap >= 0 ? "+" : ""}${c.gap.toFixed(1).padStart(5)} ${c.why.padEnd(7)} model: ${said(c.m)} | consensus: ${said(c.c)} | ${c.leagues.length} league(s)`);
      }
    }
  }
  const json = flag("json");
  if (json) {
    fs.writeFileSync(json, JSON.stringify(out));
    console.log(`\nwrote ${out.length} league-weeks to ${json}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
