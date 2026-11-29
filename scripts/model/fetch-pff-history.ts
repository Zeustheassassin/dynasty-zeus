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
import { createModelPffClient, fetchPffGameReports, fetchPffWeekGames } from "../../lib/pff/nflGames";
import { PFF_FRANCHISE_TEAM } from "../../lib/pff/nflGameRows";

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

async function main() {
  loadKey();
  const client = createModelPffClient();
  if (!client) throw new Error("no PFF client");
  for (let season = first; season <= last; season++) {
    const dir = path.join(OUT, String(season));
    fs.mkdirSync(dir, { recursive: true });
    let saved = 0, skipped = 0;
    for (let week = 1; week <= 18; week++) {
      const games = await fetchPffWeekGames(client, season, week);
      for (const g of games) {
        const file = path.join(dir, `${week}-${g.id}.json`);
        if (fs.existsSync(file)) { skipped++; continue; }
        if (!g.has_stats) continue;
        const reports = await fetchPffGameReports(client, g.id);
        fs.writeFileSync(file, JSON.stringify({
          pffGameId: g.id, season, week, start: g.start ?? null,
          awayTeam: PFF_FRANCHISE_TEAM[g.away_franchise_id ?? -1] ?? null,
          homeTeam: PFF_FRANCHISE_TEAM[g.home_franchise_id ?? -1] ?? null,
          reports,
        }));
        saved++;
      }
      console.log(season, "week", week, "saved", saved, "skipped", skipped);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
