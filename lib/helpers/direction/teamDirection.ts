// ============================================================
// Direction, rebuilt (stage 20 of the 2026-11-30 Trade Finder rework plan;
// the user's D1–D12 answers, 12/01). Pure: one league in, every team's read
// out. The inputs are built in ./horizons.ts and ./leagueDirection.ts.
// ============================================================
//   three seasons   the season in play, the next one and the one after. Each
//                   team's strength in a season is its lineup's expected
//                   points a week from the projection model (rest of season
//                   week by week, next season, the fitted later-season
//                   ratios), every player's chance to play counted and the
//                   bench filling in for a starter who is out (since
//                   2026-12-13: ./horizons.ts teamStrength), plus what its
//                   picks should add by then (./pickSlots.ts)
//   title odds      the season in play: the Simulator's. Later seasons (and a
//                   league never simulated): the share a team's lineup
//                   strength projects to, on the Simulator's own scale
//                   (models/direction.json `beta`, scripts/model/fit-direction.ts),
//                   flatter the further out the season is
//   a real shot     at or over the bar (TITLE_BAR × an even share: 10% of 12
//                   teams) AND at least half the favorite's odds. Over the bar
//                   but under half the favorite = chasing (the user's D2 / D3:
//                   18% behind a 64% favorite isn't 18% next to 22% and 24%)
//   labels          Dynasty / Contender / Last Run (a shot this season, by how
//                   long it lasts: three seasons on a core that isn't old,
//                   two, or only this one), Rising (no shot now, one next season;
//                   or, since 2026-12-05, in next season's top half on a core
//                   that isn't old: MIX_TIE),
//                   Fringe (in the playoff mix, no shot now or next season),
//                   Rebuilding / Stuck (out of the mix, with or without assets)
//   lane            push, retool (chasing: stay in it, get younger, no
//                   overpaying), build (Rising: buy for next season), sell
//   weights         how much each of the three seasons counts when a trade is
//                   judged for this team (D5)
// Stage 19 measured why: in completed trades the side taking picks had the
// lower playoff odds 87% of the time and the lower total roster value 55%, so
// the read starts from odds and this season's strength, not from roster value.
// ============================================================

import { ordinal } from "../math";

export const DIRECTION_LABELS = ["Dynasty", "Contender", "Last Run", "Rising", "Fringe", "Rebuilding", "Stuck"] as const;
export type DirectionLabel = (typeof DIRECTION_LABELS)[number];
export type DirectionLane = "push" | "retool" | "build" | "sell";
export type ContendStatus = "real" | "chasing" | "none";

/** The fitted numbers (models/direction.json, scripts/model/fit-direction.ts). */
export interface DirectionModel {
  builtAt: string;
  /** Title share ∝ e^(beta × (lineup strength ÷ the league's average − 1)). `now`: a season at its projected
   *  strengths, the Simulator's own scale (a league with no saved simulation). `next`: one, two and three seasons
   *  out, flatter each season because less is settled. */
  beta: { now: number; next: [number, number, number] };
  /** How far a team's lineup strength lands from its projection, as a share of it (one standard deviation): over the
   *  rest of a season under way, and one, two and three seasons out. Sets how wide a future pick's slot range is. */
  tau: { ros: number; next: [number, number, number] };
  /** By overall rookie-draft pick (1 = the 1.01): points a week above a replacement starter in his first, second and
   *  third seasons, averaged over who goes there. */
  slotCurve: { par: [number, number, number] }[];
  notes?: Record<string, unknown>;
}

/** A real title shot starts at this many even shares (1.2 × 100 ÷ 12 teams = 10%). */
export const TITLE_BAR = 1.2;
/** …and needs at least this share of the favorite's odds. */
export const FAVORITE_SHARE = 0.5;
/** Playoff odds from which a team is "in the mix" (no saved simulation: the top half by this season's strength). */
export const MIX_PLAYOFF_ODDS = 35;
/** An old core: this share of this season's lineup points comes from fading players (D4). The lean sent with D4 was
 *  40%; measured on 1,120 teams the middle team is at 41%, so the line sits at half (about the oldest 3 in 10). */
export const OLD_CORE_SHARE = 0.5;
/** A fading player: the later of two full seasons projects under this share of the earlier (horizons.ts isFading). */
export const FADE_RATIO = 0.8;
/** Slim playoff odds (D8): under SLIM_ODDS from week SLIM_FROM_WEEK, under OUT_ODDS in any week. */
export const SLIM_ODDS = 15;
export const SLIM_FROM_WEEK = 9;
export const OUT_ODDS = 5;
/** How owners have traded by playoff odds that week: at or over LIKELY_BUYER_ODDS the team took the picks in under a
 *  third of its pick-for-player trades, under LIKELY_SELLER_ODDS in over two thirds (direction-measure.ts). */
export const LIKELY_BUYER_ODDS = 60;
export const LIKELY_SELLER_ODDS = 15;
/** A team is read as tanking from this many behavior tells (./tankRead.ts). */
export const TANK_TELLS = 2;
/**
 * Close to competing (the user, 2026-12-05: "I usually want to try to be competing after one or max two years of
 * rebuilding that doesn't mean full competing it just means close at least get up to that fringe or rising level.
 * I'm like fifth or six in the league with a young roster"). A team with no shot this season that projects in the
 * top half of the league next season by lineup strength, or within MIX_TIE of the last team in it, on a core that
 * isn't old, is Rising (built for next season), not a seller. Measured that day on the user's 36 leagues: 8 teams read
 * "sell for 2028" stood 3rd to 7th next season, six of them first or second in market value (Easy Company: 7th at
 * 118.0 points a week with the 4th at 120.2, 2nd in market value, 9% of its points from fading players).
 */
export const MIX_TIE = 0.01;
/** The user is leaving the league when the season in play ends: only that season counts (applyLeaving). */
export const LEAVING_WEIGHTS: readonly [number, number, number] = [100, 0, 0];

/** How much each of the three seasons counts (D5, percent). */
export const YEAR_WEIGHTS: Readonly<Record<DirectionLabel, readonly [number, number, number]>> = {
  "Last Run": [70, 20, 10],
  Contender: [50, 30, 20],
  Dynasty: [40, 35, 25],
  Rising: [25, 45, 30],
  Fringe: [10, 30, 60],
  Rebuilding: [10, 30, 60],
  Stuck: [10, 30, 60],
};
/** A chasing team: between Dynasty and Rising (it may give up a few title points to get younger). */
export const CHASING_WEIGHTS: readonly [number, number, number] = [35, 40, 25];
/** A lane the user set by hand (the "I disagree" tap) or a team read as tanking. */
export const LANE_WEIGHTS: Readonly<Record<DirectionLane, readonly [number, number, number]>> = {
  push: YEAR_WEIGHTS.Contender,
  retool: CHASING_WEIGHTS,
  build: YEAR_WEIGHTS.Rising,
  sell: YEAR_WEIGHTS.Rebuilding,
};

export const LANE_LABEL: Readonly<Record<DirectionLane, string>> = {
  push: "Push",
  retool: "Retool",
  build: "Build",
  sell: "Sell",
};
export const LANE_NOTE: Readonly<Record<DirectionLane, string>> = {
  push: "Buy points for this season.",
  retool: "Stay in it and get younger. No overpaying for this season.",
  build: "Buy for next season. This season's points aren't worth paying for.",
  sell: "Sell this season's points for players and picks that help later.",
};

export interface DirectionTeamInput {
  rosterId: number;
  /** Lineup points a week in each of the three seasons from its players, and what its picks should add. */
  players: readonly [number, number, number];
  picks: readonly [number, number, number];
  /** The Simulator's odds for the season in play, percent (null = no saved simulation). */
  odds: { playoff: number; title: number } | null;
  /** Share of this season's lineup points from fading players, and their names (most points first). */
  oldShare: number;
  fading: readonly string[];
  /** Market value of everything it holds (players and picks). */
  marketValue: number;
  /** Behavior tells (./tankRead.ts). */
  tells?: readonly string[];
}

export interface DirectionLeagueInput {
  /** The season in play: the first of the three. */
  season: number;
  /** The NFL week (0 = no season under way: nothing is slim). */
  week: number;
  teams: readonly DirectionTeamInput[];
  /** The title-share scale for each of the three seasons (the first is read only without the Simulator's odds). */
  betas: readonly [number, number, number];
}

export interface DirectionYear {
  season: number;
  /** Lineup points a week: players + picks. */
  strength: number;
  fromPlayers: number;
  fromPicks: number;
  /** 1 = the league's strongest lineup that season. */
  rank: number;
  /** Title odds, percent: the Simulator's ("sim") or the share the lineup projects to ("projected"). */
  title: number;
  titleSource: "sim" | "projected";
  /** The best title odds in the league that season. */
  favoriteTitle: number;
  status: ContendStatus;
}

export interface TeamDirection {
  rosterId: number;
  /** Teams in the league. */
  n: number;
  label: DirectionLabel;
  /** Over the bar this season but under half the favorite's odds. */
  chasing: boolean;
  lane: DirectionLane;
  /** This season's points are worth nothing to this team, or less (a worse record is a better draft slot). */
  tank: boolean;
  /** The season the team is built for. A rebuild's is never later than the last of the three seasons (the user,
   *  2026-12-05: one or at most two years of rebuilding; "assuming that some leagues cannot compete until 2029 is a
   *  little far off"), so `targetOpen` ("2028 or later") is no longer set by the read: it stays for saved snapshots
   *  and for callers that pin a direction by hand. */
  targetYear: number;
  targetOpen: boolean;
  /** Rising on the playoff mix, not on a title shot: no real shot next season yet, but in the top half of the league
   *  by lineup strength (MIX_TIE) on a core that isn't old. */
  close?: boolean;
  /** The user is leaving the league when the season in play ends (applyLeaving): nothing after it counts. */
  leaving?: boolean;
  /** How much each of the three seasons counts, percent. */
  weights: readonly [number, number, number];
  years: [DirectionYear, DirectionYear, DirectionYear];
  playoffOdds: number | null;
  inMix: boolean;
  /** Playoff odds are slim for the week (D8). */
  slim: boolean;
  oldShare: number;
  oldCore: boolean;
  /** 1 = the most market value (players and picks). */
  marketRank: number;
  /** How an owner in this spot has traded (stage 20's check on completed trades: who took the picks, by playoff odds
   *  that week). Not the lane: the lane is what the team should do by the user's rules, and most owners of a Fringe
   *  team keep buying. The owner profiles (the rework's stage 22) refine it per owner. */
  likely: "buyer" | "seller" | "either";
  /** Read as tanking from its behavior, whatever the odds say. */
  tanking: boolean;
  tells: readonly string[];
  /** One line on what the team is. */
  headline: string;
  /** What to do, most important first. */
  actions: string[];
  /** Why the app chose this (D9: shown before the user can disagree). */
  why: string[];
  /** Set when the user chose the lane by hand: the lane the app would have picked. */
  override?: { autoLane: DirectionLane; until: string | null };
}

/** Each team's share of the title, percent, from lineup strengths alone. */
export function projectedTitleShares(strengths: readonly number[], beta: number): number[] {
  const live = strengths.filter((s) => s > 0);
  const mean = live.length ? live.reduce((a, b) => a + b, 0) / live.length : 0;
  if (!(mean > 0)) return strengths.map(() => (strengths.length ? 100 / strengths.length : 0));
  const e = strengths.map((s) => Math.exp(beta * (s / mean - 1)));
  const total = e.reduce((a, b) => a + b, 0);
  return e.map((v) => (100 * v) / total);
}

/** The bar for a real title shot, percent, in a league of n. */
export const titleBar = (n: number): number => (TITLE_BAR * 100) / Math.max(1, n);

export function contendStatus(title: number, favoriteTitle: number, n: number): ContendStatus {
  if (title < titleBar(n)) return "none";
  return title >= FAVORITE_SHARE * favoriteTitle ? "real" : "chasing";
}

/** Slim playoff odds for the week (D8). */
export const isSlim = (playoffOdds: number | null, week: number): boolean =>
  playoffOdds != null && week >= 1 && (playoffOdds < OUT_ODDS || (week >= SLIM_FROM_WEEK && playoffOdds < SLIM_ODDS));

const rankOf = (values: readonly number[]): number[] => {
  const order = values.map((v, i) => ({ v, i })).sort((a, b) => b.v - a.v || a.i - b.i);
  const out = new Array<number>(values.length).fill(0);
  order.forEach((o, k) => { out[o.i] = k + 1; });
  return out;
};

const pctText = (x: number): string => (x >= 10 || x === 0 ? `${Math.round(x)}%` : `${Math.round(x * 10) / 10}%`);
const nameList = (names: readonly string[], max = 3): string =>
  names.length <= max ? names.join(", ") : `${names.slice(0, max).join(", ")} and ${names.length - max} more`;

function laneOf(label: DirectionLabel, chasing: boolean): DirectionLane {
  if (label === "Rising") return "build";
  if (label === "Fringe" || label === "Rebuilding" || label === "Stuck") return "sell";
  return chasing ? "retool" : "push";
}

function headlineOf(label: DirectionLabel, chasing: boolean, oldCore: boolean, close = false): string {
  if (label === "Rising" && close) return "No real title shot this season, but in the top half of the league next season on a core that isn't old: a piece or two from contending.";
  if (chasing) return "Good enough to be in it, but the favorite is far ahead. Stay competitive and get younger; don't pay up for this season.";
  switch (label) {
    case "Dynasty": return "A real title shot now and for the next two seasons.";
    case "Contender": return "A real title shot this season, with a window of two or three years.";
    case "Last Run": return "A real title shot this season and none projected next season. This is the year.";
    case "Rising": return "No real title shot this season, but a contender next season.";
    case "Fringe": return oldCore
      ? "In the playoff mix with no real title shot, on an aging core. Tear it down while the pieces still have value."
      : "In the playoff mix with no real title shot, now or next season. Sell this season's points and get younger.";
    case "Rebuilding": return "Out of the mix, with the players and picks to come back.";
    case "Stuck": return "Out of the mix and short on assets. Take every chance to add picks and young upside.";
  }
}

function actionsOf(label: DirectionLabel, lane: DirectionLane, targetText: string, tank: boolean): string[] {
  if (lane === "retool") return [
    "Swap fading starters for younger ones, even at a small cost in title odds",
    "Don't pay over market for this season's points",
    "Keep your picks unless the return also helps next season",
  ];
  if (lane === "build") return [
    `Buy players who will be at their best in ${targetText}`,
    "Don't pay for this season's points",
    "Move picks only for players who start for you next season",
  ];
  if (lane === "sell") {
    const out = label === "Stuck"
      ? ["Sell every producer for picks and young upside", "Take quantity: more picks, more shots"]
      : label === "Fringe"
        ? ["Sell fading starters now, while they still score", `Take picks and players who will be good in ${targetText}`]
        : [`Keep the players who will be good in ${targetText}; sell the rest of this season's points`, "Take picks and young players over veterans"];
    if (tank) out.push("Fewer points this season means a better draft slot");
    return out;
  }
  if (label === "Last Run") return ["Turn picks and young bench pieces into points this season", "Don't sell anyone who starts for you"];
  if (label === "Dynasty") return ["Buy a difference-maker at your weakest lineup spot", "Pay with depth and later picks, not the young core"];
  return ["Turn spare picks and bench value into weekly points", "Keep the players who carry next season too"];
}

/**
 * Every team's direction. Title odds for the season in play are the Simulator's when every team has them, else the
 * projected share.
 */
export function classifyLeague(input: DirectionLeagueInput): Map<number, TeamDirection> {
  const teams = input.teams;
  const n = teams.length;
  const out = new Map<number, TeamDirection>();
  if (n === 0) return out;
  const hasSim = teams.every((t) => t.odds != null);
  const seasons: [number, number, number] = [input.season, input.season + 1, input.season + 2];

  // Per season: strength, rank, title odds, the favorite.
  const perYear = [0, 1, 2].map((k) => {
    const strength = teams.map((t) => t.players[k] + t.picks[k]);
    const title = k === 0 && hasSim ? teams.map((t) => t.odds!.title) : projectedTitleShares(strength, input.betas[k]);
    return { strength, rank: rankOf(strength), title, favorite: Math.max(...title), source: (k === 0 && hasSim ? "sim" : "projected") as "sim" | "projected" };
  });
  const marketRank = rankOf(teams.map((t) => t.marketValue));
  // Next season's playoff mix: the top half by lineup strength, and anyone within MIX_TIE of its last team.
  const half = Math.ceil(n / 2);
  const mixLine = (1 - MIX_TIE) * ([...perYear[1].strength].sort((a, b) => b - a)[half - 1] ?? 0);
  const favoriteIndex = perYear[0].title.indexOf(perYear[0].favorite);
  const favorite = teams[favoriteIndex];
  const favoriteLasts = contendStatus(perYear[1].title[favoriteIndex], perYear[1].favorite, n) !== "none" && favorite.oldShare < OLD_CORE_SHARE;

  teams.forEach((t, i) => {
    const years = [0, 1, 2].map((k): DirectionYear => ({
      season: seasons[k],
      strength: perYear[k].strength[i], fromPlayers: t.players[k], fromPicks: t.picks[k],
      rank: perYear[k].rank[i],
      title: perYear[k].title[i], titleSource: perYear[k].source, favoriteTitle: perYear[k].favorite,
      status: contendStatus(perYear[k].title[i], perYear[k].favorite, n),
    })) as [DirectionYear, DirectionYear, DirectionYear];
    const [y1, y2, y3] = years;
    const playoffOdds = t.odds ? t.odds.playoff : null;
    const slim = isSlim(playoffOdds, input.week);
    const oldCore = t.oldShare >= OLD_CORE_SHARE;
    // A team whose season is over in all but name has no shot this season, whatever a stale title number says.
    const now: ContendStatus = slim ? "none" : y1.status;
    const inMix = !slim && (playoffOdds != null ? playoffOdds >= MIX_PLAYOFF_ODDS : y1.rank <= Math.ceil(n / 2));
    // Stuck = the bottom third in market value AND the bottom half two seasons out.
    const goodAssets = y3.rank <= Math.ceil(n / 2) || marketRank[i] <= Math.ceil((2 * n) / 3);

    // Close: no title shot next season yet, but in its playoff mix on a core that isn't old.
    const close = now === "none" && y2.status === "none" && !oldCore && y2.strength > 0 && (y2.rank <= half || y2.strength >= mixLine);
    let label: DirectionLabel;
    if (now !== "none") {
      // By how long the window lasts: three seasons on a core that isn't old, two, or this one.
      const lasts = y2.status !== "none";
      if (lasts && y3.status !== "none" && !oldCore) label = "Dynasty";
      else label = lasts ? "Contender" : "Last Run";
    } else if (y2.status !== "none" || close) label = "Rising";
    else if (inMix) label = "Fringe";
    else label = goodAssets ? "Rebuilding" : "Stuck";

    const chasing = now === "chasing";
    const tells = t.tells ?? [];
    const tanking = tells.length >= TANK_TELLS && now !== "real";
    const lane: DirectionLane = tanking ? "sell" : laneOf(label, chasing);
    const tank = lane === "sell" || (lane === "build" && slim);
    const likely: TeamDirection["likely"] = tanking ? "seller"
      : playoffOdds != null ? (playoffOdds >= LIKELY_BUYER_ODDS ? "buyer" : playoffOdds < LIKELY_SELLER_ODDS ? "seller" : "either")
        : y1.rank <= Math.ceil(n / 3) ? "buyer" : y1.rank > Math.ceil((2 * n) / 3) ? "seller" : "either";
    const weights = tanking ? LANE_WEIGHTS.sell : chasing ? CHASING_WEIGHTS : YEAR_WEIGHTS[label];

    // The season it is built for. A rebuild's is the last of the three at the latest, shot in sight or not (the
    // user's "one or max two years of rebuilding"): a pick that drafts after it is past the window.
    let targetYear = y1.season;
    const targetOpen = false;
    if (lane === "build") targetYear = y2.season;
    else if (lane === "sell") targetYear = y2.status !== "none" ? y2.season : y3.season;
    const targetText = String(targetYear);

    // Why (D9).
    const why: string[] = [];
    const isFavorite = i === favoriteIndex;
    if (y1.titleSource === "sim") {
      const odds = `Title odds ${pctText(y1.title)}`;
      if (slim) why.push(`Playoff odds ${pctText(playoffOdds ?? 0)} in week ${input.week}: this season is all but over.`);
      else if (y1.status === "real") why.push(isFavorite ? `${odds}: the league's favorite.` : `${odds}, with the favorite at ${pctText(y1.favoriteTitle)}: a real shot.`);
      else if (y1.status === "chasing") why.push(`${odds} against a favorite at ${pctText(y1.favoriteTitle)}: under half of it, so chasing, not contending.`);
      else why.push(`${odds} (playoffs ${pctText(playoffOdds ?? 0)}): no real title shot this season. The bar is ${pctText(titleBar(n))} and half the favorite's ${pctText(y1.favoriteTitle)}.`);
    } else {
      why.push(`No saved simulation for this league, so this season is read from lineup strength: ${ordinal(y1.rank)} of ${n} (a ${pctText(y1.title)} title share).`);
    }
    why.push(`Next season: ${ordinal(y2.rank)} of ${n} in projected lineup strength (${pctText(y2.title)} title share; the best is ${pctText(y2.favoriteTitle)}).`);
    if (close && label === "Rising") why.push(`That is the top half of the league without a real title shot yet (the bar is ${pctText(titleBar(n))}), on a core that isn't old: read as one season from competing, not as a seller.`);
    why.push(`${y3.season}: ${ordinal(y3.rank)} of ${n}${y3.fromPicks >= 1 ? `, with ${y3.fromPicks.toFixed(1)} points a week expected from picks` : ""}.`);
    if (oldCore || t.oldShare >= 0.25) {
      why.push(`${Math.round(t.oldShare * 100)}% of this season's lineup points come from players the model has fading within two seasons${t.fading.length ? ` (${nameList(t.fading)})` : ""}.`);
    }
    if (chasing) {
      why.push(favoriteLasts
        ? "The favorite is built to last (a contender next season too, on a core that isn't old): plan around it."
        : "The favorite's edge shouldn't last (an old core, or no shot next season): its window closes before yours has to.");
    }
    if ((label === "Rebuilding" || label === "Stuck") && !slim) {
      why.push(label === "Rebuilding"
        ? `Assets to come back with: ${ordinal(marketRank[i])} of ${n} in market value.`
        : `Short on assets: ${ordinal(marketRank[i])} of ${n} in market value and ${ordinal(y3.rank)} in ${y3.season}.`);
    }
    if (tanking) why.push(`Behaving like a tanking team: ${tells.join("; ")}.`);
    else if (tells.length) why.push(`One tanking tell: ${tells[0]}.`);
    if (tank && input.week >= 1) why.push("The draft order is reverse Max PF, so points this season cost draft position.");

    out.set(t.rosterId, {
      rosterId: t.rosterId, n, label, chasing, lane, tank, targetYear, targetOpen, ...(close && label === "Rising" ? { close: true } : {}), weights, years,
      playoffOdds, inMix, slim, oldShare: t.oldShare, oldCore, marketRank: marketRank[i], likely, tanking, tells,
      headline: tanking && laneOf(label, chasing) !== "sell"
        ? "The roster says one thing and the owner's moves say another: treated as a seller."
        : headlineOf(label, chasing, oldCore, close),
      actions: actionsOf(label, lane, targetText, tank),
      why,
    });
  });
  return out;
}

/** The user's own call on a league (the "I disagree" tap): the lane and everything that follows from it. */
export function applyLaneOverride(d: TeamDirection, lane: DirectionLane, until: string | null): TeamDirection {
  if (lane === d.lane && !d.override) return d;
  const [y1, y2, y3] = d.years;
  const tank = lane === "sell" || (lane === "build" && d.slim);
  let targetYear = y1.season;
  const targetOpen = false;
  if (lane === "build") targetYear = y2.season;
  else if (lane === "sell") targetYear = y2.status !== "none" ? y2.season : y3.season;
  const targetText = String(targetYear);
  const label: DirectionLabel = d.label;
  return {
    ...d, lane, tank, targetYear, targetOpen,
    weights: LANE_WEIGHTS[lane],
    actions: actionsOf(lane === "sell" && !["Fringe", "Rebuilding", "Stuck"].includes(label) ? "Rebuilding" : lane === "push" && ["Rising", "Fringe", "Rebuilding", "Stuck"].includes(label) ? "Contender" : label, lane, targetText, tank),
    override: { autoLane: d.override?.autoLane ?? d.lane, until },
  };
}

/** The Management screen's plan for a league that means the user is gone when the season ends. */
export const isLeaving = (commitment: string | null | undefined): boolean => commitment === "leaving";

/**
 * A league the user is leaving when the season in play ends (the Management screen's "Leaving at season's end"; the
 * user, 2026-12-05: "I also need a trade finder to be able to realize when I'm gonna be leaving the league so it does
 * not have trades tailored to picks and future ... I wanna compete right that year because I'm gonna be gone so there
 * is no future"). Only the season in play counts: the lane is Push whatever the roster reads as, nothing later is
 * weighed, a worse record buys nothing (the draft slot is the next owner's), and no pick is taken back as a main
 * piece (tradeBoard.ts winsSoon). It wins over a lane set by hand: that call was about a future this team no longer
 * has. When the season is already over for the team (`slim`), no trade helps and the Finder builds none
 * (tradeBoard.ts `seasonOver`). On the day it was written the user had 11 leagues marked Leaving; their boards sold
 * for 2028 in nine and built for 2027 in two.
 */
export function applyLeaving(d: TeamDirection): TeamDirection {
  if (d.leaving) return d;
  const [y1] = d.years;
  const why = [
    `You marked this league Leaving: after ${y1.season} this team is someone else's, so only ${y1.season} counts. Change the plan on the Management screen if you are staying.`,
    ...d.why.filter((line) => !line.startsWith("The draft order is reverse Max PF")),
  ];
  return {
    ...d, leaving: true, lane: "push", tank: false, targetYear: y1.season, targetOpen: false, close: undefined,
    weights: LEAVING_WEIGHTS,
    headline: d.slim
      ? `You are leaving this league and ${y1.season} is all but over for this team: no trade helps you here.`
      : `You are leaving this league after ${y1.season}: this is the only season that counts.`,
    actions: d.slim
      ? ["Nothing to trade for: the picks and young players would be the next owner's"]
      : ["Turn picks and young players into points this season", "Take no pick back as a main piece: you won't be here to use it", "Don't pay league dues ahead for a pick you give"],
    why,
  };
}

/** Leaving, and the season in play is all but over for the team: there is nothing left to trade for. */
export const seasonOver = (d: Pick<TeamDirection, "leaving" | "slim"> | null | undefined): boolean => !!d?.leaving && !!d.slim;

// ── Display ──────────────────────────────────────────────────

/** Best-to-worst order for sorting and tallies. */
export const DIRECTION_ORDER: Readonly<Record<DirectionLabel, number>> = {
  Dynasty: 0, Contender: 1, "Last Run": 2, Rising: 3, Fringe: 4, Rebuilding: 5, Stuck: 6,
};

/** Directions are neutral outline chips (site revamp R0 / R2): no colour of their own. */
const DIRECTION_CHIP = "text-ink-2 bg-transparent border-line-strong";
const LABEL_COLOR: Readonly<Record<DirectionLabel, string>> = {
  Dynasty: DIRECTION_CHIP,
  Contender: DIRECTION_CHIP,
  "Last Run": DIRECTION_CHIP,
  Rising: DIRECTION_CHIP,
  Fringe: DIRECTION_CHIP,
  Rebuilding: DIRECTION_CHIP,
  Stuck: DIRECTION_CHIP,
};
export const directionColor = (label: DirectionLabel): string => LABEL_COLOR[label];

/** The label as shown: "Contender · chasing". */
export const directionText = (d: Pick<TeamDirection, "label" | "chasing">): string => (d.chasing ? `${d.label} · chasing` : d.label);

/** One short line for a table cell: the lane and the season it aims at. */
export function directionShort(d: Pick<TeamDirection, "lane" | "targetYear" | "targetOpen" | "tank" | "override" | "leaving">): string {
  if (d.leaving) return `${LANE_LABEL[d.lane]} (leaving after ${d.targetYear})`;
  const target = d.lane === "push" || d.lane === "retool" ? "" : ` for ${d.targetYear}${d.targetOpen ? "+" : ""}`;
  return `${LANE_LABEL[d.lane]}${target}${d.override ? " (your call)" : ""}`;
}

// ── The old Finder, until it is replaced (the rework's stage 25) ──

/**
 * The old bucket the old Trade Finder's gates read for the user's own team, from the new lane, so the board it builds
 * follows the direction shown above it. Opponents inside the old pipeline keep the old read until the new generator
 * (stage 24) replaces it. Delete with the old Finder.
 */
export function legacyBucket(d: Pick<TeamDirection, "label" | "lane">):
  "Elite" | "True Contender" | "Window Closing" | "Fading Contender" | "Rebuilder" | "Stranded" | "Hopeless" {
  switch (d.lane) {
    case "sell": return d.label === "Stuck" ? "Hopeless" : d.label === "Rebuilding" ? "Rebuilder" : "Stranded";
    case "build": return "Rebuilder";
    case "retool": return "Fading Contender";
    case "push": return d.label === "Dynasty" ? "Elite" : d.label === "Last Run" ? "Window Closing" : "True Contender";
  }
}
