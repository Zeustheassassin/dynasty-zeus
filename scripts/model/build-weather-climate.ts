// ============================================================
// Offline: each stadium's climate for games more than a week out (stage 8
// of the 2026-11-29 prediction-model plan; lib/projections/weather.ts).
// ============================================================
//   npx jiti scripts/model/build-weather-climate.ts [from=2014] [to=2025]
//
// Reads .model-data/weather/<stadium>/<season>.json (fetch-weather-history.ts)
// for the finished seasons from–to and writes
// lib/projections/models/weatherClimate.json: per stadium, per kickoff band
// (day / night) and 7-day bucket from Sep 1, the average of each weather
// feature and the odds of wind, cold, rain and snow. Averages over the
// stadium's whole history, no player or game rows: small and public.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { NFL_STADIUMS } from "../../lib/weather/nflStadiums";
import type { HourlyWeather } from "../../lib/weather/openMeteo";
import { stadiumClimate, type WeatherClimate } from "../../lib/projections/weather";
import { WEATHER_DIR } from "./history";

const OUT = path.resolve(__dirname, "../../lib/projections/models/weatherClimate.json");

function main() {
  const [from = 2014, to = 2025] = process.argv.slice(2).filter((a) => /^\d{4}$/.test(a)).map(Number);
  const out: WeatherClimate = { builtAt: new Date().toISOString(), years: [from, to], stadiums: {} };
  for (const id of Object.keys(NFL_STADIUMS)) {
    const series: HourlyWeather[] = [];
    for (let season = from; season <= to; season++) {
      const file = path.join(WEATHER_DIR, id, `${season}.json`);
      if (fs.existsSync(file)) series.push((JSON.parse(fs.readFileSync(file, "utf8")) as { hourly: HourlyWeather }).hourly);
    }
    if (series.length === 0) continue;
    out.stadiums[id] = stadiumClimate(series);
    const dec = out.stadiums[id].day[15];
    console.log(`${id.padEnd(6)} ${series.length} seasons · mid-Dec day: ${dec ? `${dec.temp}°F, wind ${dec.wind}, P(15+ mph) ${dec.odds.wind15}, P(≤32°F) ${dec.odds.freeze}, P(rain) ${dec.odds.wet}, P(snow) ${dec.odds.snow}` : "–"}`);
  }
  fs.writeFileSync(OUT, JSON.stringify(out) + "\n");
  console.log(`Saved ${path.relative(process.cwd(), OUT)} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB, ${Object.keys(out.stadiums).length} stadiums)`);
}

main();
