import { describe, it, expect } from "vitest";
import {
  consensusPlaceholder, consensusPlaces, leagueRookieLists, ownerBoardRows, rosterOwnerUserId, type OwnerBoard,
} from "@/lib/helpers/simRookies";
import { projectRookiesByRoster, rookieDraftDone, rookiePoolId } from "@/lib/helpers/rookieProjection";
import { leagueFormat } from "@/lib/helpers/leagueFormat";
import { homeFormat, leagueValues, usualFormatLeagues } from "@/lib/helpers/positionalValue";
import { curveValueAt, leagueBoardRows, pickValueCurve } from "@/lib/helpers/leagueBoard";
import type { DraftBoardProspect } from "@/lib/helpers/draftBoard";
import type { LinePos, SeasonLine } from "@/lib/helpers/nflSeasonLines";
import type { AugmentedPick, RookieBoardPlayer, SleeperDraft, SleeperLeague, SleeperNFLState, SleeperRoster } from "@/lib/types";

// Stage 8 of the 2026-11-27 positional value plan: the simulation-history
// cron's mock rookie draft splits as the live draft does. A registered user's
// team picks down their board in the league's order; everyone else takes the
// market's best available.

const SF = ["QB", "RB", "RB", "WR", "WR", "WR", "TE", "FLEX", "FLEX", "SUPER_FLEX", "BN"];
const league = (id: string, name: string, scoring: Record<string, number>, type = 2): SleeperLeague =>
  ({
    league_id: id, name, season: "2027", season_type: "regular", status: "pre_draft", sport: "nfl", total_rosters: 12,
    roster_positions: SF, scoring_settings: scoring, avatar: null, draft_id: null, previous_league_id: null,
    settings: { playoff_week_start: 15, playoff_teams: 6, num_teams: 12, type, draft_rounds: 4 },
  }) as SleeperLeague;
const YARDS = { pass_yd: 0.04, rush_yd: 0.1, rec_yd: 0.1, rec_td: 6 };
const LEAGUES = [
  league("1", "Alpha Dynasty", { ...YARDS, rec: 1, bonus_rec_te: 0.5, pass_td: 4 }),
  league("2", "Beta Dynasty", { ...YARDS, rec: 1, bonus_rec_te: 0.5, pass_td: 4 }),
  league("3", "Gamma TEP", { ...YARDS, rec: 1, bonus_rec_te: 1.5, pass_td: 4 }),
  league("4", "Redraft", { ...YARDS, rec: 0.5, pass_td: 6 }, 0),
];

const line = (season: number, pos: LinePos, stats: Record<string, number>): SeasonLine => ({ season, pos, games: 16, stats });
const LINES: SeasonLine[] = [2024, 2025].flatMap((season) => [
  ...Array.from({ length: 30 }, (_, i) => line(season, "QB", { pass_td: 40 - i, pass_yd: 4500 - 60 * i })),
  ...Array.from({ length: 50 }, (_, i) => line(season, "RB", { rush_yd: 1600 - 25 * i, rec: 60 - i, rec_yd: 450 - 5 * i })),
  ...Array.from({ length: 70 }, (_, i) => line(season, "WR", { rec: 115 - i, rec_yd: 1500 - 17 * i, rec_td: 10 - i / 10 })),
  ...Array.from({ length: 35 }, (_, i) => line(season, "TE", { rec: 95 - 2 * i, rec_yd: 1100 - 25 * i, rec_td: 8 - i / 5 })),
]);

const PRICES = [7900, 6400, 5300, 5000, 4600, 4300, 3800, 3300, 3000, 2800, 2600, 2400];
const PICK_VALUES = Object.fromEntries(PRICES.map((v, i) => [`2027-1.${String(i + 1).padStart(2, "0")}`, v]));
const prospect = (id: string, position: string, rank: number | null, dynasty: number, plus: number, sleeperId: string | null = null): DraftBoardProspect => ({
  id, name: id, position, school: "State", draft_class_year: 2027, overall_rank: rank,
  draft_round: null, draft_pick: null, draft_team: null, sleeper_id: sleeperId,
  board_scores: {
    dynasty, plus, plus_projected: true, sample: { n: 300, share: 1, tier: "full" },
    weights: { age: 1, size: 1, draft: 2 }, saved_at: "2026-11-27T12:00:00Z",
  },
});
const PROSPECTS = [
  prospect("Wr One", "WR", 1, 2.6, 2.0), prospect("Rb One", "RB", 2, 2.3, 3.1), prospect("Wr Two", "WR", 3, 2.1, 1.0),
  prospect("Qb One", "QB", 4, 1.9, 2.6), prospect("Wr Three", "WR", 5, 1.6, 0.8), prospect("Te One", "TE", 6, 1.4, 0.6),
  prospect("Te Two", "TE", 7, 1.2, 1.9), prospect("Rb Two", "RB", 8, 1.0, 0.5), prospect("Wr Four", "WR", 9, 0.9, 1.4),
  prospect("Qb Two", "QB", 10, 0.7, 0.3), prospect("Rb Three", "RB", 11, 0.5, 1.2), prospect("Wr Five", "WR", 12, 0.3, 0.1),
  prospect("Rb Late", "RB", null, 0.4, 0.2),
];
const BOARD: OwnerBoard = { prospects: PROSPECTS, pickValues: PICK_VALUES, leagues: LEAGUES };
const BEFORE_DRAFT = new Date("2027-03-15T12:00:00Z");
const AFTER_DRAFT = new Date("2027-05-10T12:00:00Z");
const names = (rows: readonly { name: string }[]) => rows.map((r) => r.name);

describe("ownerBoardRows", () => {
  // The live draft's order, read the way useLeaguePositionalValues / useLiveDraftLeagueOrder do.
  const liveDraftOrder = (leagueId: string, plus: boolean) => {
    const formats = LEAGUES.map(leagueFormat);
    const values = leagueValues(LINES, formats, homeFormat(usualFormatLeagues(formats))!);
    const score = (p: DraftBoardProspect) => (plus ? p.board_scores?.plus : p.board_scores?.dynasty);
    return leagueBoardRows(PROSPECTS, score, values.byLeague.get(leagueId)!.mult, pickValueCurve(PICK_VALUES, 2027)!)!.rows;
  };

  it("is the live draft's order for that league: TEs move up in the TE-premium league", () => {
    const rows = ownerBoardRows(BOARD, LEAGUES[2], LINES, 2027, BEFORE_DRAFT);
    expect(names(rows)).toEqual(names(liveDraftOrder("3", false)));
    expect(names(rows)).not.toEqual(names(PROSPECTS));
    expect(names(rows).indexOf("Te One")).toBeLessThan(5);
  });

  it("reads Dynasty+ once the class's NFL draft is over, as the live draft does", () => {
    expect(names(ownerBoardRows(BOARD, LEAGUES[0], LINES, 2027, AFTER_DRAFT))).toEqual(names(liveDraftOrder("1", true)));
  });

  it("stays in OVR order without the NFL seasons, without pick values for the class, or with no board", () => {
    expect(ownerBoardRows(BOARD, LEAGUES[2], null, 2027, BEFORE_DRAFT)).toBe(PROSPECTS);
    expect(ownerBoardRows({ ...BOARD, pickValues: {} }, LEAGUES[2], LINES, 2027, BEFORE_DRAFT)).toBe(PROSPECTS);
    const empty = { ...BOARD, prospects: [] };
    expect(ownerBoardRows(empty, LEAGUES[2], LINES, 2027, BEFORE_DRAFT)).toBe(empty.prospects);
  });
});

describe("rosterOwnerUserId", () => {
  const users = new Map([["s1", "user-1"], ["s2", "user-2"]]);
  it("is the owner's registered user, else a co-owner's, else null", () => {
    expect(rosterOwnerUserId({ owner_id: "s1", co_owners: ["s2"] }, users)).toBe("user-1");
    expect(rosterOwnerUserId({ owner_id: "x", co_owners: ["y", "s2"] }, users)).toBe("user-2");
    expect(rosterOwnerUserId({ owner_id: "x", co_owners: null }, users)).toBeNull();
  });
});

const rookie = (name: string, fcValue: number, player_id: string | null = null, position = "WR"): RookieBoardPlayer =>
  ({ player_id, name, position, team: "", adp: Number.MAX_SAFE_INTEGER, fcValue });

describe("leagueRookieLists", () => {
  const market = [rookie("Market Star", 6000, "101"), rookie("Wr One", 4000, "102"), rookie("Depth Guy", 500)];
  const rows = [prospect("Board Sleeper", "RB", 1, 2.0, 2.0), prospect("Wr One", "WR", 2, 1.5, 1.5)];

  it("gives each owner team their board then the market past it, and adds board prospects the market doesn't list to everyone's pool", () => {
    const { pool, ownPickLists } = leagueRookieLists(market, [{ rosterId: 3, rows }], (id) => (id === "900" ? 700 : undefined));
    expect(names(ownPickLists.get(3)!)).toEqual(["Board Sleeper", "Wr One", "Market Star", "Depth Guy"]);
    // His market id and value come with him (draftBoardRookies matches the pool by name until linked).
    expect(ownPickLists.get(3)![1]).toMatchObject({ player_id: "102", fcValue: 4000, boardRank: 2 });
    expect(names(pool)).toEqual(["Market Star", "Wr One", "Depth Guy", "Board Sleeper"]);
  });

  it("is the market alone with no owner in the league", () => {
    const { pool, ownPickLists } = leagueRookieLists(market, []);
    expect(names(pool)).toEqual(names(market));
    expect(ownPickLists.size).toBe(0);
  });
});

describe("rookiePoolId", () => {
  it("is his Sleeper id, else a name-based id until Sleeper lists him (what the rookie model's lines are keyed by)", () => {
    expect(rookiePoolId({ player_id: "9001", name: "Arch Runner" })).toBe("9001");
    expect(rookiePoolId({ player_id: null, name: "Arch Runner Jr." })).toBe("rookie_archrunner");
    expect(rookiePoolId({ player_id: null, name: "D'Andre O'Neal III" })).toBe("rookie_dandreoneal");
  });
});

describe("projectRookiesByRoster with own pick lists", () => {
  const offseason = { season_type: "off", week: 0, season: "2027" } as unknown as SleeperNFLState;
  const rosters = [1, 2, 3].map((id) => ({ roster_id: id, owner_id: `s${id}`, players: [] }) as unknown as SleeperRoster);
  const draft = { status: "pre_draft", settings: { rounds: 2 }, type: "snake" } as unknown as SleeperDraft;
  // Labelled by each team's slot; round 2 runs 2.03, 2.02, 2.01 (snake).
  const slots: AugmentedPick[] = [
    ["1.01", 1], ["1.02", 2], ["1.03", 3], ["2.01", 1], ["2.02", 2], ["2.03", 3],
  ].map(([slot, owner]) => ({ season: "2027", round: Number(String(slot)[0]), roster_id: owner as number, owner_id: owner as number, previous_owner_id: owner as number, slot: String(slot) }) as AugmentedPick);
  const pool = [rookie("A", 9000, "a"), rookie("B", 8000, "b"), rookie("C", 7000, "c"), rookie("D", 6000, "d"), rookie("E", 5000, "e"), rookie("F", 4000, "f")];
  const run = (ownPickLists?: Map<number, RookieBoardPlayer[]>) =>
    projectRookiesByRoster({
      selectedLeague: LEAGUES[0], nflState: offseason, draftSettings: draft, rosters,
      rookies: pool, allPicks: slots, leagueAdjustedFcValues: {}, ownPickLists,
    });
  const ids = (m: Map<number, { id: string }[]>, rid: number) => m.get(rid)!.map((p) => p.id);

  it("without lists every team takes the market's best available (snake)", () => {
    const m = run();
    expect([ids(m, 1), ids(m, 2), ids(m, 3)]).toEqual([["a", "f"], ["b", "e"], ["c", "d"]]);
  });

  it("a team with its own list takes the first one still there down it; the rest keep taking the best available", () => {
    const m = run(new Map([[2, [rookie("E", 5000, "e"), rookie("A", 9000, "a"), ...pool]]]));
    // 1.01 A (market), 1.02 E (2's list), 1.03 B, 2.03 C, 2.02 down 2's list past E, A, B, C → D, 2.01 F.
    expect([ids(m, 1), ids(m, 2), ids(m, 3)]).toEqual([["a", "f"], ["e", "d"], ["b", "c"]]);
    // Strength is still FC value ÷ 425.
    expect(m.get(2)![0]).toMatchObject({ score: 5000 / 425 });
  });

  it("with the draft order set the labels are each pick's place in its round, already snaked: round 2 isn't reversed again", () => {
    const ordered = { ...draft, draft_order: { s1: 1, s2: 2, s3: 3 } } as unknown as SleeperDraft;
    // As buildLeaguePickPool labels them then (getDraftRoundSlot): team 1 holds 1.01 and 2.03.
    const snaked: AugmentedPick[] = [
      ["1.01", 1], ["1.02", 2], ["1.03", 3], ["2.01", 3], ["2.02", 2], ["2.03", 1],
    ].map(([slot, owner]) => ({ season: "2027", round: Number(String(slot)[0]), roster_id: owner as number, owner_id: owner as number, previous_owner_id: owner as number, slot: String(slot) }) as AugmentedPick);
    const m = projectRookiesByRoster({
      selectedLeague: LEAGUES[0], nflState: offseason, draftSettings: ordered, rosters,
      rookies: pool, allPicks: snaked, leagueAdjustedFcValues: {},
    });
    // 1.01 A, 1.02 B, 1.03 C, then team 3 at 2.01 D, team 2 E, team 1 F (it was team 1 first again).
    expect([ids(m, 1), ids(m, 2), ids(m, 3)]).toEqual([["a", "f"], ["b", "e"], ["c", "d"]]);
  });

  it("kicker picks run 1..N every round whatever the draft's type, with or without a rookie draft (startup plan S3)", () => {
    // Team 1 holds 1.01 and 2.01 (the kickers it has), team 2 the 1.02 and 2.03, team 3 the 1.03 and 2.02.
    const kickerPicks: AugmentedPick[] = [
      ["1.01", 1], ["1.02", 2], ["1.03", 3], ["2.01", 1], ["2.02", 3], ["2.03", 2],
    ].map(([slot, owner], i) => ({
      season: "2027", round: Number(String(slot)[0]), roster_id: (i % 3) + 1, owner_id: owner as number, previous_owner_id: owner as number,
      slot: String(slot), kicker: { n: i + 1, playerId: `k${i + 1}`, name: `Kicker ${i + 1}` },
    }) as AugmentedPick);
    for (const draftSettings of [null, draft]) {
      const m = projectRookiesByRoster({
        selectedLeague: LEAGUES[0], nflState: offseason, draftSettings, rosters,
        rookies: pool, allPicks: kickerPicks, leagueAdjustedFcValues: {},
      });
      // 2.01 D to team 1, 2.02 E to team 3, 2.03 F to team 2: not the snake's 2.03 first.
      expect([ids(m, 1), ids(m, 2), ids(m, 3)]).toEqual([["a", "d"], ["b", "f"], ["c", "e"]]);
    }
  });

  it("a rookie with no Sleeper id keeps his own FC value", () => {
    const m = run(new Map([[1, [rookie("No Id", 2125)]]]));
    expect(m.get(1)![0]).toMatchObject({ id: "rookie_noid", score: 5 });
  });

  it("projects nothing once the league's rookie draft is done", () => {
    const done = { ...draft, status: "complete" } as SleeperDraft;
    expect(rookieDraftDone(done)).toBe(true);
    expect(rookieDraftDone(draft)).toBe(false);
    expect(rookieDraftDone({ status: "complete", settings: { rounds: 25 } } as unknown as SleeperDraft)).toBe(false);
    expect(projectRookiesByRoster({
      selectedLeague: LEAGUES[0], nflState: offseason, draftSettings: done, rosters,
      rookies: pool, allPicks: slots, leagueAdjustedFcValues: {},
    }).size).toBe(0);
  });
});

// The user's call (2026-11-28): until FantasyCalc values a rookie, his place among the class's QB /
// RB / WR / TE on the consensus board prices him at that pick (44th = 4.08); FantasyCalc's value
// replaces it once he has one.
describe("pricing a rookie FantasyCalc hasn't valued yet", () => {
  // The user's 2027 curve shape: 48 slots priced, never rising.
  const FOUR_ROUNDS = Object.fromEntries(Array.from({ length: 48 }, (_, i) => [
    `2027-${Math.floor(i / 12) + 1}.${String((i % 12) + 1).padStart(2, "0")}`, Math.round(7900 * 0.95 ** i),
  ]));
  const curve = pickValueCurve(FOUR_ROUNDS, 2027)!;
  const ranked = (id: string, rank: number | null, extra: Partial<DraftBoardProspect> = {}): DraftBoardProspect => ({
    ...prospect(id, "WR", null, 1, 1), consensus_rank: rank, consensus_class: 2027, ...extra,
  });

  it("reads each pick's value by overall place: 1 = 1.01, 44 = 4.08, past the last priced pick at the last round's pace", () => {
    expect(curveValueAt(curve, 1)).toBe(FOUR_ROUNDS["2027-1.01"]);
    expect(curveValueAt(curve, 44)).toBe(FOUR_ROUNDS["2027-4.08"]);
    expect(curveValueAt(curve, 48)).toBe(FOUR_ROUNDS["2027-4.12"]);
    const pace = (FOUR_ROUNDS["2027-4.12"] / FOUR_ROUNDS["2027-3.12"]) ** (1 / 12);
    expect(curveValueAt(curve, 50)).toBeCloseTo(FOUR_ROUNDS["2027-4.12"] * pace ** 2, 6);
    expect(curveValueAt(curve, 50)).toBeLessThan(curveValueAt(curve, 49));
    expect(curveValueAt(curve, 0)).toBe(0);
  });

  it("places a prospect among the class's skill players by consensus rank; NC, never checked or another class's upload has no place", () => {
    const rows = [
      ranked("C", 120), ranked("A", 3), ranked("NC", null), ranked("B", 57),
      ranked("Old", 10, { consensus_class: 2026 }),
    ];
    expect([...consensusPlaces(rows)]).toEqual([["A", 1], ["B", 2], ["C", 3]]);
  });

  it("prices him at his place's pick by Sleeper id once linked, else by name; 0 off the board", () => {
    // 43 skill players ranked ahead of "Forty Four" on the consensus board.
    const rows = [
      ...Array.from({ length: 43 }, (_, i) => ranked(`Ahead ${i + 1}`, i + 1)),
      ranked("Forty Four", 44, { sleeper_id: "9044" }),
      ranked("No Rank", null),
    ];
    const value = consensusPlaceholder(rows, curve);
    expect(value({ player_id: "9044", name: "Sleeper Spelling" })).toBe(FOUR_ROUNDS["2027-4.08"]);
    expect(value({ player_id: null, name: "Forty Four" })).toBe(FOUR_ROUNDS["2027-4.08"]);
    expect(value({ player_id: null, name: "Ahead 1" })).toBe(FOUR_ROUNDS["2027-1.01"]);
    expect(value({ player_id: null, name: "No Rank" })).toBe(0);
    expect(value({ player_id: null, name: "Not On Board" })).toBe(0);
    expect(consensusPlaceholder(rows, null)({ player_id: null, name: "Ahead 1" })).toBe(0);
  });

  it("in the mock draft the stand-in sets both his strength and the market's order, until FantasyCalc values him", () => {
    const offseason = { season_type: "off", week: 0, season: "2027" } as unknown as SleeperNFLState;
    const rosters = [1, 2].map((id) => ({ roster_id: id, owner_id: `s${id}`, players: [] }) as unknown as SleeperRoster);
    const draft = { status: "pre_draft", settings: { rounds: 1 }, type: "snake" } as unknown as SleeperDraft;
    const slots = [["1.01", 1], ["1.02", 2]].map(([slot, owner]) =>
      ({ season: "2027", round: 1, roster_id: owner, owner_id: owner, previous_owner_id: owner, slot }) as unknown as AugmentedPick);
    const board = [ranked("Top Guy", 1), ranked("Second Guy", 2)];
    // Neither has a FantasyCalc value yet: the consensus order and the 1.01 / 1.02 values.
    const pool = [rookie("Second Guy", 0), rookie("Top Guy", 0)];
    const run = (p: RookieBoardPlayer[]) => projectRookiesByRoster({
      selectedLeague: LEAGUES[0], nflState: offseason, draftSettings: draft, rosters,
      rookies: p, allPicks: slots, leagueAdjustedFcValues: {}, unvaluedRookieValue: consensusPlaceholder(board, curve),
    });
    const m = run(pool);
    expect(m.get(1)).toEqual([expect.objectContaining({ id: "rookie_topguy", score: FOUR_ROUNDS["2027-1.01"] / 425 })]);
    expect(m.get(2)).toEqual([expect.objectContaining({ id: "rookie_secondguy", score: FOUR_ROUNDS["2027-1.02"] / 425 })]);
    // Once FantasyCalc values Second Guy, his value replaces the stand-in.
    const valued = run([rookie("Second Guy", 9000), rookie("Top Guy", 0)]);
    expect(valued.get(1)).toEqual([expect.objectContaining({ id: "rookie_secondguy", score: 9000 / 425 })]);
    expect(valued.get(2)).toEqual([expect.objectContaining({ id: "rookie_topguy", score: FOUR_ROUNDS["2027-1.01"] / 425 })]);
  });
});
