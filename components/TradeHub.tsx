"use client";
import React, { useState, useRef, useEffect, useCallback, useMemo } from "react";
import type {
  TradeAttempt, TradeAttemptStatus,
  SleeperLeague, SleeperUser,
  AugmentedPick,
  FcTrendEntry, LeagueOverviewEntry,
  LeagueExpiringBlocks, LeagueMgmtData, CommittedSimsByLeague, CachedSimRow,
} from "../lib/types";
import type { AnnotatedTrade } from "../hooks/useUserTrades";
import type { PlayerStances, Stance } from "../lib/helpers/generator/stances";
import type { OfferFrom } from "../lib/helpers/generator/offerCheck";
import { usePlayers } from "../lib/PlayersContext";
import { useLeague } from "../lib/LeagueContext";
import { useValues } from "../lib/ValuesContext";
import { ACCENT_CLASSES } from "../lib/uiTheme";
import TradeCalculator from "./tradeHub/TradeCalculator";
import TradeFinder from "./tradeHub/TradeFinder";
import TradeLog from "./tradeHub/TradeLog";
import TradeAttempts, { type OpenAttemptAs } from "./tradeHub/TradeAttempts";
import type { AskedTaps } from "./tradeHub/AskedTap";
import { useAuth } from "../lib/AuthContext";
import { useOwnerAsks } from "../hooks/useOwnerBook";
import { OwnersTab } from "./tradeHub/OwnersTab";
import { useAcceptance } from "../hooks/useAcceptance";
import { useAllLeagueBoards, type PlayerSearch } from "../hooks/useAllLeagueBoards";
import { offerAttempt, type AllLeagueOffer } from "../lib/helpers/generator/allLeagues";
import AllLeaguesBoard from "./tradeHub/AllLeaguesBoard";
import FinderReportCardPanel from "./tradeHub/FinderReportCardPanel";
import type { MainTab } from "../lib/hubs";
import { useLeagueDraftNight } from "../lib/DraftNightContext";
import { pickIsUsed } from "../lib/helpers/draftNight/draftNight";

// Stable empty defaults (spy views and tests don't pass the Owners tab's inputs).
const NO_OVERVIEW: Record<string, LeagueOverviewEntry> = {};
const NO_ATTEMPTS: TradeAttempt[] = [];
const NO_SIMS: CommittedSimsByLeague = {};
const NO_SIM_CACHE: Record<string, Record<number, CachedSimRow>> = {};

// ── Props ──────────────────────────────────────────────────────────────────
interface TradeHubProps {
  tradeHubSection: "CALCULATOR" | "FINDER" | "TRADE_LOG" | "ATTEMPTS" | "OWNERS";
  setTradeHubSection: (section: "CALCULATOR" | "FINDER" | "TRADE_LOG" | "ATTEMPTS" | "OWNERS") => void;
  // Cross-link to Data Hub's Value Trends tab, where Market Trends moved (Phase B4/R2)
  setMainTab: (tab: MainTab) => void;
  setDataHubTab: (tab: "RANKINGS" | "VALUE_TRENDS" | "PROJECTIONS" | "STAT_PROJECTIONS" | "LEAGUEMATES" | "DEPTH_CHARTS" | "CONTRACTS" | "MY_SHARES" | "COMPARE") => void;
  leagues: SleeperLeague[];
  user: SleeperUser | null;
  allPicks: AugmentedPick[];
  calcOpponentRosterId: number | null;
  setCalcOpponentRosterId: (id: number | null) => void;
  loadingCalcValues: boolean;
  /** Offers discarded on the Finder's board: leagueId → the offer's key → when it stops applying. */
  discardedTrades: LeagueExpiringBlocks;
  discardFinderTrade: (leagueId: string, fingerprint: string) => void;
  /** The user's stance on players (Want / Avoid / Selling / Keep), every league. */
  playerStances: PlayerStances;
  onSetPlayerStance: (playerId: string, stance: Stance | null) => void;
  setPlayerProfileId: (id: string | null) => void;
  loadUserExposure: (ownerId: string) => void;
  loadUserTrades: (ownerId: string, bypass?: boolean) => void;
  tradeHubData: AnnotatedTrade[] | null;
  loadingTradeHub: boolean;
  tradeHubError: string | null;
  tradeHubUserId: string | null;
  tradeAttempts: TradeAttempt[];
  loadingTradeAttempts: boolean;
  tradeAttemptsError: string | null;
  tradeAttemptsLeagueId: string | null;
  onMarkAttempted: (attempt: Omit<TradeAttempt, "id" | "user_id" | "attempted_at" | "resolved_at">) => Promise<void>;
  onUpdateAttemptStatus: (id: string, status: TradeAttemptStatus, counterDetails?: string) => Promise<void>;
  onDeleteAttempt: (id: string) => Promise<void>;
  onLoadTradeAttempts: (leagueId: string) => Promise<void>;
  onRefreshDirection: () => void;
  leagueUpdating: boolean;
  ignoredOwnerIds: string[];
  toggleIgnoredOwner: (ownerId: string) => void;
  fcTrendData: FcTrendEntry[];
  nflState?: { week: number; season_type: string; season: string; display_week?: number } | null;
  /** Every league's rosters (the Owners tab reads owners across them). */
  leagueOverviewData?: Record<string, LeagueOverviewEntry>;
  /** The user's whole offer log, every league. */
  allTradeAttempts?: TradeAttempt[];
  /** The Management Hub's rows (dues, paid years, the rule on dues for traded picks). Absent: no dues are read. */
  leagueMgmtData?: LeagueMgmtData;
  /** Every league's saved odds (the Finder's All leagues board reads each league's Direction from them). */
  committedSimsByLeague?: CommittedSimsByLeague;
  leagueSimCache?: Record<string, Record<number, CachedSimRow>>;
  /** Make another league the selected one without leaving the Trade Hub. */
  onSwitchLeague?: (leagueId: string) => void;
}

function TradeHub({
  tradeHubSection, setTradeHubSection,
  setMainTab, setDataHubTab,
  user, allPicks: leaguePicks,
  calcOpponentRosterId, setCalcOpponentRosterId,
  loadingCalcValues,
  discardedTrades, discardFinderTrade, playerStances, onSetPlayerStance,
  setPlayerProfileId, loadUserExposure, loadUserTrades,
  tradeHubData, loadingTradeHub, tradeHubError, tradeHubUserId,
  tradeAttempts, loadingTradeAttempts, tradeAttemptsError, tradeAttemptsLeagueId,
  onMarkAttempted, onUpdateAttemptStatus, onDeleteAttempt, onLoadTradeAttempts,
  onRefreshDirection,
  leagueUpdating,
  ignoredOwnerIds, toggleIgnoredOwner,
  nflState,
  fcTrendData,
  leagueOverviewData, allTradeAttempts, leagueMgmtData,
  leagues, committedSimsByLeague, leagueSimCache, onSwitchLeague,
}: TradeHubProps) {
  const players = usePlayers();
  const { selectedLeague, rosters, users } = useLeague();
  const { leagueAdjustedFcValues: calcFcValues } = useValues();
  // Draft night (stage 29): a pick already made in the league's rookie draft can't be traded any more. The app's pick
  // pool keeps it until the draft is done, so the Calculator and the Finder read the pool without it.
  const draftNight = useLeagueDraftNight(selectedLeague?.league_id);
  const allPicks = useMemo(
    () => (draftNight ? leaguePicks.filter((p) => !pickIsUsed(draftNight, { season: Number(p.season), round: Number(p.round), rosterId: Number(p.roster_id) })) : leaguePicks),
    [leaguePicks, draftNight]
  );
  const [calcGive, setCalcGive] = useState<string[]>([]);
  const [calcReceive, setCalcReceive] = useState<string[]>([]);
  const [calcGivePicks, setCalcGivePicks] = useState<string[]>([]);
  const [calcReceivePicks, setCalcReceivePicks] = useState<string[]>([]);
  const [calcSearchA, setCalcSearchA] = useState("");
  const [calcSearchB, setCalcSearchB] = useState("");
  const [calcShowAllPlayers, setCalcShowAllPlayers] = useState(false);
  // Who made the offer in the Calculator: the user, or the other owner (the received-offer checker, stage 26).
  const [calcFrom, setCalcFrom] = useState<OfferFrom>("me");
  // The Finder's three filters live here so they hold while the user looks at another Trade Hub tab.
  const [finderPinnedPlayerId, setFinderPinnedPlayerId] = useState<string | null>(null);
  const [finderTargetOppRosterId, setFinderTargetOppRosterId] = useState<number | null>(null);
  const [finderTargetPlayerId, setFinderTargetPlayerId] = useState<string | null>(null);

  const [sessionMarked, setSessionMarked] = useState<Set<string>>(new Set());
  const autoMarkedRef = useRef<Set<string>>(new Set());
  const [viewRosterRosterId, setViewRosterRosterId] = useState<number | null>(null);

  // Auto-mark stale PENDING attempts (>2 days old, ME-initiated) as NO_RESPONSE
  useEffect(() => {
    const TWO_DAYS = 2 * 24 * 60 * 60 * 1000;
    const stale = tradeAttempts.filter(
      (a) =>
        a.status === "PENDING" &&
        a.initiated_by === "ME" &&
        Date.now() - new Date(a.attempted_at).getTime() > TWO_DAYS &&
        !autoMarkedRef.current.has(a.id)
    );
    if (stale.length === 0) return;
    stale.forEach((a) => {
      autoMarkedRef.current.add(a.id);
      onUpdateAttemptStatus(a.id, "NO_RESPONSE");
    });
  }, [tradeAttempts, onUpdateAttemptStatus]);

  const handleSessionMark = (fp: string) =>
    setSessionMarked((prev) => new Set([...prev, fp]));

  // Every offer marked as sent keeps the acceptance model's chance of a yes (Finder rework stage 23).
  const acceptance = useAcceptance(leagueOverviewData);
  const { withPrediction } = acceptance;
  const markAttempted = useCallback<TradeHubProps["onMarkAttempted"]>(
    (attempt) => onMarkAttempted(withPrediction(attempt)), [onMarkAttempted, withPrediction]);
  // What the Finder's board reads to know what is out and what came back: the whole log when it has loaded (it
  // is kept in step with every mark and answer), else the league's own rows.
  const finderAttempts = allTradeAttempts && allTradeAttempts.length > 0 ? allTradeAttempts : tradeAttempts;

  const leagueId = selectedLeague?.league_id ? String(selectedLeague.league_id) : "";
  // The league's dues as the Management Hub has them (null: no row, the rule is assumed; undefined: not handed in).
  const mgmt = leagueMgmtData && leagueId ? leagueMgmtData[leagueId] ?? null : undefined;

  // "He asked about him": the Owners tab's hand-noted asks, held here so a tap on a Finder card or in the Calculator
  // shows on the Owners tab at once.
  const { supabaseUser } = useAuth();
  const ownerAsks = useOwnerAsks(supabaseUser?.id ?? null);
  const { notes: askNotes, addAsk, removeAsk } = ownerAsks;
  const asks = useMemo<AskedTaps>(() => {
    const has = (rosterId: number, ref: string) =>
      askNotes.some((n) => n.leagueId === leagueId && n.rosterId === rosterId && n.kind === "asked" && n.ref === ref);
    return {
      asked: has,
      toggle: (rosterId, ref) => { if (!leagueId) return; if (has(rosterId, ref)) removeAsk(leagueId, rosterId, "asked", ref); else addAsk(leagueId, rosterId, "asked", ref); },
    };
  }, [askNotes, leagueId, addAsk, removeAsk]);

  // A logged offer into the Calculator (stage 28a). `counter`: his answer to an offer of the user's, entered as an
  // offer the user got, starting from the offer's own pieces. `check`: the offer as it is, read from its maker's side.
  const [calcCounterNote, setCalcCounterNote] = useState<string | null>(null);
  const openAttempt = useCallback((attempt: TradeAttempt, as: OpenAttemptAs) => {
    setCalcOpponentRosterId(Number(attempt.partner_roster_id));
    setCalcGive(attempt.give_players.map((p) => String(p.player_id)));
    setCalcReceive(attempt.receive_players.map((p) => String(p.player_id)));
    setCalcGivePicks(attempt.give_picks.map((p) => String(p.key)));
    setCalcReceivePicks(attempt.receive_picks.map((p) => String(p.key)));
    setCalcSearchA("");
    setCalcSearchB("");
    setCalcFrom(as === "counter" || attempt.initiated_by === "THEM" ? "them" : "me");
    setCalcCounterNote(as === "counter"
      ? `${attempt.partner_name}’s counter to your offer of ${new Date(attempt.attempted_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}. These are that offer’s pieces: change them to what he sent back. The verdict reads it as an offer you got. Then tap They Sent This to log it, or Find a counter to answer it.`
      : null);
    setTradeHubSection("CALCULATOR");
  }, [setCalcOpponentRosterId, setTradeHubSection]);
  const logReceived = useCallback(() => {
    setCalcGive([]); setCalcReceive([]); setCalcGivePicks([]); setCalcReceivePicks([]);
    setCalcFrom("them");
    setCalcCounterNote(null);
    setTradeHubSection("CALCULATOR");
  }, [setTradeHubSection]);
  const clearCounterNote = useCallback(() => setCalcCounterNote(null), []);

  // The Finder in this league, or every league's board in one list (stage 28). The all-leagues run lives here so a
  // build under way carries on while the user looks at another Trade Hub tab; it starts when the view first opens.
  const [finderScope, setFinderScope] = useState<"LEAGUE" | "ALL">("LEAGUE");
  const [allOpened, setAllOpened] = useState(false);
  const [allSearch, setAllSearch] = useState<PlayerSearch | null>(null);
  const allLeagues = useAllLeagueBoards({
    enabled: allOpened,
    leagues,
    leagueOverviewData: leagueOverviewData ?? NO_OVERVIEW,
    userId: user?.user_id ?? null,
    committedSimsByLeague: committedSimsByLeague ?? NO_SIMS,
    leagueSimCache: leagueSimCache ?? NO_SIM_CACHE,
    attempts: finderAttempts,
    discards: discardedTrades,
    stances: playerStances,
    ignoredOwnerIds,
    mgmt: leagueMgmtData,
    nflState,
    fcTrendData,
    deals: acceptance.dealsIn,
    search: allSearch,
  });
  const showScope = (scope: "LEAGUE" | "ALL") => {
    setFinderScope(scope);
    if (scope === "ALL") setAllOpened(true);
  };
  const openLeague = useCallback((id: string, focus?: AllLeagueOffer) => {
    if (id !== leagueId) onSwitchLeague?.(id);
    setFinderPinnedPlayerId(null);
    setFinderTargetOppRosterId(focus ? focus.partnerRosterId : null);
    const firstPlayer = focus?.get.find((p) => p.kind === "player");
    setFinderTargetPlayerId(firstPlayer && firstPlayer.kind === "player" ? firstPlayer.id : null);
    setFinderScope("LEAGUE");
    setTradeHubSection("FINDER");
  }, [leagueId, onSwitchLeague, setTradeHubSection]);
  const sendFromAll = useCallback((o: AllLeagueOffer) => markAttempted(offerAttempt(o)), [markAttempted]);
  const discardFromAll = useCallback((o: AllLeagueOffer) => discardFinderTrade(o.leagueId, o.key), [discardFinderTrade]);

  return (
    <>
      <div className="w-full px-4 py-6 sm:px-6 lg:px-8">

        {/* Sub-tab nav */}
        <nav aria-label="Trade Hub" className="flex justify-center border-b border-slate-700 mb-6 overflow-x-auto">
          <div className="flex justify-center gap-6 text-center">
            <button
              onClick={() => setTradeHubSection("CALCULATOR")}
              className={`pb-2 px-1 text-sm font-semibold transition ${
                tradeHubSection === "CALCULATOR"
                  ? `border-b-2 border-blue-400 ${ACCENT_CLASSES.text}`
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Trade Calculator
            </button>
            <button
              onClick={() => setTradeHubSection("FINDER")}
              className={`pb-2 px-1 text-sm font-semibold transition ${
                tradeHubSection === "FINDER"
                  ? `border-b-2 border-blue-400 ${ACCENT_CLASSES.text}`
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Trade Finder
            </button>
            <button
              onClick={() => {
                if (selectedLeague?.league_id && tradeAttemptsLeagueId !== selectedLeague.league_id) {
                  onLoadTradeAttempts(selectedLeague.league_id);
                }
                setTradeHubSection("ATTEMPTS");
              }}
              className={`pb-2 px-1 text-sm font-semibold transition whitespace-nowrap ${
                tradeHubSection === "ATTEMPTS"
                  ? "border-b-2 border-orange-400 text-orange-400"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Attempted Trades
              {tradeAttempts.filter(a => a.league_id === selectedLeague?.league_id && a.status === "PENDING").length > 0 && (
                <span className="ml-1.5 inline-flex items-center justify-center w-4 h-4 rounded-full bg-orange-500 text-white text-[9px] font-bold">
                  {tradeAttempts.filter(a => a.league_id === selectedLeague?.league_id && a.status === "PENDING").length}
                </span>
              )}
            </button>
            <button
              onClick={() => {
                if (user?.user_id && tradeHubUserId !== user.user_id) {
                  loadUserTrades(user.user_id);
                }
                setTradeHubSection("TRADE_LOG");
              }}
              className={`pb-2 px-1 text-sm font-semibold transition whitespace-nowrap ${
                tradeHubSection === "TRADE_LOG"
                  ? `border-b-2 border-blue-400 ${ACCENT_CLASSES.text}`
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Completed Trades
            </button>
            <button
              onClick={() => setTradeHubSection("OWNERS")}
              className={`pb-2 px-1 text-sm font-semibold transition whitespace-nowrap ${
                tradeHubSection === "OWNERS"
                  ? `border-b-2 border-blue-400 ${ACCENT_CLASSES.text}`
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Owners
            </button>
          </div>
        </nav>

        {/* Market Trends moved into Data Hub's Value Trends tab (Phase B4/R2) */}
        <div className="flex justify-end mb-4">
          <button
            onClick={() => { setMainTab("DATA_HUB"); setDataHubTab("VALUE_TRENDS"); }}
            className="text-[11px] text-slate-500 hover:text-emerald-400 transition"
          >
            Market Trends moved to Data Hub →
          </button>
        </div>

        {/* ── Trade Calculator ── */}
        {tradeHubSection === "CALCULATOR" && (
          <TradeCalculator
            fcTrendData={fcTrendData}
            calcOpponentRosterId={calcOpponentRosterId}
            setCalcOpponentRosterId={setCalcOpponentRosterId}
            calcGive={calcGive}
            setCalcGive={setCalcGive}
            calcReceive={calcReceive}
            setCalcReceive={setCalcReceive}
            calcGivePicks={calcGivePicks}
            setCalcGivePicks={setCalcGivePicks}
            calcReceivePicks={calcReceivePicks}
            setCalcReceivePicks={setCalcReceivePicks}
            calcSearchA={calcSearchA}
            setCalcSearchA={setCalcSearchA}
            calcSearchB={calcSearchB}
            setCalcSearchB={setCalcSearchB}
            calcShowAllPlayers={calcShowAllPlayers}
            setCalcShowAllPlayers={setCalcShowAllPlayers}
            loadingCalcValues={loadingCalcValues}
            allPicks={allPicks}
            user={user}
            onMarkAttempted={markAttempted}
            sessionMarked={sessionMarked}
            onSessionMark={handleSessionMark}
            setPlayerProfileId={setPlayerProfileId}
            loadUserExposure={loadUserExposure}
            loadUserTrades={loadUserTrades}
            ignoredOwnerIds={ignoredOwnerIds}
            toggleIgnoredOwner={toggleIgnoredOwner}
            readAcceptance={acceptance.read}
            attempts={finderAttempts}
            discardedTrades={discardedTrades}
            playerStances={playerStances}
            ownerFacts={acceptance.owner}
            calcFrom={calcFrom}
            setCalcFrom={setCalcFrom}
            mgmt={mgmt}
            counterNote={calcCounterNote}
            onClearCounterNote={clearCounterNote}
            asks={asks}
          />
        )}

        {/* ── Trade Finder: this league, or every league ── */}
        {tradeHubSection === "FINDER" && (
          <div role="group" aria-label="Which leagues" className="mb-3 flex justify-center">
            <div className="inline-flex rounded-full border border-slate-700 bg-slate-900/60 p-0.5 text-[11px] font-semibold">
              {(["LEAGUE", "ALL"] as const).map((scope) => (
                <button
                  key={scope}
                  onClick={() => showScope(scope)}
                  aria-pressed={finderScope === scope}
                  className={`rounded-full px-3 py-1 transition ${finderScope === scope ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"}`}
                >
                  {scope === "LEAGUE" ? (selectedLeague?.name ?? "This league") : "All leagues"}
                </button>
              ))}
            </div>
          </div>
        )}
        {tradeHubSection === "FINDER" && finderScope === "ALL" && (
          <AllLeaguesBoard
            state={allLeagues}
            search={allSearch}
            setSearch={setAllSearch}
            leagueOverviewData={leagueOverviewData ?? NO_OVERVIEW}
            userId={user?.user_id ?? null}
            onSent={sendFromAll}
            onDiscard={discardFromAll}
            onOpen={(o) => openLeague(o.leagueId, o)}
            onOpenLeague={(id) => openLeague(id)}
          />
        )}
        {tradeHubSection === "FINDER" && finderScope === "LEAGUE" && (
          <TradeFinder
            finderPinnedPlayerId={finderPinnedPlayerId}
            setFinderPinnedPlayerId={setFinderPinnedPlayerId}
            finderTargetOppRosterId={finderTargetOppRosterId}
            setFinderTargetOppRosterId={setFinderTargetOppRosterId}
            finderTargetPlayerId={finderTargetPlayerId}
            setFinderTargetPlayerId={setFinderTargetPlayerId}
            allPicks={allPicks}
            user={user}
            loadingCalcValues={loadingCalcValues}
            attempts={finderAttempts}
            discardedTrades={discardedTrades}
            discardFinderTrade={discardFinderTrade}
            playerStances={playerStances}
            onSetPlayerStance={onSetPlayerStance}
            ownerFacts={acceptance.owner}
            onRefreshDirection={onRefreshDirection}
            leagueUpdating={leagueUpdating}
            ignoredOwnerIds={ignoredOwnerIds}
            nflState={nflState}
            setPlayerProfileId={setPlayerProfileId}
            onMarkAttempted={markAttempted}
            setViewRosterRosterId={setViewRosterRosterId}
            fcTrendData={fcTrendData}
            setTradeHubSection={setTradeHubSection}
            setCalcOpponentRosterId={setCalcOpponentRosterId}
            setCalcGive={setCalcGive}
            setCalcReceive={setCalcReceive}
            setCalcGivePicks={setCalcGivePicks}
            setCalcReceivePicks={setCalcReceivePicks}
            setCalcSearchA={setCalcSearchA}
            setCalcSearchB={setCalcSearchB}
            mgmt={mgmt}
            asks={asks}
            onUpdateAttemptStatus={onUpdateAttemptStatus}
            onOpenAttempt={(attempt) => openAttempt(attempt, "check")}
            onLogReceived={logReceived}
          />
        )}

        {/* ── Owners (Finder rework stage 22) ── */}
        {tradeHubSection === "OWNERS" && (
          <OwnersTab leagueOverviewData={leagueOverviewData ?? NO_OVERVIEW} allTradeAttempts={allTradeAttempts ?? NO_ATTEMPTS} asks={ownerAsks} />
        )}

        {/* ── Attempted Trades ── */}
        {tradeHubSection === "ATTEMPTS" && <FinderReportCardPanel attempts={allTradeAttempts && allTradeAttempts.length > 0 ? allTradeAttempts : tradeAttempts} />}
        {tradeHubSection === "ATTEMPTS" && (
          <TradeAttempts
            tradeAttempts={tradeAttempts}
            loadingTradeAttempts={loadingTradeAttempts}
            tradeAttemptsError={tradeAttemptsError}
            tradeAttemptsLeagueId={tradeAttemptsLeagueId}
            onUpdateAttemptStatus={onUpdateAttemptStatus}
            onDeleteAttempt={onDeleteAttempt}
            onLoadTradeAttempts={onLoadTradeAttempts}
            onOpenInCalculator={openAttempt}
          />
        )}

        {/* ── Trade Log ── */}
        {tradeHubSection === "TRADE_LOG" && (
          <TradeLog
            tradeHubData={tradeHubData}
            loadingTradeHub={loadingTradeHub}
            tradeHubError={tradeHubError}
            tradeHubUserId={tradeHubUserId}
            user={user}
            loadUserTrades={loadUserTrades}
            onMarkAttempted={markAttempted}
          />
        )}

      </div>

      {/* Roster Preview Modal */}
      {viewRosterRosterId !== null && (() => {
        const roster = rosters.find((r) => r.roster_id === viewRosterRosterId);
        const ownerName = roster ? (users[roster.owner_id] || `Team ${roster.roster_id}`) : `Team ${viewRosterRosterId}`;
        const posOrder: Record<string, number> = { QB: 0, RB: 1, WR: 2, TE: 3 };
        const rosterPlayers = (roster?.players ?? [])
          .map((pid) => ({ pid, p: players[pid], val: (calcFcValues as Record<string, number>)[pid] ?? 0 }))
          .sort((a, b) => {
            const pa = posOrder[a.p?.position ?? ""] ?? 4;
            const pb = posOrder[b.p?.position ?? ""] ?? 4;
            return pa !== pb ? pa - pb : b.val - a.val;
          });
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${ownerName}'s roster`}
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
            onClick={() => setViewRosterRosterId(null)}
          >
            <div className="absolute inset-0 bg-black/70" aria-hidden="true" />
            <div
              className="relative bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-md max-h-[80vh] flex flex-col shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
                <div>
                  <div className="text-base font-bold text-white">{ownerName}</div>
                  <div className="text-xs text-slate-500 mt-0.5">{rosterPlayers.length} players</div>
                </div>
                <button
                  onClick={() => setViewRosterRosterId(null)}
                  className="text-slate-500 hover:text-white transition text-lg leading-none"
                  aria-label="Close roster"
                >
                  ✕
                </button>
              </div>
              <div className="overflow-y-auto flex-1 px-4 py-3 space-y-1">
                {rosterPlayers.length === 0 && (
                  <p className="text-xs text-slate-500 text-center py-4">No players found</p>
                )}
                {rosterPlayers.map(({ pid, p, val }) => (
                  <div key={pid} className="flex items-center justify-between rounded-lg bg-slate-800 px-3 py-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <button
                        onClick={() => setPlayerProfileId(pid)}
                        className="text-sm text-white hover:text-blue-400 transition truncate text-left"
                      >
                        {p?.full_name ?? pid}
                      </button>
                      {p && (
                        <span className="text-[11px] text-slate-500 shrink-0">
                          {p.position}{p.team ? ` · ${p.team}` : ""}
                        </span>
                      )}
                      {p?.age && <span className="text-[11px] text-slate-600 shrink-0">Age {p.age}</span>}
                    </div>
                    <span className="text-xs text-slate-400 font-mono shrink-0 ml-2">
                      {val > 0 ? val.toLocaleString() : "—"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        );
      })()}
    </>
  );
}

export default React.memo(TradeHub);
