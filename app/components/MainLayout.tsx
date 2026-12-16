"use client";
import type { TradeHubSection } from "../hooks/useHubRouting";
// ============================================================
// The shell (stage R1 of the 2026-12-02 site revamp plan, built to the R0 mock-ups).
// ============================================================
// Computer (lg and up): a 264px league sidebar (logo, All leagues, every league in Sleeper
// order with its grade, a crown where the user is commissioner, a gold dot when something needs
// doing; it scrolls on its own) beside a 56px top bar: the menu on the left in this season's
// order (lib/siteNav.ts), on the right search, the alerts bell and the account menu.
// Tablet (sm to lg): the same bar without the sidebar, a league picker in its place.
// Phone: a slim top bar (league picker, search, bell) and a five-slot bar at the bottom.
// Screens' insides are unchanged; Home gets a tab row for the screens it holds.
// R10: a player's name anywhere opens his card (components/players/PlayerCard.tsx), shown here;
// PlayerCardProvider hands every screen the opener.
// ============================================================
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { User as SupabaseUser } from "@supabase/auth-js";
import type {
  SleeperUser, SleeperLeague, SleeperPlayer, LeagueHubTab, SleeperNFLState, LeagueOverviewEntry, LeagueMgmtData,
} from "../../lib/types";
import type { MainTab } from "../../lib/hubs";
import { setLocalStorageItem } from "@/lib/hooks/useLocalStorage";
import { CommandPalette } from "../../components/CommandPalette";
import type { DataHubTab, TodoView } from "../hooks/useHubRouting";
import type { LeagueStepTarget } from "../hooks/useLeagueStepper";
import type { ActionItem, DoneRecord } from "../../lib/helpers/actionQueue";
import { SECTIONS, getSitePhase, menuFor, phoneBarFor, sectionOf, type SectionId, type DraftSection, type ScoutingTab, type SettingsTab, type MgmtHubTab } from "../../lib/siteNav";
import { useAppSettingsContext } from "../../lib/AppSettingsContext";
import { choresDue } from "../../lib/settings/upkeep";
import { useSearchProspects } from "../../hooks/useSearchProspects";
import { useDraftNightState } from "../../lib/DraftNightContext";
import { useShellLeagues } from "../../components/shell/useShellLeagues";
import LeagueList from "../../components/shell/LeagueList";
import TopNav, { type MoreEntry } from "../../components/shell/TopNav";
import AccountMenu, { AccountItems, DisconnectConfirm } from "../../components/shell/AccountMenu";
import { PhoneBar, PhoneSheet } from "../../components/shell/PhoneChrome";
import SectionTabs from "../../components/shell/SectionTabs";
import { BellIcon, BoltIcon, ChevronDownIcon, GearIcon, SearchIcon } from "../../components/shell/icons";
import RefreshSpot from "../../components/shell/RefreshSpot";
import { ALL_LEAGUE_TABS, ONE_LEAGUE_TAB, cleanOpen, defaultLeagueOpen } from "../../lib/leaguePage";
import { useRefreshSpot } from "../../lib/RefreshSpotContext";
import dynamic from "next/dynamic";
import { PlayerCardProvider } from "../../lib/PlayerCardContext";
import { getCurrentNflWeek } from "../../lib/helpers/season";
import type { BracketMatch } from "../../lib/helpers/money/payouts";
import type { PlayerCardProps } from "../../components/players/PlayerCard";

// The card reads the model's saves and its value maths: loaded the first time a name is tapped.
const PlayerCard = dynamic(() => import("../../components/players/PlayerCard"), { ssr: false });

interface MainLayoutProps {
  supabaseUser: SupabaseUser | null;
  user: SleeperUser | null;
  disconnectSleeper: () => void;
  signOut: () => void;
  leagues: SleeperLeague[];
  selectedLeague: SleeperLeague | null;
  loadRoster: (league: SleeperLeague) => void;
  mainTab: MainTab;
  setMainTab: (tab: MainTab) => void;
  nflState: SleeperNFLState | null;
  // The league sidebar: grades, commissioner crowns, what needs doing
  leagueHubTab: LeagueHubTab;
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  leagueMgmtData: LeagueMgmtData;
  /** Each league's Sleeper winners bracket once it is in its playoffs: the sidebar marks the leagues the user is
   *  still alive in and dims the ones they are out of. */
  leagueWinnersBrackets?: Record<string, BracketMatch[]>;
  /** The To-Do moves: a lineup to set lights a league's dot (DOT_KINDS). Money and commissioner chores never do. */
  todoItems: ActionItem[];
  todoDone: Record<string, DoneRecord>;
  /** The bell's count (the Alert Hub's alerts that ask for something). */
  alertCount: number;
  // Command palette (Cmd+K)
  players: Record<string, SleeperPlayer>;
  setTradeHubSection: (s: TradeHubSection) => void;
  setLeagueHubTab: (t: LeagueHubTab) => void;
  setDataHubTab: (t: DataHubTab) => void;
  setDraftHubSection: (s: DraftSection) => void;
  openPlayer: (id: string) => void;
  /** The player card (site revamp R10): the player whose card is open (null: none) and what it needs. */
  playerCard: Omit<PlayerCardProps, "playerId" | "currentNflWeek" | "sleeperUser" | "leagueOverviewData"> & { id: string | null };
  setTodoView: (view: TodoView) => void;
  // The search box reaches every screen's tabs (site revamp R17).
  setScoutingTab: (tab: ScoutingTab) => void;
  setMgmtHubTab: (tab: MgmtHubTab) => void;
  setSettingsTab: (tab: SettingsTab) => void;
  /** What is open on the one-league page (an owner found by the search opens there). */
  setLeagueOpen: (open: string[] | null) => void;
  /** Open a prospect's board on Scouting. */
  openProspect: (id: string) => void;
  // Stepping through the leagues needing attention (To-Do Stage 3): [ / ] and the palette
  stepLeague: (dir: 1 | -1) => boolean;
  peekLeagueStep: (dir: 1 | -1) => LeagueStepTarget | null;
  /** The base refresh in the top bar (site revamp R2): every league's rosters and Sleeper's
   *  player map. A screen that reads something else puts its own there while it is open. */
  baseRefresh: { onRefresh: () => void; busy: boolean; updatedAt: number | null };
  children: React.ReactNode;
}

// The League screen's views that show every league at once ("All leagues" is lit on them), and the one-league
// page a league opens on from an all-leagues view or from Home (lib/leaguePage.ts, site revamp R5).

/** Typing into a field — the [ / ] shortcuts stay out of the way. */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

function Bell({ count, active, onClick }: { count: number; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={count > 0 ? `Alerts, ${count} new` : "Alerts"}
      aria-current={active ? "page" : undefined}
      className={`relative grid size-11 place-items-center rounded-[9px] hover:bg-raised hover:text-white lg:size-9 ${active ? "text-white" : "text-ink-2"}`}
    >
      <BellIcon size={19} className={active ? "text-gold" : undefined} />
      {count > 0 && (
        <span className="absolute right-0.5 top-1 h-4 min-w-4 rounded-full bg-gold px-1 text-center font-display text-[12px] font-bold leading-4 text-ground">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </button>
  );
}

/** Settings & Upkeep (site revamp R17), with a gold dot while an Upkeep chore is due. */
function Gear({ due, active, onClick }: { due: boolean; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={due ? "Settings and Upkeep, a chore is due" : "Settings and Upkeep"}
      aria-current={active ? "page" : undefined}
      className={`relative grid size-11 place-items-center rounded-[9px] hover:bg-raised hover:text-white lg:size-9 ${active ? "text-white" : "text-ink-2"}`}
    >
      <GearIcon size={18} className={active ? "text-gold" : undefined} />
      {due && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-gold" />}
    </button>
  );
}

export function MainLayout({
  supabaseUser,
  user,
  disconnectSleeper,
  signOut,
  leagues,
  selectedLeague,
  loadRoster,
  mainTab,
  setMainTab,
  nflState,
  leagueHubTab,
  leagueOverviewData,
  leagueMgmtData,
  leagueWinnersBrackets,
  todoItems,
  todoDone,
  alertCount,
  players,
  setTradeHubSection,
  setLeagueHubTab,
  setDataHubTab,
  setDraftHubSection,
  openPlayer,
  playerCard,
  setTodoView,
  setScoutingTab,
  setMgmtHubTab,
  setSettingsTab,
  setLeagueOpen,
  openProspect,
  stepLeague,
  peekLeagueStep,
  baseRefresh,
  children,
}: MainLayoutProps) {
  const { settings } = useAppSettingsContext();
  // The gear's dot: an Upkeep chore is due. The clock is read once per load; chores move by the day.
  const [loadedAt] = useState(() => Date.now());
  const upkeepDue = useMemo(() => choresDue(settings.upkeepDone, loadedAt) > 0, [settings.upkeepDone, loadedAt]);
  const openSettings = useCallback(() => setMainTab("SETTINGS"), [setMainTab]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  // The prospects the search finds, read the first time it opens (site revamp R17).
  const searchProspects = useSearchProspects(supabaseUser?.id ?? null, paletteOpen);
  // The top bar's refresh when the screen on show has none of its own (site revamp R2).
  useRefreshSpot(user ? {
    id: "base",
    label: "Re-read every league's rosters and Sleeper's injury designations",
    updatedAt: baseRefresh.updatedAt,
    busy: baseRefresh.busy,
    onRefresh: baseRefresh.onRefresh,
  } : null);
  const [sheet, setSheet] = useState<"more" | "leagues" | null>(null);
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);
  const locked = !user;

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  // [ / ] — previous / next league needing attention, on the League Hub and To-Do only. Skipped
  // while typing, with a modifier held, on key repeat (holding ] would load league after league)
  // and while a dialog is open (the palette, a sheet, a player profile).
  useEffect(() => {
    if (mainTab !== "LEAGUES" && mainTab !== "TODO") return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "[" && e.key !== "]") return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.defaultPrevented) return;
      if (isTypingTarget(e.target) || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      stepLeague(e.key === "]" ? 1 : -1);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [mainTab, stepLeague]);

  // ── The menu, in this season's order ─────────────────────────
  const { live } = useDraftNightState();
  const phase = getSitePhase(nflState, live);
  const menu = menuFor(phase);
  const activeSection = sectionOf(mainTab);

  // The screen last open in each section, so the menu returns to it (Players -> Projections).
  // Choosing the section that is already open goes to its first screen.
  const lastInSection = useRef<Partial<Record<SectionId, MainTab>>>({});
  useEffect(() => {
    const s = sectionOf(mainTab);
    if (s) lastInSection.current[s] = mainTab;
  }, [mainTab]);
  const goSection = useCallback((id: SectionId) => {
    const hubs = SECTIONS[id].hubs;
    const last = lastInSection.current[id];
    setMainTab(activeSection === id || !last ? hubs[0] : last);
  }, [activeSection, setMainTab]);

  const moreEntries: MoreEntry[] = [
    ...menu.more.map((id) => ({
      key: id,
      label: SECTIONS[id].label,
      note: id === "gameday" ? "In season" : undefined,
      active: activeSection === id,
      onSelect: () => goSection(id),
    })),
    { key: "user-scout", label: "User Scout", active: mainTab === "USER_SCOUT", onSelect: () => setMainTab("USER_SCOUT") },
  ];

  // ── Leagues ───────────────────────────────────────────────────
  const shellLeagues = useShellLeagues({
    uid: supabaseUser?.id ?? null, leagues, leagueOverviewData, leagueMgmtData, todoItems, todoDone,
    sleeperUserId: user?.user_id ?? null, currentNflWeek: getCurrentNflWeek(nflState), winnersBrackets: leagueWinnersBrackets,
  });
  const onAllLeagues = mainTab === "LEAGUES" && ALL_LEAGUE_TABS.includes(leagueHubTab);
  const selectLeague = useCallback((leagueId: string) => {
    const league = leagues.find((l) => l.league_id === leagueId);
    if (!league) return;
    // Like Sleeper: the league becomes the one every screen works on. From Home or an
    // all-leagues view it opens on its own page; elsewhere the screen stays where it is.
    if (league.league_id !== selectedLeague?.league_id) {
      loadRoster(league);
      setLocalStorageItem("selectedLeague", league);
    }
    const s = sectionOf(mainTab);
    if (s === "home" || s === null || mainTab === "LEAGUES") {
      if (ALL_LEAGUE_TABS.includes(leagueHubTab)) setLeagueHubTab(ONE_LEAGUE_TAB);
      setMainTab("LEAGUES");
    }
  }, [leagues, selectedLeague?.league_id, loadRoster, mainTab, leagueHubTab, setLeagueHubTab, setMainTab]);
  const selectAllLeagues = useCallback(() => {
    if (!ALL_LEAGUE_TABS.includes(leagueHubTab)) setLeagueHubTab("OVERVIEW");
    setMainTab("LEAGUES");
  }, [leagueHubTab, setLeagueHubTab, setMainTab]);

  // The search opens a league on its own page, and an owner opened inside it (site revamp R17), from any screen.
  const selectLeagueFromSearch = useCallback((leagueId: string, open: string[] | null = null) => {
    const league = leagues.find((l) => l.league_id === leagueId);
    if (!league) return;
    if (league.league_id !== selectedLeague?.league_id) {
      loadRoster(league);
      setLocalStorageItem("selectedLeague", league);
    }
    setLeagueHubTab(ONE_LEAGUE_TAB);
    // What it asks for opens on top of the page's defaults for the time of year.
    if (open) setLeagueOpen(cleanOpen([...defaultLeagueOpen(nflState), ...open]));
    setMainTab("LEAGUES");
  }, [leagues, selectedLeague?.league_id, loadRoster, setLeagueHubTab, setLeagueOpen, setMainTab, nflState]);

  const leaguePillLabel = onAllLeagues || !selectedLeague ? "All leagues" : selectedLeague.name;

  // ── Phone ─────────────────────────────────────────────────────
  const phoneSlots = phoneBarFor(phase, settings.phoneSlots);
  const phoneMore = [...menu.main, ...menu.more].filter((id) => !phoneSlots.includes(id));
  const phoneMoreActive = mainTab === "USER_SCOUT" || mainTab === "SETTINGS" || (activeSection !== null && phoneMore.includes(activeSection));
  const sheetItem = "flex min-h-11 w-full items-center gap-3 border-t border-line px-4 text-left text-[14px] text-ink-2 first:border-t-0";

  const sectionHubs = activeSection ? SECTIONS[activeSection].hubs : [];

  const logo = (
    <span className="flex items-center gap-2 font-display text-[23px] font-bold leading-none tracking-[.07em]">
      <BoltIcon className="text-gold" />
      <span>DYNASTY<span className="text-gold">ZEUS</span></span>
    </span>
  );

  return (
    <>
      <a href="#page-content" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-[99999] focus:rounded focus:bg-gold focus:px-4 focus:py-2 focus:text-sm focus:text-ground">Skip to main content</a>
      {/* Side safe-area padding keeps content clear of the notch in landscape (viewportFit
          "cover", app/layout.tsx); it is 0 in portrait. Signed out, the app shows dimmed and
          inert behind the sign-in box. */}
      <div className="min-h-screen bg-ground pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] text-ink">
        <div className={!supabaseUser ? "pointer-events-none select-none opacity-40" : ""}>
          <div className="lg:flex">
            {/* LEAGUE SIDEBAR — computer only; it scrolls on its own. */}
            <aside aria-label="Your leagues" className="sticky top-0 hidden h-screen w-[264px] shrink-0 flex-col border-r border-line bg-card lg:flex">
              <button type="button" onClick={() => setMainTab("DASHBOARD")} className="flex h-14 shrink-0 items-center border-b border-line px-[18px] text-left" aria-label="DynastyZeus, Home">
                {logo}
              </button>
              <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-2 pb-4 pt-2.5">
                {leagues.length > 0 ? (
                  <LeagueList
                    leagues={shellLeagues}
                    selectedId={selectedLeague?.league_id ?? null}
                    allSelected={onAllLeagues}
                    disabled={locked}
                    onSelectAll={selectAllLeagues}
                    onSelect={selectLeague}
                  />
                ) : (
                  <p className="px-2.5 py-3 text-[13px] text-ink-3">{user ? "Loading your leagues…" : "Connect Sleeper on Home to see your leagues here."}</p>
                )}
              </div>
            </aside>

            <div className="min-w-0 flex-1">
              {/* TOP BAR. z-30 keeps it above sticky table cells (the Big Board's sticky columns
                  and headers use z-10/z-20). */}
              <header className="sticky top-0 z-30 border-b border-line bg-ground/95 backdrop-blur supports-[backdrop-filter]:bg-ground/85">
                {/* Computer: menu left, tools right. */}
                <div className="hidden h-14 items-stretch justify-between gap-4 pl-5 pr-6 lg:flex">
                  <TopNav sections={menu.main} activeSection={activeSection} more={moreEntries} disabled={locked} onSection={goSection} />
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPaletteOpen(true)}
                      title="Search screens, leagues, owners, players and prospects (Ctrl K)"
                      className="mr-1 flex h-[34px] w-28 items-center gap-2 rounded-[9px] border border-line bg-raised px-3 text-[13px] text-ink-3 hover:border-line-strong 2xl:w-72"
                    >
                      <SearchIcon size={15} />
                      {/* Compact below 1536px so the menu, the bell and the gear all fit (R17). */}
                      <span className="flex-1 truncate text-left"><span className="2xl:hidden">Search</span><span className="hidden 2xl:inline">Search everything</span></span>
                      <kbd className="hidden rounded border border-line-strong px-1 text-[12px] text-ink-3 2xl:inline">Ctrl K</kbd>
                    </button>
                    <RefreshSpot />
                    <Bell count={alertCount} active={mainTab === "ALERTS"} onClick={() => setMainTab("ALERTS")} />
                    {supabaseUser && <Gear due={upkeepDue} active={mainTab === "SETTINGS"} onClick={openSettings} />}
                    <AccountMenu supabaseUser={supabaseUser} user={user} onSettings={openSettings} disconnectSleeper={disconnectSleeper} signOut={signOut} />
                  </div>
                </div>

                {/* Phone and tablet: league picker, search, bell (and the account on a tablet). */}
                <div className="flex h-[60px] items-center gap-2 pl-3.5 pr-2.5 lg:hidden">
                  <span className="hidden sm:block">{logo}</span>
                  <BoltIcon size={20} className="shrink-0 text-gold sm:hidden" />
                  <button
                    type="button"
                    onClick={() => setSheet("leagues")}
                    disabled={locked || leagues.length === 0}
                    aria-label={`League: ${leaguePillLabel}. Pick a league`}
                    className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border border-line bg-raised px-3 font-semibold disabled:opacity-40 sm:ml-3 sm:max-w-xs"
                  >
                    <span className="min-w-0 flex-1 truncate text-left">{leaguePillLabel}</span>
                    {onAllLeagues || !selectedLeague ? <span className="text-[12px] font-normal text-ink-3">{leagues.length}</span> : null}
                    <ChevronDownIcon size={16} className="shrink-0 text-ink-3" />
                  </button>
                  <span className="hidden flex-1 sm:block" />
                  <button type="button" onClick={() => setPaletteOpen(true)} aria-label="Search" className="grid size-11 place-items-center rounded-[9px] text-ink-2 hover:bg-raised">
                    <SearchIcon size={18} />
                  </button>
                  <RefreshSpot showText={false} />
                  <Bell count={alertCount} active={mainTab === "ALERTS"} onClick={() => setMainTab("ALERTS")} />
                  <span className="hidden sm:block">
                    <AccountMenu supabaseUser={supabaseUser} user={user} onSettings={openSettings} disconnectSleeper={disconnectSleeper} signOut={signOut} />
                  </span>
                </div>

                {/* Tablet: the menu under the bar (the phone has its bottom bar instead). */}
                <div className="hidden h-11 border-t border-line px-2 sm:flex lg:hidden">
                  <TopNav sections={menu.main} activeSection={activeSection} more={moreEntries} disabled={locked} onSection={goSection} />
                </div>
              </header>

              {activeSection && sectionHubs.length > 1 && (
                <SectionTabs hubs={sectionHubs} active={mainTab} onSelect={setMainTab} label={SECTIONS[activeSection].label} />
              )}

              {/* Bottom padding so the phone bar doesn't cover the page. */}
              <main id="page-content" className="pb-[calc(4.5rem_+_env(safe-area-inset-bottom))] sm:pb-0">
                <PlayerCardProvider openPlayer={openPlayer}>{children}</PlayerCardProvider>
              </main>
            </div>
          </div>

          <PhoneBar
            slots={phoneSlots}
            activeSection={activeSection}
            moreActive={phoneMoreActive}
            disabled={locked}
            onSection={goSection}
            onMore={() => setSheet("more")}
          />
        </div>
      </div>

      {sheet === "leagues" && (
        <PhoneSheet label="Leagues" onClose={() => setSheet(null)}>
          <div className="px-2 py-2">
            <LeagueList
              leagues={shellLeagues}
              selectedId={selectedLeague?.league_id ?? null}
              allSelected={onAllLeagues}
              disabled={locked}
              onSelectAll={() => { setSheet(null); selectAllLeagues(); }}
              onSelect={(id) => { setSheet(null); selectLeague(id); }}
              rowHeight="min-h-11"
            />
          </div>
        </PhoneSheet>
      )}
      {sheet === "more" && (
        <PhoneSheet label="More" onClose={() => setSheet(null)}>
          <nav aria-label="More screens">
            {phoneMore.map((id) => (
              <button
                key={id}
                type="button"
                disabled={locked}
                onClick={() => { setSheet(null); goSection(id); }}
                className={`${sheetItem} ${activeSection === id ? "font-semibold text-white" : ""} disabled:opacity-40`}
              >
                {SECTIONS[id].label}
                {id === "gameday" && phase !== "season" && <span className="text-[12px] text-ink-3">In season</span>}
              </button>
            ))}
            <button
              type="button"
              disabled={locked}
              onClick={() => { setSheet(null); setMainTab("USER_SCOUT"); }}
              className={`${sheetItem} ${mainTab === "USER_SCOUT" ? "font-semibold text-white" : ""} disabled:opacity-40`}
            >
              User Scout
            </button>
            {supabaseUser && (
              <button
                type="button"
                onClick={() => { setSheet(null); openSettings(); }}
                className={`${sheetItem} ${mainTab === "SETTINGS" ? "font-semibold text-white" : ""}`}
              >
                <span className="flex-1">Settings &amp; Upkeep</span>
                {upkeepDue && <span className="size-2 rounded-full bg-gold" aria-label="a chore is due" />}
              </button>
            )}
          </nav>
          <div className="mt-2 border-t border-line">
            <AccountItems
              supabaseUser={supabaseUser}
              user={user}
              onDisconnect={() => { setSheet(null); setConfirmingDisconnect(true); }}
              onSignOut={() => { setSheet(null); signOut(); }}
              itemClass={sheetItem}
            />
          </div>
        </PhoneSheet>
      )}
      {confirmingDisconnect && (
        <DisconnectConfirm
          onConfirm={() => { setConfirmingDisconnect(false); disconnectSleeper(); }}
          onCancel={() => setConfirmingDisconnect(false)}
        />
      )}
      {playerCard.id && (
        <PlayerCard
          key={playerCard.id}
          playerId={playerCard.id}
          onClose={playerCard.onClose}
          onOpenProjections={playerCard.onOpenProjections}
          shares={playerCard.shares}
          totalLeagues={playerCard.totalLeagues}
          playerStances={playerCard.playerStances}
          onSetPlayerStance={playerCard.onSetPlayerStance}
          currentNflWeek={getCurrentNflWeek(nflState)}
          sleeperUser={user}
          leagueOverviewData={leagueOverviewData}
        />
      )}
      {paletteOpen && (
        <CommandPalette
          players={players}
          setMainTab={setMainTab}
          setTradeHubSection={setTradeHubSection}
          setLeagueHubTab={setLeagueHubTab}
          setDataHubTab={setDataHubTab}
          setDraftHubSection={setDraftHubSection}
          openPlayer={openPlayer}
          setTodoView={setTodoView}
          setScoutingTab={setScoutingTab}
          setMgmtHubTab={setMgmtHubTab}
          setSettingsTab={setSettingsTab}
          selectLeague={selectLeagueFromSearch}
          prospects={searchProspects}
          openProspect={openProspect}
          leagueOverviewData={leagueOverviewData}
          myUserId={user?.user_id ?? null}
          leagues={leagues}
          stepLeague={stepLeague}
          peekLeagueStep={peekLeagueStep}
          onClose={() => setPaletteOpen(false)}
        />
      )}
    </>
  );
}
