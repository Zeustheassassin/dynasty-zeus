// ============================================================
// ESPN's public NFL injury report, trimmed — SERVER-ONLY.
// ============================================================
// Fresher than Sleeper's players map (which the app caches for up to 24h), so
// the Gameday Hub and the Lineup Coach use it to catch Sunday-morning
// Out/Doubtful/inactive changes. The raw payload is ~9 MB (long comments,
// links, headshots), over Next's 2 MB Data Cache item limit, so it's trimmed
// to skill positions here and kept in module memory for CACHE_MS instead. The
// one-line news note rides along for designated players only (the Lineup Coach
// reads it for "unlikely to play" calls); "Active" rows' notes are mostly stat
// lines.
//
// Read by /api/injuries/espn (the app) and the Sunday lineup-holes push
// (app/api/cron/lineup-holes), so both read one report the one way. Moved out
// of the route on 2026-12-13 (stage W9 of the 2026-12-12 competitor sweep).
// ============================================================
import { ESPN_INJURIES_URL } from "../constants";
import { logger } from "../logger";
import { cleanEspnComment } from "../helpers/espnInjuryDetail";
import type { EspnInjuryEntry } from "../helpers/injuryOverrides";

const log = logger("lib/server/espnInjuries");

const CACHE_MS = 5 * 60_000;
const SKILL_POSITIONS = new Set(["QB", "RB", "WR", "TE"]);

interface EspnInjury {
  status?: string;
  date?: string;
  shortComment?: string;
  athlete?: { displayName?: string; position?: { abbreviation?: string }; team?: { abbreviation?: string } };
}
interface EspnInjuryTeam { injuries?: EspnInjury[] }

export type InjuryRow = EspnInjuryEntry & { date: string | null; comment: string | null };

let cache: { at: number; players: InjuryRow[] } | null = null;

/** ESPN's report as skill-position rows. Raw JSON → rows; exported for tests. */
export function trimEspnInjuries(json: unknown): InjuryRow[] {
  const teams: EspnInjuryTeam[] = Array.isArray((json as { injuries?: unknown })?.injuries) ? (json as { injuries: EspnInjuryTeam[] }).injuries : [];
  const players: InjuryRow[] = [];
  for (const team of teams) {
    for (const injury of team.injuries ?? []) {
      const athlete = injury.athlete;
      const position = athlete?.position?.abbreviation ?? "";
      if (!athlete?.displayName || !injury.status || !SKILL_POSITIONS.has(position)) continue;
      players.push({
        name: athlete.displayName,
        position,
        team: athlete.team?.abbreviation ?? "",
        status: injury.status,
        date: injury.date ?? null,
        comment: /^active$/i.test(injury.status) ? null : cleanEspnComment(injury.shortComment),
      });
    }
  }
  return players;
}

/**
 * The report, from module memory when under CACHE_MS old. A failed fetch hands back the last good copy (an empty
 * list when there is none); `ok` says whether this copy is the fresh one or a fallback.
 */
export async function loadEspnInjuries(): Promise<{ players: InjuryRow[]; ok: boolean }> {
  if (cache && Date.now() - cache.at < CACHE_MS) return { players: cache.players, ok: true };
  try {
    const res = await fetch(ESPN_INJURIES_URL, { cache: "no-store" });
    if (!res.ok) {
      log.error("upstream non-OK", { status: res.status });
      return { players: cache?.players ?? [], ok: false };
    }
    const players = trimEspnInjuries(await res.json());
    cache = { at: Date.now(), players };
    return { players, ok: true };
  } catch (err) {
    log.error("fetch failed", { error: String(err) });
    return { players: cache?.players ?? [], ok: false };
  }
}
