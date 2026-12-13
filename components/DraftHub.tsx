"use client";
import Tabs from "./ui/Tabs";
import React, { useMemo, useState } from "react";
import type { DraftSection } from "../lib/siteNav";
import { isDraftBoardDormant } from "../lib/helpers";
import type {
  SleeperLeague, SleeperUser, SleeperDraft, SleeperDraftPick, SleeperNFLState,
  AugmentedPick, RookieBoardPlayer, PredictedPick, DraftPoolRanks, LeagueOverviewEntry,
} from "../lib/types";
import HistoryTab from "./draftHub/HistoryTab";
import LiveDraftBoard, { type LiveBoardPractice } from "./draftHub/LiveDraftBoard";
import { RookiePracticePanel } from "./draftHub/PracticeRookie";
import type { RookiePracticeView } from "../app/hooks/useRookiePractice";
import RookieBigBoard from "./draftHub/RookieBigBoard";
import LeagueFormatsTab from "./draftHub/LeagueFormatsTab";
import AllDraftsTab from "./draftHub/AllDraftsTab";
import StartupBoardTab from "./draftHub/StartupBoardTab";
import type { LiveDraftOrderView } from "../hooks/useLiveDraftLeagueOrder";
import type { DraftPredictionView } from "../lib/helpers/draftPrediction";
import type { DraftBoardProspect } from "../lib/helpers/draftBoard";

// ── Props ──────────────────────────────────────────────────────────────────
// Pick Values moved to the Trade screen in the site revamp's R9 (2026-12-03). R14a (2026-12-03): Draft History and
// Historical Boards & Drafts are one History tab (components/draftHub/HistoryTab.tsx), in the tab row outside Weeks
// 1–17 (the user, DR-1: used sometimes; the plan: "shown around draft season"). In season the Live Draft Board's
// off-season note opens it.

interface DraftHubProps {
  draftHubSection: DraftSection;
  setDraftHubSection: (s: DraftSection) => void;

  myDraftSlotPicks: Record<string, string>;
  setMyDraftSlotPicks: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  draftSlotEditing: string | null;
  setDraftSlotEditing: (slot: string | null) => void;
  draftSlotSearchQuery: string;
  setDraftSlotSearchQuery: (query: string) => void;

  user: SleeperUser | null;

  draftSettings: SleeperDraft | null;
  draftPicks: SleeperDraftPick[];
  draftOrder: Record<string, number>;
  allPicks: AugmentedPick[];

  /** The user's draft board (Scouting prospects, board order) for the live draft. */
  boardRookies: RookieBoardPlayer[];
  /** The board, then the market pool past it: what the user's own slots pick from. */
  myPickList: RookieBoardPlayer[];

  draftedPlayerIds: Set<string>;
  predictedDraftPicks: Record<string, PredictedPick>;
  draftPoolRanks: DraftPoolRanks;
  topAvailableRookies: RookieBoardPlayer[];
  /** The order the live draft's board is in: the drafting league's view, or OVR until it loads. */
  liveDraftOrderView: LiveDraftOrderView;
  draftPredictionView: DraftPredictionView;

  refreshDraftBoard: () => void;
  loadingDraftRefresh: boolean;

  leagues: SleeperLeague[];
  /** Sleeper's /state/nfl: the Rookie Big Board's class falls back to it (useDraftBoardClass). */
  nflState: SleeperNFLState | null;
  /** Opens Scouting, where the Rookie Big Board's prospects and order come from. */
  onOpenScouting: () => void;
  /** Opens a prospect's page in Scouting (a name on the Rookie Big Board). */
  onOpenProspect?: (prospectId: string) => void;
  /** All My Drafts: every league's rosters and team names (the League Overview). */
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  /** All My Drafts: the user's draft board (Scouting prospects in OVR order). */
  draftBoardProspects: DraftBoardProspect[];
  /** All My Drafts: open one league's draft on the Live Draft Board. */
  onOpenLiveDraft: (leagueId: string) => void;
  /** The Startup Board follows the selected league: this makes another league the selected one. */
  onSwitchLeague: (leagueId: string) => void;
  /** Opens a player's card (a name on the Startup Board). */
  openPlayer: (id: string) => void;
  /** The selected league's practice rookie draft on the Live Draft Board (practice draft plan P3). */
  rookiePractice?: RookiePracticeView;
}

// A practice reads and writes no set picks: the board gets none and a setter that does nothing.
const NO_SET_PICKS: Record<string, string> = {};
const noSetPicks: React.Dispatch<React.SetStateAction<Record<string, string>>> = () => {};
const NO_DRAFT_ORDER: Record<string, number> = {};
const noRefresh = () => {};

// ── Component ──────────────────────────────────────────────────────────────
function DraftHub({
  draftHubSection, setDraftHubSection,
  myDraftSlotPicks, setMyDraftSlotPicks,
  draftSlotEditing, setDraftSlotEditing,
  draftSlotSearchQuery, setDraftSlotSearchQuery,
  user,
  draftSettings, draftPicks, draftOrder, allPicks,
  boardRookies, myPickList,
  draftedPlayerIds, predictedDraftPicks, draftPoolRanks, topAvailableRookies, liveDraftOrderView, draftPredictionView,
  refreshDraftBoard,
  loadingDraftRefresh,
  leagues,
  nflState, onOpenScouting, onOpenProspect,
  leagueOverviewData, draftBoardProspects, onOpenLiveDraft, onSwitchLeague, openPlayer,
  rookiePractice,
}: DraftHubProps) {
  const [rookieSearch, setRookieSearch] = useState("");
  // The Rookie Big Board's league picker (null = OVR), kept while the Draft Hub is open.
  const [boardLeagueId, setBoardLeagueId] = useState<string | null>(null);

  const dormant = isDraftBoardDormant(nflState);
  // A practice rookie draft stands in for the league's draft on the Live Draft Board alone (it opens the board in
  // Weeks 1–17 too); everything else on this screen keeps reading the real one.
  const practiceBoard = rookiePractice?.board ?? null;
  const boardPractice = useMemo((): LiveBoardPractice | undefined => {
    if (!rookiePractice?.ready) return undefined;
    const clock = rookiePractice.board?.clock ?? null;
    return {
      panel: <RookiePracticePanel practice={rookiePractice} />,
      on: !!rookiePractice.board,
      headerNames: rookiePractice.board?.headerNames,
      clockSlot: clock?.pick?.slot ?? null,
      clockMine: !!clock?.mine,
      onDraft: rookiePractice.draft,
    };
  }, [rookiePractice]);
  const TABS: { key: DraftSection; label: string }[] = [
    { key: "BOARD",       label: "Live Draft Board" },
    { key: "ALL_DRAFTS",  label: "All My Drafts" },
    { key: "STARTUP",     label: "Startup Board" },
    { key: "BIG_BOARD",   label: "Rookie Big Board" },
    ...(dormant ? [] : [{ key: "HISTORY" as const, label: "History" }]),
    { key: "FORMATS",     label: "League Formats" },
  ];

  return (
    <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
      {/* Tabs: the one tab style (site revamp R2) */}
      <Tabs
        label="Draft"
        className="mb-6"
        active={draftHubSection}
        onSelect={setDraftHubSection}
        tabs={TABS.map((tab) => ({ id: tab.key, label: tab.label }))}
      />

      {/* ══════════════════════════════════════════════════════
          LIVE DRAFT BOARD
         ══════════════════════════════════════════════════════ */}
      {draftHubSection === "BOARD" && (
        <LiveDraftBoard
          myDraftSlotPicks={practiceBoard ? NO_SET_PICKS : myDraftSlotPicks}
          setMyDraftSlotPicks={practiceBoard ? noSetPicks : setMyDraftSlotPicks}
          draftSlotEditing={draftSlotEditing}
          setDraftSlotEditing={setDraftSlotEditing}
          draftSlotSearchQuery={draftSlotSearchQuery}
          setDraftSlotSearchQuery={setDraftSlotSearchQuery}
          user={user}
          draftSettings={practiceBoard ? practiceBoard.draftSettings : draftSettings}
          draftPicks={practiceBoard ? practiceBoard.draftPicks : draftPicks}
          draftOrder={practiceBoard ? NO_DRAFT_ORDER : draftOrder}
          allPicks={practiceBoard ? practiceBoard.allPicks : allPicks}
          boardRookies={practiceBoard ? practiceBoard.boardRookies : boardRookies}
          myPickList={practiceBoard ? practiceBoard.myPickList : myPickList}
          draftedPlayerIds={practiceBoard ? practiceBoard.draftedPlayerIds : draftedPlayerIds}
          predictedDraftPicks={practiceBoard ? practiceBoard.predictedDraftPicks : predictedDraftPicks}
          draftPoolRanks={practiceBoard ? practiceBoard.draftPoolRanks : draftPoolRanks}
          topAvailableRookies={practiceBoard ? practiceBoard.topAvailableRookies : topAvailableRookies}
          orderView={liveDraftOrderView}
          predictionView={practiceBoard ? undefined : draftPredictionView}
          refreshDraftBoard={practiceBoard ? noRefresh : refreshDraftBoard}
          loadingDraftRefresh={practiceBoard ? false : loadingDraftRefresh}
          dormant={dormant && !practiceBoard}
          onOpenHistory={() => setDraftHubSection("HISTORY")}
          onOpenStartupBoard={() => setDraftHubSection("STARTUP")}
          practice={boardPractice}
        />
      )}

      {/* ══════════════════════════════════════════════════════
          ALL MY DRAFTS (stage 5 of the 2026-11-27 positional value plan)
         ══════════════════════════════════════════════════════ */}
      {draftHubSection === "ALL_DRAFTS" && (
        <AllDraftsTab
          user={user}
          leagues={leagues}
          leagueOverviewData={leagueOverviewData}
          prospects={draftBoardProspects}
          nflState={nflState}
          onOpenLiveDraft={onOpenLiveDraft}
          onOpenStartupBoard={(leagueId) => { onSwitchLeague(leagueId); setDraftHubSection("STARTUP"); }}
        />
      )}

      {/* ══════════════════════════════════════════════════════
          STARTUP BOARD (startup draft plan S5, 2026-12-10): on all year, for the selected league
         ══════════════════════════════════════════════════════ */}
      {draftHubSection === "STARTUP" && (
        <StartupBoardTab
          user={user}
          leagues={leagues}
          nflState={nflState}
          openPlayer={openPlayer}
          onSwitchLeague={onSwitchLeague}
          onOpenAllDrafts={() => setDraftHubSection("ALL_DRAFTS")}
        />
      )}

      {/* ══════════════════════════════════════════════════════
          ROOKIE BIG BOARD
         ══════════════════════════════════════════════════════ */}
      {draftHubSection === "BIG_BOARD" && (
        <RookieBigBoard
          nflState={nflState}
          draftedPlayerIds={draftedPlayerIds}
          rookieSearch={rookieSearch}
          setRookieSearch={setRookieSearch}
          onOpenScouting={onOpenScouting}
          onOpenProspect={onOpenProspect}
          leagues={leagues}
          leagueViewId={boardLeagueId}
          setLeagueViewId={setBoardLeagueId}
        />
      )}

      {/* ══════════════════════════════════════════════════════
          HISTORY (past drafts, Pick Slot Grades, saved boards and drafts: site revamp R14a)
         ══════════════════════════════════════════════════════ */}
      {draftHubSection === "HISTORY" && (
        <HistoryTab leagues={leagues} user={user} nflState={nflState} />
      )}

      {/* ══════════════════════════════════════════════════════
          LEAGUE FORMATS (the format survey, stage 9 of the 2026-11-26 scouting plan)
         ══════════════════════════════════════════════════════ */}
      {draftHubSection === "FORMATS" && (
        <LeagueFormatsTab leagues={leagues} />
      )}
    </div>
  );
}

export default React.memo(DraftHub);
