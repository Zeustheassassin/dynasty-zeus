// ============================================================
// The practice room (practice draft plan P1, 2026-12-12). Pure.
// ============================================================
// The user, 12/12: "add the practice mock drafts idea i love it and it will
// help me see exactlly how the entire system will work and if it works as
// effectivly as a i hope it will."
//
// A practice draft is a startup that exists only in the browser: shaped like
// one of Sleeper's (teams, rounds, a snake with or without a third round
// reversal, a seat that is his, kicker picks or the rookie class), with the
// other teams played by the room model the Startup Board already forecasts
// with (startupRoom.ts, fitted on his own past startups). This file is the
// engine and has no screen: P2 puts it on the Startup Board.
//
// Not to be confused with the Simulator's automatic offseason mock rookie
// draft (simRookies.ts, simRun.ts): that one is part of a played season.
//
// A pick of the room (practiceRoom):
//
//   in the window   the fitted choice model itself: of the best left on the
//                   room's board (the pick's reach: 8 at pick 1, about 30 at
//                   pick 50, about 100 at pick 300), each has a weight from
//                   his place, the team's need at his position, its lean, a
//                   run, the kickers it holds (startupRoom.ts roomPickWeights),
//                   and one is drawn by weight. So the top of the board goes
//                   most often and far from always, and every run differs.
//   a reach         a real room now and then takes a player further down the
//                   board than that window (4.9% of the picks the model was
//                   fitted on: 9% in the first two rounds, under 3% in rounds
//                   7 to 12, 7% past round 20). The Startup Board's forecast
//                   gives those picks to nobody; a practice room has to make
//                   them, or its rooms come out tidier than real ones. So that
//                   share of picks, by depth, draws from the players past the
//                   window, by how far past and by position
//                   (models/practiceRoom.json, fitted by
//                   scripts/model/practice-room-check.ts on the same startups:
//                   a reach is a quarterback or a tight end about twice as
//                   often as a pick in the window is). A rookie pick is never
//                   a reach: it goes only once it is inside the window (no
//                   real room of his took the first kicker before pick 7).
//   a taste for     real rooms differ in how early they take rookie picks far
//   rookie picks    more than one model played many times does (kicker 12 went
//                   between picks 75 and 119 in his 14 kicker startups). So
//                   each practice room has its own taste for them, drawn once
//                   from its seed (pickTaste: sized in the same script so that
//                   practice rooms differ from each other in where kickers go
//                   as much as his real rooms did).
//
// The room drafts from the room's board (Sleeper's ADP mixed with the market's
// order: startupPicks.ts roomOrder), never from his blend (his own point,
// 12/10: "no one will have my blended rankings"). With the ADP switched off
// (PracticeSetup.board "market", the user 12/12) it is the market's order
// moved by position, and the room picks by the numbers fitted on that board
// (startupMarketBoard.ts).
//
// How much the room strays (PracticeVariance). The user, 12/12: "can we put a
// little bit of variance in the computers decisions? Like have them chose from
// the top 3 choices etc", and his numbers: "top 3 rounds difference of 3 then
// 4-6 difference of 4 7-9 difference of 5 10-12 difference of like 7 then
// difference of like 10-12 rest of the way".
//
//   real    the fitted spread and the reaches: what his real rooms did. The
//           default. Half of real picks land inside his numbers; the other
//           half go further down.
//   tight   his numbers as a hard limit: a pick chooses among the top 3 left
//           in rounds 1 to 3, 4 in rounds 4 to 6, 5 in 7 to 9, 7 in 10 to 12
//           and 11 after, by the same weights, and nobody reaches.
//   loose   the board pulls less (LOOSE_PULL) and reaches come twice as often.
//           Chosen, not measured.
//
// Seeded. The draw for pick N reads only the seed and N, so a practice is a
// function of its setup and of his own picks: the same picks give the same
// room, and after stepping back and taking somebody else the room strays from
// what it did before only as far as his pick changed the board. A new seed is
// a new room.
//
// A replay (P5, 2026-12-13): a finished real startup played again with the
// other teams making their real picks (PracticeSetup.replay). At each pick
// that isn't his, the team takes who it really took; the room model picks for
// it only when that player is gone (he took him, or a team that had to choose
// again did). A real pick of somebody the pool doesn't list (a defense, a
// real kicker) stands in the list and takes nobody. Each pick is held by the
// roster that really made it.
//
// Nothing here reads the network, the clock or storage. A practice's draft id
// starts with PRACTICE_PREFIX: whatever saves or sends anything about a draft
// (alerts, pushes, saved startups) must refuse one (isPracticeDraftId; P4).
// ============================================================

import type { SleeperDraftPick, SleeperTradedPick } from "../types";
import practiceJson from "./models/practiceRoom.json";
import { PRACTICE_PREFIX, draftPickOrder, type DraftSlotPick, type ListedDraft } from "./myDrafts";
import type { StartupClass } from "./startupClass";
import type { KickerRoom } from "./startupLive";
import { isRoomBoard, roomModelFor, type RoomBoard } from "./startupMarketBoard";
import { roomOrder } from "./startupPicks";
import type { StartupPoolRow } from "./startupPool";
import {
  PICK_CODE, ROOM_POSITIONS, RUN_WINDOW, STARTUP_ROOM_MODEL, addToRoomTeam, ageOver, emptyRoomTeam, mulberry32, roomLine, roomPickWeights, roomPosCode,
  roomReach, roomTeamUtility, slide, type RoomCandidate, type RoomPickContext, type RoomSlots, type RoomTeam, type StartupRoomModel,
} from "./startupRoom";

// ── The numbers ──────────────────────────────────────────────

/** A reach: a pick further down the room's board than the window a pick is fitted over. */
export interface PracticeReachModel {
  /** How far past the window: with e = places past it ÷ the window's size, far[0] × ln e + far[1] × (ln e)². */
  far: [number, number];
  /** By position, against a receiver. A rookie pick is never a reach: it goes only from inside the window. */
  pos: { QB: number; RB: number; WR: number; TE: number };
  /** × what the team picking adds to him inside the window (its need, lean, a run: startupRoom.ts roomTeamUtility). */
  team: number;
  /** How often a pick is a reach, by depth: [pick, × the room model's share of reaches (`outside`)], a line between
   *  the points and level past the ends. Reaches are commonest in the first two rounds and late in the draft. */
  byDepth: [number, number][];
  /** How much rooms differ in their taste for rookie picks: each practice room's own offset on a rookie pick's
   *  utility is this × a standard normal drawn from its seed. */
  pickTaste: number;
  /** A rookie pick that has slid past the pick where rooms usually take that kicker is pulled harder the further it
   *  slides: × the picks past it ÷ pick^depthPower (startupRoom.ts slide), on the next kicker alone. 0 or absent: none.
   *  Sized in practice-room-check.ts so that the last rookie pick goes where real rooms take it. */
  pickSlide?: number;
  /** What it was fitted on. */
  fitted: { at: string; drafts: number; picks: number };
}

export const PRACTICE_REACH_MODEL = practiceJson as unknown as PracticeReachModel;

export type PracticeVariance = "tight" | "real" | "loose";
export const PRACTICE_VARIANCES: readonly PracticeVariance[] = ["tight", "real", "loose"];

/** The user's numbers (12/12): through round [0], a tight room chooses among the top [1] left. */
export const TIGHT_TOP: readonly (readonly [number, number])[] = [[3, 3], [6, 4], [9, 5], [12, 7]];
/** And after: "difference of like 10-12 rest of the way". */
export const TIGHT_TOP_REST = 11;
/** A loose room: the board's pull × this, and reaches × LOOSE_REACHES as often. Chosen, not measured. */
export const LOOSE_PULL = 0.7;
export const LOOSE_REACHES = 2;

/** The share of picks at `pickNo` that reach past the window, in a room like a real one. */
export function reachShare(outside: number, reach: Pick<PracticeReachModel, "byDepth">, pickNo: number): number {
  const pts = reach.byDepth ?? [];
  let k = 1;
  if (pts.length === 1 || (pts.length > 1 && pickNo <= pts[0][0])) k = pts[0][1];
  else if (pts.length > 1) {
    k = pts[pts.length - 1][1];
    for (let i = 1; i < pts.length; i++) {
      if (pickNo <= pts[i][0]) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; k = y0 + (y1 - y0) * (pickNo - x0) / Math.max(1e-9, x1 - x0); break; }
    }
  }
  return Math.min(0.5, Math.max(0, outside * k));
}

/** How many of the best left a tight room chooses among in `round`. */
export function tightTop(round: number): number {
  for (const [through, top] of TIGHT_TOP) if (round <= through) return top;
  return TIGHT_TOP_REST;
}

// ── What a practice room drafts from ─────────────────────────

export interface PracticePlayer {
  /** The pool's key (startupPool.ts: the Sleeper id, or `rookie:<name>`). */
  key: string;
  playerId: string | null;
  name: string;
  /** QB / RB / WR / TE. */
  pos: string;
  team: string | null;
  age: number | null;
  /** A rookie of the class the startup takes (a startup after the NFL draft). */
  rookie?: boolean;
  /** The pick where the room usually takes him (startupPicks.ts roomOrder). */
  usual: number;
}

/** A rookie pick a kicker stands for: only the lowest `n` still there can be taken. */
export interface PracticeKicker {
  /** The pool's key (`pick:1.03`). */
  key: string;
  /** Which kicker (1 = the first taken). */
  n: number;
  name: string;
  usual: number;
}

export interface PracticePool {
  players: readonly PracticePlayer[];
  /** Empty unless the startup takes kickers as rookie picks. */
  kickers: readonly PracticeKicker[];
}

/**
 * The Startup Board's pool as a practice room reads it: every row with the pick where the room usually takes it.
 * `rows` is the whole pool, taken rows included (a practice keeps its own account of who is gone).
 */
export function practicePool(
  rows: readonly StartupPoolRow[], kickerRoomOf?: ((n: number) => Pick<KickerRoom, "pickNo"> | null) | null, board: RoomBoard = "adp",
): PracticePool {
  const usual = roomOrder(rows, kickerRoomOf, undefined, board);
  const at = (key: string) => usual.get(key) ?? rows.length;
  return {
    players: rows.filter((r) => r.kind !== "pick").map((r) => ({
      key: r.key, playerId: r.playerId, name: r.name, pos: r.pos, team: r.team, age: r.age, rookie: r.kind === "rookie", usual: at(r.key),
    })),
    kickers: rows.filter((r) => r.kind === "pick" && r.pick).map((r) => ({ key: r.key, n: r.pick!.n, name: r.name, usual: at(r.key) })),
  };
}

// ── One pick of the room ─────────────────────────────────────

export interface PracticeRoomInput {
  /** The practice's seed: every draw comes from it and the pick number. */
  seed: number;
  pool: PracticePool;
  teams: number;
  slots: RoomSlots;
  variance?: PracticeVariance;
  model?: StartupRoomModel;
  reach?: PracticeReachModel;
}

/** One who can be taken at a pick, with the chance the room takes him. */
export interface PracticeOdds {
  key: string;
  /** Which kicker, for a rookie pick (0 for a player). */
  kicker: number;
  /** His place among those left on the room's board (1 = the best left). */
  place: number;
  chance: number;
  /** Past the pick's window: taken only as a reach. */
  far: boolean;
}

export interface PracticeChoice {
  key: string;
  kicker: number;
  place: number;
  far: boolean;
}

/** A practice room part-way through a draft: who is left and what each team has, and the next pick drawn from it. */
export interface PracticeRoom {
  /** Everyone the room can take at this pick with his chance, best on the room's board first. */
  odds(pickNo: number, rosterId: number): PracticeOdds[];
  /** The room's pick, drawn (not applied). Null: nobody is left. The same seed and pick give the same draw. */
  draw(pickNo: number, rosterId: number): PracticeChoice | null;
  /** Why `key` can't be taken now (null: it can). */
  blocked(key: string): string | null;
  /** Puts a pick on a team. False when it can't be taken. */
  apply(rosterId: number, key: string): boolean;
  /** What a roster has taken so far. */
  team(rosterId: number): RoomTeam;
  /** The next rookie pick a kicker can stand for (null: none left, or not a kicker startup). */
  nextKicker(): PracticeKicker | null;
  /** Players still there. */
  playersLeft(): number;
  /** His place among those left on the room's board (1 = the best left); null when he can't be taken now. */
  place(key: string): number | null;
  /** The positions of the picks made so far, oldest first ("PICK": a rookie pick), as the forecast reads a run. */
  recent(): string[];
  /** Rookie picks taken so far, by the whole room. */
  kickersTaken(): number;
}

/** The seed of one pick's draw: the practice's seed and the pick number, nothing else. */
export const pickSeed = (seed: number, pickNo: number): number => ((seed >>> 0) ^ Math.imul(pickNo + 1, 0x9e3779b1)) >>> 0;

const KICKER = -1;

/** A standard normal from two draws. */
const normalFrom = (rand: () => number): number => Math.sqrt(-2 * Math.log(Math.max(1e-12, rand()))) * Math.cos(2 * Math.PI * rand());

export function practiceRoom(input: PracticeRoomInput): PracticeRoom {
  const variance = input.variance ?? "real";
  const fitted = input.model ?? STARTUP_ROOM_MODEL;
  const reachModel = input.reach ?? PRACTICE_REACH_MODEL;
  const pull = variance === "loose" ? LOOSE_PULL : 1;
  // This room's own taste for rookie picks: one draw from the seed, the same at every pick.
  const taste = (reachModel.pickTaste ?? 0) * normalFrom(mulberry32(pickSeed(input.seed, 0)));
  const model: StartupRoomModel = {
    ...fitted, rank: fitted.rank * pull, logRank: fitted.logRank * pull,
    pick: { ...fitted.pick, base: fitted.pick.base + taste },
  };
  const pickSlide = Math.max(0, reachModel.pickSlide ?? 0);
  const reachAt = (pickNo: number): number =>
    variance === "tight" ? 0 : Math.min(0.5, reachShare(fitted.outside, reachModel, pickNo) * (variance === "loose" ? LOOSE_REACHES : 1));
  const teams = Math.max(1, Math.round(input.teams));

  const players = [...input.pool.players].sort((a, b) => a.usual - b.usual || a.key.localeCompare(b.key));
  const cands: RoomCandidate[] = players.map((p) => { const pos = roomPosCode(p.pos); return { pos, ageOver: ageOver(model, pos, p.age), usual: p.usual }; });
  const playerAt = new Map(players.map((p, i) => [p.key, i]));
  const kickers = [...input.pool.kickers].sort((a, b) => a.n - b.n);
  const kickerCands: RoomCandidate[] = kickers.map((k) => ({ pos: PICK_CODE, ageOver: 0, usual: k.usual }));
  const kickerAt = new Map(kickers.map((k, i) => [k.key, i]));

  const alive = new Uint8Array(players.length).fill(1);
  let first = 0, left = players.length, kNext = 0;
  const rosters = new Map<number, RoomTeam>();
  const recent: number[] = [];
  const teamOf = (rosterId: number): RoomTeam => {
    let t = rosters.get(rosterId);
    if (!t) rosters.set(rosterId, (t = emptyRoomTeam()));
    return t;
  };

  /** Those left as a pick reads them, the first `limit`: a player's index, KICKER for the next rookie pick. */
  const line = (limit: number): number[] => {
    while (first < players.length && !alive[first]) first++;
    const idx: number[] = [];
    for (let i = first; i < players.length && idx.length < limit + 1; i++) if (alive[i]) idx.push(i);
    const merged = kNext < kickers.length
      ? roomLine(idx.map((i) => ({ i, usual: players[i].usual })), { i: KICKER, usual: kickers[kNext].usual }).map((x) => x.i)
      : idx;
    return merged.length > limit ? merged.slice(0, limit) : merged;
  };
  const candOf = (i: number): RoomCandidate => (i === KICKER ? kickerCands[kNext] : cands[i]);

  const contextOf = (pickNo: number, rosterId: number): RoomPickContext => {
    const runShare = [0, 0, 0, 0];
    for (const code of recent.slice(-RUN_WINDOW)) if (code >= 0 && code < 4) runShare[code] += 1 / RUN_WINDOW;
    return { pickNo, team: teamOf(rosterId), slots: input.slots, kickersPerTeam: kNext / teams, runShare };
  };

  const sum = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);
  const posTerm = (code: number) => (code >= 0 && code < 4 ? reachModel.pos[ROOM_POSITIONS[code]] : 0);

  /** The pick's window: the best left it chooses among, each with his weight; and the share of picks that reach
   *  past it (0 with nobody past it). */
  const weighWindow = (pickNo: number, rosterId: number) => {
    const ctx = contextOf(pickNo, rosterId);
    const window = variance === "tight" ? tightTop(Math.ceil(pickNo / teams)) : roomReach(model, pickNo);
    const share = reachAt(pickNo);
    const seen = line(share > 0 ? window + 1 : window);
    const inside = seen.slice(0, window);
    const insideW = roomPickWeights(model, ctx, inside.map(candOf), window);
    // The next rookie pick, once it is past the pick where rooms usually take it: pulled harder the further it slides.
    const kAt = pickSlide > 0 ? inside.indexOf(KICKER) : -1;
    if (kAt >= 0) insideW[kAt] *= Math.exp(pickSlide * slide(pickNo, kickers[kNext].usual, model.depthPower));
    return { ctx, window, inside, insideW, insideSum: sum(insideW), reachShare: seen.length > window ? share : 0 };
  };
  /** Every player past the window with his place and his weight as a reach. The next rookie pick is left out: no real
   *  room of the user's took the first kicker before pick 7, and a reach for one would (measured 12/12: fitted as any
   *  other reach, the first kicker was gone by pick 6 in a third of practice rooms). */
  const weighFar = (ctx: RoomPickContext, window: number) => {
    const far: number[] = [], place: number[] = [], farW: number[] = [];
    line(Infinity).forEach((i, at) => {
      if (at < window || i === KICKER) return;
      const c = candOf(i);
      const a = Math.log((at + 1 - window) / window);
      far.push(i);
      place.push(at + 1);
      farW.push(Math.exp(reachModel.far[0] * a + reachModel.far[1] * a * a + posTerm(c.pos) + reachModel.team * roomTeamUtility(model, ctx, c)));
    });
    return { far, place, farW, farSum: sum(farW) };
  };

  const choiceOf = (i: number, place: number, far: boolean): PracticeChoice =>
    i === KICKER ? { key: kickers[kNext].key, kicker: kickers[kNext].n, place, far } : { key: players[i].key, kicker: 0, place, far };

  const pickFrom = (ws: readonly number[], total: number, u: number): number => {
    let x = u * total;
    for (let j = 0; j < ws.length; j++) { x -= ws[j]; if (x <= 0) return j; }
    return ws.length - 1;
  };

  const blocked = (key: string): string | null => {
    const k = kickerAt.get(key);
    if (k != null) return k < kNext ? "That rookie pick is already taken." : k > kNext ? "Only the next rookie pick can be taken." : null;
    const i = playerAt.get(key);
    if (i == null) return "He isn't in this draft's pool.";
    return alive[i] ? null : "He is already taken.";
  };

  return {
    odds(pickNo, rosterId) {
      const w = weighWindow(pickNo, rosterId);
      if (!(w.insideSum > 0)) return [];
      const f = w.reachShare > 0 ? weighFar(w.ctx, w.window) : null;
      const share = f && f.farSum > 0 ? w.reachShare : 0;
      const out: PracticeOdds[] = w.inside.map((i, j) => ({ ...choiceOf(i, j + 1, false), chance: (1 - share) * w.insideW[j] / w.insideSum }));
      if (f && share > 0) f.far.forEach((i, j) => out.push({ ...choiceOf(i, f.place[j], true), chance: share * f.farW[j] / f.farSum }));
      return out;
    },
    draw(pickNo, rosterId) {
      const rand = mulberry32(pickSeed(input.seed, pickNo));
      // Both numbers are always drawn, so the choice inside the window doesn't move with the setting.
      const u1 = rand(), u2 = rand();
      const w = weighWindow(pickNo, rosterId);
      if (!(w.insideSum > 0)) return null;
      if (u1 < w.reachShare) {
        const f = weighFar(w.ctx, w.window);
        if (f.farSum > 0) { const j = pickFrom(f.farW, f.farSum, u2); return choiceOf(f.far[j], f.place[j], true); }
      }
      const j = pickFrom(w.insideW, w.insideSum, u2);
      return choiceOf(w.inside[j], j + 1, false);
    },
    blocked,
    apply(rosterId, key) {
      if (blocked(key) != null) return false;
      const team = teamOf(rosterId);
      if (kickerAt.has(key)) {
        kNext++;
        addToRoomTeam(model, team, PICK_CODE, null);
        recent.push(PICK_CODE);
        return true;
      }
      const i = playerAt.get(key)!;
      alive[i] = 0;
      left--;
      addToRoomTeam(model, team, cands[i].pos, players[i].age);
      recent.push(cands[i].pos);
      return true;
    },
    team: (rosterId) => { const t = teamOf(rosterId); return { ...t, counts: [...t.counts] as RoomTeam["counts"] }; },
    nextKicker: () => (kNext < kickers.length ? kickers[kNext] : null),
    playersLeft: () => left,
    place(key) {
      const k = kickerAt.get(key);
      const target = k != null ? (k === kNext ? KICKER : null) : playerAt.get(key) ?? null;
      if (target == null || (target !== KICKER && !alive[target])) return null;
      const at = line(Infinity).indexOf(target);
      return at < 0 ? null : at + 1;
    },
    recent: () => recent.map((code) => (code === PICK_CODE ? "PICK" : ROOM_POSITIONS[code] ?? "")),
    kickersTaken: () => kNext,
  };
}

// ── A replay: the real room (P5) ─────────────────────────────

/** One real pick of a finished startup, as a replay makes it. */
export interface PracticeReplayPick {
  pickNo: number;
  /** The roster that really made it. */
  rosterId: number;
  /** "player": `key` is his row in the pool. "kicker": a kicker that stood for a rookie pick (the next one left is
   *  taken). "other": nobody the pool lists (a real kicker, a defense, a rookie of the class in a startup of kicker
   *  picks, a player no source lists today): it takes nobody. */
  take: "player" | "kicker" | "other";
  /** The pool's key; for "kicker" and "other" the Sleeper id he was taken under. */
  key: string;
  name: string;
  pos: string;
}

export interface PracticeReplay {
  /** The real startup. */
  draftId: string;
  /** When its last pick was made (null: not known). The board a replay reads is today's. */
  finishedAt: number | null;
  picks: PracticeReplayPick[];
}

/**
 * A finished startup's picks as a replay makes them: each matched to the pool's row (by its key, else by the Sleeper
 * id), a kicker that stood for a rookie pick as the next rookie pick, anything else as nobody.
 */
export function practiceReplayPicks(input: {
  picks: readonly Pick<SleeperDraftPick, "pick_no" | "player_id" | "roster_id" | "metadata">[];
  /** The kickers that stood for rookie picks (StartupRead.kickers; empty unless the startup took them). `slot` null:
   *  a kicker past the rookie draft's last pick, who stood for nothing. */
  kickers: readonly { startupPickNo: number; slot: string | null }[];
  pool: PracticePool;
}): PracticeReplayPick[] {
  const byKey = new Map(input.pool.players.map((p) => [p.key, p]));
  const byId = new Map(input.pool.players.filter((p) => p.playerId).map((p) => [p.playerId!, p]));
  const kickerAt = new Map(input.kickers.map((k) => [k.startupPickNo, k]));
  const out: PracticeReplayPick[] = [];
  for (const p of input.picks) {
    const pickNo = Number(p.pick_no), rosterId = Number(p.roster_id);
    if (!p.player_id || !(pickNo >= 1) || !Number.isFinite(rosterId)) continue;
    const id = String(p.player_id);
    const name = [p.metadata?.first_name, p.metadata?.last_name].filter(Boolean).join(" ") || id;
    const pos = String(p.metadata?.position ?? "");
    const k = kickerAt.get(pickNo);
    if (k) { out.push({ pickNo, rosterId, take: k.slot ? "kicker" : "other", key: id, name, pos }); continue; }
    const row = byKey.get(id) ?? byId.get(id);
    out.push({ pickNo, rosterId, take: row ? "player" : "other", key: row?.key ?? id, name: row?.name ?? name, pos: row?.pos ?? pos });
  }
  return out.sort((a, b) => a.pickNo - b.pickNo);
}

/**
 * One pick that isn't the user's, made and put on its team. With a real pick to make (a replay): that player when he
 * is still there, the next rookie pick for a kicker that stood for one, nobody for a pick the pool doesn't list; the
 * room model draws only when the real pick can't be made. Null: nobody is left.
 */
export function practiceRoomPick(room: PracticeRoom, pickNo: number, rosterId: number, real?: PracticeReplayPick | null): PracticePick | null {
  if (real) {
    if (real.take === "other") return { pickNo, rosterId, key: real.key, kicker: 0, by: "room", place: null, far: false, real: true };
    const k = real.take === "kicker" ? room.nextKicker() : null;
    const key = real.take === "kicker" ? k?.key ?? null : real.key;
    if (key != null && room.blocked(key) == null) {
      const place = room.place(key);
      room.apply(rosterId, key);
      return { pickNo, rosterId, key, kicker: k ? k.n : 0, by: "room", place, far: false, real: true };
    }
  }
  const c = room.draw(pickNo, rosterId);
  if (!c) return null;
  room.apply(rosterId, c.key);
  return { pickNo, rosterId, key: c.key, kicker: c.kicker, by: "room", place: c.place, far: c.far, ...(real ? { instead: real.name } : {}) };
}

// ── A practice draft ─────────────────────────────────────────

// The prefix and its test live in myDrafts.ts (the row reads them there); re-exported for the practice's readers.
export { PRACTICE_PREFIX, isPracticeDraftId } from "./myDrafts";

/** A pick that has changed hands: the round, the roster whose board column it is, and who holds it now. */
export interface PracticeTrade { round: number; rosterId: number; ownerId: number }

export interface PracticeSetup {
  /** A new seed is a new room. */
  seed: number;
  leagueId: string;
  /** The startup's season: the class its kickers or rookies are. */
  season: string;
  teams: number;
  rounds: number;
  /** 0: a plain snake. 3: a third round reversal (Sleeper's settings.reversal_round). */
  reversalRound: number;
  /** Board column ("1" picks first) → the roster in it (Sleeper's slot_to_roster_id). */
  seats: Record<string, number>;
  /** The user's roster. */
  myRosterId: number;
  /** What the startup takes. */
  kind: StartupClass;
  /** The league's starting slots (startupRoom.ts roomSlots). */
  slots: RoomSlots;
  variance: PracticeVariance;
  /** The board the room drafts from (absent in a practice kept before 12/12: Sleeper's ADP with the market). The
   *  session's pool is built on it (practicePool), and the room picks by the numbers fitted on it. */
  board?: RoomBoard;
  /** Picks that have changed hands (a real startup's own pick trades; P4: moved by hand). */
  trades: PracticeTrade[];
  /** When it was begun (the caller's clock: nothing here reads one). */
  startedAt: number;
  /** A replay of a finished real startup (P5): the other teams make these picks. Absent: a practice room. */
  replay?: PracticeReplay;
}

export interface PracticeSetupInput {
  seed: number;
  leagueId: string;
  season: string;
  teams: number;
  rounds: number;
  reversalRound?: number;
  kind: StartupClass;
  slots: RoomSlots;
  variance?: PracticeVariance;
  board?: RoomBoard;
  /** The league's rosters (default: 1 to `teams`) and the user's among them (default: the first). */
  rosterIds?: readonly number[];
  myRosterId?: number;
  /** The board column the user drafts from, 1 to `teams` (default 1). The other rosters fill the other columns in
   *  their own order. */
  seat?: number;
  /** A real startup's own order instead (Sleeper's slot_to_roster_id): used as it is, `seat` aside. */
  slotToRoster?: Readonly<Record<string, number>> | null;
  trades?: readonly PracticeTrade[];
  startedAt?: number;
  replay?: PracticeReplay | null;
}

export function practiceSetup(input: PracticeSetupInput): PracticeSetup {
  const teams = Math.max(2, Math.round(input.teams));
  const rounds = Math.max(1, Math.round(input.rounds));
  const real = Object.entries(input.slotToRoster ?? {}).filter(([slot, rid]) => Number.isInteger(Number(slot)) && Number(slot) >= 1 && Number(slot) <= teams && rid != null);
  const useReal = real.length === teams && new Set(real.map(([, rid]) => Number(rid))).size === teams;
  const given = [...new Set(input.rosterIds ?? [])];
  const rosterIds = useReal ? real.map(([, rid]) => Number(rid)) : given.length === teams ? given : Array.from({ length: teams }, (_, i) => i + 1);
  const myRosterId = input.myRosterId != null && rosterIds.includes(input.myRosterId) ? input.myRosterId : rosterIds[0];
  const seats: Record<string, number> = {};
  if (useReal) for (const [slot, rid] of real) seats[String(Number(slot))] = Number(rid);
  else {
    const seat = Math.min(teams, Math.max(1, Math.round(input.seat ?? 1)));
    const others = rosterIds.filter((id) => id !== myRosterId);
    for (let col = 1; col <= teams; col++) seats[String(col)] = col === seat ? myRosterId : others.shift()!;
  }
  return {
    seed: input.seed >>> 0, leagueId: input.leagueId, season: String(input.season), teams, rounds,
    reversalRound: Math.max(0, Math.round(input.reversalRound ?? 0)), seats, myRosterId, kind: input.kind, slots: { ...input.slots },
    variance: input.variance ?? "real", board: input.board ?? "adp", trades: [...(input.trades ?? [])], startedAt: input.startedAt ?? 0,
    ...(input.replay ? { replay: { draftId: input.replay.draftId, finishedAt: input.replay.finishedAt, picks: [...input.replay.picks] } } : {}),
  };
}

/** One pick made: `picks[i]` of a practice is its (i + 1)th pick, always. */
export interface PracticePick {
  pickNo: number;
  /** The roster that made it. */
  rosterId: number;
  /** A player's key, or a rookie pick's. */
  key: string;
  /** Which kicker stood for it (0 for a player). */
  kicker: number;
  by: "me" | "room";
  /** His place among those left on the room's board when he went. */
  place: number | null;
  /** The room reached past its window for him. */
  far: boolean;
  /** A replay: the pick the team really made. */
  real?: boolean;
  /** A replay: who the team really took here; he was gone, so the room model chose. */
  instead?: string;
}

export interface PracticeState {
  setup: PracticeSetup;
  picks: PracticePick[];
  /** The pool ran out before the last pick. */
  ended: boolean;
}

export const practiceStart = (setup: PracticeSetup): PracticeState => ({ setup, picks: [], ended: false });

export const practiceDraftId = (setup: Pick<PracticeSetup, "leagueId" | "seed">): string => `${PRACTICE_PREFIX}${setup.leagueId}-${setup.seed}`;

/** The practice's pick trades as Sleeper lists a draft's own. */
export function practiceTradedPicks(setup: PracticeSetup): SleeperTradedPick[] {
  return setup.trades.map((t) => ({ season: setup.season, round: t.round, roster_id: t.rosterId, previous_owner_id: t.rosterId, owner_id: t.ownerId }));
}

/** The practice as the draft the startup screens read: Sleeper's shape, drafting until its last pick is made. */
export function practiceListedDraft(state: PracticeState): ListedDraft {
  const { setup } = state;
  const done = state.ended || state.picks.length >= setup.teams * setup.rounds;
  return {
    draft_id: practiceDraftId(setup), league_id: setup.leagueId, season: setup.season, season_type: "regular",
    status: done ? "complete" : "drafting", type: "snake", sport: "nfl",
    created: setup.startedAt, updated: setup.startedAt, start_time: setup.startedAt, last_picked: setup.startedAt,
    rounds: setup.rounds, last_message_id: null, slot_to_roster_id: { ...setup.seats }, draft_order: null,
    metadata: { name: "Practice startup", scoring_type: "dynasty_2qb" },
    settings: { teams: setup.teams, rounds: setup.rounds, reversal_round: setup.reversalRound, pick_timer: 0 },
  };
}

/** Every pick of the practice in order with who holds it (the same read as a real startup's: myDrafts.ts). */
export function practiceOrder(setup: PracticeSetup): DraftSlotPick[] {
  return draftPickOrder(practiceListedDraft({ setup, picks: [], ended: false }), [], practiceTradedPicks(setup));
}

export interface PracticeClock {
  done: boolean;
  /** The pick on the clock (null: done). */
  pick: DraftSlotPick | null;
  /** It is the user's. */
  mine: boolean;
  /** The user's picks still to make, in order. */
  myPicks: DraftSlotPick[];
  /** Picks until his next one (0: on the clock; null: none left). */
  myNextIn: number | null;
  made: number;
  total: number;
}

export function practiceClock(state: PracticeState): PracticeClock {
  const order = practiceOrder(state.setup);
  const made = state.picks.length;
  const done = state.ended || made >= order.length;
  const ahead = done ? [] : order.slice(made);
  const isMine = (p: DraftSlotPick) => p.ownerRosterId === state.setup.myRosterId;
  const myPicks = ahead.filter(isMine);
  const pick = ahead[0] ?? null;
  return {
    done, pick, mine: !!pick && isMine(pick), myPicks,
    myNextIn: pick && myPicks.length ? myPicks[0].pickNo - pick.pickNo : null, made, total: order.length,
  };
}

export interface PracticeOptions {
  model?: StartupRoomModel;
  reach?: PracticeReachModel;
}

/** The room as the practice stands: every pick made put back on its team. A pick whose player has left the pool since
 *  (the pool is today's) stands in the list and marks nobody. */
function roomOf(state: PracticeState, pool: PracticePool, opts: PracticeOptions = {}): PracticeRoom {
  const room = practiceRoom({
    seed: state.setup.seed, pool, teams: state.setup.teams, slots: state.setup.slots, variance: state.setup.variance,
    model: opts.model ?? roomModelFor(state.setup.board), reach: opts.reach,
  });
  for (const p of state.picks) room.apply(p.rosterId, p.key);
  return room;
}

/** The pick on the clock as the room would make it: everyone who can go, with his chance. Empty when done. */
export function practiceOdds(state: PracticeState, pool: PracticePool, opts: PracticeOptions = {}): PracticeOdds[] {
  const clock = practiceClock(state);
  if (!clock.pick || clock.pick.ownerRosterId == null) return [];
  return roomOf(state, pool, opts).odds(clock.pick.pickNo, clock.pick.ownerRosterId);
}

export type PracticeTakeResult = { ok: true; state: PracticeState } | { ok: false; why: string };

/** The user's own pick: any player still there, or the next rookie pick. */
export function practiceTake(state: PracticeState, pool: PracticePool, key: string, opts: PracticeOptions = {}): PracticeTakeResult {
  const clock = practiceClock(state);
  if (clock.done || !clock.pick) return { ok: false, why: "The practice draft is over." };
  if (!clock.mine) return { ok: false, why: "It isn't your pick." };
  const room = roomOf(state, pool, opts);
  const why = room.blocked(key);
  if (why) return { ok: false, why };
  const kicker = room.nextKicker();
  const pick: PracticePick = {
    pickNo: clock.pick.pickNo, rosterId: state.setup.myRosterId, key, kicker: kicker && kicker.key === key ? kicker.n : 0, by: "me", place: null, far: false,
  };
  return { ok: true, state: { ...state, picks: [...state.picks, pick] } };
}

/** A replay's real picks by pick number (null: not a replay). */
export function practiceReplayAt(setup: Pick<PracticeSetup, "replay">): Map<number, PracticeReplayPick> | null {
  return setup.replay ? new Map(setup.replay.picks.map((p) => [p.pickNo, p])) : null;
}

export interface PracticeRunOptions extends PracticeOptions {
  /** "one": the next pick, if it is the room's. "mine": every pick up to the user's next. "end": the rest of the
   *  draft (stopping at the user's pick unless the room plays his seat). */
  to: "one" | "mine" | "end";
  /** "room": the room model makes the user's picks too (a whole draft played with nobody at the board). */
  seat?: "user" | "room";
}

/** Plays the room's picks forward. The state comes back as it was when the user is on the clock. */
export function practiceRun(state: PracticeState, pool: PracticePool, opts: PracticeRunOptions): PracticeState {
  const { setup } = state;
  const order = practiceOrder(setup);
  if (state.ended || state.picks.length >= order.length) return state;
  const room = roomOf(state, pool, opts);
  const realAt = practiceReplayAt(setup);
  const picks = [...state.picks];
  let ended = false;
  while (picks.length < order.length) {
    const o = order[picks.length];
    const mine = o.ownerRosterId === setup.myRosterId;
    if (mine && opts.seat !== "room") break;
    const rosterId = o.ownerRosterId ?? o.originalRosterId ?? 0;
    const made = practiceRoomPick(room, o.pickNo, rosterId, realAt?.get(o.pickNo));
    if (!made) { ended = true; break; }
    picks.push(made);
    if (opts.to === "one") break;
  }
  return picks.length === state.picks.length && !ended ? state : { ...state, picks, ended };
}

/**
 * Steps back. "myLast": to the user's last pick, which is on the clock again (with none made, to the start). "one": the
 * last pick alone. A number: that pick and every one after it are undone.
 */
export function practiceBack(state: PracticeState, to: "myLast" | "one" | number): PracticeState {
  let keep: number;
  if (to === "one") keep = Math.max(0, state.picks.length - 1);
  else if (to === "myLast") {
    keep = 0;
    for (let i = state.picks.length - 1; i >= 0; i--) if (state.picks[i].by === "me") { keep = i; break; }
  } else {
    const at = state.picks.findIndex((p) => p.pickNo >= to);
    keep = at < 0 ? state.picks.length : at;
  }
  if (keep === state.picks.length && !state.ended) return state;
  return { ...state, picks: state.picks.slice(0, keep), ended: false };
}

/** The same practice from its first pick, with a new seed when one is given (a new room). */
export const practiceRestart = (state: PracticeState, seed?: number): PracticeState =>
  practiceStart(seed == null ? state.setup : { ...state.setup, seed: seed >>> 0 });

export type PracticeMoveResult = { ok: true; state: PracticeState } | { ok: false; why: string };

/**
 * A pick moved to another team by hand (P4: he trades startup picks "galore"): one still to be made, to any team in the
 * practice, his own included. It is a pick trade like a real startup's own (`setup.trades`), so the board, the grid,
 * who goes before his next pick and the Calculator read it as they read Sleeper's. Back to his last pick or Start over
 * keep it (it is part of the draft, not a pick); moving it back to the team whose column it is undoes it.
 */
export function practiceMovePick(state: PracticeState, pickNo: number, toRosterId: number): PracticeMoveResult {
  const { setup } = state;
  const pick = practiceOrder(setup).find((p) => p.pickNo === pickNo);
  if (!pick) return { ok: false, why: "That pick isn't in this practice." };
  if (state.picks.some((p) => p.pickNo === pickNo)) return { ok: false, why: `Pick ${pick.slot} is made already: only a pick still to come can move.` };
  const teams = new Set(Object.values(setup.seats).map(Number));
  if (!teams.has(toRosterId)) return { ok: false, why: "That team isn't in this practice." };
  const from = pick.originalRosterId;
  if (from == null) return { ok: false, why: `Pick ${pick.slot} has no team.` };
  if (pick.ownerRosterId === toRosterId) return { ok: false, why: `That team holds pick ${pick.slot} already.` };
  const trades = setup.trades.filter((t) => !(t.round === pick.round && t.rosterId === from));
  if (toRosterId !== from) trades.push({ round: pick.round, rosterId: from, ownerId: toRosterId });
  return { ok: true, state: { ...state, setup: { ...setup, trades } } };
}

/** Several picks moved at once (a trade made in the Calculator): all of them, or none with the first refusal. */
export function practiceMovePicks(state: PracticeState, moves: readonly { pickNo: number; toRosterId: number }[]): PracticeMoveResult {
  let at = state;
  for (const m of moves) {
    const r = practiceMovePick(at, m.pickNo, m.toRosterId);
    if (!r.ok) return r;
    at = r.state;
  }
  return { ok: true, state: at };
}

/**
 * The picks made as Sleeper lists a draft's picks, so every startup screen reads a practice as it reads a real one. A
 * rookie pick is a kicker (position "K"): startupClass.ts numbers them in the order taken, as it does a real startup's.
 */
export function practiceSleeperPicks(state: PracticeState, pool: PracticePool, userId = ""): SleeperDraftPick[] {
  const { setup } = state;
  const draftId = practiceDraftId(setup);
  const order = practiceOrder(setup);
  const playerOf = new Map(pool.players.map((p) => [p.key, p]));
  const realAt = practiceReplayAt(setup);
  return state.picks.map((p, i): SleeperDraftPick => {
    const o = order[i];
    const base = {
      pick_id: `${draftId}-${p.pickNo}`, draft_id: draftId, picked_by: p.by === "me" ? userId : "", roster_id: p.rosterId,
      round: o?.round ?? Math.ceil(p.pickNo / setup.teams), draft_slot: o?.draftSlot ?? 0, pick_no: p.pickNo, is_keeper: null,
    };
    if (p.kicker) return { ...base, player_id: `${PRACTICE_PREFIX}k${p.kicker}`, metadata: { first_name: "Kicker", last_name: String(p.kicker), position: "K", team: "" } };
    const player = playerOf.get(p.key);
    // A replay's real pick of somebody the pool doesn't list keeps the name and position he was taken under.
    const other = player ? undefined : realAt?.get(p.pickNo);
    const listed = other && other.key === p.key ? other : undefined;
    const name = (player?.name ?? listed?.name ?? p.key).trim();
    const cut = name.indexOf(" ");
    return {
      ...base, player_id: player?.playerId ?? p.key,
      metadata: {
        first_name: cut < 0 ? name : name.slice(0, cut), last_name: cut < 0 ? "" : name.slice(cut + 1), position: player?.pos ?? listed?.pos ?? "", team: player?.team ?? "",
        ...(player?.rookie ? { years_exp: "0" } : {}),
      },
    };
  });
}

// ── On the Startup Board (P2, 2026-12-12) ────────────────────
// A practice is kept in the browser only (localStorage, one per league): no
// table, nothing sent. It carries the room's pool as it stood when it was
// begun, so the room drafts off the same board after a reload and every pick
// stays a function of the seed and his own picks; the screen's own numbers
// (the blend, tiers, pick values) are today's, as they are for a real startup.

export const PRACTICE_SESSION_VERSION = 1;

export interface PracticeSession {
  v: typeof PRACTICE_SESSION_VERSION;
  state: PracticeState;
  /** The room's pool when the practice was begun. */
  pool: PracticePool;
  /** When he last moved it (P4: the rest of the app follows a practice touched within PRACTICE_FOLLOW_MS). Absent on
   *  one kept before P4: its start stands in. */
  touchedAt?: number;
}

export const practiceSession = (state: PracticeState, pool: PracticePool, touchedAt?: number): PracticeSession =>
  (touchedAt != null ? { v: PRACTICE_SESSION_VERSION, state, pool, touchedAt } : { v: PRACTICE_SESSION_VERSION, state, pool });

/** A session read back from storage, or null when it isn't one (an older shape, another league, a broken write). */
export function readPracticeSession(raw: unknown, leagueId: string | null): PracticeSession | null {
  if (!raw || typeof raw !== "object" || !leagueId) return null;
  const s = raw as Partial<PracticeSession>;
  const setup = s.state?.setup;
  if (s.v !== PRACTICE_SESSION_VERSION || !setup || setup.leagueId !== leagueId) return null;
  if (!Number.isFinite(setup.seed) || !(setup.teams >= 2) || !(setup.rounds >= 1) || !setup.seats || typeof setup.seats !== "object") return null;
  if (!Array.isArray(s.state?.picks) || !Array.isArray(s.pool?.players) || !Array.isArray(s.pool?.kickers)) return null;
  if (!Array.isArray(setup.trades) || !setup.slots || !PRACTICE_VARIANCES.includes(setup.variance)) return null;
  if (setup.board != null && !isRoomBoard(setup.board)) return null;
  if (setup.replay != null && !Array.isArray(setup.replay.picks)) return null;
  return s as PracticeSession;
}

/** His board column in a real startup whose order is set (null: the order isn't set, or he isn't in it). */
export function realSeat(draft: Pick<ListedDraft, "slot_to_roster_id" | "settings"> | null | undefined, myRosterId: number | null): number | null {
  if (!draft || myRosterId == null) return null;
  const teams = Number(draft.settings?.teams) || 0;
  const s2r = draft.slot_to_roster_id ?? {};
  const entries = Object.entries(s2r).filter(([slot, rid]) => Number(slot) >= 1 && Number(slot) <= teams && rid != null);
  if (!teams || entries.length !== teams || new Set(entries.map(([, rid]) => Number(rid))).size !== teams) return null;
  const mine = entries.find(([, rid]) => Number(rid) === myRosterId);
  return mine ? Number(mine[0]) : null;
}

export interface PracticeForLeagueInput {
  seed: number;
  leagueId: string;
  season: string;
  kind: StartupClass;
  slots: RoomSlots;
  /** The league's rosters, and his. */
  rosterIds: readonly number[];
  myRosterId: number;
  /** With no real startup: the league's size, his column, rounds and order, as he sets them. */
  teams: number;
  seat?: number;
  rounds: number;
  reversalRound?: number;
  /** A real startup of the league that hasn't started: its size, rounds, order (when set) and its own pick trades are
   *  the practice's. */
  draft?: ListedDraft | null;
  tradedPicks?: readonly Pick<SleeperTradedPick, "season" | "round" | "roster_id" | "owner_id">[] | null;
  variance?: PracticeVariance;
  board?: RoomBoard;
  startedAt: number;
  /** A replay of `draft`, which is finished: its real picks (practiceReplayPicks). Every pick is then held by the
   *  roster that really made it, whatever Sleeper's list of pick trades says. */
  replay?: PracticeReplay | null;
}

/** The practice of a league: of its real startup when there is one, else of the startup he sets up. */
export function practiceSetupForLeague(input: PracticeForLeagueInput): PracticeSetup {
  const d = input.draft ?? null;
  const teams = (d ? Number(d.settings?.teams) : 0) || input.teams;
  const rounds = (d ? Number(d.settings?.rounds ?? d.rounds) : 0) || input.rounds;
  const season = d ? String(d.season) : input.season;
  const trades: PracticeTrade[] = d
    ? (input.tradedPicks ?? []).filter((t) => String(t.season) === season && Number(t.owner_id) !== Number(t.roster_id))
      .map((t) => ({ round: Number(t.round), rosterId: Number(t.roster_id), ownerId: Number(t.owner_id) }))
    : [];
  const setup = practiceSetup({
    seed: input.seed, leagueId: input.leagueId, season, teams, rounds,
    reversalRound: d ? Number(d.settings?.reversal_round) || 0 : input.reversalRound ?? 0,
    kind: input.kind, slots: input.slots, variance: input.variance, board: input.board,
    rosterIds: input.rosterIds, myRosterId: input.myRosterId, seat: input.seat,
    slotToRoster: d?.slot_to_roster_id ?? null, trades, startedAt: input.startedAt, replay: d ? input.replay : null,
  });
  if (!setup.replay) return setup;
  // A replay: who really made each pick is who holds it.
  const inRoom = new Set(Object.values(setup.seats).map(Number));
  const realAt = practiceReplayAt(setup)!;
  const held = new Map(setup.trades.map((t) => [`${t.round}|${t.rosterId}`, t.ownerId]));
  for (const o of practiceOrder({ ...setup, trades: [] })) {
    const real = realAt.get(o.pickNo);
    if (!real || o.originalRosterId == null || !inRoom.has(real.rosterId)) continue;
    const key = `${o.round}|${o.originalRosterId}`;
    if (real.rosterId === o.originalRosterId) held.delete(key); else held.set(key, real.rosterId);
  }
  return { ...setup, trades: [...held].map(([key, ownerId]) => { const [round, rosterId] = key.split("|").map(Number); return { round, rosterId, ownerId }; }) };
}

/** Where the picks since his last one start: the index after his last pick (0 when he has made none). */
export function practiceSinceMine(picks: readonly Pick<PracticePick, "by">[]): number {
  for (let i = picks.length - 1; i >= 0; i--) if (picks[i].by === "me") return i + 1;
  return 0;
}

/** The room's picks since his last pick (since the start when he has made none), in order. */
export const practiceRoomRun = (state: PracticeState): PracticePick[] => state.picks.slice(practiceSinceMine(state.picks)).filter((p) => p.by === "room");
