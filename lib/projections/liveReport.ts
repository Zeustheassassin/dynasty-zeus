// ============================================================
// The game statuses a team has just posted, before nflverse has them
// (2026-12-04, with the "run the model now" button).
// ============================================================
// The model reads the week's injury report from nfl_injury_reports, which
// the nfl-data cron fills from nflverse's file, and nflverse rebuilds that
// file once a night (about 2 am Eastern). A team posts its game statuses two
// days before its game (Friday afternoon for a Sunday game), so from then
// until the next morning's read the model doesn't know them: a run on Friday
// evening would project Friday's news from Thursday's report.
//
// ESPN's league injury feed (the one the post-inactives refresh reads) has
// them within minutes, as a status plus a one-line note in a fixed wording:
//   "Higgins (hamstring) is listed as questionable for Sunday's game against
//    the Browns after upgrading to full practice participation Friday."
//   "Goedert (shoulder) has been ruled out for Sunday's contest in Arizona."
// A status counts here only when the note says it is the status FOR THE
// GAME (a mid-week "did not participate in practice Thursday" carries the
// same "Questionable" tag and is not one, and "questionable to return" is
// about a game under way). The note's practice level is read when it names
// exactly one; otherwise the practice is left unknown, which the chance to
// play reads as the status alone.
//
// What the run does with them (lib/server/projectionLiveRun.ts): a player
// with no game status on the saved report gets this one as his own. His
// team's report isn't read as posted because of it: a teammate Sleeper still
// tags Questionable stays held back until nflverse has the whole report.
// Pure: the feed's JSON in, gsis ids out.
// ============================================================

import { normalizeTeam } from "../helpers/teamCode";
import type { PracticeCode, ReportCode } from "./availability";
import { espnAthleteId, type EspnInjuryFeed } from "./inactives";

/** A note older than this before the kickoff is about an earlier report (statuses come out two days before a game). */
export const GAME_STATUS_WINDOW_MS = 72 * 3600_000;

export interface LiveGameStatus {
  status: ReportCode;
  /** The last practice, when the note names one level. */
  practice: PracticeCode | null;
  /** When ESPN posted the note (ms). */
  at: number;
  team: string;
  /** The injury ESPN names ("Hamstring"), for a player the saved report doesn't list at all. */
  injury: string | null;
  note: string;
}

const DAY = "(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)";
/** "… listed as questionable for Sunday's game", "… has been ruled out for Sunday night's contest", "… is doubtful for Monday". */
const FOR_THE_GAME = new RegExp(`\\b(questionable|doubtful|out)\\s+for\\s+(?:this\\s+|next\\s+)?(?:${DAY}|week\\s+\\d+|the\\s+(?:game|contest|matchup))`, "i");
const WONT_PLAY = new RegExp(`\\b(?:won't|will not|is not expected to|isn't expected to)\\s+play\\s+(?:in\\s+)?(?:${DAY}|week\\s+\\d+|this week)`, "i");
const TO_RETURN = /\b(?:questionable|doubtful|out)\s+to\s+return\b/i;

const PRACTICE: [PracticeCode, RegExp][] = [
  ["FP", /\bfull(?:y)?\s+(?:practice|participa\w+|session)|\bfull participant|\bpractic\w+\s+(?:fully|in full)\b|\bfull practice\b/i],
  ["LP", /\blimited\s+(?:practice|participa\w+|participant|session|fashion|capacity)|\b(?:was|were|being|remained)\s+limited\b|\bpractic\w+\s+in\s+a\s+limited\b/i],
  ["DNP", /\b(?:did not|didn't|does not|doesn't|won't|will not)\s+(?:practice|participate|take part)|\bmissed\s+(?:\w+\s+)?practice|\b(?:sat|held|sitting)\s+out\s+(?:of\s+)?(?:\w+\s+)?practice|\bremained sidelined\b|\bnot practicing\b/i],
];

/** The game status a note states (null = it doesn't: a practice note, an in-game one, a blank). */
export function noteGameStatus(note: string | null | undefined): ReportCode | null {
  const text = (note ?? "").trim();
  if (!text || TO_RETURN.test(text)) return null;
  const m = FOR_THE_GAME.exec(text);
  if (m) return m[1].toLowerCase() === "out" ? "Out" : m[1].toLowerCase() === "doubtful" ? "Doubtful" : "Questionable";
  return WONT_PLAY.test(text) ? "Out" : null;
}

/** The practice level a note names (null = none, or more than one: "limited Thursday, full Friday"). */
export function notePractice(note: string | null | undefined): PracticeCode | null {
  const text = note ?? "";
  const hits = PRACTICE.filter(([, re]) => re.test(text)).map(([code]) => code);
  return hits.length === 1 ? hits[0] : null;
}

const FEED_STATUS: Record<string, ReportCode> = { questionable: "Questionable", doubtful: "Doubtful", out: "Out" };

/**
 * Each player's game status for his team's next game, from the notes ESPN posted in the GAME_STATUS_WINDOW_MS before
 * its kickoff. The feed's own status and the note must agree (a note that says "questionable for Sunday" under an
 * "Out" tag is stale one way or the other). `kickoffs`: team → its next game's kickoff (ms). `espnToGsis`: ESPN
 * athlete id → gsis.
 */
export function readGameStatuses(
  feed: EspnInjuryFeed | null | undefined, kickoffs: ReadonlyMap<string, number>, espnToGsis: ReadonlyMap<string, string>, now: number
): Map<string, LiveGameStatus> {
  const out = new Map<string, LiveGameStatus>();
  for (const t of feed?.injuries ?? []) {
    for (const i of t.injuries ?? []) {
      const team = normalizeTeam(i.athlete?.team?.abbreviation);
      const kickoff = team ? kickoffs.get(team) : undefined;
      const at = i.date ? Date.parse(i.date) : NaN;
      if (!team || kickoff == null || !Number.isFinite(at) || at > now || at >= kickoff || at < kickoff - GAME_STATUS_WINDOW_MS) continue;
      const status = noteGameStatus(i.shortComment);
      if (!status || FEED_STATUS[(i.status ?? "").trim().toLowerCase()] !== status) continue;
      const id = espnAthleteId(i.athlete?.links);
      const gsis = id ? espnToGsis.get(id) : undefined;
      if (!gsis) continue;
      const before = out.get(gsis);
      if (!before || at > before.at) out.set(gsis, { status, practice: notePractice(i.shortComment), at, team, injury: i.details?.type?.trim() || null, note: (i.shortComment ?? "").trim() });
    }
  }
  return out;
}
