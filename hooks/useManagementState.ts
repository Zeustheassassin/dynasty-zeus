"use client";
import { useState, useEffect, type Dispatch, type SetStateAction } from "react";
import { supabase } from "../lib/supabaseclient";
import { logger } from "../lib/logger";
import { useDebouncedKeyedEffect } from "../lib/hooks/useDebouncedKeyedEffect";
import { useLeagueChainIndex, getLeagueChainIndex } from "./useLeagueChain";
import { rehomeLeagueRows } from "../lib/leagueChain";
import type { LeagueMgmtData, CommPaymentsData, LeagueCommitmentStatus, LeagueSafeLinks, SleeperRoster, SleeperUser } from "../lib/types";

const COMMITMENT_STATUSES: LeagueCommitmentStatus[] = ["", "staying", "on_fence", "leaving"];

const log = logger("hooks/useManagementState");

export type MgmtHubTab = "LEAGUE_MGMT" | "LEAGUESAFE" | "COMMISSIONER_TOOLS" | "BYLAWS";

export interface UseManagementStateReturn {
  mgmtHubTab: MgmtHubTab;
  setMgmtHubTab: Dispatch<SetStateAction<MgmtHubTab>>;
  leagueMgmtData: LeagueMgmtData;
  setLeagueMgmtData: Dispatch<SetStateAction<LeagueMgmtData>>;
  commPaymentsData: CommPaymentsData;
  setCommPaymentsData: Dispatch<SetStateAction<CommPaymentsData>>;
  commToolsLeagueId: string;
  setCommToolsLeagueId: Dispatch<SetStateAction<string>>;
  commToolsRosters: SleeperRoster[];
  setCommToolsRosters: Dispatch<SetStateAction<SleeperRoster[]>>;
  commToolsUsers: Record<string, SleeperUser>;
  setCommToolsUsers: Dispatch<SetStateAction<Record<string, SleeperUser>>>;
  loadingCommToolsRosters: boolean;
  setLoadingCommToolsRosters: Dispatch<SetStateAction<boolean>>;
  leagueBylaws: Record<string, string>;
  saveLeagueBylaws: (leagueId: string, text: string) => void;
  /** Each current league's LeagueSafe links by season, read through the league chain. */
  leagueSafeLinks: LeagueSafeLinks;
  /** Saves one season's link ("" clears it). Resolves false when the save failed (the edit is undone). */
  saveLeagueSafeLink: (leagueId: string, season: number, url: string) => Promise<boolean>;
}

// Everything here is saved per league, under the league id of the season it was saved in. Sleeper gives a renewed
// league a new id, so each load is read through the league chain (lib/leagueChain.ts): rows saved under any earlier
// season of a league come back under the league as it is now, the newest season's row winning. Saves go under the
// current id. The loads wait for the chain to settle and run again when it changes (a renewal picked up).
export function useManagementState(
  supabaseUser: { id: string } | null,
): UseManagementStateReturn {
  const leagueChain = useLeagueChainIndex();
  const [mgmtHubTab, setMgmtHubTab] = useState<MgmtHubTab>("LEAGUE_MGMT");
  const [leagueMgmtData, setLeagueMgmtData] = useState<LeagueMgmtData>({});
  const [commPaymentsData, setCommPaymentsData] = useState<CommPaymentsData>({});
  const [commToolsLeagueId, setCommToolsLeagueId] = useState<string>("");
  const [commToolsRosters, setCommToolsRosters] = useState<SleeperRoster[]>([]);
  const [commToolsUsers, setCommToolsUsers] = useState<Record<string, SleeperUser>>({});
  const [loadingCommToolsRosters, setLoadingCommToolsRosters] = useState(false);
  const [leagueBylaws, setLeagueBylaws] = useState<Record<string, string>>({});
  // Rows as saved, keyed by the league_id they were saved under. Tagged with
  // the account that loaded them so a sign-out or account switch never shows
  // (or copies forward) another account's links.
  const [leagueSafeStore, setLeagueSafeStore] = useState<{ userId: string; links: LeagueSafeLinks } | null>(null);
  const storedLeagueSafeLinks =
    leagueSafeStore && leagueSafeStore.userId === supabaseUser?.id ? leagueSafeStore.links : null;
  // Debounces the bylaws Supabase write so rapid typing collapses to one
  // upsert of the final text per league, instead of one per keystroke.
  const scheduleWrite = useDebouncedKeyedEffect();

  useEffect(() => {
    if (!supabaseUser?.id || !leagueChain.settled) return;

    let cancelled = false;
    /** Rows under the league they belong to now, oldest season first (the newest row is written last and wins). */
    const homed = <T extends object>(rows: T[] | null): T[] => rehomeLeagueRows(rows ?? [], getLeagueChainIndex(), { oldestFirst: true });

    // League management checkboxes
    supabase
      .from("league_management")
      .select("*")
      .eq("user_id", supabaseUser.id)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          log.error("league_management load failed", { err: error.message });
          return;
        }
        if (data && data.length > 0) {
          const map: LeagueMgmtData = {};
          homed(data as Record<string, unknown>[]).forEach((row) => {
            // Read all paid_YYYY keys dynamically so new year columns
            // added via migration are picked up without code changes.
            const paymentFields: Record<`paid_${number}`, boolean> = {};
            Object.keys(row).forEach((k) => {
              if (k.startsWith("paid_")) {
                (paymentFields as Record<string, boolean>)[k] = Boolean(row[k]);
              }
            });
            const leagueId = String(row.league_id);
            const commitmentStatus = COMMITMENT_STATUSES.includes(row.commitment_status as LeagueCommitmentStatus)
              ? (row.commitment_status as LeagueCommitmentStatus)
              : "";
            map[leagueId] = {
              ...paymentFields,
              commissioner: Boolean(row.commissioner),
              year_in_advance: Boolean(row.year_in_advance),
              picks_traded: Boolean(row.picks_traded),
              offseason_budget: Boolean(row.offseason_budget),
              amount: typeof row.amount === "string" ? row.amount : "",
              commitment_status: commitmentStatus,
            };
          });
          setLeagueMgmtData(map);
        }
      });

    // Commissioner payments
    supabase
      .from("commissioner_payments")
      .select("*")
      .eq("user_id", supabaseUser.id)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          log.error("commissioner_payments load failed", { err: error.message });
          return;
        }
        if (data && data.length > 0) {
          const map: CommPaymentsData = {};
          homed(data as Record<string, unknown>[]).forEach((row) => {
            const leagueId = String(row.league_id);
            const ownerId = String(row.owner_id);
            if (!map[leagueId]) map[leagueId] = {};
            // Read all paid_YYYY keys dynamically — matches ManagementHub's approach.
            const payments: Record<string, boolean> = {};
            Object.keys(row).forEach((k) => {
              if (k.startsWith("paid_")) payments[k] = Boolean(row[k]);
            });
            map[leagueId][ownerId] = payments;
          });
          setCommPaymentsData(map);
        }
      });

    // League bylaws/constitution text (Phase I, I3)
    supabase
      .from("league_bylaws")
      .select("league_id, content")
      .eq("user_id", supabaseUser.id)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          log.error("league_bylaws load failed", { err: error.message });
          return;
        }
        if (data && data.length > 0) {
          const map: Record<string, string> = {};
          homed(data as { league_id: string; content: string }[]).forEach((row) => { map[row.league_id] = row.content; });
          setLeagueBylaws(map);
        }
      });

    // LeagueSafe links, one row per league per season (migration 081)
    const userId = supabaseUser.id;
    supabase
      .from("leaguesafe_links")
      .select("league_id, season, url")
      .eq("user_id", userId)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          log.error("leaguesafe_links load failed", { err: error.message });
          return;
        }
        // A season's link saved under the league's own (newest) id wins even when it is "" (cleared), so a cleared
        // season doesn't come back from an earlier season's row.
        const links: LeagueSafeLinks = {};
        homed(data as { league_id: string; season: number; url: string | null }[]).forEach((row) => {
          (links[row.league_id] ??= {})[row.season] = row.url ?? "";
        });
        setLeagueSafeStore({ userId, links });
      });

    return () => { cancelled = true; };
  }, [supabaseUser?.id, leagueChain.key, leagueChain.settled]);

  // The links as loaded: already keyed by the league as it is now. (Until R4 a league read its links one season
  // back through previous_league_id and copied them forward; the chain reads every season and nothing is copied.)
  const leagueSafeLinks: LeagueSafeLinks = storedLeagueSafeLinks ?? {};

  const saveLeagueSafeLink = async (leagueId: string, season: number, url: string): Promise<boolean> => {
    if (!supabaseUser) return false;
    const userId = supabaseUser.id;
    const setSeason = (value: string | undefined) =>
      setLeagueSafeStore((prev) => {
        const links = prev && prev.userId === userId ? { ...prev.links } : {};
        const seasons = { ...(links[leagueId] ?? {}) };
        if (value === undefined) delete seasons[season];
        else seasons[season] = value;
        links[leagueId] = seasons;
        return { userId, links };
      });
    const previous = storedLeagueSafeLinks?.[leagueId]?.[season];
    setSeason(url);
    const { error } = await supabase.from("leaguesafe_links").upsert(
      { user_id: userId, league_id: leagueId, season, url, updated_at: new Date().toISOString() },
      { onConflict: "user_id,league_id,season" },
    );
    if (error) {
      log.error("leaguesafe_links upsert failed", { err: error.message });
      setSeason(previous);
      return false;
    }
    return true;
  };

  const saveLeagueBylaws = (leagueId: string, text: string) => {
    setLeagueBylaws((prev) => ({ ...prev, [leagueId]: text }));
    if (!supabaseUser) return;
    scheduleWrite(`league_bylaws:${supabaseUser.id}:${leagueId}`, () => {
      supabase.from("league_bylaws").upsert(
        { user_id: supabaseUser.id, league_id: leagueId, content: text, updated_at: new Date().toISOString() },
        { onConflict: "user_id,league_id" }
      ).then(({ error }) => {
        if (error) log.error("league_bylaws upsert failed", { err: error.message });
      });
    });
  };

  return {
    mgmtHubTab,
    setMgmtHubTab,
    leagueMgmtData,
    setLeagueMgmtData,
    commPaymentsData,
    setCommPaymentsData,
    commToolsLeagueId,
    setCommToolsLeagueId,
    commToolsRosters,
    setCommToolsRosters,
    commToolsUsers,
    setCommToolsUsers,
    loadingCommToolsRosters,
    setLoadingCommToolsRosters,
    leagueBylaws,
    saveLeagueBylaws,
    leagueSafeLinks,
    saveLeagueSafeLink,
  };
}
