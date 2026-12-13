// ============================================================
// Cron — Trades in other leagues (competitor sweep W10, 2026-12-13)
// ============================================================
// Every 6 hours at :35. Keeps the completed trades of a fixed sample of
// leagues the users aren't in, read from Sleeper's public API, for the player
// card's "Trades in other leagues" (rules: lib/helpers/networkTrades.ts;
// reading: lib/server/networkTrades.ts; tables: migration 141).
//
//   1. Once a week (or when no league is in the sample): find the network
//      again (every linked account's leaguemates, their dynasty SF / 2QB
//      leagues, no IDP, the accounts' own left out), keep the
//      NETWORK_TRADE_LEAGUES with the lowest hash of their id, and mark the
//      rest out of the sample. Skipped (the old sample kept) when it can't
//      finish inside DISCOVERY_BUDGET_MS.
//   2. Each league in the sample that is due: one not yet read through the
//      leg before this one gets every leg from where it stopped (its season
//      so far); one read up to date gets the current leg and the one before
//      once REREAD_MS has passed since its last read. Up-to-date leagues go
//      first, so a day's read is never crowded out by the first days'
//      catch-up.
//   3. Its trades are inserted (a trade already kept is left as it is) and
//      the league's legs_read / read_at moved on; a league whose read failed
//      on any leg keeps its old marks and is read again on the next run.
//
// Sleeper calls: paced at NETWORK_TRADES_CRON_RPM and each takes a
// background slot in the global budget (lib/server/sleeperBudget.ts). No new
// league starts past TIME_BUDGET_MS. Nothing is ever deleted.
// ============================================================
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "../../../../lib/supabaseAdmin";
import { safeFetch, withConcurrency, createPacer } from "../../../../lib/sleeperServer";
import { waitForSleeperSlot } from "../../../../lib/server/sleeperBudget";
import { discoverNetworkLeagues, networkLeagueRow, readLeagueTrades, type NetFetch } from "../../../../lib/server/networkTrades";
import { legsToRead, NETWORK_TRADE_LEAGUES, sampleNetworkLeagues } from "../../../../lib/helpers/networkTrades";
import { NETWORK_TRADES_CRON_RPM, SLEEPER_BASE_URL, SLEEPER_BUDGET_JOB_GRACE_MS } from "../../../../lib/constants";
import { verifyCron } from "../../../../lib/server/verifyCron";
import { logger } from "../../../../lib/logger";

const log = logger("cron/network-trades");

export const maxDuration = 800;

/** No new league read starts after this long. */
const TIME_BUDGET_MS = 660_000;
/** Finding the network must finish inside this, or its result is not used. */
const DISCOVERY_BUDGET_MS = 420_000;
/** How often the network is found again. */
const DISCOVERY_EVERY_MS = 7 * 86_400_000;
/** An up-to-date league is read again once this has passed (a day, less the runs' drift). */
const REREAD_MS = 20 * 3_600_000;
const LEAGUE_CONCURRENCY = 4;
const PAGE = 1000;

interface LeagueMark {
  league_id: string;
  season: string;
  teams: number;
  qb: "SF" | "2QB";
  ppr: number;
  tep: number;
  legs_read: number;
  read_at: string | null;
  discovered_at: string;
}

export async function GET(req: NextRequest): Promise<Response> {
  const unauthorized = verifyCron(req, log);
  if (unauthorized) return unauthorized;
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    log.error("Supabase service-role env vars not configured");
    return NextResponse.json({ error: "Server misconfiguration" }, { status: 500 });
  }

  const startedAt = Date.now();
  const outOfTime = () => Date.now() - startedAt > TIME_BUDGET_MS;
  const pace = createPacer(NETWORK_TRADES_CRON_RPM);
  const budgetDeadline = startedAt + TIME_BUDGET_MS + SLEEPER_BUDGET_JOB_GRACE_MS;
  let sleeperCalls = 0;
  const paced: NetFetch = async <T,>(url: string) => {
    await pace();
    await waitForSleeperSlot("background", { deadlineAt: budgetDeadline });
    sleeperCalls++;
    return safeFetch<T>(url);
  };

  const readSample = async (): Promise<LeagueMark[] | string> => {
    const out: LeagueMark[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase.from("network_leagues")
        .select("league_id, season, teams, qb, ppr, tep, legs_read, read_at, discovered_at")
        .eq("in_sample", true).order("league_id").range(from, from + PAGE - 1);
      if (error) return error.message;
      out.push(...((data ?? []) as LeagueMark[]));
      if ((data ?? []).length < PAGE) return out;
    }
  };

  let sample = await readSample();
  if (typeof sample === "string") {
    log.error("network_leagues read failed (migration 141 applied?)", { err: sample });
    return NextResponse.json({ error: "network_leagues read failed", detail: sample }, { status: 500 });
  }

  const nflState = await paced<{ leg?: number; week?: number }>(`${SLEEPER_BASE_URL}/state/nfl`);
  const currentLeg = Math.max(1, Math.min(18, Number(nflState?.leg ?? nflState?.week ?? 1) || 1));

  // ── 1. The network, once a week ──
  const lastFound = sample.reduce((m, l) => Math.max(m, Date.parse(l.discovered_at) || 0), 0);
  let discovery: Record<string, unknown> | null = null;
  if (sample.length === 0 || startedAt - lastFound > DISCOVERY_EVERY_MS) {
    const { data: links, error: linksErr } = await supabase.from("user_sleeper_links").select("sleeper_user_id");
    if (linksErr) {
      log.error("user_sleeper_links read failed", { err: linksErr.message });
      return NextResponse.json({ error: "DB read failed" }, { status: 500 });
    }
    const seeds = [...new Set((links ?? []).map((l) => String(l.sleeper_user_id)).filter(Boolean))];
    const discoveryOver = () => Date.now() - startedAt > DISCOVERY_BUDGET_MS;
    const found = await discoverNetworkLeagues(seeds, paced, { concurrency: 3, shouldBail: discoveryOver });
    if (discoveryOver()) {
      discovery = { skipped: "out of time", leaguemates: found.leaguemates, leagues: found.leagues.length };
      log.warn("network discovery ran out of time; the old sample stands", discovery);
    } else {
      const stamp = new Date().toISOString();
      const picked = sampleNetworkLeagues(found.leagues, NETWORK_TRADE_LEAGUES);
      const rows = picked.map((l) => networkLeagueRow(l, stamp));
      let writeFailed = false;
      for (let i = 0; i < rows.length && !writeFailed; i += 500) {
        // legs_read and read_at are not in the row, so a league already in the table keeps where it was read to.
        const { error } = await supabase.from("network_leagues").upsert(rows.slice(i, i + 500), { onConflict: "league_id" });
        if (error) { writeFailed = true; log.error("network_leagues upsert failed", { err: error.message }); }
      }
      if (!writeFailed) {
        const { error } = await supabase.from("network_leagues").update({ in_sample: false }).eq("in_sample", true).lt("discovered_at", stamp);
        if (error) log.error("network_leagues sample update failed", { err: error.message });
      }
      discovery = { seeds: seeds.length, ownLeagues: found.ownLeagues, leaguemates: found.leaguemates, failedLeaguemates: found.failedLeaguemates, networkLeagues: found.leagues.length, sampled: picked.length, writeFailed };
      const reread = await readSample();
      if (typeof reread === "string") {
        log.error("network_leagues read failed after discovery", { err: reread });
        return NextResponse.json({ error: "network_leagues read failed", detail: reread, discovery }, { status: 500 });
      }
      sample = reread;
    }
  }

  // ── 2. The leagues due, up-to-date ones first ──
  const upToDate = (l: LeagueMark) => l.legs_read >= currentLeg - 1;
  const due = sample.filter((l) => !upToDate(l) || !l.read_at || startedAt - Date.parse(l.read_at) >= REREAD_MS)
    .sort((a, b) => Number(upToDate(b)) - Number(upToDate(a)) || (Date.parse(a.read_at ?? "") || 0) - (Date.parse(b.read_at ?? "") || 0) || a.league_id.localeCompare(b.league_id));

  let leaguesRead = 0;
  let leaguesFailed = 0;
  let tradesSeen = 0;
  let writeErrors = 0;
  const dispatched = await withConcurrency(due, async (l) => {
    try {
      const legs = legsToRead(currentLeg, l.legs_read);
      const read = await readLeagueTrades(l, { teams: l.teams, qb: l.qb, ppr: Number(l.ppr), tep: Number(l.tep) }, legs, paced);
      tradesSeen += read.rows.length;
      if (read.rows.length > 0) {
        const { error } = await supabase.from("network_trades").upsert(read.rows, { onConflict: "transaction_id", ignoreDuplicates: true });
        if (error) {
          writeErrors++;
          log.error("network_trades insert failed", { leagueId: l.league_id, err: error.message });
          return;
        }
      }
      if (!read.ok) { leaguesFailed++; return; }
      const { error } = await supabase.from("network_leagues").update({ legs_read: Math.max(...legs), read_at: new Date().toISOString() }).eq("league_id", l.league_id);
      if (error) { writeErrors++; log.error("network_leagues mark failed", { leagueId: l.league_id, err: error.message }); return; }
      leaguesRead++;
    } catch (err) {
      leaguesFailed++;
      log.error("network league read threw", { leagueId: l.league_id, err: err instanceof Error ? err.message : String(err) });
    }
  }, LEAGUE_CONCURRENCY, { shouldBail: outOfTime });

  const summary = {
    ok: true,
    currentLeg,
    discovery,
    inSample: sample.length,
    due: due.length,
    leaguesRead,
    leaguesFailed,
    leaguesLeft: due.length - dispatched.length,
    tradesSeen,
    writeErrors,
    sleeperCalls,
    seconds: Math.round((Date.now() - startedAt) / 1000),
  };
  log.info("network-trades run", summary);
  return NextResponse.json(summary);
}
