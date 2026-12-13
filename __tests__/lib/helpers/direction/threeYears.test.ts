// Tests for the three-season table (competitor sweep W6): every number is Direction's own when no offer is laid over
// it, a season's stand, the margin to the title bar, the window in one line, and an offer's shift.

import { describe, it, expect } from "vitest";
import { DIRECTION_MODEL, directionBetas, type LeagueDirections } from "@/lib/helpers/direction/leagueDirection";
import { applyLeaving, classifyLeague, projectedTitleShares, titleBar, type DirectionTeamInput } from "@/lib/helpers/direction/teamDirection";
import { accountWindows, leagueThreeYears, marginText, marginToBar, windowOf, windowShort, windowSortKey, type YearStand } from "@/lib/helpers/direction/threeYears";

const BETAS = directionBetas(DIRECTION_MODEL, "ros");

/** The 12-team league of teamDirection.test.ts: next season teams 1, 2, 4, 5 are far ahead, 3 and 8 fill out the top
 *  half, the rest trail; the season after only 1 and 4 are ahead. */
const NEXT: Record<number, number> = { 1: 130, 2: 130, 4: 130, 5: 130, 3: 100, 8: 97 };
const TITLE = [30, 20, 16, 11, 4, 5, 3, 3, 3, 2, 2, 1];
const PLAYOFF = [99, 97, 95, 90, 80, 70, 10, 30, 20, 8, 4, 2];
const teamsOf = (withOdds = true): DirectionTeamInput[] => TITLE.map((title, i) => {
  const id = i + 1;
  return {
    rosterId: id, players: [100 - i, NEXT[id] ?? 90, [1, 4].includes(id) ? 130 : 95], picks: [0, id === 12 ? 2 : 0, 0],
    odds: withOdds ? { playoff: PLAYOFF[i], title } : null, oldShare: 0.2, fading: [], marketValue: 60_000 - id * 1000,
  };
});
const directionsOf = (teams: DirectionTeamInput[], week = 10): LeagueDirections => ({
  teams: classifyLeague({ season: 2026, week, teams, betas: BETAS }), pickSlots: new Map(), season: 2026, mode: "ros", source: "model",
});

const years = (stands: YearStand[]) => stands.map((stand, k) => ({ season: 2026 + k, stand }));

describe("windowOf", () => {
  it("says each of the eight shapes three seasons can take", () => {
    const text = (s: YearStand[]) => windowOf(years(s)).text;
    expect(text(["shot", "shot", "shot"])).toBe("In title contention 2026 through 2028");
    expect(text(["shot", "shot", "out"])).toBe("In title contention in 2026 and 2027, not in 2028");
    expect(text(["shot", "mix", "out"])).toBe("In title contention in 2026 only");
    expect(text(["shot", "out", "shot"])).toBe("In title contention in 2026, not in 2027, again in 2028");
    expect(text(["out", "shot", "shot"])).toBe("Out of title contention in 2026; in it from 2027");
    expect(text(["mix", "shot", "out"])).toBe("Out of title contention in 2026; in it in 2027, not in 2028");
    expect(text(["out", "out", "shot"])).toBe("Out of title contention until 2028");
    expect(text(["out", "mix", "mix"])).toBe("Out of title contention through 2028; in the mix in 2027 and 2028");
    expect(text(["out", "out", "out"])).toBe("Out of title contention through 2028");
  });
  it("names the seasons spent chasing the favorite", () => {
    const w = windowOf(years(["chasing", "chasing", "shot"]));
    expect(w.text).toBe("In title contention 2026 through 2028 (chasing the favorite in 2026 and 2027)");
    expect(w.chasing).toEqual([2026, 2027]);
    expect(windowOf(years(["out", "out", "chasing"])).text).toBe("Out of title contention until 2028 (chasing the favorite in 2028)");
    expect(windowOf(years(["shot", "shot", "shot"])).chasing).toEqual([]);
  });
  it("gives the run's first and last season, and whether it reaches the last season read", () => {
    expect(windowOf(years(["shot", "shot", "shot"]))).toMatchObject({ kind: "open", from: 2026, through: 2028, openEnded: true, seasons: [2026, 2027, 2028] });
    expect(windowOf(years(["shot", "out", "shot"]))).toMatchObject({ kind: "open", from: 2026, through: 2026, openEnded: false, seasons: [2026, 2028] });
    expect(windowOf(years(["out", "shot", "shot"]))).toMatchObject({ kind: "opens", from: 2027, through: 2028, openEnded: true });
    expect(windowOf(years(["mix", "out", "out"]))).toMatchObject({ kind: "closed", from: null, through: null, seasons: [] });
  });
  it("a league the user is leaving has only the season in play", () => {
    expect(windowOf(years(["shot", "shot", "shot"]), true)).toMatchObject({ kind: "leaving", seasons: [2026], through: 2026, openEnded: false });
    expect(windowOf(years(["out", "shot", "shot"]), true).text).toBe("Leaving after 2026: out of title contention in this last season");
    expect(windowOf(years(["chasing", "shot", "shot"]), true).text).toBe("Leaving after 2026: in title contention in this last season (chasing the favorite)");
  });
});

describe("marginToBar", () => {
  const strengths = [130, 120, 110, 105, 100, 100, 95, 95, 90, 90, 85, 80];
  const beta = BETAS[1];
  it("is over 0 for a team over the bar and under 0 for one short of it, and that many points puts the team on the bar", () => {
    const shares = projectedTitleShares(strengths, beta);
    const bar = titleBar(12);
    strengths.forEach((own, i) => {
      const margin = marginToBar(strengths, i, beta)!;
      expect(margin > 0).toBe(shares[i] > bar);
      const moved = strengths.slice();
      moved[i] = own - margin;
      expect(projectedTitleShares(moved, beta)[i]).toBeCloseTo(bar, 4);
    });
  });
  it("a stronger team has the bigger margin", () => {
    const m = strengths.map((_, i) => marginToBar(strengths, i, beta)!);
    for (let i = 1; i < m.length; i++) expect(m[i]).toBeLessThanOrEqual(m[i - 1]);
  });
  it("reads nothing with no lineups, and a team with none is short by a real number", () => {
    expect(marginToBar([0, 0, 0, 0], 1, beta)).toBeNull();
    expect(marginToBar([100, 100, 100, 0], 3, beta)!).toBeLessThan(-50);
  });
});

describe("leagueThreeYears with no offer laid over it", () => {
  const directions = directionsOf(teamsOf());
  const table = leagueThreeYears(directions);

  it("is Direction's own read of every team in every season", () => {
    expect(table.seasons).toEqual([2026, 2027, 2028]);
    expect(table.teams.size).toBe(12);
    for (const [id, d] of directions.teams) {
      const t = table.teams.get(id)!;
      expect(t.label).toBe(d.label);
      d.years.forEach((y, k) => {
        expect(t.years[k].strength).toBe(y.strength);
        expect(t.years[k].fromPicks).toBe(y.fromPicks);
        expect(t.years[k].rank).toBe(y.rank);
        expect(t.years[k].title).toBe(y.title);
        expect(t.years[k].titleSource).toBe(y.titleSource);
        expect(t.years[k].favoriteTitle).toBe(y.favoriteTitle);
        // A slim season is no shot whatever the title number says; every other one is Direction's status.
        expect(t.years[k].status).toBe(k === 0 && d.slim ? "none" : y.status);
      });
    }
  });
  it("reads the same on projected shares (a league never simulated)", () => {
    const bare = directionsOf(teamsOf(false));
    const t = leagueThreeYears(bare);
    for (const [id, d] of bare.teams) {
      d.years.forEach((y, k) => {
        expect(t.teams.get(id)!.years[k].title).toBe(y.title);
        expect(t.teams.get(id)!.years[k].rank).toBe(y.rank);
        expect(t.teams.get(id)!.years[k].status).toBe(y.status);
      });
      expect(t.teams.get(id)!.years[0].margin).not.toBeNull();
    }
  });
  it("stands: a shot, chasing, in the mix by playoff odds this season and by the top half later, out", () => {
    const stand = (id: number) => table.teams.get(id)!.years.map((y) => y.stand);
    // The favorite, with a shot in all three seasons.
    expect(stand(1)).toEqual(["shot", "shot", "shot"]);
    // 11% behind a 30% favorite: over the bar, under half the favorite.
    expect(stand(4)[0]).toBe("chasing");
    // 5% title odds at 70% playoff odds: in the mix now; 90 next season is the bottom half.
    expect(stand(6)).toEqual(["mix", "out", "mix"]);
    // Team 3: no shot next season, but its 100 is the top half.
    expect(stand(3)[1]).toBe("mix");
    // Team 12: 2% playoff odds in week 10.
    expect(stand(12)[0]).toBe("out");
  });
  it("gives a margin for the seasons on projected shares and none for the Simulator's", () => {
    const t = table.teams.get(1)!;
    expect(t.years[0].margin).toBeNull();
    expect(t.years[1].margin!).toBeGreaterThan(0);
    expect(table.teams.get(9)!.years[1].margin!).toBeLessThan(0);
  });
  it("a slim season is no shot and out, whatever a stale title number says", () => {
    const teams = teamsOf();
    teams[6] = { ...teams[6], odds: { playoff: 3, title: 14 } };
    const t = leagueThreeYears(directionsOf(teams)).teams.get(7)!;
    expect(t.years[0].title).toBe(14);
    expect(t.years[0].status).toBe("none");
    expect(t.years[0].stand).toBe("out");
  });
  it("the window follows the stands", () => {
    expect(table.teams.get(1)!.window).toMatchObject({ kind: "open", from: 2026, through: 2028, openEnded: true });
    expect(table.teams.get(2)!.window.text).toBe("In title contention in 2026 and 2027, not in 2028");
    expect(table.teams.get(5)!.window).toMatchObject({ kind: "opens", from: 2027, through: 2027 });
    expect(table.teams.get(9)!.window.kind).toBe("closed");
  });
  it("a league the user is leaving reads only the season in play", () => {
    const teams = new Map(directions.teams);
    teams.set(1, applyLeaving(teams.get(1)!));
    expect(leagueThreeYears({ ...directions, teams }).teams.get(1)!.window).toMatchObject({ kind: "leaving", seasons: [2026] });
  });
  it("an empty league reads empty", () => {
    expect(leagueThreeYears({ teams: new Map(), pickSlots: new Map(), season: 2026, mode: "next", source: "market" }).teams.size).toBe(0);
  });
});

describe("leagueThreeYears with an offer laid over it", () => {
  const directions = directionsOf(teamsOf());
  const before = leagueThreeYears(directions);
  // Team 8 (97 next season: the top half, no shot) gets 25 points a week next season from team 1 (130).
  const after = leagueThreeYears(directions, { shift: new Map([[8, { strength: [0, 25, 0] }], [1, { strength: [0, -25, 0], simTitle: 24 }]]) });

  it("moves the two teams' strength, rank and title share that season, and reads the bar again for everyone", () => {
    const b = before.teams.get(8)!.years[1], a = after.teams.get(8)!.years[1];
    expect(a.strength).toBe(b.strength + 25);
    expect(a.rank).toBeLessThan(b.rank);
    expect(a.title).toBeGreaterThan(b.title);
    expect(b.stand).toBe("mix");
    expect(a.stand).toBe("shot");
    expect(b.margin!).toBeLessThan(0);
    expect(a.margin!).toBeGreaterThan(0);
    expect(after.teams.get(1)!.years[1].title).toBeLessThan(before.teams.get(1)!.years[1].title);
    expect(after.teams.get(1)!.years[1].rank).toBeGreaterThan(before.teams.get(1)!.years[1].rank);
    // A team out of the trade: same strength, its share moved by the others'.
    expect(after.teams.get(2)!.years[1].strength).toBe(before.teams.get(2)!.years[1].strength);
    expect(after.teams.get(2)!.years[1].title).not.toBe(before.teams.get(2)!.years[1].title);
    const total = [...after.teams.values()].reduce((s, t) => s + t.years[1].title, 0);
    expect(total).toBeCloseTo(100, 6);
  });
  it("leaves the seasons the offer doesn't touch as they were", () => {
    expect(after.teams.get(8)!.years[2]).toEqual(before.teams.get(8)!.years[2]);
    expect(after.teams.get(2)!.years[2]).toEqual(before.teams.get(2)!.years[2]);
    const b = before.teams.get(8)!.years[0], a = after.teams.get(8)!.years[0];
    expect([a.strength, a.rank, a.title, a.stand]).toEqual([b.strength, b.rank, b.title, b.stand]);
  });
  it("takes the title odds after for a season on the Simulator's odds", () => {
    expect(after.teams.get(1)!.years[0].title).toBe(24);
    expect(after.teams.get(2)!.years[0].title).toBe(20);
    expect(after.teams.get(2)!.years[0].favoriteTitle).toBe(24);
  });
  it("opens the window a season sooner", () => {
    expect(before.teams.get(8)!.window.kind).toBe("closed");
    expect(after.teams.get(8)!.window).toMatchObject({ kind: "opens", from: 2027, through: 2027 });
  });
  it("never reads a strength under zero", () => {
    const gone = leagueThreeYears(directions, { shift: new Map([[9, { strength: [0, -500, 0] }]]) });
    expect(gone.teams.get(9)!.years[1].strength).toBe(0);
    expect(gone.teams.get(9)!.years[1].rank).toBe(12);
  });
});

describe("for the screens (W7)", () => {
  const w = (stands: YearStand[], leaving = false) => windowOf(years(stands), leaving);
  it("writes a window in a few characters", () => {
    expect(windowShort(w(["shot", "shot", "shot"]))).toBe("2026–28");
    expect(windowShort(w(["out", "chasing", "shot"]))).toBe("2027–28");
    expect(windowShort(w(["shot", "out", "shot"]))).toBe("2026, 2028");
    expect(windowShort(w(["out", "out", "shot"]))).toBe("2028");
    expect(windowShort(w(["mix", "out", "out"]))).toBe("None");
    expect(windowShort(w(["shot", "shot", "shot"], true))).toBe("Leaving · 2026");
    expect(windowShort(w(["out", "shot", "shot"], true))).toBe("Leaving");
  });
  it("sorts the earliest window first, the longer of two from the same season, none and leaving last", () => {
    const keys = [w(["out", "out", "shot"]), w(["shot", "shot", "shot"]), w(["mix", "out", "out"]), w(["shot", "out", "out"]), w(["shot", "shot", "shot"], true), w(["out", "shot", "out"])]
      .map((x) => ({ text: windowShort(x), key: windowSortKey(x) }))
      .sort((a, b) => a.key - b.key).map((x) => x.text);
    expect(keys).toEqual(["2026–28", "2026", "2027", "2028", "None", "Leaving · 2026"]);
  });
  it("writes the margin to the bar with its sign", () => {
    expect(marginText(6.14)).toBe("+6.1");
    expect(marginText(-3.36)).toBe("−3.4");
    expect(marginText(0.01)).toBe("0.0");
    expect(marginText(null)).toBeNull();
  });
  it("counts the leagues in contention each season, a league the user is leaving in its last season only", () => {
    const read = (stands: YearStand[], leaving = false, from = 2026) => {
      const ys = stands.map((stand, k) => ({ season: from + k, stand }));
      return { years: ys as never, window: windowOf(ys, leaving) };
    };
    const out = accountWindows([
      read(["shot", "chasing", "out"]),
      read(["out", "shot", "shot"]),
      read(["shot", "shot", "shot"], true),
      read(["mix", "chasing", "shot"], false, 2027),
    ]);
    expect(out).toEqual([
      { season: 2026, contending: 2, chasing: 0, leagues: 3 },
      { season: 2027, contending: 2, chasing: 1, leagues: 3 },
      { season: 2028, contending: 2, chasing: 1, leagues: 3 },
      { season: 2029, contending: 1, chasing: 0, leagues: 1 },
    ]);
  });
  it("reads every team of a league on the table: the user's window across leagues adds theirs up", () => {
    const table = leagueThreeYears(directionsOf(teamsOf()));
    const all = accountWindows([...table.teams.values()]);
    expect(all.map((a) => a.leagues)).toEqual([12, 12, 12]);
    for (const [k, a] of all.entries()) {
      expect(a.contending).toBe([...table.teams.values()].filter((t) => t.years[k].stand === "shot" || t.years[k].stand === "chasing").length);
    }
  });
});
