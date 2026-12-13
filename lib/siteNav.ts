// ============================================================
// The site's menu, its order through the year, and the address bar
// (stage R1 of the 2026-12-02 site revamp plan).
// ============================================================
// The app is still one route ("/") whose screens are the hubs in lib/hubs.ts
// (MainTab). The menu groups them into sections with plain names: Home holds
// the Dashboard and To-Do, Alerts sits behind the bell and User Scout under
// More. Screens' insides are unchanged in R1; later stages rebuild them in
// place (R10: Players is one screen, the Projections Hub one of its tabs).
//
// Address bar: `/?page=<screen>&tab=<sub-tab>&league=<league id>`, every value
// lower-case with dashes. Old links (`?hub=TRADE_HUB&tab=FINDER`, written by
// the app until R1) are read the same way and rewritten to the new form.
// ============================================================
import type { MainTab } from "./hubs";
import type { PhoneSlot } from "./settings/appSettings";

// ── The time of year ────────────────────────────────────────────

/** In season = NFL Weeks 1–17; draft season = a rookie draft under way or late April to August;
 *  offseason = the rest. The menu and the phone bar follow it. */
export type SitePhase = "season" | "draft" | "offseason";

const FANTASY_LAST_WEEK = 17;
/** Rookie drafts run from the NFL draft (late April) to the start of the season. */
const DRAFT_SEASON_FROM = { month: 3, day: 20 }; // April 20 (month is 0-based)

export function getSitePhase(
  nflState: { season_type?: string | null; week?: number | null } | null | undefined,
  liveDrafts: number,
  now: Date = new Date(),
): SitePhase {
  const week = Number(nflState?.week ?? 0);
  const inSeason = nflState?.season_type === "regular" && week >= 1 && week <= FANTASY_LAST_WEEK;
  if (inSeason) return "season";
  if (liveDrafts > 0) return "draft";
  const m = now.getMonth();
  const d = now.getDate();
  const afterNflDraft = m > DRAFT_SEASON_FROM.month || (m === DRAFT_SEASON_FROM.month && d >= DRAFT_SEASON_FROM.day);
  // September is the season's run-in: Week 1 starts early in the month, and the menu stays on
  // the draft until Sleeper says the regular season has started.
  if (afterNflDraft && m <= 8) return "draft";
  return "offseason";
}

// ── Sections (the menu) ──────────────────────────────────────────

export type SectionId = "home" | "leagues" | "trade" | "gameday" | "players" | "draft" | "scouting" | "management";

export interface SectionDef {
  id: SectionId;
  label: string;
  /** The screens inside, the first one opened from the menu. More than one = a tab row under the bar. */
  hubs: readonly MainTab[];
}

export const SECTIONS: Record<SectionId, SectionDef> = {
  home: { id: "home", label: "Home", hubs: ["DASHBOARD", "TODO"] },
  leagues: { id: "leagues", label: "Leagues", hubs: ["LEAGUES"] },
  trade: { id: "trade", label: "Trade", hubs: ["TRADE_HUB"] },
  gameday: { id: "gameday", label: "Gameday", hubs: ["GAMEDAY_HUB"] },
  players: { id: "players", label: "Players", hubs: ["DATA_HUB"] },
  draft: { id: "draft", label: "Draft", hubs: ["DRAFT"] },
  scouting: { id: "scouting", label: "Scouting", hubs: ["SCOUTING_HUB"] },
  management: { id: "management", label: "Management", hubs: ["MANAGEMENT_HUB"] },
};

/** Names for a section's screens in its tab row. */
export const SCREEN_LABELS: Partial<Record<MainTab, string>> = {
  // Site revamp R13: the Dashboard became Home (Needs doing, Worth knowing, the league tiles).
  DASHBOARD: "Home",
  TODO: "To-Do",
};

/** The section a screen belongs to; null for Alerts (the bell), User Scout (More) and Settings & Upkeep (the gear). */
export function sectionOf(hub: MainTab): SectionId | null {
  for (const s of Object.values(SECTIONS)) if (s.hubs.includes(hub)) return s.id;
  return null;
}

/** The top menu on a computer, in this season's order; the rest go under More. */
export function menuFor(phase: SitePhase): { main: SectionId[]; more: SectionId[] } {
  switch (phase) {
    case "season":
      return { main: ["home", "leagues", "trade", "gameday", "players", "draft", "scouting", "management"], more: [] };
    case "draft":
      return { main: ["home", "leagues", "trade", "draft", "players", "scouting", "management"], more: ["gameday"] };
    default:
      return { main: ["home", "leagues", "trade", "scouting", "players", "draft", "management"], more: ["gameday"] };
  }
}

/** This season's screen: Gameday in season, Draft in draft season, Scouting otherwise. */
export function seasonSection(phase: SitePhase): SectionId {
  return phase === "season" ? "gameday" : phase === "draft" ? "draft" : "scouting";
}

/** The phone's five slots: Home, two chosen on Settings (Trade and this season's screen unless changed), Leagues,
 *  More. A slot set to "season" follows the time of year; one that lands on the other's screen gives way to the next
 *  of Trade / this season's screen / Players, so no screen shows twice. */
export function phoneBarFor(phase: SitePhase, slots: readonly [PhoneSlot, PhoneSlot] = ["trade", "season"]): SectionId[] {
  const resolve = (s: PhoneSlot): SectionId => (s === "season" ? seasonSection(phase) : s);
  const first = resolve(slots[0]);
  let second = resolve(slots[1]);
  if (second === first) second = [seasonSection(phase), "trade" as SectionId, "players" as SectionId].find((id) => id !== first)!;
  return ["home", first, second, "leagues"];
}

/** The Settings & Upkeep screen's tabs (site revamp R17; opened from the gear, not the menu). */
export const SETTINGS_TABS = ["SETTINGS", "HIDDEN", "UPKEEP", "REPORT_CARDS"] as const;
export type SettingsTab = typeof SETTINGS_TABS[number];

/** The Management screen's tabs (site revamp R11; League check added in R12). */
export const MGMT_HUB_TABS = ["MY_MONEY", "COMMISSIONER", "LEAGUE_CHECK"] as const;
export type MgmtHubTab = typeof MGMT_HUB_TABS[number];

/** The Scouting screen's tabs (site revamp R16: in the address, `?page=scouting&tab=chart-next`). Due now has its
 *  own tab beside Chart Next, and Recruit Statistics is a view inside Recruits. */
export const SCOUTING_TABS = ["prospects", "big_board", "chart_next", "due_now", "analysis", "compare", "recruits", "pff_links", "sleeper_links", "college_status", "unwatched"] as const;
export type ScoutingTab = typeof SCOUTING_TABS[number];

/** Gameday's tabs (F3, 2026-12-04): the board of the user's matchups, and one league's every matchup
 *  (`?page=gameday&tab=league&league=<id>`, the league being the selected one). */
export const GAMEDAY_TABS = ["BOARD", "LEAGUE"] as const;
export type GamedayTab = typeof GAMEDAY_TABS[number];

/** The Draft screen's tabs. Site revamp R14a (2026-12-03): Draft History and Historical Boards & Drafts are one
 *  History tab (an old `tab=historical` link opens it), shown in the tab row outside Weeks 1–17. STARTUP: the Startup
 *  Board (startup draft plan S5, 2026-12-10; `?page=draft&tab=startup`), on all year. */
export const DRAFT_SECTIONS = ["BOARD", "ALL_DRAFTS", "STARTUP", "BIG_BOARD", "HISTORY", "FORMATS"] as const;
export type DraftSection = typeof DRAFT_SECTIONS[number];

// ── The address bar ──────────────────────────────────────────────

const PAGE_SLUGS: Record<MainTab, string> = {
  DASHBOARD: "home",
  TODO: "todo",
  LEAGUES: "leagues",
  TRADE_HUB: "trade",
  DATA_HUB: "players",
  GAMEDAY_HUB: "gameday",
  SCOUTING_HUB: "scouting",
  DRAFT: "draft",
  ALERTS: "alerts",
  MANAGEMENT_HUB: "management",
  USER_SCOUT: "user-scout",
  SETTINGS: "settings",
};

/** Screens that were folded into another (R10: the Projections Hub is a tab of Players): an address naming one
 *  opens the screen and tab it became, in either form (`?page=projections`, `?hub=PROJECTIONS`). */
const LEGACY_PAGES: Record<string, { hub: MainTab; tab: string }> = {
  projections: { hub: "DATA_HUB", tab: "projections" },
};

export function pageSlug(hub: MainTab): string {
  return PAGE_SLUGS[hub];
}

/** A sub-tab id as it shows in the address bar: FINDER -> finder, MODEL_MARKET -> model-market. */
export function tabSlug(id: string): string {
  return id.toLowerCase().replace(/_/g, "-");
}

/** The allowed sub-tab id a slug names (either form: model-market or MODEL_MARKET), or null. */
export function tabFromSlug<T extends string>(slug: string | null | undefined, allowed: readonly T[]): T | null {
  if (!slug) return null;
  const want = tabSlug(slug);
  return allowed.find((a) => tabSlug(a) === want) ?? null;
}

export interface ParsedRoute {
  hub: MainTab | null;
  tab: string | null;
  league: string | null;
  /** What is open on the one-league page (R5, lib/leaguePage.ts), as written: `outlook.owners.owner-5`. */
  open: string | null;
  /** The address was in the pre-R1 form (`?hub=`). */
  old: boolean;
}

/** Read a query string in the new form or the old one. Unknown screens read as null. */
export function parseRoute(search: string): ParsedRoute {
  const params = new URLSearchParams(search);
  const page = params.get("page");
  const oldHub = params.get("hub");
  let hub: MainTab | null = null;
  const legacy = LEGACY_PAGES[(page ?? oldHub ?? "").toLowerCase()];
  if (legacy) {
    const league = params.get("league");
    return { hub: legacy.hub, tab: legacy.tab, league: league && /^\d+$/.test(league) ? league : null, open: null, old: !page };
  }
  if (page) {
    const want = page.toLowerCase();
    hub = (Object.keys(PAGE_SLUGS) as MainTab[]).find((h) => PAGE_SLUGS[h] === want) ?? null;
  } else if (oldHub) {
    const want = oldHub.toUpperCase();
    hub = (Object.keys(PAGE_SLUGS) as MainTab[]).find((h) => h === want) ?? null;
  }
  const league = params.get("league");
  return {
    hub,
    tab: params.get("tab"),
    league: league && /^\d+$/.test(league) ? league : null,
    open: params.get("open"),
    old: !page && !!oldHub,
  };
}

/** The address for a route; other query parameters on the page are dropped. */
export function buildRouteSearch(hub: MainTab, tab: string | null, league: string | null, open: string | null = null): string {
  const params = new URLSearchParams();
  params.set("page", pageSlug(hub));
  if (tab) params.set("tab", tabSlug(tab));
  if (league) params.set("league", league);
  if (open) params.set("open", open);
  return `?${params.toString()}`;
}

// ── Visit-only memory ────────────────────────────────────────────
// The user (N-13): remember the last tab "only during the time of use, not an hour later".
// The app always opens on Home; a reload within a visit comes back where it was. A visit is
// this browser tab's session, ended by closing the tab or by 30 minutes without use (the
// iPhone home-screen app keeps its session for days).

export const VISIT_IDLE_MS = 30 * 60 * 1000;
const VISIT_KEY = "dz:visit";
const TAB_KEY_PREFIX = "dz:tab:";
const COUNTED_KEY_PREFIX = "dz:counted:";

function session(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** Whether this page load continues a visit (a reload or Back into the app within 30 minutes). */
export function continuesVisit(now: number = Date.now()): boolean {
  const s = session();
  if (!s) return false;
  const last = Number(s.getItem(VISIT_KEY));
  return Number.isFinite(last) && last > 0 && now - last <= VISIT_IDLE_MS;
}

/** Start a fresh visit: forget the tabs remembered in the last one. */
export function startVisit(now: number = Date.now()): void {
  const s = session();
  if (!s) return;
  for (let i = s.length - 1; i >= 0; i--) {
    const key = s.key(i);
    if (key?.startsWith(TAB_KEY_PREFIX) || key?.startsWith(COUNTED_KEY_PREFIX)) s.removeItem(key);
  }
  s.setItem(VISIT_KEY, String(now));
}

/** Mark the visit as still in use. */
export function touchVisit(now: number = Date.now()): void {
  session()?.setItem(VISIT_KEY, String(now));
}

/** A screen's tab remembered for this visit, if it is still an allowed one. */
export function rememberedTab<T extends string>(hub: MainTab, allowed: readonly T[]): T | null {
  return tabFromSlug(session()?.getItem(TAB_KEY_PREFIX + hub) ?? null, allowed);
}

export function rememberTab(hub: MainTab, tab: string): void {
  session()?.setItem(TAB_KEY_PREFIX + hub, tab);
}

/** A tab inside a screen (Scouting's position, the Projections Hub's tab: site revamp R16), remembered for the
 *  visit like a screen's own tab and forgotten with it when a new visit starts. `key` names the row. */
export function rememberedSubTab<T extends string>(key: string, allowed: readonly T[]): T | null {
  return tabFromSlug(session()?.getItem(`${TAB_KEY_PREFIX}sub:${key}`) ?? null, allowed);
}

/** Draft → History's row of views (site revamp R17: Settings → Report cards opens Pick Slot Grades through it). */
export const DRAFT_HISTORY_VIEW_ROW = "draft-history";

export function rememberSubTab(key: string, tab: string): void {
  session()?.setItem(`${TAB_KEY_PREFIX}sub:${key}`, tab);
}

/** The visit counter's "already counted in this visit" marks (app/hooks/useScreenVisits.ts). */
export function countedThisVisit(screen: string): boolean {
  return session()?.getItem(COUNTED_KEY_PREFIX + screen) === "1";
}

export function markCountedThisVisit(screen: string): void {
  session()?.setItem(COUNTED_KEY_PREFIX + screen, "1");
}
