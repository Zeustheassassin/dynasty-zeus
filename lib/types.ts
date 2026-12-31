// ============================================================
// Shared TypeScript interfaces for DynastyZeus
// ============================================================
// These types replace `any` throughout the codebase and give the
// compiler enough information to catch bugs before they reach prod.
// All interfaces mirror the real shape returned by Sleeper's API.
// ============================================================

import type { AcceptPrediction } from "./helpers/acceptance/acceptanceModel";
import type { ReceivedVerdict } from "./helpers/generator/offerLoop";
import type { RoleFit } from "./scouting/roleFit";
import type { RouteVariant } from "./scouting/routeVariants";
import type { LandingSaved } from "./scouting/teamLanding";
import type { QBTraitGrades } from "./scouting/qbTraits";
import type { CollegeStatusSaved } from "./scouting/collegeStatus";

// ── Sleeper data shapes ──────────────────────────────────────

export interface SleeperUser {
  user_id: string;
  username: string;
  display_name: string;
  avatar: string | null;
  metadata?: Record<string, string>;
  /** On a league's user list: this user is a commissioner of that league. */
  is_owner?: boolean | null;
}

export interface SleeperLeague {
  league_id: string;
  name: string;
  season: string;
  season_type: string;
  status: string;
  sport: string;
  total_rosters: number;
  roster_positions: string[];
  settings: SleeperLeagueSettings;
  scoring_settings: Record<string, number>;
  avatar: string | null;
  draft_id: string | null;
  previous_league_id: string | null;
  metadata?: Record<string, string>;
  /** Where the league sits in the user's own league list in the Sleeper app (0 = top). The
   *  user-leagues list comes back sorted by it; getSleeperLeagueOrder reads it. */
  display_order?: number;
}

export interface SleeperLeagueSettings {
  playoff_week_start: number;
  playoff_teams: number;
  /** 0 = fixed bracket (the 1 seed gets the 4/5 winner), 1 = re-seeded after every round. */
  playoff_seed_type?: number;
  /** 0 = one week a round; 1 = a two-week championship; 2 = two weeks every round. */
  playoff_round_type?: number;
  num_teams: number;
  league_average_match?: number; // 1 = teams also play against the weekly league-median score

  max_keepers?: number;
  type?: number; // 0 = redraft, 2 = dynasty
  best_ball?: number; // 1 = best ball league
  waiver_type?: number;
  waiver_budget?: number;
  waiver_day_of_week?: number;
  taxi_slots?: number;
  /** Taxi Squad Years Experience Limit: a player past it must be activated. 0 = No Max. */
  taxi_years?: number;
  /** Allow Non-Rookies For Taxi. 1 = anyone inside the limit; otherwise only rookies can be added. */
  taxi_allow_vets?: number;
  reserve_slots?: number;
  reserve_allow_out?: number;
  reserve_allow_doubtful?: number;
  reserve_allow_sus?: number;
  reserve_allow_na?: number;
  reserve_allow_dnr?: number;
  reserve_allow_cov?: number;
  /** Rounds in each season's rookie draft (dynasty) — what Sleeper builds future picks from. */
  draft_rounds?: number;
  /** The last week trades go through (99 = no deadline). */
  trade_deadline?: number;
}

export interface SleeperRoster {
  roster_id: number;
  owner_id: string;
  league_id: string;
  players: string[];
  starters: string[];
  reserve: string[] | null;
  taxi: string[] | null;
  co_owners: string[] | null;
  settings: SleeperRosterSettings;
  metadata?: Record<string, string>;
}

/** The user's roster in one league (useAppState's allLeagueData): My Shares, the injury report, the Projections Hub. */
export interface DashboardLeagueEntry {
  leagueId?: string;
  leagueName?: string;
  roster: SleeperRoster | null;
}

export interface SleeperRosterSettings {
  wins: number;
  losses: number;
  ties: number;
  fpts: number;
  fpts_decimal: number;
  fpts_against: number;
  fpts_against_decimal: number;
  // Sleeper's "potential points" (optimal-lineup max) field — actually named `ppts` on the
  // wire, not `fpts_max` (confirmed against the live rosters endpoint; `fpts_max` doesn't
  // exist in Sleeper's response and was always silently falling back to 0).
  ppts?: number;
  ppts_decimal?: number;
  total_moves?: number;
  waiver_position?: number;
  waiver_budget_used?: number;
  team_name?: string;
}

export interface SleeperPlayer {
  player_id: string;
  full_name: string;
  first_name: string;
  last_name: string;
  position: string;
  team: string | null;
  age: number | null;
  birth_date?: string | null;
  years_exp: number | null;
  status: string;
  injury_status: string | null;
  injury_body_part: string | null;
  injury_notes: string | null;
  practice_description: string | null;
  practice_participation: string | null;
  active: boolean;
  bye_week: number | null;
  role?: string;
  number: number | null;
  depth_chart_order?: number | null;
  /** "SWR" for a receiver Sleeper lists at the slot (the only spot /api/players keeps); absent otherwise. */
  depth_chart_position?: string | null;
  search_rank: number | null;
  fantasy_positions: string[];
  /** Sleeper's own primary position, set only when it isn't QB/RB/WR/TE but `fantasy_positions`
   *  makes the player one — `position` then holds that one (Travis Hunter: DB → WR;
   *  lib/helpers/playerPosition.ts). */
  sleeper_position?: string;
  college: string | null;
  height: string | null;
  weight: string | null;
  value?: number;
}

export interface SleeperMatchup {
  matchup_id: number;
  roster_id: number;
  points: number;
  custom_points: number | null;
  starters: string[];
  players: string[];
  starters_points: number[];
  players_points: Record<string, number>;
}

export interface SleeperTransaction {
  transaction_id: string;
  type: "trade" | "free_agent" | "waiver" | "waiver_failed";
  status: "complete" | "failed";
  leg: number;
  week: number;
  created: number;
  updated: number;
  /** When the move reached its status — for a trade, acceptance (plus any review period), which can
   *  be days or weeks after `created` (the proposal). */
  status_updated?: number;
  roster_ids: number[];
  adds: Record<string, number> | null;
  drops: Record<string, number> | null;
  draft_picks: SleeperTradedPick[];
  waiver_budget: Array<{ amount: number; receiver: number; sender: number }>;
  settings: Record<string, number> | null;
  metadata: Record<string, string> | null;
  consenter_ids: number[];
  /** Sleeper user id of whoever sent the offer that went through (trades). */
  creator?: string | null;
}

export type AnnotatedTransaction = SleeperTransaction & {
  leagueName: string;
  leagueId: string;
  rosterOwnerMap: Record<number, string>;
};

export interface SleeperDraft {
  draft_id: string;
  league_id: string;
  season: string;
  season_type: string;
  status: string;
  type: string;
  sport: string;
  created: number;
  updated: number;
  start_time: number;
  last_picked: number;
  /** Top-level rounds field returned by some Sleeper endpoints (also in settings.rounds). */
  rounds?: number;
  last_message_id: string | null;
  slot_to_roster_id: Record<string, number>;
  draft_order: Record<string, number> | null;
  metadata: {
    name?: string;
    description?: string;
    scoring_type?: string;
    draft_type?: string;
  };
  settings: {
    slots_qb: number;
    slots_rb: number;
    slots_wr: number;
    slots_te: number;
    slots_flex: number;
    slots_super_flex?: number;
    slots_k: number;
    slots_def: number;
    slots_bn: number;
    rounds: number;
    pick_timer: number;
    teams: number;
    reversal_round: number;
    alpha_sort: number;
    cpu_autopick: number;
    player_type: number;
    enforce_position_limits?: number;
    nomination_timer?: number;
    /** Draft type override returned by some Sleeper endpoints (e.g. "snake", "linear"). */
    type?: string;
    /** Alias for type, found in Sleeper metadata and some settings objects. */
    draft_type?: string;
  };
}

export interface SleeperDraftPick {
  pick_id: string;
  draft_id: string;
  player_id: string;
  picked_by: string;
  roster_id: number;
  round: number;
  draft_slot: number;
  pick_no: number;
  is_keeper: boolean | null;
  metadata: {
    first_name?: string;
    last_name?: string;
    position?: string;
    team?: string;
    years_exp?: string;
    slot?: string;
  };
}

export interface SleeperTradedPick {
  season: string;
  round: number;
  roster_id: number;
  previous_owner_id: number;
  owner_id: number;
  slot?: string;
  pick_no?: number;
  resolvedSlot?: string;
  /** The app's, not Sleeper's: a kicker pick (startup draft plan S3, lib/helpers/kickerPicks.ts): the kicker a team
   *  holds that stands for this pick of the rookie draft. Its `slot` is exact and its `roster_id` is its place in
   *  the round, not a team it came from. */
  kicker?: import("./helpers/kickerPicks").KickerPickTag;
}

export interface SleeperNFLState {
  week: number;
  season_type: string;
  season_start_date: string;
  season: string;
  previous_season: string;
  leg: number;
  league_create_season: string;
  display_week: number;
}

// ── Projection / analytics shapes ───────────────────────────

export interface ProjectionSourceWeightedEntry {
  playerId: string;
  name: string;
  position: string;
  fpts: number;
  sourceCount: number;
}

/** Consensus projection row as returned by useProjections.projectionData */
export interface ProjectionRow {
  sleeperId: string;
  full_name: string;
  position: string;
  team: string | null;
  fpts: number;
  sources: string[];
  kickoffAt: number | null;
  /** Weighted-average raw stat line (pass_yd, rush_td, rec, etc.) blended
   *  from whichever active sources report raw stats (Sleeper, ESPN) — null
   *  when no stat-reporting source matched this player. */
  stats: Record<string, number> | null;
  /** Each active source's own fpts for this player (source id -> fpts), before
   *  blending into the weighted-average `fpts` above — null when nothing
   *  matched. Powers the floor/ceiling volatility read (see
   *  lib/helpers/projectionVolatility.ts): a tight spread across sources
   *  reads as a "safe" projection, a wide one as "volatile". */
  sourceFpts: Record<string, number> | null;
  /** Each single-number source's (FantasyPros/numberFire) OWN native fpts,
   *  BEFORE the per-league scaling ratio is applied — null when that source
   *  didn't match this player. Sleeper/ESPN aren't included here since they're
   *  regenerable straight from `stats` for any league. Powers
   *  recomputeConsensusFpts (lib/helpers/scoring.ts), which redoes this row's
   *  blend for a DIFFERENT league's scoring without re-fetching. */
  rawFptsBySource?: Record<string, number> | null;
  /** The actual weight used per source for this row (normally the fixed
   *  PROJ_SOURCES constant, but the full-season-fallback path overrides
   *  Sleeper's weight to 1.0) — null when no source matched. Optional since
   *  rows built outside useProjections (tests, cron snapshots) won't have it. */
  sourceWeights?: Record<string, number> | null;
  /** Stage 12 (prediction model in the lineup tools): set on the model's rows only (lib/projections/lineupModel.ts
   *  modelProjectionRows). `stats` / `fpts` are then his line GIVEN HE PLAYS; this carries his chance to play
   *  (expected points = line × liveChance, expectedProjectionFpts). Absent on the consensus. */
  model?: ModelRowMeta | null;
}

/** What a model ProjectionRow carries besides its line (lineupModel.ts). */
export interface ModelRowMeta {
  /** Chance to play as saved (the user's call's where one changed it). */
  pPlay: number;
  /** When the save behind the line was taken (ms). */
  savedAt: number;
  kickoffAt: number | null;
  /** A plays / sits call: the chance holds all week. */
  fixedChance: boolean;
  /** The model's game id (the simulation groups both offenses by it). */
  gameId: string;
  /** Badge for the user's call that changed the line (null: none). */
  call: string | null;
}

export interface FantasyCalcPickValue {
  key: string;        // e.g. "2026-1" or "2026-1.06"
  value: number;
}

/** A single player's market movement entry extracted from the FC /values/current response. */
export interface FcTrendEntry {
  sleeperId: string;
  name: string;
  position: string;
  team: string;
  value: number;          // dynasty value
  redraftValue: number;
  trend30Day: number;     // raw value point change over 30 days
  tradeFrequency: number; // fraction of trades this player appears in
}

// ── Alert shapes ─────────────────────────────────────────────

/** "model": a jump in the projection model's weekly line (stage 17 of the prediction-model plan). "watchlist" is the
 *  name the alerts table stores the free-agent alert (a top-250 player dropped) under, and the source of rows saved
 *  while the watchlist existed (retired in the site revamp's R3, 2026-12-02). */
export type AlertsCenterCategory = "market" | "status" | "league" | "watchlist" | "model";
export type AlertsCenterSource = "internal" | "watchlist" | "external";
export type AlertsCenterSeverity = "high" | "medium" | "low";

export interface AlertsCenterItem {
  id: string;
  category: AlertsCenterCategory;
  source: AlertsCenterSource;
  severity: AlertsCenterSeverity;
  title: string;
  detail: string;
  actionable: boolean;
  timestamp: number;
  playerId?: string | null;
  leagueId?: string | null;
  teamLabel?: string | null;
  link?: string | null;
  payload?: Record<string, unknown>;
  dismissed?: boolean;
}


// ── Roster direction / analysis shapes ──────────────────────

export type StrategicBucket =
  | "Elite"
  | "True Contender"
  | "Almost There"
  | "Fading Contender"
  | "Window Closing"
  | "Purgatory"
  | "Rebuilder"
  | "Stranded"
  | "Fading Out"
  | "Hopeless";

export interface RosterDirectionProfile {
  /** The rebuilt Direction's read of this team (Finder rework stage 20; lib/helpers/direction/teamDirection.ts):
   *  what every screen shows. Absent until the league's read is built. */
  direction?: import("./helpers/direction/teamDirection").TeamDirection;
  /** The old 3×3 bucket. For the user's own team it follows `direction` (legacyBucket) so the old Trade Finder's
   *  gates agree with what is shown; opponents inside the old pipeline keep the old read until it is replaced. */
  bucket: StrategicBucket;
  rawBucket?: StrategicBucket;
  /** Where the redraft rank came from (prediction model stage 15): the model's win-now values (rest of season, or
   *  next season once this one's games are over) or the market's redraft values. Absent = the market. */
  winNowSource?: "model-ros" | "model-next" | "market";
  bucketColor: string;
  dynRank: number;
  redRank: number;
  standRank: number;
  maxPfRank: number;
  n: number;
  summary: string;
  actions: string[];
  shortAction: string;
  strengths: string[];
  concerns: string[];
  positionRanks: Array<{ pos: string; total: number; rank: number }>;
  coreAge: number;
  youngCoreCount: number;
  oldCoreCount: number;
  pickTotal: number;
  firstRounders: number;
  premiumCurrentFirsts: number;
  futureFirsts: number;
  playoffOdds?: number;
  // Set true by selectedLeagueDirectionAdjusted once a committed/live sim has resolved.
  // Consumers must not infer tank/sell direction from playoffOdds when this is falsy.
  hasSimData?: boolean;
}

export interface CrossLeagueIntelPlayer {
  playerId: string;
  count: number;
  name: string;
  position: string;
}

export interface CrossLeagueIntel {
  totalDynastyLeagues: number;
  preferredPositions: string[];
  youngQbWrRate: number;
  veteranRbRate: number;
  crossLeagueTradeCount30d: number;
  tradePreferredPositions: string[];
  youngQbWrBuyRate: number;
  veteranRbBuyRate: number;
  // Extended fields populated by the cross-league intel loader
  ownedPositionCounts?: Record<string, number>;
  // Full per-opponent ownership across their OTHER dynasty leagues: playerId → # of their
  // leagues rostering that player. Drives the sweetener-affinity rule (a low-value piece is
  // only worth showing if this owner already rosters that exact player elsewhere).
  ownedPlayerCounts?: Record<string, number>;
  repeatedPlayers?: (CrossLeagueIntelPlayer | null)[];
  acquiredPlayers?: (CrossLeagueIntelPlayer | null)[];
  averageAgeAllLeagues?: number;
  crossLeaguePickBuys30d?: number;
  crossLeaguePickSells30d?: number;
  preferenceLabel?: string;
  tradePreferenceLabel?: string;
  crossLeagueSummary?: string;
  crossLeagueTradeSummary?: string;
  /** True when one or more of this owner's dynasty leagues haven't successfully loaded yet —
   *  the profile reflects only the leagues that HAVE succeeded so far, not the full
   *  totalDynastyLeagues count. Still-outstanding leagues are retried on later passes. */
  isPartial?: boolean;
}

// ── League overview ──────────────────────────────────────────

/** A pick with an optional slot label and current owner override (set by loadLeagueOverview) */
export type AugmentedPick = SleeperTradedPick & { slot?: string; owner_id?: number };

export interface LeagueOverviewEntry {
  league: SleeperLeague;
  rosters: SleeperRoster[];
  picks: AugmentedPick[];
  userMap: Record<string, string>;
  /** Earliest moment in Sleeper these rosters can reflect: the fetch time for a cache-skipping
   *  Refresh, otherwise the fetch time less ROSTER_DATA_MAX_AGE_MS. The To-Do hub re-checks a
   *  Done item only against rosters newer than the click. */
  rostersAsOf?: number;
  /** Raw inputs for Roster Crunch, which counts every round the league drafts (`picks` stops at 4). */
  tradedPicks?: SleeperTradedPick[];
  drafts?: SleeperDraft[];
  /** What the league's startups say about its rookie picks (lib/helpers/kickerPicks.ts); null: it has none to read. */
  startup?: import("./helpers/kickerPicks").LeagueStartupPicks | null;
}

// ── League hub ───────────────────────────────────────────────

export type LeagueHubTab =
  /** The one-league page (site revamp R5, 2026-12-02): every part of a league opening downward (lib/leaguePage.ts).
   *  SIMULATOR, ROSTERS, OPP_ROSTERS, STANDINGS, STARTERS and ACTIVITY are parts of it now; setting one of them opens
   *  the page with that part open. OVERVIEW, ROSTER_OVERVIEW and ROSTER_CRUNCH show every league. */
  | "LEAGUE"
  | "OVERVIEW"
  | "SIMULATOR"
  | "ROSTERS"
  | "ROSTER_OVERVIEW"
  | "ROSTER_CRUNCH"
  | "OPP_ROSTERS"
  | "STANDINGS"
  | "STARTERS"
  /** User Scout only since the site revamp's R3 (2026-12-02): the League hub's own tab retired (L-13). */
  | "POWER_RANKINGS"
  | "ACTIVITY";

// ── Simulator shapes ─────────────────────────────────────────

export interface StandingRow {
  roster_id: number;
  wins: number;
  losses: number;
  ties: number;
  fpts: number;
  max_pf: number;
  owner_id: string;
}

export interface SimRow {
  rosterId: number;
  wins: number;
  losses: number;
  ties: number;
  pointsFor: number;
  playoffOdds: number;
  /** Chance this roster finishes last (the 1.01). Absent on sims saved before it was kept. */
  oneOhOneOdds?: number;
  playoffSeed?: number;
  simWins?: number;
  /** When the run this row came from was saved (ms). Absent on rows committed before the site revamp's R6. */
  savedAt?: number;
}

export interface CommittedSimsByLeague {
  [leagueId: string]: Record<number, SimRow>;
}

/** A Re-run on the server (site revamp R6): every league ("all") or one ("league"), a few at a time. `failed`
 *  lists the leagues that didn't run (they keep their previous odds). */
export interface SimRunState {
  kind: "all" | "league";
  running: boolean;
  done: number;
  total: number;
  failed: string[];
  leagueIds: string[];
  startedAt: number;
  finishedAt?: number;
}

/** POST /api/sims/run's answer. */
export interface SimRunAnswer {
  simulated: string[];
  failed: string[];
  notStarted: string[];
  due: number;
  checked: number;
}

/** Supabase-persisted sim row (snake_case columns from league_simulations table) */
export interface CachedSimRow {
  league_id: string;
  roster_id: number;
  playoff_odds: number;
  title_odds: number;
  expected_wins: number;
  avg_finish: number;
  finish_range: string | null;
  /** Chance this roster finishes last (the 1.01); null on rows saved before migration 082. */
  one_oh_one_odds?: number | null;
  computed_at: string | null;
}

// ── Draft hub ────────────────────────────────────────────────

/** A player row on the custom rookie big board (useRookieBoardState) */
export interface RookieBoardPlayer {
  player_id: string | null;
  name: string;
  position: string;
  team: string;
  adp: number;
  fcValue: number;
  boardRank?: number;
}

// ── Gameday hub ──────────────────────────────────────────────

/** Row shape used by the LeagueHub lineup-coach optimizer (score-based). */
export interface LineupCoachRow {
  slot: string;
  player: SleeperPlayer | null;
  /** Projection/redraft score used for optimizer ranking. */
  score: number;
  kickoffAt: number | null;
}

/** League Overview status dot: how far the current lineup is from the Lineup
 *  Coach's suggestion (useAppState's leagueLineupStatus). */
export interface LeagueLineupStatus {
  isOptimal: boolean;
  swapCount: number;
  delta: number;
  /** Risky starters (Questionable etc.) whose inactive call lands after every
   *  bench player who could replace them has kicked off. */
  pivotRiskCount: number;
  /** One entry per Wednesday/Thursday/Friday/Saturday whose not-yet-started games hold part of the
   *  suggested change (stake > 0), in kickoff order. */
  earlyLocks: EarlyLockStatus[];
  /** The suggested swaps themselves (swapCount of them) — the To-Do hub lists them. */
  swaps: LineupStatusSwap[];
  /** Only the moves that put a player who plays where the starter won't (Out, on bye, or an empty slot): a second
   *  coach run that keeps every starter who plays. A tanking team's To-Do lists these instead of `swaps` (site revamp
   *  R15a). Empty when every starter plays. */
  fillSwaps: LineupStatusSwap[];
  /** The pivotRiskCount starters: risky, with no bench player left once inactives land. */
  pivotRisks: LineupStatusPivotRisk[];
  /** Starting slots the suggestion can only fill with a player on bye or ruled out, or with no
   *  one at all — only a pickup fixes them. */
  emptySlots: LineupStatusEmptySlot[];
  /** Wednesday / Thursday / Friday / Saturday starters sitting in a flex slot the suggestion moves to a
   *  positional slot, so the flex holds a later game (getFlexSlotMoves). Worth no points, so not
   *  in swaps / delta / isOptimal — the To-Do hub lists them. */
  flexMoves: LineupStatusFlexMove[];
  /** Earliest moment in Sleeper the roster behind this status can reflect (see
   *  LeagueOverviewEntry.rostersAsOf); null when unknown. */
  asOf: number | null;
  /** Set in a playoff week the user has no game that counts (a bye, out of the playoffs, or done: lib/helpers/
   *  playoffBracket.ts playoffLineupWeek): no lineup to set, so the status is empty and reads as nothing to do. */
  noGame?: import("./helpers/playoffBracket").NoPlayoffGame;
}

export interface LineupStatusSwap {
  slot: string;
  /** Bench player the suggestion starts. */
  inId: string;
  /** Starter he replaces; null when that slot is empty now. */
  outId: string | null;
  delta: number;
  /** First kickoff, still to come, of the two players — the move has to be made before it. */
  lockAt: number | null;
}

export interface LineupStatusPivotRisk {
  slot: string;
  playerId: string;
  kickoffAt: number;
  /** When his inactive call should land (kickoff − 90 min). */
  decisionAt: number;
  /** Last kickoff before decisionAt among bench players who could still go in for him; null
   *  when none is left (only a pickup in a later game helps). */
  swapBy: number | null;
}

export interface LineupStatusEmptySlot {
  slot: string;
  /** The player the suggestion is left with, or null when no one on the roster fits the slot. */
  playerId: string | null;
  reason: "none" | "bye" | "out";
}

export interface LineupStatusFlexMove {
  playerId: string;
  /** The flex slot he's in: FLEX, W/T (REC_FLEX), W/R (WRRB_FLEX) or SUPER_FLEX. */
  fromSlot: string;
  toSlot: string;
  /** The starter to trade places with (he takes the flex); null when it isn't one swap. */
  swapWithId: string | null;
  /** His kickoff — the flex locks with him in it after this. */
  lockAt: number;
  day: EarlyLockDay;
}

/** Wednesday, Thursday, Friday or Saturday, US Eastern: game days that lock before the Sunday
 *  slate. Wednesday is rare (2026 week 12, GB @ LAR the night before Thanksgiving; Christmas
 *  years) — user, 11/25: "Like Thursday, Friday and Saturday games". */
export type EarlyLockDay = "Wed" | "Thu" | "Fri" | "Sat";

export interface EarlyLockStatus {
  day: EarlyLockDay;
  /** Points the suggestion loses if that day's games kick off with this lineup unchanged —
   *  what's riding on a move before then (getEarlyLockStake). */
  stake: number;
  /** Names of that day's players the suggestion moves in, out, or to another slot. */
  moves: string[];
}

export interface GamedayLineupRow {
  slot: string;
  playerId: string;
  player: SleeperPlayer | null;
  actualPoints: number;
  remainingProjection: number;
  /** actualPoints + remainingProjection — this player's projected final. */
  projectedFinal: number;
  /** Std-dev of this player's remaining points (shrinks as the game ends);
   *  feeds the team-level win probability. */
  remainingStdDev: number;
  kickoffAt: number | null;
  kickoffLabel: string;
  /** "Upcoming" | "Live" | "Final" | "No game". */
  gameState: string;
  /** Live-game readout, e.g. "Q3 4:12 · SF 17-10"; "" when there's nothing beyond the state. */
  gameDetail: string;
  /** The player's NFL opponent this week (null when unknown) — for same-game correlation. */
  nflOpponent: string | null;
  /** How `remainingProjection` was derived: "stats" = per-stat pace from live stat lines,
   *  "points" = pace read from Sleeper's points total (no/lagging stat feed, or no clock),
   *  "projection" = not in progress (pre-game / final / no game). */
  paceSource: "projection" | "points" | "stats";
  /** Stage 12: the full-game projection before kickoff (his line, given he plays, in this league's scoring), kept
   *  next to the live numbers so a hot or cold start reads against what was expected (D16: the original kept). */
  preGame: number;
  /** Share of his game still to play (1 before kickoff, 0 when over or no game). */
  fractionRemaining: number;
  /** Stage 12: the projection came from the model (the lineup tools' toggle), not the consensus. */
  fromModel: boolean;
}

/** Same shape as GamedayLineupRow minus `slot` — a bench/taxi player isn't in a roster slot.
 *  Was a hand-duplicated copy of every field (code-review catch: 5 fields have already been
 *  added to both by hand together, so a future field added to one and not the other would
 *  silently drift from the runtime object lib/helpers/gameday.ts's buildPlayerLine actually
 *  produces for both starters and reserves). */
export type GamedayReserveRow = Omit<GamedayLineupRow, "slot">;

/** One "bench player outscored a starter" swap in hindsight. */
export interface BenchRegretSwap {
  benchPlayerId: string;
  benchName: string;
  benchPoints: number;
  starterPlayerId: string;
  starterName: string;
  starterPoints: number;
  gain: number;
}

export interface BenchRegret {
  /** Best-possible lineup total (by actual points so far) minus the actual lineup total. */
  points: number;
  optimalPoints: number;
  swaps: BenchRegretSwap[];
}

export interface GamedayTeamView {
  rosterId: number;
  ownerId: string;
  ownerName: string;
  actualPoints: number;
  remainingProjection: number;
  projectedFinal: number;
  /** Std-dev of the team's remaining points, including QB↔pass-catcher correlation. */
  remainingStdDev: number;
  finishedStarters: number;
  liveStarters: number;
  upcomingStarters: number;
  /** Starters whose team has no game this week (bye) — can't score. */
  noGameStarters: number;
  totalStarters: number;
  starterRows: GamedayLineupRow[];
  benchRows: GamedayReserveRow[];
  taxiRows: GamedayReserveRow[];
  benchRegret: BenchRegret;
  /** Stage 12, the model in the lineup tools: the starters' points still to come in each of the week's simulated
   *  games (lib/projections/lineupSim.ts; null with the consensus). The win chance and the range read it. */
  remainingDraws?: Float32Array | null;
  /** The final score's bust (20th percentile) / boom (80th) from those games (null with the consensus). */
  finalRange?: { p20: number; p80: number } | null;
}

export interface GamedayMatchup {
  matchupId: number;
  teams: GamedayTeamView[];
  sortKickoff: number;
}

/** Cross-league Gameday Dashboard: the user's own matchup in one league. */
export interface GamedayDashboardEntry {
  league: SleeperLeague;
  myTeam: GamedayTeamView | null;
  oppTeam: GamedayTeamView | null;
  /** The user's roster here, set even in a week with no matchup — keys the League Overview
   *  sim odds the dashboard sorts and tags by. Null when the league failed or has no roster. */
  myRosterId: number | null;
  /** The user's season record off the roster (through last week), for the card's header tag. */
  myRecord: { wins: number; losses: number; ties: number } | null;
  error: boolean;
}

/** Raw, un-scored per-league data behind one Gameday Dashboard card. Kept
 *  separate from GamedayDashboardEntry so the scored view can be re-derived
 *  whenever the live scoreboard or projections change without refetching. */
export interface GamedayDashboardRaw {
  league: SleeperLeague;
  error: boolean;
  rosters: SleeperRoster[];
  users: SleeperUser[];
  matchups: SleeperMatchup[];
}

/** Real per-team kickoff/live/final status for the current week, from the
 *  NFL scoreboard proxy (app/api/nfl-scoreboard) — authoritative source for
 *  GamedayLineupRow/GamedayReserveRow's gameState, keyed by team abbreviation
 *  since kickoff state is a property of the game, not any one player.
 *
 *  Everything past `state` is live-game detail. All optional: pre-game entries
 *  don't carry it, and a payload cached before it existed won't either. */
export interface TeamGameState {
  kickoffAt: number;
  state: "Upcoming" | "Live" | "Final";
  /** Quarter, 1-4; 5 = overtime. */
  period?: number;
  /** Seconds left in the current period. */
  clockSeconds?: number;
  /** ESPN's display clock, e.g. "4:12". */
  clockDisplay?: string;
  /** Non-standard game status. Halftime/delayed stay `state: "Live"`; postponed stays "Upcoming"; canceled is "Final". */
  status?: "halftime" | "delayed" | "postponed" | "canceled";
  /** This team's score / its opponent's score (live and final games only). */
  score?: number;
  oppScore?: number;
  /** The opponent's abbreviation — set in every state, so pre-game code can tell who shares a game. */
  opponent?: string;
  /** This team currently has the ball. */
  hasPossession?: boolean;
}

// ── Trade hub ────────────────────────────────────────────────

export interface DynamicPickValue {
  bucket: string;
  label: string;
  expectedValue: number;
  expectedSlot: number;
  floorValue: number;
  ceilingValue: number;
  finishRange?: string;
  issuerName?: string;
  issuerPlayoffOdds?: number;
  bandValues?: Record<string, number>;
  probabilities: { early: number; mid: number; late: number };
  likelySlots: Array<{ slot: number; probability: number }>;
}

export interface SimulationUpcomingGame {
  week: number;
  opponentRosterId: number;
  opponentName: string;
  winProb: number;
  projectedPoints: number;
  source: string;
}

export interface SimulationTeamRow {
  rosterId: number;
  ownerId: string;
  ownerName: string;
  actualWins: number;
  actualLosses: number;
  pointsFor: number;
  maxPf: number;
  lineupScore: number;
  benchDepth: number;
  projectedMaxPf: number;
  powerScore: number;
  weeklyStdDev: number;
  expectedWins: number;
  avgFinish: number;
  projectedFinish: number;
  finishRange: string;
  playoffOdds: number;
  byeOdds: number;
  titleOdds: number;
  oneOhOneOdds: number;
  luckScore: number;
  allPlayWins: number;
  allPlayLosses?: number;
  allPlayExpectedWins: number;
  avgWinProb?: number;
  finishProbabilities: number[];
  slotProbabilities: number[];
  upcomingSchedule: SimulationUpcomingGame[];
  currentOpponent?: string;
  currentWeekWinProb?: number;
  /** In the league's playoffs, for a playoff team, off Sleeper's bracket (simulation.ts, 2026-12-09): still able to
   *  win the title, knocked out of it, or the champion. Absent before the playoffs and for teams that missed them. */
  playoffStatus?: "alive" | "out" | "champion";
  /** The bracket round (1 = the first) the team was knocked out of the title in. */
  playoffOutRound?: number;
}

export interface SimulationWeekMatchup {
  week: number;
  source: string;
  aRosterId: number;
  aName: string;
  aWinProb: number;
  aProjected: number;
  bRosterId: number;
  bName: string;
  bWinProb: number;
  bProjected: number;
}

export interface SimulationDisplayWeek {
  week: number;
  source: string;
  matchups: SimulationWeekMatchup[];
}

export interface LeagueSimulation {
  currentWeek: number;
  simulationMode: "in_season" | "offseason";
  regularSeasonWeeks: number;
  playoffTeams: number;
  byeTeams: number;
  weeksPlayed: number;
  simCount: number;
  rows: SimulationTeamRow[];
  weeklyMatchups: SimulationDisplayWeek[];
  rowByRosterId: Map<number, SimulationTeamRow>;
  /** Where the players' strengths came from (stage 13: the projection model, in season). Absent on older callers. */
  projectionSource?: "consensus" | "model";
  /** Model mode: starters (each team's best lineup) the model has no line for, read from the consensus instead. */
  modelFallbackStarters?: number;
  /** Set once the league is in its playoffs and Sleeper's bracket was read: the run is the bracket from where it
   *  stands (decided games kept, only the games left played). `round`: the round being played, null once the
   *  final is decided; `champion`: the title winner's roster id once it is. */
  playoffs?: { rounds: number; round: number | null; champion: number | null };
  /** A trade measurement only (simulateLeague's `impact`): each team's expected points a week, before any injury
   *  roll, over the regular-season weeks left to play (null with none left) and in the playoff rounds (each round
   *  counted once, whoever sits that week left out; in the playoffs, the weeks of the games left). `lineupScore`
   *  is the full lineup; these are what the team fields. What the title guide is fitted on. */
  fielded?: Map<number, { regular: number | null; bracket: number }>;
}

export interface PlayerValueSnapshotEntry {
  full_name: string;
  status: string;
  team: string;
  value: number;
  active: boolean;
  shareCount: number;
}

export interface HistoricalSnapshot {
  players: Record<string, PlayerValueSnapshotEntry>;
  recorded_at: string;
}

/** Enriched league mate profile with trade intelligence and fit scores. */
export interface LeagueMateView {
  rosterId: number;
  ownerId: string;
  ownerName: string;
  directionProfile: RosterDirectionProfile;
  tradeCount30d: number;
  picksIn30d: number;
  picksOut30d: number;
  lastTradeAt: string | null;
  recentBuyLabel: string;
  buildBiasLabel: string;
  strongestPos: string;
  secondPos: string;
  motivation: string;
  fitScore: number;
  fitLabel: string;
  fitReasons: string[];
  baseFitReasons: string[];
  crossLeagueFitReasons: string[];
  crossLeagueSummary: string;
  crossLeagueTradeSummary: string;
  preferenceLabel: string;
  tradePreferenceLabel: string;
  preferredPositions: string[];
  tradePreferredPositions: string[];
  repeatedPlayers: CrossLeagueIntelPlayer[];
  // Full cross-league ownership map (playerId → # of this owner's other leagues rostering
  // them). Powers the sweetener-affinity rule in the trade finder.
  ownedPlayerCounts?: Record<string, number>;
  acquiredPlayers: CrossLeagueIntelPlayer[];
  totalDynastyLeagues: number;
  averageAgeAllLeagues: number;
  crossLeagueTradeCount30d: number;
}

// ── Draft hub — predicted pick shape ─────────────────────────

/** A predicted pick entry used by the draft board grid (page.tsx → DraftHub). */
export interface PredictedPick {
  name: string;
  position: string;
  team: string;
  adp: number;
  player_id: string | null | undefined;
  boardRank: number;
  /** Place in the market's order (999 off it); 0 for a pick the user set. */
  poolRank: number;
  /** Why this player (lib/helpers/draftPrediction.ts): the user's board, the market's best
   *  available, or the manager's picks in his other drafts this year over the best available. */
  basis?: "board" | "market" | "manager";
  /** The manager's other rookie drafts this year: took him in `took` of the `of` that settled him,
   *  out of `drafts` read. Null when none were read. */
  ownerTook?: { took: number; of: number; drafts: number } | null;
}

// Pool-rank lookups used to flag REACH/VALUE on already-completed picks
// (the same ordering that drives predictedDraftPicks for unfilled slots).
export interface DraftPoolRanks {
  byPlayerId: Record<string, number>;
  byName:     Record<string, number>;
}

// Frozen snapshot of a completed Live Draft Board. Stored as a single row in
// league_draft_snapshots (snapshot_data jsonb). Captures pool ranks at save
// time so REACH/VALUE flags don't drift as consensus updates.
export interface LeagueDraftSnapshotPick {
  slot:           string;
  pickNo:         number;
  round:          number;
  slotInRound:    number;
  playerId:       string | null;
  name:           string;
  position:       string;
  team:           string;
  drafterUserId:  string | null;
  drafterName:    string;
  poolRank:       number;
}

export interface LeagueDraftSnapshotData {
  leagueName: string;
  leagueId:   string | null;
  season:     string;
  numTeams:   number;
  numRounds:  number;
  headers:    Array<{ slot: number; userId: string | null; username: string }>;
  picks:      LeagueDraftSnapshotPick[];
  /** The Sleeper draft (site revamp R14a: rows saved on their own carry it, and it keeps one draft from being saved
   *  twice). Absent on older rows. */
  draftId?:   string;
  /** Saved on its own (hooks/useAutoDraftSnapshots.ts), not by hand. */
  auto?:      boolean;
}

export interface LeagueDraftSnapshot {
  id:            string;
  name:          string;
  saved_at:      string;
  snapshot_data: LeagueDraftSnapshotData;
}

// ── Management hub ───────────────────────────────────────────
//
// A league's saved row (league_management) as the screens read it. Since site revamp R11 dues paid are rows of
// league_payments (lib/helpers/money/dues.ts PaidBook); hooks/useManagementState.ts still lays the account's own
// seasons onto its league row as paid_<year> keys, which the Trade Finder's dues rule and the "Paid thru" badges
// read. Nothing writes those keys to league_management any more.

export type LeagueCommitmentStatus = "" | "staying" | "on_fence" | "leaving";

export interface LeagueMgmtRow {
  /** Covers paid_2026, paid_2027, … and all other dynamic keys */
  [key: string]: boolean | string | undefined;
  commissioner: boolean;
  year_in_advance: boolean;
  picks_traded: boolean;
  /** FAAB resets twice a year (a separate offseason budget plus the in-season one), not just once. */
  offseason_budget: boolean;
  amount?: string;
  commitment_status?: LeagueCommitmentStatus;
}

export type LeagueMgmtData = Record<string, LeagueMgmtRow>;


/** LeagueSafe link per league per season (leaguesafe_links, migration 081).
 *  "" = the user cleared that season, which beats a link carried over from
 *  the league's previous season. */
export type LeagueSafeLinks = Record<
  string, // league_id
  Record<number, string> // { 2026: "https://www.leaguesafe.com/…", 2027: "" }
>;

// ── Projection source ────────────────────────────────────────

export type ProjSourceId = "fantasypros" | "numberfire" | "sleeper";

// Time-boxed Trade Finder suppressions (finder_temp_blocks): per-league map of
// block key -> ISO expires_at. Used for both a per-player "No Interest" block
// (key = player_id) and a per-trade "Discard" block (key = a trade fingerprint,
// see buildTradeFingerprint in components/tradeHub/shared.ts). See
// lib/helpers/dispositions.ts's isBlockActive for how expiry is checked.
export type LeagueExpiringBlocks = Record<string, Record<string, string>>;
/** The user's own call on a league's direction (the "I disagree" tap): leagueId → lane → ISO expires_at
 *  (finder_temp_blocks, kind DIRECTION_LANE; one lane per league). */
export type DirectionLaneChoices = LeagueExpiringBlocks;

// The user's own call on a player for one NFL week, applied in every league
// (lineup_availability_overrides). OUT = keep him out of suggested lineups;
// IN = start him anyway (overrides a "likely out" ESPN note). No stored value
// means "go by the injury report". See lib/helpers/lineupAvailability.ts.
export type LineupAvailabilityOverride = "OUT" | "IN";
// "season:week" (lineupWeekKey) -> player_id -> override.
export type LineupAvailabilityOverrides = Record<string, Record<string, LineupAvailabilityOverride>>;

// ── Trade attempts ────────────────────────────────────────────

/** NO_RESPONSE: the offer ran out with no answer (he may never have opened it). SEEN_NO_ANSWER: the user knows he saw
 *  it and he never answered (2026-12-04: "This effectively means he declined the offer"): a no everywhere a no is
 *  counted, and no answer where the app grades how often an owner answers. */
export type TradeAttemptStatus = "PENDING" | "ACCEPTED" | "DECLINED" | "COUNTERED" | "NO_RESPONSE" | "SEEN_NO_ANSWER";
/** TRADE_LOG: a completed trade logged afterwards from the Trade Log (not an offer the app saw go out). Rows that
 *  button wrote before 2026-12-01 carry FINDER: lib/helpers/acceptance/offerLog.ts isTradeLogRow tells them apart. */
/** PREDICTED_DECLINE: the old Finder's "Never Accept" rows (offers it made up and the user threw out, never sent).
 *  Nothing writes them since the stage-25 rebuild, and nothing reads them. */
export type TradeAttemptSource = "FINDER" | "CALCULATOR" | "PREDICTED_DECLINE" | "TRADE_LOG";
export type TradeAttemptDirection = "ME" | "THEM";

export interface TradeAttemptAsset {
  player_id: string;
  name: string;
  position: string;
  value: number;
}

export interface TradeAttemptPick {
  key: string;
  label: string;
  value: number;
}

export interface TradeAttempt {
  id: string;
  user_id: string;
  league_id: string;
  partner_roster_id: number;
  partner_name: string;
  give_players: TradeAttemptAsset[];
  give_picks: TradeAttemptPick[];
  receive_players: TradeAttemptAsset[];
  receive_picks: TradeAttemptPick[];
  source: TradeAttemptSource;
  initiated_by: TradeAttemptDirection;
  status: TradeAttemptStatus;
  counter_details: string | null;
  attempted_at: string;
  resolved_at: string | null;
  /** What the app said when the offer was logged (migration 122; absent on rows from before it). An offer the user
   *  sent: the acceptance model's chance of a yes, with the inputs behind it. An offer the user got (stage 28a): the
   *  received-offer checker's verdict (`r: 1`; lib/helpers/generator/offerLoop.ts). */
  prediction?: AcceptPrediction | ReceivedVerdict | null;
}

// ── Scouting Hub ──────────────────────────────────────────────

export type ChartingDecision = "fully_charted" | "partial_chart" | "charting" | "pending" | "not_charting";
/** Charting priority (migration 084; lib/scouting/focusTag.ts). Separate from
 *  ChartingDecision, which tracks charting progress. */
export type FocusTag = "focus_now" | "monitor" | "low_priority" | "off_board";
export type RouteType =
  | "nine" | "post" | "dig" | "curl" | "slant" | "screen"
  | "flat" | "comeback" | "out" | "corner" | "other";
/** Where a 40 was run (migration 099): the combine's laser timing, or a hand-timed pro day. */
export type FortySource = "combine" | "pro_day";
/** Where a height / weight were measured (migration 108; lib/scouting/measuredSize.ts). */
export type SizeSource = "combine" | "senior_bowl" | "shrine_bowl" | "pro_day" | "all_star";

export type Alignment = "left" | "right" | "slot" | "backfield";
export type CoverageType = "man" | "zone" | "double" | "press" | "";
/** Per-play tag (migration 062): beat press at the release or not. */
export type PressRelease = "won" | "lost";

export interface Prospect {
  id: string;
  user_id: string;
  name: string;
  school: string;
  conference: string;
  position: string;
  /** The user's projected draft year ("Projected Draft Year"). */
  draft_class_year: number;
  /** Last draft he can enter, when his college eligibility runs out (migration
   *  071; Fill from PFF). Optional: absent before the migration, and never sent
   *  on insert. Null = unknown. */
  eligible_thru_year?: number | null;
  /** The number he wears now, one or two digits as text (migration 104; Fill
   *  from PFF or Edit Bio), shown after his name on the charting boards.
   *  Optional: absent before the migration, and never sent on insert. */
  jersey_number?: string | null;
  /** Redacted on shared Big Board links (migration 105): the link shows
   *  "Redacted" and hides his school, age, height and weight. His own board
   *  is unchanged. Optional: absent before the migration, never sent on insert. */
  share_redacted?: boolean | null;
  height: string;
  weight: number | null;
  /** Measured size (migration 108; lib/scouting/measuredSize.ts): where the
   *  height / weight above were measured (null = listed: PFF's or typed), the
   *  day (null for the combine, which outranks the rest), and what he was
   *  listed at before the first measurement replaced it. Fill from PFF leaves
   *  a measured size alone. Optional: absent before the migration, and never
   *  sent on insert. */
  size_source?: SizeSource | null;
  size_measured_on?: string | null;
  listed_height?: string | null;
  listed_weight?: number | null;
  /** 40-yard dash in seconds, where he ran it, and what he weighed in at
   *  there (migration 099; lib/scouting/speedFloor.ts: an RB's Speed Score
   *  floor in the Dynasty Score; no weigh-in = his bio weight). Optional:
   *  absent before the migration, and never sent on insert. Null = none. */
  forty_time?: number | null;
  forty_source?: FortySource | null;
  forty_weight?: number | null;
  /** A projected 40 from a public draft site and the site's name (migration
   *  100; Fill 40s). DISPLAY ONLY: the speed floor reads only forty_time.
   *  Optional: absent before the migration, and never sent on insert. */
  forty_projected?: number | null;
  forty_projected_from?: string | null;
  birthday: string | null;
  personal_rank: number | null;
  overall_rank: number | null;
  pff_rank: number | null;
  mock_draft_rank: number | null;
  drafttek_rank: number | null;
  pfn_rank: number | null;
  should_play: string;
  will_play_pre: string;
  will_play_post: string;
  charting_decision: ChartingDecision;
  charting_notes: string;
  /** Charting priority (migration 084): first filled by a one-time import
   *  from the user's 2027 Scouting Board sheet, then edited on the Roster tab.
   *  Optional: absent before the migration, and never sent on insert. Null =
   *  untagged. */
  focus_tag?: FocusTag | null;
  /** Watch priority within the position, 1 = watch first (migration 085),
   *  and the score behind it. Copied by a one-time import from the user's
   *  2027 Scouting Board sheet; not edited in the app. Optional: absent
   *  before the migration, and never sent on insert. Null = not on the sheet. */
  watch_rank?: number | null;
  watch_score?: number | null;
  draft_round: number | null;
  draft_pick: number | null;
  draft_team: string | null;
  /** Consensus big board (migration 109; lib/scouting/consensusBoard.ts): his
   *  rank on the last upload for consensus_class (null = not on it), that
   *  class, and when it was saved. Dynasty+ reads the rank as a projected
   *  pick while no round is set, only while consensus_class is his class.
   *  Optional: absent before the migration, and never sent on insert. */
  consensus_rank?: number | null;
  consensus_class?: number | null;
  consensus_at?: string | null;
  /** Scout grade 1.0-100.0 off the tape, pre-NFL-draft. null = ungraded. See lib/scouting/prospectGrade.ts. */
  pre_draft_grade: number | null;
  /** Scout grade 1.0-100.0 once draft capital / landing spot are known. null = ungraded. */
  post_draft_grade: number | null;
  /** The AE Score frozen once the prospect's draft class has been drafted
   *  (migration 059; lib/scouting/scoreLock.ts). Optional: absent before the
   *  migration, and never sent on insert. */
  ae_score_lock?: AEScoreLock | null;
  /** A QB's seven overall trait grades, 1 (Weak) to 7 (Gold) each (migration
   *  136; lib/scouting/qbTraits.ts): they move his AE Score. Entered on his
   *  board's Chart Game tab. Optional: absent before the migration, and never
   *  sent on insert. Null or a missing key = not graded. */
  qb_traits?: QBTraitGrades | null;
  /** Scores as of the last Big Board visit, for the draft board (migration 068;
   *  lib/scouting/boardScores.ts). Optional: absent before the migration, and
   *  never sent on insert. */
  board_scores?: BoardScores | null;
  /** Dynasty+'s team inputs (migration 091; lib/scouting/teamLanding.ts): his
   *  NFL team's room saved from PFF on the Post-Draft tab, and the user's
   *  entries (vets ahead, QB grade, offense, path by year 2). Optional: absent
   *  before the migration, and never sent on insert. Null = nothing saved. */
  landing_inputs?: LandingSaved | null;
  /** PFF link (migration 062; lib/pff/match.ts). Optional: absent before the
   *  migration, and never sent on insert. Per user, never in shared views. */
  pff_player_id?: number | null;
  pff_match_status?: PffPlayerMatchStatus | null;
  pff_match_note?: string | null;
  /** Sleeper link (migration 110; lib/scouting/sleeperLink.ts): the Sleeper
   *  player he is, and how it was linked / who the user ruled out. Optional:
   *  absent before the migration, and never sent on insert. */
  sleeper_id?: string | null;
  sleeper_link?: SleeperLinkMeta | null;
  /** Declared / Returning / Transferred (migration 140; lib/scouting/collegeStatus.ts): his status with its day
   *  and a transfer's schools, set by hand or filled from the transfer portal, and the portal rows the user ruled
   *  out. Read through readCollegeStatus. Optional: absent before the migration, and never sent on insert. */
  college_status?: CollegeStatusSaved | null;
  /** The board going into his class's NFL draft (migration 121; lib/scouting/reportCard.ts): a trigger rewrites it on
   *  every write until round 1, then it's frozen. Null = his class was drafted before the migration (2026), or the
   *  row was added after round 1. Optional: absent before the migration, and never sent (the trigger owns it). */
  draft_record?: DraftRecord | null;
  draft_record_at?: string | null;
  created_at: string;
  updated_at: string;
}

/** How a prospect's Sleeper link was set (prospects.sleeper_link, migration 110). */
export interface SleeperLinkMeta {
  /** auto = the matcher was sure; user = picked on Scouting → Sleeper Links. */
  by?: "auto" | "user";
  /** When it was linked (ISO). */
  at?: string;
  /** Sleeper's name for him when it was linked: a later rename shows the id moved. */
  name?: string;
  /** Sleeper ids the user said aren't him. */
  not?: string[];
}

export interface ScoutingGame {
  id: string;
  user_id: string;
  prospect_id: string;
  season_year: number;
  opponent: string;
  game_slot: number;
  game_type: string;
  watch_date: string | null;
  notes: string;
  created_at: string;
  summary_targets: number | null;
  summary_catches: number | null;
  summary_drops: number | null;
  summary_contested: number | null;
  summary_contested_catches: number | null;
  /** PFF game id of this charted game (migration 062). Optional: absent before the migration. */
  pff_game_id?: number | null;
  pff_match_status?: PffGameMatchStatus | null;
  pff_match_note?: string | null;
  /** The user's call: he played this game hurt (migration 065; absent before it). */
  played_hurt?: boolean;
  /** NULL = not reviewed; true = he left early (confirmed); false = he didn't (migration 065). */
  left_early?: boolean | null;
  /** Per-game trait grades, 1–10 per trait key (migration 065). Unread since the user removed
   *  trait grades on 2026-11-09; the saved grades stay in the column. */
  trait_grades?: Record<string, number> | null;
  /** Where the tape of this game is, e.g. "Dynasty Nerds" or a link (migration 101; Scouting →
   *  Unwatched). Optional: absent before the migration. */
  tape_source?: string | null;
  /** Count in sample (migration 107): false = an imported game set aside from his own
   *  sample and grades (lib/scouting/sampleGames.ts). Absent before the migration
   *  (every game counts). */
  count_in_sample?: boolean;
  /** When the game was last recharted (migration 146, lib/scouting/gameCharted.ts): its earlier plays
   *  went to the archive and it was charted again from empty. Absent or null: never. */
  recharted_at?: string | null;
}

// PFF match states (migration 062). auto = linked by the matcher, confirmed =
// the user's call, review = a doubtful guess (may carry an id), none = the
// user says there is no PFF counterpart. Games: not_charted = PFF has the game
// but no row for him; no_match = no game of his team that season fits the
// opponent; no_player = the prospect isn't linked.
export type PffPlayerMatchStatus = "auto" | "confirmed" | "review" | "not_found" | "none";
export type PffGameMatchStatus = "auto" | "confirmed" | "review" | "not_charted" | "no_match" | "no_player" | "none";

export interface RoutePlay extends CatchDifficultyTags {
  id: string;
  user_id: string;
  game_id: string;
  route_type: RouteType;
  /** Sub-route (migration 073; lib/scouting/routeVariants.ts). WR SAE reads
   *  only the switched-on ones (tagCorrection.ts ENABLED_SUB_ROUTES, through
   *  migration 089's tag cells). NULL = charted before sub-routes, a paste
   *  import, or no route run. */
  route_variant?: RouteVariant | null;
  alignment: Alignment;
  on_line: boolean;
  coverage: CoverageType;
  was_open: boolean;
  targeted: boolean;
  success: boolean | null;
  contested: boolean;
  yards: number | null;
  play_notes: string;
  no_route_run: boolean;
  created_at: string;
  /** Situation tags (migration 062): NULL = charted before the tags existed.
   *  Optional: absent before the migration. See lib/scouting/playEra.ts. */
  red_zone?: boolean | null;
  third_fourth_down?: boolean | null;
  short_yardage?: boolean | null;
  garbage_time?: boolean | null;
  /** Doubled on this route, on top of its coverage (migration 072). */
  double_coverage?: boolean | null;
  press_release?: PressRelease | null;
  broken_tackle_after_catch?: boolean | null;
}

/** 078's single-pick ball placement, retired by 080's toggles (still holds what
 *  was charted with it; 080 copied each into the toggles). */
export type BallPlacement = "on_target" | "high" | "low" | "behind" | "in_front" | "outside_frame";
/** Out of bounds from 079; Hard catch (catchable, not a drop) from 086. */
export type IncompletionReason = "uncatchable" | "broken_up" | "out_of_bounds" | "hard_catch";

/** What made a WR / TE target hard to catch (migrations 078–080, data collection
 *  only): every target, whatever the result; sideline on catches, the reason on
 *  incompletions. NULL = not a target (or not asked), or charted before. */
export interface CatchDifficultyTags {
  /** Retired 2026-10-23 (migration 080); new plays leave it NULL. */
  ball_placement?: BallPlacement | null;
  /** Ball placement (080): High or Low, In front or Behind, and Outside frame (on
   *  whenever any of the four is, and on its own). On target = none. */
  ball_high?: boolean | null;
  ball_low?: boolean | null;
  ball_in_front?: boolean | null;
  ball_behind?: boolean | null;
  ball_outside_frame?: boolean | null;
  adjusted_to_ball?: boolean | null;
  hit_at_catch?: boolean | null;
  sideline_target?: boolean | null;
  incompletion_reason?: IncompletionReason | null;
}

export interface RouteStat { count: number; open: number; targets: number; catches: number }
export interface CoverageStat { count: number; open: number; catches: number }

// ── RB Scouting ─────────────────────────────────────────────
export type RBFormation  = "gun" | "pistol" | "under_center";
export type RBRunType    = "outside_man_gap" | "inside_man_gap" | "outside_zone" | "inside_zone" | "pass_block" | "run_block" | "decoy" | "route";
export type RBRouteType  = "mid_curl" | "flats" | "big_boy_route";
export type RBPassProLoss = "wrong_man" | "beaten";

/** Full-career per-run-type success aggregate (prospect_rb_stats.run_type_stats_raw). */
export interface RBRunTypeStat { count: number; success: number }

export interface RBPlay {
  id: string;
  user_id: string;
  game_id: string;
  formation: RBFormation;
  run_type: RBRunType;
  success: boolean | null;
  loaded_box: boolean;
  /** Not charted or read since 2026-12-24 (the user took the mark out as a whole); old values stay stored. */
  unblocked_defender: boolean;
  broken_tackle: boolean;
  explosive_play: boolean;
  run_stuff: boolean;
  play_notes: string | null;
  /** Split out wide at the snap. Asked on every play from migration 077 on;
   *  before that only on routes (other plays read false). */
  aligned_as_wr: boolean;
  targeted: boolean;
  /** The RB bucket. Charted directly before migration 077; since then saved
   *  from route_detail (lib/scouting/rbRouteTree.ts rbBucketFor). */
  route_type: RBRouteType | null;
  /** The route off the WR / TE tree, and its sub-route (migration 077). NULL =
   *  charted before the tree (the bucket only) or not a route. Optional: absent before 077. */
  route_detail?: RouteType | null;
  route_variant?: RouteVariant | null;
  was_open: boolean | null;
  created_at: string;
  /** Situation tags (migration 062): NULL = charted before the tags existed.
   *  Optional: absent before the migration. See lib/scouting/playEra.ts. */
  red_zone?: boolean | null;
  third_fourth_down?: boolean | null;
  short_yardage?: boolean | null;
  garbage_time?: boolean | null;
  hit_behind_line?: boolean | null;
  missed_read?: boolean | null;
  pass_pro_loss?: RBPassProLoss | null;
  broken_tackle_after_catch?: boolean | null;
  caught_from_behind?: boolean | null;
  /** A carry's line in the play-by-play (migration 147): the down, the yards to go, and what the run gained
   *  as it was run (a run called back counts for what it gained). NULL = no line (a block, a route, a carry
   *  charted without the play-by-play). Optional: absent before the migration. See lib/scouting/rbCarry.ts. */
  down?: number | null;
  distance?: number | null;
  yards?: number | null;
}

// ── QB Scouting ─────────────────────────────────────────────
// Pistol was an option until 2026-12-31 (the user: "Remove Pistol and Rewrite plays as shotgun"): the 217 plays
// charted as Pistol were rewritten as Shotgun in the database that day. The column's CHECK still allows the word.
export type QBSnapPosition = "shotgun" | "under_center";
export type QBPlayType     = "run" | "rpo" | "pass";
export type QBTiming       = "first_option" | "second_option" | "checkdown" | "scramble" | "sack" | "throw_away" | "extended_play";
export type QBAccuracy     = "high" | "low" | "on_target" | "in_front" | "behind" | "tipped_ball";
export type QBDepthZone    =
  | "deep_left"  | "deep_center"  | "deep_right"
  | "mid_left"   | "mid_center"   | "mid_right"
  | "short_left" | "short_center" | "short_right";

export type QBCompletion = "caught" | "incomplete" | "interception";
/** Why the pick happened. A record only: AAE grades every throw on its accuracy, and the
 *  turnover is PFF's TWP% (aboveExpected.ts). `wr_error` added 2026-11-17 (no migration:
 *  qb_plays.int_type is unconstrained text). Labels: qbConstants.ts INT_TYPES. */
export type QBIntType    = "bad_throw" | "bad_decision" | "fifty_fifty" | "tipped" | "wr_error";
export type QBTargetPos  = "rb" | "wr" | "te";
export type QBPlatform   = "on_platform" | "off_platform" | "on_the_run";
export type QBPlatformSide = "strong_side" | "cross_body";
export type QBPressure   = "clean" | "mid" | "backside" | "front_side";
/** "backpedal" added 2026-10-22 (migration 076). */
export type QBPressureHandling = "step_up" | "bail_front_side" | "bail_backside" | "backpedal";
export type QBTouch      = "correct" | "incorrect";
export type QBReleaseTiming = "early" | "on_time" | "late";
export type QBSackFault  = "qb" | "line" | "coverage";

/** Full-career per-depth-zone (short/mid/deep) accuracy aggregate (prospect_qb_stats.depth_zone_stats_raw). */
export interface QBDepthZoneStat { count: number; onTarget: number }

export interface QBPlay {
  id: string;
  user_id: string;
  game_id: string;
  snap_position: QBSnapPosition;
  play_type: QBPlayType;
  timing: QBTiming | null;
  accuracy: QBAccuracy | null;
  completion: QBCompletion | null;
  int_type: QBIntType | null;
  /** Tipped-ball INTs only (migration 066): true = the receiver's fault. A
   *  record only: no grade reads it (QB AAE grades every pick on its accuracy).
   *  NULL = not asked. Optional: absent before the migration. */
  int_receiver_fault?: boolean | null;
  target_pos: QBTargetPos | null;
  depth_zone: QBDepthZone | null;
  route_type: RouteType | null;
  /** The receiver's sub-route (migration 074; lib/scouting/routeVariants.ts),
   *  data collection only. NULL = charted before sub-routes, a paste import,
   *  or not a throw. */
  route_variant?: RouteVariant | null;
  coverage: "man" | "zone" | null;
  platform: QBPlatform | null;
  platform_side: QBPlatformSide | null;
  pressure: QBPressure | null;
  pressure_handling: QBPressureHandling | null;
  touch: QBTouch | null;
  /** A throw's line in the play-by-play (migration 148; lib/scouting/qbPlayByPlay.ts throwLine): line of
   *  scrimmage to where the ball was caught or thrown (an end-zone throw = yards to the goal line), and on a
   *  completion the yards gained past it. A record only: no score reads them. NULL = not a throw, no spot in the
   *  play-by-play, or a depth row the user set against the spot. Optional: absent before the migration. */
  air_yards?: number | null;
  yards_after_catch?: number | null;
  play_notes: string | null;
  created_at: string;
  /** Situation tags (migration 062): NULL = charted before the tags existed.
   *  Optional: absent before the migration. See lib/scouting/playEra.ts. */
  red_zone?: boolean | null;
  third_fourth_down?: boolean | null;
  short_yardage?: boolean | null;
  garbage_time?: boolean | null;
  play_action?: boolean | null;
  tight_window?: boolean | null;
  release_timing?: QBReleaseTiming | null;
  better_option_missed?: boolean | null;
  /** Tag (migration 076): every dropback. NULL = charted before the tag. */
  didnt_sense_pressure?: boolean | null;
  sack_fault?: QBSackFault | null;
  run_success?: boolean | null;
  run_broken_tackle?: boolean | null;
  run_explosive?: boolean | null;
}

// ── TE Scouting ─────────────────────────────────────────────
export type TELocation    = "left" | "right" | "backfield";
export type TEPositioning = "wide" | "slot" | "inline" | "full_back" | "running_back" | "wing_back";
export type TEPlayType    = "run_block" | "pass_block" | "route_run" | "decoy";
export type TEBlockType   = "movement" | "inline";
export type TECoverage    = "man" | "zone" | "press" | "double";
export type TEBlockedDefender = "dl" | "lb" | "db";

/** Full-career per-block-type success aggregate (prospect_te_stats.block_stats_raw). */
export interface TEBlockStat { count: number; success: number }

export interface TEPlay extends CatchDifficultyTags {
  id: string;
  user_id: string;
  game_id: string;
  location: TELocation;
  positioning: TEPositioning;
  play_type: TEPlayType;
  block_type: TEBlockType | null;
  block_success: boolean | null;
  coverage: TECoverage | null;
  route_type: RouteType | null;
  /** Sub-route (migration 073; lib/scouting/routeVariants.ts). TE-SAER reads
   *  only the switched-on ones (tagCorrection.ts ENABLED_SUB_ROUTES). NULL =
   *  not a route, or charted before sub-routes. */
  route_variant?: RouteVariant | null;
  was_open: boolean | null;
  targeted: boolean | null;
  caught: boolean | null;
  dropped: boolean | null;
  contested_target: boolean | null;
  contested_catch: boolean | null;
  broken_tackle: boolean;
  play_notes: string | null;
  created_at: string;
  /** Situation tags (migration 062): NULL = charted before the tags existed.
   *  Optional: absent before the migration. See lib/scouting/playEra.ts. */
  red_zone?: boolean | null;
  third_fourth_down?: boolean | null;
  short_yardage?: boolean | null;
  garbage_time?: boolean | null;
  blocked_defender?: TEBlockedDefender | null;
  /** Doubled on this route, on top of its coverage (migration 072). */
  double_coverage?: boolean | null;
  press_release?: PressRelease | null;
  chipped_before_route?: boolean | null;
}

// One metric's part of a prospect's AE Score (lib/scouting/aeComposite.ts).
export interface ScoreComponent {
  key: string;
  label: string;
  weight: number;
  ae: number;
  /** The AE before the opponent-strength adjustment, when there was one. */
  rawAe?: number;
  n: number;
  /** τ² / (τ² + v): the share of the prospect's AE taken as real. */
  reliability: number;
  /** This metric's score, in true-talent SDs. */
  z: number;
  /** A per-player component (PFF result or tag-only stat, aeComposite.ts): it
   *  counts at `effectiveWeight` (weight × reliability) and only for prospects
   *  who have it. */
  perPlayer?: boolean;
  effectiveWeight?: number;
  /** Added on top of the averaged score instead of averaged in: weight × z
   *  (fumbles, 0 at the pool's mean), or `contribution` for RB / WR blocking
   *  through field time and for a table's adder (`banded`; aeComposite.ts). No effectiveWeight. */
  additive?: boolean;
  /** The value as shown, e.g. "6.1% on 210 attempts (pool 4.5%)". */
  text?: string;
  /** What it adds in place of weight × z: blocking through field time
   *  (aeComposite.ts PairedMetrics). Its weight is 0. TE's goes into the
   *  weighted sum; RB's and WR's (with `additive`) on top of the score. */
  contribution?: number;
  /** How the pair's rule read him, e.g. "81% of snaps × 1.19 per snap", or how
   *  a table read him (`banded`), e.g. "read as 17.9%, 4.1 over the average back's 13.8%". */
  via?: string;
  /** An additive piece whose `contribution` comes from a table of his
   *  sample-adjusted rate (RB run stuffs, aeComposite.ts CompositeMetric.table), not from field time. */
  banded?: boolean;
}

// A prospect's AE Score as it stood when the draft class was drafted, kept so
// later charting (new classes reshaping the pool, refit models) can't move a
// drafted player's ranking. `tau` per component is the position spread it
// was scored against, for the tooltip.
export interface AEScoreLock {
  score: number;
  components: (ScoreComponent & { tau: number })[];
  /** A WR's alignment penalty, already in `score` (lib/scouting/alignmentPenalty.ts). */
  alignment?: { label: string; value: number };
  /** A QB's middle-of-the-field adjustment, already in `score` (lib/scouting/middleUsage.ts). */
  middle?: { label: string; value: number };
  /** A QB's trait grades, already in `score` (lib/scouting/qbTraits.ts). */
  traits?: { label: string; value: number; graded: number };
  /** The position's baseline shift, already in `score` (aeComposite POSITION_BASELINE). */
  baseline?: number;
  locked_at: string;
}

// A prospect's scores as of the last Big Board visit (migration 068), for the
// Draft Hub's rookie board, which never computes scores itself. Live and
// without traits, at the Dynasty sliders' weights then
// (lib/scouting/boardScores.ts).
/** prospects.draft_record (migration 121): OVR, position rank, Pre grade, consensus rank and the saved board scores
 *  as they stood when his class's draft started. Every field can be missing (nothing saved yet then). */
export interface DraftRecord {
  ovr?: number | null;
  pos_rank?: number | null;
  pre?: number | null;
  consensus?: number | null;
  dynasty?: number | null;
  plus?: number | null;
  plus_projected?: boolean;
  ae?: number | null;
  sample?: BoardScores["sample"];
  weights?: BoardScores["weights"];
  saved_at?: string;
}

export interface BoardScores {
  /** Dynasty Score; null without an AE Score. */
  dynasty: number | null;
  /** Dynasty Score Plus; null until a round is set or the consensus board projects one (or without an AE Score). */
  plus: number | null;
  /** Dynasty+ is projected from the consensus board (no round set yet). Absent on rows saved before stage 6 = not projected. */
  plus_projected?: boolean;
  /** With plus_projected: projected undrafted, since his class's consensus upload left him off (NC; 2026-11-28). Absent = not. */
  plus_nc?: boolean;
  /** The AE Score the Dynasty Score was built on (tape only). Absent on rows saved before stage 18 of the prediction
   *  model plan (2026-12-01); the NFL report card grades it beside Dynasty. */
  ae?: number | null;
  /** The sample dot (lib/scouting/sampleSize.ts): plays charted (null under the
   *  floor), share of a full sample (0–1) and its tier. */
  sample: { n: number | null; share: number; tier: "full" | "half" | "quarter" | "low" };
  /** The slider weights the Dynasty scores were taken at. `gap` is the tape-vs-draft dock's share (dynastyScore.ts
   *  capitalGapDock); absent on rows saved before 2026-12-07 = Dynasty+ had no dock. */
  weights: { age: number; size: number; draft: number; gap?: number };
  /** A WR's role fits as of the save (offseason depth chart plan D7b; lib/outOfPosition.ts reads them against his
   *  depth chart place). Absent on rows saved before 2026-12-13, on other positions, and on a WR under the role fit's
   *  route floor (roleFitWR.ts WR_MIN_ROUTES). */
  roles?: SavedRoles;
  saved_at: string;
}

/** One WR role as the Big Board read it (lib/scouting/roleFit.ts, roleDynasty.ts). */
export interface SavedRoleFit {
  /** His match at the role, 0–100 (the Role column's %). */
  fit: number;
  /** False while the recipe's sample bar isn't met (an X needs 10+ in-app press reps). */
  proven: boolean;
  /** Dynasty by role: his Dynasty Score if he played it; null when the pool was too small to read one. */
  dyn: number | null;
}

/** A WR's X / Z / Slot reads and the routes they rest on. */
export interface SavedRoles {
  /** Routes behind the role fit. */
  n: number;
  x: SavedRoleFit;
  z: SavedRoleFit;
  slot: SavedRoleFit;
}

// One prospect's above-expected plus the sample it rests on. `variance` is the
// sampling variance of `ae` in pts²: how much his per-play residuals (actual −
// expected) scatter around their own mean, divided by his play count. Thin or
// streaky samples get a wide one. The cross-position AE Score
// (lib/scouting/aeComposite.ts) uses it to decide how far to trust the number.
export interface AESample {
  ae: number;
  n: number;
  /** Sum of the plays' season weights (seasonWeight.ts). Equals n when every
   *  play counts in full; absent means the same. */
  w?: number;
  variance: number;
  /** Residual sums (actual − expected, as fractions) by the game's opponent
   *  tier, for the AE Score's opponent-strength adjustment (opponentAdjust.ts).
   *  Only plays against a recognized opponent are counted. n and resid are
   *  unweighted; w is the season-weighted count (absent = n). */
  byTier?: Partial<Record<"P4" | "G5" | "FCS", { n: number; resid: number; w?: number }>>;
  /** Residual sums by charted game (game id → reps, residual, season-weighted
   *  reps), for the game-context effects (contextEffects.ts). Only filled when
   *  a caller asks for it; n and resid unweighted, w season-weighted. */
  byGame?: Record<string, { n: number; resid: number; w: number }>;
  /** Set once opponent-adjusted: the AE before the adjustment. */
  rawAe?: number;
}

// Where a WR lined up, counted over every play charted in the app, run plays
// included (games from 2026-05-01 on; prospect_game_alignment, migration 060).
// The 2026-04-30 import entered whole games rather than plays, so its
// alignment isn't a per-play record and imported games are left out.
export interface LinedUp {
  snaps: number;
  slot_on: number;
  slot_off: number;
  left_on: number;
  left_off: number;
  right_on: number;
  right_off: number;
  backfield: number;
}

export interface ProspectWithStats extends Prospect {
  /** WR (prospect_route_stats): snaps and routes in his sample games (a set-aside imported game's
   *  are left out, migration 107). */
  total_snaps: number;
  total_routes: number;
  /** His graded routes: total_routes minus count-only sub-routes (Love of the Game, lib/scouting/routeVariants.ts).
   *  Every rate reads this; the route count reads total_routes. Absent on rows built without it: read total_routes. */
  graded_routes?: number;
  /** Every logged game, charted or not, set aside or not (the tape-work count). */
  total_games: number;
  /** His sample games: logged games minus set-aside imported ones (lib/scouting/sampleGames.ts).
   *  Absent on rows built without the games; read it as total_games then. */
  sample_games?: number;
  targets: number;
  catches: number;
  drops: number;
  contested: number;
  contested_catches: number;
  // No yards here: the app never types yards (Stage 2). They come from PFF
  // over the charted games (lib/pff/totals.ts).
  success_rate: number | null;
  target_rate: number | null;
  pct_left: number | null;
  pct_right: number | null;
  pct_slot: number | null;
  pct_backfield: number | null;
  pct_on_line: number | null;
  /** In-app snaps by where he lined up; null with none (or migration 060 not applied). */
  lined_up: LinedUp | null;
  /** WR role buckets (lib/scouting/roleFitWR.ts); null for other positions,
   *  under the route floor, or without the per-game route cells. RB / QB / TE
   *  buckets are computed from their plays (computeRoleFits). */
  role_fit: RoleFit | null;
  adj_success_above_exp: number | null;
  // "Core-route" SAE — same stat, excluding Go (nine) and Screen routes. See
  // computeCoreSAE in lib/scouting/aggregateMerge.ts for the rationale.
  core_sae: number | null;
  // SAE and cSAE with their route counts and sampling variances — what the
  // cross-position AE Score (lib/scouting/aeComposite.ts) shrinks and standardizes.
  sae_sample: AESample | null;
  core_sae_sample: AESample | null;
  avg_external_rank: number | null;
  depth_behind_los: number;
  depth_on_los: number;
  route_stats: Partial<Record<RouteType, RouteStat>>;
  coverage_stats: Record<"man" | "zone" | "double" | "press", CoverageStat>;
  open_pct_slot: number | null;
  open_pct_slot_on_line: number | null;
  open_pct_slot_off_line: number | null;
  open_pct_right: number | null;
  open_pct_right_on_line: number | null;
  open_pct_right_off_line: number | null;
  open_pct_left: number | null;
  open_pct_left_on_line: number | null;
  open_pct_left_off_line: number | null;
  open_pct_backfield: number | null;
  // Counts (denominators) for the open-rate splits above. Used for weighted league totals
  // so the footer row is a true global rate, not a mean of per-player rates.
  align_n_slot: number;
  align_n_slot_on_line: number;
  align_n_slot_off_line: number;
  align_n_right: number;
  align_n_right_on_line: number;
  align_n_right_off_line: number;
  align_n_left: number;
  align_n_left_on_line: number;
  align_n_left_off_line: number;
  align_n_backfield: number;
  has_charted_open_data: boolean;
}
