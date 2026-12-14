// ============================================================
// Offline: the cron's outlook step on the live tables, without saving
// (stage 14 of the 2026-11-29 prediction-model plan). Reads Supabase
// read-only (psql) and Sleeper's player directory, runs the same code as
// app/api/cron/projection-model step 4 (rest of season + next season), and
// prints what the Projections Hub's two tabs will show, with how long each
// part took.
// ============================================================
//   npx jiti scripts/model/outlook-live.ts [season=2026] [--top=12] [--player=<name part>] [--as-of=2027-02-20] [--preseason] [--next-model=<file>]
//
// --next-model reads another next-season model file in place of the shipped
// one (a before / after on today's rows: D3, 2026-12-13); --dump-next=<file>
// writes each next-season row's name, position, team, points a game, games
// and season total (DEFAULT_SCORING) as JSON, to compare two runs.
//
// --chart reads the user's saved depth chart for next season (user_depth_charts, the account the cron reads) into
// next season's rosters and rookies arriving, as the cron does; --tie-adds (with --chart, D8c of the 12/13 depth
// chart picks plan) first ties each of his round-only draft adds to the pick its team holds in that round (the
// earliest not already called), in memory only, for a before / after of reading an add at its pick's number.
//
// --as-of moves only the roster clock (stage 15: a deal that ends with the
// season reads as gone from the day after the Super Bowl); --preseason reads
// an unsigned veteran as having no line.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { DEFAULT_SCORING } from "../../lib/helpers/scoring";
import type { DepthChartRow, GameRow, PlayerGameRow, TeamGameRow } from "../../lib/nflverse/ingest";
import type { AvailabilityModel } from "../../lib/projections/availability";
import { playerDurabilityTag } from "../../lib/projections/durability";
import { liveTeamGames, prepareModel, projectWeek, withLiveStarters, type DirectoryPlayer, type ReportDetail } from "../../lib/projections/modelRun";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NflContractRow } from "../../lib/nflContracts";
import type { ContractOverrides } from "../../lib/contractSituation";
import { loadContractSituation } from "../../lib/server/contractSituation";
import { isReserveStatus, projectNextSeasonRows, type NextSeasonModel } from "../../lib/projections/nextSeason";
import { freeAgentsAssumedGone, superBowlDate } from "../../lib/projections/offseason";
import { buildRosterFacts, loadDepthChart } from "../../lib/server/nextSeasonRoster";
import { parseDraft, pickChoice, pickKey, roundBucket, tieAdd, type DepthChartDoc } from "../../lib/depthChartBuilder";
import { pickIndex, pickRefLabel } from "../../lib/depthChartPicks";
import { readChart, teamCode } from "../../lib/projections/depthChartRead";
import { ROOM_POSITIONS } from "../../lib/nflRooms";
import { FINISH_CUTS, nextSeasonSummary, PLAYOFF_WEEKS, rosSummary, simulateFinish, type SeasonSimModel } from "../../lib/projections/outlook";
import { PFF_ROLE_REPORTS, pffRoleIndex, pffTeamKey, type PffRoleRow } from "../../lib/projections/pffRoles";
import { mergeCallerRows, PLAY_CALLER_SEED } from "../../lib/projections/playCallers";
import { MODEL_POSITIONS, modelPosition, type PlayerLayerModel } from "../../lib/projections/playerLayer";
import { projectRestOfSeason } from "../../lib/projections/restOfSeason";
import type { ContextHistory } from "../../lib/projections/teamContext";
import type { TeamLayerModel } from "../../lib/projections/teamLayer";
import { archiveWeather, savedCallerRows } from "./contextData";
import { dbUrl, loadPffRoleRows, queryJson } from "./history";

const args = process.argv.slice(2);
const [season = 2026] = args.filter((a) => /^\d{4}$/.test(a)).map(Number);
const TOP = Number(args.find((a) => a.startsWith("--top="))?.slice("--top=".length) ?? 12);
const PLAYER = args.find((a) => a.startsWith("--player="))?.slice("--player=".length).toLowerCase() ?? null;
const AS_OF = args.find((a) => a.startsWith("--as-of="))?.slice("--as-of=".length) ?? null;
const PRESEASON = args.includes("--preseason");
const CHART = args.includes("--chart");
const TIE_ADDS = args.includes("--tie-adds");
const MODELS = path.resolve(__dirname, "../../lib/projections/models");
const read = <T>(name: string) => JSON.parse(fs.readFileSync(path.join(MODELS, name), "utf8")) as T;

interface PffDbRow { season: number; week: number; team: string | null; gsis_id: string | null; report: string; position: string | null; stats: Record<string, number> }

async function main() {
  const t0 = Date.now();
  const url = dbUrl();
  const seasons = `${season - 1}, ${season}`;
  const rows = queryJson<PlayerGameRow>(url, `select json_agg(p) from (select season, week, gsis_id, game_id, team, opponent, position, name, sleeper_id, offense_snaps, offense_pct, st_snaps, stats, usage from nfl_player_games where season in (${seasons})) p`);
  const games = queryJson<GameRow>(url, `select json_agg(g) from (select * from nfl_games where season in (${seasons})) g`);
  const teamRows = queryJson<TeamGameRow>(url, `select json_agg(t) from (select game_id, team, season, week, opponent, is_home, points_for, points_against, box, pbp from nfl_team_games where season in (${seasons})) t`);
  const charts = queryJson<DepthChartRow>(url, `select json_agg(c) from (select season, week, team, taken_at, chart from nfl_depth_charts where season in (${seasons})) c`);
  const ids = queryJson<{ gsis_id: string; sleeper_id: string | null; pff_id: number | null }>(url, `select json_agg(i) from (select gsis_id, sleeper_id, pff_id from nfl_player_ids) i`);
  const reports = PFF_ROLE_REPORTS.map((r) => `'${r}'`).join(", ");
  const pffDb = queryJson<PffDbRow>(url, `select json_agg(p) from (select season, week, team, gsis_id, report, position, stats from nfl_pff_player_games where season in (${seasons}) and report in (${reports})) p`);
  const pffRows: PffRoleRow[] = pffDb.map((r) => ({ season: r.season, week: r.week, team: r.team, gsis: r.gsis_id, report: r.report, position: r.position, stats: r.stats }));
  const covered = new Set(pffRows.filter((r) => r.team).map((r) => pffTeamKey(r.season, r.week, r.team!)));
  const byPff = new Map(ids.filter((i) => i.pff_id != null).map((i) => [i.pff_id!, i.gsis_id]));
  // Draft picks, for players coming off a rookie season (the next-season line reads them).
  const pickOf = new Map(queryJson<{ gsis_id: string; draft_number: number | null }>(url, `select json_agg(i) from (select gsis_id, draft_number from nfl_player_ids where draft_number is not null) i`).map((i) => [i.gsis_id, i.draft_number]));
  // Rookie seasons, as the cron reads them (who is coming off a rookie year, and this season's early picks).
  const rookieYearOf = new Map(queryJson<{ gsis_id: string; rookie_year: number | null }>(url, `select json_agg(i) from (select gsis_id, rookie_year from nfl_player_ids where rookie_year is not null) i`).map((i) => [i.gsis_id, i.rookie_year]));
  for (const s of [season - 1, season]) for (const r of loadPffRoleRows(s, byPff)) if (r.team && !covered.has(pffTeamKey(r.season, r.week, r.team))) pffRows.push(r);
  const weather = archiveWeather(games.filter((g) => g.season === season)).byGame;
  console.log(`${rows.length} player-games, ${games.length} games · ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  const t1 = Date.now();
  const pffIndex = pffRoleIndex(pffRows);
  const ctx = prepareModel(read<TeamLayerModel>("teamLayer.json"), read<PlayerLayerModel>("playerLayer.json"), {
    season, rows, games, teamRows, charts, pff: pffIndex, ids,
    context: { history: read<ContextHistory>("contextHistory.json"), callerRows: mergeCallerRows(PLAY_CALLER_SEED, savedCallerRows()), weather },
  });
  const availability = read<AvailabilityModel>("availability.json");
  const sim = read<SeasonSimModel>("seasonSim.json");
  const nextFile = args.find((a) => a.startsWith("--next-model="))?.slice("--next-model=".length);
  const nextModel = nextFile ? (JSON.parse(fs.readFileSync(nextFile, "utf8")) as NextSeasonModel) : read<NextSeasonModel>("nextSeason.json");
  console.log(`model prepared · ${((Date.now() - t1) / 1000).toFixed(1)} s`);

  // Sleeper's directory (public), trimmed the way the cron's is.
  const raw = (await (await fetch("https://api.sleeper.app/v1/players/nfl")).json()) as Record<string, Record<string, unknown>>;
  const now = Date.now();
  const directory: Record<string, DirectoryPlayer & { years_exp: number | null; active: boolean | null }> = {};
  for (const [id, p] of Object.entries(raw)) {
    const birth = typeof p.birth_date === "string" ? Date.parse(p.birth_date) : NaN;
    directory[id] = {
      active: typeof p.active === "boolean" ? p.active : null,
      team: (p.team as string) ?? null, injury_status: typeof p.injury_status === "string" && p.injury_status ? p.injury_status : null, full_name: (p.full_name as string) ?? null,
      age: Number.isFinite(birth) ? (now - birth) / (365.25 * 86400_000) : typeof p.age === "number" ? p.age : null,
      years_exp: typeof p.years_exp === "number" ? p.years_exp : null,
    };
  }

  const played = new Set(teamRows.filter((t) => t.season === season).map((t) => t.game_id));
  const ahead = games.filter((g) => g.season === season && !played.has(g.game_id) && g.kickoff_at != null && Date.parse(g.kickoff_at) > now);
  if (ahead.length) {
    const week = Math.min(...ahead.map((g) => g.week));
    const reportRows = (w: number) => queryJson<{ gsis_id: string } & ReportDetail>(url,
      `select json_agg(i) from (select gsis_id, report_status, practice_status, report_primary, practice_primary from nfl_injury_reports where season = ${season} and week = ${w}) i`);
    const report = new Map(reportRows(week).map(({ gsis_id, ...r }) => [gsis_id, r]));
    const lastReport = new Map(reportRows(week - 1).map((r) => [r.gsis_id, r.report_status]));
    const t2 = Date.now();
    const weekGames = ahead.filter((g) => g.week === week).map((g) => ({ gameId: g.game_id, home: g.home_team, away: g.away_team }));
    const live = liveTeamGames(ctx, { week, games: weekGames, directory, report, availability, lastReport });
    const current = projectWeek(withLiveStarters(ctx, live.toProject).ctx, live.toProject, { reasons: false, availability: live.availability }).players;
    const ros = projectRestOfSeason(ctx, {
      week, directory, report, lastReport, availability, current, scale: sim.scale ?? null, qbJob: sim.qbJob ?? null,
      tagOf: (gsis) => { const sid = ctx.sleeperOf.get(gsis); return sid ? playerDurabilityTag(sid, season) : null; },
    });
    const bytes = Buffer.byteLength(JSON.stringify(ros.rows.map((r) => ({ weeks: r.weeks, played: r.played }))));
    console.log(`\nRest of season as of week ${week}: ${ros.rows.length} players, ${ros.info.teamGames} team-games ahead, ${ros.info.flips} flips · this week ${((Date.now() - t2 - ros.info.ms) / 1000).toFixed(1)} s + later weeks ${(ros.info.ms / 1000).toFixed(1)} s · ${(bytes / 1024).toFixed(0)} KB to save`);
    const t3 = Date.now();
    const odds = simulateFinish(ros.rows, DEFAULT_SCORING, sim);
    const playoffOdds = simulateFinish(ros.rows, DEFAULT_SCORING, sim, { weeks: PLAYOFF_WEEKS });
    console.log(`finish odds simulated (season and playoff weeks) · ${((Date.now() - t3) / 1000).toFixed(2)} s`);
    const pct = (x: number | undefined) => (x == null ? "  –" : `${Math.round(100 * x)}%`.padStart(4));
    for (const P of MODEL_POSITIONS) {
      const list = ros.rows.filter((r) => r.pos === P).map((r) => ({ r, s: rosSummary(r, DEFAULT_SCORING) })).sort((a, b) => b.s.total - a.s.total);
      console.log(`\n${P}  ${"player".padEnd(22)} tm   games   ppg  to come  wks ${PLAYOFF_WEEKS.join("–")}   sched  season  finish  ${FINISH_CUTS.map((c) => `top${c}`.padStart(5)).join(" ")}   playoff-weeks top12`);
      for (const { r, s } of list.slice(0, TOP)) {
        const o = odds.get(r.gsis), po = playoffOdds.get(r.gsis);
        console.log(`    ${(r.name ?? r.gsis).slice(0, 22).padEnd(22)} ${(r.team ?? "–").padEnd(4)} ${s.games.toFixed(1).padStart(5)} ${s.ppg.toFixed(1).padStart(5)} ${s.total.toFixed(0).padStart(8)} ${s.playoffTotal.toFixed(0).padStart(10)}  ${(s.sos == null ? "–" : s.sos.toFixed(2)).padStart(6)} ${s.season.toFixed(0).padStart(7)}  ${String(o?.medianRank ?? "–").padStart(6)}  ${FINISH_CUTS.map((_, c) => pct(o?.top[c]).padStart(5)).join(" ")}   ${pct(po?.top[1])}`);
      }
    }
    if (PLAYER) {
      for (const r of ros.rows.filter((x) => (x.name ?? "").toLowerCase().includes(PLAYER))) {
        console.log(`\n${r.name} (${r.pos}, ${r.team}) · so far ${r.played?.g ?? 0} games`);
        for (const w of r.weeks) console.log(`  wk ${String(w.w).padStart(2)} vs ${(w.opp ?? "–").padEnd(3)} plays ${Math.round(100 * w.p)}% · ${rosSummary({ ...r, weeks: [w] }, DEFAULT_SCORING).ppg.toFixed(1)} pts · matchup ${w.mu == null ? "–" : w.mu.toFixed(2)}`);
      }
    }
  } else console.log("\nNo games ahead this season: next season only");

  const t4 = Date.now();
  const september = Date.parse(`${season + 1}-09-01T00:00:00Z`);
  // Stage 15: next season's rosters (contracts, the user's calls, Sleeper's teams), read the way the cron does.
  const clockNow = AS_OF ? Date.parse(`${AS_OF}T12:00:00Z`) : now;
  // The contract situation through the cron's own loader; its one table read (active nfl_contracts, paged) answered from psql.
  const contracts = queryJson<NflContractRow>(url, `select json_agg(c) from (select * from nfl_contracts where is_active order by otc_id) c`);
  const page = { range: async (from: number, to: number) => ({ data: contracts.slice(from, to + 1), error: null }) };
  const contractsDb = { from: () => ({ select: () => ({ eq: () => ({ order: () => page }) }) }) } as unknown as SupabaseClient;
  const situation = await loadContractSituation(contractsDb, new Date(clockNow)).catch((err) => { console.log(`contract situation not read: ${String(err)}`); return null; });
  if (situation?.notes.length) console.log(`contract situation notes: ${situation.notes.join(" · ")}`);
  const overrides = queryJson<{ overrides: ContractOverrides | null }>(url, `select json_agg(o) from (select overrides from nfl_contract_overrides) o`).map((r) => r.overrides ?? {});
  // His chart, chosen as the cron chooses (loadDepthChart), its one read answered from psql.
  let chartDoc: DepthChartDoc | null = null;
  if (CHART) {
    const chartRows = queryJson<{ user_id: string; day: string; chart: unknown }>(url, `select json_agg(c) from (select user_id, day, chart from user_depth_charts where season = ${season + 1} order by day desc limit 2000) c`);
    const chartDb = { from: () => ({ select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: chartRows, error: null }) }) }) }) }) } as unknown as SupabaseClient;
    const loaded = await loadDepthChart(chartDb, season + 1);
    chartDoc = loaded.doc;
    console.log(`\nDepth chart: ${loaded.day ?? "none saved"}${loaded.notes.length ? ` · ${loaded.notes.join(" · ")}` : ""}`);
  }
  const picksNow = pickIndex(situation, season + 1);
  if (chartDoc && TIE_ADDS) {
    for (const [team, rooms] of Object.entries(chartDoc.rooms)) {
      for (const pos of ROOM_POSITIONS) {
        for (const e of rooms[pos] ?? []) {
          const d = parseDraft(e);
          if (!d || d.pick) continue;
          const open = [...picksNow.values()].filter((x) => x.holder === Number(team) && roundBucket(x.slot.round) === d.round && pickChoice(chartDoc!, x.slot) == null)
            .sort((a, b) => (a.slot.overall ?? 999) - (b.slot.overall ?? 999));
          if (!open.length) { console.log(`    ${teamCode(Number(team))} ${pos} ${e}: the team holds no open pick in that round, left by round`); continue; }
          const at = open[0];
          chartDoc = tieAdd(chartDoc!, Number(team), pos, chartDoc!.rooms[team][pos]!, e, { round: at.slot.round, original: at.slot.original });
          console.log(`    tied ${teamCode(Number(team))} ${pos} ${e} → ${pickRefLabel(at.slot, at)}`);
        }
      }
    }
  }
  const roster = buildRosterFacts({ situation, overrides, directory, season, chart: chartDoc });
  const chartRead = chartDoc ? readChart({
    doc: chartDoc, picks: [],
    teamOf: (sid) => { const f = roster.facts("", sid); return f.call === "goes" || f.teamNow === null ? f.to ?? null : f.teamNow ?? null; },
    pickAt: (p) => { const at = picksNow.get(pickKey(p)); return at ? { holder: at.holder, overall: at.slot.overall } : null; },
  }) : undefined;
  if (chartDoc && chartRead) {
    console.log(`Chart read: ${JSON.stringify(chartRead.summary)}`);
    for (const team of Object.keys(chartDoc.rooms)) for (const pos of ROOM_POSITIONS) {
      const code = teamCode(Number(team));
      const rk = chartRead.rookiesIn(code, pos);
      if (rk) console.log(`    rookies in ${code} ${pos}: ${rk.label} = capital ${rk.capital.toFixed(3)}`);
    }
  }
  const assumeGone = freeAgentsAssumedGone(clockNow, season);
  console.log(`\nRosters as of ${new Date(clockNow).toISOString().slice(0, 10)} (Super Bowl ${new Date(superBowlDate(season)).toISOString().slice(0, 10)}): contract read for ${situation?.season ?? "–"}, ${roster.summary.reads} deals ending (${roster.summary.leaves} read as leaving), ${roster.summary.calls} of your calls · leavers read as gone: ${assumeGone ? "yes" : "not yet"}${PRESEASON ? " · preseason" : ""}`);
  const next = projectNextSeasonRows(nextModel, {
    roster: { pff: pffIndex, facts: roster.facts, clock: { assumeGone, preseason: PRESEASON }, ...(chartRead ? { chart: chartRead } : {}) },
    season, rows, modelPosition, yearsToSeptember: (september - now) / (365.25 * 86400_000),
    who: (gsis) => {
      const sid = ctx.sleeperOf.get(gsis) ?? null;
      const d = sid ? directory[sid] : null;
      return {
        sleeperId: sid, name: ctx.nameOf.get(gsis) ?? d?.full_name ?? null, team: d?.team ?? null, age: d?.age ?? null,
        exp: rookieYearOf.get(gsis) != null ? Math.max(0, season - rookieYearOf.get(gsis)!) : d?.years_exp ?? null,
        pick: pickOf.get(gsis) ?? null, reserve: isReserveStatus(d?.injury_status),
      };
    },
    unplayed: [...rookieYearOf].flatMap(([gsis, year]) => {
      const pick = pickOf.get(gsis), sid = ctx.sleeperOf.get(gsis);
      const position = sid ? (directory[sid] as { position?: string | null } | undefined)?.position : null;
      return year === season && pick != null && pick >= 1 && pick <= 64 && position ? [{ gsis, position }] : [];
    }),
  });
  console.log(`\nNext season (${season + 1}): ${next.length} veterans · ${((Date.now() - t4) / 1000).toFixed(2)} s · ${(Buffer.byteLength(JSON.stringify(next)) / 1024).toFixed(0)} KB to save`);
  const dump = args.find((a) => a.startsWith("--dump-next="))?.slice("--dump-next=".length);
  if (dump) fs.writeFileSync(dump, JSON.stringify(next.map((r) => { const s = nextSeasonSummary(r, DEFAULT_SCORING); return { gsis: r.gsis, name: r.name, pos: r.pos, team: r.team, ppg: s.ppg, games: r.games, total: s.total }; })));
  const counts: Record<string, number> = {};
  for (const r of next) counts[r.status ?? "none"] = (counts[r.status ?? "none"] ?? 0) + 1;
  console.log(`By roster status: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(" · ")}`);
  const changed = next.filter((r) => r.status && r.status !== "same").map((r) => ({ r, s: nextSeasonSummary(r, DEFAULT_SCORING) })).sort((a, b) => b.s.total - a.s.total);
  for (const { r, s } of changed.slice(0, 40)) {
    console.log(`    ${(r.status ?? "").padEnd(9)} ${r.pos} ${(r.name ?? r.gsis).slice(0, 22).padEnd(22)} ${(r.from ?? "").padEnd(3)} to ${(r.team ?? "–").padEnd(4)} ${s.basePpg.toFixed(1).padStart(5)} now, ${s.ppg.toFixed(1).padStart(5)} next`);
  }
  // Veterans who lost the season (startup draft plan M1): read from the season before, with their rank at the position.
  const lostRows = next.filter((r) => r.lost).map((r) => ({ r, s: nextSeasonSummary(r, DEFAULT_SCORING) })).sort((a, b) => b.s.total - a.s.total);
  console.log(`\nLost seasons read from ${season - 1}: ${lostRows.length}`);
  for (const { r, s } of lostRows) {
    const rank = 1 + next.filter((o) => o.pos === r.pos && nextSeasonSummary(o, DEFAULT_SCORING).total > s.total).length;
    console.log(`    ${`${r.pos}${rank}`.padEnd(6)} ${(r.name ?? r.gsis).slice(0, 22).padEnd(22)} ${(r.team ?? "–").padEnd(4)} age ${(r.age == null ? "–" : r.age.toFixed(0)).padStart(2)} · ${r.baseGames} g this season · ${r.prev ? `${r.prev.ppg.toFixed(1)} × ${r.prev.games} last season` : "no last season"} · next ${s.ppg.toFixed(1)} × ${s.games.toFixed(1)} = ${s.total.toFixed(0)}`);
  }
  for (const P of MODEL_POSITIONS) {
    const list = next.filter((r) => r.pos === P).map((r) => ({ r, s: nextSeasonSummary(r, DEFAULT_SCORING) })).sort((a, b) => b.s.total - a.s.total);
    console.log(`\n${P}  ${"player".padEnd(22)} tm   age   this season   next ppg  games  total`);
    for (const { r, s } of list.slice(0, TOP)) {
      console.log(`    ${(r.name ?? r.gsis).slice(0, 22).padEnd(22)} ${(r.team ?? "–").padEnd(4)} ${(r.age == null ? "–" : r.age.toFixed(0)).padStart(3)} ${`${s.basePpg.toFixed(1)} / ${r.baseGames} g`.padStart(13)} ${s.ppg.toFixed(1).padStart(9)} ${s.games.toFixed(1).padStart(6)} ${s.total.toFixed(0).padStart(6)}`);
    }
  }
  if (PLAYER) for (const r of next.filter((x) => (x.name ?? "").toLowerCase().includes(PLAYER))) { const sum = nextSeasonSummary(r, DEFAULT_SCORING); console.log(`
${r.name}: next season ${sum.ppg.toFixed(1)} a game × ${sum.games.toFixed(1)} games = ${sum.total.toFixed(0)} · ${r.why.join(" · ")}`); }
  console.log(`\n${((Date.now() - t0) / 1000).toFixed(1)} s in all`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
