// ============================================================
// Who to take now, who can wait, what the team needs (2026-12-13). Pure.
// ============================================================
// The user, 12/13, after his first practice startup:
//
//   "It also seems like the draft at least for the user always lists the next
//   top 3 in value and doesn't really care about need at all or about how the
//   board should run. For example there were a bunch of rounds where it would
//   have a player listed 1st on next 3 because my model saw the player much
//   higher but I'd look and it would say 2% chance player goes before next
//   pick and then 5% then 8% etc and he would sit there for like 5 rounds
//   until he finally got picked ... I coulda been better off picking the #5
//   guy on value if he was supposed to go within the next 10 picks and saving
//   the other guy a few rounds to then get the 'big steal'."
//
//   "It also seemed to rarely suggest a rookie pick. For example I had 3
//   Running backs for the entire draft. Never once saw a rookie pick
//   suggested. I feel like the computer shoulda been like o this guy doesn't
//   have enough RBs and there are not any decent ones on the board. We should
//   pick a draft selection so that he can then target a RB in the rookie
//   draft."
//
//   "It also isn't handcuff aware. For example if I have Jeremiyah Love on my
//   team at some point before he is supposed to be picked it should show me
//   Tyler Allgieier to basically be like hey this guy is about to be picked…
//   if you want your handcuff take him now!"
//
// Until then the three were the first three of his blend, whatever the room
// was about to do. Here they are the three best FIRST PICKS of a plan over his
// next few picks:
//
//   the plan     the forecast (startupRoom.ts) plays the room to his next
//                FORECAST_AHEAD picks and keeps every played window: who was
//                still there at which of his picks. For each candidate, he is
//                taken first and every pick after takes the best still there in
//                that played window; the candidate's worth is what those picks
//                come to on average. A player the room leaves for three rounds
//                is still there for the later picks whoever goes first, so
//                taking him first only loses the player who would not have
//                lasted: he comes out behind, and reads "can wait until".
//                Played window by played window, not from each player's own
//                chance: whether two players both last is not in their two
//                chances. Each candidate is set against "the best by value
//                each time" in the played windows where he is there to take
//                (his edge): while the user waits for his pick, a player who
//                seldom reaches it is not put first just because he would be
//                the pick if he did, and the three are of the players likely
//                to be there (REACH_MIN).
//   need         his count at a position against what the other teams in the
//                room hold of it right now (their average). A position he is
//                short at is worth more to him, one he is deep at less:
//                NEED_STEP of a player's value for each player short or over,
//                to NEED_CAP players, so 15% of a player's value at most either
//                way (a position he is far short at against one he is far over
//                at: up to 30% between them). It settles calls between players
//                near each other in value; it does not put a much lesser player
//                first. The size is chosen, not
//                fitted on his own picks (it is never tuned to his ranks); the
//                yardstick is his past rooms, where a step of need moved a
//                pick 9 to 16 places on the room's board, 4% to 9% of value at
//                those depths (fit-startup-room.ts, need against rank).
//   a need       a position he is NEED_SHORT or more players under the room at
//                is listed with what is left of it: the best there now, and the
//                best likely still there at his pick after. When the next
//                rookie pick is worth more than any player left at the
//                position, the advice is the pick ("target one in the rookie
//                draft": his words), and a rookie pick he holds over the
//                room's average counts against the shortage, so it is not
//                advised for ever. When what is left drops by NEED_DROP before
//                his next pick, the advice is the player now. Either takes the
//                third card when it is not among the three already.
//   handcuffs    for each running back he holds who leads his NFL team's
//                backfield (first on Sleeper's depth chart; with no chart, the
//                dearest back the team has; outside weeks 1–17, the user's own
//                chart where he has set the room: offseason depth chart plan
//                D5, lib/depthChartPlaces.ts): the next back behind him who is
//                still on the board, with the chance the room takes him before
//                his pick after. At HANDCUFF_SOON or more it reads as about to
//                go.
//
//   his QB room  (stage Q1 of the offseason depth chart plan, 12/13) his
//                rule, his words: "2 established QB's by end of round 5 would
//                be the goal. Generally try to stay under the age of 30/31
//                with both", "Established for me means top 20 ish QB", the
//                age "under 31 beggining of year". Read as:
//                  established  among the top QB_ESTABLISHED quarterbacks on
//                               his board by blend, every QB on the board
//                               counted, taken or not, so the line doesn't
//                               move as the draft goes; "ish" is a soft edge:
//                               full weight through 20, then 0.8, 0.6, 0.4,
//                               0.2 and none from the 25th. A board rookie (a
//                               class not yet in the NFL) is never
//                               established.
//                  the age      under QB_AGE_LINE on January 1 of the year the
//                               startup is drafted (a draft from September on
//                               is read as the coming offseason's, so a
//                               December practice reads as a January
//                               startup). No age known: counted.
//                  the deadline the last pick of round QB_ROOM_ROUND.
//                It works as a need with a deadline: while he holds fewer than
//                QB_ROOM_GOAL established QBs (weighted) and has picks left
//                before the deadline, an established QB is worth
//                QB_ROOM_STEP x (short / his picks left to the deadline, at
//                most 1) more to him, on top of the room need above: a small
//                lift with five picks to go, the full lift when every pick
//                left is needed for it. The plan plays it pick by pick, so a
//                QB taken in the plan closes it. When the forecast says they
//                are drying up (no pick to spare, or fewer than one to spare
//                likely left at his pick after) the best one takes the third
//                card, ahead of a need's answer. Past the deadline, or with
//                the room met, the rule says nothing.
//
// Nothing here changes the blend, the tiers or the board's order: the board
// stays the model's and the market's read of value. This is which of it to
// take when.
// ============================================================

import type { StartupBoardRow } from "./startupBoard";
import { ROOM_POSITIONS, type RoomPos, type StartupForecast } from "./startupRoom";

/** How many first picks the board names. */
export const ADVICE_SHOWN = 3;
/** A player short of (or over) the room's average at a position: this share of a player's value. */
export const NEED_STEP = 0.06;
/** Need counts to this many players either way. */
export const NEED_CAP = 2.5;
/** A position is a need from this many players under the room's average. */
export const NEED_SHORT = 1.5;
/** A need is pressing when the best left at the position is worth this much less by his pick after. */
export const NEED_DROP = 0.15;
/** While he waits for his pick: the three are of the players still there for it at least this often. */
export const REACH_MIN = 0.25;
/** "Can wait until": the last of his picks a player is still there for this often. */
export const WAIT_SAFE = 0.75;
/** A handcuff is about to go when the room takes him this often before the user's pick after. */
export const HANDCUFF_SOON = 0.5;
/** Players weighed as a first pick (the best by value to his team, and the best left at each position). */
const CANDIDATES = 30;
/** Players read for "the best left at the position" at a later pick. */
const POSITION_DEPTH = 10;

/** His QB room (12/13): this many established QBs ... */
export const QB_ROOM_GOAL = 2;
/** ... by the end of this round of the startup. */
export const QB_ROOM_ROUND = 5;
/** Established: among this many QBs at the top of his board, full weight ... */
export const QB_ESTABLISHED = 20;
/** ... fading by a fifth a place past it, none from the 25th ("top 20 ish"). */
export const QB_ESTABLISHED_FADE = 5;
/** ... and younger than this on January 1 of the draft's year. */
export const QB_AGE_LINE = 31;
/** What an established QB is worth more to him at the full pull of the deadline, as a share of his value. */
export const QB_ROOM_STEP = 0.3;

/** His QB room as the advice reads it. */
export interface QbRoomInput {
  /** The keys of the players his rosters hold. */
  held: readonly string[];
  /** The last pick number of round QB_ROOM_ROUND. */
  deadline: number;
  /** His picks from the coming one through the deadline. */
  picksLeft: number;
  /** A player's age on January 1 of the draft's year (default: the row's age). */
  ageOn?: ((row: AdviceRow) => number | null) | null;
  /** QB_ROOM_STEP unless given; 0 turns the rule off. */
  step?: number;
}

/** The last pick of round QB_ROOM_ROUND in a draft of `teams`. */
export const qbRoomDeadline = (teams: number): number => QB_ROOM_ROUND * Math.max(1, Math.round(teams));

/** The January 1 his age line is read on: of the year the startup is drafted; a draft from September on is the coming
 *  offseason's (a December practice reads as a January startup). */
export function qbAgeDay(draftDay: number): number {
  const d = new Date(draftDay);
  return Date.UTC(d.getUTCFullYear() + (d.getUTCMonth() >= 8 ? 1 : 0), 0, 1);
}

const YEAR_MS = 365.25 * 24 * 3600 * 1000;
/** Age in years on `day` from a "YYYY-MM-DD" birthday (null: none). */
export function ageOnDay(birthDate: string | null | undefined, day: number): number | null {
  const t = birthDate && /^\d{4}-\d{2}-\d{2}/.test(birthDate) ? Date.parse(birthDate.slice(0, 10)) : NaN;
  return Number.isFinite(t) ? (day - t) / YEAR_MS : null;
}

/** Each established QB's weight (0 to 1) by key: his place among the QBs on the board by blend, taken or not, and the
 *  age line. QBs past the 24th, at or over the age line, or board rookies are left out. */
export function establishedQbs<R extends Pick<AdviceRow, "key" | "kind" | "pos" | "blend" | "rank" | "age">>(
  rows: readonly R[], ageOn?: ((row: R) => number | null) | null,
): Map<string, number> {
  const out = new Map<string, number>();
  const qbs = rows.filter((r) => r.pos === "QB" && r.kind === "player").sort((a, b) => b.blend - a.blend || a.rank - b.rank);
  qbs.forEach((r, i) => {
    const place = i + 1;
    const w = place <= QB_ESTABLISHED ? 1 : Math.max(0, 1 - (place - QB_ESTABLISHED) / QB_ESTABLISHED_FADE);
    if (w <= 0 || r.blend <= 0) return;
    const age = ageOn ? ageOn(r) : r.age ?? null;
    if (age != null && age >= QB_AGE_LINE) return;
    out.set(r.key, w);
  });
  return out;
}

export interface AdviceTeam {
  counts: Record<RoomPos, number>;
  /** Kickers that stand for rookie picks. */
  kickers: number;
}

export const emptyAdviceTeam = (): AdviceTeam => ({ counts: { QB: 0, RB: 0, WR: 0, TE: 0 }, kickers: 0 });

/** A running back the user holds. */
export interface AdviceBack {
  playerId: string;
  name: string;
  /** His NFL team (null: none, and no handcuff is looked for). */
  team: string | null;
  /** His place in that team's depth chart at his position (null: unknown). */
  depth: number | null;
  /** What he is worth (his blend on the board, else the market's value): who is the starter when the depth chart
   *  doesn't say. */
  value: number;
}

/** What the advice reads of a board row (startupBoard.ts): the Startup Board hands it its own rows; the trial of the
 *  advice (practiceTrial.ts) rows it keeps itself. */
export type AdviceRow = Pick<StartupBoardRow, "key" | "kind" | "playerId" | "name" | "pos" | "team" | "blend" | "rank" | "open" | "taken" | "age">;

export interface StartupAdviceInput {
  /** The board's rows (startupBoard.ts): taken ones are skipped, and of the rookie picks only the open one can be taken. */
  rows: readonly AdviceRow[];
  forecast: StartupForecast;
  /** What the user's rosters hold, and what every other team in the draft holds. */
  mine: AdviceTeam;
  others: readonly AdviceTeam[];
  backs?: readonly AdviceBack[];
  /** A player's place in his NFL team's depth chart at his position (Sleeper's depth_chart_order, or the user's
   *  own chart's place from 1 where it reads his: D5). */
  depthOf?: ((playerId: string) => number | null | undefined) | null;
  /** A player's NFL team for the handcuffs, when the caller reads the user's own chart (D5: an arrival is on his
   *  new team, a player leaving to a team unknown on none = null). Undefined = the board row's team. The backs'
   *  `team` must be in the same spelling. */
  teamOf?: ((playerId: string) => string | null | undefined) | null;
  /** NEED_STEP unless given. 0: need counts for nothing, and the plan is who to take now and who can wait alone (the
   *  offline check of the advice reads the two apart: scripts/model/practice-advice-check.ts). */
  needStep?: number;
  /** His QB room rule (null: not read). */
  qbRoom?: QbRoomInput | null;
}

export interface AdvicePick {
  key: string;
  name: string;
  /** QB / RB / WR / TE, or "PICK". */
  pos: string;
  blend: number;
  /** What his position adds to (+) or takes from (−) his value for this team, as a share: 0.09 = 9% more. */
  need: number;
  /** What his QB room adds to his value now, as a share (0 but for an established QB before the deadline). */
  qbRoom: number;
  /** blend × (1 + need + qbRoom). */
  value: number;
  /** The chance he is still there at each of the forecast's `ahead`. */
  stay: number[];
  /** The chance the room takes him before the user's pick after the coming one (null: there is none). */
  gone: number | null;
  /** What the user's next picks come to, on average, with him taken first whenever he is there. */
  total: number;
  /** Where he is there to take: that, less what the picks come to taking the best by value each time. Plus: worth
   *  taking ahead of the best by value (he won't last); minus: taking him first loses something (he can wait). */
  edge: number;
  /** The best first pick's edge less this one's (0 for the best). */
  behind: number;
  /** The index in `ahead` (1 or more) of the last pick he is still likely there for; null when he isn't likely to
   *  reach even the next. */
  until: number | null;
  /** Why he is shown: one of the best first picks, the answer to a need, or his QB room. */
  why: "plan" | "need" | "qb";
}

export interface AdviceNeed {
  pos: RoomPos;
  /** His count, and the other teams' average. */
  mine: number;
  room: number;
  /** Players under the room, after the rookie picks held against it. */
  short: number;
  /** Rookie picks he holds over the room's average, counted against this need. */
  held: number;
  /** The best left at the position on his board. */
  best: { key: string; name: string; blend: number } | null;
  /** The best of the position likely there at his coming pick, and at the one after (its value, averaged over the
   *  played windows; `later` null with no pick after). */
  now: number;
  later: number | null;
  /** (now − later) ÷ now. */
  drop: number | null;
  /** "pick": the next rookie pick is worth more than anyone left at the position. "now": what is left drops off before
   *  his pick after. "wait": it holds. */
  route: "pick" | "now" | "wait";
  /** What to take for it (null: wait). */
  pick: string | null;
}

/** His QB room: established QBs held against the goal before the deadline. */
export interface AdviceQbRoom {
  goal: number;
  /** Established QBs he holds, weighted (a 22nd QB counts 0.6), and who. */
  held: number;
  heldNames: { key: string; name: string; weight: number }[];
  short: number;
  deadline: number;
  /** His picks from the coming one through the deadline. */
  picksLeft: number;
  /** Established QBs (weighted) likely still there at each of `ahead` up to the deadline (null past it). */
  left: (number | null)[];
  /** The best established QB likely there for his coming pick. */
  best: { key: string; name: string; blend: number; weight: number } | null;
  /** met: he has them. past: no pick left before the deadline. gone: none left. now: drying up, take one. wait: it holds. */
  route: "met" | "past" | "gone" | "now" | "wait";
  pick: string | null;
}

export interface AdviceHandcuff {
  key: string;
  playerId: string | null;
  name: string;
  team: string;
  blend: number;
  /** Whose backup he is. */
  starter: string;
  /** The chance he is still there at each of `ahead`. */
  stay: number[];
  /** The chance the room takes him before the user's pick after the coming one (null: there is none). */
  gone: number | null;
  /** About to go: HANDCUFF_SOON or more. */
  soon: boolean;
}

export interface StartupAdvice {
  onClock: boolean;
  ahead: { pickNo: number; slot: string }[];
  /** Everyone weighed, the best first pick first. */
  picks: AdvicePick[];
  /** The three to show: the best first picks, the third given to a pressing need when its answer isn't among them. */
  three: AdvicePick[];
  /** The one to take (null: nobody left). */
  take: string | null;
  /** Players his board has above the one to take whom the room is likely to leave, best first. */
  wait: AdvicePick[];
  needs: AdviceNeed[];
  /** His QB room (null: not read). */
  qbRoom: AdviceQbRoom | null;
  handcuffs: AdviceHandcuff[];
  /** The other teams' average count by position, and of rookie picks. */
  room: Record<RoomPos, number>;
  roomKickers: number;
  mine: AdviceTeam;
}

const POS_CODE: Readonly<Record<string, number>> = { QB: 0, RB: 1, WR: 2, TE: 3 };
const NO_POS = 4;

/**
 * The need factor of each position for a team holding `counts` and `kickers` rookie picks, `steps` of his picks from
 * now (the room is a player a team further on by then): into `out`, one a position and 0 for anything else. Rookie
 * picks held over the room's average count against the largest shortage first.
 */
function needInto(
  out: Float64Array, short: Float64Array, counts: ArrayLike<number>, kickers: number, steps: number,
  room: ArrayLike<number>, mix: ArrayLike<number>, roomKickers: number, step: number = NEED_STEP,
): void {
  for (let p = 0; p < 4; p++) short[p] = room[p] + steps * mix[p] - counts[p];
  let spare = Math.max(0, kickers - (roomKickers + steps * mix[4]));
  while (spare > 1e-9) {
    let at = -1;
    for (let p = 0; p < 4; p++) if (short[p] > 1e-9 && (at < 0 || short[p] > short[at])) at = p;
    if (at < 0) break;
    const use = Math.min(spare, short[at]);
    short[at] -= use;
    spare -= use;
  }
  for (let p = 0; p < 4; p++) out[p] = step * Math.min(NEED_CAP, Math.max(-NEED_CAP, short[p]));
  out[NO_POS] = 0;
}

/** Null when the forecast has nobody for the user to take. */
export function startupAdvice(input: StartupAdviceInput): StartupAdvice | null {
  const { forecast, mine } = input;
  const { runs, ahead } = forecast;
  const A = ahead.length;
  const N = runs.keys.length;
  const sims = runs.sims;
  if (A === 0 || sims <= 0) return null;

  // The room: what the other teams hold on average, and what a pick of theirs usually is (a player a team is added
  // between two of his picks).
  const teams = Math.max(1, input.others.length);
  const room = new Float64Array(4), mix = new Float64Array(5);
  let roomKickers = 0;
  for (const t of input.others) {
    ROOM_POSITIONS.forEach((pos, p) => { room[p] += t.counts[pos] ?? 0; });
    roomKickers += t.kickers;
  }
  for (let p = 0; p < 4; p++) room[p] /= teams;
  roomKickers /= teams;
  const held = room[0] + room[1] + room[2] + room[3] + roomKickers;
  if (held > 0) { for (let p = 0; p < 4; p++) mix[p] = room[p] / held; mix[4] = roomKickers / held; }
  const mine0 = Float64Array.from(ROOM_POSITIONS.map((pos) => mine.counts[pos] ?? 0));
  const need0 = new Float64Array(5), short0 = new Float64Array(4);
  const needStep = input.needStep ?? NEED_STEP;
  needInto(need0, short0, mine0, mine.kickers, 0, room, mix, roomKickers, needStep);
  // The rookie picks held against each shortage (what needInto took off it).
  const heldAgainst = ROOM_POSITIONS.map((_, p) => Math.max(0, room[p] - mine0[p]) - Math.max(0, short0[p]));

  // His QB room: who is established, what he holds of them, and the lift at each of his picks to the deadline.
  const qbIn = input.qbRoom ?? null;
  const qbStep = qbIn ? qbIn.step ?? QB_ROOM_STEP : 0;
  const estOf = qbIn ? establishedQbs(input.rows, qbIn.ageOn) : new Map<string, number>();
  const rowByKey = new Map(input.rows.map((r) => [r.key, r]));
  const heldKeys = qbIn ? [...new Set(qbIn.held)].filter((k) => estOf.has(k)) : [];
  const qbHeld0 = heldKeys.reduce((sum, k) => sum + estOf.get(k)!, 0);
  const qbLeft0 = qbIn ? Math.max(0, Math.round(qbIn.picksLeft)) : 0;
  const before = (k: number): boolean => !!qbIn && k < qbLeft0 && (ahead[k]?.pickNo ?? Infinity) <= qbIn.deadline;
  /** The lift at his k-th pick from now with `heldNow` established QBs: 0 past the deadline or with the room met. */
  const qbLift = (k: number, heldNow: number): number => {
    if (qbStep <= 0 || !before(k)) return 0;
    const short = QB_ROOM_GOAL - heldNow;
    return short > 1e-9 ? qbStep * Math.min(1, short / Math.max(1, qbLeft0 - k)) : 0;
  };
  const lift0 = qbLift(0, qbHeld0);

  // What can be taken: the players the forecast played, and the next rookie pick.
  const open = input.rows.filter((r) => r.open && !r.taken);
  const players = open.filter((r) => r.kind !== "pick" && runs.at.has(r.key));
  const kickerRow = open.find((r) => r.kind === "pick" && runs.kickers[0] === r.key) ?? null;
  const blendOf = new Map(input.rows.map((r) => [r.key, r.blend]));
  const kBlend = runs.kickers.map((key) => blendOf.get(key) ?? 0);
  const KB = kBlend.length;
  const codeOf = (pos: string) => POS_CODE[pos] ?? NO_POS;
  const valueNow = (r: AdviceRow) => r.blend * (1 + need0[codeOf(r.pos)] + lift0 * (estOf.get(r.key) ?? 0));

  // The candidates: the best by value to his team, and the best left at each position (a need's answer is one).
  const byPos = ROOM_POSITIONS.map((pos) => players.filter((r) => r.pos === pos).sort((a, b) => b.blend - a.blend || a.rank - b.rank));
  const chosen = new Map<string, AdviceRow>();
  for (const r of [...players].sort((a, b) => valueNow(b) - valueNow(a) || a.rank - b.rank).slice(0, CANDIDATES)) chosen.set(r.key, r);
  for (const list of byPos) for (const r of list.slice(0, 2)) chosen.set(r.key, r);
  if (lift0 > 0) for (const r of byPos[0].filter((x) => estOf.has(x.key)).slice(0, 3)) chosen.set(r.key, r);
  const cands = [...chosen.values()];
  const C = cands.length;
  if (C === 0 && !kickerRow) return null;
  const blendC = Float64Array.from(cands.map((r) => r.blend));
  const posC = Int8Array.from(cands.map((r) => codeOf(r.pos)));
  const estC = Float64Array.from(cands.map((r) => estOf.get(r.key) ?? 0));
  const seenC = new Uint8Array(sims * C);
  cands.forEach((r, c) => { const i = runs.at.get(r.key)!; for (let s = 0; s < sims; s++) seenC[s * C + c] = runs.seen[s * N + i]; });

  // One first pick played out: he goes first (when he is there), and each pick after takes the best still there in
  // that played window, by value to the team as it then stands.
  const KICK = -1, NONE = -2;
  const taken = new Uint8Array(C), cnt = new Float64Array(4), fac = new Float64Array(5), short = new Float64Array(4);
  const playOut = (first: number): number => {
    let sum = 0;
    for (let s = 0; s < sims; s++) {
      taken.fill(0);
      cnt.set(mine0);
      let kHeld = mine.kickers, kTook = 0, tot = 0, qbHeld = qbHeld0;
      for (let k = 0; k < A; k++) {
        needInto(fac, short, cnt, kHeld, k, room, mix, roomKickers, needStep);
        const lift = qbLift(k, qbHeld);
        let choice = NONE, best = -1;
        if (k === 0 && first !== NONE) {
          if (first === KICK) { const ki = runs.kickersGone[s * A]; if (ki < KB) { choice = KICK; best = kBlend[ki]; } }
          else if (seenC[s * C + first] > 0) { choice = first; best = blendC[first] * (1 + fac[posC[first]] + lift * estC[first]); }
        }
        if (choice === NONE) {
          for (let c = 0; c < C; c++) {
            if (taken[c] || seenC[s * C + c] <= k) continue;
            const v = blendC[c] * (1 + fac[posC[c]] + lift * estC[c]);
            if (v > best) { best = v; choice = c; }
          }
          const ki = runs.kickersGone[s * A + k] + kTook;
          if (ki < KB && kBlend[ki] > best) { best = kBlend[ki]; choice = KICK; }
        }
        if (choice === NONE) continue;
        tot += best;
        if (choice === KICK) { kTook++; kHeld++; } else { taken[choice] = 1; if (posC[choice] < 4) cnt[posC[choice]]++; qbHeld += estC[choice]; }
      }
      sum += tot;
    }
    return sum / sims;
  };

  const untilOf = (stay: readonly number[]): number | null => {
    let at: number | null = null;
    for (let k = 1; k < stay.length; k++) { if (stay[k] >= WAIT_SAFE) at = k; else break; }
    return at;
  };
  /** The best by value at every pick: what each first pick is set against. */
  const plain = playOut(NONE);
  const pickOf = (r: AdviceRow, total: number): AdvicePick => {
    const stay = forecast.stay.get(r.key) ?? ahead.map(() => 0);
    const need = r.kind === "pick" ? 0 : need0[codeOf(r.pos)];
    const qbRoom = lift0 * (estOf.get(r.key) ?? 0);
    // A played window where he isn't there for the pick is the same either way, so the difference is all from the
    // windows where he is. The next rookie pick is always there while one is left.
    const reach = r.kind === "pick" ? 1 : stay[0] ?? 0;
    return {
      key: r.key, name: r.name, pos: r.pos, blend: r.blend, need, qbRoom, value: r.blend * (1 + need + qbRoom), stay,
      gone: A > 1 ? 1 - stay[1] : null, total, edge: reach > 0 ? (total - plain) / reach : -Infinity, behind: 0, until: untilOf(stay), why: "plan",
    };
  };
  const picks: AdvicePick[] = cands.map((r, c) => pickOf(r, playOut(c)));
  if (kickerRow) picks.push(pickOf(kickerRow, playOut(KICK)));
  // Best first: those likely to be there for the pick, by their edge.
  const likely = (p: AdvicePick) => (p.pos === "PICK" || (p.stay[0] ?? 0) >= REACH_MIN ? 1 : 0);
  picks.sort((a, b) => likely(b) - likely(a) || b.edge - a.edge || b.blend - a.blend || a.key.localeCompare(b.key));
  const bestEdge = picks[0]?.edge ?? 0;
  for (const p of picks) p.behind = Number.isFinite(p.edge) ? Math.max(0, bestEdge - p.edge) : Infinity;
  const byKey = new Map(picks.map((p) => [p.key, p]));

  // His needs: each position he is short at against the room, and what is left of it.
  const needs: AdviceNeed[] = [];
  ROOM_POSITIONS.forEach((pos, p) => {
    if (short0[p] < NEED_SHORT) return;
    const list = byPos[p].slice(0, POSITION_DEPTH);
    const idx = list.map((r) => runs.at.get(r.key)!);
    // The best of the position still there at his coming pick and at the one after, played window by played window.
    let now = 0, later = 0;
    for (let s = 0; s < sims; s++) {
      let a = 0, b = 0;
      for (let j = 0; j < idx.length && (a === 0 || b === 0); j++) {
        const seen = runs.seen[s * N + idx[j]];
        if (a === 0 && seen > 0) a = list[j].blend;
        if (b === 0 && seen > 1) b = list[j].blend;
      }
      now += a; later += b;
    }
    now /= sims; later /= sims;
    const best = list[0] ? { key: list[0].key, name: list[0].name, blend: list[0].blend } : null;
    const drop = A > 1 && now > 0 ? Math.max(0, (now - later) / now) : null;
    const viaPick = !!kickerRow && kickerRow.blend > now;
    const route: AdviceNeed["route"] = viaPick ? "pick" : best && drop != null && drop >= NEED_DROP ? "now" : "wait";
    needs.push({
      pos, mine: mine0[p], room: room[p], short: short0[p], held: heldAgainst[p], best, now, later: A > 1 ? later : null, drop, route,
      pick: route === "pick" ? kickerRow!.key : route === "now" ? best!.key : null,
    });
  });
  needs.sort((a, b) => b.short - a.short);

  // His QB room: what he holds of it, what is likely left at each of his picks to the deadline, and whether it dries up.
  let qbRoom: AdviceQbRoom | null = null;
  if (qbIn) {
    const short = Math.max(0, QB_ROOM_GOAL - qbHeld0);
    const est = players.filter((r) => estOf.has(r.key)).sort((a, b) => b.blend - a.blend || a.rank - b.rank);
    const estIdx = est.map((r) => runs.at.get(r.key)!);
    const left: (number | null)[] = ahead.map((_, k) => {
      if (!before(k)) return null;
      let sum = 0;
      for (let s = 0; s < sims; s++) for (let j = 0; j < est.length; j++) if (runs.seen[s * N + estIdx[j]] > k) sum += estOf.get(est[j].key)!;
      return sum / sims;
    });
    const likelyNow = est.filter((r) => forecast.onClock || (forecast.stay.get(r.key)?.[0] ?? 0) >= REACH_MIN);
    const top = likelyNow.reduce<AdviceRow | null>((b, r) => (!b || r.blend * estOf.get(r.key)! > b.blend * estOf.get(b.key)! ? r : b), null);
    const need = Math.ceil(short - 1e-9);
    const route: AdviceQbRoom["route"] = short <= 1e-9 ? "met"
      : !before(0) ? "past"
        : !top ? "gone"
          : need >= qbLeft0 || (left[1] != null && left[1] < need + 1) || left[1] === null ? "now"
            : "wait";
    qbRoom = {
      goal: QB_ROOM_GOAL, held: qbHeld0,
      heldNames: heldKeys.map((k) => ({ key: k, name: rowByKey.get(k)?.name ?? k, weight: estOf.get(k)! })),
      short, deadline: qbIn.deadline, picksLeft: qbLeft0, left,
      best: top ? { key: top.key, name: top.name, blend: top.blend, weight: estOf.get(top.key)! } : null,
      route, pick: route === "now" && top ? top.key : null,
    };
  }

  // The three: the best first picks; his QB room drying up, else a pressing need's answer, takes the third place when
  // it isn't among them.
  const three = picks.slice(0, ADVICE_SHOWN);
  const pressing = needs.find((n) => n.pick != null && byKey.has(n.pick));
  const third: { key: string; why: AdvicePick["why"] } | null = qbRoom?.pick && byKey.has(qbRoom.pick) ? { key: qbRoom.pick, why: "qb" }
    : pressing ? { key: pressing.pick!, why: "need" } : null;
  if (third && !three.some((p) => p.key === third.key)) {
    const answer: AdvicePick = { ...byKey.get(third.key)!, why: third.why };
    if (three.length >= ADVICE_SHOWN) three[ADVICE_SHOWN - 1] = answer; else three.push(answer);
  }
  const take = three[0] ?? null;

  // Above him on the board, and the room leaves them: they can wait.
  const shown = new Set(three.map((p) => p.key));
  const wait = take
    ? picks.filter((p) => !shown.has(p.key) && p.blend > take.blend && p.until != null).sort((a, b) => b.blend - a.blend).slice(0, 4)
    : [];

  // Handcuffs: the next back on the depth chart behind each of his, still on the board.
  const handcuffs: AdviceHandcuff[] = [];
  const mineIds = new Set((input.backs ?? []).map((b) => b.playerId));
  const depthOf = (id: string | null): number | null => { const d = id ? input.depthOf?.(id) : null; return typeof d === "number" && Number.isFinite(d) ? d : null; };
  const seenTeams = new Set<string>();
  // His lead back of a team first, so two backs of one team name one handcuff.
  const backs = [...(input.backs ?? [])].filter((b) => b.team).sort((a, b) => (a.depth ?? 99) - (b.depth ?? 99) || b.value - a.value);
  const rowTeam = (r: AdviceRow): string | null => {
    const t = r.playerId != null ? input.teamOf?.(r.playerId) : undefined;
    return t !== undefined ? t : r.team ?? null;
  };
  const teamBacks = input.rows.filter((r) => r.pos === "RB" && r.kind !== "pick" && rowTeam(r));
  for (const back of backs) {
    const team = back.team!;
    if (seenTeams.has(team)) continue;
    seenTeams.add(team);
    // Only a team's lead back has a handcuff: first on its depth chart, or with no chart the dearest back it has.
    const lead = back.depth != null
      ? back.depth <= 1
      : !teamBacks.some((r) => rowTeam(r) === team && r.playerId !== back.playerId && r.blend > back.value);
    if (!lead) continue;
    const behind = byPos[1]
      .filter((r) => rowTeam(r) === team && r.playerId != null && !mineIds.has(r.playerId))
      .map((r) => ({ r, depth: depthOf(r.playerId) }))
      // Behind him: lower on the depth chart when both places are known, else the cheaper of the two.
      .filter((x) => (back.depth != null && x.depth != null ? x.depth > back.depth : x.r.blend < back.value))
      .sort((a, b) => (a.depth ?? 99) - (b.depth ?? 99) || b.r.blend - a.r.blend);
    const cuff = behind[0]?.r;
    if (!cuff) continue;
    const stay = forecast.stay.get(cuff.key);
    if (!stay) continue;
    const gone = A > 1 ? 1 - stay[1] : null;
    handcuffs.push({
      key: cuff.key, playerId: cuff.playerId, name: cuff.name, team, blend: cuff.blend, starter: back.name, stay, gone,
      soon: gone != null && gone >= HANDCUFF_SOON,
    });
  }
  handcuffs.sort((a, b) => Number(b.soon) - Number(a.soon) || (b.gone ?? 0) - (a.gone ?? 0) || b.blend - a.blend);

  return {
    onClock: forecast.onClock, ahead, picks, three, take: take?.key ?? null, wait, needs, qbRoom, handcuffs,
    room: { QB: room[0], RB: room[1], WR: room[2], TE: room[3] }, roomKickers, mine,
  };
}
