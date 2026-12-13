"use client";
// ============================================================
// Trades in other leagues (competitor sweep W10): one player's kept outside
// trades, read from network_trades (migration 141; written by the
// network-trades cron). Signed-in users read it under RLS.
// ============================================================
import { supabase } from "../lib/supabaseclient";
import type { NetworkTradeRow } from "../lib/helpers/networkTrades";

/** The most trades read for one player (newest first). */
export const NETWORK_TRADES_READ = 100;

/** Not kept yet: the table isn't there (migration 141 not run). */
export class NetworkTradesMissing extends Error {}

/** How long a player's read stands in this tab (the cron runs every 6 hours). */
const FRESH_MS = 30 * 60 * 1000;
const cache = new Map<string, { at: number; promise: Promise<NetworkTradeRow[]> }>();

/** Empties the cache (tests). */
export function resetNetworkTradesCache(): void {
  cache.clear();
}

/** A player's kept outside trades, newest first. Throws NetworkTradesMissing before migration 141, an Error on any other failure. */
export function fetchNetworkTrades(playerId: string, now: number = Date.now()): Promise<NetworkTradeRow[]> {
  const hit = cache.get(playerId);
  if (hit && now - hit.at < FRESH_MS) return hit.promise;
  const promise = (async () => {
    const { data, error } = await supabase.from("network_trades")
      .select("transaction_id, league_id, season, completed_at, player_ids, sides, teams, qb, ppr, tep")
      .contains("player_ids", [playerId])
      .order("completed_at", { ascending: false })
      .limit(NETWORK_TRADES_READ);
    if (error) {
      // PostgREST's "no such table" (PGRST205), or Postgres's own (42P01).
      if (error.code === "PGRST205" || error.code === "42P01") throw new NetworkTradesMissing(error.message);
      throw new Error(`network trades read failed: ${error.message}`);
    }
    return (data ?? []) as NetworkTradeRow[];
  })();
  cache.set(playerId, { at: now, promise });
  promise.catch(() => { if (cache.get(playerId)?.promise === promise) cache.delete(playerId); });
  return promise;
}
