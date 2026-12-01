// ============================================================
// A draft class as rookie rows (stage 16 of the 2026-11-29 prediction-model
// plan). Pure and client-safe: the projection-model cron builds the class
// that was just drafted (the app's draft cache matched to Sleeper's
// directory), and the browser builds the same rows from the draft board:
// before the draft from each prospect's place on the consensus big board
// (capital only: no team, the average room), and on draft night from the
// picks as they are applied to the board (his team's room read from the
// cron's last save).
// ============================================================

import { computeLeagueFpts, DEFAULT_SCORING } from "../helpers/scoring";
import { normalizeRookieName } from "../helpers/formatting";
import { draftSkillPosition, NFL_TEAMS, nflTeamId, type DraftPickRow } from "../nflDraft";
import { normalizeTeam } from "../helpers/teamCode";
import { SEASON_GAMES } from "./nextSeason";
import type { NextSeasonRow, RookieInfo } from "./outlook";
import { MODEL_POSITIONS, type ModelPosition } from "./playerLayer";
import { EARLY_PICK, projectRookie, roomVacancy, WEIGHT_FROM_PICK, type RookieInput, type RookieLine, type RookieModel, type RookieRoom } from "./rookieModel";

/** A draft's last pick (lib/scouting/dynastyScore.ts LAST_PICK: 2025's 257); a projected slot past it is undrafted. */
export const ROOKIE_LAST_PICK = 257;

/** Every team's rooms as the cron saves them with the next-season rows: team → position → room. */
export type RookieRooms = Record<string, Partial<Record<ModelPosition, RookieRoom>>>;

export interface RookieEntrant {
  sleeperId: string | null;
  name: string | null;
  pos: ModelPosition;
  /** Overall pick (null = undrafted). */
  pick: number | null;
  /** Before the draft: the picks his consensus place projects to (averaged; past the last pick = undrafted). */
  window?: { rank: number; from: number; to: number };
  /** His NFL team, Sleeper's spelling (null = none yet). */
  team: string | null;
  /** Age on September 1 of his rookie season. */
  age: number | null;
  /** Measured weight (only a TE's is read). */
  wt?: number | null;
}

/** An NFL team as the board or the draft cache wrote it (a nickname, an abbreviation) → Sleeper's code. */
export function rookieTeamCode(team: string | null | undefined): string | null {
  const id = nflTeamId(team);
  return id != null ? normalizeTeam(NFL_TEAMS[id]?.abbr[0]) : null;
}

/** The row's key in a save (projection_outlook_rows.gsis_id): a rookie has no gsis id until his first roster. */
export function rookieKey(classYear: number, e: Pick<RookieEntrant, "sleeperId" | "name" | "pick">): string {
  if (e.sleeperId) return `rookie:${e.sleeperId}`;
  return `rookie:${classYear}:${normalizeRookieName(e.name ?? "") || `pick${e.pick ?? "x"}`}`;
}

/** The synthetic id the mock rookie draft gives a rookie Sleeper hasn't listed (rookieProjection.ts). */
export const rookieNameId = (name: string): string => `rookie_${normalizeRookieName(name)}`;

const round = (s: Record<string, number>) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Math.round(v * 1000) / 1000]).filter(([, v]) => v !== 0)) as Record<string, number>;
const one = (x: number) => x.toFixed(1);
const pts = (st: Record<string, number>, pos: ModelPosition) => computeLeagueFpts(st, DEFAULT_SCORING, pos);

/** The line averaged over the picks a consensus place projects to (each pick's line weighted by its games). */
function windowLine(model: RookieModel, x: RookieInput, from: number, to: number): RookieLine {
  const lines: RookieLine[] = [];
  for (let p = from; p <= to; p++) lines.push(projectRookie(model, { ...x, pick: p > ROOKIE_LAST_PICK ? null : p }));
  const n = lines.length, games = lines.reduce((s, l) => s + l.games, 0);
  const st: Record<string, number> = {};
  for (const l of lines) for (const [k, v] of Object.entries(l.st)) st[k] = (st[k] ?? 0) + (v * l.games) / Math.max(games, 1e-9);
  const mid = lines[Math.floor(n / 2)];
  return {
    st, games: games / n, ppg: lines.reduce((s, l) => s + l.ppg, 0) / n, range: mid.range, hit: lines.reduce((s, l) => s + l.hit, 0) / n, hitCut: mid.hitCut,
    later: mid.later.map((_l, k) => ({ mult: lines.reduce((s, l) => s + l.later[k].mult, 0) / n, games: lines.reduce((s, l) => s + l.later[k].games, 0) / n })),
  };
}

const WORK: Record<ModelPosition, string> = { QB: "Pass attempts", RB: "Carries", WR: "Targets", TE: "Targets" };

/** One rookie's saved row, with plain-language reasons (default scoring). */
export function rookieRow(model: RookieModel, e: RookieEntrant, ctx: { classYear: number; room: RookieRoom | null; ahead: number }): NextSeasonRow {
  const m = model.pos[e.pos];
  const x: RookieInput = { pos: e.pos, pick: e.pick, age: e.age, ahead: ctx.ahead, room: ctx.room, wt: e.wt ?? null };
  const project = (input: RookieInput) => (e.window ? windowLine(model, input, e.window.from, e.window.to) : projectRookie(model, input));
  const line = project(x);
  const ppg = pts(line.st, e.pos);
  // The same pick in the average room, unweighed: what his capital alone says.
  const plain = project({ ...x, room: null, wt: null });
  const plainPpg = pts(plain.st, e.pos);
  const why: string[] = [];
  const offBoard = !!e.window && e.window.from > ROOKIE_LAST_PICK;
  if (offBoard) {
    why.push("Not on the consensus big board: projected undrafted");
  } else if (e.window) {
    const { rank, from, to } = e.window;
    why.push(`Projected pick ${rank} (his place on the consensus big board${from === to ? "" : `; picks ${from}–${Math.min(to, ROOKIE_LAST_PICK)} averaged${to > ROOKIE_LAST_PICK ? ", past that undrafted" : ""}`})`);
  } else {
    why.push(e.pick != null ? `Pick ${e.pick} of the ${ctx.classYear} draft` : "Undrafted");
  }
  why.push(`${e.pos}s ${e.window ? "projected" : e.pick != null ? "drafted" : "signed"} there: ${one(plainPpg)} points a game over ${one(plain.games)} games as rookies (the classes since ${model.trainedOn[0]}, the newest counting most)`);
  const usesRoom = (name: string) => [m.games, ...Object.values(m.stats)].some((f) => f.features.includes(name) && Math.abs(f.beta[f.features.indexOf(name)]) > 1e-6);
  if (!ctx.room) {
    why.push(e.team ? `${e.team}'s room isn't read yet: the average room` : "No team yet: the average room");
  } else {
    if (usesRoom("vac")) {
      const v = roomVacancy(e.pos, ctx.room), avg = roomVacancy(e.pos, m.room);
      const share = `${(100 * Math.abs(v)).toFixed(0)}% of the team's`, usual = `the average room has ${(100 * avg).toFixed(0)}% open`;
      why.push(v >= 0
        ? `${WORK[e.pos]} that left ${e.team ?? "his team"} since last season, net of the veterans who came: ${share} (${usual})`
        : `More veteran ${WORK[e.pos].toLowerCase()} came to ${e.team ?? "his team"} than left since last season: ${share} (${usual})`);
    }
    if (usesRoom("top")) {
      why.push(ctx.room.topPpg > 0 ? `The best ${e.pos} already there scored ${one(ctx.room.topPpg)} a game last season (the average room's: ${one(m.room.topPpg)})` : `No veteran ${e.pos} there played last season`);
    }
    const roomOnly = project({ ...x, wt: null });
    const dPpg = pts(roomOnly.st, e.pos) - plainPpg, dGames = roomOnly.games - plain.games;
    if (Math.abs(dPpg) >= 0.05 || Math.abs(dGames) >= 0.05) why.push(`His room moves the line ${dPpg >= 0 ? "+" : "−"}${Math.abs(dPpg).toFixed(1)} points a game and ${dGames >= 0 ? "+" : "−"}${Math.abs(dGames).toFixed(1)} games`);
  }
  if (e.pos === "TE" && usesRoom("wt_late") && (e.window ? e.window.rank : e.pick ?? 999) > WEIGHT_FROM_PICK) {
    if (e.wt != null) {
      const d = e.wt - m.wt;
      why.push(`Weighed ${Math.round(e.wt)} lb (drafted TEs average ${Math.round(m.wt)}): ${Math.abs(d) < 3 ? "about average" : d < 0 ? "past the first round, lighter tight ends draw more targets than their pick says" : "past the first round, heavier tight ends draw fewer targets than their pick says"}`);
    } else why.push("No measured weight: an average-sized tight end's line");
  }
  why.push(`Expected games: ${one(line.games)} of ${SEASON_GAMES} (rookies ${e.window ? "projected" : "taken"} there, healthy or not, playing or not)`);
  why.push(`Range: ${one(ppg * line.range[0])} to ${one(ppg * line.range[2])} points a game (where 6 in 10 rookies ${(e.pick ?? 999) <= EARLY_PICK || (e.window?.rank ?? 999) <= EARLY_PICK ? "from the first two rounds" : "from later rounds"} with 4+ games landed next to their projection)`);
  why.push(`Hit chance ${(100 * line.hit).toFixed(0)}%: a top-${line.hitCut} ${e.pos} season by points a game within three years`);
  const rookie: RookieInfo = {
    classYear: ctx.classYear, pick: offBoard ? null : e.window ? e.window.rank : e.pick, ...(e.window ? { projected: true } : {}),
    hit: Math.round(line.hit * 1000) / 1000, hitCut: line.hitCut, range: line.range,
    later: line.later.map((l) => ({ mult: Math.round(l.mult * 1000) / 1000, games: Math.round(l.games * 10) / 10 })),
  };
  return {
    gsis: rookieKey(ctx.classYear, e), sleeperId: e.sleeperId, name: e.name, pos: e.pos, team: e.team,
    age: e.age == null ? null : Math.round(e.age * 10) / 10, games: Math.round(line.games * 10) / 10, st: round(line.st), base: {}, baseGames: 0, why, rookie,
  };
}

/** A class's rows: `ahead` (same-position rookies his team took before him) is counted here. */
export function rookieClassRows(model: RookieModel, input: { classYear: number; entrants: readonly RookieEntrant[]; rooms: RookieRooms | null }): NextSeasonRow[] {
  return input.entrants.map((e) => {
    const ahead = e.pick == null || !e.team || e.window ? 0 : input.entrants.filter((o) => o !== e && !o.window && o.team === e.team && o.pos === e.pos && o.pick != null && o.pick < e.pick!).length;
    return rookieRow(model, e, { classYear: input.classYear, room: (e.team && !e.window ? input.rooms?.[e.team]?.[e.pos] : null) ?? null, ahead });
  });
}

/** Every team's rooms from a room lookup (what the cron saves beside the rows). */
export function allRookieRooms(teams: Iterable<string>, room: (team: string, pos: ModelPosition) => RookieRoom): RookieRooms {
  const out: RookieRooms = {};
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  for (const team of teams) {
    out[team] = {};
    for (const pos of MODEL_POSITIONS) {
      const r = room(team, pos);
      out[team][pos] = { vacTgt: r3(r.vacTgt), vacCarry: r3(r.vacCarry), vacPass: r3(r.vacPass), topPpg: r3(r.topPpg), topShare: r3(r.topShare), held: r3(r.held), passPg: r3(r.passPg), rushPg: r3(r.rushPg) };
    }
  }
  return out;
}

// ── The class that was just drafted (the cron) ───────────────

export interface DirectoryRookie {
  player_id: string;
  full_name: string | null;
  position: string | null;
  team: string | null;
  active?: boolean | null;
  age?: number | null;
  years_exp?: number | null;
  rookie_year?: number | null;
}

/**
 * `classYear`'s QB / RB / WR / TE: every drafted one (the app's draft cache), matched by name and position to
 * Sleeper's directory for his Sleeper id, then the undrafted rookies Sleeper has on a team. Nothing before the draft
 * (no picks cached): the board's projected picks cover that in the browser. `weights`: measured weight by
 * normalized name (the combine's), for the tight ends.
 */
export function draftedClass(input: {
  classYear: number;
  picks: readonly DraftPickRow[];
  directory: Readonly<Record<string, DirectoryRookie>> | null;
  /** Fraction of a year from today to September 1 of the class's season. */
  yearsToSeptember: number;
  weights?: ReadonlyMap<string, number>;
}): RookieEntrant[] {
  const picks = input.picks.filter((p) => p.year === input.classYear);
  if (picks.length === 0) return [];
  const isClass = (p: DirectoryRookie) => (p.rookie_year != null ? p.rookie_year === input.classYear : p.years_exp === 0);
  const byName = new Map<string, DirectoryRookie>();
  const listed: DirectoryRookie[] = [];
  for (const p of Object.values(input.directory ?? {})) {
    const pos = draftSkillPosition(p.position);
    if (!pos || !p.full_name || !isClass(p)) continue;
    listed.push(p);
    const key = `${pos}|${normalizeRookieName(p.full_name)}`;
    if (!byName.has(key)) byName.set(key, p);
  }
  const age = (p: DirectoryRookie | undefined) => (p?.age != null ? p.age + input.yearsToSeptember : null);
  const out: RookieEntrant[] = [];
  const used = new Set<string>();
  for (const pk of picks) {
    const pos = draftSkillPosition(pk.position);
    if (!pos) continue;
    const name = normalizeRookieName(pk.name);
    const hit = byName.get(`${pos}|${name}`);
    if (hit) used.add(hit.player_id);
    out.push({
      sleeperId: hit?.player_id ?? null, name: hit?.full_name ?? pk.name, pos, pick: pk.overall,
      team: (pk.nfl_team_id != null ? normalizeTeam(NFL_TEAMS[pk.nfl_team_id]?.abbr[0]) : null) ?? rookieTeamCode(pk.nfl_team), age: age(hit), wt: input.weights?.get(name) ?? null,
    });
  }
  // Undrafted: only the ones Sleeper names as this class and has on a team.
  for (const p of listed) {
    if (used.has(p.player_id) || p.rookie_year !== input.classYear || !p.team || p.active === false) continue;
    const pos = draftSkillPosition(p.position)!;
    out.push({ sleeperId: p.player_id, name: p.full_name, pos, pick: null, team: normalizeTeam(p.team), age: age(p), wt: input.weights?.get(normalizeRookieName(p.full_name ?? "")) ?? null });
  }
  return out;
}

// ── The draft board (the browser) ────────────────────────────

export interface BoardRookie {
  id: string;
  name: string;
  position: string;
  draft_pick: number | null;
  draft_round: number | null;
  draft_team: string | null;
  sleeper_id?: string | null;
  weight?: number | null;
}

/**
 * The board's prospects as entrants: a real pick once the draft result is on his row; before that his consensus
 * place (`rankOf`: null = not on the consensus board = projected undrafted, the user's rule of 2026-11-27) read over
 * the picks it projects to (`windowOf`: lib/scouting/dynastyScore.ts projectedPickWindow).
 */
export function boardEntrants<P extends BoardRookie>(
  prospects: readonly P[], rankOf: (p: P) => number | null, windowOf: (rank: number) => { from: number; to: number }, draftOver: boolean
): { prospect: P; entrant: RookieEntrant }[] {
  const out: { prospect: P; entrant: RookieEntrant }[] = [];
  for (const p of prospects) {
    const pos = draftSkillPosition(p.position);
    if (!pos) continue;
    const base = { sleeperId: p.sleeper_id ?? null, name: p.name, pos, age: null, wt: p.weight ?? null };
    if (p.draft_pick != null && p.draft_pick >= 1) {
      out.push({ prospect: p, entrant: { ...base, pick: p.draft_pick, team: rookieTeamCode(p.draft_team) } });
    } else if (draftOver) {
      // The draft is over and he wasn't taken.
      out.push({ prospect: p, entrant: { ...base, pick: null, team: rookieTeamCode(p.draft_team) } });
    } else {
      const rank = rankOf(p);
      if (rank == null) out.push({ prospect: p, entrant: { ...base, pick: null, team: null, window: { rank: ROOKIE_LAST_PICK + 1, from: ROOKIE_LAST_PICK + 1, to: ROOKIE_LAST_PICK + 1 } } });
      else out.push({ prospect: p, entrant: { ...base, pick: null, team: null, window: { rank, ...windowOf(rank) } } });
    }
  }
  return out;
}

/** The board's prospects as rookie rows, by prospect id (the Draft Hub's Proj column, the Simulator's mock rookie draft). */
export function boardRookieRows<P extends BoardRookie>(model: RookieModel, prospects: readonly P[], opts: {
  classYear: number;
  rooms: RookieRooms | null;
  rankOf: (p: P) => number | null;
  windowOf: (rank: number) => { from: number; to: number };
  draftOver: boolean;
}): Map<string, NextSeasonRow> {
  const pairs = boardEntrants(prospects, opts.rankOf, opts.windowOf, opts.draftOver);
  const rows = rookieClassRows(model, { classYear: opts.classYear, entrants: pairs.map((x) => x.entrant), rooms: opts.rooms });
  return new Map(pairs.map((x, i) => [x.prospect.id, rows[i]]));
}
