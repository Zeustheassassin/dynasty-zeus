// ============================================================
// Offline: everything the Trade Finder measurement (stage 19 of the
// 2026-11-30 Finder rework plan) and the acceptance fit after it read.
// ============================================================
//   npx jiti scripts/model/fetch-finder-data.ts [--force] [--db-only] [--mgmt-only]
//
// Two reads, both saved under .model-data/finder/ (git-ignored; the repo is
// public and this is the user's own trade log and their leaguemates' names):
//
// 1. Supabase, read-only (psql inside BEGIN TRANSACTION READ ONLY): the
//    logged offers (trade_attempts), every league transaction the cron has
//    cached (trades, waivers, free agents, commissioner moves; one row per
//    transaction_id), the weekly odds history, the current sims, and the
//    user's Management Hub rows (league_management: each league's dues, the
//    seasons paid and the "picks traded" rule; --mgmt-only reads just those).
// 2. Sleeper's public API, one league at a time: the league, its rosters,
//    users, traded picks, drafts and this season's draft picks, plus the
//    player directory once. ~5 calls a league at ~4 a second (the documented
//    ceiling is 1,000 a minute). Resumable: leagues on disk are skipped
//    unless --force. A roster as it stood on a past date is the roster today
//    with every later transaction undone (finderData.ts does that).
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { MODEL_DATA, dbUrl } from "./history";

const args = process.argv.slice(2);
const force = args.includes("--force");
const dbOnly = args.includes("--db-only");
const mgmtOnly = args.includes("--mgmt-only");

const DIR = path.join(MODEL_DATA, "finder");
const LEAGUE_DIR = path.join(DIR, "leagues");
const SEASON = "2026";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One JSON document a row, straight to a .jsonl file. */
function exportRows(url: string, file: string, sql: string): number {
  const res = spawnSync("psql", [url, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1",
    "-c", "begin transaction read only", "-c", sql, "-c", "rollback"], { encoding: "utf8", maxBuffer: 1024 * 1024 * 1024 });
  if (res.status !== 0) throw new Error(`psql failed: ${(res.stderr || "").replace(url, "<db>").slice(0, 500)}`);
  const lines = res.stdout.split("\n").filter((l) => l.startsWith("{"));
  fs.writeFileSync(path.join(DIR, file), lines.join("\n") + "\n");
  return lines.length;
}

async function getJson<T>(url: string): Promise<T | null> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000), headers: { accept: "application/json" } });
      if (res.ok) return (await res.json()) as T;
      if (res.status === 404) return null;
      if (attempt >= 4) throw new Error(`HTTP ${res.status} for ${url}`);
      await sleep(res.status === 429 ? 30_000 : 3_000 * attempt);
    } catch (err) {
      if (attempt >= 4) throw err;
      await sleep(3_000 * attempt);
    }
  }
}

async function main() {
  fs.mkdirSync(LEAGUE_DIR, { recursive: true });
  const url = dbUrl();
  // The rows of whoever owns the offer log (the app has a few users; a league two of them share has two rows).
  console.log("management hub", exportRows(url, "league_mgmt.jsonl",
    "select to_jsonb(m) - 'user_id' from league_management m where m.user_id = (select user_id from trade_attempts group by user_id order by count(*) desc limit 1) order by league_id"));
  if (mgmtOnly) return;
  console.log("offers", exportRows(url, "attempts.jsonl",
    "select to_jsonb(t) - 'user_id' from trade_attempts t order by attempted_at"));
  console.log("transactions", exportRows(url, "transactions.jsonl",
    "select payload from (select distinct on (transaction_id) transaction_id, created, payload from league_transactions_cache order by transaction_id, updated_at desc) x order by created"));
  console.log("odds history", exportRows(url, "simhist.jsonl",
    `select jsonb_build_object('l',league_id,'r',roster_id,'w',week,'p',playoff_odds,'t',title_odds,'x',expected_wins,'f',avg_finish,'c',computed_at) from league_simulation_history where season='${SEASON}' order by league_id, week, roster_id`));
  console.log("current sims", exportRows(url, "sims.jsonl",
    "select jsonb_build_object('l',league_id,'r',roster_id,'p',playoff_odds,'t',title_odds,'c',computed_at) from league_simulations"));
  if (dbOnly) return;

  const leagueIds = new Set<string>();
  for (const line of fs.readFileSync(path.join(DIR, "transactions.jsonl"), "utf8").split("\n")) {
    if (line) leagueIds.add(String((JSON.parse(line) as { leagueId: string }).leagueId));
  }
  for (const line of fs.readFileSync(path.join(DIR, "attempts.jsonl"), "utf8").split("\n")) {
    if (line) leagueIds.add(String((JSON.parse(line) as { league_id: string }).league_id));
  }
  console.log(`${leagueIds.size} leagues`);

  const BASE = "https://api.sleeper.app/v1";
  let done = 0, skipped = 0, failed = 0;
  for (const id of leagueIds) {
    const file = path.join(LEAGUE_DIR, `${id}.json`);
    if (!force && fs.existsSync(file)) { skipped++; continue; }
    try {
      const get = async <T>(p: string) => { const out = await getJson<T>(`${BASE}${p}`); await sleep(250); return out; };
      const league = await get<Record<string, unknown>>(`/league/${id}`);
      if (!league) { failed++; console.warn(`league ${id}: not found`); continue; }
      const rosters = await get<unknown[]>(`/league/${id}/rosters`);
      const users = await get<unknown[]>(`/league/${id}/users`);
      const tradedPicks = await get<unknown[]>(`/league/${id}/traded_picks`);
      const drafts = (await get<Array<Record<string, unknown>>>(`/league/${id}/drafts`)) ?? [];
      const draftPicks: Record<string, unknown[]> = {};
      for (const d of drafts) {
        if (String(d.season) !== SEASON || d.status === "pre_draft") continue;
        draftPicks[String(d.draft_id)] = (await get<unknown[]>(`/draft/${String(d.draft_id)}/picks`)) ?? [];
      }
      fs.writeFileSync(file, JSON.stringify({ fetchedAt: new Date().toISOString(), league, rosters, users, tradedPicks, drafts, draftPicks }));
      done++;
      if (done % 10 === 0) console.log(`${done + skipped}/${leagueIds.size} leagues`);
    } catch (err) {
      failed++;
      console.warn(`league ${id} failed:`, String(err));
    }
  }
  console.log(`leagues: ${done} saved, ${skipped} already on disk, ${failed} failed`);

  const playersFile = path.join(DIR, "players.json");
  if (force || !fs.existsSync(playersFile)) {
    // Sleeper asks for this one at most once a day.
    const raw = await getJson<Record<string, Record<string, unknown>>>(`${BASE}/players/nfl`);
    const slim: Record<string, unknown> = {};
    for (const [pid, p] of Object.entries(raw ?? {})) {
      const pos = String(p.position ?? "");
      if (!["QB", "RB", "WR", "TE"].includes(pos)) continue;
      slim[pid] = {
        player_id: pid, full_name: p.full_name ?? `${String(p.first_name ?? "")} ${String(p.last_name ?? "")}`.trim(),
        position: pos, team: p.team ?? null, age: p.age ?? null, birth_date: p.birth_date ?? null,
        years_exp: p.years_exp ?? null, injury_status: p.injury_status ?? null, depth_chart_order: p.depth_chart_order ?? null,
      };
    }
    fs.writeFileSync(playersFile, JSON.stringify({ fetchedAt: new Date().toISOString(), players: slim }));
    console.log(`players: ${Object.keys(slim).length} skill players saved`);
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
