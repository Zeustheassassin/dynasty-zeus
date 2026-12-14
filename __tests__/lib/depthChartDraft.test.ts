import { describe, expect, it } from "vitest";
import {
  buildLadders, draftEntry, emptyChart, setMove, setRoom, tiedEntry, type ChartPlayer,
} from "../../lib/depthChartBuilder";
import {
  draftedRookies, fillSlot, fillSlots, removeSlot, reviewDraft, roundBucket, settledMoves, sleeperDiff, slotLabel,
  type DraftedRookie,
} from "../../lib/depthChartDraft";
import type { DraftPickRow } from "../../lib/nflDraft";

const DAL = 6, DEN = 7, DET = 8;
const p = (id: string, over: Partial<ChartPlayer> = {}): ChartPlayer => ({
  id, name: `P${id}`, pos: "WR", teamId: DAL, order: null, share: null, value: 0, ...over,
});
const pick = (overall: number, name: string, position: string, team: number | null, round = Math.ceil(overall / 32)): DraftPickRow => ({
  year: 2027, overall, round, pick: overall, nfl_team_id: team, nfl_team: "X", position, name, college: null,
});
const rookie = (overall: number, over: Partial<DraftedRookie> = {}): DraftedRookie => ({
  name: `R${overall}`, teamId: DAL, pos: "WR", round: Math.ceil(overall / 32), overall, original: null, sleeperId: `s${overall}`, onTeam: true, ...over,
});

describe("roundBucket", () => {
  it("rounds 1–3 their own, 4–7 Day 3", () => {
    expect([1, 2, 3, 4, 7].map(roundBucket)).toEqual([1, 2, 3, 4, 4]);
  });
});

describe("draftedRookies", () => {
  it("finds each pick on Sleeper by name: the drafting team first, else a rookie anywhere", () => {
    const players = [
      p("10", { name: "Jaylen Smith Jr.", teamId: DAL, exp: 0 }),
      p("11", { name: "Mike Jones", teamId: DEN, exp: 5 }), // a veteran of the same name
      p("12", { name: "Mike Jones", teamId: null, exp: 0, pos: "RB" }), // the rookie, not on DET yet
      p("13", { name: "Tom Lee", teamId: null, exp: 0, pos: "TE" }),
      p("14", { name: "Tom Lee", teamId: null, exp: 0, pos: "TE" }), // two rookies of one name: neither
    ];
    const out = draftedRookies([
      pick(40, "Jaylen Smith", "Wide Receiver", DAL),
      pick(10, "Mike Jones", "Running Back", DET),
      pick(70, "Tom Lee", "Tight End", DEN),
      pick(80, "A Guard", "Offensive Guard", DEN),
      pick(90, "No Team", "Quarterback", null),
    ], players);
    expect(out.map((r) => [r.overall, r.sleeperId, r.onTeam, r.pos])).toEqual([
      [10, "12", false, "RB"],
      [40, "10", true, "WR"],
      [70, null, false, "TE"],
    ]);
  });
  it("takes Sleeper's position for the room when it differs from the draft's", () => {
    const out = draftedRookies([pick(50, "Two Way", "Tight End", DAL)], [p("20", { name: "Two Way", teamId: DAL, exp: 0, pos: "WR" })]);
    expect(out[0].pos).toBe("WR");
  });
});

describe("reviewDraft", () => {
  const r1 = draftEntry(1, "a"), r3 = draftEntry(3, "b"), d3 = draftEntry(4, "c");

  it("pairs the same round first, then the rest in draft order", () => {
    const doc = setRoom(emptyChart(), DAL, "WR", ["1", r3, "2", r1, d3]);
    const out = reviewDraft(doc, [rookie(20), rookie(150)]); // round 1 and round 5 (Day 3)
    expect(out.offers.map((o) => [o.entry, o.rookie.overall, o.exact])).toEqual([[r1, 20, true], [d3, 150, true]]);
    expect(out.open.map((o) => [o.entry, o.why])).toEqual([[r3, "fewer"]]);
    expect(out.noSlot).toEqual([]);
  });

  it("D8d: a tied add takes the rookie taken at its very pick, before an earlier one of that round", () => {
    const t = tiedEntry({ round: 1, original: DEN }); // the round 1 pick DAL got from DEN
    const doc = setRoom(emptyChart(), DAL, "WR", [r1, t]);
    // DAL took WRs at 10 (its own) and 25 (DEN's).
    const out = reviewDraft(doc, [rookie(10, { original: DAL }), rookie(25, { original: DEN })]);
    expect(out.offers.map((o) => [o.entry, o.rookie.overall, o.atPick])).toEqual([[r1, 10, false], [t, 25, true]]);
    expect(out.offers.find((o) => o.entry === t)?.pick).toEqual({ round: 1, original: DEN });
  });

  it("D8d: a tied add whose pick went elsewhere is paired by its round; with no rookie, open with its pick", () => {
    const t = tiedEntry({ round: 1, original: DEN });
    const doc = setRoom(emptyChart(), DAL, "WR", [t]);
    expect(reviewDraft(doc, [rookie(10, { original: DAL })]).offers.map((o) => [o.rookie.overall, o.exact, o.atPick])).toEqual([[10, true, false]]);
    expect(reviewDraft(doc, []).open).toEqual([{ teamId: DAL, pos: "WR", entry: t, round: 1, why: "none", pick: { round: 1, original: DEN } }]);
  });

  it("a rookie from another round still fills a slot, marked not exact", () => {
    const doc = setRoom(emptyChart(), DAL, "WR", [r1]);
    const out = reviewDraft(doc, [rookie(70)]);
    expect(out.offers.map((o) => [o.entry, o.rookie.overall, o.exact])).toEqual([[r1, 70, false]]);
  });

  it("a team that drafted none at the position: the slot is open, why none", () => {
    const doc = setRoom(emptyChart(), DAL, "WR", [r1]);
    const out = reviewDraft(doc, [rookie(5, { pos: "QB" }), rookie(6, { teamId: DEN })]);
    expect(out.offers).toEqual([]);
    expect(out.open).toEqual([{ teamId: DAL, pos: "WR", entry: r1, round: 1, why: "none" }]);
  });

  it("a rookie already in his order isn't offered; extras in a room he set are listed; untouched rooms aren't", () => {
    const doc = setRoom(emptyChart(), DAL, "WR", ["s20", r3]);
    const out = reviewDraft(doc, [rookie(20), rookie(90), rookie(100), rookie(30, { teamId: DEN })]);
    expect(out.offers.map((o) => o.rookie.overall)).toEqual([90]);
    expect(out.noSlot.map((r) => r.overall)).toEqual([100]);
    expect(out.open).toEqual([]);
  });
});

describe("fillSlot / fillSlots / removeSlot", () => {
  const r1 = draftEntry(1, "a"), r2 = draftEntry(2, "b");
  it("puts the rookie in the add's place, dropping an earlier place of his", () => {
    const doc = setRoom(emptyChart(), DAL, "WR", ["1", r1, "2", "s9"]);
    expect(fillSlot(doc, DAL, "WR", r1, "s9").rooms["6"].WR).toEqual(["1", "s9", "2"]);
    expect(fillSlot(doc, DAL, "WR", "draft:1:zz", "s9")).toBe(doc);
    expect(removeSlot(doc, DAL, "WR", r1).rooms["6"].WR).toEqual(["1", "2", "s9"]);
  });
  it("fills every offer whose rookie Sleeper has on the team", () => {
    const doc = setRoom(emptyChart(), DAL, "WR", [r1, r2]);
    const out = reviewDraft(doc, [rookie(20), rookie(50, { onTeam: false })]);
    expect(fillSlots(doc, out.offers).rooms["6"].WR).toEqual(["s20", r2]);
  });
});

describe("slotLabel", () => {
  it("names the add's place as the ladder shows it", () => {
    const r1 = draftEntry(1, "a");
    const doc = setRoom(emptyChart(), DAL, "WR", ["1", "2", r1]);
    const ladders = buildLadders(doc, [p("1"), p("2")]);
    expect(slotLabel(ladders.get(DAL)!.WR, r1)).toBe("Slot");
    expect(slotLabel(ladders.get(DAL)!.WR, "draft:2:zz")).toBeNull();
  });
});

describe("sleeperDiff", () => {
  it("lists Sleeper's starters his order doesn't start, in a room he set only", () => {
    const players = [
      p("1", { pos: "QB", order: 1, name: "Starter" }), p("2", { pos: "QB", order: 2 }), p("3", { pos: "QB", order: 3 }),
    ];
    const untouched = buildLadders(emptyChart(), players).get(DAL)!.QB;
    expect(sleeperDiff(untouched)).toEqual([]);
    const doc = setRoom(emptyChart(), DAL, "QB", ["2", "1", "3"]);
    const diff = sleeperDiff(buildLadders(doc, players).get(DAL)!.QB);
    expect(diff.map((d) => [d.player.id, d.yours])).toEqual([["1", "QB2"]]);
    const leaving = setMove(doc, "1", { from: DAL, to: DEN });
    expect(sleeperDiff(buildLadders(leaving, players).get(DAL)!.QB).map((d) => d.yours)).toEqual(["leaving"]);
  });
  it("receivers: Sleeper's three against his three, roles aside", () => {
    const players = [1, 2, 3, 4].map((i) => p(String(i), { order: i }));
    const swapped = setRoom(emptyChart(), DAL, "WR", ["3", "2", "1", "4"]);
    expect(sleeperDiff(buildLadders(swapped, players).get(DAL)!.WR)).toEqual([]);
    const benched = setRoom(emptyChart(), DAL, "WR", ["4", "2", "1", "3"]);
    expect(sleeperDiff(buildLadders(benched, players).get(DAL)!.WR).map((d) => [d.player.id, d.yours])).toEqual([["3", "Backup X"]]);
  });
});

describe("settledMoves", () => {
  it("what he said against where Sleeper has the player now", () => {
    let doc = setMove(emptyChart(), "1", { from: DAL, to: DEN });
    doc = setMove(doc, "2", { from: DAL, to: DEN });
    doc = setMove(doc, "3", { from: DAL, to: null });
    doc = setMove(doc, "4", { from: DAL, to: DET }); // still on DAL: open, not settled
    const byId = new Map([
      p("1", { teamId: DEN }), p("2", { teamId: DET }), p("3", { teamId: null }), p("4"),
    ].map((x) => [x.id, x]));
    expect(settledMoves(doc, byId).map((s) => [s.player.id, s.now, s.right])).toEqual([
      ["2", DET, false], ["1", DEN, true], ["3", null, true],
    ]);
  });
});
