// ============================================================
// Offline: RotoWire's weekly projections from Sleeper's archive, the
// industry benchmark of the backtest (stage 3 of the 2026-11-29
// prediction-model plan).
// ============================================================
//   npx jiti scripts/model/fetch-rotowire-history.ts [first=2022] [last=2025] [--force]
//
// Sleeper's projections endpoint still serves past weeks (RotoWire's last
// numbers before the games: players ruled out read 0, checked on 2023 week 7).
// One call per week for QB / RB / WR / TE (~1.9 MB), mapped by the stage-1
// parser (mapSleeperProjections: Sleeper stat keys, ranks and pre-scored
// totals dropped, players with no projected volume left out) into
// .model-data/rotowire/<season>.json (git-ignored). Public data, no key;
// ~1 call a second, far under Sleeper's 1,000 a minute.
// ============================================================

import fs from "node:fs";
import { SLEEPER_PROJECTIONS_BASE } from "../../lib/constants";
import { mapSleeperProjections, type SleeperProjectionItem } from "../../lib/projections/sourceRows";
import { MAX_REG_WEEK } from "../../lib/nflverse/ingest";
import { rotowireFile, writeJson, type RotowireSeason } from "./history";

const args = process.argv.slice(2);
const force = args.includes("--force");
const [first = 2022, last = 2025] = args.filter((a) => /^\d{4}$/.test(a)).map(Number);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchWeek(season: number, week: number): Promise<SleeperProjectionItem[]> {
  const url = `${SLEEPER_PROJECTIONS_BASE}/${season}/${week}?season_type=regular&position[]=QB&position[]=RB&position[]=WR&position[]=TE`;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (res.ok) {
        const data = await res.json();
        return Array.isArray(data) ? data : [];
      }
      if (attempt >= 4) throw new Error(`${season} week ${week}: HTTP ${res.status}`);
    } catch (err) {
      if (attempt >= 4) throw err;
    }
    await sleep(5_000 * attempt);
  }
}

async function main() {
  for (let season = first; season <= last; season++) {
    const file = rotowireFile(season);
    if (!force && fs.existsSync(file)) {
      console.log(season, "already saved");
      continue;
    }
    const out: RotowireSeason = { season, fetchedAt: new Date().toISOString(), weeks: {} };
    for (let week = 1; week <= MAX_REG_WEEK; week++) {
      const rows = mapSleeperProjections(await fetchWeek(season, week));
      if (rows.length > 0) out.weeks[String(week)] = rows.map((r) => ({ id: r.sleeperId!, pos: r.position, team: r.team, stats: r.stats }));
      console.log(season, `week ${week}`, rows.length);
      await sleep(1_000);
    }
    writeJson(file, out);
    console.log(season, "saved", Object.keys(out.weeks).length, "weeks", `${(fs.statSync(file).size / 1e6).toFixed(1)} MB`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
