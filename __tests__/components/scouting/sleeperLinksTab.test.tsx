// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import SleeperLinksTab from "@/components/scouting/sleeper/SleeperLinksTab";
import type { SleeperLinksState } from "@/components/scouting/sleeper/useSleeperLinks";
import { planSleeperLinks, type LinkableProspect, type SleeperRookie } from "@/lib/scouting/sleeperLink";

// Scouting → Sleeper Links (migration 110): the class's rows from the plan, the user's calls,
// Find on Sleeper, and the states before and after Sleeper lists the class.

afterEach(cleanup);

const rookie = (id: string, name: string, over: Partial<SleeperRookie> = {}): SleeperRookie => ({
  player_id: id, name, position: "WR", fantasy_positions: ["WR"], college: "Ohio State", birth_date: null,
  team: null, active: true, rookie_year: 2027, ...over,
});
const prospect = (id: string, name: string, over: Partial<LinkableProspect> = {}): LinkableProspect => ({
  id, name, position: "WR", school: "Ohio State", birthday: null, draft_class_year: 2027, ...over,
});

const ROOKIES = [
  rookie("10", "Jeremiah Smith"),
  rookie("11", "Sam Twin"), rookie("12", "Sam Twin"),
  rookie("13283", "Hollywood Smothers", { position: "RB", fantasy_positions: ["RB"], college: null, rookie_year: null }),
  rookie("14000", "Daylan Smothers", { position: "RB", fantasy_positions: ["RB"], college: "Texas" }),
];
const PROSPECTS = [
  prospect("a", "Jeremiah Smith", { overall_rank: 1 }),
  prospect("b", "Sam Twin", { overall_rank: 2 }),
  prospect("c", "Hollywood Smothers", { position: "RB", school: "Texas", overall_rank: 3 }),
  prospect("d", "Not Listed", { overall_rank: 4 }),
  prospect("e", "Old Class", { draft_class_year: 2026 }),
];

function state(over: Partial<SleeperLinksState> = {}): SleeperLinksState {
  const list = { since: 2026, fetchedAt: new Date(Date.now() - 5 * 60_000).toISOString(), rookies: ROOKIES };
  const plans = new Map([2026, 2027].map((y) => [y, planSleeperLinks(PROSPECTS, y, ROOKIES, list.fetchedAt)]));
  return {
    list, reading: false, listError: null, saveState: "ok", saveError: null, plans, taken: new Set(),
    pick: vi.fn(async () => true), notHim: vi.fn(async () => true), reset: vi.fn(async () => true), recheck: vi.fn(),
    ...over,
  };
}

// A call disables the buttons until it settles, so each click waits for it.
const click = (el: HTMLElement) => act(async () => { fireEvent.click(el); });
const card = (name: string) => screen.getByText(name, { selector: "span.font-semibold" }).closest("li")!;

describe("SleeperLinksTab", () => {
  it("opens on the class being scouted with its counts, the rows that need a look first", () => {
    render(<SleeperLinksTab s={state()} defaultYear={2027} />);
    expect((screen.getByLabelText("Class") as HTMLSelectElement).value).toBe("2027");
    expect(screen.getByText(/Sleeper read 5 min ago · lists 4 of the 2027 class/)).toBeTruthy();
    expect(screen.getByText("Linked 1 of 4")).toBeTruthy();
    expect(screen.getByText("To pick 1")).toBeTruthy();
    expect(screen.getByText("No class on Sleeper 1")).toBeTruthy();
    expect(screen.getByText("Not listed yet 1")).toBeTruthy();
    // Needs a look: the pick, then the maybe; not the linked or the waiting.
    expect(screen.queryByText("Jeremiah Smith", { selector: "span.font-semibold" })).toBeNull();
    expect(screen.queryByText("Not Listed", { selector: "span.font-semibold" })).toBeNull();
    const names = screen.getAllByText(/Sam Twin|Hollywood Smothers/, { selector: "span.font-semibold" }).map((e) => e.textContent);
    expect(names).toEqual(["Sam Twin", "Hollywood Smothers"]);
  });

  it("This is him / Not him on a candidate call the hook with the right ids", async () => {
    const s = state();
    render(<SleeperLinksTab s={s} defaultYear={2027} />);
    const twin = card("Sam Twin");
    const buttons = within(twin).getAllByRole("button", { name: "This is him" });
    expect(buttons).toHaveLength(2);
    await click(buttons[1]);
    expect(s.pick).toHaveBeenCalledWith("b", expect.objectContaining({ player_id: "12" }));
    await click(within(twin).getAllByRole("button", { name: "Not him" })[0]);
    expect(s.notHim).toHaveBeenCalledWith("b", "11");
  });

  it("Find on Sleeper searches the class by name for a miss", async () => {
    const s = state();
    render(<SleeperLinksTab s={s} defaultYear={2027} />);
    const row = card("Hollywood Smothers");
    fireEvent.click(within(row).getByRole("button", { name: "Find on Sleeper" }));
    const box = within(row).getByLabelText("Find Hollywood Smothers on Sleeper") as HTMLInputElement;
    expect(box.value).toBe("Smothers");
    expect(within(row).getByText("Daylan Smothers")).toBeTruthy();
    fireEvent.change(box, { target: { value: "zzz" } });
    expect(within(row).getByText(/Nobody by that name/)).toBeTruthy();
    fireEvent.change(box, { target: { value: "Daylan" } });
    await click(within(row).getAllByRole("button", { name: "This is him" }).at(-1)!);
    expect(s.pick).toHaveBeenCalledWith("c", expect.objectContaining({ player_id: "14000" }));
    // A pick that saved closes the search.
    expect(within(row).queryByLabelText("Find Hollywood Smothers on Sleeper")).toBeNull();
  });

  it("All shows the linked rows with how they matched, and Not him / Start over on them", async () => {
    const s = state();
    render(<SleeperLinksTab s={s} defaultYear={2027} />);
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    const smith = card("Jeremiah Smith");
    expect(within(smith).getByText("Linked")).toBeTruthy();
    expect(within(smith).getByText(/Same name · Ohio State \(his school\)/)).toBeTruthy();
    await click(within(smith).getByRole("button", { name: "Not him" }));
    expect(s.notHim).toHaveBeenCalledWith("a", "10");
    await click(within(smith).getByRole("button", { name: "Start over" }));
    expect(s.reset).toHaveBeenCalledWith("a");
    expect(within(card("Not Listed")).getByText("Not listed yet")).toBeTruthy();
  });

  it("switches class, and says when Sleeper lists none of it", () => {
    render(<SleeperLinksTab s={state()} defaultYear={2027} />);
    fireEvent.change(screen.getByLabelText("Class"), { target: { value: "2026" } });
    expect(screen.getByText(/lists 0 of the 2026 class/)).toBeTruthy();
    expect(screen.getByText("Sleeper lists none of the 2026 class yet.")).toBeTruthy();
  });

  it("Re-check, and the read / save errors", () => {
    const s = state({ listError: "Couldn't read Sleeper's rookies.", saveError: "Couldn't save: is migration 110 applied? Nothing changed." });
    render(<SleeperLinksTab s={s} defaultYear={2027} />);
    fireEvent.click(screen.getByRole("button", { name: "Re-check now" }));
    expect(s.recheck).toHaveBeenCalled();
    expect(screen.getByText("Couldn't read Sleeper's rookies.")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("migration 110");
  });
});
