// ============================================================
// Offline: PFF per-game history for the projection model (stage 2 of the
// 2026-11-29 prediction-model plan).
// ============================================================
//   npx jiti scripts/model/fetch-pff-history.ts [first=2018] [last=2025]
//
// Every regular-season game's nine reports (lib/pff/nflGameRows.ts), slimmed
// exactly as the nfl-data cron stores them, one file per game under
// .model-data/pff/<season>/<week>-<pffGameId>.json (git-ignored; PFF data is
// the user's paid account and the repo is public). Resumable: games already
// saved are skipped. Uses PFF_API_KEY from .env.local and the model's client,
// which leaves 40 reads a minute for the app, so ~6–7 games a minute:
// ~272 games and ~2,450 reads a season, ~40 minutes each.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { PffError, type PffClient } from "../../lib/pff/client";
import { createModelPffClient, fetchPffGameReports, fetchPffWeekGames } from "../../lib/pff/nflGames";
import {
  facetRows, PFF_FRANCHISE_TEAM, PFF_GAME_REPORTS, slimPffRow, type PffGameReport, type PffPlayerGameRow,
} from "../../lib/pff/nflGameRows";

const ROOT = path.resolve(__dirname, "../..");
const OUT = path.join(ROOT, ".model-data/pff");

const [first = 2018, last = 2025] = process.argv.slice(2).filter((a) => /^\d{4}$/.test(a)).map(Number);

function loadKey() {
  if (process.env.PFF_API_KEY) return;
  const env = fs.readFileSync(path.join(ROOT, ".env.local"), "utf8");
  const m = /^PFF_API_KEY=(.*)$/m.exec(env);
  if (!m) throw new Error("PFF_API_KEY not in .env.local");
  process.env.PFF_API_KEY = m[1].trim().replace(/^["']|["']$/g, "");
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** PFF answers some old games' reports with a 400 ("unexpected condition", seen on 2021 games): read those
 *  games report by report, keep what answers, and name what didn't in the file's `errors`. */
async function reportsOneByOne(client: PffClient, gameId: number) {
  const reports = {} as Record<PffGameReport, PffPlayerGameRow[]>;
  const errors: Record<string, string> = {};
  for (const { report, path: reportPath } of PFF_GAME_REPORTS) {
    try {
      const body = await client.get<unknown>(reportPath, { league: "nfl", game_id: gameId });
      reports[report] = facetRows(body).map(slimPffRow).filter((r): r is PffPlayerGameRow => r != null);
    } catch (err) {
      if (!(err instanceof PffError) || err.status !== 400) throw err;
      reports[report] = [];
      errors[report] = `${err.status} ${err.code ?? ""} ${err.message}`.trim();
    }
  }
  return { reports, errors };
}

/** A game's nine reports; a 400 → one by one; anything else (rate limit, network) retried 3 times. */
async function readGame(client: PffClient, gameId: number) {
  for (let attempt = 1; ; attempt++) {
    try {
      return { reports: await fetchPffGameReports(client, gameId), errors: {} as Record<string, string> };
    } catch (err) {
      if (err instanceof PffError && err.status === 400) return reportsOneByOne(client, gameId);
      if (attempt >= 3) throw err;
      await sleep(err instanceof PffError && err.retryAfterMs ? err.retryAfterMs : 30_000 * attempt);
    }
  }
}

async function main() {
  loadKey();
  const client = createModelPffClient();
  if (!client) throw new Error("no PFF client");
  for (let season = first; season <= last; season++) {
    const dir = path.join(OUT, String(season));
    fs.mkdirSync(dir, { recursive: true });
    let saved = 0, skipped = 0, partial = 0, failed = 0;
    for (let week = 1; week <= 18; week++) {
      const games = await fetchPffWeekGames(client, season, week);
      for (const g of games) {
        const file = path.join(dir, `${week}-${g.id}.json`);
        if (fs.existsSync(file)) { skipped++; continue; }
        if (!g.has_stats) continue;
        let read: Awaited<ReturnType<typeof readGame>>;
        try {
          read = await readGame(client, g.id);
        } catch (err) {
          // Not saved, so the next run tries it again.
          failed++;
          console.warn(season, "week", week, "game", g.id, "not read:", err instanceof Error ? err.message : err);
          continue;
        }
        const errorCount = Object.keys(read.errors).length;
        if (errorCount) {
          partial++;
          console.warn(season, "week", week, "game", g.id, `${errorCount} report(s) refused:`, Object.keys(read.errors).join(", "));
        }
        fs.writeFileSync(file, JSON.stringify({
          pffGameId: g.id, season, week, start: g.start ?? null,
          awayTeam: PFF_FRANCHISE_TEAM[g.away_franchise_id ?? -1] ?? null,
          homeTeam: PFF_FRANCHISE_TEAM[g.home_franchise_id ?? -1] ?? null,
          reports: read.reports,
          ...(errorCount ? { errors: read.errors } : {}),
        }));
        saved++;
      }
      console.log(season, "week", week, "saved", saved, "skipped", skipped, "partial", partial, "not read", failed);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
