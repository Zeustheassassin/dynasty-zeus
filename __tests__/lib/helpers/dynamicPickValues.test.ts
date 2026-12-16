import { describe, it, expect } from "vitest";
import { buildDynamicPickValues } from "@/lib/helpers/dynamicPickValues";
import { CURRENT_YEAR } from "@/lib/helpers";
import type { AugmentedPick, LeagueSimulation, SimulationTeamRow, SleeperRoster } from "@/lib/types";

// The calculation moved out of useAppState whole (follow-up F8, 2026-12-04). These pin what it returned there.

const NEXT = String(Number(CURRENT_YEAR) + 1);
const rosters = [{ roster_id: 1 }, { roster_id: 2 }] as unknown as SleeperRoster[];
const pick = (roster_id: number, season = NEXT, round = 1, slot?: string) =>
  ({ season, round, roster_id, owner_id: roster_id, slot } as unknown as AugmentedPick);

/** slotProbabilities is read by slot number, so index 0 is unused. */
const simOf = (odds: Record<number, number[]>): LeagueSimulation => {
  const rowByRosterId = new Map<number, SimulationTeamRow>();
  for (const [id, slotProbabilities] of Object.entries(odds)) {
    rowByRosterId.set(Number(id), { rosterId: Number(id), ownerName: `Team ${id}`, projectedFinish: 1, slotProbabilities } as unknown as SimulationTeamRow);
  }
  return { rowByRosterId } as unknown as LeagueSimulation;
};

const base = {
  leagueId: "L1",
  playoffTeams: 1,
  rosters,
  pickFcValues: { [`${NEXT}-1.01`]: 9000, [`${NEXT}-1.02`]: 6000, [`${NEXT}-1`]: 7000 },
  userCurveRounds: new Set<string>(),
  selectedLeagueDirections: null,
};

describe("buildDynamicPickValues", () => {
  it("returns nothing without a league or a simulation", () => {
    expect(buildDynamicPickValues({ ...base, leagueId: undefined, selectedLeagueSimulation: simOf({}), allPicks: [pick(1)] })).toEqual({});
    expect(buildDynamicPickValues({ ...base, selectedLeagueSimulation: null, allPicks: [pick(1)] })).toEqual({});
  });

  it("gives a pick whose team the simulation doesn't cover a mid outcome 15% either side of its stored value", () => {
    const out = buildDynamicPickValues({ ...base, selectedLeagueSimulation: simOf({ 1: [0, 1, 0] }), allPicks: [pick(2)] });
    expect(out[`${NEXT}-1-2`]).toMatchObject({
      bucket: "mid", expectedValue: 7000, floorValue: 5950, ceilingValue: 8050, likelySlots: [],
    });
  });

  it("prices each team's pick by where the simulation has it finishing", () => {
    // Team 1 always picks first (the worst finish), team 2 always second.
    const out = buildDynamicPickValues({
      ...base, selectedLeagueSimulation: simOf({ 1: [0, 1, 0], 2: [0, 0, 1] }), allPicks: [pick(1), pick(2)],
    });
    const worst = out[`${NEXT}-1-1`], best = out[`${NEXT}-1-2`];
    expect(worst).toMatchObject({ expectedSlot: 1, expectedValue: 9000, floorValue: 6000, ceilingValue: 9000, finishRange: "2-2", issuerPlayoffOdds: 0, issuerName: "Team 1" });
    expect(best).toMatchObject({ expectedSlot: 2, expectedValue: 6000, finishRange: "1-1", issuerPlayoffOdds: 100 });
    expect(worst).toMatchObject({ slotProbabilities: [1, 0] });
    expect(worst.likelySlots?.[0]).toEqual({ slot: 1, probability: 1 });
    // A slot the sim always lands on names itself (12/16: the non-playoff teams' 1.01–1.06 from the fantasy playoffs on).
    expect(worst.label).toBe("1.01 locked in");
    expect(best.label).toBe("1.02 locked in");
  });

  it("keeps the band read while the slot is still open", () => {
    const out = buildDynamicPickValues({ ...base, selectedLeagueSimulation: simOf({ 1: [0, 0.6, 0.4], 2: [0, 0.4, 0.6] }), allPicks: [pick(1)] });
    expect(out[`${NEXT}-1-1`].label).toBe("Early most likely");
  });

  it("reads a round the user priced slot by slot as the odds of each slot times the user's value there", () => {
    const sim = simOf({ 1: [0, 0.5, 0.5], 2: [0, 0.5, 0.5] });
    const curve = buildDynamicPickValues({ ...base, userCurveRounds: new Set([`${NEXT}-1`]), selectedLeagueSimulation: sim, allPicks: [pick(1)] });
    expect(curve[`${NEXT}-1-1`].expectedValue).toBe(7500);
  });

  it("locks a pick of this season's draft that already has its slot", () => {
    const values = { [`${CURRENT_YEAR}-1.02`]: 5000 };
    const out = buildDynamicPickValues({
      ...base, pickFcValues: values, selectedLeagueSimulation: simOf({ 1: [0, 1, 0], 2: [0, 0, 1] }),
      allPicks: [pick(1, CURRENT_YEAR, 1, "1.02")],
    });
    const locked = out[`${CURRENT_YEAR}-1-1`];
    expect(locked.expectedSlot).toBe(2);
    expect(locked.label).toMatch(/slot locked in$/);
    expect(locked.floorValue).toBe(locked.ceilingValue);
    expect(locked.likelySlots).toEqual([{ slot: 2, probability: 1 }]);
  });

  it("locks a kicker pick at its place whatever the season, and reads no team's finish for it (startup plan S3)", () => {
    // Roster 2 is the simulation's last-place team (slot 1): a pick "from roster 2" would read 9,000 here.
    const kickerPick = { ...pick(2, NEXT, 1, "1.02"), owner_id: 1, kicker: { n: 2, playerId: "k2", name: "Kicker" } } as AugmentedPick;
    const out = buildDynamicPickValues({ ...base, selectedLeagueSimulation: simOf({ 1: [0, 0, 1], 2: [0, 1, 0] }), allPicks: [kickerPick] });
    const locked = out[`${NEXT}-1-2`];
    expect(locked.expectedValue).toBe(6000);
    expect(locked.expectedSlot).toBe(2);
    expect(locked.label).toMatch(/slot locked in$/);
    // With no row for that roster in the simulation it is still locked, not a mid guess.
    const bare = buildDynamicPickValues({ ...base, selectedLeagueSimulation: simOf({ 1: [0, 0, 1] }), allPicks: [kickerPick] });
    expect(bare[`${NEXT}-1-2`]).toMatchObject({ expectedValue: 6000, expectedSlot: 2 });
  });
});
