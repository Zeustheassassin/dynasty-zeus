import { describe, it, expect } from "vitest";
import { chartSeries, highLow, historySpanDays, isoDaysAgo, valueMove, valueAtLeastDaysAgo, VALUE_MOVE_FLAT } from "@/lib/helpers/valueHistory";

// Value over time (competitor sweep W3): the card's line and the offer pieces' 30-day move.

const NOW = new Date("2026-12-12T15:00:00Z");
/** One point a day from `start` for `n` days, value from `f(i)`. */
function daily(start: string, n: number, f: (i: number) => number) {
  const t0 = Date.parse(`${start}T00:00:00Z`);
  return Array.from({ length: n }, (_, i) => ({ date: new Date(t0 + i * 86_400_000).toISOString().slice(0, 10), value: f(i) }));
}

describe("isoDaysAgo", () => {
  it("counts UTC days back", () => {
    expect(isoDaysAgo(0, NOW)).toBe("2026-12-12");
    expect(isoDaysAgo(30, NOW)).toBe("2026-11-12");
  });
});

describe("valueMove", () => {
  it("reads the newest point against the newest one 30 or more days back", () => {
    const h = daily("2026-10-01", 73, (i) => 5000 + i * 10); // to 2026-12-12
    const m = valueMove(h, 30, NOW)!;
    expect(m.toDate).toBe("2026-12-12");
    expect(m.fromDate).toBe("2026-11-12");
    expect(m.from).toBe(valueAtLeastDaysAgo(h, 30, NOW));
    expect(m.pct).toBeCloseTo(m.to / m.from - 1, 10);
  });

  it("is null when the history doesn't reach back far enough", () => {
    expect(valueMove(daily("2026-11-20", 23, () => 4000), 30, NOW)).toBeNull();
  });

  it("is null when the newest point is over a week old (he left the list)", () => {
    expect(valueMove(daily("2026-09-01", 90, () => 4000), 30, NOW)).toBeNull(); // last 2026-11-29
  });

  it("calls a small move flat", () => {
    const h = [...daily("2026-11-01", 41, () => 10_000), { date: "2026-12-12", value: 10_000 * (1 + VALUE_MOVE_FLAT / 2) }];
    expect(valueMove(h, 30, NOW)!.flat).toBe(true);
    const big = [...daily("2026-11-01", 41, () => 10_000), { date: "2026-12-12", value: 11_000 }];
    expect(valueMove(big, 30, NOW)!.flat).toBe(false);
  });
});

describe("chartSeries", () => {
  const h = daily("2026-12-01", 11, (i) => 1000 + i); // to 2026-12-11

  it("scales every point by the ratio and adds today when its row isn't saved yet", () => {
    const s = chartSeries(h, { ratio: 1.5, nowValue: 1600, now: NOW });
    expect(s[0]).toEqual({ date: "2026-12-01", value: 1500 });
    expect(s.at(-1)).toEqual({ date: "2026-12-12", value: 1600, now: true });
    expect(s).toHaveLength(12);
  });

  it("adds no today point once today's row is saved, or when the history is stale", () => {
    const today = [...h, { date: "2026-12-12", value: 1011 }];
    expect(chartSeries(today, { nowValue: 2000, now: NOW }).some((p) => p.now)).toBe(false);
    const stale = daily("2026-10-01", 30, () => 900);
    expect(chartSeries(stale, { nowValue: 2000, now: NOW }).some((p) => p.now)).toBe(false);
  });

  it("keeps the points from `since` on", () => {
    expect(chartSeries(h, { since: "2026-12-10", now: NOW }).map((p) => p.date)).toEqual(["2026-12-10", "2026-12-11"]);
  });
});

describe("highLow and historySpanDays", () => {
  it("finds the first high and low", () => {
    const pts = [{ date: "a", value: 3 }, { date: "b", value: 9 }, { date: "c", value: 1 }, { date: "d", value: 9 }];
    expect(highLow(pts)).toEqual({ high: { date: "b", value: 9 }, low: { date: "c", value: 1 } });
    expect(highLow([])).toBeNull();
  });
  it("counts days first to last", () => {
    expect(historySpanDays(daily("2026-01-01", 365, () => 1))).toBe(364);
    expect(historySpanDays([{ date: "2026-01-01" }])).toBe(0);
  });
});
