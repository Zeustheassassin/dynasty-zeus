// ============================================================
// The NFL report card (stage 18 of the 2026-11-29 prediction-model plan): a
// drafted class's board against what its players did in the NFL, over a
// three-season window with the final grade after year 3 (the user's F25).
// Pure: the hook (hooks/useScoutingReportCard.ts) loads the seasons, the tab
// (components/scouting/stats/ReportCardTab.tsx) shows what this returns.
// ============================================================
//   the board      what it said going into the draft: prospects.draft_record
//                  (migration 121, frozen at round 1). A class drafted before
//                  that (2026) has none, so its scores are read as they stand
//                  today: the class was charted after its draft anyway (F15:
//                  not a fair test), and the tab says so.
//   the outcome    default-scoring points in his NFL seasons so far (Sleeper's
//                  weekly lines, nfl_season_totals); a player not on Sleeper
//                  or who never played has 0. Season finish = his rank at the
//                  position by points a game among players with 8+ games (a
//                  share of 8 while the season is under way). A hit = a top-12
//                  QB / TE or top-24 RB / WR finish (the rookie model's).
//   the bar        the NFL's own opinion, his draft pick: the rookie model's
//                  pick-and-age line (stage 16; the average room) gives what a
//                  player taken there scores in each of his first three years
//                  and his chance of a hit. "Over his pick" = points so far −
//                  that line over the same stretch.
//   the grade      who beat the draft: for every pair at a position that the
//                  board and the draft order differently, did the board's pick
//                  of the two score more? Plus each score's rank correlation
//                  with points (Spearman, within position) beside the draft's.
// Not here (later, F26): NFL results feeding the scouting weights. That needs
// final grades on classes charted before their draft (2027 on).
// ============================================================

import type { Prospect } from "../types";
import { computeLeagueFpts, DEFAULT_SCORING } from "../helpers/scoring";
import { nflDraftEnd } from "../helpers/draftClass";
import { UNDRAFTED_ROUND } from "../draftRound";
import { projectRookie, UDFA_PICK, type RookieModel } from "../projections/rookieModel";
import { spearman } from "../projections/reportCard";
import { ageOnSept1 } from "./teamLanding";
import { GRADE_TIERS, gradeTier } from "./prospectGrade";

export const REPORT_CARD_POSITIONS = ["QB", "RB", "WR", "TE"] as const;
export type CardPos = (typeof REPORT_CARD_POSITIONS)[number];
const isCardPos = (p: string | null | undefined): p is CardPos => (REPORT_CARD_POSITIONS as readonly string[]).includes(p ?? "");

/** The window: his first three NFL seasons (F25). */
export const REPORT_YEARS = 3;
/** Regular-season weeks (Sleeper's weekly lines run 1–18). */
export const SEASON_WEEKS = 18;
/** Games for a season to count toward a finish (the rookie model's hit rule). */
export const FINISH_MIN_GAMES = 8;
/** The stat keys a season's totals are read for: default scoring's, plus fumbles (shown nowhere, cheap). */
export const SEASON_TOTAL_KEYS: readonly string[] = [...Object.keys(DEFAULT_SCORING), "fum_lost"];
/** Positions with fewer graded players than this get no correlation of their own. */
export const MIN_POSITION_N = 4;
/** Points closer than this don't settle a pair (two players who both barely played). */
export const PAIR_MIN_GAP = 1;
/** A board-vs-draft gap (spots at his position within the class) worth listing as a call. */
export const CALL_MIN_GAP = 3;

// ── Seasons ──────────────────────────────────────────────────

/** One row of nfl_season_totals (migration 121). */
export interface SeasonTotalsRow {
  sleeper_id: string;
  position: string;
  games: number;
  last_week: number;
  stats: Record<string, number> | null;
}

export interface PlayerSeason {
  season: number;
  games: number;
  points: number;
  ppg: number;
  /** Rank at his position by points a game among qualifiers; null = too few games. */
  finish: number | null;
  /** The season wasn't over when read. */
  partial: boolean;
}

export interface SeasonPool {
  season: number;
  /** The latest week saved (0 = none yet). */
  lastWeek: number;
  /** Games needed for a finish so far. */
  minGames: number;
  players: Map<string, PlayerSeason>;
}

/** Games to qualify for a finish once `lastWeek` weeks are in: 8 over a full season, a share of 8 before then. */
export const finishMinGames = (lastWeek: number): number =>
  lastWeek >= SEASON_WEEKS ? FINISH_MIN_GAMES : Math.max(1, Math.ceil((FINISH_MIN_GAMES * Math.max(0, lastWeek)) / SEASON_WEEKS));

/** A season's players scored (default scoring) and ranked at each position by points a game. */
export function seasonPool(season: number, rows: readonly SeasonTotalsRow[], scoring: Record<string, number> = DEFAULT_SCORING): SeasonPool {
  const lastWeek = rows.reduce((m, r) => Math.max(m, r.last_week ?? 0), 0);
  const minGames = finishMinGames(lastWeek);
  const partial = lastWeek < SEASON_WEEKS;
  const players = new Map<string, PlayerSeason>();
  const byPos = new Map<CardPos, { id: string; ppg: number }[]>();
  for (const r of rows) {
    if (!isCardPos(r.position) || !(r.games > 0)) continue;
    const points = computeLeagueFpts(r.stats ?? {}, scoring, r.position);
    const ppg = points / r.games;
    players.set(r.sleeper_id, { season, games: r.games, points, ppg, finish: null, partial });
    if (r.games >= minGames) {
      const list = byPos.get(r.position) ?? [];
      list.push({ id: r.sleeper_id, ppg });
      byPos.set(r.position, list);
    }
  }
  for (const list of byPos.values()) {
    list.sort((a, b) => b.ppg - a.ppg || a.id.localeCompare(b.id));
    list.forEach((x, i) => { players.get(x.id)!.finish = i + 1; });
  }
  return { season, lastWeek, minGames, players };
}

// ── The window ───────────────────────────────────────────────

export interface WindowStatus {
  classYear: number;
  seasons: number[];
  /** Window years with at least one week in (1-based), and the latest of them. */
  started: number;
  /** Year 3 is over: the grade is final. */
  final: boolean;
  /** Through which week of the latest started season. */
  lastWeek: number;
  label: string;
}

export function windowStatus(classYear: number, pools: ReadonlyMap<number, SeasonPool>): WindowStatus {
  const seasons = Array.from({ length: REPORT_YEARS }, (_, k) => classYear + k);
  let started = 0, lastWeek = 0;
  seasons.forEach((s, k) => {
    const p = pools.get(s);
    if (p && p.lastWeek > 0) { started = k + 1; lastWeek = p.lastWeek; }
  });
  const final = started === REPORT_YEARS && lastWeek >= SEASON_WEEKS;
  const label = final ? `Final: all ${REPORT_YEARS} seasons in`
    : started === 0 ? "Before his first NFL season: nothing to grade yet"
    : `Year ${started} of ${REPORT_YEARS}, ${lastWeek >= SEASON_WEEKS ? "season over" : `through week ${lastWeek}`}: provisional`;
  return { classYear, seasons, started, final, lastWeek, label };
}

/** How much of a window season is in: 0 before it starts, the weeks in ÷ 18 during it, 1 after. */
export function seasonFraction(pool: SeasonPool | undefined): number {
  if (!pool || pool.lastWeek <= 0) return 0;
  return Math.min(1, pool.lastWeek / SEASON_WEEKS);
}

// ── Players ──────────────────────────────────────────────────

/** The board's numbers on him: higher Dynasty / Dynasty+ / AE / Pre is better; lower OVR / consensus is better. */
export interface BoardView {
  ovr: number | null;
  posRank: number | null;
  pre: number | null;
  consensus: number | null;
  dynasty: number | null;
  plus: number | null;
  ae: number | null;
}

export type RecordSource = "draft" | "today";

export interface CardPlayer {
  id: string;
  name: string;
  pos: CardPos;
  team: string | null;
  round: number | null;
  /** Overall pick; null = undrafted. */
  pick: number | null;
  /** The pick is the middle of his round (only the round was saved). */
  pickEstimated: boolean;
  sleeperId: string | null;
  board: BoardView;
  source: RecordSource;
  /** One entry per window season: null = not started yet, or no games in it. */
  seasons: (PlayerSeason | null)[];
  points: number;
  games: number;
  /** What his pick says he'd have scored over the same stretch (the rookie model, pick and age). */
  expected: number;
  /** points − expected. */
  overPick: number;
  /** The rookie model's chance of a hit within three years, from his pick and age. */
  hitChance: number;
  hitCut: number;
  /** A top-hitCut finish in a window season so far. */
  hit: boolean;
  bestFinish: number | null;
  /** His place at his position within the graded class: on the board (Dynasty, else OVR) and in the draft. */
  boardRank: number | null;
  draftRank: number;
}

/** The middle pick of a round (a 7-round, 32-team draft with comp picks runs ~257; close enough for the curve). */
export const roundMidPick = (round: number): number => (round - 1) * 32 + 16;

/** His pick for the bar: the saved pick, else the middle of his round; null = undrafted. Undefined = no draft result saved. */
export function capitalPick(p: Pick<Prospect, "draft_round" | "draft_pick">): { pick: number | null; estimated: boolean } | undefined {
  if (p.draft_pick != null && p.draft_pick > 0) return { pick: p.draft_pick, estimated: false };
  if (p.draft_round === UNDRAFTED_ROUND) return { pick: null, estimated: false };
  if (p.draft_round != null && p.draft_round >= 1 && p.draft_round <= 7) return { pick: roundMidPick(p.draft_round), estimated: true };
  return undefined;
}

/** The board's numbers: the frozen draft-eve record when there is one, else today's. */
export function boardView(p: Prospect): { board: BoardView; source: RecordSource } {
  const r = p.draft_record;
  if (r) {
    return {
      source: "draft",
      board: {
        ovr: r.ovr ?? null, posRank: r.pos_rank ?? null, pre: r.pre ?? null, consensus: r.consensus ?? null,
        dynasty: r.dynasty ?? null, plus: r.plus ?? null, ae: r.ae ?? null,
      },
    };
  }
  const lockScore = p.ae_score_lock?.score;
  return {
    source: "today",
    board: {
      ovr: p.overall_rank ?? null, posRank: p.personal_rank ?? null, pre: p.pre_draft_grade ?? null,
      consensus: p.consensus_class === p.draft_class_year ? p.consensus_rank ?? null : null,
      dynasty: p.board_scores?.dynasty ?? null, plus: p.board_scores?.plus ?? null,
      ae: p.board_scores?.ae ?? (typeof lockScore === "number" ? lockScore : null),
    },
  };
}

const hasBoard = (b: BoardView) => b.dynasty != null || b.ae != null || b.ovr != null || b.pre != null;

/** One player's NFL seasons so far against his pick's line: the part of a CardPlayer that needs no board. */
export type PickOutcome = Pick<CardPlayer,
  "pick" | "pickEstimated" | "sleeperId" | "seasons" | "points" | "games" | "expected" | "overPick" | "hitChance" | "hitCut" | "hit" | "bestFinish">;

/**
 * A drafted (or undrafted) player's window seasons, points and finishes, and what his pick says over the same
 * stretch. Null when no draft result is saved for him or he isn't a QB / RB / WR / TE. The report card's rows and
 * the comp card's NFL lines (compNfl.ts) both read this, so the two always agree.
 */
export function pickOutcome(
  p: Pick<Prospect, "position" | "draft_class_year" | "draft_round" | "draft_pick" | "birthday" | "sleeper_id">,
  pools: ReadonlyMap<number, SeasonPool>, model: RookieModel,
): PickOutcome | null {
  if (!isCardPos(p.position) || p.draft_class_year == null) return null;
  const cap = capitalPick(p);
  if (cap === undefined) return null;
  const classYear = p.draft_class_year;
  const seasons = Array.from({ length: REPORT_YEARS }, (_, k) => classYear + k);
  const line = projectRookie(model, { pos: p.position, pick: cap.pick, age: ageOnSept1(p.birthday ?? null, classYear), ahead: 0, room: null });
  const perSeason = seasons.map((_s, k) => {
    const ppg = k === 0 ? line.ppg : line.ppg * (line.later[k - 1]?.mult ?? 1);
    const games = k === 0 ? line.games : line.later[k - 1]?.games ?? line.games;
    return ppg * games;
  });
  const sleeperId = p.sleeper_id ?? null;
  const rows = seasons.map((s) => (sleeperId ? pools.get(s)?.players.get(sleeperId) ?? null : null));
  const points = rows.reduce((t, r) => t + (r?.points ?? 0), 0);
  const games = rows.reduce((t, r) => t + (r?.games ?? 0), 0);
  const expected = seasons.reduce((t, s, k) => t + seasonFraction(pools.get(s)) * perSeason[k], 0);
  const finishes = rows.map((r) => r?.finish).filter((f): f is number => f != null);
  const bestFinish = finishes.length ? Math.min(...finishes) : null;
  return {
    pick: cap.pick, pickEstimated: cap.estimated, sleeperId, seasons: rows, points, games, expected, overPick: points - expected,
    hitChance: line.hit, hitCut: line.hitCut, hit: bestFinish != null && bestFinish <= line.hitCut, bestFinish,
  };
}

/** The classes a report card can be made for: drafted (the last round is over) and holding graded players. */
export function reportCardClasses(prospects: readonly Prospect[], now: Date): number[] {
  const years = new Set<number>();
  for (const p of prospects) {
    if (p.draft_class_year == null || !isCardPos(p.position)) continue;
    if (now.getTime() < nflDraftEnd(p.draft_class_year).getTime()) continue;
    if (capitalPick(p) === undefined) continue;
    years.add(p.draft_class_year);
  }
  return [...years].sort((a, b) => b - a);
}

/** Every graded player of a class: QB / RB / WR / TE, a draft result saved, and something on the board (drafted
 *  ones only with `draftedOnly`; places within the class count only the players kept). */
export function cardPlayers(
  prospects: readonly Prospect[], classYear: number, pools: ReadonlyMap<number, SeasonPool>, model: RookieModel,
  draftedOnly = false,
): CardPlayer[] {
  const out: CardPlayer[] = [];
  for (const p of prospects) {
    if (p.draft_class_year !== classYear || !isCardPos(p.position)) continue;
    const outcome = pickOutcome(p, pools, model);
    if (!outcome || (draftedOnly && outcome.pick == null)) continue;
    const { board, source } = boardView(p);
    if (!hasBoard(board)) continue;
    out.push({
      id: p.id, name: p.name, pos: p.position, team: p.draft_team ?? null, round: p.draft_round ?? null, board, source,
      ...outcome, boardRank: null, draftRank: 0,
    });
  }
  // Places within the class at his position: the board by Dynasty (else OVR), the draft by pick (undrafted last, tied).
  for (const pos of REPORT_CARD_POSITIONS) {
    const group = out.filter((c) => c.pos === pos);
    const boardOrder = group
      .map((c) => ({ c, v: boardValue(c.board) }))
      .filter((x): x is { c: CardPlayer; v: number } => x.v != null)
      .sort((a, b) => b.v - a.v);
    boardOrder.forEach((x, i) => { x.c.boardRank = i + 1; });
    for (const c of group) c.draftRank = 1 + group.filter((o) => (o.pick ?? UDFA_PICK) < (c.pick ?? UDFA_PICK)).length;
  }
  return out.sort((a, b) => (a.board.ovr ?? 9999) - (b.board.ovr ?? 9999) || a.name.localeCompare(b.name));
}

/** The board's single number for ordering a position: Dynasty, else −OVR. */
function boardValue(b: BoardView): number | null {
  if (b.dynasty != null) return b.dynasty;
  if (b.ovr != null) return -b.ovr;
  return null;
}

// ── The grade ────────────────────────────────────────────────

export type RaterKey = "dynasty" | "ae" | "ovr" | "plus" | "consensus" | "draft";

export interface Rater {
  key: RaterKey;
  label: string;
  detail: string;
  /** Higher = the rater likes him more; null = no opinion. */
  value: (c: CardPlayer) => number | null;
}

const neg = (v: number | null) => (v == null ? null : -v);

export const RATERS: readonly Rater[] = [
  { key: "dynasty", label: "Your Dynasty Score", detail: "The AE Score with age and size (the Pre grade mirrors it)", value: (c) => c.board.dynasty },
  { key: "ae", label: "Your AE Score", detail: "Tape only", value: (c) => c.board.ae },
  { key: "ovr", label: "Your board (OVR)", detail: "Your overall rank, moves by hand included", value: (c) => neg(c.board.ovr) },
  { key: "plus", label: "Your Dynasty+", detail: "Dynasty with draft capital (projected from the consensus board before the draft)", value: (c) => c.board.plus },
  { key: "consensus", label: "Consensus board", detail: "The consensus big board's rank (the market before the draft)", value: (c) => neg(c.board.consensus) },
  { key: "draft", label: "NFL draft order", detail: "His pick (undrafted last): the bar", value: (c) => -(c.pick ?? UDFA_PICK) },
];

export interface RaterGrade {
  rater: Rater;
  n: number;
  /** Spearman with points so far, per position (null = too few) and the n-weighted average of those. */
  byPos: Partial<Record<CardPos, { n: number; r: number | null; rPick: number | null }>>;
  r: number | null;
  /** The same with points over his pick: does it see who beats his draft slot? (Capital buys playing time, so raw
   *  points favour the draft order; this asks what the rater knows beyond the pick. ~0 for the draft order itself.) */
  rPick: number | null;
  /** Pairs at a position this rater and the draft order differently, settled by points; how many the rater won. */
  pairs: number;
  won: number;
}

/** Rank correlation with points so far, position by position. */
function correlation(players: readonly CardPlayer[], rater: Rater): Pick<RaterGrade, "n" | "byPos" | "r" | "rPick"> {
  const byPos: RaterGrade["byPos"] = {};
  let n = 0, wsum = 0, wr = 0, wsumPick = 0, wrPick = 0;
  for (const pos of REPORT_CARD_POSITIONS) {
    const rows = players.filter((c) => c.pos === pos).map((c) => ({ v: rater.value(c), pts: c.points, over: c.overPick }))
      .filter((x): x is { v: number; pts: number; over: number } => x.v != null);
    if (rows.length === 0) continue;
    n += rows.length;
    const enough = rows.length >= MIN_POSITION_N;
    const r = enough ? spearman(rows.map((x) => x.v), rows.map((x) => x.pts)) : null;
    const rPick = enough ? spearman(rows.map((x) => x.v), rows.map((x) => x.over)) : null;
    byPos[pos] = { n: rows.length, r, rPick };
    if (r != null) { wsum += rows.length; wr += rows.length * r; }
    if (rPick != null) { wsumPick += rows.length; wrPick += rows.length * rPick; }
  }
  return { n, byPos, r: wsum > 0 ? wr / wsum : null, rPick: wsumPick > 0 ? wrPick / wsumPick : null };
}

/** Pairs at a position where the rater and the draft disagree on order; the rater wins when its pick of the two scored more. */
export function pairsVsDraft(players: readonly CardPlayer[], rater: Rater): { pairs: number; won: number } {
  const draft = RATERS.find((r) => r.key === "draft")!;
  let pairs = 0, won = 0;
  for (const pos of REPORT_CARD_POSITIONS) {
    const group = players.filter((c) => c.pos === pos);
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i], b = group[j];
        const ra = rater.value(a), rb = rater.value(b);
        if (ra == null || rb == null || ra === rb) continue;
        const da = draft.value(a)!, db = draft.value(b)!;
        if (da === db || Math.sign(ra - rb) === Math.sign(da - db)) continue;
        if (Math.abs(a.points - b.points) < PAIR_MIN_GAP) continue;
        pairs++;
        if (Math.sign(ra - rb) === Math.sign(a.points - b.points)) won++;
      }
    }
  }
  return { pairs, won };
}

export function gradeRaters(players: readonly CardPlayer[]): RaterGrade[] {
  return RATERS.map((rater) => ({
    rater, ...correlation(players, rater),
    ...(rater.key === "draft" ? { pairs: 0, won: 0 } : pairsVsDraft(players, rater)),
  })).filter((g) => g.n > 0);
}

export interface TierRow {
  label: string;
  text: string;
  n: number;
  hits: number;
  /** Σ the pick's hit chance: what the draft slots alone expect over three years. */
  expectedHits: number;
  points: number;
  expected: number;
}

/** By the Pre grade's tier (the board's grade going into the draft): hits so far against what their picks expect. */
export function tierRows(players: readonly CardPlayer[]): TierRow[] {
  const rows: TierRow[] = [];
  for (const t of GRADE_TIERS) {
    const group = players.filter((c) => gradeTier(c.board.pre) === t);
    if (group.length === 0) continue;
    rows.push({
      label: t.label, text: t.text, n: group.length,
      hits: group.filter((c) => c.hit).length,
      expectedHits: group.reduce((s, c) => s + c.hitChance, 0),
      points: group.reduce((s, c) => s + c.points, 0) / group.length,
      expected: group.reduce((s, c) => s + c.expected, 0) / group.length,
    });
  }
  const ungraded = players.filter((c) => c.board.pre == null);
  if (ungraded.length) {
    rows.push({
      label: "No Pre grade", text: "text-slate-400", n: ungraded.length, hits: ungraded.filter((c) => c.hit).length,
      expectedHits: ungraded.reduce((s, c) => s + c.hitChance, 0),
      points: ungraded.reduce((s, c) => s + c.points, 0) / ungraded.length,
      expected: ungraded.reduce((s, c) => s + c.expected, 0) / ungraded.length,
    });
  }
  return rows;
}

export interface BoardCall {
  player: CardPlayer;
  /** draftRank − boardRank: + = the board had him higher than the draft did. */
  gap: number;
  /** The call has gone the board's way so far: higher and over his pick, or lower and under it. */
  right: boolean;
}

/** The board's biggest disagreements with the draft at each position, each way, by places within the class. */
export function biggestCalls(players: readonly CardPlayer[], limit = 6): { higher: BoardCall[]; lower: BoardCall[] } {
  const calls: BoardCall[] = players
    .filter((c) => c.boardRank != null)
    .map((c) => {
      const gap = c.draftRank - c.boardRank!;
      return { player: c, gap, right: gap > 0 ? c.overPick > 0 : c.overPick < 0 };
    })
    .filter((x) => Math.abs(x.gap) >= CALL_MIN_GAP);
  const higher = calls.filter((x) => x.gap > 0).sort((a, b) => b.gap - a.gap || a.player.name.localeCompare(b.player.name)).slice(0, limit);
  const lower = calls.filter((x) => x.gap < 0).sort((a, b) => a.gap - b.gap || a.player.name.localeCompare(b.player.name)).slice(0, limit);
  return { higher, lower };
}

export interface ReportCard {
  classYear: number;
  status: WindowStatus;
  players: CardPlayer[];
  /** How many of them were read from the frozen draft-eve record (the rest: today's scores). */
  fromRecord: number;
  /** Players with no Sleeper link (scored 0: not trackable). */
  unlinked: number;
  raters: RaterGrade[];
  tiers: TierRow[];
  calls: { higher: BoardCall[]; lower: BoardCall[] };
}

export interface ReportCardOptions {
  /** Grade only the players the NFL drafted (undrafted ones never got the playing time capital buys). */
  draftedOnly?: boolean;
}

export function buildReportCard(
  prospects: readonly Prospect[], classYear: number, pools: ReadonlyMap<number, SeasonPool>, model: RookieModel,
  opts: ReportCardOptions = {},
): ReportCard {
  const players = cardPlayers(prospects, classYear, pools, model, opts.draftedOnly ?? false);
  return {
    classYear, status: windowStatus(classYear, pools), players,
    fromRecord: players.filter((c) => c.source === "draft").length,
    unlinked: players.filter((c) => !c.sleeperId).length,
    raters: gradeRaters(players), tiers: tierRows(players), calls: biggestCalls(players),
  };
}
