// ============================================================
// One run of the projection model on the live tables (stage 6 of the
// 2026-11-29 prediction-model plan: the shadow run). Pure: rows in (the
// migration-112 shapes the cron reads from Supabase), stat lines out.
// ============================================================
// prepareModel      the work every run shares: each player's played games
//                   (observations), depth tiers, starting QBs, and every
//                   offense's volume this season from the team layer, alone
//                   and + Vegas
// liveTeamGames     who suits up for the games still ahead: everyone who
//                   played in his team's last game, plus a starter on this
//                   week's depth chart (a player back from injury, a new
//                   signing), plus a player traded in since his last game;
//                   minus anyone Sleeper lists on another team or none. With
//                   the availability model (stage 9): each one's chance to
//                   play (the week's injury report and practice, injury
//                   type, games just missed; after the inactives, ESPN's
//                   inactive list), the ones under 5% ruled out, the rest
//                   in the base scenario (≥ 50%) or a flip, and his usage
//                   when he plays (first game back, playing hurt). Without
//                   it (the stage-6 rule): Sleeper Out / IR / Doubtful / PUP /
//                   Suspended or the report's Out / Doubtful rule him out.
//                   One QB per team, the starter (the chart's next QB when
//                   he's out; an uncertain starter is a swap with him)
// withLiveStarters  the team layer again with the QB who suits up as each
//                   offense's starter (stage 8: a backup's own profile)
// projectWeek       the stat lines (given he plays, mixed over who else might
//                   sit: availabilityMix.ts; with a share held back for the
//                   players the live list misses, stage 10b: availability.ts
//                   heldBackFor): + Vegas where a line is posted, the model
//                   alone otherwise (checkpoint 1, 11/30); the alone line is
//                   kept next to a Vegas one; the opposing defense's tilts by
//                   alignment (stage 7, defenseLayer.ts) in both; the
//                   user's CB shadow calls (shadow.ts) as a second line on
//                   the WRs they cover, never in the model's own; the
//                   reasons when asked (stage 8: the weather, the starting
//                   QB's profile and the play-caller, with what each adds)
//                   With the ranges model (stage 10, gameSim.ts): every game
//                   simulated, each row's bust / median / boom lines and
//                   spike / dud odds (relative to his own projection;
//                   DEFAULT_SCORING, given he plays), and
//                   the yardage-bonus chances added to his stat line
// retroTeamGames    a played week the way the backtest projects it: who
//                   played suits up, from the games before it only
// addCallLines      (stage 11) the user's calls on players (playerCalls.ts:
//                   plays / sits, takes a teammate's role, more / less work):
//                   liveTeamGames again with the calls, the team-games they
//                   touch projected again (CB shadows included), each row's
//                   line with every call kept beside the model's own
//                   (`calls`), which never moves
// ============================================================

import { computeLeagueFpts, DEFAULT_SCORING } from "../helpers/scoring";
import type { DepthChartRow, GameRow, PlayerGameRow, TeamGameRow } from "../nflverse/ingest";
import { defenseContext, defenseGamesFor, defenseIndex, defenseReasons, opponentLookup, type DefenseGame, type DefenseTilts } from "./defenseLayer";
import type { PffRoleIndex } from "./pffRoles";
import { shadowOverride, type ShadowCall } from "./shadow";
import { callText, type AppliedCalls, type CallsLine, type PlayerCall } from "./playerCalls";
import {
  buildObservations, depthTierIndex, explainProjection, gameOrder, missingTeammates, modelPosition, playedTeamGames,
  projectPlayers, startingQbs, teamGameKey, teamHistoryIndex, tierFor, tierKey,
  type DefenseHook, type DepthTier, type ModelPosition, type PlayerGameObs, type PlayerLayerModel, type PlayerProjection, type TeamGameToProject,
  type TeamHistoryIndex, type TeamVolume,
} from "./playerLayer";
import { projectTeamGames, type TeamLayerModel, type TeamProjection } from "./teamLayer";
import { buildTeamContexts, type ContextSources } from "./contextRun";
import { PLAY_CALLER_SEED } from "./playCallers";
import { effectText, type ContextGroup, type TeamGameContext } from "./teamContext";
import { weatherLine, type GameWeatherInput } from "./weather";
import {
  applyHeldBack, availabilityLine, heldBackFor, heldBackLine, injuryGroup, playProbability, postInactivesProbability, practiceCode, reportCode,
  unlistedPhase, usageFactor, usageLine, heldReportLine, type PracticeCode, type ReportCode,
  type AvailabilityInput, type AvailabilityModel, type InjuryGroup,
} from "./availability";
import { projectWithAvailability, type AvailabilityFlip, type AvailabilityGame, type MixedProjection } from "./availabilityMix";
import { DEFAULT_SIMS, weekRanges, weekRowKey, type PlayerRange, type RangesModel } from "./gameSim";

// ── Inputs ───────────────────────────────────────────────────

import { applyRookieFactor, rookieFactorLine, rookieWeekFactor, type RookieWeeklyModel } from "./rookieWeekly";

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
  ids: readonly { gsis_id: string; sleeper_id: string | null; rookie_year?: number | null; draft_number?: number | null }[];
  /** Stage 16: the factors on this season's rookies' weekly lines (rookieWeekly.ts). Absent = none: the offline
   *  backtests leave it out, because the factors are fitted on their lines. */
  rookieWeekly?: RookieWeeklyModel | null;
  /** Stage 8: the team layer's context sources (weather per game, play-callers, older seasons' sums). Absent = no
   *  weather, the built-in play-caller table, no older history. */
  context?: ContextSources;
}

/** A Sleeper directory entry (the fields the run reads). */
export interface DirectoryPlayer {
  team: string | null;
  injury_status?: string | null;
  full_name?: string | null;
  /** Sleeper's age in years (rest of season: the age band of his weekly miss rate). */
  age?: number | null;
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
  /** Stage 16: this season's rookies (gsis → overall pick, null = undrafted) and the factors on their weekly lines
   *  (rookieWeekly.ts). Absent (the offline backtests, whose lines the factors are fitted on) = no factor. */
  rookies?: ReadonlyMap<string, number | null>;
  rookieWeekly?: RookieWeeklyModel | null;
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
  const rookies = new Map<string, number | null>();
  for (const i of inputs.ids) if (i.rookie_year === season) rookies.set(i.gsis_id, i.draft_number ?? null);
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
    ...(inputs.rookieWeekly ? { rookies, rookieWeekly: inputs.rookieWeekly } : {}),
  };
}

/**
 * Stage 14 (schedule strength): the same context with every offense facing a league-average opponent and no defense
 * tilts, the model alone. A player's line here is his line "against an average defense"; his real line ÷ this one
 * is the matchup.
 */
export function neutralOpponentContext(ctx: ModelContext, toProject: (g: { season: number; week: number }) => boolean): ModelContext {
  const neutral = new Map(projectTeamGames(ctx.teamModel, ctx.games, ctx.inputs.teamRows, toProject, false, ctx.teamContexts, { neutralOpponent: true })
    .map((p) => [teamGameKey(p.gameId, p.team), p]));
  return { ...ctx, team: { alone: neutral, vegas: neutral }, defense: null };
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
/** With the availability model: a player who played in one of his team's last this-many games (this season) is a
 *  candidate even if he missed the last one (back from injury, a healthy scratch); his chance reads the games missed. */
export const RECENT_GAMES = 4;

/** A team's game statuses are posted by about this long before its kickoff (Friday afternoon for a Sunday game,
 *  Wednesday for a Thursday one). From then a report with no status on it is read as final: nobody on it is in doubt. */
export const FINAL_REPORT_LEAD_MS = 26 * 3600_000;

/** The week's injury report row (nfl_injury_reports) the availability model reads. */
export interface ReportDetail {
  report_status: string | null;
  practice_status?: string | null;
  report_primary?: string | null;
  practice_primary?: string | null;
  /** His team on the report (which team's statuses a status row posts). */
  team?: string | null;
}

export interface LiveWeekInput {
  week: number;
  /** The week's games still ahead (none of their teams has kicked off). */
  games: readonly { gameId: string; home: string; away: string }[];
  /** Sleeper's directory by Sleeper id (null = not read: every candidate keeps his nflverse team). */
  directory: Readonly<Record<string, DirectoryPlayer>> | null;
  /** The week's injury report (nfl_injury_reports): gsis → status, or the row (stage 9 reads practice and injury). */
  report: ReadonlyMap<string, string | null | ReportDetail>;
  /** Stage 9: the availability model. Absent = the stage-6 rule (Questionable plays, Doubtful / Out / IR don't). */
  availability?: AvailabilityModel | null;
  /** When the report was read (ms since the epoch). The availability model was fitted on FINAL weekly reports: a
   *  Questionable there is a team's own call two days before the game, and with a missed practice it is the harshest
   *  cell the fit has (`Q|DNP`). Mid-week no team has posted a status, but Sleeper tags everyone on the practice
   *  report "Questionable", and the run falls back to Sleeper's tag: a Wednesday DNP read as a final Q|DNP put
   *  healthy starters at 32–58% to play (Nabers, DeVonta Smith, Burrow; the user, 2026-12-03: "wild sit start
   *  suggestions"). With this set, Sleeper's Questionable and the practice line beside it count for a player only
   *  once his team's report is final: someone on the team has a game status on the report, or its game is within
   *  FINAL_REPORT_LEAD_MS. A status of his own on the report always counts, and so does Sleeper's Out or Doubtful
   *  (a team rules a player out early). Absent = the report is final (a backtest, a played week). */
  reportAsOf?: number;
  /** Last week's report statuses (gsis → status): "listed last week". */
  lastReport?: ReadonlyMap<string, string | null>;
  /** After the inactives (ESPN): the teams whose inactives are out, and who's inactive. */
  inactives?: { teams: ReadonlySet<string>; out: ReadonlySet<string> } | null;
  /** Stage 11: the user's calls for the week (gsis → call). Absent = the model's own week. */
  calls?: ReadonlyMap<string, PlayerCall> | null;
  /** Stage 14 (rest of season): `week` is a later week projected from now. The list is built as of this week (the week
   *  whose games are next: who played lately, trades), the chart and the games are `week`'s. */
  asOfWeek?: number;
  /** Stage 14: each candidate's chance for a later week from what's known now (restOfSeason.ts: a healthy player's
   *  weekly miss rate, a hurt player's chance of being back by then). */
  ahead?: (c: AheadCandidate) => { a: PlayerAvailability } | { out: string };
  /** His team's games this season a candidate may have last played in (default RECENT_GAMES). */
  recentGames?: number;
  /** The most flips per offense (default MAX_FLIPS). */
  maxFlips?: number;
  /** A chance to play at or past this counts as sure in the mixture (default MIX_SURE). */
  mixSure?: number;
}

/** What the rest-of-season chance reads about one candidate (LiveWeekInput.ahead). */
export interface AheadCandidate {
  id: string;
  pos: ModelPosition;
  team: string;
  /** His availability for the week whose games are next. */
  now: { a: PlayerAvailability } | { out: string };
  /** Sleeper has him on a list the model doesn't read as a game status (IR, PUP, Sus…). */
  hardOut: boolean;
  /** On this week's injury or practice report. */
  listed: boolean;
  injury: InjuryGroup | null;
  /** His team's games in a row he missed just before this week. */
  missed: number;
  age: number | null;
}

/** A call that touched a team-game (stage 11), or one that couldn't. */
export interface CallApplied {
  id: string;
  gameId: string;
  team: string;
  pos: ModelPosition;
}

export interface RuledOut {
  id: string;
  team: string;
  pos: ModelPosition;
  why: string;
}

/** One player's availability this week (stage 9). */
export interface PlayerAvailability {
  /** P(plays). */
  p: number;
  /** × his shares when he plays. */
  usage: number;
  /** The model's inputs (null after the inactives, or with no model). */
  input: AvailabilityInput | null;
  /** Read after the inactives were out. */
  post: boolean;
  /** What wasn't counted because his team's game statuses weren't posted yet (LiveWeekInput.reportAsOf): Sleeper's
   *  mid-week Questionable, his practice line, or both. */
  held?: { tag: boolean; practice: PracticeCode | null };
  /** The other QB of a swap: the QB (gsis) he starts behind. One QB plays, so his chance is what that QB's leaves. */
  behind?: string;
}

export interface LiveWeek {
  /** The base scenario: who suits up at his likelier outcome. */
  toProject: TeamGameToProject[];
  ruledOut: RuledOut[];
  /** Suiting up from the depth chart, a trade, or (with the availability model) one of his team's recent games — not
   *  its last one. */
  added: { id: string; team: string; why: "chart" | "traded" | "recent" | "call" }[];
  /** Stage 11 (with `calls`): the calls that changed a team-game, and the ones that couldn't (not on a team playing in
   *  these games, or already out in the model's own week). */
  calls?: { applied: CallApplied[]; skipped: { id: string; why: string }[] };
  /** Stage 9: each offense's flips (an uncertain player sitting or playing, a QB swap), each player's chance, and the
   *  model's usage multipliers (the reasons quote them). Stage 10b: the shares held back for players the list misses
   *  (absent = none: projectWeek leaves the lines as they are). */
  availability?: { games: AvailabilityGame[]; players: Map<string, PlayerAvailability>; usage: AvailabilityModel["usage"]; unlisted?: AvailabilityModel["unlisted"] };
}

type CandidateWhy = "last" | "chart" | "traded" | "recent" | "call";

/** Under this chance to play he's ruled out (Doubtful plays ~1% of the time, Out ~0.1%). */
export const MIN_PLAY = 0.05;
/** A chance to play at or past this counts as sure in the mixture (his own chance still scales his expected points). */
export const MIX_SURE = 0.9;
/** The most flips per offense (the most uncertain first): the week's run costs 1 + this many player-layer passes. Past
 *  it, a player at 50%+ counts as sure and one under 50% is left out. */
export const MAX_FLIPS = 12;

const reportOf = (r: string | null | ReportDetail | undefined): ReportDetail | null =>
  r == null ? null : typeof r === "string" ? { report_status: r } : r;

/** Sleeper tags the model doesn't read as a game status: IR, PUP, Sus, NFI, COV… (Q / D / O are the report's). */
const sleeperHardOut = (status: string | null | undefined): boolean => {
  const s = (status ?? "").trim();
  return sleeperRulesOut(s) && reportCode(s) == null;
};

const pctText = (p: number) => `${Math.round(p * 100)}%`;

export function liveTeamGames(ctx: ModelContext, input: LiveWeekInput): LiveWeek {
  const { season } = ctx;
  const order = gameOrder(season, input.asOfWeek ?? input.week);
  const model = input.availability ?? null;
  const maxFlips = input.maxFlips ?? MAX_FLIPS;
  const mixSure = input.mixSure ?? MIX_SURE;
  const lastBefore = (id: string): PlayerGameObs | null => {
    let last: PlayerGameObs | null = null;
    for (const o of ctx.obs.get(id) ?? []) if (o.order < order) last = o;
    return last;
  };
  const teamOrders = new Map<string, number[]>();
  for (const [team, list] of ctx.index) {
    teamOrders.set(team, [...new Set(list.filter((g) => g.order < order).map((g) => g.order))].sort((a, b) => a - b));
  }
  const teamLastOrder = new Map<string, number>();
  for (const [team, orders] of teamOrders) if (orders.length) teamLastOrder.set(team, orders[orders.length - 1]);
  /** His team's games this season since his last game for it (0 = he played its last game). */
  const missedGames = (id: string, team: string): number => {
    const last = lastBefore(id);
    const orders = (teamOrders.get(team) ?? []).filter((o) => o >= gameOrder(season, 1));
    const since = last && last.team === team ? last.order : -Infinity;
    return orders.filter((o) => o > since).length;
  };
  const kickoffOf = new Map(ctx.games.map((g) => [g.game_id, g.kickoff_at]));
  // Is a team's report final yet (LiveWeekInput.reportAsOf)? The report is the week's whose games are next, so a
  // later week projected from now (asOfWeek) asks about that week's kickoff too.
  const teamsWithStatus = new Set<string>();
  const reportKickoff = new Map<string, number>();
  if (input.reportAsOf != null) {
    for (const r of input.report.values()) {
      const row = reportOf(r);
      if (row?.team && reportCode(row.report_status) != null) teamsWithStatus.add(row.team);
    }
    const reportWeek = input.asOfWeek ?? input.week;
    for (const g of ctx.games) {
      if (g.season !== season || g.week !== reportWeek || g.kickoff_at == null) continue;
      const at = Date.parse(g.kickoff_at);
      if (!Number.isFinite(at)) continue;
      reportKickoff.set(g.home_team, at);
      reportKickoff.set(g.away_team, at);
    }
  }
  /** Mid-week for this team: none of its game statuses is posted and its game is more than FINAL_REPORT_LEAD_MS off. */
  const reportPending = (team: string): boolean => {
    if (input.reportAsOf == null || teamsWithStatus.has(team)) return false;
    const at = reportKickoff.get(team);
    return at == null || at - input.reportAsOf > FINAL_REPORT_LEAD_MS;
  };
  /** His game status and last practice as the availability model should read them. The report's own status always
   *  counts. Without one, Sleeper's tag stands in; but while his team's report is pending, Sleeper's Questionable and
   *  the practice line are held back (Out and Doubtful still count). */
  const reportInputs = (report: ReportDetail | null, status: string | null, team: string):
    { report: ReportCode | null; practice: PracticeCode | null; held: PlayerAvailability["held"] } => {
    const practice = practiceCode(report?.practice_status);
    const own = reportCode(report?.report_status);
    if (own != null) return { report: own, practice, held: undefined };
    const tag = reportCode(status);
    if (!reportPending(team) || tag === "Out" || tag === "Doubtful") return { report: tag, practice, held: undefined };
    return { report: null, practice: null, held: tag != null || practice != null ? { tag: tag === "Questionable", practice } : undefined };
  };
  const thursday = (gameId: string) => {
    const k = kickoffOf.get(gameId);
    return k != null && new Date(Date.parse(k) - 5 * 3600_000).getUTCDay() === 4;
  };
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

  // Stage 11: the user's calls. A player who plays or takes a role by the call suits up for the team Sleeper lists him on
  // (else his last team, else the team whose chart has him), at his last position.
  const calls = input.calls && input.calls.size ? input.calls : null;
  const chartTeamOf = (id: string): string | null => {
    for (const g of input.games) for (const team of [g.home, g.away]) if (ctx.tiers.get(tierKey(season, input.week, team))?.has(id)) return team;
    return null;
  };
  const callTeam = (id: string): string | null => currentTeam(id, lastBefore(id)?.team ?? chartTeamOf(id) ?? "") || null;
  const callPos = (id: string, chart: ReturnType<typeof ctx.tiers.get>): ModelPosition | null =>
    lastBefore(id)?.pos ?? chart?.get(id)?.pos ?? modelPosition(ctx.nflversePos.get(id));
  /** The depth tier of the role he takes: the teammate's in his last game, else the teammate's on this week's chart. */
  const roleTier = (roleId: string, chart: ReturnType<typeof ctx.tiers.get>): DepthTier | null => {
    const t = lastBefore(roleId)?.tier ?? chart?.get(roleId)?.tier ?? null;
    return t != null && t >= 1 ? (t as DepthTier) : null;
  };
  const callApplied: CallApplied[] = [];

  const ruledOut: RuledOut[] = [];
  const added: LiveWeek["added"] = [];
  const toProject: TeamGameToProject[] = [];
  const availGames: AvailabilityGame[] = [];
  const availPlayers = new Map<string, PlayerAvailability>();
  const traded = new Map<string, string[]>(); // new team → players whose last game was for another team
  if (input.directory) {
    for (const [id] of ctx.obs) {
      const last = lastBefore(id);
      if (!last || last.season !== season || order - last.order > TRADED_RECENT_WEEKS) continue;
      const now = currentTeam(id, last.team);
      if (now && now !== last.team) (traded.get(now) ?? traded.set(now, []).get(now)!).push(id);
    }
  }

  /** availabilityOf with the user's call on him: sits = out, plays = sure (even past a designation), usage × his own. */
  const availabilityWithCall = (id: string, pos: ModelPosition, team: string, gameId: string, starter: boolean, why: CandidateWhy):
    { a: PlayerAvailability } | { out: string } => {
    const call = calls?.get(id);
    if (call?.play === "sits") return { out: "your call: sits" };
    let res = availabilityOf(id, pos, team, gameId, starter, why);
    if (call?.play === "plays") res = { a: "a" in res ? { ...res.a, p: 1 } : { p: 1, usage: 1, input: null, post: false } };
    if ("a" in res && call?.usage) res = { a: { ...res.a, usage: res.a.usage * call.usage } };
    return res;
  };

  /** P(plays) and usage for one candidate (null = ruled out, with why); a later week's through `ahead`. */
  const availabilityOf = (id: string, pos: ModelPosition, team: string, gameId: string, starter: boolean, why: CandidateWhy):
    { a: PlayerAvailability } | { out: string } => {
    const now = availabilityNow(id, pos, team, gameId, starter, why);
    if (!input.ahead) return now;
    const report = reportOf(input.report.get(id));
    return input.ahead({
      id, pos, team, now, hardOut: sleeperHardOut(dirOf(id)?.injury_status),
      listed: ((r) => r.report != null || r.practice != null)(reportInputs(report, dirOf(id)?.injury_status ?? null, team)),
      injury: injuryGroup(report?.report_primary ?? report?.practice_primary), missed: why === "last" || why === "traded" ? 0 : missedGames(id, team),
      age: dirOf(id)?.age ?? null,
    });
  };
  const availabilityNow = (id: string, pos: ModelPosition, team: string, gameId: string, starter: boolean, why: CandidateWhy):
    { a: PlayerAvailability } | { out: string } => {
    const status = dirOf(id)?.injury_status ?? null;
    const report = reportOf(input.report.get(id));
    if (!model) {
      if (isRuledOut(status, report?.report_status)) return { out: sleeperRulesOut(status) ? `Sleeper: ${status}` : `injury report: ${report?.report_status}` };
      return { a: { p: 1, usage: 1, input: null, post: false } };
    }
    if (sleeperHardOut(status)) return { out: `Sleeper: ${status}` };
    const read = reportInputs(report, status, team);
    const heldBack = read.held ? { held: read.held } : {};
    const x: AvailabilityInput = {
      pos, starter, report: read.report, practice: read.practice,
      injury: injuryGroup(report?.report_primary ?? report?.practice_primary), missed: why === "last" || why === "traded" ? 0 : missedGames(id, team),
      listedLastWeek: reportCode(input.lastReport?.get(id)) != null, thursday: thursday(gameId),
    };
    if (input.inactives?.teams.has(team)) {
      if (input.inactives.out.has(id)) return { out: "inactive" };
      return { a: { p: postInactivesProbability(model, false, starter, x), usage: usageFactor(model, x), input: x, post: true, ...heldBack } };
    }
    const p = playProbability(model, x);
    if (p < MIN_PLAY) return { out: `${x.report ?? "listed"}: plays ${pctText(p)} of the time like this` };
    return { a: { p, usage: usageFactor(model, x), input: x, post: false, ...heldBack } };
  };

  for (const g of input.games) {
    for (const team of [g.home, g.away]) {
      const chart = ctx.tiers.get(tierKey(season, input.week, team));
      const candidates = new Map<string, { pos: ModelPosition; why: CandidateWhy }>();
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
      // With the availability model: his team's earlier recent games this season (QBs keep the one-QB rule).
      if (model) {
        const recent = new Set((teamOrders.get(team) ?? []).filter((o) => o >= gameOrder(season, 1)).slice(-(input.recentGames ?? RECENT_GAMES)));
        for (const g2 of ctx.index.get(team) ?? []) {
          if (!recent.has(g2.order) || g2.order === lastOrder) continue;
          for (const o of g2.players) {
            // A later week (stage 14): a QB who is hurt now may be back by then (the one-QB rule below still holds).
            if ((o.pos === "QB" && !input.ahead) || candidates.has(o.gsis)) continue;
            const last = lastBefore(o.gsis);
            if (last && last.team === team && last.season === season) candidates.set(o.gsis, { pos: o.pos, why: "recent" });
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
      // The user's calls: a player who plays or takes a role by the call is a candidate (back from IR, a call-up).
      for (const [id, call] of calls ?? []) {
        if (candidates.has(id) || !(call.play === "plays" || call.roleOf) || callTeam(id) !== team) continue;
        const pos = callPos(id, chart);
        if (pos) candidates.set(id, { pos, why: "call" });
      }

      const players: TeamGameToProject["players"] = [];
      const flips: AvailabilityFlip[] = [];
      const chances = new Map<string, PlayerAvailability>();
      for (const [id, c] of candidates) {
        if (currentTeam(id, team) !== team) continue;
        const call = calls?.get(id);
        // His tier is the chart's. No game id: nflverse lists a QB for a game before it's played (the team's last
        // starter, carried forward), and tierFor would read that as "who started" (see the one-QB note below).
        const ownTier: DepthTier = tierFor(id, c.pos, ctx.nflversePos.get(id) ?? c.pos, null, team, chart, ctx.starters);
        const role = call?.roleOf && c.pos !== "QB" ? call.roleOf.gsis : null;
        const tier: DepthTier = role ? roleTier(role, chart) ?? ownTier : ownTier;
        // A QB's chance always reads as a starter's: the fit only ever saw the QB who starts (fit-availability.ts), so
        // its `backup` term is the other positions'.
        const res = availabilityWithCall(id, c.pos, team, g.gameId, c.pos === "QB" || chart?.get(id)?.tier === 1, c.why);
        if ("out" in res) {
          ruledOut.push({ id, team, pos: c.pos, why: res.out });
          continue;
        }
        chances.set(id, res.a);
        players.push({ id, pos: c.pos, tier, ...(res.a.usage !== 1 ? { usage: res.a.usage } : {}), ...(role ? { roleOf: role } : {}) });
        if (c.why !== "last" && (c.why !== "recent" || res.a.p >= 0.5)) added.push({ id, team, why: c.why });
      }
      // One QB: the starter. The backtest suits up a backup only when he played (an injury, a blowout); live,
      // a backup who played last week (filling in) would split the dropbacks with a starter who's back.
      //
      // Who starts (follow-up F1, 2026-12-04): the chart's first QB who can play, at his own chance; an uncertain
      // one swaps with the chart's next. Until then the run read nflverse's QB for the game ahead as the starter
      // and a fill-in's chance as a backup's: with Herbert back at practice after one missed game, Uiagalelei
      // (who started it) got 84% and Herbert the 16% left over, his own report never read; Rattler, the only
      // healthy QB New Orleans had, got 84% too. On 2025 (ESPN's daily charts, the ones the live run reads;
      // scripts/model/qb-starter-measure.ts) the run's QB started 93.8% of team-games that way and 98.0% this
      // way (Brier 0.094 → 0.035); with the chart of three days before kickoff, 93.6% → 97.5%. The older weekly
      // chart files (2022–2024) go stale and do better with the last starter (92.7% vs 90.4%): not what runs live.
      const qbOrder = (id: string) => chart?.get(id)?.order ?? 99;
      const nextQb = (skip: ReadonlySet<string>) => [...(chart ?? [])].filter(([, c]) => c.pos === "QB").sort((a, b) => a[1].order - b[1].order)
        .map(([id]) => id).find((id) => !skip.has(id) && currentTeam(id, team) === team && !ruledOut.some((r) => r.id === id && r.team === team)
          && calls?.get(id)?.play !== "sits"
          && !(model ? sleeperHardOut(dirOf(id)?.injury_status) || (!input.ahead && reportCode(reportOf(input.report.get(id))?.report_status) === "Out")
            : isRuledOut(dirOf(id)?.injury_status, reportOf(input.report.get(id))?.report_status)));
      // The chart's QB1 is out: the chart's next QB who can play starts, whether or not he played the last game
      // (2025 week 11, Giants: Dart out, Winston second on the chart and starting, Wilson the one who had come in).
      // One who didn't play it reads his own report with no games missed (a backup isn't back from anything).
      if (!players.some((p) => p.pos === "QB" && p.tier === 1)) {
        for (let next = nextQb(new Set()); next && !players.some((p) => p.id === next); next = nextQb(new Set())) {
          const res = availabilityWithCall(next, "QB", team, g.gameId, true, "last");
          if ("out" in res) {
            ruledOut.push({ id: next, team, pos: "QB", why: res.out }); // nextQb skips him from here on
            continue;
          }
          players.push({ id: next, pos: "QB", tier: 1 });
          chances.set(next, res.a);
          added.push({ id: next, team, why: "chart" });
          break;
        }
      }
      // Nobody on the chart: the QB highest on it among those who played, else the one who played most recently.
      promoteStartingQb(players, chart, (id) => lastBefore(id)?.order ?? 0);
      // The user's call that a QB plays: he's the starter (one QB plays), whoever the chart has.
      const calledQb = players.find((p) => p.pos === "QB" && calls?.get(p.id)?.play === "plays");
      if (calledQb) for (const p of players) if (p.pos === "QB") p.tier = p === calledQb ? 1 : 2;
      const starter = players.find((p) => p.pos === "QB" && p.tier === 1);
      // An uncertain starter (stage 9): a swap with the next QB, the likelier one in the base.
      const starterP = starter ? chances.get(starter.id)?.p ?? 1 : 1;
      let swap: { backup: string } | null = null;
      if (model && starter && starterP < mixSure) {
        const inList = players.filter((p) => p.pos === "QB" && p !== starter).sort((a, b) => qbOrder(a.id) - qbOrder(b.id))[0]?.id;
        const backup = nextQb(new Set([starter.id])) ?? inList;
        if (backup) swap = { backup };
      }
      for (let i = players.length - 1; i >= 0; i--) {
        const p = players[i];
        if (p.pos !== "QB" || p === starter) continue;
        players.splice(i, 1);
        if (swap?.backup === p.id) continue;
        chances.delete(p.id); // no row, so no chance: the one he had was his as the starter
        ruledOut.push({ id: p.id, team, pos: "QB", why: calledQb && p !== calledQb ? "your call: another QB starts" : "backup QB" });
      }
      if (swap && starter) {
        const backupEntry = { id: swap.backup, pos: "QB" as const, tier: 1 as const };
        if (starterP >= 0.5) {
          flips.push({ id: starter.id, chance: 1 - starterP, drop: [starter.id], add: [backupEntry] });
        } else {
          players.splice(players.indexOf(starter), 1, backupEntry);
          flips.push({ id: starter.id, chance: starterP, drop: [swap.backup], add: [{ ...starter, tier: 1 }] });
        }
        chances.set(swap.backup, { p: 1 - starterP, usage: 1, input: null, post: false, behind: starter.id });
      }
      // The other uncertain players: in the base at 50%+ (a flip sits him), out of it under 50% (a flip plays him).
      const ranked = players.filter((p) => p.pos !== "QB" && (chances.get(p.id)?.p ?? 1) < mixSure)
        .sort((a, b) => Math.abs(0.5 - chances.get(a.id)!.p) - Math.abs(0.5 - chances.get(b.id)!.p));
      const uncertain = ranked.slice(0, Math.max(0, maxFlips - flips.length));
      // Past the cap: under 50% he's left out (no line), 50%+ he counts as sure.
      for (const p of ranked.slice(uncertain.length)) {
        const chance = chances.get(p.id)!.p;
        if (chance >= 0.5) continue;
        players.splice(players.indexOf(p), 1);
        chances.delete(p.id);
        ruledOut.push({ id: p.id, team, pos: p.pos, why: `plays ${pctText(chance)} of the time like this (past the flip cap)` });
      }
      for (const p of uncertain) {
        const chance = chances.get(p.id)!.p;
        if (chance >= 0.5) flips.push({ id: p.id, chance: 1 - chance, drop: [p.id], add: [] });
        else {
          players.splice(players.indexOf(p), 1);
          flips.push({ id: p.id, chance, drop: [], add: [p] });
        }
      }
      const tg: TeamGameToProject = { gameId: g.gameId, season, week: input.week, team, players };
      toProject.push(tg);
      // Which calls touched this team-game: a player in it (or in one of its flips) by a call, or ruled out by one.
      for (const [id] of calls ?? []) {
        const pos = players.find((p) => p.id === id)?.pos ?? flips.flatMap((f) => f.add).find((a) => a.id === id)?.pos
          ?? ruledOut.find((r) => r.id === id && r.team === team && r.why.startsWith("your call"))?.pos;
        if (pos) callApplied.push({ id, gameId: g.gameId, team, pos });
      }
      if (model) {
        availGames.push({ game: tg, flips });
        for (const [id, a] of chances) availPlayers.set(id, a);
      }
    }
  }
  const skipped = [...(calls?.keys() ?? [])].filter((id) => !callApplied.some((c) => c.id === id)).map((id) => {
    const team = callTeam(id);
    return { id, why: team && input.games.some((g) => g.home === team || g.away === team) ? "the model's own week already has him that way" : "not on a team playing in these games" };
  });
  return {
    toProject, ruledOut, added,
    ...(calls ? { calls: { applied: callApplied, skipped } } : {}),
    ...(model ? { availability: { games: availGames, players: availPlayers, usage: model.usage, ...(model.unlisted ? { unlisted: model.unlisted } : {}) } } : {}),
  };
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
  /** The line with the user's calls (a CB shadow; stage 11: plays / sits, a role, more / less work, a teammate's call)
   *  when one changed it; `stats` stays the model's own. */
  calls: CallsLine | null;
  /** Stage 9: P(plays) (1 without the availability model). `stats` / `fpts` are his line given he plays; expected = fpts × pPlay. */
  pPlay: number;
  /** What the chance read (null without the availability model). */
  availability: RowAvailability | null;
  /** Stage 10: his simulated range in DEFAULT_SCORING points, given he plays (null without the ranges model). */
  range: PlayerRange | null;
}

/** The availability inputs saved with a row (projection_model_rows.availability, migration 116). */
export interface RowAvailability {
  p: number;
  usage: number;
  report: string | null;
  practice: string | null;
  injury: string | null;
  missed: number;
  /** Read after the inactives were out. */
  post: boolean;
  /** The other QB of a swap: the QB (gsis) he starts behind (PlayerAvailability.behind). */
  behind?: string;
}

const rowAvailability = (a: PlayerAvailability | undefined): RowAvailability | null => a ? {
  p: Math.round(a.p * 1000) / 1000, usage: Math.round(a.usage * 1000) / 1000, report: a.input?.report ?? null, practice: a.input?.practice ?? null,
  injury: a.input?.injury ?? null, missed: a.input?.missed ?? 0, post: a.post, ...(a.behind ? { behind: a.behind } : {}),
} : null;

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
 *  user's CB shadow calls for the week (receiver gsis → call), each one's line kept apart from the model's own.
 *  `availability` (stage 9, liveTeamGames): each line given he plays, mixed over who else might sit, with his chance. */
export function projectWeek(
  ctx: ModelContext, toProject: readonly TeamGameToProject[],
  opts: { reasons: boolean; shadows?: ReadonlyMap<string, ShadowCall>; availability?: LiveWeek["availability"]; ranges?: RangesModel | null; sims?: number }
): WeekProjection {
  const usesVegas = (gameId: string, team: string) => ctx.team.vegas.get(teamGameKey(gameId, team))?.variant === "vegas";
  const volumeFor = (gameId: string, team: string) =>
    usesVegas(gameId, team) ? volumeOf(ctx.team.vegas.get(teamGameKey(gameId, team))) : volumeOf(ctx.team.alone.get(teamGameKey(gameId, team)));
  const defense = ctx.defense && ctx.model.defense ? defenseContext(ctx.model.defense, ctx.defense.index, ctx.defense.opponentOf) : null;
  // Every player-layer pass goes through the mixture when the run has availability (each offense's flips).
  const mixOf = opts.availability ? new Map(opts.availability.games.map((g) => [teamGameKey(g.game.gameId, g.game.team), g])) : null;
  // Stage 10b: each listed player's line × (1 − the share held back for players the live list misses).
  const unlisted = opts.availability?.unlisted ? { unlisted: opts.availability.unlisted } : null;
  const whenOf = (p: { id: string; week: number }) => ({ post: !!opts.availability?.players.get(p.id)?.post, week: p.week });
  const heldOf = (p: { id: string; pos: ModelPosition; week: number }) => heldBackFor(unlisted, whenOf(p), p.pos);
  // Stage 16: a rookie's line × the factor for his draft round and this point of the season (1 for everyone else).
  const rookieFactorOf = (p: { id: string; pos: ModelPosition; week: number }): number =>
    (ctx.rookieWeekly && ctx.rookies?.has(p.id) ? rookieWeekFactor(ctx.rookieWeekly, p.pos, ctx.rookies.get(p.id) ?? null, p.week) : 1);
  const rookieScaled = (lines: PlayerProjection[]): PlayerProjection[] =>
    (ctx.rookieWeekly && ctx.rookies?.size ? lines.map((p) => { const f = rookieFactorOf(p); return f === 1 ? p : { ...p, stats: applyRookieFactor(p.stats, f) }; }) : lines);
  const run = (games: readonly TeamGameToProject[], volume: (gameId: string, team: string) => TeamVolume | null, hook?: DefenseHook) => {
    const project = (list: readonly TeamGameToProject[]) => projectPlayers(ctx.model, ctx.obs, list, volume, ctx.index, hook);
    if (!mixOf) return { lines: rookieScaled(project(games)), effects: new Map() as MixedProjection["effects"], before: null };
    const mixed = projectWithAvailability(project, games.map((g) => mixOf.get(teamGameKey(g.gameId, g.team)) ?? { game: g, flips: [] }));
    const lines = rookieScaled(mixed.lines);
    if (!unlisted) return { ...mixed, lines, before: null };
    // The lines before the hold-back too (stage 11: the reasons show both steps).
    const before = new Map(lines.map((p) => [`${teamGameKey(p.gameId, p.team)}|${p.id}`, p.stats]));
    return { ...mixed, before, lines: lines.map((p) => ({ ...p, stats: applyHeldBack(p.stats, heldOf(p)) })) };
  };
  const mainRun = run(toProject, volumeFor, defense?.hook);
  const main = mainRun.lines;
  const withVegas = toProject.filter((g) => usesVegas(g.gameId, g.team));
  const alone = new Map<string, PlayerProjection>();
  for (const p of run(withVegas, (gameId, team) => volumeOf(ctx.team.alone.get(teamGameKey(gameId, team))), defense?.hook).lines) {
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
    for (const p of run(games, volumeFor, shadowed.hook).lines) {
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
        const avail = opts.availability?.players.get(p.id);
        if (avail?.input) {
          const line = availabilityLine(avail.input, avail.p, { postInactives: avail.post });
          if (line) reasons.push(line);
          const u = usageLine(avail.input, { usage: opts.availability!.usage });
          if (u && avail.usage !== 1) reasons.push(u);
          // A full practice held back isn't worth a line; a tag or a missed / limited practice is.
          if (avail.held && (avail.held.tag || (avail.held.practice != null && avail.held.practice !== "FP"))) reasons.push(heldReportLine(avail.held));
        } else if (avail?.behind) {
          reasons.push(`One QB plays: he starts only if ${ctx.nameOf.get(avail.behind) ?? "the starter"} doesn't (${pctText(avail.p)}); his line is his as the starter`);
        } else if (avail?.post) reasons.push("Active (the inactives are out)");
        const rookieLine = ctx.rookies?.has(p.id) ? rookieFactorLine(ctx.rookies.get(p.id) ?? null, p.week, rookieFactorOf(p)) : null;
        if (rookieLine) reasons.push(rookieLine);
        const held = unlisted ? heldBackLine(p.pos, heldOf(p), unlistedPhase(unlisted, whenOf(p))) : null;
        if (held) {
          const steps = heldBackSteps(p.pos, mainRun.before?.get(`${key}|${p.id}`), p.stats);
          reasons.push(steps ? `${held}: ${steps}` : held);
        }
        reasons.push(...mixReasons(ctx, mainRun.effects.get(`${key}|${p.id}`), p.pos));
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
      pPlay: Math.round((opts.availability?.players.get(p.id)?.p ?? 1) * 1000) / 1000,
      availability: rowAvailability(opts.availability?.players.get(p.id)),
      range: null,
    };
  });
  if (opts.ranges) addRanges(opts.ranges, players, opts.sims ?? DEFAULT_SIMS);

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

/** The held-back line's two steps for the reasons (stage 11): "targets 6.9 → 6.6, carries 12.4 → 11.7". The share lines
 *  in the reasons are before the hold-back, the stat line after it. */
export function heldBackSteps(pos: ModelPosition, before: Record<string, number> | undefined, after: Record<string, number>): string | null {
  if (!before) return null;
  const keys: Array<[string, string]> = pos === "QB" ? [["pass_att", "attempts"], ["rush_att", "carries"]] : [["rec_tgt", "targets"], ["rush_att", "carries"]];
  const parts = keys.filter(([k]) => (before[k] ?? 0) >= 0.5 && Math.abs((before[k] ?? 0) - (after[k] ?? 0)) >= 0.05)
    .map(([k, noun]) => `${noun} ${(before[k] ?? 0).toFixed(1)} → ${(after[k] ?? 0).toFixed(1)}`);
  return parts.length ? parts.join(", ") : null;
}

// ── The user's calls (stage 11) ──────────────────────────────

/** Same line within rounding (no call changed it); the simulated bonus chances aside. */
const sameLine = (a: Record<string, number>, b: Record<string, number>) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)].filter((k) => !k.startsWith("bonus_")));
  for (const k of keys) if (Math.abs((a[k] ?? 0) - (b[k] ?? 0)) > 0.002) return false;
  return true;
};

/**
 * The user's calls on players (stage 11): `liveCalls` = liveTeamGames with the calls; the team-games they touch (and the
 * other side of a game where a call changes the starting QB: the team layer reads "a new starting QB" both ways) are
 * projected again, CB shadows included, and each row there whose line moved (or who has a call) gets `calls` = his line
 * with every call. The model's own lines (`stats`) never move. A player the model has out who plays by the call gets a
 * row of his own: no line from the model (0), his line with the call. Mutates `week`; returns what applied.
 */
export function addCallLines(
  base: ModelContext, week: WeekProjection, liveCalls: LiveWeek, calls: ReadonlyMap<string, PlayerCall>,
  opts: { reasons: boolean; shadows?: ReadonlyMap<string, ShadowCall>; ranges?: RangesModel | null; sims?: number }
): { applied: CallApplied[]; skipped: { id: string; why: string }[]; rows: number } {
  const applied = liveCalls.calls?.applied ?? [];
  const skipped = liveCalls.calls?.skipped ?? [];
  if (applied.length === 0) return { applied, skipped, rows: 0 };
  const { ctx } = withLiveStarters(base, liveCalls.toProject);
  const affected = new Set<string>();
  const gameOf = new Map(ctx.games.map((g) => [g.game_id, g]));
  for (const a of applied) {
    affected.add(teamGameKey(a.gameId, a.team));
    const g = gameOf.get(a.gameId);
    if (a.pos === "QB" && g) affected.add(teamGameKey(a.gameId, g.home_team === a.team ? g.away_team : g.home_team));
  }
  const games = liveCalls.toProject.filter((g) => affected.has(teamGameKey(g.gameId, g.team)));
  const availability = liveCalls.availability
    ? { ...liveCalls.availability, games: liveCalls.availability.games.filter((g) => affected.has(teamGameKey(g.game.gameId, g.game.team))) }
    : undefined;
  // With the ranges model: the bonus chances in the lines with calls too (a league that pays them scores them alike).
  const run = projectWeek(ctx, games, { reasons: false, shadows: opts.shadows, availability, ranges: opts.ranges ?? null, sims: opts.sims });

  const name = (id: string) => ctx.nameOf.get(id) ?? "a teammate";
  const own = (id: string): AppliedCalls => {
    const c = calls.get(id);
    if (!c) return {};
    return { ...(c.play ? { play: c.play } : {}), ...(c.roleOf ? { role: c.roleOf } : {}), ...(c.usage ? { usage: c.usage } : {}) };
  };
  /** The calls on other players in his game (his teammates', or the other side's starting QB). */
  const others = (id: string, gameId: string) => [...new Set(applied.filter((a) => a.gameId === gameId && a.id !== id).map((a) => name(a.id)))];
  const rowKey = (gameId: string, gsis: string) => `${gameId}|${gsis}`;
  const mainOf = new Map(week.players.map((p) => [rowKey(p.gameId, p.gsis), p]));
  const callOf = new Map(run.players.map((p) => [rowKey(p.gameId, p.gsis), p]));
  let rows = 0;
  const reason = (p: ModelPlayerRow, line: CallsLine) => {
    if (!opts.reasons) return;
    const d = line.fpts - p.fpts;
    p.reasons.push(`With your calls (${callText(line)}): ${line.fpts.toFixed(1)} pts (${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} on the model's own line)`);
  };

  // Rows in the model's own week.
  for (const p of week.players) {
    if (!affected.has(teamGameKey(p.gameId, p.team))) continue;
    const c = callOf.get(rowKey(p.gameId, p.gsis));
    const mine = own(p.gsis);
    // A teammate's call is named only on lines without one of his own (his own call says what moved it).
    const teammates = Object.keys(mine).length ? [] : others(p.gsis, p.gameId);
    const meta: AppliedCalls = { ...mine, ...(teammates.length ? { teammates } : {}) };
    if (!c) {
      // Out with the calls (he sits, or another QB starts).
      p.calls = { ...meta, fpts: 0, stats: {}, pPlay: 0 };
    } else {
      const line = c.calls?.stats ?? c.stats;
      const hasOwn = Object.keys(mine).length > 0 || !!c.calls?.shadow;
      if (!hasOwn && sameLine(line, p.stats)) {
        p.calls = null;
        continue;
      }
      p.calls = {
        ...meta, ...(c.calls?.shadow ? { shadow: c.calls.shadow } : {}),
        fpts: c.calls?.fpts ?? c.fpts, stats: line, pPlay: c.pPlay,
      };
    }
    rows++;
    reason(p, p.calls);
  }
  // Players who suit up only with the calls.
  for (const c of run.players) {
    if (mainOf.has(rowKey(c.gameId, c.gsis))) continue;
    const teammates = Object.keys(own(c.gsis)).length ? [] : others(c.gsis, c.gameId);
    const line: CallsLine = {
      ...own(c.gsis), ...(teammates.length ? { teammates } : {}), ...(c.calls?.shadow ? { shadow: c.calls.shadow } : {}),
      fpts: c.calls?.fpts ?? c.fpts, stats: c.calls?.stats ?? c.stats, pPlay: c.pPlay,
    };
    week.players.push({
      ...c, fpts: 0, stats: {}, statsAlone: null, pPlay: 0, availability: null, range: null, calls: line,
      reasons: opts.reasons ? [`The model doesn't have him playing this week; with your calls (${callText(line)}): ${line.fpts.toFixed(1)} pts`] : [],
    });
    rows++;
  }
  return { applied, skipped, rows };
}

/** Simulates every game of the rows (gameSim.ts): each row's range, and the yardage-bonus chances into his stat line
 *  (keys DEFAULT_SCORING doesn't pay, so `fpts` stays; a league that pays them scores them). Reads the saved (rounded)
 *  lines, so the hub's re-run from the saved rows starts from the same numbers. */
export function addRanges(model: RangesModel, players: ModelPlayerRow[], sims: number): void {
  const ranges = weekRanges(model, players.map((p) => ({ id: p.gsis, gameId: p.gameId, team: p.team, pos: p.pos, stats: p.stats, pPlay: p.pPlay })), DEFAULT_SCORING, { sims });
  for (const p of players) {
    const r = ranges.get(weekRowKey(p.gameId, p.gsis));
    if (!r) continue;
    p.range = r.range;
    if (Object.keys(r.bonus).length) p.stats = { ...p.stats, ...r.bonus };
  }
}

/** "Who else might sit" lines: the flips that moved his line most (chance × change in points). */
function mixReasons(ctx: ModelContext, effects: MixedProjection["effects"] extends Map<string, infer V> ? V | undefined : never, pos: ModelPosition): string[] {
  if (!effects) return [];
  const base = computeLeagueFpts(effects.base.stats, DEFAULT_SCORING, pos);
  const parts = effects.moved.map((m) => ({ ...m, delta: computeLeagueFpts(m.line.stats, DEFAULT_SCORING, pos) - base }))
    .filter((m) => Math.abs(m.chance * m.delta) >= 0.1)
    .sort((a, b) => Math.abs(b.chance * b.delta) - Math.abs(a.chance * a.delta)).slice(0, 3);
  return parts.map((m) => {
    const name = ctx.nameOf.get(m.id) ?? "a teammate";
    return `If ${name} ${m.sits ? "sits" : "plays"} (${Math.round(m.chance * 100)}%, mixed in): ${m.delta >= 0 ? "+" : "−"}${Math.abs(m.delta).toFixed(1)} pts for him`;
  });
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
