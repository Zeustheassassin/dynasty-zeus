// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import ChartingBoard, { type ChartingBoardProps } from "@/components/scouting/shared/ChartingBoard";
import type { OverviewData } from "@/components/scouting/overview/ProspectOverview";
import type { Prospect, ScoutingGame } from "@/lib/types";

// 2026-12-04, the user: "If i log a game i already watched ... will it flag it?"
// His board's + Add flags a game he already has (same season and opponent):
// the first Add Game shows the warning, Add anyway saves it.

vi.mock("@/components/scouting/overview/ProspectOverview", () => ({ default: () => null }));
vi.mock("@/components/scouting/overview/ProspectScorePieces", () => ({ default: () => null }));
vi.mock("@/components/scouting/overview/ProspectProduction", () => ({ default: () => null }));

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const game = { id: "g1", prospect_id: "p", season_year: 2026, opponent: "Penn State", game_type: "regular" } as ScoutingGame;

function props(opponent: string, year = 2026): ChartingBoardProps {
  return {
    prospect: { id: "p", name: "Darius Taylor", position: "RB", school: "Minnesota", draft_class_year: 2027 } as Prospect,
    config: { positionLabel: "RB", accentColor: "green", rolePos: "RB" },
    overviewData: {} as OverviewData,
    tab: "chart", games: [game], selectedGameId: "g1", loading: false, gamePlayCounts: { g1: 54 },
    showAddGame: true, newGame: { year, opponent, type: "regular" }, savingGame: false, gameError: null,
    editBio: false, bio: {}, savingBio: false,
    onBack: vi.fn(), onTabChange: vi.fn(), onSelectGame: vi.fn(), onToggleAddGame: vi.fn(), onNewGameChange: vi.fn(),
    onAddGame: vi.fn(), onDeleteGame: vi.fn(), onUpdateGame: vi.fn(), onToggleEditBio: vi.fn(), onBioChange: vi.fn(), onSaveBio: vi.fn(),
    renderPlayLogger: () => null,
    renderGamesTable: () => null,
  };
}

describe("ChartingBoard + Add: already logged", () => {
  it("flags the same season and opponent first, then Add anyway saves it", () => {
    const p = props("  penn   state ");
    render(<ChartingBoard {...p} />);
    fireEvent.click(screen.getByRole("button", { name: "Add Game" }));
    expect(p.onAddGame).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("Already logged: 2026 Penn State, charted, 54 plays");
    fireEvent.click(screen.getByRole("button", { name: "Add anyway" }));
    expect(p.onAddGame).toHaveBeenCalledTimes(1);
  });

  it("adds a new opponent, or the same opponent in another season, straight away", () => {
    const a = props("Ohio State");
    render(<ChartingBoard {...a} />);
    fireEvent.click(screen.getByRole("button", { name: "Add Game" }));
    expect(a.onAddGame).toHaveBeenCalledTimes(1);
    cleanup();
    const b = props("Penn State", 2025);
    render(<ChartingBoard {...b} />);
    fireEvent.click(screen.getByRole("button", { name: "Add Game" }));
    expect(b.onAddGame).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
