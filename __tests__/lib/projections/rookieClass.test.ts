// Tests for a draft class as rookie rows (prediction model stage 16): the class that was just drafted matched to
// Sleeper's directory, the draft board's prospects before and after their picks, and each row's reasons.

import { describe, it, expect } from "vitest";
import { computeLeagueFpts, DEFAULT_SCORING } from "@/lib/helpers/scoring";
import type { DraftPickRow } from "@/lib/nflDraft";
import { rookieStrength, ROOKIE_FULL_GAMES } from "@/lib/projections/outlook";
import {
  allRookieRooms, boardEntrants, boardRookieRows, draftedClass, ROOKIE_LAST_PICK, rookieClassRows, rookieKey, rookieRow, rookieTeamCode,
  type BoardRookie, type DirectoryRookie, type RookieEntrant, type RookieRooms,
} from "@/lib/projections/rookieClass";
import { projectRookie, type RookieModel } from "@/lib/projections/rookieModel";
import { draftPicksFromTable, draftTeam } from "@/lib/projections/rookieDraft";
import { objectTable } from "@/lib/nflverse/table";
import { projectedPickWindow } from "@/lib/scouting/dynastyScore";
import rookiesJson from "@/lib/projections/models/rookies.json";

const MODEL = rookiesJson as unknown as RookieModel;
const pts = (st: Record<string, number>, pos: "QB" | "RB" | "WR" | "TE") => computeLeagueFpts(st, DEFAULT_SCORING, pos);
const pick = (overall: number, name: string, position: string, teamId: number, nickname: string): DraftPickRow =>
  ({ year: 2027, overall, round: Math.ceil(overall / 32), pick: ((overall - 1) % 32) + 1, nfl_team_id: teamId, nfl_team: nickname, position, name, college: "State" });
const entrant = (over: Partial<RookieEntrant> = {}): RookieEntrant => ({ sleeperId: null, name: "Rookie One", pos: "RB", pick: 40, team: "KC", age: null, ...over });

describe("rookieTeamCode / draftTeam", () => {
  it("turns a nickname or an abbreviation into Sleeper's code", () => {
    expect(rookieTeamCode("Eagles")).toBe("PHI");
    expect(rookieTeamCode("Rams")).toBe("LAR");
    expect(rookieTeamCode("GB")).toBe("GB");
    expect(rookieTeamCode(null)).toBeNull();
    expect(draftTeam("GNB")).toBe("GB");
    expect(draftTeam("LVR")).toBe("LV");
    expect(draftTeam("SDG")).toBe("LAC");
    expect(draftTeam("STL")).toBe("LAR");
    expect(draftTeam("kan")).toBe("KC");
  });
});

describe("draftPicksFromTable", () => {
  it("keeps the QB / RB / WR / TE picks with the team in Sleeper's spelling", () => {
    const picks = draftPicksFromTable(objectTable([
      { season: 2024, round: 1, pick: 1, team: "CHI", gsis_id: "00-1", pfr_player_id: "WillCa03", pfr_player_name: "Caleb Williams", position: "QB", college: "USC", age: 22 },
      { season: 2024, round: 1, pick: 13, team: "LVR", gsis_id: "00-2", pfr_player_id: "BoweBr01", pfr_player_name: "Brock Bowers", position: "TE", college: "Georgia", age: 21 },
      { season: 2024, round: 1, pick: 5, team: "SDG", gsis_id: "00-3", pfr_player_id: "AltJo00", pfr_player_name: "Joe Alt", position: "T", college: "Notre Dame", age: 21 },
      { season: 2024, round: 4, pick: 120, team: "MIA", gsis_id: null, pfr_player_id: null, pfr_player_name: "A Fullback", position: "FB", college: null, age: null },
    ]));
    expect(picks.map((p) => [p.name, p.pos, p.team, p.pick])).toEqual([["Caleb Williams", "QB", "CHI", 1], ["Brock Bowers", "TE", "LV", 13], ["A Fullback", "RB", "MIA", 120]]);
  });
});

describe("draftedClass", () => {
  const directory: Record<string, DirectoryRookie> = {
    "9001": { player_id: "9001", full_name: "Arch Runner Jr.", position: "RB", team: "KC", active: true, age: 21.2, years_exp: 0, rookie_year: 2027 },
    "9002": { player_id: "9002", full_name: "Free Agent Rookie", position: "WR", team: "DEN", active: true, age: 22.9, years_exp: 0, rookie_year: 2027 },
    "9003": { player_id: "9003", full_name: "Cut Rookie", position: "WR", team: null, active: true, years_exp: 0, rookie_year: 2027 },
    "9004": { player_id: "9004", full_name: "Last Year", position: "WR", team: "DEN", active: true, years_exp: 0, rookie_year: 2026 },
    "9005": { player_id: "9005", full_name: "Old Vet", position: "RB", team: "KC", active: true, years_exp: 6, rookie_year: 2021 },
    "9006": { player_id: "9006", full_name: "A Kicker", position: "K", team: "KC", active: true, years_exp: 0, rookie_year: 2027 },
  };
  const picks = [pick(12, "Arch Runner", "Running Back", 12, "Chiefs"), pick(40, "Not On Sleeper", "Tight End", 21, "Eagles"), pick(3, "A Tackle", "Offensive Tackle", 3, "Bears")];

  it("is empty before the draft is in the cache", () => {
    expect(draftedClass({ classYear: 2027, picks: [], directory, yearsToSeptember: 0.3 })).toEqual([]);
    expect(draftedClass({ classYear: 2027, picks: [{ ...picks[0], year: 2026 }], directory, yearsToSeptember: 0.3 })).toEqual([]);
  });

  it("matches a pick to Sleeper by name and position, and adds the class's undrafted rookies on a team", () => {
    const out = draftedClass({ classYear: 2027, picks, directory, yearsToSeptember: 0.3, weights: new Map([["notonsleeper", 241]]) });
    expect(out).toHaveLength(3);
    expect(out[0]).toMatchObject({ sleeperId: "9001", name: "Arch Runner Jr.", pos: "RB", pick: 12, team: "KC" });
    expect(out[0].age).toBeCloseTo(21.5, 6);
    expect(out[1]).toMatchObject({ sleeperId: null, name: "Not On Sleeper", pos: "TE", pick: 40, team: "PHI", age: null, wt: 241 });
    // Undrafted: this class, on a team; not last year's rookie, a cut one or a veteran.
    expect(out[2]).toMatchObject({ sleeperId: "9002", pos: "WR", pick: null, team: "DEN" });
  });

  it("still lists the drafted class when the directory didn't load", () => {
    const out = draftedClass({ classYear: 2027, picks, directory: null, yearsToSeptember: 0.3 });
    expect(out.map((e) => [e.name, e.sleeperId, e.pick])).toEqual([["Arch Runner", null, 12], ["Not On Sleeper", null, 40]]);
  });
});

describe("rookieRow", () => {
  it("saves a next-season row with the pick, the range, the hit chance and years 2–3", () => {
    const e = entrant({ sleeperId: "9001" });
    const row = rookieRow(MODEL, e, { classYear: 2027, room: null, ahead: 0 });
    const line = projectRookie(MODEL, { pos: "RB", pick: 40, age: null, ahead: 0, room: null });
    expect(row).toMatchObject({ gsis: "rookie:9001", sleeperId: "9001", pos: "RB", team: "KC", base: {}, baseGames: 0 });
    expect(pts(row.st, "RB")).toBeCloseTo(pts(line.st, "RB"), 1);
    expect(row.games).toBeCloseTo(line.games, 1);
    expect(row.rookie).toMatchObject({ classYear: 2027, pick: 40, hitCut: 24 });
    expect(row.rookie!.projected).toBeUndefined();
    expect(row.rookie!.later).toHaveLength(2);
    expect(row.why[0]).toBe("Pick 40 of the 2027 draft");
    expect(row.why.some((l) => l.startsWith("KC's room isn't read yet"))).toBe(true);
    expect(row.why.some((l) => l.startsWith("Hit chance"))).toBe(true);
  });

  it("explains what his room does to the line", () => {
    const avg = MODEL.pos.RB.room;
    const row = rookieRow(MODEL, entrant(), { classYear: 2027, room: { ...avg, vacCarry: 0.5, topPpg: 4 }, ahead: 0 });
    const plain = rookieRow(MODEL, entrant({ team: null }), { classYear: 2027, room: null, ahead: 0 });
    expect(pts(row.st, "RB")).toBeGreaterThan(pts(plain.st, "RB"));
    expect(row.why.some((l) => l.startsWith("Carries that left KC since last season"))).toBe(true);
    expect(row.why.some((l) => l.startsWith("The best RB already there scored 4.0 a game"))).toBe(true);
    expect(row.why.some((l) => /^His room moves the line \+/.test(l))).toBe(true);
    expect(plain.why).toContain("No team yet: the average room");
  });

  it("averages a projected pick over the picks his consensus place projects to", () => {
    const window = { rank: 24, ...projectedPickWindow(24) };
    const row = rookieRow(MODEL, entrant({ pick: null, team: null, window }), { classYear: 2027, room: null, ahead: 0 });
    const at = (p: number) => { const l = projectRookie(MODEL, { pos: "RB", pick: p, age: null, ahead: 0, room: null }); return pts(l.st, "RB") * l.games; };
    const total = pts(row.st, "RB") * row.games;
    expect(total).toBeLessThan(at(window.from));
    expect(total).toBeGreaterThan(at(window.to));
    expect(row.rookie).toMatchObject({ pick: 24, projected: true });
    expect(row.why[0]).toBe(`Projected pick 24 (his place on the consensus big board; picks ${window.from}–${window.to} averaged)`);
  });

  it("reads a prospect off the consensus board as undrafted", () => {
    const row = rookieRow(MODEL, entrant({ pick: null, team: null, window: { rank: ROOKIE_LAST_PICK + 1, from: ROOKIE_LAST_PICK + 1, to: ROOKIE_LAST_PICK + 1 } }), { classYear: 2027, room: null, ahead: 0 });
    const undrafted = projectRookie(MODEL, { pos: "RB", pick: null, age: null, ahead: 0, room: null });
    expect(row.games).toBeCloseTo(undrafted.games, 1);
    expect(row.rookie).toMatchObject({ pick: null, projected: true });
    expect(row.why[0]).toBe("Not on the consensus big board: projected undrafted");
  });

  it("mentions a tight end's weight only past the first round", () => {
    const late = rookieRow(MODEL, entrant({ pos: "TE", pick: 80, wt: 238 }), { classYear: 2027, room: null, ahead: 0 });
    const early = rookieRow(MODEL, entrant({ pos: "TE", pick: 14, wt: 238 }), { classYear: 2027, room: null, ahead: 0 });
    expect(late.why.some((l) => l.startsWith("Weighed 238 lb"))).toBe(true);
    expect(early.why.some((l) => l.startsWith("Weighed"))).toBe(false);
    expect(rookieRow(MODEL, entrant({ pos: "TE", pick: 80 }), { classYear: 2027, room: null, ahead: 0 }).why).toContain("No measured weight: an average-sized tight end's line");
  });
});

describe("rookieKey", () => {
  it("is the Sleeper id when he has one, else his class and name", () => {
    expect(rookieKey(2027, { sleeperId: "9001", name: "Arch Runner", pick: 12 })).toBe("rookie:9001");
    expect(rookieKey(2027, { sleeperId: null, name: "Arch Runner Jr.", pick: 12 })).toBe("rookie:2027:archrunner");
    expect(rookieKey(2027, { sleeperId: null, name: null, pick: 12 })).toBe("rookie:2027:pick12");
  });
});

describe("rookieClassRows / allRookieRooms", () => {
  it("reads each drafted rookie's room by team and position, and none for a projected pick", () => {
    const avg = MODEL.pos.RB.room;
    const rooms: RookieRooms = allRookieRooms(["KC"], () => ({ ...avg, vacCarry: 0.51234, topPpg: 4 }));
    expect(rooms.KC.RB!.vacCarry).toBe(0.512);
    const rows = rookieClassRows(MODEL, {
      classYear: 2027, rooms,
      entrants: [entrant(), entrant({ name: "Rookie Two", team: "DEN" }), entrant({ name: "Rookie Three", pick: null, team: null, window: { rank: 40, from: 40, to: 40 } })],
    });
    expect(pts(rows[0].st, "RB")).toBeGreaterThan(pts(rows[1].st, "RB"));
    expect(pts(rows[2].st, "RB")).toBeCloseTo(pts(rows[1].st, "RB"), 2);
  });
});

describe("boardEntrants / boardRookieRows", () => {
  const board: BoardRookie[] = [
    { id: "a", name: "Board Back", position: "RB", draft_pick: null, draft_round: null, draft_team: null, sleeper_id: null },
    { id: "b", name: "Off Board", position: "WR", draft_pick: null, draft_round: null, draft_team: null },
    { id: "c", name: "Drafted End", position: "TE", draft_pick: 70, draft_round: 3, draft_team: "Eagles", sleeper_id: "9100", weight: 240 },
    { id: "d", name: "A Kicker", position: "K", draft_pick: null, draft_round: null, draft_team: null },
  ];
  const rankOf = (p: BoardRookie) => (p.id === "a" ? 30 : null);

  it("projects from the consensus place before the draft and from the pick once it's on his row", () => {
    const out = boardEntrants(board, rankOf, projectedPickWindow, false);
    expect(out.map((x) => x.prospect.id)).toEqual(["a", "b", "c"]);
    expect(out[0].entrant).toMatchObject({ pick: null, team: null, window: { rank: 30, ...projectedPickWindow(30) } });
    expect(out[1].entrant.window!.from).toBeGreaterThan(ROOKIE_LAST_PICK);
    expect(out[2].entrant).toMatchObject({ pick: 70, team: "PHI", sleeperId: "9100", wt: 240 });
    expect(out[2].entrant.window).toBeUndefined();
  });

  it("reads an unpicked prospect as undrafted once the draft is over", () => {
    const out = boardEntrants(board, rankOf, projectedPickWindow, true);
    expect(out[0].entrant).toMatchObject({ pick: null, team: null });
    expect(out[0].entrant.window).toBeUndefined();
  });

  it("keys the rows by prospect id", () => {
    const rows = boardRookieRows(MODEL, board, { classYear: 2027, rooms: null, rankOf, windowOf: projectedPickWindow, draftOver: false });
    expect([...rows.keys()]).toEqual(["a", "b", "c"]);
    expect(rows.get("c")!.rookie).toMatchObject({ pick: 70, classYear: 2027 });
    expect(rows.get("a")!.rookie!.projected).toBe(true);
    expect(pts(rows.get("a")!.st, "RB") * rows.get("a")!.games).toBeGreaterThan(pts(rows.get("b")!.st, "WR") * rows.get("b")!.games);
  });
});

describe("rookieStrength", () => {
  it("scales a rookie's points a game by his expected games against a full season's", () => {
    expect(rookieStrength(12, ROOKIE_FULL_GAMES)).toBe(12);
    expect(rookieStrength(12, 17)).toBe(12);
    expect(rookieStrength(15, 7.5)).toBeCloseTo(7.5, 6);
    expect(rookieStrength(15, 0)).toBe(0);
  });
});
