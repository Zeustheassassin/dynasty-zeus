// ============================================================
// The blend, graded a season on (startup draft plan S8, 2026-12-10). Pure.
// ============================================================
// The plan's S8: "grade blend against each side a season on". The blend is
// half the model's dynasty value and half FantasyCalc's (startupPool.ts
// STARTUP_MODEL_SHARE: the user, 12/09, "Sure thats fine" to half and half,
// measured later). This file is the measuring: a saved startup's board
// (startupSnapshot.ts) holds the three numbers each player had when it was
// drafted; a season later each is read against what the player turned into.
//
//   what he turned  what he scored that season plus what he is still worth:
//   into              SEASON_SHARE of the board's value is given to the season,
//                     shared out by points above a replacement starter in the
//                     league's own scoring and lineup (winNow.ts
//                     replacementLevels on the season's real points), plus
//                     LATER_KEEP of FantasyCalc's value for him today as the
//                     league prices it. The total is then set equal to the
//                     market's total for the same players at the draft, so
//                     value moves between players and none is added (the rule
//                     the model's own values follow).
//                     Why both: a dynasty value is the coming season and the
//                     ones after it. Today's value alone would count a back
//                     who carried a team for a year and aged a year as a loss,
//                     and that leans against whichever side likes producers.
//                     0.4 is the first season's share of the user's Dynasty
//                     weights (40 / 35 / 25); 0.8 is how much each later season
//                     counts of the one before (modelValue.ts VALUE_DECAY, the
//                     same weights).
//                     Until the startup's season is over only today's value is
//                     read ("value" basis): an early look, not the grade.
//   the three sides   the model's value, FantasyCalc's and the blend at the
//                     draft, each against that: the average miss, and how well
//                     its order agrees with the order of what they turned into.
//   the best share    the share of the model that would have been closest:
//                     the least-squares w in outcome = market + w x (model -
//                     market), held between 0 and 1. The blend uses 0.5.
//   who is graded     players both sides had a number for, inside the part of
//                     the board the draft reached (among the first N players on
//                     the blend, the model's order or FantasyCalc's, N = the
//                     players taken), so no side picks the field. Rookie picks
//                     and board rookies are the user's Pick Values, not the
//                     blend: they aren't graded here.
//   each team         what its players were worth on the blend at the draft
//                     and what they turned into (kicker picks left out: the
//                     rookie one became isn't traced).
// ============================================================

import { modelPosition, type ModelPosition } from "../projections/playerLayer";
import { VALUE_DECAY } from "../projections/modelValue";
import { modelLineupSlots } from "../projections/teamOutlook";
import { replacementLevels, type WinNowLine } from "../projections/winNow";
import { computeLeagueFpts } from "./scoring";
import { rankCorrelation, type ReportPickInput, type ReportRow } from "./startupReport";

/** The share of a board's value given to the season just played: the first of the user's Dynasty weights (40 / 35 / 25). */
export const SEASON_SHARE = 0.4;
/** How much of today's value counts beside it: each later season counts this much of the one before. */
export const LATER_KEEP = VALUE_DECAY;
/** A grade stands on at least this many players. */
export const GRADE_MIN_PLAYERS = 30;
/** How many risers and fallers the grade lists. */
export const GRADE_LIST = 6;

export type GradeSide = "model" | "market" | "blend";

export interface SideGrade {
  /** The average distance between the side's number at the draft and what the player turned into. */
  miss: number;
  /** How well its order agrees with the order of what they turned into (1 = the same order). */
  rank: number | null;
}

export interface GradedPlayer {
  key: string;
  name: string;
  pos: string;
  model: number;
  market: number;
  blend: number;
  /** FantasyCalc's value today (0: no longer listed). */
  now: number;
  /** His season's part of `outcome` (0 on the value basis). */
  season: number;
  /** What he turned into, on the board's scale. */
  outcome: number;
  /** Which side's number was nearer. */
  nearer: "model" | "market" | "even";
  rosterId: number | null;
  pickNo: number | null;
}

export interface GradedTeam {
  rosterId: number;
  players: number;
  /** Its players on the blend at the draft, and what they turned into. */
  then: number;
  outcome: number;
  /** 1 = turned into the most. */
  rank: number;
}

export interface StartupGrade {
  /** "season": the season's points and today's value. "value": today's value alone (the season isn't over). */
  basis: "season" | "value";
  players: number;
  sides: Record<GradeSide, SideGrade>;
  /** Of the graded players: how many each side's number was nearer on. */
  nearer: { model: number; market: number };
  /** The share of the model that would have been closest (null: the sides never differed). */
  bestShare: number | null;
  bestMiss: number | null;
  /** The best side by miss. */
  best: GradeSide;
  /** Graded players that gained the most on the blend, and that lost the most. */
  risers: GradedPlayer[];
  fallers: GradedPlayer[];
  teams: GradedTeam[];
}

export interface SeasonRead {
  /** Each player's points that season in the league's scoring, by Sleeper id. */
  points: ReadonlyMap<string, number>;
  /** A replacement starter's points by position. */
  replacement: Readonly<Record<string, number>>;
}

export interface StartupGradeInput {
  /** The saved board. */
  rows: readonly ReportRow[];
  picks: readonly ReportPickInput[];
  modelShare: number;
  /** FantasyCalc's value today by Sleeper id, as the league prices it. */
  now: Readonly<Record<string, number>>;
  /** The startup's season, once it is over (null: not yet). */
  season: SeasonRead | null;
}

const mean = (xs: readonly number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** The players the three sides are graded on (see the header): both numbers at the draft, inside the draft's reach. */
export function gradedRows(rows: readonly ReportRow[], reach: number): ReportRow[] {
  const players = rows.filter((r) => r.kind === "player");
  const inReach = new Set<string>();
  const take = (sorted: readonly ReportRow[]) => { for (const r of sorted.slice(0, Math.max(0, reach))) inReach.add(r.key); };
  take([...players].sort((a, b) => a.rank - b.rank));
  take(players.filter((r) => r.market > 0).sort((a, b) => b.market - a.market || a.rank - b.rank));
  take(players.filter((r) => r.model != null).sort((a, b) => b.model! - a.model! || a.rank - b.rank));
  return players.filter((r) => inReach.has(r.key) && r.basis === "both" && r.model != null && r.market > 0 && r.playerId);
}

/** The grade; null when fewer than GRADE_MIN_PLAYERS can be graded or today's values are missing. */
export function startupGrade(input: StartupGradeInput): StartupGrade | null {
  const pickOf = new Map(input.picks.filter((p) => !p.kicker).map((p) => [p.playerId, p]));
  const reach = pickOf.size;
  const graded = gradedRows(input.rows, reach);
  if (graded.length < GRADE_MIN_PLAYERS || Object.keys(input.now).length === 0) return null;

  const nowOf = (r: ReportRow): number => (r.playerId ? Math.max(0, input.now[r.playerId] ?? 0) : 0);
  const parOf = (r: ReportRow): number => {
    if (!input.season || !r.playerId) return 0;
    return Math.max(0, (input.season.points.get(r.playerId) ?? 0) - (input.season.replacement[r.pos] ?? 0));
  };
  const marketThen = graded.reduce((s, r) => s + r.market, 0);
  const parTotal = graded.reduce((s, r) => s + parOf(r), 0);
  const seasonOn = !!input.season && parTotal > 0;
  const price = seasonOn ? (SEASON_SHARE * marketThen) / parTotal : 0;
  const raw = (r: ReportRow) => (seasonOn ? { season: price * parOf(r), later: LATER_KEEP * nowOf(r) } : { season: 0, later: nowOf(r) });
  const rawTotal = graded.reduce((s, r) => { const x = raw(r); return s + x.season + x.later; }, 0);
  if (!(rawTotal > 0) || !(marketThen > 0)) return null;
  const scale = marketThen / rawTotal;
  const outcomeOf = (r: ReportRow) => { const x = raw(r); return { season: x.season * scale, outcome: (x.season + x.later) * scale }; };

  const players: GradedPlayer[] = graded.map((r) => {
    const o = outcomeOf(r);
    const dModel = Math.abs(r.model! - o.outcome), dMarket = Math.abs(r.market - o.outcome);
    const pick = pickOf.get(r.playerId!);
    return {
      key: r.key, name: r.name, pos: r.pos, model: r.model!, market: r.market, blend: r.blend, now: nowOf(r),
      season: Math.round(o.season), outcome: Math.round(o.outcome),
      nearer: dModel < dMarket ? "model" : dMarket < dModel ? "market" : "even",
      rosterId: pick?.rosterId ?? null, pickNo: pick?.pickNo ?? null,
    };
  });
  const outcomes = players.map((p) => p.outcome);
  const side = (value: (p: GradedPlayer) => number): SideGrade => ({
    miss: mean(players.map((p) => Math.abs(value(p) - p.outcome))),
    rank: rankCorrelation(players.map(value), outcomes),
  });
  const sides: Record<GradeSide, SideGrade> = { model: side((p) => p.model), market: side((p) => p.market), blend: side((p) => p.blend) };
  let num = 0, den = 0;
  for (const p of players) { num += (p.outcome - p.market) * (p.model - p.market); den += (p.model - p.market) ** 2; }
  const bestShare = den > 0 ? Math.min(1, Math.max(0, num / den)) : null;
  const bestMiss = bestShare == null ? null : mean(players.map((p) => Math.abs(p.market + bestShare * (p.model - p.market) - p.outcome)));
  const best = (["blend", "model", "market"] as const).reduce((a, b) => (sides[b].miss < sides[a].miss ? b : a));

  // Each team: every player it took that the board listed with a Sleeper id, the user's rookies included.
  const byKey = new Map(input.rows.map((r) => [r.key, r]));
  const totals = new Map<number, GradedTeam>();
  for (const p of input.picks) {
    if (p.kicker || p.rosterId == null) continue;
    const row = byKey.get(p.playerId);
    if (!row || !row.playerId) continue;
    const t = totals.get(p.rosterId) ?? { rosterId: p.rosterId, players: 0, then: 0, outcome: 0, rank: 0 };
    t.players++;
    t.then += row.blend;
    t.outcome += outcomeOf(row).outcome;
    totals.set(p.rosterId, t);
  }
  const teams = [...totals.values()].map((t) => ({ ...t, then: Math.round(t.then), outcome: Math.round(t.outcome) }))
    .sort((a, b) => b.outcome - a.outcome || a.rosterId - b.rosterId);
  teams.forEach((t, i) => { t.rank = i + 1; });

  const byMove = [...players].sort((a, b) => (b.outcome - b.blend) - (a.outcome - a.blend));
  return {
    basis: seasonOn ? "season" : "value",
    players: players.length, sides,
    nearer: { model: players.filter((p) => p.nearer === "model").length, market: players.filter((p) => p.nearer === "market").length },
    bestShare, bestMiss, best,
    risers: byMove.filter((p) => p.outcome > p.blend).slice(0, GRADE_LIST),
    fallers: byMove.filter((p) => p.outcome < p.blend).slice(-GRADE_LIST).reverse(),
    teams,
  };
}

/**
 * A finished season as the grade reads it: every QB / RB / WR / TE's points in the league's scoring from Sleeper's
 * season totals (/stats/nfl/regular/{season}: Sleeper's own stat keys, the ones computeLeagueFpts scores), and a
 * replacement starter's points at each position in the league's lineup and size. Null when the totals are empty or
 * the league has no slot to fill.
 */
export function seasonRead(input: {
  stats: Readonly<Record<string, Record<string, number | null | undefined> | null | undefined>>;
  posOf: (playerId: string) => string | null | undefined;
  scoring: Record<string, number> | null | undefined;
  rosterPositions: readonly string[] | null | undefined;
  teams: number;
}): SeasonRead | null {
  const slots = modelLineupSlots(input.rosterPositions);
  if (!input.scoring || slots.length === 0 || !(input.teams >= 2)) return null;
  const points = new Map<string, number>();
  const lines: WinNowLine[] = [];
  for (const [id, stats] of Object.entries(input.stats)) {
    if (!stats) continue;
    const pos: ModelPosition | null = modelPosition(input.posOf(id) ?? null);
    if (!pos) continue;
    const pts = computeLeagueFpts(stats, input.scoring, pos);
    if (!(pts > 0)) continue;
    points.set(id, pts);
    lines.push({ id, pos, points: pts });
  }
  if (lines.length === 0) return null;
  return { points, replacement: replacementLevels(lines, slots, input.teams) };
}

/**
 * Whether the NFL regular season of `season` is over, by Sleeper's NFL state. In the offseason ("off", "pre") Sleeper's
 * state already names the season to come, so the same season under "off" is one not played yet (a January startup read
 * in March), as lib/server/faceoffWeeks.ts reads it.
 */
export function seasonIsOver(season: string | number, nflState: { season?: string | null; season_type?: string | null; week?: number | null } | null | undefined): boolean {
  const s = Number(season), cur = Number(nflState?.season);
  if (!Number.isFinite(s) || !Number.isFinite(cur)) return false;
  if (cur > s) return true;
  if (cur < s) return false;
  return nflState?.season_type === "post" || (nflState?.season_type === "regular" && Number(nflState?.week) > 18);
}
