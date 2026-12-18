"use client";
import { useState, useCallback } from "react";
import { logger } from "../../lib/logger";
import { sleeperApi } from "../../lib/sleeperApi";
import type {
  SleeperMatchup,
  AnnotatedTransaction,
} from "../../lib/types";
import type { BracketMatch } from "../../lib/helpers/money/payouts";

const log = logger("app/hooks/useActivityState");

export function useActivityState() {
  const [activityTransactions, setActivityTransactions] = useState<AnnotatedTransaction[]>([]);
  const [loadingActivity, setLoadingActivity] = useState(false);
  const [leagueWeeklyMatchups, setLeagueWeeklyMatchups] = useState<Record<string, { week: number; matchups: SleeperMatchup[] }[]>>({});
  const [loadingLeagueWeeklyMatchups, setLoadingLeagueWeeklyMatchups] = useState(false);
  // Sleeper's winners bracket per league, loaded once a league is in its playoffs (useSimDataLoads): the Season
  // Simulator plays the bracket from where it really stands.
  const [leagueWinnersBrackets, setLeagueWinnersBrackets] = useState<Record<string, BracketMatch[]>>({});
  // The losers bracket of the leagues where it counts (AppSettings.losersBracketLeagues), loaded with the winners'.
  const [leagueLosersBrackets, setLeagueLosersBrackets] = useState<Record<string, BracketMatch[]>>({});

  const loadActivity = useCallback(async (leagueId: string) => {
    if (!leagueId) return;
    setLoadingActivity(true);
    try {
      const weeks = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
      const all = (await sleeperApi.getLeagueTransactionsMultiWeek(leagueId, weeks))
        .filter((t) => t && t.status === "complete");
      all.sort((a, b) => (b.updated || b.created || 0) - (a.updated || a.created || 0));
      setActivityTransactions(all.slice(0, 150) as AnnotatedTransaction[]);
    } catch (err) {
      log.error('loadActivity failed', { err: String(err) });
    } finally { setLoadingActivity(false); }
  }, []);

  return {
    activityTransactions,
    setActivityTransactions,
    loadingActivity,
    leagueWeeklyMatchups,
    setLeagueWeeklyMatchups,
    loadingLeagueWeeklyMatchups,
    setLoadingLeagueWeeklyMatchups,
    leagueWinnersBrackets,
    setLeagueWinnersBrackets,
    leagueLosersBrackets,
    setLeagueLosersBrackets,
    loadActivity,
  };
}
