// ============================================================
// His depth chart drives Dynasty+ (stage D7a of the 2026-12-13 offseason depth
// chart plan). The user, 12/13: "me setting the depth chart should help drive
// the value of the QB, RB and TE's also in terms of team fit. Like if i have a
// QB set as QB2 then he should fall down the board, TE2 or 3 probably falls",
// and "whatever i put on the depth chart should actually drive what the Will
// Play (Post) says ... auto fills based on how i align the depth chart".
// Pure, client-safe. The writes: hooks/useChartLanding.ts (from the Depth
// Charts tab); the read: lib/scouting/teamLanding.ts (source "chart").
//
// Who: a drafted prospect on his board (draft_team set, linked to Sleeper by
// prospects.sleeper_id) at QB / RB / WR / TE, in the room of the team that
// drafted him, in a room the user ORDERED (a room that follows Sleeper says
// nothing of his). Only the class whose rookie season the chart is for
// (draft_class_year = chartSeason): when the chart moves on to the next season
// in September, what it last said stays (a class locks, as Dynasty+'s landing
// spot always has).
//
// What, saved on his row (prospects.landing_inputs.chart):
//   Vets ahead (all four positions; PECKING_VALUE untouched): the players his
//     chart puts ahead of him, not counting his own class's drafted rookies
//     (Dynasty+'s rookie competition already counts those taken ahead of him:
//     no double count) and not counting draft adds (no player yet).
//     Receivers are roles, not a ranking (the user, 12/13), and the table
//     counts the veterans competing for the three starting spots, so at WR:
//     a starter (X / Z / Slot) counts the other veteran starters; a backup
//     (Backup X / Z / Slot) counts the veteran starters; a depth receiver
//     (WR7+) everyone ahead.
//   Will Play (Post) (WR only): his place when it is X, Z or Slot; a backup
//     sets nothing (the user: "its a hard guess anyway"). The chart wins over
//     a hand edit; when he leaves those places the field goes back to blank
//     (his best role bucket), but only if the chart set it and nobody has
//     changed it since (the role the chart set is kept on his row as the
//     marker).
// ============================================================

import { placeLabel, type RoomLadder } from "./depthChartBuilder";
import { nflTeamId } from "./nflDraft";
import { ROOM_POSITIONS, type RoomPos } from "./nflRooms";
import type { LandingSaved } from "./scouting/teamLanding";

/** The Will Play (Post) roles the chart sets: the three starting receiver places (WR_SPOTS 0–2). */
export type ChartRole = "x" | "z" | "slot";
const WR_ROLES: readonly ChartRole[] = ["x", "z", "slot"];
const WR_STARTERS = 3;
const WR_BACKUPS_END = 6;

/** prospects.landing_inputs.chart: what his chart said of him. */
export interface ChartLandingSaved {
  /** The chart's season (= his class year: only his rookie season's chart writes). */
  season: number;
  /** The room's team (an NFL_TEAMS id) and position. */
  team: number;
  pos: RoomPos;
  /** His place: QB2, Slot, Backup X, WR7, … */
  place: string;
  /** Who counts as ahead of him (names, in the chart's order); its length is Vets ahead. */
  ahead: string[];
  /** The Will Play (Post) the chart set (WR starters only); null = it set none. */
  role: ChartRole | null;
  /** The day the chart first said this (YYYY-MM-DD); kept while it says the same. */
  day: string;
}

/** The prospect fields the chart reads and writes. */
export interface ChartLandingProspect {
  id: string;
  name: string;
  position: string;
  draft_class_year: number | null;
  draft_team: string | null;
  sleeper_id?: string | null;
  will_play_post: string | null;
  landing_inputs?: LandingSaved | null;
}

const isRoomPos = (pos: string): pos is RoomPos => ROOM_POSITIONS.includes(pos as RoomPos);

/**
 * What his chart says of him (without the day), or null when it says nothing: not a drafted QB / RB / WR / TE
 * linked to Sleeper, or he isn't in the room of the team that drafted him, or the user hasn't ordered that room.
 * `classRookies`: Sleeper ids of his class's drafted rookies (never counted ahead). The caller checks the season.
 */
export function chartLandingFor(
  p: Pick<ChartLandingProspect, "position" | "draft_team" | "sleeper_id">,
  ladders: ReadonlyMap<number, Record<RoomPos, RoomLadder>>,
  classRookies: ReadonlySet<string>,
): Omit<ChartLandingSaved, "season" | "day"> | null {
  if (!isRoomPos(p.position) || !p.sleeper_id) return null;
  const team = nflTeamId(p.draft_team);
  if (team == null) return null;
  const room = ladders.get(team)?.[p.position];
  if (!room?.edited) return null;
  const index = room.entries.findIndex((e) => e.kind === "player" && e.player.id === p.sleeper_id);
  if (index < 0) return null;

  const counted = (i: number): string | null => {
    const e = room.entries[i];
    if (!e || i === index || e.kind !== "player" || classRookies.has(e.player.id)) return null;
    return e.player.name;
  };
  const range = (from: number, to: number) =>
    Array.from({ length: Math.max(0, to - from) }, (_, k) => counted(from + k)).filter((n): n is string => n != null);

  let ahead: string[];
  if (p.position === "WR" && index < WR_BACKUPS_END) ahead = range(0, WR_STARTERS); // a starter or a backup: the veteran starters
  else ahead = range(0, index);
  return {
    team, pos: p.position, place: placeLabel(p.position, index), ahead,
    role: p.position === "WR" && index < WR_STARTERS ? WR_ROLES[index] : null,
  };
}

/** A well-formed saved chart read, else null (a stale or hand-edited value can't break a render). */
export function savedChart(raw: unknown): ChartLandingSaved | null {
  const c = raw as Partial<ChartLandingSaved> | null | undefined;
  if (!c || typeof c !== "object") return null;
  if (typeof c.season !== "number" || typeof c.team !== "number" || !isRoomPos(String(c.pos)) || typeof c.place !== "string") return null;
  if (!Array.isArray(c.ahead) || !c.ahead.every((n) => typeof n === "string")) return null;
  const role = c.role == null ? null : WR_ROLES.includes(c.role) ? c.role : null;
  return { season: c.season, team: c.team, pos: c.pos as RoomPos, place: c.place, ahead: c.ahead, role, day: typeof c.day === "string" ? c.day : "" };
}

/** The chart read that counts for Dynasty+: his rookie season's, for the team that drafted him and his position. */
export function chartFor(p: Pick<ChartLandingProspect, "position" | "draft_class_year" | "draft_team" | "landing_inputs">): ChartLandingSaved | null {
  const c = savedChart(p.landing_inputs?.chart);
  if (!c || c.season !== p.draft_class_year || c.pos !== p.position || c.team !== nflTeamId(p.draft_team)) return null;
  return c;
}

const same = (a: Omit<ChartLandingSaved, "day">, b: Omit<ChartLandingSaved, "day">) =>
  a.season === b.season && a.team === b.team && a.pos === b.pos && a.place === b.place && a.role === b.role
  && a.ahead.length === b.ahead.length && a.ahead.every((n, i) => n === b.ahead[i]);

/** One row to write: the whole new landing_inputs, and Will Play (Post) when it changes. */
export interface ChartLandingWrite {
  id: string;
  name: string;
  landing_inputs: LandingSaved | null;
  will_play_post?: string;
  /** What changed, in words (for the log and the tab's note). */
  what: string;
}

/**
 * The rows his chart changes, for the prospects of the class whose rookie season the chart is for (`season`).
 * Only rows whose chart read or Will Play (Post) would change; `day` stamps a read that changed.
 */
export function chartLandingWrites(
  prospects: readonly ChartLandingProspect[],
  ladders: ReadonlyMap<number, Record<RoomPos, RoomLadder>>,
  classRookies: ReadonlySet<string>,
  season: number,
  day: string,
): ChartLandingWrite[] {
  const out: ChartLandingWrite[] = [];
  for (const p of prospects) {
    if (p.draft_class_year !== season) continue;
    const before = savedChart(p.landing_inputs?.chart);
    const read = chartLandingFor(p, ladders, classRookies);
    const next: ChartLandingSaved | null = read
      ? { ...read, season, day: before && same(before, { ...read, season }) ? before.day : day }
      : null;

    // Will Play (Post): the chart's role; else back to blank when the chart set the role there now.
    const current = (p.will_play_post ?? "").trim();
    let willPlay: string | undefined;
    if (next?.role) { if (current !== next.role) willPlay = next.role; }
    else if (before?.role && current === before.role) willPlay = "";

    const chartChanged = next ? !before || !same(before, next) : before != null;
    if (!chartChanged && willPlay === undefined) continue;

    const inputs: Record<string, unknown> = { ...(p.landing_inputs ?? {}) };
    if (next) inputs.chart = next; else delete inputs.chart;
    const landing = Object.keys(inputs).length ? (inputs as LandingSaved) : null;
    const what = next
      ? `${next.place} at ${p.draft_team ?? "?"}, ${next.ahead.length} ahead${willPlay !== undefined ? `; Will Play (Post) ${willPlay || "blank"}` : ""}`
      : `off his chart${willPlay !== undefined ? "; Will Play (Post) blank" : ""}`;
    out.push({ id: p.id, name: p.name, landing_inputs: landing, ...(willPlay !== undefined ? { will_play_post: willPlay } : {}), what });
  }
  return out;
}

/** Sleeper ids of the class's drafted rookies: D4's matches (draftedRookies) and the board's linked prospects of the class. */
export function classRookieIds(
  matched: readonly { sleeperId: string | null }[],
  prospects: readonly Pick<ChartLandingProspect, "sleeper_id" | "draft_class_year" | "draft_team">[],
  season: number,
): Set<string> {
  const out = new Set<string>();
  for (const r of matched) if (r.sleeperId) out.add(r.sleeperId);
  for (const p of prospects) if (p.draft_class_year === season && p.draft_team && p.sleeper_id) out.add(p.sleeper_id);
  return out;
}

