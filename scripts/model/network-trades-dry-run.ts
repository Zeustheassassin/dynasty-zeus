// ============================================================
// Trades in other leagues, dry run (stage W10 of the 2026-12-12 competitor
// sweep). Nothing is written.
// ============================================================
//   npx jiti scripts/model/network-trades-dry-run.ts [leagues to read, default 25]
//
// Runs the cron's own reading (lib/server/networkTrades.ts): finds the
// network around every linked account (user_sleeper_links, psql read-only,
// SUPABASE_DB_URL in .env.local), takes the cron's fixed sample, reads the
// season so far of the first N sampled leagues, and prints the counts, the
// Sleeper calls it took and what a day's read and the first catch-up would
// cost. Sleeper's public API only, ~5 calls a second.
// ============================================================
import { discoverNetworkLeagues, readLeagueTrades, type NetFetch } from "../../lib/server/networkTrades";
import { legsToRead, NETWORK_TRADE_LEAGUES, networkLeagueFormat, sampleNetworkLeagues } from "../../lib/helpers/networkTrades";
import { NETWORK_TRADES_CRON_RPM } from "../../lib/constants";
import { dbUrl, queryJson } from "./history";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let calls = 0;
const sleeper: NetFetch = async <T,>(url: string) => {
  await sleep(200);
  calls++;
  const res = await fetch(url);
  return res.ok ? ((await res.json()) as T) : null;
};

async function main() {
  const n = Number(process.argv[2] ?? 25);
  if (!Number.isInteger(n) || n < 1) throw new Error("the argument is how many sampled leagues to read");
  const seeds = queryJson<string>(dbUrl(), "select coalesce(json_agg(distinct sleeper_user_id), '[]') from user_sleeper_links");
  const state = await sleeper<{ leg?: number; week?: number }>("https://api.sleeper.app/v1/state/nfl");
  const leg = Math.max(1, Math.min(18, Number(state?.leg ?? state?.week ?? 1) || 1));
  const t0 = Date.now();
  const found = await discoverNetworkLeagues(seeds, sleeper);
  const discoveryCalls = calls;
  console.log(`Seeds ${seeds.length}; own leagues ${found.ownLeagues}; leaguemates ${found.leaguemates} (${found.failedLeaguemates} unread); network leagues ${found.leagues.length}. ${discoveryCalls} calls, ${Math.round((Date.now() - t0) / 1000)} s.`);
  const sample = sampleNetworkLeagues(found.leagues, NETWORK_TRADE_LEAGUES);
  console.log(`Sample ${sample.length}. Current leg ${leg}.`);

  const before = calls;
  let trades = 0, failed = 0, players = 0, bytes = 0;
  for (const l of sample.slice(0, n)) {
    const read = await readLeagueTrades(l, networkLeagueFormat(l), legsToRead(leg, 0), sleeper);
    if (!read.ok) failed++;
    trades += read.rows.length;
    for (const r of read.rows) { players += r.player_ids.length; bytes += JSON.stringify(r).length; }
  }
  const per = trades / n;
  console.log(`Read ${n} leagues' season so far: ${trades} trades (${per.toFixed(1)} a league, ${(players / Math.max(1, trades)).toFixed(1)} players a trade, ~${Math.round(bytes / Math.max(1, trades))} bytes a row), ${failed} with a failed leg, ${calls - before} calls.`);
  const day = sample.length * legsToRead(leg, leg).length;
  console.log(`So: a day's read ~${day} calls (~${Math.round(day / NETWORK_TRADES_CRON_RPM)} min at ${NETWORK_TRADES_CRON_RPM}/min); the first catch-up ~${sample.length * leg} calls; ~${Math.round(per * sample.length).toLocaleString("en-US")} trades kept for this season so far.`);
}

main().catch((err) => { console.error(err); process.exit(1); });
