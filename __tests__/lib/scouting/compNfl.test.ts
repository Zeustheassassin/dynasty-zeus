// Tests for the NFL results behind a comp (player comps C5): who has reached the NFL, the seasons to read, the one
// mark on him, and its words. The numbers are the NFL report card's own (reportCard.ts pickOutcome).

import { describe, it, expect } from "vitest";
import type { Prospect } from "@/lib/types";
import {
  NEAR_PICK_POINTS, compNfl, compNflSeasons, nflLineText, nflMarkText, nflPickText, nflSummary, reachedNfl, type CompNfl,
} from "@/lib/scouting/compNfl";
import { cardPlayers, pickOutcome, seasonPool, type SeasonPool, type SeasonTotalsRow } from "@/lib/scouting/reportCard";
import type { RookieModel } from "@/lib/projections/rookieModel";
import rookiesJson from "@/lib/projections/models/rookies.json";

const MODEL = rookiesJson as unknown as RookieModel;

/** Default scoring: a catch and its 10 yards are 2 points. */
const row = (id: string, games: number, points: number, lastWeek = 18, position = "WR"): SeasonTotalsRow =>
  ({ sleeper_id: id, position, games, last_week: lastWeek, stats: { rec: points / 2, rec_yd: (points / 2) * 10 } });

/** Thirty receivers who outscore anyone else here, so nobody else is a top-24 finish by accident. */
const field = (lastWeek = 18): SeasonTotalsRow[] => Array.from({ length: 30 }, (_, i) => row(`f${i}`, 17, 400 - i, lastWeek));

let n = 0;
function prospect(over: Partial<Prospect>): Prospect {
  n++;
  return {
    id: `p${n}`, user_id: "u", name: `Player ${n}`, position: "WR", draft_class_year: 2026, birthday: null,
    draft_round: 1, draft_pick: 10, draft_team: "DET", overall_rank: n, pre_draft_grade: 80, sleeper_id: `s${n}`, ...over,
  } as unknown as Prospect;
}

const pools = (...list: SeasonPool[]) => new Map(list.map((p) => [p.season, p]));
const read = (p: Prospect, ps: ReadonlyMap<number, SeasonPool>): CompNfl => {
  const nfl = compNfl(p, ps, MODEL);
  if (!nfl) throw new Error("no NFL reading");
  return nfl;
};

describe("who has reached the NFL", () => {
  it("is anyone with a draft result saved, drafted or not", () => {
    expect(reachedNfl(prospect({}))).toBe(true);
    expect(reachedNfl(prospect({ draft_round: 4, draft_pick: null }))).toBe(true);
    expect(reachedNfl(prospect({ draft_round: 8, draft_pick: null }))).toBe(true); // marked undrafted
    expect(reachedNfl(prospect({ draft_class_year: 2027, draft_round: null, draft_pick: null }))).toBe(false);
    expect(reachedNfl(prospect({ position: "K" }))).toBe(false);
    expect(compNfl(prospect({ draft_class_year: 2027, draft_round: null, draft_pick: null }), new Map(), MODEL)).toBeNull();
  });

  it("reads each one's first three seasons, up to the one under way", () => {
    const some = [prospect({}), prospect({ draft_class_year: 2027, draft_round: null, draft_pick: null })];
    expect(compNflSeasons(some, 2026)).toEqual([2026]);
    expect(compNflSeasons(some, 2027)).toEqual([2026, 2027]);
    expect(compNflSeasons(some, 2031)).toEqual([2026, 2027, 2028]);
    expect(compNflSeasons([...some, prospect({ draft_class_year: 2024 })], 2026)).toEqual([2024, 2025, 2026]);
    expect(compNflSeasons([prospect({ draft_class_year: 2027, draft_round: null, draft_pick: null })], 2027)).toEqual([]);
  });
});

describe("a comp's NFL reading", () => {
  it("is the report card's own row for him", () => {
    const p = prospect({ draft_pick: 40, draft_round: 2 });
    const ps = pools(seasonPool(2026, [...field(13), row(p.sleeper_id!, 11, 90, 13)]));
    const card = cardPlayers([p], 2026, ps, MODEL)[0];
    const nfl = read(p, ps);
    expect(nfl.outcome).toEqual(pickOutcome(p, ps, MODEL));
    for (const k of ["pick", "points", "games", "expected", "overPick", "hit", "hitCut", "bestFinish"] as const) expect(nfl.outcome[k]).toEqual(card[k]);
    expect(nfl).toMatchObject({ pos: "WR", classYear: 2026, final: false });
    expect(nfl.lines).toHaveLength(1);
    expect(nfl.lines[0]).toMatchObject({ season: 2026, partial: true, minGames: 6 });
    expect(nfl.lines[0].row).toMatchObject({ games: 11, points: 90, finish: 31 });
  });

  it("marks a top finish, and says so far while the season is under way", () => {
    const p = prospect({});
    const during = read(p, pools(seasonPool(2026, [row(p.sleeper_id!, 10, 150, 13)])));
    expect(during.mark).toBe("top_so_far");
    expect(nflMarkText(during)).toBe("Top-24 WR so far");
    const after = read(p, pools(seasonPool(2026, [row(p.sleeper_id!, 16, 250)])));
    expect(after.mark).toBe("top");
    expect(nflMarkText(after)).toBe("Top-24 WR");
    // A top finish in a finished season outranks whatever the one under way says.
    const both = read(p, pools(seasonPool(2026, [row(p.sleeper_id!, 16, 250)]), seasonPool(2027, [...field(9), row(p.sleeper_id!, 8, 20, 9)])));
    expect(both.mark).toBe("top");
    expect(both.lines.map((l) => l.season)).toEqual([2026, 2027]);
  });

  it("sets him against his pick's line once he has played: about it, over it or under it", () => {
    const late = prospect({ draft_round: 6, draft_pick: 200 });
    const early = prospect({ draft_round: 1, draft_pick: 5 });
    const ps = (rows: SeasonTotalsRow[]) => pools(seasonPool(2026, [...field(), ...rows]));
    const expected = read(late, ps([])).outcome.expected;
    expect(expected).toBeGreaterThan(0);
    expect(read(late, ps([row(late.sleeper_id!, 14, expected + 60)])).mark).toBe("over");
    expect(read(late, ps([row(late.sleeper_id!, 14, expected + NEAR_PICK_POINTS - 1)])).mark).toBe("near");
    expect(read(late, ps([row(late.sleeper_id!, 14, Math.max(0, expected - NEAR_PICK_POINTS + 1))])).mark).toBe("near");
    const under = read(early, ps([row(early.sleeper_id!, 14, 40)]));
    expect(under.mark).toBe("under");
    expect(under.outcome.overPick).toBeLessThan(-NEAR_PICK_POINTS);
    expect(nflMarkText(under)).toBe("Under his pick so far");
    expect(nflMarkText({ ...under, final: true })).toBe("Under his pick");
  });

  it("says when he hasn't played, has no Sleeper link, or his first season hasn't started", () => {
    const p = prospect({ draft_round: 8, draft_pick: null });
    const season = pools(seasonPool(2026, field(13)));
    const idle = read(p, season);
    expect(idle.mark).toBe("not_played");
    expect(nflLineText("WR", idle.lines[0])).toBe("2026: hasn't played yet");
    expect(nflPickText(idle)).toMatch(/^Against the usual undrafted player: −\d+ pts \(he usually has \d+ by now\)$/);
    const unlinked = read(prospect({ sleeper_id: null }), season);
    expect(unlinked.mark).toBe("no_link");
    expect(nflPickText(unlinked)).toBe("No Sleeper link, so his NFL seasons can't be read (Scouting → Sleeper Links).");
    const early = read(prospect({ draft_class_year: 2027 }), new Map([[2027, seasonPool(2027, [])]]));
    expect(early).toMatchObject({ mark: "not_started", lines: [], final: false });
    expect(nflPickText(early)).toBe("His first NFL season hasn't started.");
    expect(nflMarkText(early)).toBe("Season not started");
  });

  it("is final once his third season is over", () => {
    const p = prospect({});
    const three = pools(seasonPool(2026, field()), seasonPool(2027, field()), seasonPool(2028, [...field(), row(p.sleeper_id!, 12, 60)]));
    const nfl = read(p, three);
    expect(nfl.final).toBe(true);
    expect(nfl.lines.map((l) => l.partial)).toEqual([false, false, false]);
    expect(nflLineText("WR", nfl.lines[0])).toBe("2026: didn't play");
    expect(nflPickText(nfl)).toMatch(/^Against his pick: −\d+ pts \(pick 10 usually has \d+ over these seasons\)$/);
    expect(read(p, pools(seasonPool(2026, field()), seasonPool(2027, field()), seasonPool(2028, field(10)))).final).toBe(false);
  });
});

describe("in words", () => {
  const p = prospect({ draft_pick: 24 });

  it("reads a season: games, points a game, and his finish or why he has none", () => {
    const full = read(p, pools(seasonPool(2026, [...field(13), row(p.sleeper_id!, 10, 148, 13)])));
    expect(nflLineText("WR", full.lines[0])).toBe("2026: 10 games · 14.8 pts a game · WR31 so far");
    const few = read(p, pools(seasonPool(2026, [...field(13), row(p.sleeper_id!, 1, 8, 13)])));
    expect(nflLineText("WR", few.lines[0])).toBe("2026: 1 game · 8.0 pts a game · no finish under 6 games");
    const done = read(p, pools(seasonPool(2026, [row(p.sleeper_id!, 17, 170)])));
    expect(nflLineText("WR", done.lines[0])).toBe("2026: 17 games · 10.0 pts a game · WR1");
  });

  it("reads his points against his pick, signed, and never as minus zero", () => {
    const ps = (points: number) => pools(seasonPool(2026, [...field(13), row(p.sleeper_id!, 10, points, 13)]));
    const expected = read(p, ps(1)).outcome.expected;
    expect(nflPickText(read(p, ps(expected + 42)))).toBe(`Against his pick: +42 pts (pick 24 usually has ${expected.toFixed(0)} by now)`);
    expect(nflPickText(read(p, ps(expected - 0.2)))).toBe(`Against his pick: 0 pts (pick 24 usually has ${expected.toFixed(0)} by now)`);
    const round = prospect({ draft_round: 3, draft_pick: null });
    expect(nflPickText(read(round, pools(seasonPool(2026, [...field(13), row(round.sleeper_id!, 10, 30, 13)]))))).toMatch(/\(pick ~80 usually has \d+ by now\)$/);
  });

  it("sums a list up, each comp once under his mark, and says how far along the classes are", () => {
    const top = prospect({ name: "Able Top", draft_pick: 4 });
    const over = prospect({ name: "Baker Over", draft_round: 6, draft_pick: 190 });
    const over2 = prospect({ name: "Cole Over", draft_round: 8, draft_pick: null });
    const under = prospect({ name: "Dane Under", draft_pick: 8 });
    const idle = prospect({ name: "Evan Idle", draft_round: 3, draft_pick: 83 });
    const ps = pools(seasonPool(2026, [
      row(top.sleeper_id!, 10, 300, 13), ...field(13).slice(0, 28),
      row(over.sleeper_id!, 12, 120, 13), row(over2.sleeper_id!, 5, 40, 13), row(under.sleeper_id!, 5, 40, 13),
    ]));
    const list = [top, over, over2, under, idle].map((x) => ({ name: x.name, nfl: read(x, ps) }));
    expect(list.map((x) => x.nfl.mark)).toEqual(["top_so_far", "over", "over", "under", "not_played"]);
    expect(nflSummary("WR", list, ps)).toBe(
      "Of these 5: 1 a top-24 WR so far (Able Top), 2 over their picks (Baker Over and Cole Over), 1 under his pick (Dane Under), 1 yet to play (Evan Idle). "
      + "Provisional until a class's third season is over: the 2026 class is in year 1 of 3 (through week 13).",
    );
    expect(nflSummary("WR", list.slice(3, 4), ps)).toBe(
      "The only one: Dane Under (Under his pick so far). Provisional until a class's third season is over: the 2026 class is in year 1 of 3 (through week 13).",
    );
    expect(nflSummary("WR", [], ps)).toBe("");
    // Two classes, one of them done.
    const old = prospect({ name: "Finn Old", draft_class_year: 2024, draft_pick: 12 });
    const years = pools(seasonPool(2024, field()), seasonPool(2025, field()), seasonPool(2026, [...field(), row(old.sleeper_id!, 15, 200)]), seasonPool(2027, field(4)));
    const young = prospect({ name: "Gus Young", draft_class_year: 2027, draft_pick: 12 });
    expect(nflSummary("WR", [{ name: old.name, nfl: read(old, years) }, { name: young.name, nfl: read(young, years) }], years))
      .toMatch(/Provisional until a class's third season is over: the 2024 class is final and the 2027 class is in year 1 of 3 \(through week 4\)\.$/);
    expect(nflSummary("WR", [{ name: old.name, nfl: read(old, years) }], years)).toMatch(/ Final: the 2024 class is final\.$/);
  });
});
