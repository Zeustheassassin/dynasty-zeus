// Prediction model stage 2 (2026-11-29): play-by-play → team-game and player-game sums.

import { describe, it, expect } from "vitest";
import { objectTable } from "@/lib/nflverse/table";
import { pbpGameAggregates } from "@/lib/nflverse/pbp";

const base = {
  game_id: "g1", season: 2026, week: 1, season_type: "REG", posteam: "LA", defteam: "SF", pass: 0, rush: 0, qb_dropback: 0,
  qb_scramble: 0, qb_kneel: 0, qb_spike: 0, two_point_attempt: 0, special_teams_play: 0, play_deleted: 0, wp: 0.5, down: 1,
  qtr: 1, half_seconds_remaining: 900, fixed_drive: 1, fixed_drive_result: "Touchdown", yardline_100: 75,
};
const play = (over: Record<string, unknown>) => ({ ...base, ...over });

describe("pbpGameAggregates", () => {
  const t = objectTable([
    play({ play_type: "kickoff", special_teams_play: 1, game_seconds_remaining: 3600 }),
    play({ play_type: "pass", pass: 1, qb_dropback: 1, xpass: 0.6, epa: 0.5, success: 1, game_seconds_remaining: 3595,
      receiver_player_id: "wr1", air_yards: 22 }),
    play({ play_type: "no_play", pass: 1, game_seconds_remaining: 3565 }),                        // a snap for pace, not a play
    play({ play_type: "run", rush: 1, xpass: 0.4, epa: -0.2, game_seconds_remaining: 3540, rusher_player_id: "rb1", yardline_100: 18, down: 2 }),
    play({ play_type: "run", pass: 1, qb_dropback: 1, qb_scramble: 1, game_seconds_remaining: 3510, rusher_player_id: "qb1", yardline_100: 9, down: 3 }),
    play({ play_type: "pass", pass: 1, qb_dropback: 1, game_seconds_remaining: 3400, receiver_player_id: "wr1", air_yards: 4, yardline_100: 4, wp: 0.9 }), // 110 s gap: not pace; not neutral
    play({ play_type: "run", rush: 1, qb_kneel: 1, game_seconds_remaining: 3360 }),
    play({ play_type: "pass", pass: 1, two_point_attempt: 1, game_seconds_remaining: 3360 }),
    play({ play_type: "run", rush: 1, fixed_drive: 2, fixed_drive_result: "Punt", game_seconds_remaining: 3000, rusher_player_id: "rb1" }),
  ]);
  const { teams, players } = pbpGameAggregates(t);

  it("counts plays, neutral plays, xpass and drives", () => {
    expect(teams).toHaveLength(1);
    const s = teams[0].stats;
    expect(teams[0]).toMatchObject({ team: "LAR", opponent: "SF", gameId: "g1" });
    expect(s).toMatchObject({
      plays: 5, dropbacks: 3, pass_plays: 3, designed_rushes: 2, scrambles: 1, neutral_plays: 4, neutral_pass: 2,
      xpass_n: 2, xpass_sum: 1, neutral_xpass_n: 2, neutral_xpass_pass: 1, early_neutral_plays: 3, early_neutral_pass: 1,
      rz_plays: 3, i10_plays: 2, i5_plays: 1, drives: 2, td_drives: 1, rz_drives: 1, epa_pass: 0.5, epa_rush: -0.2, success_pass: 1,
    });
  });

  it("pace: snap-to-snap gaps within a drive (no_play snaps count), long gaps and new drives left out", () => {
    const s = teams[0].stats;
    // 3595→3565 (30), 3565→3540 (25), 3540→3510 (30); 3510→3400 is 110 s; the kneel 3400→3360 (40) counts as a snap gap
    expect(s.pace_gaps).toBe(4);
    expect(s.pace_gap_s).toBe(125);
    // neutral is the later snap's situation: the 110 s gap ends on the wp 0.9 play, the kneel (wp 0.5, 1st down) is neutral
    expect(s.neutral_gaps).toBe(4);
    expect(s.neutral_gap_s).toBe(125);
  });

  it("players: targets by zone and depth, designed runs vs scrambles", () => {
    const by = Object.fromEntries(players.map((p) => [p.gsisId, p.stats]));
    expect(by.wr1).toEqual({ tgt_deep: 1, tgt_rz: 1, tgt_i10: 1, tgt_ez: 1 });
    expect(by.rb1).toEqual({ rush_designed: 2, car_rz: 1 });
    expect(by.qb1).toEqual({ rush_scramble: 1 });
  });
});
