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

/**
 * Every completed trade of the user's own that the cron has kept (site revamp R9: the Trade screen's History shows
 * the full record, not the last 30 days), newest first. `sleeperUserId` picks the trades one of his rosters was in.
 * The cron has kept trades since April 2026. Throws when the read fails.
 */
export async function fetchCachedUserTrades(uid: string, sleeperUserId: string): Promise<AnnotatedTransaction[]> {
  const out: AnnotatedTransaction[] = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from("league_transactions_cache").select("payload, created")
      .eq("user_id", uid).eq("payload->>type", "trade").order("created", { ascending: false }).range(from, from + PAGE - 1);
    if (error) throw new Error(`trade history read failed: ${error.message}`);
    const rows = (data ?? []) as CacheRow[];
    for (const r of rows) {
      const t = r.payload as AnnotatedTransaction;
      if (t?.status !== "complete") continue;
      if ((t.roster_ids ?? []).some((rid) => t.rosterOwnerMap?.[rid] === sleeperUserId)) out.push(t);
    }
    if (rows.length < PAGE) break;
  }
  return out;
}
