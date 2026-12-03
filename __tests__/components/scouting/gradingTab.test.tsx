import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import GradingChecks from "@/components/scouting/stats/GradingChecks";
import { tagCols, tagRow } from "@/components/scouting/stats/tagCols";
import { EMPTY_GRADING_DATA } from "@/lib/scouting/aeComponents";
import { TAG_STATS } from "@/lib/scouting/tagStats";
import type { Prospect, RBPlay, ScoutingGame } from "@/lib/types";

afterEach(() => { cleanup(); window.localStorage.clear(); });

describe("tag stat columns", () => {
  it("pair each stat with its own sample size", () => {
    for (const pos of ["QB", "RB", "WR", "TE"] as const) {
      const cols = tagCols(pos);
      expect(cols.length).toBe(TAG_STATS[pos].length * 2);
      for (const s of TAG_STATS[pos]) {
        const c = cols.find((x) => x.key === s.key)!;
        expect(c.weightBy).toBe(`${s.key}_n`);
        expect(cols.find((x) => x.key === `${s.key}_n`)).toBeDefined();
      }
    }
  });

  it("read — for a prospect charted before the tags, with n 0", () => {
    const row = tagRow("WR", undefined);
    expect(row.tag_wr_press).toBeNull();
    expect(row.tag_wr_press_n).toBe(0);
    expect(tagRow("WR", { tag_wr_press: { rate: 62.345, n: 14 } }).tag_wr_press).toBe(62.3);
  });
});

describe("Analysis → Grading", () => {
  it("shows the four checks, with every tag off and waiting on tagged plays", () => {
    const games = [{ id: "g", prospect_id: "r", season_year: 2025, created_at: "2026-06-01T00:00:00Z" }] as ScoutingGame[];
    const rbPlays = Array.from({ length: 20 }, (_, i) => ({ game_id: "g", run_type: "inside_zone", formation: "gun", success: i % 2 === 0, loaded_box: false, unblocked_defender: false })) as RBPlay[];
    render(
      <GradingChecks
        prospects={[{ id: "r", position: "RB" } as Prospect]}
        games={games} qbPlays={[]} rbPlays={rbPlays} tePlays={[]}
        gameRouteCells={null} gradingData={EMPTY_GRADING_DATA}
      />,
    );
    for (const h of ["Difficulty tags (tag correction)", "Garbage time", "Era scale check", "AE Score components"]) {
      expect(screen.getByRole("heading", { name: h })).toBeTruthy();
    }
    expect(screen.getAllByText(/^Off: needs/).length).toBeGreaterThan(5);
    expect(screen.getAllByText("YPRR").length).toBeGreaterThan(0);
  });
});

describe("Analysis → Grading: the full bar on the page (2026-12-03)", () => {
  // Eight RBs, 90 tagged runs each; red-zone runs succeed far less often.
  const ids = Array.from({ length: 8 }, (_, k) => `r${k}`);
  const games = ids.map((id) => ({ id: `g-${id}`, prospect_id: id, season_year: 2025, created_at: "2026-06-01T00:00:00Z" })) as ScoutingGame[];
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rbPlays = ids.flatMap((id) => Array.from({ length: 90 }, (_, i) => {
    const red_zone = i % 3 === 0;
    return {
      game_id: `g-${id}`, run_type: "inside_zone", formation: "gun", success: rand() < (red_zone ? 0.2 : 0.6), loaded_box: false, unblocked_defender: false,
      red_zone, third_fourth_down: false, short_yardage: false, garbage_time: false, hit_behind_line: false,
    };
  })) as RBPlay[];
  const page = (playsReady: boolean) => (
    <GradingChecks
      prospects={ids.map((id) => ({ id, position: "RB" }) as Prospect)}
      games={games} qbPlays={[]} rbPlays={rbPlays} tePlays={[]}
      gameRouteCells={null} gradingData={EMPTY_GRADING_DATA}
      playsReady={playsReady} dueMarksState="ok"
    />
  );

  it("checks a tag that's better held out against chance, then lists it in Due now once it clears", async () => {
    render(page(true));
    // Before the check has finished the row doesn't read as passing, and Due now doesn't list it.
    expect(screen.queryByText(/clears the bar$/)).toBeNull();
    expect(screen.getByText(/Checking 1 test against chance/)).toBeTruthy();
    expect(await screen.findByText("Clears the bar (p .005): can be switched on", {}, { timeout: 20000 })).toBeTruthy();
    expect(screen.getByText("RB SRAE: the Red zone tag clears the bar")).toBeTruthy();
    expect(screen.queryByText(/against chance…/)).toBeNull();
  }, 30000);

  it("doesn't start a chance check until the plays have loaded", () => {
    render(page(false));
    expect(screen.getByText("Chance check waits for the plays")).toBeTruthy();
    expect(screen.queryByText(/clears the bar$/)).toBeNull();
  });
});
