import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import GradingChecks from "@/components/scouting/stats/GradingChecks";
import DueNowTab from "@/components/scouting/stats/DueNowTab";
import { tagCols, tagRow } from "@/components/scouting/stats/tagCols";
import { EMPTY_GRADING_DATA } from "@/lib/scouting/aeComponents";
import { TAG_STATS } from "@/lib/scouting/tagStats";
import type { Prospect, QBPlay, RBPlay, ScoutingGame } from "@/lib/types";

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
    for (const h of ["Difficulty tags (tag correction)", "Era scale check", "AE Score components"]) {
      expect(screen.getByRole("heading", { name: h })).toBeTruthy();
    }
    // Garbage time is no longer charted or tested (2026-12-16).
    expect(screen.queryByRole("heading", { name: "Garbage time" })).toBeNull();
    // The tags that are off and still charted: QB tight window and TE routes' red zone, 3rd/4th down, short yardage.
    expect(screen.getAllByText(/^Off: needs/).length).toBe(4);
    expect(screen.getAllByText("YPRR").length).toBeGreaterThan(0);
  });
});

describe("Analysis → Grading: the full bar on the page (2026-12-03)", () => {
  // Eight QBs, 90 tagged throws each; tight-window throws are on target far less often. (A QB tag: every RB
  // tag that's still charted is on since 2026-12-16, so none is left for the chance check.)
  const ids = Array.from({ length: 8 }, (_, k) => `q${k}`);
  const games = ids.map((id) => ({ id: `g-${id}`, prospect_id: id, season_year: 2025, created_at: "2026-06-01T00:00:00Z" })) as ScoutingGame[];
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const qbPlays = ids.flatMap((id) => Array.from({ length: 90 }, (_, i) => {
    const tight_window = i % 3 === 0;
    return {
      game_id: `g-${id}`, play_type: "pass", accuracy: rand() < (tight_window ? 0.2 : 0.6) ? "on_target" : "high", completion: "caught",
      depth_zone: "short_center", timing: "first_option", tight_window, play_action: false, better_option_missed: false,
    };
  })) as QBPlay[];
  const prospects = ids.map((id) => ({ id, position: "QB" }) as Prospect);
  const page = (playsReady: boolean, onOpenDueNow?: () => void) => (
    <GradingChecks
      prospects={prospects}
      games={games} qbPlays={qbPlays} rbPlays={[]} tePlays={[]}
      gameRouteCells={null} gradingData={EMPTY_GRADING_DATA}
      playsReady={playsReady} onOpenDueNow={onOpenDueNow} dueCount={2}
    />
  );

  it("checks a tag that's better held out against chance, and says where it stands once it clears", async () => {
    render(page(true));
    expect(screen.getByText("Checking against chance…")).toBeTruthy();
    expect(await screen.findByText("Clears the bar (p .005): can be switched on", {}, { timeout: 20000 })).toBeTruthy();
    // Due now isn't on this page any more (site revamp R16).
    expect(screen.queryByRole("region", { name: "Due now" })).toBeNull();
  }, 30000);

  it("points to the Due now tab", () => {
    const open = vi.fn();
    render(page(false, open));
    fireEvent.click(screen.getByRole("button", { name: "Due now tab (2 due)" }));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("Due now lists the tag once it clears the full bar, and loads the plays it needs", async () => {
    const load = vi.fn();
    render(
      <DueNowTab
        prospects={prospects} games={games} qbPlays={qbPlays} rbPlays={[]} tePlays={[]}
        gameRouteCells={null} gradingData={EMPTY_GRADING_DATA} loadPositionPlays={load} playsReady
        dueCalendar={[]} dueMarks={null} dueMarksState="ok" onMarkDue={async () => null} onUnmarkDue={async () => null}
      />,
    );
    expect(load.mock.calls.map((c) => c[0]).sort()).toEqual(["QB", "RB", "TE"]);
    // Before the check has finished Due now doesn't list it.
    expect(screen.getByText(/Checking 1 test against chance/)).toBeTruthy();
    expect(screen.queryByText("QB AAE: the Tight window tag clears the bar")).toBeNull();
    expect(await screen.findByText("QB AAE: the Tight window tag clears the bar", {}, { timeout: 20000 })).toBeTruthy();
    expect(screen.queryByText(/against chance…/)).toBeNull();
  }, 30000);

  it("doesn't start a chance check until the plays have loaded", () => {
    render(page(false));
    expect(screen.getByText("Chance check waits for the plays")).toBeTruthy();
    expect(screen.queryByText(/clears the bar$/)).toBeNull();
  });
});
