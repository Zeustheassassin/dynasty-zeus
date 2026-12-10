import { describe, it, expect } from "vitest";
import {
  buildPublicRoster,
  fcValuesBySleeperId,
  publicTeamName,
  type BuildPublicRosterInput,
} from "@/lib/helpers/publicRoster";
import { CURRENT_YEAR } from "@/lib/helpers/season";
import { computeScoringMultipliers } from "@/lib/helpers/scoring";
import { leagueValues, VALUE_BASELINE_SCORING } from "@/lib/helpers/scoringValue";
import { getLeaguePositionalBaseline, getRosterPositionalStrength } from "@/lib/helpers/direction/baseline";
import type { NextSeasonRow } from "@/lib/projections/outlook";
import type { SleeperLeague, SleeperRoster, SleeperUser, SleeperTradedPick, SleeperDraft } from "@/lib/types";

const CY = CURRENT_YEAR;
const NY = String(Number(CY) + 1);
const NNY = String(Number(CY) + 2);

const league = {
  league_id: "L1",
  name: "Zeus League",
  roster_positions: ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "SUPER_FLEX", "BN", "BN"],
  // FC baseline except a 0.5 TE premium → TE values scale by 1 + 0.5*55/260; every other position by 1.
  scoring_settings: { rec: 1, pass_td: 4, bonus_rec_te: 0.5 },
} as unknown as SleeperLeague;

const roster = (roster_id: number, owner_id: string, players: string[], extra: Partial<SleeperRoster> = {}) =>
  ({ roster_id, owner_id, players, starters: [], reserve: null, taxi: null, settings: {}, ...extra }) as unknown as SleeperRoster;

const rosters: SleeperRoster[] = [
  roster(1, "u1", ["q1", "q2", "r1", "r2", "r3", "w1", "t1", "k1", "x9"], {
    starters: ["q1", "w1", "t1", "0"],
    taxi: ["r1"],
    reserve: ["r2"],
  }),
  roster(2, "u2", ["q3"]),
  roster(3, "u3", []),
];

const users = [
  { user_id: "u1", display_name: "Zeus", metadata: { team_name: "Zeus Dynasty" } },
  { user_id: "u2", display_name: "Bob" },
  { user_id: "u3", display_name: "Carol" },
] as unknown as SleeperUser[];

const players: BuildPublicRosterInput["players"] = {
  q1: { full_name: "Joe Starter", position: "QB", age: 27 },
  q2: { full_name: "Jim Bench", position: "QB", age: 30 },
  q3: { full_name: "Other Qb", position: "QB", age: 25 },
  r1: { full_name: "Taxi Back", position: "RB", age: 21 },
  r2: { full_name: "Hurt Back", position: "RB", age: 26 },
  r3: { full_name: "No Value", position: "RB", age: null },
  w1: { full_name: "Wide Out", position: "WR", age: 24 },
  t1: { full_name: "Tight End", position: "TE", age: 25 },
  k1: { full_name: "Kicker Guy", position: "K", age: 33 },
};

const fcValues = { q1: 5000, q2: 7000, q3: 20000, r1: 3000, r2: 2000, w1: 4000, t1: 1000, k1: 50 };

const tradedPicks = [
  { season: NY, round: 1, roster_id: 2, owner_id: 1, previous_owner_id: 2 },  // acquired Bob's next-year 1st
  { season: NNY, round: 2, roster_id: 1, owner_id: 3, previous_owner_id: 1 }, // traded own 2nd away
  { season: CY, round: 1, roster_id: 3, owner_id: 1, previous_owner_id: 3 },  // acquired Carol's current 1st
] as unknown as SleeperTradedPick[];

// Current-season rookie draft not run yet; Zeus and Bob have a draft slot, Carol doesn't.
const drafts = [
  { season: CY, status: "pre_draft", type: "linear", settings: { rounds: 4 }, draft_order: { u1: 2, u2: 1 } },
] as unknown as SleeperDraft[];

// No lines read (the route failed, or a server with no database key): leagueValues' flat stand-in.
const input: BuildPublicRosterInput = { league, rosters, users, tradedPicks, drafts, players, fcValues, next: null, rosterId: 1 };

describe("buildPublicRoster", () => {
  const view = buildPublicRoster(input)!;
  const col = (pos: string) => view.columns.find((c) => c.pos === pos)!;

  it("names the team, owner, league and lineup", () => {
    expect(view.teamName).toBe("Zeus Dynasty");
    expect(view.ownerName).toBe("Zeus");
    expect(view.leagueName).toBe("Zeus League");
    expect(view.lineup).toBe("QB 1 • RB 2 • WR 2 • TE 1 • FLEX 1 • SFLEX 1");
    expect(view.teamCount).toBe(3);
  });

  it("orders each position by value, not by starter/bench", () => {
    expect(col("QB").players.map((p) => p.name)).toEqual(["Jim Bench", "Joe Starter"]);
    expect(col("RB").players.map((p) => p.name)).toEqual(["Taxi Back", "Hurt Back", "No Value"]);
  });

  it("labels Starter, Bench, Taxi and IR", () => {
    expect(col("QB").players.map((p) => p.role)).toEqual(["Bench", "Starter"]);
    expect(col("RB").players.map((p) => p.role)).toEqual(["Taxi", "IR", "Bench"]);
  });

  it("only shows QB/RB/WR/TE players that are in the player map", () => {
    expect(view.columns.map((c) => c.pos)).toEqual(["QB", "RB", "WR", "TE"]);
    const names = view.columns.flatMap((c) => c.players.map((p) => p.name));
    expect(names).not.toContain("Kicker Guy");
    expect(names).toHaveLength(7);
  });

  it("with no lines to read, applies the league's scoring by position (TE premium)", () => {
    expect(view.valueSource).toBe("position");
    expect(col("TE").players[0].value).toBe(Math.round(1000 * (1 + (0.5 * 55) / 260)));
    expect(col("WR").players[0].value).toBe(4000);
    expect(col("RB").players[2].value).toBe(0);
  });

  it("totals value, averages known ages, and ranks each position against the league", () => {
    expect(col("QB").totalValue).toBe(12000);
    expect(col("QB").avgAge).toBe(28.5);
    expect(col("RB").avgAge).toBe(23.5); // the player with no age is left out
    expect(col("QB").rank).toBe(2); // Bob's 20,000 QB room is first
    expect(col("RB").rank).toBe(1);
  });

  it("lists owned picks by year: own vs acquired, traded-away picks gone", () => {
    expect(view.picksByYear.map((g) => g.year)).toEqual([CY, NY, NNY]);
    const [cy, ny, nny] = view.picksByYear;
    expect(cy.picks.map((p) => [p.label, p.fromName])).toEqual([
      ["1.02", null],
      ["1st", "Carol"], // no draft slot for Carol yet, so no made-up "1.03"
      ["2.02", null],
      ["3.02", null],
      ["4.02", null],
    ]);
    expect(ny.picks.map((p) => [p.label, p.fromName])).toEqual([
      ["1st", null], ["1st", "Bob"], ["2nd", null], ["3rd", null], ["4th", null],
    ]);
    expect(nny.picks.map((p) => p.label)).toEqual(["1st", "3rd", "4th"]);
    expect(view.pickCount).toBe(13);
  });

  it("returns null for a roster id the league doesn't have", () => {
    expect(buildPublicRoster({ ...input, rosterId: 99 })).toBeNull();
  });

  it("a season of kicker picks lists each at its place with the kicker who stands for it (startup plan S3)", () => {
    const kicker = (n: number, holder: number) => ({
      n, round: Math.ceil(n / 3), inRound: ((n - 1) % 3) + 1, slot: `${Math.ceil(n / 3)}.0${((n - 1) % 3) + 1}`,
      playerId: `kick${n}`, name: `Kicker ${n}`, startupPickNo: n, startupSlot: "", takenBy: holder, holder, held: "taken" as const,
    });
    const startup = {
      spent: [], kickerSeasons: [NY], wantsTrades: false,
      live: { season: NY, draftId: "s", teams: 3, rounds: 4, picks: [kicker(1, 2), kicker(2, 1), kicker(4, 1), kicker(5, 3)] },
    };
    const kickerView = buildPublicRoster({ ...input, startup })!;
    const ny = kickerView.picksByYear.find((g) => g.year === NY)!;
    // Sleeper's own picks for that season (Bob's 1st, traded in) are not the season's picks yet.
    expect(ny.picks.map((p) => [p.label, p.fromName, p.kicker])).toEqual([["1.02", null, "Kicker 2"], ["2.01", null, "Kicker 4"]]);
    expect(kickerView.picksByYear.find((g) => g.year === CY)!.picks.every((p) => p.kicker === null)).toBe(true);
  });
});

// League values alignment V3 (2026-12-07): the page prices the league as the app prices the league on screen, from
// the model's next-season lines. Until then it scaled the market by one number a position, and a shared roster
// showed other numbers than its owner's League page (C.J. Stroud 4,968 on the link, 5,052 in the app).
describe("buildPublicRoster with the model's lines", () => {
  type Pos = "QB" | "RB" | "WR" | "TE";
  const line = (id: string, pos: Pos, st: Record<string, number>): NextSeasonRow => ({
    gsis: id, sleeperId: id, name: id, team: "AAA", pos, age: 25, games: 16, st, base: st, baseGames: 16, why: [],
  } as unknown as NextSeasonRow);
  // A pool deep enough to fill a 12-team lineup. The first back runs (19 carries, 1.5 catches); the second catches.
  const lines: NextSeasonRow[] = [];
  for (let i = 0; i < 30; i++) lines.push(line(`QB${i}`, "QB", { pass_att: 34 - i * 0.3, pass_cmp: 22 - i * 0.2, pass_yd: 255 - i * 4, pass_td: 1.8 - i * 0.03, pass_int: 0.6, rush_att: 3, rush_yd: 15 }));
  lines.push(line("RBwork", "RB", { rush_att: 19, rush_yd: 85, rush_td: 0.7, rec: 1.5, rec_tgt: 2, rec_yd: 10 }));
  lines.push(line("RBcatch", "RB", { rush_att: 9, rush_yd: 40, rush_td: 0.3, rec: 5.5, rec_tgt: 7, rec_yd: 43, rec_td: 0.2 }));
  for (let i = 2; i < 50; i++) lines.push(line(`RB${i}`, "RB", { rush_att: 15 - i * 0.25, rush_yd: 62 - i * 1.1, rush_td: 0.45 - i * 0.007, rec: 2.6 - i * 0.03, rec_tgt: 3.4, rec_yd: 20 - i * 0.3 }));
  for (let i = 0; i < 60; i++) lines.push(line(`WR${i}`, "WR", { rec: 6 - i * 0.07, rec_tgt: 9, rec_yd: 82 - i * 1.0, rec_td: 0.5 - i * 0.006 }));
  for (let i = 0; i < 26; i++) lines.push(line(`TE${i}`, "TE", { rec: 4.5 - i * 0.1, rec_tgt: 6, rec_yd: 50 - i * 1.2, rec_td: 0.35 - i * 0.008 }));

  // The market: every modeled player by his rank at his position, except that it has the pass-catching back a
  // little ahead of the runner.
  const market: Record<string, number> = {};
  const linePlayers: BuildPublicRosterInput["players"] = {};
  const seen: Record<string, number> = {};
  for (const r of lines) {
    const n = (seen[r.pos] = (seen[r.pos] ?? 0) + 1);
    market[r.sleeperId!] = Math.max(300, Math.round(9000 - n * 170));
    linePlayers[r.sleeperId!] = { full_name: r.sleeperId!, position: r.pos, age: 25 };
  }
  market.RBwork = 6000;
  market.RBcatch = 6200;

  // A quarter point a carry: the flat multipliers don't read it at all.
  const carryLeague = {
    league_id: "L2", name: "Carry League", total_rosters: 12,
    roster_positions: ["QB", "RB", "RB", "WR", "WR", "WR", "TE", "FLEX", "FLEX", "SUPER_FLEX", "BN", "BN"],
    scoring_settings: { ...VALUE_BASELINE_SCORING, rush_att: 0.25 },
  } as unknown as SleeperLeague;
  const lineRosters = [roster(1, "u1", ["RBwork", "QB3", "WR5", "TE2"]), roster(2, "u2", ["RBcatch", "QB1", "WR2", "TE9"])];
  const withLines: BuildPublicRosterInput = {
    league: carryLeague, rosters: lineRosters, users, tradedPicks: [], drafts: [], players: linePlayers, fcValues: market, next: lines, rosterId: 1,
  };
  // The app's own call for the league on screen (useAppState's selectedLeagueValues).
  const app = leagueValues({ dynasty: market, redraft: {}, players: linePlayers, league: carryLeague, rosterCount: lineRosters.length, next: lines });
  const view = buildPublicRoster(withLines)!;
  const shown = view.columns.flatMap((c) => c.players);

  it("shows each player at the value the app shows for him in this league", () => {
    expect(app.source).toBe("player");
    expect(view.valueSource).toBe("player");
    expect(shown.map((p) => p.id).sort()).toEqual(["QB3", "RBwork", "TE2", "WR5"]);
    for (const p of shown) expect(p.value, p.id).toBe(app.dynasty[p.id]);
  });

  it("which the flat multipliers did not: a carry scores here and they left every back at the market's value", () => {
    expect(computeScoringMultipliers(carryLeague.scoring_settings).RB).toBe(1);
    expect(app.dynasty.RBwork).toBeGreaterThan(market.RBwork * 1.05);
    expect(shown.find((p) => p.id === "RBwork")!.value).toBe(app.dynasty.RBwork);
    const flat = buildPublicRoster({ ...withLines, next: null })!;
    expect(flat.valueSource).toBe("position");
    expect(flat.columns.find((c) => c.pos === "RB")!.players[0].value).toBe(market.RBwork);
  });

  it("ranks each room from those values, as the League page does", () => {
    const baseline = getLeaguePositionalBaseline({
      rosters: lineRosters, players: linePlayers as Record<string, { position?: string }>,
      dynastyValueForPlayer: (id) => app.dynasty[id] ?? 0, positions: ["QB", "RB", "WR", "TE"],
    });
    const appRank = new Map(getRosterPositionalStrength(1, baseline).map((s) => [s.pos, s.rank]));
    for (const c of view.columns) expect(c.rank, c.pos).toBe(appRank.get(c.pos));
    // The runner's room is first once carries count; at the market's values (and the flat path's) it was second.
    expect(app.dynasty.RBwork).toBeGreaterThan(app.dynasty.RBcatch);
    expect(view.columns.find((c) => c.pos === "RB")!.rank).toBe(1);
    expect(buildPublicRoster({ ...withLines, next: null })!.columns.find((c) => c.pos === "RB")!.rank).toBe(2);
  });

  it("totals a room on the league's values", () => {
    for (const c of view.columns) expect(c.totalValue, c.pos).toBe(c.players.reduce((s, p) => s + (app.dynasty[p.id] ?? 0), 0));
  });
});

describe("fcValuesBySleeperId", () => {
  it("keys values by Sleeper id and drops entries without one", () => {
    const raw = [
      { player: { sleeperId: "123" }, value: 5000 },
      { player: { sleeperId: 456 }, value: 300 },
      { player: { name: "2027 1st" }, value: 4000 },
      { player: { sleeperId: "789" } },
    ];
    expect(fcValuesBySleeperId(raw)).toEqual({ "123": 5000, "456": 300 });
  });

  it("returns an empty map for a non-array body", () => {
    expect(fcValuesBySleeperId({ error: "x" })).toEqual({});
  });
});

describe("publicTeamName", () => {
  const r = roster(4, "u9", []);
  it("prefers the owner's team name, then their display name, then the roster number", () => {
    expect(publicTeamName(r, { display_name: "Al", metadata: { team_name: "Al's Army" } } as unknown as SleeperUser)).toBe("Al's Army");
    expect(publicTeamName(r, { display_name: "Al" } as unknown as SleeperUser)).toBe("Al");
    expect(publicTeamName(r, undefined)).toBe("Team 4");
  });
});
