"use client";
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { supabase } from "../lib/supabaseclient";
import { logger } from "../lib/logger";
import { useDebouncedKeyedEffect } from "../lib/hooks/useDebouncedKeyedEffect";
import { useLeagueChainIndex, getLeagueChainIndex } from "./useLeagueChain";
import { rehomeLeagueRows } from "../lib/leagueChain";
import {
  SELF_OWNER, leagueOfChain, ownerKey, paidBookFromLegacy, paidBookFromRows, paidFields,
  type LegacyPaidRow, type PaidBook, type PaymentRow,
} from "../lib/helpers/money/dues";
import { cleanPayoutMarks, cleanPayoutRules, parseMoney, type PayoutMark, type PayoutMarks, type PayoutRule } from "../lib/helpers/money/payouts";
import type { LeagueMgmtData, LeagueMgmtRow, LeagueCommitmentStatus, LeagueSafeLinks } from "../lib/types";

const COMMITMENT_STATUSES: LeagueCommitmentStatus[] = ["", "staying", "on_fence", "leaving"];

const log = logger("hooks/useManagementState");

// The Management screen's tabs live with the address bar (lib/siteNav.ts), which must not load the database client.
export { MGMT_HUB_TABS, type MgmtHubTab } from "../lib/siteNav";

/** A league's switches and facts on the Management screen (league_management, less its old paid_<year> columns). */
export interface LeagueSettings {
  commissioner: boolean;
  year_in_advance: boolean;
  picks_traded: boolean;
  offseason_budget: boolean;
  amount: string;
  commitment_status: LeagueCommitmentStatus;
}

/**
 * A league the Management screen has never saved: every switch off, except that trading a 1st or 2nd is taken to
 * mean paying that season, as the Trade Finder already assumes for a league with no row (lib/helpers/generator/
 * leagueDues.ts: the user's "we generally have to pay for years that picks are traded from").
 */
export const DEFAULT_LEAGUE_SETTINGS: LeagueSettings = {
  commissioner: false, year_in_advance: false, picks_traded: true, offseason_budget: false, amount: "", commitment_status: "",
};

export interface LeaguePayoutRules { rules: PayoutRule[]; notes: string }
export interface SeasonMoney { winnings: number | null; payouts: PayoutMarks }
/** league → season → that season's winnings and payouts sent. */
export type SeasonMoneyBook = Record<string, Record<number, SeasonMoney>>;

/**
 * Where the payments are read from:
 *   loading   not read yet
 *   ready     league_payments (migration 128): payments, payout rules and winnings can be edited
 *   legacy    the table isn't there yet: the old paid_<year> columns, read-only
 *   failed    the read failed for another reason: the old columns, read-only, until the next load
 */
export type PaymentsStatus = "loading" | "ready" | "legacy" | "failed";

export interface UseManagementStateReturn {
  /** Each league's saved row with its own dues as paid_<year> keys (the Trade Finder and the badges read them). */
  leagueMgmtData: LeagueMgmtData;
  /** Who has paid what, by league, owner and season (lib/helpers/money/dues.ts). */
  paidBook: PaidBook;
  paymentsStatus: PaymentsStatus;
  payoutRules: Record<string, LeaguePayoutRules>;
  seasonMoney: SeasonMoneyBook;
  /** Save one or more of a league's switches. Resolves false when the save failed (the edit is undone). */
  saveLeagueSettings: (leagueId: string, patch: Partial<LeagueSettings>) => Promise<boolean>;
  /** Mark a season paid or not for owners of a league (Sleeper user ids; the account's own id or "me" = its own dues). */
  setPaid: (leagueId: string, ownerIds: readonly string[], season: number, paid: boolean) => Promise<boolean>;
  savePayoutRules: (leagueId: string, next: LeaguePayoutRules) => Promise<boolean>;
  /** A season's winnings (null clears them). */
  saveWinnings: (leagueId: string, season: number, winnings: number | null) => Promise<boolean>;
  /** Who one payout went to and whether it was sent. */
  savePayoutMark: (leagueId: string, season: number, ruleId: string, mark: PayoutMark) => Promise<boolean>;
  leagueBylaws: Record<string, string>;
  saveLeagueBylaws: (leagueId: string, text: string) => void;
  /** Each current league's LeagueSafe links by season, read through the league chain. */
  leagueSafeLinks: LeagueSafeLinks;
  /** Saves one season's link ("" clears it). Resolves false when the save failed (the edit is undone). */
  saveLeagueSafeLink: (leagueId: string, season: number, url: string) => Promise<boolean>;
}

interface Store {
  userId: string;
  settings: Record<string, LeagueSettings>;
  /** The old rows as saved, for the paid years of an account without league_payments. */
  legacyMgmt: LegacyPaidRow[];
  legacyComm: LegacyPaidRow[];
  status: PaymentsStatus;
  book: PaidBook;
  rules: Record<string, LeaguePayoutRules>;
  seasons: SeasonMoneyBook;
  bylaws: Record<string, string>;
  links: LeagueSafeLinks;
}

const NO_RULES: Record<string, LeaguePayoutRules> = {};
const NO_SEASONS: SeasonMoneyBook = {};
const NO_BYLAWS: Record<string, string> = {};
const NO_LINKS: LeagueSafeLinks = {};
const NO_SETTINGS: Record<string, LeagueSettings> = {};

/** PostgREST's answers for a table that doesn't exist (yet). */
const isMissingTable = (error: { code?: string; message?: string } | null) =>
  !!error && (error.code === "PGRST205" || error.code === "42P01" || /could not find the table|does not exist/i.test(error.message ?? ""));

const PAGE = 1000;

function settingsOf(row: Record<string, unknown>): LeagueSettings {
  return {
    commissioner: Boolean(row.commissioner),
    year_in_advance: Boolean(row.year_in_advance),
    picks_traded: Boolean(row.picks_traded),
    offseason_budget: Boolean(row.offseason_budget),
    amount: typeof row.amount === "string" ? row.amount : "",
    commitment_status: COMMITMENT_STATUSES.includes(row.commitment_status as LeagueCommitmentStatus) ? (row.commitment_status as LeagueCommitmentStatus) : "",
  };
}

/** The lasting id a league's new rows are saved under; null until its chain has been walked to its first season. */
const chainIdOf = (leagueId: string): string | null => getLeagueChainIndex().leagues.get(leagueId)?.chainId ?? null;

// Everything here is saved per league. The older tables (league_management, league_bylaws, leaguesafe_links) are
// keyed by the league id of the season a row was saved in: Sleeper gives a renewed league a new id, so each load is
// read through the league chain (lib/leagueChain.ts): rows saved under any earlier season of a league come back
// under the league as it is now, the newest season's row winning, and saves go under the current id. The tables
// added in R11 (league_payments, league_money, league_season_money) store the league's chain id, so their rows
// never need re-homing: a chain id names the league whatever season it is in. The loads wait for the chain to
// settle and run again when it changes (a renewal picked up).
export function useManagementState(
  supabaseUser: { id: string } | null,
  /** The account's own Sleeper user id: its dues are kept under "me", whichever screen ticks them. */
  mySleeperId: string | null = null,
): UseManagementStateReturn {
  const leagueChain = useLeagueChainIndex();
  const [store, setStore] = useState<Store | null>(null);
  const userId = supabaseUser?.id ?? null;
  // Another account's rows are never shown: a sign-out or switch reads as empty until the new load lands.
  const current = store && store.userId === userId ? store : null;
  const scheduleWrite = useDebouncedKeyedEffect();
  const mySleeperIdRef = useRef(mySleeperId);
  useEffect(() => { mySleeperIdRef.current = mySleeperId; });

  // The store as it stands this instant. Every save reads and writes it here first, then hands it to React, so
  // two saves made before a render (a quick double tap, Mark all) each build on the other and what is sent to the
  // database is what the screen will show.
  const storeRef = useRef<Store | null>(null);
  const commit = useCallback((next: Store) => { storeRef.current = next; setStore(next); }, []);
  /** The account's store right now, or null when it isn't loaded (or belongs to another account). */
  const live = useCallback((uid: string): Store | null => {
    const s = storeRef.current;
    return s && s.userId === uid ? s : null;
  }, []);

  useEffect(() => {
    if (!userId || !leagueChain.settled) return;
    let cancelled = false;
    const index = getLeagueChainIndex();
    /** Rows under the league they belong to now, oldest season first (the newest row is written last and wins). */
    const homed = <T extends object>(rows: T[] | null): T[] => rehomeLeagueRows(rows ?? [], index, { oldestFirst: true });

    const loadPayments = async (): Promise<{ status: PaymentsStatus; rows: PaymentRow[] }> => {
      const rows: PaymentRow[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase.from("league_payments")
          .select("chain_id, season, owner_id, paid, updated_at").eq("user_id", userId)
          .order("chain_id").order("season").order("owner_id").range(from, from + PAGE - 1);
        if (error) {
          if (isMissingTable(error)) return { status: "legacy", rows: [] };
          log.error("league_payments load failed", { err: error.message });
          return { status: "failed", rows: [] };
        }
        rows.push(...((data ?? []) as PaymentRow[]));
        if (!data || data.length < PAGE) return { status: "ready", rows };
      }
    };

    void Promise.all([
      supabase.from("league_management").select("*").eq("user_id", userId),
      supabase.from("commissioner_payments").select("*").eq("user_id", userId),
      supabase.from("league_bylaws").select("league_id, content").eq("user_id", userId),
      supabase.from("leaguesafe_links").select("league_id, season, url").eq("user_id", userId),
      loadPayments(),
      supabase.from("league_money").select("chain_id, payout_rules, payout_notes").eq("user_id", userId),
      supabase.from("league_season_money").select("chain_id, season, winnings, payouts").eq("user_id", userId),
    ]).then(([mgmt, comm, bylawRows, linkRows, payments, ruleRows, seasonRows]) => {
      if (cancelled) return;
      const settings: Record<string, LeagueSettings> = {};
      const bylaws: Record<string, string> = {};
      const links: LeagueSafeLinks = {};
      const rules: Record<string, LeaguePayoutRules> = {};
      const seasons: SeasonMoneyBook = {};

      if (mgmt.error) log.error("league_management load failed", { err: mgmt.error.message });
      const legacyMgmt = (mgmt.data ?? []) as LegacyPaidRow[];
      for (const row of homed(legacyMgmt)) settings[String(row.league_id)] = settingsOf(row);

      // The old per-owner columns: only an account without league_payments still reads them.
      if (comm.error) log.error("commissioner_payments load failed", { err: comm.error.message });
      const legacyComm = (comm.data ?? []) as LegacyPaidRow[];

      if (bylawRows.error) log.error("league_bylaws load failed", { err: bylawRows.error.message });
      for (const row of homed(bylawRows.data as { league_id: string; content: string }[] | null)) bylaws[row.league_id] = row.content;

      // A season's link saved under the league's own (newest) id wins even when it is "" (cleared), so a cleared
      // season doesn't come back from an earlier season's row.
      if (linkRows.error) log.error("leaguesafe_links load failed", { err: linkRows.error.message });
      for (const row of homed(linkRows.data as { league_id: string; season: number; url: string | null }[] | null)) {
        (links[row.league_id] ??= {})[row.season] = row.url ?? "";
      }

      // Payout rules and winnings arrive with the same migration; without it they are simply empty.
      if (ruleRows.error && !isMissingTable(ruleRows.error)) log.error("league_money load failed", { err: ruleRows.error.message });
      for (const row of (ruleRows.data ?? []) as { chain_id: string; payout_rules: unknown; payout_notes: string | null }[]) {
        rules[leagueOfChain(index, String(row.chain_id))] = { rules: cleanPayoutRules(row.payout_rules), notes: row.payout_notes ?? "" };
      }
      if (seasonRows.error && !isMissingTable(seasonRows.error)) log.error("league_season_money load failed", { err: seasonRows.error.message });
      for (const row of (seasonRows.data ?? []) as { chain_id: string; season: number; winnings: number | string | null; payouts: unknown }[]) {
        const season = Number(row.season);
        if (!Number.isInteger(season)) continue;
        (seasons[leagueOfChain(index, String(row.chain_id))] ??= {})[season] = {
          winnings: row.winnings == null ? null : parseMoney(row.winnings),
          payouts: cleanPayoutMarks(row.payouts),
        };
      }
      commit({
        userId, settings, legacyMgmt, legacyComm, status: payments.status,
        book: paidBookFromRows(payments.rows, index), rules, seasons, bylaws, links,
      });
    });

    return () => { cancelled = true; };
  }, [userId, leagueChain.key, leagueChain.settled, commit]);

  // ── What the screens read ──
  const status: PaymentsStatus = current?.status ?? "loading";
  const paidBook = useMemo((): PaidBook => {
    if (!current) return {};
    if (current.status === "ready") return current.book;
    // No league_payments yet: the old columns, re-homed through the chain as it stands.
    return paidBookFromLegacy(current.legacyMgmt, current.legacyComm, leagueChain, mySleeperId);
  }, [current, mySleeperId, leagueChain]);

  const settings = current?.settings ?? NO_SETTINGS;
  const leagueMgmtData = useMemo((): LeagueMgmtData => {
    const out: LeagueMgmtData = {};
    for (const [leagueId, row] of Object.entries(settings)) {
      out[leagueId] = { ...paidFields(paidBook[leagueId]?.[SELF_OWNER]), ...row } as LeagueMgmtRow;
    }
    return out;
  }, [settings, paidBook]);

  // ── Saves ──
  // Each save changes the store first (the screen follows at once), writes, and on a failed write puts back
  // only what it changed, leaving anything saved meanwhile alone.
  const saveLeagueSettings = useCallback(async (leagueId: string, change: Partial<LeagueSettings>): Promise<boolean> => {
    const prev = userId ? live(userId) : null;
    if (!userId || !prev) return false;
    const before = prev.settings[leagueId];
    const after: LeagueSettings = { ...(before ?? DEFAULT_LEAGUE_SETTINGS), ...change };
    commit({ ...prev, settings: { ...prev.settings, [leagueId]: after } });
    // The row is written whole, but never its old paid_<year> columns: those stay as they were.
    const { error } = await supabase.from("league_management").upsert(
      { user_id: userId, league_id: leagueId, ...after, updated_at: new Date().toISOString() },
      { onConflict: "user_id,league_id" },
    );
    if (!error) return true;
    log.error("league_management upsert failed", { err: error.message });
    const now = live(userId);
    if (now) {
      const undone = { ...now.settings };
      const row = { ...(undone[leagueId] ?? after) };
      for (const key of Object.keys(change) as (keyof LeagueSettings)[]) {
        (row as Record<string, unknown>)[key] = (before ?? DEFAULT_LEAGUE_SETTINGS)[key];
      }
      if (before) undone[leagueId] = row; else delete undone[leagueId];
      commit({ ...now, settings: undone });
    }
    return false;
  }, [userId, live, commit]);

  const setPaid = useCallback(async (leagueId: string, ownerIds: readonly string[], season: number, paid: boolean): Promise<boolean> => {
    const prev = userId ? live(userId) : null;
    if (!userId || !prev || prev.status !== "ready" || !Number.isInteger(season) || ownerIds.length === 0) return false;
    const chainId = chainIdOf(leagueId);
    if (!chainId) { log.warn("payment not saved: the league's chain isn't known yet", { leagueId }); return false; }
    const keys = [...new Set(ownerIds.map((id) => ownerKey(id, mySleeperIdRef.current)))];
    const previous = new Map<string, boolean | undefined>();
    const league = { ...(prev.book[leagueId] ?? {}) };
    for (const key of keys) {
      previous.set(key, league[key]?.[season]);
      league[key] = { ...(league[key] ?? {}), [season]: paid };
    }
    commit({ ...prev, book: { ...prev.book, [leagueId]: league } });
    const at = new Date().toISOString();
    const { error } = await supabase.from("league_payments").upsert(
      keys.map((owner_id) => ({ user_id: userId, chain_id: chainId, season, owner_id, paid, updated_at: at })),
      { onConflict: "user_id,chain_id,season,owner_id" },
    );
    if (!error) return true;
    log.error("league_payments upsert failed", { err: error.message });
    const now = live(userId);
    if (now) {
      const undone = { ...(now.book[leagueId] ?? {}) };
      for (const key of keys) {
        const seasons = { ...(undone[key] ?? {}) };
        // Only where this save's value still stands: a later tick of the same box is left alone.
        if (seasons[season] !== paid) continue;
        const was = previous.get(key);
        if (was === undefined) delete seasons[season]; else seasons[season] = was;
        undone[key] = seasons;
      }
      commit({ ...now, book: { ...now.book, [leagueId]: undone } });
    }
    return false;
  }, [userId, live, commit]);

  const savePayoutRules = useCallback(async (leagueId: string, next: LeaguePayoutRules): Promise<boolean> => {
    const prev = userId ? live(userId) : null;
    if (!userId || !prev || prev.status !== "ready") return false;
    const chainId = chainIdOf(leagueId);
    if (!chainId) return false;
    const clean: LeaguePayoutRules = { rules: cleanPayoutRules(next.rules), notes: next.notes.slice(0, 4000) };
    const before = prev.rules[leagueId];
    commit({ ...prev, rules: { ...prev.rules, [leagueId]: clean } });
    const { error } = await supabase.from("league_money").upsert(
      { user_id: userId, chain_id: chainId, payout_rules: clean.rules, payout_notes: clean.notes, updated_at: new Date().toISOString() },
      { onConflict: "user_id,chain_id" },
    );
    if (!error) return true;
    log.error("league_money upsert failed", { err: error.message });
    const now = live(userId);
    if (now && now.rules[leagueId] === clean) {
      const undone = { ...now.rules };
      if (before) undone[leagueId] = before; else delete undone[leagueId];
      commit({ ...now, rules: undone });
    }
    return false;
  }, [userId, live, commit]);

  /** One column of a league-season's row (winnings or payouts): the other column is left as saved. */
  const saveSeasonMoney = useCallback(async <K extends keyof SeasonMoney>(
    leagueId: string, season: number, column: K, value: SeasonMoney[K],
  ): Promise<boolean> => {
    const prev = userId ? live(userId) : null;
    if (!userId || !prev || prev.status !== "ready" || !Number.isInteger(season)) return false;
    const chainId = chainIdOf(leagueId);
    if (!chainId) return false;
    const before = prev.seasons[leagueId]?.[season];
    const row: SeasonMoney = { ...(before ?? { winnings: null, payouts: {} }), [column]: value };
    commit({ ...prev, seasons: { ...prev.seasons, [leagueId]: { ...(prev.seasons[leagueId] ?? {}), [season]: row } } });
    const { error } = await supabase.from("league_season_money").upsert(
      { user_id: userId, chain_id: chainId, season, [column]: value, updated_at: new Date().toISOString() },
      { onConflict: "user_id,chain_id,season" },
    );
    if (!error) return true;
    log.error("league_season_money upsert failed", { err: error.message });
    const now = live(userId);
    const standing = now?.seasons[leagueId]?.[season];
    if (now && standing && standing[column] === value) {
      const fallback: SeasonMoney = { winnings: null, payouts: {} };
      const undone: SeasonMoney = { ...standing, [column]: (before ?? fallback)[column] };
      commit({ ...now, seasons: { ...now.seasons, [leagueId]: { ...(now.seasons[leagueId] ?? {}), [season]: undone } } });
    }
    return false;
  }, [userId, live, commit]);

  const saveWinnings = useCallback((leagueId: string, season: number, winnings: number | null) => (
    saveSeasonMoney(leagueId, season, "winnings", winnings)
  ), [saveSeasonMoney]);

  const savePayoutMark = useCallback((leagueId: string, season: number, ruleId: string, mark: PayoutMark): Promise<boolean> => {
    const prev = userId ? live(userId) : null;
    if (!prev) return Promise.resolve(false);
    const payouts: PayoutMarks = { ...(prev.seasons[leagueId]?.[season]?.payouts ?? {}) };
    const clean: PayoutMark = {};
    if (mark.to) clean.to = mark.to;
    if (mark.sent) clean.sent = true;
    if (clean.to || clean.sent) payouts[ruleId] = clean; else delete payouts[ruleId];
    return saveSeasonMoney(leagueId, season, "payouts", payouts);
  }, [userId, live, saveSeasonMoney]);

  const saveLeagueSafeLink = useCallback(async (leagueId: string, season: number, url: string): Promise<boolean> => {
    const prev = userId ? live(userId) : null;
    if (!userId || !prev) return false;
    const previous = prev.links[leagueId]?.[season];
    commit({ ...prev, links: { ...prev.links, [leagueId]: { ...(prev.links[leagueId] ?? {}), [season]: url } } });
    const { error } = await supabase.from("leaguesafe_links").upsert(
      { user_id: userId, league_id: leagueId, season, url, updated_at: new Date().toISOString() },
      { onConflict: "user_id,league_id,season" },
    );
    if (!error) return true;
    log.error("leaguesafe_links upsert failed", { err: error.message });
    const now = live(userId);
    if (now && now.links[leagueId]?.[season] === url) {
      const seasons = { ...(now.links[leagueId] ?? {}) };
      if (previous === undefined) delete seasons[season]; else seasons[season] = previous;
      commit({ ...now, links: { ...now.links, [leagueId]: seasons } });
    }
    return false;
  }, [userId, live, commit]);

  const saveLeagueBylaws = useCallback((leagueId: string, text: string) => {
    const prev = userId ? live(userId) : null;
    if (!userId || !prev) return;
    commit({ ...prev, bylaws: { ...prev.bylaws, [leagueId]: text } });
    // Debounced, so rapid typing collapses to one upsert of the final text per league.
    scheduleWrite(`league_bylaws:${userId}:${leagueId}`, () => {
      supabase.from("league_bylaws").upsert(
        { user_id: userId, league_id: leagueId, content: text, updated_at: new Date().toISOString() },
        { onConflict: "user_id,league_id" },
      ).then(({ error }) => {
        if (error) log.error("league_bylaws upsert failed", { err: error.message });
      });
    });
  }, [userId, live, commit, scheduleWrite]);

  return {
    leagueMgmtData,
    paidBook,
    paymentsStatus: status,
    payoutRules: current?.rules ?? NO_RULES,
    seasonMoney: current?.seasons ?? NO_SEASONS,
    saveLeagueSettings,
    setPaid,
    savePayoutRules,
    saveWinnings,
    savePayoutMark,
    leagueBylaws: current?.bylaws ?? NO_BYLAWS,
    saveLeagueBylaws,
    leagueSafeLinks: current?.links ?? NO_LINKS,
    saveLeagueSafeLink,
  };
}
