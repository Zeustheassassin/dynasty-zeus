// ============================================================
// Offline: the shipped player layer (lib/projections/models/playerLayer.json)
// on this season, which it has never seen (stage 5 of the 2026-11-29
// prediction-model plan).
// ============================================================
//   npx jiti scripts/model/player-layer-live.ts [season=2026] [--explain=8] [--core-too]
//
// The defense layer (stage 7) is in "alone" / "vegas" when the model has one,
// and "vegas_nodef" is the same model with the defense's inputs left out (not
// refit: the backtest's "no defense" is a refit, this is the same weights
// without the tilts), graded by report-card.ts as "M + V, no defense".
// Stage 8: the team layer reads its context (weather: the archive files for
// played games, .model-data/weather; the starting QB's profile with
// contextHistory.json for older seasons; the play-callers, built-in + the
// user's rows); "vegas_no8" is the same player layer on the stage-7 team
// layer (.model-data/backtest/teamLayer-stage7.json, saved from git before
// the refit), graded as "M + V, no stage 8".
//
// Reads nfl_player_games, nfl_team_games, nfl_games, nfl_depth_charts and
// nfl_pff_player_games for the season and the one before from Supabase,
// read-only (history.ts queryJson); PFF games the cron hasn't read yet come
// from the offline download (.model-data/pff) when it has them. The team layer (teamLayer.json) gives each offense's volume,
// alone and + Vegas; every played week is projected for the players who
// suited up, from their earlier games only, and written to
// .model-data/backtest/player-layer-<season>.json (the shape backtest.ts
// reads; report-card.ts grades it next to RotoWire and the other saved
// sources on Sleeper's real lines).
//
// Then the next week: who suits up = everyone who played in his team's last
// game, minus anyone ruled Out or Doubtful on that week's injury report (a
// stand-in until stage 9's availability model), with the reasons for the
// top `--explain` projections.
// Note: a played week's Vegas line is nflverse's last one (≈ closing).
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { computeLeagueFpts, DEFAULT_SCORING } from "../../lib/helpers/scoring";
import type { DepthChartRow, GameRow, PlayerGameRow, TeamGameRow } from "../../lib/nflverse/ingest";
import {
  buildObservations, depthTierIndex, explainProjection, missingTeammates, playedTeamGames, projectPlayers, startingQbs,
  teamGameKey, tierFor, tierKey, type PlayerLayerModel, type PlayerProjection, type TeamGameToProject, type TeamVolume,
} from "../../lib/projections/playerLayer";
import { defenseContext, defenseGamesFor, defenseIndex, opponentLookup } from "../../lib/projections/defenseLayer";
import { PFF_ROLE_REPORTS, pffRoleIndex, pffTeamKey, type PffRoleIndex, type PffRoleRow } from "../../lib/projections/pffRoles";
import { projectTeamGames, type TeamLayerModel, type TeamProjection } from "../../lib/projections/teamLayer";
import { BACKTEST_DIR, dbUrl, loadPffRoleRows, playerLayerFile, queryJson, writeJson, type PlayerLayerSeasonFile } from "./history";
import { buildTeamContexts } from "../../lib/projections/contextRun";
import { mergeCallerRows, PLAY_CALLER_SEED } from "../../lib/projections/playCallers";
import type { ContextHistory } from "../../lib/projections/teamContext";
import { archiveWeather, savedCallerRows } from "./contextData";

const args = process.argv.slice(2);
const [season = 2026] = args.filter((a) => /^\d{4}$/.test(a)).map(Number);
const EXPLAIN = Number(args.find((a) => a.startsWith("--explain="))?.slice("--explain=".length) ?? 8);
/** Also write + Vegas with the core split (no share regression), graded by report-card.ts as "M + V, core split". */
const CORE_TOO = args.includes("--core-too");
const MODELS = path.resolve(__dirname, "../../lib/projections/models");

const volumeOf = (p: TeamProjection | undefined): TeamVolume | null => {
  if (!p) return null;
  const v = p.values;
  if (v.dropbacks == null || v.designed_rushes == null) return null;
  return { dropbacks: v.dropbacks, designed_rushes: v.designed_rushes, pass_yd: v.pass_yd ?? 0, rush_yd: v.rush_yd ?? 0, pass_td: v.pass_td ?? 0, rush_td: v.rush_td ?? 0 };
};

interface InjuryRow { week: number; gsis_id: string; team: string | null; report_status: string | null }

interface PffDbRow { season: number; week: number; team: string | null; gsis_id: string | null; report: string; position: string | null; stats: Record<string, number> }

/**
 * PFF roles for the seasons: nfl_pff_player_games where the nfl-data cron has read the game, the offline download
 * (fetch-pff-history.ts) for team-weeks it hasn't reached yet (it reads the newest games first, so last season
 * comes last).
 */
function livePffRoles(url: string, seasons: readonly number[]): PffRoleIndex & { fromDb: number } {
  const list = seasons.join(", ");
  const reports = PFF_ROLE_REPORTS.map((r) => `'${r}'`).join(", ");
  const dbRows = queryJson<PffDbRow>(url, `select json_agg(p) from (select season, week, team, gsis_id, report, position, stats from nfl_pff_player_games where season in (${list}) and report in (${reports})) p`);
  const rows: PffRoleRow[] = dbRows.map((r) => ({ season: r.season, week: r.week, team: r.team, gsis: r.gsis_id, report: r.report, position: r.position, stats: r.stats }));
  const covered = new Set(rows.filter((r) => r.team).map((r) => pffTeamKey(r.season, r.week, r.team!)));
  const fromDb = covered.size;
  const ids = queryJson<{ gsis_id: string; pff_id: number }>(url, `select json_agg(i) from (select gsis_id, pff_id from nfl_player_ids where pff_id is not null) i`);
  const byPff = new Map(ids.map((i) => [i.pff_id, i.gsis_id]));
  for (const s of seasons) for (const r of loadPffRoleRows(s, byPff)) if (r.team && !covered.has(pffTeamKey(r.season, r.week, r.team))) rows.push(r);
  return { ...pffRoleIndex(rows), fromDb };
}

async function main() {
  const t0 = Date.now();
  const teamModel = JSON.parse(fs.readFileSync(path.join(MODELS, "teamLayer.json"), "utf8")) as TeamLayerModel;
  const model = JSON.parse(fs.readFileSync(path.join(MODELS, "playerLayer.json"), "utf8")) as PlayerLayerModel;
  const url = dbUrl();
  const seasons = `${season - 1}, ${season}`;
  const rows = queryJson<PlayerGameRow>(url, `select json_agg(p) from (select season, week, gsis_id, game_id, team, opponent, position, name, sleeper_id, offense_snaps, offense_pct, st_snaps, stats, usage from nfl_player_games where season in (${seasons})) p`);
  const games = queryJson<GameRow>(url, `select json_agg(g) from (select * from nfl_games where season in (${seasons})) g`);
  const teamRows = queryJson<TeamGameRow>(url, `select json_agg(t) from (select game_id, team, season, week, opponent, is_home, points_for, points_against, box, pbp from nfl_team_games where season in (${seasons})) t`);
  const charts = queryJson<DepthChartRow>(url, `select json_agg(c) from (select season, week, team, taken_at, chart from nfl_depth_charts where season in (${seasons})) c`);
  const pff = livePffRoles(url, [season - 1, season]);
  console.log(`${rows.length} player-games, ${games.length} games, ${charts.length} depth charts (${seasons}); PFF ${pff.teams.size} team-games (${pff.fromDb} from Supabase, the rest from .model-data/pff) · ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  const obs = buildObservations({ rows, charts, games, pff });
  const sleeperOf = new Map<string, string>();
  const nameOf = new Map<string, string>();
  const nflversePos = new Map<string, string>();
  for (const g of rows) {
    if (g.sleeper_id) sleeperOf.set(g.gsis_id, g.sleeper_id);
    if (g.name) nameOf.set(g.gsis_id, g.name);
    nflversePos.set(g.gsis_id, g.position);
  }
  const inSeason = (g: { season: number }) => g.season === season;
  // Stage 8: the team layer's context.
  const historyFile = path.join(MODELS, "contextHistory.json");
  const history = fs.existsSync(historyFile) ? (JSON.parse(fs.readFileSync(historyFile, "utf8")) as ContextHistory) : null;
  const weather = archiveWeather(games.filter(inSeason));
  const contexts = teamModel.context?.groups.length
    ? buildTeamContexts(teamModel.context, games, teamRows, rows, { history, callerRows: mergeCallerRows(PLAY_CALLER_SEED, savedCallerRows()), weather: weather.byGame })
    : null;
  if (contexts) console.log(`context: ${teamModel.context!.groups.join(", ")} · ${contexts.size} team-games, archive weather missing for ${weather.missing} outdoor games`);
  const team = {
    alone: new Map(projectTeamGames(teamModel, games, teamRows, inSeason, false, contexts).map((p) => [teamGameKey(p.gameId, p.team), p])),
    vegas: new Map(projectTeamGames(teamModel, games, teamRows, inSeason, true, contexts).map((p) => [teamGameKey(p.gameId, p.team), p])),
  };
  const stage7File = path.join(BACKTEST_DIR, "teamLayer-stage7.json");
  const stage7 = contexts && fs.existsSync(stage7File) ? (JSON.parse(fs.readFileSync(stage7File, "utf8")) as TeamLayerModel) : null;
  const teamNo8 = stage7 ? new Map(projectTeamGames(stage7, games, teamRows, inSeason, true).map((p) => [teamGameKey(p.gameId, p.team), p])) : null;

  // The defenses' games, this season and last (stage 7).
  const opponentOf = opponentLookup(games);
  const hook = model.defense
    ? defenseContext(model.defense, defenseIndex(defenseGamesFor(model, obs, opponentOf, (o) => o.season >= season - 1, pff.coverage)), opponentOf).hook
    : undefined;

  // Played weeks → the season file.
  const played = playedTeamGames(obs, inSeason);
  const file: PlayerLayerSeasonFile = { builtAt: new Date().toISOString(), season, trainedOn: model.trainedOn, variants: { alone: {}, vegas: {} } };
  const { shareFit: _drop, defense: _def, ...coreModel } = model;
  const runs = [
    { variant: "alone" as const, m: model, vegas: "alone" as const, hook }, { variant: "vegas" as const, m: model, vegas: "vegas" as const, hook },
    ...(hook ? [{ variant: "vegas_nodef" as const, m: model, vegas: "vegas" as const, hook: undefined }] : []),
    ...(CORE_TOO && model.shareFit ? [{ variant: "vegas_core" as const, m: coreModel as PlayerLayerModel, vegas: "vegas" as const, hook: undefined }] : []),
    ...(teamNo8 ? [{ variant: "vegas_no8" as const, m: model, vegas: "no8" as const, hook }] : []),
  ];
  const teamFor = (v: "alone" | "vegas" | "no8") => (v === "no8" ? teamNo8! : team[v]);
  let behind = 0;
  for (const run of runs) {
    const lines = projectPlayers(run.m, obs, played, (gameId, t) => volumeOf(teamFor(run.vegas).get(teamGameKey(gameId, t))), undefined, run.hook);
    const byWeek = (file.variants[run.variant] ??= {});
    for (const l of lines) {
      if (run.variant === "vegas" && l.pffBehind && l.pos !== "QB") behind++;
      const id = sleeperOf.get(l.id);
      if (id) (byWeek[String(l.week)] ??= {})[id] = l.stats;
    }
  }
  writeJson(playerLayerFile(season), file);
  const weeks = Object.keys(file.variants.vegas).map(Number).sort((a, b) => a - b);
  console.log(`Projected ${played.length} played team-games (weeks ${weeks[0]}–${weeks[weeks.length - 1]}) → ${path.relative(process.cwd(), playerLayerFile(season))}` +
    (model.shareFit?.tgt ? ` · ${behind} receiver-games split the core way (PFF behind on the offense's recent games)` : ""));

  // The next week.
  const ahead = games.filter((g) => g.season === season && !teamRows.some((t) => t.game_id === g.game_id));
  if (!ahead.length) return;
  const nextWeek = Math.min(...ahead.map((g) => g.week));
  const injuries = queryJson<InjuryRow>(url, `select json_agg(i) from (select week, gsis_id, team, report_status from nfl_injury_reports where season = ${season} and week = ${nextWeek}) i`);
  const ruledOut = new Set(injuries.filter((i) => i.report_status === "Out" || i.report_status === "Doubtful").map((i) => i.gsis_id));
  const tiers = depthTierIndex(charts);
  const starters = startingQbs(games);
  const lastGameOf = new Map<string, number>();
  for (const list of obs.values()) for (const o of list) if (o.season === season) lastGameOf.set(o.team, Math.max(lastGameOf.get(o.team) ?? 0, o.order));
  const toProject: TeamGameToProject[] = [];
  for (const g of ahead.filter((x) => x.week === nextWeek)) {
    for (const t of [g.home_team, g.away_team]) {
      const last = lastGameOf.get(t);
      const players: TeamGameToProject["players"] = [];
      for (const [id, list] of obs) {
        const o = list[list.length - 1];
        if (o.team !== t || o.order !== last || ruledOut.has(id)) continue;
        players.push({ id, pos: o.pos, tier: tierFor(id, o.pos, nflversePos.get(id) ?? o.pos, g.game_id, t, tiers.get(tierKey(season, nextWeek, t)), starters) });
      }
      toProject.push({ gameId: g.game_id, season, week: nextWeek, team: t, players });
    }
  }
  const volumeFor = (gameId: string, t: string) => {
    const v = team.vegas.get(teamGameKey(gameId, t));
    return v?.variant === "vegas" ? volumeOf(v) : volumeOf(team.alone.get(teamGameKey(gameId, t)));
  };
  const next = projectPlayers(model, obs, toProject, volumeFor, undefined, hook);
  const fpts = (p: PlayerProjection) => computeLeagueFpts(p.stats, DEFAULT_SCORING, p.pos);
  next.sort((a, b) => fpts(b) - fpts(a));
  const out: string[] = [`Week ${nextWeek} (${ruledOut.size} ruled Out / Doubtful on the report so far; everyone else from his team's last game suits up)`];
  const byGame = new Map(toProject.map((g) => [teamGameKey(g.gameId, g.team), g]));
  for (const p of next.slice(0, EXPLAIN)) {
    const g = byGame.get(teamGameKey(p.gameId, p.team))!;
    const vegas = team.vegas.get(teamGameKey(p.gameId, p.team))?.variant === "vegas";
    out.push("", `${nameOf.get(p.id) ?? p.id} (${p.pos} ${p.team}) ${fpts(p).toFixed(1)} pts · ${Object.entries(p.stats).map(([k, v]) => `${k} ${v}`).join(", ")}`);
    for (const line of explainProjection({
      model, projection: p, history: obs.get(p.id), volume: volumeFor(p.gameId, p.team)!, volumeLabel: vegas ? "model + Vegas" : "model alone",
      missing: missingTeammates(model, obs, g), nameOf: (id) => nameOf.get(id) ?? null,
    })) out.push(`  · ${line}`);
  }
  const text = out.join("\n");
  console.log("\n" + text);
  fs.writeFileSync(path.join(BACKTEST_DIR, `player-layer-live-${season}.md`), "```\n" + text + "\n```\n");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
