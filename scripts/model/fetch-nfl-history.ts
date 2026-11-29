// ============================================================
// Offline: nflverse history for the projection model's fits and backtest
// (stage 2 of the 2026-11-29 prediction-model plan).
// ============================================================
//   npx jiti scripts/model/fetch-nfl-history.ts [first=2018] [last=2025] [--force]
//
// Writes one folder per season under .model-data/nflverse/<season>/ (git-
// ignored; the repo is public) with the same rows the nfl-data cron saves to
// Supabase for the live seasons, built by the same code
// (lib/nflverse/ingest.ts): games, player_games, team_games, injuries,
// depth_charts, ids. A season whose folder is complete is skipped unless
// --force. Free public files (GitHub releases), ~30 MB a season.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { loadNflverseTable, NFLVERSE_FILES } from "../../lib/server/nflverse";
import { PBP_COLUMNS, pbpGameAggregates } from "../../lib/nflverse/pbp";
import {
  gamesFromTable, injuriesFromTable, playerIdsFromRosters, playerWeeksFromTable, snapCountsFromTable, teamWeeksFromTable,
  weeklyDepthCharts,
} from "../../lib/nflverse/weekly";
import {
  buildInjuryRows, buildPlayerGameRows, buildTeamGameRows, toDepthChartRows, toGameRows, toPlayerIdRows,
} from "../../lib/nflverse/ingest";

const OUT = path.resolve(__dirname, "../../.model-data/nflverse");
const FILES = ["games", "player_games", "team_games", "injuries", "depth_charts", "ids"] as const;

const args = process.argv.slice(2);
const force = args.includes("--force");
const [first = 2018, last = 2025] = args.filter((a) => /^\d{4}$/.test(a)).map(Number);

const write = (dir: string, name: string, rows: unknown[]) => {
  fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(rows));
  return rows.length;
};

async function main() {
  const scheduleT = await loadNflverseTable(NFLVERSE_FILES.schedule());
  for (let season = first; season <= last; season++) {
    const dir = path.join(OUT, String(season));
    if (!force && FILES.every((f) => fs.existsSync(path.join(dir, `${f}.json`)))) {
      console.log(season, "already saved");
      continue;
    }
    fs.mkdirSync(dir, { recursive: true });
    const t0 = Date.now();
    const seasons = new Set([season]);
    const games = gamesFromTable(scheduleT, seasons).filter((g) => g.gameType === "REG");
    const ids = playerIdsFromRosters(await loadNflverseTable(NFLVERSE_FILES.rosters(season)));
    const pbp = pbpGameAggregates(await loadNflverseTable(NFLVERSE_FILES.pbp(season), PBP_COLUMNS));
    const counts: Record<string, number> = {};
    counts.games = write(dir, "games", toGameRows(games));
    counts.ids = write(dir, "ids", toPlayerIdRows(ids));
    counts.player_games = write(dir, "player_games", buildPlayerGameRows({
      weeks: playerWeeksFromTable(await loadNflverseTable(NFLVERSE_FILES.playerWeek(season))),
      snaps: snapCountsFromTable(await loadNflverseTable(NFLVERSE_FILES.snapCounts(season))),
      pbpPlayers: pbp.players, ids, seasons,
    }));
    counts.team_games = write(dir, "team_games", buildTeamGameRows({
      games, teamWeeks: teamWeeksFromTable(await loadNflverseTable(NFLVERSE_FILES.teamWeek(season))), pbpTeams: pbp.teams, seasons,
    }));
    counts.injuries = write(dir, "injuries", buildInjuryRows({
      reports: injuriesFromTable(await loadNflverseTable(NFLVERSE_FILES.injuries(season))), ids, seasons,
      existingLogs: new Map(), today: "", logFromWeek: null,
    }));
    counts.depth_charts = write(dir, "depth_charts", toDepthChartRows(
      weeklyDepthCharts(await loadNflverseTable(NFLVERSE_FILES.depthCharts(season)), games), seasons
    ));
    console.log(season, JSON.stringify(counts), `${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
