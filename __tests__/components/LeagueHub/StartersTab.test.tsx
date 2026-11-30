// @vitest-environment jsdom
// The Lineup Coach with the model (stage 12 of the prediction-model plan): the toggle, expected points = line ×
// chance to play, the chance chip, the model's "out" tag, the real range and the win chance from the simulated games,
// and "Most points" / "Best win chance" in place of Balanced / Lean Volatile. The consensus mode stays as it was.
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, waitFor, fireEvent } from "@testing-library/react";
import type { ProjectionRow, SleeperLeague, SleeperMatchup, SleeperNFLState, SleeperPlayer, SleeperRoster, TeamGameState } from "@/lib/types";
import type { LineupProjections } from "@/app/hooks/useLineupProjections";
import { WeekDraws } from "@/lib/projections/lineupSim";
import { RANGES_MODEL } from "@/lib/projections/rangesModel";
import { DEFAULT_SCORING } from "@/lib/helpers/scoring";

afterEach(cleanup);

const HOUR = 3_600_000;
const KICK = Date.now() + 30 * HOUR;
const LEAGUE = {
  league_id: "L1", name: "Test League", season: "2026", season_type: "regular", status: "in_season", sport: "nfl", total_rosters: 2,
  roster_positions: ["QB", "WR", "FLEX", "BN", "BN", "BN"], settings: { playoff_week_start: 15, playoff_teams: 4, num_teams: 2 },
  scoring_settings: DEFAULT_SCORING, avatar: null, draft_id: null, previous_league_id: null,
} as unknown as SleeperLeague;
const pl = (id: string, position: string, team: string, injury_status: string | null = null) =>
  ({ player_id: id, full_name: `Player ${id}`, position, team, status: "Active", injury_status, fantasy_positions: [position] }) as unknown as SleeperPlayer;
const PLAYERS: Record<string, SleeperPlayer> = {
  qb1: pl("qb1", "QB", "SF"), wr1: pl("wr1", "WR", "SF"), wr2: pl("wr2", "WR", "SF", "Questionable"), rb1: pl("rb1", "RB", "SF"),
  wr9: pl("wr9", "WR", "SF", "Out"),
  qb2: pl("qb2", "QB", "SEA"), wr3: pl("wr3", "WR", "SEA"), rb2: pl("rb2", "RB", "SEA"),
};
const ROSTER = { roster_id: 1, owner_id: "me", league_id: "L1", players: ["qb1", "wr1", "wr2", "rb1", "wr9"], starters: ["qb1", "wr1", "wr2"], reserve: null, taxi: null } as unknown as SleeperRoster;
const MATCHUPS = [
  { matchup_id: 1, roster_id: 1, points: 0, starters: ["qb1", "wr1", "wr2"], players_points: {} },
  { matchup_id: 1, roster_id: 2, points: 0, starters: ["qb2", "wr3", "rb2"], players_points: {} },
] as unknown as SleeperMatchup[];

vi.mock("@/lib/LeagueContext", () => ({ useLeague: () => ({ selectedLeague: LEAGUE, users: { 2: "Rival" } }) }));
vi.mock("@/lib/RosterContext", () => ({ useMyRoster: () => ({ myRoster: ROSTER }) }));
vi.mock("@/lib/ValuesContext", () => ({ useValues: () => ({ leagueAdjustedRedraftValues: {} }) }));
vi.mock("@/lib/sleeperApi", () => ({ sleeperApi: { getLeagueMatchups: vi.fn(async () => MATCHUPS) } }));

import StartersTab from "@/components/LeagueHub/StartersTab";

const QB = { pass_att: 34, pass_cmp: 22, pass_inc: 12, pass_yd: 250, pass_td: 1.8, pass_int: 0.7, rush_att: 3, rush_yd: 15 };
const WR = { rec_tgt: 9, rec: 6, rec_yd: 80, rec_td: 0.5 };
const RB = { rush_att: 15, rush_yd: 65, rush_td: 0.5, rec_tgt: 3, rec: 2.4, rec_yd: 18 };
const LINES: Array<[string, string, "QB" | "RB" | "WR", Record<string, number>, number, string]> = [
  ["qb1", "SF", "QB", QB, 1, "G1"], ["wr1", "SF", "WR", WR, 1, "G1"], ["wr2", "SF", "WR", { ...WR, rec_yd: 90 }, 0.5, "G1"], ["rb1", "SF", "RB", RB, 1, "G1"],
  ["qb2", "SEA", "QB", QB, 1, "G1"], ["wr3", "SEA", "WR", WR, 1, "G1"], ["rb2", "SEA", "RB", RB, 1, "G1"],
];
const modelRows: ProjectionRow[] = LINES.map(([id, team, pos, stats, pPlay, gameId]) => ({
  sleeperId: id, full_name: `Player ${id}`, position: pos, team, fpts: Math.round(
    (stats.rec ?? 0) + 0.1 * ((stats.rec_yd ?? 0) + (stats.rush_yd ?? 0)) + 6 * ((stats.rec_td ?? 0) + (stats.rush_td ?? 0)) + 0.04 * (stats.pass_yd ?? 0) + 4 * (stats.pass_td ?? 0) - (stats.pass_int ?? 0)
  ) , sources: ["model"], kickoffAt: KICK, stats, sourceFpts: null, sourceWeights: { model: 1 },
  model: { pPlay, savedAt: Date.now() - HOUR, kickoffAt: KICK, fixedChance: false, gameId, call: id === "wr1" ? "×1.25" : null },
}));
const draws = new WeekDraws(RANGES_MODEL, LINES.map(([id, team, pos, stats, pPlay, gameId]) => ({ sleeperId: id, gsis: `g${id}`, gameId, team, pos, stats, chance: pPlay })), 1000);

const schedule = (): Record<string, TeamGameState> => {
  const out: Record<string, TeamGameState> = {};
  for (let i = 0; i < 12; i++) out[`T${i}`] = { kickoffAt: KICK, state: "Upcoming" };
  return { ...out, SF: { kickoffAt: KICK, state: "Upcoming", opponent: "SEA" }, SEA: { kickoffAt: KICK, state: "Upcoming", opponent: "SF" } } as Record<string, TeamGameState>;
};
const nflState = { week: 13, season_type: "regular", season: "2026" } as unknown as SleeperNFLState;
const availability = { players: PLAYERS, news: {}, overrides: {}, setOverride: vi.fn() };

const lp = (over: Partial<LineupProjections> = {}): LineupProjections => ({
  enabled: true, season: 2026, week: 13, choice: "model", setChoice: vi.fn(), verdict: null, wanted: "model", active: "model",
  modelStatus: "ready", modelError: null,
  modelWeek: { season: 2026, week: 13, takenAt: Date.now() - HOUR, lines: new Map(), simLines: [], ruledOut: new Map([["wr9", "Out (Sleeper)"]]) },
  rows: modelRows, draws, chanceAt: 0, ...over,
});

describe("StartersTab with the model (stage 12)", () => {
  it("scores line × chance to play, tags the model's outs, and shows the range and the win chance", async () => {
    render(<StartersTab projectionData={modelRows} nflState={nflState} scheduleByTeam={schedule()} availability={availability} lineupProjections={lp()} />);
    expect(screen.getByText(/the model's projections \(with your calls\)/)).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Model" }).getAttribute("aria-checked")).toBe("true");
    // wr2 plays half the time: the chip, and the coach would rather start the healthy RB in the flex.
    expect(screen.getAllByText("50%").length).toBeGreaterThan(0);
    expect(screen.getAllByText("OUT (model)").length).toBeGreaterThan(0);
    expect(screen.getAllByText("CALL").length).toBeGreaterThan(0);
    expect(screen.getByText(/Expected points improve by/)).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/Win chance:/)).toBeTruthy(), { timeout: 5000 });
    expect(screen.getByText(/Suggested lineup:/).textContent).toMatch(/bust/);
    expect(screen.getByRole("button", { name: "Most points" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Best win chance" })).toBeTruthy();
  });

  it("keeps the consensus view as it was", () => {
    const consensus: ProjectionRow[] = modelRows.map((r) => ({ ...r, model: null, sources: ["sleeper"], sourceWeights: { sleeper: 1 } }));
    const setChoice = vi.fn();
    render(<StartersTab projectionData={consensus} nflState={nflState} scheduleByTeam={schedule()} availability={availability}
      lineupProjections={lp({ choice: null, setChoice, wanted: "consensus", active: "consensus", modelStatus: "off", modelWeek: null, rows: [], draws: null })} />);
    expect(screen.getByText(/consensus projections/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Balanced" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Lean Volatile" })).toBeTruthy();
    expect(screen.queryByText(/Win chance:/)).toBeNull();
    expect(screen.queryByText("OUT (model)")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Model" }));
    expect(setChoice).toHaveBeenCalledWith("model");
  });
});
