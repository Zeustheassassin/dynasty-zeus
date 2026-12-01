// ============================================================
// Model jumps (stage 17 of the 2026-11-29 prediction-model plan): players
// whose weekly line from the model moved a lot in a few weeks, the role
// change the public projections take 2-3 weeks to catch (the user's A11).
// Pure and client-safe. Read by Waiver Watch (the Breakout badge, free
// agents the model sees breaking out), the To-Do pickup item and the Alert
// Hub (jumps on the user's players and watchlist).
// ============================================================
//   now    his line for the week whose games are next (the newest live
//          save that has him; default scoring, given he plays: a role
//          read, not an injury read: injuries have their own alerts)
//   then   the average of his lines JUMP_BASE_FROM–JUMP_BASE_TO weeks
//          before it (the retro model's line for each week he played: the
//          same model with what was known before that week's games), at
//          least JUMP_MIN_BASE_WEEKS of them
//   up     now ≥ then + JUMP_MIN_POINTS, now ≥ then × JUMP_UP_RATIO and
//          now ≥ JUMP_FLOOR (a jump to a line nobody starts isn't one)
//   down   then ≥ JUMP_FLOOR, now ≤ then − JUMP_MIN_POINTS and now ≤ then
//          × JUMP_DOWN_RATIO
// On week 13 of 2026 (vs weeks 9-11) this found 23 players: 18 up (Mac
// Jones 2.5 → 17.4 as SF's starter, Blake Corum 8.8 → 18.3, Colby
// Parkinson 8.1 → 17.3, …) and 5 down (Woody Marks 14.0 → 8.1, …).
// ============================================================

import type { ModelPosition } from "./playerLayer";

export const JUMP_BASE_FROM = 4;
export const JUMP_BASE_TO = 2;
export const JUMP_MIN_BASE_WEEKS = 2;
export const JUMP_MIN_POINTS = 3;
export const JUMP_UP_RATIO = 1.3;
export const JUMP_DOWN_RATIO = 0.75;
export const JUMP_FLOOR = 8;

export interface JumpRun {
  id: string;
  week: number;
  kind: string;
  taken_at: string;
}

export interface JumpRowInput {
  run_id: string;
  sleeper_id: string | null;
  name: string | null;
  position: string;
  team: string | null;
  /** The line in default scoring, given he plays. */
  fpts: number | null;
}

export interface ModelJump {
  sleeperId: string;
  name: string | null;
  pos: ModelPosition;
  team: string | null;
  direction: "up" | "down";
  /** His average line over the base weeks, and now (default scoring). */
  from: number;
  to: number;
  delta: number;
  /** The week whose line is `to`, and the base weeks behind `from`. */
  week: number;
  baseWeeks: number[];
}

const isPos = (p: string): p is ModelPosition => p === "QB" || p === "RB" || p === "WR" || p === "TE";

/**
 * Which saves the jumps need: the week whose games are next (the newest live save's week), its first save of the week
 * (every game) and its newest, and for each base week its retro save (else its last live save). Null with no live
 * save, or no base week saved.
 */
export function jumpRunsToRead(runs: readonly JumpRun[]): { week: number; live: JumpRun[]; base: JumpRun[] } | null {
  const ms = (r: JumpRun) => Date.parse(r.taken_at) || 0;
  const live = runs.filter((r) => r.kind !== "retro").sort((a, b) => ms(a) - ms(b));
  if (live.length === 0) return null;
  const week = live[live.length - 1].week;
  const thisWeek = live.filter((r) => r.week === week);
  const liveRuns = [...new Map([thisWeek[0], thisWeek[thisWeek.length - 1]].map((r) => [r.id, r])).values()];
  const base: JumpRun[] = [];
  for (let w = week - JUMP_BASE_FROM; w <= week - JUMP_BASE_TO; w++) {
    if (w < 1) continue;
    const retro = runs.filter((r) => r.week === w && r.kind === "retro").sort((a, b) => ms(b) - ms(a))[0];
    const lastLive = live.filter((r) => r.week === w).pop();
    const pick = retro ?? lastLive;
    if (pick) base.push(pick);
  }
  if (base.length === 0) return null;
  return { week, live: liveRuns, base };
}

/** The jumps, biggest change first. `live` = the week's saves oldest first (a player's newest line wins). */
export function computeModelJumps(
  plan: { week: number; live: readonly JumpRun[]; base: readonly JumpRun[] }, rows: readonly JumpRowInput[]
): ModelJump[] {
  const liveOrder = new Map(plan.live.map((r, i) => [r.id, i]));
  const baseWeek = new Map(plan.base.map((r) => [r.id, r.week]));
  const now = new Map<string, { row: JumpRowInput; order: number }>();
  const then = new Map<string, Map<number, number>>();
  for (const r of rows) {
    if (!r.sleeper_id || !isPos(r.position) || r.fpts == null || !Number.isFinite(r.fpts)) continue;
    const order = liveOrder.get(r.run_id);
    if (order != null) {
      // A 0 line is a player the save has out (a "plays" call on one the model ruled out), not a role.
      if (!(r.fpts > 0)) continue;
      const prev = now.get(r.sleeper_id);
      if (!prev || order > prev.order) now.set(r.sleeper_id, { row: r, order });
      continue;
    }
    const w = baseWeek.get(r.run_id);
    if (w == null) continue;
    (then.get(r.sleeper_id) ?? then.set(r.sleeper_id, new Map()).get(r.sleeper_id)!).set(w, r.fpts);
  }
  const out: ModelJump[] = [];
  for (const [id, { row }] of now) {
    const weeks = then.get(id);
    if (!weeks || weeks.size < JUMP_MIN_BASE_WEEKS) continue;
    const from = [...weeks.values()].reduce((s, v) => s + v, 0) / weeks.size;
    const to = row.fpts!;
    const up = to - from >= JUMP_MIN_POINTS && to >= from * JUMP_UP_RATIO && to >= JUMP_FLOOR;
    const down = from >= JUMP_FLOOR && from - to >= JUMP_MIN_POINTS && to <= from * JUMP_DOWN_RATIO;
    if (!up && !down) continue;
    out.push({
      sleeperId: id, name: row.name, pos: row.position as ModelPosition, team: row.team, direction: up ? "up" : "down",
      from: Math.round(from * 10) / 10, to: Math.round(to * 10) / 10, delta: Math.round((to - from) * 10) / 10,
      week: plan.week, baseWeeks: [...weeks.keys()].sort((a, b) => a - b),
    });
  }
  return out.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.sleeperId.localeCompare(b.sleeperId));
}

/** "weeks 9–11" / "week 10" for the base weeks. */
export function baseWeeksLabel(weeks: readonly number[]): string {
  if (weeks.length === 0) return "";
  const lo = Math.min(...weeks), hi = Math.max(...weeks);
  return lo === hi ? `week ${lo}` : `weeks ${lo}–${hi}`;
}
