import { describe, expect, it } from "vitest";
import {
  buildLadders, chartSeason, cleanChart, draftEntry, editedTeams, emptyChart, entryIds, markedFreeAgents, moveState, parseDraft,
  parsePickKey, pickChoice, pickKey, pruneSettled, removeDraftAdd, resetRoom, roundBucket, setMove, setPickChoice, setRoom, setTeKind, shift, sleeperFreeAgents, teKindOf, tieAdd, tiedEntry,
  type ChartPlayer,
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

describe("free agents for + Arrival (D8a)", () => {
  const ids = (l: { player: ChartPlayer }[]) => l.map((f) => f.player.id);
  it("his: leaving with the team unknown, by his move or his Goes call; best value first", () => {
    let doc = setMove(emptyChart(), "1", { from: DAL, to: null });
    doc = setMove(doc, "2", { from: DAL, to: DEN });
    const players = [
      p("1", { value: 100 }),
      p("2", { value: 900 }), // leaving to DEN: not a free agent
      p("3", { value: 500, call: "goes" }), // his Goes call, no move
      p("4", { value: 800 }), // on the team
      p("5", { value: 700, call: "stays" }),
    ];
    const list = markedFreeAgents(doc, players);
    expect(ids(list)).toEqual(["3", "1"]);
    expect(list[0].from).toBe(DAL);
  });
  it("a call that doesn't say goes keeps him on the team, whatever the move says", () => {
    const doc = setMove(emptyChart(), "1", { from: DAL, to: null });
    expect(markedFreeAgents(doc, [p("1", { call: null })])).toEqual([]);
  });
  it("one Sleeper has released stays his; one he made an arrival from free agency is not listed", () => {
    let doc = setMove(emptyChart(), "1", { from: DAL, to: null });
    doc = setMove(doc, "2", { from: null, to: DEN });
    const players = [p("1", { teamId: null }), p("2", { teamId: null }), p("3", { teamId: null, call: "goes" }), p("4", { teamId: null })];
    const list = markedFreeAgents(doc, players);
    expect(ids(list)).toEqual(["1", "3"]);
    expect(list.find((f) => f.player.id === "1")?.from).toBe(DAL);
    expect(list.find((f) => f.player.id === "3")?.from).toBeNull();
  });
  it("Sleeper's: on no team, with a value, not his and not arriving anywhere", () => {
    let doc = setMove(emptyChart(), "2", { from: null, to: DET });
    doc = setMove(doc, "3", { from: DAL, to: null });
    const players = [
      p("1", { teamId: null, value: 300 }),
      p("2", { teamId: null, value: 900 }), // arriving at DET
      p("3", { teamId: null, value: 800 }), // his (released since he marked him)
      p("4", { teamId: null, value: 0 }),
      p("5", { teamId: null, value: 600 }),
      p("6", { value: 999 }), // on DAL
    ];
    const his = markedFreeAgents(doc, players);
    expect(ids(sleeperFreeAgents(doc, players, his))).toEqual(["5", "1"]);
  });
  it("picking one from the list moves him to the new team (no longer a free agent)", () => {
    let doc = setMove(emptyChart(), "1", { from: DAL, to: null });
    doc = setMove(doc, "1", { from: DAL, to: DEN });
    expect(markedFreeAgents(doc, [p("1")])).toEqual([]);
    const den = buildLadders(doc, [p("1")]).get(DEN)!.WR;
    expect(den.entries.map((e) => e.kind === "player" && e.arrivingFrom)).toEqual([DAL]);
  });
});

describe("draft adds tied to a pick (D8c)", () => {
  const r1 = { round: 1, original: DAL }, r6 = { round: 6, original: DEN };

  it("names a pick by its round and original team, in its round's bucket", () => {
    expect(pickKey(r6)).toBe("p6t7");
    expect(tiedEntry(r6)).toBe("draft:4:p6t7");
    expect(parseDraft("draft:4:p6t7")).toEqual({ round: 4, key: "p6t7", pick: r6 });
    expect(parseDraft("draft:1:p1t6")).toEqual({ round: 1, key: "p1t6", pick: r1 });
    // A pick key in the wrong bucket, or naming no team, is an ordinary round add.
    expect(parseDraft("draft:2:p6t7")).toEqual({ round: 2, key: "p6t7" });
    expect(parseDraft("draft:1:p1t99")).toEqual({ round: 1, key: "p1t99" });
    expect(parsePickKey("p8t6")).toBeNull();
    // A compensatory pick: which of the team's comp picks in the round (lib/nflCompPicks.ts).
    expect(pickKey({ round: 5, original: DEN, comp: 2 })).toBe("p5t7c2");
    expect(parsePickKey("p5t7c2")).toEqual({ round: 5, original: DEN, comp: 2 });
    expect(parseDraft("draft:4:p5t7c2")).toEqual({ round: 4, key: "p5t7c2", pick: { round: 5, original: DEN, comp: 2 } });
    expect(parsePickKey("p5t7c0")).toBeNull();
    expect([1, 2, 3, 4, 5, 7].map(roundBucket)).toEqual([1, 2, 3, 4, 4, 4]);
  });

  it("a call on a pick: a position puts its add in the room, in place of a round add of its bucket; one call per pick", () => {
    let d = setRoom(emptyChart(), DAL, "WR", ["1", draftEntry(1, "abc"), "2"]);
    d = setPickChoice(d, r1, "WR", { teamId: DAL, entries: d.rooms[String(DAL)].WR! });
    expect(d.rooms[String(DAL)].WR).toEqual(["1", "draft:1:p1t6", "2"]);
    expect(pickChoice(d, r1)).toEqual({ pos: "WR", teamId: DAL });
    // To RB: out of WR, appended to an unsaved RB room as the ladder shows it.
    d = setPickChoice(d, r1, "RB", { teamId: DAL, entries: ["9"] });
    expect(d.rooms[String(DAL)]).toEqual({ WR: ["1", "2"], RB: ["9", "draft:1:p1t6"] });
    // Not a skill player: out of the rooms, onto the list; then no call clears it.
    d = setPickChoice(d, r1, "none");
    expect(d.rooms[String(DAL)].RB).toEqual(["9"]);
    expect(d.notSkill).toEqual(["p1t6"]);
    expect(pickChoice(d, r1)).toBe("none");
    d = setPickChoice(d, r1, null);
    expect(d.notSkill).toBeUndefined();
    expect(pickChoice(d, r1)).toBeNull();
  });

  it("ties a round add to a pick in its place, and the ladder carries the pick", () => {
    let d = setRoom(emptyChart(), DEN, "TE", [draftEntry(4, "x"), "5"]);
    d = setPickChoice(d, r6, "none");
    d = tieAdd(d, DEN, "TE", d.rooms[String(DEN)].TE!, draftEntry(4, "x"), r6);
    expect(d.rooms[String(DEN)].TE).toEqual(["draft:4:p6t7", "5"]);
    expect(d.notSkill).toBeUndefined();
    const room = buildLadders(d, [p("5", { pos: "TE", teamId: DEN })]).get(DEN)!.TE;
    expect(room.entries[0]).toEqual({ kind: "draft", entry: "draft:4:p6t7", round: 4, pick: r6 });
    // Reset takes the tied add out with the room's order: no call left on the pick.
    expect(pickChoice(resetRoom(d, DEN, "TE"), r6)).toBeNull();
  });

  it("cleanChart keeps well-formed not-a-skill calls, once, and drops one whose pick is tied in a room", () => {
    const doc = cleanChart({
      rooms: { "6": { WR: ["draft:1:p1t6"] } },
      moves: {},
      notSkill: ["p6t7", "p6t7", "p1t6", "p9t6", 4, "abc"],
    });
    expect(doc.notSkill).toEqual(["p6t7"]);
    expect(cleanChart({ rooms: {}, moves: {}, notSkill: [] }).notSkill).toBeUndefined();
  });
});

describe("the kind of tight end a draft add is (2026-12-28)", () => {
  const r2 = { round: 2, original: DAL };
  const TE = (d: ReturnType<typeof emptyChart>) => d.rooms[String(DAL)].TE!;

  it("a TE call on a pick carries its kind; changing only the kind keeps the add's place", () => {
    let d = setRoom(emptyChart(), DAL, "TE", ["1", "2"]);
    d = setPickChoice(d, r2, "TE", { teamId: DAL, entries: TE(d) }, "rec");
    d = setRoom(d, DAL, "TE", ["1", "draft:2:p2t6", "2"]); // he moves it up
    expect(teKindOf(d, "draft:2:p2t6")).toBe("rec");
    d = setPickChoice(d, r2, "TE", { teamId: DAL, entries: TE(d) }, "block");
    expect(TE(d)).toEqual(["1", "draft:2:p2t6", "2"]);
    expect(d.teKinds).toEqual({ p2t6: "block" });
    // No kind given: as it was. Plain TE (null): none.
    expect(setPickChoice(d, r2, "TE", { teamId: DAL, entries: TE(d) })).toBe(d);
    expect(setPickChoice(d, r2, "TE", { teamId: DAL, entries: TE(d) }, null).teKinds).toBeUndefined();
  });

  it("the kind goes when the call moves off tight end, the add is removed, or the room is reset", () => {
    let d = setPickChoice(emptyChart(), r2, "TE", { teamId: DAL, entries: [] }, "block");
    expect(setPickChoice(d, r2, "WR", { teamId: DAL, entries: [] }).teKinds).toBeUndefined();
    expect(setPickChoice(d, r2, "none").teKinds).toBeUndefined();
    expect(resetRoom(d, DAL, "TE").teKinds).toBeUndefined();
    d = setRoom(d, DAL, "TE", [...TE(d), draftEntry(4, "abc")]);
    d = setTeKind(d, draftEntry(4, "abc"), "rec");
    expect(d.teKinds).toEqual({ p2t6: "block", abc: "rec" });
    d = removeDraftAdd(d, DAL, "TE", TE(d), draftEntry(4, "abc"));
    expect(TE(d)).toEqual(["draft:2:p2t6"]);
    expect(d.teKinds).toEqual({ p2t6: "block" });
    expect(setTeKind(d, "123", "rec")).toBe(d); // a player, not a draft add
  });

  it("a round add hands its kind to the pick it is tied to, by either route", () => {
    const start = setTeKind(setRoom(emptyChart(), DAL, "TE", ["1", draftEntry(2, "abc")]), draftEntry(2, "abc"), "rec");
    const tied = tieAdd(start, DAL, "TE", TE(start), draftEntry(2, "abc"), r2);
    expect(TE(tied)).toEqual(["1", "draft:2:p2t6"]);
    expect(tied.teKinds).toEqual({ p2t6: "rec" });
    const called = setPickChoice(start, r2, "TE", { teamId: DAL, entries: TE(start) });
    expect(called.teKinds).toEqual({ p2t6: "rec" });
    // A kind chosen with the call wins over the round add's.
    expect(setPickChoice(start, r2, "TE", { teamId: DAL, entries: TE(start) }, "block").teKinds).toEqual({ p2t6: "block" });
  });

  it("cleanChart keeps a kind only for a draft add still in a tight end room", () => {
    const doc = cleanChart({
      rooms: { "6": { TE: ["draft:2:p2t6", "draft:4:abc"], WR: ["draft:1:p1t6"] } },
      moves: {},
      teKinds: { p2t6: "block", abc: "move", p1t6: "rec", gone: "rec" },
    });
    expect(doc.teKinds).toEqual({ p2t6: "block" });
    expect(cleanChart({ rooms: {}, moves: {}, teKinds: {} }).teKinds).toBeUndefined();
  });
});
