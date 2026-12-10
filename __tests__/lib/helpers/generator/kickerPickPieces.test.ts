import { describe, it, expect } from "vitest";
import { pickLabelOf } from "@/lib/helpers/generator/allLeagues";
import { duesPickSeasons, ownPicksTradedThrough } from "@/lib/helpers/generator/tradeBoard";
import { appPicks } from "@/lib/helpers/direction/appDirections";
import { readOf } from "@/lib/helpers/direction/pickSlots";
import { pickMarketAt } from "@/lib/helpers/valueEngine/appEngine";
import type { EngineAsset, PickAsset } from "@/lib/helpers/valueEngine/engine";

// Startup draft plan S3 (2026-12-10): a kicker pick through Direction, the value engine and the Finder. It stands
// for an exact place and came from no team: `roster_id` is its place in the round.

const poolPick = { season: "2027", round: 2, roster_id: 3, owner_id: 3, previous_owner_id: 7, slot: "2.03", kicker: { n: 15, playerId: "k15", name: "Harrison Butker" } };

describe("a kicker pick in Direction and the value engine", () => {
  it("carries the kicker's name and reads as a set slot, priced at its exact place in any season", () => {
    const [pick] = appPicks([poolPick]);
    expect(pick).toMatchObject({ season: "2027", round: 2, slot: "2.03", kicker: "Harrison Butker" });
    expect(readOf(pick, new Map())).toEqual({ slot: 3, lo: 3, hi: 3, source: "set" });
    const values = { "2027-2.03": 2600, "2027-2": 2100, "2027-2-early": 2500 };
    expect(pickMarketAt(values, pick, null, 12)).toBe(2600);
    expect(pickMarketAt(values, pick, 3, 12)).toBe(2600);
    expect(appPicks([{ season: "2028", round: 1, roster_id: 1 }])[0].kicker).toBeNull();
  });
});

describe("a kicker pick in the Finder", () => {
  const asset = (over: Partial<PickAsset>): PickAsset =>
    ({ kind: "pick", key: "2027-2-3", season: 2027, round: 2, rosterId: 3, slot: { slot: 3, lo: 3, hi: 3, source: "set" }, ...over }) as PickAsset;
  const name = (id: number) => `Team ${id}`;

  it("is named with the kicker to trade, never 'via' a team", () => {
    expect(pickLabelOf(asset({ kicker: "Harrison Butker" }), 5, name)).toBe("2027 2.03 (K Harrison Butker)");
    expect(pickLabelOf(asset({ kicker: "Harrison Butker" }), 3, name)).toBe("2027 2.03 (K Harrison Butker)");
    expect(pickLabelOf(asset({}), 5, name)).toBe("2027 2.03 (via Team 3)");
    expect(pickLabelOf(asset({}), 3, name)).toBe("2027 2.03");
  });

  it("is nobody's own pick: trading it costs no dues, and it is no own pick traded away", () => {
    const side = [asset({ kicker: "K" }), asset({ round: 1, key: "2027-1-3" })] as EngineAsset[];
    expect(duesPickSeasons(side, 3)).toEqual([2027]);
    expect(duesPickSeasons([asset({ kicker: "K" })] as EngineAsset[], 3)).toEqual([]);
    expect(ownPicksTradedThrough([{ season: 2027, round: 2, roster_id: 3, owner_id: 5, kicker: "K" }], 3)).toBe(0);
    expect(ownPicksTradedThrough([{ season: 2027, round: 2, roster_id: 3, owner_id: 5 }], 3)).toBe(2027);
  });
});
