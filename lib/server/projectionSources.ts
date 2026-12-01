// ============================================================
// Server-only fetchers for the projection-snapshot cron
// (app/api/cron/projection-snapshots). Each returns rows in the
// one shape of lib/projections/sourceRows.ts, or null when the
// source didn't answer. Nothing here is cached by Next: a saved
// projection has to be the one the source showed at that moment.
// ============================================================

import {
  ESPN_FANTASY_BASE_URL, ESPN_INJURIES_URL, ESPN_SCOREBOARD_BASE_URL, FANTASYPROS_BASE_URL, NUMBERFIRE_GQL_URL,
  SLEEPER_BASE_URL, SLEEPER_PROJECTIONS_BASE,
} from "../constants";
import { parseEspnScoreboard, type EspnEvent } from "../espnScoreboard";
import { waitForSleeperSlot } from "./sleeperBudget";
import {
  mapEspnProjections, mapNumberFireProjections, mapSleeperProjections, parseFantasyProsPage, NUMBERFIRE_QUERY,
  type EspnPlayerRaw, type NumberFireRaw, type SleeperProjectionItem, type SourceProjectionRow,
} from "../projections/sourceRows";
import type { TeamGameState } from "../types";
import type { EspnInjuryFeed } from "../projections/inactives";

const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const TIMEOUT_MS = 20_000;

async function getUncached(url: string, init: RequestInit = {}, timeoutMs = TIMEOUT_MS): Promise<Response | null> {
  try {
    const res = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    return res.ok ? res : null;
  } catch {
    return null;
  }
}

async function getJson<T>(url: string, init: RequestInit = {}, timeoutMs = TIMEOUT_MS): Promise<T | null> {
  const res = await getUncached(url, init, timeoutMs);
  if (!res) return null;
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

const sleeperJson = async <T>(url: string, timeoutMs = TIMEOUT_MS): Promise<T | null> => {
  try {
    await waitForSleeperSlot("background", { deadlineAt: Date.now() + 30_000 });
  } catch {
    return null; // the shared window stayed full for 30 s; the next hourly run tries again
  }
  return getJson<T>(url, {}, timeoutMs);
};

/** Sleeper's week projections (RotoWire), QB / RB / WR / TE. Past weeks are served too. */
export async function fetchSleeperProjections(season: number, week: number): Promise<SourceProjectionRow[] | null> {
  // position[] — Sleeper answers `position=` with WRs only.
  const url = `${SLEEPER_PROJECTIONS_BASE}/${season}/${week}?season_type=regular&position[]=QB&position[]=RB&position[]=WR&position[]=TE`;
  const data = await sleeperJson<SleeperProjectionItem[]>(url);
  return Array.isArray(data) ? mapSleeperProjections(data) : null;
}

/** FantasyPros' consensus for a week (four pages). Null only when every page failed. */
export async function fetchFantasyProsProjections(week: number): Promise<SourceProjectionRow[] | null> {
  const pages = await Promise.all(
    ["qb", "rb", "wr", "te"].map(async (pos) => {
      const res = await getUncached(`${FANTASYPROS_BASE_URL}/nfl/projections/${pos}.php?week=${week}&scoring=PPR`, {
        headers: { "User-Agent": BROWSER_UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9", Referer: "https://www.fantasypros.com/" },
      });
      if (!res) return null;
      return parseFantasyProsPage(await res.text(), pos);
    })
  );
  if (pages.every((page) => page === null)) return null;
  return pages.flatMap((page) => page ?? []);
}

/** numberFire's current week (it has no week parameter; see isStaleNumberFire). */
export async function fetchNumberFireProjections(): Promise<SourceProjectionRow[] | null> {
  const json = await getJson<{ data?: { getProjections?: NumberFireRaw[] } }>(NUMBERFIRE_GQL_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "https://www.fanduel.com",
      Referer: "https://www.fanduel.com/research/nfl/fantasy/fantasy-football-projections/qb",
      "User-Agent": BROWSER_UA,
    },
    body: JSON.stringify({ query: NUMBERFIRE_QUERY, variables: { input: { type: "WEEKLY", sport: "NFL", position: "NFL_SKILL" } } }),
  });
  const raw = json?.data?.getProjections;
  return Array.isArray(raw) ? mapNumberFireProjections(raw) : null;
}

/** ESPN's players with every week of the season in their stat blocks (one call serves all weeks;
 *  mapEspnProjections picks one). */
export async function fetchEspnPlayers(season: number): Promise<EspnPlayerRaw[] | null> {
  const filter = {
    players: {
      filterSlotIds: { value: [0, 2, 4, 6] },
      filterStatsForTopScoringPeriodIds: { value: 20, additionalValue: [`00${season}`, `10${season}`] },
      limit: 600,
      sortPercOwned: { sortPriority: 1, sortAsc: false },
    },
  };
  const data = await getJson<EspnPlayerRaw[]>(`${ESPN_FANTASY_BASE_URL}/${season}/players?view=kona_player_info`, {
    headers: { Accept: "application/json", "X-Fantasy-Filter": JSON.stringify(filter), "User-Agent": BROWSER_UA },
  }, 45_000);
  return Array.isArray(data) ? data : null;
}

/** ESPN's projections for a week, past weeks included. */
export async function fetchEspnProjections(season: number, week: number): Promise<SourceProjectionRow[] | null> {
  const players = await fetchEspnPlayers(season);
  return players ? mapEspnProjections(players, season, week) : null;
}

/** Sleeper's real stat lines for a week, by Sleeper id (stat corrections included once applied). */
export async function fetchSleeperWeekStats(season: number, week: number): Promise<Record<string, Record<string, unknown>> | null> {
  const data = await sleeperJson<Record<string, Record<string, unknown>>>(`${SLEEPER_BASE_URL}/stats/nfl/regular/${season}/${week}`);
  return data && typeof data === "object" ? data : null;
}

export interface SlimSleeperPlayer {
  player_id: string;
  full_name: string | null;
  position: string | null;
  fantasy_positions: string[] | null;
  team: string | null;
  active: boolean | null;
  /** Sleeper's designation (Questionable / Doubtful / Out / IR / PUP / Sus…), null when healthy. */
  injury_status?: string | null;
  /** Stage 14: his age in years (from the birth date when Sleeper has one) and seasons of experience (0 = a rookie). */
  age?: number | null;
  years_exp?: number | null;
  /** Stage 16: his draft class (Sleeper's metadata.rookie_year), when Sleeper has it. */
  rookie_year?: number | null;
}

/** Age in years from Sleeper's birth_date ("1998-03-14"), else its whole-year age. */
export function sleeperAge(birthDate: unknown, age: unknown, now = Date.now()): number | null {
  const t = typeof birthDate === "string" ? Date.parse(birthDate) : NaN;
  if (Number.isFinite(t)) return Math.round(((now - t) / (365.25 * 86400_000)) * 100) / 100;
  return typeof age === "number" && Number.isFinite(age) && age > 0 ? age : null;
}

/** Sleeper's metadata.rookie_year ("2027") as a number; null without one. */
function rookieYearOf(metadata: unknown): number | null {
  const y = Number((metadata as { rookie_year?: unknown } | null | undefined)?.rookie_year);
  return Number.isInteger(y) && y > 1990 ? y : null;
}

/** Sleeper's player directory, trimmed to what name matching and the projection model need. */
export async function fetchSleeperPlayers(): Promise<Record<string, SlimSleeperPlayer> | null> {
  const raw = await sleeperJson<Record<string, Record<string, unknown>>>(`${SLEEPER_BASE_URL}/players/nfl`, 60_000);
  if (!raw || typeof raw !== "object") return null;
  const out: Record<string, SlimSleeperPlayer> = {};
  for (const [id, p] of Object.entries(raw)) {
    if (!p || typeof p !== "object") continue;
    out[id] = {
      player_id: String(p.player_id ?? id),
      full_name: (p.full_name as string) ?? null,
      position: (p.position as string) ?? null,
      fantasy_positions: Array.isArray(p.fantasy_positions) ? (p.fantasy_positions as string[]) : null,
      team: (p.team as string) ?? null,
      active: (p.active as boolean) ?? null,
      injury_status: typeof p.injury_status === "string" && p.injury_status ? p.injury_status : null,
      age: sleeperAge(p.birth_date, p.age),
      years_exp: typeof p.years_exp === "number" && Number.isFinite(p.years_exp) ? p.years_exp : null,
      rookie_year: rookieYearOf(p.metadata),
    };
  }
  return out;
}

export interface SleeperNflState {
  season?: string;
  week?: number;
  season_type?: string;
}

export const fetchSleeperState = () => sleeperJson<SleeperNflState>(`${SLEEPER_BASE_URL}/state/nfl`);

/** ESPN's league injury feed (every position; game-day inactives marked "INACTIVE"), or null. ~9 MB, uncached. */
export const fetchEspnInjuryFeed = () => getJson<EspnInjuryFeed>(ESPN_INJURIES_URL);

/** A regular-season week's games by team (Sleeper team codes), or null. */
export async function fetchWeekSchedule(season: number, week: number): Promise<Record<string, TeamGameState> | null> {
  const json = await getJson<{ season?: { year?: number }; events?: EspnEvent[] }>(
    `${ESPN_SCOREBOARD_BASE_URL}?week=${week}&seasontype=2&dates=${season}`
  );
  if (!json || Number(json.season?.year) !== season) return null;
  return parseEspnScoreboard(Array.isArray(json.events) ? json.events : []);
}
