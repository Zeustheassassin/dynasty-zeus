// A charted game's play-by-play, read for one back: the carries and catches the official scorer gives him, in
// game order, and the marks each carry sets on the RB board before the user charts it (the user, 2026-12-23:
// he charts with the play-by-play beside him and marks a run from its yards and its down). Pure; client-safe.
//
// The feed is ESPN's (two open reads a game, app/api/scouting/play-by-play). Its game id is the one
// CollegeFootballData uses, so a game the context fill has matched (scouting_game_context.cfd_game_id) needs no
// link. ESPN writes a game in one of two wordings, by who scored it:
//   "(09:44) Shotgun #6 J.Buckley rush left for 5 yards gain to the WMU43 (...)"     the stat crew's
//   "Josh Williams run for 5 yds to the LSU 37" / "run for no gain" / "run for a loss of 4 yards"
// and names the runner on every play that counted. A run wiped out by a penalty ("NO PLAY") names nobody, and
// is worded the stat crew's way with the name as "Peoples,James" or "#6 J.Buckley": the runner is read from the
// text. The user charts those too, by what the run gained (2026-12-23: "if the runner gains 8 yards on the play
// and it gets called back by a holding i still generally mark it as a successfull run").

export interface PbpAthlete {
  id: string;
  name: string;
  jersey: string | null;
  /** His team's short name ("WMU"). */
  team: string;
  /** Carries in the box score; null when he has none there. */
  boxCarries: number | null;
}

export type PbpKind = "run" | "catch";

export interface PbpPlay {
  id: string;
  kind: PbpKind;
  athleteId: string;
  /** 1–4; 5+ is overtime. */
  period: number;
  /** The clock at the snap where the scorer gives it, else ESPN's for the play; "" when ESPN's is the drive's. */
  clock: string;
  down: number;
  /** Yards to go (to the goal line when it is goal to go). */
  distance: number;
  /** "2nd & 11 at WMU 38". */
  spot: string;
  /** What the play gained as it was run, before any penalty moved the ball. */
  yards: number;
  touchdown: boolean;
  /** A flag on the play; `noPlay` when it wiped the play out. */
  penalty: boolean;
  noPlay: boolean;
  shotgun: boolean;
}

export interface PlayByPlay {
  eventId: string;
  /** "EMU at WMU". */
  title: string;
  athletes: PbpAthlete[];
  /** Every carry and catch of the game, in game order. */
  plays: PbpPlay[];
}

// ── Reading ESPN's two answers ─────────────────────────────────────────────

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const num = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
};
/** The id inside one of ESPN's links ("…/athletes/5085006?lang=en"). */
const refId = (v: unknown, part: string): string => str(obj(v).$ref).match(new RegExp(`/${part}/(\\d+)`))?.[1] ?? "";

const RUN_VERB = /\b(?:rush|run)\b/i;
const GAIN = /for a loss of (\d+)|for no gain|for (\d+)\s*(?:yards?|yds?)(\s+loss)?/i;

/** The first gain worded after `from` in a play's text; null when none is. */
function gainAfter(text: string, from: number): number | null {
  const m = text.slice(from).match(GAIN);
  if (!m) return null;
  if (m[1] != null) return -Number(m[1]);
  if (m[2] == null) return 0;
  return m[3] ? -Number(m[2]) : Number(m[2]);
}

/** What a run gained as it was run, from the play's text; null when the text doesn't say. */
export function runYardsFromText(text: string): number | null {
  const td = text.match(/\b(\d+)\s+Yd\s+Run\b/i);
  if (td) return Number(td[1]);
  const verb = text.search(RUN_VERB);
  return verb < 0 ? null : gainAfter(text, verb);
}

/** What a catch gained, from the play's text; null when the text doesn't say. */
export function catchYardsFromText(text: string): number | null {
  const td = text.match(/\b(\d+)\s+Yd\s+pass\b/i);
  if (td) return Number(td[1]);
  const verb = text.search(/\bpass complete\b/i);
  return verb < 0 ? null : gainAfter(text, verb);
}

const SUFFIX = /\b(?:jr|sr|ii|iii|iv|v)\b/g;
/** A name for comparing: lower case, no dots or apostrophes, no Jr. / III, one space between words. */
export function normalName(s: string): string {
  return s.toLowerCase().replace(/[.'’`]/g, "").replace(SUFFIX, "").replace(/\s*,\s*/g, ",").replace(/\s+/g, " ").trim();
}

interface NamedAthlete extends PbpAthlete { first: string; last: string }

/**
 * The runner of a play that names nobody (a run wiped out by a penalty), from the words before "rush" / "run":
 * "First Last", "Last,First", or "#6 F.Last" with the number checked when ESPN has his.
 */
function runnerFromText(text: string, athletes: readonly NamedAthlete[]): NamedAthlete | null {
  const verb = text.search(RUN_VERB);
  if (verb < 0) return null;
  const before = normalName(text.slice(0, verb));
  for (const a of athletes) {
    const first = normalName(a.first), last = normalName(a.last);
    if (!first || !last) continue;
    if (before.endsWith(`${first} ${last}`) || before.endsWith(`${last},${first}`)) return a;
    const initial = `${first[0]}${last}`;
    if (before.endsWith(` ${initial}`) || before === initial) {
      const worn = before.slice(0, before.length - initial.length).match(/#(\d+)\s*$/)?.[1];
      if (!worn || !a.jersey || worn === a.jersey) return a;
    }
  }
  return null;
}

/**
 * The game's carries and catches from ESPN's two answers: the summary (for the box score's names) and the play
 * list (every play, with who ran or caught it). Throws when the play list isn't one.
 */
export function buildPlayByPlay(eventId: string, summary: unknown, playList: unknown): PlayByPlay {
  const items = arr(obj(playList).items);
  if (items.length === 0) throw new Error("ESPN has no play-by-play for this game");

  const named = new Map<string, NamedAthlete>();
  for (const t of arr(obj(obj(summary).boxscore).players)) {
    const team = str(obj(obj(t).team).abbreviation) || str(obj(obj(t).team).displayName);
    for (const c of arr(obj(t).statistics)) {
      const cat = obj(c), kind = str(cat.name);
      if (kind !== "rushing" && kind !== "receiving") continue;
      const carriesAt = arr(cat.keys).indexOf("rushingAttempts");
      for (const row of arr(cat.athletes)) {
        const a = obj(obj(row).athlete), id = str(a.id);
        if (!id) continue;
        const name = str(a.displayName) || `${str(a.firstName)} ${str(a.lastName)}`.trim();
        const parts = name.split(/\s+/);
        const had = named.get(id);
        const boxCarries = kind === "rushing" && carriesAt >= 0 ? num(arr(obj(row).stats)[carriesAt]) : null;
        named.set(id, {
          id, name, team,
          jersey: str(a.jersey) || null,
          first: str(a.firstName) || parts[0] || "",
          last: str(a.lastName) || parts.slice(1).join(" "),
          boxCarries: boxCarries ?? had?.boxCarries ?? null,
        });
      }
    }
  }
  const everyone = [...named.values()];

  // ESPN's own clock is the drive's in the games it words itself (most of a quarter's plays share one), so it
  // is shown only where it is one play's. The stat crew's wording opens with the clock at the snap.
  const espnClock = (p: Json) => `${num(obj(p.period).number) ?? 0}|${str(obj(p.clock).displayValue)}`;
  const clockUses = new Map<string, number>();
  for (const raw of items) clockUses.set(espnClock(obj(raw)), (clockUses.get(espnClock(obj(raw))) ?? 0) + 1);
  // The games ESPN words itself repeat a play now and then (the same words in the same situation, next to each
  // other or with one play between): the repeat isn't a second carry.
  const sameAs = (p: Json) => [str(p.text), num(obj(p.start).down), num(obj(p.start).distance), num(obj(p.start).yardsToEndzone), num(obj(p.period).number)].join("|");
  const seen = items.map((raw) => sameAs(obj(raw)));

  const plays: PbpPlay[] = [];
  for (const [i, raw] of items.entries()) {
    const p = obj(raw), start = obj(p.start), text = str(p.text);
    const down = num(start.down) ?? 0, distance = num(start.distance);
    // A two-point try and a kickoff have no down.
    if (down < 1 || down > 4 || distance == null) continue;
    if (seen[i] === seen[i - 1] || seen[i] === seen[i - 2]) continue;
    const type = str(obj(p.type).text);
    const parts = arr(p.participants).map((x) => ({ type: str(obj(x).type), id: refId(obj(x).athlete, "athletes") }));
    const rusher = parts.find((x) => x.type === "rusher" && x.id)?.id;
    const receiver = parts.find((x) => x.type === "receiver" && x.id)?.id;
    const noPlay = /\bNO PLAY\b/i.test(text);
    const penalty = type === "Penalty" || /\bpenalty\b/i.test(text);

    let kind: PbpKind | null = null, athleteId = "", yards: number | null = null;
    if (rusher) {
      kind = "run"; athleteId = rusher; yards = runYardsFromText(text);
    } else if (receiver && /\bpass complete\b/i.test(text)) {
      kind = "catch"; athleteId = receiver; yards = catchYardsFromText(text);
    } else if (type === "Penalty" && !/\bpass\b/i.test(text)) {
      const who = runnerFromText(text, everyone);
      if (who) { kind = "run"; athleteId = who.id; yards = runYardsFromText(text); }
    }
    if (!kind) continue;

    const short = str(start.shortDownDistanceText), at = str(start.possessionText);
    const snap = text.match(/^\((\d{1,2}):(\d{2})\)/);
    plays.push({
      id: str(p.id) || `${plays.length}`,
      kind, athleteId,
      period: num(obj(p.period).number) ?? 0,
      clock: snap ? `${Number(snap[1])}:${snap[2]}` : (clockUses.get(espnClock(p)) ?? 0) > 1 ? "" : str(obj(p.clock).displayValue),
      down, distance,
      spot: str(start.downDistanceText) || [short, at && `at ${at}`].filter(Boolean).join(" "),
      yards: yards ?? num(p.statYardage) ?? 0,
      touchdown: kind === "run" ? type === "Rushing Touchdown" : type === "Passing Touchdown",
      penalty, noPlay,
      shotgun: /shotgun/i.test(text),
    });
  }

  const teams = arr(obj(arr(obj(obj(summary).header).competitions)[0]).competitors).map((c) => ({
    side: str(obj(c).homeAway), abbr: str(obj(obj(c).team).abbreviation),
  }));
  const away = teams.find((t) => t.side === "away")?.abbr, home = teams.find((t) => t.side === "home")?.abbr;

  return {
    eventId,
    title: away && home ? `${away} at ${home}` : "",
    athletes: everyone.map(({ id, name, jersey, team, boxCarries }) => ({ id, name, jersey, team, boxCarries })),
    plays,
  };
}

/** ESPN's game id from what the user pasted: the game's link, or the number itself. Null when neither. */
export function eventIdFromLink(input: string): string | null {
  const s = input.trim();
  if (/^\d{6,12}$/.test(s)) return s;
  return s.match(/(?:gameId[/=]|event=)(\d{6,12})/i)?.[1] ?? null;
}

/**
 * The prospect among the game's ball carriers: his full name, else his last name with his first initial, and
 * only when one athlete fits (two backs of one name are left to the user to pick).
 */
export function matchAthlete(prospectName: string, athletes: readonly PbpAthlete[]): PbpAthlete | null {
  const want = normalName(prospectName);
  if (!want) return null;
  const exact = athletes.filter((a) => normalName(a.name) === want);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;
  const words = want.split(" ");
  if (words.length < 2) return null;
  const last = words.slice(1).join(" ");
  const close = athletes.filter((a) => {
    const n = normalName(a.name).split(" ");
    return n.length >= 2 && n.slice(1).join(" ") === last && n[0][0] === words[0][0];
  });
  return close.length === 1 ? close[0] : null;
}

// ── The marks ──────────────────────────────────────────────────────────────

/** The user's rule (2026-12-23): a run of this many yards is a success… */
export const SUCCESS_YARDS = 4;
/** …and short yardage / goal line is this many yards to go or fewer, on any down. */
export const SHORT_YARDAGE_TO_GO = 3;

export interface RunMarks {
  /** 4+ yards, a first down on a shorter run, or a touchdown. */
  success: boolean;
  thirdFourthDown: boolean;
  shortYardage: boolean;
  /** Stopped at the line or behind it. To the user the two are one thing, so a run for 0 sets both. */
  runStuff: boolean;
  hitBehindLine: boolean;
  /** The scorer wrote Shotgun. Its absence says nothing (one wording never gives the formation). */
  gun: boolean;
}

/** What one carry in the play-by-play sets on the board. Every mark stays the user's to change. */
export function runMarks(p: Pick<PbpPlay, "down" | "distance" | "yards" | "touchdown" | "shotgun">): RunMarks {
  const stuffed = p.yards <= 0;
  return {
    success: p.touchdown || p.yards >= SUCCESS_YARDS || (p.yards > 0 && p.yards >= p.distance),
    thirdFourthDown: p.down >= 3,
    shortYardage: p.distance <= SHORT_YARDAGE_TO_GO,
    runStuff: stuffed,
    hitBehindLine: stuffed,
    gun: p.shotgun,
  };
}

/** The marks in words, for the line that names the queued run: "3rd/4th down · Short yardage · Fail · Run Stuff · Hit behind the line". */
export function runMarksLabel(m: RunMarks): string {
  return [
    m.thirdFourthDown && "3rd/4th down",
    m.shortYardage && "Short yardage",
    m.success ? "Success" : "Fail",
    m.runStuff && "Run Stuff",
    m.hitBehindLine && "Hit behind the line",
  ].filter(Boolean).join(" · ");
}

/** "Q1 9:37 · 2nd & 11 at WMU 38 · 5 yards", with a called-back run said so. */
export function playLabel(p: PbpPlay): string {
  const yards = p.yards === 0 ? "no gain" : `${p.yards < 0 ? "loss of " : ""}${Math.abs(p.yards)} ${Math.abs(p.yards) === 1 ? "yard" : "yards"}`;
  const quarter = p.period > 4 ? "OT" : `Q${p.period}`;
  return [
    `${quarter} ${p.clock}`.trim(), p.spot, p.touchdown ? `${yards}, touchdown` : yards,
    p.noPlay ? "called back by a penalty" : p.penalty ? "flag on the play" : null,
  ].filter(Boolean).join(" · ");
}

// ── The queue ──────────────────────────────────────────────────────────────

export interface PbpQueue {
  /** His next carry to chart; null when every one is charted. */
  nextRun: PbpPlay | null;
  /** The carry before it, for Back. */
  prevRun: PbpPlay | null;
  /** 1-based place of `nextRun` among his carries, and how many there are. */
  runNumber: number;
  runTotal: number;
  /** A catch of his that comes before `nextRun` and isn't charted yet: the next route may be it. */
  dueCatch: PbpPlay | null;
  catchTotal: number;
  /** Carries charted beyond the ones the play-by-play lists. */
  extraRuns: number;
}

/**
 * Where the charting stands in one back's play-by-play. His carries are the backbone: a carry is always charted
 * as a carry, so the next one is simply the count of carries charted so far (plus `skip`, the user's Skip and
 * Back for a carry the tape and the scorer disagree on). The plays between two carries (blocks, routes, decoys)
 * don't move it, which is what keeps a run's marks waiting while he charts them. A catch is due only between
 * the carries around it: once the carry after it is charted, it is passed, caught or not.
 */
export function pbpQueue(
  his: readonly PbpPlay[],
  charted: { runs: number; catches: number },
  skip = 0,
): PbpQueue {
  const runs = his.filter((p) => p.kind === "run"), catches = his.filter((p) => p.kind === "catch");
  const place = new Map(his.map((p, i) => [p.id, i]));
  const at = Math.max(0, Math.min(runs.length, charted.runs + skip));
  const nextRun = runs[at] ?? null, prevRun = at > 0 ? runs[at - 1] : null;
  const passed = prevRun ? catches.filter((c) => place.get(c.id)! < place.get(prevRun.id)!).length : 0;
  const pending = catches[Math.max(charted.catches, passed)] ?? null;
  const dueCatch = pending && (!nextRun || place.get(pending.id)! < place.get(nextRun.id)!) ? pending : null;
  return {
    nextRun, prevRun,
    runNumber: Math.min(at + 1, runs.length), runTotal: runs.length,
    dueCatch, catchTotal: catches.length,
    extraRuns: Math.max(0, charted.runs + skip - runs.length),
  };
}

const NOT_A_CARRY = new Set(["pass_block", "run_block", "decoy", "route"]);

/** How many carries and how many caught targets are charted in one game (rb_plays rows). */
export function chartedCounts(
  gamePlays: readonly { run_type: string; targeted?: boolean | null; success: boolean | null }[],
): { runs: number; catches: number } {
  let runs = 0, catches = 0;
  for (const p of gamePlays) {
    if (!NOT_A_CARRY.has(p.run_type)) runs++;
    else if (p.run_type === "route" && p.targeted && p.success === true) catches++;
  }
  return { runs, catches };
}

/** The situation and carry tags a queued run sets (rb_plays tag columns). */
export function runTagValues(m: RunMarks): Record<string, boolean> {
  return { third_fourth_down: m.thirdFourthDown, short_yardage: m.shortYardage, hit_behind_line: m.hitBehindLine };
}
