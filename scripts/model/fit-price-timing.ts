// ============================================================
// Offline: price timing (stage 27 of the 2026-11-30 Trade Finder rework
// plan; lib/helpers/priceTiming/).
// ============================================================
//   npx jiti scripts/model/fit-price-timing.ts [--no-ship]
//
// Reads FantasyCalc's saved daily values (scripts/model/priceData.ts) and
// measures, always against the market (the 200 most valuable players added
// up):
//
//   picks     the price path of each kind of pick through the year, in
//             half-month steps: this year's class before its draft (from the
//             one-for-one trades in the saved files), next year's class and
//             the classes after it (FantasyCalc's own series).
//   players   the mean 60-day move by price band × young / prime / old /
//             rookie × part of the year, one number a player per cell, kept
//             only where 12+ players stand behind it and it is 2.5 standard
//             errors and 3% or more from zero. Checked on players held out
//             of the fit (five folds).
//   and what was looked for and NOT shipped: whether a sharp move predicts
//   the next two months, what a first-round pick turns into by December,
//   whether owners pay more for their own pick back, and how players who
//   ended last season on injured reserve were priced by September.
//
// Writes lib/helpers/priceTiming/models/priceTiming.json and a report to
// .model-data/backtest/price-timing-<year>.md (git-ignored).
// One season of prices: the report says so wherever it matters. A 60-day
// window that starts in November or December ends in the next year's file,
// so players have no read from early October on until that file exists.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import {
  KNOTS, YEAR_DAYS, pickTiming, phaseIndex, playerGroupOf, tierIndex,
  type PlayerCell, type PlayerGroup, type PriceTimingModel, type TimingPosition,
} from "../../lib/helpers/priceTiming/priceTiming";
import { packageValue } from "../../lib/helpers/valueEngine/packageValue";
import { loadLeagues, loadPlayers, loadTransactions, Market, txTime } from "./finderData";
import { BACKTEST_DIR, NFLVERSE_DIR } from "./history";
import { dayOfYear, loadPriceBook } from "./priceData";

const args = process.argv.slice(2);
const noShip = args.includes("--no-ship");
const YEAR = 2026;
const DAY = 86_400_000;
const HORIZON = 60;
const SHRINK = 0.5;
/** A measured 60-day move under this, with no window open, is not read. */
const MIN_READ = 0.04;
const WINDOW = { rise: 0.1, fall: 0.08, lookMin: 30, lookMax: 75 };
/** The rookie drafts of the leagues the app follows are slow drafts in May: this year's class is priced to May 16. */
const DRAFT_DAY = dayOfYear(5, 16);
const TIERS = [500, 1000, 1800, 3000];
const PHASES = [0, dayOfYear(3, 1), dayOfYear(5, 1), dayOfYear(7, 1), dayOfYear(9, 1)];
const PHASE_NAMES = ["January and February", "March and April", "May and June", "July and August", "September and early October"];
const YOUNG_AGE = 23;
const OLD_AGE: Record<TimingPosition, number> = { QB: 31, RB: 27, WR: 28, TE: 29 };
const MIN_PLAYERS = 12, MIN_SE = 2.5, MIN_MOVE = 0.03;
const K = 1.45;

const sum = (xs: readonly number[]) => xs.reduce((s, v) => s + v, 0);
const mean = (xs: readonly number[]) => (xs.length ? sum(xs) / xs.length : NaN);
const sd = (xs: readonly number[]) => { const m = mean(xs); return Math.sqrt(mean(xs.map((x) => (x - m) ** 2))); };
const quantile = (xs: readonly number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))] : NaN; };
const median = (xs: readonly number[]) => quantile(xs, 0.5);
const pct = (x: number, digits = 1) => (Number.isFinite(x) ? `${x > 0 ? "+" : ""}${(x * 100).toFixed(digits)}%` : "–");
const table = (headers: string[], rows: Array<Array<string | number>>): string[] => [
  `| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`),
];
const clip = (x: number) => Math.max(-0.6, Math.min(1, x));
const knotName = (k: number) => { const d = new Date(Date.UTC(YEAR, 0, 1) + KNOTS[k] * DAY); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };

const book = loadPriceBook(YEAR);
const directory = loadPlayers();
const D = book.days;
const lastDay = D - 1;
const rel = (v: Float64Array, d: number) => (v[d] / book.market[d]) * book.market[0];
const out: string[] = ["# Price timing: the fitted numbers", "", `Built ${new Date().toISOString().slice(0, 10)} on FantasyCalc's ${YEAR} daily values (12-team Superflex PPR dynasty), January 1 to day ${D} of the year.`, "",
  `**One season of prices.** Nothing here can tell a pattern that comes back every year from what happened to happen in ${YEAR}. The app counts every number at ${SHRINK * 100}% where it ranks on it and names the season wherever it shows one.`, "",
  `Every move is against the market: an asset's price next to the 200 most valuable players' added up (${Math.round(book.market[0]).toLocaleString("en-US")} on January 1, ${Math.round(book.market[lastDay]).toLocaleString("en-US")} on the last day). Only assets on FantasyCalc's list the day it was saved are here: a player who fell off the list during the year is missing, so falls are understated.`, ""];

// ── Picks ────────────────────────────────────────────────────

const steps = KNOTS.length;
/** The last step with a price at both ends. */
const lastStep = KNOTS.findLastIndex((_, k) => (KNOTS[k + 1] ?? YEAR_DAYS) <= lastDay);
const noData: number[] = [];
for (let k = lastStep + 1; k < steps; k++) noData.push(k);
const draftStep = KNOTS.findLastIndex((d) => d < DRAFT_DAY);

const listed = (season: number, round: (r: number) => boolean) => book.picks.filter((p) => p.season === season && round(p.round));
const seriesSteps = (list: readonly { values: Float64Array }[]): number[] => {
  const s: number[] = [];
  for (let k = 0; k < steps; k++) {
    const a = KNOTS[k], b = KNOTS[k + 1] ?? YEAR_DAYS;
    if (k > lastStep) { s.push(0); continue; }
    const xs = list.filter((p) => p.values[a] > 0 && p.values[b] > 0).map((p) => Math.log(rel(p.values, b) / rel(p.values, a)));
    s.push(xs.length ? mean(xs) : 0);
  }
  return s;
};
const slotSteps = (keep: (round: number, slot: number) => boolean): { steps: number[]; slots: number } => {
  const keys = [...book.slotPicks.keys()].filter((key) => { const [r, s] = key.split(".").map(Number); return keep(r, s); });
  const s: number[] = [];
  for (let k = 0; k < steps; k++) {
    const a = KNOTS[k], b = KNOTS[k + 1] ?? YEAR_DAYS;
    if (k > draftStep) { s.push(0); continue; }
    const xs: number[] = [];
    for (const key of keys) { const v = book.slotPicks.get(key)!; if (v[a] > 0 && v[b] > 0) xs.push(Math.log(rel(v, b) / rel(v, a))); }
    // The middle slot: a single slot's price jumps on a day with one odd trade.
    s.push(xs.length >= 3 ? median(xs) : 0);
  }
  return { steps: s, slots: keys.length };
};
const round4 = (xs: number[]) => xs.map((x) => Math.round(x * 10000) / 10000);

const thisTop = slotSteps((r, s) => r === 1 && s <= 4), thisR1 = slotSteps((r, s) => r === 1 && s > 4);
const thisR2 = slotSteps((r) => r === 2), thisR3 = slotSteps((r) => r >= 3);
const picks: PriceTimingModel["picks"] = {
  this: { r1top: round4(thisTop.steps), r1: round4(thisR1.steps), r2: round4(thisR2.steps), r3: round4(thisR3.steps) },
  next: {
    r1top: round4(seriesSteps(listed(YEAR + 1, (r) => r === 1))), r1: round4(seriesSteps(listed(YEAR + 1, (r) => r === 1))),
    r2: round4(seriesSteps(listed(YEAR + 1, (r) => r === 2))), r3: round4(seriesSteps(listed(YEAR + 1, (r) => r >= 3))),
  },
  later: {
    r1top: round4(seriesSteps(book.picks.filter((p) => p.season >= YEAR + 2 && p.round === 1))), r1: round4(seriesSteps(book.picks.filter((p) => p.season >= YEAR + 2 && p.round === 1))),
    r2: round4(seriesSteps(book.picks.filter((p) => p.season >= YEAR + 2 && p.round === 2))), r3: round4(seriesSteps(book.picks.filter((p) => p.season >= YEAR + 2 && p.round >= 3))),
  },
};

// ── Players ──────────────────────────────────────────────────

interface Pl { name: string; pos: string; born: number; age: number | null; exp: number | null; v: Float64Array; sleeperId: string }
const players: Pl[] = [];
for (const p of book.players) {
  const info = p.sleeperId ? directory[p.sleeperId] : undefined;
  if (!info || !p.sleeperId) continue;
  const born = info.birth_date ? Date.parse(info.birth_date) : NaN;
  players.push({ name: p.name, pos: p.pos, born, age: info.age ?? null, exp: info.years_exp ?? null, v: p.values, sleeperId: p.sleeperId });
}
/** Whole years on a day of the year, the way Sleeper's `age` reads. */
const ageOn = (p: Pl, day: number): number | null =>
  Number.isFinite(p.born) ? Math.floor((book.start + day * DAY - p.born) / (365.25 * DAY)) : p.age;
/** The saved directory is this December's: a years_exp of 0 is this year's rookie; before his draft he was a prospect,
 *  not a player anyone could trade, and is left out. Everyone else is read by age (see playerGroupOf). */
const yearsExpOn = (p: Pl, day: number): number | null => (p.exp === 0 ? (day >= DRAFT_DAY ? 0 : null) : (p.exp ?? 1) > 0 ? 1 : null);

const LAST_START = lastDay - HORIZON;
const shell = { players: { tiers: TIERS, phases: PHASES, phaseNames: PHASE_NAMES, lastStart: LAST_START, youngAge: YOUNG_AGE, oldAge: OLD_AGE, drift: [], cells: [] as PlayerCell[] }, draftDay: DRAFT_DAY } as unknown as PriceTimingModel;

interface Obs { player: number; tier: number; group: PlayerGroup; phase: number; r: number; day: number; pos: string; past30: number | null }
const obs: Obs[] = [];
players.forEach((p, i) => {
  for (let t = 0; t <= LAST_START; t += 7) {
    if (!(p.v[t] > 0)) continue;
    // This year's rookies before their draft were prospects.
    if (p.exp === 0 && t < DRAFT_DAY) continue;
    const tier = tierIndex(p.v[t], shell), phase = phaseIndex(t, shell);
    if (tier < 0 || phase < 0) continue;
    const group = playerGroupOf({ pos: p.pos, age: ageOn(p, t), yearsExp: yearsExpOn(p, t) }, t, shell);
    obs.push({
      player: i, tier, group, phase, day: t, pos: p.pos, r: clip(rel(p.v, t + HORIZON) / rel(p.v, t) - 1),
      past30: t >= 30 && p.v[t - 30] > 0 ? rel(p.v, t) / rel(p.v, t - 30) - 1 : null,
    });
  }
});
const GROUPS: PlayerGroup[] = ["rookie", "young", "prime", "old"];
/**
 * The mean over every player-week, with a standard error that counts each player once: a player's weeks in a cell are
 * the same story told several times, so the error comes from how the players' own totals scatter, not the weeks'.
 * (A plain mean of players' means would let a player who fell through a price band in two weeks count as much as one
 * who sat in it all year.)
 */
function clustered(byPlayer: Map<number, number[]>): { m: number; se: number } {
  let total = 0, n = 0;
  for (const xs of byPlayer.values()) { total += sum(xs); n += xs.length; }
  if (n === 0 || byPlayer.size < 2) return { m: n ? total / n : NaN, se: Infinity };
  const m = total / n;
  let ss = 0;
  for (const xs of byPlayer.values()) ss += (sum(xs) - m * xs.length) ** 2;
  const g = byPlayer.size;
  return { m, se: Math.sqrt((g / (g - 1)) * ss) / n };
}
function fitCells(list: readonly Obs[]): PlayerCell[] {
  const cells: PlayerCell[] = [];
  for (let tier = 0; tier < TIERS.length; tier++) for (const group of GROUPS) for (let phase = 0; phase < PHASES.length; phase++) {
    const byPlayer = new Map<number, number[]>();
    for (const o of list) {
      if (o.tier !== tier || o.group !== group || o.phase !== phase) continue;
      if (!byPlayer.has(o.player)) byPlayer.set(o.player, []);
      byPlayer.get(o.player)!.push(o.r);
    }
    if (byPlayer.size === 0) continue;
    const { m, se } = clustered(byPlayer);
    cells.push({ tier, group, phase, mean: Math.round(m * 10000) / 10000, se: Math.round(se * 10000) / 10000, n: byPlayer.size, kept: byPlayer.size >= MIN_PLAYERS && Math.abs(m) >= MIN_SE * se && Math.abs(m) >= MIN_MOVE });
  }
  return cells;
}
const cells = fitCells(obs);
const cellOf = (list: readonly PlayerCell[], o: Obs) => list.find((c) => c.kept && c.tier === o.tier && c.group === o.group && c.phase === o.phase);
/** A price band's own drift: every group and part of the year pooled, one number a player. */
function fitDrift(list: readonly Obs[]): PriceTimingModel["players"]["drift"] {
  return TIERS.map((_, tier) => {
    const byPlayer = new Map<number, number[]>();
    for (const o of list) {
      if (o.tier !== tier) continue;
      if (!byPlayer.has(o.player)) byPlayer.set(o.player, []);
      byPlayer.get(o.player)!.push(o.r);
    }
    const { m, se } = clustered(byPlayer);
    return { mean: Math.round(m * 10000) / 10000, se: Math.round(se * 10000) / 10000, n: byPlayer.size, kept: byPlayer.size >= MIN_PLAYERS && Math.abs(m) >= MIN_SE * se && Math.abs(m) >= MIN_MOVE };
  });
}
const drift = fitDrift(obs);

// Held out by player: five folds, each player's cells and bands fitted without him.
let heldSq = 0, zeroSq = 0, heldN = 0;
/** [the read as measured on the other players, what his price did], where a cell gave a read. */
const heldPairs: Array<[number, number]> = [];
const heldDrift: Array<[number, number]> = [];
for (let fold = 0; fold < 5; fold++) {
  const others = obs.filter((o) => o.player % 5 !== fold);
  const fitted = fitCells(others), band = fitDrift(others);
  for (const o of obs) {
    if (o.player % 5 !== fold) continue;
    const cell = cellOf(fitted, o);
    const raw = cell ? cell.mean : band[o.tier].kept ? band[o.tier].mean : 0;
    // What the app would read: a cell, or a band's drift from the floor up.
    const read = cell || Math.abs(raw) >= MIN_READ ? raw : 0;
    heldSq += (o.r - SHRINK * read) ** 2; zeroSq += o.r ** 2; heldN++;
    if (cell) heldPairs.push([raw, o.r]);
    else if (raw !== 0) heldDrift.push([raw, o.r]);
  }
}
const heldGain = 1 - heldSq / zeroSq;
const heldSame = heldPairs.filter(([p, r]) => Math.sign(p) === Math.sign(r)).length / (heldPairs.length || 1);
const downPairs = heldPairs.filter(([p]) => p < 0), upPairs = heldPairs.filter(([p]) => p > 0);
const heldMeanWhenDown = mean(downPairs.map(([, r]) => r)), heldMeanWhenUp = mean(upPairs.map(([, r]) => r));
/** What the held-out players' prices did ÷ what the cells said: how much of a measured move held up. */
const heldShare = sum(heldPairs.map(([p, r]) => Math.sign(p) * r)) / sum(heldPairs.map(([p]) => Math.abs(p)));

const model: PriceTimingModel = {
  fitted: new Date().toISOString().slice(0, 10),
  note: "scripts/model/fit-price-timing.ts: one season of FantasyCalc daily values; every move is against the 200 most valuable players added up",
  seasons: [YEAR], horizon: HORIZON, shrink: SHRINK, minMove: MIN_READ, window: WINDOW, draftDay: DRAFT_DAY,
  picks, noData,
  players: { tiers: TIERS, phases: PHASES, phaseNames: PHASE_NAMES, lastStart: LAST_START, youngAge: YOUNG_AGE, oldAge: OLD_AGE, drift, cells },
};

// ── The report ───────────────────────────────────────────────

const index = (stepsOf: number[], from = 0, to = lastStep + 1): number[] => { const idx = [100]; for (let k = from; k < to; k++) idx.push(idx[idx.length - 1] * Math.exp(stepsOf[k])); return idx; };
const monthCols = KNOTS.map((_, k) => k).filter((k) => k % 2 === 0 && k <= lastStep + 1);
const pathRow = (label: string, stepsOf: number[], until = lastStep + 1): Array<string | number> => {
  const idx = index(stepsOf, 0, until);
  return [label, ...monthCols.map((k) => (k <= until ? idx[k].toFixed(0) : "–"))];
};
out.push("## Picks through the year", "",
  `Price next to the market, January 1 = 100. Next year's class: FantasyCalc's ${YEAR + 1} series (Early, Mid, Late and the plain round averaged). Later classes: ${YEAR + 2} and ${YEAR + 3} averaged. Half-month steps ${noData.map(knotName).join(", ")} have no prices yet and read as no change.`, "",
  ...table(["Pick", ...monthCols.map(knotName)], [
    pathRow("Next year's 1st", picks.next.r1), pathRow("Next year's 2nd", picks.next.r2), pathRow("Next year's 3rd–4th", picks.next.r3),
    pathRow("Later 1st", picks.later.r1), pathRow("Later 2nd", picks.later.r2), pathRow("Later 3rd–4th", picks.later.r3),
  ]), "",
  `This year's class before its draft, from ${book.slotTrades.toLocaleString("en-US")} one-for-one trades in the saved files (the middle slot's move each half month; ${thisTop.slots} / ${thisR1.slots} / ${thisR2.slots} / ${thisR3.slots} slots). Priced to ${knotName(draftStep + 1)}: the rookie drafts of the leagues the app follows run through May.`, "",
  ...table(["Pick", ...monthCols.filter((k) => k <= draftStep + 2).map(knotName)], [
    pathRow("This year's 1st, top third", picks.this.r1top, draftStep + 1).slice(0, monthCols.filter((k) => k <= draftStep + 2).length + 1),
    pathRow("This year's 1st, the rest", picks.this.r1, draftStep + 1).slice(0, monthCols.filter((k) => k <= draftStep + 2).length + 1),
    pathRow("This year's 2nd", picks.this.r2, draftStep + 1).slice(0, monthCols.filter((k) => k <= draftStep + 2).length + 1),
    pathRow("This year's 3rd–4th", picks.this.r3, draftStep + 1).slice(0, monthCols.filter((k) => k <= draftStep + 2).length + 1),
  ]), "");

// The 60-day read on the 1st and 16th of every month, as the app will make it (measured, before the half).
const readOn = (season: number, round: number, slot: number | null, k: number) => pickTiming({ season, round, slot, teams: 12 }, Date.UTC(YEAR, 0, 1) + KNOTS[k] * DAY, model);
const readCell = (season: number, round: number, slot: number | null, k: number): string => {
  const r = readOn(season, round, slot, k);
  return `${r.change === 0 && r.raw !== 0 ? `(${pct(r.raw, 0)})` : pct(r.raw, 0)}${r.window === "buy" ? " **B**" : r.window === "sell" ? " **S**" : ""}`;
};
out.push("## The 60-day read on each date", "",
  `What the app says of a pick on the 1st and the 16th: the measured move over the next ${HORIZON} days (a window crossing January 1 reads next year's pick as this year's from there). **B** = a buy window (up ${WINDOW.rise * 100}% or more at some point ${WINDOW.lookMin}–${WINDOW.lookMax} days out), **S** = a sell window (down ${WINDOW.fall * 100}% or more). In brackets: under ${MIN_READ * 100}% with no window open, so not read.`, "",
  ...table(["From", "This 1st top", "This 1st rest", "This 2nd", "This 3rd–4th", "Next 1st", "Next 2nd", "Next 3rd–4th", "Later 1st", "Later 2nd"],
    KNOTS.map((_, k) => [knotName(k),
      readCell(YEAR, 1, 1, k), readCell(YEAR, 1, 9, k), readCell(YEAR, 2, null, k), readCell(YEAR, 3, null, k),
      readCell(YEAR + 1, 1, null, k), readCell(YEAR + 1, 2, null, k), readCell(YEAR + 1, 3, null, k),
      readCell(YEAR + 2, 1, null, k), readCell(YEAR + 2, 2, null, k)])), "");

// How alike the series inside a group are (the only spread one season offers).
{
  const spread = (list: readonly { values: Float64Array; name: string }[], a: number, b: number) => list.map((p) => `${p.name} ${pct(rel(p.values, b) / rel(p.values, a) - 1, 0)}`).join(", ");
  out.push(`Inside a group the series agree: from ${knotName(15)} to ${knotName(19)}, ${spread(listed(YEAR + 1, (r) => r === 1), KNOTS[15], KNOTS[19])}; ${spread(book.picks.filter((p) => p.season >= YEAR + 2 && p.round === 1), KNOTS[15], KNOTS[19])}. From ${knotName(8)} to ${knotName(12)}: ${spread(listed(YEAR + 1, (r) => r === 1), KNOTS[8], KNOTS[12])}. All of them are one season's market, so the agreement says the move was market-wide, not that it comes back every year.`, "");
}

// The pick becomes a player.
{
  const rookies = players.filter((p) => p.exp === 0).sort((a, b) => b.v[dayOfYear(5, 15)] - a.v[dayOfYear(5, 15)]);
  const rows: Array<Array<string | number>> = [];
  for (const [label, from, to] of [["1.01–1.04", 0, 4], ["1.05–1.12", 4, 12], ["Round 2", 12, 24], ["Round 3", 24, 36]] as Array<[string, number, number]>) {
    // A slot with no trade that day takes its nearest day with one (two weeks either way).
    const slotAt = (key: string, day: number): number => {
      const v = book.slotPicks.get(key);
      if (!v) return 0;
      for (let off = 0; off <= 14; off++) for (const d of [day - off, day + off]) if (d >= 0 && d < D && v[d] > 0) return v[d];
      return 0;
    };
    const pickAt = (day: number) => { let s = 0; for (let i = from; i < to; i++) s += slotAt(`${Math.floor(i / 12) + 1}.${(i % 12) + 1}`, day); return s; };
    const list = rookies.slice(from, to);
    const then = sum(list.map((p) => p.v[dayOfYear(5, 15)])), sep = sum(list.map((p) => p.v[dayOfYear(9, 1)])), dec = sum(list.map((p) => p.v[lastDay]));
    const moves = list.map((p) => p.v[lastDay] / p.v[dayOfYear(5, 15)] - 1);
    const clock = pickAt(dayOfYear(5, 1));
    rows.push([label, Math.round(pickAt(dayOfYear(1, 16))), Math.round(pickAt(dayOfYear(4, 16))), Math.round(clock), Math.round(then), Math.round(sep), Math.round(dec),
      pct(dec / clock - 1, 0), `${moves.filter((x) => x >= 0.2).length} up 20%+, ${moves.filter((x) => x <= -0.2).length} down 20%+ of ${list.length}`]);
  }
  out.push("## What a pick turned into", "",
    `The ${YEAR} class: the slot picks' prices added up before the draft, then the rookies ranked in those places by price on May 15 (a stand-in for who went where), followed to September 1 and the last day. Plain prices, not against the market. One class.`, "",
    ...table(["Picks", "Jan 16", "Apr 16", "May 1", "The rookies, May 15", "Sep 1", "Last day", "Last day vs May 1 pick price", "Spread since May 15"], rows), "",
    "Not shipped as a rule: one class, and a rookie's own price is already in the market the engine reads.", "");
}

// Players.
const cellText = (c: PlayerCell | undefined) => (c ? `${c.kept ? "**" : ""}${pct(c.mean)}${c.kept ? "**" : ""} ±${(c.se * 100).toFixed(1)} (${c.n})` : "–");
out.push("## Players: the 60-day move by price band, group and part of the year", "",
  `The mean of every player-week's 60-day move in the cell (each cut off at −60% / +100%), with a standard error that counts each player once; players in brackets. **Bold** = kept: ${MIN_PLAYERS}+ players, ${MIN_SE} standard errors and ${MIN_MOVE * 100}% or more from zero. Young = ${YOUNG_AGE} or younger; old = QB ${OLD_AGE.QB}+, RB ${OLD_AGE.RB}+, WR ${OLD_AGE.WR}+, TE ${OLD_AGE.TE}+; a rookie from ${knotName(draftStep + 1)} on. The last window starts on day ${LAST_START} (${new Date(book.start + LAST_START * DAY).toISOString().slice(5, 10)}): later ones end past the saved prices.`, "");
for (let tier = 0; tier < TIERS.length; tier++) {
  out.push(`**${TIERS[tier].toLocaleString("en-US")}${TIERS[tier + 1] ? `–${TIERS[tier + 1].toLocaleString("en-US")}` : " and up"}**`, "",
    ...table(["Group", ...PHASE_NAMES], GROUPS.map((g) => [g, ...PHASES.map((_, phase) => cellText(cells.find((c) => c.tier === tier && c.group === g && c.phase === phase)))])), "");
}
const kept = cells.filter((c) => c.kept);
out.push(`${kept.length} of ${cells.length} cells kept. With ${cells.length} cells and a 2.5-standard-error bar, about ${(cells.length * 0.0124).toFixed(1)} would pass by chance alone.`, "",
  `**A price band's own drift**, every group and part of the year pooled (the same bar). Where no cell is kept, a kept band's drift would be the read, but only from ${MIN_READ * 100}% up (the floor every read has): under it the drift is a holding cost worth knowing, too small to move a trade. It never opens a window and never prints on a card.`, "",
  ...table(["Price band", "Mean 60-day move", "± standard error", "Players", "Kept"],
    drift.map((d, tier) => [`${TIERS[tier].toLocaleString("en-US")}${TIERS[tier + 1] ? `–${TIERS[tier + 1].toLocaleString("en-US")}` : " and up"}`, pct(d.mean), (d.se * 100).toFixed(1), d.n, d.kept ? (Math.abs(d.mean) >= MIN_READ ? "yes" : `passes the bar, under the ${MIN_READ * 100}% floor: not read`) : "no"])), "",
  `**Held out by player** (five folds; cells and bands fitted without a player, then read for him at ${SHRINK * 100}%): squared error ${pct(-heldGain, 2)} next to reading no move at all (${heldN.toLocaleString("en-US")} player-weeks): a read this small can't move an error that is mostly one player's own news. Where a held-out player had a cell's read (${heldPairs.length.toLocaleString("en-US")} player-weeks), his price moved the read's way ${(heldSame * 100).toFixed(0)}% of the time: mean move ${pct(heldMeanWhenDown)} after a read of down (${downPairs.length}; the cells said ${pct(mean(downPairs.map(([p]) => p)))}), ${pct(heldMeanWhenUp)} after a read of up (${upPairs.length}; the cells said ${pct(mean(upPairs.map(([p]) => p)))}). Held-out moves came to **${(heldShare * 100).toFixed(0)}%** of what the cells measured: picking the cells that clear a bar flatters them, which is half the case for counting everything at ${SHRINK * 100}%. A band's drift held up at ${heldDrift.length ? `${((100 * sum(heldDrift.map(([p, r]) => Math.sign(p) * r))) / sum(heldDrift.map(([p]) => Math.abs(p)))).toFixed(0)}%` : "–"} (${heldDrift.length.toLocaleString("en-US")} player-weeks). All of it is other players in the SAME season: it says the cells aren't one player's story, not that ${YEAR + 1} will repeat them.`, "");

// A sharp move, and what followed (not shipped).
{
  const seasonStart = dayOfYear(9, 8);
  const bins: Array<[string, number, number]> = [["down 20%+", -9, -0.2], ["down 10–20%", -0.2, -0.1], ["down 5–10%", -0.1, -0.05], ["within 5%", -0.05, 0.05], ["up 5–10%", 0.05, 0.1], ["up 10–20%", 0.1, 0.2], ["up 20%+", 0.2, 9]];
  const rows: Array<Array<string | number>> = [];
  for (const [label, keep] of [["January–August", (o: Obs) => o.day < seasonStart], ["In season", (o: Obs) => o.day >= seasonStart]] as Array<[string, (o: Obs) => boolean]>) {
    // Next to the same price band on the same day, so the band's own drift isn't read as the move's doing.
    const base = new Map<string, number[]>();
    const list = obs.filter((o) => keep(o) && o.past30 != null && o.tier >= 1);
    for (const o of list) { const key = `${o.day}|${o.tier}`; if (!base.has(key)) base.set(key, []); base.get(key)!.push(o.r); }
    rows.push([label, ...bins.map(([, lo, hi]) => {
      const xs = list.filter((o) => o.past30! >= lo && o.past30! < hi);
      const who = new Set(xs.map((o) => o.player)).size;
      return xs.length >= 15 ? `${pct(mean(xs.map((o) => o.r - mean(base.get(`${o.day}|${o.tier}`)!))))} (${xs.length}, ${who} players)` : "–";
    })]);
  }
  out.push("## After a sharp move", "",
    "A player's price move over the last 30 days, and his next 60 days next to the players in his price band on the same day (value 1,000+; player-weeks and players in brackets).", "",
    ...table(["When", ...bins.map(([n]) => n)], rows), "",
    "**Not shipped.** Nothing here clears the noise: a jump of 20% gave back about 2 points in the offseason and nothing in season, and a fall kept falling a little in season. A price move by itself doesn't open a window; the engine's own spike note (a jump the model hasn't followed) stays as it is.", "");
}

// Owners and their own picks (V6).
{
  const market = new Market();
  market.setRookiePickCurve((slot, round, day) => {
    for (const s of [Math.round(slot), Math.round(slot) - 1, Math.round(slot) + 1]) {
      const v = book.slotPicks.get(`${round}.${s}`);
      if (!v) continue;
      for (let d = Math.min(day, lastDay); d >= Math.max(0, day - 30); d--) if (v[d] > 0) return v[d];
      for (let d = Math.max(0, day); d < Math.min(D, day + 30); d++) if (v[d] > 0) return v[d];
    }
    return [0, 3000, 1500, 1000, 750][round] ?? 0;
  });
  const leagues = loadLeagues();
  interface Row { own: boolean; edge: number; round: number }
  const rows: Row[] = [];
  let moved = 0, back = 0;
  for (const [leagueId, list] of loadTransactions()) {
    const lg = leagues.get(leagueId);
    if (!lg) continue;
    for (const tx of list) {
      if (tx.type !== "trade") continue;
      for (const pk of tx.draft_picks ?? []) if (pk.round <= 2) { moved++; if (Number(pk.owner_id) === Number(pk.roster_id)) back++; }
      if ((tx.roster_ids ?? []).length !== 2 || !(tx.draft_picks ?? []).length) continue;
      const at = txTime(tx) - 1000;
      const owned = lg.picksAt(at);
      const side = (rid: number): number[] => {
        const values: number[] = [];
        for (const [pid, to] of Object.entries(tx.adds ?? {})) if (Number(to) === rid) values.push(directory[pid] ? market.dyn(pid, at) : 0);
        for (const pk of tx.draft_picks ?? []) {
          if (Number(pk.owner_id) !== rid) continue;
          const slotText = owned.find((o) => o.season === String(pk.season) && o.round === pk.round && o.roster_id === pk.roster_id)?.slot;
          values.push(market.pick(pk.season, pk.round, at, { slot: slotText ? Number(slotText.split(".")[1]) : undefined }));
        }
        return values;
      };
      const [ra, rb] = tx.roster_ids.map(Number);
      const a = side(ra), b = side(rb);
      if (!a.length || !b.length || [...a, ...b].some((v) => !(v > 0))) continue;
      const pa = packageValue(a, K), pb = packageValue(b, K);
      if (Math.max(pa, pb) < 800) continue;
      for (const [rid, gets, gives] of [[ra, pa, pb], [rb, pb, pa]] as Array<[number, number, number]>) {
        const got = (tx.draft_picks ?? []).filter((pk) => Number(pk.owner_id) === rid && pk.round <= 2);
        if (!got.length) continue;
        rows.push({ own: got.some((pk) => Number(pk.roster_id) === rid), edge: (gets - gives) / Math.max(gets, gives), round: Math.min(...got.map((pk) => pk.round)) });
      }
    }
  }
  const line = (label: string, list: Row[]): Array<string | number> => [label, list.length, pct(mean(list.map((r) => r.edge))), pct(median(list.map((r) => r.edge))), `${((100 * list.filter((r) => r.edge < 0).length) / (list.length || 1)).toFixed(0)}%`];
  out.push("## Do owners pay more for their own pick back?", "",
    `The completed trades in the leagues the app follows: of ${moved.toLocaleString("en-US")} first- and second-round picks traded, ${back} went back to the team they came from. The side that got the pick, and how far ahead or behind it came out on the market that day (packages at k = ${K}):`, "",
    ...table(["Who got the pick", "Trade sides", "Mean edge", "Middle edge", "Came out behind"], [
      line("Someone else's 1st or 2nd", rows.filter((r) => !r.own)), line("Their own 1st or 2nd back", rows.filter((r) => r.own)),
      line("Someone else's 1st", rows.filter((r) => !r.own && r.round === 1)), line("Their own 1st back", rows.filter((r) => r.own && r.round === 1)),
    ]), "",
    "**Not shipped as a price.** A team buying its own pick back paid what any buyer of a pick paid: no premium to charge. (Whoever gets a 1st comes out behind on FantasyCalc's price either way: firsts trade above their listed price, which the acceptance model already reads as \"a pick as the best piece\".) The tell worth keeping is the owner asking, which the Owners tab logs.", "");
}

// Ended last season on injured reserve (not shipped: the app can't name them in the offseason).
{
  const statusFile = path.join(NFLVERSE_DIR, String(YEAR - 1), "roster_status.json"), idsFile = path.join(NFLVERSE_DIR, String(YEAR - 1), "ids.json");
  if (fs.existsSync(statusFile) && fs.existsSync(idsFile)) {
    const ids = JSON.parse(fs.readFileSync(idsFile, "utf8")) as Array<{ gsis_id: string; sleeper_id: string | null }>;
    const sleeperOf = new Map(ids.filter((r) => r.sleeper_id).map((r) => [r.gsis_id, String(r.sleeper_id)]));
    const status = JSON.parse(fs.readFileSync(statusFile, "utf8")) as Array<{ week: number; gsis_id: string; status: string }>;
    const reserve = new Set(status.filter((r) => r.week >= 17 && r.status === "RES").map((r) => sleeperOf.get(r.gsis_id)).filter(Boolean) as string[]);
    const marks: Array<[string, number]> = [["Mar 1", dayOfYear(3, 1)], ["May 1", dayOfYear(5, 1)], ["Jul 1", dayOfYear(7, 1)], ["Sep 1", dayOfYear(9, 1)]];
    const rows: Array<Array<string | number>> = [];
    for (const [label, lo, hi] of [["2,000 and up", 2000, Infinity], ["800–2,000", 800, 2000]] as Array<[string, number, number]>) {
      for (const hurt of [true, false]) {
        const list = players.filter((p) => p.exp !== 0 && p.v[0] >= lo && p.v[0] < hi && reserve.has(p.sleeperId) === hurt);
        rows.push([`${label}, ${hurt ? "on injured reserve in weeks 17–18" : "everyone else"}`, list.length,
          ...marks.map(([, d]) => { const xs = list.map((p) => clip(rel(p.v, d) / rel(p.v, 0) - 1)); return `${pct(mean(xs))} ±${((100 * sd(xs)) / Math.sqrt(Math.max(1, xs.length - 1))).toFixed(1)}`; })]);
      }
    }
    out.push("## Ended last season on injured reserve", "",
      `Players on a reserve list in weeks 17–18 of ${YEAR - 1}, by their price on January 1: the move against the market from January 1.`, "",
      ...table(["Price on Jan 1", "Players", ...marks.map(([n]) => `to ${n}`)], rows), "",
      "Not shipped: the groups are small, and in the offseason the app has no list of who ended the year hurt.", "");
  }
}

out.push("## What ships", "",
  `\`lib/helpers/priceTiming/models/priceTiming.json\`: the pick paths above (24 half-month steps a group), the ${kept.length} kept player cells, a ${HORIZON}-day look, everything counted at ${SHRINK * 100}% where the app ranks on it, no read for a measured move under ${MIN_READ * 100}% with no window open, a buy window at a measured +${WINDOW.rise * 100}% and a sell window at −${WINDOW.fall * 100}% inside ${WINDOW.lookMin}–${WINDOW.lookMax} days.`, "");

fs.mkdirSync(BACKTEST_DIR, { recursive: true });
const reportFile = path.join(BACKTEST_DIR, `price-timing-${YEAR}.md`);
fs.writeFileSync(reportFile, out.join("\n"));
console.log(`report → ${reportFile}`);
console.log(`players: ${kept.length} of ${cells.length} cells kept; held out ${pct(-heldGain, 2)} squared error vs no move, same direction ${(heldSame * 100).toFixed(0)}% (${heldPairs.length}), held-out share of the measured move ${(heldShare * 100).toFixed(0)}%`);
drift.forEach((d, tier) => console.log(`  band ${TIERS[tier]}+: ${pct(d.mean)} ±${(d.se * 100).toFixed(1)} (${d.n})${d.kept ? " kept" : ""}`));
for (const c of kept) console.log(`  kept: ${TIERS[c.tier]}+ ${c.group} ${PHASE_NAMES[c.phase]}: ${pct(c.mean)} ±${(c.se * 100).toFixed(1)} (${c.n})`);
if (!noShip) {
  const file = path.resolve(__dirname, "../../lib/helpers/priceTiming/models/priceTiming.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(model, null, 1)}\n`);
  console.log(`model → ${file}`);
}
