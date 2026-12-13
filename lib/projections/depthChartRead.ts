// ============================================================
// What the next-season model reads from the user's depth chart (offseason
// depth chart plan D3, 2026-12-13). Pure: the projection cron builds it from
// the newest saved chart (user_depth_charts, migration 142; the builder is
// lib/depthChartBuilder.ts) and the class's real draft picks.
// ============================================================
//   place       his place in a room the user ordered (QB and RB only: the
//               rooms the model has a chart fit for), counting the room's
//               draft adds and only the players still in it. A room the user
//               never touched gives nobody a place (it follows Sleeper's
//               chart, which D1 measured as adding nothing).
//   rookiesIn   the draft capital a team spends at a position this spring:
//               the real picks once the class's draft is in (a team with none
//               at the position: 0); before it, the user's draft adds in that
//               room at a representative pick per round; else unknown (the
//               model reads the position's average).
//   moves       handled where the stays / goes calls are (lib/server/
//               nextSeasonRoster.ts buildRosterFacts): a move adds where he
//               goes.
// ============================================================

import { draftCapital, DRAFT_ADD_PICK, placeAt, type ChartPlace } from "./nextSeason";
import type { ModelPosition } from "./playerLayer";
import { DRAFT_ROUND_LABEL, parseDraft, type DepthChartDoc, type DraftRound } from "../depthChartBuilder";
import { NFL_TEAMS, nflTeamId } from "../nflDraft";

/** The positions whose order is read (the model ships a chart fit for these). */
export const CHART_READ_POSITIONS: readonly ModelPosition[] = ["QB", "RB"];

/** An NFL_TEAMS id → the team code the model's rows use (Sleeper's spelling). */
export const teamCode = (teamId: number | null | undefined): string | null => (teamId != null ? NFL_TEAMS[teamId]?.abbr[0] ?? null : null);

/** One of the class's real picks at a fantasy position. */
export interface ClassPick { team: string; pos: ModelPosition; overall: number }

export interface ChartRead {
  /** His place in a room the user ordered on his next team (null = not charted there). */
  place(sleeperId: string | null, team: string | null, pos: ModelPosition): { place: ChartPlace; label: string } | null;
  /** The capital arriving at the position on the team (null = not known: the model's average). */
  rookiesIn(team: string | null, pos: ModelPosition): { capital: number; from: "draft" | "chart"; label: string } | null;
  /** Rooms with an order the model reads, and teams with draft adds (for the run's notes). */
  summary: { orderedRooms: number; draftAdds: number; realPicks: number };
}

export function readChart(input: {
  doc: DepthChartDoc | null;
  /** Sleeper id → his team next season as the chart sees it (a code; null = none). */
  teamOf: (sleeperId: string) => string | null;
  /** The class's real picks; null or empty = its draft isn't in. */
  picks: readonly ClassPick[] | null;
}): ChartRead {
  const doc = input.doc;
  const draftIn = (input.picks?.length ?? 0) > 0;
  const placeOf = new Map<string, { place: ChartPlace; label: string }>(); // `${team}|${pos}|${sleeperId}`
  const adds = new Map<string, DraftRound[]>(); // `${team}|${pos}`
  let orderedRooms = 0, draftAdds = 0;
  for (const [teamId, rooms] of Object.entries(doc?.rooms ?? {})) {
    const team = teamCode(Number(teamId));
    if (!team) continue;
    for (const [pos, entries] of Object.entries(rooms) as [ModelPosition, string[] | undefined][]) {
      if (!entries) continue;
      const rounds = entries.flatMap((e) => { const d = parseDraft(e); return d ? [d.round] : []; });
      if (rounds.length) { adds.set(`${team}|${pos}`, rounds); draftAdds += rounds.length; }
      if (!CHART_READ_POSITIONS.includes(pos)) continue;
      orderedRooms++;
      // The room as the builder shows it: his order, minus players no longer in it; a draft add takes a place.
      let i = 0;
      for (const e of entries) {
        if (parseDraft(e)) { i++; continue; }
        if (input.teamOf(e) !== team) continue;
        placeOf.set(`${team}|${pos}|${e}`, { place: placeAt(pos, i), label: `${pos}${i + 1}` });
        i++;
      }
    }
  }
  const real = new Map<string, number[]>(); // `${team}|${pos}` → overall picks
  for (const p of input.picks ?? []) (real.get(`${p.team}|${p.pos}`) ?? real.set(`${p.team}|${p.pos}`, []).get(`${p.team}|${p.pos}`)!).push(p.overall);
  return {
    summary: { orderedRooms, draftAdds, realPicks: input.picks?.length ?? 0 },
    place: (sleeperId, team, pos) => (sleeperId && team ? placeOf.get(`${team}|${pos}|${sleeperId}`) ?? null : null),
    rookiesIn: (team, pos) => {
      if (!team) return null;
      if (draftIn) {
        const list = (real.get(`${team}|${pos}`) ?? []).slice().sort((a, b) => a - b);
        return { capital: list.reduce((s, k) => s + draftCapital(k), 0), from: "draft", label: list.length ? `pick${list.length > 1 ? "s" : ""} ${list.join(", ")}` : "none" };
      }
      const rounds = adds.get(`${team}|${pos}`);
      if (!rounds) return null;
      return { capital: rounds.reduce((s, r) => s + draftCapital(DRAFT_ADD_PICK[r]), 0), from: "chart", label: rounds.map((r) => DRAFT_ROUND_LABEL[r]).join(", ") };
    },
  };
}

/** Where the chart sends a player, if it does: his move when it is still open (made while he was on the team he is on
 *  now). null = no open move. */
export function openMove(doc: DepthChartDoc | null, sleeperId: string, teamNow: string | null): { to: string | null } | null {
  const m = doc?.moves[sleeperId];
  if (!m) return null;
  const nowId = teamNow ? nflTeamId(teamNow) : null;
  if (m.from !== nowId) return null; // settled: Sleeper has moved him since
  return { to: teamCode(m.to) };
}
