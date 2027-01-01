import { describe, it, expect } from "vitest";
import {
  calendarItems,
  chanceP,
  consensusMilestones,
  dataItems,
  generationalByClass,
  markKey,
  nflDraftDay,
  sleeperLinkItems,
  slowTapeOpen,
  sortDue,
  type DueDataInputs,
  type DueItem,
  type DueMark,
} from "../../../lib/scouting/dueNow";
import type { GradingReport, ModelCheck } from "../../../lib/scouting/gradingChecks";

// Stage 2 of the 2026-11-26 scouting plan: Analysis → Grading checks → Due
// now, the plan's dated checkpoints and HANDOFF §23's re-checks in one list.

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12);
const marks = (entries: [string, string, DueMark][] = []) =>
  new Map(entries.map(([k, c, m]) => [markKey(k, c), m]));
const find = (items: DueItem[], key: string, cycle?: string) =>
  items.find((i) => i.key === key && (cycle == null || i.cycle === cycle));

describe("dates", () => {
  it("the draft is the fourth Thursday of April", () => {
    expect(nflDraftDay(2026)).toEqual(new Date(2026, 3, 23));
    expect(nflDraftDay(2027)).toEqual(new Date(2027, 3, 22));
    expect(nflDraftDay(2028)).toEqual(new Date(2028, 3, 27));
  });

  it("consensus milestones: declarations, Senior Bowl, combine, the week before the draft", () => {
    expect(consensusMilestones(2027).map((m) => m.at)).toEqual([
      new Date(2027, 0, 16), new Date(2027, 1, 2), new Date(2027, 2, 4), new Date(2027, 3, 15),
    ]);
  });
});

describe("calendarItems", () => {
  const none = marks();

  it("on 2026-11-27: the 2027 class's checks, the consensus upload coming up, the rest later", () => {
    const items = calendarItems(day(2026, 11, 27), none, null, []);
    const consensus = find(items, "consensus_upload")!;
    // Nov 5 + 30 days, before any milestone.
    expect([consensus.state, consensus.when]).toEqual(["soon", "Dec 5, 2026, 30 days after the last one"]);
    expect(find(items, "catapult", "2027")!.state).toBe("later");
    expect(find(items, "class_check", "2026")!.when).toBe("Jan 5, 2027");
    expect(find(items, "review_2", "2027")!.when).toBe("Apr 1–15, 2027");
    expect(find(items, "draft_week", "2027")!.when).toBe("Apr 22–24, 2027");
    // Draft Saturday, the night before rookie drafts start.
    expect(find(items, "draft_realign", "2027")!.when).toBe("Apr 24, 2027");
    expect(find(items, "draft_realign", "2027")!.detail).toMatch(/Realign ranks → By Dynasty\+/);
    expect(find(items, "league_renewal")).toBeTruthy();
    // Nothing from before the list started shows as overdue.
    expect(items.filter((i) => i.state === "due")).toEqual([]);
  });

  it("a dated check is due from its date until marked, then done", () => {
    const jan2 = day(2027, 1, 2);
    expect(find(calendarItems(jan2, none, null, []), "catapult")!.state).toBe("due");
    const marked = marks([["catapult", "2027", { doneAt: "2027-01-02T15:00:00Z", value: "no_access" }]]);
    const c = find(calendarItems(jan2, marked, null, []), "catapult")!;
    expect([c.state, c.done?.value, c.mark, c.choices?.length]).toEqual(["done", "no_access", "choice", 2]);
  });

  it("the consensus upload: 30 days after the last, or sooner at a milestone", () => {
    const dec10 = marks([["consensus_upload", "", { doneAt: new Date(2026, 11, 10, 12).toISOString(), value: null }]]);
    expect(find(calendarItems(day(2026, 12, 20), dec10, null, []), "consensus_upload")!.when).toBe("Jan 9, 2027, 30 days after the last one");
    const jan10 = marks([["consensus_upload", "", { doneAt: new Date(2027, 0, 10, 12).toISOString(), value: null }]]);
    const c = find(calendarItems(day(2027, 1, 17), jan10, null, []), "consensus_upload")!;
    expect([c.state, c.when]).toEqual(["due", "Jan 16, 2027, after early-entry declarations (mid-January)"]);
  });

  it("a consensus save on the Big Board counts as the upload (the newest of it, a mark and Nov 5)", () => {
    const saved = [{ name: "A", draft_class_year: 2027, pre_draft_grade: null, consensus_at: new Date(2026, 11, 10, 12).toISOString() }];
    const c = find(calendarItems(day(2026, 12, 20), none, null, saved), "consensus_upload")!;
    expect([c.state, c.when]).toEqual(["soon", "Jan 9, 2027, 30 days after the last one"]);
    expect(c.note).toMatch(/^Last upload Dec 10, 2026 \(10 days ago\)/);
    // A later mark wins over an older save.
    const jan5 = marks([["consensus_upload", "", { doneAt: new Date(2027, 0, 5, 12).toISOString(), value: null }]]);
    expect(find(calendarItems(day(2027, 1, 6), jan5, null, saved), "consensus_upload")!.note).toMatch(/^Last upload Jan 5, 2027/);
    // Before any save, Nov 5's CSV.
    expect(find(calendarItems(day(2026, 11, 27), none, null, []), "consensus_upload")!.note).toMatch(/^Last upload Nov 5, 2026/);
  });

  it("the class flips in May; last class's open checks carry over until marked", () => {
    const may10 = day(2027, 5, 10);
    const items = calendarItems(may10, none, null, []);
    expect(find(items, "catapult", "2028")!.state).toBe("later");
    expect(find(items, "draft_week", "2027")!.state).toBe("due");
    expect(find(items, "draft_realign", "2027")!.state).toBe("due");
    expect(find(items, "birthdays", "2027-draft")!.state).toBe("due");
    expect(find(items, "post_curve", "2027")!.state).toBe("due");
    const marked = marks([["draft_week", "2027", { doneAt: "2027-04-26T12:00:00Z", value: null }]]);
    expect(find(calendarItems(may10, marked, null, []), "draft_week", "2027")).toBeUndefined();
  });

  it("the top-60 goal reads Chart Next's progress and clears itself when met", () => {
    const g = find(calendarItems(day(2027, 2, 20), none, { done: 41, slots: 60, ranked: 60 }, []), "top60_goal")!;
    expect([g.state, g.progress, g.mark]).toEqual(["due", { have: 41, need: 60, unit: "done" }, null]);
    expect(find(calendarItems(day(2027, 2, 20), none, { done: 60, slots: 60, ranked: 60 }, []), "top60_goal")!.state).toBe("done");
    // Two of the top 60 marked Not Charting (2027-01-01): the goal asks for the other 58.
    const skipped = find(calendarItems(day(2027, 2, 20), none, { done: 58, slots: 60, ranked: 58, skipped: 2 }, []), "top60_goal")!;
    expect(skipped.state).toBe("done");
    expect(skipped.progress).toMatchObject({ have: 58, need: 58 });
  });
});

describe("Generational count", () => {
  const p = (name: string, year: number, grade: number | null) => ({ name, draft_class_year: year, pre_draft_grade: grade });

  it("lists who's at Pre 95+ per class, best first", () => {
    expect(generationalByClass([p("Smith", 2027, 96), p("Two", 2027, 95.2), p("Below", 2027, 94.9), p("Next", 2028, 97)])).toEqual([
      { year: 2027, names: ["Smith 96.0", "Two 95.2"] }, { year: 2028, names: ["Next 97.0"] },
    ]);
  });

  it("is a watch item until a class has more than two, then due until marked for that count", () => {
    const one = find(calendarItems(day(2026, 11, 27), marks(), null, [p("Smith", 2027, 96)]), "generational")!;
    expect([one.state, one.note]).toEqual(["watch", "2027: Smith 96.0"]);
    const three = [p("A", 2027, 96), p("B", 2027, 95.5), p("C", 2027, 95)];
    const due = find(calendarItems(day(2026, 11, 27), marks(), null, three), "generational")!;
    expect([due.state, due.cycle]).toEqual(["due", "2027:3"]);
    const seen = marks([["generational", "2027:3", { doneAt: "2026-11-27T12:00:00Z", value: null }]]);
    expect(find(calendarItems(day(2026, 11, 27), seen, null, three), "generational")!.state).toBe("done");
    expect(find(calendarItems(day(2026, 11, 27), seen, null, [...three, p("D", 2027, 99)]), "generational")!.state).toBe("due");
  });
});

describe("dataItems", () => {
  const model = (extra: Partial<ModelCheck>): ModelCheck => ({
    key: "wr_sae", label: "WR SAE", readiness: [], tests: [], subRoutes: [], subRouteTests: [],
    eras: {}, drift: { drift: null, se: null, flagged: false, enough: false }, recentered: false,
    ...extra,
  } as ModelCheck);
  const sub = (id: `${string}:${string}`, reps: number, enabled = false) =>
    ({ id, label: id, reps, wins: 0, prospects: 20, restReps: 0, restWins: 0, testable: true, short: null, enabled });
  const readiness = (column: string, on: number, enabled = false) =>
    ({ column, label: column, taggedPlays: on, onPlays: { on }, prospects: 10, testable: true, short: null, enabled });
  const test = (column: string, improves: boolean) =>
    ({ column, label: column, baseLoss: 0.6, withLoss: improves ? 0.59 : 0.61, effects: {}, improves, foldsBetter: 4, foldsRun: 5 });

  const report = {
    models: [
      model({
        subRoutes: [sub("out:short", 520), sub("nine:plain", 600, true), sub("dig:intermediate", 310), sub("post:deep", 120)],
        subRouteTests: [test("post:deep", true)],
        readiness: [readiness("red_zone", 200), readiness("double_coverage", 25), readiness("play_action", 300, true)],
        tests: [test("red_zone", true), test("play_action", true)],
      }),
      model({
        key: "te_saer", label: "TE-SAER", readiness: [readiness("double_coverage", 6)],
        drift: { drift: 4, se: 1, flagged: true, enough: true },
      }),
    ],
    components: { QB: [], RB: [], WR: [], TE: [] },
  } as unknown as GradingReport;

  const games = [{ id: "te1", prospect_id: "teA" }, { id: "te2", prospect_id: "teB" }, { id: "qb1", prospect_id: "qbA" }];
  const tePlays = [
    ...Array.from({ length: 70 }, () => ({ game_id: "te1", created_at: "2026-11-01T00:00:00Z", play_type: "route_run", was_open: true })),
    { game_id: "te2", created_at: "2026-10-01T00:00:00Z", play_type: "route_run", was_open: false },
  ] as DueDataInputs["tePlays"];
  const rbPlays = [
    ...Array.from({ length: 300 }, () => ({ created_at: "2026-11-23T00:00:00Z", run_type: "inside_zone", success: true })),
    { created_at: "2026-11-20T00:00:00Z", run_type: "inside_zone", success: true },
  ] as DueDataInputs["rbPlays"];
  const qbPlays = Array.from({ length: 10 }, () => ({ game_id: "qb1", run_success: true })) as DueDataInputs["qbPlays"];
  const routeTagCells = [{ prospect_id: "wrA", game_id: "g", cells: { "curl|press|left|on|0|0|0|0|won|-": [12, 9] } }] as DueDataInputs["routeTagCells"];
  // The chance checks: red zone and Post Deep clear the bar; nothing else has been checked.
  const chanceOf = (passes: boolean) => ({ shuffles: passes ? 200 : 31, atLeast: passes ? 0 : 11, p: passes ? 1 / 201 : 12 / 201, stoppedEarly: !passes, passes });
  const chance = new Map([["tag|wr_sae:red_zone", chanceOf(true)], ["sub_route|wr_sae:post:deep", chanceOf(true)]]);
  const inputs: DueDataInputs = { report, games, qbPlays, rbPlays, tePlays, routeTagCells, chance };
  const items = dataItems(inputs, marks());

  it("a sub-route at 500 routes and not on is due; one already on isn't listed", () => {
    expect(find(items, "sub_route_500", "wr_sae:out:short")!.state).toBe("due");
    expect(find(items, "sub_route_500", "wr_sae:nine:plain")).toBeUndefined();
  });

  it("shows the closest pooled sub-route's progress toward 500", () => {
    expect(find(items, "sub_route_next")!.progress).toEqual({ have: 310, need: 500, unit: "routes" });
  });

  it("a tag or sub-route that's off and clears the full bar is due; one that's on isn't", () => {
    const rz = find(items, "tag_bar", "wr_sae:red_zone")!;
    expect(rz.state).toBe("due");
    expect(rz.title).toBe("WR SAE: the red_zone tag clears the bar");
    expect(rz.detail).toContain("better in 4 of 5 folds, and 0 of 200 shuffles did as well (p .005)");
    expect(find(items, "tag_bar", "wr_sae:play_action")).toBeUndefined();
    expect(find(items, "sub_route_bar", "wr_sae:post:deep")!.state).toBe("due");
  });

  it("a held-out gain alone lists nothing: not before the chance check has run, not when it's within chance, not in too few folds", () => {
    const keys = (over: Partial<DueDataInputs>) => dataItems({ ...inputs, ...over }, marks()).map((i) => i.key);
    expect(keys({ chance: undefined })).not.toContain("tag_bar");
    expect(keys({ chance: new Map() })).not.toContain("sub_route_bar");
    const within = keys({ chance: new Map([["tag|wr_sae:red_zone", chanceOf(false)], ["sub_route|wr_sae:post:deep", chanceOf(false)]]) });
    expect(within).not.toContain("tag_bar");
    expect(within).not.toContain("sub_route_bar");
    // Better overall but in 2 of 5 folds: the chance result is never read.
    const fewFolds = { ...report, models: [{ ...report.models[0], tests: [{ ...test("red_zone", true), foldsBetter: 2 }] }, report.models[1]] } as GradingReport;
    expect(keys({ report: fewFolds })).not.toContain("tag_bar");
  });

  it("a mark on the old held-out-gain row doesn't hide one that now clears the bar; a mark on the new row keeps it off", () => {
    const m = (key: string) => marks([[key, "wr_sae:red_zone", { doneAt: "2026-12-03T12:00:00Z", value: null }]]);
    expect(find(dataItems(inputs, m("tag_test")), "tag_bar", "wr_sae:red_zone")!.state).toBe("due");
    expect(find(dataItems(inputs, m("tag_bar")), "tag_bar", "wr_sae:red_zone")!.state).toBe("done");
  });

  it("shows a chance check's p: exact when every shuffle ran, past the line when it stopped early", () => {
    expect(chanceP(chanceOf(true))).toBe(".005");
    expect(chanceP(chanceOf(false))).toBe("> .05");
  });

  it("era drift (garbage time is no longer charted or tested, 2026-12-16)", () => {
    expect(find(items, "garbage_weight", "wr_sae")).toBeUndefined();
    expect(find(items, "era_drift", "te_saer")!.state).toBe("due");
    expect(find(items, "era_drift", "wr_sae")).toBeUndefined();
  });

  it("thresholds read off the plays: due once met, waiting with progress before", () => {
    const state = (key: string) => { const i = find(items, key)!; return [i.state, i.progress?.have]; };
    expect(state("double_coverage")).toEqual(["due", 31]);
    expect(state("te_field_time")).toEqual(["waiting", 1]);
    expect(state("te_spread")).toEqual(["waiting", 1]);
    expect(state("rb_level")).toEqual(["due", 300]);
    expect(state("qb_run_scale")).toEqual(["waiting", 1]);
    expect(state("wr_release_scale")).toEqual(["waiting", 1]);
  });

  it("a mark makes a data check done", () => {
    const marked = dataItems(inputs, marks([["rb_level", "2026-11-22", { doneAt: "2026-11-27T12:00:00Z", value: null }]]));
    expect(find(marked, "rb_level")!.state).toBe("done");
  });
});

describe("sortDue and slowTapeOpen", () => {
  it("due by date, then coming up, waiting (closest first), later, watch, done", () => {
    const item = (key: string, state: DueItem["state"], at: number | null, progress?: [number, number]): DueItem =>
      ({ key, cycle: "", title: key, detail: "", when: "", state, at, mark: null, progress: progress ? { have: progress[0], need: progress[1], unit: "" } : null });
    const sorted = sortDue([
      item("watch", "watch", null), item("later", "later", 5), item("w-far", "waiting", null, [1, 10]),
      item("due2", "due", 2), item("w-near", "waiting", null, [9, 10]), item("soon", "soon", 3), item("due1", "due", 1),
    ]);
    expect(sorted.map((i) => i.key)).toEqual(["due1", "due2", "soon", "w-near", "w-far", "later", "watch"]);
  });

  it("Chart Next shows slow tape once that class's Catapult call is marked", () => {
    const m = marks([["catapult", "2027", { doneAt: "2027-01-03T12:00:00Z", value: "access" }]]);
    expect([slowTapeOpen(m, 2027), slowTapeOpen(m, 2028), slowTapeOpen(null, 2027)]).toEqual([true, false, false]);
  });
});

describe("sleeperLinkItems (the Sleeper link, migration 110)", () => {
  const sum = (classYear: number, over: Partial<{ total: number; linked: number; toPick: number; broken: number; listed: number }> = {}) =>
    ({ classYear, total: 430, linked: 0, toPick: 0, broken: 0, listed: 0, ...over });
  const READ = "2027-04-26T15:00:00Z";

  it("nothing before the plan has read Sleeper", () => {
    expect(sleeperLinkItems(day(2027, 4, 26), null)).toEqual([]);
  });

  it("comes due per class with something to pick or a moved link, and clears itself", () => {
    const items = sleeperLinkItems(day(2027, 4, 26), { summaries: [sum(2026, { total: 62, linked: 59 }), sum(2027, { linked: 180, toPick: 3, broken: 1, listed: 240 })], readAt: READ, missing: false });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      key: "sleeper_link", cycle: "2027", state: "due", mark: null,
      title: "Sleeper link: 3 to pick, 1 whose link moved (2027)",
      progress: { have: 180, need: 430, unit: "linked" },
    });
    expect(items[0].detail).toContain("Scouting → Sleeper Links");
    expect(items[0].note).toContain("Sleeper lists 240 of the 2027 class.");
  });

  it("the class being scouted shows how far its link has got while nothing is to pick", () => {
    const items = sleeperLinkItems(day(2026, 11, 28), { summaries: [sum(2026, { total: 62, linked: 59, listed: 233 }), sum(2027)], readAt: READ, missing: false });
    expect(items).toEqual([expect.objectContaining({ cycle: "2027", state: "waiting", title: "Sleeper link (2027)", progress: { have: 0, need: 430, unit: "linked" } })]);
    expect(items[0].note).toContain("Sleeper lists none of the 2027 class yet.");
    // From May the class being scouted is the next one; a settled class shows nothing.
    expect(sleeperLinkItems(day(2027, 5, 10), { summaries: [sum(2027, { listed: 240, linked: 200 })], readAt: READ, missing: false })).toEqual([]);
  });

  it("asks for migration 110 when the save can't find it", () => {
    const items = sleeperLinkItems(day(2026, 11, 28), { summaries: [], readAt: null, missing: true });
    expect(items).toEqual([expect.objectContaining({ title: "Sleeper link: apply migration 110", state: "due" })]);
  });
});
