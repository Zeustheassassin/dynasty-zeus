// D6 of the offseason depth chart plan: the user's chart graded against what happened, and the weight his record
// earns the chart (lib/depthChartGrade.ts).
import { describe, it, expect } from "vitest";
import { emptyChart, setMove, setRoom, tiedEntry } from "@/lib/depthChartBuilder";
import {
  CHART_TRUST_TABLE, chartPhase, chartTrustFrom, gradeChart, lastDayPerPhase, phaseRecord, PRIOR_PLACES, tierAt,
  trustAtRate, trustForNow, week1Truth, type ChartOutcome, type GradePick, type Week1Truth,
} from "@/lib/depthChartGrade";
import { placeAt } from "@/lib/projections/nextSeason";
import nextSeasonJson from "@/lib/projections/models/nextSeason.json";
import type { DepthChartEntry } from "@/lib/nflverse/weekly";

// ESPN ids: NYJ 20, DAL 6, KC 12.
const NYJ = 20, DAL = 6, KC = 12;

const entry = (gsis: string, pos: string, rank: number): DepthChartEntry => ({ name: gsis, gsis, espn: null, group: "3WR 1TE", pos, slot: null, rank });

/** Week 1: NYJ QB a (1) b (2) c (3); RB r1, r2; KC QB k. Sleeper id = gsis with "s". */
const truth: Week1Truth = week1Truth([
  { week: 1, team: "NYJ", taken_at: "2027-09-09T20:00:00Z", chart: [entry("a", "QB", 1), entry("b", "QB", 2), entry("c", "QB", 3), entry("r1", "RB", 1), entry("r2", "RB", 2), entry("rook", "QB", 4)] },
  { week: 1, team: "KC", taken_at: "2027-09-08T20:00:00Z", chart: [entry("k", "QB", 1), entry("mover", "QB", 2)] },
  { week: 2, team: "DAL", taken_at: null, chart: [entry("x", "QB", 1)] },
], (g) => `s${g}`);

const outcome = (over: Partial<ChartOutcome> = {}): ChartOutcome => ({
  season: 2027, week1: truth, picks: null, teamNow: () => undefined, isRookie: (id) => id === "srook", ...over,
});

describe("tierAt", () => {
  it("reads a place as the model does (placeAt), the cuts the Week-1 chart fit was trained on", () => {
    for (const pos of ["QB", "RB", "WR", "TE"] as const) for (let i = 0; i < 8; i++) expect(tierAt(pos, i)).toBe(placeAt(pos, i));
    expect([0, 1, 2].map((i) => tierAt("QB", i))).toEqual([1, 2, 3]);
    expect([2, 3, 4, 5].map((i) => tierAt("WR", i))).toEqual([1, 2, 2, 3]);
  });
});

describe("week1Truth", () => {
  it("reads week 1 only, in Sleeper ids, with the newest snapshot's day", () => {
    expect(truth.day).toBe("2027-09-09");
    expect(truth.rooms.get(NYJ)?.get("QB")?.get("sa")).toBe(1);
    expect(truth.rooms.get(NYJ)?.get("QB")?.get("sc")).toBe(3);
    expect(truth.teamOf.get("smover")).toBe(KC);
    expect(truth.teamOf.has("sx")).toBe(false);
  });
});

describe("chartPhase", () => {
  it("splits the year at February 1 and the draft's start", () => {
    expect(chartPhase("2026-12-13", 2027)).toBe("season");
    expect(chartPhase("2027-01-31", 2027)).toBe("season");
    expect(chartPhase("2027-02-01", 2027)).toBe("spring");
    expect(chartPhase("2027-04-22", 2027)).toBe("spring"); // round 1 starts 8 pm ET Apr 22 = Apr 23 00:00 UTC
    expect(chartPhase("2027-04-23", 2027)).toBe("summer");
    expect(lastDayPerPhase(["2026-12-13", "2027-01-20", "2027-03-01", "2027-02-02", "2027-06-01"], 2027))
      .toEqual({ season: "2027-01-20", spring: "2027-03-01", summer: "2027-06-01" });
  });
});

describe("gradeChart", () => {
  it("grades places in rooms he ordered: a draft add takes a place, a player he sends away and the season's rookies aren't graded", () => {
    let doc = setRoom(emptyChart(), NYJ, "QB", ["sb", "draft:1:x", "sa", "sgone", "srook"]);
    doc = setMove(doc, "sgone", { from: NYJ, to: DAL });
    doc = setRoom(doc, NYJ, "RB", ["sr1", "sr2", "snobody"]);
    const g = gradeChart(doc, "2027-01-10", outcome());
    expect(g.phase).toBe("season");
    expect(g.leadDays).toBe(242);
    const byId = new Map(g.places!.map((c) => [c.id, c]));
    expect(byId.get("sb")).toMatchObject({ mine: 1, real: 2, label: "QB1" }); // wrong
    expect(byId.get("sa")).toMatchObject({ mine: 3, real: 1, label: "QB3" }); // the draft add is QB2
    expect(byId.has("sgone")).toBe(false);
    expect(byId.has("srook")).toBe(false);
    expect(byId.get("snobody")).toMatchObject({ real: null, realTeam: null });
    const rec = phaseRecord(g);
    expect(rec.places!.QB).toEqual({ n: 2, right: 0 });
    expect(rec.places!.RB).toEqual({ n: 2, right: 2 }); // the unlisted player isn't counted
    expect(rec.starters!.QB).toEqual({ n: 1, right: 0 });
    expect(rec.starters!.RB).toEqual({ n: 1, right: 1 });
  });

  it("grades no places before Week 1 is in", () => {
    const g = gradeChart(setRoom(emptyChart(), NYJ, "QB", ["sa"]), "2027-03-01", outcome({ week1: null }));
    expect(g.places).toBeNull();
    expect(phaseRecord(g).places).toBeNull();
  });

  it("grades draft adds on a chart saved before the draft: exact round, a round off, not taken; round 1-2 picks he didn't have", () => {
    const picks: GradePick[] = [
      { teamId: NYJ, pos: "QB", round: 1, overall: 5, name: "Q One" },
      { teamId: NYJ, pos: "RB", round: 3, overall: 70, name: "R Three" },
      { teamId: NYJ, pos: "WR", round: 2, overall: 40, name: "W Two" },
      { teamId: KC, pos: "WR", round: 1, overall: 30, name: "Not His Room" },
    ];
    let doc = setRoom(emptyChart(), NYJ, "QB", ["sa", "draft:1:x"]);
    doc = setRoom(doc, NYJ, "RB", ["draft:2:y", "draft:4:z"]);
    doc = setRoom(doc, NYJ, "WR", ["sw"]);
    const g = gradeChart(doc, "2027-03-01", outcome({ week1: null, picks }));
    expect(g.drafts!.map((d) => [d.pos, d.round, d.result])).toEqual([["QB", 1, "hit"], ["RB", 2, "near"], ["RB", 4, "miss"]]);
    expect(g.surprises!.map((s) => s.name)).toEqual(["W Two"]); // KC's WR room isn't one he ordered
    expect(phaseRecord(g).drafts).toEqual({ atPick: 0, hit: 1, near: 1, miss: 1, surprises: 1, notSkill: { n: 0, right: 0 } });
    // Saved after the draft started: his adds aren't a forecast any more.
    expect(gradeChart(doc, "2027-04-25", outcome({ week1: null, picks })).drafts).toBeNull();
  });

  it("an exact round wins a pick before an adjacent one takes it", () => {
    const picks: GradePick[] = [{ teamId: NYJ, pos: "RB", round: 2, overall: 50, name: "R" }];
    const doc = setRoom(emptyChart(), NYJ, "RB", ["draft:1:a", "draft:2:b"]);
    const g = gradeChart(doc, "2027-03-01", outcome({ week1: null, picks }));
    expect(g.drafts!.map((d) => [d.round, d.result])).toEqual([[1, "miss"], [2, "hit"]]);
  });

  it("D8d: a tied add is graded on its very pick first, then by its round", () => {
    // NYJ took RBs at 10 (its own round 1 pick) and 20 (KC's round 1 pick, traded to NYJ).
    const picks: GradePick[] = [
      { teamId: NYJ, pos: "RB", round: 1, overall: 10, name: "Own", original: NYJ },
      { teamId: NYJ, pos: "RB", round: 1, overall: 20, name: "From KC", original: KC },
    ];
    const atKc = tiedEntry({ round: 1, original: KC }), atDal = tiedEntry({ round: 1, original: DAL });
    const doc = setRoom(emptyChart(), NYJ, "RB", [atDal, atKc]);
    const g = gradeChart(doc, "2027-03-01", outcome({ week1: null, picks }));
    // The KC-tied add takes the pick at 20 (at the pick); the DAL-tied one (a pick NYJ didn't use on an RB) the round.
    expect(g.drafts!.map((d) => [d.pick?.original, d.result, d.took?.overall])).toEqual([[DAL, "hit", 10], [KC, "pick", 20]]);
    expect(phaseRecord(g).drafts).toMatchObject({ atPick: 1, hit: 1 });
  });

  it("D8d: a 'not a skill player' pick is right when it went on anyone else; unknown picks aren't graded", () => {
    const use = (pos: "WR" | null) => ({ teamId: DAL, round: 1, overall: 7, name: "N", pos, position: pos ? "Wide Receiver" : "Offensive Tackle" });
    const doc = { ...emptyChart(), notSkill: ["p1t6", "p2t6"] };
    const right = gradeChart(doc, "2027-03-01", outcome({ week1: null, picks: [], pickUse: new Map([["p1t6", use(null)]]) }));
    expect(right.notSkill!.map((c) => [c.pick, c.right])).toEqual([[{ round: 1, original: DAL }, true]]);
    expect(phaseRecord(right).drafts!.notSkill).toEqual({ n: 1, right: 1 });
    const wrong = gradeChart(doc, "2027-03-01", outcome({ week1: null, picks: [], pickUse: new Map([["p1t6", use("WR")]]) }));
    expect(phaseRecord(wrong).drafts!.notSkill).toEqual({ n: 1, right: 0 });
  });

  it("grades moves at Week 1, or so far on Sleeper's teams before it", () => {
    let doc = emptyChart();
    doc = setMove(doc, "smover", { from: NYJ, to: KC }); // KC at Week 1: as said
    doc = setMove(doc, "sa", { from: NYJ, to: null }); // still NYJ: stayed
    doc = setMove(doc, "sk", { from: DAL, to: NYJ }); // KC: elsewhere
    doc = setMove(doc, "sfa", { from: null, to: KC }); // not on a chart, free agent on Sleeper: not signed
    doc = setMove(doc, "slost", { from: DAL, to: null }); // nowhere known
    const teamNow = (id: string) => (id === "sfa" ? null : undefined);
    const g = gradeChart(doc, "2027-03-01", outcome({ teamNow }));
    expect(Object.fromEntries(g.moves.map((m) => [m.id, m.result]))).toEqual({
      smover: "as said", sa: "stayed", sk: "elsewhere", sfa: "not signed", slost: "unknown",
    });
    expect(g.movesFinal).toBe(true);
    expect(phaseRecord(g).moves).toEqual({ n: 4, right: 1 });
    const early = gradeChart(setMove(emptyChart(), "smover", { from: NYJ, to: null }), "2027-03-01", outcome({ week1: null, teamNow: () => DAL }));
    expect(early.moves[0].result).toBe("left");
    expect(early.movesFinal).toBe(false);
  });
});

describe("the weight his record earns", () => {
  const prior = (pos: "QB" | "RB") => CHART_TRUST_TABLE.pos[pos]!.rows.find((r) => r.noise === CHART_TRUST_TABLE.prior)!.wrong;

  it("at the rate D3's weights stand on, gives the model file's weights", () => {
    const file = (nextSeasonJson as { chart: { trust: Record<string, number> } }).chart.trust;
    expect(trustAtRate(CHART_TRUST_TABLE, "QB", prior("QB"))).toBe(file.QB);
    expect(trustAtRate(CHART_TRUST_TABLE, "RB", prior("RB"))).toBe(file.RB);
    expect(chartTrustFrom(CHART_TRUST_TABLE, "QB", null)).toMatchObject({ trust: file.QB, n: 0, own: null });
  });

  it("moves up for a chart that is right, down to nothing for one wrong as often as a random half", () => {
    expect(trustAtRate(CHART_TRUST_TABLE, "QB", 0)).toBeGreaterThan(0.5);
    expect(trustAtRate(CHART_TRUST_TABLE, "QB", 0.3)).toBe(0);
    expect(trustAtRate(CHART_TRUST_TABLE, "WR", 0)).toBe(0); // no chart fit at WR
  });

  it("shrinks a small record toward the start's rate", () => {
    const few = chartTrustFrom(CHART_TRUST_TABLE, "QB", { n: 4, right: 4 });
    expect(few.rate).toBeCloseTo((prior("QB") * PRIOR_PLACES) / (PRIOR_PLACES + 4), 6);
    const many = chartTrustFrom(CHART_TRUST_TABLE, "QB", { n: 200, right: 196 });
    expect(many.own).toBeCloseTo(0.02, 6);
    expect(many.trust).toBeGreaterThan(0.5);
    const poor = chartTrustFrom(CHART_TRUST_TABLE, "QB", { n: 200, right: 140 });
    expect(poor.trust).toBe(0);
  });

  it("reads nothing until a season is graded at Week 1; then the same part of the year's record", () => {
    const doc = setRoom(emptyChart(), NYJ, "QB", ["sb", "sa"]); // both wrong
    const pre = phaseRecord(gradeChart(doc, "2027-03-01", outcome({ week1: null })));
    expect(trustForNow([{ season: 2027, phases: [pre] }], "spring")).toBeNull();
    const graded = phaseRecord(gradeChart(doc, "2027-03-01", outcome()));
    const t = trustForNow([{ season: 2027, phases: [graded] }], "spring")!;
    expect(t.find((x) => x.pos === "QB")).toMatchObject({ n: 2, own: 1 });
    // In another part of the year there is no record: the start's rate.
    expect(trustForNow([{ season: 2027, phases: [graded] }], "summer")!.find((x) => x.pos === "QB")).toMatchObject({ n: 0 });
  });
});
