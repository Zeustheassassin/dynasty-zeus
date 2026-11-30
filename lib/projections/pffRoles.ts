// ============================================================
// PFF roles per player-game for the player layer (stage 5 of the 2026-11-29
// prediction-model plan, the PFF step): routes run, the team's pass and run
// plays, and where a receiver lined up. Pure: rows in (the nfl_pff_player_
// games shape, the same offline and in Supabase), an index out.
// ============================================================
// Two of PFF's nine per-game reports (lib/pff/nflGameRows.ts):
//   offense    every offensive player: snap_counts_pass_route (routes run,
//              targeted or not), snap_counts_total_pass / _run (on the field
//              for the team's pass / run plays); the OL's counts give the
//              team's plays (the most any of its players was on for)
//   receiving  TARGETED players only: slot / wide / inline snaps
// Alignment: a targeted player's slot / wide / inline counts; anyone else
// reads PFF's spot for the game (SLWR / SRWR = slot, LWR / RWR = wide, TE-L /
// TE-R = inline, the spot he played most).
// ============================================================

export interface PffRoleRow {
  season: number;
  week: number;
  team: string | null;
  /** nflverse's id (null = PFF's player didn't match one; such rows still count toward the team's plays). */
  gsis: string | null;
  report: string;
  /** PFF's spot for the game (LWR, SLWR, TE-R, HB…). */
  position: string | null;
  stats: Record<string, number>;
}

export interface PffPlayerRole {
  routes: number;
  /** His snaps on the team's pass / run plays. */
  passSnaps: number;
  runSnaps: number;
  /** Pass snaps by alignment (a 0 / 1 from his spot when he wasn't targeted). */
  slot: number;
  wide: number;
  inline: number;
  pffPos: string | null;
}

/** The team's plays that game: the most any of its players was on the field for. */
export interface PffTeamPlays {
  pass: number;
  run: number;
}

export interface PffRoleIndex {
  /** `${season}|${week}|${gsis}` */
  players: Map<string, PffPlayerRole>;
  /** `${season}|${week}|${team}` */
  teams: Map<string, PffTeamPlays>;
}

export const pffPlayerKey = (season: number, week: number, gsis: string) => `${season}|${week}|${gsis}`;
export const pffTeamKey = (season: number, week: number, team: string) => `${season}|${week}|${team}`;

export type Alignment = "slot" | "wide" | "inline" | "backfield";

/** PFF's spot for a game → where he lined up (null: QB, OL, defense). */
export function alignmentOf(pffPos: string | null | undefined): Alignment | null {
  const p = (pffPos ?? "").toUpperCase();
  if (/^S[LR]?WR$/.test(p)) return "slot";
  if (/WR$/.test(p)) return "wide";
  if (/^TE/.test(p)) return "inline";
  if (p === "HB" || p === "FB" || p === "RB") return "backfield";
  return null;
}

const num = (s: Record<string, number>, k: string) => (Number.isFinite(s[k]) ? s[k] : 0);

/** Every game's roles (players) and plays (teams) from PFF's offense and receiving reports. */
export function pffRoleIndex(rows: Iterable<PffRoleRow>): PffRoleIndex {
  const players = new Map<string, PffPlayerRole>();
  const teams = new Map<string, PffTeamPlays>();
  const targeted = new Map<string, { slot: number; wide: number; inline: number }>();
  for (const r of rows) {
    if (r.report === "receiving") {
      if (!r.gsis) continue;
      targeted.set(pffPlayerKey(r.season, r.week, r.gsis), { slot: num(r.stats, "slot_snaps"), wide: num(r.stats, "wide_snaps"), inline: num(r.stats, "inline_snaps") });
      continue;
    }
    if (r.report !== "offense") continue;
    const pass = num(r.stats, "snap_counts_total_pass"), run = num(r.stats, "snap_counts_total_run");
    if (r.team) {
      const tk = pffTeamKey(r.season, r.week, r.team);
      const t = teams.get(tk);
      if (!t) teams.set(tk, { pass, run });
      else {
        t.pass = Math.max(t.pass, pass);
        t.run = Math.max(t.run, run);
      }
    }
    if (!r.gsis) continue;
    const a = alignmentOf(r.position);
    players.set(pffPlayerKey(r.season, r.week, r.gsis), {
      routes: num(r.stats, "snap_counts_pass_route"), passSnaps: pass, runSnaps: run,
      slot: a === "slot" ? 1 : 0, wide: a === "wide" ? 1 : 0, inline: a === "inline" ? 1 : 0, pffPos: r.position,
    });
  }
  for (const [key, t] of targeted) {
    const p = players.get(key);
    if (!p || t.slot + t.wide + t.inline <= 0) continue;
    p.slot = t.slot;
    p.wide = t.wide;
    p.inline = t.inline;
  }
  return { players, teams };
}

/** The reports the index reads (what a Supabase query needs to select). */
export const PFF_ROLE_REPORTS = ["offense", "receiving"] as const;
