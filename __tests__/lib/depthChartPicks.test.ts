import { describe, expect, it } from "vitest";
import { pickIndex, pickRefLabel, pickUses, usedLabel } from "../../lib/depthChartPicks";
import type { ContractSituationResponse, PickSlot } from "../../lib/contractSituation";

const slot = (round: number, original: number, overall: number | null): PickSlot => ({
  round, original, via: [original], conditional: false, slot: overall == null ? null : ((overall - 1) % 32) + 1, overall,
});
const team = (teamId: number, year: number, list: PickSlot[]) => ({ teamId, picks: [{ year, byRound: [], byDay: [0, 0, 0] as [number, number, number], conditional: 0, list }] });

describe("pickIndex", () => {
  it("finds each pick of the season's draft by identity: its holder and number", () => {
    const situation = { teams: [team(6, 2027, [slot(1, 6, 7), slot(2, 12, 41)]), team(12, 2027, [slot(1, 12, 30)]), team(7, 2028, [slot(1, 7, null)])] } as unknown as ContractSituationResponse;
    const idx = pickIndex(situation, 2027);
    expect(idx.get("p2t12")).toMatchObject({ holder: 6, slot: { overall: 41 } });
    expect(idx.get("p1t12")?.holder).toBe(12);
    expect(idx.has("p1t7")).toBe(false); // the 2028 draft's
    expect(pickRefLabel({ round: 2, original: 12 }, idx.get("p2t12"))).toBe("2.41");
    expect(pickRefLabel({ round: 5, original: 7 }, undefined)).toBe("R5");
    expect(pickIndex(null, 2027).size).toBe(0);
  });

  it("a compensatory pick has its own key: the team's own pick in that round stays", () => {
    const comp: PickSlot = { ...slot(5, 6, 175), slot: 33, comp: 1, projected: true };
    const situation = { teams: [team(6, 2027, [slot(5, 6, 150), comp])] } as unknown as ContractSituationResponse;
    const idx = pickIndex(situation, 2027);
    expect(idx.get("p5t6")?.slot.overall).toBe(150);
    expect(idx.get("p5t6c1")?.slot.overall).toBe(175);
    expect(idx.size).toBe(2);
  });
});

describe("pickUses (D8d)", () => {
  it("keys every pick with a stored original team; skill picks get their room, others null", () => {
    const m = pickUses([
      { round: 1, overall: 7, nfl_team_id: 6, position: "Wide Receiver", name: "W", original_team_id: 20 },
      { round: 2, overall: 40, nfl_team_id: 6, position: "Offensive Tackle", name: "T", original_team_id: 6 },
      { round: 3, overall: 99, nfl_team_id: 6, position: "Quarterback", name: "Q", original_team_id: null },
      { round: 3, overall: 100, nfl_team_id: 6, position: "Quarterback", name: "Old" }, // read before migration 143
    ]);
    expect([...m.keys()]).toEqual(["p1t20", "p2t6"]);
    expect(m.get("p1t20")).toMatchObject({ teamId: 6, pos: "WR", overall: 7 });
    expect(m.get("p2t6")?.pos).toBeNull();
    expect(usedLabel(m.get("p1t20")!)).toBe("1.07");
  });
});
