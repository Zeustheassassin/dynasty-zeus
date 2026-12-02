import type { LeagueHubTab } from "./types";

export const LEAGUE_HUB_GROUPS: Array<{
  id: string;
  label: string;
  tabs: Array<{ id: LeagueHubTab; label: string }>;
}> = [
  {
    id: "SUMMARY",
    label: "Summary",
    tabs: [
      { id: "OVERVIEW", label: "League Overview" },
      { id: "SIMULATOR", label: "Season Simulator" },
      { id: "STANDINGS", label: "Standings" },
    ],
  },
  {
    id: "ROSTERS",
    label: "Rosters",
    tabs: [
      { id: "ROSTERS", label: "Rosters & Rules" },
      { id: "ROSTER_OVERVIEW", label: "Roster Overview" },
      { id: "ROSTER_CRUNCH", label: "Roster Crunch" },
      { id: "OPP_ROSTERS", label: "Opponent Rosters" },
      { id: "STARTERS", label: "Suggested Starters" },
    ],
  },
  {
    id: "ACTIVITY",
    label: "Activity",
    tabs: [
      { id: "ACTIVITY", label: "Activity Feed" },
    ],
  },
];
