// ============================================================
// Price timing (stage 27 of the 2026-11-30 Trade Finder rework plan): which
// way the market's price of a pick or a player has moved over the next two
// months from this point of the year, and whether that opens a window to buy
// or to sell. Pure. Fitted offline (scripts/model/fit-price-timing.ts) on
// FantasyCalc's daily values; models/priceTiming.json holds the numbers.
//
// What it is: one season of prices (2026), so an early read (the user's
// answer on V8). Every number is a move AGAINST THE MARKET (an asset's price
// next to the 200 most valuable players' added up), which is what a trade
// swaps: one asset's coming move for another's.
//
//   picks    a half-month-by-half-month price path for each kind of pick as
//            its draft comes closer: this year's class before its draft (the
//            top third of the first round apart from the rest), next year's
//            class, and the classes after it. A read on any day adds up the
//            next 60 days of that path, crossing into the new year when the
//            window does (next year's pick becomes this year's on January 1).
//   players  the average 60-day move of the players in a cell: price band ×
//            young / prime / old / rookie × the part of the year. A cell
//            counts only when 12 or more players are behind it and the move
//            is 2.5 standard errors or more from zero and at least 3%;
//            every other cell reads "no pattern".
//
// Everything is counted at `shrink` (half) wherever it changes a number the
// app ranks on: one season cannot tell a yearly pattern from that year's
// news. A measured move under `minMove` (4%) with no window open isn't read
// at all. A window is called on the move as measured, and its text names
// the season it was seen in.
// ============================================================

import timingJson from "./models/priceTiming.json";

const DAY = 86_400_000;
export const YEAR_DAYS = 365;
/** The half-month steps: the 1st and the 16th of each month, as days of a 365-day year. */
export const KNOTS: readonly number[] = (() => {
  const out: number[] = [];
  for (let m = 0; m < 12; m++) for (const d of [1, 16]) out.push(Math.round((Date.UTC(2026, m, d) - Date.UTC(2026, 0, 1)) / DAY));
  return out;
})();

export type PickClass = "this" | "next" | "later";
export type PickGroup = "r1top" | "r1" | "r2" | "r3";
export type PlayerGroup = "rookie" | "young" | "prime" | "old";
export type TimingPosition = "QB" | "RB" | "WR" | "TE";

export interface PlayerCell {
  /** Index into `tiers`, the player group, index into `phases`. */
  tier: number;
  group: PlayerGroup;
  phase: number;
  /** The mean 60-day move against the market, its standard error across players, and the players behind it. */
  mean: number;
  se: number;
  n: number;
  /** It passed the bar: the cell is read. */
  kept: boolean;
}

export interface PriceTimingModel {
  fitted: string;
  note: string;
  /** The seasons of prices behind the numbers. */
  seasons: number[];
  /** Days ahead a read looks. */
  horizon: number;
  /** How much of a measured move counts where the app ranks on it. */
  shrink: number;
  /** A measured 60-day move smaller than this is not read at all (unless a window is open): one season's half-month
   *  steps wobble by a point or two, and a board shouldn't reshuffle on that. */
  minMove?: number;
  /** A window: the price moved this much (as measured) at some point between `lookMin` and `lookMax` days ahead. */
  window: { rise: number; fall: number; lookMin: number; lookMax: number };
  /** Day of the year after which this year's class has no price: its rookie drafts are done. */
  draftDay: number;
  /** Log price change against the market over each half-month step (KNOTS), by pick class and group. */
  picks: Record<PickClass, Record<PickGroup, number[]>>;
  /** Half-month steps with no prices behind them yet (read as no change). */
  noData: number[];
  players: {
    /** Lower bounds of the price bands; a player under the first has no read. */
    tiers: number[];
    /** The first day of each part of the year. */
    phases: number[];
    phaseNames: string[];
    /** The last day of the year a 60-day window could be measured from: later days have no read. */
    lastStart: number;
    /** Young up to this age; old from the position's age on. */
    youngAge: number;
    oldAge: Record<TimingPosition, number>;
    /** Each price band's own 60-day drift, the whole year pooled: the read where no cell is kept. */
    drift: Array<{ mean: number; se: number; n: number; kept: boolean }>;
    cells: PlayerCell[];
  };
}

export const PRICE_TIMING = timingJson as unknown as PriceTimingModel;

export type TimingWindow = "buy" | "sell";

export interface TimingRead {
  /** The move expected over the next `horizon` days against the market, at `shrink` (a fraction of the price). */
  change: number;
  /** The same as it was measured. */
  raw: number;
  window: TimingWindow | null;
  /** The biggest move inside the look-ahead, as measured, and the day it was reached (UTC ms). Null with no window. */
  peak: { change: number; at: number } | null;
  /** One line for a card, or null when there is nothing to say. */
  text: string | null;
}

export const NO_TIMING: TimingRead = { change: 0, raw: 0, window: null, peak: null, text: null };

/** Day of the year (0 = January 1; December 31 of a leap year reads as 364) and the year, UTC. */
export function yearDay(at: number): { year: number; day: number } {
  const date = new Date(at);
  const year = date.getUTCFullYear();
  return { year, day: Math.min(YEAR_DAYS - 1, Math.floor((at - Date.UTC(year, 0, 1)) / DAY)) };
}

/** The half-month step a day of the year falls in, and how many days the step holds. */
export function stepOf(day: number): { index: number; length: number } {
  let index = 0;
  for (let k = 0; k < KNOTS.length; k++) if (KNOTS[k] <= day) index = k;
  return { index, length: (KNOTS[index + 1] ?? YEAR_DAYS) - KNOTS[index] };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "early March", "mid-March", "late March". */
export function partOfMonth(at: number): string {
  const date = new Date(at);
  const d = date.getUTCDate();
  return `${d <= 10 ? "early " : d <= 20 ? "mid-" : "late "}${MONTHS[date.getUTCMonth()]}`;
}

const pctText = (x: number): string => `${Math.round(Math.abs(x) * 100)}%`;
const seasonsText = (model: PriceTimingModel): string => {
  const s = model.seasons;
  return s.length === 1 ? `In ${s[0]}` : `In ${s[0]}–${s[s.length - 1]}`;
};

export interface TimingPick {
  season: number;
  round: number;
  /** Its place in the round, when known (1 = first), and the league's size. */
  slot?: number | null;
  teams?: number | null;
}

export function pickGroupOf(pick: TimingPick, cls: PickClass): PickGroup {
  if (pick.round >= 3) return "r3";
  if (pick.round === 2) return "r2";
  if (cls === "this" && pick.slot != null && pick.slot <= Math.ceil((pick.teams ?? 12) / 3)) return "r1top";
  return "r1";
}

const PICK_WORDS: Record<PickClass, Record<PickGroup, string>> = {
  this: { r1top: "top first-round picks of this year's class", r1: "first-round picks of this year's class outside the top third", r2: "second-round picks of this year's class", r3: "third- and fourth-round picks of this year's class" },
  next: { r1top: "next year's first-round picks", r1: "next year's first-round picks", r2: "next year's second-round picks", r3: "next year's third- and fourth-round picks" },
  later: { r1top: "first-round picks two or more years out", r1: "first-round picks two or more years out", r2: "second-round picks two or more years out", r3: "third- and fourth-round picks two or more years out" },
};

/** The class a pick belongs to in a calendar year: this year's draft, next year's, or later. Null = already drafted. */
export function pickClassIn(season: number, year: number): PickClass | null {
  const offset = season - year;
  return offset < 0 ? null : offset === 0 ? "this" : offset === 1 ? "next" : "later";
}

function finish(model: PriceTimingModel, at: number, cum60: number, best: { cum: number; day: number } | null, worst: { cum: number; day: number } | null, subject: string): TimingRead {
  const raw = Math.exp(cum60) - 1;
  const up = best && Math.exp(best.cum) - 1 >= model.window.rise ? best : null;
  const down = worst && Math.exp(worst.cum) - 1 <= -model.window.fall ? worst : null;
  const hit = up && down ? (Math.abs(up.cum) >= Math.abs(down.cum) ? up : down) : up ?? down;
  if (!hit) return { change: Math.abs(raw) < (model.minMove ?? 0) ? 0 : model.shrink * raw, raw, window: null, peak: null, text: null };
  const move = Math.exp(hit.cum) - 1;
  const window: TimingWindow = move > 0 ? "buy" : "sell";
  const when = at + hit.day * DAY;
  return {
    change: model.shrink * raw, raw, window, peak: { change: move, at: when },
    text: `${seasonsText(model)}, ${subject} ${move > 0 ? "rose" : "fell"} ${pctText(move)} against the market from here by ${partOfMonth(when)}`,
  };
}

/** A pick's price path from a day on: which way it moved over the next two months in the saved seasons. */
export function pickTiming(pick: TimingPick, at: number, model: PriceTimingModel = PRICE_TIMING): TimingRead {
  const start = yearDay(at);
  const first = pickClassIn(pick.season, start.year);
  if (!first || pick.round < 1 || (first === "this" && start.day >= model.draftDay)) return NO_TIMING;
  let cum = 0, cum60 = 0;
  let best: { cum: number; day: number } | null = null, worst: { cum: number; day: number } | null = null;
  for (let i = 0; i < model.window.lookMax; i++) {
    const then = yearDay(at + i * DAY);
    const cls = pickClassIn(pick.season, then.year);
    // Past its draft the pick is a player: the path ends there.
    if (!cls || (cls === "this" && then.day >= model.draftDay)) break;
    const step = stepOf(then.day);
    cum += (model.picks[cls][pickGroupOf(pick, cls)]?.[step.index] ?? 0) / step.length;
    // A pick drafted inside the window is read up to its draft.
    if (i < model.horizon) cum60 = cum;
    if (i + 1 >= model.window.lookMin) {
      if (!best || cum > best.cum) best = { cum, day: i + 1 };
      if (!worst || cum < worst.cum) worst = { cum, day: i + 1 };
    }
  }
  return finish(model, at, cum60, best, worst, PICK_WORDS[first][pickGroupOf(pick, first)]);
}

export interface TimingPlayer {
  pos: string;
  age: number | null;
  /** Sleeper's years_exp (0 = a rookie). */
  yearsExp?: number | null;
  /** The market's price of him today. */
  value: number;
}

const isTimingPosition = (pos: string): pos is TimingPosition => pos === "QB" || pos === "RB" || pos === "WR" || pos === "TE";

/** The price band a value falls in (-1 = under the first: no read). */
export function tierIndex(value: number, model: PriceTimingModel = PRICE_TIMING): number {
  let out = -1;
  model.players.tiers.forEach((from, i) => { if (value >= from) out = i; });
  return out;
}

/** The part of the year a day falls in (-1 = past the last day a window could be measured from). */
export function phaseIndex(day: number, model: PriceTimingModel = PRICE_TIMING): number {
  if (day > model.players.lastStart) return -1;
  let out = 0;
  model.players.phases.forEach((from, i) => { if (day >= from) out = i; });
  return out;
}

/**
 * Young, prime or old by age and position; a rookie from the day his class's rookie drafts are done until the year
 * ends (before that day a years_exp of 0 is last year's rookie, whom Sleeper hasn't moved up yet: he is read by age).
 */
export function playerGroupOf(player: Pick<TimingPlayer, "pos" | "age" | "yearsExp">, day: number, model: PriceTimingModel = PRICE_TIMING): PlayerGroup {
  if (player.yearsExp === 0 && day >= model.draftDay) return "rookie";
  if (player.age == null || !isTimingPosition(player.pos)) return "prime";
  if (player.age <= model.players.youngAge) return "young";
  return player.age >= model.players.oldAge[player.pos] ? "old" : "prime";
}

const GROUP_WORDS: Record<PlayerGroup, string> = { rookie: "rookies", young: "young players", prime: "players in their prime", old: "older players" };

export function playerTiming(player: TimingPlayer, at: number, model: PriceTimingModel = PRICE_TIMING): TimingRead {
  const { day } = yearDay(at);
  const tier = tierIndex(player.value, model), phase = phaseIndex(day, model);
  if (tier < 0 || phase < 0) return NO_TIMING;
  const group = playerGroupOf(player, day, model);
  const cell = model.players.cells.find((c) => c.kept && c.tier === tier && c.group === group && c.phase === phase);
  if (!cell) {
    // No pattern of its own: the price band's drift, a number only (no window, nothing to print).
    const drift = model.players.drift?.[tier];
    return drift?.kept && Math.abs(drift.mean) >= (model.minMove ?? 0)
      ? { change: model.shrink * drift.mean, raw: drift.mean, window: null, peak: null, text: null }
      : NO_TIMING;
  }
  const raw = cell.mean;
  const window: TimingWindow | null = raw >= model.window.rise ? "buy" : raw <= -model.window.fall ? "sell" : null;
  const from = model.players.tiers[tier], to = model.players.tiers[tier + 1];
  const band = to ? `priced ${from.toLocaleString("en-US")}–${to.toLocaleString("en-US")}` : `priced ${from.toLocaleString("en-US")} and up`;
  return {
    change: model.shrink * raw, raw, window,
    peak: window ? { change: raw, at: at + model.horizon * DAY } : null,
    text: `${seasonsText(model)}, ${GROUP_WORDS[group]} ${band} ${raw > 0 ? "gained" : "lost"} ${pctText(raw)} against the market over two months from ${model.players.phaseNames[phase]}`,
  };
}

/** The pieces of a trade as the timing read needs them (the value engine's assets fit). */
export type TimingAsset =
  | { kind: "pick"; season: number; round: number; market: number; slot?: { slot: number } | null }
  | { kind: "player"; pos: string; age: number | null; market: number; yearsExp?: number | null };

export function assetTiming(asset: TimingAsset, at: number, teams: number | null = null, model: PriceTimingModel = PRICE_TIMING): TimingRead {
  if (asset.kind === "pick") return pickTiming({ season: asset.season, round: asset.round, slot: asset.slot?.slot ?? null, teams }, at, model);
  return playerTiming({ pos: asset.pos, age: asset.age, yearsExp: asset.yearsExp ?? null, value: asset.market }, at, model);
}

/** What the coming price moves of a side's pieces add up to, as value: Σ price × expected move (at `shrink`). */
export function timingValue(assets: readonly TimingAsset[], at: number, teams: number | null = null, model: PriceTimingModel = PRICE_TIMING): number {
  let out = 0;
  for (const a of assets) out += a.market * assetTiming(a, at, teams, model).change;
  return out;
}

export interface WindowRun {
  /** "2028 1sts", "2027 2nds", "2027 top-third 1sts". */
  label: string;
  season: number;
  window: TimingWindow;
  /** The first and the last day the window is open (UTC ms). */
  from: number;
  to: number;
  /** The biggest move seen inside the run, as measured, and the day it was reached. */
  peak: { change: number; at: number };
  /** Open on the day the calendar was built for. */
  open: boolean;
}

const CALENDAR_STEP = 3;
/** Two stretches of the same window this few days apart read as one. */
const CALENDAR_GAP = 21;
const ROUND_WORDS = ["", "1sts", "2nds", "3rds and 4ths"];

/**
 * The pick-price calendar: every stretch of the coming year a window is open on a kind of pick, soonest first (the
 * Finder's price-windows strip). A class is named by its season, so a line reads the same all year.
 */
export function pickWindowCalendar(at: number, days: number = YEAR_DAYS, model: PriceTimingModel = PRICE_TIMING): WindowRun[] {
  const { year } = yearDay(at);
  const runsOf = (season: number, round: number, slot: number | null, label: string): WindowRun[] => {
    const out: WindowRun[] = [];
    let run: WindowRun | null = null;
    for (let i = 0; i <= days; i += CALENDAR_STEP) {
      const day = at + i * DAY;
      const read = pickTiming({ season, round, slot, teams: 12 }, day, model);
      if (run && read.window === run.window && read.peak) {
        run.to = day;
        if (Math.abs(read.peak.change) > Math.abs(run.peak.change)) run.peak = read.peak;
        continue;
      }
      if (run) { out.push(run); run = null; }
      if (read.window && read.peak) run = { label, season, window: read.window, from: day, to: day, peak: read.peak, open: i === 0 };
    }
    if (run) out.push(run);
    // The same window closing for a few days and opening again is one stretch to plan around.
    const merged: WindowRun[] = [];
    for (const r of out) {
      const last = merged[merged.length - 1];
      if (last && last.window === r.window && r.from - last.to <= CALENDAR_GAP * DAY) {
        last.to = r.to;
        if (Math.abs(r.peak.change) > Math.abs(last.peak.change)) last.peak = r.peak;
      } else merged.push(r);
    }
    return merged;
  };
  const sameRuns = (a: readonly WindowRun[], b: readonly WindowRun[]): boolean =>
    a.length === b.length && a.every((r, i) => r.window === b[i].window && r.from === b[i].from && r.to === b[i].to);
  const all: WindowRun[] = [];
  for (const season of [year, year + 1, year + 2, year + 3]) {
    const rest = runsOf(season, 1, 12, `${season} 1sts`), top = runsOf(season, 1, 1, `${season} top-third 1sts`);
    if (sameRuns(rest, top)) all.push(...rest);
    else all.push(...top, ...rest.map((r) => ({ ...r, label: `${season} 1sts outside the top third` })));
    all.push(...runsOf(season, 2, null, `${season} ${ROUND_WORDS[2]}`), ...runsOf(season, 3, null, `${season} ${ROUND_WORDS[3]}`));
  }
  return all.sort((a, b) => a.from - b.from || a.label.localeCompare(b.label));
}
