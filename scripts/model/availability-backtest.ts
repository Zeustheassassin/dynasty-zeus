// ============================================================
// Offline: the availability model in the backtest (stage 9). The player
// layer's season files grade "who suits up" = who played (RotoWire's final
// number is post-inactives too). This projects each fold's weeks the way the
// live run would have, from the history, and adds six variants to
// .model-data/backtest/player-layer-<S>.json for backtest.ts to grade:
//   vegas_pre_rule  before the inactives, the stage-6 rule (Questionable
//                   plays, Doubtful / Out / IR don't): the live run until now
//   vegas_pre       before the inactives, the availability model: chances to
//                   play, lines given he plays mixed over who else might sit,
//                   usage when he plays, and (stage 10b) a share held back
//                   for the players the list misses
//   vegas_post      after the inactives (nflverse's weekly roster INA = the
//                   inactive list): inactive out, everyone else active; its
//                   own held-back shares
//   vegas_pre_raw / vegas_post_raw   the same two with nothing held back
//                   (what the held-back shares have to beat)
//   vegas_usage     who played (the oracle) + the usage multipliers only
// ============================================================
//   npx jiti scripts/model/availability-backtest.ts [firstTest=2022] [lastTest=2025] [--dry]
// (--dry: measure and print only; the season files and the unlisted file are
//  left as they are)
//
// The held-back shares (stage 10b, lib availability.ts heldBackFor): the run
// lists who played in his team's last games, the chart's starters and trades,
// but every week some targets and carries go to players it didn't list, so
// the listed players' lines ran high. Each season's lines are first projected
// with nothing held back; the share is 1 − real ÷ projected targets / carries
// / attempts over the listed players who played (QBs: the likelier starter),
// by position, before and after the inactives (weeks 2 on) and in week 1
// (the list starts from last season's final game, so it misses far more);
// each test season reads the shares of the other seasons (leave one season
// out, like the usage multipliers). The sums go to
// .model-data/backtest/unlisted-<first>-<last>.json (fit-availability.ts ships
// them, all seasons) and the tables to unlisted-<first>-<last>.md.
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
import {
  applyHeldBack, heldBackFor, UNLISTED_COUNT, UNLISTED_FAMILIES, UNLISTED_PHASES, UNLISTED_POSITIONS,
  type AvailabilityModel, type UnlistedFamily, type UnlistedPhase,
} from "../../lib/projections/availability";
import { defenseGamesFor, defenseIndex, opponentLookup } from "../../lib/projections/defenseLayer";
import {
  liveTeamGames, projectWeek, type DirectoryPlayer, type LiveWeekInput, type ModelContext, type ModelPlayerRow, type ReportDetail,
} from "../../lib/projections/modelRun";
import { pffRoleIndex } from "../../lib/projections/pffRoles";
import {
  buildObservations, depthTierIndex, playedTeamGames, startingQbs, teamGameKey, teamHistoryIndex, type ModelPosition, type PlayerLayerModel,
} from "../../lib/projections/playerLayer";
import { projectTeamGames, type TeamProjection } from "../../lib/projections/teamLayer";
import { CONTEXT_GROUPS, type ContextGroup } from "../../lib/projections/teamContext";
import {
  BACKTEST_DIR, HISTORY_FROM, loadDepthCharts, loadGames, loadPffRoleRows, loadPlayerGames, loadTeamGames,
  pffIdIndex, playerLayerFile, rollingFolds, writeJson, type PlayerLayerSeasonFile,
} from "./history";
import { buildTeamLayerModel, prepare as prepareTeam, type Choice } from "./teamLayerFit";
import { offlineContext } from "./contextData";
import {
  activeRates, designationTable, fitPost, fitPre, seasonData, unlistedFile, unlistedModel, unlistedTable, UNLISTED_PHASE_LABEL, usageModel, usageRows,
  type SeasonData, type UnlistedCell,
} from "./fit-availability";

const args = process.argv.slice(2);
const [firstTest = 2022, lastTest = 2025] = args.filter((a) => /^\d{4}$/.test(a)).map(Number);
const GROUPS: ContextGroup[] = ["weather", "qb"];
const DRY = args.includes("--dry");
const VARIANTS = ["vegas_pre_rule", "vegas_pre", "vegas_post", "vegas_pre_raw", "vegas_post_raw", "vegas_usage"] as const;
type Variant = (typeof VARIANTS)[number];
type WeekLines = Record<string, Record<string, Record<string, number>>>;

/** A live-style line kept until every season's held-back shares are known. */
interface RawLine { week: number; sleeper: string | null; pos: ModelPosition; post: boolean; stats: Record<string, number> }
/** The two runs of a week: before and after the inactives. */
type RunPhase = "pre" | "post";
const RUN_PHASES: readonly RunPhase[] = ["pre", "post"];

// ── What the listed players got, and what went to players off the list ──

interface Tally { projected: number; real: number; unlisted: number; expected: number; oracle: number; oracleReal: number }
const tallies = new Map<string, Tally>();
const tally = (key: string): Tally => {
  let t = tallies.get(key);
  if (!t) tallies.set(key, (t = { projected: 0, real: 0, unlisted: 0, expected: 0, oracle: 0, oracleReal: 0 }));
  return t;
};
const cellKey = (season: number | "all", phase: UnlistedPhase, family: UnlistedFamily, pos: ModelPosition, slice = "all") => `${season}|${phase}|${family}|${pos}|${slice}`;
/** The model's cell a week's run adds to: week 1 has its own (from the run before the inactives), the rest by run. */
const cellPhase = (week: number, phase: RunPhase): UnlistedPhase | null => (week === 1 ? (phase === "pre" ? "week1" : null) : phase);
/** The tables' slice of everything but week 1. */
const LATER = "weeks 2+";

const weekSlice = (week: number) => (week === 1 ? "week 1" : week <= 4 ? "weeks 2–4" : "weeks 5+");
const WEEK_SLICES = ["week 1", "weeks 2–4", "weeks 5+"];
/** Listed at his position on his team (chance to play 50%+): few / usual / many. */
const COUNT_EDGES: Record<ModelPosition, [number, number]> = { QB: [1, 1], RB: [2, 3], WR: [4, 5], TE: [2, 3] };
const countSlices = (pos: ModelPosition) => {
  const [few, usual] = COUNT_EDGES[pos];
  return few === usual ? [`${few} or fewer listed`, `${few + 1}+ listed`] : [`${few} or fewer listed`, `${usual} listed`, `${usual + 1}+ listed`];
};
const countSlice = (pos: ModelPosition, n: number) => {
  const [few, usual] = COUNT_EDGES[pos];
  return n <= few ? `${few} or fewer listed` : n <= usual ? `${usual} listed` : `${usual + 1}+ listed`;
};
const SIZE_EDGES: Record<UnlistedFamily, [number, number]> = { tgt: [2, 5], carry: [3, 10], pass: [15, 30] };
const sizeSlices = (family: UnlistedFamily) => {
  const [small, big] = SIZE_EDGES[family];
  return [`line under ${small}`, `line ${small}–${big}`, `line ${big}+`];
};
const sizeSlice = (family: UnlistedFamily, x: number) => {
  const [small, big] = SIZE_EDGES[family];
  return sizeSlices(family)[x < small ? 0 : x < big ? 1 : 2];
};

/**
 * One week of one phase: every listed player who played adds his line (given he plays, nothing held back) and his real
 * count; every player who played off the list adds his real count as unlisted. `oracle`: the who-played lines of the
 * same listed players (the season file's "vegas"), to tell a live-list gap from a lean every variant has.
 */
function tallyWeek(
  season: number, week: number, phase: RunPhase, players: readonly ModelPlayerRow[], d: SeasonData, teams: Iterable<string>,
  oracle: Record<string, Record<string, number>> | undefined
) {
  const listed = new Map<string, Map<string, ModelPlayerRow>>();
  for (const p of players) {
    // A QB's line is "given he starts": the backup in a swap (the less likely starter) has a starter's line and usually
    // plays as the mop-up man, so he counts as "another QB" here, not as a listed player who played.
    if (p.pos === "QB" && p.pPlay < 0.5) continue;
    (listed.get(p.team) ?? listed.set(p.team, new Map()).get(p.team)!).set(p.gsis, p);
  }
  for (const team of teams) {
    const rows = listed.get(team) ?? new Map<string, ModelPlayerRow>();
    const real = d.playedBy.get(`${week}|${team}`) ?? new Map();
    const counts = new Map<ModelPosition, number>();
    for (const p of rows.values()) if (p.pPlay >= 0.5) counts.set(p.pos, (counts.get(p.pos) ?? 0) + 1);
    for (const family of UNLISTED_FAMILIES) {
      const stat = UNLISTED_COUNT[family];
      for (const p of rows.values()) {
        if (!UNLISTED_POSITIONS[family].includes(p.pos)) continue;
        const line = p.stats[stat] ?? 0;
        const slices = [weekSlice(week), ...(week > 1 ? [LATER, countSlice(p.pos, counts.get(p.pos) ?? 0), sizeSlice(family, line)] : [])];
        if (week > 1) tally(cellKey("all", phase, family, p.pos, LATER)).expected += p.pPlay * line;
        const r = real.get(p.gsis);
        if (!r) continue;
        const got = r.stats?.[stat] ?? 0;
        const cell = cellPhase(week, phase);
        if (cell) {
          const t = tally(cellKey(season, cell, family, p.pos));
          t.projected += line;
          t.real += got;
        }
        for (const slice of slices) {
          const t = tally(cellKey("all", phase, family, p.pos, slice));
          t.projected += line;
          t.real += got;
        }
        const o = p.sleeperId ? oracle?.[p.sleeperId] : undefined;
        if (o && week > 1) {
          const t = tally(cellKey("all", phase, family, p.pos, LATER));
          t.oracle += o[stat] ?? 0;
          t.oracleReal += got;
        }
      }
      for (const [gsis, r] of real) {
        if (rows.has(gsis)) continue;
        const pos = d.posOf.get(gsis);
        if (!pos || !UNLISTED_POSITIONS[family].includes(pos)) continue;
        const got = r.stats?.[stat] ?? 0;
        if (got === 0) continue;
        const cell = cellPhase(week, phase);
        if (cell) tally(cellKey(season, cell, family, pos)).unlisted += got;
        for (const slice of [weekSlice(week), ...(week > 1 ? [LATER, countSlice(pos, counts.get(pos) ?? 0)] : [])]) tally(cellKey("all", phase, family, pos, slice)).unlisted += got;
      }
    }
  }
}

const pct1 = (x: number) => `${(100 * x).toFixed(1)}%`;

/** The measurement's tables: each cell, then the same by week, by how many are listed, and by the size of his line. */
function unlistedReport(cells: readonly UnlistedCell[]): string[] {
  const out: string[] = [];
  unlistedTable(cells, out);
  out.push("", "Weeks 2 on, projected ÷ real for the listed players who played: the live line, the who-played line of the same players (1.00 = the lean is the live list's alone), and the team's expected count (Σ chance to play × line) ÷ what the listed players got:");
  for (const phase of RUN_PHASES) {
    for (const family of UNLISTED_FAMILIES) {
      for (const pos of UNLISTED_POSITIONS[family]) {
        const t = tallies.get(cellKey("all", phase, family, pos, LATER));
        if (!t || !(t.real > 0)) continue;
        out.push(`  ${`${UNLISTED_PHASE_LABEL[phase]} ${pos} ${family}`.padEnd(22)} live ${(t.projected / t.real).toFixed(3)} · who played ${(t.oracle / Math.max(1, t.oracleReal)).toFixed(3)} · expected ÷ real ${(t.expected / t.real).toFixed(3)}`);
      }
    }
  }
  const sliced = (title: string, slicesOf: (family: UnlistedFamily, pos: ModelPosition) => string[], withUnlisted: boolean) => {
    out.push("", `${title} (held back${withUnlisted ? " · share that went to unlisted players" : ""}; real count):`);
    for (const phase of RUN_PHASES) {
      for (const family of UNLISTED_FAMILIES) {
        for (const pos of UNLISTED_POSITIONS[family]) {
          const parts = slicesOf(family, pos).map((slice) => {
            const t = tallies.get(cellKey("all", phase, family, pos, slice));
            if (!t || !(t.projected > 0)) return `${slice}: –`;
            return `${slice}: ${pct1(1 - t.real / t.projected)}${withUnlisted ? ` · ${pct1(t.unlisted / Math.max(1, t.real + t.unlisted))}` : ""} (${t.real.toFixed(0)})`;
          });
          out.push(`  ${`${UNLISTED_PHASE_LABEL[phase]} ${pos} ${family}`.padEnd(22)} ${parts.join("   ")}`);
        }
      }
    }
  };
  sliced("By week", () => WEEK_SLICES, true);
  sliced("Weeks 2 on, by how many the run lists at his position", (_f, pos) => countSlices(pos), true);
  sliced("Weeks 2 on, by the size of his line", (family) => sizeSlices(family), false);
  return out;
}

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
  /** Per season: the variants ready to save, and the pre / post lines waiting for their held-back shares. */
  const pending: { S: number; file: string; season: PlayerLayerSeasonFile; out: Record<Variant, WeekLines>; raw: Record<RunPhase, RawLine[]> }[] = [];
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
    const out: Record<Variant, WeekLines> = { vegas_pre_rule: {}, vegas_pre: {}, vegas_post: {}, vegas_pre_raw: {}, vegas_post_raw: {}, vegas_usage: {} };
    const raw: Record<RunPhase, RawLine[]> = { pre: [], post: [] };
    const keep = (phase: RunPhase, week: number, players: readonly ModelPlayerRow[]) => {
      for (const p of players) raw[phase].push({ week, sleeper: p.sleeperId, pos: p.pos, post: !!p.availability?.post, stats: p.stats });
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
      const save = (variant: Variant, players: { gsis: string; stats: Record<string, number> }[]) => {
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
      const teamsOf = weekGames.flatMap((g) => [g.home_team, g.away_team]);
      const oracle = season.variants.vegas[String(week)];
      const preLines = projectWeek(ctx, pre.toProject, { reasons: false, availability: pre.availability }).players;
      save("vegas_pre_raw", preLines);
      keep("pre", week, preLines);
      tallyWeek(S, week, "pre", preLines, d, teamsOf, oracle);

      const inactiveOut = new Set([...d.rosterBy.values()].filter((r) => r.week === week && r.status === "INA").map((r) => r.gsis_id));
      const teams = new Set(weekGames.flatMap((g) => [g.home_team, g.away_team]));
      const post = liveTeamGames(ctx, { ...input, availability: avail, lastReport, inactives: { teams, out: inactiveOut } });
      const postLines = projectWeek(ctx, post.toProject, { reasons: false, availability: post.availability }).players;
      save("vegas_post_raw", postLines);
      keep("post", week, postLines);
      tallyWeek(S, week, "post", postLines, d, teamsOf, oracle);

      // Who played + his usage when he plays (the post-inactives run's multipliers).
      const played = playedTeamGames(obs, (o) => o.season === S && o.week === week).map((g) => ({
        ...g, players: g.players.map((p) => {
          const u = post.availability!.players.get(p.id)?.usage ?? 1;
          return u !== 1 ? { ...p, usage: u } : p;
        }),
      }));
      save("vegas_usage", projectWeek(ctx, played, { reasons: false }).players);
    }
    pending.push({ S, file, season, out, raw });
    const line = `${S}: ${weeks.length} weeks · ruled out before the inactives ${counts.ruledOutPre} (stage-6 rule ${counts.ruledOutRule}) · ${counts.uncertain} uncertain player-games, ${counts.flips} flips · ${((Date.now() - t1) / 1000).toFixed(1)} s`;
    console.log(line);
    summary.push(line);
  }

  // The held-back shares: every season's cells, then each test season's lines × (1 − the shares of the other seasons).
  const cells: UnlistedCell[] = [];
  for (const { S } of pending) {
    for (const phase of UNLISTED_PHASES) {
      for (const family of UNLISTED_FAMILIES) {
        for (const pos of UNLISTED_POSITIONS[family]) {
          const t = tallies.get(cellKey(S, phase, family, pos));
          if (t) cells.push({ season: S, phase, family, pos, projected: round4(t.projected), real: t.real, unlisted: t.unlisted });
        }
      }
    }
  }
  for (const { S, file, season, out, raw } of pending) {
    const unlisted = { unlisted: unlistedModel(cells.filter((c) => c.season !== S)) };
    for (const phase of RUN_PHASES) {
      const lines = out[phase === "pre" ? "vegas_pre" : "vegas_post"];
      for (const r of raw[phase]) {
        if (r.sleeper) (lines[String(r.week)] ??= {})[r.sleeper] = applyHeldBack(r.stats, heldBackFor(unlisted, { post: r.post, week: r.week }, r.pos));
      }
    }
    if (DRY) continue;
    for (const v of VARIANTS) season.variants[v] = out[v];
    writeJson(file, season);
  }
  const report = unlistedReport(cells);
  console.log("\n" + report.join("\n"));
  if (DRY) {
    console.log("\n--dry: nothing written");
    return;
  }
  writeJson(unlistedFile(firstTest, lastTest), { builtAt: new Date().toISOString(), cells });
  fs.writeFileSync(path.join(BACKTEST_DIR, `unlisted-${firstTest}-${lastTest}.md`), "```\n" + [...summary, "", ...report].join("\n") + "\n```\n");
  console.log(`\nWrote ${VARIANTS.join(", ")} into the season files and ${path.basename(unlistedFile(firstTest, lastTest))}; next: npx jiti scripts/model/fit-availability.ts (ships the held-back shares), then npx jiti scripts/model/backtest.ts ${firstTest} ${lastTest}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
