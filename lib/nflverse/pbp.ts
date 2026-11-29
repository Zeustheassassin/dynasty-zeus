// ============================================================
// nflverse play-by-play → team-game and player-game sums (stage 2)
// ============================================================
// The team layer (stage 4: pace, pass rate over expected, script) and the
// player layer (stage 5: red-zone shares, QB designed runs vs scrambles)
// need play-level facts the weekly files don't keep. This reduces a season's
// play-by-play (~30k plays, read from parquet with only PBP_COLUMNS) to sums
// per team-game and per player-game. Sums, not rates, so any span of games
// adds up (rate = sum ÷ count later).
//
// Definitions:
//   play      a scrimmage pass or run (play_type pass / run), not a kneel,
//             spike or two-point try; penalties that wipe the play ("no_play")
//             don't count
//   neutral   win probability 20–80%, downs 1–3, not the last two minutes of
//             a half
//   pace      seconds from one snap to the next within a drive (no_play
//             snaps count as snaps), gaps over 60 s (timeouts, injuries,
//             reviews) left out
//   xpass     nflverse's expected pass probability; PROE = (pass − xpass) / n
// Pure.
// ============================================================

import { normalizeTeam } from "../helpers/teamCode";
import { cellInt, cellNum, cellStr, columnOrNull, type NflverseTable } from "./table";

export const PBP_COLUMNS = [
  "game_id", "season", "week", "season_type", "posteam", "defteam", "play_type", "pass", "rush", "qb_dropback", "qb_scramble",
  "qb_kneel", "qb_spike", "two_point_attempt", "special_teams_play", "play_deleted", "xpass", "wp", "yardline_100",
  "half_seconds_remaining", "game_seconds_remaining", "qtr", "down", "no_huddle", "shotgun", "fixed_drive", "fixed_drive_result",
  "epa", "success", "receiver_player_id", "rusher_player_id", "air_yards", "goal_to_go",
] as const;

/** Longest snap-to-snap gap counted as pace. */
export const PACE_MAX_GAP_S = 60;

export interface TeamGamePbp {
  gameId: string;
  season: number;
  week: number;
  seasonType: string | null;
  team: string;
  opponent: string | null;
  /** Sums: plays, dropbacks, pass_plays, designed_rushes, scrambles, neutral_*, xpass_*, pace_*, rz_*, drives… */
  stats: Record<string, number>;
}

export interface PlayerGamePbp {
  gameId: string;
  season: number;
  week: number;
  gsisId: string;
  team: string | null;
  /** tgt_rz / tgt_i10 / tgt_ez / tgt_deep, car_rz / car_i10 / car_i5, rush_designed / rush_scramble. */
  stats: Record<string, number>;
}

const add = (o: Record<string, number>, k: string, v = 1) => { o[k] = (o[k] ?? 0) + v; };
const round = (o: Record<string, number>) => {
  for (const k of Object.keys(o)) o[k] = Math.round(o[k] * 1000) / 1000;
  return o;
};

export function pbpGameAggregates(t: NflverseTable): { teams: TeamGamePbp[]; players: PlayerGamePbp[] } {
  const c = Object.fromEntries(PBP_COLUMNS.map((n) => [n, columnOrNull(t, n)])) as Record<(typeof PBP_COLUMNS)[number], (i: number) => unknown>;
  const teams = new Map<string, TeamGamePbp>();
  const players = new Map<string, PlayerGamePbp>();
  const drives = new Map<string, { td: boolean; fg: boolean; rz: boolean }>();
  const lastSnap = new Map<string, { drive: number | null; half: number; gsr: number }>();

  const teamRow = (gameId: string, season: number, week: number, type: string | null, team: string, opp: string | null) => {
    const k = `${gameId}|${team}`;
    let r = teams.get(k);
    if (!r) teams.set(k, (r = { gameId, season, week, seasonType: type, team, opponent: opp, stats: {} }));
    return r;
  };
  const playerRow = (gameId: string, season: number, week: number, gsisId: string, team: string | null) => {
    const k = `${gameId}|${gsisId}`;
    let r = players.get(k);
    if (!r) players.set(k, (r = { gameId, season, week, gsisId, team, stats: {} }));
    return r;
  };

  for (let i = 0; i < t.numRows; i++) {
    const gameId = cellStr(c.game_id(i)), team = normalizeTeam(cellStr(c.posteam(i)));
    const season = cellInt(c.season(i)), week = cellInt(c.week(i));
    if (!gameId || !team || season == null || week == null) continue;
    if (cellNum(c.play_deleted(i)) === 1 || cellNum(c.special_teams_play(i)) === 1) continue;
    const playType = cellStr(c.play_type(i));
    if (playType !== "pass" && playType !== "run" && playType !== "no_play") continue;
    if (cellNum(c.two_point_attempt(i)) === 1) continue;

    const qtr = cellInt(c.qtr(i)) ?? 1, half = qtr <= 2 ? 1 : qtr <= 4 ? 2 : 3;
    const wp = cellNum(c.wp(i)), down = cellInt(c.down(i)), halfLeft = cellNum(c.half_seconds_remaining(i));
    const neutral = wp != null && wp >= 0.2 && wp <= 0.8 && down != null && down >= 1 && down <= 3 && (halfLeft == null || halfLeft > 120);
    const row = teamRow(gameId, season, week, cellStr(c.season_type(i)), team, normalizeTeam(cellStr(c.defteam(i))));
    const s = row.stats;

    // Pace: every snap (no_play too) against the previous one in the same drive.
    const drive = cellNum(c.fixed_drive(i)), gsr = cellNum(c.game_seconds_remaining(i));
    const snapKey = `${gameId}|${team}`;
    const prev = lastSnap.get(snapKey);
    if (gsr != null) {
      if (prev && prev.drive === drive && prev.half === half) {
        const gap = prev.gsr - gsr;
        if (gap > 0 && gap <= PACE_MAX_GAP_S) {
          add(s, "pace_gap_s", gap); add(s, "pace_gaps");
          if (neutral) { add(s, "neutral_gap_s", gap); add(s, "neutral_gaps"); }
        }
      }
      lastSnap.set(snapKey, { drive, half, gsr });
    }

    if (playType === "no_play") continue;
    if (cellNum(c.qb_kneel(i)) === 1 || cellNum(c.qb_spike(i)) === 1) continue;
    const isPass = cellNum(c.pass(i)) === 1, isRush = cellNum(c.rush(i)) === 1;
    if (!isPass && !isRush) continue;
    const scramble = cellNum(c.qb_scramble(i)) === 1;
    const yl = cellNum(c.yardline_100(i));
    const epa = cellNum(c.epa(i)), success = cellNum(c.success(i)), xpass = cellNum(c.xpass(i));

    add(s, "plays");
    if (cellNum(c.qb_dropback(i)) === 1) add(s, "dropbacks");
    if (isPass) add(s, "pass_plays"); else add(s, "designed_rushes");
    if (scramble) add(s, "scrambles");
    if (cellNum(c.no_huddle(i)) === 1) add(s, "no_huddle");
    if (cellNum(c.shotgun(i)) === 1) add(s, "shotgun");
    if (epa != null) add(s, isPass ? "epa_pass" : "epa_rush", epa);
    if (success === 1) add(s, isPass ? "success_pass" : "success_rush");
    if (xpass != null) { add(s, "xpass_n"); add(s, "xpass_sum", xpass); if (isPass) add(s, "xpass_pass"); }
    if (neutral) {
      add(s, "neutral_plays");
      if (isPass) add(s, "neutral_pass");
      if (xpass != null) { add(s, "neutral_xpass_n"); add(s, "neutral_xpass_sum", xpass); if (isPass) add(s, "neutral_xpass_pass"); }
      if (down != null && down <= 2) { add(s, "early_neutral_plays"); if (isPass) add(s, "early_neutral_pass"); }
    }
    if (yl != null && yl <= 20) { add(s, "rz_plays"); if (isPass) add(s, "rz_pass"); }
    if (yl != null && yl <= 10) add(s, "i10_plays");
    if (yl != null && yl <= 5) add(s, "i5_plays");
    if (cellNum(c.goal_to_go(i)) === 1) add(s, "gtg_plays");

    if (drive != null) {
      const dk = `${gameId}|${team}|${drive}`;
      let d = drives.get(dk);
      if (!d) {
        const result = cellStr(c.fixed_drive_result(i)) ?? "";
        drives.set(dk, (d = { td: result === "Touchdown", fg: result === "Field goal", rz: false }));
        add(s, "drives");
        if (d.td) add(s, "td_drives");
        if (d.fg) add(s, "fg_drives");
      }
      if (!d.rz && yl != null && yl <= 20) { d.rz = true; add(s, "rz_drives"); }
    }

    // Players: targets by field zone and depth, carries by zone, designed runs vs scrambles.
    const receiver = cellStr(c.receiver_player_id(i)), rusher = cellStr(c.rusher_player_id(i));
    if (isPass && receiver && playType === "pass") {
      const p = playerRow(gameId, season, week, receiver, team).stats;
      const air = cellNum(c.air_yards(i));
      if (yl != null && yl <= 20) add(p, "tgt_rz");
      if (yl != null && yl <= 10) add(p, "tgt_i10");
      if (air != null && yl != null && air >= yl) add(p, "tgt_ez");
      if (air != null && air >= 20) add(p, "tgt_deep");
    }
    if (rusher) {
      const p = playerRow(gameId, season, week, rusher, team).stats;
      if (scramble) add(p, "rush_scramble");
      else if (isRush) {
        add(p, "rush_designed");
        if (yl != null && yl <= 20) add(p, "car_rz");
        if (yl != null && yl <= 10) add(p, "car_i10");
        if (yl != null && yl <= 5) add(p, "car_i5");
      }
    }
  }

  return {
    teams: [...teams.values()].map((r) => ({ ...r, stats: round(r.stats) })),
    players: [...players.values()].filter((p) => Object.keys(p.stats).length > 0).map((p) => ({ ...p, stats: round(p.stats) })),
  };
}
