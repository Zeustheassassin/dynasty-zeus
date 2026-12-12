// Player comps C5 (2026-12-11): the NFL results behind a comp.
//
// The user, on what the comp tool is for: "So that eventually i can look at
// someone and be like OOO his profile really matches these 3 recievers who had
// a ton of success at the NFL level". Since C4 a drafted comp showed his pick
// only. Here each comp who has reached the NFL carries what he has done there.
//
// Nothing is measured again: it is the NFL report card's own reading of a
// player (reportCard.ts `pickOutcome`), so a comp's line always agrees with
// Analysis → NFL report card.
//   - his seasons so far (his first three: the report card's window): games,
//     default-scoring points a game, and his finish at the position by points
//     a game (8+ games; a share of 8 while a season is under way);
//   - against his pick: his points less what a player taken where he was, at
//     his age, usually scores over the same stretch (the rookie model's line);
//   - one mark, the first that fits: a top finish (top 12 QB / TE, top 24
//     RB / WR: the rookie model's hit), hasn't played, about his pick (within
//     NEAR_PICK_POINTS of its line), over or under it.
//
// "Reached the NFL" = a draft result is saved for him (a pick, a round, or the
// undrafted mark): going undrafted and never playing is a result too.
//
// It feeds no score and never moves a match or the order of the comps.
import type { Prospect } from "../types";
import type { RookieModel } from "../projections/rookieModel";
import {
  REPORT_CARD_POSITIONS, REPORT_YEARS, SEASON_WEEKS, capitalPick, pickOutcome,
  type CardPos, type PickOutcome, type PlayerSeason, type SeasonPool,
} from "./reportCard";

export type NflProspect = Pick<Prospect, "position" | "draft_class_year" | "draft_round" | "draft_pick" | "birthday" | "sleeper_id">;

const isCardPos = (p: string | null | undefined): p is CardPos => (REPORT_CARD_POSITIONS as readonly string[]).includes(p ?? "");

/** A draft result is saved for him: drafted, or marked undrafted. */
export const reachedNfl = (p: NflProspect): boolean => isCardPos(p.position) && p.draft_class_year != null && capitalPick(p) !== undefined;

/** The NFL seasons their lines read: each one's first three, up to the season under way. Oldest first. */
export function compNflSeasons(prospects: readonly NflProspect[], currentSeason: number): number[] {
  const seasons = new Set<number>();
  for (const p of prospects) {
    if (!reachedNfl(p)) continue;
    for (let k = 0; k < REPORT_YEARS; k++) if (p.draft_class_year + k <= currentSeason) seasons.add(p.draft_class_year + k);
  }
  return [...seasons].sort((a, b) => a - b);
}

export interface CompNflLine {
  season: number;
  /** Null = no game in it. */
  row: PlayerSeason | null;
  /** The season wasn't over when read. */
  partial: boolean;
  /** Games a finish takes so far. */
  minGames: number;
}

/** Points either side of his pick's line that read "about his pick": under a point a game over a season. */
export const NEAR_PICK_POINTS = 10;

/**
 * The one word on him, the first that fits:
 * - `not_started`: none of his seasons has a week in yet.
 * - `no_link`: no Sleeper link, so his seasons can't be read.
 * - `top`: a top finish in a season that is over; `top_so_far`: only in the one under way.
 * - `not_played`: no game yet.
 * - `near`: within NEAR_PICK_POINTS of his pick's line; `over` / `under`: further than that.
 */
export type CompNflMark = "not_started" | "no_link" | "top" | "top_so_far" | "not_played" | "near" | "over" | "under";

export interface CompNfl {
  pos: CardPos;
  classYear: number;
  outcome: PickOutcome;
  /** His window seasons that have started, oldest first. */
  lines: CompNflLine[];
  mark: CompNflMark;
  /** His third season is over: nothing here moves again. */
  final: boolean;
}

/** What a comp has done in the NFL, or null when he hasn't reached it (no draft result saved). */
export function compNfl(p: NflProspect, pools: ReadonlyMap<number, SeasonPool>, model: RookieModel): CompNfl | null {
  if (!reachedNfl(p) || !isCardPos(p.position)) return null;
  const outcome = pickOutcome(p, pools, model);
  if (!outcome) return null;
  const lines: CompNflLine[] = [];
  for (let k = 0; k < REPORT_YEARS; k++) {
    const pool = pools.get(p.draft_class_year + k);
    if (!pool || pool.lastWeek <= 0) continue;
    lines.push({ season: pool.season, row: outcome.seasons[k], partial: pool.lastWeek < SEASON_WEEKS, minGames: pool.minGames });
  }
  const last = lines[lines.length - 1];
  const final = lines.length === REPORT_YEARS && !last.partial;
  const top = (partial: boolean) => lines.some((l) => l.partial === partial && l.row?.finish != null && l.row.finish <= outcome.hitCut);
  const mark: CompNflMark = lines.length === 0 ? "not_started"
    : !outcome.sleeperId ? "no_link"
    : top(false) ? "top"
    : top(true) ? "top_so_far"
    : outcome.games === 0 ? "not_played"
    : Math.abs(outcome.overPick) < NEAR_PICK_POINTS ? "near"
    : outcome.overPick > 0 ? "over" : "under";
  return { pos: p.position, classYear: p.draft_class_year, outcome, lines, mark, final };
}

// ── In words ─────────────────────────────────────────────────

const games = (n: number) => `${n} ${n === 1 ? "game" : "games"}`;
const signed = (v: number) => { const r = Math.round(v); return `${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r)}`; };

/** "2026: 10 games · 14.8 pts a game · WR19 so far". */
export function nflLineText(pos: CardPos, l: CompNflLine): string {
  if (!l.row) return `${l.season}: ${l.partial ? "hasn't played yet" : "didn't play"}`;
  const finish = l.row.finish != null ? `${pos}${l.row.finish}${l.partial ? " so far" : ""}` : `no finish under ${games(l.minGames)}`;
  return `${l.season}: ${games(l.row.games)} · ${l.row.ppg.toFixed(1)} pts a game · ${finish}`;
}

/** "Against his pick: +42 pts (pick 24 usually has 89 by now)", or why there is nothing to set against it. */
export function nflPickText(n: CompNfl): string {
  if (n.mark === "not_started") return "His first NFL season hasn't started.";
  if (n.mark === "no_link") return "No Sleeper link, so his NFL seasons can't be read (Scouting → Sleeper Links).";
  const o = n.outcome;
  const when = n.final ? "over these seasons" : "by now";
  return o.pick == null
    ? `Against the usual undrafted player: ${signed(o.overPick)} pts (he usually has ${o.expected.toFixed(0)} ${when})`
    : `Against his pick: ${signed(o.overPick)} pts (pick ${o.pickEstimated ? "~" : ""}${o.pick} usually has ${o.expected.toFixed(0)} ${when})`;
}

/** The mark as a short label: "Top-24 WR so far", "Over his pick so far", "About his pick", "Hasn't played". */
export function nflMarkText(n: CompNfl): string {
  const soFar = n.final ? "" : " so far";
  switch (n.mark) {
    case "not_started": return "Season not started";
    case "no_link": return "No Sleeper link";
    case "top": return `Top-${n.outcome.hitCut} ${n.pos}`;
    case "top_so_far": return `Top-${n.outcome.hitCut} ${n.pos} so far`;
    case "not_played": return "Hasn't played";
    case "near": return `About his pick${soFar}`;
    case "over": return `Over his pick${soFar}`;
    case "under": return `Under his pick${soFar}`;
  }
}

const listed = (xs: readonly string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/**
 * One sentence over a list of NFL comps, each counted once under his mark, then how far along their classes are:
 * "Of these 5: 1 a top-24 WR so far (Carnell Tate), 2 over their picks (...), 1 about his pick (...), 1 yet to play (...).
 * Provisional until a class's third season is over: the 2026 class is in year 1 of 3 (through week 13)."
 */
export function nflSummary(pos: CardPos, comps: readonly { name: string; nfl: CompNfl }[], pools: ReadonlyMap<number, SeasonPool>): string {
  if (comps.length === 0) return "";
  const cut = comps[0].nfl.outcome.hitCut;
  const of = (...marks: CompNflMark[]) => comps.filter((c) => marks.includes(c.nfl.mark)).map((c) => c.name);
  const part = (names: string[], one: string, many: string) => (names.length ? [`${names.length} ${names.length === 1 ? one : many} (${listed(names)})`] : []);
  const parts = [
    ...part(of("top"), `a top-${cut} ${pos}`, `top-${cut} ${pos}s`),
    ...part(of("top_so_far"), `a top-${cut} ${pos} so far`, `top-${cut} ${pos}s so far`),
    ...part(of("over"), "over his pick", "over their picks"),
    ...part(of("near"), "about his pick", "about their picks"),
    ...part(of("under"), "under his pick", "under their picks"),
    ...part(of("not_played"), "yet to play", "yet to play"),
    ...part(of("not_started"), "before his first season", "before their first season"),
    ...part(of("no_link"), "with no Sleeper link", "with no Sleeper link"),
  ];
  const classes = [...new Set(comps.map((c) => c.nfl.classYear))].sort((a, b) => a - b).map((y) => {
    let started = 0, lastWeek = 0;
    for (let k = 0; k < REPORT_YEARS; k++) {
      const pool = pools.get(y + k);
      if (pool && pool.lastWeek > 0) { started = k + 1; lastWeek = pool.lastWeek; }
    }
    const over = lastWeek >= SEASON_WEEKS;
    if (started === 0) return `the ${y} class hasn't played yet`;
    if (started === REPORT_YEARS && over) return `the ${y} class is final`;
    return `the ${y} class is in year ${started} of ${REPORT_YEARS} (${over ? "season over" : `through week ${lastWeek}`})`;
  });
  const allFinal = comps.every((c) => c.nfl.final);
  const head = comps.length === 1 ? `The only one: ${comps[0].name} (${nflMarkText(comps[0].nfl)}).` : `Of these ${comps.length}: ${parts.join(", ")}.`;
  return `${head} ${allFinal ? "Final" : "Provisional until a class's third season is over"}: ${listed(classes)}.`;
}
