// ============================================================
// League check (stage R12 of the 2026-12-02 site revamp plan). Pure.
// ============================================================
// Two reads built on the same grade (./owners/grades.ts, through the owner
// book), so a league the user is thinking of joining and a league they are
// thinking of leaving are judged alike:
//
//   buildLeagueCheck   any league, from Sleeper's public record of it
//                      (lib/server/leagueCheck.ts reads the facts: this
//                      season's league and the one before, their trades and
//                      pickups, a season of lineups, who owned each team a
//                      year ago). Out: the league's grade, each team's, and
//                      what stands out.
//   stayOrLeaveRows    the user's own leagues at renewal time: the grade the
//                      app already shows everywhere, plus the user's side of
//                      it (their own trades there, their offers answered) and
//                      what they have paid ahead.
//
// Neither hands out a verdict. The user (M-5): "just because odds are poor
// doesn't mean I want to leave", so a team's odds are never read here. And
// measured on the user's own marks (2026-12-03, 11 leagues set to Leaving
// against 24 Staying): nothing the app can count tells the two apart. The
// league grade doesn't (mean score 2.44 against 2.53), and the things to weigh
// below don't either (1.18 a league against 1.13). The user makes fewer trades
// of their own in the leagues they are leaving (2.1 against 6.2), but the
// three leagues with none at all are all ones they are keeping, so that is
// shown as a fact and not counted. The user's own words for why they leave
// are "inactive leagues or ones with players / a commissioner they don't
// like": the first is what this reads, the second only they know. So the read
// lists what there is to weigh and the call stays theirs ("Your plan").
// ============================================================
import { buildOwnerBook, type ActivityGrade, type GradeWindows, type LeagueActivity, type OwnerAdd, type OwnerBook, type OwnerLineupWeek, type OwnerTrade } from "./owners/ownerBook";
import type { GradePartKey } from "./owners/grades";
import { leagueFormat, type LeagueFormat } from "./leagueFormat";
import { isDynastyLeague } from "./leagueType";
import type { SleeperLeague } from "../types";

/** The lines the signs are drawn at (measured on the user's leagues 2026-12-03; see HANDOFF's R12 entry). */
export const LEAGUE_CHECK_RULES = {
  /** This share of the teams with a new owner since last season stands out: 5 of 12. In the user's 34 leagues with a
   *  season before, a quarter of the teams changed owners in the middle league and a third in 13 of them (so a third
   *  is ordinary); the most was 5 of 12. */
  changedShare: 0.4,
  /** This many owners graded F stands out (one in ten owners grades F; 35 of the user's 37 leagues have two or fewer). */
  failingOwners: 3,
  /** The user's settled offers a league needs before "left unanswered" is said, and the share answered under which it is. */
  minOffers: 4,
  answeredShare: 0.5,
} as const;

/**
 * When a Sleeper league (or draft) was made, read from its id. Sleeper's ids carry their own clock: the id shifted
 * right 22 bits is milliseconds since 2016-02-01T21:35:09Z (measured 2026-12-03 on 144 drafts, whose `created`
 * Sleeper also gives: every one within 19 ms). A season's league holds the trades made from the day it was created,
 * so this is where a league's record begins. Null for anything that isn't an id.
 */
export function sleeperIdTime(id: string | null | undefined): number | null {
  if (!id || !/^\d{15,20}$/.test(id)) return null;
  return Number(BigInt(id) >> BigInt(22)) + SLEEPER_ID_EPOCH_MS;
}
const SLEEPER_ID_EPOCH_MS = 1_454_362_509_300;

// ── What the server reads ────────────────────────────────────

export interface LeagueCheckFacts {
  /** The league asked for, as Sleeper has it. */
  league: SleeperLeague;
  /** The league's seasons, newest first (the first is the league itself). */
  seasons: Array<{ leagueId: string; season: string }>;
  /** The league goes back further than was walked. */
  olderSeasons: boolean;
  rosters: Array<{ rosterId: number; ownerId: string | null; coOwners: string[] }>;
  users: Array<{ userId: string; name: string; avatar: string | null; commissioner: boolean }>;
  /** Roster id → who owned the team a season ago (null = nobody). Null when there is no season before, or it couldn't be read. */
  previousOwners: Record<string, string | null> | null;
  /** When the startup draft ended (0 = none in the seasons read). */
  startupEnd: number;
  /** Where the trades and pickups begin. */
  recordFrom: number;
  trades: OwnerTrade[];
  adds: OwnerAdd[];
  lineupWeeks: OwnerLineupWeek[];
  /** The season the lineups were read from (null = none finished yet). */
  lineupSeason: string | null;
  /** What couldn't be read from Sleeper, in words ("3 weeks of 2025 transactions"). */
  missing: string[];
  readAt: number;
}

// ── The read ─────────────────────────────────────────────────

export type SignTone = "bad" | "good" | "note";
export interface LeagueSign { tone: SignTone; text: string }

export interface LeagueCheckTeam {
  rosterId: number;
  ownerId: string | null;
  name: string;
  avatar: string | null;
  commissioner: boolean;
  /** A different owner than a season ago (null = no season before to compare). */
  changed: boolean | null;
  grade: ActivityGrade | null;
  recentGrade: ActivityGrade | null;
  activity: GradeWindows | null;
}

export interface LeagueCheckRead {
  leagueId: string;
  name: string;
  season: string;
  avatar: string | null;
  format: LeagueFormat;
  dynasty: boolean;
  /** Seasons the league has run (as far back as was walked) and the first of them. */
  seasons: number;
  firstSeason: string;
  olderSeasons: boolean;
  teamCount: number;
  activity: LeagueActivity | null;
  teams: LeagueCheckTeam[];
  openTeams: number;
  changedHands: number | null;
  /** Owners graded F on this league alone. */
  failingOwners: number;
  /** Commissioners by name (one may have no team). */
  commissioners: string[];
  signs: LeagueSign[];
  recordFrom: number;
  lineupSeason: string | null;
  missing: string[];
  readAt: number;
}

const pct = (share: number) => `${Math.round(share * 100)}%`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const monthYear = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

const partValue = (activity: LeagueActivity | null, key: GradePartKey) => activity?.activity.overall.read?.parts.find((p) => p.key === key) ?? null;

/** The activity lines both reads share: how much the league trades, and whether lineups get set. */
function activitySigns(activity: LeagueActivity | null): LeagueSign[] {
  const out: LeagueSign[] = [];
  const read = activity?.activity.overall.read;
  if (!read) return out;
  const trades = partValue(activity, "trades");
  if (trades) {
    const rate = `${trades.value.toFixed(1)} trades a team a year`;
    if (read.grade === "A" || read.grade === "B") out.push({ tone: "good", text: `Active: grade ${read.grade}, ${rate}.` });
    else if (read.grade === "D") out.push({ tone: "bad", text: `Slow: grade D, ${rate}.` });
    else if (read.grade === "F") out.push({ tone: "bad", text: `Inactive: grade F, ${rate}.` });
  }
  const lineups = partValue(activity, "lineups");
  if (lineups && (lineups.grade === "D" || lineups.grade === "F")) out.push({ tone: "bad", text: `Lineups left unset: set in ${pct(lineups.value)} of team-weeks.` });
  return out;
}

function ownershipSigns(teams: number, open: number, changed: number | null, failing: number): LeagueSign[] {
  const out: LeagueSign[] = [];
  if (open > 0) out.push({ tone: "bad", text: `${open} of ${teams} teams ${open === 1 ? "has" : "have"} no owner.` });
  if (changed != null && teams > 0 && changed >= Math.ceil(teams * LEAGUE_CHECK_RULES.changedShare)) {
    out.push({ tone: "bad", text: `${changed} of ${teams} teams changed owners since last season.` });
  }
  if (failing >= LEAGUE_CHECK_RULES.failingOwners) out.push({ tone: "bad", text: `${failing} owners grade F: next to no trades or pickups.` });
  return out;
}

/** Whether a team has a different owner than a season ago; a co-owner taking it over isn't a change. */
function changedOwner(previous: Record<string, string | null> | null, roster: { rosterId: number; ownerId: string | null; coOwners: readonly string[] }): boolean | null {
  if (!previous || !(String(roster.rosterId) in previous)) return null;
  const before = previous[String(roster.rosterId)];
  if (roster.ownerId == null) return null;
  if (before == null) return true;
  return before !== roster.ownerId && !roster.coOwners.includes(before);
}

/** A league's read from the facts Sleeper's public record gives. */
export function buildLeagueCheck(facts: LeagueCheckFacts): LeagueCheckRead {
  const { league } = facts;
  const leagueId = String(league.league_id);
  const users = new Map(facts.users.map((u) => [u.userId, u]));
  const book = buildOwnerBook({
    leagues: [{
      leagueId, name: league.name,
      rosters: facts.rosters.map((r) => ({ rosterId: r.rosterId, ownerId: r.ownerId, coOwners: r.coOwners, players: [] })),
      names: Object.fromEntries(facts.users.map((u) => [u.userId, u.name])),
      startupEnd: facts.startupEnd,
    }],
    trades: facts.trades, adds: facts.adds, lineupWeeks: facts.lineupWeeks,
    now: facts.readAt, players: {}, values: {}, detailLeagues: new Set(), recordFrom: facts.recordFrom,
  });
  const activity = book.league(leagueId);
  const teams: LeagueCheckTeam[] = facts.rosters.map((r) => {
    const read = book.team(leagueId, r.rosterId);
    const user = r.ownerId ? users.get(r.ownerId) : undefined;
    return {
      rosterId: r.rosterId, ownerId: r.ownerId,
      name: r.ownerId ? user?.name ?? `Team ${r.rosterId}` : "No owner",
      avatar: user?.avatar ?? null, commissioner: user?.commissioner === true,
      changed: changedOwner(facts.previousOwners, r),
      grade: r.ownerId ? read?.grade ?? null : null, recentGrade: r.ownerId ? read?.recentGrade ?? null : null,
      activity: read?.activity ?? null,
    };
  });
  const openTeams = teams.filter((t) => t.ownerId == null).length;
  const changedHands = facts.previousOwners ? teams.filter((t) => t.changed === true).length : null;
  const failingOwners = teams.filter((t) => t.grade === "F").length;
  const format = leagueFormat(league);
  const dynasty = isDynastyLeague(league);
  const seasons = facts.seasons.length;
  const firstSeason = facts.seasons[seasons - 1]?.season ?? String(league.season);

  const signs: LeagueSign[] = [];
  if (!dynasty) signs.push({ tone: "bad", text: `Not a dynasty league${format.bestBall ? " (best ball)" : ""}: the app only follows dynasty leagues, so it wouldn't show up here.` });
  if (format.qb === "1QB") signs.push({ tone: "bad", text: "One quarterback: every league you play is Superflex or 2QB." });
  if (!activity?.activity.overall.read) signs.push({ tone: "note", text: `Too little on record to grade: it starts ${monthYear(facts.recordFrom)}.` });
  signs.push(...activitySigns(activity), ...ownershipSigns(teams.length, openTeams, changedHands, failingOwners));
  if (changedHands === 0 && openTeams === 0) signs.push({ tone: "good", text: "Every owner is back from last season." });
  if (seasons === 1 && !facts.olderSeasons) signs.push({ tone: "note", text: `First season (${firstSeason}): nothing before it to judge the league on.` });
  else if (seasons >= 3 || facts.olderSeasons) signs.push({ tone: "good", text: `Running since ${facts.olderSeasons ? "before " : ""}${firstSeason}: season ${seasons}${facts.olderSeasons ? " or later" : ""} of this league.` });

  return {
    leagueId, name: league.name, season: String(league.season), avatar: league.avatar ?? null, format, dynasty,
    seasons, firstSeason, olderSeasons: facts.olderSeasons, teamCount: teams.length, activity, teams,
    openTeams, changedHands, failingOwners,
    commissioners: facts.users.filter((u) => u.commissioner).map((u) => u.name),
    signs, recordFrom: facts.recordFrom, lineupSeason: facts.lineupSeason, missing: facts.missing, readAt: facts.readAt,
  };
}

/** Where a score would sit among the user's own leagues' scores: 1 = above them all. Null with nothing to compare. */
export function rankAmong(score: number | null | undefined, own: readonly number[]): { rank: number; of: number } | null {
  if (score == null || !Number.isFinite(score) || own.length === 0) return null;
  return { rank: 1 + own.filter((s) => s > score).length, of: own.length + 1 };
}

// ── What was typed into the box ──────────────────────────────

export type LeagueCheckQuery = { kind: "league"; leagueId: string } | { kind: "user"; username: string } | { kind: "bad"; why: string };

const USERNAME = /^[A-Za-z0-9_\-.]{1,50}$/;

/** A league id, a Sleeper league link, or a member's username. */
export function parseLeagueCheckInput(text: string): LeagueCheckQuery {
  const raw = text.trim();
  if (!raw) return { kind: "bad", why: "Type a league id, a Sleeper league link or a member's username." };
  const link = raw.match(/leagues?\/(\d{6,20})/i);
  if (link) return { kind: "league", leagueId: link[1] };
  // Sleeper's ids are 18 or 19 digits; a username is never that.
  if (/^\d{15,20}$/.test(raw)) return { kind: "league", leagueId: raw };
  const username = raw.replace(/^@/, "");
  if (USERNAME.test(username)) return { kind: "user", username };
  return { kind: "bad", why: "That isn't a league id, a Sleeper league link or a username." };
}

// ── Stay or leave: the user's own leagues ────────────────────

export interface StayOrLeaveInput {
  leagues: readonly SleeperLeague[];
  /** The owner book over the user's leagues (hooks/useOwnerBook.ts). */
  book: OwnerBook | null;
  /** Each league's rosters as loaded (null owner = an open team). */
  rosters: (leagueId: string) => ReadonlyArray<{ roster_id: number; owner_id: string | null; co_owners?: readonly string[] | null }> | undefined;
  /** Roster id → last season's owner, per league (undefined = not read yet; null = no season before). */
  previousOwners: Record<string, Record<string, string | null> | null | undefined>;
  myOwnerId: string | null;
  /** The user's plan for a league ("staying", "on_fence", "leaving" or ""), and whether they run it. */
  plan: (leagueId: string) => string;
  runs: (leagueId: string) => boolean;
  /** Seasons the user has marked paid in a league. */
  paidSeasons: (leagueId: string) => readonly number[];
  awaitingRenewal: (league: SleeperLeague) => boolean;
}

export interface StayOrLeaveRow {
  leagueId: string;
  league: SleeperLeague;
  name: string;
  plan: string;
  runs: boolean;
  awaitingRenewal: boolean;
  activity: LeagueActivity | null;
  /** The grade's score, for sorting (null = not graded), and the last six months' (to set a checked league beside). */
  score: number | null;
  recentScore: number | null;
  teamCount: number;
  openTeams: number;
  changedHands: number | null;
  failingOwners: number;
  /** The user's own trades here on record, and where that record starts (null = their team wasn't found). */
  mine: { trades: number; from: number } | null;
  /** The user's settled offers here (counted from the day the grade counts answers), and how many got an answer. */
  offers: { settled: number; answered: number };
  /** Seasons after this one already paid. */
  paidAhead: number[];
  /** Things to weigh, in words. Never the team's odds. */
  concerns: string[];
  /** What pulls the other way. */
  holds: string[];
}

export function stayOrLeaveRows(input: StayOrLeaveInput): StayOrLeaveRow[] {
  const { book, myOwnerId } = input;
  return input.leagues.map((league) => {
    const leagueId = String(league.league_id);
    const rosters = input.rosters(leagueId) ?? [];
    const activity = book?.league(leagueId) ?? null;
    const previous = input.previousOwners[leagueId] ?? null;
    let openTeams = 0, changed = 0, failingOwners = 0;
    const offers = { settled: 0, answered: 0 };
    let mine: StayOrLeaveRow["mine"] = null;
    for (const r of rosters) {
      const owner = r.owner_id ?? null;
      if (owner == null) { openTeams++; continue; }
      const isMine = !!myOwnerId && (owner === myOwnerId || (r.co_owners ?? []).includes(myOwnerId));
      const team = book?.team(leagueId, Number(r.roster_id)) ?? null;
      if (isMine) {
        if (team) mine = { trades: team.activity.overall.trades, from: team.activity.overall.from };
        continue;
      }
      if (changedOwner(previous, { rosterId: Number(r.roster_id), ownerId: owner, coOwners: [...(r.co_owners ?? [])] }) === true) changed++;
      // One grade an owner across the leagues shared with them (G-6), as every other screen shows it.
      if (book?.owner(owner)?.grade === "F") failingOwners++;
      if (team) { offers.settled += team.activity.overall.offers; offers.answered += team.activity.overall.answered; }
    }
    const changedHands = previous ? changed : null;
    const season = Number(league.season);
    const paidAhead = input.paidSeasons(leagueId).filter((y) => y > season).sort((a, b) => a - b);
    const plan = input.plan(leagueId);
    const runs = input.runs(leagueId);

    const concerns = [
      ...activitySigns(activity).filter((s) => s.tone === "bad"),
      ...ownershipSigns(rosters.length, openTeams, changedHands, failingOwners),
    ].map((s) => s.text);
    if (offers.settled >= LEAGUE_CHECK_RULES.minOffers && offers.answered / offers.settled < LEAGUE_CHECK_RULES.answeredShare) {
      concerns.push(`${offers.settled - offers.answered} of your ${offers.settled} offers here went unanswered.`);
    }
    const holds: string[] = [];
    const read = activity?.activity.overall.read;
    if (read && (read.grade === "A" || read.grade === "B")) holds.push(`Active league: grade ${read.grade}.`);
    if (runs) holds.push("You run it.");
    if (paidAhead.length) holds.push(`Paid ahead: ${paidAhead.join(", ")}.`);

    return {
      leagueId, league, name: league.name, plan, runs, awaitingRenewal: input.awaitingRenewal(league),
      activity, score: read?.score ?? null, recentScore: activity?.activity.recent.read?.score ?? null, teamCount: rosters.length, openTeams, changedHands, failingOwners,
      mine, offers, paidAhead, concerns, holds,
    };
  });
}

/** Most to weigh first, then the lowest grade; a league not graded yet goes last among its equals. */
export function sortStayOrLeave(rows: readonly StayOrLeaveRow[]): StayOrLeaveRow[] {
  return [...rows].sort((a, b) => b.concerns.length - a.concerns.length || (a.score ?? 9) - (b.score ?? 9) || a.name.localeCompare(b.name));
}

/** The user's own trades in a league, as a plain fact (shown, never counted: see the note at the top). */
export function ownTradesLine(mine: StayOrLeaveRow["mine"]): string | null {
  if (!mine) return null;
  return `${mine.trades === 0 ? "no trades" : plural(mine.trades, "trade")} of your own here since ${monthYear(mine.from)}`;
}

/** The one-line summary of a row: how much there is to weigh. Never "leave". */
export function weighLine(concerns: number): string {
  return concerns === 0 ? "Nothing stands out" : `${plural(concerns, "thing")} to weigh`;
}
