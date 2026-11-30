// ============================================================
// Game weather for the projection model (stage 8 of the 2026-11-29
// prediction-model plan). Pure.
// ============================================================
// A game's weather is its window (kickoff hour + 3, openMeteo.ts) at the
// stadium: the archive (ERA5) for games played (what the team layer trains
// on), Open-Meteo's forecast for a game a week or less away, and the
// stadium's climate beyond that (the odds for that week of the season and
// time of day over 2014–2025: the user's "Chicago in week 17 at 14°F").
// Weather that can't reach the field (a dome, a closed or not-yet-called
// retractable roof) is no weather: every feature 0, like the indoor games.
//
// The team layer reads five numbers (WEATHER_FEATURES):
//   wx_wind     mean wind over the window (mph)
//   wx_wind_hi  wind past 15 mph (passing falls off faster)
//   wx_cold     degrees below 40°F
//   wx_wet      rain + melted snow over the window (inches, capped at 0.6)
//   wx_snow     snowfall over the window (inches, capped at 3)
// A climate game gets each feature's average over the past seasons'
// samples (the team layer is linear, so that's its expected effect).
// ============================================================

import { summarizeWindow, type GameWeatherSummary, type HourlyWeather } from "../weather/openMeteo";

const ET_HOUR = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" });
const easternHourOf = (ms: number): number => Number(ET_HOUR.format(new Date(ms))) % 24;

export const WEATHER_FEATURES = ["wx_wind", "wx_wind_hi", "wx_cold", "wx_wet", "wx_snow"] as const;
const NONE = WEATHER_FEATURES.map(() => 0);

/** A forecast is used this many days out at most; past that, the climate. */
export const FORECAST_MAX_DAYS = 7;

export type WeatherSource = "archive" | "forecast" | "climate";

export interface ClimateOdds {
  /** Share of past games' windows with: mean wind ≥ 15 mph, temperature ≤ 32°F, ≥ 0.05" of rain, ≥ 0.1" of snow. */
  wind15: number;
  freeze: number;
  wet: number;
  snow: number;
}

/** What the model and the hub read for one game. */
export interface GameWeatherInput {
  source: WeatherSource;
  /** WEATHER_FEATURES order. */
  features: number[];
  temp_f: number;
  wind_mph: number;
  precip_in: number;
  snow_in: number;
  /** Forecast: the chance of rain in the wettest hour (%). */
  precip_prob: number | null;
  /** Climate only. */
  odds: ClimateOdds | null;
}

/** The feature values of one window's weather. */
export function weatherFeatureValues(w: Pick<GameWeatherSummary, "temperature_f" | "wind_mph" | "precip_in" | "snow_in">): number[] {
  return [
    w.wind_mph,
    Math.max(0, w.wind_mph - 15),
    Math.max(0, 40 - w.temperature_f),
    Math.min(Math.max(0, w.precip_in), 0.6),
    Math.min(Math.max(0, w.snow_in), 3),
  ];
}

/** A summarized window (archive or forecast) as the model's input. */
export function weatherInput(source: Exclude<WeatherSource, "climate">, w: GameWeatherSummary, precipProb: number | null = null): GameWeatherInput {
  return {
    source, features: weatherFeatureValues(w), temp_f: w.temperature_f, wind_mph: w.wind_mph,
    precip_in: w.precip_in, snow_in: w.snow_in, precip_prob: precipProb, odds: null,
  };
}

/** The features the team layer reads: 0s when the game has no weather (indoors, or unknown). */
export const weatherFeaturesOf = (w: GameWeatherInput | null | undefined): number[] => w?.features ?? NONE;

// ── The climate ──────────────────────────────────────────────

/** Kickoff bands: before 6 pm ET, and night. */
export const CLIMATE_BANDS = ["day", "night"] as const;
export type ClimateBand = (typeof CLIMATE_BANDS)[number];
/** The representative kickoff of each band (Eastern hour, minutes). */
const BAND_KICKOFF: Record<ClimateBand, [number, number]> = { day: [13, 0], night: [20, 15] };
/** Days per bucket, counted from Sep 1 of the season. */
export const CLIMATE_BUCKET_DAYS = 7;
/** Buckets: Sep 1 through mid-January. */
export const CLIMATE_BUCKETS = 21;

export interface ClimateEntry {
  /** Mean of each WEATHER_FEATURES value over the samples. */
  f: number[];
  temp: number;
  wind: number;
  precip: number;
  snow: number;
  odds: ClimateOdds;
  n: number;
}

export interface WeatherClimate {
  builtAt: string;
  years: [number, number];
  /** stadium id → band → bucket → entry (null = no samples). */
  stadiums: Record<string, Record<ClimateBand, (ClimateEntry | null)[]>>;
}

export const bandOf = (kickoffMs: number): ClimateBand => {
  return easternHourOf(kickoffMs) >= 18 ? "night" : "day";
};

/** The season a date belongs to (January → the season before) and its day count from Sep 1. */
export function seasonDay(ms: number): { season: number; day: number } {
  const d = new Date(ms);
  const season = d.getUTCMonth() < 6 ? d.getUTCFullYear() - 1 : d.getUTCFullYear();
  return { season, day: Math.floor((ms - Date.UTC(season, 8, 1)) / 86_400_000) };
}

export const bucketOf = (ms: number): number => Math.max(0, Math.min(CLIMATE_BUCKETS - 1, Math.floor(seasonDay(ms).day / CLIMATE_BUCKET_DAYS)));

/** The UTC instant of an Eastern wall-clock time on a calendar day (DST handled by trying both offsets). */
export function easternToUtc(year: number, month: number, day: number, hour: number, minute = 0): number {
  for (const offset of [4, 5]) {
    const t = Date.UTC(year, month, day, hour + offset, minute);
    if (easternHourOf(t) === hour) return t;
  }
  return Date.UTC(year, month, day, hour + 5, minute);
}

/**
 * One stadium's climate from its hourly series (one per past season): every day of every series, at each band's
 * representative kickoff, summarized like a game and averaged per bucket.
 */
export function stadiumClimate(series: readonly HourlyWeather[]): Record<ClimateBand, (ClimateEntry | null)[]> {
  const acc = Object.fromEntries(CLIMATE_BANDS.map((b) => [b, Array.from({ length: CLIMATE_BUCKETS }, () => ({
    f: NONE.map(() => 0), temp: 0, wind: 0, precip: 0, snow: 0, wind15: 0, freeze: 0, wet: 0, snowy: 0, n: 0,
  }))])) as Record<ClimateBand, { f: number[]; temp: number; wind: number; precip: number; snow: number; wind15: number; freeze: number; wet: number; snowy: number; n: number }[]>;
  for (const h of series) {
    if (!h.time?.length) continue;
    const first = Date.parse(`${h.time[0]}Z`);
    const last = Date.parse(`${h.time[h.time.length - 1]}Z`);
    for (let t = Date.UTC(new Date(first).getUTCFullYear(), new Date(first).getUTCMonth(), new Date(first).getUTCDate()); t <= last; t += 86_400_000) {
      const d = new Date(t);
      const { day } = seasonDay(t);
      if (day < 0 || day >= CLIMATE_BUCKETS * CLIMATE_BUCKET_DAYS) continue;
      const bucket = Math.floor(day / CLIMATE_BUCKET_DAYS);
      for (const band of CLIMATE_BANDS) {
        const [hh, mm] = BAND_KICKOFF[band];
        const kickoff = easternToUtc(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hh, mm);
        const w = summarizeWindow(h, kickoff);
        if (!w) continue;
        const a = acc[band][bucket];
        weatherFeatureValues(w).forEach((v, k) => { a.f[k] += v; });
        a.temp += w.temperature_f; a.wind += w.wind_mph; a.precip += w.precip_in; a.snow += w.snow_in;
        if (w.wind_mph >= 15) a.wind15++;
        if (w.temperature_f <= 32) a.freeze++;
        if (w.precip_in >= 0.05) a.wet++;
        if (w.snow_in >= 0.1) a.snowy++;
        a.n++;
      }
    }
  }
  const r = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
  return Object.fromEntries(CLIMATE_BANDS.map((band) => [band, acc[band].map((a): ClimateEntry | null => a.n === 0 ? null : {
    f: a.f.map((v) => r(v / a.n, 3)), temp: r(a.temp / a.n, 1), wind: r(a.wind / a.n, 1), precip: r(a.precip / a.n, 3), snow: r(a.snow / a.n, 3),
    odds: { wind15: r(a.wind15 / a.n), freeze: r(a.freeze / a.n), wet: r(a.wet / a.n), snow: r(a.snowy / a.n) }, n: a.n,
  })])) as Record<ClimateBand, (ClimateEntry | null)[]>;
}

/** A game's climate (the stadium's odds for its week of the season and time of day), null without one. */
export function climateInput(climate: WeatherClimate | null | undefined, stadiumId: string | null, kickoffMs: number): GameWeatherInput | null {
  const s = stadiumId ? climate?.stadiums[stadiumId] : undefined;
  const e = s?.[bandOf(kickoffMs)]?.[bucketOf(kickoffMs)];
  if (!e) return null;
  return { source: "climate", features: [...e.f], temp_f: e.temp, wind_mph: e.wind, precip_in: e.precip, snow_in: e.snow, precip_prob: null, odds: { ...e.odds } };
}

/**
 * The weather a live projection uses for a game whose weather reaches the field: the saved forecast when the game
 * is a week or less away, the climate otherwise (or when no forecast was saved).
 */
export function liveWeatherInput(opts: {
  kickoffMs: number; now: number; stadiumId: string | null; forecast: GameWeatherInput | null; climate: WeatherClimate | null;
}): GameWeatherInput | null {
  const daysOut = (opts.kickoffMs - opts.now) / 86_400_000;
  if (opts.forecast && daysOut <= FORECAST_MAX_DAYS) return opts.forecast;
  return climateInput(opts.climate, opts.stadiumId, opts.kickoffMs);
}

/** The forecast's chance of rain over the window: the wettest hour's (%), null when the forecast has none. */
export function windowPrecipProb(hourly: HourlyWeather & { precipitation_probability?: (number | null)[] }, kickoffMs: number, hours = 4): number | null {
  const probs = hourly.precipitation_probability;
  if (!probs) return null;
  const first = Math.floor(kickoffMs / 3_600_000) * 3_600_000;
  let best: number | null = null;
  for (let h = 0; h < hours; h++) {
    const i = hourly.time.findIndex((t) => Date.parse(`${t}Z`) === first + h * 3_600_000);
    const v = i >= 0 ? probs[i] : null;
    if (v != null && Number.isFinite(v)) best = Math.max(best ?? 0, v);
  }
  return best;
}

/** One line for the reasons and the hub: "38°F, wind 17 mph, rain likely (70%)" / "climate: 24°F avg, 31% windy". */
export function weatherLine(w: GameWeatherInput): string {
  const parts = [`${Math.round(w.temp_f)}°F`, `wind ${Math.round(w.wind_mph)} mph`];
  if (w.source === "climate" && w.odds) {
    const odds: string[] = [];
    if (w.odds.wind15 >= 0.1) odds.push(`${Math.round(w.odds.wind15 * 100)}% chance of 15+ mph wind`);
    if (w.odds.freeze >= 0.1) odds.push(`${Math.round(w.odds.freeze * 100)}% freezing`);
    if (w.odds.wet >= 0.1) odds.push(`${Math.round(w.odds.wet * 100)}% rain`);
    if (w.odds.snow >= 0.05) odds.push(`${Math.round(w.odds.snow * 100)}% snow`);
    return `Typical weather for that week (no forecast yet): ${parts.join(", ")}${odds.length ? `; ${odds.join(", ")}` : ""}`;
  }
  if (w.snow_in >= 0.1) parts.push(`snow ${w.snow_in.toFixed(1)}"`);
  else if (w.precip_in >= 0.05) parts.push(`rain ${w.precip_in.toFixed(2)}"`);
  if (w.precip_prob != null && w.precip_prob >= 30) parts.push(`${Math.round(w.precip_prob)}% chance of rain`);
  return `${w.source === "forecast" ? "Forecast" : "Weather"}: ${parts.join(", ")}`;
}
