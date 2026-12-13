// Tests for the cron's read of next season's rosters (prediction model stage 15): Sleeper's team, the contract read
// on a deal that ends, and the user's stays / goes calls, by player; and (D3 of the offseason depth chart plan) where
// the user's depth chart sends a player.

import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ContractOverrides, ContractSituationResponse, PlayerSituation } from "@/lib/contractSituation";

vi.mock("@/lib/server/contractSituation", () => ({ loadContractSituation: vi.fn() }));

import { buildRosterFacts, loadDepthChart, loadRosterFacts } from "@/lib/server/nextSeasonRoster";
import { emptyChart, type DepthChartDoc } from "@/lib/depthChartBuilder";

const player = (otcId: number, sleeperId: string | null, stay: PlayerSituation["stay"]): PlayerSituation =>
  ({ otcId, sleeperId, name: `p${otcId}`, stay, cut: null } as unknown as PlayerSituation);
const stay = (call: "stays" | "toss-up" | "leaves") => ({ call, score: 0, reasons: [] });
const situation = (season = 2027): Pick<ContractSituationResponse, "season" | "players"> => ({
  season,
  players: {
    1: player(1, "s1", stay("leaves")), 2: player(2, "s2", stay("stays")), 3: player(3, "s3", stay("toss-up")),
    4: player(4, "s4", null), 5: player(5, null, stay("leaves")),
  },
});
const directory = { s1: { team: "KC" }, s2: { team: "LAR" }, s3: { team: null, active: true }, s4: { team: "DEN" }, retired: { team: null, active: false } };

describe("buildRosterFacts", () => {
  it("reads each deal that ends as leaves, toss-up or back", () => {
    const { facts, summary } = buildRosterFacts({ situation: situation(), overrides: [], directory, season: 2026 });
    expect(facts("g1", "s1")).toEqual({ teamNow: "KC", read: "leaves", call: null, inactive: false });
    expect(facts("g2", "s2").read).toBe("back");
    expect(facts("g3", "s3")).toMatchObject({ teamNow: null, read: "toss-up" });
    // Signed for next season: nothing to read.
    expect(facts("g4", "s4").read).toBeNull();
    expect(summary).toEqual({ reads: 3, leaves: 1, calls: 0, directory: true, chartMoves: 0 });
  });

  it("applies the user's calls made for next season, on expiring and signed players alike", () => {
    const overrides: ContractOverrides[] = [{}, { "1": { call: "stays", season: 2027 }, "4": { call: "goes", season: 2027 }, "2": { call: "goes", season: 2028 } }];
    const { facts, summary } = buildRosterFacts({ situation: situation(), overrides, directory, season: 2026 });
    expect(facts("g1", "s1").call).toBe("stays");
    expect(facts("g4", "s4")).toMatchObject({ read: null, call: "goes" });
    // A call made for another season doesn't count.
    expect(facts("g2", "s2").call).toBeNull();
    expect(summary.calls).toBe(2);
  });

  it("ignores a contract read made for another season", () => {
    const { facts, summary } = buildRosterFacts({ situation: situation(2028), overrides: [{ "1": { call: "goes", season: 2028 } }], directory, season: 2026 });
    expect(facts("g1", "s1")).toMatchObject({ read: null, call: null });
    expect(summary.reads).toBe(0);
  });

  it("tells a player on no team from one Sleeper doesn't list, and flags the retired", () => {
    const { facts } = buildRosterFacts({ situation: null, overrides: [], directory, season: 2026 });
    expect(facts("g3", "s3").teamNow).toBeNull();
    expect(facts("gx", "unlisted").teamNow).toBeUndefined();
    expect(facts("gx", null).teamNow).toBeUndefined();
    expect(facts("gr", "retired")).toMatchObject({ teamNow: null, inactive: true });
    // Sleeper's directory unread: everyone stays where he last played.
    expect(buildRosterFacts({ situation: situation(), overrides: [], directory: null, season: 2026 }).facts("g3", "s3").teamNow).toBeUndefined();
  });
});

describe("buildRosterFacts with the user's depth chart (D3)", () => {
  // ESPN ids: KC 12, DEN 7, NYJ 20, DAL 6. s9 is on DEN with no contract row (no stays / goes call can apply to him).
  const dir = { ...directory, s9: { team: "DEN" } };
  const chart = (moves: DepthChartDoc["moves"]): DepthChartDoc => ({ ...emptyChart(), moves });

  it("makes a player leave on the chart alone where no call can apply, to the team it names", () => {
    const { facts, summary } = buildRosterFacts({ situation: situation(), overrides: [], directory: dir, season: 2026, chart: chart({ s9: { from: 7, to: 20 } }) });
    expect(facts("g9", "s9")).toMatchObject({ teamNow: "DEN", call: "goes", to: "NYJ", byChart: true });
    expect(summary.chartMoves).toBe(1);
  });

  it("where a call can apply, the call decides whether he leaves and the chart only adds where to", () => {
    const moves = chart({ s1: { from: 12, to: 6 }, s4: { from: 7, to: null } });
    const none = buildRosterFacts({ situation: situation(), overrides: [], directory: dir, season: 2026, chart: moves });
    expect(none.facts("g1", "s1")).toMatchObject({ call: null });
    expect(none.facts("g1", "s1").to).toBeUndefined();
    const goes = buildRosterFacts({ situation: situation(), overrides: [{ "1": { call: "goes", season: 2027 }, "4": { call: "goes", season: 2027 } }], directory: dir, season: 2026, chart: moves });
    expect(goes.facts("g1", "s1")).toMatchObject({ call: "goes", to: "DAL" });
    expect(goes.facts("g1", "s1").byChart).toBeUndefined();
    expect(goes.facts("g4", "s4")).toMatchObject({ call: "goes", to: null });
  });

  it("signs a free agent where the chart puts him, and drops a move Sleeper has overtaken", () => {
    const { facts } = buildRosterFacts({ situation: situation(), overrides: [], directory: dir, season: 2026, chart: chart({ s3: { from: null, to: 20 }, s9: { from: 12, to: 20 } }) });
    expect(facts("g3", "s3")).toMatchObject({ teamNow: null, to: "NYJ" });
    // Made while he was on KC; Sleeper has him on DEN now: settled, not read.
    expect(facts("g9", "s9")).toMatchObject({ teamNow: "DEN", call: null });
    expect(facts("g9", "s9").to).toBeUndefined();
  });
});

describe("loadDepthChart", () => {
  const db = (result: { data: unknown; error: { message: string } | null }) => {
    const q = { select: () => q, eq: () => q, order: () => q, limit: async () => result };
    return { from: () => q } as unknown as SupabaseClient;
  };

  it("reads the newest saved chart, cleaned", async () => {
    const out = await loadDepthChart(db({ data: [{ user_id: "u", day: "2027-01-10", chart: { rooms: { "20": { QB: ["111", "draft:1:a", "bad id!"] } }, moves: {} } }], error: null }), 2027);
    expect(out.day).toBe("2027-01-10");
    expect(out.doc?.rooms["20"].QB).toEqual(["111", "draft:1:a"]);
    expect(out.notes).toEqual([]);
  });

  it("reads the account with the most saved days, so a one-off save elsewhere can't replace his chart", async () => {
    const chart = (id: string) => ({ rooms: { "20": { QB: [id] } }, moves: {} });
    const out = await loadDepthChart(db({ data: [
      { user_id: "qa", day: "2027-01-12", chart: chart("999") },
      { user_id: "owner", day: "2027-01-11", chart: chart("111") },
      { user_id: "owner", day: "2027-01-09", chart: chart("222") },
    ], error: null }), 2027);
    expect(out.day).toBe("2027-01-11");
    expect(out.doc?.rooms["20"].QB).toEqual(["111"]);
    expect(out.userId).toBe("owner");
    expect(out.notes[0]).toContain("2 accounts");
  });

  it("reads nothing, with a note, when none is saved or 142 isn't run; stops on any other failure", async () => {
    expect(await loadDepthChart(db({ data: [], error: null }), 2027)).toEqual({ doc: null, day: null, notes: ["no depth chart saved for 2027"] });
    expect((await loadDepthChart(db({ data: null, error: { message: 'relation "user_depth_charts" does not exist' } }), 2027)).notes[0]).toContain("migration 142");
    await expect(loadDepthChart(db({ data: null, error: { message: "permission denied" } }), 2027)).rejects.toThrow("permission denied");
  });
});

describe("loadRosterFacts", () => {
  const db = (result: { data: unknown; error: { message: string } | null }) =>
    ({ from: () => ({ select: async () => result }) }) as unknown as SupabaseClient;

  it("reads the situation and the calls", async () => {
    const out = await loadRosterFacts(db({ data: [{ overrides: { "1": { call: "goes", season: 2027 } } }], error: null }), 2026, new Date("2027-02-20T12:00:00Z"), directory,
      async () => situation() as ContractSituationResponse);
    expect(out.facts("g1", "s1")).toMatchObject({ read: "leaves", call: "goes" });
    expect(out.notes).toEqual([]);
  });

  it("saves anyway when the situation can't be read or judges another season", async () => {
    const failed = await loadRosterFacts(db({ data: [], error: null }), 2026, new Date(), directory, async () => { throw new Error("nfl_contracts has no active rows"); });
    expect(failed.facts("g1", "s1").read).toBeNull();
    expect(failed.notes[0]).toContain("no deal is read as ending");
    const later = await loadRosterFacts(db({ data: [], error: null }), 2026, new Date(), directory, async () => situation(2028) as ContractSituationResponse);
    expect(later.notes[0]).toContain("2028");
  });

  it("reads no calls when the calls table is missing, and stops on any other failure", async () => {
    const missing = await loadRosterFacts(db({ data: null, error: { message: 'relation "nfl_contract_overrides" does not exist' } }), 2026, new Date(), directory,
      async () => situation() as ContractSituationResponse);
    expect(missing.summary.calls).toBe(0);
    expect(missing.notes).toContain("nfl_contract_overrides missing: no calls");
    await expect(loadRosterFacts(db({ data: null, error: { message: "permission denied" } }), 2026, new Date(), directory, async () => situation() as ContractSituationResponse))
      .rejects.toThrow("permission denied");
  });
});
