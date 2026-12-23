import { describe, it, expect } from "vitest";
import {
  bandOf, bucketOf, climateInput, easternToUtc, liveWeatherInput, seasonDay, stadiumClimate, weatherFeatureValues, weatherFeaturesOf,
  weatherInput, weatherLine, windowPrecipProb, WEATHER_FEATURES, type WeatherClimate,
} from "@/lib/projections/weather";
import { gameStadiumId, playedIndoors, weatherReachesField } from "@/lib/weather/nflStadiums";
import { archiveDue, dateSpan, forecastDue, modelWeatherByGame, savedWeatherInput, weatherRow, type WeatherGame } from "@/lib/projections/weatherRows";
import type { HourlyWeather } from "@/lib/weather/openMeteo";

const HOUR = 3_600_000;

/** An hourly series from `startIso` (UTC hour), every hour the same values. */
function series(startIso: string, hours: number, v: { temp: number; wind: number; precip?: number; snow?: number; prob?: number }) {
  const t0 = Date.parse(`${startIso}Z`); // Open-Meteo's GMT hours: no zone in the string
  const time = Array.from({ length: hours }, (_, i) => new Date(t0 + i * HOUR).toISOString().slice(0, 16));
  const fill = (x: number) => time.map(() => x);
  return {
    time, temperature_2m: fill(v.temp), wind_speed_10m: fill(v.wind), wind_gusts_10m: fill(v.wind + 8), relative_humidity_2m: fill(70),
    precipitation: fill(v.precip ?? 0), snowfall: fill(v.snow ?? 0), weather_code: fill(3), precipitation_probability: fill(v.prob ?? 10),
  } satisfies HourlyWeather & { precipitation_probability: number[] };
}

describe("stadiums", () => {
  it("domes never get weather, retractable roofs only when nflverse says open, open-air always", () => {
    expect(weatherReachesField("DET00", "dome")).toBe(false);
    expect(weatherReachesField("ATL97", "open")).toBe(true);
    expect(weatherReachesField("ATL97", null)).toBe(false); // not called yet = closed
    expect(weatherReachesField("CHI98", "outdoors")).toBe(true);
    expect(weatherReachesField("ZZZ00", null)).toBe(true);
    expect(weatherReachesField("MUN01", "dome")).toBe(false);
  });
  it("indoors: nflverse's roof once it gives one, the stadium's build before that (a roof not called yet = closed)", () => {
    expect(playedIndoors("DET00", "dome")).toBe(true);
    expect(playedIndoors("ATL97", "closed")).toBe(true);
    expect(playedIndoors("ATL97", "open")).toBe(false);
    expect(playedIndoors("CHI98", "outdoors")).toBe(false);
    // Not called yet: the retractable roof reads closed, as its weather does; a dome is a dome; open air stays open.
    expect(playedIndoors("ATL97", null)).toBe(true);
    expect(playedIndoors("IND00", "")).toBe(true);
    expect(playedIndoors("MIN01", null)).toBe(true);
    expect(playedIndoors("CHI98", null)).toBe(false);
    expect(playedIndoors("ZZZ00", null)).toBe(false);
    expect(playedIndoors(null, null)).toBe(false);
    // A game under a temporary cover in an open-air stadium: nflverse's word.
    expect(playedIndoors("MUN01", "dome")).toBe(true);
  });
  it("fixes 2025's games abroad that nflverse files under the home stadium", () => {
    expect(gameStadiumId({ game_id: "2025_04_MIN_PIT", stadium_id: "PIT00" })).toBe("DUB00");
    expect(gameStadiumId({ game_id: "2025_05_X_Y", stadium_id: "PIT00" })).toBe("PIT00");
  });
});

describe("weather features", () => {
  it("wind, wind past 15, degrees below 40, rain and snow (capped)", () => {
    expect(weatherFeatureValues({ temperature_f: 22, wind_mph: 21, precip_in: 0.9, snow_in: 5 })).toEqual([21, 6, 18, 0.6, 3]);
    expect(weatherFeatureValues({ temperature_f: 70, wind_mph: 5, precip_in: 0, snow_in: 0 })).toEqual([5, 0, 0, 0, 0]);
    expect(weatherFeaturesOf(null)).toEqual(WEATHER_FEATURES.map(() => 0));
  });
  it("reads a window's chance of rain as its wettest hour", () => {
    const h = series("2026-12-06T17:00", 8, { temp: 40, wind: 10, prob: 20 });
    h.precipitation_probability[3] = 80;
    expect(windowPrecipProb(h, Date.parse("2026-12-06T18:00:00Z"))).toBe(80);
    expect(windowPrecipProb({ time: h.time }, Date.parse("2026-12-06T18:00:00Z"))).toBeNull();
  });
});

describe("the climate", () => {
  it("knows its season day, bucket and kickoff band", () => {
    expect(seasonDay(Date.UTC(2026, 8, 1))).toEqual({ season: 2026, day: 0 });
    expect(seasonDay(Date.UTC(2027, 0, 3)).season).toBe(2026);
    expect(bucketOf(Date.UTC(2026, 11, 15))).toBe(Math.floor(105 / 7));
    expect(bandOf(Date.parse("2026-12-06T18:00:00Z"))).toBe("day"); // 1 pm ET
    expect(bandOf(Date.parse("2026-12-08T01:15:00Z"))).toBe("night"); // 8:15 pm ET
    expect(new Date(easternToUtc(2026, 11, 6, 13)).toISOString()).toBe("2026-12-06T18:00:00.000Z");
    expect(new Date(easternToUtc(2026, 8, 13, 13)).toISOString()).toBe("2026-09-13T17:00:00.000Z");
  });

  it("averages every day's window per bucket and band, with the odds", () => {
    // Two seasons of Dec 1–14 at a cold, windy stadium: one season 20°F / 20 mph, the other 40°F / 10 mph.
    const a = series("2024-12-01T00:00", 14 * 24, { temp: 20, wind: 20 });
    const b = series("2025-12-01T00:00", 14 * 24, { temp: 40, wind: 10, precip: 0.02 });
    const c = stadiumClimate([a, b]);
    const bucket = bucketOf(Date.UTC(2025, 11, 7));
    const e = c.day[bucket]!;
    expect(e.temp).toBeCloseTo(30, 5);
    expect(e.odds.wind15).toBeCloseTo(0.5, 5);
    expect(e.odds.freeze).toBeCloseTo(0.5, 5);
    expect(e.odds.wet).toBeCloseTo(0.5, 5); // 4 h × 0.02"
    // The feature means are the means of the features (wind past 15: 5 and 0).
    expect(e.f[1]).toBeCloseTo(2.5, 5);
    expect(c.day[0]).toBeNull();
  });

  it("a game more than a week out reads the climate; a week or less, the forecast", () => {
    const climate: WeatherClimate = { builtAt: "", years: [2014, 2025], stadiums: {} };
    const k = Date.parse("2027-01-03T18:00:00Z");
    climate.stadiums.CHI98 = stadiumClimate([series("2025-12-28T00:00", 10 * 24, { temp: 14, wind: 16 })]);
    const forecast = weatherInput("forecast", { temperature_f: 30, wind_mph: 8, precip_in: 0, snow_in: 0, humidity: null, gust_mph: null, weather_code: null });
    const far = liveWeatherInput({ kickoffMs: k, now: k - 20 * 86_400_000, stadiumId: "CHI98", forecast, climate });
    expect(far?.source).toBe("climate");
    expect(far?.temp_f).toBeCloseTo(14, 5);
    expect(weatherLine(far!)).toContain("Typical weather");
    const near = liveWeatherInput({ kickoffMs: k, now: k - 3 * 86_400_000, stadiumId: "CHI98", forecast, climate });
    expect(near?.source).toBe("forecast");
    expect(climateInput(climate, "MIA00", k)).toBeNull();
  });
});

describe("nfl_game_weather rows", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  const g = (id: string, kickoff: string, stadium: string, roof: string | null = "outdoors"): WeatherGame =>
    ({ game_id: id, season: 2026, week: 13, kickoff_at: kickoff, stadium_id: stadium, roof });

  it("reads forecasts for outdoor games ≤ 8 days out, every 3 h (hourly in the last 12 h)", () => {
    const games = [
      g("chi", "2026-12-06T18:00:00Z", "CHI98"), g("det", "2026-12-06T18:00:00Z", "DET00", "dome"),
      g("atl", "2026-12-06T18:00:00Z", "ATL97", null), g("far", "2026-12-20T18:00:00Z", "BUF00"),
      g("past", "2026-11-29T18:00:00Z", "BUF00"), g("soon", "2026-12-01T20:00:00Z", "GNB00"),
    ];
    expect(forecastDue(games, [], now).map((x) => x.game_id)).toEqual(["chi", "soon"]);
    const saved = [
      { game_id: "chi", source: "forecast", fetched_at: new Date(now - 2 * HOUR).toISOString() },
      { game_id: "soon", source: "forecast", fetched_at: new Date(now - 1.5 * HOUR).toISOString() },
    ];
    expect(forecastDue(games, saved, now).map((x) => x.game_id)).toEqual(["soon"]);
    expect(dateSpan(games.slice(0, 1))).toEqual({ start: "2026-12-06", end: "2026-12-06" });
  });

  it("backfills played games without weather from the archive, 6+ days on", () => {
    const games = [g("old", "2026-11-15T18:00:00Z", "CHI98"), g("recent", "2026-11-29T18:00:00Z", "CHI98"), g("had", "2026-11-08T18:00:00Z", "CHI98")];
    expect(archiveDue(games, [{ game_id: "had", source: "forecast", fetched_at: "" }], now).map((x) => x.game_id)).toEqual(["old"]);
  });

  it("summarizes the stadium's series into a row, and the model reads it back", () => {
    const game = g("chi", "2026-12-06T18:00:00Z", "CHI98");
    const row = weatherRow(game, "forecast", series("2026-12-06T00:00", 30, { temp: 25, wind: 18, precip: 0.05, prob: 60 }), "2026-12-01T12:00:00Z")!;
    expect(row).toMatchObject({ game_id: "chi", source: "forecast", temp_f: 25, wind_mph: 18, precip_in: 0.2, precip_prob: 60, stadium_id: "CHI98" });
    expect(savedWeatherInput(row).features).toEqual([18, 3, 15, 0.2, 0]);
    expect(weatherRow(game, "forecast", { time: [] }, "")).toBeNull();
  });

  it("picks each game's weather for the model: none indoors, forecast ≤ 7 days, climate beyond, what was saved for games played", () => {
    const climate: WeatherClimate = { builtAt: "", years: [2014, 2025], stadiums: { CHI98: stadiumClimate([series("2025-12-01T00:00", 40 * 24, { temp: 20, wind: 12 })]) } };
    const games = [
      g("near", "2026-12-06T18:00:00Z", "CHI98"), g("far", "2026-12-27T18:00:00Z", "CHI98"),
      g("dome", "2026-12-06T18:00:00Z", "DET00", "dome"), g("played", "2026-11-22T18:00:00Z", "CHI98"),
    ];
    const saved = [
      { game_id: "near", source: "forecast" as const, temp_f: 33, wind_mph: 9, gust_mph: null, precip_in: 0, snow_in: 0, precip_prob: 10, weather_code: 3 },
      { game_id: "far", source: "forecast" as const, temp_f: 50, wind_mph: 2, gust_mph: null, precip_in: 0, snow_in: 0, precip_prob: 0, weather_code: 0 },
      { game_id: "played", source: "archive" as const, temp_f: 28, wind_mph: 14, gust_mph: null, precip_in: 0, snow_in: 0.3, precip_prob: null, weather_code: 73 },
    ];
    const m = modelWeatherByGame(games, saved, climate, now);
    expect(m.get("near")?.source).toBe("forecast");
    expect(m.get("far")?.source).toBe("climate");
    expect(m.get("dome")).toBeNull();
    expect(m.get("played")).toMatchObject({ source: "archive", temp_f: 28 });
  });
});
