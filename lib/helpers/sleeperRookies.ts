// ============================================================
// Sleeper's rookies, slimmed from its player map — pure, client-safe.
// ============================================================
// The Sleeper link (migration 110, lib/scouting/sleeperLink.ts) matches the
// user's prospects to these. /api/players/rookies builds the list server-side
// (Sleeper's raw map is ~15 MB; this is a few hundred rows).
//
// What Sleeper's map looked like on 2026-11-28 (12,229 players):
//   - a rookie carries metadata.rookie_year (233 QB / RB / WR / TE / FB for
//     2026, every one with a college, 205 with a birth date);
//   - a few first-year players have no rookie_year and often no college
//     (O'Mega Blake, Eric McAlister in 2026; Mark Fletcher, Hollywood
//     Smothers, made in 2026 for players who went back to school). They're
//     kept with rookie_year null, for the user to link by hand only;
//   - placeholders ("Player Invalid", "Duplicate Player") are dropped: an id
//     Sleeper turned into one no longer is anybody.
// None of the 2027 class was listed yet. The 2026 class's ids were made in
// March (a handful), on draft weekend (Apr 24–28, ~180) and over the next
// weeks (~45 into June), and none of the ids saved on the 2026 boards
// (Apr 23–29) had moved by November.
// ============================================================

import { fantasySkillPosition } from "./playerPosition";

export interface SleeperRookie {
  player_id: string;
  name: string;
  /** Sleeper's position, a two-way player's fantasy one (playerPosition.ts). */
  position: string;
  fantasy_positions: string[];
  /** Null when Sleeper has none ("None" too). */
  college: string | null;
  /** YYYY-MM-DD, or null. */
  birth_date: string | null;
  team: string | null;
  active: boolean;
  /** metadata.rookie_year; null = a first-year player Sleeper gave no class. */
  rookie_year: number | null;
}

/** Sleeper positions a prospect can be listed at (fullbacks: an RB can be one). */
export const ROOKIE_POSITIONS = new Set(["QB", "RB", "WR", "TE", "FB"]);

const PLACEHOLDER = /^(player invalid|duplicate player)$/i;

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** A first-year player with no class counts only with an id at least this far up the listed rookies' ids. */
const NO_CLASS_ID_PERCENTILE = 0.05;

/**
 * Sleeper's rookies from its raw player map: everyone at a skill position (or
 * fullback) with a rookie year of `sinceYear` or later, and first-year players
 * with none (rookie_year null). Placeholders dropped. In id order.
 *
 * Ids run in the order Sleeper made them, and old entries still sit at 0
 * years with no class (id 7 is a 1998 QB), so one with no class is kept only
 * when its id is as new as the listed rookies' (from the 5th percentile up;
 * the lowest few are old ids Sleeper gave a class later). On 2026-11-28 that
 * left ~75 of 160.
 */
export function sleeperRookiesFrom(raw: unknown, sinceYear: number): SleeperRookie[] {
  if (!raw || typeof raw !== "object") return [];
  const all = readRookies(raw as Record<string, unknown>, sinceYear);
  const listedIds = all.filter((r) => r.rookie_year != null).map((r) => Number(r.player_id)).filter(Number.isFinite).sort((a, b) => a - b);
  const floor = listedIds.length ? listedIds[Math.floor(listedIds.length * NO_CLASS_ID_PERCENTILE)] : Infinity;
  return all
    .filter((r) => r.rookie_year != null || Number(r.player_id) >= floor)
    .sort((a, b) => Number(a.player_id) - Number(b.player_id) || a.player_id.localeCompare(b.player_id));
}

function readRookies(raw: Record<string, unknown>, sinceYear: number): SleeperRookie[] {
  const out: SleeperRookie[] = [];
  for (const [id, value] of Object.entries(raw)) {
    if (!value || typeof value !== "object") continue;
    const p = value as Record<string, unknown>;
    const fantasy = Array.isArray(p.fantasy_positions) ? p.fantasy_positions.filter((x): x is string => typeof x === "string") : [];
    const position = fantasySkillPosition(str(p.position), fantasy);
    if (!ROOKIE_POSITIONS.has(position)) continue;
    const name = str(p.full_name) ?? [str(p.first_name), str(p.last_name)].filter(Boolean).join(" ");
    if (!name || PLACEHOLDER.test(name)) continue;
    const meta = p.metadata && typeof p.metadata === "object" ? (p.metadata as Record<string, unknown>) : null;
    const ry = Number(meta?.rookie_year);
    const rookieYear = Number.isInteger(ry) && ry > 1900 ? ry : null;
    if (rookieYear != null ? rookieYear < sinceYear : p.years_exp !== 0) continue;
    const college = str(p.college);
    const birth = str(p.birth_date);
    out.push({
      player_id: str(p.player_id) ?? id,
      name,
      position,
      fantasy_positions: fantasy,
      college: college && college.toLowerCase() !== "none" ? college : null,
      birth_date: birth && /^\d{4}-\d{2}-\d{2}$/.test(birth) ? birth : null,
      team: str(p.team),
      active: p.active === true,
      rookie_year: rookieYear,
    });
  }
  return out;
}
