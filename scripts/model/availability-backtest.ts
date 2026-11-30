// ============================================================
// Offline: the availability model in the backtest (stage 9). The player
// layer's season files grade "who suits up" = who played (RotoWire's final
// number is post-inactives too). This projects each fold's weeks the way the
// live run would have, from the history, and adds four variants to
// .model-data/backtest/player-layer-<S>.json for backtest.ts to grade:
//   vegas_pre_rule  before the inactives, the stage-6 rule (Questionable
//                   plays, Doubtful / Out / IR don't): the live run until now
//   vegas_pre       before the inactives, the availability model: chances to
//                   play, lines given he plays mixed over who else might sit,
//                   usage when he plays
//   vegas_post      after the inactives (nflverse's weekly roster INA = the
//                   inactive list): inactive out, everyone else active
//   vegas_usage     who played (the oracle) + the usage multipliers only
// ============================================================
//   npx jiti scripts/model/availability-backtest.ts [firstTest=2022] [lastTest=2025]
//
// Each fold's availability model is fit on the seasons before it (the usage
// multipliers leave the test season out of the 2022–2025 held-out
// projections they're read from); its player model is the fold's
// (player-layer-model-<S>.json, fit-player-layer.ts) and its team layer the
// fold's, rebuilt from fit-team-layer.ts's saved choices. History stands in
// for Sleeper: the directory is the week's roster status (active / inactive
// = on the team, IR = "IR", cut / practice squad = no team), the report is
// nflverse's. The team layer still reads each game's real starting QB (its
// context group) and the closing line, as in the other variants; the player
// layer's QB tier doesn't (the week's starters are blanked).
// ============================================================

import fs from "node:fs";
import path from "node:path";
import type { AvailabilityModel } from "../../lib/projections/availability";
import { defenseGamesFor, defenseIndex, opponentLookup } from "../../lib/projections/defenseLayer";
import {
  liveTeamGames, projectWeek, type DirectoryPlayer, type LiveWeekInput, type ModelContext, type ReportDetail,
} from "../../lib/projections/modelRun";
import { pffRoleIndex } from "../../lib/projections/pffRoles";
import {
  buildObservations, depthTierIndex, playedTeamGames, startingQbs, teamGameKey, teamHistoryIndex, type PlayerLayerModel,
} from "../../lib/projections/playerLayer";
import { projectTeamGames, type TeamProjection } from "../../lib/projections/teamLayer";
import { CONTEXT_GROUPS, type ContextGroup } from "../../lib/projections/teamContext";
import {
  BACKTEST_DIR, HISTORY_FROM, loadDepthCharts, loadGames, loadPffRoleRows, loadPlayerGames, loadTeamGames,
  pffIdIndex, playerLayerFile, rollingFolds, writeJson, type PlayerLayerSeasonFile,
} from "./history";
import { buildTeamLayerModel, prepare as prepareTeam, type Choice } from "./teamLayerFit";
import { offlineContext } from "./contextData";
import { activeRates, designationTable, fitPost, fitPre, seasonData, usageModel, usageRows, type SeasonData } from "./fit-availability";

const args = process.argv.slice(2);
const [firstTest = 2022, lastTest = 2025] = args.filter((a) => /^\d{4}$/.test(a)).map(Number);
const GROUPS: ContextGroup[] = ["weather", "qb"];
const VARIANTS = ["vegas_pre_rule", "vegas_pre", "vegas_post", "vegas_usage"] as const;

const round4 = (x: number) => Math.round(x * 10000) / 10000;

/** The fold's availability model: the chance to play fit on the seasons before, usage leaving the test season out. */
function foldAvailability(data: readonly SeasonData[], train: readonly number[], test: number, usage: ReturnType<typeof usageRows>): AvailabilityModel {
  const obs = data.filter((d) => train.includes(d.season)).flatMap((d) => d.obs);
  const pre = fitPre(obs);
  return {
    builtAt: new Date().toISOString(), trainedOn: [...train],
    pre: { intercept: pre.fit.intercept, features: pre.fit.features, coef: pre.fit.coef }, outRate: round4(pre.outRate), doubtfulRate: round4(pre.doubtfulRate),
    active: activeRates(obs), post: fitPost(obs), usage: usageModel(usage.filter((r) => r.season !== test)), designation: designationTable(obs),
    missAhead: { QB: [0.05], RB: [0.05], WR: [0.05], TE: [0.05] }, ageLift: { QB: [1], RB: [1], WR: [1], TE: [1] }, returnHazard: {},
    durability: { edges: [0.08, 0.2], lift: { durable: 1, some: 1, often: 1 } },
  };
}

async function main() {
  const t0 = Date.now();
  const seasons: number[] = [];
  for (let s = HISTORY_FROM; s <= lastTest; s++) seasons.push(s);
  const data = seasons.map(seasonData);
  const usage = usageRows(data);
  const rows = seasons.flatMap(loadPlayerGames);
  const games = seasons.flatMap(loadGames);
  const charts = seasons.flatMap(loadDepthCharts);
  const teamRows = seasons.flatMap(loadTeamGames);
  const byPff = pffIdIndex(seasons);
  const pff = pffRoleIndex(seasons.flatMap((s) => loadPffRoleRows(s, byPff)));
  const obs = buildObservations({ rows, charts, games, pff });
  const index = teamHistoryIndex(obs);
  const tiers = depthTierIndex(charts);
  const opponentOf = opponentLookup(games);
  const sleeperOf = new Map<string, string>(), nameOf = new Map<string, string>(), nflversePos = new Map<string, string>();
  for (const g of rows) {
    if (g.sleeper_id) sleeperOf.set(g.gsis_id, g.sleeper_id);
    if (g.name) nameOf.set(g.gsis_id, g.name);
    nflversePos.set(g.gsis_id, g.position);
  }
  const context = offlineContext({ games, teamRows, playerRows: rows, groups: GROUPS });
  const teamP = prepareTeam(seasons, context, GROUPS);
  const choicesFile = JSON.parse(fs.readFileSync(path.join(BACKTEST_DIR, "team-layer-2022-2025.json"), "utf8")) as { foldChoices: Record<string, Record<string, Record<"alone" | "vegas", Choice[]>>> };
  const label = GROUPS.join(" + ");
  console.log(`history loaded · ${((Date.now() - t0) / 1000).toFixed(1)} s · context groups ${CONTEXT_GROUPS.filter((g) => GROUPS.includes(g)).join(", ")}`);

  const summary: string[] = [];
  for (const fold of rollingFolds(firstTest, lastTest)) {
    const S = fold.test;
    const t1 = Date.now();
    const file = playerLayerFile(S);
    const modelFile = path.join(BACKTEST_DIR, `player-layer-model-${S}.json`);
    if (!fs.existsSync(file) || !fs.existsSync(modelFile)) throw new Error(`run fit-player-layer.ts first (${S})`);
    const season = JSON.parse(fs.readFileSync(file, "utf8")) as PlayerLayerSeasonFile;
    const model = JSON.parse(fs.readFileSync(modelFile, "utf8")) as PlayerLayerModel;
    const choices = choicesFile.foldChoices[label]?.[String(S)];
    if (!choices) throw new Error(`no saved team-layer choices for "${label}" ${S} (run fit-team-layer.ts)`);
    const teamModel = buildTeamLayerModel(teamP, fold.train, choices);
    const inSeason = (g: { season: number }) => g.season === S;
    const keyed = (list: TeamProjection[]) => new Map(list.map((p) => [teamGameKey(p.gameId, p.team), p]));
    const team = {
      alone: keyed(projectTeamGames(teamModel, games, teamRows, inSeason, false, context.byGame)),
      vegas: keyed(projectTeamGames(teamModel, games, teamRows, inSeason, true, context.byGame)),
    };
    const avail = foldAvailability(data, fold.train, S, usage);
    const d = data.find((x) => x.season === S)!;
    const base: ModelContext = {
      season: S, teamModel, model, games, obs, index, tiers, starters: startingQbs(games), sleeperOf, nameOf, nflversePos, team,
      defense: model.defense ? { index: defenseIndex(defenseGamesFor(model, obs, opponentOf, (o) => o.season <= S, pff.coverage)), opponentOf } : null,
      teamContexts: null, inputs: { season: S, rows, games, teamRows, charts, pff, ids: [] },
    };
    const out: Record<(typeof VARIANTS)[number], Record<string, Record<string, Record<string, number>>>> = {
      vegas_pre_rule: {}, vegas_pre: {}, vegas_post: {}, vegas_usage: {},
    };
    const counts = { flips: 0, uncertain: 0, ruledOutPre: 0, ruledOutRule: 0 };
    const weeks = [...new Set(games.filter(inSeason).map((g) => g.week))].sort((a, b) => a - b);
    for (const week of weeks) {
      const weekGames = games.filter((g) => g.season === S && g.week === week);
      // The week's starting QBs aren't known before the game.
      const starters = startingQbs(games.filter((g) => !(g.season === S && g.week === week)));
      const ctx: ModelContext = { ...base, starters };
      const directory: Record<string, DirectoryPlayer> = {};
      for (const r of d.rosterBy.values()) {
        if (r.week !== week) continue;
        const sid = sleeperOf.get(r.gsis_id);
        if (!sid) continue;
        const onTeam = r.status === "ACT" || r.status === "INA" || r.status === "RES" || r.status === "SUS";
        directory[sid] = { team: onTeam ? r.team : null, injury_status: r.status === "RES" ? "IR" : r.status === "SUS" ? "Sus" : null };
      }
      const report = new Map<string, ReportDetail>();
      const lastReport = new Map<string, string | null>();
      for (const [k, r] of d.injBy) {
        const w = Number(k.split("|")[0]);
        if (w === week) report.set(r.gsis_id, r);
        if (w === week - 1) lastReport.set(r.gsis_id, r.report_status);
      }
      const input: LiveWeekInput = {
        week, games: weekGames.map((g) => ({ gameId: g.game_id, home: g.home_team, away: g.away_team })), directory, report,
      };
      const save = (variant: (typeof VARIANTS)[number], players: { gsis: string; stats: Record<string, number> }[]) => {
        const byId = (out[variant][String(week)] ??= {});
        for (const p of players) { const sid = sleeperOf.get(p.gsis); if (sid) byId[sid] = p.stats; }
      };

      const rule = liveTeamGames(ctx, input);
      counts.ruledOutRule += rule.ruledOut.length;
      save("vegas_pre_rule", projectWeek(ctx, rule.toProject, { reasons: false }).players);

      const pre = liveTeamGames(ctx, { ...input, availability: avail, lastReport });
      counts.ruledOutPre += pre.ruledOut.length;
      counts.flips += pre.availability!.games.reduce((s, g) => s + g.flips.length, 0);
      counts.uncertain += [...pre.availability!.players.values()].filter((a) => a.p < 0.9).length;
      save("vegas_pre", projectWeek(ctx, pre.toProject, { reasons: false, availability: pre.availability }).players);

      const inactiveOut = new Set([...d.rosterBy.values()].filter((r) => r.week === week && r.status === "INA").map((r) => r.gsis_id));
      const teams = new Set(weekGames.flatMap((g) => [g.home_team, g.away_team]));
      const post = liveTeamGames(ctx, { ...input, availability: avail, lastReport, inactives: { teams, out: inactiveOut } });
      save("vegas_post", projectWeek(ctx, post.toProject, { reasons: false, availability: post.availability }).players);

      // Who played + his usage when he plays (the post-inactives run's multipliers).
      const played = playedTeamGames(obs, (o) => o.season === S && o.week === week).map((g) => ({
        ...g, players: g.players.map((p) => {
          const u = post.availability!.players.get(p.id)?.usage ?? 1;
          return u !== 1 ? { ...p, usage: u } : p;
        }),
      }));
      save("vegas_usage", projectWeek(ctx, played, { reasons: false }).players);
    }
    for (const v of VARIANTS) season.variants[v] = out[v];
    writeJson(file, season);
    const line = `${S}: ${weeks.length} weeks · ruled out before the inactives ${counts.ruledOutPre} (stage-6 rule ${counts.ruledOutRule}) · ${counts.uncertain} uncertain player-games, ${counts.flips} flips · ${((Date.now() - t1) / 1000).toFixed(1)} s`;
    console.log(line);
    summary.push(line);
  }
  console.log(`\nWrote ${VARIANTS.join(", ")} into the season files; grade with: npx jiti scripts/model/backtest.ts ${firstTest} ${lastTest}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
