"use client";
import { useState, useEffect, useCallback, useRef, type Dispatch, type SetStateAction } from "react";
import type { User as SupabaseUser } from "@supabase/auth-js";
import { supabase } from "../../lib/supabaseclient";
import { logger } from "../../lib/logger";
import { getLocalStorageItem, setLocalStorageItem } from "@/lib/hooks/useLocalStorage";
import { getLeagueChainIndex } from "@/hooks/useLeagueChain";
import { chainLeagueIds } from "@/lib/leagueChain";
import { addDays, DIRECTION_LANE_DAYS, TRADE_DISCARD_DAYS } from "@/lib/helpers/dispositions";
import { lineupWeekKey } from "@/lib/helpers/lineupAvailability";
import { normalizeStances, STANCE_KIND_PREFIX, STANCE_LEAGUE, stanceKind, stanceUntil, type PlayerStances, type Stance } from "@/lib/helpers/generator/stances";
import { OWNER_HOLD_KIND_PREFIX, ownerHoldKey, ownerHoldKind, ownerHoldUntil, type OwnerHold, type OwnerHolds } from "@/lib/helpers/generator/holds";
import type {
  LeagueExpiringBlocks,
  LineupAvailabilityOverride,
  LineupAvailabilityOverrides,
} from "@/lib/types";

const log = logger("app/hooks/usePlayerAnnotations");

/** Owners the user leaves out of trade suggestions, saved to the account (site revamp R6; this device only before):
 *  finder_temp_blocks rows with league "ALL", this kind and the owner's Sleeper user id. They don't expire. */
export const IGNORE_OWNER_KIND = "IGNORE_OWNER";
const IGNORE_OWNER_UNTIL = "2999-12-31T00:00:00.000Z";
/** Set once this device's list has been matched with the account's, so a list emptied on another device isn't
 *  uploaded again from here. */
const IGNORED_OWNERS_SYNCED_KEY = "ignoredOwnerIdsSynced_v1";

// League notes, player notes and the player profile panel retired with the site revamp's R3 (2026-12-02); their
// tables (league_notes, player_notes) were dropped in R18 (migration 131).
export function usePlayerAnnotations(supabaseUser: SupabaseUser | null) {
  const [ignoredOwnerIds, setIgnoredOwnerIds] = useState<string[]>(() =>
    getLocalStorageItem<string[]>("ignoredOwnerIds", [])
  );
  // Offers discarded on the Trade Finder's board (finder_temp_blocks, kind TRADE_DISCARD): leagueId -> the offer's
  // key (tradeBoard.ts tradeFingerprint) -> ISO expires_at.
  const [discardedTrades, setDiscardedTrades] = useState<LeagueExpiringBlocks>(() =>
    getLocalStorageItem<LeagueExpiringBlocks>("discardedFinderTrades_v1", {})
  );
  // The user's stance on a player, the same in every league (Want / Avoid / Lower than market / the holds;
  // finder_temp_blocks league_id "ALL", kind STANCE_<stance>): player id -> stance + when it stops applying. See
  // stances.ts. A device's copy saved before 2026-12-05 is read with Keep as Want, Selling and Job at risk as Avoid.
  const [playerStances, setPlayerStances] = useState<PlayerStances>(() =>
    normalizeStances(getLocalStorageItem<PlayerStances>("playerStances_v1", {}))
  );
  // Each owner's hold on one of his players, league by league (finder_temp_blocks kind OWNER_HOLD_<hold>, block_key
  // "<roster>:<player>"): leagueId -> that key -> the hold and when it stops applying. See holds.ts.
  const [ownerHolds, setOwnerHolds] = useState<OwnerHolds>(() =>
    getLocalStorageItem<OwnerHolds>("ownerHolds_v1", {})
  );
  // The user's own call on a league's direction (kind DIRECTION_LANE): leagueId -> lane -> ISO expires_at.
  const [directionLanes, setDirectionLanes] = useState<LeagueExpiringBlocks>(() =>
    getLocalStorageItem<LeagueExpiringBlocks>("directionLanes_v1", {})
  );
  // The user's per-week Out/In calls for the Lineup Coach, in every league
  // (lineup_availability_overrides). See LineupAvailabilityOverrides in lib/types.ts.
  const [lineupAvailabilityOverrides, setLineupAvailabilityOverrides] = useState<LineupAvailabilityOverrides>(() =>
    getLocalStorageItem<LineupAvailabilityOverrides>("lineupAvailability_v1", {})
  );

  // Ref so useCallback closures always read the latest supabaseUser without stale captures
  const supabaseUserRef = useRef<SupabaseUser | null>(null);
  useEffect(() => { supabaseUserRef.current = supabaseUser; }, [supabaseUser]);

  const toggleIgnoredOwner = useCallback((ownerId: string) => {
    const sbUser = supabaseUserRef.current;
    setIgnoredOwnerIds(prev => {
      const ignoring = !prev.includes(ownerId);
      const next = ignoring ? [...prev, ownerId] : prev.filter(id => id !== ownerId);
      setLocalStorageItem("ignoredOwnerIds", next);
      if (sbUser) {
        const done = ({ error }: { error: { message: string } | null }) => { if (error) log.error("ignored owner save failed", { err: error.message }); };
        const failed = (err: unknown) => log.error("ignored owner save failed", { err: String(err) });
        if (ignoring) {
          supabase.from("finder_temp_blocks")
            .upsert({ user_id: sbUser.id, league_id: STANCE_LEAGUE, kind: IGNORE_OWNER_KIND, block_key: ownerId, expires_at: IGNORE_OWNER_UNTIL },
                    { onConflict: "user_id,league_id,kind,block_key" })
            .then(done, failed);
        } else {
          supabase.from("finder_temp_blocks").delete()
            .eq("user_id", sbUser.id).eq("league_id", STANCE_LEAGUE).eq("kind", IGNORE_OWNER_KIND).eq("block_key", ownerId)
            .then(done, failed);
        }
      }
      return next;
    });
  }, []);

  /** The account's ignored owners, read with the other finder_temp_blocks rows. The account's list replaces this
   *  device's, except the first time a device with a list of its own meets an account with none: that list is saved
   *  to the account (it was kept on the device only until R6). */
  const syncIgnoredOwners = useCallback((savedIds: readonly string[]) => {
    const sbUser = supabaseUserRef.current;
    const synced = getLocalStorageItem<boolean>(IGNORED_OWNERS_SYNCED_KEY, false);
    setIgnoredOwnerIds((prev) => {
      if (savedIds.length === 0 && !synced && prev.length > 0 && sbUser) {
        supabase.from("finder_temp_blocks")
          .upsert(prev.map((ownerId) => ({ user_id: sbUser.id, league_id: STANCE_LEAGUE, kind: IGNORE_OWNER_KIND, block_key: ownerId, expires_at: IGNORE_OWNER_UNTIL })),
                  { onConflict: "user_id,league_id,kind,block_key" })
          .then(({ error }) => {
            if (error) { log.error("ignored owners first save failed", { err: error.message }); return; }
            setLocalStorageItem(IGNORED_OWNERS_SYNCED_KEY, true);
          }, (err: unknown) => log.error("ignored owners first save failed", { err: String(err) }));
        return prev;
      }
      setLocalStorageItem(IGNORED_OWNERS_SYNCED_KEY, true);
      const next = [...new Set(savedIds)];
      if (next.length === prev.length && next.every((id) => prev.includes(id))) return prev;
      setLocalStorageItem("ignoredOwnerIds", next);
      return next;
    });
  }, []);

  // Write path for a league-keyed finder_temp_blocks kind: updates the local-state map (+ its localStorage
  // mirror) and fires the matching Supabase upsert/delete. expiresAt === null clears the block entirely.
  const setFinderTempBlock = useCallback((
    kind: "TRADE_DISCARD",
    storageKey: string,
    setMap: Dispatch<SetStateAction<LeagueExpiringBlocks>>,
    leagueId: string,
    blockKey: string,
    expiresAt: string | null,
  ) => {
    const sbUser = supabaseUserRef.current;
    setMap((prev) => {
      const leagueMap = prev[leagueId] ?? {};
      const updatedLeague = { ...leagueMap };
      if (expiresAt === null) delete updatedLeague[blockKey];
      else updatedLeague[blockKey] = expiresAt;
      const updated = { ...prev, [leagueId]: updatedLeague };
      setLocalStorageItem(storageKey, updated);
      if (sbUser) {
        if (expiresAt === null) {
          // Every season of the league: the row may sit under the id it had before a renewal.
          supabase.from("finder_temp_blocks").delete()
            .eq("user_id", sbUser.id).in("league_id", chainLeagueIds(getLeagueChainIndex(), leagueId)).eq("kind", kind).eq("block_key", blockKey)
            .then(() => {}, (err: unknown) => log.error("finder_temp_blocks delete failed", { err: String(err) }));
        } else {
          supabase.from("finder_temp_blocks")
            .upsert({ user_id: sbUser.id, league_id: leagueId, kind, block_key: blockKey, expires_at: expiresAt },
                    { onConflict: "user_id,league_id,kind,block_key" })
            .then(() => {}, (err: unknown) => log.error("finder_temp_blocks upsert failed", { err: String(err) }));
        }
      }
      return updated;
    });
  }, []);

  // Dismisses one specific Finder-suggested trade (exact give/receive/opponent
  // combination, keyed by its fingerprint) for a fixed window — not user-configurable.
  // `days`: how long it stays away when that isn't a discard's two weeks (an offer the user called senseless).
  const discardFinderTrade = useCallback((leagueId: string, fingerprint: string, days: number = TRADE_DISCARD_DAYS) => {
    setFinderTempBlock(
      "TRADE_DISCARD", "discardedFinderTrades_v1", setDiscardedTrades,
      leagueId, fingerprint, addDays(days),
    );
  }, [setFinderTempBlock]);

  // Sets (or clears, when stance is null) the user's stance on a player for every league. One stance per player:
  // his earlier rows are removed first, then the new one saved.
  const setPlayerStance = useCallback((playerId: string, stance: Stance | null) => {
    const sbUser = supabaseUserRef.current;
    const until = stance ? stanceUntil(stance) : null;
    setPlayerStances((prev) => {
      const updated = { ...prev };
      if (stance && until) updated[playerId] = { stance, until };
      else delete updated[playerId];
      setLocalStorageItem("playerStances_v1", updated);
      return updated;
    });
    if (!sbUser) return;
    supabase.from("finder_temp_blocks").delete()
      .eq("user_id", sbUser.id).eq("league_id", STANCE_LEAGUE).like("kind", `${STANCE_KIND_PREFIX}%`).eq("block_key", playerId)
      .then(({ error }) => {
        if (error) { log.error("player stance clear failed", { err: error.message }); return; }
        if (!stance || !until) return;
        return supabase.from("finder_temp_blocks")
          .upsert({ user_id: sbUser.id, league_id: STANCE_LEAGUE, kind: stanceKind(stance), block_key: playerId, expires_at: until },
                  { onConflict: "user_id,league_id,kind,block_key" })
          .then(({ error: saveError }) => { if (saveError) log.error("player stance save failed", { err: saveError.message }); });
      })
      .then(() => {}, (err: unknown) => log.error("player stance save failed", { err: String(err) }));
  }, []);

  // Sets (or clears, when hold is null) an owner's hold on one of his players in a league: the Finder doesn't ask him
  // for that player while it holds (holds.ts). One hold per player: the earlier row is removed first, under every
  // season of the league, then the new one saved. `lastWeek`: the league's last fantasy week (a "this season" hold
  // ends with its playoffs).
  const setOwnerHold = useCallback((leagueId: string, rosterId: number, playerId: string, hold: OwnerHold | null, lastWeek?: number) => {
    const sbUser = supabaseUserRef.current;
    const key = ownerHoldKey(rosterId, playerId);
    const until = hold ? ownerHoldUntil(hold, Date.now(), lastWeek) : null;
    setOwnerHolds((prev) => {
      const league = { ...(prev[leagueId] ?? {}) };
      if (hold && until) league[key] = { hold, until };
      else delete league[key];
      const updated = { ...prev, [leagueId]: league };
      setLocalStorageItem("ownerHolds_v1", updated);
      return updated;
    });
    if (!sbUser) return;
    supabase.from("finder_temp_blocks").delete()
      .eq("user_id", sbUser.id).in("league_id", chainLeagueIds(getLeagueChainIndex(), leagueId)).like("kind", `${OWNER_HOLD_KIND_PREFIX}%`).eq("block_key", key)
      .then(({ error }) => {
        if (error) { log.error("owner hold clear failed", { err: error.message }); return; }
        if (!hold || !until) return;
        return supabase.from("finder_temp_blocks")
          .upsert({ user_id: sbUser.id, league_id: leagueId, kind: ownerHoldKind(hold), block_key: key, expires_at: until },
                  { onConflict: "user_id,league_id,kind,block_key" })
          .then(({ error: saveError }) => { if (saveError) log.error("owner hold save failed", { err: saveError.message }); });
      })
      .then(() => {}, (err: unknown) => log.error("owner hold save failed", { err: String(err) }));
  }, []);

  // Sets the lane the user wants for a league for DIRECTION_LANE_DAYS (null: back to the app's own read). One lane
  // per league: the league's earlier choice is removed first, then the new one saved.
  const setDirectionLane = useCallback((leagueId: string, lane: string | null) => {
    const sbUser = supabaseUserRef.current;
    const until = lane ? addDays(DIRECTION_LANE_DAYS) : null;
    setDirectionLanes((prev) => {
      const updated = { ...prev, [leagueId]: lane && until ? { [lane]: until } : {} };
      setLocalStorageItem("directionLanes_v1", updated);
      return updated;
    });
    if (!sbUser) return;
    // Every season of the league: a lane chosen before a renewal sits under last season's id.
    supabase.from("finder_temp_blocks").delete()
      .eq("user_id", sbUser.id).in("league_id", chainLeagueIds(getLeagueChainIndex(), leagueId)).eq("kind", "DIRECTION_LANE")
      .then(({ error }) => {
        if (error) { log.error("direction lane clear failed", { err: error.message }); return; }
        if (!lane || !until) return;
        return supabase.from("finder_temp_blocks")
          .upsert({ user_id: sbUser.id, league_id: leagueId, kind: "DIRECTION_LANE", block_key: lane, expires_at: until },
                  { onConflict: "user_id,league_id,kind,block_key" })
          .then(({ error: saveError }) => { if (saveError) log.error("direction lane save failed", { err: saveError.message }); });
      })
      .then(() => {}, (err: unknown) => log.error("direction lane save failed", { err: String(err) }));
  }, []);

  // Sets (or clears, when value is null) the user's call on a player for one
  // NFL week. Only that week's entries are kept locally — older weeks no
  // longer apply to anything.
  const setLineupAvailabilityOverride = useCallback((
    season: string,
    week: number,
    playerId: string,
    value: LineupAvailabilityOverride | null,
  ) => {
    const sbUser = supabaseUserRef.current;
    const weekKey = lineupWeekKey(season, week);
    setLineupAvailabilityOverrides((prev) => {
      const weekMap = { ...(prev[weekKey] ?? {}) };
      if (value === null) delete weekMap[playerId];
      else weekMap[playerId] = value;
      const updated = { [weekKey]: weekMap };
      setLocalStorageItem("lineupAvailability_v1", updated);
      return updated;
    });
    if (sbUser) {
      const seasonNum = Number(season);
      if (value === null) {
        supabase.from("lineup_availability_overrides").delete()
          .eq("user_id", sbUser.id).eq("player_id", playerId).eq("season", seasonNum).eq("week", week)
          .then(
            ({ error }) => { if (error) log.error("lineup_availability_overrides delete failed", { err: error.message }); },
            (err: unknown) => log.error("lineup_availability_overrides delete failed", { err: String(err) }),
          );
      } else {
        supabase.from("lineup_availability_overrides")
          .upsert({ user_id: sbUser.id, player_id: playerId, season: seasonNum, week, availability: value },
                  { onConflict: "user_id,player_id,season,week" })
          .then(
            ({ error }) => { if (error) log.error("lineup_availability_overrides upsert failed", { err: error.message }); },
            (err: unknown) => log.error("lineup_availability_overrides upsert failed", { err: String(err) }),
          );
      }
    }
  }, []);

  return {
    ignoredOwnerIds,
    toggleIgnoredOwner,
    syncIgnoredOwners,
    discardedTrades,
    setDiscardedTrades,
    discardFinderTrade,
    directionLanes,
    setDirectionLanes,
    setDirectionLane,
    playerStances,
    setPlayerStances,
    setPlayerStance,
    ownerHolds,
    setOwnerHolds,
    setOwnerHold,
    lineupAvailabilityOverrides,
    setLineupAvailabilityOverrides,
    setLineupAvailabilityOverride,
  };
}
