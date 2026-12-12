// ============================================================
// The startup room's play-back and fit, shared (startup draft plan S9,
// 2026-12-10; moved here from fit-startup-room.ts on 2026-12-12 for the
// practice draft plan P1). Offline.
// ============================================================
// Read by fit-startup-room.ts (which fits lib/helpers/models/startupRoom.json)
// and by practice-room-check.ts (which fits the same model again by fold and
// plays whole startups it was not fitted on). Nothing here reads the network
// or writes anything.
//
//   the board      mixedRanks, fairBoard, candidates: the board a past startup
//                  is played back on, and where it has each player go.
//   the play-back  playBack: every pick of a real startup with who was there,
//                  who was picking and what he took.
//   the fit        buildRows, fitChoice, effective, meanLogLik: a choice among
//                  those left, by Newton's method.
// ============================================================
import {
  PICK_CODE, ROOM_POSITIONS, RUN_WINDOW, addToRoomTeam, ageOver, emptyRoomTeam, roomFeatureNames, roomFeatures, roomPosCode, roomReach,
  type RoomPickContext, type RoomPos, type RoomTeam, type StartupRoomModel,
} from "../../lib/helpers/startupRoom";
import { solveSpd } from "../../lib/projections/linearModel";
import { SOURCES, type RoomDraft, type SourceId } from "./startupRoomData";

export type Weights = Partial<Record<SourceId, number>>;

/** The room's board of one draft under a mix of sources: player id → place among the players (1 = first). A player a
 *  source doesn't list is read on the others. */
export function mixedRanks(d: RoomDraft, w: Weights): Map<string, number> {
  const scored: { id: string; s: number }[] = [];
  for (const p of d.pool.values()) {
    if (p.kicker) continue;
    let sum = 0, tot = 0;
    for (const src of SOURCES) {
      const wt = w[src] ?? 0, r = p.rank[src];
      if (!(wt > 0) || r == null) continue;
      sum += wt * Math.log(r); tot += wt;
    }
    if (tot > 0) scored.push({ id: p.id, s: sum / tot });
  }
  scored.sort((a, b) => a.s - b.s || a.id.localeCompare(b.id));
  return new Map(scored.map((x, i) => [x.id, i + 1]));
}

/** Each drafted player's place among the players taken (kickers and unnamed picks left out). */
export function actualOrder(d: RoomDraft): Map<string, number> {
  const out = new Map<string, number>();
  let i = 0;
  for (const p of d.picks) { if (!p.id || p.id.startsWith("K")) continue; out.set(p.id, ++i); }
  return out;
}
/** The board a startup is played back on: the fairest the day allows, of the kind the app has (an ADP of rooms and a
 *  value site). */
export function fairBoard(d: RoomDraft, adpShare: number): { w: Weights; kind: "adp" | "rooms" | "value" } {
  if (d.has.adp && d.season < 2026) return { w: { adp: adpShare, ktc: 1 - adpShare }, kind: "adp" };
  const value: Weights = d.has.fc ? { fc: 1 - adpShare } : { ktc: 1 - adpShare };
  if (d.has.rooms) return { w: { rooms: adpShare, ...value }, kind: "rooms" };
  return { w: d.has.fc ? { fc: 0.9, ktc: 0.1 } : { ktc: 1 }, kind: "value" };
}

// ── Playing a startup back ───────────────────────────────────

export interface Cand { id: string; pos: number; ageOver: number; age: number | null; usual: number; kicker: number; name: string }

/** The draft's candidates with the pick where the room's board has each go: players in the board's order around the
 *  kicker picks, each kicker where the other kicker startups took him (startupPicks.ts roomOrder does the same). */
export function candidates(d: RoomDraft, ranks: Map<string, number>, posAge: StartupRoomModel["posAge"]): Map<string, Cand> {
  const out = new Map<string, Cand>();
  const kickerAt = new Set<number>();
  let last = 0;
  const kickers = [...d.pool.values()].filter((p) => p.kicker).sort((a, b) => a.kicker - b.kicker);
  for (const k of kickers) {
    const at = Math.max(last + 1, Math.round(k.kickerUsual ?? last + 12));
    kickerAt.add(at); last = at;
    out.set(k.id, { id: k.id, pos: PICK_CODE, ageOver: 0, age: null, usual: at, kicker: k.kicker, name: k.name });
  }
  let at = 0;
  for (const [id] of [...ranks].sort((a, b) => a[1] - b[1])) {
    do at++; while (kickerAt.has(at));
    const p = d.pool.get(id)!;
    const pos = roomPosCode(p.pos);
    out.set(id, { id, pos, ageOver: ageOver({ posAge }, pos, p.age), age: p.age, usual: at, kicker: 0, name: p.name });
  }
  return out;
}

export interface Step {
  pickNo: number;
  mine: boolean;
  rosterId: number;
  ctx: RoomPickContext;
  /** The candidates the pick chose among, best on the room's board first, with each one's place among those left. */
  cands: { c: Cand; place: number }[];
  /** Which of them was taken (−1: nobody the board lists). */
  chosen: number;
  /** The taken player's place among everyone left. */
  place: number | null;
  /** The state before the pick, for the forecast check. */
  snapshot?: { teams: Map<number, RoomTeam>; recent: string[]; kickersTaken: number; left: Cand[] };
}

/** Plays one startup back: every pick with what was there, who was picking and what he took. */
export function playBack(d: RoomDraft, cs: Map<string, Cand>, model: Pick<StartupRoomModel, "reach" | "posAge">, opts: { reachAll?: boolean; snapshots?: boolean } = {}): Step[] {
  const order = [...cs.values()].filter((c) => !c.kicker).sort((a, b) => a.usual - b.usual);
  const kickers = [...cs.values()].filter((c) => c.kicker).sort((a, b) => a.kicker - b.kicker);
  const gone = new Set<string>();
  const teams = new Map<number, RoomTeam>();
  const recent: string[] = [];
  let kTaken = 0, first = 0;
  const steps: Step[] = [];
  const slots = { QB: d.slots.QB, RB: d.slots.RB, WR: d.slots.WR, TE: d.slots.TE };
  for (const p of d.picks) {
    let team = teams.get(p.rosterId);
    if (!team) teams.set(p.rosterId, (team = emptyRoomTeam()));
    const runShare = [0, 0, 0, 0];
    for (const r of recent.slice(-RUN_WINDOW)) { const code = roomPosCode(r); if (code >= 0) runShare[code] += 1 / RUN_WINDOW; }
    const ctx: RoomPickContext = { pickNo: p.pickNo, team: { ...team, counts: [...team.counts] as RoomTeam["counts"] }, slots, kickersPerTeam: kTaken / d.teams, runShare };
    while (first < order.length && gone.has(order[first].id)) first++;
    const reach = opts.reachAll ? Infinity : roomReach(model, p.pickNo);
    const kicker = kTaken < kickers.length ? kickers[kTaken] : null;
    const cands: Step["cands"] = [];
    let place = 0, kickerDone = kicker == null, chosen = -1, chosenPlace: number | null = null;
    for (let i = first; i < order.length; i++) {
      const c = order[i];
      if (gone.has(c.id)) continue;
      if (!kickerDone && kicker!.usual <= c.usual) {
        place++; kickerDone = true;
        if (kicker!.id === p.id) chosenPlace = place;
        if (cands.length < reach) { if (kicker!.id === p.id) chosen = cands.length; cands.push({ c: kicker!, place }); }
      }
      place++;
      if (c.id === p.id) chosenPlace = place;
      if (cands.length < reach) { if (c.id === p.id) chosen = cands.length; cands.push({ c, place }); }
      else if (chosenPlace != null || p.id == null || !cs.has(p.id)) break;
    }
    if (!kickerDone) {
      place++;
      if (kicker!.id === p.id) chosenPlace = place;
      if (cands.length < reach) { if (kicker!.id === p.id) chosen = cands.length; cands.push({ c: kicker!, place }); }
    }
    const step: Step = { pickNo: p.pickNo, mine: p.mine, rosterId: p.rosterId, ctx, cands, chosen, place: chosenPlace };
    if (opts.snapshots) {
      step.snapshot = {
        teams: new Map([...teams].map(([id, t]) => [id, { ...t, counts: [...t.counts] as RoomTeam["counts"] }])), recent: [...recent], kickersTaken: kTaken,
        left: [...order.slice(first).filter((c) => !gone.has(c.id)).slice(0, 400), ...kickers.slice(kTaken)],
      };
    }
    steps.push(step);
    // The pick itself.
    const c = p.id ? cs.get(p.id) : undefined;
    if (!c) continue;
    gone.add(c.id);
    if (c.kicker) { kTaken++; recent.push("PICK"); } else recent.push(ROOM_POSITIONS[c.pos] ?? "");
    addToRoomTeam(model, team, c.pos, c.age);
  }
  return steps;
}

// ── The fit: a choice among those left ───────────────────────

export interface Row { idx: Int32Array; val: Float64Array; start: Int32Array; chosen: number; n: number }

export type BoardKind = "adp" | "rooms" | "value";
/**
 * Columns of the fit that are not the app's: what differs on a startup played back on a board that isn't an ADP of
 * many rooms. The app drafts against Sleeper's live ADP, so its numbers are the ones read on the startups with a
 * summer ADP; the others still say how need, lean and kickers move a pick once these have taken up what their boards
 * get wrong: how closely a room follows the board (a few rooms' middle is a rougher ADP), and, for a value site, the
 * positions it has too high or low for a draft.
 */
export const NUISANCE = ["rooms:rank", "rooms:logRank", "rooms:RB", "rooms:WR", "rooms:TE", "value:rank", "value:logRank", "value:RB", "value:WR", "value:TE", "value:pick", "rooms:late", "value:late"] as const;
/** How many of them belong to the board alone; the last two are the slide's and are fitted with it. */
export const NUISANCE_BOARD = 11;

export function buildRows(steps: readonly Step[], depthPower: number, kind: BoardKind): Row[] {
  const rows: Row[] = [];
  const base = roomFeatureNames().length;
  const off = kind === "rooms" ? base : base + 5;
  const late = roomFeatureNames().indexOf("late"), lateOff = base + NUISANCE_BOARD + (kind === "rooms" ? 0 : 1);
  for (const s of steps) {
    if (s.mine || s.chosen < 0 || s.cands.length < 2) continue;
    const idx: number[] = [], val: number[] = [], start: number[] = [0];
    for (const { c, place } of s.cands) {
      const f = roomFeatures(s.ctx, c, place, depthPower);
      for (let j = 0; j < f.length; j++) if (f[j] !== 0) { idx.push(j); val.push(f[j]); }
      if (kind !== "adp") {
        if (f[0] !== 0) { idx.push(off); val.push(f[0]); }
        if (f[1] !== 0) { idx.push(off + 1); val.push(f[1]); }
        if (c.pos >= 1 && c.pos <= 3) { idx.push(off + 1 + c.pos); val.push(1); }
        if (kind === "value" && c.pos === PICK_CODE) { idx.push(off + 5); val.push(1); }
        if (f[late] !== 0) { idx.push(lateOff); val.push(f[late]); }
      }
      start.push(idx.length);
    }
    rows.push({ idx: Int32Array.from(idx), val: Float64Array.from(val), start: Int32Array.from(start), chosen: s.chosen, n: s.cands.length });
  }
  return rows;
}

/** The app's numbers as they act on a startup of one kind of board: the fit's own columns with that kind's folded in. */
export function effective(theta: readonly number[], kind: BoardKind): number[] {
  const names = roomFeatureNames();
  const out = theta.slice(0, names.length);
  if (kind === "adp") return out;
  const off = names.length + (kind === "rooms" ? 0 : 5);
  out[0] += theta[off]; out[1] += theta[off + 1];
  names.forEach((n, j) => { const m = /^need:(RB|WR|TE):/.exec(n); if (m) out[j] += theta[off + 1 + ROOM_POSITIONS.indexOf(m[1] as RoomPos)]; });
  if (kind === "value") out[names.indexOf("pick")] += theta[off + 5];
  out[names.indexOf("late")] += theta[names.length + NUISANCE_BOARD + (kind === "rooms" ? 0 : 1)];
  return out;
}

/** Mean log-likelihood a pick of `rows` under theta. */
export function meanLogLik(rows: readonly Row[], theta: readonly number[]): number {
  let ll = 0;
  for (const r of rows) {
    let max = -Infinity;
    const u = new Float64Array(r.n);
    for (let i = 0; i < r.n; i++) { let x = 0; for (let k = r.start[i]; k < r.start[i + 1]; k++) x += theta[r.idx[k]] * r.val[k]; u[i] = x; if (x > max) max = x; }
    let z = 0;
    for (let i = 0; i < r.n; i++) z += Math.exp(u[i] - max);
    ll += u[r.chosen] - max - Math.log(z);
  }
  return ll / Math.max(1, rows.length);
}

/** Newton's method on the choice likelihood over the `active` columns (the rest stay 0), each step halved until the
 *  likelihood no longer falls; a light ridge on all but the first two. */
export function fitChoice(rows: readonly Row[], p: number, active: readonly number[], ridge = 1): number[] {
  const theta = new Array<number>(p).fill(0);
  const at = new Int32Array(p).fill(-1);
  active.forEach((j, i) => { at[j] = i; });
  const q = active.length;
  const maxN = rows.reduce((m, r) => Math.max(m, r.n), 0);
  const u = new Float64Array(maxN);
  const penalty = (th: readonly number[]) => { let s = 0; for (const j of active) if (j >= 2) s += th[j] * th[j]; return 0.5 * ridge * s; };
  /** The penalized log-likelihood; with `g` and `H`, its slope and curvature too. */
  const pass = (th: readonly number[], g?: Float64Array, H?: Float64Array): number => {
    let ll = 0;
    const ex = g ? new Float64Array(q) : null;
    for (const r of rows) {
      let max = -Infinity;
      for (let i = 0; i < r.n; i++) { let x = 0; for (let k = r.start[i]; k < r.start[i + 1]; k++) x += th[r.idx[k]] * r.val[k]; u[i] = x; if (x > max) max = x; }
      let z = 0;
      const chosen = u[r.chosen];
      for (let i = 0; i < r.n; i++) { u[i] = Math.exp(u[i] - max); z += u[i]; }
      ll += chosen - max - Math.log(z);
      if (!g || !H || !ex) continue;
      ex.fill(0);
      for (let i = 0; i < r.n; i++) {
        const pr = u[i] / z;
        for (let k = r.start[i]; k < r.start[i + 1]; k++) {
          const a = at[r.idx[k]];
          if (a < 0) continue;
          const v = pr * r.val[k];
          ex[a] += v;
          if (i === r.chosen) g[a] += r.val[k];
          for (let m = r.start[i]; m < r.start[i + 1]; m++) { const b2 = at[r.idx[m]]; if (b2 >= 0) H[a * q + b2] += v * r.val[m]; }
        }
      }
      for (let a = 0; a < q; a++) { if (ex[a] === 0) continue; g[a] -= ex[a]; for (let b2 = 0; b2 < q; b2++) H[a * q + b2] -= ex[a] * ex[b2]; }
    }
    return ll - penalty(th);
  };
  for (let iter = 0; iter < 40; iter++) {
    const g = new Float64Array(q), H = new Float64Array(q * q);
    const ll = pass(theta, g, H);
    for (let a = 0; a < q; a++) { if (active[a] >= 2) { g[a] -= ridge * theta[active[a]]; H[a * q + a] += ridge; } H[a * q + a] += 1e-6; }
    const step = solveSpd(Array.from({ length: q }, (_, a) => Array.from(H.subarray(a * q, a * q + q))), [...g]);
    if (!step) break;
    let scale = 1, moved = false;
    for (let tries = 0; tries < 30; tries++) {
      const next = [...theta];
      for (let a = 0; a < q; a++) next[active[a]] += scale * step[a];
      if (pass(next) >= ll) { for (let j = 0; j < p; j++) theta[j] = next[j]; moved = true; break; }
      scale /= 2;
    }
    if (!moved || Math.max(...step.map((x) => Math.abs(x * scale))) < 1e-6) break;
  }
  // A fit that stopped short of the top says so: its numbers would be read as a family's worth.
  {
    const g = new Float64Array(q), H = new Float64Array(q * q);
    pass(theta, g, H);
    let worst = 0, where = -1;
    for (let a = 0; a < q; a++) { const x = Math.abs(g[a] - (active[a] >= 2 ? ridge * theta[active[a]] : 0)) / Math.max(1, rows.length); if (x > worst) { worst = x; where = active[a]; } }
    if (worst > 1e-5) console.warn(`  fitChoice: not at the top (slope ${worst.toExponential(2)} a pick on column ${where}, ${q} columns)`);
  }
  return theta;
}
