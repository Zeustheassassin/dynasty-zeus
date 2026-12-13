import { describe, expect, it } from "vitest";
import {
  buildLadders, chartSeason, cleanChart, draftEntry, editedTeams, emptyChart, entryIds, moveState, parseDraft,
  pruneSettled, resetRoom, setMove, setRoom, shift, type ChartPlayer,
} from "../../lib/depthChartBuilder";

const DAL = 6, DEN = 7, DET = 8;
const p = (id: string, over: Partial<ChartPlayer> = {}): ChartPlayer => ({
  id, name: `P${id}`, pos: "WR", teamId: DAL, order: null, share: null, value: 0, ...over,
});

describe("chartSeason", () => {
  it("is next season from September, this year's otherwise (May–August stays on the coming season)", () => {
    expect(chartSeason(new Date("2026-12-13T12:00:00Z"))).toBe(2027);
    expect(chartSeason(new Date("2027-01-10T12:00:00Z"))).toBe(2027);
    expect(chartSeason(new Date("2027-06-01T12:00:00Z"))).toBe(2027);
    expect(chartSeason(new Date("2027-09-02T12:00:00Z"))).toBe(2028);
  });
});

describe("cleanChart", () => {
  it("keeps well-formed rooms and moves, drops the rest", () => {
    const doc = cleanChart({
      rooms: { "6": { WR: ["1", "1", "draft:1:abc", "draft:9:x", 5, "nope"], K: ["2"] }, "99": { WR: ["3"] } },
      moves: { "1": { from: 6, to: 7 }, "2": { from: 6, to: null }, "3": { from: 6, to: 99 }, x: { from: 6, to: 7 } },
    });
    expect(doc.rooms).toEqual({ "6": { WR: ["1", "draft:1:abc"] } });
    expect(doc.moves).toEqual({ "1": { from: 6, to: 7 }, "2": { from: 6, to: null } });
    expect(cleanChart(null)).toEqual(emptyChart());
  });
  it("reads a draft add", () => {
    expect(parseDraft(draftEntry(4, "k1"))).toEqual({ round: 4, key: "k1" });
    expect(parseDraft("12345")).toBeNull();
  });
});

describe("moveState", () => {
  it("the Goes call decides leaving when one can apply; the move only adds where", () => {
    const doc = setMove(emptyChart(), "1", { from: DAL, to: DEN });
    expect(moveState(doc, p("1", { call: "goes" }))).toEqual({ leaving: true, to: DEN, settled: false });
    // The call was cleared on the Contracts tab: he stays, whatever the chart's move says.
    expect(moveState(doc, p("1", { call: null })).leaving).toBe(false);
    // A Goes call with no move: leaving, team unknown.
    expect(moveState(emptyChart(), p("1", { call: "goes" }))).toEqual({ leaving: true, to: null, settled: false });
  });
  it("with no call possible, the move alone says he leaves", () => {
    const doc = setMove(emptyChart(), "1", { from: DAL, to: null });
    expect(moveState(doc, p("1")).leaving).toBe(true);
    expect(moveState(emptyChart(), p("1")).leaving).toBe(false);
  });
  it("a move made on another team is settled (Sleeper has moved him since)", () => {
    const doc = setMove(emptyChart(), "1", { from: DAL, to: DEN });
    expect(moveState(doc, p("1", { teamId: DEN }))).toEqual({ leaving: false, to: null, settled: true });
    expect(pruneSettled(doc, () => DEN).moves).toEqual({});
    expect(pruneSettled(doc, () => DAL)).toBe(doc);
  });
});

describe("buildLadders", () => {
  const players = [
    p("1", { order: 2, value: 100 }),
    p("2", { order: 1, value: 50 }),
    p("3", { order: null, share: 0.4 }),
    p("4", { order: null, share: 0.6 }),
    p("5", { teamId: DEN, order: 1, value: 9000 }),
    p("6", { teamId: null, value: 300 }),
    p("7", { pos: "QB", order: 1 }),
  ];

  it("starts from Sleeper's order, then snap share", () => {
    const dal = buildLadders(emptyChart(), players).get(DAL)!;
    expect(entryIds(dal.WR.entries)).toEqual(["2", "1", "4", "3"]);
    expect(dal.WR.edited).toBe(false);
    expect(entryIds(dal.QB.entries)).toEqual(["7"]);
  });

  it("a leaver leaves his room and arrives at the named team, after its own players", () => {
    const doc = setMove(emptyChart(), "5", { from: DEN, to: DAL });
    const ladders = buildLadders(doc, players);
    expect(ladders.get(DEN)!.WR.leaving.map((l) => [l.player.id, l.to])).toEqual([["5", DAL]]);
    expect(ladders.get(DEN)!.WR.entries).toHaveLength(0);
    const dal = ladders.get(DAL)!.WR.entries;
    expect(entryIds(dal)).toEqual(["2", "1", "4", "3", "5"]);
    expect(dal[4]).toMatchObject({ kind: "player", arrivingFrom: DEN });
    expect([...editedTeams(doc, ladders)].sort()).toEqual([DAL, DEN]);
  });

  it("a free agent is listed only once moved to a team", () => {
    expect(entryIds(buildLadders(emptyChart(), players).get(DET)!.WR.entries)).toEqual([]);
    const doc = setMove(emptyChart(), "6", { from: null, to: DET });
    const det = buildLadders(doc, players).get(DET)!.WR.entries;
    expect(det).toHaveLength(1);
    expect(det[0]).toMatchObject({ kind: "player", arrivingFrom: null });
  });

  it("keeps his order and draft adds; a player new since goes last, flagged; one gone drops out", () => {
    const draft = draftEntry(1, "a");
    const doc = setRoom(emptyChart(), DAL, "WR", ["3", draft, "99", "2", "1"]);
    const wr = buildLadders(doc, players).get(DAL)!.WR;
    expect(wr.edited).toBe(true);
    expect(entryIds(wr.entries)).toEqual(["3", draft, "2", "1", "4"]);
    expect(wr.entries[4]).toMatchObject({ isNew: true });
    expect(wr.entries[0]).toMatchObject({ isNew: false });
    expect(wr.entries[1]).toMatchObject({ kind: "draft", round: 1 });
  });

  it("reset puts a room back on Sleeper's order", () => {
    let doc = setRoom(emptyChart(), DAL, "WR", ["3"]);
    doc = setRoom(doc, DAL, "QB", ["7"]);
    doc = resetRoom(doc, DAL, "WR");
    expect(doc.rooms).toEqual({ [String(DAL)]: { QB: ["7"] } });
    expect(resetRoom(doc, DAL, "QB").rooms).toEqual({});
  });
});

describe("shift", () => {
  it("swaps with a neighbour and stops at the ends", () => {
    expect(shift(["a", "b", "c"], 1, -1)).toEqual(["b", "a", "c"]);
    expect(shift(["a", "b", "c"], 2, 1)).toEqual(["a", "b", "c"]);
    expect(shift(["a", "b", "c"], 0, -1)).toEqual(["a", "b", "c"]);
  });
});

describe("receiver spots", () => {
  it("labels the first three X, Z, Slot, then WR4; other rooms number", async () => {
    const { placeLabel } = await import("../../lib/depthChartBuilder");
    expect([0, 1, 2, 3, 4, 5, 6].map((i) => placeLabel("WR", i))).toEqual(["X", "Z", "Slot", "Backup X", "Backup Z", "Backup Slot", "WR7"]);
    expect(placeLabel("RB", 1)).toBe("RB2");
  });
  it("opens Backups after the starters and, at receiver, Depth after the three backups", async () => {
    const { placeSection } = await import("../../lib/depthChartBuilder");
    expect([0, 1, 2, 3, 4, 5, 6].map((i) => placeSection("WR", i))).toEqual([null, null, null, "Backups", null, null, "Depth"]);
    expect([0, 1, 2].map((i) => placeSection("QB", i))).toEqual([null, "Backups", null]);
  });
  it("puts Sleeper's slot receivers (SWR) in Slot and Backup Slot, in a room he hasn't set", () => {
    const backups = [p("5", { order: 5, spot: "SWR" }), p("6", { order: 6, spot: "LWR" }), p("7", { order: 7, spot: "RWR" })];
    expect(entryIds(buildLadders(emptyChart(), [
      p("1", { order: 1, spot: "LWR" }), p("2", { order: 2, spot: "RWR" }), p("3", { order: 3, spot: "SWR" }), p("4", { order: 4, spot: "LWR" }), ...backups,
    ]).get(DAL)!.WR.entries)).toEqual(["1", "2", "3", "4", "6", "5", "7"]);
  });
  it("puts Sleeper's slot receiver (SWR) among the top three in the Slot place, in a room he hasn't set", () => {
    const players = [
      p("1", { order: 1, spot: "SWR" }), p("2", { order: 2, spot: "LWR" }), p("3", { order: 3, spot: "RWR" }), p("4", { order: 4, spot: "SWR" }),
    ];
    expect(entryIds(buildLadders(emptyChart(), players).get(DAL)!.WR.entries)).toEqual(["2", "3", "1", "4"]);
    // His own order is never rearranged.
    const doc = setRoom(emptyChart(), DAL, "WR", ["1", "2", "3", "4"]);
    expect(entryIds(buildLadders(doc, players).get(DAL)!.WR.entries)).toEqual(["1", "2", "3", "4"]);
  });
});
