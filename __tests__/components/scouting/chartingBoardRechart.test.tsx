// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import ChartingBoard, { type ChartingBoardProps } from "@/components/scouting/shared/ChartingBoard";
import type { OverviewData } from "@/components/scouting/overview/ProspectOverview";
import type { Prospect, ScoutingGame } from "@/lib/types";

// 2026-12-28, the user: "put on each game when it was charted ... the Date",
// and "the ability to rechart a game". Each game's row says when its plays were
// saved; ↻ asks first, then hands the game to the board's rechart.

vi.mock("@/components/scouting/overview/ProspectOverview", () => ({ default: () => null }));
vi.mock("@/components/scouting/overview/ProspectScorePieces", () => ({ default: () => null }));
vi.mock("@/components/scouting/overview/ProspectProduction", () => ({ default: () => null }));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
beforeEach(() => localStorage.clear());

// Midday, so the local day is the same in any US time zone. A game created before 2026-05-01 is an imported one.
const at = (day: string) => `${day}T18:00:00Z`;
const g = (id: string, opponent: string, created: string, extra: Partial<ScoutingGame> = {}) =>
  ({ id, prospect_id: "p", season_year: 2025, opponent, game_type: "regular", created_at: created, ...extra }) as ScoutingGame;

const GAMES = [
  g("charted", "Texas", at("2026-10-01")),
  g("imported", "Iowa", at("2026-04-30")),
  g("empty", "Michigan", at("2026-11-20")),
  g("redone", "Illinois", at("2026-12-01"), { recharted_at: at("2026-12-01") }),
];

function props(extra: Partial<ChartingBoardProps> = {}): ChartingBoardProps {
  return {
    prospect: { id: "p", name: "Darius Taylor", position: "RB", school: "Minnesota", draft_class_year: 2027 } as Prospect,
    config: { positionLabel: "RB", accentColor: "green", rolePos: "RB" },
    overviewData: {} as OverviewData,
    tab: "chart", games: GAMES, selectedGameId: "charted", loading: false,
    gamePlayCounts: { charted: 34, imported: 20, redone: 12 },
    gameCharted: {
      charted: { first: at("2026-10-03"), last: at("2026-10-05") },
      imported: { first: at("2026-04-30"), last: at("2026-04-30") },
      redone: { first: at("2026-12-02"), last: at("2026-12-02") },
    },
    showAddGame: false, newGame: { year: 2025, opponent: "", type: "regular" }, savingGame: false, gameError: null,
    editBio: false, bio: {}, savingBio: false,
    onBack: vi.fn(), onTabChange: vi.fn(), onSelectGame: vi.fn(), onToggleAddGame: vi.fn(), onNewGameChange: vi.fn(),
    onAddGame: vi.fn(), onDeleteGame: vi.fn(), onUpdateGame: vi.fn(), onToggleEditBio: vi.fn(), onBioChange: vi.fn(), onSaveBio: vi.fn(),
    onRechartGame: vi.fn(async () => true),
    renderPlayLogger: () => null,
    renderGamesTable: () => null,
    ...extra,
  };
}

describe("ChartingBoard games: when each was charted", () => {
  it("says the days its plays were saved, imported, logged only, or recharted", () => {
    render(<ChartingBoard {...props()} />);
    // The year shows only once the date isn't this year's.
    expect(screen.getByText(/· Charted Oct 3(, 2026)? – Oct 5(, 2026)?$/)).toBeTruthy();
    expect(screen.getByText(/· Imported Apr 30(, 2026)?$/)).toBeTruthy();
    expect(screen.getByText(/· Logged Nov 20(, 2026)?$/)).toBeTruthy();
    expect(screen.getByText(/· Recharted Dec 2(, 2026)?$/)).toBeTruthy();
  });
});

describe("ChartingBoard games: rechart", () => {
  it("offers it only on a game with plays", () => {
    render(<ChartingBoard {...props()} />);
    expect(screen.getByRole("button", { name: "Rechart game 2025 Texas" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Rechart game 2025 Michigan" })).toBeNull();
  });

  it("asks first, saying the plays are kept, and recharts on yes", async () => {
    const ask = vi.spyOn(window, "confirm").mockReturnValue(true);
    const p = props();
    render(<ChartingBoard {...p} />);
    fireEvent.click(screen.getByRole("button", { name: "Rechart game 2025 Texas" }));
    await vi.waitFor(() => expect(p.onRechartGame).toHaveBeenCalledWith("charted"));
    const asked = ask.mock.calls[0][0] as string;
    expect(asked).toContain('Rechart "2025 Texas"?');
    expect(asked).toContain("Its 34 plays leave his numbers and go to the archive: kept, not deleted");
    expect(asked).not.toContain("imported game");
    expect(p.onSelectGame).not.toHaveBeenCalled();
  });

  it("says an imported game will count as charted in the app, and does nothing on no", async () => {
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    const p = props();
    render(<ChartingBoard {...p} />);
    fireEvent.click(screen.getByRole("button", { name: "Rechart game 2025 Iowa" }));
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(ask.mock.calls[0][0] as string).toContain("counts as charted in the app");
    expect(p.onRechartGame).not.toHaveBeenCalled();
  });

  it("has no button without a rechart to call, and shows a failure with the Add form closed", () => {
    render(<ChartingBoard {...props({ onRechartGame: undefined, gameError: "Rechart needs migration 146. Nothing changed." })} />);
    expect(screen.queryByRole("button", { name: /^Rechart game/ })).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe("Rechart needs migration 146. Nothing changed.");
  });
});
