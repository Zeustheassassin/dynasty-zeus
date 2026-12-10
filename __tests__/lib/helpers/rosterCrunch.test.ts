import { describe, expect, it } from "vitest";
import {
  DANGER_CUSHION,
  getDangerIds,
  getRosterCrunch,
  getRosterCrunchCount,
  hasValues,
} from "../../../lib/helpers/rosterCrunch";
import { ownedPicksByRound } from "../../../lib/helpers/picks";
import { CURRENT_YEAR } from "../../../lib/helpers/season";
import type {
  LeagueOverviewEntry,
  SleeperDraft,
  SleeperLeague,
  SleeperPlayer,
  SleeperRoster,
  SleeperTradedPick,
} from "../../../lib/types";

// The pick window starts at the real current season, so these stay relative to it: this season's
// rookie draft is done, which makes next season's the next one.
const SEASON = CURRENT_YEAR;
const NEXT_SEASON = String(Number(CURRENT_YEAR) + 1);
const DRAFTS = [{ season: SEASON, status: "complete", settings: { rounds: 4 } }] as unknown as SleeperDraft[];

const player = (id: string, value: number, years_exp = 5, position = "WR") =>
  ({ player_id: id, full_name: id, position, value, years_exp }) as unknown as SleeperPlayer;

/** n players named `${prefix}1..n`, worth 100 per position in the list. */
const squad = (prefix: string, n: number, years_exp = 5): SleeperPlayer[] =>
  Array.from({ length: n }, (_, i) => player(`${prefix}${i + 1}`, (i + 1) * 100, years_exp));

const mapOf = (...lists: SleeperPlayer[][]): Record<string, SleeperPlayer> =>
  Object.fromEntries(lists.flat().map((p) => [p.player_id, p]));

const ids = (list: SleeperPlayer[]) => list.map((p) => p.player_id);

/** The league's values the danger list is handed (leagueValues' dynasty map): here each player's own `value`. */
const valuesOf = (players: Record<string, SleeperPlayer>): Record<string, number> =>
  Object.fromEntries(Object.values(players).filter((p) => p.value != null).map((p) => [p.player_id, p.value as number]));

const BASELINE_SCORING = { rec: 1, pass_td: 4 };

const leagueWith = (
  activeCap: number,
  settings: Partial<SleeperLeague["settings"]> = {},
  scoring_settings: Record<string, number> = BASELINE_SCORING
): Pick<SleeperLeague, "roster_positions" | "settings" | "scoring_settings"> => ({
  roster_positions: Array(activeCap).fill("BN"),
  scoring_settings,
  settings: { taxi_slots: 4, reserve_slots: 3, taxi_years: 2, taxi_allow_vets: 1, draft_rounds: 4, ...settings } as SleeperLeague["settings"],
});

const rosterOf = (active: SleeperPlayer[], ir: SleeperPlayer[], taxi: SleeperPlayer[], roster_id = 1) => ({
  roster_id,
  players: [...ids(active), ...ids(ir), ...ids(taxi)],
  reserve: ids(ir),
  taxi: ids(taxi),
});

const traded = (round: number, roster_id: number, owner_id: number, season = NEXT_SEASON) =>
  ({ season, round, roster_id, owner_id, previous_owner_id: roster_id }) as SleeperTradedPick;

const ROSTERS = Array.from({ length: 12 }, (_, i) => ({ roster_id: i + 1 }));

const crunchOf = (
  league: Pick<SleeperLeague, "roster_positions" | "settings" | "scoring_settings">,
  roster: ReturnType<typeof rosterOf>,
  players: Record<string, SleeperPlayer>,
  tradedPicks: SleeperTradedPick[] = []
) => getRosterCrunch(league, roster, ROSTERS, tradedPicks, DRAFTS, players, valuesOf(players), SEASON);

/** Makes roster 1 own exactly `want` picks per round: extras come from other teams' picks, and its
 *  own pick is traded away in a round it should own 0 of. */
const picksOwned = (want: number[]): SleeperTradedPick[] =>
  want.flatMap((count, i) => {
    const round = i + 1;
    if (count === 0) return [traded(round, 1, 2)];
    return Array.from({ length: count - 1 }, (_, n) => traded(round, n + 2, 1));
  });

describe("ownedPicksByRound", () => {
  it("counts your own picks, picks traded in and picks traded away", () => {
    const tradedPicks = [traded(1, 2, 1), traded(1, 3, 1), traded(2, 1, 5), traded(3, 4, 1), traded(3, 1, 4)];
    expect(ownedPicksByRound(ROSTERS, tradedPicks, NEXT_SEASON, 4, 1)).toEqual([3, 0, 1, 1]);
  });

  it("ignores other seasons", () => {
    expect(ownedPicksByRound(ROSTERS, [traded(1, 1, 2, String(Number(NEXT_SEASON) + 1))], NEXT_SEASON, 4, 1)).toEqual([1, 1, 1, 1]);
  });

  it("counts a 5th round when the league drafts one", () => {
    expect(ownedPicksByRound(ROSTERS, [traded(5, 2, 1)], NEXT_SEASON, 5, 1)).toEqual([1, 1, 1, 1, 2]);
  });

  it("a pick traded back to its original owner counts as theirs", () => {
    expect(ownedPicksByRound(ROSTERS, [traded(1, 1, 1)], NEXT_SEASON, 4, 1)).toEqual([1, 1, 1, 1]);
  });
});

describe("getRosterCrunch: the count", () => {
  // The user's example: 26 active, 3 IR, 4 taxi and 8 picks means 11 to cut, 13 listed.
  const active = squad("a", 26);
  const ir = squad("i", 3);
  const taxi = squad("t", 4, 0);
  const players = mapOf(active, ir, taxi);
  const roster = rosterOf(active, ir, taxi);
  const eightPicks = picksOwned([2, 2, 1, 3]);

  it("3 players over from IR alone, before any picks", () => {
    const noPicks = [1, 2, 3, 4].map((round) => traded(round, 1, 2));
    expect(crunchOf(leagueWith(26), roster, players, noPicks).mustCut).toBe(3);
  });

  it("11 to cut with 8 picks, and lists 13", () => {
    const crunch = crunchOf(leagueWith(26), roster, players, eightPicks);
    expect(crunch.picksByRound).toEqual([2, 2, 1, 3]);
    expect(crunch.picks).toBe(8);
    expect(crunch.draftSeason).toBe(NEXT_SEASON);
    expect(crunch.mustCut).toBe(11);
    expect(crunch.danger).toHaveLength(11 + DANGER_CUSHION);
    expect(crunch.waiverRoomCut).toBe(0);
  });

  it("an open active spot lowers the count by one", () => {
    const roomy = rosterOf(active.slice(1), ir, taxi);
    expect(crunchOf(leagueWith(26), roomy, players, eightPicks).mustCut).toBe(10);
  });

  it("uses players actually on IR, not the IR spots", () => {
    const oneOnIr = rosterOf(active, ir.slice(0, 1), taxi);
    expect(crunchOf(leagueWith(26), oneOnIr, players, eightPicks).mustCut).toBe(9);
  });

  it("never goes below 0, and still lists the 2 extra names", () => {
    const small = rosterOf(active.slice(0, 10), [], taxi);
    const crunch = crunchOf(leagueWith(26), small, players);
    expect(crunch.mustCut).toBe(0);
    expect(crunch.danger).toHaveLength(DANGER_CUSHION);
    expect(crunch.danger.every((d) => d.cushion)).toBe(true);
  });

  it("gives one picksByRound entry per round the league drafts", () => {
    expect(crunchOf(leagueWith(26, { draft_rounds: 5 }), roster, players).picksByRound).toHaveLength(5);
    expect(crunchOf(leagueWith(26, { draft_rounds: 3 }), roster, players).picksByRound).toHaveLength(3);
  });

  it("works with no taxi at all", () => {
    const crunch = crunchOf(leagueWith(26, { taxi_slots: 0 }), rosterOf(active, ir, []), players, eightPicks);
    expect(crunch.taxiShort).toBe(0);
    expect(crunch.mustCut).toBe(3 + 8);
  });
});

describe("getRosterCrunch: who can be on taxi next season", () => {
  const active = squad("a", 26);
  const ir = squad("i", 3);
  const twoPicks = picksOwned([1, 1, 0, 0]);

  it("rookies-only: this year's rookies stay inside the limit, so 2 picks don't leave taxi short", () => {
    const taxi = squad("t", 4, 0);
    const crunch = crunchOf(
      leagueWith(26, { taxi_allow_vets: 0, taxi_years: 1 }),
      rosterOf(active, ir, taxi), mapOf(active, ir, taxi), twoPicks
    );
    expect(crunch.rookiesOnly).toBe(true);
    expect(crunch.taxiAgingOff).toEqual([]);
    expect(crunch.taxiShort).toBe(0);
    expect(crunch.mustCut).toBe(5);
  });

  it("rookies-only, everyone ages off, 2 picks and 4 spots: one extra cut for waiver room", () => {
    // 26 + 3 + 4 + 2 = 35. Taxi holds only the 2 new rookies, so 26 + 2 = 28 fit and 7 go. The user's
    // 1 extra makes it 8: an open active spot to bring in a free agent rookie for taxi.
    const taxi = squad("t", 4, 1);
    const crunch = crunchOf(
      leagueWith(26, { taxi_allow_vets: 0, taxi_years: 1 }),
      rosterOf(active, ir, taxi), mapOf(active, ir, taxi), twoPicks
    );
    expect(crunch.taxiAgingOff).toEqual(ids(taxi));
    expect(crunch.taxiFillable).toBe(2);
    expect(crunch.taxiShort).toBe(2);
    expect(crunch.waiverRoomCut).toBe(1);
    expect(crunch.mustCut).toBe(8);
  });

  it("buying enough picks removes the extra cut", () => {
    const taxi = squad("t", 4, 1);
    const crunch = crunchOf(
      leagueWith(26, { taxi_allow_vets: 0, taxi_years: 1 }),
      rosterOf(active, ir, taxi), mapOf(active, ir, taxi), picksOwned([1, 1, 1, 1])
    );
    expect(crunch.taxiShort).toBe(0);
    expect(crunch.waiverRoomCut).toBe(0);
    expect(crunch.mustCut).toBe(26 + 3 + 4 + 4 - 26 - 4);
  });

  it("rookies-only: a second-year player on the active roster can't go down", () => {
    const youngActive = squad("y", 26, 0);
    const taxi = squad("t", 4, 1);
    const crunch = crunchOf(
      leagueWith(26, { taxi_allow_vets: 0, taxi_years: 1 }),
      rosterOf(youngActive, ir, taxi), mapOf(youngActive, ir, taxi), twoPicks
    );
    expect(crunch.taxiFillable).toBe(2);
  });

  it("rookies-only with a 2-year limit keeps a second-year player one more season", () => {
    const taxi = squad("t", 4, 1);
    const crunch = crunchOf(
      leagueWith(26, { taxi_allow_vets: 0, taxi_years: 2 }),
      rosterOf(active, ir, taxi), mapOf(active, ir, taxi), twoPicks
    );
    expect(crunch.taxiAgingOff).toEqual([]);
    expect(crunch.taxiFillable).toBe(4);
  });

  it("No Max: nobody ages off", () => {
    const taxi = squad("t", 4, 12);
    const crunch = crunchOf(
      leagueWith(26, { taxi_allow_vets: 0, taxi_years: 0 }),
      rosterOf(active, ir, taxi), mapOf(active, ir, taxi), twoPicks
    );
    expect(crunch.taxiYearsLimit).toBe(0);
    expect(crunch.taxiAgingOff).toEqual([]);
    expect(crunch.taxiShort).toBe(0);
  });

  it("non-rookies allowed: someone young enough on the roster can fill taxi", () => {
    const mixed = [...squad("y", 2, 0), ...squad("a", 24, 5)];
    const taxi = squad("t", 4, 2);
    const crunch = crunchOf(
      leagueWith(26, { taxi_allow_vets: 1, taxi_years: 2 }),
      rosterOf(mixed, ir, taxi), mapOf(mixed, ir, taxi), [1, 2, 3, 4].map((round) => traded(round, 1, 2))
    );
    expect(crunch.rookiesOnly).toBe(false);
    expect(crunch.taxiAgingOff).toEqual(ids(taxi));
    expect(crunch.taxiFillable).toBe(2);
    expect(crunch.taxiShort).toBe(2);
  });

  it("non-rookies allowed with No Max: taxi always fills", () => {
    const taxi = squad("t", 1, 9);
    const crunch = crunchOf(
      leagueWith(26, { taxi_allow_vets: 1, taxi_years: 0 }),
      rosterOf(active, ir, taxi), mapOf(active, ir, taxi), [1, 2, 3, 4].map((round) => traded(round, 1, 2))
    );
    expect(crunch.taxiFillable).toBe(4);
    expect(crunch.taxiShort).toBe(0);
  });

  it("no extra cut when a spot is already going to be open", () => {
    const small = squad("a", 20);
    const taxi = squad("t", 4, 1);
    const crunch = crunchOf(
      leagueWith(26, { taxi_allow_vets: 0, taxi_years: 1 }),
      rosterOf(small, [], taxi), mapOf(small, taxi), twoPicks
    );
    expect(crunch.taxiShort).toBe(2);
    expect(crunch.waiverRoomCut).toBe(0);
    expect(crunch.mustCut).toBe(0);
  });

  it("the extra cut applies when the roster would otherwise just fit", () => {
    const exact = squad("a", 22);
    const taxi = squad("t", 4, 1);
    // 22 + 4 + 2 picks = 28; 26 active + 2 taxi = 28, so nobody has to go without the waiver spot.
    const crunch = crunchOf(
      leagueWith(26, { taxi_allow_vets: 0, taxi_years: 1 }),
      rosterOf(exact, [], taxi), mapOf(exact, taxi), twoPicks
    );
    expect(crunch.waiverRoomCut).toBe(1);
    expect(crunch.mustCut).toBe(1);
  });

  it("doesn't look a year ahead once the draft is in the current season", () => {
    const taxi = squad("t", 4, 1);
    const drafts = [{ season: SEASON, status: "pre_draft", settings: { rounds: 4 } }] as unknown as SleeperDraft[];
    const players = mapOf(active, ir, taxi);
    const crunch = getRosterCrunch(
      leagueWith(26, { taxi_allow_vets: 0, taxi_years: 1 }),
      rosterOf(active, ir, taxi), ROSTERS, [], drafts, players, valuesOf(players), SEASON
    );
    expect(crunch.draftSeason).toBe(SEASON);
    expect(crunch.taxiAgingOff).toEqual([]);
  });
});

describe("getRosterCrunch: the danger list", () => {
  it("is lowest value first across active, IR and taxi, with the last 2 as the cushion", () => {
    const active = [player("high", 5000), player("mid", 1000), player("zero", 0)];
    const ir = [player("hurt", 500)];
    const taxi = [player("stash", 300, 0)];
    const crunch = crunchOf(leagueWith(2, { taxi_slots: 1 }), rosterOf(active, ir, taxi), mapOf(active, ir, taxi), [1, 2, 3, 4].map((round) => traded(round, 1, 2)));
    // 5 players against 2 active + 1 taxi = 2 to cut.
    expect(crunch.mustCut).toBe(2);
    expect(crunch.danger.map((d) => d.playerId)).toEqual(["zero", "stash", "hurt", "mid"]);
    expect(crunch.danger.map((d) => d.where)).toEqual(["ACTIVE", "TAXI", "IR", "ACTIVE"]);
    expect(crunch.danger.map((d) => d.cushion)).toEqual([false, false, true, true]);
  });

  it("breaks ties by name", () => {
    const active = [player("zed", 100), player("amy", 100), player("bob", 100)];
    const crunch = crunchOf(leagueWith(3, { taxi_slots: 0 }), rosterOf(active, [], []), mapOf(active), [1, 2, 3, 4].map((round) => traded(round, 1, 2)));
    expect(crunch.danger.map((d) => d.playerId)).toEqual(["amy", "bob"]);
  });

  it("ranks by the league's values it is handed, not the market value on the player map", () => {
    // On the market the tight end is the cheaper of the two; in this league (a TE premium, say) he is worth more.
    const active = [player("te", 950, 5, "TE"), player("wr", 1000), player("keep", 9000)];
    const players = mapOf(active);
    const noPicks = [1, 2, 3, 4].map((round) => traded(round, 1, 2));
    const league = leagueWith(3, { taxi_slots: 0 }, { ...BASELINE_SCORING, bonus_rec_te: 0.5 });
    const crunch = (values: Record<string, number>) =>
      getRosterCrunch(league, rosterOf(active, [], []), ROSTERS, noPicks, DRAFTS, players, values, SEASON);
    const market = crunch(valuesOf(players));
    expect(market.danger.map((d) => d.playerId)).toEqual(["te", "wr"]);
    expect(market.danger[0].value).toBe(950);
    const inLeague = crunch({ te: 1180, wr: 960, keep: 9000 });
    expect(inLeague.danger.map((d) => d.playerId)).toEqual(["wr", "te"]);
    expect(inLeague.danger.map((d) => d.value)).toEqual([960, 1180]);
    // The league's scoring isn't read here any more: with the same values a plain league lists the same names.
    expect(getRosterCrunch(leagueWith(3, { taxi_slots: 0 }), rosterOf(active, [], []), ROSTERS, noPicks, DRAFTS, players, { te: 1180, wr: 960, keep: 9000 }, SEASON).danger)
      .toEqual(inLeague.danger);
  });

  it("a player the league's values don't price reads 0 and goes first", () => {
    const active = [player("priced", 400), player("unpriced", 700), player("keep", 9000)];
    const players = mapOf(active);
    const crunch = getRosterCrunch(leagueWith(3, { taxi_slots: 0 }), rosterOf(active, [], []), ROSTERS, [1, 2, 3, 4].map((round) => traded(round, 1, 2)), DRAFTS, players, { priced: 400, keep: 9000 }, SEASON);
    expect(crunch.danger.map((d) => [d.playerId, d.value])).toEqual([["unpriced", 0], ["priced", 400]]);
  });

  it("the count alone is the same count, with no names", () => {
    const active = [player("high", 5000), player("mid", 1000), player("zero", 0)];
    const ir = [player("hurt", 500)];
    const taxi = [player("stash", 300, 0)];
    const players = mapOf(active, ir, taxi);
    const noPicks = [1, 2, 3, 4].map((round) => traded(round, 1, 2));
    const league = leagueWith(2, { taxi_slots: 1 });
    const { danger, ...count } = getRosterCrunch(league, rosterOf(active, ir, taxi), ROSTERS, noPicks, DRAFTS, players, valuesOf(players), SEASON);
    expect(danger).toHaveLength(4);
    expect(getRosterCrunchCount(league, rosterOf(active, ir, taxi), ROSTERS, noPicks, DRAFTS, players, SEASON)).toEqual(count);
  });

  it("counts a kicker as a body but doesn't list him", () => {
    const active = [player("kick", 0, 5, "K"), player("cheap", 100), player("dear", 900)];
    const crunch = crunchOf(leagueWith(2, { taxi_slots: 0 }), rosterOf(active, [], []), mapOf(active), [1, 2, 3, 4].map((round) => traded(round, 1, 2)));
    expect(crunch.mustCut).toBe(1);
    expect(crunch.danger.map((d) => d.playerId)).toEqual(["cheap", "dear"]);
  });
});

describe("hasValues", () => {
  it("is false until a value is in", () => {
    expect(hasValues({})).toBe(false);
    expect(hasValues({ a: 0 })).toBe(false);
    expect(hasValues({ a: 0, b: 1 })).toBe(true);
  });
});

describe("getDangerIds", () => {
  const active = [player("b", 200), player("a", 100), player("c", 300)];
  const players = mapOf(active);
  const values = valuesOf(players);
  const entry = (overrides: Partial<LeagueOverviewEntry> = {}): LeagueOverviewEntry => ({
    league: leagueWith(3, { taxi_slots: 0 }) as SleeperLeague,
    rosters: [{ ...rosterOf(active, [], []), owner_id: "me" } as unknown as SleeperRoster],
    picks: [],
    userMap: {},
    tradedPicks: [1, 2, 3, 4].map((round) => traded(round, 1, 2)),
    drafts: DRAFTS,
    ...overrides,
  });

  it("gives the league's list as sorted ids", () => {
    // 3 fit, nobody has to go, so just the 2 extra names: a (100) and b (200).
    expect(getDangerIds(entry(), "me", players, values)).toEqual(["a", "b"]);
  });

  it("reads the league's values: another league's prices name other players", () => {
    expect(getDangerIds(entry(), "me", players, { a: 900, b: 200, c: 300 })).toEqual(["b", "c"]);
  });

  it("is empty before the league's values load, without a user, or without the league", () => {
    expect(getDangerIds(entry(), "me", players, {})).toEqual([]);
    expect(getDangerIds(entry(), "me", players, { a: 0, b: 0, c: 0 })).toEqual([]);
    expect(getDangerIds(entry(), null, players, values)).toEqual([]);
    expect(getDangerIds(undefined, "me", players, values)).toEqual([]);
  });

  it("is empty for a league the user has no roster in, or one missing its pick data", () => {
    expect(getDangerIds(entry(), "someone-else", players, values)).toEqual([]);
    expect(getDangerIds(entry({ tradedPicks: undefined }), "me", players, values)).toEqual([]);
  });
});

describe("getRosterCrunchCount in a league with a startup (startup draft plan S3)", () => {
  const active = squad("a", 20);
  const kickers = [player("k1", 0, 5, "K"), player("k2", 0, 5, "K")];
  const players = mapOf(active, kickers);
  const startup = [{ draft_id: "s", season: SEASON, status: "complete", settings: { rounds: 25, teams: 12 } }] as unknown as SleeperDraft[];
  const kicker = (n: number, round: number, holder: number, playerId: string) =>
    ({ n, round, inRound: n, slot: `${round}.0${n}`, playerId, name: playerId, startupPickNo: n, startupSlot: "", takenBy: holder, holder, held: "taken" as const });
  const live = {
    spent: [], kickerSeasons: [SEASON], wantsTrades: false,
    live: { season: SEASON, draftId: "s", teams: 12, rounds: 4, picks: [kicker(1, 1, 1, "k1"), kicker(2, 1, 1, "k2"), kicker(3, 2, 1, "gone"), kicker(4, 1, 2, "x")] },
  };

  it("counts the kicker picks a roster holds, and a kicker that stands for a pick once, as the pick", () => {
    const roster = rosterOf([...active, ...kickers], [], []);
    const c = getRosterCrunchCount(leagueWith(22, { taxi_slots: 0 }), roster, ROSTERS, [], startup, players, SEASON, live);
    expect(c.draftSeason).toBe(SEASON);
    expect(c.picksByRound).toEqual([2, 1, 0, 0]);
    expect(c.picks).toBe(3);
    // 20 players + 3 picks against 22 spots: 1 to cut. Counting the two kickers as players too would say 3.
    expect(c.mustCut).toBe(1);
  });

  it("a startup that took the rookies: the next draft is next season's", () => {
    const roster = rosterOf(active, [], []);
    const spent = { spent: [SEASON], kickerSeasons: [], live: null, wantsTrades: false };
    const drafting = [{ ...startup[0], status: "drafting" }] as unknown as SleeperDraft[];
    expect(getRosterCrunchCount(leagueWith(22), roster, ROSTERS, [], drafting, players, SEASON, spent).draftSeason).toBe(NEXT_SEASON);
    expect(getRosterCrunchCount(leagueWith(22), roster, ROSTERS, [], drafting, players, SEASON).draftSeason).toBe(SEASON);
  });
});
