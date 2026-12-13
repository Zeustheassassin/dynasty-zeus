// ============================================================
// Trades in other leagues, the reading (competitor sweep W10, 2026-12-13).
// The rules are in lib/helpers/networkTrades.ts; the cron is
// app/api/cron/network-trades; the dry run scripts/model/network-trades-dry-run.ts.
//
//   discoverNetworkLeagues  the seed accounts' leaguemates this season, then
//                           each leaguemate's dynasty superflex / 2QB leagues
//                           (no IDP), the seeds' own leagues left out. ~800
//                           Sleeper calls from September to December, up to
//                           ~1,500 from January to August (two live seasons).
//   readLeagueTrades        one league's completed trades over the given legs,
//                           one call a leg, kept as sides only.
// Every Sleeper call goes through the caller's `fetchJson` (paced and budgeted
// by the cron; a plain fetch in the dry run).
// ============================================================
import { withConcurrency } from "../concurrency";
import { loadLiveLeagues } from "../leagueChain";
import { isDynastyLeague } from "../helpers/leagueType";
import { compactTrade, isNetworkFormat, networkLeagueFormat, type NetworkLeagueFormat, type NetworkTradeRow } from "../helpers/networkTrades";
import { SLEEPER_BASE_URL } from "../constants";
import type { SleeperLeague, SleeperRoster, SleeperTransaction } from "../types";

/** A Sleeper read: the parsed JSON, or null when it failed. */
export type NetFetch = <T>(url: string) => Promise<T | null>;

export interface NetworkDiscovery {
  /** The network's leagues (each once), the seeds' own left out. */
  leagues: SleeperLeague[];
  /** Leaguemates whose leagues were read. */
  leaguemates: number;
  /** Leaguemates whose league list failed to read. */
  failedLeaguemates: number;
  ownLeagues: number;
}

/**
 * The network around `seeds` (Sleeper user ids): every owner in a seed's dynasty leagues this season, and each of
 * their live dynasty leagues in a network format. A failed read leaves that league or leaguemate out (counted).
 */
export async function discoverNetworkLeagues(
  seeds: readonly string[],
  fetchJson: NetFetch,
  opts: { concurrency?: number; now?: Date; shouldBail?: () => boolean } = {},
): Promise<NetworkDiscovery> {
  const concurrency = opts.concurrency ?? 3;
  const now = opts.now ?? new Date();
  /** A user's live dynasty leagues; `failed` when a season's list didn't read (what did read is still returned). */
  const leaguesOf = async (userId: string) => {
    let failed = false;
    const list = await loadLiveLeagues(async (season) => {
      const got = await fetchJson<SleeperLeague[]>(`${SLEEPER_BASE_URL}/user/${userId}/leagues/nfl/${season}`);
      if (got == null) failed = true;
      return got;
    }, now);
    return { leagues: list.filter((l) => l && isDynastyLeague(l)), failed };
  };

  const own = new Map<string, SleeperLeague>();
  for (const seed of seeds) for (const l of (await leaguesOf(seed)).leagues) own.set(l.league_id, l);

  const seedSet = new Set(seeds.map(String));
  const mates = new Set<string>();
  await withConcurrency([...own.keys()], async (leagueId) => {
    const rosters = await fetchJson<SleeperRoster[]>(`${SLEEPER_BASE_URL}/league/${leagueId}/rosters`);
    for (const r of Array.isArray(rosters) ? rosters : []) {
      const owner = r.owner_id ? String(r.owner_id) : null;
      if (owner && !seedSet.has(owner)) mates.add(owner);
    }
  }, concurrency, { shouldBail: opts.shouldBail });

  const network = new Map<string, SleeperLeague>();
  let failedLeaguemates = 0;
  // Sorted, so a run cut short reads the same leaguemates first every time.
  await withConcurrency([...mates].sort(), async (mate) => {
    const { leagues, failed } = await leaguesOf(mate);
    if (failed) failedLeaguemates++;
    for (const l of leagues) {
      if (own.has(l.league_id) || !isNetworkFormat(l)) continue;
      network.set(l.league_id, l);
    }
  }, concurrency, { shouldBail: opts.shouldBail });

  return { leagues: [...network.values()], leaguemates: mates.size, failedLeaguemates, ownLeagues: own.size };
}

export interface LeagueTradeRead {
  rows: NetworkTradeRow[];
  /** Every leg read; when false, the league's legs_read is not moved on (the next run reads them again). */
  ok: boolean;
}

/** One league's completed trades over `legs`, each once. */
export async function readLeagueTrades(
  league: { league_id: string; season: string },
  format: NetworkLeagueFormat,
  legs: readonly number[],
  fetchJson: NetFetch,
): Promise<LeagueTradeRead> {
  const got = await Promise.all(legs.map((leg) => fetchJson<SleeperTransaction[]>(`${SLEEPER_BASE_URL}/league/${league.league_id}/transactions/${leg}`)));
  const byId = new Map<string, NetworkTradeRow>();
  let ok = true;
  for (const list of got) {
    if (!Array.isArray(list)) { ok = false; continue; }
    for (const t of list) {
      const row = compactTrade(t, league, format);
      if (row) byId.set(row.transaction_id, row);
    }
  }
  return { rows: [...byId.values()], ok };
}

/** A league as network_leagues keeps it (migration 141), from Sleeper's league. */
export function networkLeagueRow(l: SleeperLeague, discoveredAt: string) {
  return { league_id: l.league_id, season: String(l.season), ...networkLeagueFormat(l), in_sample: true, discovered_at: discoveredAt };
}
