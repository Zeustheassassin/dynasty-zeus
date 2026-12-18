// ============================================================
// What is hidden when (stage R17 of the 2026-12-02 site revamp plan; the
// user's V-16: "hide tabs that are off for the season … with a settings
// section showing what is hidden when"). Pure.
// ============================================================
// One line per thing the app shows or hides by the time of year or by a
// team's state, with the rule in words and, where the rule is the app's own
// switch, whether it is showing right now. The menu lines read the same
// functions the menu does (lib/siteNav.ts), so they can't drift from it.
// ============================================================
import { SECTIONS, menuFor, seasonSection, type SitePhase } from "../siteNav";

export interface HiddenWhenContext {
  phase: SitePhase;
  /** NFL Weeks 1–17 (isDraftBoardDormant): the draft screens are blank. */
  draftDormant: boolean;
  /** The user is on the clock in some rookie draft right now. */
  onClock: boolean;
  /** The current calendar month, 1–12. */
  month: number;
}

export type NowState = "shown" | "hidden" | "follows";

export interface HiddenWhenRule {
  id: string;
  area: "Menu" | "Home" | "League" | "Trade" | "Gameday" | "Draft" | "To-Do";
  what: string;
  rule: string;
  /** Showing at this moment, hidden, or "follows" (depends on the league or team, not the date). */
  now: (ctx: HiddenWhenContext) => NowState;
  /** A word on the state now, when "shown" / "hidden" alone says too little. */
  nowNote?: (ctx: HiddenWhenContext) => string | null;
}

const PHASE_WORD: Record<SitePhase, string> = { season: "in season (Weeks 1–17)", draft: "draft season", offseason: "the offseason" };

const menuLine = (phase: SitePhase): string => {
  const m = menuFor(phase);
  const main = m.main.map((id) => SECTIONS[id].label).join(", ");
  return m.more.length ? `${main}; under More: ${m.more.map((id) => SECTIONS[id].label).join(", ")}` : main;
};

export const HIDDEN_WHEN: readonly HiddenWhenRule[] = [
  {
    id: "menu-order",
    area: "Menu",
    what: "The menu's order",
    rule: `Changes with the time of year. In season: ${menuLine("season")}. Draft season (a rookie draft live, or April 20 to the season's start): ${menuLine("draft")}. Offseason: ${menuLine("offseason")}.`,
    now: () => "follows",
    nowNote: (c) => `Now: ${PHASE_WORD[c.phase]}.`,
  },
  {
    id: "gameday-menu",
    area: "Menu",
    what: "Gameday in the menu",
    rule: "In the menu Weeks 1–17; under More the rest of the year (it still opens).",
    now: (c) => (c.phase === "season" ? "shown" : "hidden"),
  },
  {
    id: "phone-slot",
    area: "Menu",
    what: "The phone bar's season slot",
    rule: "Gameday in season, Draft in draft season, Scouting otherwise. Settings → Phone bar can pin a screen there instead.",
    now: () => "follows",
    nowNote: (c) => `Now: ${SECTIONS[seasonSection(c.phase)].label}.`,
  },
  {
    id: "home-tiles",
    area: "Home",
    what: "League tiles' order",
    rule: "In season, best playoff odds first. Out of season, by Direction, dynasty contenders first.",
    now: () => "follows",
    nowNote: (c) => (c.phase === "season" ? "Now: by playoff odds." : "Now: by Direction."),
  },
  {
    id: "league-facts",
    area: "League",
    what: "The league page's fact tiles",
    rule: "Direction always. In contention: playoff odds, title odds, core age. Out of it (under 1% playoff odds, or tanking): picks owned, players over the limit once those picks are made, core age, players to move.",
    now: () => "follows",
  },
  {
    id: "standings-order",
    area: "League",
    what: "Standings order",
    rule: "By record, except when you are out of playoff contention: then by reverse Max PF (the draft order).",
    now: () => "follows",
  },
  {
    id: "roster-crunch",
    area: "League",
    what: "Roster Crunch",
    rule: "Shown all year (your L-16).",
    now: () => "shown",
  },
  {
    id: "renewal-wait",
    area: "League",
    what: "A league waiting to renew",
    rule: "Marked in the sidebar from January to August while its season is over and it hasn't renewed. A league set to Leaving on League check drops out from March if it never renews.",
    now: (c) => (c.month >= 1 && c.month <= 8 ? "shown" : "hidden"),
  },
  {
    id: "no-response",
    area: "Trade",
    what: "An offer turning to No Response",
    rule: "After 2 days in season, 7 days in the offseason.",
    now: () => "follows",
    nowNote: (c) => (c.phase === "season" ? "Now: 2 days." : "Now: 7 days."),
  },
  {
    id: "sims",
    area: "League",
    what: "The sims re-running on their own",
    rule: "In season daily and after a trade; in the offseason weekly and after a trade in that league. Re-run is always there.",
    now: () => "follows",
  },
  {
    id: "starters",
    area: "League",
    what: "Suggested Starters' projections",
    rule: "In season: this week's projections, win chance and the late-game risks. Out of season it ranks by redraft value.",
    now: (c) => (c.phase === "season" ? "shown" : "hidden"),
  },
  {
    id: "old-gameday",
    area: "Gameday",
    what: "The old Gameday tabs (Dashboard, Matchups)",
    rule: "Kept beside the Board as a fallback through Week 17; removed in the cleanup stage after the season.",
    now: () => "shown",
  },
  {
    id: "draft-history",
    area: "Draft",
    what: "Draft → History",
    rule: "In the Draft tab row outside Weeks 1–17. In season the Live Draft Board's note has \"Open past drafts\".",
    now: (c) => (c.draftDormant ? "hidden" : "shown"),
  },
  {
    id: "draft-boards",
    area: "Draft",
    what: "Live Draft Board and All My Drafts",
    rule: "Blank in Weeks 1–17 and make no Sleeper calls; every rookie draft is done then. Finished drafts save themselves outside those weeks.",
    now: (c) => (c.draftDormant ? "hidden" : "shown"),
  },
  {
    id: "draft-banner",
    area: "Draft",
    what: "The on-the-clock banner and push alert",
    rule: "Only while you're on the clock. The push check runs every 5 minutes from January to September.",
    now: (c) => (c.onClock ? "shown" : "hidden"),
  },
  {
    id: "todo-clock",
    area: "To-Do",
    what: "To-Do → On the clock",
    rule: "A tab only while you're on the clock in a rookie draft.",
    now: (c) => (c.onClock ? "shown" : "hidden"),
  },
  {
    id: "todo-pickups",
    area: "To-Do",
    what: "Pickups",
    rule: "In season, from the model's jumps this week, and only in leagues where your playoff odds are 5% or more (or never simulated) and you aren't tanking. A building team is only offered young players.",
    now: (c) => (c.phase === "season" ? "shown" : "hidden"),
  },
  {
    id: "todo-tanking",
    area: "To-Do",
    what: "Lineup items in a tanking league",
    rule: "Only a fill for an Out, bye or empty starter that gains your Settings points or more. No pickups, late risks, empty-slot adds or flex moves.",
    now: () => "follows",
  },
  {
    id: "todo-playoff-no-game",
    area: "To-Do",
    what: "Lineup items in a league's playoffs",
    rule: "Only in a week you have a winners bracket game (a title game or a placement game). None on a bye, out of the playoffs, or with no game left; the sidebar's dot and the Sunday push follow. A league ticked on Settings → Playoffs also counts its losers bracket while you can win it.",
    now: () => "follows",
  },
  {
    id: "todo-late",
    area: "To-Do",
    what: "Late Risks",
    rule: "In season: a questionable starter in a late game with no later backup.",
    now: (c) => (c.phase === "season" ? "shown" : "hidden"),
  },
];
