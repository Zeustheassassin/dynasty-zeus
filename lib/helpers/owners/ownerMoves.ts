// ============================================================
// League transactions → the owner book's trades and adds. Pure.
// ============================================================
// Two readers share these: the browser (hooks/useOwnerBook.ts, rows of the
// account's league_transactions_cache) and the League check's server read
// (lib/server/leagueCheck.ts, Sleeper's own transactions for a league the
// account isn't in). One shape in, so a league is counted the same way
// whichever way its transactions were read.
// ============================================================
import type { OwnerAdd, OwnerTrade } from "./ownerBook";

/** One completed transaction, slimmed to what the book reads. */
export interface OwnerMoveRow {
  transaction_id: string;
  league_id: string;
  /** When it was proposed. */
  created: number;
  /** When it went through (Sleeper's status_updated). */
  updated: number | null;
  rosters: number[] | null;
  adds: Record<string, number> | null;
  drops: Record<string, number> | null;
  picks: OwnerTrade["picks"] | null;
  creator: string | null;
  status: string | null;
  /** trade / waiver / free_agent (absent on rows read as trades only). */
  type?: string | null;
}

/** The trades in the rows, once each (a row's `updated` is when it went through). */
export function ownerTradesFromRows(rows: readonly OwnerMoveRow[]): OwnerTrade[] {
  const seen = new Set<string>();
  const out: OwnerTrade[] = [];
  for (const r of rows) {
    if (r.status && r.status !== "complete") continue;
    if (r.type && r.type !== "trade") continue;
    const key = `${r.league_id}|${r.transaction_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      leagueId: String(r.league_id),
      at: Number(r.updated) || Number(r.created),
      rosters: (r.rosters ?? []).map(Number),
      adds: r.adds ?? {},
      drops: r.drops ?? {},
      picks: r.picks ?? [],
      creator: r.creator ?? null,
    });
  }
  return out;
}

/** The waiver claims and free-agent pickups in the rows: one add per transaction and roster that got a player. */
export function ownerAddsFromRows(rows: readonly OwnerMoveRow[]): OwnerAdd[] {
  const seen = new Set<string>();
  const out: OwnerAdd[] = [];
  for (const r of rows) {
    if (r.type !== "waiver" && r.type !== "free_agent") continue;
    if (r.status && r.status !== "complete") continue;
    const at = Number(r.updated) || Number(r.created);
    for (const rosterId of new Set(Object.values(r.adds ?? {}).map(Number))) {
      const key = `${r.league_id}|${r.transaction_id}|${rosterId}`;
      if (seen.has(key) || !Number.isFinite(rosterId)) continue;
      seen.add(key);
      out.push({ leagueId: String(r.league_id), at, rosterId, players: Object.entries(r.adds ?? {}).filter(([, to]) => Number(to) === rosterId).map(([id]) => id) });
    }
  }
  return out;
}
