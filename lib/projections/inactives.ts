// ============================================================
// After the inactives (stage 9, the post-inactives refresh): ESPN's league
// injury feed marks game-day inactives about 90 minutes before kickoff
// (status "Out", fantasy status "INACTIVE", dated that day). Once a team's
// list is out, who's inactive is settled and everyone else on the team is
// active; the projection run reads it at the pre-kickoff save (5–65 min
// before kickoff). Pure: the feed's JSON in, gsis ids out.
// ============================================================

import { normalizeTeam } from "../helpers/teamCode";

interface EspnFeedInjury {
  status?: string;
  date?: string;
  /** ESPN's one-line note (liveReport.ts reads a team's just-posted game statuses from it). */
  shortComment?: string;
  athlete?: { links?: { href?: string }[]; team?: { abbreviation?: string } };
  details?: { fantasyStatus?: { abbreviation?: string }; type?: string };
}

export interface EspnInjuryFeed {
  injuries?: { injuries?: EspnFeedInjury[] }[];
}

/** An inactive dated this long before kickoff or later belongs to this game. */
export const INACTIVES_WINDOW_MS = 4 * 3600_000;
/** Inactives come out ~90 minutes before kickoff; before this point a team's list isn't read. */
export const INACTIVES_FROM_MS = 100 * 60_000;

/** ESPN's athlete id from its player-card link (…/id/4360739/…). */
export const espnAthleteId = (links: readonly { href?: string }[] | undefined): string | null => {
  for (const l of links ?? []) {
    const m = /\/id\/(\d+)(?:\/|$)/.exec(l.href ?? "");
    if (m) return m[1];
  }
  return null;
};

export interface Inactives {
  /** Teams whose inactives are out for their next game. */
  teams: Set<string>;
  /** gsis ids ruled inactive or Out (on those teams). */
  out: Set<string>;
}

/**
 * The teams whose game-day inactives ESPN has posted (an INACTIVE entry dated within INACTIVES_WINDOW_MS of a kickoff
 * that's at most INACTIVES_FROM_MS away or under way), and who's out on them (every Out / INACTIVE entry of the team).
 * `kickoffs`: team → its game's kickoff (ms). `espnToGsis`: ESPN athlete id → gsis.
 */
export function readInactives(
  feed: EspnInjuryFeed | null | undefined, kickoffs: ReadonlyMap<string, number>, espnToGsis: ReadonlyMap<string, string>, now: number
): Inactives {
  const teams = new Set<string>();
  const outByTeam = new Map<string, Set<string>>();
  for (const t of feed?.injuries ?? []) {
    for (const i of t.injuries ?? []) {
      const team = normalizeTeam(i.athlete?.team?.abbreviation);
      if (!team) continue;
      const kickoff = kickoffs.get(team);
      if (kickoff == null || now < kickoff - INACTIVES_FROM_MS) continue;
      const fantasy = (i.details?.fantasyStatus?.abbreviation ?? "").toUpperCase();
      const at = i.date ? Date.parse(i.date) : NaN;
      if (fantasy === "INACTIVE" && Number.isFinite(at) && at >= kickoff - INACTIVES_WINDOW_MS) teams.add(team);
      if (fantasy === "INACTIVE" || /^out$/i.test(i.status ?? "")) {
        const id = espnAthleteId(i.athlete?.links);
        const gsis = id ? espnToGsis.get(id) : undefined;
        if (gsis) (outByTeam.get(team) ?? outByTeam.set(team, new Set()).get(team)!).add(gsis);
      }
    }
  }
  const out = new Set<string>();
  for (const team of teams) for (const id of outByTeam.get(team) ?? []) out.add(id);
  return { teams, out };
}
