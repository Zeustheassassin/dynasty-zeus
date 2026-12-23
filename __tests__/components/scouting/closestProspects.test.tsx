// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import { seasonPool, type SeasonPool } from "@/lib/scouting/reportCard";

// The NFL seasons behind a comp (C5) are faked here; the reading of them is the real module.
const nflLoad = vi.hoisted(() => ({ current: { pools: null as Map<number, unknown> | null, loading: false, error: null as string | null }, asked: [] as number[][] }));
vi.mock("@/hooks/useNflSeasonPools", () => ({ useNflSeasonPools: (seasons: number[]) => { nflLoad.asked.push([...seasons]); return nflLoad.current; } }));
vi.mock("@/lib/supabaseclient", () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));

import ClosestProspects, {
  compResultText, compResultsNote, compTraitText, compsIntro, draftText, projectionBuildNote, projectionIntro, projectionNflIntro, projectionNote,
  projectionTraitText,
} from "@/components/scouting/overview/ClosestProspects";
import { compBuild } from "@/lib/scouting/compBuild";
import { buildRoleFit, type Feature, type FeatureSet, type RoleFit } from "@/lib/scouting/roleFit";
import { WR_RECIPES } from "@/lib/scouting/roleFitWR";
import type { OverviewData } from "@/components/scouting/overview/useProspectReport";
import { ScoutingNavContext, type ScoutingNav } from "@/components/scouting/shared/ScoutingNav";
import { COMP_MIN_GAMES, COMP_MIN_POOL } from "@/lib/scouting/playerComps";
import type { ProspectWithStats, RBPlay, ScoutingGame } from "@/lib/types";
import type { ProspectGameAlignmentRow } from "@/lib/scouting/aggregateMerge";
import type { ProspectGameRouteCountsRow } from "@/lib/scouting/chartedComponents";

// The prospect page's "Closest prospects" card (player comps C2), on the fitted WR numbers, and its "How good at
// it" block (C3) on the fitted RB numbers. Since C4 it opens on "Projects like" when it is given the role buckets.

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  nflLoad.current = { pools: null, loading: false, error: null };
  nflLoad.asked = [];
});

/** `n` WRs, each with `games` in-app games of 50 snaps at his own slot share. Two slot receivers sit apart from the rest. */
function wrData(n: number, games = COMP_MIN_GAMES): OverviewData {
  const slot: Record<string, number> = { slotA: 0.85, slotB: 0.82 };
  const ids = ["slotA", "slotB", ...Array.from({ length: n - 2 }, (_, i) => `out${i}`)];
  const prospects = ids.map((id, i) => ({
    id, name: id === "slotA" ? "Amare Slot" : id === "slotB" ? "Evan Slot" : `Outside ${i}`, position: "WR", school: "State",
    draft_class_year: 2027,
  })) as unknown as ProspectWithStats[];
  const gameRows: ScoutingGame[] = [];
  const alignment: ProspectGameAlignmentRow[] = [];
  // Targets too: alignment alone is under half the fitted weight, the floor for a pair.
  const routeCounts: ProspectGameRouteCountsRow[] = [];
  ids.forEach((id, i) => {
    const s = slot[id] ?? 0.05 + 0.015 * i;
    for (let g = 0; g < games; g++) {
      const gid = `${id}-g${g}`;
      gameRows.push({ id: gid, prospect_id: id, created_at: `2026-10-0${g + 1}T00:00:00Z` } as ScoutingGame);
      const inSlot = Math.round(50 * s);
      alignment.push({ prospect_id: id, game_id: gid, snaps: 50, slot_on: 0, slot_off: inSlot, left_on: 50 - inSlot, left_off: 0, right_on: 0, right_off: 0, backfield: 0 });
      routeCounts.push({ prospect_id: id, game_id: gid, routes: 30, targets: 6, catches: 4, drops: 0 });
    }
  });
  return {
    prospects, games: gameRows, rbPlays: [], qbPlays: [], tePlays: [], gameRouteCells: [], gameAlignment: alignment,
    gradingData: { pffGameRows: [], routeCounts, routeTagCells: [], context: { games: [], weather: [], spPlus: [], cast: [] } } as unknown as OverviewData["gradingData"],
    loadPositionPlays: () => {}, scoresReady: true,
  };
}

/**
 * `n` RBs, each with 4 in-app games of 30 carries and 10 pass blocks. Two pistol backs sit apart from the rest
 * (shotgun); "Able Pistol" wins his runs and blocks far more often than "Baker Pistol".
 */
function rbData(n: number): OverviewData {
  const ids = ["pistolA", "pistolB", ...Array.from({ length: n - 2 }, (_, i) => `gun${i}`)];
  const prospects = ids.map((id, i) => ({
    id, name: id === "pistolA" ? "Able Pistol" : id === "pistolB" ? "Baker Pistol" : `Gun ${i}`, position: "RB", school: "State", draft_class_year: 2027,
  })) as unknown as ProspectWithStats[];
  const gameRows: ScoutingGame[] = [];
  const rbPlays: RBPlay[] = [];
  let k = 0;
  ids.forEach((id, i) => {
    const pistol = id.startsWith("pistol");
    const win = id === "pistolA" ? 0.8 : id === "pistolB" ? 0.3 : 0.5 + 0.01 * i;
    for (let g = 0; g < COMP_MIN_GAMES; g++) {
      const gid = `${id}-g${g}`;
      gameRows.push({ id: gid, prospect_id: id, season_year: 2026, created_at: `2026-10-0${g + 1}T00:00:00Z` } as ScoutingGame);
      for (let r = 0; r < 40; r++) {
        const carry = r < 30;
        rbPlays.push({
          id: `p${k++}`, user_id: "u", game_id: gid, formation: pistol ? "pistol" : "gun", run_type: carry ? (r % 2 ? "inside_zone" : "outside_zone") : "pass_block",
          success: (r * 7 + g * 3) % 10 < win * 10, loaded_box: r % 3 === 0, unblocked_defender: false, broken_tackle: r % 5 === 0, explosive_play: r % 6 === 0,
          run_stuff: false, play_notes: null, aligned_as_wr: false, targeted: false, route_type: null, was_open: null, created_at: "2026-10-01T00:00:00Z",
        });
      }
    }
  });
  return {
    prospects, games: gameRows, rbPlays, qbPlays: [], tePlays: [], gameRouteCells: [], gameAlignment: [],
    gradingData: { pffGameRows: [], routeCounts: [], routeTagCells: [], context: { games: [], weather: [], spPlus: [], cast: [] } } as unknown as OverviewData["gradingData"],
    loadPositionPlays: () => {}, scoresReady: true,
  };
}

/** A receiver's role buckets from made-up skill readings (0.5 = average). */
function wrFit(fits: Record<string, number> = {}, routes = 150): RoleFit {
  const base: Record<string, number> = { press: 0.5, man: 0.5, xWin: 0.5, tree: 0.5, zone: 0.5, slotRoutes: 0.5, yac: 0.5, yacMtf: 0.5 };
  const features: FeatureSet = Object.fromEntries(Object.entries({ ...base, ...fits }).map(([k, v]): [string, Feature] => [k, { label: k, kind: "skill", fit: v, display: `${k} ${v.toFixed(2)}`, n: 100 }]));
  return buildRoleFit({ pos: "WR", recipes: WR_RECIPES, features, heightIn: 74, weightLb: 205, sample: { n: routes, unit: "routes" }, confidenceAt: { medium: 100, high: 200 } });
}

/** wrData's receivers with role buckets: "Amare Slot" wins the route tree and against zone, "Outside 5" (a drafted
 *  receiver) nearly as much, the rest sit around average. */
function wrRoles(data: OverviewData): Map<string, RoleFit> {
  const fits = new Map<string, RoleFit>();
  data.prospects.forEach((p, i) => fits.set(p.id, wrFit({ zone: 0.42 + 0.012 * i, slotRoutes: 0.45 + 0.008 * i })));
  fits.set("slotA", wrFit({ tree: 0.85, zone: 0.8, slotRoutes: 0.75 }));
  fits.set("out3", wrFit({ tree: 0.82, zone: 0.78, slotRoutes: 0.72 }));
  return fits;
}

const nav = (): ScoutingNav => ({ backLabel: "Big Board", setOpen: vi.fn(), place: () => null, step: vi.fn() });

describe("ClosestProspects", () => {
  it("lists the closest prospects, best first, and opens one's page from its name", () => {
    const n = nav();
    render(
      <ScoutingNavContext.Provider value={n}>
        <ClosestProspects prospectId="slotA" data={wrData(COMP_MIN_POOL + 1)} />
      </ScoutingNavContext.Provider>,
    );
    expect(screen.getByText(/Closest prospects/)).toBeTruthy();
    const cards = screen.getAllByRole("listitem");
    expect(cards).toHaveLength(5);
    const first = within(cards[0]).getByRole("button", { name: "Evan Slot" });
    expect(within(cards[0]).getByText(/Where he lines up/)).toBeTruthy();
    expect(within(cards[0]).getByText(/Slot: 8\d% and 8\d% of snaps \(pool \d+%\)/)).toBeTruthy();
    fireEvent.click(first);
    expect(n.step).toHaveBeenCalledWith(expect.objectContaining({ id: "slotB" }));
    expect(screen.getByText(/no NFL results behind it yet/)).toBeTruthy();
  });

  it("says how many more games he needs, and when the position's pool is too small", () => {
    const data = wrData(COMP_MIN_POOL + 1);
    data.games = data.games.filter((g) => !(g.prospect_id === "slotA" && g.id.endsWith("g0")));
    render(<ClosestProspects prospectId="slotA" data={data} />);
    expect(screen.getByText(/he has 3, so 1 more game\./)).toBeTruthy();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    cleanup();
    render(<ClosestProspects prospectId="slotA" data={wrData(COMP_MIN_POOL - 1)} />);
    expect(screen.getByText(new RegExp(`once ${COMP_MIN_POOL} of your WRs have ${COMP_MIN_GAMES} games charted in the app \\(${COMP_MIN_POOL - 1} today\\)`))).toBeTruthy();
  });

  it("says a receiver's comps are on use alone, since none of his results repeats yet", () => {
    render(<ClosestProspects prospectId="slotA" data={wrData(COMP_MIN_POOL + 1)} />);
    expect(screen.getByText(/It reads how he is used, not how good he is: none of the results tried \(getting open, drops and release against press\)/)).toBeTruthy();
    expect(screen.queryByText("How good at it")).toBeNull();
  });

  it("sets how good the two are beside a back's comp, his number first", () => {
    render(<ClosestProspects prospectId="pistolA" data={rbData(COMP_MIN_POOL + 1)} />);
    const cards = screen.getAllByRole("listitem");
    // The other pistol back is used most like him, and is far worse at it.
    expect(within(cards[0]).getByText("Baker Pistol")).toBeTruthy();
    const block = within(cards[0]).getByLabelText("How good at it");
    expect(within(block).getByText(/^Run success: \+\d+\.\d and −\d+\.\d pts above expected \(120 and 120 runs\)$/)).toBeTruthy();
    expect(within(block).getByText(/^Pass blocks won: 80% and 30% \(40 and 40 pass blocks\)$/)).toBeTruthy();
    expect(within(block).getByText(/results match/)).toBeTruthy();
    expect(Number(within(block).getByText(/^\d+$/).textContent)).toBeLessThan(50);
    expect(screen.getByText(/How good at it sits beside the match and never moves it\./)).toBeTruthy();
    expect(screen.getByText(/A back's explosive and broken-tackle runs count as run style/)).toBeTruthy();
  });

  it("names nothing without a name to open it by (no hub around it)", () => {
    render(<ClosestProspects prospectId="slotA" data={wrData(COMP_MIN_POOL + 1)} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByText("Evan Slot")).toBeTruthy();
  });
});

describe("ClosestProspects: projects like (C4)", () => {
  function drafted(): OverviewData {
    const data = wrData(COMP_MIN_POOL + 2);
    const p = data.prospects.find((x) => x.id === "out3")!;
    Object.assign(p, { draft_class_year: 2026, draft_round: 1, draft_pick: 8, draft_team: "NO" });
    return data;
  }

  it("opens on whose profile for the next level is most like his, and keeps Used like one click away", () => {
    const n = nav();
    const data = drafted();
    render(
      <ScoutingNavContext.Provider value={n}>
        <ClosestProspects prospectId="slotA" data={data} roleFits={wrRoles(data)} />
      </ScoutingNavContext.Provider>,
    );
    expect(screen.getByText("Closest prospects · projects like him")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Projects like" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText(/^His profile for the next level against your 11 other WRs .* He projects as .* on 150 routes\./)).toBeTruthy();
    const cards = screen.getAllByRole("listitem");
    expect(cards).toHaveLength(5);
    // The drafted look-alike first, with where he was picked, his role and both players' match at the roles.
    const first = within(cards[0]);
    expect(first.getByRole("button", { name: "Outside 5" })).toBeTruthy();
    expect(first.getByText(/2026 · State · 1st round, pick 8 \(NO\) · 150 routes/)).toBeTruthy();
    expect(first.getByText(/Projects as/)).toBeTruthy();
    expect(within(first.getByLabelText("Role match")).getAllByText(/^(X|Z|Slot|Gadget): \d+% and \d+%$/).length).toBeGreaterThan(1);
    expect(within(first.getByLabelText("Both")).getByText(/tree: tree 0\.85 · tree 0\.82/)).toBeTruthy();
    // Both are in the "used like" pool too (4 in-app games each): that match sits beside, and doesn't order the list.
    expect(first.getByText(/^used like/)).toBeTruthy();
    expect(screen.getByText(/How far to trust it: at the usual sample about \d+% of a gap between two receivers is the players/)).toBeTruthy();
    fireEvent.click(first.getByRole("button", { name: "Outside 5" }));
    expect(n.step).toHaveBeenCalledWith(expect.objectContaining({ id: "out3" }));

    fireEvent.click(screen.getByRole("button", { name: "Used like" }));
    expect(screen.getByText("Closest prospects · used like him")).toBeTruthy();
    expect(within(screen.getAllByRole("listitem")[0]).getByRole("button", { name: "Evan Slot" })).toBeTruthy();
    expect(screen.queryByText(/How far to trust it/)).toBeNull();
  });

  it("shows both builds on a comp once sizes are on file, and what the charting alone said", () => {
    const data = drafted();
    data.prospects.forEach((p, i) => Object.assign(p, { height: `6'${i % 3}"`, weight: 195 + i }));
    Object.assign(data.prospects.find((x) => x.id === "slotA")!, { height: "6'4\"", weight: 222, forty_projected: 4.45 });
    Object.assign(data.prospects.find((x) => x.id === "out3")!, { height: "6'3 1/8\"", weight: 215, size_source: "combine", forty_time: 4.47, forty_source: "combine" });
    render(<ClosestProspects prospectId="slotA" data={data} roleFits={wrRoles(data)} />);
    expect(screen.getByText(/His build: 6'4" 222 \(listed\) · 40 ~4\.45 \(projected\)\./)).toBeTruthy();
    const first = within(screen.getAllByRole("listitem")[0]);
    expect(first.getByText("Outside 5")).toBeTruthy();
    const build = within(first.getByLabelText("Build"));
    expect(build.getByText("Amare Slot: 6'4\" 222 (listed) · 40 ~4.45 (projected)")).toBeTruthy();
    expect(build.getByText("Outside 5: 6'3 1/8\" 215 (combine) · 40 4.47 (combine)")).toBeTruthy();
    expect(build.getByText(/^charting alone/)).toBeTruthy();
    // Two of the twelve have a 40: too few for it to be read, so nothing is said about a missing one.
    expect(build.queryByText(/No 40 on both sides/)).toBeNull();
    expect(within(first.getByLabelText("Match by part")).getByText("Build")).toBeTruthy();
    expect(screen.getByLabelText("How the build counts").textContent).toMatch(/^Build is 25% of the match and the charting the rest: height and weight, .* 1 has a measured size \(the rest are listed\); only 2 have a 40 on file/);
  });

  it("says when he has no role buckets yet, and shows only Used like without any", () => {
    const data = drafted();
    const fits = wrRoles(data);
    fits.delete("slotA");
    const { unmount } = render(<ClosestProspects prospectId="slotA" data={data} roleFits={fits} />);
    expect(screen.getByText(/^He needs role buckets first: 40\+ charted routes\. 11 of your WRs could be a comp\./)).toBeTruthy();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    unmount();
    render(<ClosestProspects prospectId="slotA" data={data} />);
    expect(screen.queryByRole("button", { name: "Projects like" })).toBeNull();
    expect(screen.getByText("Closest prospects · used like him")).toBeTruthy();
  });
});

describe("projects like, in words", () => {
  it("reads a draft pick, a shared reading and one that sets two apart", () => {
    expect(draftText({ draft_round: 1, draft_pick: 8, draft_team: "NO" })).toBe("1st round, pick 8 (NO)");
    expect(draftText({ draft_round: 3, draft_pick: null, draft_team: null })).toBe("3rd round");
    expect(draftText({ draft_round: 8, draft_pick: null, draft_team: "DAL" })).toBe("Undrafted");
    expect(draftText({ draft_round: null, draft_pick: null, draft_team: null })).toBeNull();
    const t = { key: "skill.zone", label: "vs zone", his: "+5.0 pts on 80 routes", theirs: "+4.1 pts on 95 routes", hisFit: 0.7, theirFit: 0.68, side: 1 as const };
    expect(projectionTraitText(t, "shared")).toBe("vs zone: +5.0 pts on 80 routes · +4.1 pts on 95 routes");
    expect(projectionTraitText(t, "differs")).toBe("vs zone: +5.0 pts on 80 routes against +4.1 pts on 95 routes");
  });

  it("says every state, and how far to trust the match", () => {
    expect(projectionIntro("TE", { kind: "pool_small", pool: 6 })).toBe("Comps show once 10 of your TEs have role buckets on more than a thin sample (6 today).");
    // Tight ends were measured on 2026-12-11 and didn't beat a guess.
    expect(projectionIntro("TE", { kind: "not_fitted", pool: 11 })).toMatch(/^Not shown for TEs yet: .* don't find his other half more often than a guess/);
    expect(projectionIntro("RB", { kind: "no_role", pool: 26 })).toBe("He needs role buckets first: 25+ charted runs. 26 of your RBs could be a comp.");
    expect(projectionIntro("QB", { kind: "none", pool: 15 })).toMatch(/None of your 15 QBs/);
    const comps = { kind: "comps" as const, pool: 73, thin: false, role: "X / Z", sample: { n: 208, unit: "routes" }, comps: [] };
    expect(projectionIntro("WR", comps)).toMatch(/against your 72 other WRs .* every class, drafted or not\. He projects as X \/ Z on 208 routes\./);
    expect(projectionIntro("WR", { ...comps, thin: true })).toMatch(/against your 73 other WRs .* His own sample is thin, so he reads near average on everything: a first look only\.$/);
    expect(projectionNote("WR")).toMatch(/about \d+% of a gap between two receivers is the players, the rest is which games were charted\. Checked by profiling each receiver from half his games: his own other half is the closest of all \d+% of the time \(a guess: \d+%\)\./);
    expect(projectionNote("WR")).toMatch(/A comp who has reached the NFL shows his seasons there so far, as the NFL report card reads them: .* \(8\+ games; a share of 8 while a season is under way\).* They never move the match: a close profile is not a promise of the same career\.$/);
  });

  it("says who he is set against when only the ones in the NFL are listed", () => {
    const comp = { tier: "Strong" } as never;
    const comps = { kind: "comps" as const, pool: 73, thin: false, role: "X / Z", sample: { n: 208, unit: "routes" }, comps: [comp, comp] };
    expect(projectionNflIntro("WR", comps, 40)).toBe(
      "His profile for the next level against your 40 WRs who have reached the NFL (drafted or not), closest first, with what each has done there. "
      + "He projects as X / Z on 208 routes. Match 100 = the same profile; 50 = as far apart as two of them usually are.",
    );
    const loose = { ...comps, thin: true, comps: [{ tier: "Loose" } as never] };
    expect(projectionNflIntro("QB", loose, 1)).toMatch(/against your one quarterback who has reached the NFL .* None of them is a close match \(Loose\): the nearest there are, not look-alikes\. His own sample is thin/);
    expect(projectionNflIntro("QB", { ...loose, comps: [loose.comps[0], loose.comps[0]] }, 2)).toMatch(/\(all Loose\)/);
    expect(projectionNflIntro("RB", { kind: "none", pool: 26 }, 6)).toBe("He doesn't share enough readings with your 6 RBs who have reached the NFL to compare.");
  });

  it("says how the build counts, what it reads today, and his own", () => {
    const have = { pool: 73, height: 73, weight: 73, forty: 53, measured: 0, timed: 21, projected: 32 };
    const his = compBuild({ height: "6'4\"", weight: 222, forty_projected: 4.4 });
    const note = projectionBuildNote("WR", { his, have, read: ["height", "weight", "forty"] });
    expect(note).toMatch(/^Build is 25% of the match and the charting the rest: height, weight and the 40, each gap against how far apart two of your WRs usually are, squared, /);
    expect(note).toMatch(/Of the 73 WRs who can be a comp, 0 have a measured size \(the rest are listed\); 21 have a timed 40, 32 a projected one \(a site's guess, so it counts 50% of a timed one\) and 20 none /);
    expect(note).toMatch(/It is most true once the combine, pro days and all-star weigh-ins are saved: each counts from the moment it is, with nothing to rerun\. The 25% is chosen, not measured/);
    // A position with eight 40s on file, under the ten it takes.
    expect(projectionBuildNote("RB", { his: null, have: { ...have, pool: 32, forty: 8, timed: 0, projected: 8 }, read: ["height", "weight"] }))
      .toMatch(/the rest: height and weight, .* only 8 have a 40 on file, timed or projected \(it is read from 10\), so build is size alone for now\. /);
    expect(projectionBuildNote("WR", undefined)).toBe("");
    const comps = { kind: "comps" as const, pool: 73, thin: true, role: "X / Z", sample: { n: 208, unit: "routes" }, comps: [], build: { his, have, read: ["height" as const] } };
    expect(projectionIntro("WR", comps)).toMatch(/usually are\. His build: 6'4" 222 \(listed\) · 40 ~4\.40 \(projected\)\. His own sample is thin/);
    expect(projectionNflIntro("WR", comps, 40)).toMatch(/His build: 6'4" 222 \(listed\) · 40 ~4\.40 \(projected\)\. His own sample is thin/);
    expect(projectionIntro("WR", { ...comps, build: { ...comps.build, his: null } })).not.toMatch(/His build/);
  });
});

describe("ClosestProspects: the NFL behind a comp (C5)", () => {
  /** wrData's receivers with two who have reached the NFL: "Outside 5" (out3: a 1st-round pick, his look-alike) and
   *  "Outside 7" (out5: undrafted). */
  function withNfl(): OverviewData {
    const data = wrData(COMP_MIN_POOL + 2);
    Object.assign(data.prospects.find((x) => x.id === "out3")!, { draft_class_year: 2026, draft_round: 1, draft_pick: 8, draft_team: "NO", sleeper_id: "s3" });
    Object.assign(data.prospects.find((x) => x.id === "out5")!, { draft_class_year: 2026, draft_round: 8, draft_pick: null, sleeper_id: "s5" });
    return data;
  }
  const season = (): Map<number, SeasonPool> => new Map([[2026, seasonPool(2026, [
    { sleeper_id: "s3", position: "WR", games: 10, last_week: 13, stats: { rec: 74, rec_yd: 740 } },
    { sleeper_id: "other", position: "WR", games: 12, last_week: 13, stats: { rec: 40, rec_yd: 400 } },
  ])]]);

  it("puts what a drafted comp has done in the NFL on his card, and nothing on a comp who hasn't reached it", () => {
    nflLoad.current = { pools: season(), loading: false, error: null };
    const data = withNfl();
    render(<ClosestProspects prospectId="slotA" data={data} roleFits={wrRoles(data)} />);
    // The seasons asked for: the 2026 class's, up to the one under way.
    expect(nflLoad.asked[nflLoad.asked.length - 1][0]).toBe(2026);
    const cards = screen.getAllByRole("listitem");
    const block = within(within(cards[0]).getByLabelText("In the NFL"));
    expect(block.getByText("Top-24 WR so far")).toBeTruthy();
    expect(block.getByText("2026: 10 games · 14.8 pts a game · WR1 so far")).toBeTruthy();
    expect(block.getByText(/^Against his pick: [+−]?\d+ pts \(pick 8 usually has \d+ by now\)$/)).toBeTruthy();
    // Everyone is still listed, and a prospect of a later class has no NFL block.
    expect(cards).toHaveLength(5);
    expect(cards.filter((c) => within(c).queryByLabelText("In the NFL")).length).toBeLessThan(5);
    expect(screen.queryByLabelText("How they have done in the NFL")).toBeNull();
    expect(screen.getByRole("button", { name: "Everyone" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("lists only the comps who have reached the NFL, closest first, with one line over them", () => {
    nflLoad.current = { pools: season(), loading: false, error: null };
    const n = nav();
    const data = withNfl();
    render(
      <ScoutingNavContext.Provider value={n}>
        <ClosestProspects prospectId="slotA" data={data} roleFits={wrRoles(data)} />
      </ScoutingNavContext.Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "In the NFL (2)" }));
    expect(screen.getByText("Closest in the NFL · projects like him")).toBeTruthy();
    expect(screen.getByText(/^His profile for the next level against your 2 WRs who have reached the NFL \(drafted or not\)/)).toBeTruthy();
    const cards = screen.getAllByRole("listitem");
    expect(cards).toHaveLength(2);
    expect(within(cards[0]).getByRole("button", { name: "Outside 5" })).toBeTruthy();
    expect(within(cards[1]).getByRole("button", { name: "Outside 7" })).toBeTruthy();
    expect(within(within(cards[1]).getByLabelText("In the NFL")).getByText("Hasn't played")).toBeTruthy();
    expect(within(cards[1]).getByText("2026: hasn't played yet")).toBeTruthy();
    expect(screen.getByLabelText("How they have done in the NFL").textContent).toBe(
      "Of these 2: 1 a top-24 WR so far (Outside 5), 1 yet to play (Outside 7). "
      + "Provisional until a class's third season is over: the 2026 class is in year 1 of 3 (through week 13).",
    );
    fireEvent.click(within(cards[1]).getByRole("button", { name: "Outside 7" }));
    expect(n.step).toHaveBeenCalledWith(expect.objectContaining({ id: "out5" }));
    // Used like has no such list: its pool is games charted in the app.
    fireEvent.click(screen.getByRole("button", { name: "Used like" }));
    expect(screen.queryByRole("button", { name: "In the NFL (2)" })).toBeNull();
    expect(screen.getByText("Closest prospects · used like him")).toBeTruthy();
  });

  it("says when the seasons are still being read or couldn't be, and keeps the comps either way", () => {
    const data = withNfl();
    nflLoad.current = { pools: null, loading: true, error: null };
    const { unmount } = render(<ClosestProspects prospectId="slotA" data={data} roleFits={wrRoles(data)} />);
    expect(within(screen.getAllByRole("listitem")[0]).getByText("Reading his NFL seasons…")).toBeTruthy();
    unmount();
    nflLoad.current = { pools: null, loading: false, error: "permission denied" };
    render(<ClosestProspects prospectId="slotA" data={data} roleFits={wrRoles(data)} />);
    fireEvent.click(screen.getByRole("button", { name: "In the NFL (2)" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getAllByText("His NFL seasons couldn't be read just now.")).toHaveLength(2);
    expect(screen.queryByLabelText("How they have done in the NFL")).toBeNull();
  });

  it("offers no NFL list while nobody at the position has reached it", () => {
    const data = wrData(COMP_MIN_POOL + 2);
    render(<ClosestProspects prospectId="slotA" data={data} roleFits={wrRoles(data)} />);
    expect(screen.queryByRole("button", { name: /In the NFL/ })).toBeNull();
    expect(screen.queryByLabelText("In the NFL")).toBeNull();
    expect(nflLoad.asked.every((s) => s.length === 0)).toBe(true);
  });
});

describe("how good, in words", () => {
  const row = { key: "srae", label: "Run success", of: "runs", kind: "above" as const, dir: 1 as const, slice: false, his: 0.1349, theirs: -0.04, hisReps: 202, theirReps: 117, pool: 0 };

  it("reads points above expected and plain rates, his first, and says when one has too few", () => {
    expect(compResultText(row)).toBe("Run success: +13.5 and −4.0 pts above expected (202 and 117 runs)");
    expect(compResultText({ ...row, key: "pass_block", label: "Pass blocks won", of: "pass blocks", kind: "rate", his: 0.895, theirs: null, hisReps: 38, theirReps: 6 }))
      .toBe("Pass blocks won: 90% and too few (38 and 6 pass blocks)");
  });

  it("says which results are read where there are some, and what was tried where there are none", () => {
    expect(compResultsNote("RB", true)).toMatch(/two halves of a back's games are read, his number first, then the comp's: run success \(at the usual sample about \d+% of a gap between two backs is the player, the rest luck\) and pass blocks won \(\d+%\)\./);
    expect(compResultsNote("QB", false)).toMatch(/none of the results tried \(accuracy, sacked when pressured, late throws, better option missed and run success\) repeats between two halves of a quarterback's games/);
    // The results weren't loaded for a position that has them: it reads as use alone.
    expect(compResultsNote("RB", false)).toMatch(/^It reads how he is used, not how good he is/);
  });
});

describe("its words", () => {
  it("reads a shared trait and every state's intro", () => {
    expect(compTraitText({ mix: "spot", cat: "slot", label: "Slot", of: "snaps", his: 0.854, theirs: 0.8, pool: 0.32, z: 2 }))
      .toBe("Slot: 85% and 80% of snaps (pool 32%)");
    expect(compsIntro("TE", { kind: "pool_small", games: 2, pool: 4 })).toBe("Comps show once 10 of your TEs have 4 games charted in the app (4 today). He has 2 games.");
    expect(compsIntro("TE", { kind: "pool_small", games: 5, pool: 4 })).toBe("Comps show once 10 of your TEs have 4 games charted in the app (4 today).");
    expect(compsIntro("RB", { kind: "needs_games", games: 1, pool: 30 })).toBe("He needs 4 games charted in the app to have comps: he has 1, so 3 more games. 30 of your RBs have enough.");
    expect(compsIntro("QB", { kind: "none", games: 6, pool: 11 })).toMatch(/None of your 11 QBs/);
    expect(compsIntro("WR", { kind: "comps", games: 6, pool: 20, comps: [], results: false })).toMatch(/^How he is used against your 19 other WRs/);
    expect(compsIntro("TE", { kind: "not_fitted", games: 5, pool: 10 })).toMatch(/fit is run on them/);
  });
});
