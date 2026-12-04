// ============================================================
// Hub registry — single source of truth for the app's screens
// (the in-app "router" targets; the app has one URL and switches
// screens via the `mainTab` state).
// ============================================================
// `MainTab` is the union of these ids, so a typo in a `mainTab === "…"`
// comparison or a `setMainTab("…")` call fails at compile time.
//
// Since the site revamp's R1 (2026-12-02) the menu doesn't list these
// directly: lib/siteNav.ts groups them into sections with plain names
// (Home = Dashboard + To-Do, Alerts behind the bell, User Scout under More),
// orders them by the time of year
// and maps each to its address (`?page=`). Every screen is full width (one
// width rule), so the old per-hub `wide` flag is gone.
//
// R10 (2026-12-03): Players is one screen (DATA_HUB) with four tabs, the
// Projections Hub one of them; the PROJECTIONS screen is gone and an old
// `?page=projections` link opens that tab (lib/siteNav.ts LEGACY_PAGES).

export interface HubDef {
  /** Stable id stored in `mainTab` state. */
  id: string;
  /** The screen's name (the command palette lists it). */
  label: string;
}

export const HUBS = [
  { id: "DASHBOARD",      label: "Home: Dashboard" },
  { id: "TODO",           label: "Home: To-Do" },
  { id: "LEAGUES",       label: "Leagues" },
  { id: "TRADE_HUB",      label: "Trade" },
  { id: "DATA_HUB",       label: "Players" },
  { id: "GAMEDAY_HUB",    label: "Gameday" },
  { id: "SCOUTING_HUB",   label: "Scouting" },
  { id: "DRAFT",          label: "Draft" },
  { id: "ALERTS",         label: "Alerts" },
  { id: "MANAGEMENT_HUB", label: "Management" },
  { id: "USER_SCOUT",     label: "User Scout" },
  // R17 (2026-12-03): opened from the gear in the top bar (and the phone's More), not the menu.
  { id: "SETTINGS",       label: "Settings & Upkeep" },
] as const satisfies readonly HubDef[];

/** Union of valid hub ids — use this to type `mainTab`. */
export type MainTab = typeof HUBS[number]["id"];
