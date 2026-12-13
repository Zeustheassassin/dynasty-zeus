// ============================================================
// Does the advice win? (practice draft plan P5, 2026-12-13). Pure.
// ============================================================
// The plan's P5: "The board drafts his seat about 200 times three ways (its
// 'take now' advice, the top of the blend, the market's order) and the teams
// are compared; and a real finished draft replayed with the other teams
// making their real picks (the room model only when their player is gone)."
//
// A trial plays a whole practice startup with nobody at the board: the other
// teams as a practice plays them (practiceDraft.ts: the room model, or in a
// replay their real picks), and the user's seat by one rule at every pick:
//
//   advice   what the Startup Board's first card says (startupAdvice.ts
//            `take`): the forecast is played to his next picks from the draft
//            as it stands, exactly as the board does it, and the best first
//            pick of the plan is taken. Handcuffs and the notes under the
//            cards are not followed: only the card.
//   blend    the top of his blend still there, every pick. What the board
//            said before 12/13.
//   market   the most FantasyCalc values still there, every pick (a rookie
//            pick at FantasyCalc's own price for the slot).
//   room     the best left on the room's own board (where rooms usually take
//            each player). Not shown in the app: the offline check's "draft as
//            the room does".
//   wait     the advice with need switched off (his QB room too): who to
//            take now and who can wait, nothing else. Not shown in the app:
//            the offline check reads the plan and need apart with it.
//   noqb     the advice without his QB room rule (stage Q1, 12/13): the
//            offline check's "before".
//
// The advice reads his QB room (startupAdvice.ts): the established QBs his
// seat holds, the last pick of round 5, his picks left to it, and the age on
// January 1 of the draft's year (`qbAgeOn`; default the row's age).
//
// The same seed is played once a rule, so the three face the same room: the
// room's draw at a pick reads only the seed, the pick number and the draft so
// far, and the drafts differ only as far as his own picks made them.
//
// Each team is then read the way the Report reads a finished startup
// (startupReport.ts): what it took added up on the blend, on his model's side
// and on FantasyCalc's, its best starting lineup by the blend, the starting
// slots left open, its place among the teams.
//
// What it can and cannot show. In a practice room the other teams are played
// by the model the advice forecasts with, so the advice knows its room as well
// as it ever will: a trial there shows what the plan is worth when the
// forecast is right, the most it can be worth. In a replay the other teams
// are the real room; scripts/model/practice-advice-check.ts runs that over
// every past startup on file. And every number here is the board's own value:
// a team that "wins" took more of what the blend likes. Whether the blend is
// right is the grade a season on (startupGrade.ts), not this.
//
// Nothing here reads the network, the clock or storage. playSeat and
// practiceTrial are generators: they hand control back after every forecast,
// so a screen can run a long trial a slice at a time (hooks/usePracticeTrial.ts)
// and a script can run it straight through (runTrial).
// ============================================================

import {
  practiceOrder, practiceReplayAt, practiceRoom, practiceRoomPick,
  type PracticePick, type PracticePool, type PracticeReachModel, type PracticeReplayPick, type PracticeSetup, type PracticeVariance,
} from "./practiceDraft";
import { emptyAdviceTeam, qbRoomDeadline, startupAdvice, type AdviceRow, type AdviceTeam } from "./startupAdvice";
import { roomModelFor, type RoomBoard } from "./startupMarketBoard";
import { startupReport, type ReportPickInput, type ReportRow } from "./startupReport";
import { ROOM_POSITIONS, mulberry32, startupForecast, type RoomPos, type RoomSlots, type RoomTeam, type StartupRoomModel } from "./startupRoom";

export type SeatRule = "advice" | "blend" | "market" | "room" | "wait" | "noqb";
/** The three the app plays. */
export const SEAT_RULES: readonly SeatRule[] = ["advice", "blend", "market"];
/** Times the forecast's window is played at each of his picks in a trial. The board itself plays up to 1,500; a trial
 *  makes thousands of forecasts, and at 400 (the board's own floor for a long window) the advice is a little noisier,
 *  which can only count against it. */
export const TRIAL_SIMS = 400;

/** A board row as a trial reads it: the Startup Board's own row, a saved one, or one an offline check makes. */
export type TrialRow = ReportRow;

export interface TrialOrderPick {
  pickNo: number;
  round: number;
  /** "2.05". */
  slot: string;
  /** Who holds it, and the roster whose board column it is (null: not known). */
  rosterId: number;
  originalRosterId: number | null;
  mine: boolean;
}

/** The draft a trial plays: the room, its pool, and every pick with who holds it. */
export interface TrialDraft {
  pool: PracticePool;
  teams: number;
  slots: RoomSlots;
  variance: PracticeVariance;
  /** The board the room's fitted numbers are of (default: Sleeper's ADP with the market). */
  board?: RoomBoard;
  /** The room model in place of the shipped one (an offline check's, fitted without the startup played). */
  model?: StartupRoomModel;
  reach?: PracticeReachModel;
  order: readonly TrialOrderPick[];
  /** A replay: the other teams' real picks by pick number. */
  replay?: ReadonlyMap<number, PracticeReplayPick> | null;
  /** A player's age on January 1 of the draft's year, for his QB room (default: the row's age). */
  qbAgeOn?: ((row: AdviceRow) => number | null) | null;
}

/** A practice as a trial plays it: its room, its order and pick trades, his seat, and (a replay) the real picks. */
export function trialDraftOf(setup: PracticeSetup, pool: PracticePool): TrialDraft {
  return {
    pool, teams: setup.teams, slots: setup.slots, variance: setup.variance, board: setup.board,
    order: practiceOrder(setup).map((o) => {
      const rosterId = o.ownerRosterId ?? o.originalRosterId ?? 0;
      return { pickNo: o.pickNo, round: o.round, slot: o.slot, rosterId, originalRosterId: o.originalRosterId, mine: rosterId === setup.myRosterId };
    }),
    replay: practiceReplayAt(setup),
  };
}

/** `n` seeds from one: a trial's rooms. */
export function trialSeeds(seed: number, n: number): number[] {
  const rand = mulberry32(seed >>> 0);
  return Array.from({ length: Math.max(0, Math.round(n)) }, () => Math.floor(rand() * 0x1_0000_0000) >>> 0);
}

export interface SeatPlay {
  rule: SeatRule;
  seed: number;
  picks: PracticePick[];
  /** His picks the rule made, and of those (the advice only) how many the plan chose: at the rest it had nothing to
   *  say and the top of the blend was taken. */
  mine: number;
  advised: number;
  /** His picks where the rule took somebody other than the top of his blend still there. */
  off: number;
  /** A replay: picks the room model made because the team's real player was gone. */
  filled: number;
  /** The pool ran out before the last pick. */
  ended: boolean;
}

export interface TrialOptions {
  /** Times the forecast's window is played at each of his picks (default TRIAL_SIMS). */
  sims?: number;
  /** His QB room's step in place of QB_ROOM_STEP (an offline check sizing it). */
  qbStep?: number;
}

type WorkRow = TrialRow & AdviceRow;

/**
 * One whole draft with the user's seat played by `rule`. Hands control back after every forecast (the advice makes one
 * at each of his picks); the play is its return value.
 */
export function* playSeat(draft: TrialDraft, rows: readonly TrialRow[], rule: SeatRule, seed: number, opts: TrialOptions = {}): Generator<undefined, SeatPlay, void> {
  const model = draft.model ?? roomModelFor(draft.board);
  const room = practiceRoom({ seed, pool: draft.pool, teams: draft.teams, slots: draft.slots, variance: draft.variance, model, reach: draft.reach });
  const usualOf = new Map<string, number>();
  for (const p of draft.pool.players) usualOf.set(p.key, p.usual);
  for (const k of draft.pool.kickers) usualOf.set(k.key, k.usual);
  // The board as the draft goes: best blend first, each row marked taken as it is; of the rookie picks only the next.
  const work: WorkRow[] = [...rows].sort((a, b) => a.rank - b.rank).map((r) => ({ ...r, taken: false, open: r.kind !== "pick" }));
  const byKey = new Map(work.map((r) => [r.key, r]));
  const pickRows = work.filter((r) => r.kind === "pick");
  const markPicks = () => {
    const next = room.nextKicker();
    for (const r of pickRows) {
      const n = r.pick?.n ?? 0;
      r.open = !!next && r.key === next.key;
      r.taken = !next || (n > 0 && n < next.n);
    }
  };
  markPicks();
  const rosterIds = [...new Set(draft.order.map((o) => o.rosterId))];
  const takeable = (r: WorkRow): boolean => !r.taken && (r.kind !== "pick" || r.open) && room.blocked(r.key) == null;
  const topOfBlend = (): WorkRow | null => work.find(takeable) ?? null;
  const best = (score: (r: WorkRow) => number): WorkRow | null => {
    let at: WorkRow | null = null, top = -Infinity;
    for (const r of work) { if (!takeable(r)) continue; const s = score(r); if (s > top) { top = s; at = r; } }
    return at;
  };
  const asAdviceTeam = (t: RoomTeam): AdviceTeam => {
    const out = emptyAdviceTeam();
    ROOM_POSITIONS.forEach((pos, i) => { out.counts[pos] = t.counts[i]; });
    out.kickers = t.kickers;
    return out;
  };

  const picks: PracticePick[] = [];
  let mine = 0, advised = 0, off = 0, filled = 0, ended = false;
  for (let i = 0; i < draft.order.length; i++) {
    const o = draft.order[i];
    if (!o.mine) {
      const made = practiceRoomPick(room, o.pickNo, o.rosterId, draft.replay?.get(o.pickNo));
      if (!made) { ended = true; break; }
      if (made.instead != null) filled++;
      picks.push(made);
      const r = byKey.get(made.key);
      if (r) r.taken = true;
      if (made.kicker) markPicks();
      continue;
    }
    let choice: WorkRow | null = null;
    if (rule === "advice" || rule === "wait" || rule === "noqb") {
      const teams = new Map(rosterIds.map((id) => [id, room.team(id)]));
      const nextKicker = room.nextKicker();
      const forecast = startupForecast({
        players: work.filter((r) => r.kind !== "pick" && !r.taken && usualOf.has(r.key))
          .map((r) => ({ key: r.key, name: r.name, pos: r.pos, age: r.age, usual: usualOf.get(r.key)!, blend: r.blend })),
        kickers: nextKicker
          ? draft.pool.kickers.filter((k) => k.n >= nextKicker.n).map((k) => ({ key: k.key, name: k.name, n: k.n, usual: k.usual, blend: byKey.get(k.key)?.blend ?? 0 }))
          : [],
        picks: draft.order.slice(i).map((x) => ({ pickNo: x.pickNo, slot: x.slot, rosterId: x.rosterId, mine: x.mine })),
        teams, teamCount: draft.teams, slots: draft.slots, recent: room.recent(), kickersTaken: room.kickersTaken(), model, sims: opts.sims ?? TRIAL_SIMS,
      });
      if (forecast) {
        const my = asAdviceTeam(teams.get(o.rosterId) ?? room.team(o.rosterId));
        const others = rosterIds.filter((id) => id !== o.rosterId).map((id) => asAdviceTeam(teams.get(id)!));
        const deadline = qbRoomDeadline(draft.teams);
        const qbRoom = rule === "advice" ? {
          held: picks.filter((p) => p.rosterId === o.rosterId).map((p) => p.key), deadline,
          picksLeft: draft.order.slice(i).filter((x) => x.rosterId === o.rosterId && x.pickNo <= deadline).length,
          ageOn: draft.qbAgeOn ?? null, ...(opts.qbStep != null ? { step: opts.qbStep } : {}),
        } : null;
        const take = startupAdvice({ rows: work, forecast, mine: my, others, qbRoom, ...(rule === "wait" ? { needStep: 0 } : {}) })?.take ?? null;
        const row = take != null ? byKey.get(take) ?? null : null;
        if (row && takeable(row)) { choice = row; advised++; }
      }
      yield undefined;
    } else if (rule === "market") {
      const top = best((r) => r.market);
      choice = top && top.market > 0 ? top : null;
    } else if (rule === "room") {
      choice = best((r) => -(usualOf.get(r.key) ?? Infinity));
    }
    const top = topOfBlend();
    choice ??= top;
    if (!choice) { ended = true; break; }
    if (choice !== top) off++;
    const kicker = choice.kind === "pick" ? room.nextKicker()?.n ?? 0 : 0;
    room.apply(o.rosterId, choice.key);
    choice.taken = true;
    if (kicker) markPicks();
    picks.push({ pickNo: o.pickNo, rosterId: o.rosterId, key: choice.key, kicker, by: "me", place: null, far: false });
    mine++;
  }
  return { rule, seed, picks, mine, advised, off, filled, ended };
}

/** Runs a generator of this file straight through. */
export function runTrial<T>(gen: Generator<unknown, T, void>): T {
  for (;;) { const step = gen.next(); if (step.done) return step.value; }
}

// ── A team, as the Report reads it ───────────────────────────

export interface TrialContext {
  /** Every team of the draft. */
  teams: readonly { rosterId: number; name: string }[];
  myRosterId: number;
  /** The league's roster_positions (the starting slots). */
  rosterPositions: readonly string[] | null | undefined;
  /** How much of a veteran's blend is the model's (StartupPool.modelShare). */
  modelShare: number;
}

/** The user's team at the end of one played draft. */
export interface TrialTeam {
  /** What it took, added up on the blend, his model's side and FantasyCalc's. */
  blend: number;
  yours: number;
  market: number;
  /** The sum of its picks' value over the board's par for each pick. */
  over: number;
  /** Its best lineup by the blend in the league's starting slots, and the slots left open. */
  starters: number;
  open: number;
  counts: Record<RoomPos, number>;
  rookiePicks: number;
  picks: number;
  /** Its place among the teams (1 = most). */
  place: { blend: number; starters: number; market: number };
}

/** A played draft's picks as the Report reads picks. */
function reportPicks(picks: readonly PracticePick[], draft: TrialDraft, rows: readonly TrialRow[]): ReportPickInput[] {
  const at = new Map(draft.order.map((o) => [o.pickNo, o]));
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return picks.map((p): ReportPickInput => {
    const o = at.get(p.pickNo);
    const row = byKey.get(p.key);
    const round = o?.round ?? Math.ceil(p.pickNo / Math.max(1, draft.teams));
    return {
      pickNo: p.pickNo, round, slot: o?.slot ?? String(p.pickNo), rosterId: p.rosterId, originalRosterId: o?.originalRosterId ?? null,
      playerId: p.key, name: row?.name ?? p.key, pos: row?.pos ?? "", team: row?.team ?? null,
      kicker: p.kicker ? { n: p.kicker, slot: row?.pick?.slot ?? null } : null,
    };
  });
}

/** The user's team in a played draft (null: his roster made no pick). */
export function trialTeam(picks: readonly PracticePick[], draft: TrialDraft, rows: readonly TrialRow[], ctx: TrialContext): TrialTeam | null {
  const report = startupReport({
    rows, picks: reportPicks(picks, draft, rows), teams: ctx.teams, myRosterIds: new Set([ctx.myRosterId]),
    rosterPositions: ctx.rosterPositions, modelShare: ctx.modelShare,
  });
  const t = report.mine;
  if (!t || t.picks === 0) return null;
  return {
    blend: t.blend, yours: t.yours, market: t.market, over: t.over, starters: t.starters, open: t.open,
    counts: { QB: t.counts.QB ?? 0, RB: t.counts.RB ?? 0, WR: t.counts.WR ?? 0, TE: t.counts.TE ?? 0 },
    rookiePicks: t.rookiePicks.length, picks: t.picks,
    place: { blend: t.rank.blend, starters: t.rank.starters, market: t.rank.market },
  };
}

/**
 * A replay's real draft, every team making its real pick and the user his: the team he really drafted, read on the
 * same board as the played ones. Null when the draft is not a replay. A real kicker that stood for a rookie pick is
 * the next rookie pick of the pool, in the order taken.
 */
export function trialRealTeam(draft: TrialDraft, rows: readonly TrialRow[], ctx: TrialContext): TrialTeam | null {
  if (!draft.replay) return null;
  const kickers = [...draft.pool.kickers].sort((a, b) => a.n - b.n);
  let k = 0;
  const picks: PracticePick[] = [];
  for (const o of draft.order) {
    const real = draft.replay.get(o.pickNo);
    if (!real) continue;
    const kicker = real.take === "kicker" ? kickers[k++] ?? null : null;
    if (real.take === "kicker" && !kicker) continue;
    picks.push({ pickNo: o.pickNo, rosterId: real.rosterId, key: kicker ? kicker.key : real.key, kicker: kicker ? kicker.n : 0, by: "room", place: null, far: false, real: true });
  }
  return trialTeam(picks, draft, rows, ctx);
}

// ── Many rooms ───────────────────────────────────────────────

/** One room played once a rule. */
export interface TrialRoom {
  seed: number;
  teams: Partial<Record<SeatRule, TrialTeam>>;
  /** His picks the advice chose ÷ his picks, in the advice's play (null: the advice wasn't played). */
  advised: number | null;
  /** The share of his picks where the advice took somebody other than the top of his blend still there. */
  off: number | null;
  /** A replay: picks the room model made in the advice's play (the first rule's when the advice wasn't played). */
  filled: number;
}

export interface TrialInput extends TrialOptions {
  draft: TrialDraft;
  rows: readonly TrialRow[];
  ctx: TrialContext;
  /** One room a seed (trialSeeds). */
  seeds: readonly number[];
  rules?: readonly SeatRule[];
}

export interface TrialProgress {
  /** Rooms finished, of how many. */
  done: number;
  of: number;
  /** The rooms finished so far (the same list every time, growing). */
  rooms: readonly TrialRoom[];
}

/** Every seed played once a rule. Hands control back after every forecast and every finished room. */
export function* practiceTrial(input: TrialInput): Generator<TrialProgress, TrialRoom[], void> {
  const rules = input.rules ?? SEAT_RULES;
  const rooms: TrialRoom[] = [];
  const progress = (): TrialProgress => ({ done: rooms.length, of: input.seeds.length, rooms });
  for (const seed of input.seeds) {
    const room: TrialRoom = { seed, teams: {}, advised: null, off: null, filled: 0 };
    for (let at = 0; at < rules.length; at++) {
      const rule = rules[at];
      const gen = playSeat(input.draft, input.rows, rule, seed, input);
      let step = gen.next();
      while (!step.done) { yield progress(); step = gen.next(); }
      const play = step.value;
      const team = trialTeam(play.picks, input.draft, input.rows, input.ctx);
      if (team) room.teams[rule] = team;
      if (rule === "advice") {
        room.advised = play.mine > 0 ? play.advised / play.mine : null;
        room.off = play.mine > 0 ? play.off / play.mine : null;
        room.filled = play.filled;
      }
      else if (at === 0) room.filled = play.filled;
    }
    rooms.push(room);
    yield progress();
  }
  return rooms;
}

/** One rule against another over the same rooms. */
export interface TrialPaired {
  /** The average of this rule's number less the other's, room by room. */
  diff: number;
  /** How far that average could be off by chance (one standard error; null under two rooms). */
  se: number | null;
  /** The share of rooms where this rule's number was the higher. */
  better: number;
}

/** A rule over every room it was played in. */
export interface TrialLine {
  rule: SeatRule;
  rooms: number;
  /** Averages. */
  blend: number;
  yours: number;
  market: number;
  over: number;
  starters: number;
  open: number;
  counts: Record<RoomPos, number>;
  rookiePicks: number;
  place: { blend: number; starters: number; market: number };
  /** Against the base rule (null for the base itself, or with no room both were played in). */
  vs: { blend: TrialPaired; starters: TrialPaired; market: TrialPaired } | null;
}

const meanOf = (xs: readonly number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

function paired(a: readonly number[], b: readonly number[]): TrialPaired {
  const d = a.map((x, i) => x - b[i]);
  const m = meanOf(d);
  const n = d.length;
  const variance = n > 1 ? d.reduce((s, x) => s + (x - m) ** 2, 0) / (n - 1) : 0;
  return { diff: m, se: n > 1 ? Math.sqrt(variance / n) : null, better: n ? d.filter((x) => x > 0).length / n : 0 };
}

/** Whether a paired difference stands clear of chance: two standard errors from nothing. */
export const trialClear = (p: TrialPaired): boolean => p.se != null && Math.abs(p.diff) > 2 * p.se && p.diff !== 0;

/** The rooms as one line a rule, each set against `base` (the top of the blend) room by room. */
export function trialSummary(rooms: readonly TrialRoom[], rules: readonly SeatRule[] = SEAT_RULES, base: SeatRule = "blend"): TrialLine[] {
  return rules.map((rule): TrialLine => {
    const ts = rooms.map((r) => r.teams[rule]).filter((t): t is TrialTeam => !!t);
    const avg = (f: (t: TrialTeam) => number) => meanOf(ts.map(f));
    const both = rooms.filter((r) => r.teams[rule] && r.teams[base]);
    const versus = (f: (t: TrialTeam) => number) => paired(both.map((r) => f(r.teams[rule]!)), both.map((r) => f(r.teams[base]!)));
    return {
      rule, rooms: ts.length,
      blend: avg((t) => t.blend), yours: avg((t) => t.yours), market: avg((t) => t.market), over: avg((t) => t.over),
      starters: avg((t) => t.starters), open: avg((t) => t.open),
      counts: { QB: avg((t) => t.counts.QB), RB: avg((t) => t.counts.RB), WR: avg((t) => t.counts.WR), TE: avg((t) => t.counts.TE) },
      rookiePicks: avg((t) => t.rookiePicks),
      place: { blend: avg((t) => t.place.blend), starters: avg((t) => t.place.starters), market: avg((t) => t.place.market) },
      vs: rule === base || both.length === 0 ? null : { blend: versus((t) => t.blend), starters: versus((t) => t.starters), market: versus((t) => t.market) },
    };
  });
}
