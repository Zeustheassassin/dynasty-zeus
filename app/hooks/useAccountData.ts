"use client";
import { useEffect, useState, type RefObject } from "react";
import { supabase } from "../../lib/supabaseclient";
import { logger } from "../../lib/logger";
import { cleanPickValueOverrides, CURRENT_YEAR, lineupWeekKey } from "../../lib/helpers";
import { stanceOfKind, STANCE_LEAGUE, type PlayerStances } from "../../lib/helpers/generator/stances";
import { ownerHoldOfKind, type OwnerHolds } from "../../lib/helpers/generator/holds";
import { rehomeLeagueRows } from "../../lib/leagueChain";
import { setLocalStorageItem } from "@/lib/hooks/useLocalStorage";
import type { useLeagueChain } from "../../hooks/useLeagueChain";
import type { useSleeperUser } from "../../hooks/useSleeperUser";
import type { HistoricalSnapshot, LeagueExpiringBlocks, LineupAvailabilityOverride, LineupAvailabilityOverrides } from "../../lib/types";
import { LAST_LOGIN_EMAIL_KEY, type useAuthState } from "./useAuthState";
import { PICK_VALUE_OVERRIDES_KEY, type usePickValueOverrides } from "./usePickValueOverrides";
import { IGNORE_OWNER_KIND, type usePlayerAnnotations } from "./usePlayerAnnotations";

// The log tag useAppState has always used, kept so the log lines read the same after the split (follow-up F8).
const log = logger("app/page");

type Auth = ReturnType<typeof useAuthState>;
type Annotations = ReturnType<typeof usePlayerAnnotations>;

/**
 * What the account has saved, loaded when the signed-in user changes: the daily value baseline, the user's pick
 * values, Lineup Coach Out/In calls, stances / discarded offers / lane calls, and this class's network consensus.
 * Also saves which Sleeper account the user is, for the server's crons. Moved whole out of useAppState
 * (follow-up F8, 2026-12-04).
 */
export function useAccountData({
  supabaseUser, user, leagueChain, historicalSnapshotRef, setSupabaseMessage,
  setPickValueOverrides, setLineupAvailabilityOverrides, setPlayerStances, setDiscardedTrades, setDirectionLanes, setOwnerHolds, syncIgnoredOwners,
}: Pick<Auth, "supabaseUser" | "setSupabaseMessage">
  & Pick<Annotations, "setLineupAvailabilityOverrides" | "setPlayerStances" | "setDiscardedTrades" | "setDirectionLanes" | "setOwnerHolds" | "syncIgnoredOwners">
  & Pick<ReturnType<typeof usePickValueOverrides>, "setPickValueOverrides">
  & {
    user: ReturnType<typeof useSleeperUser>["user"];
    leagueChain: ReturnType<typeof useLeagueChain>;
    /** The account's daily value baseline; the alert feed reads it. */
    historicalSnapshotRef: RefObject<HistoricalSnapshot | null>;
  }) {
  // Network consensus draft data for the current rookie draft year.
  // Used by predictedDraftPicks to override FC-value ordering once the user has
  // compiled enough drafts (CONSENSUS_MIN_DRAFTS) for the current year.
  const [consensusCurrentYear, setConsensusCurrentYear] = useState<{
    rows: Array<{ player_name: string; avg_pick_no: number }>;
    draftCount: number;
  } | null>(null);

  // Load all Supabase-persisted user data whenever the logged-in user changes
  useEffect(() => {
    if (!supabaseUser) return;
    let cancelled = false;
    setSupabaseMessage("");
    try {
      if (supabaseUser.email) setLocalStorageItem(LAST_LOGIN_EMAIL_KEY, supabaseUser.email);
    } catch {}
    // Rookie board is handled by the loadRookieBoard effect (depends on supabaseUser)
    // 3. League management + commissioner payments are loaded by useManagementState hook
    // 4. Alerts are loaded by the useAlerts hook (depends on supabaseUser)
    // 7. Daily player value snapshot — stable baseline for climbing/falling alerts
    supabase
      .from("player_value_snapshots")
      .select("snapshot, recorded_at")
      .eq("user_id", supabaseUser.id)
      .single()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) { log.error("player_value_snapshots load failed", { err: error.message }); return; }
        if (data?.snapshot) {
          const snap = { players: data.snapshot, recorded_at: data.recorded_at };
          historicalSnapshotRef.current = snap;
        }
      });
    // 8. finder_temp_blocks (stances, discarded offers, the lane chosen by hand) load in their own effect below:
    // the league-keyed kinds are read through the league chain.
    // 10b. The user's own rookie pick values (one jsonb row per user, migration 083). Server wins
    // once it answers, so a value cleared on another device clears here too; if the load fails
    // (e.g. 083 not applied yet) the localStorage copy stays in charge.
    supabase
      .from("pick_value_overrides")
      .select("overrides")
      .eq("user_id", supabaseUser.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) { log.error("pick_value_overrides load failed", { err: error.message }); return; }
        if (!data) return;
        const overrides = cleanPickValueOverrides((data as { overrides?: unknown }).overrides);
        setPickValueOverrides(overrides);
        setLocalStorageItem(PICK_VALUE_OVERRIDES_KEY, overrides);
      });
    // 11. Lineup Coach Out/In calls (lineup_availability_overrides) — per week, every league.
    // Server wins once it answers: a call cleared on another device must clear
    // here too. If the load fails (e.g. migration 061 not applied yet) the
    // localStorage copy stays in charge.
    supabase
      .from("lineup_availability_overrides")
      .select("player_id, season, week, availability")
      .eq("user_id", supabaseUser.id)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) { log.error("lineup_availability_overrides load failed", { err: error.message }); return; }
        const map: LineupAvailabilityOverrides = {};
        (data ?? []).forEach((row: { player_id: string; season: number; week: number; availability: string }) => {
          if (row.availability !== "OUT" && row.availability !== "IN") return;
          const key = lineupWeekKey(row.season, row.week);
          if (!map[key]) map[key] = {};
          map[key][String(row.player_id)] = row.availability as LineupAvailabilityOverride;
        });
        setLineupAvailabilityOverrides(map);
        setLocalStorageItem("lineupAvailability_v1", map);
      });
    return () => { cancelled = true; };
  }, [supabaseUser, setSupabaseMessage, setPickValueOverrides, setLineupAvailabilityOverrides, historicalSnapshotRef]);

  // The user's stances, discarded offers and direction calls (finder_temp_blocks). Waits for the league chain so a
  // row saved under last season's league id lands on the renewed league, and reloads when the chain changes.
  useEffect(() => {
    if (!supabaseUser?.id || !leagueChain.settled) return;
    let cancelled = false;
    // finder_temp_blocks, by kind: the user's stances on players (STANCE_*), offers discarded on the Finder's
    // board (TRADE_DISCARD) and the lane chosen by hand (DIRECTION_LANE). The old Finder's per-league tags
    // (league_player_tags) and No Interest blocks (PLAYER_NO_INTEREST) are no longer read: the stage-25 rebuild
    // started clean, and their rows are left in place.
    supabase
      .from("finder_temp_blocks")
      .select("league_id, kind, block_key, expires_at")
      .eq("user_id", supabaseUser.id)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) { log.error("finder_temp_blocks load failed", { err: error.message }); return; }
        // The user's stances on players (every league): what is saved replaces this device's copy, so a stance taken
        // off on another device comes off here too.
        {
          const stances: PlayerStances = {};
          for (const row of (data ?? []) as { kind: string; block_key: string; expires_at: string }[]) {
            const stance = stanceOfKind(String(row.kind));
            if (stance) stances[String(row.block_key)] = { stance, until: row.expires_at };
          }
          setPlayerStances(stances);
          setLocalStorageItem("playerStances_v1", stances);
        }
        // Owners left out of trade suggestions (every league; saved to the account since the site revamp's R6).
        syncIgnoredOwners(((data ?? []) as { league_id: string; kind: string; block_key: string }[])
          .filter((row) => row.kind === IGNORE_OWNER_KIND && row.league_id === STANCE_LEAGUE)
          .map((row) => String(row.block_key)));
        const laneMap: LeagueExpiringBlocks = {};
        const holdMap: OwnerHolds = {};
        if (data && data.length > 0) {
          const tradeMap: LeagueExpiringBlocks = {};
          // Rows saved under a league's earlier season come back under the league as it is now, oldest season first.
          const rows = rehomeLeagueRows(data as { league_id: string; kind: string; block_key: string; expires_at: string }[], leagueChain, { oldestFirst: true });
          rows.forEach((row) => {
            // Owner asks (the Trade Hub's Owners tab) are read by useOwnerBook, stances above; nothing else is read.
            const lid = String(row.league_id);
            // An owner's hold on one of his players (holds.ts): the newest season's row wins.
            const hold = ownerHoldOfKind(String(row.kind));
            if (hold) {
              if (!holdMap[lid]) holdMap[lid] = {};
              holdMap[lid][String(row.block_key)] = { hold, until: row.expires_at };
              return;
            }
            if (row.kind !== "TRADE_DISCARD" && row.kind !== "DIRECTION_LANE") return;
            if (row.kind === "DIRECTION_LANE") {
              // One lane per league: the newest season's row is the league's lane.
              laneMap[lid] = { [String(row.block_key)]: row.expires_at };
              return;
            }
            if (!tradeMap[lid]) tradeMap[lid] = {};
            tradeMap[lid][String(row.block_key)] = row.expires_at;
          });
          setDiscardedTrades((prev) => {
            const merged: LeagueExpiringBlocks = {};
            for (const lid of new Set([...Object.keys(prev), ...Object.keys(tradeMap)])) {
              merged[lid] = { ...(prev[lid] ?? {}), ...(tradeMap[lid] ?? {}) };
            }
            setLocalStorageItem("discardedFinderTrades_v1", merged);
            return merged;
          });
        }
        // The lanes chosen by hand: the account's replace this device's, so a call taken back on another device is
        // taken back here too (site revamp R6; until then a lane cleared elsewhere stayed on this device).
        setDirectionLanes(laneMap);
        setLocalStorageItem("directionLanes_v1", laneMap);
        // The owners' holds: the account's replace this device's, so one taken off elsewhere comes off here too.
        setOwnerHolds(holdMap);
        setLocalStorageItem("ownerHolds_v1", holdMap);
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- leagueChain.key stands for the index; supabaseUser by id
  }, [supabaseUser?.id, leagueChain.key, leagueChain.settled, setPlayerStances, setDiscardedTrades, setDirectionLanes, setOwnerHolds, syncIgnoredOwners]);

  // Load network consensus draft data for the current draft year. Drives
  // predictedDraftPicks once draftCount >= CONSENSUS_MIN_DRAFTS; until then
  // the original FC-value ordering remains authoritative.
  useEffect(() => {
    if (!supabaseUser) return;
    let cancelled = false;
    (async () => {
      const { data: meta } = await supabase
        .from("consensus_draft_meta")
        .select("total_drafts")
        .eq("user_id", supabaseUser.id)
        .eq("year", parseInt(CURRENT_YEAR, 10))
        // No compile yet for this year is the usual case for a new account: maybeSingle answers null, where
        // single answers a 406 into the console.
        .maybeSingle();
      if (cancelled || !meta) { setConsensusCurrentYear(null); return; }
      const { data: rows } = await supabase
        .from("consensus_draft_cache")
        .select("player_name, avg_pick_no")
        .eq("user_id", supabaseUser.id)
        .eq("year", parseInt(CURRENT_YEAR, 10))
        .order("avg_pick_no", { ascending: true });
      if (cancelled) return;
      setConsensusCurrentYear({
        rows: (rows ?? []) as Array<{ player_name: string; avg_pick_no: number }>,
        draftCount: meta.total_drafts || 0,
      });
    })();
    return () => { cancelled = true; };
  }, [supabaseUser]);

  // Persist the (Supabase auth user → Sleeper user_id) mapping so the
  // server-side league-transactions cron knows which Sleeper account to scan.
  // Re-runs on Sleeper reconnect (user.user_id change) so a re-link is captured.
  useEffect(() => {
    if (!supabaseUser || !user?.user_id) return;
    let cancelled = false;
    supabase
      .from("user_sleeper_links")
      .upsert(
        {
          user_id:          supabaseUser.id,
          sleeper_user_id:  user.user_id,
          sleeper_username: user.username || user.display_name || "",
          updated_at:       new Date().toISOString(),
        },
        { onConflict: "user_id" }
      )
      .then(({ error }) => {
        if (cancelled || !error) return;
        log.error("user_sleeper_links upsert failed", { err: error.message });
      });
    return () => { cancelled = true; };
  }, [supabaseUser, user?.user_id, user?.username, user?.display_name]);

  return { consensusCurrentYear };
}
