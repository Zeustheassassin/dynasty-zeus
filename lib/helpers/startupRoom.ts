// ============================================================
// Who goes before my next pick (startup draft plan S9, 2026-12-10). Pure.
// ============================================================
// The user, 12/10: "Will the draftboard be able to make guesses as to who will
// be picked bettween selections based on team needs Teams apparent direction
// etc. SO it can help me make educated decisions on who i should pick when."
// And on whose board the room drafts from: "the users would be using Fantasy
// Calc or Keep Trade cut Values while i use blend ... You would have to
// essentially say based on what the average human does this is what would
// happen. Because no one will have my blended rankings".
//
// So two boards are kept apart here:
//
//   the room's   where rooms usually take each player (startupPicks.ts
//                roomOrder: Sleeper's ADP mixed with the market's order). The
//                teams picking between the user's picks draft from it, never
//                from his blend.
//   his          the blend (startupPool.ts). What is left when his pick comes
//                is read on it.
//
// A pick of the room (roomWeights): of the players still there, the room's
// board says how likely each is (the best left most often, the next less, and
// so on: a wider spread deeper in the draft), and the team picking moves it:
//
//   need     how many of the position the team has taken against the league's
//            starting slots (a team with no quarterback in a Superflex league
//            takes one far more often than a team with three).
//   lean     the age of what the team has taken so far against the usual age
//            of the position: a team drafting old keeps taking older players.
//            (For the rookie picks a kicker stands for, the lean measured
//            near nothing: what moves them is how many the team holds.)
//   a run    how many of the last picks were the same position.
//   a slide  how far past his usual pick a player has already fallen. Tried
//            and NOT kept (`late` is 0): on 12/10 its fitted number swung
//            between startups (+0.08 to -0.47 across the five folds) and it
//            lost on startups it wasn't fitted on, with one number, with one
//            per kind of board, and capped. The fit tries it again each run.
//
// Every number is fitted on the user's own past Superflex startups
// (scripts/model/fit-startup-room.ts writes models/startupRoom.json; his own
// picks are left out of the fit, the room is everybody else).
//
// The forecast (startupForecast) plays the picks between now and the user's
// pick after next many times over. From that:
//   there    the chance each player is still there at his next pick.
//   plans    for each of the best on his board: take him now, and what is the
//            best of the board likely still there at the pick after. The plan
//            with the most value over the two picks is the one to take now; a
//            player near the top of his board who is likely to last is the one
//            that can wait.
//   teams    who picks between, what each has, and what each is likely to take.
// ============================================================

import roomJson from "./models/startupRoom.json";

export const ROOM_POSITIONS = ["QB", "RB", "WR", "TE"] as const;
export type RoomPos = (typeof ROOM_POSITIONS)[number];
/** A candidate's position code: 0–3 as ROOM_POSITIONS, PICK_CODE for a rookie pick (a kicker). */
export const PICK_CODE = 4;
/** How many of the last picks a run is read over. */
export const RUN_WINDOW = 6;

/** Need buckets: the team's count of the position less the league's starting slots for it, clamped to these. */
export const NEED_RANGE: Readonly<Record<RoomPos, readonly [number, number]>> = { QB: [-2, 2], RB: [-2, 4], WR: [-2, 4], TE: [-1, 2] };

export interface StartupRoomModel {
  /** The share of Sleeper's ADP in the room's board (the rest: the market's order). Read by startupPicks.ts roomOrder. */
  adpShare: number;
  /** How many of the best left a pick chooses among: reach[0] + reach[1] × √pick. */
  reach: [number, number];
  /** The share of picks that take a player further down the board than that: the play gives them to nobody. */
  outside: number;
  /** The spread grows as pick^depthPower. */
  depthPower: number;
  /** utility = rank × (place among those left − 1) ÷ pick^depthPower + logRank × ln(place). */
  rank: number;
  logRank: number;
  /** By position, one number a need bucket (NEED_RANGE: lowest first). */
  need: Record<RoomPos, number[]>;
  /** × the share of the last RUN_WINDOW picks that were the position. */
  run: number;
  /** × the team's lean (years older than usual) × the player's years over his position's usual age. */
  age: number;
  /** The usual age of a drafted player by position. */
  posAge: Record<RoomPos, number>;
  /** × the picks a player has slid past where the room usually takes him ÷ pick^depthPower. */
  late: number;
  /** A rookie pick (kicker): a constant, × (the team's kickers − the room's a team), × the team's lean. */
  pick: { base: number; have: number; lean: number };
  /** What it was fitted on. */
  fitted: { at: string; drafts: number; picks: number };
}

export const STARTUP_ROOM_MODEL = roomJson as unknown as StartupRoomModel;

// ── A team, and what moves its pick ──────────────────────────

export interface RoomSlots { QB: number; RB: number; WR: number; TE: number }

/** The league's starting slots a position fills on its own: a Superflex slot counts as a quarterback's. */
export function roomSlots(rosterPositions: readonly string[] | null | undefined): RoomSlots {
  const n = (slot: string) => (rosterPositions ?? []).filter((s) => s === slot).length;
  return { QB: n("QB") + n("SUPER_FLEX"), RB: n("RB"), WR: n("WR"), TE: n("TE") };
}

/** What a team has taken so far. */
export interface RoomTeam {
  /** Players by position, as ROOM_POSITIONS. */
  counts: [number, number, number, number];
  /** Kickers that stand for rookie picks. */
  kickers: number;
  /** Σ (age − the position's usual age) over its players with a known age, and how many. */
  ageOver: number;
  aged: number;
}

export const emptyRoomTeam = (): RoomTeam => ({ counts: [0, 0, 0, 0], kickers: 0, ageOver: 0, aged: 0 });

export const roomPosCode = (pos: string | null | undefined): number => (ROOM_POSITIONS as readonly string[]).indexOf(pos ?? "");

/** A player's years over the usual age of his position (0 with no age). */
export function ageOver(model: Pick<StartupRoomModel, "posAge">, pos: number, age: number | null | undefined): number {
  return age != null && Number.isFinite(age) && pos >= 0 && pos < 4 ? age - model.posAge[ROOM_POSITIONS[pos]] : 0;
}

/** A team's lean: how many years older than usual its players run, pulled towards 0 while it has few. */
export const teamLean = (t: Pick<RoomTeam, "ageOver" | "aged">): number => t.ageOver / (t.aged + 1);

/** The need bucket of a position for a team: 0 = the furthest short. */
export function needBucket(pos: RoomPos, count: number, slots: number): number {
  const [lo, hi] = NEED_RANGE[pos];
  return Math.min(hi, Math.max(lo, count - slots)) - lo;
}

/** Puts one more player (or kicker pick) on a team. */
export function addToRoomTeam(model: Pick<StartupRoomModel, "posAge">, team: RoomTeam, pos: number, age: number | null | undefined): void {
  if (pos === PICK_CODE) { team.kickers++; return; }
  if (pos < 0 || pos > 3) return;
  team.counts[pos]++;
  if (age != null && Number.isFinite(age)) { team.ageOver += ageOver(model, pos, age); team.aged++; }
}

/** What moves one pick, whoever the candidate: the pick, the team making it, and the room around it. */
export interface RoomPickContext {
  pickNo: number;
  team: RoomTeam;
  slots: RoomSlots;
  /** Kickers taken by the whole room ÷ its teams. */
  kickersPerTeam: number;
  /** The share of the last RUN_WINDOW picks at each position (ROOM_POSITIONS order). */
  runShare: readonly number[];
}

/** A candidate as a pick weighs him: his position code, his years over the position's usual age, and (a player) the
 *  pick where the room usually takes him. */
export interface RoomCandidate { pos: number; ageOver: number; usual?: number }

/** How far past his usual pick a player has slid, in the unit the room's spread grows in (0 while he isn't due). */
export const slide = (pickNo: number, usual: number | undefined, depthPower: number): number =>
  usual != null && pickNo > usual ? (pickNo - usual) / Math.pow(pickNo, depthPower) : 0;

/** The names of the model's numbers as one list, in the order roomFeatures gives them (the fit's columns). */
export function roomFeatureNames(): string[] {
  const out = ["rank", "logRank"];
  for (const pos of ROOM_POSITIONS) { const [lo, hi] = NEED_RANGE[pos]; for (let d = lo; d <= hi; d++) out.push(`need:${pos}:${d}`); }
  out.push("run", "age", "pick", "pick:have", "pick:lean", "late");
  return out;
}

/** One candidate's row of the fit: utility = these × the model's numbers (roomVector). */
export function roomFeatures(ctx: RoomPickContext, cand: RoomCandidate, place: number, depthPower: number): number[] {
  const out: number[] = [(place - 1) / Math.pow(ctx.pickNo, depthPower), Math.log(place)];
  for (let p = 0; p < 4; p++) {
    const pos = ROOM_POSITIONS[p];
    const [lo, hi] = NEED_RANGE[pos];
    const at = cand.pos === p ? needBucket(pos, ctx.team.counts[p], ctx.slots[pos]) : -1;
    for (let b = 0; b <= hi - lo; b++) out.push(b === at ? 1 : 0);
  }
  const isPick = cand.pos === PICK_CODE;
  const lean = teamLean(ctx.team);
  out.push(
    !isPick && cand.pos >= 0 ? ctx.runShare[cand.pos] ?? 0 : 0,
    isPick ? 0 : lean * cand.ageOver,
    isPick ? 1 : 0,
    isPick ? ctx.team.kickers - ctx.kickersPerTeam : 0,
    isPick ? lean : 0,
    isPick ? 0 : slide(ctx.pickNo, cand.usual, depthPower),
  );
  return out;
}

/** The model's numbers in roomFeatureNames' order. */
export function roomVector(model: StartupRoomModel): number[] {
  const out = [model.rank, model.logRank];
  for (const pos of ROOM_POSITIONS) out.push(...model.need[pos]);
  out.push(model.run, model.age, model.pick.base, model.pick.have, model.pick.lean, model.late);
  return out;
}

/** The other way: a fitted list of numbers as a model. */
export function roomModelFromVector(theta: readonly number[], rest: Omit<StartupRoomModel, "rank" | "logRank" | "need" | "run" | "age" | "pick" | "late">): StartupRoomModel {
  let i = 0;
  const rank = theta[i++], logRank = theta[i++];
  const need = {} as Record<RoomPos, number[]>;
  for (const pos of ROOM_POSITIONS) { const [lo, hi] = NEED_RANGE[pos]; need[pos] = theta.slice(i, i + hi - lo + 1); i += hi - lo + 1; }
  const run = theta[i++], age = theta[i++];
  const pick = { base: theta[i++], have: theta[i++], lean: theta[i++] };
  const late = theta[i++] ?? 0;
  return { ...rest, rank, logRank, need, run, age, pick, late };
}

/** How many of the best left a pick at `pickNo` chooses among. */
export const roomReach = (model: Pick<StartupRoomModel, "reach">, pickNo: number): number =>
  Math.max(8, Math.round(model.reach[0] + model.reach[1] * Math.sqrt(Math.max(1, pickNo))));

/** The part of a candidate's utility that is the same for every candidate of his position at this pick. */
function positionTerms(model: StartupRoomModel, ctx: RoomPickContext, into: Float64Array): void {
  for (let p = 0; p < 4; p++) {
    const pos = ROOM_POSITIONS[p];
    into[p] = model.need[pos][needBucket(pos, ctx.team.counts[p], ctx.slots[pos])] + model.run * (ctx.runShare[p] ?? 0);
  }
  into[PICK_CODE] = model.pick.base + model.pick.have * (ctx.team.kickers - ctx.kickersPerTeam) + model.pick.lean * teamLean(ctx.team);
}

/** One candidate's utility at a pick (the sum the simulation works with; roomFeatures × roomVector gives the same). */
export function roomUtility(model: StartupRoomModel, ctx: RoomPickContext, cand: RoomCandidate, place: number): number {
  const terms = new Float64Array(5);
  positionTerms(model, ctx, terms);
  const base = model.rank * (place - 1) / Math.pow(ctx.pickNo, model.depthPower) + model.logRank * Math.log(place);
  if (cand.pos === PICK_CODE) return base + terms[PICK_CODE];
  return base + (cand.pos >= 0 ? terms[cand.pos] : 0) + model.age * teamLean(ctx.team) * cand.ageOver + model.late * slide(ctx.pickNo, cand.usual, model.depthPower);
}

// ── One pick, as weights ─────────────────────────────────────
// The forecast below plays picks by the thousand on its own arrays. A practice draft (practiceDraft.ts) plays one pick
// at a time and needs the same pick as a list of weights it can draw from; these give it, on the same sums.

/**
 * Those left in the order a pick reads them: the players as given (the room's order, best first) with the next kicker
 * pick ahead of the first player the room usually takes no earlier than it (last when every player goes earlier).
 */
export function roomLine<T extends { usual: number }>(players: readonly T[], kicker: T | null | undefined): T[] {
  if (!kicker) return [...players];
  const at = players.findIndex((p) => kicker.usual <= p.usual);
  return at < 0 ? [...players, kicker] : [...players.slice(0, at), kicker, ...players.slice(at)];
}

/**
 * One pick of the room as weights: `line` is those left as the pick reads them (roomLine), and the first `count` of
 * them (the pick's reach unless given) each get e^utility, the fitted choice model itself. The chance of each is his
 * weight over the sum.
 */
export function roomPickWeights(model: StartupRoomModel, ctx: RoomPickContext, line: readonly RoomCandidate[], count: number = roomReach(model, ctx.pickNo)): number[] {
  const terms = new Float64Array(5);
  positionTerms(model, ctx, terms);
  const depth = Math.pow(ctx.pickNo, model.depthPower);
  const ageK = model.age * teamLean(ctx.team);
  const n = Math.max(0, Math.min(Math.floor(count), line.length));
  const out = new Array<number>(n);
  for (let j = 0; j < n; j++) {
    const c = line[j], place = j + 1;
    const base = model.rank * (place - 1) / depth + model.logRank * Math.log(place);
    out[j] = Math.exp(c.pos === PICK_CODE
      ? base + terms[PICK_CODE]
      : base + (c.pos >= 0 ? terms[c.pos] : 0) + ageK * c.ageOver + model.late * slide(ctx.pickNo, c.usual, model.depthPower));
  }
  return out;
}

/** What the team picking adds to a candidate's utility, his place on the board aside: its need at his position, a
 *  run, its lean against his age; for a rookie pick, the kickers it holds. */
export function roomTeamUtility(model: StartupRoomModel, ctx: RoomPickContext, cand: RoomCandidate): number {
  const terms = new Float64Array(5);
  positionTerms(model, ctx, terms);
  if (cand.pos === PICK_CODE) return terms[PICK_CODE];
  return (cand.pos >= 0 ? terms[cand.pos] : 0) + model.age * teamLean(ctx.team) * cand.ageOver;
}

// ── The forecast ─────────────────────────────────────────────

export interface ForecastPlayer {
  key: string;
  name: string;
  /** QB / RB / WR / TE. */
  pos: string;
  age: number | null;
  /** Where the room usually takes him (roomOrder). */
  usual: number;
  /** His value on the user's board. */
  blend: number;
}

export interface ForecastKicker {
  key: string;
  name: string;
  /** Which kicker (1 = the first taken). Only the lowest still there can be taken. */
  n: number;
  usual: number;
  blend: number;
}

export interface ForecastWindowPick {
  pickNo: number;
  slot: string;
  /** Who holds it (null: unknown; read as a team that has taken nothing). */
  rosterId: number | null;
  mine: boolean;
}

export interface StartupForecastInput {
  /** Everyone still there (not the picks). */
  players: readonly ForecastPlayer[];
  /** The rookie picks still there (a kicker startup), any order. */
  kickers?: readonly ForecastKicker[];
  /** Every pick still to make, in order, the user's marked. */
  picks: readonly ForecastWindowPick[];
  /** What each roster has taken so far (roomTeamsFromPicks). */
  teams: ReadonlyMap<number, RoomTeam>;
  /** How many teams draft. */
  teamCount: number;
  slots: RoomSlots;
  /** The positions of the picks made so far, oldest first ("PICK" for a kicker that is a rookie pick): the last
   *  RUN_WINDOW are read. */
  recent?: readonly string[];
  /** Kickers taken as rookie picks so far, by the whole room. */
  kickersTaken?: number;
  model?: StartupRoomModel;
  /** How many of the user's best are given a plan. */
  planCount?: number;
  /** Times the window is played (default: FORECAST_SIMS, fewer for a long window). */
  sims?: number;
  seed?: number;
}

export interface ForecastPlan {
  key: string;
  name: string;
  pos: string;
  blend: number;
  /** The chance he is still there when the user's pick comes (1 when the user is on the clock). */
  there: number;
  /** If the user passes on him: the chance the room takes him before the pick after. Null with no pick after. */
  gone: number | null;
  /** The best of the board likely left at the pick after, if he is taken now (its value, averaged). */
  later: number | null;
  /** blend + later. */
  total: number | null;
  /** The best plan's total less this one's (0 for the best). */
  behind: number | null;
}

export interface ForecastLikely { key: string; name: string; pos: string; chance: number }

export interface ForecastTeam {
  rosterId: number | null;
  /** Its picks in the window. */
  picks: { pickNo: number; slot: string }[];
  /** Before the user's next pick (false: between that pick and the one after). */
  before: boolean;
  counts: Record<RoomPos, number>;
  kickers: number;
  /** Years older (+) or younger (−) than usual its players run. */
  lean: number;
  /** What its first pick of the window takes, by position ("PICK": a rookie pick), likeliest first. */
  takes: { pos: string; chance: number }[];
  /** Who that pick most likely takes. */
  likely: ForecastLikely[];
}

export interface StartupForecast {
  onClock: boolean;
  /** The user's next pick, and the one after (null: it is his last). */
  mine: { pickNo: number; slot: string };
  next: { pickNo: number; slot: string } | null;
  /** The room's picks before `mine`, and between `mine` and `next`. */
  before: number;
  between: number;
  /** By key: the chance he is there at `mine`, and at `next` if the user doesn't take him (null with no `next`). */
  there: Map<string, { mine: number; next: number | null }>;
  /** The best of the user's board, in its order. */
  plans: ForecastPlan[];
  /** The plan with the most value over the two picks (null with no `next`). */
  take: string | null;
  /** The teams picking in the window, in pick order. */
  teams: ForecastTeam[];
  sims: number;
}

export const FORECAST_SIMS = 1500;
export const FORECAST_MIN_SIMS = 400;
/** Plays × picks × candidates a forecast may cost (about a tenth of a second in a browser). */
const FORECAST_WORK = 4_500_000;
export const FORECAST_PLANS = 8;
/** The window is not played past this many picks (a user with no pick for rounds): nothing is forecast then. */
export const FORECAST_MAX_WINDOW = 64;
const LIKELY_SHOWN = 3;

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Each roster's team so far, the positions taken in order and the kickers taken, from the picks made. `kickerPick`
 *  says whether a kicker stands for a rookie pick in this startup. */
export function roomTeamsFromPicks(
  picks: readonly { pickNo: number; rosterId: number | null; pos: string; age: number | null }[],
  kickerPick: boolean, model: StartupRoomModel = STARTUP_ROOM_MODEL,
): { teams: Map<number, RoomTeam>; recent: string[]; kickersTaken: number } {
  const teams = new Map<number, RoomTeam>();
  const recent: string[] = [];
  let kickersTaken = 0;
  for (const p of [...picks].sort((a, b) => a.pickNo - b.pickNo)) {
    const isPick = kickerPick && p.pos === "K";
    const code = isPick ? PICK_CODE : roomPosCode(p.pos);
    recent.push(isPick ? "PICK" : p.pos);
    if (isPick) kickersTaken++;
    if (p.rosterId == null) continue;
    let t = teams.get(p.rosterId);
    if (!t) teams.set(p.rosterId, (t = emptyRoomTeam()));
    addToRoomTeam(model, t, code, p.age);
  }
  return { teams, recent, kickersTaken };
}

/**
 * Plays the picks from now to the user's pick after next. Null when the user has no pick left, or his next one is
 * further off than FORECAST_MAX_WINDOW.
 */
export function startupForecast(input: StartupForecastInput): StartupForecast | null {
  const model = input.model ?? STARTUP_ROOM_MODEL;
  const order = [...input.picks].sort((a, b) => a.pickNo - b.pickNo);
  const i1 = order.findIndex((p) => p.mine);
  if (i1 < 0) return null;
  let i2 = -1;
  for (let i = i1 + 1; i < order.length; i++) if (order[i].mine) { i2 = i; break; }
  // The window: every pick from now to the one before the user's pick after next (to his next pick alone when it is
  // his last, or the one after is too far off to play).
  const hasNext = i2 > 0 && i2 <= FORECAST_MAX_WINDOW;
  if (i1 > FORECAST_MAX_WINDOW) return null;
  const window = order.slice(0, hasNext ? i2 : i1 + 1);
  const W = window.length;

  // The room's candidates: the players in the room's order, and the kicker picks in theirs.
  const ps = [...input.players].sort((a, b) => a.usual - b.usual || a.key.localeCompare(b.key));
  const N = ps.length;
  const pos = new Int8Array(N), over = new Float64Array(N), usual = new Float64Array(N);
  ps.forEach((p, i) => { pos[i] = roomPosCode(p.pos); over[i] = ageOver(model, pos[i], p.age); usual[i] = p.usual; });
  const ks = [...(input.kickers ?? [])].sort((a, b) => a.n - b.n);
  const K = ks.length;

  // Teams: one index a roster in the window (a pick nobody is known to hold gets a team of its own).
  const teamIds: (number | null)[] = [];
  const teamOf = new Int32Array(W);
  window.forEach((p, w) => {
    let t = p.rosterId == null ? -1 : teamIds.indexOf(p.rosterId);
    if (t < 0) { teamIds.push(p.rosterId); t = teamIds.length - 1; }
    teamOf[w] = t;
  });
  const T = teamIds.length;
  const team0 = teamIds.map((id) => (id != null ? input.teams.get(id) : undefined) ?? emptyRoomTeam());
  const slots = input.slots;
  const recent0 = (input.recent ?? []).slice(-RUN_WINDOW).map((p) => (p === "PICK" ? PICK_CODE : roomPosCode(p)));
  const kTaken0 = Math.max(0, input.kickersTaken ?? 0);
  const teamCount = Math.max(1, input.teamCount);

  // How many times the window is played: as many as FORECAST_SIMS, fewer for a long window deep in the draft (each
  // plan plays the picks after the user's again, over a reach that grows with the pick), never under FORECAST_MIN_SIMS.
  const planCount = Math.max(1, input.planCount ?? FORECAST_PLANS);
  const work = (i1 + (hasNext ? (W - i1 - 1) * (1 + planCount) : 0)) * roomReach(model, window[W - 1].pickNo);
  const sims = Math.max(100, Math.round(input.sims ?? Math.min(FORECAST_SIMS, Math.max(FORECAST_MIN_SIMS, FORECAST_WORK / Math.max(1, work)))));

  // One played window's state.
  const alive = new Uint8Array(N);
  const counts = new Int16Array(T * 4), kick = new Int16Array(T), aged = new Int16Array(T);
  const ageSum = new Float64Array(T);
  const recent = new Int8Array(RUN_WINDOW);
  let recentN = 0, first = 0, kNext = 0;
  const reset = () => {
    alive.fill(1); first = 0; kNext = 0;
    for (let t = 0; t < T; t++) {
      const s = team0[t];
      counts[t * 4] = s.counts[0]; counts[t * 4 + 1] = s.counts[1]; counts[t * 4 + 2] = s.counts[2]; counts[t * 4 + 3] = s.counts[3];
      kick[t] = s.kickers; aged[t] = s.aged; ageSum[t] = s.ageOver;
    }
    recentN = recent0.length;
    for (let i = 0; i < recentN; i++) recent[i] = recent0[i];
  };
  const pushRecent = (code: number) => {
    if (recentN < RUN_WINDOW) recent[recentN++] = code;
    else { for (let i = 1; i < RUN_WINDOW; i++) recent[i - 1] = recent[i]; recent[RUN_WINDOW - 1] = code; }
  };
  /** Applies a pick: `choice` is a player's index, KICKER for the next kicker pick, NONE for nothing. */
  const NONE = -1, KICKER = -2;
  const apply = (w: number, choice: number) => {
    if (choice === NONE) return;
    const t = teamOf[w];
    if (choice === KICKER) { kick[t]++; kNext++; pushRecent(PICK_CODE); return; }
    alive[choice] = 0;
    const p = pos[choice];
    if (p >= 0) { counts[t * 4 + p]++; if (ps[choice].age != null) { ageSum[t] += over[choice]; aged[t]++; } }
    pushRecent(p);
  };

  const terms = new Float64Array(5), runShare = new Float64Array(4);
  const maxReach = roomReach(model, window[W - 1].pickNo) + 1;
  const logPlace = new Float64Array(maxReach + 2);
  for (let i = 1; i < logPlace.length; i++) logPlace[i] = Math.log(i);
  const candIdx = new Int32Array(maxReach), candW = new Float64Array(maxReach);
  /** Draws the room's pick at window place w from the state. `skip`: a player the user holds (never drawn). */
  const draw = (w: number, rand: () => number, skip: number): number => {
    const pickNo = window[w].pickNo;
    const t = teamOf[w];
    const reach = roomReach(model, pickNo);
    runShare.fill(0);
    for (let i = 0; i < recentN; i++) if (recent[i] >= 0 && recent[i] < 4) runShare[recent[i]] += 1 / RUN_WINDOW;
    const lean = ageSum[t] / (aged[t] + 1);
    for (let p = 0; p < 4; p++) {
      const name = ROOM_POSITIONS[p];
      terms[p] = model.need[name][needBucket(name, counts[t * 4 + p], slots[name])] + model.run * runShare[p];
    }
    terms[PICK_CODE] = model.pick.base + model.pick.have * (kick[t] - (kTaken0 + kNext) / teamCount) + model.pick.lean * lean;
    const depth = Math.pow(pickNo, model.depthPower);
    const ageK = model.age * lean;
    const lateK = model.late / depth;
    const kicker = kNext < K ? ks[kNext] : null;
    while (first < N && !alive[first]) first++;
    let n = 0, total = 0, place = 0, kickerDone = kicker == null;
    for (let i = first; i < N && n < reach; i++) {
      if (!alive[i] || i === skip) continue;
      if (!kickerDone && kicker!.usual <= usual[i]) {
        place++;
        const wk = Math.exp(model.rank * (place - 1) / depth + model.logRank * logPlace[place] + terms[PICK_CODE]);
        candIdx[n] = KICKER; candW[n++] = wk; total += wk;
        kickerDone = true;
        if (n >= reach) break;
      }
      place++;
      const p = pos[i];
      const wt = Math.exp(model.rank * (place - 1) / depth + model.logRank * logPlace[place] + (p >= 0 ? terms[p] : 0) + ageK * over[i]
        + (pickNo > usual[i] ? lateK * (pickNo - usual[i]) : 0));
      candIdx[n] = i; candW[n++] = wt; total += wt;
    }
    if (!kickerDone && n < reach) {
      place++;
      const wk = Math.exp(model.rank * (place - 1) / depth + model.logRank * logPlace[place] + terms[PICK_CODE]);
      candIdx[n] = KICKER; candW[n++] = wk; total += wk;
    }
    if (n === 0 || !(total > 0)) return NONE;
    // A pick now and then goes further down the board than the reach: nobody watched here goes.
    if (rand() < model.outside) return NONE;
    let x = rand() * total;
    for (let j = 0; j < n; j++) { x -= candW[j]; if (x <= 0) return candIdx[j]; }
    return candIdx[n - 1];
  };

  // The user's board: the players best first, and each kicker pick's value.
  const mineOrder = ps.map((_, i) => i).sort((a, b) => ps[b].blend - ps[a].blend || a - b);
  const kBlend = ks.map((k) => k.blend);
  /** The best of the user's board still there, `skip` aside. */
  const bestLeft = (skip: number): number => {
    let v = kNext < K ? kBlend[kNext] : 0;
    for (const i of mineOrder) { if (alive[i] && i !== skip) { if (ps[i].blend > v) v = ps[i].blend; break; } }
    return v;
  };

  // The plans: the user's best that can be taken now (of the kicker picks, the next one only).
  type Cand = { idx: number; key: string; name: string; pos: string; blend: number };
  const cands: Cand[] = [
    ...mineOrder.slice(0, planCount).map((i) => ({ idx: i, key: ps[i].key, name: ps[i].name, pos: ps[i].pos, blend: ps[i].blend })),
    ...(K > 0 ? [{ idx: KICKER, key: ks[0].key, name: ks[0].name, pos: "PICK", blend: ks[0].blend }] : []),
  ].sort((a, b) => b.blend - a.blend).slice(0, planCount);

  // Tallies.
  const thereMine = new Float64Array(N), thereNext = new Float64Array(N);
  const kThereMine = new Float64Array(K), kThereNext = new Float64Array(K);
  const firstPickOf = new Int32Array(T).fill(-1);
  window.forEach((p, w) => { if (!p.mine && firstPickOf[teamOf[w]] < 0) firstPickOf[teamOf[w]] = w; });
  const takesPos = new Float64Array(T * 5);
  const takesWho = Array.from({ length: T }, () => new Map<number, number>());
  const planUsable = new Float64Array(cands.length), planGone = new Float64Array(cands.length), planLater = new Float64Array(cands.length);

  const base = new Int32Array(W);
  const candThere = new Uint8Array(cands.length);
  const seed = input.seed ?? 20261210;
  const rand = mulberry32(seed);
  const replay = (to: number) => { reset(); for (let w = 0; w < to; w++) apply(w, base[w]); };

  for (let s = 0; s < sims; s++) {
    reset();
    for (let w = 0; w < W; w++) {
      if (w === i1) {
        for (let i = first; i < N; i++) if (alive[i]) thereMine[i]++;
        // Players ahead of `first` are gone; nothing to add.
        for (let k = kNext; k < K; k++) kThereMine[k]++;
        // A plan stands only where its player is still there for the user to take (the next kicker pick: while no
        // kicker has gone since).
        for (let ci = 0; ci < cands.length; ci++) candThere[ci] = cands[ci].idx === KICKER ? (kNext === 0 ? 1 : 0) : alive[cands[ci].idx];
        base[w] = NONE;
        continue;
      }
      const c = draw(w, rand, -1);
      base[w] = c;
      const t = teamOf[w];
      if (firstPickOf[t] === w && c !== NONE) {
        takesPos[t * 5 + (c === KICKER ? PICK_CODE : Math.max(0, pos[c]))]++;
        takesWho[t].set(c, (takesWho[t].get(c) ?? 0) + 1);
      }
      apply(w, c);
    }
    if (hasNext) {
      for (let i = first; i < N; i++) if (alive[i]) thereNext[i]++;
      for (let k = kNext; k < K; k++) kThereNext[k]++;
    }
    if (!hasNext) continue;

    // Each plan on this played window: the user takes the player at his pick, and the rest of the window is played
    // again without him (the same draws for every plan of one played window, so two plans differ by the player and
    // not by luck).
    for (let ci = 0; ci < cands.length; ci++) {
      const c = cands[ci];
      if (!candThere[ci]) continue;
      planUsable[ci]++;
      for (let w = i1 + 1; w < W; w++) if (base[w] === c.idx) { planGone[ci]++; break; }
      replay(i1);
      // Taking the next kicker pick makes the one after it the next at once.
      if (c.idx === KICKER) { kNext++; pushRecent(PICK_CODE); } else pushRecent(pos[c.idx]);
      const skip = c.idx === KICKER ? -1 : c.idx;
      const again = mulberry32((seed ^ Math.imul(s + 1, 0x9e3779b1)) >>> 0);
      for (let w = i1 + 1; w < W; w++) apply(w, draw(w, again, skip));
      planLater[ci] += bestLeft(skip);
    }
  }

  const there = new Map<string, { mine: number; next: number | null }>();
  ps.forEach((p, i) => there.set(p.key, { mine: thereMine[i] / sims, next: hasNext ? thereNext[i] / sims : null }));
  ks.forEach((k, i) => there.set(k.key, { mine: kThereMine[i] / sims, next: hasNext ? kThereNext[i] / sims : null }));

  const plans: ForecastPlan[] = cands.map((c, ci) => {
    const usable = planUsable[ci];
    const later = hasNext && usable > 0 ? planLater[ci] / usable : null;
    return {
      key: c.key, name: c.name, pos: c.pos, blend: c.blend, there: usable / sims,
      gone: hasNext && usable > 0 ? planGone[ci] / usable : null,
      later, total: later != null ? c.blend + later : null, behind: null,
    };
  });
  const bestTotal = plans.reduce((m, p) => (p.total != null && p.total > m ? p.total : m), -Infinity);
  for (const p of plans) if (p.total != null) p.behind = bestTotal - p.total;
  const take = Number.isFinite(bestTotal) ? plans.find((p) => p.total === bestTotal)?.key ?? null : null;

  const teams: ForecastTeam[] = [];
  for (let t = 0; t < T; t++) {
    const w0 = firstPickOf[t];
    if (w0 < 0) continue;
    const s = team0[t];
    const takes = [...ROOM_POSITIONS, "PICK"].map((p, i) => ({ pos: p, chance: takesPos[t * 5 + i] / sims })).filter((x) => x.chance >= 0.005).sort((a, b) => b.chance - a.chance);
    const likely: ForecastLikely[] = [...takesWho[t]].sort((a, b) => b[1] - a[1]).slice(0, LIKELY_SHOWN).map(([idx, n]) => (
      idx === KICKER
        ? { key: "PICK", name: "A rookie pick", pos: "PICK", chance: n / sims }
        : { key: ps[idx].key, name: ps[idx].name, pos: ps[idx].pos, chance: n / sims }
    ));
    teams.push({
      rosterId: teamIds[t], picks: window.filter((p, w) => teamOf[w] === t && !p.mine).map((p) => ({ pickNo: p.pickNo, slot: p.slot })),
      before: w0 < i1, counts: { QB: s.counts[0], RB: s.counts[1], WR: s.counts[2], TE: s.counts[3] }, kickers: s.kickers, lean: teamLean(s), takes, likely,
    });
  }
  teams.sort((a, b) => a.picks[0].pickNo - b.picks[0].pickNo);

  return {
    onClock: i1 === 0,
    mine: { pickNo: window[i1].pickNo, slot: window[i1].slot },
    next: hasNext ? { pickNo: order[i2].pickNo, slot: order[i2].slot } : null,
    before: i1, between: hasNext ? W - i1 - 1 : 0,
    there, plans, take, teams, sims,
  };
}

/** The chance each of `watch` is gone before a later pick, with the user holding no pick in between: the forecast's
 *  own play of the room, for the offline check of what it says against what happened. */
export function roomGoneChances(input: Omit<StartupForecastInput, "picks" | "planCount"> & {
  /** The room's picks to play, in order. */
  picks: readonly { pickNo: number; rosterId: number | null }[];
}): Map<string, number> {
  const picks: ForecastWindowPick[] = [
    ...input.picks.map((p) => ({ pickNo: p.pickNo, slot: String(p.pickNo), rosterId: p.rosterId, mine: false })),
    { pickNo: (input.picks[input.picks.length - 1]?.pickNo ?? 0) + 1, slot: "", rosterId: null, mine: true },
  ];
  const f = startupForecast({ ...input, picks, planCount: 1 });
  const out = new Map<string, number>();
  if (f) for (const [key, v] of f.there) out.set(key, 1 - v.mine);
  return out;
}
