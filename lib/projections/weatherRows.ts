// ============================================================
// nfl_game_weather rows (migration 115; stage 8 of the 2026-11-29
// prediction-model plan): which games the nfl-data cron reads weather for,
// and the rows it saves. Pure.
// ============================================================
//   forecast   games ≤ 8 days out whose weather reaches the field, read again
//              every 3 h (hourly in the last 12 h); the row keeps the last
//              read before kickoff, which is what the model saw
//   archive    games played (6+ days ago, the archive's lag) that never got
//              a forecast: the retro runs read them
// ============================================================

import { gameStadiumId, NFL_STADIUMS, weatherReachesField } from "../weather/nflStadiums";
import { ARCHIVE_LAG_DAYS, summarizeWindow, type HourlyWeather } from "../weather/openMeteo";
import { climateInput, liveWeatherInput, weatherInput, windowPrecipProb, type GameWeatherInput, type WeatherClimate } from "./weather";

export const FORECAST_AHEAD_DAYS = 8;
const HOUR = 3_600_000;
const FORECAST_REFRESH_MS = 3 * HOUR;
const FORECAST_REFRESH_NEAR_MS = HOUR;
const NEAR_KICKOFF_MS = 12 * HOUR;

export interface WeatherGame {
  game_id: string;
  season: number;
  week: number;
  kickoff_at: string | null;
  stadium_id: string | null;
  roof: string | null;
}

export interface SavedWeather {
  game_id: string;
  source: string;
  fetched_at: string;
}

export interface GameWeatherRow {
  game_id: string;
  season: number;
  week: number;
  stadium_id: string | null;
  kickoff_at: string | null;
  source: "forecast" | "archive";
  fetched_at: string;
  temp_f: number;
  wind_mph: number;
  gust_mph: number | null;
  precip_in: number;
  snow_in: number;
  precip_prob: number | null;
  weather_code: number | null;
}

/** The game's stadium when its weather reaches the field and the stadium has coordinates, else null. */
export function weatherStadium(g: WeatherGame): string | null {
  const id = gameStadiumId(g);
  return id && NFL_STADIUMS[id] && weatherReachesField(id, g.roof) ? id : null;
}

/** Games whose forecast should be read now. */
export function forecastDue(games: readonly WeatherGame[], saved: readonly SavedWeather[], now: number): WeatherGame[] {
  const savedBy = new Map(saved.map((s) => [s.game_id, s]));
  return games.filter((g) => {
    const kickoff = g.kickoff_at ? Date.parse(g.kickoff_at) : NaN;
    if (!Number.isFinite(kickoff) || kickoff <= now || kickoff - now > FORECAST_AHEAD_DAYS * 86_400_000) return false;
    if (!weatherStadium(g)) return false;
    const s = savedBy.get(g.game_id);
    if (!s || s.source !== "forecast") return true;
    const age = now - Date.parse(s.fetched_at);
    return age >= (kickoff - now <= NEAR_KICKOFF_MS ? FORECAST_REFRESH_NEAR_MS : FORECAST_REFRESH_MS);
  });
}

/** Games played without any weather saved, old enough for the archive. */
export function archiveDue(games: readonly WeatherGame[], saved: readonly SavedWeather[], now: number): WeatherGame[] {
  const have = new Set(saved.map((s) => s.game_id));
  return games.filter((g) => {
    const kickoff = g.kickoff_at ? Date.parse(g.kickoff_at) : NaN;
    return Number.isFinite(kickoff) && now - kickoff >= ARCHIVE_LAG_DAYS * 86_400_000 && !have.has(g.game_id) && !!weatherStadium(g);
  });
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The date span (UTC days) that covers every game's window. */
export function dateSpan(games: readonly WeatherGame[]): { start: string; end: string } | null {
  const kicks = games.map((g) => Date.parse(g.kickoff_at ?? "")).filter(Number.isFinite);
  if (kicks.length === 0) return null;
  return { start: isoDay(Math.min(...kicks)), end: isoDay(Math.max(...kicks) + 4 * HOUR) };
}

/** One game's row from its stadium's hourly series; null when the series doesn't cover the window. */
export function weatherRow(
  g: WeatherGame, source: GameWeatherRow["source"], hourly: HourlyWeather & { precipitation_probability?: (number | null)[] }, fetchedAt: string
): GameWeatherRow | null {
  const kickoff = Date.parse(g.kickoff_at ?? "");
  if (!Number.isFinite(kickoff)) return null;
  const w = summarizeWindow(hourly, kickoff);
  if (!w) return null;
  return {
    game_id: g.game_id, season: g.season, week: g.week, stadium_id: gameStadiumId(g), kickoff_at: g.kickoff_at, source, fetched_at: fetchedAt,
    temp_f: w.temperature_f, wind_mph: w.wind_mph, gust_mph: w.gust_mph, precip_in: w.precip_in, snow_in: w.snow_in,
    precip_prob: source === "forecast" ? windowPrecipProb(hourly, kickoff) : null, weather_code: w.weather_code,
  };
}

/** A saved row as the model's input. */
export function savedWeatherInput(r: Pick<GameWeatherRow, "source" | "temp_f" | "wind_mph" | "precip_in" | "snow_in" | "precip_prob" | "gust_mph" | "weather_code">): GameWeatherInput {
  return weatherInput(r.source === "archive" ? "archive" : "forecast", {
    temperature_f: r.temp_f, wind_mph: r.wind_mph, precip_in: r.precip_in ?? 0, snow_in: r.snow_in ?? 0,
    humidity: null, gust_mph: r.gust_mph ?? null, weather_code: r.weather_code ?? null,
  }, r.precip_prob ?? null);
}

/**
 * The weather the model reads for each of the season's games: none where it can't reach the field; ahead, the saved
 * forecast when the game is a week or less away, else the stadium's climate; played, what was saved (the last
 * forecast before kickoff, or the archive), else the climate.
 */
export function modelWeatherByGame(
  games: readonly WeatherGame[], saved: readonly (Pick<GameWeatherRow, "game_id" | "source" | "temp_f" | "wind_mph" | "precip_in" | "snow_in" | "precip_prob" | "gust_mph" | "weather_code">)[],
  climate: WeatherClimate | null, now: number
): Map<string, GameWeatherInput | null> {
  const savedBy = new Map(saved.map((r) => [r.game_id, r]));
  const out = new Map<string, GameWeatherInput | null>();
  for (const g of games) {
    const stadium = weatherStadium(g);
    const kickoff = Date.parse(g.kickoff_at ?? "");
    if (!stadium || !Number.isFinite(kickoff)) { out.set(g.game_id, null); continue; }
    const row = savedBy.get(g.game_id);
    if (kickoff > now) {
      out.set(g.game_id, liveWeatherInput({ kickoffMs: kickoff, now, stadiumId: stadium, forecast: row?.source === "forecast" ? savedWeatherInput(row) : null, climate }));
    } else {
      out.set(g.game_id, row ? savedWeatherInput(row) : climateInput(climate, stadium, kickoff));
    }
  }
  return out;
}
