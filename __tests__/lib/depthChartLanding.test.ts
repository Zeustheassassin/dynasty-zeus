import { describe, expect, it } from "vitest";
import { buildLadders, draftEntry, emptyChart, setRoom, type ChartPlayer, type DepthChartDoc } from "../../lib/depthChartBuilder";
import {
  chartFor, chartLandingFor, chartLandingWrites, classRookieIds, savedChart,
  type ChartLandingProspect, type ChartLandingSaved,
} from "../../lib/depthChartLanding";
import { resolveTeamLanding, teamLandingLines, PECKING_VALUE } from "../../lib/scouting/teamLanding";

const PHI = 21, DAL = 6;
const cp = (id: string, pos: ChartPlayer["pos"], over: Partial<ChartPlayer> = {}): ChartPlayer => ({
  id, name: `P${id}`, pos, teamId: PHI, order: null, share: null, value: 0, ...over,
});

// Philadelphia: QBs 1 (vet), 2 (the board's rookie, Sleeper id 2); WRs 10–12 vets, 13 the board's rookie WR, 14 another
// of the class's rookies (drafted ahead of him), 15 a vet; TEs 20, 21 vets, 22 the rookie TE.
const PLAYERS: ChartPlayer[] = [
  cp("1", "QB", { order: 1 }), cp("2", "QB", { order: 2 }),
  cp("10", "WR", { order: 1 }), cp("11", "WR", { order: 1 }), cp("12", "WR", { order: 1 }),
  cp("13", "WR", { order: 2 }), cp("14", "WR", { order: 2 }), cp("15", "WR", { order: 3 }),
  cp("20", "TE", { order: 1 }), cp("21", "TE", { order: 2 }), cp("22", "TE", { order: 3 }),
];
const ROOKIES = new Set(["2", "13", "14", "22"]);
const ladders = (doc: DepthChartDoc) => buildLadders(doc, PLAYERS);
const prospect = (sleeper_id: string, position: string, over: Partial<ChartLandingProspect> = {}): ChartLandingProspect => ({
  id: `p${sleeper_id}`, name: `Rookie ${sleeper_id}`, position, draft_class_year: 2027, draft_team: "Eagles", sleeper_id,
  will_play_post: "", landing_inputs: null, ...over,
});

describe("chartLandingFor: what his chart says of him", () => {
  it("says nothing in a room he hasn't ordered (Sleeper's order)", () => {
    expect(chartLandingFor(prospect("2", "QB"), ladders(emptyChart()), ROOKIES)).toBeNull();
  });

  it("QB2 behind a veteran: one ahead", () => {
    const doc = setRoom(emptyChart(), PHI, "QB", ["1", "2"]);
    expect(chartLandingFor(prospect("2", "QB"), ladders(doc), ROOKIES)).toEqual({ team: PHI, pos: "QB", place: "QB2", ahead: ["P1"], role: null });
    const starter = setRoom(emptyChart(), PHI, "QB", ["2", "1"]);
    expect(chartLandingFor(prospect("2", "QB"), ladders(starter), ROOKIES)).toMatchObject({ place: "QB1", ahead: [] });
  });

  it("TE3: the veterans ahead, never his own class's rookies or a draft add", () => {
    const doc = setRoom(emptyChart(), PHI, "TE", ["20", draftEntry(1, "a"), "21", "22"]);
    expect(chartLandingFor(prospect("22", "TE"), ladders(doc), ROOKIES)).toMatchObject({ place: "TE4", ahead: ["P20", "P21"] });
    const rookieAhead = setRoom(emptyChart(), PHI, "TE", ["22", "20", "21"]);
    expect(chartLandingFor(prospect("21", "TE", { draft_class_year: 2027 }), ladders(rookieAhead), ROOKIES)?.ahead).toEqual(["P20"]);
  });

  it("receivers are roles: a starter counts the other veteran starters and sets his role", () => {
    const doc = setRoom(emptyChart(), PHI, "WR", ["10", "11", "13", "12", "14", "15"]);
    expect(chartLandingFor(prospect("13", "WR"), ladders(doc), ROOKIES)).toEqual({ team: PHI, pos: "WR", place: "Slot", ahead: ["P10", "P11"], role: "slot" });
    // At X with a class rookie at Slot: one veteran starter beside him.
    const x = setRoom(emptyChart(), PHI, "WR", ["13", "10", "14", "11", "12", "15"]);
    expect(chartLandingFor(prospect("13", "WR"), ladders(x), ROOKIES)).toMatchObject({ place: "X", ahead: ["P10"], role: "x" });
  });

  it("a backup receiver counts the veteran starters and sets no role; a depth one everyone ahead", () => {
    const backup = setRoom(emptyChart(), PHI, "WR", ["10", "11", "12", "15", "13", "14"]);
    expect(chartLandingFor(prospect("13", "WR"), ladders(backup), ROOKIES)).toMatchObject({ place: "Backup Z", ahead: ["P10", "P11", "P12"], role: null });
    const depth = setRoom(emptyChart(), PHI, "WR", ["10", "11", "12", "15", "14", draftEntry(4, "b"), "13"]);
    expect(chartLandingFor(prospect("13", "WR"), ladders(depth), ROOKIES)).toMatchObject({ place: "WR7", ahead: ["P10", "P11", "P12", "P15"], role: null });
  });

  it("only the team that drafted him, linked to Sleeper", () => {
    const doc = setRoom(emptyChart(), PHI, "QB", ["1", "2"]);
    expect(chartLandingFor(prospect("2", "QB", { draft_team: "Cowboys" }), ladders(doc), ROOKIES)).toBeNull();
    expect(chartLandingFor(prospect("2", "QB", { sleeper_id: null }), ladders(doc), ROOKIES)).toBeNull();
    expect(chartLandingFor(prospect("2", "OT"), ladders(doc), ROOKIES)).toBeNull();
  });
});

describe("chartLandingWrites: only what changes", () => {
  const DAY = "2027-05-01";
  const wrDoc = setRoom(emptyChart(), PHI, "WR", ["10", "11", "13", "12", "14", "15"]);

  it("writes the read and his role, then nothing while the chart says the same", () => {
    const p = prospect("13", "WR", { landing_inputs: { vetsAhead: 1 } });
    const [w] = chartLandingWrites([p], ladders(wrDoc), ROOKIES, 2027, DAY);
    expect(w.will_play_post).toBe("slot");
    expect(w.landing_inputs).toEqual({ vetsAhead: 1, chart: { season: 2027, team: PHI, pos: "WR", place: "Slot", ahead: ["P10", "P11"], role: "slot", day: DAY } });
    const after = { ...p, landing_inputs: w.landing_inputs, will_play_post: "slot" };
    expect(chartLandingWrites([after], ladders(wrDoc), ROOKIES, 2027, "2027-05-09")).toEqual([]);
  });

  it("the chart wins over a hand edit while he starts", () => {
    const saved = chartLandingWrites([prospect("13", "WR")], ladders(wrDoc), ROOKIES, 2027, DAY)[0].landing_inputs;
    const [w] = chartLandingWrites([prospect("13", "WR", { landing_inputs: saved, will_play_post: "z" })], ladders(wrDoc), ROOKIES, 2027, DAY);
    expect(w.will_play_post).toBe("slot");
  });

  it("moved to a backup: his role back to blank and the day moves; a role someone else set is left", () => {
    const saved = chartLandingWrites([prospect("13", "WR")], ladders(wrDoc), ROOKIES, 2027, DAY)[0].landing_inputs;
    const backup = setRoom(emptyChart(), PHI, "WR", ["10", "11", "12", "13", "14", "15"]);
    const [w] = chartLandingWrites([prospect("13", "WR", { landing_inputs: saved, will_play_post: "slot" })], ladders(backup), ROOKIES, 2027, "2027-06-01");
    expect(w.will_play_post).toBe("");
    expect(w.landing_inputs?.chart).toMatchObject({ place: "Backup X", role: null, day: "2027-06-01" });
    const [kept] = chartLandingWrites([prospect("13", "WR", { landing_inputs: saved, will_play_post: "z" })], ladders(backup), ROOKIES, 2027, DAY);
    expect(kept.will_play_post).toBeUndefined();
  });

  it("off the chart (room back to Sleeper's): the read goes, the rest of his inputs stay", () => {
    const saved = chartLandingWrites([prospect("13", "WR", { landing_inputs: { vetsAhead: 2 } })], ladders(wrDoc), ROOKIES, 2027, DAY)[0].landing_inputs;
    const [w] = chartLandingWrites([prospect("13", "WR", { landing_inputs: saved, will_play_post: "slot" })], ladders(emptyChart()), ROOKIES, 2027, DAY);
    expect(w.landing_inputs).toEqual({ vetsAhead: 2 });
    expect(w.will_play_post).toBe("");
    const bare = chartLandingWrites([prospect("2", "QB", { landing_inputs: { chart: { season: 2027, team: PHI, pos: "QB", place: "QB2", ahead: ["P1"], role: null, day: DAY } } })], ladders(emptyChart()), ROOKIES, 2027, DAY);
    expect(bare[0].landing_inputs).toBeNull();
    expect(bare[0].will_play_post).toBeUndefined();
  });

  it("only his rookie season's chart writes: another class is locked", () => {
    expect(chartLandingWrites([prospect("13", "WR", { draft_class_year: 2026 })], ladders(wrDoc), ROOKIES, 2027, DAY)).toEqual([]);
  });
});

describe("Dynasty+ reads it (teamLanding source 'chart')", () => {
  const chart: ChartLandingSaved = { season: 2027, team: PHI, pos: "QB", place: "QB2", ahead: ["Vet"], role: null, day: "2027-05-01" };

  it("beats his entry and the saved room for vets ahead", () => {
    const t = resolveTeamLanding({ position: "QB", draft_class_year: 2027, draft_team: "Eagles", landing_inputs: { vetsAhead: 0, chart } })!;
    expect(t.vetsAhead).toMatchObject({ n: 1, source: "chart" });
    expect(t.values.pecking).toBe(PECKING_VALUE.QB[1]);
    expect(teamLandingLines(t, { landing: 1, offense: 1 })[0]).toBe("Vets ahead: 1, from your depth chart (QB2: Vet ahead) → −0.10");
  });

  it("is ignored for another team, position or season (his entry again)", () => {
    for (const c of [{ ...chart, team: DAL }, { ...chart, pos: "RB" as const }, { ...chart, season: 2028 }]) {
      const t = resolveTeamLanding({ position: "QB", draft_class_year: 2027, draft_team: "Eagles", landing_inputs: { vetsAhead: 0, chart: c } })!;
      expect(t.vetsAhead).toMatchObject({ n: 0, source: "yours" });
      expect(t.chart).toBeNull();
    }
    expect(chartFor({ position: "QB", draft_class_year: 2027, draft_team: "Eagles", landing_inputs: { chart: { ...chart, ahead: "x" } as never } })).toBeNull();
  });

  it("savedChart drops an unknown role", () => {
    expect(savedChart({ ...chart, pos: "WR", role: "gadget" })?.role).toBeNull();
  });
});

describe("classRookieIds", () => {
  it("D4's matches and the board's drafted, linked prospects of the class", () => {
    const ids = classRookieIds([{ sleeperId: "7" }, { sleeperId: null }], [
      { sleeper_id: "8", draft_class_year: 2027, draft_team: "Eagles" },
      { sleeper_id: "9", draft_class_year: 2026, draft_team: "Eagles" },
      { sleeper_id: "10", draft_class_year: 2027, draft_team: null },
    ], 2027);
    expect([...ids].sort()).toEqual(["7", "8"]);
  });
});
