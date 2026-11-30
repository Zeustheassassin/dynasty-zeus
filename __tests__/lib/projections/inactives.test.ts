// Tests for reading ESPN's game-day inactives (prediction model stage 9, the post-inactives refresh).

import { describe, it, expect } from "vitest";
import { espnAthleteId, INACTIVES_FROM_MS, readInactives, type EspnInjuryFeed } from "@/lib/projections/inactives";

const KICKOFF = Date.parse("2026-11-29T18:00:00Z");
const entry = (team: string, id: string, status: string, fantasy: string, date: string) => ({
  status, date, details: { fantasyStatus: { abbreviation: fantasy } },
  athlete: { team: { abbreviation: team }, links: [{ href: `https://www.espn.com/nfl/player/_/id/${id}/someone` }] },
});

const FEED: EspnInjuryFeed = {
  injuries: [
    { injuries: [
      entry("KC", "1", "Out", "INACTIVE", "2026-11-29T16:31Z"), // today's inactive
      entry("KC", "2", "Out", "OUT", "2026-11-27T19:00Z"), // ruled out Friday
      entry("KC", "3", "Questionable", "QUESTIONABLE", "2026-11-27T19:00Z"),
    ] },
    { injuries: [entry("WSH", "4", "Out", "INACTIVE", "2026-11-22T16:31Z")] }, // last week's
  ],
};
const IDS = new Map([["1", "KC-WR1"], ["2", "KC-RB"], ["3", "KC-TE"], ["4", "WAS-WR"]]);

describe("readInactives", () => {
  it("reads a team's list once it's out: its Out / inactive players, nobody else", () => {
    const kickoffs = new Map([["KC", KICKOFF], ["WAS", KICKOFF]]);
    const got = readInactives(FEED, kickoffs, IDS, KICKOFF - 60 * 60_000);
    expect([...got.teams]).toEqual(["KC"]); // Washington's INACTIVE is a week old
    expect([...got.out].sort()).toEqual(["KC-RB", "KC-WR1"]);
  });

  it("reads nothing before the inactives can be out, or for a team with no game", () => {
    const kickoffs = new Map([["KC", KICKOFF]]);
    expect(readInactives(FEED, kickoffs, IDS, KICKOFF - INACTIVES_FROM_MS - 60_000).teams.size).toBe(0);
    expect(readInactives(FEED, new Map(), IDS, KICKOFF).teams.size).toBe(0);
    expect(readInactives(null, kickoffs, IDS, KICKOFF).teams.size).toBe(0);
  });

  it("takes ESPN's athlete id from the player-card link", () => {
    expect(espnAthleteId([{ href: "https://www.espn.com/nfl/player/stats/_/id/4360739/simi-fehoko" }])).toBe("4360739");
    expect(espnAthleteId([{ href: "https://x/team/_/name/ari" }])).toBeNull();
    expect(espnAthleteId(undefined)).toBeNull();
  });
});
