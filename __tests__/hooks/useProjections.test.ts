// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { hasProjections, useProjections } from "@/hooks/useProjections";
import { DEFAULT_SCORING } from "@/lib/helpers/scoring";

// The bug this guards against: projectionData carries no league_id/scoring on
// its rows — it's fpts baked with whatever scoring was active when computed.
// Switching leagues (different scoring_settings) must invalidate that cache
// instead of silently letting the Simulator reuse another league's fpts.
describe("useProjections — scoring-settings cache invalidation", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ json: () => Promise.resolve([]) })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("resets projectionLoaded/projectionData once the league's scoring settings change", async () => {
    const scoringA = { rec: 1 };
    const scoringB = { rec: 0.5 };
    const { result, rerender } = renderHook(
      ({ scoring }) => useProjections({}, scoring),
      { initialProps: { scoring: scoringA as Record<string, number> | null } }
    );

    await act(async () => {
      await result.current.loadProjections(1);
    });
    expect(result.current.projectionLoaded).toBe(true);

    rerender({ scoring: scoringB });
    expect(result.current.projectionLoaded).toBe(false);
    expect(result.current.projectionData).toEqual([]);
  });

  it("does not reset when the scoring settings object changes reference but not content", async () => {
    const { result, rerender } = renderHook(
      ({ scoring }) => useProjections({}, scoring),
      { initialProps: { scoring: { rec: 1 } as Record<string, number> | null } }
    );

    await act(async () => {
      await result.current.loadProjections(1);
    });
    expect(result.current.projectionLoaded).toBe(true);

    // A brand-new object with identical values (e.g. selectedLeague re-fetched
    // from Supabase) must not be treated as a scoring change.
    rerender({ scoring: { rec: 1 } });
    expect(result.current.projectionLoaded).toBe(true);
  });
});

// Regression coverage for a second bug found in the same area: the season÷17
// fallback used to trigger off a blind calendar cutoff (Jan-Aug = "offseason")
// instead of actually checking whether weekly data existed, so a real weekly
// consensus from FantasyPros/numberFire/Sleeper was ignored for 8 months of
// the year even when the source genuinely had current-week numbers.
describe("useProjections — weekly-data-first fallback", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses real weekly Sleeper data without falling back to season÷17, regardless of calendar date", async () => {
    const players = {
      "1": { player_id: "1", full_name: "Test Back", position: "RB", team: "SF" },
    } as unknown as Record<string, import("@/lib/types").SleeperPlayer>;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("/projections/nfl/") && /\/\d+\?season_type=regular&position\[\]/.test(url)) {
          // Weekly endpoint: real data already published for this week.
          return Promise.resolve({
            json: () => Promise.resolve([
              { player_id: "1", player: { position: "RB" }, stats: { rush_yd: 100 } },
            ]),
          });
        }
        // Season-fallback endpoint (per-position, singular `position=`) should
        // never even matter here since the weekly attempt already found data.
        return Promise.resolve({ json: () => Promise.resolve([]) });
      })
    );

    const { result } = renderHook(() => useProjections(players, null));
    await act(async () => {
      await result.current.loadProjections(1);
    });

    expect(result.current.projectionData).toHaveLength(1);
    expect(result.current.projectionData[0].fpts).toBeCloseTo(10, 1); // 100 rush_yd * 0.1
  });

  it("falls back to season÷17 only when the weekly attempt truly comes back empty", async () => {
    const players = {
      "1": { player_id: "1", full_name: "Test Back", position: "RB", team: "SF" },
    } as unknown as Record<string, import("@/lib/types").SleeperPlayer>;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("/projections/nfl/") && /\/\d+\?season_type=regular&position\[\]/.test(url)) {
          // Weekly endpoint: nothing published yet.
          return Promise.resolve({ json: () => Promise.resolve([]) });
        }
        // Season-fallback endpoint: has data.
        return Promise.resolve({
          json: () => Promise.resolve([
            { player_id: "1", player: { position: "RB" }, stats: { rush_yd: 1700 } },
          ]),
        });
      })
    );

    const { result } = renderHook(() => useProjections(players, null));
    await act(async () => {
      await result.current.loadProjections(1);
    });

    expect(result.current.projectionData).toHaveLength(1);
    expect(result.current.projectionData[0].fpts).toBeCloseTo(10, 1); // 1700 * 0.1 / 17
  });

  it("never trusts FantasyPros' weekly numbers until Sleeper's year-explicit weekly fetch confirms real data exists", async () => {
    // FantasyPros' weekly scrape has no year of its own — it can return
    // *something* for "week 1" even in the dead of the prior season's
    // offseason with no way to tell it's stale. This must be ignored (and the
    // season÷17 fallback used instead) whenever Sleeper's own weekly fetch —
    // which does have the year baked into its URL — comes back empty.
    const players = {
      "1": { player_id: "1", full_name: "Test Back", position: "RB", team: "SF" },
    } as unknown as Record<string, import("@/lib/types").SleeperPlayer>;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("/api/projections/fantasypros")) {
          return Promise.resolve({
            json: () => Promise.resolve([{ name: "Test Back", position: "RB", fpts: 999 }]),
          });
        }
        if (url.includes("/projections/nfl/") && /\/\d+\?season_type=regular&position\[\]/.test(url)) {
          // Sleeper's own weekly endpoint: no real data yet for this year/week.
          return Promise.resolve({ json: () => Promise.resolve([]) });
        }
        // Sleeper season-fallback endpoint: has data.
        return Promise.resolve({
          json: () => Promise.resolve([
            { player_id: "1", player: { position: "RB" }, stats: { rush_yd: 1700 } },
          ]),
        });
      })
    );

    const { result } = renderHook(() => useProjections(players, null));
    await act(async () => {
      await result.current.loadProjections(1, ["fantasypros"]);
    });

    expect(result.current.projectionData).toHaveLength(1);
    expect(result.current.projectionData[0].fpts).toBeCloseTo(10, 1); // season÷17, not FantasyPros' 999
  });
});

// Regression/feature coverage: each active source's own fpts must survive onto
// ProjectionRow.sourceFpts (not just the blended weighted average) so the
// Suggested Starters tab can read a floor/ceiling spread across sources — see
// lib/helpers/projectionVolatility.ts.
describe("useProjections — per-source fpts retention", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps each matched source's own fpts on sourceFpts, separate from the blended fpts", async () => {
    const players = {
      "1": { player_id: "1", full_name: "Test Back", position: "RB", team: "SF" },
    } as unknown as Record<string, import("@/lib/types").SleeperPlayer>;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("/projections/nfl/") && /\/\d+\?season_type=regular&position\[\]/.test(url)) {
          return Promise.resolve({
            json: () => Promise.resolve([
              { player_id: "1", player: { position: "RB" }, stats: { rush_yd: 100 } }, // 10 fpts
            ]),
          });
        }
        if (url.includes("/api/projections/espn")) {
          return Promise.resolve({
            json: () => Promise.resolve([
              { name: "Test Back", position: "RB", fpts: 0, stats: { rush_yd: 150 } }, // 15 fpts
            ]),
          });
        }
        return Promise.resolve({ json: () => Promise.resolve([]) });
      })
    );

    const { result } = renderHook(() => useProjections(players, null));
    await act(async () => {
      await result.current.loadProjections(1, ["espn"]);
    });

    const row = result.current.projectionData[0];
    // Blended (weighted-average) fpts is unaffected by this change.
    expect(row.fpts).not.toBe(10);
    expect(row.fpts).not.toBe(15);
    // But each source's own number is retained untouched.
    expect(row.sourceFpts).toEqual({ sleeper: 10, espn: 15 });
  });

  it("holds just the one matched source when only Sleeper reports data", async () => {
    const players = {
      "1": { player_id: "1", full_name: "Test Back", position: "RB", team: "SF" },
    } as unknown as Record<string, import("@/lib/types").SleeperPlayer>;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("/projections/nfl/") && /\/\d+\?season_type=regular&position\[\]/.test(url)) {
          return Promise.resolve({
            json: () => Promise.resolve([
              { player_id: "1", player: { position: "RB" }, stats: { rush_yd: 100 } }, // 10 fpts
            ]),
          });
        }
        return Promise.resolve({ json: () => Promise.resolve([]) });
      })
    );

    const { result } = renderHook(() => useProjections(players, null));
    await act(async () => {
      await result.current.loadProjections(1);
    });

    expect(result.current.projectionData[0].sourceFpts).toEqual({ sleeper: 10 });
  });
});

describe("useProjections — fresh (post-inactives) reloads", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const players = {
    "1": { player_id: "1", full_name: "Test Back", position: "RB", team: "SF" },
  } as unknown as Record<string, import("@/lib/types").SleeperPlayer>;

  const stubFetch = () => {
    const fetchMock = vi.fn((url: string) => {
      if (url.includes("/projections/nfl/") && /\/\d+\?season_type=regular&position\[\]/.test(url)) {
        return Promise.resolve({ json: () => Promise.resolve([{ player_id: "1", player: { position: "RB" }, stats: { rush_yd: 100 } }]) });
      }
      return Promise.resolve({ json: () => Promise.resolve([]) });
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };
  const proxyUrls = (fetchMock: ReturnType<typeof stubFetch>) =>
    fetchMock.mock.calls.map((call) => String(call[0])).filter((url) => url.includes("/api/projections/"));

  it("asks every enabled proxy to bypass its server cache when fresh is set", async () => {
    const fetchMock = stubFetch();
    const { result } = renderHook(() => useProjections(players, null));
    await act(async () => {
      await result.current.loadProjections(3, ["espn", "fantasypros", "numberfire"], { fresh: true });
    });

    const urls = proxyUrls(fetchMock);
    expect(urls).toHaveLength(3);
    urls.forEach((url) => expect(url).toContain("&bypass=1"));
  });

  it("does not send bypass on a normal load", async () => {
    const fetchMock = stubFetch();
    const { result } = renderHook(() => useProjections(players, null));
    await act(async () => {
      await result.current.loadProjections(3, ["espn", "fantasypros", "numberfire"]);
    });

    const urls = proxyUrls(fetchMock);
    expect(urls).toHaveLength(3);
    urls.forEach((url) => expect(url).not.toContain("bypass"));
  });
});

// Travis Hunter (10/15): Sleeper returns him in the WR projection query, but the row repeats his
// primary position, "DB" — the row was dropped, so he projected 0 everywhere.
describe("useProjections — two-way players", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps a DB row eligible at WR and scores it as a WR", async () => {
    const players = {
      "12530": { player_id: "12530", full_name: "Travis Hunter", position: "WR", fantasy_positions: ["DB", "WR"], team: "JAX" },
      "77": { player_id: "77", full_name: "Pure Corner", position: "DB", fantasy_positions: ["DB"], team: "JAX" },
    } as unknown as Record<string, import("@/lib/types").SleeperPlayer>;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("/projections/nfl/") && /\/\d+\?season_type=regular&position\[\]/.test(url)) {
          return Promise.resolve({
            json: () => Promise.resolve([
              { player_id: "12530", player: { position: "DB", fantasy_positions: ["DB", "WR"] }, stats: { rec: 4, rec_yd: 60 } },
              { player_id: "77", player: { position: "DB", fantasy_positions: ["DB"] }, stats: { rec: 1, rec_yd: 10 } },
            ]),
          });
        }
        return Promise.resolve({ json: () => Promise.resolve([]) });
      })
    );

    const { result } = renderHook(() => useProjections(players, null));
    await act(async () => {
      await result.current.loadProjections(6);
    });

    const ids = result.current.projectionData.map((r) => r.sleeperId);
    expect(ids).toEqual(["12530"]);
    expect(result.current.projectionData[0]).toMatchObject({ position: "WR" });
    expect(result.current.projectionData[0].fpts).toBeGreaterThan(0);
  });
});

// Stage 3 (11/29): the report card grades "the app's blend" rebuilt from saved source rows by
// lib/projections/blend.ts. It has to be this hook's number, or the benchmark grades something
// the app never showed.
describe("useProjections — the blend rebuild matches", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("gives the same consensus as blendSourceProjections for all four sources under a league's scoring", async () => {
    const { blendSourceProjections } = await import("@/lib/projections/blend");
    const players = {
      "1": { player_id: "1", full_name: "Test End", position: "TE", team: "KC" },
    } as unknown as Record<string, import("@/lib/types").SleeperPlayer>;
    const sleeper = { rec: 5.2, rec_yd: 61.4, rec_td: 0.41, rec_tgt: 7.1 };
    const espn = { rec: 4.6, rec_yd: 55, rec_td: 0.5, rush_2pt: 0.02 };
    const league = { ...DEFAULT_SCORING, bonus_rec_te: 1, pass_td: 6 };
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("/projections/nfl/") && /\/\d+\?season_type=regular&position\[\]/.test(url)) {
          return Promise.resolve({ json: () => Promise.resolve([{ player_id: "1", player: { position: "TE" }, stats: sleeper }]) });
        }
        if (url.includes("/api/projections/espn")) {
          return Promise.resolve({ json: () => Promise.resolve([{ name: "Test End", position: "TE", fpts: 0, stats: espn }]) });
        }
        if (url.includes("/api/projections/fantasypros")) {
          return Promise.resolve({ json: () => Promise.resolve([{ name: "Test End", position: "TE", fpts: 13.4 }]) });
        }
        if (url.includes("/api/projections/numberfire")) {
          return Promise.resolve({ json: () => Promise.resolve([{ name: "Test End", position: "TE", fpts: 9.8 }]) });
        }
        return Promise.resolve({ json: () => Promise.resolve([]) });
      })
    );

    const { result } = renderHook(() => useProjections(players, league));
    await act(async () => {
      await result.current.loadProjections(7, ["espn", "fantasypros", "numberfire"]);
    });

    const rebuilt = blendSourceProjections({
      sleeper: { stats: sleeper, fpts: null },
      espn: { stats: espn, fpts: null },
      fantasypros: { stats: {}, fpts: 13.4 },
      numberfire: { stats: {}, fpts: 9.8 },
    }, "TE", league)!;
    const row = result.current.projectionData[0];
    expect(row.sources.sort()).toEqual(["espn", "fantasypros", "numberfire", "sleeper"]);
    expect(rebuilt.fpts).toBe(row.fpts);
    expect(rebuilt.stats).toEqual(row.stats);
  });
});

// New Year's Day 2027: weeks 17 and 18 are played in January. The hook asked Sleeper for the calendar year's
// season, and Sleeper answers a season it hasn't projected with every player and no stat line, so the consensus
// was empty for the fantasy championship.
describe("useProjections — the NFL season in January", () => {
  const players = {
    "1": { player_id: "1", full_name: "Test Back", position: "RB", team: "SF" },
  } as unknown as Record<string, import("@/lib/types").SleeperPlayer>;
  const placeholder = [{ player_id: "1", player: { position: "RB" }, stats: { adp_dd_ppr: 1000 } }];
  const real = [{ player_id: "1", player: { position: "RB" }, stats: { rush_yd: 100 } }];

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("asks for last year's season in January: week 17 is read from the season that is being played", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2027, 0, 1, 12));
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      asked.push(url);
      return Promise.resolve({ json: () => Promise.resolve(url.includes("/projections/nfl/2026/17?") ? real : url.includes("/projections/nfl/") ? placeholder : []) });
    }));

    const { result } = renderHook(() => useProjections(players, null));
    await act(async () => { await result.current.loadProjections(17); });

    expect(asked.some((u) => u.includes("/projections/nfl/2026/17?"))).toBe(true);
    expect(asked.some((u) => u.includes("/projections/nfl/2027"))).toBe(false);
    expect(result.current.projectionData).toHaveLength(1);
    expect(result.current.projectionData[0].fpts).toBeCloseTo(10, 1);
  });

  it("season-long: a season Sleeper hasn't projected (players, no numbers) falls back to the one before", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2027, 3, 1, 12));
    vi.stubGlobal("fetch", vi.fn((url: string) =>
      Promise.resolve({ json: () => Promise.resolve(url.includes("/projections/nfl/2026?") ? [{ ...real[0], stats: { rush_yd: 1700 } }] : url.includes("/projections/nfl/2027?") ? placeholder : []) })));

    const { result } = renderHook(() => useProjections(players, null));
    await act(async () => { await result.current.loadProjections("season"); });

    expect(result.current.projectionData).toHaveLength(1);
    expect(result.current.projectionData[0].fpts).toBeCloseTo(170, 1);
  });

  it("hasProjections: a placeholder list is not a projection", () => {
    expect(hasProjections(placeholder)).toBe(false);
    expect(hasProjections([])).toBe(false);
    expect(hasProjections(null)).toBe(false);
    expect(hasProjections({ error: "x" })).toBe(false);
    expect(hasProjections([...placeholder, ...real])).toBe(true);
  });
});
