// depthChartNeeds: a room's needs on the user's depth chart (D8b of the 12/13 depth chart picks plan).

import { describe, expect, it } from "vitest";
import { ageOnSept1, roomNeeds, type NeedFacts } from "../../lib/depthChartNeeds";
import type { ChartPlayer, LadderEntry, RoomLadder } from "../../lib/depthChartBuilder";
import type { RoomPos } from "../../lib/nflRooms";

const LAR = 14, SEA = 26;
const p = (id: string, over: Partial<ChartPlayer> = {}): ChartPlayer => ({
  id, name: `P${id}`, pos: "WR", teamId: LAR, order: null, share: null, value: 0, ...over,
});
const player = (pl: ChartPlayer, arrivingFrom?: number | null): LadderEntry => ({ kind: "player", player: pl, arrivingFrom, isNew: false });
const room = (pos: RoomPos, entries: LadderEntry[], leaving: RoomLadder["leaving"] = []): RoomLadder =>
  ({ teamId: LAR, pos, edited: true, entries, leaving });
const factsOf = (m: Record<string, Partial<NeedFacts>>) => (id: string): NeedFacts => ({ age: null, endYear: null, ...m[id] });

describe("ageOnSept1", () => {
  it("counts whole years on Sept 1 of the season", () => {
    expect(ageOnSept1("1988-02-07", 2027)).toBe(39);
    expect(ageOnSept1("1997-09-01", 2027)).toBe(30);
    expect(ageOnSept1("1997-09-02", 2027)).toBe(29);
    expect(ageOnSept1(null, 2027)).toBeNull();
    expect(ageOnSept1("soon", 2027)).toBeNull();
  });
});

describe("roomNeeds", () => {
  it("flags an old QB whose deal ends, with no QB under 31 behind him", () => {
    const r = room("QB", [player(p("1", { pos: "QB", name: "Old Starter" })), player(p("2", { pos: "QB", name: "Old Backup" }))]);
    const facts = factsOf({ "1": { age: 39, endYear: 2027 }, "2": { age: 33 } });
    expect(roomNeeds(r, 2027, facts)).toEqual(["Old Starter (39, deal ends after 2027)", "no QB under 31 behind him"]);
    // A young backup, or a draft add behind him, answers it.
    expect(roomNeeds(r, 2027, factsOf({ "1": { age: 39 }, "2": { age: 24 } }))).toEqual(["Old Starter (39)"]);
    const withAdd = room("QB", [...r.entries, { kind: "draft", entry: "draft:1:a", round: 1 }]);
    expect(roomNeeds(withAdd, 2027, factsOf({ "1": { age: 32 }, "2": { age: 33 } }))).toEqual([]);
  });

  it("names a starter he has leaving and an empty receiver role", () => {
    const r = room("WR", [player(p("1", { name: "X Guy" })), player(p("2", { name: "Z Guy" }))], [
      { player: p("3", { name: "Gone Starter", order: 1 }), to: SEA },
      { player: p("4", { name: "Gone Depth", order: 3 }), to: null },
      { player: p("5", { name: "Gone Snaps", share: 0.7 }), to: null },
    ]);
    expect(roomNeeds(r, 2027, factsOf({ "2": { age: 31 } }))).toEqual([
      "Gone Starter leaving → SEA", "Gone Snaps leaving, team unknown", "nobody at Slot", "Z: Z Guy (31)",
    ]);
  });

  it("calls an unsigned starter unless he has a Stays call; an arrival's old deal says nothing", () => {
    const r = room("RB", [player(p("1", { pos: "RB", name: "Expiring" }))]);
    expect(roomNeeds(r, 2027, factsOf({ "1": { age: 25, endYear: 2026 } }))).toEqual(["Expiring (unsigned for 2027)"]);
    const stays = room("RB", [player(p("1", { pos: "RB", name: "Expiring", call: "stays" }))]);
    expect(roomNeeds(stays, 2027, factsOf({ "1": { age: 25, endYear: 2026 } }))).toEqual([]);
    const arriving = room("RB", [player(p("1", { pos: "RB", name: "Signed Away", teamId: SEA }), SEA)]);
    expect(roomNeeds(arriving, 2027, factsOf({ "1": { age: 28, endYear: 2026 } }))).toEqual(["Signed Away (28)"]);
  });

  it("an empty room has no starter; a draft add starting is his answer, not a need", () => {
    expect(roomNeeds(room("TE", []), 2027, factsOf({}))).toEqual(["no starter"]);
    expect(roomNeeds(room("TE", [{ kind: "draft", entry: "draft:2:b", round: 2 }]), 2027, factsOf({}))).toEqual([]);
  });
});
