import { describe, it, expect } from "vitest";
import {
  trimSleeperProjectionWeek, scoreWeeklyProjections, remainingRegularSeasonWeeks, playoffRoundWeeks, simProjectionWeeks, simMatchupWeeks,
} from "@/lib/helpers/weeklyProjections";

describe("trimSleeperProjectionWeek", () => {
  it("keeps only skill players Sleeper projects to score, with only scoring stats", () => {
    const week = trimSleeperProjectionWeek([
      { player_id: 1, player: { position: "WR" }, stats: { rec: 5.123, rec_yd: 60, pts_ppr: 11, pts_std: 6, adp_dd_ppr: 40, pos_adp_dd_ppr: 12, gp: 1, rush_yd: 0 } },
      { player_id: "2", player: { position: "QB" }, stats: { pass_att: 0, pts_ppr: 0, pts_std: 0 } }, // bye / out
      { player_id: "3", player: { position: "K" }, stats: { fgm: 2, pts_ppr: 8 } },
      { player_id: "4", player: { position: "RB" } }, // no stats at all
    ]);
    expect(week).toEqual({ "1": { position: "WR", stats: { rec: 5.12, rec_yd: 60 } } });
  });

  it("reads a two-way player at his fantasy position (Travis Hunter: DB listed, WR eligible)", () => {
    const week = trimSleeperProjectionWeek([
      { player_id: "12", player: { position: "DB", fantasy_positions: ["DB", "WR"] }, stats: { rec: 3, pts_half_ppr: 5 } },
    ]);
    expect(week["12"]?.position).toBe("WR");
  });
});

describe("scoreWeeklyProjections", () => {
  it("scores every week under the league's rules, TE premium included", () => {
    const scored = scoreWeeklyProjections(
      {
        9: { a: { position: "TE", stats: { rec: 4, rec_yd: 50 } }, b: { position: "WR", stats: { rec: 4, rec_yd: 50 } } },
        10: { a: { position: "TE", stats: { rec: 2, rec_yd: 20 } } },
      },
      { rec: 1, rec_yd: 0.1, bonus_rec_te: 0.5 },
    );
    expect(scored).toEqual({ 9: { a: 11, b: 9 }, 10: { a: 5 } });
  });

  it("leaves out a player whose projection comes to 0 or less in this league", () => {
    const scored = scoreWeeklyProjections({ 9: { q: { position: "QB", stats: { pass_int: 1 } } } }, { pass_int: -2 });
    expect(scored).toEqual({ 9: {} });
  });
});

describe("remainingRegularSeasonWeeks", () => {
  it("runs from this week through the last week before the playoffs", () => {
    expect(remainingRegularSeasonWeeks(8, 14)).toEqual([8, 9, 10, 11, 12, 13, 14]);
    expect(remainingRegularSeasonWeeks(14, 14)).toEqual([14]);
  });

  it("is empty in the offseason and once the regular season is over", () => {
    expect(remainingRegularSeasonWeeks(0, 14)).toEqual([]);
    expect(remainingRegularSeasonWeeks(15, 14)).toEqual([]);
  });
});

const lg = (playoff_week_start: number | null, playoff_teams: number | null) => ({ settings: { playoff_week_start, playoff_teams } });

describe("playoffRoundWeeks", () => {
  it("one week a round from the first playoff week, as many rounds as the playoff teams need", () => {
    expect(playoffRoundWeeks(lg(15, 6))).toEqual([15, 16, 17]);
    expect(playoffRoundWeeks(lg(15, 8))).toEqual([15, 16, 17]);
    expect(playoffRoundWeeks(lg(15, 7))).toEqual([15, 16, 17]);
    expect(playoffRoundWeeks(lg(16, 4))).toEqual([16, 17]);
    expect(playoffRoundWeeks(lg(14, 2))).toEqual([14]);
  });

  it("reads three rounds from week 15 when the league doesn't say", () => {
    expect(playoffRoundWeeks(null)).toEqual([15, 16, 17]);
    expect(playoffRoundWeeks(lg(null, null))).toEqual([15, 16, 17]);
  });

  it("takes the caller's count of playoff teams over the league's", () => {
    expect(playoffRoundWeeks(lg(15, null), 4)).toEqual([15, 16]);
  });

  it("leaves off a round past the NFL's last week", () => {
    expect(playoffRoundWeeks(lg(17, 8))).toEqual([17, 18]);
  });
});

describe("simProjectionWeeks", () => {
  it("the regular-season weeks left, then every league's playoff rounds", () => {
    expect(simProjectionWeeks(14, [lg(15, 6)])).toEqual([14, 15, 16, 17]);
    expect(simProjectionWeeks(12, [lg(15, 4)])).toEqual([12, 13, 14, 15, 16]);
  });

  it("covers leagues on different calendars, each week once", () => {
    expect(simProjectionWeeks(13, [lg(14, 4), lg(15, 6), lg(16, 4)])).toEqual([13, 14, 15, 16, 17]);
  });

  it("in the playoffs: the rounds' weeks still to play", () => {
    expect(simProjectionWeeks(15, [lg(15, 6)])).toEqual([15, 16, 17]);
    expect(simProjectionWeeks(16, [lg(15, 6)])).toEqual([16, 17]);
    expect(simProjectionWeeks(17, [lg(15, 6), lg(15, 4)])).toEqual([17]);
  });

  it("is empty in the offseason, with no leagues, and once every league's last round is over", () => {
    expect(simProjectionWeeks(0, [lg(15, 6)])).toEqual([]);
    expect(simProjectionWeeks(18, [lg(15, 6)])).toEqual([]);
    expect(simProjectionWeeks(14, [])).toEqual([]);
  });

  it("never asks for a playoff week already played", () => {
    // One league still in its regular season (through week 15), another whose playoffs began in week 14.
    expect(simProjectionWeeks(15, [lg(16, 4), lg(14, 6)])).toEqual([15, 16, 17]);
  });
});

describe("simMatchupWeeks", () => {
  it("the regular season's weeks until the playoffs start", () => {
    expect(simMatchupWeeks(lg(15, 6), 0)).toHaveLength(14);
    expect(simMatchupWeeks(lg(15, 6), 9)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    expect(simMatchupWeeks(lg(15, 6), 14)).toHaveLength(14);
  });

  it("in the playoffs: the playoff weeks so far too, the last round's at most", () => {
    expect(simMatchupWeeks(lg(15, 6), 15)).toHaveLength(15);
    expect(simMatchupWeeks(lg(15, 6), 17).slice(-3)).toEqual([15, 16, 17]);
    expect(simMatchupWeeks(lg(15, 6), 18)).toHaveLength(17);
    expect(simMatchupWeeks(lg(15, 4), 18)).toHaveLength(16);
  });
});
