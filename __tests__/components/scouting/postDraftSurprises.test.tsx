// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import PostDraftTab from "@/components/scouting/PostDraftTab";
import { DEFAULT_DYNASTY_WEIGHTS } from "@/lib/scouting/dynastyScore";
import { SAMPLE_FULL, type SampleSize } from "@/lib/scouting/sampleSize";
import { sampleTier } from "@/lib/scouting/sampleTiers";
import type { DraftPickRow } from "@/lib/nflDraft";
import type { Prospect } from "@/lib/types";

// The Post-Draft tab's Surprise picks (stage 8 of the 2026-11-26 scouting plan).

const { QUERY } = vi.hoisted(() => ({ QUERY: { rows: [] as unknown[], calls: [] as string[] } }));
vi.mock("@/lib/supabaseclient", () => {
  const chain = {
    select: (cols: string) => { QUERY.calls.push(`select ${cols}`); return chain; },
    eq: (c: string, v: unknown) => { QUERY.calls.push(`eq ${c} ${v}`); return chain; },
    is: (c: string, v: unknown) => { QUERY.calls.push(`is ${c} ${v}`); return chain; },
    in: (c: string, v: unknown[]) => { QUERY.calls.push(`in ${c} ${v.join(",")}`); return Promise.resolve({ data: QUERY.rows, error: null }); },
  };
  return { supabase: { from: (t: string) => { QUERY.calls.push(`from ${t}`); return chain; } } };
});

afterEach(cleanup);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-04-26T12:00:00Z"));
  QUERY.rows = []; QUERY.calls = [];
});
afterEach(() => { vi.useRealTimers(); });

const prospect = (id: string, name: string, position: string) =>
  ({ id, name, position, school: "State", draft_class_year: 2027, draft_round: null, draft_pick: null, draft_team: null }) as unknown as Prospect;
const sample = (pos: "WR" | "TE", n: number): SampleSize => {
  const f = SAMPLE_FULL[pos];
  return { ...f, n, share: Math.min(1, n / f.full), tier: sampleTier(n, f.full) };
};
const pick = (overall: number, name: string, position: string, college: string | null = null): DraftPickRow => ({
  year: 2027, overall, round: Math.ceil(overall / 32), pick: ((overall - 1) % 32) + 1, nfl_team_id: 20, nfl_team: "Jets", position, name, college,
});

const PROSPECTS = [prospect("w1", "Wide One", "WR"), prospect("w2", "Thin Two", "WR"), prospect("t1", "Tight Udfa", "TE")];
const SAMPLES = new Map([["w1", sample("WR", 150)], ["w2", sample("WR", 20)], ["t1", sample("TE", 5)]]);

function renderTab(samplesReady = true, picks = [pick(5, "Wide One", "Wide Receiver"), pick(40, "Thin Two", "Wide Receiver"), pick(77, "Off Board", "Tight End", "Iowa")]) {
  render(<PostDraftTab prospects={PROSPECTS} draftPicks={picks} dynasty={new Map()} weights={DEFAULT_DYNASTY_WEIGHTS}
    roleFits={new Map()} standings={new Map()} samples={SAMPLES} samplesReady={samplesReady} />);
  return screen.getByRole("region", { name: /^Surprise picks/ });
}

const items = (sec: HTMLElement, list: string) =>
  within(within(sec).getByRole("list", { name: list })).getAllByRole("listitem").map((li) => li.textContent);

describe("Post-Draft → Surprise picks", () => {
  it("lists the drafted players off the board or thinly charted", () => {
    const sec = renderTab();
    expect(within(sec).getByRole("heading", { name: "Surprise picks (2)" })).toBeTruthy();
    const off = items(sec, "Drafted, not on your 2027 board");
    expect(off).toHaveLength(1);
    expect(off[0]).toContain("Off Board");
    expect(off[0]).toContain("Iowa");
    expect(off[0]).toContain("Not on your board");
    const thin = items(sec, "On your 2027 board, under a quarter sample");
    expect(thin).toHaveLength(1);
    expect(thin[0]).toContain("Thin Two");
    expect(thin[0]).toContain("Under a quarter sample: 20 of 160 routes");
    expect(within(sec).queryByText("Wide One")).toBeNull();
    // The draft isn't finished (no round 7 yet): the board side waits.
    expect(within(sec).getByText("They show here once the draft is finished (round 7 loaded).")).toBeTruthy();
  });

  it("holds the thin check until the plays load", () => {
    const sec = renderTab(false);
    expect(within(sec).getByRole("heading", { name: "Surprise picks (1)" })).toBeTruthy();
    expect(within(sec).getByText(/Thin samples show once every play has loaded/)).toBeTruthy();
  });

  it("reads the class's undrafted signings from the contracts table on its own and adds them", async () => {
    QUERY.rows = [
      { otc_id: 1, player: "Tight Udfa", position: "TE", team: "Bills", is_active: true, contract_type: "UDFA", draft_year: 2027, draft_round: null },
      { otc_id: 2, player: "New Guy", position: "RB", team: "Rams", is_active: false, contract_type: "UDFA", draft_year: 2027, draft_round: null },
    ];
    // Site revamp R2: no Load button; the signings are read when the class shows.
    const sec = renderTab();
    expect(await within(sec).findByRole("heading", { name: "Surprise picks (4)" })).toBeTruthy();
    expect(QUERY.calls).toEqual([
      "from nfl_contracts", "select otc_id,player,position,team,is_active,contract_type,draft_year,draft_round",
      "eq draft_year 2027", "is draft_round null", "in position QB,RB,FB,WR,TE",
    ]);
    const thin = items(sec, "On your 2027 board, under a quarter sample");
    expect(thin[1]).toContain("Bills · UDFA");
    expect(thin[1]).toContain("Under a quarter sample: 5 of 140 routes");
    const off = items(sec, "Drafted, not on your 2027 board");
    expect(off[1]).toContain("Rams · UDFA (released)");
    expect(off[1]).toContain("New Guy");
    expect(within(sec).getByRole("heading", { name: /^Drafted or signed, not on your 2027 board \(2\)$/ })).toBeTruthy();
  });

  it("says to load the draft first when nothing is stored", () => {
    const sec = renderTab(true, []);
    expect(within(sec).getByText("Load the 2027 draft results first.")).toBeTruthy();
  });
});

// Stage 4 of the 2026-11-27 positional value plan: the two sides side by side, and the likely pairs.
describe("Post-Draft → Surprise picks: both sides", () => {
  const p = (id: string, name: string, position: string, more: Partial<Prospect> = {}) =>
    ({ ...prospect(id, name, position), overall_rank: null, ...more }) as Prospect;
  const BOARD = [
    p("w1", "Wide One", "WR", { overall_rank: 4 }),
    p("ns", "Nicholas Singleton", "RB", { school: "Penn State", overall_rank: 20 }),
    p("ud", "Signed Guy", "WR", { overall_rank: 30 }),
    p("mk", "Marked Out", "TE", { overall_rank: 50, draft_round: 8 }),
    p("by", "Hand Held", "WR", { overall_rank: 12, draft_round: 3, draft_pick: 70, draft_team: "Jets" }),
    p("zz", "Zed Nobody", "QB"),
  ];
  const PICKS = [
    pick(5, "Wide One", "Wide Receiver"),
    pick(70, "Handy Held-Smith", "Wide Receiver", "Ohio"), // spelled another way: Hand Held holds it by hand
    pick(165, "Nick Singleton", "Running Back", "Penn State"),
    pick(200, "Late Pick", "Tight End", "Iowa"), // round 7: the draft is finished
  ];
  const applied = vi.fn(async () => 0);

  function renderBoth() {
    applied.mockClear();
    render(<PostDraftTab prospects={BOARD} draftPicks={PICKS} dynasty={new Map()} weights={DEFAULT_DYNASTY_WEIGHTS}
      roleFits={new Map()} standings={new Map()} samples={new Map()} samplesReady={false} onApplyDraftResults={applied} />);
    return screen.getByRole("region", { name: /^Surprise picks/ });
  }

  it("lists the board's players no pick went to, in OVR order, beside the unmatched picks", () => {
    const sec = renderBoth();
    const off = items(sec, "Drafted, not on your 2027 board");
    expect(off.map((t) => t!.includes("Nick Singleton") || t!.includes("Late Pick"))).toEqual([true, true]);
    expect(off.join(" ")).not.toContain("Handy Held-Smith"); // held by hand
    const board = items(sec, "On your 2027 board, not drafted");
    expect(board.map((t) => t!.match(/^\d+|^—/)![0])).toEqual(["20", "30", "50", "—"]);
    expect(board[0]).toContain("Nicholas Singleton");
    expect(board[0]).toContain("in a likely pair above");
    expect(board[2]).toContain("marked undrafted");
    expect(board.join(" ")).not.toContain("Hand Held"); // his pick is a stored one
  });

  it("pairs a name that didn't match, and Same player saves the pick on him", async () => {
    const sec = renderBoth();
    const table = within(sec).getByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain("Nick Singleton");
    expect(rows[0].textContent).toContain("Nicholas Singleton");
    expect(rows[0].textContent).toContain("Same last name and position, another first name");
    fireEvent.click(within(rows[0]).getByRole("button", { name: /^Nicholas Singleton is Nick Singleton: save/ }));
    await vi.waitFor(() => expect(applied).toHaveBeenCalledTimes(1));
    expect(applied).toHaveBeenCalledWith([{ id: "ns", draft_round: 6, draft_pick: 165, draft_team: "Jets" }]);
  });

  it("marks the rest undrafted, leaving a paired player until Not him", async () => {
    const sec = renderBoth();
    // Signed Guy and Zed Nobody: no round set, not paired. Marked Out already is; Nicholas Singleton waits on his pair.
    fireEvent.click(within(sec).getByRole("button", { name: "Mark the rest undrafted (2)" }));
    await vi.waitFor(() => expect(applied).toHaveBeenCalledTimes(1));
    expect(applied).toHaveBeenCalledWith([
      { id: "ud", draft_round: 8, draft_pick: null, draft_team: null },
      { id: "zz", draft_round: 8, draft_pick: null, draft_team: null },
    ]);
    fireEvent.click(within(sec).getByRole("button", { name: "Nicholas Singleton isn't Nick Singleton" }));
    expect(within(sec).queryByRole("table")).toBeNull();
    expect(within(sec).getByRole("button", { name: "Mark the rest undrafted (3)" })).toBeTruthy();
  });

  it("marks a player whose name matches a signing undrafted at that team", async () => {
    QUERY.rows = [{ otc_id: 9, player: "Signed Guy", position: "WR", team: "Bills", is_active: true, contract_type: "UDFA", draft_year: 2027, draft_round: null }];
    const sec = renderBoth();
    await vi.waitFor(() => expect(items(sec, "On your 2027 board, not drafted")[1]).toContain("signed: Bills (UDFA)"));
    fireEvent.click(within(sec).getByRole("button", { name: "Mark the rest undrafted (2)" }));
    await vi.waitFor(() => expect(applied).toHaveBeenCalledTimes(1));
    expect(applied).toHaveBeenCalledWith([
      { id: "ud", draft_round: 8, draft_pick: null, draft_team: "Bills" },
      { id: "zz", draft_round: 8, draft_pick: null, draft_team: null },
    ]);
  });
});

// Follow-up F4 (2026-12-04): Post-draft draws its own card. The Big Board's Board / Post-draft switch is handed
// in as the start of its toolbar, and the page's explanation sits behind "How it works".
describe("Post-Draft → its toolbar card", () => {
  const tab = (prospects: Prospect[]) =>
    render(<PostDraftTab prospects={prospects} draftPicks={[]} dynasty={new Map()} weights={DEFAULT_DYNASTY_WEIGHTS}
      roleFits={new Map()} standings={new Map()} toolbarStart={<button type="button">Back to the board</button>} />);

  it("starts its toolbar with what the Big Board hands in, then the class and the two loads", () => {
    tab(PROSPECTS);
    const card = screen.getByRole("region", { name: "Post-draft" });
    const names = within(card).getAllByRole("button").map((b) => b.textContent);
    expect(names).toEqual(["Back to the board", "2027", "Load 2027 draft results", "Load NFL rooms (PFF)", "How it works"]);
    expect(within(card).getByText("No 2027 picks stored yet.")).toBeTruthy();
  });

  it("keeps the explanation closed until How it works is tapped", () => {
    tab(PROSPECTS);
    expect(screen.queryByText(/After a draft: load its results/)).toBeNull();
    const how = screen.getByRole("button", { name: "How it works" });
    expect(how.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(how);
    expect(how.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(/After a draft: load its results/)).toBeTruthy();
    fireEvent.click(how);
    expect(screen.queryByText(/After a draft: load its results/)).toBeNull();
  });

  it("still shows the way back to the board when no class is on the board", () => {
    tab([]);
    expect(screen.getByRole("button", { name: "Back to the board" })).toBeTruthy();
    expect(screen.getByText("No 2027+ class on the board yet.")).toBeTruthy();
  });
});
