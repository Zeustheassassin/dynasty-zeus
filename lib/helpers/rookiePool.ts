// ============================================================
// The rookie market pool: pure, client- and server-safe.
// ============================================================
// The market's rookies of one class. Everyone but the user picks from it in
// the live draft's predictions, and every team does in the offseason mock
// rookie draft (lib/helpers/rookieProjection.ts), except that in the weekly
// simulation-history cron a registered user's team picks down their own board.
// The browser (hooks/useRookieBoardState.ts) and the cron build it here, alike.
//
//   - Sleeper's rookies of the class, off its dynasty ADP list (the
//     projections endpoint). That list holds every player Sleeper has a
//     dynasty ADP for, veterans too: on 2026-11-28 the 2026 list had 3,118,
//     Josh Allen first, 231 of them the 2026 class. So a player counts only
//     with metadata.rookie_year = the class (74 first-year players with no
//     class are left out). A rookie with no ADP yet is kept, at the end.
//   - Then FantasyCalc's rookies of the class (fcClassRookies) that Sleeper
//     doesn't list: Sleeper makes most of a class on draft weekend and lists
//     none of it before March, and FantasyCalc lists the class before then.
//
// FC value: by Sleeper id, else by name against FantasyCalc's class only
// (fcClassValues, fcValueFor), so a rookie never takes a same-named
// veteran's value. Order: FC value, then ADP, then name.
//
// Until positional value stage 8 (2026-11-28) the names came from a Google
// Sheet in the cron (a 2026-only list), and since draft board sync stage 4
// (2026-10-09) from the whole ADP list in the browser, veterans included and,
// by a query Sleeper read as WR only, no QB, RB or TE (ROOKIE_ADP_QUERY).
// ============================================================

import { normalizeRookieName } from "./formatting";
import { fcClassRookies, fcClassValues, fcSleeperValues, fcValueFor } from "./draftBoard";
import type { RookieBoardPlayer } from "../types";

/** The positions the pool holds. */
export const ROOKIE_POOL_POSITIONS: ReadonlySet<string> = new Set(["QB", "RB", "WR", "TE"]);

/** One entry of Sleeper's dynasty ADP list (the projections endpoint), as far as the pool reads it. */
export interface SleeperAdpEntry {
  player_id?: string | number;
  player?: {
    first_name?: string;
    last_name?: string;
    position?: string;
    team?: string | null;
    metadata?: { rookie_year?: string | number | null } | null;
  } | null;
  stats?: { adp_dynasty_2qb?: number } | null;
}

/** One of Sleeper's rookies of the class. `adp` is Number.MAX_SAFE_INTEGER without one. */
export interface SleeperClassRookie {
  player_id: string;
  name: string;
  position: string;
  team: string;
  adp: number;
}

/**
 * The ADP list's URL query (positions + dynasty superflex order), after
 * `/projections/nfl/{year}`. The positions go as `position[]=`: Sleeper reads
 * a repeated plain `position=` as WR alone (on 2026-11-28 that form gave
 * 1,364 WRs and no QB, RB or TE, so Jeremiyah Love, Fernando Mendoza and
 * Kenyon Sadiq were missing; this one gives 3,118 players, 231 of them the
 * 2026 class: ~2.9 MB, ~320 KB gzipped).
 */
export const ROOKIE_ADP_QUERY =
  "?season_type=regular&position[]=QB&position[]=RB&position[]=WR&position[]=TE&order_by=adp_dynasty_2qb";

/** Sleeper's rookies of `classYear` off its ADP list, in list order; a repeated name keeps the first. */
export function sleeperClassRookies(entries: readonly unknown[], classYear: number): SleeperClassRookie[] {
  const out: SleeperClassRookie[] = [];
  const seen = new Set<string>();
  for (const raw of entries) {
    const e = (raw ?? {}) as SleeperAdpEntry;
    const p = e.player;
    if (!p || e.player_id == null || p.first_name === "Player") continue;
    if (!ROOKIE_POOL_POSITIONS.has(p.position ?? "")) continue;
    if (Number(p.metadata?.rookie_year) !== classYear) continue;
    const name = `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim();
    const key = normalizeRookieName(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const adp = e.stats?.adp_dynasty_2qb;
    out.push({
      player_id: String(e.player_id),
      name,
      position: p.position ?? "",
      team: p.team ?? "",
      adp: typeof adp === "number" && Number.isFinite(adp) ? adp : Number.MAX_SAFE_INTEGER,
    });
  }
  return out;
}

/** The pool's order: FC value, then ADP, then name. */
export function sortRookiePool(pool: readonly RookieBoardPlayer[]): RookieBoardPlayer[] {
  return [...pool].sort((a, b) => b.fcValue - a.fcValue || a.adp - b.adp || a.name.localeCompare(b.name));
}

/**
 * The market pool of `classYear`: Sleeper's rookies of the class, then
 * FantasyCalc's it doesn't list, each with its FC value (FantasyCalc's raw
 * superflex dynasty response), in the pool's order.
 */
export function rookieMarketPool(
  adpEntries: readonly unknown[],
  fcRaw: readonly unknown[],
  classYear: number,
): RookieBoardPlayer[] {
  const fcById = fcSleeperValues(fcRaw);
  const fcByName = fcClassValues(fcRaw, classYear);
  const pool: RookieBoardPlayer[] = sleeperClassRookies(adpEntries, classYear).map((r) => ({
    ...r,
    fcValue: fcById.get(r.player_id) ?? fcValueFor(r.name, r.position, fcByName),
  }));
  const ids = new Set(pool.map((r) => r.player_id));
  const names = new Set(pool.map((r) => normalizeRookieName(r.name)));
  for (const r of fcClassRookies(fcRaw, classYear)) {
    if (!ROOKIE_POOL_POSITIONS.has(r.position)) continue;
    const key = normalizeRookieName(r.name);
    if (!key || names.has(key) || (r.sleeperId && ids.has(r.sleeperId))) continue;
    names.add(key);
    if (r.sleeperId) ids.add(r.sleeperId);
    pool.push({ player_id: r.sleeperId, name: r.name, position: r.position, team: "", adp: Number.MAX_SAFE_INTEGER, fcValue: r.value });
  }
  return sortRookiePool(pool);
}

/**
 * A pool rookie's strength in the offseason mock draft, and his place in the
 * market's order: the league's FC value by his Sleeper id, else his own FC
 * value (by id or by name against the class, so never a same-named
 * veteran's). Before 2026-11-28 a rookie without that id value fell back to
 * any player of the same name in the player map.
 */
export function rookieMarketValue(
  r: Pick<RookieBoardPlayer, "player_id" | "fcValue">,
  leagueAdjustedFcValues: Readonly<Record<string, number>>,
): number {
  const byId = r.player_id ? leagueAdjustedFcValues[r.player_id] : undefined;
  if (typeof byId === "number" && byId > 0) return byId;
  return r.fcValue > 0 ? r.fcValue : 0;
}
