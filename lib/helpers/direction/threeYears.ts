// ============================================================
// Three years out, the numbers (stage W6 of the 2026-12-12 competitor sweep;
// the user's answer: every team year by year, his window in each league, the
// year split of an offer, his roster's age picture). Pure and client-safe.
// Read on the League page (Outlook → Three years out) and All leagues (the
// Window column and the line over it), stage W7; W8 adds an offer and a roster.
// ============================================================
//   one read     the three seasons are Direction's own (./teamDirection.ts
//                `TeamDirection.years`): the same strengths, ranks, title
//                odds and bar behind every label, lane and "why" line the
//                app already shows. Nothing here is a second opinion: with
//                no offer laid over it, every number is Direction's, to the
//                last digit (scripts/model/three-years-check.ts holds it to
//                that on live leagues).
//   stand        where the team stands in a season: a title shot (over the
//                bar and at least half the favorite), chasing (over the bar,
//                under half the favorite), in the mix (no shot: the playoff
//                mix this season, the top half of the league by lineup
//                strength in a later one, the user's "fifth or six in the
//                league with a young roster") or out
//   margin       how many points a week of lineup strength the team is over
//                the title bar that season, or short of it (under 0), every
//                other team held where it is. Read off the same curve the
//                title share comes from, so only for a season on projected
//                shares: the Simulator's odds aren't a curve
//   window       the seasons in title contention: over the bar (a shot or
//                chasing, as the labels count it), in one line that names the
//                ones spent chasing. It can't see past the third season
//   an offer     `shift` lays a trade over the league: each side's strength
//                moved season by season, and its title odds for a season on
//                the Simulator's (the value engine's guide). The change in
//                strength is Direction's own, worked out on the rosters after
//                the trade (../valueEngine/offerYears.ts): the table after is
//                the table as it would read once the trade is made.
// The lean W6 measured (2026-12-13, 49 leagues): the engine's lineups ran
// 10% to 15% over these strengths (the bench) and ordered a league the same
// in only 54% to 60% of team-seasons. Fixed the same day on the user's word
// ("direction should always count the bench, entire team basically"):
// Direction's strength is now the engine's lineup to the digit, its title
// scale and spread refit (scripts/model/fit-direction.ts).
// ============================================================

import { DIRECTION_MODEL, directionBetas, type LeagueDirections } from "./leagueDirection";
import {
  contendStatus, MIX_TIE, projectedTitleShares, titleBar, type ContendStatus, type DirectionLabel, type DirectionModel,
} from "./teamDirection";

export type YearStand = "shot" | "chasing" | "mix" | "out";

export interface YearRead {
  season: number;
  /** Lineup points a week (the bench counted), picks included, with any offer laid over it. */
  strength: number;
  /** The part of it from the picks the team holds today (an offer's change isn't split). */
  fromPicks: number;
  /** 1 = the league's strongest lineup that season. */
  rank: number;
  /** Title odds, percent: the Simulator's ("sim") or the share the lineup projects to ("projected"). */
  title: number;
  titleSource: "sim" | "projected";
  favoriteTitle: number;
  /** As Direction counts it: a season that is all but over (slim playoff odds) is no shot whatever the title number says. */
  status: ContendStatus;
  stand: YearStand;
  /** Points a week over the title bar (under 0: short of it). Null on the Simulator's odds, or with no lineups to read. */
  margin: number | null;
}

export type WindowKind = "open" | "opens" | "closed" | "leaving";

export interface TeamWindow {
  kind: WindowKind;
  /** The seasons over the bar, and those of them spent chasing (under half the favorite's odds). */
  seasons: number[];
  chasing: number[];
  /** The first of them, and the last of the unbroken run that starts there. */
  from: number | null;
  through: number | null;
  /** The run reaches the last season read: whether it goes on isn't known. */
  openEnded: boolean;
  text: string;
}

export interface TeamThreeYears {
  rosterId: number;
  /** Teams in the league. */
  n: number;
  label: DirectionLabel;
  years: [YearRead, YearRead, YearRead];
  window: TeamWindow;
}

export interface LeagueThreeYears {
  seasons: [number, number, number];
  /** "ros": the first season is the rest of the one under way. "next": the coming one. */
  mode: "ros" | "next";
  /** Where the player lines came from ("market" = the stand-in: no model save could be read). */
  source: "model" | "market";
  teams: Map<number, TeamThreeYears>;
}

/** An offer laid over one team: its strength moved in each season (points a week, on Direction's scale), and its
 *  title odds after for a season read on the Simulator's (absent or null: as they were). */
export interface ThreeYearShift {
  strength: readonly [number, number, number];
  simTitle?: number | null;
}

const inWindow = (stand: YearStand): boolean => stand === "shot" || stand === "chasing";

const seasonList = (seasons: readonly number[]): string =>
  seasons.length <= 1 ? seasons.join("") : `${seasons.slice(0, -1).join(", ")} and ${seasons[seasons.length - 1]}`;

/**
 * The window in one line, from each season's stand (three seasons, in order). "In title contention" = over the bar,
 * a shot or chasing, as the labels count it; the seasons spent chasing are named. A league the user is leaving has
 * only the season in play.
 */
export function windowOf(years: readonly Pick<YearRead, "season" | "stand">[], leaving = false): TeamWindow {
  const first = years[0].season, last = years[years.length - 1].season;
  const open = years.map((y) => inWindow(y.stand));
  if (leaving) {
    return {
      kind: "leaving", seasons: open[0] ? [first] : [], chasing: years[0].stand === "chasing" ? [first] : [],
      from: open[0] ? first : null, through: open[0] ? first : null, openEnded: false,
      text: `Leaving after ${first}: ${open[0] ? "in" : "out of"} title contention in this last season${years[0].stand === "chasing" ? " (chasing the favorite)" : ""}`,
    };
  }
  const seasons = years.filter((_, i) => open[i]).map((y) => y.season);
  if (seasons.length === 0) {
    const mix = years.filter((y) => y.stand === "mix").map((y) => y.season);
    return {
      kind: "closed", seasons, chasing: [], from: null, through: null, openEnded: false,
      text: `Out of title contention through ${last}${mix.length ? `; in the mix in ${seasonList(mix)}` : ""}`,
    };
  }
  const start = open.indexOf(true);
  let end = start;
  while (end + 1 < open.length && open[end + 1]) end++;
  const from = years[start].season, through = years[end].season;
  const later = years.slice(end + 1);
  const gap = later.filter((y) => !inWindow(y.stand)).map((y) => y.season);
  const again = later.filter((y) => inWindow(y.stand)).map((y) => y.season);
  const run = from === through ? `in ${from}` : end - start === 1 ? `in ${from} and ${through}` : `${from} through ${through}`;
  let text: string;
  if (start === 0) {
    text = gap.length === 0 ? `In title contention ${run}`
      : again.length ? `In title contention ${run}, not in ${seasonList(gap.filter((s) => s < again[0]))}, again in ${seasonList(again)}`
        : from === through ? `In title contention in ${from} only` : `In title contention ${run}, not in ${seasonList(gap)}`;
  } else {
    const before = years.slice(0, start).map((y) => y.season);
    text = gap.length === 0
      ? (start === years.length - 1 ? `Out of title contention until ${from}` : `Out of title contention in ${seasonList(before)}; in it from ${from}`)
      : `Out of title contention in ${seasonList(before)}; in it ${run}, not in ${seasonList(gap)}`;
  }
  const chasing = years.filter((y) => y.stand === "chasing").map((y) => y.season);
  if (chasing.length) text += ` (chasing the favorite in ${seasonList(chasing)})`;
  return { kind: start === 0 ? "open" : "opens", seasons, chasing, from, through, openEnded: through === last, text };
}

/**
 * How far a team's lineup is over the title bar in a season on projected shares, in points a week (under 0: short of
 * it), every other team held where it is. Null when nobody has a lineup. A team that would still be over the bar with
 * no lineup at all (a two-team league) reads its whole strength.
 */
export function marginToBar(strengths: readonly number[], index: number, beta: number): number | null {
  const n = strengths.length;
  const own = strengths[index];
  if (!(n > 0) || !(own >= 0) || !strengths.some((s) => s > 0)) return null;
  const bar = titleBar(n);
  const shareAt = (delta: number): number => {
    const moved = strengths.slice();
    moved[index] = Math.max(0, own + delta);
    return projectedTitleShares(moved, beta)[index];
  };
  const over = shareAt(0) >= bar;
  // The share rises with the team's own strength, so the bar is crossed once: between `lo` (the side it is on) and `hi`.
  let lo = 0, hi: number;
  if (over) {
    hi = own;
    if (shareAt(-hi) >= bar) return own;
  } else {
    const mean = strengths.reduce((s, v) => s + v, 0) / n;
    hi = Math.max(1, mean / 4);
    for (let i = 0; i < 12 && shareAt(hi) < bar; i++) hi *= 2;
    if (shareAt(hi) < bar) return -hi;
  }
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const stillSame = over ? shareAt(-mid) >= bar : shareAt(mid) < bar;
    if (stillSame) lo = mid; else hi = mid;
  }
  const size = (lo + hi) / 2;
  return over ? size : -size;
}

const rankOf = (values: readonly number[]): number[] => {
  const order = values.map((v, i) => ({ v, i })).sort((a, b) => b.v - a.v || a.i - b.i);
  const out = new Array<number>(values.length).fill(0);
  order.forEach((o, k) => { out[o.i] = k + 1; });
  return out;
};

/**
 * Every team's three seasons and window. With no `shift` these are Direction's own numbers; with one, the league as
 * it would stand after the offer (the two teams moved, everyone's rank, title share and bar read again).
 */
export function leagueThreeYears(
  directions: LeagueDirections, opts: { model?: DirectionModel; shift?: ReadonlyMap<number, ThreeYearShift> | null } = {},
): LeagueThreeYears {
  const betas = directionBetas(opts.model ?? DIRECTION_MODEL, directions.mode);
  const teams = [...directions.teams.values()];
  const n = teams.length;
  const season = directions.season;
  const out: LeagueThreeYears = { seasons: [season, season + 1, season + 2], mode: directions.mode, source: directions.source, teams: new Map() };
  if (n === 0) return out;
  const half = Math.ceil(n / 2);
  const shiftOf = (rosterId: number) => opts.shift?.get(rosterId) ?? null;

  const perYear = ([0, 1, 2] as const).map((k) => {
    const strength = teams.map((t) => Math.max(0, t.years[k].strength + (shiftOf(t.rosterId)?.strength[k] ?? 0)));
    const source = teams.every((t) => t.years[k].titleSource === "sim") ? "sim" as const : "projected" as const;
    const title = source === "sim"
      ? teams.map((t) => { const after = k === 0 ? shiftOf(t.rosterId)?.simTitle : null; return after != null ? after : t.years[k].title; })
      : projectedTitleShares(strength, betas[k]);
    const rank = rankOf(strength);
    // The top half, and anyone within MIX_TIE of its last team (Direction's own line for next season's mix).
    const mixLine = (1 - MIX_TIE) * ([...strength].sort((a, b) => b - a)[half - 1] ?? 0);
    return { strength, source, title, rank, favorite: Math.max(...title), mixLine };
  });

  teams.forEach((t, i) => {
    const years = ([0, 1, 2] as const).map((k): YearRead => {
      const y = perYear[k];
      const status: ContendStatus = k === 0 && t.slim ? "none" : contendStatus(y.title[i], y.favorite, n);
      // In the mix: this season by the playoff odds where the league has them (Direction's `inMix`), else the top half.
      const mix = k === 0
        ? (t.playoffOdds != null ? t.inMix : y.rank[i] <= half)
        : y.strength[i] > 0 && (y.rank[i] <= half || y.strength[i] >= y.mixLine);
      return {
        season: season + k, strength: y.strength[i], fromPicks: t.years[k].fromPicks, rank: y.rank[i],
        title: y.title[i], titleSource: y.source, favoriteTitle: y.favorite, status,
        stand: status === "real" ? "shot" : status === "chasing" ? "chasing" : mix ? "mix" : "out",
        margin: y.source === "projected" ? marginToBar(y.strength, i, betas[k]) : null,
      };
    }) as [YearRead, YearRead, YearRead];
    out.teams.set(t.rosterId, { rosterId: t.rosterId, n, label: t.label, years, window: windowOf(years, !!t.leaving) });
  });
  return out;
}

/** A season's stand in words, for a table cell or a chip. */
export const STAND_LABEL: Readonly<Record<YearStand, string>> = { shot: "Title shot", chasing: "Chasing", mix: "In the mix", out: "Out" };

// ── For the screens (stage W7: the League page, All leagues) ──

/**
 * The window in a few characters, for a table cell: the seasons in title contention, a run written as a span
 * ("2026–28"), seasons apart with a comma ("2026, 2028"), "None" when there are none, "Leaving" in a league the user
 * is leaving (with the last season when it is in contention: "Leaving · 2026").
 */
export function windowShort(w: Pick<TeamWindow, "kind" | "seasons">): string {
  if (w.kind === "leaving") return w.seasons.length ? `Leaving · ${w.seasons[0]}` : "Leaving";
  if (w.seasons.length === 0) return "None";
  const runs: number[][] = [];
  for (const s of w.seasons) {
    const last = runs[runs.length - 1];
    if (last && s === last[last.length - 1] + 1) last.push(s); else runs.push([s]);
  }
  return runs.map((r) => (r.length === 1 ? String(r[0]) : `${r[0]}–${String(r[r.length - 1]).slice(-2)}`)).join(", ");
}

/** A sort key for a window: the earliest season in contention first, then the longest; none, then leaving, last. */
export function windowSortKey(w: Pick<TeamWindow, "kind" | "seasons">): number {
  if (w.kind === "leaving") return 2_000_000 - w.seasons.length;
  if (w.seasons.length === 0) return 1_000_000;
  return w.seasons[0] * 10 - w.seasons.length;
}

/** The margin to the title bar as a cell writes it: "+6.1" over, "−3.4" short. Null: no margin read that season. */
export function marginText(margin: number | null): string | null {
  if (margin == null || !Number.isFinite(margin)) return null;
  const r = Math.round(margin * 10) / 10;
  return r > 0 ? `+${r.toFixed(1)}` : r < 0 ? `−${Math.abs(r).toFixed(1)}` : "0.0";
}

export interface AccountSeason {
  season: number;
  /** Leagues where the user's team is in title contention that season (a shot or chasing). */
  contending: number;
  /** Of them, the ones spent chasing the favorite. */
  chasing: number;
  /** Leagues read for that season: a league the user is leaving counts only in its last season. */
  leagues: number;
}

/**
 * The user's window across the account: for each season, in how many leagues their team is in title contention
 * (stage W7: "his window in each league across the account"). Leagues are lined up by calendar season, so a league
 * read for the coming season and one still in this one fall in the right columns; a league the user is leaving is
 * counted in its last season only.
 */
export function accountWindows(reads: readonly Pick<TeamThreeYears, "years" | "window">[]): AccountSeason[] {
  const bySeason = new Map<number, AccountSeason>();
  for (const r of reads) {
    const leaving = r.window.kind === "leaving";
    r.years.forEach((y, k) => {
      if (leaving && k > 0) return;
      const row = bySeason.get(y.season) ?? { season: y.season, contending: 0, chasing: 0, leagues: 0 };
      row.leagues++;
      if (y.stand === "shot" || y.stand === "chasing") row.contending++;
      if (y.stand === "chasing") row.chasing++;
      bySeason.set(y.season, row);
    });
  }
  return [...bySeason.values()].sort((a, b) => a.season - b.season);
}
