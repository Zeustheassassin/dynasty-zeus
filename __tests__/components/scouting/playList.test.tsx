// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { PlayList, type PlayKind } from "@/components/scouting/shared/PlayList";

// The logger's play list and its filter by kind of play (2026-12-22): find the routes, the carries, the blocks,
// to go back in and edit one.

afterEach(cleanup);

type Kind = "carry" | "route" | "pass_block";
interface Play { id: string; kind: Kind }
const KINDS: PlayKind<Kind>[] = [
  { key: "carry", label: "Carries" },
  { key: "route", label: "Routes" },
  { key: "pass_block", label: "Pass block" },
];
const play = (id: string, kind: Kind): Play => ({ id, kind });
const list = (plays: Play[]) => (
  <PlayList plays={plays} kinds={KINDS} kindOf={(p) => p.kind}>
    {(p, n) => <div key={p.id} data-testid="row">{n}:{p.kind}</div>}
  </PlayList>
);
const rows = () => screen.getAllByTestId("row").map((r) => r.textContent);

describe("PlayList", () => {
  const plays = [play("a", "carry"), play("b", "route"), play("c", "carry"), play("d", "route")];

  it("shows every play newest first, numbered in the order logged", () => {
    render(list(plays));
    expect(rows()).toEqual(["4:route", "3:carry", "2:route", "1:carry"]);
    expect(screen.getByText("Plays This Game (4)")).toBeTruthy();
  });

  it("filters to one kind and keeps each play's real number", () => {
    render(list(plays));
    fireEvent.click(screen.getByRole("button", { name: /Routes/ }));
    expect(rows()).toEqual(["4:route", "2:route"]);
    expect(screen.getByText("Plays This Game (2 of 4)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(rows()).toHaveLength(4);
  });

  it("has a button only for the kinds in this game, each with its count", () => {
    render(list(plays));
    expect(screen.getByRole("button", { name: /Carries/ }).textContent).toBe("Carries 2");
    expect(screen.queryByRole("button", { name: /Pass block/ })).toBeNull();
  });

  it("has no filter when every play is the same kind", () => {
    render(list([play("a", "carry"), play("b", "carry")]));
    expect(screen.queryByRole("button", { name: "All" })).toBeNull();
    expect(rows()).toHaveLength(2);
  });

  it("goes back to every play when a new one is logged", () => {
    const { rerender } = render(list(plays));
    fireEvent.click(screen.getByRole("button", { name: /Routes/ }));
    rerender(list([...plays, play("e", "carry")]));
    expect(rows()).toEqual(["5:carry", "4:route", "3:carry", "2:route", "1:carry"]);
  });

  it("keeps the filter through an edit, and drops it when its last play is deleted", () => {
    const { rerender } = render(list(plays));
    fireEvent.click(screen.getByRole("button", { name: /Routes/ }));
    rerender(list(plays.map((p) => ({ ...p }))));
    expect(rows()).toEqual(["4:route", "2:route"]);
    rerender(list([play("a", "carry"), play("c", "carry"), play("x", "pass_block")]));
    expect(rows()).toEqual(["3:pass_block", "2:carry", "1:carry"]);
  });
});
