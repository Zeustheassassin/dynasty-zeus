// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import type { ComponentProps } from "react";
import { nflTeamId, type DraftPickRow } from "@/lib/nflDraft";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import BigBoard, { BIG_BOARD_MEMORY_KEY } from "@/components/scouting/BigBoard";
import ProspectOverview, { type OverviewData } from "@/components/scouting/overview/ProspectOverview";
import ProspectScorePieces from "@/components/scouting/overview/ProspectScorePieces";
import ProspectProduction from "@/components/scouting/overview/ProspectProduction";
import { EMPTY_GRADING_DATA } from "@/lib/scouting/aeComponents";
import type { ProspectWithStats, AEScoreLock, BoardScores } from "@/lib/types";
import type { RoleFit } from "@/lib/scouting/roleFit";
import type { BoardShare, SharedBoardRow } from "@/lib/scouting/sharedBoard";
import type { PlayerSharing } from "@/components/scouting/shared/hooks/usePlayerShares";
import { parseSharedPlayerReport } from "@/lib/scouting/sharedPlayer";
import { totalsFor } from "@/lib/pff/totals";
import { gradeFromDynasty } from "@/lib/scouting/prospectGrade";
import { DEFAULT_DYNASTY_WEIGHTS, NOT_ON_CONSENSUS_CAPITAL, plusBeforeLanding, projectedCapital } from "@/lib/scouting/dynastyScore";
import { GAME_STAT_KEYS, SEASON_STAT_KEYS, type PffGameRow, type PffSeasonRow } from "@/lib/pff/stats";

// The Big Board's Above Exp group: one column per metric (AAE, SRAE, SAE, cSAE,
// TE-SAER, TE-SAEB). The models themselves are tested in aboveExpected.test.ts
// and aggregateMerge.test.ts; here they're stubbed so the test pins the board's
// wiring — which value lands in which column, and how the columns sort.

// The headline calculators return samples (value + plays + noise), which the
// board shows as values and feeds to the AE Score. Each stub reads a per-id
// table, so a test can add prospects (the AE Score's QB pool) just by listing
// them. Noise is variance 4 (±2 pts) on 50 plays unless a test raises it.
const { TABLES, NOISE } = vi.hoisted(() => {
  const POOL_QB_AE = [-9, -6, -4, -2, 0, 1, 3, 5, 8, 12];
  const qb: Record<string, number | null> = { qb1: 3.5 };
  POOL_QB_AE.forEach((ae, i) => { qb[`pq${i}`] = ae; });
  return {
    NOISE: { variance: 4 },
    TABLES: {
      qb,
      rb: { rb1: -2 } as Record<string, number | null>,
      teRoute: { te1: 4.2, te2: null } as Record<string, number | null>,
      teBlock: { te1: -1.1, te2: null } as Record<string, number | null>,
    },
  };
});
vi.mock("@/lib/scouting/aboveExpected", () => {
  const samples = (table: Record<string, number | null>) => (prospects: { id: string }[]) =>
    new Map(prospects.filter((p) => p.id in table).map((p) => {
      const ae = table[p.id];
      return [p.id, ae == null ? null : { ae, n: 50, variance: NOISE.variance }];
    }));
  return {
    computeQBAboveExpectedSamples: samples(TABLES.qb),
    computeRBAboveExpectedSamples: samples(TABLES.rb),
    computeTERouteAboveExpectedSamples: samples(TABLES.teRoute),
    computeTEBlockAboveExpectedSamples: samples(TABLES.teBlock),
    countOnlyTERoutes: () => new Map(),
    aeValues: (m: Map<string, { ae: number } | null>) => new Map([...m].map(([id, v]) => [id, v?.ae ?? null])),
    computeQBThrowSliceAAE: () => new Map([["qb1", {
      outside: { ae: 1.5, n: 20 }, inside: { ae: 7.2, n: 12 }, deep: { ae: null, n: 4 },
      intermediate: { ae: -3, n: 11 }, short: { ae: 2, n: 17 },
    }]]),
    computeRBRunSliceSRAE: () => new Map([["rb1", {
      outside: { ae: 4, n: 12 }, inside: { ae: -5.5, n: 30 }, zone: { ae: null, n: 6 }, man_gap: { ae: 0.4, n: 36 },
    }]]),
    // The role buckets' slices: none here, so RB / QB / TE have no role. The
    // role column is pinned with a WR fit (roleFit*.test.ts test the recipes).
    computeRBRoleSlices: () => new Map(),
    computeQBRoleSlices: () => new Map(),
    computeTERoleSlices: () => new Map(),
    // The QB throw-difficulty component (chartedComponents.ts): no plays here.
    qbThrowDifficulty: () => new Map(),
    rbEvenedStuffs: () => new Map(),
    MIN_SAMPLE: 15,
  };
});

// The board's imports reach the prospect page's comp card, whose NFL seasons are a database read (player comps
// C5, hooks/useNflSeasonPools.ts): nothing here opens that card, so the client is a stub.
vi.mock("@/lib/supabaseclient", () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));

// The recruit index (247 HS class year, for estimated ages) is a table load;
// here a per-id stub, filled by the age tests. RECRUITS.complete says the
// whole table loaded (the draft board's scores wait for it).
const { HS_CLASS, RECRUITS } = vi.hoisted(() => ({ HS_CLASS: {} as Record<string, number>, RECRUITS: { complete: true } }));
vi.mock("@/hooks/useRecruitIndex", () => ({
  useRecruitIndex: () => ({
    loaded: true,
    complete: RECRUITS.complete,
    recruitCount: 0,
    matchProspect: (p: { name: string }) => {
      const id = Object.keys(HS_CLASS).find((k) => k === p.name);
      return id ? { year: HS_CLASS[id] } : null;
    },
  }),
}));

// The board sizes its proxy scrollbar with a ResizeObserver, which jsdom lacks.
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

afterEach(() => {
  cleanup();
  NOISE.variance = 4;
  RECRUITS.complete = true;
  for (const k of Object.keys(HS_CLASS)) delete HS_CLASS[k];
  localStorage.clear();
});

const prospect = (id: string, name: string, position: string, rank: number, extra: Partial<ProspectWithStats> = {}) =>
  ({
    id, name, position, school: "State", conference: "", draft_class_year: 2027,
    height: "", weight: null, birthday: null, personal_rank: rank, overall_rank: rank,
    pre_draft_grade: null, post_draft_grade: null, draft_round: null,
    adj_success_above_exp: null, core_sae: null, sae_sample: null, core_sae_sample: null,
    ...extra,
  }) as ProspectWithStats;

const PROSPECTS = [
  prospect("wr1", "Wide One", "WR", 1, { adj_success_above_exp: 8.8, core_sae: 6.1, pre_draft_grade: 92.4 }),
  prospect("wr2", "Wide Two", "WR", 2, { adj_success_above_exp: -0.4, core_sae: null }),
  prospect("qb1", "Quarter One", "QB", 3),
  prospect("rb1", "Running One", "RB", 4),
  prospect("te1", "Tight One", "TE", 5),
  prospect("te2", "Tight Two", "TE", 6),
];

const AE_LABELS = ["AAE", "SRAE", "SAE", "cSAE", "TE-SAER", "TE-SAEB"];

// Site revamp R18: the board opens on Core with the legends, help lines and weight sliders behind Key and Tools.
// These tests read every column and those controls, so each render starts on Expanded with both panels open.
const showEveryColumn = () => localStorage.setItem(`dz:${BIG_BOARD_MEMORY_KEY}`, JSON.stringify({ view: "expanded", hidden: [] }));
const openPanels = () => {
  for (const name of ["Tools", "Key"]) {
    const button = screen.queryByRole("button", { name });
    if (button && button.getAttribute("aria-expanded") !== "true") fireEvent.click(button);
  }
};

function renderBoard(
  prospects: ProspectWithStats[] = PROSPECTS,
  onUpdateDraftRound: (id: string, round: number | null) => Promise<boolean> = vi.fn(async () => true),
  extra: Partial<ComponentProps<typeof BigBoard>> = {},
) {
  showEveryColumn();
  const view = render(
    <BigBoard
      prospects={prospects}
      loading={false}
      onSelectProspect={vi.fn()}
      onUpdateRank={vi.fn()}
      onUpdateOverallRank={vi.fn()}
      onUpdateGrade={vi.fn()}
      onUpdateDraftRound={onUpdateDraftRound}
      draftYearFilter={null}
      setDraftYearFilter={vi.fn()}
      games={[]}
      rbPlays={[]}
      qbPlays={[]}
      tePlays={[]}
      loadPositionPlays={vi.fn()}
      {...extra}
    />,
  );
  openPanels();
  return view;
}

// Second header row = one <th> per column, lined up 1:1 with each body row's cells.
const headerLabels = () =>
  within(screen.getAllByRole("row")[1]).getAllByRole("columnheader").map((h) => h.textContent!.replace(/[↑↓]$/, ""));
const bodyRows = () => screen.getAllByRole("row").slice(2);
const rowFor = (name: string) => bodyRows().find((r) => within(r).queryByText(name))!;
const cell = (name: string, label: string) =>
  within(rowFor(name)).getAllByRole("cell")[headerLabels().indexOf(label)].textContent;
const aeRow = (name: string) => AE_LABELS.map((l) => cell(name, l));
const names = () => {
  const at = headerLabels().indexOf("Name");
  return bodyRows().map((r) => within(r).getAllByRole("cell")[at].textContent);
};

// Site revamp R18: one toolbar, Core / Expanded, and the legends and sliders behind Key and Tools.
describe("BigBoard layout (R18)", () => {
  const bare = (extra: Partial<ComponentProps<typeof BigBoard>> = {}) => {
    localStorage.removeItem(`dz:${BIG_BOARD_MEMORY_KEY}`);
    return render(
      <BigBoard
        prospects={PROSPECTS} loading={false} onSelectProspect={vi.fn()} onUpdateRank={vi.fn()} onUpdateOverallRank={vi.fn()}
        onUpdateGrade={vi.fn()} onUpdateDraftRound={vi.fn(async () => true)} draftYearFilter={null} setDraftYearFilter={vi.fn()}
        games={[]} rbPlays={[]} qbPlays={[]} tePlays={[]} loadPositionPlays={vi.fn()} {...extra}
      />,
    );
  };

  it("opens on Core: the columns read most, position and school under the name, nothing else above the table", () => {
    bare();
    expect(headerLabels()).toEqual(["⠿", "OVR", "Smp", "Name", "PosRk", "PostRk", "Move", "Pre", "Post", "Round", "Dynasty", "Dynasty+", "AE Score", "Games", "Age", "Ht", "Wt"]);
    expect(within(rowFor("Wide One")).getByText("WR · State")).toBeTruthy();
    // The legends, the help lines and the weight sliders wait behind Key and Tools.
    expect(screen.queryByRole("list", { name: "Grade tiers" })).toBeNull();
    expect(screen.queryByRole("slider", { name: "Draft weight" })).toBeNull();
    expect(screen.queryByText(/AE Score true spread:/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Key" }));
    expect(screen.getByRole("list", { name: "Grade tiers" })).toBeTruthy();
    expect(screen.getByText(/AE Score true spread:/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tools" }));
    expect(screen.getByRole("slider", { name: "Draft weight" })).toBeTruthy();
  });

  it("Expanded adds every column, and the choice is remembered", () => {
    const first = bare();
    fireEvent.click(screen.getByRole("button", { name: "Expanded" }));
    expect(headerLabels()).toEqual(expect.arrayContaining(["School", "Snaps", "40", "Role", "SAE", "cSAE"]));
    expect(within(rowFor("Wide One")).queryByText("WR · State")).toBeNull();
    first.unmount();
    render(
      <BigBoard
        prospects={PROSPECTS} loading={false} onSelectProspect={vi.fn()} onUpdateRank={vi.fn()} onUpdateOverallRank={vi.fn()}
        onUpdateGrade={vi.fn()} onUpdateDraftRound={vi.fn(async () => true)} draftYearFilter={null} setDraftYearFilter={vi.fn()}
        games={[]} rbPlays={[]} qbPlays={[]} tePlays={[]} loadPositionPlays={vi.fn()}
      />,
    );
    expect(headerLabels()).toContain("School");
  });

  it("Columns hides a whole band", () => {
    bare();
    fireEvent.click(screen.getByRole("button", { name: "Columns" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Grades" }));
    expect(headerLabels()).not.toContain("Pre");
    expect(headerLabels()).toContain("Dynasty");
    fireEvent.click(screen.getByRole("checkbox", { name: "Grades" }));
    expect(headerLabels()).toContain("Pre");
  });

  it("a name opens his page, without starting a rank or grade edit", () => {
    const onSelectProspect = vi.fn();
    bare({ onSelectProspect });
    fireEvent.click(screen.getByRole("button", { name: "Tight One" }));
    expect(onSelectProspect).toHaveBeenCalledTimes(1);
    expect(onSelectProspect.mock.calls[0][0]).toMatchObject({ id: "te1" });
    expect(screen.queryByTitle("0 removes his rank")).toBeNull();
  });

  it("Post-draft and back keeps the position that was open", () => {
    bare();
    fireEvent.click(screen.getByRole("button", { name: /^TE/ }));
    fireEvent.click(screen.getByRole("button", { name: "Post-draft" }));
    expect(screen.queryByRole("button", { name: "Key" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Board" }));
    expect(screen.getByRole("button", { name: /^TE/ }).getAttribute("aria-pressed")).toBe("true");
    expect(names()).toEqual(["Tight OneTE · State", "Tight TwoTE · State"]);
  });
});

describe("BigBoard PFF columns", () => {
  // Wide One: two charted games, both imported, with a current 2025 aggregate.
  const blankGame = Object.fromEntries(GAME_STAT_KEYS.map((k) => [k, null]));
  const blankSeason = Object.fromEntries(SEASON_STAT_KEYS.map((k) => [k, null]));
  const game = (id: string, pff: number, stats: Partial<PffGameRow>) => ({
    ...blankGame, game_id: id, prospect_id: "wr1", pff_player_id: 1, pff_game_id: pff, season: 2025, week: 1,
    franchise_id: 260, pff_position: "LWR", fetched_at: "", ...stats,
  }) as PffGameRow;
  const season = (ids: number[], stats: Partial<PffSeasonRow>) => ({
    ...blankSeason, prospect_id: "wr1", pff_player_id: 1, season: 2025, pff_game_ids: ids, weeks: [], fetched_at: "", ...stats,
  }) as PffSeasonRow;
  const rows = [game("g1", 10, { routes: 20, rec_yards: 70, targets: 5, receptions: 4, drops: 1 }), game("g2", 11, { routes: 20, rec_yards: 30, targets: 3, receptions: 3, drops: 0 })];
  const current = totalsFor(2, rows, new Map([[2025, season([10, 11], { grade_offense: 81.4, rec_adot: 12.3, team_dropbacks: 50 })]]));
  const stale = totalsFor(3, rows, new Map([[2025, season([10], { grade_offense: 70 })]]));

  it("shows a position tab's key PFF numbers over the charted games, rates from the sums", () => {
    renderBoard(PROSPECTS, undefined, { pffTotals: new Map([["wr1", current]]) });
    fireEvent.click(screen.getByRole("button", { name: /^WR/ }));
    const labels = ["Grade", "YPRR", "TPRR", "Tgt Share", "aDOT", "Drop%"];
    const at = headerLabels().indexOf("Grade");
    expect(headerLabels().slice(at, at + labels.length)).toEqual(labels);
    // YPRR 100 ÷ 40 routes; TPRR 8 ÷ 40; target share 8 ÷ 50 team dropbacks; drops 1 ÷ (7 + 1).
    expect(labels.map((l) => cell("Wide One", l))).toEqual(["81.4", "2.50", "20.0%", "16.0%", "12.3", "12.5%"]);
    expect(cell("Wide Two", "YPRR")).toBe("—");
  });

  it("shows just PFF's grade on the All tab", () => {
    renderBoard(PROSPECTS, undefined, { pffTotals: new Map([["wr1", current]]) });
    expect(headerLabels()).toContain("PFF Grade");
    expect(cell("Wide One", "PFF Grade")).toBe("81.4");
  });

  it("blanks the grade, and says why, while a game link changed since the import", () => {
    renderBoard(PROSPECTS, undefined, { pffTotals: new Map([["wr1", stale]]) });
    fireEvent.click(screen.getByRole("button", { name: /^WR/ }));
    const grade = within(rowFor("Wide One")).getAllByRole("cell")[headerLabels().indexOf("Grade")];
    expect(grade.textContent).toBe("—");
    expect(grade.getAttribute("title")).toMatch(/out of date/);
    expect(cell("Wide One", "YPRR")).toBe("2.50"); // counts still add up
  });

  it("sorts a PFF column best-first on the first click", () => {
    renderBoard(PROSPECTS, undefined, { pffTotals: new Map([["wr1", current]]) });
    fireEvent.click(screen.getByRole("button", { name: /^WR/ }));
    fireEvent.click(screen.getByRole("columnheader", { name: /^YPRR/ }));
    expect(names()[0]).toBe("Wide One");
  });
});

describe("BigBoard Above Exp columns", () => {
  it("shows every AE metric on the All tab, each row filling only its own position's", () => {
    renderBoard();
    expect(headerLabels().filter((l) => AE_LABELS.includes(l))).toEqual(AE_LABELS);
    //                              AAE     SRAE    SAE     cSAE    TE-SAER TE-SAEB
    expect(aeRow("Wide One")).toEqual(["", "", "+8.8", "+6.1", "", ""]);
    expect(aeRow("Quarter One")).toEqual(["+3.5", "", "", "", "", ""]);
    expect(aeRow("Running One")).toEqual(["", "-2.0", "", "", "", ""]);
    expect(aeRow("Tight One")).toEqual(["", "", "", "", "+4.2", "-1.1"]);
  });

  it("shows — only where a metric applies but is under its sample floor", () => {
    renderBoard();
    expect(aeRow("Wide Two")).toEqual(["", "", "-0.4", "—", "", ""]);
    expect(aeRow("Tight Two")).toEqual(["", "", "", "", "—", "—"]);
  });

  it("narrows to the tab's own metrics on a position tab", () => {
    renderBoard();
    fireEvent.click(screen.getByRole("button", { name: /^TE/ }));
    expect(headerLabels().filter((l) => AE_LABELS.includes(l))).toEqual(["TE-SAER", "TE-SAEB"]);
    fireEvent.click(screen.getByRole("button", { name: /^WR/ }));
    expect(headerLabels().filter((l) => AE_LABELS.includes(l))).toEqual(["SAE", "cSAE"]);
  });

  it("adds the QB breakdown to the QB tab, under its own header band", () => {
    renderBoard();
    fireEvent.click(screen.getByRole("button", { name: /^QB/ }));
    const cols = ["AAE", "Outside", "Inside", "Deep", "Intermediate", "Short"];
    const at = headerLabels().indexOf("AAE");
    expect(headerLabels().slice(at, at + cols.length)).toEqual(cols);
    expect(within(screen.getAllByRole("row")[0]).getAllByRole("columnheader").slice(-4).map((h) => h.textContent))
      .toEqual(["Above Exp", "AAE Breakdown", "PFF (charted games)", "QB Style"]);
    expect(cols.map((l) => cell("Quarter One", l))).toEqual(["+3.5", "+1.5", "+7.2", "—", "-3.0", "+2.0"]);
    // The style band: middle of the field (PFF full seasons) and reads (charted); none loaded here.
    expect(headerLabels().slice(-3)).toEqual(["Mid 10+", "Reads", "Held 2.5s+"]);
    expect(cell("Quarter One", "Mid 10+")).toBe("—");
  });

  it("adds the RB breakdown to the RB tab", () => {
    renderBoard();
    fireEvent.click(screen.getByRole("button", { name: /^RB/ }));
    const cols = ["SRAE", "Outside", "Inside", "Zone", "Man Gap"];
    const at = headerLabels().indexOf("SRAE");
    expect(headerLabels().slice(at, at + cols.length)).toEqual(cols);
    expect(cols.map((l) => cell("Running One", l))).toEqual(["-2.0", "+4.0", "-5.5", "—", "+0.4"]);
  });

  it("keeps breakdowns off the All tab", () => {
    renderBoard();
    for (const l of ["Outside", "Inside", "Deep", "Zone", "Man Gap"]) expect(headerLabels()).not.toContain(l);
  });

  it("sorts an AE column best-first on the first click, other positions sinking both ways", () => {
    renderBoard();
    const others = ["Quarter One", "Running One", "Tight One", "Tight Two"];
    fireEvent.click(screen.getByRole("columnheader", { name: "SAE" }));
    expect(names().slice(0, 2)).toEqual(["Wide One", "Wide Two"]);
    expect(names().slice(2)).toEqual(others);
    fireEvent.click(screen.getByRole("columnheader", { name: /^SAE/ }));
    expect(names().slice(0, 2)).toEqual(["Wide Two", "Wide One"]);
    expect(names().slice(2)).toEqual(others);
  });

  it("shows the grade tier legend and colours a grade by its tier", () => {
    renderBoard();
    const legend = screen.getByRole("list", { name: "Grade tiers" });
    expect(within(legend).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Generational95+", "Cornerstone90–94.9", "Star85–89.9", "Starter80–84.9",
      "Rotational75–79.9", "Depth70–74.9", "Practice Squad65–69.9", "CFLUnder 65",
    ]);
    const grade = screen.getByText("92.4");
    expect(grade.className).toContain("text-hue-violet");
    expect(grade.getAttribute("title")).toBe("Cornerstone (90–94.9)");
  });

  it("sinks an under-floor value below every real one", () => {
    renderBoard();
    fireEvent.click(screen.getByRole("columnheader", { name: "cSAE" }));
    expect(names()[0]).toBe("Wide One");
    expect(names().indexOf("Wide Two")).toBeGreaterThan(0);
  });
});

describe("BigBoard AE Score", () => {
  // Ten more QBs, enough for QB to join the score (qb1 makes eleven).
  const POOL = Array.from({ length: 10 }, (_, i) => prospect(`pq${i}`, `Pool QB ${i}`, "QB", 10 + i));
  const scoreOf = (name: string) => cell(name, "AE Score");
  const scoreCell = (name: string) => within(rowFor(name)).getAllByRole("cell")[headerLabels().indexOf("AE Score")];

  it("sits in its own Composite band after the grades and the round, on every tab", () => {
    renderBoard();
    const labels = headerLabels();
    // R18's order: the grades, the round and the three scores first, then the counts and the bio.
    expect(labels.indexOf("Dynasty")).toBe(labels.indexOf("Round") + 1);
    expect(labels.slice(labels.indexOf("Dynasty"), labels.indexOf("Dynasty") + 3)).toEqual(["Dynasty", "Dynasty+", "AE Score"]);
    expect(labels.indexOf("Games")).toBe(labels.indexOf("AE Score") + 1);
    expect(labels.indexOf("40")).toBe(labels.indexOf("Wt") + 1);
    expect(labels.indexOf("Role")).toBe(labels.indexOf("40") + 1);
    expect(labels.indexOf("AAE")).toBe(labels.indexOf("Role") + 1);
    expect(within(screen.getAllByRole("row")[0]).getAllByRole("columnheader").map((h) => h.textContent))
      .toContain("Composite");
    fireEvent.click(screen.getByRole("button", { name: /^TE/ }));
    expect(headerLabels()).toContain("AE Score");
  });

  it("shows — and says why while a position has too few charted prospects", () => {
    renderBoard();
    expect(scoreOf("Quarter One")).toBe("—");
    expect(scoreCell("Quarter One").getAttribute("title")).toBe("QBs join the AE Score once 10 clear the AAE sample floor (1 now)");
    expect(screen.getByText(/AE Score true spread:/).textContent).toContain("TE joins at 10 (1 now)");
  });

  it("scores a position once it has the pool, and explains the number", () => {
    renderBoard([...PROSPECTS, ...POOL]);
    const score = scoreOf("Quarter One")!;
    expect(score).toMatch(/^\+0\.\d\d$/);
    const title = scoreCell("Quarter One").getAttribute("title")!;
    expect(title.split("\n")[0]).toBe(`${score} true-talent SDs vs the average charted QB`);
    expect(title).toContain("AAE +3.5 on 50 throws");
    expect(screen.getByText(/AE Score true spread:/).textContent).toMatch(/QB ±\d+\.\d pts \(11\)/);
    // Other positions are still short of the pool.
    expect(scoreOf("Running One")).toBe("—");
  });

  it("keeps a full pool out, and says so, when its spread is all noise", () => {
    NOISE.variance = 400; // ±20 pts each: the pool's ±6 is nothing but noise
    renderBoard([...PROSPECTS, ...POOL]);
    expect(scoreOf("Quarter One")).toBe("—");
    expect(scoreCell("Quarter One").getAttribute("title"))
      .toBe("QBs are out of the AE Score: their AAEs don't spread more than sample noise yet");
    expect(screen.getByText(/AE Score true spread:/).textContent).toContain("QB out, no spread beyond noise (11)");
  });

  it("sorts best-first on the first click, unscored rows sinking", () => {
    renderBoard([...PROSPECTS, ...POOL]);
    fireEvent.click(screen.getByRole("columnheader", { name: "AE Score" }));
    const order = names();
    expect(order[0]).toBe("Pool QB 9"); // +12
    expect(order.slice(0, 11).every((n) => n!.startsWith("Pool QB") || n === "Quarter One")).toBe(true);
    expect(order.indexOf("Pool QB 0")).toBe(10); // -9, last of the scored
  });
});

describe("BigBoard sample dot", () => {
  // The stubs chart 50 plays on every QB / RB / TE sample: 50 of 180 throws
  // (27%), 50 of 100 runs (50%), 50 of 140 TE routes (35%). WRs carry their
  // own route counts, against 155 (160 until 2026-12-22): half from 77.5, a quarter from 38.75.
  const smp = (ae: number, n: number) => ({ ae, n, variance: 4 });
  const WRS = [
    prospect("wf", "Wide Full", "WR", 7, { sae_sample: smp(1, 155) }),
    prospect("wh", "Wide Half", "WR", 8, { sae_sample: smp(1, 80) }),
    prospect("wq", "Wide Quarter", "WR", 9, { sae_sample: smp(1, 39) }),
    prospect("wl", "Wide Low", "WR", 10, { sae_sample: smp(1, 38) }),
  ];
  const dot = (name: string) => within(rowFor(name)).getAllByRole("cell")[headerLabels().indexOf("Smp")];
  const tier = (name: string) => within(dot(name)).getByRole("img").getAttribute("aria-label");

  it("sits between the rank and the name on every tab", () => {
    renderBoard();
    expect(headerLabels().slice(1, 4)).toEqual(["OVR", "Smp", "Name"]);
    for (const tab of ["QB", "RB", "WR", "TE"]) {
      fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${tab}`) }));
      expect(headerLabels().slice(1, 4)).toEqual(["POS", "Smp", "Name"]);
    }
  });

  it("colours each prospect by his share of a full sample, with the count in the tooltip", () => {
    renderBoard([...PROSPECTS, ...WRS]);
    expect(tier("Wide Full")).toBe("Sample: Full");
    expect(dot("Wide Full").getAttribute("title")).toBe("Sample full: 155 routes (full at 155)");
    expect(tier("Wide Half")).toBe("Sample: 50–99.9%");
    expect(dot("Wide Half").getAttribute("title")).toBe("Sample 51% of full: 80 of 155 routes");
    expect(tier("Wide Quarter")).toBe("Sample: 25–49.9%");
    expect(tier("Wide Low")).toBe("Sample: Under 25%");
    expect(tier("Wide Two")).toBe("Sample: Under 25%");
    expect(dot("Wide Two").getAttribute("title")).toBe("Sample 0% of full: under the SAE sample floor (full at 155 routes)");
    expect(tier("Quarter One")).toBe("Sample: 25–49.9%");
    expect(dot("Quarter One").getAttribute("title")).toBe("Sample 27% of full: 50 of 180 throws");
    expect(dot("Running One").getAttribute("title")).toBe("Sample 50% of full: 50 of 100 runs");
    expect(dot("Tight One").getAttribute("title")).toBe("Sample 35% of full: 50 of 140 routes");
  });

  it("explains the full samples in the header and the legend", () => {
    renderBoard();
    expect(screen.getByRole("columnheader", { name: "Smp" }).getAttribute("title"))
      .toContain("Full: QB 180 throws · RB 100 runs · WR 155 routes · TE 140 routes.");
    const legend = screen.getByRole("list", { name: "Sample size" });
    expect(within(legend).getAllByRole("listitem").map((li) => li.textContent))
      .toEqual(["Full", "50–99.9%", "25–49.9%", "Under 25%"]);
  });

  it("sorts fullest-first on the first click", () => {
    renderBoard([...PROSPECTS, ...WRS]);
    fireEvent.click(screen.getByRole("columnheader", { name: "Smp" }));
    // Wide Half (80 of 155, 51.6%) and Running One (50 of 100) come next, in either order.
    const top = names().slice(0, 4);
    expect(top[0]).toBe("Wide Full");
    expect([...top.slice(1, 3)].sort()).toEqual(["Running One", "Wide Half"]);
    expect(top[3]).toBe("Tight One");
  });
});

describe("BigBoard charted counts", () => {
  const COUNTED = [
    prospect("wr1", "Wide One", "WR", 1, { total_snaps: 90, total_routes: 75 }),
    prospect("qb1", "Quarter One", "QB", 2),
    prospect("rb1", "Running One", "RB", 3),
    prospect("te1", "Tight One", "TE", 4),
  ];
  const games = [
    { id: "gw", prospect_id: "wr1" }, { id: "gq1", prospect_id: "qb1" }, { id: "gq2", prospect_id: "qb1" },
    { id: "gr", prospect_id: "rb1" }, { id: "gt", prospect_id: "te1" },
  ] as ComponentProps<typeof BigBoard>["games"];
  const plays = {
    qbPlays: [
      { game_id: "gq1", play_type: "pass", timing: "first_option" }, { game_id: "gq1", play_type: "pass", timing: "sack" },
      { game_id: "gq2", play_type: "run", timing: null },
    ] as ComponentProps<typeof BigBoard>["qbPlays"],
    rbPlays: [
      { game_id: "gr", run_type: "inside_zone" }, { game_id: "gr", run_type: "outside_zone" },
      { game_id: "gr", run_type: "pass_block" },
    ] as ComponentProps<typeof BigBoard>["rbPlays"],
    tePlays: [{ game_id: "gt", play_type: "route_run" }, { game_id: "gt", play_type: "run_block" }] as ComponentProps<typeof BigBoard>["tePlays"],
  };
  const counts = (name: string) => ["Games", "Snaps", "Thr/Run/Rt"].map((l) => cell(name, l));

  it("sits right after the three scores on every tab, under its own band", () => {
    renderBoard();
    const around = () => { const labels = headerLabels(); const at = labels.indexOf("Games"); return labels.slice(at - 1, at + 3); };
    expect(around()).toEqual(["AE Score", "Games", "Snaps", "Thr/Run/Rt"]);
    expect(within(screen.getAllByRole("row")[0]).getAllByRole("columnheader").map((h) => h.textContent)).toContain("Charted");
    for (const [tab, label] of [["QB", "Throws"], ["RB", "Runs"], ["WR", "Routes"], ["TE", "Routes"]]) {
      fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${tab}`) }));
      expect(around()).toEqual(["AE Score", "Games", "Snaps", label]);
    }
  });

  it("counts each position's own plays: QB throws, RB runs, WR / TE routes", () => {
    renderBoard(COUNTED, undefined, { games, ...plays, scoresReady: true });
    expect(counts("Wide One")).toEqual(["1", "90", "75"]);
    expect(counts("Quarter One")).toEqual(["2", "3", "1"]);
    expect(counts("Running One")).toEqual(["1", "3", "2"]);
    expect(counts("Tight One")).toEqual(["1", "2", "1"]);
    const plays3 = within(rowFor("Running One")).getAllByRole("cell")[headerLabels().indexOf("Thr/Run/Rt")];
    expect(plays3.getAttribute("title")).toBe("2 runs");
  });

  it("waits for the QB / RB / TE plays before counting their snaps", () => {
    renderBoard(COUNTED, undefined, { games, ...plays, scoresReady: false });
    expect(counts("Quarter One")).toEqual(["2", "…", "…"]);
    expect(counts("Wide One")).toEqual(["1", "90", "75"]);
  });

  it("sorts most first on the first click", () => {
    renderBoard(COUNTED, undefined, { games, ...plays, scoresReady: true });
    fireEvent.click(screen.getByRole("columnheader", { name: "Snaps" }));
    expect(names()).toEqual(["Wide One", "Quarter One", "Running One", "Tight One"]);
    fireEvent.click(screen.getByRole("columnheader", { name: /^Snaps/ }));
    expect(names()[0]).toBe("Tight One");
  });
});

describe("BigBoard NFL draft round", () => {
  const roundSelect = (name: string) => screen.getByRole("combobox", { name: `NFL draft round for ${name}` }) as HTMLSelectElement;

  it("reads the saved round, labels 8 as Undrafted, and saves a change", () => {
    const save = vi.fn(async () => true);
    renderBoard([
      prospect("a", "Rd One", "WR", 1, { draft_round: 1 }),
      prospect("b", "No Pick", "WR", 2, { draft_round: 8 }),
      prospect("c", "Not Yet", "WR", 3),
    ], save);
    expect(roundSelect("Rd One").value).toBe("1");
    expect(roundSelect("No Pick").selectedOptions[0].textContent).toBe("Undrafted");
    expect(within(roundSelect("Not Yet")).getAllByRole("option").map((o) => o.textContent))
      .toEqual(["—", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "Undrafted"]);
    fireEvent.change(roundSelect("Not Yet"), { target: { value: "8" } });
    expect(save).toHaveBeenCalledWith("c", 8);
    fireEvent.change(roundSelect("Rd One"), { target: { value: "" } });
    expect(save).toHaveBeenCalledWith("a", null);
  });

  it("moves rounds kept in this browser into the database once, never over a saved one", async () => {
    localStorage.setItem("nflDraftRound", JSON.stringify({ a: 3, b: 5, gone: 2 }));
    const save = vi.fn(async () => true);
    renderBoard([
      prospect("a", "Local Only", "WR", 1),
      prospect("b", "Saved Already", "WR", 2, { draft_round: 1 }),
    ], save);
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledWith("a", 3);
    await vi.waitFor(() => expect(JSON.parse(localStorage.getItem("nflDraftRound")!)).toEqual({}));
  });

  it("keeps a local round whose database write failed", async () => {
    localStorage.setItem("nflDraftRound", JSON.stringify({ a: 3 }));
    const save = vi.fn(async () => false);
    renderBoard([prospect("a", "Local Only", "WR", 1)], save);
    await vi.waitFor(() => expect(JSON.parse(localStorage.getItem("nflDraftRound")!)).toEqual({ a: 3 }));
  });
});

describe("BigBoard ages", () => {
  it("shows an exact age from the birthday and a ~estimate from the HS class", () => {
    HS_CLASS["Est Age"] = 2023;
    renderBoard([
      prospect("a", "Has Bday", "WR", 1, { birthday: "2004-01-15" }),
      prospect("b", "Est Age", "WR", 2),
      prospect("c", "No Age", "WR", 3),
    ]);
    expect(cell("Has Bday", "Age")).toMatch(/^\d\d$/);
    expect(cell("Est Age", "Age")).toMatch(/^~\d\d$/);
    expect(cell("No Age", "Age")).toBe("—");
  });
});

describe("BigBoard 40 column", () => {
  it("shows the time (PD for a pro day) and sorts fastest first on the combine's scale", () => {
    renderBoard([
      prospect("a", "Combine Fast", "RB", 1, { forty_time: 4.5, forty_source: "combine" }),
      prospect("b", "Pro Day", "RB", 2, { forty_time: 4.47, forty_source: "pro_day" }),
      prospect("c", "No Time", "RB", 3),
      prospect("d", "Combine Slow", "WR", 4, { forty_time: 4.61, forty_source: "combine" }),
    ]);
    expect(cell("Combine Fast", "40")).toBe("4.50");
    expect(cell("Pro Day", "40")).toBe("4.47 PD");
    expect(cell("No Time", "40")).toBe("—");
    expect(within(rowFor("Pro Day")).getAllByRole("cell")[headerLabels().indexOf("40")].getAttribute("title"))
      .toBe("Pro day (hand-timed): 4.52 on the combine's scale");
    fireEvent.click(screen.getByRole("columnheader", { name: "40" }));
    // 4.47 PD reads 4.52, behind the 4.50 at the combine; no time sinks.
    expect(names()).toEqual(["Combine Fast", "Pro Day", "Combine Slow", "No Time"]);
  });

  it("shows a projection greyed with ~ where there's no real 40, and sorts it in", () => {
    renderBoard([
      prospect("a", "Real Time", "RB", 1, { forty_time: 4.55, forty_source: "combine", forty_projected: 4.4, forty_projected_from: "WalterFootball" }),
      prospect("b", "Projected Only", "RB", 2, { forty_projected: 4.5, forty_projected_from: "WalterFootball" }),
    ]);
    expect(cell("Real Time", "40")).toBe("4.55");
    expect(cell("Projected Only", "40")).toBe("~4.50");
    const projected = within(rowFor("Projected Only")).getAllByRole("cell")[headerLabels().indexOf("40")];
    expect(projected.getAttribute("title")).toMatch(/^Projected by WalterFootball: shown only/);
    expect(projected.className).toMatch(/italic/);
    fireEvent.click(screen.getByRole("columnheader", { name: "40" }));
    expect(names()).toEqual(["Projected Only", "Real Time"]);
  });

  it("has a Speed slider beside the others", () => {
    renderBoard();
    expect(screen.getByRole("slider", { name: "Speed weight" })).toBeTruthy();
  });
});

describe("BigBoard Dynasty Score", () => {
  const POOL = Array.from({ length: 10 }, (_, i) => prospect(`pq${i}`, `Pool QB ${i}`, "QB", 10 + i));
  const scoreCellOf = (name: string, label: string) =>
    within(rowFor(name)).getAllByRole("cell")[headerLabels().indexOf(label)];
  // Quarter One's class (2027) isn't drafted yet. No QB pre-draft discount since 2026-12-09: his whole AE Score
  // counts in Dynasty, and Dynasty+ builds on that Dynasty Score.
  const qbDynasty = () => {
    const ae = Number(cell("Quarter One", "AE Score"));
    return { ae, dyn: Number(cell("Quarter One", "Dynasty")), full: Number(cell("Quarter One", "Dynasty")) };
  };
  // Three cells read at 2 decimals: allow their rounding (the dock takes half the gap between two of them, so half as much again).
  const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(0.0161);
  // Dynasty+ with no landing pieces: his tape, his capital at the Draft slider's weight, and the Gap slider's share of the gap between them off.
  const plusOf = (tape: number, capital: number, w: { draft: number; gap: number } = DEFAULT_DYNASTY_WEIGHTS) => plusBeforeLanding(tape, capital, w);

  it("needs an AE Score, and Plus also needs the draft round", () => {
    renderBoard([...PROSPECTS, ...POOL]);
    expect(cell("Running One", "Dynasty")).toBe("—"); // RB pool too small for an AE Score
    expect(cell("Quarter One", "Dynasty")).toMatch(/^[+-]\d\.\d\d$/);
    expect(cell("Quarter One", "Dynasty+")).toBe("—");
    expect(scoreCellOf("Quarter One", "Dynasty+").getAttribute("title")).toBe("Set the NFL draft round, or upload the consensus big board (Consensus board above), to see Dynasty Score Plus");
  });

  // Stage 6 of the 2026-11-26 scouting plan (migration 109).
  const AT = "2026-11-27T18:00:00Z";
  const onConsensus = (id: string, rank: number | null) => (p: ProspectWithStats) =>
    p.id === id ? { ...p, consensus_rank: rank, consensus_class: 2027, consensus_at: AT } : p;

  it("projects Dynasty+ from the consensus rank before a round is set, marked P", () => {
    renderBoard([...PROSPECTS.map(onConsensus("qb1", 12)), ...POOL]);
    const { full } = qbDynasty();
    const text = cell("Quarter One", "Dynasty+")!;
    expect(text).toMatch(/^[+-]\d\.\d\dP$/);
    near(Number(text.slice(0, -1)), plusOf(full, projectedCapital(12, "QB")));
    const title = scoreCellOf("Quarter One", "Dynasty+").getAttribute("title")!;
    // The tape-vs-draft dock (the user, 2026-12-07), under the capital it is measured against.
    expect(title).toMatch(/\nTape vs draft: his tape [+−]\d\.\d\d and his draft capital \+\d\.\d\d are \d\.\d\d apart, and 50% of that comes off \(Gap slider\) → −\d\.\d\d\nCapital only/);
    expect(title).not.toContain("QB pre-draft");
    expect(title).toMatch(/Projected: consensus #12 \(Nov 2\d, 2026\), picks 9–15 averaged, on the QB scale → \+/);
    expect(title).toContain("Capital only: the landing spot waits for his real pick");
    expect(title).toMatch(/= Dynasty\+ [+-]\d\.\d\d \(projected\)$/);
    expect(screen.getByText(/Dynasty\+ P = projected from the consensus board/)).toBeTruthy();
  });

  // Stage W1 of the 2026-12-12 plan (migration 139): every upload kept.
  it("marks a projected Dynasty+ whose consensus rank rose past the picks it was averaged over", () => {
    const uploads = [
      { id: "u1", classYear: 2027, at: "2026-11-05T18:00:00Z", fileName: null, ranks: new Map([["qb1", 20], ["wr1", 6]]), rows: null },
      { id: "u2", classYear: 2027, at: AT, fileName: "nov27.csv", ranks: new Map([["qb1", 12], ["wr1", 5]]), rows: [] },
    ];
    renderBoard([...PROSPECTS.map(onConsensus("qb1", 12)).map(onConsensus("wr1", 5)), ...POOL], undefined,
      { consensusUploads: { status: "ready", uploads, remove: vi.fn(async () => null) } });
    // #20 → #12: the old rank was averaged over picks 15–25.
    expect(cell("Quarter One", "Dynasty+")).toMatch(/^[+-]\d\.\d\dP▲$/);
    const title = scoreCellOf("Quarter One", "Dynasty+").getAttribute("title")!;
    expect(title).toMatch(/\nConsensus: #20 Nov 5 → #12 Nov 2\d\nSince the last upload: ▲8 since Nov 5 \(was #20\)\n/);
    // #6 → #5 is inside picks 5–7: the trail is in the tooltip, no mark on the cell.
    expect(cell("Wide One", "Dynasty+")).not.toMatch(/[▲▼]/);
    expect(screen.getByText(/▲ ▼ = his consensus rank moved past the picks it was averaged over since the last upload/)).toBeTruthy();
  });

  it("a real round replaces the projection", () => {
    renderBoard([...PROSPECTS.map(onConsensus("qb1", 12)).map((p) => (p.id === "qb1" ? { ...p, draft_round: 1, draft_pick: 3 } : p)), ...POOL]);
    expect(cell("Quarter One", "Dynasty+")).toMatch(/^[+-]\d\.\d\d$/);
    expect(scoreCellOf("Quarter One", "Dynasty+").getAttribute("title")).toContain("Drafted: 1st round, pick 3");
  });

  // Stage 4 of the 2026-11-27 positional value plan (the user's H-1 call).
  it("reads a player his class's consensus upload doesn't name as undrafted, marked NC", () => {
    renderBoard([...PROSPECTS.map(onConsensus("qb1", null)).map(onConsensus("wr1", 5)), ...POOL]);
    const { full } = qbDynasty();
    const text = cell("Quarter One", "Dynasty+")!;
    expect(text).toMatch(/^[+-]\d\.\d\dNC$/);
    near(Number(text.slice(0, -2)), plusOf(full, NOT_ON_CONSENSUS_CAPITAL));
    const title = scoreCellOf("Quarter One", "Dynasty+").getAttribute("title")!;
    expect(title).not.toContain("QB pre-draft");
    expect(title).toMatch(/NC: not on the consensus big board of Nov 2\d, 2026: projected undrafted → -2\.00/);
    expect(title).toMatch(/= Dynasty\+ [+-]\d\.\d\d \(projected undrafted\)$/);
    // A 2027 pool QB the upload never saw (added since): not checked, so no Dynasty+.
    expect(cell("Pool QB 0", "Dynasty+")).toBe("NC? not checked against the consensus board");
    expect(scoreCellOf("Pool QB 0", "Dynasty+").getAttribute("title")).toMatch(/^Not checked against the consensus board: he joined the 2027 class after the upload/);
    expect(screen.getByText(/NC = not on it, projected undrafted/)).toBeTruthy();
  });

  it("adds age and draft capital, and explains each piece", () => {
    renderBoard([...PROSPECTS.map((p) => (p.id === "qb1" ? { ...p, draft_round: 1, birthday: "2005-06-01" } : p)), ...POOL]);
    const { ae, dyn, full } = qbDynasty();
    const plus = Number(cell("Quarter One", "Dynasty+"));
    // 22.25 as a rookie: a hair under the typical 22-year-old's window → small minus.
    expect(full).toBeLessThan(ae);
    expect(full).toBeGreaterThan(ae - 0.1);
    // No pre-draft discount: Dynasty is his AE Score and his age, nothing else here.
    near(dyn, full);
    // A QB's round 1 with no pick is his tapered curve's average (qbRoundAverage(1) ≈ 0.585), ×2.
    near(plus, plusOf(full, 0.5854));
    const title = scoreCellOf("Quarter One", "Dynasty+").getAttribute("title")!;
    expect(title).toContain("AE Score ");
    expect(title).toContain("Age 22.3 as a rookie");
    expect(title).not.toContain("QB pre-draft");
    expect(title).toContain("Drafted: 1st round (no pick set, the round's average), on the QB scale (QBs fall faster after the top 5 picks) → +1.17");
  });

  it("reads draft capital from the overall pick once one is set", () => {
    renderBoard([...PROSPECTS.map((p) => (p.id === "qb1" ? { ...p, draft_round: 1, draft_pick: 3, birthday: "2005-06-01" } : p)), ...POOL]);
    const { full } = qbDynasty();
    const plus = Number(cell("Quarter One", "Dynasty+"));
    // Pick 3 sits above the 1st round's middle: 1.0 + 13.5 × 0.0125 = 1.16875, × 2.
    near(plus, plusOf(full, 1.16875));
    expect(scoreCellOf("Quarter One", "Dynasty+").getAttribute("title")).toContain("Drafted: 1st round, pick 3 → +2.34");
  });

  it("re-weights from the sliders", () => {
    renderBoard([...PROSPECTS.map((p) => (p.id === "qb1" ? { ...p, draft_round: 8 } : p)), ...POOL]);
    const { full } = qbDynasty();
    near(Number(cell("Quarter One", "Dynasty+")), plusOf(full, -1)); // Undrafted −2.00 at 2×, less half the gap to his tape
    fireEvent.change(screen.getByRole("slider", { name: "Draft weight" }), { target: { value: "0.5" } });
    near(Number(cell("Quarter One", "Dynasty+")), plusOf(full, -1, { draft: 0.5, gap: 0.5 }));
    expect(JSON.parse(localStorage.getItem("dynastyScoreWeights")!)).toMatchObject({ draft: 0.5 });
  });

  // The user, 2026-12-07: a player ranks high on Dynasty+ only when his tape and his draft capital agree.
  it("has a Gap slider that stops at 1, defaults to half, and at 0 leaves the plain sum", () => {
    renderBoard([...PROSPECTS.map((p) => (p.id === "qb1" ? { ...p, draft_round: 8 } : p)), ...POOL]);
    const gap = screen.getByRole("slider", { name: "Gap weight" }) as HTMLInputElement;
    expect([gap.min, gap.max, gap.value]).toEqual(["0", "1", "0.5"]);
    expect((screen.getByRole("slider", { name: "Draft weight" }) as HTMLInputElement).max).toBe("3");
    const { full } = qbDynasty();
    expect(scoreCellOf("Quarter One", "Dynasty+").getAttribute("title")).toContain("Tape vs draft: ");
    fireEvent.change(gap, { target: { value: "0" } });
    near(Number(cell("Quarter One", "Dynasty+")), full - 2);
    expect(scoreCellOf("Quarter One", "Dynasty+").getAttribute("title")).not.toContain("Tape vs draft");
    fireEvent.change(gap, { target: { value: "1" } });
    near(Number(cell("Quarter One", "Dynasty+")), 2 * Math.min(full, -2)); // only the lower read counts, twice
    expect(JSON.parse(localStorage.getItem("dynastyScoreWeights")!)).toMatchObject({ gap: 1 });
  });

  it("sorts best-first on the first click", () => {
    renderBoard([...PROSPECTS, ...POOL]);
    fireEvent.click(screen.getByRole("columnheader", { name: "Dynasty" }));
    expect(names()[0]).toBe("Pool QB 9");
  });
});

// The user, 2026-12-07: "a post draft rank ... looks at dynasty+ and comes up with that rank on its own", set beside
// the rank he holds now and sortable both ways.
describe("BigBoard post-draft rank", () => {
  // Before the 2027 draft: its class reads PostRk (after it ends, PreRk; see the next describe).
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-08T12:00:00Z")); });
  afterEach(() => { vi.useRealTimers(); });
  const AT = "2026-11-27T18:00:00Z";
  const POOL = Array.from({ length: 10 }, (_, i) => prospect(`pq${i}`, `Pool QB ${i}`, "QB", 10 + i));
  // Every QB on the consensus board at the same rank, so each has a (projected) Dynasty+.
  const BOARD = [...PROSPECTS, ...POOL].map((p) =>
    p.position === "QB" ? { ...p, consensus_rank: 50, consensus_class: 2027, consensus_at: AT } : p);
  const qbs = () => names().filter((n) => /^(Quarter|Pool)/.test(n!)) as string[];
  const byPlus = () => [...qbs()].sort((a, b) => parseFloat(cell(b, "Dynasty+")!) - parseFloat(cell(a, "Dynasty+")!));
  const moveText = (d: number) => (d > 0 ? `▲${d}` : d < 0 ? `▼${-d}` : "=");

  it("ranks the class by Dynasty+ and shows the move from OVR", () => {
    renderBoard(BOARD);
    const order = byPlus();
    expect(order).toHaveLength(11);
    order.forEach((n, i) => {
      expect(cell(n, "PostRk")).toBe(`#${i + 1}`);
      expect(cell(n, "Move")).toBe(moveText(Number(cell(n, "OVR")!.slice(1)) - (i + 1)));
    });
    // No Dynasty+, no post-draft rank and no move.
    expect(cell("Wide One", "PostRk")).toBe("—");
    expect(cell("Wide One", "Move")).toBe("—");
  });

  it("sorts on PostRk (those without one last either way) and on Move, biggest climb first", () => {
    renderBoard(BOARD);
    const order = byPlus();
    fireEvent.click(screen.getByRole("columnheader", { name: "PostRk" }));
    expect(names().slice(0, order.length)).toEqual(order);
    fireEvent.click(screen.getByRole("columnheader", { name: "PostRk↑" }));
    expect(names().slice(0, order.length)).toEqual([...order].reverse());
    fireEvent.click(screen.getByRole("columnheader", { name: "Move" }));
    const moves = names().slice(0, order.length).map((n) => {
      const t = cell(n!, "Move")!;
      return t === "=" ? 0 : (t[0] === "▲" ? 1 : -1) * Number(t.slice(1));
    });
    expect(moves).toEqual([...moves].sort((a, b) => b - a));
    expect(moves[0]).toBeGreaterThan(0);
    // Back to the rank he holds now in one click.
    fireEvent.click(screen.getByRole("columnheader", { name: "OVR" }));
    expect(names()[0]).toBe("Wide One");
  });

  it("ranks within the position on a position tab", () => {
    renderBoard(BOARD);
    fireEvent.click(screen.getByRole("button", { name: /^QB/ }));
    const order = byPlus();
    order.forEach((n, i) => expect(cell(n, "PostRk")).toBe(`#${i + 1}`));
    expect(screen.getByRole("columnheader", { name: "PostRk" }).getAttribute("title")).toContain("among his class's QBs");
  });
});

// The user, 2026-12-08: "the PostRk should be PostRk before the Draft starts and then PreRank after the draft ends".
describe("BigBoard pre-draft rank after the draft", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-08T12:00:00Z")); });
  afterEach(() => { vi.useRealTimers(); });
  // A drafted class (2026) with the rank each held at round 1, beside an undrafted one (2027).
  const drafted = (id: string, name: string, rank: number, ovr: number | null) =>
    prospect(id, name, "WR", rank, { draft_class_year: 2026, draft_record: ovr == null ? null : { ovr, pos_rank: ovr } });
  const BOARD = [...PROSPECTS, drafted("d1", "Drafted One", 1, 4), drafted("d2", "Drafted Two", 2, 1), drafted("d3", "Drafted Three", 3, null)];

  it("reads PreRk for a drafted class, and Move as PreRk less the rank now", () => {
    renderBoard(BOARD, undefined, { draftYearFilter: 2026 });
    expect(headerLabels()).toContain("PreRk");
    expect(headerLabels()).not.toContain("PostRk");
    expect(cell("Drafted One", "PreRk")).toBe("#4");
    expect(cell("Drafted One", "Move")).toBe("▲3");
    expect(cell("Drafted Two", "Move")).toBe("▼1");
    // No draft-eve record (a class drafted before it existed): blank.
    expect(cell("Drafted Three", "PreRk")).toBe("—");
    expect(cell("Drafted Three", "Move")).toBe("—");
  });

  it("names the column for both when the board mixes drafted and undrafted classes", () => {
    renderBoard(BOARD);
    expect(headerLabels()).toContain("Post/PreRk");
    expect(screen.getByRole("columnheader", { name: "Post/PreRk" }).getAttribute("title")).toMatch(/PostRk .*PreRk/s);
  });
});

describe("BigBoard saves the draft board's scores", () => {
  const POOL = Array.from({ length: 10 }, (_, i) => prospect(`pq${i}`, `Pool QB ${i}`, "QB", 10 + i));
  const BOARD = [...PROSPECTS.map((p) => (p.id === "qb1" ? { ...p, draft_round: 1 } : p)), ...POOL];
  type SaveFn = (scores: Record<string, BoardScores>) => Promise<boolean>;
  const savesOf = (save: ReturnType<typeof vi.fn<SaveFn>>) => save.mock.calls.map(([scores]) => scores);
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-10-09T12:00:00Z"));
  });
  afterEach(() => { vi.useRealTimers(); });

  it("saves every prospect's Dynasty, Dynasty+ and sample dot in one call once everything has loaded", async () => {
    const save = vi.fn<SaveFn>(async () => true);
    renderBoard(BOARD, undefined, { scoresReady: true, onSaveBoardScores: save });
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(1);
    const [scores] = savesOf(save);
    expect(Object.keys(scores).sort()).toEqual(BOARD.map((p) => p.id).sort());
    const qb = scores.qb1;
    expect(qb.dynasty).toBeCloseTo(Number(cell("Quarter One", "Dynasty")), 2);
    expect(Math.abs(qb.plus! - Number(cell("Quarter One", "Dynasty+")))).toBeLessThan(0.0056); // saved at 3 decimals, shown at 2
    expect(qb.sample).toEqual({ n: 50, share: 0.278, tier: "quarter" }); // 50 of 180 throws
    expect(qb.weights).toEqual({ age: 1, size: 1, draft: 2, gap: 0.5 });
    expect(qb.saved_at).toBe("2026-10-09T12:00:01.000Z");
    // No AE Score (the RB pool is too small): saved with blank Dynasty, for the dot.
    expect(scores.rb1).toMatchObject({ dynasty: null, plus: null, sample: { n: 50, tier: "half" } }); // 50 of 100 runs
  });

  it("waits for the plays, every hub load and the whole 247 index", async () => {
    const save = vi.fn<SaveFn>(async () => true);
    const a = renderBoard(BOARD, undefined, { scoresReady: false, onSaveBoardScores: save });
    await vi.advanceTimersByTimeAsync(2000);
    a.unmount();
    const b = renderBoard(BOARD, undefined, { scoresReady: true, inputsComplete: false, onSaveBoardScores: save });
    await vi.advanceTimersByTimeAsync(2000);
    b.unmount();
    RECRUITS.complete = false;
    renderBoard(BOARD, undefined, { scoresReady: true, onSaveBoardScores: save });
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).not.toHaveBeenCalled();
  });

  it("writes only the rows that changed since the last save", async () => {
    const first = vi.fn<SaveFn>(async () => true);
    const a = renderBoard(BOARD, undefined, { scoresReady: true, onSaveBoardScores: first });
    await vi.advanceTimersByTimeAsync(1000);
    a.unmount();
    const [saved] = savesOf(first);
    // Reloaded with those scores, one of them since moved (a round was set).
    const reloaded = BOARD.map((p) => ({ ...p, board_scores: saved[p.id] }) as ProspectWithStats)
      .map((p) => (p.id === "pq3" ? { ...p, draft_round: 2 } : p));
    const second = vi.fn<SaveFn>(async () => true);
    renderBoard(reloaded, undefined, { scoresReady: true, onSaveBoardScores: second });
    await vi.advanceTimersByTimeAsync(1000);
    expect(second).toHaveBeenCalledTimes(1);
    expect(Object.keys(savesOf(second)[0])).toEqual(["pq3"]);
  });

  it("saves live scores, even in the As of draft view", async () => {
    const lock: AEScoreLock = { score: -0.42, components: [], locked_at: "2026-05-02T00:00:00.000Z" };
    const board = BOARD.map((p) => (p.id === "qb1" ? { ...p, draft_class_year: 2026, ae_score_lock: lock } : p));
    localStorage.setItem("bigBoardScoreView", JSON.stringify("draft"));
    const save = vi.fn<SaveFn>(async () => true);
    renderBoard(board, undefined, { scoresReady: true, onSaveBoardScores: save });
    await vi.advanceTimersByTimeAsync(1000);
    expect(cell("Quarter One", "Dynasty")).toBe("-0.42"); // the screen shows the snapshot
    expect(savesOf(save)[0].qb1.dynasty).not.toBeCloseTo(-0.42, 2); // the draft board gets live
  });

  it("re-saves at the new weights once a slider settles, and saves what's pending on leaving", async () => {
    const save = vi.fn<SaveFn>(async () => true);
    const { unmount } = renderBoard(BOARD, undefined, { scoresReady: true, onSaveBoardScores: save });
    await vi.advanceTimersByTimeAsync(1000);
    fireEvent.change(screen.getByRole("slider", { name: "Draft weight" }), { target: { value: "0.5" } });
    await vi.advanceTimersByTimeAsync(500);
    expect(save).toHaveBeenCalledTimes(1); // still settling
    await vi.advanceTimersByTimeAsync(500);
    expect(save).toHaveBeenCalledTimes(2);
    expect(savesOf(save)[1].qb1.weights).toEqual({ age: 1, size: 1, draft: 0.5, gap: 0.5 });
    // A QB's round-1 average at 0.5×, on his Dynasty, less half the gap between the two.
    const { dynasty, plus } = savesOf(save)[1].qb1;
    expect(Math.abs(plus! - plusBeforeLanding(dynasty!, 0.5854, { draft: 0.5, gap: 0.5 }))).toBeLessThan(0.004);
    // Moved, then left before it settled: saved on the way out.
    fireEvent.change(screen.getByRole("slider", { name: "Draft weight" }), { target: { value: "1" } });
    unmount();
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(3);
    expect(savesOf(save)[2].qb1.weights.draft).toBe(1);
  });

  it("tries a failed save again on the next change", async () => {
    const save = vi.fn<SaveFn>(async () => false);
    const props = {
      loading: false, onSelectProspect: vi.fn(), onUpdateRank: vi.fn(), onUpdateOverallRank: vi.fn(), onUpdateGrade: vi.fn(),
      onUpdateDraftRound: vi.fn(async () => true), draftYearFilter: null, setDraftYearFilter: vi.fn(),
      games: [], rbPlays: [], qbPlays: [], tePlays: [], loadPositionPlays: vi.fn(), scoresReady: true, onSaveBoardScores: save,
    };
    showEveryColumn();
    const { rerender } = render(<BigBoard prospects={BOARD} {...props} />);
    openPanels();
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(1);
    // The same scores again (e.g. the hub reloaded): still unsaved, so they go again.
    rerender(<BigBoard prospects={[...BOARD]} {...props} />);
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(2);
    expect(Object.keys(savesOf(save)[1]).sort()).toEqual(Object.keys(savesOf(save)[0]).sort());
  });
});

describe("BigBoard opponent strength", () => {
  it("says it's waiting on the per-game WR data until it loads", () => {
    renderBoard();
    expect(screen.getByText(/Opponent strength \(scores only\):/).textContent).toContain("migration 058");
  });
});

describe("BigBoard drafted classes", () => {
  const POOL = Array.from({ length: 10 }, (_, i) => prospect(`pq${i}`, `Pool QB ${i}`, "QB", 10 + i));
  const as2026 = (p: ProspectWithStats) => ({ ...p, draft_class_year: 2026 }) as ProspectWithStats;
  afterEach(() => { vi.useRealTimers(); });

  it("scores a rookie's age as of the rookie season, so years later nothing moves", () => {
    const board = [...PROSPECTS.map((p) => (p.id === "qb1" ? { ...p, birthday: "2005-06-01" } : p)), ...POOL];
    vi.useFakeTimers({ toFake: ["Date"] });
    // After his class's draft both times.
    vi.setSystemTime(new Date("2027-10-01T12:00:00Z"));
    const first = renderBoard(board);
    const then = { dyn: cell("Quarter One", "Dynasty"), age: cell("Quarter One", "Age") };
    first.unmount();
    vi.setSystemTime(new Date("2032-10-01T12:00:00Z"));
    renderBoard(board);
    expect(cell("Quarter One", "Dynasty")).toBe(then.dyn);
    expect(Number(cell("Quarter One", "Age"))).toBe(Number(then.age) + 5); // only the display ages
  });

  it("freezes the AE Score of a drafted class once everything has loaded", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-01T12:00:00Z"));
    const lock = vi.fn(async () => true);
    const board = [...PROSPECTS.map((p) => (p.id === "qb1" ? as2026(p) : p)), ...POOL.map((p, i) => (i < 3 ? as2026(p) : p))];
    const { unmount } = renderBoard(board, undefined, { scoresReady: false, onLockAEScore: lock });
    expect(lock).not.toHaveBeenCalled(); // not until the plays and opponent data are in
    unmount();
    renderBoard(board, undefined, { scoresReady: true, onLockAEScore: lock });
    await vi.waitFor(() => expect(lock).toHaveBeenCalledTimes(4));
    const ids = (lock.mock.calls as unknown as [string, AEScoreLock][]).map(([id]) => id).sort();
    expect(ids).toEqual(["pq0", "pq1", "pq2", "qb1"]); // the 2026 class only
    const [, saved] = (lock.mock.calls as unknown as [string, AEScoreLock][]).find(([id]) => id === "qb1")!;
    expect(cell("Quarter One", "AE Score")).toBe(`${saved.score >= 0 ? "+" : ""}${saved.score.toFixed(2)}`);
    expect(saved.components[0]).toMatchObject({ key: "aae", tau: expect.any(Number) });
  });

  it("shows live scores by default, quoting the draft-day snapshot, and the snapshot in As of draft", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-01T12:00:00Z"));
    const saved: AEScoreLock = {
      score: -0.42,
      components: [{ key: "aae", label: "AAE", weight: 1, ae: -2, n: 80, reliability: 0.3, z: -0.42, tau: 2 }],
      locked_at: "2026-09-01T00:00:00.000Z",
    };
    const board = [...PROSPECTS.map((p) => (p.id === "qb1" ? { ...as2026(p), ae_score_lock: saved } : p)), ...POOL];
    renderBoard(board);
    const aeTitle = () => within(rowFor("Quarter One")).getAllByRole("cell")[headerLabels().indexOf("AE Score")].getAttribute("title")!;
    // Live: the current score, with the snapshot quoted.
    const live = cell("Quarter One", "AE Score")!;
    expect(live).toMatch(/^[+-]\d\.\d\d$/);
    expect(live).not.toBe("-0.42");
    expect(aeTitle()).toContain("At draft: -0.42 (locked");
    // As of draft: the snapshot, with a lock, and Dynasty built on it.
    fireEvent.click(screen.getByRole("button", { name: "As of draft" }));
    expect(cell("Quarter One", "AE Score")).toBe("-0.42🔒");
    expect(aeTitle()).toContain("the 2026 class's draft-day score");
    expect(cell("Quarter One", "Dynasty")).toBe("-0.42"); // no birthday or size here: +0
    expect(JSON.parse(localStorage.getItem("bigBoardScoreView")!)).toBe("draft");
    // Back to live.
    fireEvent.click(screen.getByRole("button", { name: "Live" }));
    expect(cell("Quarter One", "AE Score")).toBe(live);
  });
});

describe("BigBoard RB baseline", () => {
  // Ten more RBs, enough for RB to join the score (rb1 makes eleven).
  const AES = [-9, -6, -4, -2, 0, 1, 3, 5, 8, 12];
  const POOL = AES.map((_, i) => prospect(`pr${i}`, `Pool RB ${i}`, "RB", 40 + i));
  afterEach(() => { AES.forEach((_, i) => { delete TABLES.rb[`pr${i}`]; }); });

  it("sets every RB 0.1 lower and says so", () => {
    AES.forEach((ae, i) => { TABLES.rb[`pr${i}`] = ae; });
    renderBoard([...PROSPECTS, ...POOL]);
    const score = cell("Running One", "AE Score")!;
    const title = within(rowFor("Running One")).getAllByRole("cell")[headerLabels().indexOf("AE Score")].getAttribute("title")!;
    expect(title.split("\n")[0]).toBe(`${score} true-talent SDs vs the average charted RB, after the RB baseline`);
    expect(title).toContain("RB baseline: every RB sits 0.1 lower → -0.10");
    expect(title).toContain("taken as real (full at 160 runs)");
  });
});

describe("BigBoard WR alignment", () => {
  // Ten WRs with cSAE and SAE samples (variance 4, 50 routes), enough to score.
  const AES = [-9, -6, -4, -2, 0, 1, 3, 5, 8, 12];
  const wr = (id: string, name: string, ae: number, extra: Partial<ProspectWithStats> = {}) =>
    prospect(id, name, "WR", 30, {
      adj_success_above_exp: ae, core_sae: ae,
      sae_sample: { ae, n: 50, variance: 4 }, core_sae_sample: { ae, n: 50, variance: 4 },
      pct_left: 45, pct_right: 45, pct_slot: 10, ...extra,
    });
  const POOL = AES.map((ae, i) => wr(`pw${i}`, `Pool WR ${i}`, ae));

  it("takes the one-side penalty off the AE Score and says why", () => {
    renderBoard([
      ...POOL,
      wr("bal", "Balanced WR", 3),
      wr("one", "One Side WR", 3, { pct_left: 0, pct_right: 96, pct_slot: 4 }),
      wr("slt", "Slot WR", 3, { pct_left: 2, pct_right: 2, pct_slot: 96 }),
    ]);
    const bal = Number(cell("Balanced WR", "AE Score"));
    expect(Number(cell("One Side WR", "AE Score"))).toBeCloseTo(bal - 0.5, 2);
    expect(Number(cell("Slot WR", "AE Score"))).toBeCloseTo(bal - 0.2, 2);
    // Dynasty builds on it.
    expect(Number(cell("One Side WR", "Dynasty"))).toBeCloseTo(Number(cell("Balanced WR", "Dynasty")) - 0.5, 2);
    const title = within(rowFor("One Side WR")).getAllByRole("cell")[headerLabels().indexOf("AE Score")].getAttribute("title")!;
    expect(title).toContain("after the alignment penalty");
    expect(title).toContain("Alignment: 96% of snaps on the right side → -0.50");
  });
});

describe("BigBoard Role column", () => {
  const match = (role: RoleFit["best"], pct: number) => ({ role, pct, sizeDrop: 0, sizeNote: null, drivers: [], proven: true });
  const FIT: RoleFit = {
    pos: "WR", best: "x", also: ["z"], versatile: true, usedAs: "x", confidence: "high",
    sample: { n: 240, unit: "routes" }, skillOnly: false, features: {},
    matches: [match("x", 82), match("z", 79), match("slot", 55), match("gadget", 40)],
  };

  it("shows the best-case role with V for Versatile, every role's match in the tooltip, and — without one", () => {
    renderBoard([prospect("wr1", "Wide One", "WR", 1, { role_fit: FIT }), prospect("rb1", "Running One", "RB", 2)]);
    const td = within(rowFor("Wide One")).getAllByRole("cell")[headerLabels().indexOf("Role")];
    expect(td.textContent).toBe("X / ZV");
    expect(td.getAttribute("title")).toContain("Best case: X, equally a Z");
    expect(td.getAttribute("title")).toContain("X 82% · Z 79% · Slot 55% · Gadget 40%");
    expect(cell("Running One", "Role")).toBe("—");
  });

  it("sorts by role, players without one sinking", () => {
    const slot: RoleFit = { ...FIT, best: "slot", also: [], matches: [match("x", 40), match("z", 50), match("slot", 80), match("gadget", 60)] };
    renderBoard([
      prospect("a", "No Role", "RB", 1),
      prospect("b", "Slot Guy", "WR", 2, { role_fit: slot }),
      prospect("c", "X Guy", "WR", 3, { role_fit: FIT }),
    ]);
    fireEvent.click(screen.getByRole("columnheader", { name: "Role" }));
    expect(names()).toEqual(["Slot Guy", "X Guy", "No Role"]);
  });
});

describe("BigBoard has no trait grades (removed 2026-11-09)", () => {
  // Saved grades on a game are no longer read anywhere.
  const QBS = [prospect("qb1", "Quarter One", "QB", 3), ...Array.from({ length: 10 }, (_, i) => prospect(`pq${i}`, `Pool QB ${i}`, "QB", 10 + i))];
  const games = QBS.map((p) => ({
    id: `${p.id}-g`, prospect_id: p.id, season_year: 2026, created_at: "2026-10-06T00:00:00Z", opponent: "X", game_slot: 0,
    game_type: "regular", trait_grades: { arm: 9, creation: 5, accuracy: 9 },
  }));

  it("shows no Traits band or columns, and no With traits toggle", () => {
    render(
      <BigBoard
        prospects={QBS} loading={false} onSelectProspect={vi.fn()} onUpdateRank={vi.fn()} onUpdateOverallRank={vi.fn()}
        onUpdateGrade={vi.fn()} onUpdateDraftRound={vi.fn(async () => true)} draftYearFilter={null} setDraftYearFilter={vi.fn()}
        games={games as never} rbPlays={[]} qbPlays={[]} tePlays={[]} loadPositionPlays={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^QB/ }));
    expect(screen.queryByRole("columnheader", { name: "Traits (your grades)" })).toBeNull();
    expect(headerLabels()).not.toContain("Arm");
    expect(screen.queryByRole("button", { name: "With traits" })).toBeNull();
  });
});

// A prospect's Overview page reads the same hook as the board (useProspectScores),
// so its AE Score, Dynasty and Dynasty+ must be the board's, cell for cell.
describe("Prospect Overview agrees with the Big Board", () => {
  const POOL = Array.from({ length: 10 }, (_, i) => prospect(`pq${i}`, `Pool QB ${i}`, "QB", 10 + i));
  const overviewData = (prospects: ProspectWithStats[], extra: Partial<OverviewData> = {}): OverviewData => ({
    prospects, games: [], rbPlays: [], qbPlays: [], tePlays: [], gameRouteCells: null,
    gradingData: EMPTY_GRADING_DATA, loadPositionPlays: vi.fn(), scoresReady: true, ...extra,
  });
  const tile = (label: string) => screen.getByText(label, { selector: "div" }).parentElement!.textContent!;

  it("shows the board's AE Score, Dynasty and Dynasty+, and his rank in the class", () => {
    const all = [...PROSPECTS.map((p) => (p.id === "qb1" ? { ...p, draft_round: 1, birthday: "2005-06-01" } : p)), ...POOL];
    renderBoard(all);
    const ae = cell("Quarter One", "AE Score")!;
    const dyn = cell("Quarter One", "Dynasty")!;
    const plus = cell("Quarter One", "Dynasty+")!;
    cleanup();
    render(<ProspectOverview prospectId="qb1" data={overviewData(all)} />);
    expect(tile("AE SCORE")).toContain(ae);
    expect(tile("AE SCORE")).toMatch(/#\d+ of 11 · 2027 QBs/);
    expect(tile("DYNASTY")).toContain(dyn);
    expect(tile("DYNASTY+")).toContain(plus);
    expect(tile("AAE")).toContain("+3.5");
  });

  it("says why there's no score yet, and loads every position's plays", () => {
    const loadPositionPlays = vi.fn();
    render(<ProspectOverview prospectId="qb1" data={overviewData(PROSPECTS, { loadPositionPlays })} />);
    expect(tile("AE SCORE")).toContain("QBs join the AE Score once 10 clear the AAE sample floor (1 now)");
    expect(tile("DYNASTY")).toContain("needs an AE Score");
    expect(loadPositionPlays.mock.calls.map((c) => c[0]).sort()).toEqual(["QB", "RB", "TE"]);
  });

  it("waits for the plays before showing any score", () => {
    render(<ProspectOverview prospectId="qb1" data={overviewData(PROSPECTS, { scoresReady: false })} />);
    expect(screen.getByText(/Loading every position/)).toBeTruthy();
    expect(screen.queryByText("AE SCORE")).toBeNull();
  });
});

describe("Prospect report: score pieces, Production and the Share player page button", () => {
  const POOL = Array.from({ length: 10 }, (_, i) => prospect(`pq${i}`, `Pool QB ${i}`, "QB", 10 + i));
  const data = (prospects: ProspectWithStats[]): OverviewData => ({
    prospects, games: [], rbPlays: [], qbPlays: [], tePlays: [], gameRouteCells: null,
    gradingData: EMPTY_GRADING_DATA, loadPositionPlays: vi.fn(), scoresReady: true,
  });

  it("breaks the board's AE Score into pieces that add up to it", () => {
    renderBoard([...PROSPECTS, ...POOL]);
    const ae = cell("Quarter One", "AE Score")!;
    cleanup();
    render(<ProspectScorePieces prospectId="qb1" data={data([...PROSPECTS, ...POOL])} />);
    const rows = screen.getAllByRole("row").slice(1);
    expect(within(rows[0]).getByText("AAE")).toBeTruthy();
    expect(within(rows[0]).getByText("+3.5 on 50 throws")).toBeTruthy();
    expect(rows.at(-1)!.textContent).toContain(ae);
  });

  it("says why there's nothing to break down without a score", () => {
    render(<ProspectScorePieces prospectId="qb1" data={data(PROSPECTS)} />);
    expect(screen.getByText(/Not scored yet: QBs join the AE Score once 10/)).toBeTruthy();
  });

  it("points to the import when Production has no numbers yet", () => {
    render(<ProspectProduction prospectId="qb1" data={data(PROSPECTS)} />);
    expect(screen.getByText(/No production numbers for his games yet/)).toBeTruthy();
  });

  it("shares his player page from the Overview's header, where Print / PDF was", () => {
    const TOKEN = "0123456789abcdef0123456789abcdef";
    const page = parseSharedPlayerReport({ name: "Quarter One", pos: "QB", throws: 50, onTarget: 40, routeRows: [], situations: [] })!;
    const sharing = (extra: Partial<PlayerSharing> = {}): PlayerSharing => ({
      status: "ready", shares: new Map(), reports: new Map([["qb1", page]]), ready: { WR: true, QB: true, RB: true, TE: true },
      create: vi.fn(async () => TOKEN), ...extra,
    });
    const all = [...PROSPECTS, ...POOL];
    // No sharing handed in: no button, and Print / PDF is gone.
    render(<ProspectOverview prospectId="qb1" data={data(all)} />);
    expect(screen.getByText("PLAYER REPORT")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Print / PDF" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Share player page" })).toBeNull();
    expect(document.getElementById("prospect-print-root")).toBeNull();
    cleanup();
    // Not shared yet: the button makes the link.
    const fresh = sharing();
    render(<ProspectOverview prospectId="qb1" data={{ ...data(all), playerSharing: fresh }} />);
    const make = screen.getByRole("button", { name: "Share player page" }) as HTMLButtonElement;
    expect(make.disabled).toBe(false);
    expect(make.parentElement?.title).toContain("his throw charts");
    fireEvent.click(make);
    expect(fresh.create).toHaveBeenCalledWith("qb1");
    cleanup();
    // Already shared: the link, and the page as others see it.
    const shared = sharing({ shares: new Map([["qb1", { prospectId: "qb1", token: TOKEN, report: page, updatedAt: "2026-12-07T18:00:00Z" }]]) });
    render(<ProspectOverview prospectId="qb1" data={{ ...data(all), playerSharing: shared }} />);
    expect(screen.getByRole("button", { name: "Share player page" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "View" }).getAttribute("href")).toBe(`/player/${TOKEN}`);
  });
});

describe("BigBoard Post-Draft tab", () => {
  const POOL = Array.from({ length: 10 }, (_, i) => prospect(`pq${i}`, `Pool QB ${i}`, "QB", 10 + i));
  const pick = (overall: number, name: string, position: string, team: string): DraftPickRow => ({
    year: 2027, overall, round: Math.ceil(overall / 32), pick: ((overall - 1) % 32) + 1,
    nfl_team_id: nflTeamId(team), nfl_team: team, position, name, college: null,
  });

  it("lists what the stored draft changes and applies it", async () => {
    const apply = vi.fn(async () => 0);
    renderBoard([...PROSPECTS, ...POOL], undefined, {
      draftPicks: [pick(5, "Wide One", "Wide Receiver", "Jets"), pick(40, "Quarter One", "Quarterback", "Jets")],
      onApplyDraftResults: apply,
    });
    fireEvent.click(screen.getByRole("button", { name: "Post-draft" }));
    expect(screen.getByRole("heading", { name: "Changes from the draft (2)" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Apply all" }));
    expect(apply).toHaveBeenCalledWith([
      { id: "wr1", draft_round: 1, draft_pick: 5, draft_team: "Jets" },
      { id: "qb1", draft_round: 2, draft_pick: 40, draft_team: "Jets" },
    ]);
  });

  it("shows rookie competition for a drafted 2027 prospect", () => {
    renderBoard([...PROSPECTS.map((p) => (p.id === "qb1" ? { ...p, draft_round: 2, draft_pick: 40, draft_team: "Jets" } : p)), ...POOL], undefined, {
      draftPicks: [pick(5, "Somebody Else", "Quarterback", "Jets"), pick(40, "Quarter One", "Quarterback", "Jets")],
    });
    fireEvent.click(screen.getByRole("button", { name: "Post-draft" }));
    const row = screen.getByRole("cell", { name: "Quarter One" }).closest("tr")!;
    const cell = [...row.querySelectorAll("td")].find((td) => td.title.startsWith("Rookie competition"))!;
    expect(cell.title).toMatch(/Rookie competition: Somebody Else \(QB, pick 5, −0\.\d\d\)/);
    expect(cell.textContent).toMatch(/^1 · −0\.\d\d$/);
  });

  it("suggests the team inputs from a saved room and saves an entry over them", async () => {
    const save = vi.fn(async () => 0);
    const pff = {
      asOf: "2027-05-01T00:00:00.000Z", season: 2026, team: "New York Jets", teamId: 20,
      room: [{ name: "Vet Wide", depth: 1, grade: 82, share: 0.8, birthDate: "2000-01-01" }],
      qb: { name: "Jet QB", grade: 82, rookie: false }, bar: { regular: 60, star: 75 },
      passOe: -0.05, passPct: 0.55, targetShare: 0.6,
    };
    renderBoard([...PROSPECTS.map((p) => (p.id === "wr1" ? { ...p, draft_round: 1, draft_pick: 5, draft_team: "Jets", landing_inputs: { pff } } : p)), ...POOL], undefined, {
      onSaveLandingInputs: save,
    });
    fireEvent.click(screen.getByRole("button", { name: "Post-draft" }));
    const vets = screen.getByRole("combobox", { name: "Vets ahead for Wide One" }) as HTMLSelectElement;
    expect(vets.value).toBe("");
    expect(vets.options[0].textContent).toBe("Auto: 1");
    expect((screen.getByRole("combobox", { name: "Offense for Wide One" }) as HTMLSelectElement).options[0].textContent).toBe("Auto: Run-heavy");
    expect((screen.getByRole("textbox", { name: "QB grade for Wide One" }) as HTMLInputElement).placeholder).toBe("82.0");
    fireEvent.change(vets, { target: { value: "3" } });
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith([{ id: "wr1", next: { pff, vetsAhead: 3 } }]));
  });
});

describe("BigBoard Pre grade mirrors the Dynasty Score", () => {
  const POOL = Array.from({ length: 10 }, (_, i) => prospect(`pq${i}`, `Pool QB ${i}`, "QB", 10 + i));
  const BOARD = [...PROSPECTS.map((p) => (p.id === "qb1" ? { ...p, pre_draft_grade: 60 } : p)), ...POOL];
  const preCell = (name: string) => within(rowFor(name)).getAllByRole("cell")[headerLabels().indexOf("Pre")];
  type SaveFn = (grades: ReadonlyMap<string, number>) => Promise<boolean>;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-11-12T12:00:00Z"));
  });
  afterEach(() => { vi.useRealTimers(); });

  it("shows the Dynasty Score on the curve, read only", () => {
    renderBoard(BOARD);
    const dyn = Number(cell("Quarter One", "Dynasty"));
    const pre = Number(cell("Quarter One", "Pre"));
    expect(pre).not.toBe(60);
    expect(Math.abs(pre - gradeFromDynasty(dyn))).toBeLessThanOrEqual(0.2); // the cell's Dynasty is rounded to 2 dp
    expect(preCell("Quarter One").getAttribute("title")).toMatch(/^Mirrors Dynasty [+-]\d\.\d\d on the curve \(−10 → 0 · −2\.25 → 50/);
    fireEvent.click(preCell("Quarter One"));
    expect(screen.queryByRole("textbox", { name: /Pre-draft grade for Quarter One/ })).toBeNull();
  });

  it("keeps the typed grade, editable, without a Dynasty Score", () => {
    const board = BOARD.map((p) => (p.id === "rb1" ? { ...p, pre_draft_grade: 77.7 } : p));
    renderBoard(board);
    expect(cell("Running One", "Dynasty")).toBe("—");
    expect(cell("Running One", "Pre")).toBe("77.7");
    fireEvent.click(within(preCell("Running One")).getByText("77.7"));
    expect(screen.getByRole("textbox", { name: /Pre-draft grade for Running One/ })).toBeTruthy();
  });

  it("mirrors in a drafted class too (the user, 2026-11-22)", () => {
    const board = BOARD.map((p) => (p.id === "pq3" ? { ...p, draft_class_year: 2026, pre_draft_grade: 77.7 } : p));
    renderBoard(board);
    const dyn = Number(cell("Pool QB 3", "Dynasty"));
    const pre = Number(cell("Pool QB 3", "Pre"));
    expect(pre).not.toBe(77.7);
    expect(Math.abs(pre - gradeFromDynasty(dyn))).toBeLessThanOrEqual(0.2);
    fireEvent.click(preCell("Pool QB 3"));
    expect(screen.queryByRole("textbox", { name: /Pre-draft grade for Pool QB 3/ })).toBeNull();
  });

  it("sorts by the grade it shows", () => {
    renderBoard(BOARD);
    fireEvent.click(screen.getByRole("columnheader", { name: "Pre" }));
    const shown = names().map((n) => Number(cell(n!, "Pre")) || 0).filter((g) => g > 0);
    expect(shown.length).toBeGreaterThan(5);
    expect(shown).toEqual([...shown].sort((a, b) => a - b));
  });

  it("saves the mirrored grades in one call once everything has loaded", async () => {
    const save = vi.fn<SaveFn>(async () => true);
    renderBoard(BOARD, undefined, { scoresReady: true, onSavePreGrades: save });
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(1);
    const grades = save.mock.calls[0][0];
    expect(grades.get("qb1")).toBe(Number(cell("Quarter One", "Pre")));
    expect(grades.has("rb1")).toBe(false); // no Dynasty Score
    expect(grades.has("wr1")).toBe(false);
  });

  it("writes only the grades that differ from the stored ones", async () => {
    const first = vi.fn<SaveFn>(async () => true);
    const a = renderBoard(BOARD, undefined, { scoresReady: true, onSavePreGrades: first });
    await vi.advanceTimersByTimeAsync(1000);
    a.unmount();
    const saved = first.mock.calls[0][0];
    const reloaded = BOARD.map((p) => (saved.has(p.id) && p.id !== "pq4" ? { ...p, pre_draft_grade: saved.get(p.id)! } : p));
    const second = vi.fn<SaveFn>(async () => true);
    renderBoard(reloaded, undefined, { scoresReady: true, onSavePreGrades: second });
    await vi.advanceTimersByTimeAsync(1000);
    expect([...second.mock.calls[0][0].keys()]).toEqual(["pq4"]);
  });

  it("waits for every input before saving", async () => {
    const save = vi.fn<SaveFn>(async () => true);
    renderBoard(BOARD, undefined, { scoresReady: false, onSavePreGrades: save });
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).not.toHaveBeenCalled();
  });

  it("doesn't send a failed grade again until it changes", async () => {
    const save = vi.fn<SaveFn>(async () => false);
    const props = {
      loading: false, onSelectProspect: vi.fn(), onUpdateRank: vi.fn(), onUpdateOverallRank: vi.fn(), onUpdateGrade: vi.fn(),
      onUpdateDraftRound: vi.fn(async () => true), draftYearFilter: null, setDraftYearFilter: vi.fn(),
      games: [], rbPlays: [], qbPlays: [], tePlays: [], loadPositionPlays: vi.fn(), scoresReady: true, onSavePreGrades: save,
    };
    // A birthday, so the Age slider moves his Dynasty Score.
    const board = BOARD.map((p) => (p.id === "qb1" ? { ...p, birthday: "2006-06-01" } : p));
    showEveryColumn();
    const { rerender } = render(<BigBoard prospects={board} {...props} />);
    openPanels();
    await vi.advanceTimersByTimeAsync(1000);
    rerender(<BigBoard prospects={[...board]} {...props} />);
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByRole("slider", { name: "Age weight" }), { target: { value: "2" } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(2);
    expect([...save.mock.calls[1][0].keys()]).toEqual(["qb1"]);
  });
});

// Stage 7 of the 2026-11-26 scouting plan: a rules popout per position.
describe("BigBoard score rules", () => {
  const open = (pos: string) =>
    fireEvent.click(within(screen.getByRole("group", { name: "Score rules" })).getByRole("button", { name: `Rules for ${pos}` }));

  it("opens one position's rules from its button and closes on Escape", () => {
    renderBoard();
    expect(screen.queryByRole("dialog")).toBeNull();
    open("RB");
    const dialog = screen.getByRole("dialog", { name: "RB score rules" });
    for (const title of ["AE Score: the skill pieces", "AE Score: added on top", "AE Score: how his plays are read", "Dynasty Score", "Dynasty+"]) {
      expect(within(dialog).getByRole("region", { name: title })).toBeTruthy();
    }
    expect(within(dialog).getByText("Speed floor")).toBeTruthy();
    expect(within(dialog).getByText("Position baseline")).toBeTruthy();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("follows the sliders: a piece at 0 reads Off", () => {
    renderBoard();
    fireEvent.change(screen.getByRole("slider", { name: "Speed weight" }), { target: { value: "0" } });
    open("RB");
    const row = within(screen.getByRole("dialog")).getByText("Speed floor").closest("tr")!;
    expect(within(row).getByText("Off")).toBeTruthy();
    expect(within(row).getByText(/Speed slider 0\.00×: off/)).toBeTruthy();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("BigBoard Realign ranks", () => {
  const POOL = Array.from({ length: 10 }, (_, i) => prospect(`pq${i}`, `Pool QB ${i}`, "QB", 10 + i));
  const BOARD = [...PROSPECTS, ...POOL];
  type SetFn = (updates: ReadonlyMap<string, Record<string, number | null>>) => Promise<boolean>;
  const button = (label: string) =>
    within(screen.getByRole("group", { name: "Realign ranks" })).getByRole("button", { name: label });
  const confirm = vi.fn((_message?: string) => true);
  beforeEach(() => {
    confirm.mockReset();
    confirm.mockReturnValue(true);
    window.confirm = confirm;
  });

  it("ranks the class by Dynasty, best first, after asking, then offers Undo", async () => {
    const set = vi.fn<SetFn>(async () => true);
    renderBoard(BOARD, undefined, { onSetRanks: set });
    fireEvent.click(button("By Dynasty"));
    expect(confirm.mock.calls[0][0]).toMatch(
      /^Realign the 2027 class by Dynasty\?\n\nOVR and every position's rank\.\nThe 11 with a Dynasty score go first, best first; the 5 ranked without one follow in their current order\./,
    );
    await vi.waitFor(() => expect(set).toHaveBeenCalledTimes(1));
    const updates = set.mock.calls[0][0];
    // Pool QB 9 has the best QB AE: OVR 1 and QB 1.
    expect(updates.get("pq9")).toEqual({ overall_rank: 1, personal_rank: 1 });
    // The unscored WR / RB / TE follow the 11 scored, in their old order.
    expect(updates.get("wr1")).toEqual({ overall_rank: 12 });
    await vi.waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/^Realigned the 2027 class by Dynasty: \d+ prospects moved\./));
    fireEvent.click(within(screen.getByRole("status")).getByRole("button", { name: "Undo" }));
    await vi.waitFor(() => expect(set).toHaveBeenCalledTimes(2));
    expect(set.mock.calls[1][0].get("pq9")).toEqual({ overall_rank: 19, personal_rank: 19 });
    expect(set.mock.calls[1][0].get("wr1")).toEqual({ overall_rank: 1 });
    await vi.waitFor(() => expect(screen.getByRole("status").textContent).toContain("Undone"));
  });

  it("does nothing when the confirm is cancelled", () => {
    confirm.mockReturnValue(false);
    const set = vi.fn<SetFn>(async () => true);
    renderBoard(BOARD, undefined, { onSetRanks: set });
    fireEvent.click(button("By Dynasty"));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(set).not.toHaveBeenCalled();
  });

  it("says so when the save fails", async () => {
    const set = vi.fn<SetFn>(async () => false);
    renderBoard(BOARD, undefined, { onSetRanks: set });
    fireEvent.click(button("By Dynasty"));
    await vi.waitFor(() => expect(screen.getByRole("status").textContent).toContain("is migration 098 applied?"));
  });

  it("re-ranks only the position on a position tab", async () => {
    const set = vi.fn<SetFn>(async () => true);
    renderBoard(BOARD, undefined, { onSetRanks: set });
    fireEvent.click(screen.getByRole("button", { name: /^QB/ }));
    fireEvent.click(button("By Dynasty"));
    expect(confirm.mock.calls[0][0]).toMatch(/^Realign the 2027 QBs by Dynasty\?\n\nPosition rank only: OVR stays as it is\./);
    await vi.waitFor(() => expect(set).toHaveBeenCalledTimes(1));
    for (const u of set.mock.calls[0][0].values()) expect(Object.keys(u)).toEqual(["personal_rank"]);
  });

  it("keeps Dynasty+ off until a draft round gives someone one", () => {
    renderBoard(BOARD, undefined, { onSetRanks: vi.fn<SetFn>(async () => true) });
    expect((button("By Dynasty+") as HTMLButtonElement).disabled).toBe(true);
    expect(button("By Dynasty+").getAttribute("title")).toBe("No Dynasty+ in the 2027 class yet: it needs the NFL draft round or a consensus upload");
    cleanup();
    renderBoard(BOARD.map((p) => (p.id === "qb1" ? { ...p, draft_round: 1 } : p)), undefined, { onSetRanks: vi.fn<SetFn>(async () => true) });
    expect((button("By Dynasty+") as HTMLButtonElement).disabled).toBe(false);
  });

  it("hides the buttons without a save", () => {
    renderBoard(BOARD);
    expect(screen.queryByRole("group", { name: "Realign ranks" })).toBeNull();
  });
});

// 2026-11-21, the user: "if i change a rank to 0 it just removes him from the
// rank". The rest of that ladder moves up one, in one onSetRanks call.
describe("BigBoard rank 0 removes the rank", () => {
  type SetFn = (updates: ReadonlyMap<string, Record<string, number | null>>) => Promise<boolean>;
  const typeRank = (current: string, value: string) => {
    fireEvent.click(screen.getAllByText(current)[0]);
    const input = screen.getByTitle("0 removes his rank");
    fireEvent.change(input, { target: { value } });
    fireEvent.keyDown(input, { key: "Enter" });
  };

  it("takes him off OVR on the All tab and moves the class up", async () => {
    const set = vi.fn<SetFn>(async () => true);
    const update = vi.fn(async () => {});
    renderBoard(PROSPECTS, undefined, { onSetRanks: set, onUpdateOverallRank: update });
    typeRank("#1", "0");
    await vi.waitFor(() => expect(set).toHaveBeenCalledTimes(1));
    expect(Object.fromEntries(set.mock.calls[0][0])).toEqual({
      wr1: { overall_rank: null },
      wr2: { overall_rank: 1 }, qb1: { overall_rank: 2 }, rb1: { overall_rank: 3 },
      te1: { overall_rank: 4 }, te2: { overall_rank: 5 },
    });
    expect(update).not.toHaveBeenCalled();
  });

  it("takes him off the position rank on a position tab, only that position moving up", async () => {
    const set = vi.fn<SetFn>(async () => true);
    const update = vi.fn(async () => {});
    renderBoard(PROSPECTS, undefined, { onSetRanks: set, onUpdateRank: update });
    fireEvent.click(screen.getByRole("button", { name: /^WR/ }));
    typeRank("#1", "0");
    await vi.waitFor(() => expect(set).toHaveBeenCalledTimes(1));
    expect(Object.fromEntries(set.mock.calls[0][0])).toEqual({
      wr1: { personal_rank: null },
      wr2: { personal_rank: 1 },
    });
    expect(update).not.toHaveBeenCalled();
  });

  it("still moves him for any other number", async () => {
    const set = vi.fn<SetFn>(async () => true);
    const update = vi.fn(async () => {});
    renderBoard(PROSPECTS, undefined, { onSetRanks: set, onUpdateOverallRank: update });
    typeRank("#1", "3");
    await vi.waitFor(() => expect(update).toHaveBeenCalledWith("wr1", 3));
    expect(set).not.toHaveBeenCalled();
  });
});

// With Class on All the ranks read one ladder across the classes, by Pre grade (allClassRanks.ts).
describe("BigBoard rank across every class", () => {
  const BOARD = [
    prospect("a", "Alpha Wide", "WR", 1, { pre_draft_grade: 90 }),
    prospect("b", "Bravo Quarter", "QB", 2, { personal_rank: 1, pre_draft_grade: 70 }),
    prospect("c", "Charlie Wide", "WR", 1, { draft_class_year: 2026, pre_draft_grade: 80 }),
    prospect("d", "Delta Running", "RB", 2, { draft_class_year: 2026, personal_rank: 1 }),
  ];
  const ranks = (label: string) => ["Alpha Wide", "Bravo Quarter", "Charlie Wide", "Delta Running"].map((n) => cell(n, label));

  it("numbers OVR and PosRk across the classes on the All tab, the ungraded last with no place", () => {
    renderBoard(BOARD);
    expect(names().map((n) => n!.slice(0, 5))).toEqual(["Alpha", "Charl", "Bravo", "Delta"]);
    expect(ranks("OVR")).toEqual(["#1", "#3", "#2", "—"]);
    expect(ranks("PosRk")).toEqual(["#1", "#1", "#2", "—"]);
  });

  it("numbers a position across the classes on its tab", () => {
    renderBoard(BOARD);
    fireEvent.click(screen.getByRole("button", { name: /^WR/ }));
    expect(["Alpha Wide", "Charlie Wide"].map((n) => cell(n, "POS"))).toEqual(["#1", "#2"]);
    expect(["Alpha Wide", "Charlie Wide"].map((n) => cell(n, "OVR"))).toEqual(["#1", "#2"]);
  });

  it("is read only: a click on the rank opens no editor and the rows don't drag", () => {
    renderBoard(BOARD);
    const ovr = () => within(rowFor("Charlie Wide")).getAllByText("#2")[0]; // OVR; PosRk reads #2 too
    fireEvent.click(ovr());
    expect(screen.queryByTitle("0 removes his rank")).toBeNull();
    expect(rowFor("Charlie Wide").getAttribute("draggable")).toBeNull();
    expect(ovr().closest("td")!.title).toContain("In the 2026 class: #1");
  });

  it("goes back to his saved rank in his class once a class is picked", () => {
    renderBoard(BOARD, undefined, { draftYearFilter: 2026 });
    expect(["Charlie Wide", "Delta Running"].map((n) => cell(n, "OVR"))).toEqual(["#1", "#2"]);
    fireEvent.click(within(rowFor("Charlie Wide")).getAllByText("#1")[0]);
    expect(screen.getByTitle("0 removes his rank")).toBeTruthy();
  });
});

describe("BigBoard shared board (migration 105)", () => {
  // The user, 2026-11-25: "make my big board sharable ... per year ... and
  // always full board not positional", with "a % value for each player on how
  // much of there sample they reached".
  type ShareFn = (year: number, rows: SharedBoardRow[]) => Promise<string | null>;
  const TOKEN = "0123456789abcdef0123456789abcdef";
  const share = (rows: SharedBoardRow[]): BoardShare => ({ classYear: 2027, token: TOKEN, rows, updatedAt: "2026-11-25T12:00:00Z" });
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it("is off until a class year is picked", () => {
    renderBoard(PROSPECTS, undefined, { scoresReady: true, boardShares: new Map(), onSaveBoardShare: vi.fn<ShareFn>() });
    const btn = screen.getByRole("button", { name: "Share board" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    // The reason sits on the button's wrapper: a disabled button takes no hover (follow-up F6).
    expect(btn.parentElement!.title).toBe("Pick a class year to share its board");
  });

  it("makes the year's link from the full class in OVR order, each with his sample percent", async () => {
    const save = vi.fn<ShareFn>(async () => TOKEN);
    const board = [...PROSPECTS, prospect("x", "Next Year", "WR", 1, { draft_class_year: 2028 })];
    renderBoard(board, undefined, { draftYearFilter: 2027, scoresReady: true, boardShares: new Map(), onSaveBoardShare: save });
    fireEvent.click(screen.getByRole("button", { name: "Share 2027 board" }));
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(1);
    const [year, rows] = save.mock.calls[0];
    expect(year).toBe(2027);
    expect(rows.map((r) => r.name)).toEqual(["Wide One", "Wide Two", "Quarter One", "Running One", "Tight One", "Tight Two"]);
    // 50 of 180 throws = 27.7%, shown as 27%.
    expect(rows.find((r) => r.name === "Quarter One")!.sample).toEqual({ n: 50, full: 180, pct: 27, tier: "quarter" });
    expect(rows.find((r) => r.name === "Wide One")).toMatchObject({ ovr: 1, posRank: 1, pre: 92.4, pos: "WR" });
  });

  it("waits for the board to load before making a link", () => {
    const save = vi.fn<ShareFn>(async () => TOKEN);
    renderBoard(PROSPECTS, undefined, { draftYearFilter: 2027, scoresReady: false, boardShares: new Map(), onSaveBoardShare: save });
    expect((screen.getByRole("button", { name: "Share 2027 board" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps a shared year up to date while the board is open, and leaves it alone when nothing changed", async () => {
    const save = vi.fn<ShareFn>(async () => TOKEN);
    const a = renderBoard(PROSPECTS, undefined, { scoresReady: true, boardShares: new Map([[2027, share([])]]), onSaveBoardShare: save });
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(1);
    const [, fresh] = save.mock.calls[0];
    expect(fresh).toHaveLength(PROSPECTS.length);
    a.unmount();
    const again = vi.fn<ShareFn>(async () => TOKEN);
    renderBoard(PROSPECTS, undefined, { scoresReady: true, boardShares: new Map([[2027, share(fresh)]]), onSaveBoardShare: again });
    await vi.advanceTimersByTimeAsync(2000);
    expect(again).not.toHaveBeenCalled();
  });

  it("the eye beside a name redacts him on shared links, and his shared row hides who he is", async () => {
    const setRedacted = vi.fn(async () => true);
    const save = vi.fn<ShareFn>(async () => TOKEN);
    const board = PROSPECTS.map((p) => (p.id === "rb1" ? { ...p, share_redacted: true } : p));
    renderBoard(board, undefined, {
      scoresReady: true, boardShares: new Map([[2027, share([])]]), onSaveBoardShare: save, onSetShareRedacted: setRedacted,
    });
    const showBtn = screen.getByRole("button", { name: "Show Running One on shared boards" });
    expect(showBtn.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Redact Wide One on shared boards" }));
    expect(setRedacted).toHaveBeenCalledWith("wr1", true);
    fireEvent.click(showBtn);
    expect(setRedacted).toHaveBeenLastCalledWith("rb1", false);
    await vi.advanceTimersByTimeAsync(1000);
    const [, rows] = save.mock.calls[0];
    expect(rows[3]).toMatchObject({ redacted: true, name: "Redacted", ovr: 4, pos: "RB", school: "" });
    expect(JSON.stringify(rows)).not.toContain("Running One");
  });

  it("offers the link and a View of the shared page once the year has one", () => {
    renderBoard(PROSPECTS, undefined, { draftYearFilter: 2027, scoresReady: true, boardShares: new Map([[2027, share([])]]), onSaveBoardShare: vi.fn<ShareFn>(async () => TOKEN) });
    expect(screen.getByRole("button", { name: "Share 2027 board" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "View" }).getAttribute("href")).toBe(`/board/${TOKEN}`);
  });
});

// 2026-12-09: a QB's trait grades (qbTraits.ts). A gold count beside his name until all seven are in, only once
// he has a game logged.
describe("BigBoard QB trait marker", () => {
  const all = { toughness: 6, arm_elasticity: 6, creation_capacity: 6, pocket_management: 6, arm_strength: 5, decision_making: 4, processing: 4 };
  it("marks a charted QB missing grades, not one with none logged, not one fully graded, never another position", () => {
    const onSelectProspect = vi.fn();
    renderBoard([
      prospect("qa", "Quarter A", "QB", 1, { total_games: 2, qb_traits: { arm_strength: 2 } }),
      prospect("qb", "Quarter B", "QB", 2, { total_games: 0 }),
      prospect("qc", "Quarter C", "QB", 3, { total_games: 3, qb_traits: all }),
      prospect("wa", "Wide A", "WR", 4, { total_games: 3 }),
    ], undefined, { onSelectProspect });
    const marks = screen.getAllByRole("button", { name: /trait grades entered/ });
    expect(marks.map((m) => m.getAttribute("aria-label"))).toEqual(["Quarter A: 1 of 7 trait grades entered"]);
    expect(marks[0].textContent).toBe("T 1/7");
    fireEvent.click(marks[0]);
    expect(onSelectProspect).toHaveBeenCalledWith(expect.objectContaining({ id: "qa" }));
  });
});
