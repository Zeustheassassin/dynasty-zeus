// ============================================================
// One run of the projection model on the live tables (stage 6 of the
// 2026-11-29 prediction-model plan: the shadow run). Pure: rows in (the
// migration-112 shapes the cron reads from Supabase), stat lines out.
// ============================================================
// prepareModel      the work every run shares: each player's played games
//                   (observations), depth tiers, starting QBs, and every
//                   offense's volume this season from the team layer, alone
//                   and + Vegas
// liveTeamGames     who suits up for the games still ahead, until stage 9's
//                   availability model: everyone who played in his team's
//                   last game, plus a starter on this week's depth chart (a
//                   player back from injury, a new signing), plus a player
//                   traded in since his last game; minus anyone Sleeper
//                   lists on another team or none, and anyone ruled out
//                   (Sleeper Out / IR / Doubtful / PUP / Suspended, or Out /
//                   Doubtful on the week's injury report); one QB per team,
//                   the starter (the chart's next QB when he's out)
// withLiveStarters  the team layer again with the QB who suits up as each
//                   offense's starter (stage 8: a backup's own profile)
// projectWeek       the stat lines: + Vegas where a line is posted, the model
//                   alone otherwise (checkpoint 1, 11/30); the alone line is
//                   kept next to a Vegas one; the opposing defense's tilts by
//                   alignment (stage 7, defenseLayer.ts) in both; the
//                   user's CB shadow calls (shadow.ts) as a second line on
//                   the WRs they cover, never in the model's own; the
//                   reasons when asked (stage 8: the weather, the starting
//                   QB's profile and the play-caller, with what each adds)
// retroTeamGames    a played week the way the backtest projects it: who
//                   played suits up, from the games before it only
// ============================================================

import { computeLeagueFpts, DEFAULT_SCORING } from "../helpers/scoring";
import type { DepthChartRow, GameRow, PlayerGameRow, TeamGameRow } from "../nflverse/ingest";
import { defenseContext, defenseGamesFor, defenseIndex, defenseReasons, opponentLookup, type DefenseGame, type DefenseTilts } from "./defenseLayer";
import type { PffRoleIndex } from "./pffRoles";
import { shadowOverride, type ShadowCall } from "./shadow";
import {
  buildObservations, depthTierIndex, explainProjection, gameOrder, missingTeammates, playedTeamGames,
  projectPlayers, startingQbs, teamGameKey, teamHistoryIndex, tierFor, tierKey,
  type DepthTier, type ModelPosition, type PlayerGameObs, type PlayerLayerModel, type PlayerProjection, type TeamGameToProject,
  type TeamHistoryIndex, type TeamVolume,
} from "./playerLayer";
import { projectTeamGames, type TeamLayerModel, type TeamProjection } from "./teamLayer";
import { buildTeamContexts, type ContextSources } from "./contextRun";
import { PLAY_CALLER_SEED } from "./playCallers";
import { effectText, type ContextGroup, type TeamGameContext } from "./teamContext";
import { weatherLine, type GameWeatherInput } from "./weather";

// ── Inputs ───────────────────────────────────────────────────

export interface ModelInputs {
  season: number;
  /** nfl_player_games for this season and last. */
  rows: readonly PlayerGameRow[];
  /** nfl_games for this season and last (games ahead included). */
  games: readonly GameRow[];
  /** nfl_team_games for this season and last. */
  teamRows: readonly TeamGameRow[];
  /** nfl_depth_charts for this season and last (the weeks ahead hold the latest snapshot). */
  charts: readonly DepthChartRow[];
  pff: PffRoleIndex;
  /** nfl_player_ids: Sleeper ids and names for players with no games yet (a chart-only player). */
  ids: readonly { gsis_id: string; sleeper_id: string | null }[];
  /** Stage 8: the team layer's context sources (weather per game, play-callers, older seasons' sums). Absent = no
   *  weather, the built-in play-caller table, no older history. */
  context?: ContextSources;
}

/** A Sleeper directory entry (the fields the run reads). */
export interface DirectoryPlayer {
  team: string | null;
  injury_status?: string | null;
  full_name?: string | null;
}

export interface ModelContext {
  season: number;
  teamModel: TeamLayerModel;
  model: PlayerLayerModel;
  games: readonly GameRow[];
  obs: Map<string, PlayerGameObs[]>;
  index: TeamHistoryIndex;
  tiers: ReturnType<typeof depthTierIndex>;
  starters: Map<string, string>;
  /** gsis → Sleeper id / name / nflverse position. */
  sleeperOf: Map<string, string>;
  nameOf: Map<string, string>;
  nflversePos: Map<string, string>;
  /** `${gameId}|${team}` → this season's team projections. */
  team: { alone: Map<string, TeamProjection>; vegas: Map<string, TeamProjection> };
  /** Every defense's games this season and last (defenseLayer.ts), when the model has a defense layer. */
  defense: { index: Map<string, DefenseGame[]>; opponentOf: (gameId: string, team: string) => string | null } | null;
  /** Stage 8: every team-game's context (weather, starting QB, play-caller), when the team layer reads one. */
  teamContexts: Map<string, TeamGameContext> | null;
  /** The inputs (withLiveStarters projects the team layer again from them). */
  inputs: ModelInputs;
}

const contextSources = (inputs: ModelInputs): ContextSources =>
  inputs.context ?? { history: null, callerRows: PLAY_CALLER_SEED, weather: new Map() };

/** The team layer for this season's games: contexts (when the model reads them), alone and + Vegas. */
function teamLayerFor(teamModel: TeamLayerModel, inputs: ModelInputs, games: readonly GameRow[]) {
  const contexts = teamModel.context?.groups.length
    ? buildTeamContexts(teamModel.context, games, inputs.teamRows, inputs.rows, contextSources(inputs))
    : null;
  const inSeason = (g: { season: number }) => g.season === inputs.season;
  const keyed = (list: TeamProjection[]) => new Map(list.map((p) => [teamGameKey(p.gameId, p.team), p]));
  return {
    contexts,
    team: {
      alone: keyed(projectTeamGames(teamModel, games, inputs.teamRows, inSeason, false, contexts)),
      vegas: keyed(projectTeamGames(teamModel, games, inputs.teamRows, inSeason, true, contexts)),
    },
  };
}

export function prepareModel(teamModel: TeamLayerModel, model: PlayerLayerModel, inputs: ModelInputs): ModelContext {
  const { season } = inputs;
  const obs = buildObservations({ rows: inputs.rows, charts: inputs.charts, games: inputs.games, pff: inputs.pff });
  const sleeperOf = new Map<string, string>();
  const nameOf = new Map<string, string>();
  const nflversePos = new Map<string, string>();
  for (const i of inputs.ids) if (i.sleeper_id) sleeperOf.set(i.gsis_id, i.sleeper_id);
  for (const g of inputs.rows) {
    if (g.sleeper_id) sleeperOf.set(g.gsis_id, g.sleeper_id);
    if (g.name) nameOf.set(g.gsis_id, g.name);
    nflversePos.set(g.gsis_id, g.position);
  }
  for (const c of inputs.charts) for (const e of c.chart) if (e.gsis && e.name && !nameOf.has(e.gsis)) nameOf.set(e.gsis, e.name);
  // The defenses' games: every offense team-game this season and last, its players' real numbers vs the model's
  // estimates before the game (last season's early games read fewer earlier games than the backtest did: Supabase
  // holds two seasons).
  const opponentOf = opponentLookup(inputs.games);
  const defense = model.defense
    ? { index: defenseIndex(defenseGamesFor(model, obs, opponentOf, (o) => o.season >= season - 1, inputs.pff.coverage)), opponentOf }
    : null;
  const { contexts, team } = teamLayerFor(teamModel, inputs, inputs.games);
  return {
    defense,
    season, teamModel, model, games: inputs.games, obs, index: teamHistoryIndex(obs),
    tiers: depthTierIndex(inputs.charts), starters: startingQbs(inputs.games), sleeperOf, nameOf, nflversePos,
    team, teamContexts: contexts, inputs,
  };
}

/**
 * The team layer with the QB who suits up as each offense's starter (liveTeamGames: a backup when the starter is
 * ruled out) where nflverse lists another (or none, beyond this week): his own profile and the new-QB flag.
 * Unchanged when every starter matches.
 */
export function withLiveStarters(ctx: ModelContext, toProject: readonly TeamGameToProject[]): { ctx: ModelContext; changed: { gameId: string; team: string; from: string | null; to: string }[] } {
  const starterOf = new Map(toProject.map((g) => [teamGameKey(g.gameId, g.team), g.players.find((p) => p.pos === "QB" && p.tier === 1)?.id ?? null]));
  const changed: { gameId: string; team: string; from: string | null; to: string }[] = [];
  const games = ctx.games.map((g) => {
    let out = g;
    for (const side of ["home", "away"] as const) {
      const team = side === "home" ? g.home_team : g.away_team;
      const starter = starterOf.get(teamGameKey(g.game_id, team));
      const listed = side === "home" ? g.home_qb_gsis : g.away_qb_gsis;
      if (!starter || starter === listed) continue;
      out = side === "home" ? { ...out, home_qb_gsis: starter } : { ...out, away_qb_gsis: starter };
      changed.push({ gameId: g.game_id, team, from: listed, to: starter });
    }
    return out;
  });
  if (changed.length === 0) return { ctx, changed };
  const { contexts, team } = teamLayerFor(ctx.teamModel, ctx.inputs, games);
  return { ctx: { ...ctx, games, team, teamContexts: contexts }, changed };
}

// ── Who suits up ─────────────────────────────────────────────

/** Sleeper designations a player still plays with. Every other one (O / Out, D / Doubtful, IR, PUP, Sus, NFI,
 *  COV, DNR, NA…) keeps him out, the way the app's injury badges read an unknown designation as the most severe
 *  (components/DataHub/dataHubHelpers.tsx). */
const SLEEPER_PLAYS = /^(?:active|probable|q|questionable)$/i;
const REPORT_OUT = new Set(["Out", "Doubtful"]);

export const sleeperRulesOut = (status: string | null | undefined): boolean => {
  const s = (status ?? "").trim();
  return s !== "" && !SLEEPER_PLAYS.test(s);
};

export function isRuledOut(sleeperStatus: string | null | undefined, reportStatus: string | null | undefined): boolean {
  return sleeperRulesOut(sleeperStatus) || REPORT_OUT.has(reportStatus ?? "");
}

/** A starter on this week's depth chart suits up even if he didn't play in his team's last game (back from
 *  injury, a new signing). Second strings who sat out don't: the fit only ever saw players who played, and a
 *  backup QB or WR5 who suits up would take a small share from the starters. */
const CHART_TIER_IN = 1;
/** A player who changed teams counts if his last game (for the old team) is this recent (weeks). */
const TRADED_RECENT_WEEKS = 3;

export interface LiveWeekInput {
  week: number;
  /** The week's games still ahead (none of their teams has kicked off). */
  games: readonly { gameId: string; home: string; away: string }[];
  /** Sleeper's directory by Sleeper id (null = not read: every candidate keeps his nflverse team). */
  directory: Readonly<Record<string, DirectoryPlayer>> | null;
  /** The week's injury report (nfl_injury_reports): gsis → status. */
  report: ReadonlyMap<string, string | null>;
}

export interface RuledOut {
  id: string;
  team: string;
  pos: ModelPosition;
  why: string;
}

export interface LiveWeek {
  toProject: TeamGameToProject[];
  ruledOut: RuledOut[];
  /** Suiting up from the depth chart or a trade (not in his team's last game). */
  added: { id: string; team: string; why: "chart" | "traded" }[];
}

export function liveTeamGames(ctx: ModelContext, input: LiveWeekInput): LiveWeek {
  const { season } = ctx;
  const order = gameOrder(season, input.week);
  const lastBefore = (id: string): PlayerGameObs | null => {
    let last: PlayerGameObs | null = null;
    for (const o of ctx.obs.get(id) ?? []) if (o.order < order) last = o;
    return last;
  };
  const teamLastOrder = new Map<string, number>();
  for (const [team, list] of ctx.index) {
    let best = 0;
    for (const g of list) if (g.order < order && g.order > best) best = g.order;
    if (best) teamLastOrder.set(team, best);
  }
  const dirOf = (id: string) => {
    const sid = ctx.sleeperOf.get(id);
    return sid && input.directory ? input.directory[sid] ?? null : null;
  };
  // Sleeper's team when it knows him; a player Sleeper lists on no team (cut) doesn't suit up.
  const currentTeam = (id: string, fallback: string): string | null => {
    if (!input.directory) return fallback;
    const d = dirOf(id);
    return d ? d.team ?? null : fallback;
  };

  const ruledOut: RuledOut[] = [];
  const added: LiveWeek["added"] = [];
  const toProject: TeamGameToProject[] = [];
  const traded = new Map<string, string[]>(); // new team → players whose last game was for another team
  if (input.directory) {
    for (const [id] of ctx.obs) {
      const last = lastBefore(id);
      if (!last || last.season !== season || order - last.order > TRADED_RECENT_WEEKS) continue;
      const now = currentTeam(id, last.team);
      if (now && now !== last.team) (traded.get(now) ?? traded.set(now, []).get(now)!).push(id);
    }
  }

  for (const g of input.games) {
    for (const team of [g.home, g.away]) {
      const chart = ctx.tiers.get(tierKey(season, input.week, team));
      const candidates = new Map<string, { pos: ModelPosition; why: "last" | "chart" | "traded" }>();
      const lastOrder = teamLastOrder.get(team);
      if (lastOrder != null) {
        for (const g2 of ctx.index.get(team) ?? []) {
          if (g2.order !== lastOrder) continue;
          for (const o of g2.players) {
            const last = lastBefore(o.gsis);
            if (last && last.team === team && last.order === lastOrder) candidates.set(o.gsis, { pos: o.pos, why: "last" });
          }
        }
      }
      for (const [id, c] of chart ?? []) {
        if (c.tier >= 1 && c.tier <= CHART_TIER_IN && !candidates.has(id)) candidates.set(id, { pos: c.pos, why: "chart" });
      }
      for (const id of traded.get(team) ?? []) {
        const last = lastBefore(id);
        if (last && !candidates.has(id)) candidates.set(id, { pos: last.pos, why: "traded" });
      }

      const players: TeamGameToProject["players"] = [];
      for (const [id, c] of candidates) {
        if (currentTeam(id, team) !== team) continue;
        const status = dirOf(id)?.injury_status ?? null;
        const reported = input.report.get(id) ?? null;
        if (isRuledOut(status, reported)) {
          ruledOut.push({ id, team, pos: c.pos, why: sleeperRulesOut(status) ? `Sleeper: ${status}` : `injury report: ${reported}` });
          continue;
        }
        const tier: DepthTier = tierFor(id, c.pos, ctx.nflversePos.get(id) ?? c.pos, g.gameId, team, chart, ctx.starters);
        players.push({ id, pos: c.pos, tier });
        if (c.why !== "last") added.push({ id, team, why: c.why });
      }
      // One QB: the starter. The backtest suits up a backup only when he played (an injury, a blowout); live,
      // a backup who played last week (filling in) would split the dropbacks with a starter who's back.
      if (!players.some((p) => p.pos === "QB")) {
        const next = [...(chart ?? [])].filter(([, c]) => c.pos === "QB").sort((a, b) => a[1].order - b[1].order)
          .find(([id]) => currentTeam(id, team) === team && !isRuledOut(dirOf(id)?.injury_status, input.report.get(id) ?? null));
        if (next) {
          players.push({ id: next[0], pos: "QB", tier: 1 });
          added.push({ id: next[0], team, why: "chart" });
        }
      }
      promoteStartingQb(players, chart, (id) => lastBefore(id)?.order ?? 0);
      const starter = players.find((p) => p.pos === "QB" && p.tier === 1);
      for (let i = players.length - 1; i >= 0; i--) {
        const p = players[i];
        if (p.pos !== "QB" || p === starter) continue;
        players.splice(i, 1);
        ruledOut.push({ id: p.id, team, pos: "QB", why: "backup QB" });
      }
      toProject.push({ gameId: g.gameId, season, week: input.week, team, players });
    }
  }
  return { toProject, ruledOut, added };
}

/**
 * With the chart's QB1 out, nobody suiting up is the starter: the QB highest on the chart (else the one who
 * played most recently) is. The backtest's QB tier is who started the game, so the backup who starts is a
 * starter there too.
 */
export function promoteStartingQb(
  players: TeamGameToProject["players"], chart: ReadonlyMap<string, { order: number }> | undefined, lastPlayed: (id: string) => number
): void {
  const qbs = players.filter((p) => p.pos === "QB");
  if (qbs.length === 0 || qbs.some((p) => p.tier === 1)) return;
  const order = (id: string) => chart?.get(id)?.order ?? 99;
  const best = [...qbs].sort((a, b) => order(a.id) - order(b.id) || lastPlayed(b.id) - lastPlayed(a.id))[0];
  best.tier = 1;
}

/** A played week's team-games with everyone who played (the backtest's "who suits up"). */
export const retroTeamGames = (ctx: ModelContext, week: number): TeamGameToProject[] =>
  playedTeamGames(ctx.obs, (o) => o.season === ctx.season && o.week === week);

// ── Stat lines ───────────────────────────────────────────────

export interface ModelPlayerRow {
  gsis: string;
  sleeperId: string | null;
  name: string | null;
  pos: ModelPosition;
  team: string;
  opponent: string | null;
  gameId: string;
  kickoffAt: string | null;
  tier: DepthTier;
  /** DEFAULT_SCORING points of `stats`. */
  fpts: number;
  /** + Vegas where the game has a line, else the model alone. */
  stats: Record<string, number>;
  /** The model alone, when `stats` used Vegas. */
  statsAlone: Record<string, number> | null;
  vegas: boolean;
  pffBehind: boolean;
  /** Plain-language reasons (explainProjection + the defense's lines), [] unless asked for. */
  reasons: string[];
  /** The line with the user's calls (a CB shadow) when one changed it; `stats` stays the model's own. */
  calls: { shadow: { cornerId: number; name: string }; fpts: number; stats: Record<string, number> } | null;
}

export interface TeamRunSummary {
  team: string;
  opponent: string;
  gameId: string;
  kickoffAt: string | null;
  vegas: boolean;
  values: Record<string, number>;
  alone: Record<string, number> | null;
  /** Stage 8: the game's weather, the starting QB and play-caller the team layer read, and what each group added. */
  context?: {
    weather: GameWeatherInput | null;
    qb: string | null;
    caller: string | null;
    callerNew: number;
    effects: Partial<Record<ContextGroup, Record<string, number>>>;
  };
}

/** The team's context lines for the reasons (every player of the team-game gets them). */
export function contextLines(ctx: ModelContext, gameId: string, team: string, vegas: boolean): string[] {
  const key = teamGameKey(gameId, team);
  const c = ctx.teamContexts?.get(key);
  const effects = (vegas ? ctx.team.vegas : ctx.team.alone).get(key)?.effects;
  if (!c || !effects) return [];
  const lines: string[] = [];
  if (c.weather) {
    const t = effectText(effects.weather);
    lines.push(`${weatherLine(c.weather)}${t ? ` → the offense: ${t}` : ""}`);
  }
  const qb = effectText(effects.qb);
  if (c.qb && qb) {
    const name = c.qbId ? ctx.nameOf.get(c.qbId) ?? "the starter" : "the starter";
    lines.push(`Starting QB ${name}'s own passing (${c.qb.epa >= 0 ? "+" : "−"}${Math.abs(c.qb.epa).toFixed(2)} EPA a dropback, shrunk by his experience) → the offense: ${qb}`);
  }
  const caller = effectText(effects.caller);
  if (c.callerName && caller) {
    lines.push(`Play-caller ${c.callerName}${c.callerNew >= 0.5 ? ", new to the team," : ""}: his tendencies → the offense: ${caller}`);
  }
  return lines;
}

/** Stat values to 3 decimals, zeros dropped (the rows are stored). */
export function roundStats(stats: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(stats)) {
    if (!Number.isFinite(v)) continue;
    const r = Math.round(v * 1000) / 1000;
    if (r !== 0) out[k] = r;
  }
  return out;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

export const volumeOf = (p: TeamProjection | undefined): TeamVolume | null => {
  if (!p) return null;
  const v = p.values;
  if (v.dropbacks == null || v.designed_rushes == null) return null;
  return { dropbacks: v.dropbacks, designed_rushes: v.designed_rushes, pass_yd: v.pass_yd ?? 0, rush_yd: v.rush_yd ?? 0, pass_td: v.pass_td ?? 0, rush_td: v.rush_td ?? 0 };
};

export interface WeekProjection {
  players: ModelPlayerRow[];
  teams: TeamRunSummary[];
}

/** The stat lines for the team-games: + Vegas where posted, else alone (and the alone line next to it). `shadows`: the
 *  user's CB shadow calls for the week (receiver gsis → call), each one's line kept apart from the model's own. */
export function projectWeek(
  ctx: ModelContext, toProject: readonly TeamGameToProject[], opts: { reasons: boolean; shadows?: ReadonlyMap<string, ShadowCall> }
): WeekProjection {
  const usesVegas = (gameId: string, team: string) => ctx.team.vegas.get(teamGameKey(gameId, team))?.variant === "vegas";
  const volumeFor = (gameId: string, team: string) =>
    usesVegas(gameId, team) ? volumeOf(ctx.team.vegas.get(teamGameKey(gameId, team))) : volumeOf(ctx.team.alone.get(teamGameKey(gameId, team)));
  const defense = ctx.defense && ctx.model.defense ? defenseContext(ctx.model.defense, ctx.defense.index, ctx.defense.opponentOf) : null;
  const main = projectPlayers(ctx.model, ctx.obs, toProject, volumeFor, ctx.index, defense?.hook);
  const withVegas = toProject.filter((g) => usesVegas(g.gameId, g.team));
  const alone = new Map<string, PlayerProjection>();
  for (const p of projectPlayers(ctx.model, ctx.obs, withVegas, (gameId, team) => volumeOf(ctx.team.alone.get(teamGameKey(gameId, team))), ctx.index, defense?.hook)) {
    alone.set(`${teamGameKey(p.gameId, p.team)}|${p.id}`, p);
  }
  // The user's shadow calls: each team-game with one, projected again with the corner's tilts on that receiver. A call
  // counts only against the defense he's playing (a stale call for a corner on another team changes nothing).
  const applies = (id: string, gameId: string, team: string) => {
    const call = opts.shadows?.get(id);
    return !!call && call.defense === ctx.defense?.opponentOf(gameId, team);
  };
  const shadows = opts.shadows && defense ? opts.shadows : null;
  const called = new Map<string, PlayerProjection>();
  const callOf = new Map<string, ShadowCall>();
  if (shadows && shadows.size && ctx.model.defense) {
    const games = toProject.filter((g) => g.players.some((p) => applies(p.id, g.gameId, g.team)));
    const shadowed = defenseContext(ctx.model.defense, ctx.defense!.index, ctx.defense!.opponentOf, (gsis, _gameId, _team, base) => {
      const call = shadows.get(gsis);
      return call && call.defense === base.defense ? shadowOverride(base, call) : null;
    });
    for (const p of projectPlayers(ctx.model, ctx.obs, games, volumeFor, ctx.index, shadowed.hook)) {
      const call = shadows.get(p.id);
      if (!call || !applies(p.id, p.gameId, p.team)) continue;
      called.set(`${teamGameKey(p.gameId, p.team)}|${p.id}`, p);
      callOf.set(`${teamGameKey(p.gameId, p.team)}|${p.id}`, call);
    }
  }

  const gameOf = new Map(ctx.games.map((g) => [g.game_id, g]));
  const opponentOf = (gameId: string, team: string) => {
    const g = gameOf.get(gameId);
    return g ? (g.home_team === team ? g.away_team : g.home_team) : null;
  };
  const byGame = new Map(toProject.map((g) => [teamGameKey(g.gameId, g.team), g]));
  const missingByGame = new Map<string, ReturnType<typeof missingTeammates>>();

  const players = main.map((p): ModelPlayerRow => {
    const key = teamGameKey(p.gameId, p.team);
    const vegas = usesVegas(p.gameId, p.team);
    let reasons: string[] = [];
    if (opts.reasons) {
      const g = byGame.get(key)!;
      let missing = missingByGame.get(key);
      if (!missing) missingByGame.set(key, (missing = missingTeammates(ctx.model, ctx.obs, g, ctx.index)));
      const volume = vegas ? volumeOf(ctx.team.vegas.get(key)) : volumeOf(ctx.team.alone.get(key));
      if (volume) {
        reasons = explainProjection({
          model: ctx.model, projection: p, history: ctx.obs.get(p.id), volume, volumeLabel: vegas ? "model + Vegas" : "model alone",
          missing, nameOf: (id) => ctx.nameOf.get(id) ?? null,
        });
        reasons.push(...contextLines(ctx, p.gameId, p.team, vegas));
        const tilts = defense?.tiltsFor(p.gameId, p.team, p.season, p.week) ?? null;
        if (tilts && p.defense) reasons.push(...defenseLines(ctx, tilts, p, null));
        const c = called.get(`${key}|${p.id}`);
        const call = callOf.get(`${key}|${p.id}`);
        if (tilts && c?.defense && call) {
          const pts = computeLeagueFpts(c.stats, DEFAULT_SCORING, c.pos) - computeLeagueFpts(p.stats, DEFAULT_SCORING, p.pos);
          reasons.push(`With your shadow call (${call.name} on him): ${round2(computeLeagueFpts(c.stats, DEFAULT_SCORING, c.pos)).toFixed(1)} pts (${pts >= 0 ? "+" : "−"}${Math.abs(pts).toFixed(1)} on the model's own line)`);
          reasons.push(...defenseLines(ctx, shadowOverride(tilts, call).tilts, c, call));
        }
      }
    }
    const a = vegas ? alone.get(`${key}|${p.id}`) : undefined;
    const c = called.get(`${key}|${p.id}`);
    const call = callOf.get(`${key}|${p.id}`);
    return {
      gsis: p.id, sleeperId: ctx.sleeperOf.get(p.id) ?? null, name: ctx.nameOf.get(p.id) ?? null, pos: p.pos, team: p.team,
      opponent: opponentOf(p.gameId, p.team), gameId: p.gameId, kickoffAt: gameOf.get(p.gameId)?.kickoff_at ?? null, tier: p.tier,
      fpts: round2(computeLeagueFpts(p.stats, DEFAULT_SCORING, p.pos)), stats: roundStats(p.stats),
      statsAlone: a ? roundStats(a.stats) : null, vegas, pffBehind: !!p.pffBehind, reasons,
      calls: c && call ? { shadow: { cornerId: call.cornerId, name: call.name }, fpts: round2(computeLeagueFpts(c.stats, DEFAULT_SCORING, c.pos)), stats: roundStats(c.stats) } : null,
    };
  });

  const teams: TeamRunSummary[] = toProject.map((g) => {
    const key = teamGameKey(g.gameId, g.team);
    const vegas = usesVegas(g.gameId, g.team);
    const pick = (vegas ? ctx.team.vegas.get(key) : ctx.team.alone.get(key))?.values ?? {};
    const round = (v: Record<string, number>) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round2(x)]));
    const c = ctx.teamContexts?.get(key);
    const effects = (vegas ? ctx.team.vegas : ctx.team.alone).get(key)?.effects;
    return {
      team: g.team, opponent: opponentOf(g.gameId, g.team) ?? "", gameId: g.gameId, kickoffAt: gameOf.get(g.gameId)?.kickoff_at ?? null,
      vegas, values: round(pick), alone: vegas ? round(ctx.team.alone.get(key)?.values ?? {}) : null,
      ...(c && effects ? {
        context: {
          weather: c.weather, qb: c.qbId, caller: c.callerName, callerNew: round2(c.callerNew),
          effects: Object.fromEntries(Object.entries(effects).map(([grp, e]) => [grp, round(e ?? {})])),
        },
      } : {}),
    };
  });
  return { players, teams };
}

/** The defense's reason lines for one player (defenseReasons), with or without a shadow call. */
function defenseLines(ctx: ModelContext, tilts: DefenseTilts, p: PlayerProjection, call: ShadowCall | null): string[] {
  if (!ctx.model.defense || !p.defense) return [];
  return defenseReasons({
    model: ctx.model.defense, tilts, pos: p.pos, rates: p.rates, mult: p.defense.mult, tgtChange: p.defense.tgtChange,
    shadow: call ? { name: call.name, profile: call.profile } : null,
  });
}

// ── Readiness ────────────────────────────────────────────────

/** Every game of the week is in nfl_team_games for both teams and has player rows: nflverse has loaded it. */
export function weekFullyLoaded(inputs: Pick<ModelInputs, "season" | "games" | "teamRows" | "rows">, week: number): boolean {
  const games = inputs.games.filter((g) => g.season === inputs.season && g.week === week);
  if (games.length === 0) return false;
  const teamRows = new Set(inputs.teamRows.filter((t) => t.season === inputs.season && t.week === week).map((t) => teamGameKey(t.game_id, t.team)));
  const withPlayers = new Set(inputs.rows.filter((r) => r.season === inputs.season && r.week === week && r.game_id && r.team).map((r) => teamGameKey(r.game_id!, r.team!)));
  return games.every((g) => [g.home_team, g.away_team].every((t) => teamRows.has(teamGameKey(g.game_id, t)) && withPlayers.has(teamGameKey(g.game_id, t))));
}

/** Share of PFF games this side of a week that PFF has been read for (null = none registered). */
export const PFF_READY_SHARE = 0.97;
export function pffReadShare(
  pffGames: readonly { season: number; week: number; fetched_at: string | null }[], season: number, week: number
): number | null {
  const before = pffGames.filter((g) => g.season === season - 1 || (g.season === season && g.week < week));
  if (before.length === 0) return null;
  return before.filter((g) => g.fetched_at).length / before.length;
}
