// Tests for the roster cards the League page, an owner's roster, User Scout and the shared roster page are built
// from (2026-12-06): a room's rank, the role bands, a row's second line, and the picks card.
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import {
  DangerChip, PicksCard, RoleGroups, RoomCard, RoomFacts, RosterRow, rosterRole, type RosterRole,
} from "@/components/roster/RosterCards";

afterEach(cleanup);

describe("rosterRole", () => {
  const roster = { starters: ["a"], reserve: ["b"], taxi: ["c"] };
  it("reads a player's spot, IR and taxi apart from the bench", () => {
    expect(["a", "b", "c", "d"].map((id) => rosterRole(roster, id))).toEqual(["starter", "ir", "taxi", "bench"]);
  });
  it("reads everyone as bench on a roster with no lists", () => {
    expect(rosterRole({}, "a")).toBe("bench");
  });
});

describe("RoomCard", () => {
  it("shows the room's rank of the league's teams, its value and its age", () => {
    render(<RoomCard label="QB room" title="QB" rank={3} teamCount={12} facts={<RoomFacts totalValue={18387} avgAge={24.6} />}>rows</RoomCard>);
    const card = screen.getByRole("region", { name: "QB room" });
    expect(within(card).getByRole("heading", { level: 3, name: "QB" })).toBeTruthy();
    expect(within(card).getByText("#3")).toBeTruthy();
    expect(within(card).getByTitle("3rd most QB value of 12 teams")).toBeTruthy();
    expect(card.textContent).toContain("Value 18,387 · Age 24.6");
  });

  it("shows a dash for a room with no rank, and no rank at all where none is given", () => {
    const { rerender } = render(<RoomCard label="TE room" title="TE" rank={0} teamCount={12} facts="x">rows</RoomCard>);
    expect(screen.getByTitle("No rank").textContent).toBe("—");
    rerender(<RoomCard label="Draft picks" title="Picks" facts="x">rows</RoomCard>);
    expect(screen.queryByTitle("No rank")).toBeNull();
  });

  it("takes the page's heading level", () => {
    render(<RoomCard heading="h2" label="QB room" title="QB" rank={1} facts="x">rows</RoomCard>);
    expect(screen.getByRole("heading", { level: 2, name: "QB" })).toBeTruthy();
  });
});

describe("RoleGroups", () => {
  const players: Array<{ id: string; role: RosterRole }> = [
    { id: "Starter One", role: "starter" }, { id: "Taxi One", role: "taxi" }, { id: "Bench One", role: "bench" },
    { id: "Starter Two", role: "starter" }, { id: "Hurt One", role: "ir" },
  ];
  it("lists Starters, Bench, IR and Taxi in that order, each with its count, and keeps the order inside a band", () => {
    render(<RoleGroups players={players}>{(p) => <li key={p.id}>{p.id}</li>}</RoleGroups>);
    expect(screen.getAllByRole("list").map((l) => l.getAttribute("aria-label"))).toEqual(["Starters", "Bench", "IR", "Taxi"]);
    const starters = screen.getByRole("list", { name: "Starters" });
    expect(within(starters).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Starter One", "Starter Two"]);
    expect(starters.previousElementSibling?.textContent).toBe("Starters2");
  });
  it("leaves out a band with nobody in it", () => {
    render(<RoleGroups players={players.filter((p) => p.role !== "ir")}>{(p) => <li key={p.id}>{p.id}</li>}</RoleGroups>);
    expect(screen.queryByRole("list", { name: "IR" })).toBeNull();
  });
});

describe("RosterRow", () => {
  it("shows the name, the value and the role under it (the shared page)", () => {
    render(<ol><RosterRow name="Drake Maye" role="Bench" value={6305} /></ol>);
    const row = screen.getByRole("listitem");
    expect(row.textContent).toBe("Drake Maye6,305Bench");
  });
  it("puts the app's chips and pills on the second line, and has no second line with nothing to put there", () => {
    const { rerender } = render(<ol><RosterRow name="Cole Kmet" value={229} chips={<DangerChip />} controls={<button type="button">Stance</button>} /></ol>);
    const row = screen.getByRole("listitem");
    expect(within(row).getByText("Danger")).toBeTruthy();
    expect(within(row).getByRole("button", { name: "Stance" })).toBeTruthy();
    rerender(<ol><RosterRow name="Cole Kmet" value={229} chips={null} controls={false} /></ol>);
    expect(screen.getByRole("listitem").lastElementChild?.childElementCount).toBe(0);
  });
});

describe("PicksCard", () => {
  it("bands the picks by season, an own pick as Own and a traded one by whose it was", () => {
    render(
      <PicksCard
        count={3}
        years={[
          { year: "2027", picks: [{ key: "a", label: "1.04", from: null }, { key: "b", label: "1st", from: "mikeh2300" }] },
          { year: "2028", picks: [{ key: "c", label: "2nd", from: null }] },
        ]}
      />
    );
    const card = screen.getByRole("region", { name: "Draft picks" });
    expect(card.textContent).toContain("3 picks owned");
    expect(within(card).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["1.04Own", "1stvia mikeh2300", "2ndOwn"]);
    expect(within(card).getByText("2027")).toBeTruthy();
    expect(within(card).getByText("2028")).toBeTruthy();
  });
  it("says so with no picks, and counts one pick in the singular", () => {
    const { rerender } = render(<PicksCard count={0} years={[]} />);
    expect(screen.getByText("No picks")).toBeTruthy();
    rerender(<PicksCard count={1} years={[{ year: "2027", picks: [{ key: "a", label: "1st", from: null }] }]} />);
    expect(screen.getByRole("region", { name: "Draft picks" }).textContent).toContain("1 pick owned");
  });
});
