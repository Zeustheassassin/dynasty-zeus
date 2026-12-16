// Love of the Game counts toward the route count only (the user, 2026-12-16): "the same as if i marked No Route Run
// for everything except the Route Count". lib/scouting/routeVariants.ts COUNT_ONLY_SUB_ROUTES in the app, migration 144
// in the views.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ProspectWithStats, RBPlay, ScoutingGame, TEPlay } from "../../../lib/types";
import { COUNT_ONLY_SUB_ROUTES, countOnlyRoutesOf, isCountOnlyRoute } from "../../../lib/scouting/routeVariants";
import { countOnlyTERoutes, isRatedTERoute, isTESampleRoute } from "../../../lib/scouting/aboveExpected";
import { samplePlaysOf } from "../../../lib/scouting/chartNext";
import { isTERoute } from "../../../lib/scouting/chartedCounts";
import { rbOverview, teOverview, wrOverview } from "../../../lib/scouting/overviewStats";
import { teRoutesBySpot } from "../../../lib/scouting/alignmentMix";

const stat = (page: ReturnType<typeof teOverview>, key: string) =>
  [...page.main, ...page.columns].flatMap((s) => s.stats).find((s) => s.key === key);

describe("count-only sub-routes", () => {
  it("are Love of the Game only, read off the route's sub-route", () => {
    expect([...COUNT_ONLY_SUB_ROUTES]).toEqual(["love_of_the_game"]);
    expect(isCountOnlyRoute({ route_variant: "love_of_the_game" })).toBe(true);
    expect(isCountOnlyRoute({ route_variant: "nine" })).toBe(false);
    expect(isCountOnlyRoute({ route_variant: null })).toBe(false);
    expect(isCountOnlyRoute({})).toBe(false);
  });

  it("count as a TE route but are never a rated (graded) one", () => {
    const lotg = { play_type: "route_run", route_type: "nine", route_variant: "love_of_the_game", was_open: false } as TEPlay;
    const seam = { ...lotg, route_variant: "seam" } as TEPlay;
    expect(isTERoute(lotg)).toBe(true);
    expect(isRatedTERoute(lotg)).toBe(false);
    expect(isRatedTERoute(seam)).toBe(true);
    // Routes by spot (the opponent-coverage mix) leave it out, as the WR cells do.
    expect(teRoutesBySpot([{ ...lotg, game_id: "g", positioning: "slot" }, { ...seam, game_id: "g", positioning: "slot" }]).get("g")).toMatchObject({ slot: 1 });
  });

  it("stay on his sample count (the user, 2026-12-16: not \"a full sample to a almost full sample\")", () => {
    const lotg = { play_type: "route_run", route_type: "nine", route_variant: "love_of_the_game", was_open: false } as TEPlay;
    expect(isTESampleRoute(lotg)).toBe(true);
    expect(isTESampleRoute({ ...lotg, play_type: "run_block" } as TEPlay)).toBe(false);
    const games = [
      { id: "g1", prospect_id: "t", count_in_sample: true },
      { id: "g2", prospect_id: "t", count_in_sample: false },
    ] as ScoutingGame[];
    const plays = [
      { ...lotg, game_id: "g1" }, { ...lotg, game_id: "g1" }, { ...lotg, route_variant: "seam", game_id: "g1" },
      { ...lotg, game_id: "g2" }, // a set-aside game: not in his sample
    ] as TEPlay[];
    expect(countOnlyTERoutes(games, plays)).toEqual(new Map([["t", 2]]));
    // A WR's: routes less graded routes; 0 before migration 144's graded_routes.
    expect(countOnlyRoutesOf({ total_routes: 164, graded_routes: 154 })).toBe(10);
    expect(countOnlyRoutesOf({ total_routes: 164 })).toBe(0);
    expect(countOnlyRoutesOf({})).toBe(0);
    // Chart Next's WR count: the SAE sample plus them.
    const wr = { position: "WR", total_routes: 164, graded_routes: 154, sae_sample: { n: 154 } } as unknown as ProspectWithStats;
    expect(samplePlaysOf(wr, new Map())).toBe(164);
  });

  it("add to the TE overview's route count and to none of its rates", () => {
    const route = (coverage: TEPlay["coverage"], was_open: boolean, route_variant: string | null = null) =>
      ({ play_type: "route_run", route_type: "nine", coverage, was_open, route_variant, positioning: "slot" }) as TEPlay;
    const plays = [route("man", true), route("zone", true), route("zone", false), route("man", false, "love_of_the_game"), route("zone", false, "love_of_the_game")];
    const page = teOverview(plays, {}, null, 1);
    expect(page.meta).toContain("5 routes");
    expect(stat(page, "te_man")).toMatchObject({ detail: "1 / 1" });
    expect(stat(page, "te_zone")).toMatchObject({ detail: "1 / 2" });
  });

  it("add to nothing in the RB overview's receiving rates", () => {
    const route = (was_open: boolean, route_variant: string | null = null) => ({ run_type: "route", was_open, targeted: false, route_variant }) as RBPlay;
    const page = rbOverview([route(true), route(false), route(false, "love_of_the_game")], {}, null, 1);
    expect(stat(page, "rb_open")).toMatchObject({ detail: "1 / 2 routes" });
  });

  it("leave the WR overview's routes-targeted rate on his graded routes (migration 144's graded_routes)", () => {
    const cvg = (count: number, open: number) => ({ count, open, pct: (100 * open) / count, catches: 0 });
    const p = {
      id: "w", name: "w", position: "WR", total_games: 4, total_snaps: 150, total_routes: 120, graded_routes: 100,
      targets: 25, catches: 20, drops: 1, contested: 0, contested_catches: 0, has_charted_open_data: true,
      coverage_stats: { man: cvg(40, 20), press: cvg(10, 5), zone: cvg(50, 30), double: cvg(5, 2) }, lined_up: null,
    } as unknown as ProspectWithStats;
    const page = wrOverview(p, {}, null, 4);
    expect(stat(page, "tprr")).toMatchObject({ value: 25 });
    expect(page.meta).toContain("120 routes");
    // Before 144 there's no graded_routes: every route, as before.
    expect(stat(wrOverview({ ...p, graded_routes: undefined }, {}, null, 4), "tprr")!.value).toBeCloseTo(100 * 25 / 120, 5);
  });
});

describe("migration 144", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/144_love_of_the_game_count_only.sql"), "utf8");
  const body = sql.split("\n").filter((l) => !l.trimStart().startsWith("--"));
  const LOTG = "route_variant IS DISTINCT FROM 'love_of_the_game'::text";
  // The route count: kept on every route run.
  const isCount = (l: string) => /AS (routes|total_routes|total_yards),?$/.test(l.trim());

  it("redefines the nine route views in place (no DROP), each security_invoker", () => {
    const views = body.filter((l) => l.startsWith("CREATE OR REPLACE VIEW")).map((l) => l.replace("CREATE OR REPLACE VIEW public.", ""));
    expect(views.sort()).toEqual([
      "league_route_baselines", "prospect_game_route_cells", "prospect_game_route_counts", "prospect_game_route_stats",
      "prospect_game_route_tag_cells", "prospect_route_cells", "prospect_route_stats", "prospect_sample_counts", "prospect_te_stats",
    ]);
    expect(body.filter((l) => l === "WITH (security_invoker = on) AS")).toHaveLength(9);
    expect(body.join("\n")).not.toMatch(/\b(DROP|DELETE|TRUNCATE)\b/);
  });

  it("leaves Love of the Game out of every WR route read but the route count", () => {
    const reads = body.filter((l) => /no_route_run = false|NOT rp\.no_route_run/.test(l));
    expect(reads.length).toBeGreaterThan(20);
    for (const l of reads) {
      if (isCount(l)) expect(l, l).not.toContain(LOTG);
      else expect(l, l).toContain(LOTG);
    }
    expect(reads.filter(isCount).map((l) => l.trim().split(" AS ")[1])).toEqual(["total_routes,", "total_yards,", "routes,", "routes,"]);
  });

  it("leaves it out of the TE coverage stats and rated routes, not the TE route count", () => {
    const reads = body.filter((l) => l.includes("play_type = 'route_run'::text"));
    for (const l of reads) {
      if (isCount(l)) expect(l, l).not.toContain(LOTG);
      else expect(l, l).toContain(LOTG);
    }
    expect(reads.filter(isCount)).toHaveLength(1);
  });

  it("divides open and target rate by graded routes, the new column on the end", () => {
    expect(sql).toContain("round(100.0 * pa.open_routes::numeric / pa.graded_routes::numeric, 1)");
    expect(sql).toContain("round(100.0 * sa.targets::numeric / pa.graded_routes::numeric, 1)");
    expect(sql).toContain("    COALESCE(pa.graded_routes, 0) AS graded_routes\n   FROM summary_agg sa");
  });
});

describe("migration 145", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/145_te_sample_counts_love_of_the_game.sql"), "utf8");
  const body = sql.split("\n").filter((l) => !l.trimStart().startsWith("--"));

  it("puts Love of the Game back on the TE sample count, in place (no DROP)", () => {
    expect(body.filter((l) => l.startsWith("CREATE OR REPLACE VIEW"))).toEqual(["CREATE OR REPLACE VIEW public.prospect_sample_counts"]);
    expect(body).toContain("WITH (security_invoker = on) AS");
    expect(body.join("\n")).not.toMatch(/\b(DROP|DELETE|TRUNCATE)\b/);
    expect(body.filter((l) => l.includes("tp.")).join("\n")).not.toContain("love_of_the_game");
    expect(sql).toContain("WHERE tp.play_type = 'route_run'::text AND tp.was_open IS NOT NULL AND sg.count_in_sample");
    expect(sql).toContain("    COALESCE(te.n, 0) AS te_rated_routes\n   FROM prospects p");
  });
});
