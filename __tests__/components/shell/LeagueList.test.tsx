// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup, screen } from "@testing-library/react";
import LeagueList from "@/components/shell/LeagueList";
import type { ShellLeague } from "@/components/shell/useShellLeagues";

afterEach(cleanup);

const league = (id: string, name: string, playoff: ShellLeague["playoff"]): ShellLeague => ({
  id, name, avatar: null, grade: null, gradeTitle: "", commissioner: false,
  needsDoing: 0, needsDoingTitle: "", awaitingRenewal: false, playoff,
});

// The user, 12/16: in the playoffs, show which leagues they are still alive in and which they are out of.
describe("LeagueList playoff marks", () => {
  it("a trophy where the user is alive (gold once champion); the name dimmed where they missed or lost; nothing outside the playoffs", () => {
    render(
      <LeagueList
        leagues={[
          league("A", "Alive League", { kind: "alive", round: 2 }),
          league("C", "Champ League", { kind: "champion" }),
          league("O", "Out League", { kind: "out", round: 1 }),
          league("M", "Missed League", { kind: "missed" }),
          league("R", "Regular League", null),
        ]}
        selectedId={null}
        allSelected={false}
        disabled={false}
        onSelectAll={() => {}}
        onSelect={() => {}}
      />,
    );
    const alive = screen.getByRole("img", { name: "Still alive in the playoffs: round 2" });
    expect(alive.className).toContain("text-good");
    expect(screen.getByRole("img", { name: "Champion" }).className).toContain("text-gold");

    const row = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });
    expect(row("Out League").textContent).toContain("Out of the playoffs: lost in round 1");
    const nameOf = (name: string) => row(name).querySelector(`[title^="${name}"]`)!;
    expect(nameOf("Out League").className).toContain("text-ink-3");
    expect(row("Missed League").textContent).toContain("Missed the playoffs");
    expect(nameOf("Alive League").className).not.toContain("text-ink-3");
    expect(nameOf("Alive League").getAttribute("title")).toBe("Alive League · Still alive in the playoffs: round 2");
    expect(nameOf("Regular League").className).not.toContain("text-ink-3");
    expect(row("Regular League").querySelector("svg")).toBeNull();
  });
});
