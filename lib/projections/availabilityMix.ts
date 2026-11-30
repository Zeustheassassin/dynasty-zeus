// ============================================================
// Projecting over who might sit (stage 9). Pure: wraps any projectPlayers
// call. Each offense's base scenario suits up everyone at his likelier
// outcome; each uncertain player (or a QB swap: the starter out, his backup
// in) is a flip with its chance. A player's line given he plays =
//   base + Σ chance × (his line with that flip − base)
// over the flips that don't take him out. Linear in the flips (each one on
// its own, no pairs): exact with one uncertain teammate, close with a few.
// A player who suits up only in a flip (a QB's backup, a likely-out player)
// gets that flip's line.
// ============================================================

import type { PlayerProjection, TeamGameToProject } from "./playerLayer";

type Suited = TeamGameToProject["players"][number];

export interface AvailabilityFlip {
  /** Who the flip is about (the uncertain player; for a QB swap, the starter). */
  id: string;
  /** The chance the flip happens (he sits when he's in the base, he plays when he isn't). */
  chance: number;
  drop: string[];
  add: Suited[];
}

export interface AvailabilityGame {
  /** The base scenario. */
  game: TeamGameToProject;
  flips: AvailabilityFlip[];
}

const key = (gameId: string, team: string, id: string) => `${gameId}|${team}|${id}`;

const withFlip = (g: TeamGameToProject, f: AvailabilityFlip): TeamGameToProject => ({
  ...g, players: [...g.players.filter((p) => !f.drop.includes(p.id)), ...f.add.filter((a) => !g.players.some((p) => p.id === a.id))],
});

/** Base + chance-weighted flip differences, per stat (and share). */
function mixLines(base: PlayerProjection, flipped: readonly { chance: number; line: PlayerProjection }[]): PlayerProjection {
  if (flipped.length === 0) return base;
  const stats: Record<string, number> = { ...base.stats };
  const shares = { ...base.shares };
  const keys = new Set<string>([...Object.keys(base.stats), ...flipped.flatMap((f) => Object.keys(f.line.stats))]);
  for (const k of keys) {
    let v = base.stats[k] ?? 0;
    for (const f of flipped) v += f.chance * ((f.line.stats[k] ?? 0) - (base.stats[k] ?? 0));
    // Counting stats stay ≥ 0 (rushing yards can be negative).
    stats[k] = k === "rush_yd" ? v : Math.max(0, v);
  }
  for (const k of Object.keys(shares) as (keyof typeof shares)[]) {
    let v = base.shares[k];
    for (const f of flipped) v += f.chance * (f.line.shares[k] - base.shares[k]);
    shares[k] = Math.max(0, v);
  }
  return { ...base, stats, shares };
}

export interface MixedProjection {
  /** Each player's line given he plays (base players and flip-only players). */
  lines: PlayerProjection[];
  /** Each line's flips that moved it, for the reasons: `${gameId}|${team}|${id}` → his base line and each flip's line. */
  effects: Map<string, { base: PlayerProjection; moved: { id: string; chance: number; sits: boolean; line: PlayerProjection }[] }>;
}

/**
 * `project` runs the player layer on a list of team-games (one per offense in a call). Calls it once for the base
 * scenarios and once per flip round (round r = every offense's r-th flip), so a week costs 1 + (most flips any
 * offense has) calls.
 */
export function projectWithAvailability(
  project: (games: TeamGameToProject[]) => PlayerProjection[], games: readonly AvailabilityGame[]
): MixedProjection {
  const base = new Map<string, PlayerProjection>();
  for (const p of project(games.map((g) => g.game))) base.set(key(p.gameId, p.team, p.id), p);
  const rounds = Math.max(0, ...games.map((g) => g.flips.length));
  // flipped.get(key(game, team, flipIndex)) → that variant's lines by player id.
  const flipped = new Map<string, Map<string, PlayerProjection>>();
  for (let r = 0; r < rounds; r++) {
    const variants = games.filter((g) => g.flips.length > r).map((g) => withFlip(g.game, g.flips[r]));
    for (const p of project(variants)) {
      const k = key(p.gameId, p.team, String(r));
      (flipped.get(k) ?? flipped.set(k, new Map()).get(k)!).set(p.id, p);
    }
  }
  const lines: PlayerProjection[] = [];
  const effects: MixedProjection["effects"] = new Map();
  for (const g of games) {
    const { gameId, team } = g.game;
    for (const p of g.game.players) {
      const b = base.get(key(gameId, team, p.id));
      if (!b) continue;
      const moved: { id: string; chance: number; sits: boolean; line: PlayerProjection }[] = [];
      g.flips.forEach((f, r) => {
        if (f.drop.includes(p.id) || f.chance <= 0) return;
        const line = flipped.get(key(gameId, team, String(r)))?.get(p.id);
        if (line) moved.push({ id: f.id, chance: f.chance, sits: f.drop.includes(f.id), line });
      });
      lines.push(mixLines(b, moved));
      if (moved.length) effects.set(key(gameId, team, p.id), { base: b, moved });
    }
    // Players who suit up only in a flip: that flip's line.
    g.flips.forEach((f, r) => {
      for (const a of f.add) {
        if (g.game.players.some((p) => p.id === a.id)) continue;
        const line = flipped.get(key(gameId, team, String(r)))?.get(a.id);
        if (line && !lines.some((l) => l.id === a.id && l.gameId === gameId && l.team === team)) lines.push(line);
      }
    });
  }
  return { lines, effects };
}
