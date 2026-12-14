// ============================================================
// The user's depth chart calls graded, and the weight the model gives his
// chart earned by that record (offseason depth chart plan D6, 2026-12-13).
// His words, 12/13: "so that the model can learn what a user thinks will come
// to pass". Pure, client-safe: the Depth Charts tab's record panel
// (hooks/useChartRecord.ts) and the projection cron (lib/server/
// depthChartRecord.ts) both grade with it.
//
// What is graded, for a season's chart (user_depth_charts, migration 142: a
// row per day he saved), against what happened:
//   places      every player in a room he ordered: his place (top / backup /
//               deep, as the model reads it: nextSeason.ts placeAt, the same
//               cuts as playerLayer.ts chartTiers) against his place on his
//               team's Week-1 chart. Graded only for players on that team's
//               Week-1 chart at the position, and not that season's rookies
//               (the model's trust is for veterans' lines, and D1 measured it
//               on them). Starters: his top places who were top at Week 1,
//               out of those on any Week-1 chart.
//   draft adds  on a chart saved before the draft: did the team take the
//               position in that round (Day 3 = rounds 4-7)? An adjacent
//               round is "near". An add tied to a pick (D8c) is first graded
//               on that very pick (D8d, "at the pick": the team took the
//               position with it), then by its round like any add. Round 1-2
//               picks at a position in a room he ordered with no add for
//               them are "not on your chart". A pick he called "not a skill
//               player" is right when it went on anyone else, whoever made it
//               (a pick whose original team isn't stored isn't graded).
//   moves       where he said a player goes: did he leave, and to the team
//               named? At Week 1 his team on the Week-1 charts; before it,
//               Sleeper's team now ("so far").
// By how far ahead: each season is graded on the last chart he saved in each
// part of the year (during the season before, before the draft, after the
// draft), so a February call is judged as a February call.
//
// The weight (chartTrustFrom): lib/projections/models/chartTrust.json is the
// D1/D3 measure (scripts/model/depth-chart-measure.ts --ship) of what a chart
// wrong about a given share of places is worth at each weight, season total
// miss on the held-out top 200. His share wrong at QB / RB, shrunk toward the
// rate D3's weights stand on (PRIOR_PLACES places' worth), is read on that
// table, and the weight with the best lower bound (gain − twice its standard
// error) is the one used; none past chance = 0. With no season graded at
// Week 1 the model file's weights stand (QB 0.5, RB 0). Never fitted to make
// the model agree with him: his record only says how often he is right.
// ============================================================

import { nflDraftStart } from "./helpers/draftClass";
import { parseDraft, parsePickKey, type DepthChartDoc, type DraftRound, type PickRef } from "./depthChartBuilder";
import type { PickUse } from "./depthChartPicks";
import { nflTeamId } from "./nflDraft";
import type { RoomPos } from "./nflRooms";
import { chartTiers, TIER_CUTS, type ModelPosition } from "./projections/playerLayer";
import type { DepthChartRow } from "./nflverse/ingest";
import chartTrustJson from "./projections/models/chartTrust.json";

export type Tier = 1 | 2 | 3;
const POSITIONS: readonly RoomPos[] = ["QB", "RB", "WR", "TE"];

/** The place for an index in a room, as the model reads it (nextSeason.ts placeAt; not imported: that module is the
 *  model's, too big for a client page). */
export function tierAt(pos: RoomPos, index: number): Tier {
  const [top, backup] = TIER_CUTS[pos];
  return index < top ? 1 : index < backup ? 2 : 3;
}

// ── The parts of the year ─────────────────────────────────────────────────

export type ChartPhase = "season" | "spring" | "summer";
export const CHART_PHASES: readonly ChartPhase[] = ["season", "spring", "summer"];
export const PHASE_LABEL: Record<ChartPhase, string> = {
  season: "During the season before",
  spring: "Before the draft",
  summer: "After the draft",
};

/** The part of the year a chart for `season` was saved in: before February 1, then until the draft starts, then after. */
export function chartPhase(day: string, season: number, now?: number): ChartPhase {
  const t = now ?? Date.parse(`${day}T12:00:00Z`);
  if (t < Date.UTC(season, 1, 1)) return "season";
  if (t < nflDraftStart(season).getTime()) return "spring";
  return "summer";
}

// ── What happened ─────────────────────────────────────────────────────────

export interface Week1Truth {
  /** NFL_TEAMS id → position → Sleeper id → his tier on the team's Week-1 chart. */
  rooms: Map<number, Map<RoomPos, Map<string, Tier>>>;
  /** Sleeper id → the team whose Week-1 chart lists him. */
  teamOf: Map<string, number>;
  /** The newest snapshot (YYYY-MM-DD): how far ahead a call was made is counted to it. */
  day: string | null;
}

/** The season's Week-1 charts (nfl_depth_charts week 1), in Sleeper ids. A player with no Sleeper id is left out. */
export function week1Truth(rows: readonly Pick<DepthChartRow, "week" | "team" | "taken_at" | "chart">[], sleeperOf: (gsis: string) => string | null | undefined): Week1Truth {
  const rooms: Week1Truth["rooms"] = new Map();
  const teamOf = new Map<string, number>();
  let day: string | null = null;
  for (const r of rows) {
    if (r.week !== 1) continue;
    const team = nflTeamId(r.team);
    if (team == null) continue;
    if (r.taken_at && (!day || r.taken_at.slice(0, 10) > day)) day = r.taken_at.slice(0, 10);
    const byPos = rooms.get(team) ?? rooms.set(team, new Map()).get(team)!;
    for (const [gsis, at] of chartTiers(r.chart)) {
      if (at.tier === 0) continue;
      const sid = sleeperOf(gsis);
      if (!sid) continue;
      const room = byPos.get(at.pos) ?? byPos.set(at.pos, new Map()).get(at.pos)!;
      room.set(sid, at.tier as Tier);
      teamOf.set(sid, team);
    }
  }
  return { rooms, teamOf, day };
}

/** One of the class's picks at a fantasy position. */
export interface GradePick {
  teamId: number; pos: RoomPos; round: number; overall: number; name: string;
  /** The team the pick started with (D8d; null or absent = not told). */
  original?: number | null;
}

export interface ChartOutcome {
  season: number;
  /** The Week-1 charts; null = Week 1 isn't in yet (places aren't graded, moves are "so far"). */
  week1: Week1Truth | null;
  /** The class's picks; null = its draft isn't in (draft adds aren't graded). */
  picks: readonly GradePick[] | null;
  /** Every pick of the class (any position) by pick key, where its original team is stored (D8d): "not a skill player"
   *  calls. Absent or empty: those aren't graded. */
  pickUse?: ReadonlyMap<string, PickUse>;
  /** Sleeper's team for a player now (null = a free agent, undefined = not known): moves before Week 1. */
  teamNow: (sleeperId: string) => number | null | undefined;
  /** That season's rookies (left out of places). */
  isRookie: (sleeperId: string) => boolean;
}

// ── One chart graded ──────────────────────────────────────────────────────

export interface PlaceCall { id: string; teamId: number; pos: RoomPos; label: string; mine: Tier; real: Tier | null; realTeam: number | null }
/** pick: taken with the very pick the add is tied to; hit: in its round; near: a round off. */
export type DraftResult = "pick" | "hit" | "near" | "miss";
export interface DraftCall {
  teamId: number; pos: RoomPos; round: DraftRound; result: DraftResult; took: GradePick | null;
  /** The pick the add is tied to (D8c), if it is. */
  pick?: PickRef;
}
/** A pick he called "not a skill player" (D8c), and what it went on. */
export interface NotSkillCall { pick: PickRef; use: PickUse; right: boolean }
export type MoveResult = "as said" | "left" | "elsewhere" | "stayed" | "not signed" | "unknown";
export interface MoveCall { id: string; from: number | null; to: number | null; at: number | null | undefined; result: MoveResult }

export interface ChartGrade {
  day: string;
  phase: ChartPhase;
  /** Days from the save to the Week-1 charts (null before Week 1). */
  leadDays: number | null;
  /** Null = Week 1 isn't in. */
  places: PlaceCall[] | null;
  /** Null = saved after the draft started, or the draft isn't in. */
  drafts: DraftCall[] | null;
  /** Round 1-2 picks at a position in a room he ordered that no draft add of his matched. */
  surprises: GradePick[] | null;
  /** His "not a skill player" picks whose use is known; null when drafts aren't graded. */
  notSkill: NotSkillCall[] | null;
  moves: MoveCall[];
  /** Moves graded against Week 1 (false = Sleeper's team now: so far). */
  movesFinal: boolean;
}

const bucket = (round: number): DraftRound => (Math.min(4, Math.max(1, round)) as DraftRound);

export function gradeChart(doc: DepthChartDoc, day: string, out: ChartOutcome): ChartGrade {
  const phase = chartPhase(day, out.season);
  const w1 = out.week1;
  const leadDays = w1?.day ? Math.round((Date.parse(`${w1.day}T12:00:00Z`) - Date.parse(`${day}T12:00:00Z`)) / 86_400_000) : null;

  // Places, in the rooms he ordered: his order, minus players this chart sends elsewhere (the builder shows them
  // under "leaving"); a draft add takes a place, as the model reads it (depthChartRead.ts).
  let places: PlaceCall[] | null = null;
  if (w1) {
    places = [];
    for (const [teamKey, rooms] of Object.entries(doc.rooms)) {
      const teamId = Number(teamKey);
      for (const pos of POSITIONS) {
        const entries = rooms[pos];
        if (!entries) continue;
        let i = 0;
        for (const e of entries) {
          if (parseDraft(e)) { i++; continue; }
          const m = doc.moves[e];
          if (m && m.from === teamId && m.to !== teamId) continue;
          const mine = tierAt(pos, i);
          i++;
          if (out.isRookie(e)) continue;
          places.push({ id: e, teamId, pos, label: `${pos}${i}`, mine, real: w1.rooms.get(teamId)?.get(pos)?.get(e) ?? null, realTeam: w1.teamOf.get(e) ?? null });
        }
      }
    }
  }

  // Draft adds, on a chart saved before the draft.
  let drafts: DraftCall[] | null = null, surprises: GradePick[] | null = null, notSkill: NotSkillCall[] | null = null;
  if (out.picks && Date.parse(`${day}T12:00:00Z`) < nflDraftStart(out.season).getTime()) {
    drafts = []; surprises = []; notSkill = [];
    const used = new Set<GradePick>();
    const picksAt = (teamId: number, pos: RoomPos) => out.picks!.filter((p) => p.teamId === teamId && p.pos === pos).sort((a, b) => a.overall - b.overall);
    for (const [teamKey, rooms] of Object.entries(doc.rooms)) {
      const teamId = Number(teamKey);
      for (const pos of POSITIONS) {
        const entries = rooms[pos];
        if (!entries) continue;
        const adds = entries.flatMap((e) => { const d = parseDraft(e); return d ? [{ round: d.round, pick: d.pick }] : []; }).sort((a, b) => a.round - b.round);
        const real = picksAt(teamId, pos);
        // A tied add's own pick first, then exact rounds, then an adjacent one, so one near pick can't take an exact
        // one's match.
        const calls = adds.map(({ round, pick }) => ({ round, took: null as GradePick | null, result: "miss" as DraftResult, ...(pick ? { pick } : {}) }));
        for (const c of calls) {
          if (!c.pick) continue;
          const p = real.find((q) => !used.has(q) && q.round === c.pick!.round && q.original === c.pick!.original);
          if (p) { used.add(p); c.took = p; c.result = "pick"; }
        }
        for (const c of calls) {
          if (c.took) continue;
          const p = real.find((q) => !used.has(q) && bucket(q.round) === c.round);
          if (p) { used.add(p); c.took = p; c.result = "hit"; }
        }
        for (const c of calls) {
          if (c.took) continue;
          const p = real.find((q) => !used.has(q) && Math.abs(bucket(q.round) - c.round) === 1);
          if (p) { used.add(p); c.took = p; c.result = "near"; }
        }
        for (const c of calls) drafts.push({ teamId, pos, ...c });
        for (const p of real) if (p.round <= 2 && !used.has(p)) surprises.push(p);
      }
    }
    for (const key of doc.notSkill ?? []) {
      const pick = parsePickKey(key), use = out.pickUse?.get(key);
      if (pick && use) notSkill.push({ pick, use, right: use.pos == null });
    }
  }

  // Moves.
  const movesFinal = w1 != null;
  const moves: MoveCall[] = Object.entries(doc.moves).map(([id, m]) => {
    const at = w1 ? (w1.teamOf.get(id) ?? out.teamNow(id)) : out.teamNow(id);
    let result: MoveResult;
    if (at === undefined) result = "unknown";
    else if (m.from != null && at === m.from) result = "stayed";
    else if (m.to != null && at === m.to) result = "as said";
    else if (at === null) result = m.from == null ? "not signed" : m.to == null ? "left" : "elsewhere";
    else result = m.to == null ? "left" : "elsewhere";
    return { id, from: m.from, to: m.to, at, result };
  });

  return { day, phase, leadDays, places, drafts, surprises, notSkill, moves, movesFinal };
}

// ── A season's record ─────────────────────────────────────────────────────

export interface Tally { n: number; right: number }
const tally = (): Tally => ({ n: 0, right: 0 });

export interface PhaseRecord {
  phase: ChartPhase;
  grade: ChartGrade;
  /** Places right (top / backup / deep), per position. */
  places: Record<RoomPos, Tally> | null;
  /** His top places who were top at Week 1 (out of those on any Week-1 chart). */
  starters: Record<RoomPos, Tally> | null;
  /** hit counts the round only: an add taken at its pick is in atPick, not hit. */
  drafts: { atPick: number; hit: number; near: number; miss: number; surprises: number; notSkill: Tally } | null;
  /** Moves right: "as said", or "left" where he named no team. "unknown" isn't counted. */
  moves: Tally;
}

export function phaseRecord(grade: ChartGrade): PhaseRecord {
  let places: PhaseRecord["places"] = null, starters: PhaseRecord["starters"] = null;
  if (grade.places) {
    places = { QB: tally(), RB: tally(), WR: tally(), TE: tally() };
    starters = { QB: tally(), RB: tally(), WR: tally(), TE: tally() };
    for (const c of grade.places) {
      if (c.real != null) { places[c.pos].n++; if (c.real === c.mine) places[c.pos].right++; }
      if (c.mine === 1 && c.realTeam != null) { starters[c.pos].n++; if (c.real === 1) starters[c.pos].right++; }
    }
  }
  const drafts = grade.drafts ? {
    atPick: grade.drafts.filter((d) => d.result === "pick").length,
    hit: grade.drafts.filter((d) => d.result === "hit").length,
    near: grade.drafts.filter((d) => d.result === "near").length,
    miss: grade.drafts.filter((d) => d.result === "miss").length,
    surprises: grade.surprises?.length ?? 0,
    notSkill: { n: grade.notSkill?.length ?? 0, right: grade.notSkill?.filter((c) => c.right).length ?? 0 },
  } : null;
  const moves = tally();
  for (const m of grade.moves) {
    if (m.result === "unknown") continue;
    moves.n++;
    if (m.result === "as said" || m.result === "left") moves.right++;
  }
  return { phase: grade.phase, grade, places, starters, drafts, moves };
}

/** The chart graded for each part of the year: the last day he saved in it. `days` are the season's saved days. */
export function lastDayPerPhase(days: readonly string[], season: number): Partial<Record<ChartPhase, string>> {
  const out: Partial<Record<ChartPhase, string>> = {};
  for (const d of days) {
    const ph = chartPhase(d, season);
    if (!out[ph] || d > out[ph]!) out[ph] = d;
  }
  return out;
}

// ── The weight his record earns ───────────────────────────────────────────

export interface ChartTrustTable {
  builtAt: string;
  tested: [number, number];
  w: number[];
  /** The noise row D3's weights were picked on (1 listed player in 5 given a random place). */
  prior: number;
  pos: Partial<Record<ModelPosition, {
    n: number; listed: number; lastSeasonWrong: number;
    rows: { noise: number; wrong: number; gain: number[]; se2: number[] }[];
  }>>;
}

export const CHART_TRUST_TABLE = chartTrustJson as unknown as ChartTrustTable;

/** His graded places are worth this many of the prior rate's: a first season's ~70 QB places outweigh it 3 : 1. */
export const PRIOR_PLACES = 20;

export interface TrustRead {
  pos: ModelPosition;
  /** The weight the model gives his chart at the position. */
  trust: number;
  /** His share of places wrong, shrunk toward the prior's. */
  rate: number;
  /** His graded places (0 = none: the prior's rate). */
  n: number;
  /** His own share wrong (null with none graded). */
  own: number | null;
  /** The share wrong D3's weight stands on, and last season's last-week chart's (the bar a chart has to beat). */
  priorRate: number;
  lastSeasonRate: number;
}

/** The weight for a chart wrong about `rate` of its places: the weight with the best lower bound on the measured table,
 *  read between its rows; 0 when none is past chance. */
export function trustAtRate(table: ChartTrustTable, pos: ModelPosition, rate: number): number {
  const t = table.pos[pos];
  if (!t || t.rows.length === 0) return 0;
  const rows = [...t.rows].sort((a, b) => a.wrong - b.wrong);
  const lb = (r: (typeof rows)[number], j: number) => r.gain[j] - r.se2[j];
  let lo = rows[0], hi = rows[rows.length - 1], f = 0;
  if (rate <= lo.wrong) hi = lo;
  else if (rate >= hi.wrong) lo = hi;
  else {
    for (let k = 1; k < rows.length; k++) {
      if (rate <= rows[k].wrong) { lo = rows[k - 1]; hi = rows[k]; f = (rate - lo.wrong) / Math.max(1e-9, hi.wrong - lo.wrong); break; }
    }
  }
  let best = 0, bestLb = 0;
  table.w.forEach((w, j) => {
    const b = (1 - f) * lb(lo, j) + f * lb(hi, j);
    if (b > bestLb + 1e-9) { best = w; bestLb = b; }
  });
  return best;
}

/** His record at a position (places graded, summed over seasons) → the weight. */
export function chartTrustFrom(table: ChartTrustTable, pos: ModelPosition, record: Tally | null): TrustRead {
  const t = table.pos[pos];
  const priorRate = t?.rows.find((r) => r.noise === table.prior)?.wrong ?? 0;
  const n = record?.n ?? 0, wrong = n - (record?.right ?? 0);
  const rate = (priorRate * PRIOR_PLACES + wrong) / (PRIOR_PLACES + n);
  return { pos, trust: trustAtRate(table, pos, rate), rate, n, own: n ? wrong / n : null, priorRate, lastSeasonRate: t?.lastSeasonWrong ?? 0 };
}

/** The positions the model reads an order at (the table has a row for them). */
export const TRUST_POSITIONS = (table: ChartTrustTable = CHART_TRUST_TABLE): ModelPosition[] =>
  (Object.keys(table.pos) as ModelPosition[]);

/**
 * The weights for a chart read now, from his graded seasons: the record in the same part of the year as now (a
 * February chart is judged on his February charts), places summed over the seasons graded at Week 1. Null when no
 * season is graded at Week 1: the model file's weights stand.
 */
export function trustForNow(records: readonly { season: number; phases: readonly PhaseRecord[] }[], phase: ChartPhase, table: ChartTrustTable = CHART_TRUST_TABLE): TrustRead[] | null {
  const graded = records.filter((r) => r.phases.some((p) => p.places));
  if (graded.length === 0) return null;
  return TRUST_POSITIONS(table).map((pos) => {
    const sum = tally();
    for (const r of graded) {
      const p = r.phases.find((q) => q.phase === phase)?.places?.[pos as RoomPos];
      if (p) { sum.n += p.n; sum.right += p.right; }
    }
    return chartTrustFrom(table, pos, sum);
  });
}

/** Percent, for the screens and notes. */
export const pct = (t: Tally) => (t.n ? `${Math.round((100 * t.right) / t.n)}%` : "—");
