import { describe, it, expect } from "vitest";
import { lastSimMark, simDueReason, lastTradeTime, simInSeason, simAgeLabel, simStaleAfterMs } from "@/lib/helpers/simSchedule";

const at = (iso: string) => Date.parse(iso);

describe("lastSimMark", () => {
  it("in season: today's 09:00 UTC once it has passed, else yesterday's", () => {
    expect(lastSimMark(at("2026-12-02T15:00:00Z"), true)).toBe(at("2026-12-02T09:00:00Z"));
    expect(lastSimMark(at("2026-12-02T08:59:00Z"), true)).toBe(at("2026-12-01T09:00:00Z"));
    expect(lastSimMark(at("2026-12-02T09:00:00Z"), true)).toBe(at("2026-12-02T09:00:00Z"));
  });
  it("offseason: the newest Tuesday 09:00 UTC", () => {
    // 2027-03-03 is a Wednesday; 03-02 a Tuesday.
    expect(lastSimMark(at("2027-03-03T12:00:00Z"), false)).toBe(at("2027-03-02T09:00:00Z"));
    expect(lastSimMark(at("2027-03-02T10:00:00Z"), false)).toBe(at("2027-03-02T09:00:00Z"));
    // Tuesday before the mark: last week's.
    expect(lastSimMark(at("2027-03-02T08:00:00Z"), false)).toBe(at("2027-02-23T09:00:00Z"));
    expect(lastSimMark(at("2027-03-08T23:00:00Z"), false)).toBe(at("2027-03-02T09:00:00Z"));
  });
});

describe("simDueReason", () => {
  const mark = at("2026-12-02T09:00:00Z");
  it("never run", () => {
    expect(simDueReason({ lastRunAt: null, lastTradeAt: null, mark })).toBe("never");
  });
  it("run before the mark", () => {
    expect(simDueReason({ lastRunAt: mark - 1, lastTradeAt: null, mark })).toBe("schedule");
  });
  it("a trade completed after the last run, even a run after the mark", () => {
    expect(simDueReason({ lastRunAt: mark + 10, lastTradeAt: mark + 20, mark })).toBe("trade");
  });
  it("up to date: run after the mark and after the newest trade", () => {
    expect(simDueReason({ lastRunAt: mark + 30, lastTradeAt: mark + 20, mark })).toBeNull();
    expect(simDueReason({ lastRunAt: mark, lastTradeAt: null, mark })).toBeNull();
  });
  it("an account changed its Consensus | Model pick after the last run (2026-12-09)", () => {
    expect(simDueReason({ lastRunAt: mark + 10, lastTradeAt: null, mark, sourceAt: mark + 20 })).toBe("source");
    // Run since the pick changed: up to date. No pick stamped: as before.
    expect(simDueReason({ lastRunAt: mark + 30, lastTradeAt: null, mark, sourceAt: mark + 20 })).toBeNull();
    expect(simDueReason({ lastRunAt: mark + 30, lastTradeAt: null, mark, sourceAt: null })).toBeNull();
    // A trade is named first; a league never run stays "never".
    expect(simDueReason({ lastRunAt: mark + 10, lastTradeAt: mark + 15, mark, sourceAt: mark + 20 })).toBe("trade");
    expect(simDueReason({ lastRunAt: null, lastTradeAt: null, mark, sourceAt: mark + 20 })).toBe("never");
  });
});

describe("lastTradeTime", () => {
  it("the newest completed trade, by completion time", () => {
    expect(lastTradeTime([
      { type: "trade", status: "complete", status_updated: 500, created: 100 },
      { type: "trade", status: "complete", created: 700 },
      { type: "trade", status: "pending", status_updated: 900 },
      { type: "waiver", status: "complete", status_updated: 1_000 },
    ])).toBe(700);
  });
  it("null with no trades", () => {
    expect(lastTradeTime([])).toBeNull();
    expect(lastTradeTime(null)).toBeNull();
  });
});

describe("simInSeason / labels", () => {
  it("a regular-season week under way", () => {
    expect(simInSeason({ season_type: "regular", week: 13 })).toBe(true);
    expect(simInSeason({ season_type: "regular", week: 0 })).toBe(false);
    expect(simInSeason({ season_type: "post", week: 2 })).toBe(false);
    expect(simInSeason(null)).toBe(false);
  });
  it("ages", () => {
    const now = at("2026-12-02T12:00:00Z");
    expect(simAgeLabel(now - 30_000, now)).toBe("just now");
    expect(simAgeLabel(now - 40 * 60_000, now)).toBe("40 min ago");
    expect(simAgeLabel(now - 5 * 3_600_000, now)).toBe("5h ago");
    expect(simAgeLabel(now - 3 * 86_400_000, now)).toBe("3d ago");
  });
  it("stale after the next run should have come", () => {
    expect(simStaleAfterMs(true)).toBeGreaterThan(24 * 3_600_000);
    expect(simStaleAfterMs(false)).toBeGreaterThan(7 * 86_400_000);
  });
});
