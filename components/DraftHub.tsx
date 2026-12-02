"use client";
import React, { useState } from "react";
import { useLeague } from "../lib/LeagueContext";
import { useValues } from "../lib/ValuesContext";
import { isDraftBoardDormant } from "../lib/helpers";
import PickValuesTab from "./draft/PickValuesTab";
import type {
  SleeperLeague, SleeperUser, SleeperDraft, SleeperDraftPick, SleeperNFLState,
  AugmentedPick, RookieBoardPlayer, PredictedPick, DraftPoolRanks, LeagueOverviewEntry,
} from "../lib/types";
import DraftHistory from "./draftHub/DraftHistory";
import LiveDraftBoard from "./draftHub/LiveDraftBoard";
import RookieBigBoard from "./draftHub/RookieBigBoard";
import HistoricalBigBoards from "./draftHub/HistoricalBigBoards";
import HistoricalLeagueDrafts from "./draftHub/HistoricalLeagueDrafts";
import LeagueFormatsTab from "./draftHub/LeagueFormatsTab";
import AllDraftsTab from "./draftHub/AllDraftsTab";
import type { LiveDraftOrderView } from "../hooks/useLiveDraftLeagueOrder";
import type { DraftPredictionView } from "../lib/helpers/draftPrediction";
import type { DraftBoardProspect } from "../lib/helpers/draftBoard";

type HistoricalView = "BIG_BOARDS" | "LEAGUE_DRAFTS";

function HistoricalSection() {
  const [view, setView] = useState<HistoricalView>("BIG_BOARDS");
  return (
    <div>
      <div className="flex justify-center gap-2 mb-6">
        {(["BIG_BOARDS", "LEAGUE_DRAFTS"] as const).map((v) => (
          <button
            key={v}
            onClick={() => setView(v)}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold transition ${
              view === v ? "bg-blue-600 text-white" : "bg-slate-800 text-slate-400 hover:text-white"
            }`}
          >
            {v === "BIG_BOARDS" ? "Big Boards" : "League Drafts"}
          </button>
        ))}
      </div>
      {view === "BIG_BOARDS" ? <HistoricalBigBoards /> : <HistoricalLeagueDrafts />}
    </div>
  );
}


// ── Props ──────────────────────────────────────────────────────────────────
// HISTORICAL_BOARDS + HISTORICAL_LEAGUE_DRAFTS were merged into one "HISTORICAL"
// section with an in-page type toggle (Phase B4/R4) — HISTORY (this league's own
// past drafts, DraftHistory.tsx) is a separate, unrelated tab and is untouched.
type DraftSection = "BOARD" | "ALL_DRAFTS" | "BIG_BOARD" | "HISTORY" | "PICK_VALUES" | "HISTORICAL" | "FORMATS";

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
  loadDraftScout: (userId: string) => void;
  loadingDraftRefresh: boolean;

  leagues: SleeperLeague[];
  /** Sleeper's /state/nfl: the Rookie Big Board's class falls back to it (useDraftBoardClass). */
  nflState: SleeperNFLState | null;
  /** Opens Scouting, where the Rookie Big Board's prospects and order come from. */
  onOpenScouting: () => void;
  /** All My Drafts: every league's rosters and team names (the League Overview). */
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  /** All My Drafts: the user's draft board (Scouting prospects in OVR order). */
  draftBoardProspects: DraftBoardProspect[];
  /** All My Drafts: open one league's draft on the Live Draft Board. */
  onOpenLiveDraft: (leagueId: string) => void;
}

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
  refreshDraftBoard, loadDraftScout,
  loadingDraftRefresh,
  leagues,
  nflState, onOpenScouting,
  leagueOverviewData, draftBoardProspects, onOpenLiveDraft,
}: DraftHubProps) {
  const { rosters } = useLeague();
  const { pickFcValues, marketPickFcValues, pickValueOverrides, savePickValueOverrides } = useValues();
  const [rookieSearch, setRookieSearch] = useState("");
  // The Rookie Big Board's league picker (null = OVR), kept while the Draft Hub is open.
  const [boardLeagueId, setBoardLeagueId] = useState<string | null>(null);

  const myRosterId = rosters.find((r) => r.owner_id === user?.user_id)?.roster_id;

  const TABS: { key: DraftSection; label: string }[] = [
    { key: "BOARD",       label: "Live Draft Board" },
    { key: "ALL_DRAFTS",  label: "All My Drafts" },
    { key: "BIG_BOARD",   label: "Rookie Big Board" },
    { key: "PICK_VALUES", label: "Pick Values" },
    { key: "HISTORY",     label: "Draft History" },
    { key: "HISTORICAL",  label: "Historical Boards & Drafts" },
    { key: "FORMATS",     label: "League Formats" },
  ];

  return (
    <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
      {/* ── Tab nav ── */}
      <div className="flex justify-center border-b border-slate-700 mb-6 overflow-x-auto">
        <div className="flex gap-6 text-center">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setDraftHubSection(tab.key)}
              className={`pb-2 px-1 text-sm font-semibold whitespace-nowrap transition ${
                draftHubSection === tab.key
                  ? "border-b-2 border-blue-400 text-blue-400"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* ══════════════════════════════════════════════════════
          LIVE DRAFT BOARD
         ══════════════════════════════════════════════════════ */}
      {draftHubSection === "BOARD" && (
        <LiveDraftBoard
          myDraftSlotPicks={myDraftSlotPicks}
          setMyDraftSlotPicks={setMyDraftSlotPicks}
          draftSlotEditing={draftSlotEditing}
          setDraftSlotEditing={setDraftSlotEditing}
          draftSlotSearchQuery={draftSlotSearchQuery}
          setDraftSlotSearchQuery={setDraftSlotSearchQuery}
          user={user}
          draftSettings={draftSettings}
          draftPicks={draftPicks}
          draftOrder={draftOrder}
          allPicks={allPicks}
          boardRookies={boardRookies}
          myPickList={myPickList}
          draftedPlayerIds={draftedPlayerIds}
          predictedDraftPicks={predictedDraftPicks}
          draftPoolRanks={draftPoolRanks}
          topAvailableRookies={topAvailableRookies}
          orderView={liveDraftOrderView}
          predictionView={draftPredictionView}
          refreshDraftBoard={refreshDraftBoard}
          loadDraftScout={loadDraftScout}
          loadingDraftRefresh={loadingDraftRefresh}
          dormant={isDraftBoardDormant(nflState)}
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
          leagues={leagues}
          leagueViewId={boardLeagueId}
          setLeagueViewId={setBoardLeagueId}
        />
      )}

      {/* ══════════════════════════════════════════════════════
          PICK VALUES
         ══════════════════════════════════════════════════════ */}
      {draftHubSection === "PICK_VALUES" && (
        <PickValuesTab
          marketPickFcValues={marketPickFcValues}
          pickFcValues={pickFcValues}
          pickValueOverrides={pickValueOverrides}
          savePickValueOverrides={savePickValueOverrides}
          allPicks={allPicks}
          myRosterId={myRosterId}
        />
      )}

      {/* ══════════════════════════════════════════════════════
          DRAFT HISTORY
         ══════════════════════════════════════════════════════ */}
      {draftHubSection === "HISTORY" && (
        <DraftHistory leagues={leagues} user={user} />
      )}

      {/* ══════════════════════════════════════════════════════
          HISTORICAL BOARDS & DRAFTS (merged, Phase B4/R4)
         ══════════════════════════════════════════════════════ */}
      {draftHubSection === "HISTORICAL" && (
        <HistoricalSection />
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
