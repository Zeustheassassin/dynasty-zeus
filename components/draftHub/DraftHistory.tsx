"use client";
import type { SleeperLeague, SleeperUser } from "../../lib/types";
import { useDraftHistory, type DraftHistoryView } from "./DraftHistory/hooks/useDraftHistory";
import LeagueTab from "./DraftHistory/LeagueTab";
import ConsensusTab from "./DraftHistory/ConsensusTab";
import MyPicksTab from "./DraftHistory/MyPicksTab";
import GradesTab from "./DraftHistory/GradesTab";
import EmptyState from "../ui/EmptyState";

interface DraftHistoryProps {
  leagues: SleeperLeague[];
  user: SleeperUser | null;
  /** Which past-drafts view the History tab's row has open (site revamp R14a). */
  view: DraftHistoryView;
}

/** The past-drafts views of the Draft screen's History tab. The tab's own row (components/draftHub/HistoryTab.tsx)
 *  picks the view; until R14a this had its own row of four. */
export default function DraftHistory({ leagues, user, view: historyTab }: DraftHistoryProps) {
  const {
    historyLoading,
    historyProgress,
    historyLoaded,
    historyData,
    selectedHistoryYear,
    setSelectedHistoryYear,
    myPicksSort,
    setMyPicksSort,
    consensusMeta,
    consensusCache,
    consensusHistory,
    loadingCacheYear,
    compiling,
    compileLog,
    compileProgress,
    showCompilePanel,
    setShowCompilePanel,
    compileSelectedYears,
    setCompileSelectedYears,
    playerTiers,
    supabaseUser,
    players,
    pickFcValues,
    calcFcValues,
    rawFcValues,
    selectedLeagueName,
    availableYears,
    filteredDrafts,
    currentLeagueDraft,
    consensusList,
    riserFallerList,
    myPicksList,
    tierReport,
    runCompile,
    removeCompiledPlayer,
    clearYear,
    setYearLocked,
    setTier,
  } = useDraftHistory(leagues, user, historyTab);

  return (
    <div className="max-w-3xl lg:max-w-5xl mx-auto">
      {/* Header + year filter (Pick Slot Grades reads every year at once) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
        <p className="text-sm text-ink-2">Past rookie draft classes by year.</p>
        {availableYears.length > 0 && historyTab !== "GRADES" && (
          <select
            aria-label="Draft class"
            value={selectedHistoryYear}
            onChange={(e) => setSelectedHistoryYear(e.target.value)}
            className="bg-card border border-line text-sm text-white rounded-lg px-3 py-1.5 focus:outline-none focus:border-gold"
          >
            {availableYears.map((yr) => <option key={yr} value={yr}>{yr}</option>)}
          </select>
        )}
      </div>

      {/* Loading */}
      {historyLoading && (
        <div className="flex items-center gap-3 text-sm text-blue-400 py-8" aria-live="polite">
          <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
          </svg>
          Loading past draft data…
          {historyProgress && ` ${historyProgress.done} / ${historyProgress.total} leagues`}
        </div>
      )}

      {/* Empty */}
      {!historyLoading && historyLoaded && historyData.length === 0 && (
        <EmptyState>
          No completed rookie drafts found in your leagues&apos; history. This may be your leagues&apos; first season.
        </EmptyState>
      )}

      {/* Content */}
      {!historyLoading && (filteredDrafts.length > 0 || !!consensusMeta[selectedHistoryYear]) && (
        <>
          {/* ── League Board ── */}
          {historyTab === "LEAGUE" && (
            <LeagueTab
              currentLeagueDraft={currentLeagueDraft}
              user={user}
              selectedHistoryYear={selectedHistoryYear}
              selectedLeagueName={selectedLeagueName}
              pickFcValues={pickFcValues}
            />
          )}

          {/* ── Consensus Board ── */}
          {historyTab === "CONSENSUS" && (
            <ConsensusTab
              selectedHistoryYear={selectedHistoryYear}
              supabaseUser={supabaseUser}
              consensusMeta={consensusMeta}
              consensusCache={consensusCache}
              consensusHistory={consensusHistory}
              loadingCacheYear={loadingCacheYear}
              compiling={compiling}
              compileLog={compileLog}
              compileProgress={compileProgress}
              showCompilePanel={showCompilePanel}
              setShowCompilePanel={setShowCompilePanel}
              compileSelectedYears={compileSelectedYears}
              setCompileSelectedYears={setCompileSelectedYears}
              playerTiers={playerTiers}
              filteredDrafts={filteredDrafts}
              consensusList={consensusList}
              riserFallerList={riserFallerList}
              players={players}
              calcFcValues={calcFcValues}
              rawFcValues={rawFcValues}
              runCompile={runCompile}
              removeCompiledPlayer={removeCompiledPlayer}
              clearYear={clearYear}
              setYearLocked={setYearLocked}
              setTier={setTier}
            />
          )}

          {/* ── My Draft Picks ── */}
          {historyTab === "MY_PICKS" && (
            <MyPicksTab
              myPicksList={myPicksList}
              filteredDrafts={filteredDrafts}
              selectedHistoryYear={selectedHistoryYear}
              myPicksSort={myPicksSort}
              setMyPicksSort={setMyPicksSort}
              rawFcValues={rawFcValues}
            />
          )}

          {/* ── Pick Slot Grades ── */}
          {historyTab === "GRADES" && (
            <GradesTab tierReport={tierReport} />
          )}
        </>
      )}
    </div>
  );
}
