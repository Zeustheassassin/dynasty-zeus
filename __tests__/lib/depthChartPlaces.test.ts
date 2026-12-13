import { describe, expect, it } from "vitest";
import { draftEntry, emptyChart, setMove, setRoom, type ChartPlayer } from "../../lib/depthChartBuilder";
import {
  chartLine, chartPlayersFrom, chartRulesNow, chartTeamAndDepth, nextManUpOnChart, readChart,
} from "../../lib/depthChartPlaces";
import { nextManUp } from "../../lib/helpers/depthChart";
import type { ContractSituationResponse } from "../../lib/contractSituation";
import type { SleeperPlayer } from "../../lib/types";

const DAL = 6, DEN = 7;
const cp = (id: string, over: Partial<ChartPlayer> = {}): ChartPlayer => ({
  id, name: `P${id}`, pos: "RB", teamId: DAL, order: null, share: null, value: 0, ...over,
});
const sp = (over: Partial<SleeperPlayer>): SleeperPlayer => ({ position: "RB", team: "DAL", ...over } as SleeperPlayer);

// Dallas backs on Sleeper: 1, 2, 3; Denver's: 4, 5.
const CHART = [
  cp("1", { order: 1 }), cp("2", { order: 2 }), cp("3", { order: 3 }),
  cp("4", { teamId: DEN, order: 1 }), cp("5", { teamId: DEN, order: 2 }),
];
const SLEEPER: Record<string, SleeperPlayer> = {
  "1": sp({ full_name: "One", depth_chart_order: 1 }), "2": sp({ full_name: "Two", depth_chart_order: 2 }),
  "3": sp({ full_name: "Three", depth_chart_order: 3 }),
  "4": sp({ full_name: "Four", team: "DEN", depth_chart_order: 1 }), "5": sp({ full_name: "Five", team: "DEN", depth_chart_order: 2 }),
};

describe("readChart: places, and which rooms are his", () => {
  it("a room he never touched is Sleeper's (set false); one he ordered, or one a player leaves or joins, is his", () => {
    const none = readChart(emptyChart(), CHART, 2027);
    expect(none.places.get("2")).toMatchObject({ teamId: DAL, pos: "RB", index: 1, label: "RB2", starts: false, set: false });
    const ordered = readChart(setRoom(emptyChart(), DAL, "RB", ["2", "1", "3"]), CHART, 2027);
    expect(ordered.places.get("2")).toMatchObject({ index: 0, label: "RB1", starts: true, set: true });
    expect(ordered.places.get("4")?.set).toBe(false);
    const moved = readChart(setMove(emptyChart(), "4", { from: DEN, to: DAL }), CHART, 2027);
    expect(moved.places.get("4")).toMatchObject({ teamId: DAL, arrivingFrom: DEN, set: true });
    expect(moved.leaving.get("4")).toEqual({ from: DEN, to: DAL });
    expect(moved.places.get("5")?.set).toBe(true); // Denver's room lost a back: his
  });

  it("a draft add takes a place", () => {
    const read = readChart(setRoom(emptyChart(), DAL, "RB", [draftEntry(1, "a"), "1", "2", "3"]), CHART, 2027);
    expect(read.places.get("1")).toMatchObject({ index: 1, label: "RB2", starts: false });
  });
});

describe("nextManUpOnChart", () => {
  it("says nothing (undefined) about a room he hasn't set: Sleeper's next man up stands", () => {
    const read = readChart(emptyChart(), CHART, 2027);
    expect(nextManUpOnChart(read, SLEEPER, "1")).toBeUndefined();
    expect(nextManUp(SLEEPER, "1")?.[0]).toBe("2");
  });

  it("reads his order: his starter out, his RB2 moves up; a backup out, the next behind him", () => {
    const read = readChart(setRoom(emptyChart(), DAL, "RB", ["1", "3", "2"]), CHART, 2027);
    expect(nextManUpOnChart(read, SLEEPER, "1")?.[0]).toBe("3");
    expect(nextManUpOnChart(read, SLEEPER, "3")?.[0]).toBe("2");
    expect(nextManUpOnChart(read, SLEEPER, "2")).toBeNull();
  });

  it("passes over a draft add and anyone already out", () => {
    const hurt = { ...SLEEPER, "3": sp({ full_name: "Three", injury_status: "IR" }) };
    const read = readChart(setRoom(emptyChart(), DAL, "RB", ["1", draftEntry(1, "a"), "3", "2"]), CHART, 2027);
    expect(nextManUpOnChart(read, hurt, "1")?.[0]).toBe("2");
  });

  it("an arrival is next man up in his new room; a player leaving to a team unknown opens nothing", () => {
    const arrive = readChart(setRoom(setMove(emptyChart(), "4", { from: DEN, to: DAL }), DAL, "RB", ["1", "4", "2", "3"]), CHART, 2027);
    expect(nextManUpOnChart(arrive, SLEEPER, "1")?.[0]).toBe("4");
    // Denver without him: Five starts there.
    expect(nextManUpOnChart(arrive, SLEEPER, "5")).toBeNull();
    const gone = readChart(setMove(emptyChart(), "1", { from: DAL, to: null }), CHART, 2027);
    expect(nextManUpOnChart(gone, SLEEPER, "1")).toBeNull();
  });
});

describe("nextManUpOnChart: receivers are roles, not a ranking", () => {
  // DAL receivers in his order: X 11, Z 12, Slot 13, Backup X 14, Backup Z 15, Backup Slot 16.
  const ids = ["11", "12", "13", "14", "15", "16"];
  const wrs = ids.map((id, i) => cp(id, { pos: "WR", order: i + 1 }));
  const sl: Record<string, SleeperPlayer> = Object.fromEntries(ids.map((id) => [id, sp({ position: "WR", full_name: `W${id}` })]));
  const read = readChart(setRoom(emptyChart(), DAL, "WR", ids), wrs, 2027);
  it("a starter out: his role's backup (Z out: Backup Z; Slot out: Backup Slot)", () => {
    expect(nextManUpOnChart(read, sl, "11")?.[0]).toBe("14");
    expect(nextManUpOnChart(read, sl, "12")?.[0]).toBe("15");
    expect(nextManUpOnChart(read, sl, "13")?.[0]).toBe("16");
  });
  it("his role's backup hurt too: the first healthy backup", () => {
    const hurt = { ...sl, "15": sp({ position: "WR", full_name: "W15", injury_status: "Out" }) };
    expect(nextManUpOnChart(read, hurt, "12")?.[0]).toBe("14");
  });
});

describe("chartTeamAndDepth (the handcuffs' read)", () => {
  it("his room: his team and place; a leaver to a team unknown: none; otherwise Sleeper's", () => {
    const doc = setRoom(setMove(setMove(emptyChart(), "4", { from: DEN, to: DAL }), "3", { from: DAL, to: null }), DAL, "RB", ["4", "1", "2"]);
    const read = readChart(doc, CHART, 2027);
    expect(chartTeamAndDepth(read, SLEEPER, "4")).toEqual({ team: "DAL", depth: 1 });
    expect(chartTeamAndDepth(read, SLEEPER, "1")).toEqual({ team: "DAL", depth: 2 });
    expect(chartTeamAndDepth(read, SLEEPER, "3")).toEqual({ team: null, depth: null });
    const plain = readChart(emptyChart(), CHART, 2027);
    expect(chartTeamAndDepth(plain, SLEEPER, "5")).toEqual({ team: "DEN", depth: 2 });
    expect(chartTeamAndDepth(null, SLEEPER, "5")).toEqual({ team: "DEN", depth: 2 });
  });
});

describe("chartRulesNow", () => {
  it("off in weeks 1–17 and without a state; on in week 18, the playoffs, the offseason and the preseason", () => {
    expect(chartRulesNow(null)).toBe(false);
    expect(chartRulesNow({ season_type: "regular", week: 1 })).toBe(false);
    expect(chartRulesNow({ season_type: "regular", week: 17 })).toBe(false);
    expect(chartRulesNow({ season_type: "regular", week: 18 })).toBe(true);
    expect(chartRulesNow({ season_type: "post", week: 19 })).toBe(true);
    expect(chartRulesNow({ season_type: "off", week: 0 })).toBe(true);
    expect(chartRulesNow({ season_type: "pre", week: 2 })).toBe(true);
  });
});

describe("chartLine (the card)", () => {
  it("names the place, says when it is Sleeper's, and a leaver's team unknown", () => {
    const wr = [cp("7", { pos: "WR", order: 1 }), cp("8", { pos: "WR", order: 2 }), cp("9", { pos: "WR", order: 3, teamId: DEN })];
    const read = readChart(setMove(setMove(emptyChart(), "9", { from: DEN, to: DAL }), "1", { from: DAL, to: null }), [...CHART, ...wr], 2027);
    expect(chartLine(read, "7", "WR")).toEqual({ text: "X at DAL, a starter", sleeperOrder: false });
    expect(chartLine(read, "9", "WR")).toEqual({ text: "Slot at DAL, a starter (arriving from DEN)", sleeperOrder: false });
    expect(chartLine(read, "1", "RB")).toEqual({ text: "Leaving DAL, team unknown", sleeperOrder: false });
    expect(chartLine(read, "4", "RB")).toEqual({ text: "RB1 at DEN, a starter", sleeperOrder: true });
    expect(chartLine(read, "1", "K")).toBeNull();
  });
});

describe("chartPlayersFrom", () => {
  it("reads the stays / goes call only when the calls are for the chart's season", () => {
    const situation = { season: 2027, bySleeper: { "1": 101 }, players: { 101: { snapShare: 0.6 } } } as unknown as ContractSituationResponse;
    const overrides = { "101": { call: "goes" as const, season: 2027 } };
    const [one] = chartPlayersFrom({ "1": SLEEPER["1"] }, situation, overrides, { "1": 5000 }, 2027);
    expect(one).toMatchObject({ id: "1", teamId: DAL, order: 1, share: 0.6, value: 5000, call: "goes" });
    expect(chartPlayersFrom({ "1": SLEEPER["1"] }, situation, overrides, null, 2028)[0].call).toBeUndefined();
    expect(chartPlayersFrom({ k: sp({ position: "K" }) }, situation, overrides, null, 2027)).toEqual([]);
  });
});
