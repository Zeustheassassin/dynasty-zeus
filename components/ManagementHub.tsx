"use client";
// ============================================================
// Management (site revamp R11, 2026-12-03): the money side of every league.
// ============================================================
// Three tabs:
//
//   My money       every league: the user's dues by season (tap a season paid), what is owed and why, winnings
//                  typed by season and the net; a league opens downward to its rules, payout rules, LeagueSafe
//                  links and bylaws (components/ManagementHub/MyMoney.tsx)
//   Commissioner   the leagues the user runs: who owes (with the traded pick behind a far season), every
//                  owner's payments, the season's payouts (components/ManagementHub/CommissionerTab.tsx)
//   League check   (R12) grade any Sleeper league before joining it, and the same read on the user's own leagues
//                  when it is time to stay or leave (components/ManagementHub/LeagueCheck.tsx)
//
// Payments are rows of league_payments (migration 128) in place of the paid_<year> columns; payout rules and
// winnings sit beside them (hooks/useManagementState.ts). Until that migration is applied the paid years are
// read from the old columns and can't be changed here (the line at the top says so).
//
// What is owed is worked out, not typed: lib/helpers/money/dues.ts, from the league's switches, Sleeper's
// traded picks (every league's overview rosters) and the payments.
//
// The tab and the league opened on it ride in the address (`?page=management&tab=commissioner&open=<league>`);
// on League check the league may be one the user isn't in (the league being checked).
// ============================================================
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Tabs from "./ui/Tabs";
import ErrorBanner from "./ErrorBanner";
import RenewalStatus from "./ManagementHub/RenewalStatus";
import MyMoney from "./ManagementHub/MyMoney";
import CommissionerTab from "./ManagementHub/CommissionerTab";
import LeagueCheck from "./ManagementHub/LeagueCheck";
import type { MoneyApi } from "./ManagementHub/parts";
import { getPaymentYears } from "../lib/constants";
import { useLeagueChainIndex } from "../hooks/useLeagueChain";
import { chainLeagueIds, isAwaitingRenewal, leavesListWhenLeaving } from "../lib/leagueChain";
import { useConfirm } from "../lib/ConfirmContext";
import { leagueMoneyViews } from "../lib/helpers/money/view";
import { DEFAULT_LEAGUE_SETTINGS, type MgmtHubTab, type PaymentsStatus, type UseManagementStateReturn } from "../hooks/useManagementState";
import type { LeagueCommitmentStatus, LeagueMgmtData, LeagueOverviewEntry, SleeperLeague, SleeperUser, TradeAttempt } from "../lib/types";

interface ManagementHubProps extends Pick<UseManagementStateReturn,
  "paidBook" | "payoutRules" | "seasonMoney" | "leagueBylaws" | "leagueSafeLinks"
  | "saveLeagueSettings" | "setPaid" | "savePayoutRules" | "saveWinnings" | "savePayoutMark" | "saveLeagueBylaws" | "saveLeagueSafeLink"> {
  mgmtHubTab: MgmtHubTab;
  setMgmtHubTab: (tab: MgmtHubTab) => void;
  /** The league opened on the screen (its row on My money, its card on Commissioner). */
  openLeagueId: string | null;
  setOpenLeagueId: (leagueId: string | null) => void;
  user: SleeperUser | null;
  leagues: SleeperLeague[];
  /** The leagues archived in Sleeper (left, out of `leagues`): My money still counts what is on record for them. */
  archivedLeagues?: readonly SleeperLeague[];
  /** Every league's rosters and traded picks: who owes is read from them. */
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  leagueOverviewLoaded: boolean;
  leagueMgmtData: LeagueMgmtData;
  paymentsStatus: PaymentsStatus;
  /** Every offer the user has logged: League check reads how many each league answered. */
  tradeAttempts?: readonly TradeAttempt[];
}

const NO_ATTEMPTS: readonly TradeAttempt[] = [];
const NO_LEAGUES: readonly SleeperLeague[] = [];

const LOCKED_NOTE: Record<PaymentsStatus, string> = {
  loading: "Loading your payments…",
  ready: "",
  failed: "Your payments couldn't be loaded: reload the page to try again",
};

function ManagementHub(props: ManagementHubProps) {
  const {
    mgmtHubTab, setMgmtHubTab, openLeagueId, setOpenLeagueId, user, leagues, leagueOverviewData, leagueOverviewLoaded,
    leagueMgmtData, paidBook, paymentsStatus, payoutRules, seasonMoney, leagueBylaws, leagueSafeLinks,
    saveLeagueSettings, setPaid, savePayoutRules, saveWinnings, savePayoutMark, saveLeagueBylaws, saveLeagueSafeLink,
    tradeAttempts = NO_ATTEMPTS, archivedLeagues = NO_LEAGUES,
  } = props;
  const leagueChain = useLeagueChainIndex();
  const confirm = useConfirm();
  const trackedYears = useMemo(() => getPaymentYears(), []);
  const myUserId = user?.user_id ?? null;

  // A save that failed: shown for a few seconds.
  const [saveError, setSaveError] = useState<string | null>(null);
  const errorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (errorTimer.current !== null) clearTimeout(errorTimer.current); }, []);
  const onError = useCallback((message: string) => {
    setSaveError(message);
    if (errorTimer.current !== null) clearTimeout(errorTimer.current);
    errorTimer.current = setTimeout(() => setSaveError(null), 5000);
  }, []);

  const views = useMemo(() => leagueMoneyViews({
    leagues, settings: leagueMgmtData, defaults: DEFAULT_LEAGUE_SETTINGS, paid: paidBook, winnings: seasonMoney,
    leagueOverviewData, window: trackedYears, myUserId,
  }), [leagues, leagueMgmtData, paidBook, seasonMoney, leagueOverviewData, trackedYears, myUserId]);
  // A league archived in Sleeper is one he has left: nothing is owed there, and what was paid or won still counts.
  const archivedViews = useMemo(() => leagueMoneyViews({
    leagues: archivedLeagues, settings: leagueMgmtData, defaults: DEFAULT_LEAGUE_SETTINGS, paid: paidBook, winnings: seasonMoney,
    leagueOverviewData, window: trackedYears, myUserId, archived: true,
  }), [archivedLeagues, leagueMgmtData, paidBook, seasonMoney, leagueOverviewData, trackedYears, myUserId]);
  const runViews = useMemo(() => views.filter((v) => v.runs), [views]);
  const owingInRun = runViews.filter((v) => (v.owners ?? []).some((o) => o.owed.length > 0)).length;

  const api = useMemo<MoneyApi>(() => ({
    paidBook, payoutRules, seasonMoney, leagueBylaws, leagueSafeLinks,
    saveLeagueSettings, setPaid, savePayoutRules, saveWinnings, savePayoutMark, saveLeagueBylaws, saveLeagueSafeLink,
    canEdit: paymentsStatus === "ready",
    lockedNote: LOCKED_NOTE[paymentsStatus],
    window: trackedYears,
    onError,
  }), [paidBook, payoutRules, seasonMoney, leagueBylaws, leagueSafeLinks, saveLeagueSettings, setPaid, savePayoutRules, saveWinnings, savePayoutMark, saveLeagueBylaws, saveLeagueSafeLink, paymentsStatus, trackedYears, onError]);

  const membersOf = useCallback((leagueId: string) => chainLeagueIds(leagueChain, leagueId), [leagueChain]);

  const setCommitment = useCallback(async (leagueId: string, value: LeagueCommitmentStatus) => {
    // A league that hasn't renewed and is set to Leaving drops out of the app (from March): say so first.
    const league = leagues.find((l) => l.league_id === leagueId);
    if (value === "leaving" && league && isAwaitingRenewal(league) && leavesListWhenLeaving()) {
      const ok = await confirm({
        title: `Take ${league.name} out of the app?`,
        body: "It hasn't renewed for the new season. Set to Leaving, it leaves your league list now. If it renews with you still in it, it comes back on its own with everything saved for it.",
        confirmLabel: "Set to Leaving",
      });
      if (!ok) return;
    }
    const ok = await saveLeagueSettings(leagueId, { commitment_status: value });
    if (!ok) onError("That didn't save. Check your connection and try again.");
  }, [leagues, confirm, saveLeagueSettings, onError]);

  const tabs = useMemo(() => [
    { id: "MY_MONEY" as const, label: "My money" },
    {
      id: "COMMISSIONER" as const, label: "Commissioner",
      ...(owingInRun > 0 ? { count: owingInRun, countNote: `${owingInRun} league${owingInRun === 1 ? "" : "s"} you run with dues owed` } : {}),
    },
    { id: "LEAGUE_CHECK" as const, label: "League check" },
  ], [owingInRun]);

  return (
    <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
      <h1 className="font-display text-[36px] font-bold uppercase leading-none tracking-[0.02em] text-ink">Management</h1>
      <Tabs
        label="Management"
        className="mb-5 mt-3.5"
        active={mgmtHubTab}
        // A league stays open across tabs only where the tab has it: Commissioner lists the leagues the user runs,
        // My money the user's own, League check any league (one being checked isn't the user's).
        onSelect={(tab) => {
          setMgmtHubTab(tab);
          if (!openLeagueId) return;
          const onTab = tab === "COMMISSIONER" ? runViews.some((v) => v.leagueId === openLeagueId)
            : tab === "MY_MONEY" ? views.some((v) => v.leagueId === openLeagueId) : true;
          if (!onTab) setOpenLeagueId(null);
        }}
        tabs={tabs}
      />

      <div className="space-y-4">
        <ErrorBanner message={saveError} className="text-xs" />

        {paymentsStatus === "failed" && (
          <p role="status" className="rounded-[14px] border border-gold/50 bg-card px-4 py-3 text-[13px] text-ink-2">
            <span className="font-semibold text-gold">Your payments couldn&apos;t be loaded.</span> No paid years are shown below, and nothing here can be
            saved until they load. Reload the page to try again.
          </p>
        )}

        {/* How the season's renewals stand, and what followed each league (site revamp R4) */}
        <RenewalStatus
          leagues={leagues}
          chain={leagueChain}
          leagueMgmtData={leagueMgmtData}
          paidBook={paidBook}
          leagueBylaws={leagueBylaws}
          leagueSafeLinks={leagueSafeLinks}
          payoutRules={payoutRules}
          seasonMoney={seasonMoney}
        />

        {mgmtHubTab === "MY_MONEY" && (
          <MyMoney
            views={views}
            archivedViews={archivedViews}
            api={api}
            openLeagueId={openLeagueId}
            setOpenLeagueId={setOpenLeagueId}
            membersOf={membersOf}
            myUserId={myUserId}
            rostersLoaded={leagueOverviewLoaded}
            setCommitment={setCommitment}
            onOpenCommissioner={(leagueId) => { setOpenLeagueId(leagueId); setMgmtHubTab("COMMISSIONER"); }}
          />
        )}

        {mgmtHubTab === "COMMISSIONER" && (
          <CommissionerTab
            views={runViews}
            api={api}
            openLeagueId={openLeagueId}
            setOpenLeagueId={setOpenLeagueId}
            membersOf={membersOf}
            rostersLoaded={leagueOverviewLoaded}
            onOpenMyMoney={() => setMgmtHubTab("MY_MONEY")}
          />
        )}

        {mgmtHubTab === "LEAGUE_CHECK" && (
          <LeagueCheck
            leagues={leagues}
            leagueOverviewData={leagueOverviewData}
            leagueOverviewLoaded={leagueOverviewLoaded}
            leagueMgmtData={leagueMgmtData}
            paidBook={paidBook}
            myUserId={myUserId}
            tradeAttempts={tradeAttempts}
            openLeagueId={openLeagueId}
            setOpenLeagueId={setOpenLeagueId}
            setCommitment={setCommitment}
          />
        )}
      </div>
    </div>
  );
}

export default React.memo(ManagementHub);
