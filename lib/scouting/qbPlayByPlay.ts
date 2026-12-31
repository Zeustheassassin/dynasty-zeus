// A charted game's play-by-play, read for one quarterback: his throws, sacks and runs as the official scorer
// gives them, in game order, and what each one sets on the QB board before the user charts it (the user,
// 2026-12-30: "What i am doing for RB's i would love to do for QB's"). Pure; client-safe. The feed and its two
// wordings are playByPlay.ts's.
//
// The stat crew's wording carries where the ball went:
//   "#14 J.Maiava pass complete short middle to #17 K.Dixon-Wyatt caught at UO45, for 20 yards to the UO41"
//   "#14 J.Maiava pass incomplete short left to #16 T.Hines thrown to UO45 broken up by #2 N.Offord"
// so with the line of scrimmage the throw's air yards are known, and the board's depth row with them. The
// user's rows (2026-12-30): "1-9 to be Short 10-19 to be Mid 20+ to be deep" (a ball caught at or behind the
// line is Short). The side is the scorer's left / middle / right, his call too ("i want the side premarked").
// The scorer's own "deep" is the same 20 yards (267 of 268 throws that carry both, 87 games, 2026-12-30); his
// "short" is everything under it, so it can't tell Short from Mid. ESPN's own wording ("Julian Sayin pass
// complete to Carnell Tate for 15 yds") gives neither: there only the outcome and the target are marked.
//
// The spot is written with the scorer's code for a team ("UO45"), not ESPN's ("ORE 45"), so whose half a code
// names is learned from the game itself: the plays that end "to the UO41" also carry ESPN's yards to the goal.

import type { QBCompletion, QBDepthZone, QBTargetPos } from "../types";
import {
  arr, catchYardsFromText, clockReader, inGameOrder, namedAtEnd, num, obj, refId, repeatFinder, runYardsFromText, str,
  type Json, type NamedAthlete,
} from "./playByPlay";

export type QbPbpKind = "throw" | "sack" | "run";
export type ThrowSide = "left" | "center" | "right";
export type DepthRow = "short" | "mid" | "deep";

export interface QbPbpPlay {
  id: string;
  kind: QbPbpKind;
  /** The quarterback. */
  athleteId: string;
  period: number;
  /** As playByPlay.ts: the clock at the snap where the scorer gives it; "" when ESPN's is the drive's. */
  clock: string;
  down: number;
  distance: number;
  /** "2nd & 6 at USC 39". */
  spot: string;
  /** Yards gained (a sack's loss is negative). */
  yards: number;
  touchdown: boolean;
  penalty: boolean;
  noPlay: boolean;
  shotgun: boolean;
  /** A throw's result; null on a sack or a run. */
  completion: QBCompletion | null;
  /** Line of scrimmage to where the ball was caught or thrown; null when the scorer gives no spot. */
  airYards: number | null;
  /** The spot is the goal line: the ball went into the end zone, so `airYards` is the least it travelled. */
  endZone: boolean;
  /** The scorer's own short / deep; his deep is 20+ air yards. */
  depthWord: "short" | "deep" | null;
  side: ThrowSide | null;
  /** The receiver the scorer names, and his position when ESPN lists one the board has. */
  targetName: string | null;
  targetPos: QBTargetPos | null;
  /** The stat crew's wording, an incompletion, and no receiver named: most often a throw-away. */
  noTarget: boolean;
  hurried: boolean;
  brokenUp: boolean;
}

export interface QbPbpAthlete {
  id: string;
  name: string;
  jersey: string | null;
  team: string;
  /** Pass attempts in the box score; null when it has none for him. */
  boxAttempts: number | null;
}

export interface QbPlayByPlay {
  eventId: string;
  title: string;
  /** Everyone the box score lists as a passer. */
  athletes: QbPbpAthlete[];
  /** Every throw, sack and run by one of them, in game order. */
  plays: QbPbpPlay[];
}

/** ESPN's listing for a receiver: his name and position ("WR"). */
export interface FeedAthlete { name: string; position: string }

// ── The rule ───────────────────────────────────────────────────────────────

/** The user's depth rows (2026-12-30): under 10 air yards Short, 10–19 Mid, 20 and over Deep. */
export const MID_FROM = 10;
export const DEEP_FROM = 20;
export function depthRow(airYards: number): DepthRow {
  return airYards >= DEEP_FROM ? "deep" : airYards >= MID_FROM ? "mid" : "short";
}

const SIDE_WORD: Record<string, ThrowSide> = { left: "left", middle: "center", right: "right" };

/** ESPN's position for a target as the board's WR / RB / TE; null for any other (a QB, a lineman, an "ATH"). */
export function targetPosFor(position: string | null | undefined): QBTargetPos | null {
  const p = (position ?? "").toUpperCase();
  if (p === "WR") return "wr";
  if (p === "TE") return "te";
  if (p === "RB" || p === "FB" || p === "HB" || p === "TB") return "rb";
  return null;
}

/**
 * The depth row and the side one throw's line gives. The row is from the spot when the scorer wrote one, else
 * Deep on his word "deep" (the same 20 yards); his "short" alone leaves the row unknown.
 */
export function throwSpot(p: Pick<QbPbpPlay, "airYards" | "depthWord" | "side">): { row: DepthRow | null; side: ThrowSide | null } {
  const row = p.airYards != null ? depthRow(p.airYards) : p.depthWord === "deep" ? "deep" : null;
  return { row, side: p.side };
}

/** A throw's line as the board saves it with the play (qb_plays.air_yards / yards_after_catch, migration 148). */
export interface ThrowLine {
  airYards: number;
  /** The spot is the goal line: the air yards are the least the ball travelled. */
  endZone: boolean;
  /** What a completion gained past the catch; null on any other throw. */
  yardsAfterCatch: number | null;
}

/** The line a throw in the play-by-play gives; null when the scorer wrote no spot, or the play isn't a throw. */
export function throwLine(p: Pick<QbPbpPlay, "kind" | "airYards" | "endZone" | "completion" | "yards">): ThrowLine | null {
  if (p.kind !== "throw" || p.airYards == null) return null;
  return { airYards: p.airYards, endZone: p.endZone, yardsAfterCatch: p.completion === "caught" ? p.yards - p.airYards : null };
}

const ROW_ORDER: readonly DepthRow[] = ["short", "mid", "deep"];

/**
 * What is saved of a throw's line with the row and result the user logged. The scorer's air yards stay with the
 * play only while his depth row agrees with them (a deeper row than an end-zone spot gives agrees too: the spot
 * is the goal line); a row set against the spot drops them. Yards after the catch need a catch.
 */
export function throwLinePayload(line: ThrowLine | null, depthZone: QBDepthZone | null, completion: QBCompletion | null): { air_yards: number | null; yards_after_catch: number | null } {
  const row = depthZone ? (depthZone.split("_")[0] as DepthRow) : null;
  const fromSpot = line ? depthRow(line.airYards) : null;
  const agrees = line != null && row != null && (row === fromSpot || (line.endZone && ROW_ORDER.indexOf(row) > ROW_ORDER.indexOf(fromSpot!)));
  if (!line || !agrees) return { air_yards: null, yards_after_catch: null };
  return { air_yards: line.airYards, yards_after_catch: completion === "caught" ? line.yardsAfterCatch : null };
}

// ── Reading ESPN's answers ─────────────────────────────────────────────────

const PASS_VERB = /\bpass (complete|incomplete|intercepted)\b/i;
const SACK_VERB = /\bsacked\b/i;
const RUN_VERB = /\b(?:rush|run)\b/i;
const WHERE = /\bpass (?:complete|incomplete) (short|deep) (left|middle|right)\b/i;
const SPOT = /\b(?:caught at|thrown to|intercepted by .{1,40}? at)\s+([A-Za-z&]+?)\s?(\d{1,2})\b/i;
const ENDS_AT = /\bto the ([A-Za-z&]+?)(\d{1,2})\b/;

/** The receivers a play list names on its passes: who to ask ESPN the position of. */
export function qbReceiverRefs(playList: unknown): { id: string; season: string }[] {
  const seen = new Map<string, string>();
  for (const raw of arr(obj(playList).items)) {
    const p = obj(raw);
    if (!/\bpass\b/i.test(str(p.text))) continue;
    for (const x of arr(p.participants)) {
      if (str(obj(x).type) !== "receiver") continue;
      const id = refId(obj(x).athlete, "athletes"), season = refId(obj(x).athlete, "seasons");
      if (id && season && !seen.has(id)) seen.set(id, season);
    }
  }
  return [...seen].map(([id, season]) => ({ id, season }));
}

/**
 * Whose half each of the scorer's team codes names: code → the team's ESPN id. Learned from the plays that end
 * "to the UO41" with nothing else moving the ball, where ESPN gives the yards left to the goal: 41 left is the
 * defense's 41, 59 left is the offense's own.
 */
// The team with the ball at the snap. ESPN files a play that turns the ball over under the team that got it
// (an interception, a failed fourth down), so the play's own team isn't always the offense.
const offenseOf = (p: Json): string => refId(obj(p.start).team, "teams") || refId(p.team, "teams");

function codeOwners(items: readonly unknown[]): Map<string, string> {
  const teams = new Set<string>();
  for (const raw of items) {
    const id = offenseOf(obj(raw));
    if (id) teams.add(id);
  }
  const votes = new Map<string, Map<string, number>>();
  if (teams.size !== 2) return new Map();
  const [a, b] = [...teams];
  for (const raw of items) {
    const p = obj(raw), text = str(p.text), offense = offenseOf(p);
    const type = str(obj(p.type).text);
    if (!offense || (type !== "Rush" && type !== "Pass Reception") || /penalty|fumble/i.test(text)) continue;
    const m = text.match(ENDS_AT), left = num(obj(p.end).yardsToEndzone);
    if (!m || left == null) continue;
    const n = Number(m[2]);
    if (n === 50 || n === 0) continue;
    const owner = n === left ? (offense === a ? b : a) : n === 100 - left ? offense : null;
    if (!owner) continue;
    const code = m[1].toUpperCase(), tally = votes.get(code) ?? new Map<string, number>();
    tally.set(owner, (tally.get(owner) ?? 0) + 1);
    votes.set(code, tally);
  }
  const owners = new Map<string, string>();
  for (const [code, tally] of votes) {
    const [first, second] = [...tally].sort((x, y) => y[1] - x[1]);
    if (!second || first[1] > second[1] * 2) owners.set(code, first[0]);
  }
  return owners;
}

/**
 * A throw's air yards from the scorer's spot and the line of scrimmage (`toGoal` yards from the goal). Null
 * when the play has no spot, or the spot can't be placed on the field.
 */
function airYardsOf(text: string, toGoal: number | null, offense: string, owners: Map<string, string>): { air: number; endZone: boolean } | null {
  const m = text.match(SPOT);
  if (!m || toGoal == null) return null;
  const n = Number(m[2]);
  if (n > 50) return null;
  const own = toGoal - (100 - n), theirs = toGoal - n;
  const fits = (air: number) => air >= -20 && air <= toGoal;
  const owner = owners.get(m[1].toUpperCase());
  let air: number | null = null;
  if (n === 50) air = own;
  else if (owner && offense) air = owner === offense ? own : theirs;
  // A code the game never placed: taken only when one half of the field is possible at all.
  else if (fits(own) !== fits(theirs)) air = fits(own) ? own : theirs;
  if (air == null || !fits(air)) return null;
  return { air, endZone: n === 0 && air === toGoal };
}

/** The receiver's name as the scorer wrote it ("#17 K.Dixon-Wyatt" → "K.Dixon-Wyatt"), for a play ESPN links to nobody. */
function targetFromText(text: string): string | null {
  const m = text.match(/\bpass (?:complete|incomplete)(?: (?:short|deep) (?:left|middle|right))? to (?:#\d+\s+)?(.+?)(?=\s+(?:caught at|thrown to|for\b|broken up|QB hurr|PENALTY)|[,(.]\s|$)/i);
  return m ? m[1].trim() : null;
}

/**
 * The game's quarterback plays from ESPN's answers: the summary (the box score names the passers), the play
 * list, and ESPN's listing for the receivers (`receivers`, by athlete id; a receiver missing from it is still
 * named, only without a position). Throws when the play list isn't one.
 */
export function buildQbPlayByPlay(eventId: string, summary: unknown, playList: unknown, receivers: Readonly<Record<string, FeedAthlete>> = {}): QbPlayByPlay {
  // A play filed late (a sack entered a drive on) goes back where it happened before anything is read.
  const items = inGameOrder(arr(obj(playList).items));
  if (items.length === 0) throw new Error("ESPN has no play-by-play for this game");

  const passers = new Map<string, NamedAthlete & { boxAttempts: number | null }>();
  for (const t of arr(obj(obj(summary).boxscore).players)) {
    const team = str(obj(obj(t).team).abbreviation) || str(obj(obj(t).team).displayName);
    for (const c of arr(obj(t).statistics)) {
      const cat = obj(c);
      if (str(cat.name) !== "passing") continue;
      const at = arr(cat.keys).indexOf("completions/passingAttempts");
      for (const row of arr(cat.athletes)) {
        const a = obj(obj(row).athlete), id = str(a.id);
        if (!id) continue;
        const name = str(a.displayName) || `${str(a.firstName)} ${str(a.lastName)}`.trim();
        const parts = name.split(/\s+/);
        const line = at >= 0 ? str(arr(obj(row).stats)[at]).match(/^\d+\/(\d+)$/) : null;
        passers.set(id, {
          id, name, team, jersey: str(a.jersey) || null, boxCarries: null,
          first: str(a.firstName) || parts[0] || "", last: str(a.lastName) || parts.slice(1).join(" "),
          boxAttempts: line ? Number(line[1]) : null,
        });
      }
    }
  }
  const everyone = [...passers.values()];
  const clockOf = clockReader(items), isRepeat = repeatFinder(items), owners = codeOwners(items);

  const plays: QbPbpPlay[] = [];
  for (const [i, raw] of items.entries()) {
    const p = obj(raw), start = obj(p.start), text = str(p.text);
    const down = num(start.down) ?? 0, distance = num(start.distance);
    // A two-point try has no down.
    if (down < 1 || down > 4 || distance == null) continue;
    if (isRepeat(i) || /\bkneel/i.test(text)) continue;
    const type = str(obj(p.type).text);
    const parts = arr(p.participants).map((x) => ({ type: str(obj(x).type), id: refId(obj(x).athlete, "athletes") }));
    const linked = (role: string) => parts.find((x) => x.type === role && x.id)?.id;

    const pass = text.match(PASS_VERB), sack = !pass && SACK_VERB.test(text);
    let kind: QbPbpKind | null = null, athleteId = "";
    if (pass || sack) {
      // The scorer's line wins over ESPN's link when it names exactly one passer (playByPlay.ts on the fault).
      const verbAt = pass ? pass.index! : text.search(SACK_VERB);
      const inText = namedAtEnd(text.slice(0, verbAt), everyone);
      const id = inText.length === 1 ? inText[0].id : linked("passer");
      if (id && passers.has(id)) { kind = pass ? "throw" : "sack"; athleteId = id; }
    } else if (RUN_VERB.test(text) && !/\bpass\b/i.test(text)) {
      const inText = namedAtEnd(text.slice(0, text.search(RUN_VERB)), everyone);
      const id = inText.length === 1 ? inText[0].id : linked("rusher");
      if (id && passers.has(id)) { kind = "run"; athleteId = id; }
    }
    if (!kind) continue;

    const verb = pass?.[1].toLowerCase();
    const completion: QBCompletion | null = kind !== "throw" ? null : verb === "complete" ? "caught" : verb === "intercepted" ? "interception" : "incomplete";
    const where = kind === "throw" ? text.match(WHERE) : null;
    const spot = kind === "throw" ? airYardsOf(text, num(start.yardsToEndzone), offenseOf(p), owners) : null;
    const receiverId = kind === "throw" ? linked("receiver") : undefined;
    const listed = receiverId ? receivers[receiverId] : undefined;
    const targetName = kind === "throw" && completion !== "interception" ? listed?.name ?? targetFromText(text) : null;
    const statCrew = !!where || /\bthrown to\b/i.test(text);
    const short = str(start.shortDownDistanceText), at = str(start.possessionText);
    const sackLoss = text.match(/\bsacked\b.*?\bfor (?:a )?loss of (\d+)/i);

    plays.push({
      id: str(p.id) || `${plays.length}`,
      kind, athleteId,
      period: num(obj(p.period).number) ?? 0,
      clock: clockOf(p),
      down, distance,
      spot: str(start.downDistanceText) || [short, at && `at ${at}`].filter(Boolean).join(" "),
      yards: kind === "throw" ? (completion === "caught" ? catchYardsFromText(text) ?? num(p.statYardage) ?? 0 : 0)
        : kind === "sack" ? (sackLoss ? -Number(sackLoss[1]) : -Math.abs(num(p.statYardage) ?? 0))
        : runYardsFromText(text) ?? num(p.statYardage) ?? 0,
      touchdown: type === "Passing Touchdown" || (kind === "run" && type === "Rushing Touchdown"),
      penalty: type === "Penalty" || /\bpenalty\b/i.test(text),
      noPlay: /\bNO PLAY\b/i.test(text),
      shotgun: /shotgun/i.test(text),
      completion,
      airYards: spot?.air ?? null,
      endZone: spot?.endZone ?? false,
      depthWord: where ? (where[1].toLowerCase() as "short" | "deep") : null,
      side: where ? SIDE_WORD[where[2].toLowerCase()] : null,
      targetName,
      targetPos: targetName ? targetPosFor(listed?.position) : null,
      noTarget: completion === "incomplete" && statCrew && !targetName,
      hurried: /\bQB hurr/i.test(text),
      brokenUp: /\bbroken up\b/i.test(text),
    });
  }

  const teams = arr(obj(arr(obj(obj(summary).header).competitions)[0]).competitors).map((c) => ({
    side: str(obj(c).homeAway), abbr: str(obj(obj(c).team).abbreviation),
  }));
  const away = teams.find((t) => t.side === "away")?.abbr, home = teams.find((t) => t.side === "home")?.abbr;

  return {
    eventId,
    title: away && home ? `${away} at ${home}` : "",
    athletes: everyone.map(({ id, name, jersey, team, boxAttempts }) => ({ id, name, jersey, team, boxAttempts })),
    plays,
  };
}

// ── The marks ──────────────────────────────────────────────────────────────

export interface QbMarks {
  /** A sack and a throw are a Pass (an RPO is the user's to say); a run by him is a Run. */
  playType: "pass" | "run";
  /** Sack, or Throw Away for an incompletion that names no receiver; null leaves the board's own. */
  timing: "sack" | "throw_away" | null;
  /** The throw's marks; each null leaves the board's own. Kept on a likely throw-away too, for when it wasn't one. */
  completion: QBCompletion | null;
  targetPos: QBTargetPos | null;
  depthZone: QBDepthZone | null;
  /** The scorer wrote Shotgun. Its absence says nothing. */
  gun: boolean;
}

/**
 * What one play of his in the play-by-play sets on the board. Every mark stays the user's to change. A row
 * without a side opens on Center and a side without a row on Short, the board's own picks, and the bar says
 * which half the scorer didn't give.
 */
export function qbMarks(p: QbPbpPlay): QbMarks {
  if (p.kind !== "throw") {
    return { playType: p.kind === "run" ? "run" : "pass", timing: p.kind === "sack" ? "sack" : null, completion: null, targetPos: null, depthZone: null, gun: p.shotgun };
  }
  const { row, side } = throwSpot(p);
  return {
    playType: "pass",
    timing: p.noTarget ? "throw_away" : null,
    completion: p.completion,
    targetPos: p.targetPos,
    depthZone: row || side ? (`${row ?? "short"}_${side ?? "center"}` as QBDepthZone) : null,
    gun: p.shotgun,
  };
}

const ROW_LABEL: Record<DepthRow, string> = { short: "Short", mid: "Mid", deep: "Deep" };
const SIDE_LABEL: Record<ThrowSide, string> = { left: "Left", center: "Center", right: "Right" };
const POS_LABEL: Record<QBTargetPos, string> = { wr: "WR", rb: "RB", te: "TE" };

/** The marks in words: "WR · Mid Left · Caught · 16 air yards". */
export function qbMarksLabel(p: QbPbpPlay): string {
  if (p.kind === "sack") return "Sack";
  if (p.kind === "run") return "Run (or a scramble)";
  const { row, side } = throwSpot(p);
  const where = row && side ? `${ROW_LABEL[row]} ${SIDE_LABEL[side]}`
    : row ? `${ROW_LABEL[row]}, side not given`
    : side ? `${SIDE_LABEL[side]}, depth not given`
    : null;
  const air = p.airYards == null ? null
    : p.endZone ? `${p.airYards}+ air yards (end zone)`
    : p.airYards < 0 ? `caught ${-p.airYards} behind the line`
    : `${p.airYards} air ${p.airYards === 1 ? "yard" : "yards"}`;
  return [
    p.noTarget && "Throw Away (no receiver named)",
    p.targetPos && POS_LABEL[p.targetPos],
    where,
    p.completion === "caught" ? "Caught" : p.completion === "interception" ? "Interception" : "Incomplete",
    air,
  ].filter(Boolean).join(" · ");
}

/** "Q1 14:40 · 2nd & 6 at USC 39 · complete to Kayden Dixon-Wyatt, 20 yards". */
export function qbPlayLabel(p: QbPbpPlay): string {
  const n = Math.abs(p.yards), unit = n === 1 ? "yard" : "yards";
  const what = p.kind === "sack" ? `sacked, loss of ${n}`
    : p.kind === "run" ? (p.yards === 0 ? "run for no gain" : `run for ${p.yards < 0 ? "a loss of " : ""}${n} ${unit}`)
    : p.completion === "caught" ? `complete${p.targetName ? ` to ${p.targetName}` : ""}, ${p.yards === 0 ? "no gain" : `${p.yards < 0 ? "loss of " : ""}${n} ${unit}`}`
    : p.completion === "interception" ? "intercepted"
    : `incomplete${p.targetName ? ` to ${p.targetName}` : ""}`;
  const quarter = p.period > 4 ? "OT" : `Q${p.period}`;
  return [
    `${quarter} ${p.clock}`.trim(), p.spot, p.touchdown ? `${what}, touchdown` : what,
    p.hurried ? "QB hurried" : null,
    p.brokenUp ? "broken up" : null,
    p.noPlay ? "called back by a penalty" : p.penalty ? "flag on the play" : null,
  ].filter(Boolean).join(" · ");
}

// ── The queue ──────────────────────────────────────────────────────────────

export interface QbPbpQueue {
  /** His next play to chart; null when every one is charted. */
  next: QbPbpPlay | null;
  /** The play before it, for Back. */
  prev: QbPbpPlay | null;
  /** 1-based place of `next` among his plays, and how many there are. */
  number: number;
  total: number;
  /** Plays charted beyond the ones the play-by-play lists. */
  extra: number;
}

/**
 * Where the charting stands in one quarterback's play-by-play. Every play the user charts for a QB is one of
 * his own (a throw, a sack, a run), so the next one is simply the count charted so far, plus `skip` (the user's
 * Skip and Back for a play the tape and the scorer disagree on).
 */
export function qbPbpQueue(his: readonly QbPbpPlay[], charted: number, skip = 0): QbPbpQueue {
  const at = Math.max(0, Math.min(his.length, charted + skip));
  return {
    next: his[at] ?? null,
    prev: at > 0 ? his[at - 1] : null,
    number: Math.min(at + 1, his.length),
    total: his.length,
    extra: Math.max(0, charted + skip - his.length),
  };
}
