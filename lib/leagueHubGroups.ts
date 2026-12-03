import type { LeagueHubTab } from "./types";

// The League screen (site revamp R5, 2026-12-02): one page per league that opens downward
// (components/LeagueHub/LeaguePage.tsx, lib/leaguePage.ts), and three views of every league at once
// behind "All leagues" in the sidebar. The old one-league tabs are parts of the page now.
export const LEAGUE_HUB_GROUPS: Array<{
  id: string;
  label: string;
  tabs: Array<{ id: LeagueHubTab; label: string }>;
}> = [
  {
    id: "LEAGUE",
    label: "This league",
    tabs: [{ id: "LEAGUE", label: "This league" }],
  },
  {
    id: "ALL",
    label: "All leagues",
    tabs: [
      { id: "OVERVIEW", label: "League Overview" },
      { id: "ROSTER_OVERVIEW", label: "Roster Overview" },
      { id: "ROSTER_CRUNCH", label: "Roster Crunch" },
    ],
  },
];
