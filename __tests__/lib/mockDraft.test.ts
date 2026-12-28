import { describe, expect, it } from "vitest";
import { DRAFT_USUAL, MOCK_ROUNDS, choiceValue, mockBoard, mockCounts, overUsual, parseChoiceValue } from "../../lib/mockDraft";
import { cleanChart } from "../../lib/depthChartBuilder";
import type { ContractSituationResponse, PickSlot } from "../../lib/contractSituation";
import { ROOM_POSITIONS } from "../../lib/nflRooms";

const slot = (round: number, original: number, overall: number | null, over: Partial<PickSlot> = {}): PickSlot => ({
  round, original, via: [original], conditional: false, slot: overall == null ? null : ((overall - 1) % 32) + 1, overall, ...over,
});
const team = (teamId: number, list: PickSlot[]) => ({ teamId, picks: [{ year: 2027, list }, { year: 2028, list: [slot(1, teamId, null)] }] });
const DAL = 6, DEN = 7, DET = 8;

const situation = {
  teams: [
    team(DAL, [slot(1, DAL, 7), slot(2, DEN, 41), slot(5, DAL, 150), slot(5, DAL, 175, { slot: 33, comp: 1, projected: true })]),
    team(DEN, [slot(1, DEN, 3), slot(4, DEN, 110)]),
    team(DET, [slot(1, DET, 20), slot(2, DET, 52), slot(7, DET, null)]),
  ],
} as unknown as ContractSituationResponse;

const doc = cleanChart({
  rooms: {
    [DAL]: { QB: ["draft:1:p1t6"], TE: ["9", "draft:2:p2t7", "draft:4:p5t6c1", "draft:4:loose1"], WR: ["draft:1:loose2"] },
    // DET's round 2 pick, called before it was traded... still in DEN's room: the pick's holder is DET.
    [DEN]: { RB: ["draft:2:p2t8"], WR: ["draft:4:p4t7"] },
  },
  moves: {},
  notSkill: ["p1t7", "p3t9"],
  teKinds: { p2t7: "rec", p5t6c1: "block", loose1: "block" },
});

describe("mockBoard", () => {
  const board = mockBoard(situation, 2027, doc);

  it("lists every pick of the season's draft in order, with his call", () => {
    expect(board.picks.map((p) => p.key)).toEqual(["p1t7", "p1t6", "p1t8", "p2t7", "p2t8", "p4t7", "p5t6", "p5t6c1", "p7t8"]);
    const by = Object.fromEntries(board.picks.map((p) => [p.key, p]));
    expect(by.p1t7).toMatchObject({ holder: DEN, choice: "none", teKind: null });
    expect(by.p1t6).toMatchObject({ holder: DAL, choice: "QB", elsewhere: null });
    expect(by.p1t8).toMatchObject({ choice: null });
    // A traded pick sits with its holder; a TE call carries its kind.
    expect(by.p2t7).toMatchObject({ holder: DAL, choice: "TE", teKind: "rec" });
    // The comp pick and the team's own pick in the round are two picks.
    expect(by.p5t6).toMatchObject({ choice: null });
    expect(by.p5t6c1).toMatchObject({ choice: "TE", teKind: "block" });
    // His add is in another team's room than the holder's.
    expect(by.p2t8).toMatchObject({ holder: DET, choice: "RB", elsewhere: DEN });
  });

  it("keeps round adds tied to no pick, and counts calls on picks no team holds", () => {
    expect(board.loose).toEqual([
      { teamId: DAL, pos: "WR", bucket: 1, entry: "draft:1:loose2", teKind: null },
      { teamId: DAL, pos: "TE", bucket: 4, entry: "draft:4:loose1", teKind: "block" },
    ]);
    expect(board.orphans).toBe(1); // p3t9
    expect(mockBoard(null, 2027, doc).picks).toEqual([]);
  });
});

describe("mockCounts", () => {
  const c = mockCounts(mockBoard(situation, 2027, doc));

  it("counts each round's calls by position, the tight ends by kind, and what is left open", () => {
    expect(c.rounds[1]).toMatchObject({ picks: 3, pos: { QB: 1, RB: 0, WR: 1, TE: 0 }, none: 1, open: 1, loose: 1 });
    expect(c.rounds[2]).toMatchObject({ picks: 2, pos: { QB: 0, RB: 1, WR: 0, TE: 1 }, teRec: 1, teBlock: 0, open: 0 });
    expect(c.rounds[5]).toMatchObject({ picks: 2, pos: { QB: 0, RB: 0, WR: 0, TE: 1 }, teBlock: 1, open: 1 });
    expect(c.rounds[7]).toMatchObject({ picks: 1, open: 1 });
    expect(c.rounds[3].picks).toBe(0);
  });

  it("a Day 3 round add tied to no pick has its own row, and the total counts everything once", () => {
    expect(c.day3Loose).toMatchObject({ picks: 0, pos: { QB: 0, RB: 0, WR: 0, TE: 1 }, teBlock: 1, loose: 1 });
    expect(c.total).toMatchObject({ picks: 9, pos: { QB: 1, RB: 1, WR: 2, TE: 3 }, teRec: 1, teBlock: 2, none: 1, open: 3, loose: 2 });
    expect(mockCounts(mockBoard(situation, 2027, cleanChart({}))).day3Loose).toBeNull();
  });
});

describe("the usual counts and the select value", () => {
  it("has every round and position, the rounds' averages adding up to the total's", () => {
    for (const pos of ROOM_POSITIONS) {
      const sum = MOCK_ROUNDS.reduce((s, r) => s + DRAFT_USUAL[r][pos][0], 0);
      expect(Math.abs(sum - DRAFT_USUAL.total[pos][0])).toBeLessThan(0.4); // each rounded to a tenth
      for (const r of MOCK_ROUNDS) { const [avg, low, high] = DRAFT_USUAL[r][pos]; expect(low <= avg && avg <= high).toBe(true); }
    }
    expect(overUsual(7, DRAFT_USUAL[1].QB)).toBe(true);
    expect(overUsual(6, DRAFT_USUAL[1].QB)).toBe(false);
    expect(overUsual(3, undefined)).toBe(false);
  });

  it("round-trips a call through the select's value", () => {
    expect(choiceValue("TE", "block")).toBe("TE:block");
    expect(choiceValue("TE", null)).toBe("TE");
    expect(choiceValue("WR", "rec")).toBe("WR");
    expect(choiceValue(null, null)).toBe("");
    expect(parseChoiceValue("TE:rec")).toEqual({ choice: "TE", teKind: "rec" });
    expect(parseChoiceValue("TE")).toEqual({ choice: "TE", teKind: null });
    expect(parseChoiceValue("none")).toEqual({ choice: "none", teKind: null });
    expect(parseChoiceValue("")).toEqual({ choice: null, teKind: null });
    expect(parseChoiceValue("K")).toEqual({ choice: null, teKind: null });
  });
});
