"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { supabase } from "../../lib/supabaseclient";
import { logger } from "../../lib/logger";
import { nextManUp } from "../../lib/helpers/depthChart";
import { chartRulesNow, nextManUpOnChart } from "../../lib/depthChartPlaces";
import { teamAbbr } from "../../lib/depthChartBuilder";
import { useChartRead } from "../../hooks/useChartRead";
import { isStaleStandingAlert, standingChange, worthKnowing } from "../../lib/helpers/home/worthKnowing";
import type { OwnedPlayerEntry } from "../../lib/helpers/ownedPlayers";
import { priceWindowAlerts } from "../../lib/helpers/priceTiming/windowNotices";
import { baseWeeksLabel } from "../../lib/projections/modelJumps";
import { keepableAlerts } from "../../lib/helpers/practiceWatch";
import { getLocalStorageItem, setLocalStorageItem } from "@/lib/hooks/useLocalStorage";
import { fetchCachedLeagueTransactions } from "../../hooks/leagueTransactionsFetch";
import type { useAlerts } from "../../hooks/useAlerts";
import { useLatestRequest } from "../../hooks/useLatestRequest";
import type { useLeagueOverview } from "../../hooks/useLeagueOverview";
import type { useModelJumps } from "../../hooks/useModelJumps";
import { useNow } from "../../hooks/useNow";
import type { AlertsCenterItem, AnnotatedTransaction, HistoricalSnapshot, LeagueMateView, SleeperLeague, SleeperPlayer } from "../../lib/types";
import type { useAuthState } from "./useAuthState";
import type { useNflState } from "./useNflState";

// The log tag useAppState has always used, kept so the log lines read the same after the split (follow-up F8).
const log = logger("app/page");

/** `position`, `depth` and `injury` (site revamp R13) tell a depth-chart move; absent in snapshots saved before. */
interface PlayerSnapshot { full_name: string; status: string; team: string; value: number; active: boolean; shareCount: number; position?: string; depth?: number | null; injury?: string | null; }
/** A day's value move on one of the user's players that makes a climbing / falling alert. */
const VALUE_MOVE_ALERT = 250;

type Alerts = ReturnType<typeof useAlerts>;

/**
 * The league transactions feed, the alerts the app raises itself (a value move, a status, team or depth-chart
 * change, a bye coming, the model's jumps, a price window, a top-250 player dropped), their save to the account,
 * and Home's Worth knowing. Moved whole out of useAppState (follow-up F8, 2026-12-04).
 */
export function useAlertFeed({
  supabaseUser, leagues, archivedLeagueIds, players, selectedLeague, nflState, currentNflWeek, leagueOverviewData,
  dashboardAlerts, dismissedAlertIds, persistedAlertIdsRef, mergeDashboardAlerts, dismissDashboardAlert,
  dashboardOwnedPlayers, calcFcValues, modelJumps, selectedLeagueMateProfilesView,
  alertSnapshotStorageKey, historicalSnapshotRef,
}: {
  supabaseUser: ReturnType<typeof useAuthState>["supabaseUser"];
  leagues: SleeperLeague[];
  /** The leagues the account has archived in Sleeper (lib/leagueArchive.ts): their kept moves and alerts are left
   *  out of the feed (they stay saved, and show again if the league is brought back). */
  archivedLeagueIds: ReadonlySet<string>;
  players: Record<string, SleeperPlayer>;
  selectedLeague: SleeperLeague | null;
  nflState: ReturnType<typeof useNflState>["nflState"];
  currentNflWeek: number;
  leagueOverviewData: ReturnType<typeof useLeagueOverview>["leagueOverviewData"];
  dashboardAlerts: Alerts["dashboardAlerts"];
  dismissedAlertIds: Alerts["dismissedAlertIds"];
  persistedAlertIdsRef: Alerts["persistedAlertIdsRef"];
  mergeDashboardAlerts: Alerts["mergeDashboardAlerts"];
  dismissDashboardAlert: Alerts["dismissAlert"];
  /** Every player on one of the user's rosters (lib/helpers/ownedPlayers.ts). */
  dashboardOwnedPlayers: OwnedPlayerEntry[];
  /** FantasyCalc's values as fetched (not league-adjusted). */
  calcFcValues: Record<string, number>;
  modelJumps: ReturnType<typeof useModelJumps>;
  /** Not read: the value-snapshot effect has always re-run when the league's profiles change. */
  selectedLeagueMateProfilesView: LeagueMateView[];
  /** This device's key for the last-seen player snapshot (status, team and depth-chart alerts compare against it). */
  alertSnapshotStorageKey: string;
  /** The account's daily value baseline, loaded by useAppState. */
  historicalSnapshotRef: RefObject<HistoricalSnapshot | null>;
}) {
  const [cachedTransactions, setLeagueTransactions] = useState<AnnotatedTransaction[]>([]);
  const leagueTransactions = useMemo(
    () => (archivedLeagueIds.size ? cachedTransactions.filter((tx) => !archivedLeagueIds.has(String(tx.leagueId))) : cachedTransactions),
    [cachedTransactions, archivedLeagueIds],
  );
  const [loadingTransactions, setLoadingTransactions] = useState(false);
  const alertBootstrapRef = useRef(false);
  // User id we already tried to "expand" the value snapshot for this session. The expand check
  // compares FC entries (all positions) against a QB/RB/WR/TE-only snapshot, so it can stay true
  // forever and would otherwise re-upsert on every alert-effect run.
  const snapshotExpandAttemptedRef = useRef<string | null>(null);
  // Next man up reads the user's own depth chart outside weeks 1–17 (offseason depth chart plan D5,
  // lib/depthChartPlaces.ts); in season it is this week's game, Sleeper's chart. Nothing loads in season. A ref, so
  // the chart arriving doesn't re-run the snapshot effect below.
  const chartRead = useChartRead(players, calcFcValues, chartRulesNow(nflState));
  const chartReadRef = useRef(chartRead);
  useEffect(() => { chartReadRef.current = chartRead; }, [chartRead]);

  // ── League transactions feed ──────────────────────────────────────────────
  // Reads pre-annotated rows from league_transactions_cache. Rows are
  // produced by the server-side cron at app/api/cron/league-transactions
  // every 2 hours (see vercel.json), eliminating the ~240 Sleeper calls/cold-session this
  // effect used to do client-side. Trades and other moves are read as separate
  // windows (fetchCachedLeagueTransactions) so waiver volume can't crowd trades out.
  // Only fetched once per session (on login) —
  // refreshTransactions lets the Alerts Hub's Trades/Waivers tabs re-query on
  // demand instead of waiting for a full page reload.
  // requestId guard: a manual refresh can overlap the mount-time load (or a second manual
  // refresh click) — only the most recently issued request may commit its result.
  const { begin: beginTransactionsLoad, isCurrent: isTransactionsLoadCurrent } = useLatestRequest();
  const loadLeagueTransactions = useCallback(async (uid: string) => {
    const requestId = beginTransactionsLoad();
    setLoadingTransactions(true);
    try {
      const txs = await fetchCachedLeagueTransactions(uid);
      if (!isTransactionsLoadCurrent(requestId)) return;
      setLeagueTransactions(txs);
    } catch (err) {
      if (isTransactionsLoadCurrent(requestId)) {
        log.error("league_transactions_cache load failed", { err: String(err) });
      }
    } finally {
      if (isTransactionsLoadCurrent(requestId)) setLoadingTransactions(false);
    }
  }, [beginTransactionsLoad, isTransactionsLoadCurrent]);

  useEffect(() => {
    if (!supabaseUser) return;
    loadLeagueTransactions(supabaseUser.id);
  }, [supabaseUser, loadLeagueTransactions]);

  const refreshTransactions = useCallback(() => {
    if (!supabaseUser) return Promise.resolve();
    return loadLeagueTransactions(supabaseUser.id);
  }, [supabaseUser, loadLeagueTransactions]);

  useEffect(() => {
    if (!supabaseUser || !dashboardAlerts.length) return;
    // Persist only alerts that aren't already in the DB. Re-upserting loaded
    // alerts would fire the `alerts_set_updated_at` trigger, re-stamping
    // updated_at = now() every session and keeping stale rows perpetually in
    // the 80-row recency window (the source of the "ghost league" alerts).
    // Dismissals are persisted separately by dismissDashboardAlert.
    // keepableAlerts: never a practice draft's (P4), whatever reached the store.
    const toPersist = keepableAlerts(dashboardAlerts)
      .filter((alert) => !persistedAlertIdsRef.current.has(alert.id))
      .slice(0, 80);
    if (!toPersist.length) return;
    const payload = toPersist.map((alert) => ({
      user_id: supabaseUser.id,
      alert_id: alert.id,
      category: alert.category,
      source: alert.source,
      severity: alert.severity,
      title: alert.title,
      detail: alert.detail,
      actionable: alert.actionable,
      dismissed: dismissedAlertIds.includes(alert.id) || !!alert.dismissed,
      league_id: alert.leagueId || null,
      player_id: alert.playerId || null,
      payload: {
        ...(alert.payload || {}),
        link: alert.link || null,
        teamLabel: alert.teamLabel || null,
      },
      updated_at: new Date(alert.timestamp || Date.now()).toISOString(),
    }));
    supabase.from("alerts").upsert(payload, { onConflict: "user_id,alert_id" }).then(
      () => { toPersist.forEach((alert) => persistedAlertIdsRef.current.add(alert.id)); },
      (err: unknown) => log.error("alerts bulk upsert failed", { err: String(err) })
    );
  }, [supabaseUser, dashboardAlerts, dismissedAlertIds, persistedAlertIdsRef]);

  useEffect(() => {
    let cancelled = false;
    const trackedPlayers = dashboardOwnedPlayers.map((entry) => ({
      playerId: String(entry.player_id),
      player: players[entry.player_id],
      shareCount: entry.shareCount || 0,
      leagues: entry.leagues || [],
    })).filter((entry) => entry.player?.full_name);

    if (!trackedPlayers.length) return;

    const savedSnapshots = getLocalStorageItem<{ players?: Record<string, PlayerSnapshot> }>(alertSnapshotStorageKey, {});

    const nextPlayerSnapshot = Object.fromEntries(
      trackedPlayers.map((entry) => {
        const player = entry.player;
        // Use generic FC value (player.value) — league-adjusted calcFcValues would create false trends on rule changes.
        const value = Number(player?.value ?? 0);
        return [entry.playerId, {
          full_name: player.full_name,
          status: String(player.status || ""),
          team: String(player.team || ""),
          value,
          active: player.active !== false,
          shareCount: entry.shareCount || 0,
          position: String(player.position || ""),
          depth: typeof player.depth_chart_order === "number" ? player.depth_chart_order : null,
          injury: player.injury_status ?? null,
        }];
      })
    );

    const incomingAlerts: AlertsCenterItem[] = [];

    // Value-change alerts use the Supabase daily baseline (historicalSnapshotRef), NOT localStorage.
    // This prevents false "Bo Nix gained 2,274" fires caused by FC API inconsistencies across sessions.
    // Guards: baseline must be ≥ 12h old AND previous.value must be > 0 (avoids 0→value false positives).
    const historicalBase = historicalSnapshotRef.current;
    const baselineAge = historicalBase ? Date.now() - new Date(historicalBase.recorded_at).getTime() : 0;
    const baselineReady = !!historicalBase && baselineAge >= 12 * 60 * 60 * 1000;

    Object.entries(nextPlayerSnapshot).forEach(([playerId, snapshot]) => {
      if (baselineReady) {
        const historical = historicalBase?.players[playerId];
        if (historical && historical.value > 0) {
          const delta = Number(snapshot.value || 0) - Number(historical.value || 0);
          if (delta >= VALUE_MOVE_ALERT) {
            incomingAlerts.push({
              id: `market-move-${playerId}`,
              category: "market",
              source: "internal",
              severity: delta >= VALUE_MOVE_ALERT * 1.8 ? "high" : "medium",
              title: `${snapshot.full_name} is climbing`,
              detail: `${snapshot.full_name} gained ${delta.toLocaleString()} in value${snapshot.shareCount ? ` across ${snapshot.shareCount} roster${snapshot.shareCount === 1 ? "" : "s"}` : ""}.`,
              actionable: true,
              timestamp: Date.now(),
              playerId,
              teamLabel: snapshot.team || null,
              payload: { delta, direction: "up" },
            });
          } else if (delta <= -VALUE_MOVE_ALERT) {
            incomingAlerts.push({
              id: `market-move-${playerId}`,
              category: "market",
              source: "internal",
              severity: delta <= -VALUE_MOVE_ALERT * 1.8 ? "high" : "medium",
              title: `${snapshot.full_name} is falling`,
              detail: `${snapshot.full_name} dropped ${Math.abs(delta).toLocaleString()} in value${snapshot.shareCount ? ` across ${snapshot.shareCount} roster${snapshot.shareCount === 1 ? "" : "s"}` : ""}.`,
              actionable: true,
              timestamp: Date.now(),
              playerId,
              teamLabel: snapshot.team || null,
              payload: { delta, direction: "down" },
            });
          }
        }
      }

      // Status/team alerts use localStorage (most-recent state) — these need immediate detection,
      // not a daily gate. A player going on IR should alert right away.
      const previous = savedSnapshots?.players?.[playerId];
      if (!previous) return;

      if (snapshot.status !== previous.status) {
        const nextStatus = snapshot.status || (snapshot.active ? "active" : "inactive");
        incomingAlerts.push({
          id: `status-${playerId}-${nextStatus}`,
          category: "status",
          source: "internal",
          severity: /out|doubtful|suspended|inactive/i.test(nextStatus) ? "high" : "medium",
          title: `${snapshot.full_name} status changed`,
          detail: `${snapshot.full_name} moved from ${previous.status || "active"} to ${nextStatus}.`,
          actionable: true,
          timestamp: Date.now(),
          playerId,
          teamLabel: snapshot.team || null,
          payload: { previousStatus: previous.status || "", nextStatus },
        });

        // Opportunity alert: when a tracked player goes out, surface their backup
        if (/out|doubtful|ir|suspended|inactive/i.test(nextStatus)) {
          const chart = chartReadRef.current;
          const onChart = chart ? nextManUpOnChart(chart, players, playerId) : undefined;
          const moving = onChart !== undefined ? onChart : nextManUp(players, playerId);
          if (moving) {
            const [backupId, backup] = moving;
            const role = onChart ? `moves up on your ${chart!.season} depth chart` : "moves into an expanded role";
            // On his chart, the team he plays for there (an arrival's Sleeper team is still his old one).
            const chartTeam = onChart ? chart!.places.get(backupId)?.teamId : undefined;
            const backupTeam = chartTeam != null ? teamAbbr(chartTeam) : backup.team;
            incomingAlerts.push({
              id: `opp-${playerId}-${backupId}`,
              category: "market",
              source: "internal",
              severity: "medium",
              title: `${backup.full_name} opportunity`,
              detail: `With ${snapshot.full_name} now ${nextStatus.toLowerCase()}, ${backup.full_name} (${backupTeam}) ${role}.`,
              actionable: true,
              timestamp: Date.now(),
              playerId: String(backupId),
              teamLabel: backupTeam || null,
              payload: { injuredPlayerId: playerId, injuredName: snapshot.full_name, triggerStatus: nextStatus },
            });
          }
        }
      }

      // Roster standing (site revamp R13, Home's Worth knowing): he joined his team's starters (the first three at WR),
      // or a healthy starter left them. One alert a day per move, so a player who goes back and forth alerts each time.
      const standing = standingChange(snapshot.full_name, previous.position ? { ...previous, position: previous.position } : undefined, {
        team: snapshot.team, position: snapshot.position ?? "", depth: snapshot.depth, injury: snapshot.injury, status: snapshot.status,
      });
      if (standing) {
        incomingAlerts.push({
          id: `depth-${playerId}-${snapshot.team}-${snapshot.depth}-${new Date().toISOString().slice(0, 10)}`,
          category: "status",
          source: "internal",
          severity: "medium",
          title: standing.title,
          detail: standing.detail,
          actionable: true,
          timestamp: Date.now(),
          playerId,
          teamLabel: snapshot.team || null,
          payload: { direction: standing.direction, from: previous.depth ?? null, to: snapshot.depth ?? null, position: snapshot.position ?? "" },
        });
      }

      if (snapshot.team && previous.team && snapshot.team !== previous.team) {
        incomingAlerts.push({
          id: `team-${playerId}-${snapshot.team}`,
          category: "status",
          source: "internal",
          severity: "medium",
          title: `${snapshot.full_name} changed teams`,
          detail: `${snapshot.full_name} moved from ${previous.team} to ${snapshot.team}.`,
          actionable: true,
          timestamp: Date.now(),
          playerId,
          teamLabel: snapshot.team,
          payload: { previousTeam: previous.team, nextTeam: snapshot.team },
        });
      }
    });

    const nextSnapshots = {
      players: nextPlayerSnapshot,
    };

    setLocalStorageItem(alertSnapshotStorageKey, nextSnapshots);

    // Build a comprehensive snapshot: all QB/RB/WR/TE using generic FC values (players[id].value).
    // Generic values are used instead of league-adjusted calcFcValues so scoring rule changes
    // don't create artificial trend movement. calcEntries is still used as a load gate (confirms
    // FC data is available) but the stored value comes from players[id].value.
    const buildFullSnapshot = () => {
      const snap: Record<string, PlayerSnapshot> = { ...nextPlayerSnapshot };
      const calcEntries = Object.entries(calcFcValues as Record<string, number>).filter(([, v]) => v > 0);
      if (calcEntries.length > 50) {
        calcEntries.forEach(([playerId]) => {
          const p = players[playerId];
          if (!p || !["QB", "RB", "WR", "TE"].includes(p.position)) return;
          if (!snap[playerId]) {
            snap[playerId] = { full_name: p.full_name, value: p.value ?? 0, team: p.team || "", status: String(p.status || ""), active: p.active !== false, shareCount: 0 };
          }
        });
      }
      return snap;
    };

    if (!alertBootstrapRef.current) {
      alertBootstrapRef.current = true;
      // Auto-save snapshot to Supabase if it's missing or > 6 days old.
      // FC values don't shift meaningfully day-to-day; 6-day cadence gives a useful trend window.
      // Users can also manually take a snapshot from the Data Hub → Value Trends tab.
      const snapshotAge = historicalSnapshotRef.current
        ? Date.now() - new Date(historicalSnapshotRef.current.recorded_at).getTime()
        : Infinity;
      if (supabaseUser && snapshotAge > 6 * 24 * 60 * 60 * 1000) {
        const recordedAt = new Date().toISOString();
        const fullSnap = buildFullSnapshot();
        supabase
          .from("player_value_snapshots")
          .upsert(
            { user_id: supabaseUser.id, snapshot: fullSnap, recorded_at: recordedAt },
            { onConflict: "user_id" }
          )
          .then(
            ({ error }) => {
              if (cancelled) return;
              if (error) {
                alertBootstrapRef.current = false; // let a later load retry
                log.error("player_value_snapshots bootstrap upsert failed", { err: error.message });
                return;
              }
              const snap = { players: fullSnap, recorded_at: recordedAt };
              historicalSnapshotRef.current = snap;
            },
            (err: unknown) => {
              if (cancelled) return;
              alertBootstrapRef.current = false;
              log.error("player_value_snapshots bootstrap upsert failed", { err: String(err) });
            }
          );
      }
      return () => { cancelled = true; };
    }

    // Post-bootstrap: if calcFcValues just loaded and the saved snapshot is too small, expand it.
    // This handles the case where the snapshot was taken before dynasty values were loaded.
    // IMPORTANT: preserve the original recorded_at so this expansion never resets the 6-day clock.
    if (supabaseUser && historicalSnapshotRef.current && snapshotExpandAttemptedRef.current !== supabaseUser.id) {
      const existingCount = Object.keys(historicalSnapshotRef.current.players ?? {}).length;
      const calcCount = Object.values(calcFcValues as Record<string, number>).filter(v => v > 0).length;
      if (calcCount > 100 && calcCount > existingCount + 50) {
        const attemptedUserId = supabaseUser.id;
        snapshotExpandAttemptedRef.current = attemptedUserId;
        const originalRecordedAt = historicalSnapshotRef.current.recorded_at;
        const fullSnap = buildFullSnapshot();
        supabase
          .from("player_value_snapshots")
          .upsert(
            { user_id: supabaseUser.id, snapshot: fullSnap, recorded_at: originalRecordedAt },
            { onConflict: "user_id" }
          )
          .then(
            ({ error }) => {
              if (cancelled) return;
              if (error) {
                if (snapshotExpandAttemptedRef.current === attemptedUserId) snapshotExpandAttemptedRef.current = null;
                log.error("player_value_snapshots expand upsert failed", { err: error.message });
                return;
              }
              const snap = { players: fullSnap, recorded_at: originalRecordedAt };
              historicalSnapshotRef.current = snap;
            },
            (err: unknown) => {
              if (cancelled) return;
              if (snapshotExpandAttemptedRef.current === attemptedUserId) snapshotExpandAttemptedRef.current = null;
              log.error("player_value_snapshots expand upsert failed", { err: String(err) });
            }
          );
      }
    }

    mergeDashboardAlerts(incomingAlerts);
    return () => { cancelled = true; };
  }, [
    dashboardOwnedPlayers,
    players,
    calcFcValues,
    selectedLeague?.league_id,
    selectedLeagueMateProfilesView,
    alertSnapshotStorageKey,
    supabaseUser,
    mergeDashboardAlerts,
    historicalSnapshotRef,
  ]);

  // ── Bye week alerts ───────────────────────────────────────────────────────
  useEffect(() => {
    // currentNflWeek already IS the "regular season and week > 0" gate this used to re-derive
    // as two sequential early returns.
    if (!currentNflWeek) return;
    const currentWeek = currentNflWeek;
    if (!dashboardOwnedPlayers.length) return;

    const seen = new Set<string>();
    const alerts: AlertsCenterItem[] = [];

    dashboardOwnedPlayers.map((e) => String(e.player_id))
      .forEach((playerId) => {
        if (seen.has(playerId)) return;
        seen.add(playerId);
        const player = players[playerId];
        if (!player?.full_name) return;
        const byeWeek = Number(player.bye_week || 0);
        if (!byeWeek) return;
        const weeksOut = byeWeek - currentWeek;
        if (weeksOut !== 1 && weeksOut !== 2) return;
        alerts.push({
          // Optional-chained only to satisfy the type checker: currentNflWeek is non-zero
          // here, which already implies nflState is present.
          id: `bye-${playerId}-wk${byeWeek}-${nflState?.season}`,
          category: "status",
          source: "internal",
          severity: weeksOut === 1 ? "medium" : "low",
          title: `${player.full_name} bye ${weeksOut === 1 ? "next week" : "in 2 weeks"}`,
          detail: `${player.full_name} (${player.team || "?"}) is on bye in Week ${byeWeek}. Plan your lineup.`,
          actionable: weeksOut === 1,
          timestamp: Date.now(),
          playerId,
          teamLabel: player.team || null,
          payload: { byeWeek, currentWeek },
        });
      });

    if (alerts.length) mergeDashboardAlerts(alerts);
  }, [currentNflWeek, nflState?.season, dashboardOwnedPlayers, players, mergeDashboardAlerts]);

  // ── Model-jump alerts (stage 17 of the prediction-model plan) ────────────
  // A player on the user's rosters whose weekly line from the model moved 3+ points and 30%
  // in a few weeks (lib/projections/modelJumps.ts). One alert per player per week; stamped with the
  // save's time so a re-merge doesn't move it.
  useEffect(() => {
    const data = modelJumps.data;
    const season = nflState?.season;
    if (!data || !season || data.jumps.length === 0) return;
    const owned = new Map(dashboardOwnedPlayers.map((e) => [String(e.player_id), e]));
    const alerts: AlertsCenterItem[] = [];
    for (const j of data.jumps) {
      const own = owned.get(j.sleeperId);
      if (!own) continue;
      const nm = players[j.sleeperId]?.full_name ?? j.name ?? j.sleeperId;
      const up = j.direction === "up";
      alerts.push({
        id: `model-jump-${j.sleeperId}-${season}-w${j.week}`,
        category: "model",
        source: "internal",
        severity: Math.abs(j.delta) >= 6 ? "high" : "medium",
        title: `${nm}: the model's line ${up ? "jumped" : "fell"}`,
        detail: `${j.from.toFixed(1)} → ${j.to.toFixed(1)} a game (default scoring) from ${baseWeeksLabel(j.baseWeeks)} to week ${j.week} · on ${own.shareCount} of your roster${own.shareCount === 1 ? "" : "s"}.`,
        actionable: true,
        timestamp: data.takenAt || Date.now(),
        playerId: j.sleeperId,
        teamLabel: j.team,
        payload: { modelDirection: j.direction, from: j.from, to: j.to, delta: j.delta, week: j.week },
      });
    }
    if (alerts.length) mergeDashboardAlerts(alerts);
  }, [modelJumps.data, nflState?.season, dashboardOwnedPlayers, players, mergeDashboardAlerts]);

  // ── Price-window alerts (Finder rework stage 28) ────────────────────────
  // A kind of pick in a buy window today, and a player of the user's (priced 1,000+) in a buy or sell window
  // (lib/helpers/priceTiming/windowNotices.ts). Ids carry the window, so each one alerts once.
  useEffect(() => {
    if (!dashboardOwnedPlayers.length || Object.keys(calcFcValues).length === 0) return;
    const alerts = priceWindowAlerts({
      at: Date.now(), players,
      owned: dashboardOwnedPlayers.map((e) => ({ id: String(e.player_id), shareCount: e.shareCount, value: calcFcValues[String(e.player_id)] ?? 0 })),
    });
    if (alerts.length) mergeDashboardAlerts(alerts);
  }, [dashboardOwnedPlayers, calcFcValues, players, mergeDashboardAlerts]);

  // ── Top-250 drop alerts (any top-250-by-FC-value player dropped in any league) ──
  // The free-agent alert: surfaces potential pickups. Its category is still "watchlist", the name the alerts table
  // has always stored it under (the watchlist itself retired with the site revamp's R3).
  useEffect(() => {
    if (!leagueTransactions.length) return;
    const ranked = Object.entries(players)
      .filter(([, p]) => (p?.value ?? 0) > 0)
      .sort(([, a], [, b]) => (b.value ?? 0) - (a.value ?? 0));
    if (ranked.length < 1) return;
    const top250 = new Set(ranked.slice(0, 250).map(([id]) => id));
    const alerts: AlertsCenterItem[] = [];
    const seen = new Set<string>();

    leagueTransactions
      .filter((tx) => tx.type === "free_agent" || tx.type === "waiver")
      .forEach((tx) => {
        Object.keys(tx.drops || {}).forEach((pid) => {
          if (!top250.has(pid)) return;
          const key = `${pid}-${tx.leagueId}-${tx.transaction_id}`;
          if (seen.has(key)) return;
          seen.add(key);
          const player = players[pid];
          alerts.push({
            id: `top250-drop-${pid}-${tx.leagueId}-${tx.transaction_id}`,
            category: "watchlist",
            source: "internal",
            severity: "high",
            title: `${player?.full_name || pid} was dropped`,
            detail: `Top-250 player ${player?.full_name || pid} was dropped in ${tx.leagueName}. They may be free to add.`,
            actionable: true,
            timestamp: tx.created || Date.now(),
            playerId: pid,
            leagueId: tx.leagueId,
            teamLabel: player?.team || null,
            payload: { transactionId: tx.transaction_id, leagueName: tx.leagueName, fcValue: player?.value ?? 0 },
          });
        });
      });

    if (alerts.length) mergeDashboardAlerts(alerts);
  }, [leagueTransactions, players, mergeDashboardAlerts]);

  const visibleDashboardAlerts = useMemo(
    () =>
      dashboardAlerts
        // A roster standing alert the old WR reading raised (a move among the first three receivers) is left out.
        .filter((alert) => !dismissedAlertIds.includes(alert.id) && !alert.dismissed && !isStaleStandingAlert(alert))
        // An alert raised in a league since archived in Sleeper is left out with the league.
        .filter((alert) => !(alert.leagueId && archivedLeagueIds.has(String(alert.leagueId))))
        .sort((a, b) => b.timestamp - a.timestamp),
    [dashboardAlerts, dismissedAlertIds, archivedLeagueIds]
  );

  // Home's Worth knowing (site revamp R13): starter injuries with who moves up, free agents still free in the user's
  // leagues, roster standing changes; the bell counts them (lib/helpers/home/worthKnowing.ts).
  const worthNow = useNow(15 * 60_000);
  const worthItems = useMemo(() => {
    const shares = new Map(dashboardOwnedPlayers.map((e) => [e.player_id, e.shareCount]));
    const names = new Map(leagues.map((l) => [l.league_id, l.name]));
    return worthKnowing({
      alerts: visibleDashboardAlerts,
      shareCount: (id) => shares.get(id) ?? 0,
      freeIn: (playerId, leagueId) => {
        const entry = leagueOverviewData[leagueId];
        if (!entry) return null;
        return !entry.rosters.some((r) => [...(r.players ?? []), ...(r.reserve ?? []), ...(r.taxi ?? [])].includes(playerId));
      },
      leagueName: (id) => names.get(id) ?? "a league",
      playerName: (id) => players[id]?.full_name ?? null,
      now: worthNow,
    });
  }, [visibleDashboardAlerts, dashboardOwnedPlayers, leagues, leagueOverviewData, players, worthNow]);
  const dismissWorth = useCallback((alertIds: string[]) => {
    for (const id of alertIds) dismissDashboardAlert(id);
  }, [dismissDashboardAlert]);

  return { leagueTransactions, loadingTransactions, refreshTransactions, visibleDashboardAlerts, worthItems, dismissWorth };
}
