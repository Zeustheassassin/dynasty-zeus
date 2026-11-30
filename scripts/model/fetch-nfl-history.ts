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
// depth_charts, ids; plus roster_status (stage 9: each week's roster status,
// ACT / INA = game-day inactive / RES = IR, PUP, NFI / CUT / DEV = practice
// squad, for the availability fit; offline only). Only a season's missing
// files are built (all of them with --force). Free public files (GitHub
// releases), ~30 MB a season.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { loadNflverseTable, NFLVERSE_FILES } from "../../lib/server/nflverse";
import { PBP_COLUMNS, pbpGameAggregates } from "../../lib/nflverse/pbp";
import {
  gamesFromTable, injuriesFromTable, playerIdsFromRosters, playerWeeksFromTable, rosterStatusFromTable, snapCountsFromTable, teamWeeksFromTable,
  weeklyDepthCharts,
} from "../../lib/nflverse/weekly";
import {
  buildInjuryRows, buildPlayerGameRows, buildTeamGameRows, toDepthChartRows, toGameRows, toPlayerIdRows,
} from "../../lib/nflverse/ingest";

const OUT = path.resolve(__dirname, "../../.model-data/nflverse");
const FILES = ["games", "player_games", "team_games", "injuries", "depth_charts", "ids", "roster_status"] as const;

const args = process.argv.slice(2);
const force = args.includes("--force");
const [first = 2018, last = 2025] = args.filter((a) => /^\d{4}$/.test(a)).map(Number);

const write = (dir: string, name: string, rows: unknown[]) => {
  fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(rows));
  return rows.length;
};

/** Loads a table once, the first time a file needs it. */
const lazy = <T>(load: () => Promise<T>) => {
  let p: Promise<T> | null = null;
  return () => (p ??= load());
};

async function main() {
  const scheduleT = lazy(() => loadNflverseTable(NFLVERSE_FILES.schedule()));
  for (let season = first; season <= last; season++) {
    const dir = path.join(OUT, String(season));
    const missing = FILES.filter((f) => force || !fs.existsSync(path.join(dir, `${f}.json`)));
    if (missing.length === 0) {
      console.log(season, "already saved");
      continue;
    }
    fs.mkdirSync(dir, { recursive: true });
    const t0 = Date.now();
    const seasons = new Set([season]);
    const rostersT = lazy(() => loadNflverseTable(NFLVERSE_FILES.rosters(season)));
    const games = lazy(async () => gamesFromTable(await scheduleT(), seasons).filter((g) => g.gameType === "REG"));
    const ids = lazy(async () => playerIdsFromRosters(await rostersT()));
    const pbp = lazy(async () => pbpGameAggregates(await loadNflverseTable(NFLVERSE_FILES.pbp(season), PBP_COLUMNS)));
    const builders: Record<(typeof FILES)[number], () => Promise<unknown[]>> = {
      games: async () => toGameRows(await games()),
      ids: async () => toPlayerIdRows(await ids()),
      player_games: async () => buildPlayerGameRows({
        weeks: playerWeeksFromTable(await loadNflverseTable(NFLVERSE_FILES.playerWeek(season))),
        snaps: snapCountsFromTable(await loadNflverseTable(NFLVERSE_FILES.snapCounts(season))),
        pbpPlayers: (await pbp()).players, ids: await ids(), seasons,
      }),
      team_games: async () => buildTeamGameRows({
        games: await games(), teamWeeks: teamWeeksFromTable(await loadNflverseTable(NFLVERSE_FILES.teamWeek(season))), pbpTeams: (await pbp()).teams, seasons,
      }),
      injuries: async () => buildInjuryRows({
        reports: injuriesFromTable(await loadNflverseTable(NFLVERSE_FILES.injuries(season))), ids: await ids(), seasons,
        existingLogs: new Map(), today: "", logFromWeek: null,
      }),
      depth_charts: async () => toDepthChartRows(weeklyDepthCharts(await loadNflverseTable(NFLVERSE_FILES.depthCharts(season)), await games()), seasons),
      roster_status: async () => rosterStatusFromTable(await rostersT()).filter((r) => r.season === season),
    };
    const counts: Record<string, number> = {};
    for (const f of missing) counts[f] = write(dir, f, await builders[f]());
    console.log(season, JSON.stringify(counts), `${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
