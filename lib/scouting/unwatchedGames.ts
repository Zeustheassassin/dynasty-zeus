// Scouting → Unwatched: logged games with no charted plays yet. A logged game
// counts in a prospect's games total (the "8G" on his prospect row, the hub
// header's games) from the moment it's added, charted or not, so a prospect can
// read as 8 games when only 6 have plays. This lists the games behind the gap.
//
// "Charted" = at least one play on the game, in whichever of the four play
// tables its position uses (prospect_game_snap_stats, migration 022). Client-safe,
// no I/O.

import type { Prospect, ScoutingGame } from "../types";

export interface GameSnapCount {
  game_id: string;
  snaps_charted: number;
}

type GroupProspect = Pick<Prospect, "id" | "name" | "position" | "draft_class_year" | "personal_rank" | "board_scores">;

export interface UnwatchedGroup<P extends GroupProspect> {
  prospect: P;
  /** His logged games with no charted plays, oldest season first, then by slot. */
  games: ScoutingGame[];
  /** All his logged games, charted or not (the games total the rest of the hub shows). */
  logged: number;
}

/** The Dynasty Score the Big Board last saved for him (prospects.board_scores), or null. */
export function unwatchedDynasty(p: Pick<Prospect, "board_scores">): number | null {
  const v = p.board_scores?.dynasty;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/**
 * One group per prospect with at least one unwatched game: class, then the
 * prospects with no Dynasty Score yet (no eyes on them, so they're watched
 * first), then the Big Board's Dynasty Score, highest first; ties by his rank
 * (unranked last), then name. Positions mix, as on the Big Board's Dynasty sort.
 * A game missing from `snapCounts` counts as unwatched (the view has a row for
 * every logged game, so that's only a game logged between the two reads). Games
 * whose prospect isn't in `prospects` are skipped.
 */
export function unwatchedByProspect<P extends GroupProspect>(
  games: readonly ScoutingGame[],
  snapCounts: readonly GameSnapCount[],
  prospects: readonly P[],
): UnwatchedGroup<P>[] {
  const snaps = new Map(snapCounts.map((r) => [r.game_id, r.snaps_charted]));
  const byId = new Map(prospects.map((p) => [p.id, p]));
  const groups = new Map<string, UnwatchedGroup<P>>();
  const logged = new Map<string, number>();

  for (const g of games) {
    const prospect = byId.get(g.prospect_id);
    if (!prospect) continue;
    logged.set(prospect.id, (logged.get(prospect.id) ?? 0) + 1);
    if ((snaps.get(g.id) ?? 0) > 0) continue;
    const group = groups.get(prospect.id) ?? { prospect, games: [], logged: 0 };
    group.games.push(g);
    groups.set(prospect.id, group);
  }

  const out = [...groups.values()];
  for (const group of out) {
    group.logged = logged.get(group.prospect.id) ?? group.games.length;
    group.games.sort((a, b) => a.season_year - b.season_year || a.game_slot - b.game_slot);
  }
  return out.sort((a, b) => {
    const da = unwatchedDynasty(a.prospect), db = unwatchedDynasty(b.prospect);
    return a.prospect.draft_class_year - b.prospect.draft_class_year
      || (da == null ? 0 : 1) - (db == null ? 0 : 1)
      || (da != null && db != null ? db - da : 0)
      || (a.prospect.personal_rank ?? Infinity) - (b.prospect.personal_rank ?? Infinity)
      || a.prospect.name.localeCompare(b.prospect.name);
  });
}

/**
 * Each prospect's charted games (at least one play), keyed by prospect id, for
 * the Prospects lists' "6/8G" (charted / logged). Charted exactly as above, so
 * logged minus charted is his Unwatched count. Prospects with none are absent.
 */
export function chartedGamesByProspect(
  games: readonly Pick<ScoutingGame, "id" | "prospect_id">[],
  snapCounts: readonly GameSnapCount[],
): Map<string, number> {
  const snaps = new Map(snapCounts.map((r) => [r.game_id, r.snaps_charted]));
  const out = new Map<string, number>();
  for (const g of games) {
    if ((snaps.get(g.id) ?? 0) > 0) out.set(g.prospect_id, (out.get(g.prospect_id) ?? 0) + 1);
  }
  return out;
}

/** Unwatched games across the groups. */
export function countUnwatched(groups: readonly { games: readonly unknown[] }[]): number {
  return groups.reduce((n, g) => n + g.games.length, 0);
}

// ── Search, add and delete (Unwatched tab, 2026-12-04) ──

/** A name folded for search: lower case, accents off, apostrophes / periods /
 *  hyphens dropped, spaces single. "Trey’Dez Green" and "treydez" match. */
export function foldName(s: string): string {
  return s
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’‘'`.\-]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Whether a prospect's name matches the search: every word typed appears in
 *  his name (any order). A blank search matches everyone. */
export function matchesNameSearch(name: string, query: string): boolean {
  const words = foldName(query).split(" ").filter(Boolean);
  if (words.length === 0) return true;
  const hay = foldName(name);
  return words.every((w) => hay.includes(w));
}

/** The slot a new game takes: one past his games already logged in that season
 *  (as the charting boards number them). */
export function nextGameSlot(
  games: readonly Pick<ScoutingGame, "prospect_id" | "season_year">[],
  prospectId: string,
  seasonYear: number,
): number {
  return games.filter((g) => g.prospect_id === prospectId && g.season_year === seasonYear).length + 1;
}

// ── Already logged? (2026-12-04) ──
// The user: "If i log a game i already watched on the unwatched section will
// it flag it?" A game with the same season and opponent as one he already has
// is flagged, not blocked: a team can meet the same opponent twice in a season
// (a playoff rematch), and two such pairs were already logged on 2026-12-04.

/** The key two games share when they're the same season and opponent. */
export function gameKey(seasonYear: number, opponent: string): string {
  return `${seasonYear}|${foldName(opponent)}`;
}

/** His games already logged with this season and opponent (`games` = his games). */
export function sameGamesLogged<G extends Pick<ScoutingGame, "season_year" | "opponent">>(
  games: readonly G[],
  seasonYear: number,
  opponent: string,
): G[] {
  if (!foldName(opponent)) return [];
  const key = gameKey(seasonYear, opponent);
  return games.filter((g) => gameKey(g.season_year, g.opponent ?? "") === key);
}

/** The warning for those games, with each one's charted plays when known
 *  (`playsOf` null = the counts didn't load); null when there are none. */
export function alreadyLoggedWarning(
  matches: readonly Pick<ScoutingGame, "id" | "season_year" | "opponent" | "game_type">[],
  playsOf: (gameId: string) => number | null,
): string | null {
  if (matches.length === 0) return null;
  const each = matches.map((g) => {
    const plays = playsOf(g.id);
    const type = g.game_type && g.game_type !== "regular" ? ` (${g.game_type})` : "";
    const state = plays == null ? "" : plays > 0 ? `, charted, ${plays} play${plays === 1 ? "" : "s"}` : ", not charted yet";
    return `${g.season_year} ${g.opponent}${type}${state}`;
  });
  const times = matches.length === 1 ? "" : ` ${matches.length} times`;
  return `Already logged${times}: ${each.join("; ")}. Add it again only if it's a second meeting (a rematch).`;
}

/** The game the Add form saves, or null when it can't be saved (no opponent). */
export function newGameFields(
  prospectId: string,
  form: { year: number; opponent: string; type: string },
  games: readonly Pick<ScoutingGame, "prospect_id" | "season_year">[],
): { prospect_id: string; season_year: number; opponent: string; game_slot: number; game_type: string } | null {
  const opponent = form.opponent.replace(/\s+/g, " ").trim();
  if (!opponent || !Number.isFinite(form.year)) return null;
  return {
    prospect_id: prospectId,
    season_year: form.year,
    opponent,
    game_slot: nextGameSlot(games, prospectId, form.year),
    game_type: form.type,
  };
}

// ── Where the tape is (scouting_games.tape_source, migration 101) ──

/** The column's CHECK: 1–300 characters (room for a link). */
export const TAPE_SOURCE_MAX = 300;

/** What a typed tape source saves as: trimmed, inner runs of spaces made one; blank = null. */
export function normalizeTapeSource(raw: string | null | undefined): string | null {
  const s = (raw ?? "").replace(/\s+/g, " ").trim();
  return s ? s.slice(0, TAPE_SOURCE_MAX) : null;
}

/**
 * The sources already used, for the field's suggestions: most-used first, then
 * A–Z. Spellings that differ only in case are one source, shown as its
 * most-used spelling (the first seen on a tie). Links are left out.
 */
export function tapeSourceSuggestions(values: Iterable<string | null | undefined>): string[] {
  const bySource = new Map<string, { count: number; spellings: Map<string, number> }>();
  for (const v of values) {
    const s = normalizeTapeSource(v);
    if (!s || tapeLink(s)) continue;
    const key = s.toLowerCase();
    const entry = bySource.get(key) ?? { count: 0, spellings: new Map<string, number>() };
    entry.count++;
    entry.spellings.set(s, (entry.spellings.get(s) ?? 0) + 1);
    bySource.set(key, entry);
  }
  return [...bySource.values()]
    .map(({ count, spellings }) => ({
      count,
      label: [...spellings].reduce((best, cur) => (cur[1] > best[1] ? cur : best))[0],
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .map((e) => e.label);
}

/** The source as a link to open, when it's an http(s) URL; null otherwise. */
export function tapeLink(source: string | null | undefined): string | null {
  const s = (source ?? "").trim();
  if (!/^https?:\/\//i.test(s)) return null;
  try {
    const url = new URL(s);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}
