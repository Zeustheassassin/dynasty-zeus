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
import { useCallback, useEffect, useRef, useState } from "react";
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
import { SECTIONS, getSitePhase, menuFor, phoneBarFor, sectionOf, type SectionId } from "../../lib/siteNav";
import { useDraftNightState } from "../../lib/DraftNightContext";
import { useShellLeagues } from "../../components/shell/useShellLeagues";
import LeagueList from "../../components/shell/LeagueList";
import TopNav, { type MoreEntry } from "../../components/shell/TopNav";
import AccountMenu, { AccountItems, DisconnectConfirm } from "../../components/shell/AccountMenu";
import { PhoneBar, PhoneSheet } from "../../components/shell/PhoneChrome";
import SectionTabs from "../../components/shell/SectionTabs";
import { BellIcon, BoltIcon, ChevronDownIcon, SearchIcon } from "../../components/shell/icons";
import RefreshSpot from "../../components/shell/RefreshSpot";
import { ALL_LEAGUE_TABS, ONE_LEAGUE_TAB } from "../../lib/leaguePage";
import { useRefreshSpot } from "../../lib/RefreshSpotContext";
import dynamic from "next/dynamic";
import { PlayerCardProvider } from "../../lib/PlayerCardContext";
import { getCurrentNflWeek } from "../../lib/helpers/season";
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
  todoItems: ActionItem[];
  /** Money and commissioner chores (R11): counted in a league's dot beside its To-Do moves. */
  moneyTodoItems?: ActionItem[];
  todoDone: Record<string, DoneRecord>;
  /** The bell's count (the Alert Hub's alerts that ask for something). */
  alertCount: number;
  // Command palette (Cmd+K)
  players: Record<string, SleeperPlayer>;
  setTradeHubSection: (s: TradeHubSection) => void;
  setLeagueHubTab: (t: LeagueHubTab) => void;
  setDataHubTab: (t: DataHubTab) => void;
  setDraftHubSection: (s: "BOARD" | "ALL_DRAFTS" | "BIG_BOARD" | "HISTORY" | "HISTORICAL" | "FORMATS") => void;
  openPlayer: (id: string) => void;
  /** The player card (site revamp R10): the player whose card is open (null: none) and what it needs. */
  playerCard: Omit<PlayerCardProps, "playerId" | "currentNflWeek"> & { id: string | null };
  setTodoView: (view: TodoView) => void;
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
  todoItems,
  moneyTodoItems,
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
  stepLeague,
  peekLeagueStep,
  baseRefresh,
  children,
}: MainLayoutProps) {
  const [paletteOpen, setPaletteOpen] = useState(false);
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
    uid: supabaseUser?.id ?? null, leagues, leagueOverviewData, leagueMgmtData, todoItems, moneyTodoItems, todoDone,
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

  const leaguePillLabel = onAllLeagues || !selectedLeague ? "All leagues" : selectedLeague.name;

  // ── Phone ─────────────────────────────────────────────────────
  const phoneSlots = phoneBarFor(phase);
  const phoneMore = [...menu.main, ...menu.more].filter((id) => !phoneSlots.includes(id));
  const phoneMoreActive = mainTab === "USER_SCOUT" || (activeSection !== null && phoneMore.includes(activeSection));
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
                      className="mr-2 flex h-[34px] w-56 items-center gap-2 rounded-[9px] border border-line bg-raised px-3 text-[13px] text-ink-3 hover:border-line-strong xl:w-72"
                    >
                      <SearchIcon size={15} />
                      <span className="flex-1 text-left">Search players, leagues</span>
                      <kbd className="rounded border border-line-strong px-1 text-[12px] text-ink-3">Ctrl K</kbd>
                    </button>
                    <RefreshSpot />
                    <Bell count={alertCount} active={mainTab === "ALERTS"} onClick={() => setMainTab("ALERTS")} />
                    <AccountMenu supabaseUser={supabaseUser} user={user} disconnectSleeper={disconnectSleeper} signOut={signOut} />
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
                    <AccountMenu supabaseUser={supabaseUser} user={user} disconnectSleeper={disconnectSleeper} signOut={signOut} />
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
          leagues={leagues}
          stepLeague={stepLeague}
          peekLeagueStep={peekLeagueStep}
          onClose={() => setPaletteOpen(false)}
        />
      )}
    </>
  );
}
