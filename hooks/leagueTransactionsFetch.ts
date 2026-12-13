"use client";
// ============================================================
// Alerts Hub transactions feed — read from league_transactions_cache
// ============================================================
// The league-transactions cron (app/api/cron/league-transactions) keeps every
// completed move it has ever seen. The feed used to read the newest 200 rows of
// every type at once, and waiver / free-agent moves are ~90% of a season's
// volume: across a 36-league account 200 rows reached back only ~3-4 days, so
// every older trade fell off the Trades tab. Trades are now read as their own
// window (last RECENT_TRADE_WINDOW_DAYS, newest ALERTS_HUB_TRADE_LIMIT) and the
// other moves as theirs.
// ============================================================
import { supabase } from "../lib/supabaseclient";
import {
  ALERTS_HUB_MOVE_LIMIT,
  ALERTS_HUB_TRADE_LIMIT,
  RECENT_TRADE_WINDOW_DAYS,
} from "../lib/constants";
import type { AnnotatedTransaction } from "../lib/types";
import { myRosterInKeptTrade, type KeptTradeMe, type RosterOwnerOf } from "../lib/helpers/keptTrades";

const DAY_MS = 24 * 60 * 60 * 1000;

type CacheRow = { payload: unknown; created: number };

/**
 * The user's cached transactions, newest first: trades from the last
 * RECENT_TRADE_WINDOW_DAYS (at most ALERTS_HUB_TRADE_LIMIT) plus the newest
 * ALERTS_HUB_MOVE_LIMIT other moves. Throws when either read fails — half a
 * feed would show an empty Trades or Waivers tab as if nothing happened.
 */
export async function fetchCachedLeagueTransactions(
  uid: string,
  now: number = Date.now()
): Promise<AnnotatedTransaction[]> {
  const rows = () =>
    supabase.from("league_transactions_cache").select("payload, created").eq("user_id", uid);

  const [trades, moves] = await Promise.all([
    rows()
      .eq("payload->>type", "trade")
      .gte("created", now - RECENT_TRADE_WINDOW_DAYS * DAY_MS)
      .order("created", { ascending: false })
      .limit(ALERTS_HUB_TRADE_LIMIT),
    rows()
      .neq("payload->>type", "trade")
      .order("created", { ascending: false })
      .limit(ALERTS_HUB_MOVE_LIMIT),
  ]);
  if (trades.error) throw new Error(`trades read failed: ${trades.error.message}`);
  if (moves.error) throw new Error(`moves read failed: ${moves.error.message}`);

  return [...((trades.data ?? []) as CacheRow[]), ...((moves.data ?? []) as CacheRow[])]
    .sort((a, b) => Number(b.created) - Number(a.created))
    .map((r) => r.payload as AnnotatedTransaction);
}

// ── Every kept trade ───────────────────────────────────────────

/** How long a read of the kept trades stands (the cron runs every 2 hours). */
const KEPT_TRADES_FRESH_MS = 30 * 60 * 1000;
const keptTrades = new Map<string, { at: number; promise: Promise<AnnotatedTransaction[]> }>();

/** Empties the kept-trades cache (tests). */
export function resetKeptTradesCache(): void {
  keptTrades.clear();
}

/**
 * Every completed trade the cron has kept for this account, every team's, newest first (since January 2026; about
 * 1 KB a trade, ~900 on the largest account on 12/13). Read in pages of 1,000 (PostgREST's cap) once per half hour
 * and shared: the player card (W5) and the Trade screen's History read the same copy. Throws when the read fails.
 */
export function fetchKeptTrades(uid: string, now: number = Date.now()): Promise<AnnotatedTransaction[]> {
  const hit = keptTrades.get(uid);
  if (hit && now - hit.at < KEPT_TRADES_FRESH_MS) return hit.promise;
  const promise = (async () => {
    const out: AnnotatedTransaction[] = [];
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase.from("league_transactions_cache").select("payload, created")
        .eq("user_id", uid).eq("payload->>type", "trade")
        // transaction_id breaks ties, so a page edge never skips or repeats a trade.
        .order("created", { ascending: false }).order("transaction_id").range(from, from + PAGE - 1);
      if (error) throw new Error(`kept trades read failed: ${error.message}`);
      const rows = (data ?? []) as CacheRow[];
      for (const r of rows) {
        const t = r.payload as AnnotatedTransaction;
        if (t?.status === "complete") out.push(t);
      }
      if (rows.length < PAGE) break;
    }
    return out;
  })();
  keptTrades.set(uid, { at: now, promise });
  promise.catch(() => { if (keptTrades.get(uid)?.promise === promise) keptTrades.delete(uid); });
  return promise;
}

/**
 * Every completed trade of the user's own that the cron has kept (site revamp R9: the Trade screen's History shows
 * the full record, not the last 30 days), newest first. Which roster was his is read by name
 * (lib/helpers/keptTrades.ts myRosterInKeptTrade: the kept owner map holds names, not user ids). Throws when the
 * read fails.
 */
export async function fetchCachedUserTrades(uid: string, me: KeptTradeMe, ownerOf?: RosterOwnerOf): Promise<AnnotatedTransaction[]> {
  const all = await fetchKeptTrades(uid);
  return all.filter((t) => myRosterInKeptTrade(t, me, ownerOf) != null);
}
