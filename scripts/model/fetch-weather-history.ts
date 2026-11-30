// ============================================================
// Offline: game weather history for the projection model (stage 8 of the
// 2026-11-29 prediction-model plan), from the Open-Meteo archive (ERA5;
// free, no key; lib/weather/openMeteo.ts).
// ============================================================
//   npx jiti scripts/model/fetch-weather-history.ts [from=2014] [to=2026]
//
// Every stadium weather can reach (lib/weather/nflStadiums.ts: open-air and
// retractable; domes never), one request per stadium per season covering
// Sep 1 – Jan 20 hourly: the game windows of 2018 on (what the team layer
// trains on) and the climate (every season from `from`: the odds for a
// game more than a week out). Games abroad get their own few days.
// Saves .model-data/weather/<stadium>/<season>.json (the hourly series);
// a file already on disk is skipped (rerun to resume), except the season
// still being played, which is read again up to the archive's lag.
// Paced at one request every 3 s (Open-Meteo's free tier counts a long
// date range as several calls: ~10 here, 5,000 an hour allowed).
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { ARCHIVE_LAG_DAYS, fetchArchive, type HourlyWeather } from "../../lib/weather/openMeteo";
import { GAME_VENUE_OVERRIDES, NFL_STADIUMS } from "../../lib/weather/nflStadiums";
import { loadGames, WEATHER_DIR } from "./history";

const PACE_MS = 3_000;
const HOME_STADIUMS_ABROAD = new Set(["LON00", "LON02", "GER00", "MUN01", "FRA00", "BER00", "DUB00", "MAD01", "PAR00", "MEX00", "SAO00", "RIO00", "MEL00"]);
/** Stadiums a team called home only for some seasons. */
const HOME_SEASONS: Record<string, [number, number]> = { LAX97: [2017, 2019], LAX99: [2016, 2019], OAK00: [2014, 2019] };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Rounded and trimmed: the series as saved. */
function slim(h: HourlyWeather): HourlyWeather {
  const r = (xs: (number | null)[] | undefined, d: number) => xs?.map((v) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d));
  return {
    time: h.time, temperature_2m: r(h.temperature_2m, 1), precipitation: r(h.precipitation, 3), snowfall: r(h.snowfall, 3),
    weather_code: h.weather_code, wind_speed_10m: r(h.wind_speed_10m, 1), wind_gusts_10m: r(h.wind_gusts_10m, 1),
  };
}

async function main() {
  const [from = 2014, to = 2026] = process.argv.slice(2).filter((a) => /^\d{4}$/.test(a)).map(Number);
  const lastDay = isoDay(Date.now() - ARCHIVE_LAG_DAYS * 86_400_000);
  const jobs: { stadium: string; file: string; start: string; end: string; live: boolean }[] = [];
  for (const [id, s] of Object.entries(NFL_STADIUMS)) {
    if (s.roof === "dome" || HOME_STADIUMS_ABROAD.has(id)) continue;
    const span = HOME_SEASONS[id];
    for (let season = from; season <= to; season++) {
      if (span && (season < span[0] || season > span[1])) continue;
      const start = `${season}-09-01`;
      let end = `${season + 1}-01-20`;
      const live = end > lastDay;
      if (live) end = lastDay;
      if (end < start) continue;
      jobs.push({ stadium: id, file: path.join(WEATHER_DIR, id, `${season}.json`), start, end, live });
    }
  }
  // Games abroad (and 2025's filed under the home stadium): the kickoff day and the next, per game.
  for (let season = Math.max(from, 2018); season <= Math.min(to, 2025); season++) {
    for (const g of loadGames(season)) {
      const id = GAME_VENUE_OVERRIDES[g.game_id] ?? g.stadium_id;
      if (!id || !HOME_STADIUMS_ABROAD.has(id) || !g.kickoff_at) continue;
      const day = Date.parse(g.kickoff_at);
      jobs.push({ stadium: id, file: path.join(WEATHER_DIR, id, `${g.game_id}.json`), start: isoDay(day), end: isoDay(day + 86_400_000), live: false });
    }
  }

  let done = 0, skipped = 0, failed = 0;
  for (const job of jobs) {
    if (!job.live && fs.existsSync(job.file)) { skipped++; continue; }
    const s = NFL_STADIUMS[job.stadium];
    try {
      const [hourly] = await fetchArchive([{ latitude: s.lat, longitude: s.lon }], job.start, job.end);
      fs.mkdirSync(path.dirname(job.file), { recursive: true });
      fs.writeFileSync(job.file, JSON.stringify({ stadium: job.stadium, start: job.start, end: job.end, fetchedAt: new Date().toISOString(), hourly: slim(hourly) }));
      done++;
    } catch (err) {
      failed++;
      console.error(`${job.stadium} ${job.start}–${job.end}: ${String(err).slice(0, 200)}`);
      if (/429|limit/i.test(String(err))) await sleep(60_000);
    }
    if ((done + failed) % 25 === 0) console.log(`${done + failed + skipped}/${jobs.length} (${done} read, ${skipped} on disk, ${failed} failed)`);
    await sleep(PACE_MS);
  }
  console.log(`Done: ${done} read, ${skipped} already on disk, ${failed} failed, ${jobs.length} jobs → ${WEATHER_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
