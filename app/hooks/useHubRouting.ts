"use client";
import { useState, useEffect, useRef, useCallback } from "react";
import type { LeagueHubTab } from "../../lib/types";
import { HUBS, type MainTab } from "../../lib/hubs";
import { LEAGUE_SCREEN_TABS, legacyLeagueTab, parseOpen, serializeOpen } from "../../lib/leaguePage";
import { removeLocalStorageItem } from "../../lib/hooks/useLocalStorage";
import { TODO_SECTIONS } from "../../lib/helpers/actionQueue";
import {
  buildRouteSearch, continuesVisit, parseRoute, rememberTab, rememberedTab, startVisit, tabFromSlug, tabSlug, touchVisit,
  MGMT_HUB_TABS, type MgmtHubTab, SCOUTING_TABS, type ScoutingTab, DRAFT_SECTIONS, type DraftSection,
  SETTINGS_TABS, type SettingsTab, GAMEDAY_TABS, type GamedayTab,
} from "../../lib/siteNav";

// Allowed values for each screen's tab, so a stored or linked value that no longer exists
// falls back to the default instead of selecting a dead tab.
// Owners moved to the League page in the site revamp's R5 (2026-12-02); an old link to it opens the page's Owners.
// R9 (2026-12-03): the Finder and the Calculator are one tab (Find and build), the Trade Log and Attempted Trades
// one (History), and Pick Values moved in from Draft. Old links are read by LEGACY_TABS.
const TRADE_HUB_SECTIONS = ["FIND", "HISTORY", "PICK_VALUES"] as const;
export type TradeHubSection = typeof TRADE_HUB_SECTIONS[number];
// Rankings, Value Trends, Projections, Stat Detail, Depth Charts, League Mates and Compare retired in the site
// revamp's R3 (2026-12-02). R10 (2026-12-03): Players is one screen with four tabs; My Shares and Roster Check are
// one (My Players) and the Projections Hub is a tab (an old link to any of them opens the new tab).
// D2 of the offseason depth chart plan (2026-12-13): Depth Charts is back, as the user's own editable chart.
const DATA_HUB_TABS = ["MY_PLAYERS", "MODEL_MARKET", "PROJECTIONS", "CONTRACTS", "DEPTH_CHARTS"] as const;
export type DataHubTab = typeof DATA_HUB_TABS[number];
// HISTORICAL_BOARDS + HISTORICAL_LEAGUE_DRAFTS merged into HISTORICAL in Phase B4/R4.
// FORMATS: the league format survey (stage 9 of the 2026-11-26 scouting plan).
// ALL_DRAFTS: every rookie draft at once (stage 5 of the 2026-11-27 positional value plan).
// PICK_VALUES moved to the Trade screen in R9 (an old link opens it there).
// R14a: HISTORY and HISTORICAL are one History tab (an old `historical` link opens it).
const DRAFT_HUB_SECTIONS = DRAFT_SECTIONS;
type DraftHubSection = DraftSection;
const ALERTS_FEED_TABS = ["alerts", "transactions", "waivers", "injury"] as const;
export type AlertsFeedTab = typeof ALERTS_FEED_TABS[number];
// To-Do (12/03): one tab per kind of chore (lib/helpers/actionQueue.ts TODO_SECTIONS), then Waiver Watch.
const TODO_VIEWS = [...TODO_SECTIONS, "WAIVER_WATCH"] as const;
export type TodoView = typeof TODO_VIEWS[number];

const LEAGUE_HUB_TABS = LEAGUE_SCREEN_TABS;
const MAIN_TABS = HUBS.map((h) => h.id) as MainTab[];

/** Each screen's tab list and default, for the screens that have tabs. */
const TAB_SPECS: Partial<Record<MainTab, { allowed: readonly string[]; fallback: string }>> = {
  TRADE_HUB: { allowed: TRADE_HUB_SECTIONS, fallback: "FIND" },
  LEAGUES: { allowed: LEAGUE_HUB_TABS, fallback: "LEAGUE" },
  DATA_HUB: { allowed: DATA_HUB_TABS, fallback: "MY_PLAYERS" },
  DRAFT: { allowed: DRAFT_HUB_SECTIONS, fallback: "BOARD" },
  ALERTS: { allowed: ALERTS_FEED_TABS, fallback: "alerts" },
  // F3 (2026-12-04): the board and the League tab. R18 took the two older tabs out; an old `tab=dashboard` address
  // opens the board, and an old `tab=matchups` (League Matchups) the League tab (LEGACY_TABS).
  GAMEDAY_HUB: { allowed: GAMEDAY_TABS, fallback: "BOARD" },
  TODO: { allowed: TODO_VIEWS, fallback: "LINEUP" },
  // R11: the Management screen's tabs are in the address too, with the league opened on it (`open=<league id>`).
  MANAGEMENT_HUB: { allowed: MGMT_HUB_TABS, fallback: "MY_MONEY" },
  // R16: Scouting's tab (`?page=scouting&tab=due-now`); its own rows (position, Analysis table) stay visit memory.
  SCOUTING_HUB: { allowed: SCOUTING_TABS, fallback: "prospects" },
  // R17: Settings & Upkeep (`?page=settings&tab=upkeep`).
  SETTINGS: { allowed: SETTINGS_TABS, fallback: "SETTINGS" },
};

/** The league a Management address opens (`open=<league id>`), or null. */
const mgmtOpenFrom = (open: string | null | undefined): string | null => (open && /^\d{1,20}$/.test(open) ? open : null);

// The tab memory before R1 lived in localStorage for good; R1 keeps it for the visit only.
const RETIRED_TAB_KEYS = ["tradeHubSection", "leagueHubTab", "dataHubTab", "draftHubSection", "alertsFeedTab", "gamedayHubTab", "todoView"];

/** A change made this soon after Back / Forward or the first load replaces the history entry
 *  instead of adding one, so a screen that adjusts itself to what was restored can't trap Back. */
const SETTLE_MS = 800;

// ── The address bar (stage R1 of the 2026-12-02 site revamp plan) ──────────────────
// The app is a single route ("/"); the screen, its tab and the selected league live in the
// query string (`/?page=trade&tab=finder&league=123`, lib/siteNav.ts) through the raw History
// API, not next/navigation (whose search-param hooks need a Suspense boundary this all-client
// page doesn't have). Every move a person makes adds a history entry, so Back and Forward walk
// screens, tabs and leagues alike (the user, W-5: "very easy to move around the new site
// Forwards and Backwards"). Old `?hub=&tab=` links are read and rewritten to the new form.
//
// Opening: a new visit always opens on Home, whatever the address says (the user, N-10); a reload
// within the visit (lib/siteNav.ts: same browser tab, used in the last 30 minutes) comes back
// to the screen and tab in the address. Tabs are remembered for the visit only (N-13).
// A tapped push alert (site revamp R14b: `via=alert` in its link) opens where it points, starting a
// new visit if there isn't one.

interface Boot {
  restored: boolean;
  /** Opened from a push alert with no visit going: the address is followed, and a new visit starts. */
  fresh: boolean;
  hub: MainTab;
  /** The tab the address names, for the screen it names. */
  urlTab: string | null;
  urlHub: MainTab | null;
  league: string | null;
  /** What the address opens on the one-league page (null = its defaults). */
  open: string[] | null;
  /** The league the address opens on the Management screen. */
  mgmtOpen: string | null;
}

/**
 * An address in a form the screens no longer have, as the one-league page: an old one-league tab
 * (`?page=leagues&tab=standings`) or the Trade screen's Owners (`?page=trade&tab=owners`) opens the page with
 * that part open (site revamp R5).
 */
function redirectOld(hub: MainTab | null, tab: string | null): { hub: MainTab; tab: string; open: readonly string[] } | null {
  if (!tab) return null;
  const moved = hub ? LEGACY_TABS[hub]?.[tabSlug(tab)] : undefined;
  if (moved) return { hub: moved.hub, tab: moved.tab, open: [] };
  if (hub !== "LEAGUES" && hub !== "TRADE_HUB") return null;
  if (hub === "TRADE_HUB" && tab.toLowerCase() !== "owners") return null;
  const legacy = legacyLeagueTab(tab);
  return legacy ? { hub: "LEAGUES", tab: legacy.tab, open: legacy.open } : null;
}

/** Tabs that moved or merged (R9, R10): the old slug → where it opens now. */
const LEGACY_TABS: Partial<Record<MainTab, Record<string, { hub: MainTab; tab: string }>>> = {
  TRADE_HUB: {
    calculator: { hub: "TRADE_HUB", tab: "FIND" },
    finder: { hub: "TRADE_HUB", tab: "FIND" },
    "trade-log": { hub: "TRADE_HUB", tab: "HISTORY" },
    attempts: { hub: "TRADE_HUB", tab: "HISTORY" },
  },
  DRAFT: {
    "pick-values": { hub: "TRADE_HUB", tab: "PICK_VALUES" },
    // R14a: Historical Boards & Drafts joined Draft History in one History tab.
    historical: { hub: "DRAFT", tab: "HISTORY" },
  },
  // R10: My Shares and Roster Check became My Players.
  DATA_HUB: {
    "my-shares": { hub: "DATA_HUB", tab: "MY_PLAYERS" },
    "roster-check": { hub: "DATA_HUB", tab: "MY_PLAYERS" },
  },
  // F3: the old League Matchups tab (gone in R18) is the League tab.
  GAMEDAY_HUB: {
    matchups: { hub: "GAMEDAY_HUB", tab: "LEAGUE" },
  },
  // 12/03: To-Do's By league / By player became one tab per kind of chore.
  TODO: {
    "by-league": { hub: "TODO", tab: "LINEUP" },
    "by-player": { hub: "TODO", tab: "LINEUP" },
  },
};

function readBoot(): Boot {
  if (typeof window === "undefined") return { restored: false, fresh: false, hub: "DASHBOARD", urlTab: null, urlHub: null, league: null, open: null, mgmtOpen: null };
  const continuing = continuesVisit();
  const fromAlert = new URLSearchParams(window.location.search).get("via") === "alert";
  const restored = continuing || fromAlert;
  const route = parseRoute(window.location.search);
  const old = redirectOld(route.hub, route.tab);
  const urlHub = old ? old.hub : route.hub;
  return {
    restored,
    fresh: fromAlert && !continuing,
    hub: restored && urlHub ? urlHub : "DASHBOARD",
    urlTab: old ? old.tab : route.tab,
    urlHub,
    league: route.league,
    open: old ? [...old.open] : parseOpen(route.open),
    mgmtOpen: urlHub === "MANAGEMENT_HUB" ? mgmtOpenFrom(route.open) : null,
  };
}

function initialTab<T extends string>(boot: Boot, hub: MainTab, allowed: readonly T[], fallback: T): T {
  if (boot.restored) {
    if (boot.urlHub === hub) {
      const fromUrl = tabFromSlug(boot.urlTab, allowed);
      if (fromUrl) return fromUrl;
    }
    const remembered = rememberedTab(hub, allowed);
    if (remembered) return remembered;
  }
  return fallback;
}

export interface UseHubRoutingOptions {
  /** The selected league; it rides in the address so Back / Forward return to it. */
  leagueId?: string | null;
  /** Back / Forward reached an entry for another league: select it. */
  onLeagueFromHistory?: (leagueId: string) => void;
}

export function useHubRouting(options: UseHubRoutingOptions = {}) {
  const leagueId = options.leagueId ?? null;
  const onLeagueRef = useRef(options.onLeagueFromHistory);
  useEffect(() => { onLeagueRef.current = options.onLeagueFromHistory; });

  // The first render matches the server's (Home, every tab at its default); a visit that is
  // continuing is restored right after mount. The address is read once per mount, into a ref
  // that StrictMode's second effect pass keeps, before anything below rewrites it.
  const [mainTab, setMainTabState] = useState<MainTab>("DASHBOARD");
  const [tradeHubSection, setTradeHubSection] = useState<TradeHubSection>("FIND");
  const [leagueHubTab, setLeagueHubTabState] = useState<LeagueHubTab>("LEAGUE");
  /** What is open on the one-league page; null = the defaults for the time of year (lib/leaguePage.ts). */
  const [leagueOpen, setLeagueOpen] = useState<string[] | null>(null);
  /** The League screen's view. An old one-league tab (a jump from To-Do, the Dashboard, the palette) opens the
   *  page with that part open, added to what is open already. */
  const setLeagueHubTab = useCallback((tab: LeagueHubTab) => {
    const legacy = legacyLeagueTab(tab);
    if (legacy) {
      setLeagueHubTabState(legacy.tab);
      setLeagueOpen((prev) => {
        const base = prev ?? [];
        return parseOpen([...base, ...legacy.open].join("."));
      });
      return;
    }
    setLeagueHubTabState(tab);
  }, []);
  const [dataHubTab, setDataHubTab] = useState<DataHubTab>("MY_PLAYERS");
  const [draftHubSection, setDraftHubSection] = useState<DraftHubSection>("BOARD");
  const [alertsFeedTab, setAlertsFeedTab] = useState<AlertsFeedTab>("alerts");
  const [todoView, setTodoView] = useState<TodoView>("LINEUP");
  const [mgmtHubTab, setMgmtHubTab] = useState<MgmtHubTab>("MY_MONEY");
  /** The league opened on the Management screen (its row on My money, its card on Commissioner). */
  const [mgmtOpen, setMgmtOpen] = useState<string | null>(null);
  const [scoutingTab, setScoutingTab] = useState<ScoutingTab>("prospects");
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("SETTINGS");
  const [gamedayTab, setGamedayTab] = useState<GamedayTab>("BOARD");
  const bootRef = useRef<Boot | null>(null);

  // Declared before the effects that remember tabs and write the address, so it reads both first.
  const restoredRef = useRef<{
    trade: TradeHubSection; league: LeagueHubTab; data: DataHubTab; draft: DraftHubSection;
    alerts: AlertsFeedTab; todo: TodoView; mgmt: MgmtHubTab; scouting: ScoutingTab;
    settings: SettingsTab; gameday: GamedayTab;
  } | null>(null);
  useEffect(() => {
    const first = bootRef.current === null;
    const boot = bootRef.current ?? readBoot();
    bootRef.current = boot;
    if (boot.restored) {
      // A push alert opened the app cold: the last visit's tabs are forgotten first.
      if (first && boot.fresh) startVisit();
      touchVisit();
      // Worked out once: a second pass would read back the defaults the tab memory just wrote.
      const tabs = restoredRef.current ?? {
        trade: initialTab(boot, "TRADE_HUB", TRADE_HUB_SECTIONS, "FIND"),
        league: initialTab<LeagueHubTab>(boot, "LEAGUES", LEAGUE_HUB_TABS, "LEAGUE"),
        data: initialTab(boot, "DATA_HUB", DATA_HUB_TABS, "MY_PLAYERS"),
        draft: initialTab(boot, "DRAFT", DRAFT_HUB_SECTIONS, "BOARD"),
        alerts: initialTab(boot, "ALERTS", ALERTS_FEED_TABS, "alerts"),
        todo: initialTab<TodoView>(boot, "TODO", TODO_VIEWS, "LINEUP"),
        mgmt: initialTab(boot, "MANAGEMENT_HUB", MGMT_HUB_TABS, "MY_MONEY"),
        scouting: initialTab<ScoutingTab>(boot, "SCOUTING_HUB", SCOUTING_TABS, "prospects"),
        settings: initialTab<SettingsTab>(boot, "SETTINGS", SETTINGS_TABS, "SETTINGS"),
        gameday: initialTab<GamedayTab>(boot, "GAMEDAY_HUB", GAMEDAY_TABS, "BOARD"),
      };
      restoredRef.current = tabs;
      /* eslint-disable react-hooks/set-state-in-effect -- restoring the visit after hydration: the
         server renders Home, so the address can only be applied once mounted */
      setMainTabState(boot.hub);
      setTradeHubSection(tabs.trade);
      setLeagueHubTabState(tabs.league);
      if (boot.urlHub === "LEAGUES" && boot.open) setLeagueOpen(boot.open);
      setDataHubTab(tabs.data);
      setDraftHubSection(tabs.draft);
      setAlertsFeedTab(tabs.alerts);
      setTodoView(tabs.todo);
      setMgmtHubTab(tabs.mgmt);
      if (boot.mgmtOpen) setMgmtOpen(boot.mgmtOpen);
      setScoutingTab(tabs.scouting);
      setSettingsTab(tabs.settings);
      setGamedayTab(tabs.gameday);
      /* eslint-enable react-hooks/set-state-in-effect */
    } else if (first) {
      // A new visit forgets the last visit's tabs.
      startVisit();
    }
    // The tab memory before R1 lived in localStorage for good; R1 keeps it for the visit only.
    for (const key of RETIRED_TAB_KEYS) removeLocalStorageItem(key);
  }, []);

  /** The league the address named when the page loaded (preferred over the last one stored). */
  const getBootLeagueId = useCallback((): string | null => bootRef.current?.league ?? null, []);

  const setMainTab = useCallback((tab: MainTab) => { setMainTabState(tab); }, []);

  const subTabs: Partial<Record<MainTab, string>> = {
    TRADE_HUB: tradeHubSection, LEAGUES: leagueHubTab, DATA_HUB: dataHubTab, DRAFT: draftHubSection,
    ALERTS: alertsFeedTab, TODO: todoView, MANAGEMENT_HUB: mgmtHubTab,
    SCOUTING_HUB: scoutingTab, SETTINGS: settingsTab, GAMEDAY_HUB: gamedayTab,
  };
  const currentSubTab = subTabs[mainTab] ?? null;

  // Remember each screen's tab for the visit.
  useEffect(() => { rememberTab("TRADE_HUB", tradeHubSection); }, [tradeHubSection]);
  useEffect(() => { rememberTab("LEAGUES", leagueHubTab); }, [leagueHubTab]);
  useEffect(() => { rememberTab("DATA_HUB", dataHubTab); }, [dataHubTab]);
  useEffect(() => { rememberTab("DRAFT", draftHubSection); }, [draftHubSection]);
  useEffect(() => { rememberTab("ALERTS", alertsFeedTab); }, [alertsFeedTab]);
  useEffect(() => { rememberTab("TODO", todoView); }, [todoView]);
  useEffect(() => { rememberTab("MANAGEMENT_HUB", mgmtHubTab); }, [mgmtHubTab]);
  useEffect(() => { rememberTab("SCOUTING_HUB", scoutingTab); }, [scoutingTab]);
  useEffect(() => { rememberTab("SETTINGS", settingsTab); }, [settingsTab]);
  useEffect(() => { rememberTab("GAMEDAY_HUB", gamedayTab); }, [gamedayTab]);

  // State -> address bar. After Back / Forward the state matches the address already, so
  // nothing is written; anything that differs within the settle window (the popped entry
  // lacked the league, or a screen adjusted itself) rewrites that entry in place.
  // The league arriving for the first time (restored once the league list loads) fills in the
  // current entry rather than adding one.
  const startedRef = useRef(false);
  const settleUntilRef = useRef(0);
  const prevRef = useRef<{ screen: string; league: string | null }>({ screen: "", league: null });
  const openParam = mainTab === "LEAGUES" && leagueHubTab === "LEAGUE" ? serializeOpen(leagueOpen)
    : mainTab === "MANAGEMENT_HUB" ? mgmtOpen : null;
  useEffect(() => {
    if (typeof window === "undefined") return;
    const search = buildRouteSearch(mainTab, currentSubTab, leagueId, openParam);
    const url = `${window.location.pathname}${search}`;
    const state = { page: mainTab, tab: currentSubTab, league: leagueId, open: openParam };
    const screen = `${mainTab}|${currentSubTab ?? ""}`;
    const leagueArrived = prevRef.current.league === null && leagueId !== null && prevRef.current.screen === screen;
    prevRef.current = { screen, league: leagueId };
    touchVisit();
    if (!startedRef.current) {
      startedRef.current = true;
      settleUntilRef.current = Date.now() + SETTLE_MS;
      window.history.replaceState(state, "", url);
      return;
    }
    if (search === window.location.search) return;
    if (leagueArrived || Date.now() < settleUntilRef.current) window.history.replaceState(state, "", url);
    else window.history.pushState(state, "", url);
  }, [mainTab, currentSubTab, leagueId, openParam]);

  // Address bar -> state on Back / Forward.
  useEffect(() => {
    function onPopState() {
      const route = parseRoute(window.location.search);
      const old = redirectOld(route.hub, route.tab);
      if (old) {
        route.hub = old.hub;
        route.tab = old.tab;
        route.open = old.open.join(".");
      }
      if (!route.hub || !MAIN_TABS.includes(route.hub)) return;
      settleUntilRef.current = Date.now() + SETTLE_MS;
      setMainTabState(route.hub);
      if (route.hub === "LEAGUES") setLeagueOpen(parseOpen(route.open));
      if (route.hub === "MANAGEMENT_HUB") setMgmtOpen(mgmtOpenFrom(route.open));
      const spec = TAB_SPECS[route.hub];
      const tab = spec ? tabFromSlug(route.tab, spec.allowed) : null;
      if (tab) {
        switch (route.hub) {
          case "TRADE_HUB": setTradeHubSection(tab as TradeHubSection); break;
          case "LEAGUES": setLeagueHubTabState(tab as LeagueHubTab); break;
          case "DATA_HUB": setDataHubTab(tab as DataHubTab); break;
          case "DRAFT": setDraftHubSection(tab as DraftHubSection); break;
          case "ALERTS": setAlertsFeedTab(tab as AlertsFeedTab); break;
          case "TODO": setTodoView(tab as TodoView); break;
          case "MANAGEMENT_HUB": setMgmtHubTab(tab as MgmtHubTab); break;
          case "SCOUTING_HUB": setScoutingTab(tab as ScoutingTab); break;
          case "SETTINGS": setSettingsTab(tab as SettingsTab); break;
          case "GAMEDAY_HUB": setGamedayTab(tab as GamedayTab); break;
        }
      }
      if (route.league) onLeagueRef.current?.(route.league);
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  return {
    mainTab, setMainTab,
    tradeHubSection, setTradeHubSection,
    leagueHubTab, setLeagueHubTab,
    leagueOpen, setLeagueOpen,
    dataHubTab, setDataHubTab,
    draftHubSection, setDraftHubSection,
    alertsFeedTab, setAlertsFeedTab,
    todoView, setTodoView,
    mgmtHubTab, setMgmtHubTab,
    mgmtOpen, setMgmtOpen,
    scoutingTab, setScoutingTab,
    settingsTab, setSettingsTab,
    gamedayTab, setGamedayTab,
    getBootLeagueId,
  };
}
