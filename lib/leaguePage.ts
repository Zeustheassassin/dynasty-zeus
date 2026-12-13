// ============================================================
// The one-league page (stage R5 of the 2026-12-02 site revamp plan): which
// parts of it are open, and how that rides in the address bar.
// ============================================================
// The League screen is one page per league that opens downward (the user's
// key takeaway: "If I have a League I can click the league and it might show
// me the Standings or the direction of the owners … then I can click on the
// owner and it breaks it down further"). Its parts are bars that open:
//
//   outlook     standings with sim odds and a power column
//   years         Three years out, inside Outlook (every team's next three
//                 seasons and window; competitor sweep W7)
//   sim           the Season Simulator, inside Outlook
//   owners      one row per other owner
//   owner-<id>    that owner opened (roster id)
//   owner-<id>-roster   their roster, opened inside the owner
//   rosters     whose roster (the user's or another owner's) + the parts below
//   starters      Suggested Starters
//   ages          the user's age picture, three seasons (competitor sweep W8)
//   free-agents   free agents
//   crunch        this league's roster crunch
//   scoring       scoring rules
//   activity    one feed: the league's moves and the user's offers in it
//   format      format, bylaws and money
//
// What is open is a set of these tokens. It rides in the address as
// `&open=outlook.owners.owner-5` so Back and Forward walk every drill-down
// (W-5). No `open` in the address = the defaults for the time of year: in
// season the page opens on Outlook, otherwise on Owners (R0's call).
//
// The old one-league tabs (Standings, Season Simulator, Rosters & Rules,
// Opponent Rosters, Suggested Starters, Activity Feed) and the Trade screen's
// Owners tab are now parts of this page: a link or a jump to one opens the
// page with that part open (legacyLeagueTab).
// ============================================================
import type { LeagueHubTab } from "./types";

export type LeagueSectionId = "outlook" | "owners" | "rosters" | "activity" | "format";
export type RosterPartId = "starters" | "ages" | "free-agents" | "crunch" | "scoring";
export const ROSTER_PARTS: readonly RosterPartId[] = ["starters", "ages", "free-agents", "crunch", "scoring"];

/** The League screen's views: the one-league page, and the three that show every league. */
export const ONE_LEAGUE_TAB: LeagueHubTab = "LEAGUE";
export const ALL_LEAGUE_TABS: readonly LeagueHubTab[] = ["OVERVIEW", "ROSTER_OVERVIEW", "ROSTER_CRUNCH"];
export const LEAGUE_SCREEN_TABS: readonly LeagueHubTab[] = [ONE_LEAGUE_TAB, ...ALL_LEAGUE_TABS];

/** What the old tabs open on the page. Each opens its section and, inside it, its part. */
const LEGACY_OPEN: Partial<Record<LeagueHubTab | "OWNERS", readonly string[]>> = {
  STANDINGS: ["outlook"],
  SIMULATOR: ["outlook", "sim"],
  ROSTERS: ["rosters"],
  OPP_ROSTERS: ["rosters"],
  STARTERS: ["rosters", "starters"],
  ACTIVITY: ["activity"],
  POWER_RANKINGS: ["outlook"],
  OWNERS: ["owners"],
};

/** An old tab (a link, a jump from To-Do, the Trade screen's Owners) as the page and what it opens. Null: not an old tab. */
export function legacyLeagueTab(tab: string): { tab: LeagueHubTab; open: readonly string[] } | null {
  const want = tab.toUpperCase().replace(/-/g, "_") as LeagueHubTab | "OWNERS";
  const open = LEGACY_OPEN[want];
  return open ? { tab: ONE_LEAGUE_TAB, open } : null;
}

const TOKEN = /^(outlook|years|sim|owners|rosters|activity|format|starters|ages|free-agents|crunch|scoring|owner-\d+(-roster)?)$/;

/** Only tokens the page knows, once each, in a fixed order (so the same state always writes the same address). */
export function cleanOpen(tokens: Iterable<string>): string[] {
  const seen = new Set<string>();
  for (const t of tokens) if (TOKEN.test(t)) seen.add(t);
  return [...seen].sort(compareTokens);
}

const ORDER = ["outlook", "years", "sim", "owners", "rosters", "starters", "ages", "free-agents", "crunch", "scoring", "activity", "format"];
function compareTokens(a: string, b: string): number {
  const rank = (t: string) => {
    const i = ORDER.indexOf(t);
    return i >= 0 ? i * 2 : ORDER.indexOf("owners") * 2 + 1; // owner-* right after owners
  };
  return rank(a) - rank(b) || a.localeCompare(b, "en", { numeric: true });
}

/** `outlook.owners.owner-5` -> the tokens; null when the address has none (the defaults apply). */
export function parseOpen(param: string | null | undefined): string[] | null {
  if (param == null) return null;
  return cleanOpen(param.split(/[.,\s]+/).filter(Boolean));
}

/** The tokens as the address writes them; null = leave `open` out (the defaults). */
export function serializeOpen(open: readonly string[] | null): string | null {
  if (open == null) return null;
  const clean = cleanOpen(open);
  return clean.length ? clean.join(".") : "none";
}

/** In season (NFL Weeks 1 to 17 of the regular season) the page opens on Outlook, otherwise on Owners. */
export function defaultLeagueOpen(nflState: { season_type?: string | null; week?: number | null } | null | undefined): string[] {
  const week = Number(nflState?.week ?? 0);
  const inSeason = nflState?.season_type === "regular" && week >= 1 && week <= 17;
  return inSeason ? ["outlook"] : ["owners"];
}

/** What is open: the stored set, or the defaults when nothing has been opened or closed yet. */
export function effectiveLeagueOpen(open: readonly string[] | null, nflState: Parameters<typeof defaultLeagueOpen>[0]): Set<string> {
  return new Set(open ?? defaultLeagueOpen(nflState));
}

/**
 * Open or close one part. Closing a section closes what is inside it (an owner's panel closes with Owners, the
 * roster inside an owner with that owner), so reopening it starts folded.
 */
export function toggleOpen(open: ReadonlySet<string>, token: string, to?: boolean): string[] {
  const next = new Set(open);
  const opening = to ?? !next.has(token);
  if (opening) {
    next.add(token);
    if (token === "sim" || token === "years") next.add("outlook");
    if ((ROSTER_PARTS as readonly string[]).includes(token)) next.add("rosters");
    const owner = /^owner-(\d+)/.exec(token);
    if (owner) {
      next.add("owners");
      next.add(`owner-${owner[1]}`);
    }
  } else {
    next.delete(token);
    for (const t of [...next]) {
      if (token === "outlook" && (t === "sim" || t === "years")) next.delete(t);
      if (token === "rosters" && (ROSTER_PARTS as readonly string[]).includes(t)) next.delete(t);
      if (token === "owners" && t.startsWith("owner-")) next.delete(t);
      if (t.startsWith(`${token}-`) && token.startsWith("owner-")) next.delete(t);
    }
  }
  return cleanOpen(next);
}
