import { describe, it, expect } from "vitest";
import type { ProspectWithStats } from "@/lib/types";
import type { ProspectGameRouteCellsRow, ProspectGameRouteTagCellsRow } from "@/lib/scouting/aggregateMerge";
import { percentileRanks, wrOverview } from "@/lib/scouting/overviewStats";
import { buildSharedPlayerReports, routeCountsByProspect } from "@/lib/scouting/sharedPlayerBuild";
import {
  COVERAGE_RANK_MIN, parseSharedPlayerReport, sharedPlayerKey, tierOfPctile, SHARED_ROUTES, type SharedWRReport,
} from "@/lib/scouting/sharedPlayer";

// The shared player page (/player/{token}, migration 135): a WR's route charts and his success rate against each
// coverage, built from the per-game route cells so every row adds up, with the report's own percentiles (the user,
// 2026-12-07: "add in the quantity of routes ... so its more transparent").

type Cells = Record<string, [number, number]>;

/** A WR as the hub holds him, his coverage numbers worked out the way prospect_route_stats gives them. */
function wr(id: string, cells: Cells, extra: Partial<ProspectWithStats> = {}): ProspectWithStats {
  const cov = { man: { count: 0, open: 0, catches: 0 }, zone: { count: 0, open: 0, catches: 0 }, double: { count: 0, open: 0, catches: 0 }, press: { count: 0, open: 0, catches: 0 } };
  let total = 0;
  for (const [key, [n, open]] of Object.entries(cells)) {
    const c = key.split("|")[1] as keyof typeof cov;
    total += n;
    if (cov[c]) { cov[c].count += n; cov[c].open += open; }
  }
  return {
    id, name: `WR ${id}`, position: "WR", school: "State", draft_class_year: 2027, height: "6'1\"", weight: 200, jersey_number: "4",
    has_charted_open_data: true, total_routes: total, total_games: 1, sample_games: 1, targets: 0, catches: 0, drops: 0,
    contested: 0, contested_catches: 0, lined_up: null, coverage_stats: cov, route_stats: {},
    ...extra,
  } as unknown as ProspectWithStats;
}

const game = (prospect_id: string, game_id: string, cells: Cells): ProspectGameRouteCellsRow => ({ prospect_id, game_id, cells });
const key = (route: string, coverage: string) => `${route}|${coverage}|left|on`;

/** `n` WRs, each with one game of the cells `cellsOf(i)` gives. */
function pool(n: number, cellsOf: (i: number) => Cells) {
  const prospects: ProspectWithStats[] = [];
  const gameCells: ProspectGameRouteCellsRow[] = [];
  const games: { id: string; count_in_sample: boolean }[] = [];
  for (let i = 0; i < n; i++) {
    const cells = cellsOf(i);
    prospects.push(wr(`p${i}`, cells));
    gameCells.push(game(`p${i}`, `g${i}`, cells));
    games.push({ id: `g${i}`, count_in_sample: true });
  }
  return { prospects, gameCells, tagCells: [] as ProspectGameRouteTagCellsRow[], games };
}

describe("routeCountsByProspect", () => {
  it("counts press under man too, double with the tagged doubles, and unmarked routes apart", () => {
    const cells: Cells = {
      [key("curl", "man")]: [10, 8],
      [key("curl", "press")]: [4, 3],
      [key("curl", "zone")]: [6, 5],
      [key("nine", "double")]: [2, 1],
      [key("nine", "")]: [3, 2],
      // The same situation on the other side of the field adds in.
      "curl|man|right|off": [1, 0],
    };
    // Tagged routes (064's key: route|coverage|alignment|on_line|rz|34|sy|gt|press|bt|dbl): one curl against man doubled.
    const tagCells: ProspectGameRouteTagCellsRow[] = [
      { prospect_id: "a", game_id: "g1", cells: { "curl|man|left|on|0|0|0|0|-|-|1": [2, 1], "nine|double|left|on|0|0|0|0|-|-|1": [2, 1], "curl|zone|left|on|1|0|0|0|-|-|0": [3, 3] } },
    ];
    const c = routeCountsByProspect({ gameCells: [game("a", "g1", cells)], tagCells, games: [{ id: "g1", count_in_sample: true }] }).get("a")!;
    expect(c.total).toEqual({ n: 26, open: 19 });
    expect(c.games).toBe(1);
    expect(c.unmarked).toBe(3);
    expect(c.cov.man).toEqual({ n: 15, open: 11 });
    expect(c.cov.press).toEqual({ n: 4, open: 3 });
    expect(c.cov.zone).toEqual({ n: 6, open: 5 });
    // 2 charted Double + 2 tagged on a man route; the route charted Double isn't counted twice for its tag.
    expect(c.cov.double).toEqual({ n: 4, open: 2 });
    expect(c.byRoute.get("curl")!.all).toEqual({ n: 21, open: 16 });
    expect(c.byRoute.get("curl")!.cov.double).toEqual({ n: 2, open: 1 });
    expect(c.byRoute.get("nine")!.cov.double).toEqual({ n: 2, open: 1 });
  });

  it("leaves out a game set aside from his sample, and counts only games with a route", () => {
    const rows = [
      game("a", "g1", { [key("dig", "zone")]: [5, 4] }),
      game("a", "g2", { [key("dig", "zone")]: [7, 1] }),
      game("a", "g3", {}),
    ];
    const games = [{ id: "g1", count_in_sample: true }, { id: "g2", count_in_sample: false }, { id: "g3", count_in_sample: true }];
    const c = routeCountsByProspect({ gameCells: rows, tagCells: [], games }).get("a")!;
    expect(c.total).toEqual({ n: 5, open: 4 });
    expect(c.games).toBe(1);
  });

  it("puts a route type the tree doesn't have with Other", () => {
    const c = routeCountsByProspect({ gameCells: [game("a", "g1", { "wheel|man|left|on": [2, 1] })], tagCells: [], games: [] }).get("a")!;
    expect(c.byRoute.get("other")!.all).toEqual({ n: 2, open: 1 });
  });
});

describe("buildSharedPlayerReports", () => {
  it("gives every route of the tree a row, and the rows add up to his routes", () => {
    const data = pool(1, () => ({ [key("curl", "man")]: [10, 8], [key("nine", "zone")]: [6, 2], [key("slant", "")]: [2, 2] }));
    const r = buildSharedPlayerReports(data).get("p0")!;
    expect(r.routeRows.map((x) => x.route)).toEqual([...SHARED_ROUTES]);
    expect(r.routeRows.reduce((t, x) => t + x.n, 0)).toBe(r.routes);
    expect(r).toMatchObject({ name: "WR p0", pos: "WR", school: "State", classYear: 2027, jersey: "4", ht: "6'1\"", wt: 200, games: 1, routes: 18, open: 12, unmarked: 2 });
    expect(r.routeRows.find((x) => x.route === "post")).toMatchObject({ n: 0, open: 0, tier: "none" });
  });

  it("colours a route by thirds against the WRs with 3 routes on it, and leaves a thin one grey", () => {
    // Nine WRs' curls: open 1 of 10 up to 9 of 10. The last WR ran only 2.
    const data = pool(10, (i) => (i < 9 ? { [key("curl", "man")]: [10, i + 1] } : { [key("curl", "man")]: [2, 2] }));
    const reports = buildSharedPlayerReports(data);
    const tier = (id: string) => reports.get(id)!.routeRows.find((x) => x.route === "curl")!.tier;
    expect(tier("p0")).toBe("bot");
    expect(tier("p4")).toBe("mid");
    expect(tier("p8")).toBe("top");
    expect(tier("p9")).toBe("none");
  });

  it("gives no colour when fewer than 5 WRs have enough routes to compare", () => {
    const data = pool(4, (i) => ({ [key("curl", "man")]: [10, i + 1] }));
    expect(buildSharedPlayerReports(data).get("p3")!.routeRows.find((x) => x.route === "curl")!.tier).toBe("none");
  });

  it("colours one route against one coverage only from 5 routes", () => {
    const data = pool(8, (i) => ({ [key("curl", "man")]: [i === 0 ? 4 : 10, i === 0 ? 4 : i], [key("curl", "zone")]: [10, 5] }));
    const reports = buildSharedPlayerReports(data);
    const curl = (id: string) => reports.get(id)!.routeRows.find((x) => x.route === "curl")!;
    expect(curl("p0").cov.man).toEqual({ n: 4, open: 4, tier: "none" });
    expect(curl("p7").cov.man.tier).toBe("top");
    expect(curl("p1").cov.man.tier).toBe("bot");
    // Share of his routes: everyone but p0 runs the same mix.
    expect(curl("p0").shareTier).not.toBe("none");
  });

  it("ranks a coverage with the prospect report's own percentiles, from the same counts", () => {
    // Twelve WRs with 20 man routes each, open 4 to 15; the thirteenth has 14 (under the report's floor of 15).
    const data = pool(13, (i) => (i < 12 ? { [key("curl", "man")]: [20, i + 4], [key("dig", "press")]: [10, 5] } : { [key("curl", "man")]: [14, 14] }));
    const reports = buildSharedPlayerReports(data);
    const ranks = percentileRanks(new Map(data.prospects.map((p) => [p.id, wrOverview(p, {}, null)])));
    for (const p of data.prospects) {
      const page = wrOverview(p, {}, null);
      const cov = reports.get(p.id)!.coverage;
      for (const c of cov) {
        const stat = page.main[0].stats.find((s) => s.key === `cv_${c.key}`)!;
        // The page's counts are the report's.
        expect(c.n).toBe(stat.n);
        expect(c.pctile).toBe(ranks.get(`cv_${c.key}`)?.get(p.id) ?? null);
        // And the floor the page names is the report's.
        expect(COVERAGE_RANK_MIN[c.key]).toBe(stat.minN);
      }
    }
    const man = (id: string) => reports.get(id)!.coverage.find((c) => c.key === "man")!;
    expect(man("p11").pctile).toBe(99);
    expect(man("p0").pctile).toBe(1);
    expect(man("p12")).toMatchObject({ n: 14, open: 14, pctile: null });
    // Man holds the press routes: 20 man + 10 press.
    expect(man("p0").n).toBe(30);
  });

  it("ranks his overall success rate only from 50 routes and a pool of 10", () => {
    const big = pool(11, (i) => ({ [key("curl", "zone")]: [i === 10 ? 49 : 50, 20 + i] }));
    const reports = buildSharedPlayerReports(big);
    expect(reports.get("p9")!.pctile).toBe(99);
    expect(reports.get("p0")!.pctile).toBe(1);
    expect(reports.get("p10")!.pctile).toBeNull();
    const small = pool(9, (i) => ({ [key("curl", "zone")]: [50, 20 + i] }));
    expect(buildSharedPlayerReports(small).get("p8")!.pctile).toBeNull();
  });

  it("has no page for a WR without open data charted, or for another position", () => {
    const data = pool(3, () => ({ [key("curl", "man")]: [10, 5] }));
    data.prospects[1] = { ...data.prospects[1], has_charted_open_data: false };
    data.prospects[2] = { ...data.prospects[2], position: "TE" };
    expect([...buildSharedPlayerReports(data).keys()]).toEqual(["p0"]);
  });
});

describe("the saved report", () => {
  const report = (): SharedWRReport =>
    buildSharedPlayerReports(pool(1, () => ({ [key("curl", "man")]: [10, 8], [key("nine", "press")]: [6, 2] }))).get("p0")!;

  it("comes back from the database as it went in", () => {
    const r = report();
    const back = parseSharedPlayerReport(JSON.parse(JSON.stringify(r)));
    expect(back).toEqual(r);
    expect(sharedPlayerKey(back!)).toBe(sharedPlayerKey(r));
  });

  it("reads differently once a count changes", () => {
    const a = report();
    const b = { ...a, routeRows: a.routeRows.map((x) => (x.route === "curl" ? { ...x, open: x.open - 1 } : x)) };
    expect(sharedPlayerKey(b)).not.toBe(sharedPlayerKey(a));
  });

  it("isn't a page without a name or its rows, and a bad field can't break the page", () => {
    expect(parseSharedPlayerReport(null)).toBeNull();
    expect(parseSharedPlayerReport([])).toBeNull();
    expect(parseSharedPlayerReport({ routeRows: [], coverage: [] })).toBeNull();
    expect(parseSharedPlayerReport({ name: "A" })).toBeNull();
    const r = parseSharedPlayerReport({
      name: "A", routes: 10, open: 99, pctile: 140, games: -2,
      routeRows: [{ route: "curl", n: 5, open: 9, tier: "purple", cov: { man: { n: 3, open: 2, tier: "top" } } }, { route: "moonshot", n: 4 }, "x"],
      coverage: [{ key: "man", n: 3, open: 2, pctile: 0 }, { key: "blitz", n: 1 }],
    }) as SharedWRReport;
    // A page saved before the other positions had one names no position: it is a WR's.
    expect(r).toMatchObject({ routes: 10, open: 10, pctile: 99, games: 0, pos: "WR", school: "", classYear: null });
    expect(r.routeRows).toHaveLength(SHARED_ROUTES.length);
    expect(r.routeRows.find((x) => x.route === "curl")).toMatchObject({ n: 5, open: 5, tier: "none", cov: { man: { n: 3, open: 2, tier: "top" }, zone: { n: 0, open: 0, tier: "none" } } });
    expect(r.coverage.map((c) => c.key)).toEqual(["man", "zone", "press", "double"]);
    expect(r.coverage[0].pctile).toBe(1);
  });

  it("reads a percentile as a third", () => {
    expect([null, 1, 33, 34, 66, 67, 99].map(tierOfPctile)).toEqual(["none", "bot", "bot", "mid", "mid", "top", "top"]);
  });
});
