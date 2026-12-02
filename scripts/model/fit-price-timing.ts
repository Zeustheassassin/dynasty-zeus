// ============================================================
// Offline: price timing (stages 27 and 27b of the 2026-11-30 Trade Finder
// rework plan; lib/helpers/priceTiming/).
// ============================================================
//   npx jiti scripts/model/fit-price-timing.ts [--no-ship]
//
// Two sources of daily prices, 12-team Superflex:
//
//   2026        FantasyCalc (scripts/model/priceData.ts): the market the app
//               trades on.
//   2020–2025   KeepTradeCut (scripts/model/ktcData.ts): every player's and
//               pick's daily value since May 2020, retired players included.
//               Its scale is its own, so each value is put on FantasyCalc's
//               by a curve fitted on the players both sources priced on the
//               same days of 2026. Picks of the 2021–2024 classes come from
//               the Internet Archive's dated copies of the site's pages (a
//               price every few weeks, joined in a straight line).
//
// Everything is measured against the market, one season at a time, and then
// across seasons. The market is an index: each day the 200 most valuable
// players a team could hold (a rookie class from its rookie drafts on) are
// followed to the next day, and the daily moves are chained. Stage 27 used
// the plain total, which jumps whenever players join the list (a rookie class
// coming in makes every pick look like it fell); the index doesn't.
//
//   picks     each season's price path of each kind of pick in half-month
//             steps; the shipped path is the seasons' average, and each
//             season's own path ships beside it so a window can be asked
//             "in how many seasons did it go this way".
//   players   the mean 60-day move by price band × young / prime / old /
//             rookie × part of the year, one number a season; a cell is kept
//             when 4+ seasons stand behind it, all but one agree, and their
//             average is 2.5 standard errors and 3% or more from zero.
//   the weight  how much of a measured move counts: the share that came back
//             in a season the fit never saw (each season left out in turn),
//             once for picks and once for players. It replaces stage 27's
//             one-season call of 0.5.
//   and what was looked for and NOT shipped: whether a sharp move predicts
//   the next two months, what a first-round pick turns into by December,
//   whether owners pay more for their own pick back, and how players who
//   ended last season on injured reserve were priced by September.
//
// Writes lib/helpers/priceTiming/models/priceTiming.json and a report to
// .model-data/backtest/price-timing-<year>.md (git-ignored).
// ============================================================

import fs from "node:fs";
import path from "node:path";
import {
  KNOTS, YEAR_DAYS, pickTiming, phaseIndex, playerGroupOf, tierIndex,
  type PickClass, type PickGroup, type PlayerCell, type PlayerGroup, type PriceTimingModel, type TimingPosition,
} from "../../lib/helpers/priceTiming/priceTiming";
import { packageValue } from "../../lib/helpers/valueEngine/packageValue";
import { loadLeagues, loadPlayers, loadTransactions, Market, txTime } from "./finderData";
import { BACKTEST_DIR, NFLVERSE_DIR } from "./history";
import { KTC_DIR, KTC_START, loadKtcBook, nameKey } from "./ktcData";
import type { KtcSnapshot } from "./fetch-keeptradecut-history";
import { dayOfYear, loadPriceBook } from "./priceData";

const args = process.argv.slice(2);
const noShip = args.includes("--no-ship");
const YEAR = 2026;
const DAY = 86_400_000;
const HORIZON = 60;
/** A measured 60-day move under this, with no window open, is not read. */
const MIN_READ = 0.04;
/** A window: the average move, and the share of the seasons on file that went its way. */
const WINDOW = { rise: 0.1, fall: 0.08, lookMin: 30, lookMax: 75, agree: 2 / 3, minSeasons: 2 };
/** The rookie drafts of the leagues the app follows are slow drafts in May: this year's class is priced to May 16. */
const DRAFT_DAY = dayOfYear(5, 16);
const TIERS = [500, 1000, 1800, 3000];
const PHASES = [0, dayOfYear(3, 1), dayOfYear(5, 1), dayOfYear(7, 1), dayOfYear(9, 1), dayOfYear(11, 1)];
const PHASE_NAMES = ["January and February", "March and April", "May and June", "July and August", "September and October", "November and December"];
const YOUNG_AGE = 23;
const OLD_AGE: Record<TimingPosition, number> = { QB: 31, RB: 27, WR: 28, TE: 29 };
/** A cell: a season counts with this many players in it; the cell with this many seasons, all but one agreeing. */
const MIN_SEASON_PLAYERS = 8, MIN_SEASONS = 4, MIN_SE = 2.5, MIN_MOVE = 0.03;
/** KeepTradeCut's first weeks of values (it opens on May 26, 2020) are left out. */
const KTC_FIRST = Date.UTC(2020, 6, 1);
/** Two dated copies of a pick's price this far apart or less are joined in a straight line. */
const SNAPSHOT_GAP = 56;
const K = 1.45;

const sum = (xs: readonly number[]) => xs.reduce((s, v) => s + v, 0);
const mean = (xs: readonly number[]) => (xs.length ? sum(xs) / xs.length : NaN);
const sd = (xs: readonly number[]) => { const m = mean(xs); return Math.sqrt(mean(xs.map((x) => (x - m) ** 2))); };
const sampleSd = (xs: readonly number[]) => (xs.length > 1 ? Math.sqrt(sum(xs.map((x) => (x - mean(xs)) ** 2)) / (xs.length - 1)) : Infinity);
const quantile = (xs: readonly number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))] : NaN; };
const median = (xs: readonly number[]) => quantile(xs, 0.5);
const pct = (x: number, digits = 1) => (Number.isFinite(x) ? `${x > 0 ? "+" : ""}${(x * 100).toFixed(digits)}%` : "–");
const int = (x: number) => Math.round(x).toLocaleString("en-US");
const table = (headers: string[], rows: Array<Array<string | number>>): string[] => [
  `| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`),
];
const clip = (x: number) => Math.max(-0.6, Math.min(1, x));
const round4 = (x: number) => Math.round(x * 10000) / 10000;
const corr = (a: readonly number[], b: readonly number[]) => { const ma = mean(a), mb = mean(b); let sab = 0, saa = 0, sbb = 0; for (let i = 0; i < a.length; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; } return sab / Math.sqrt(saa * sbb); };
/** The 1st and the 16th of each month (index 24 = January 1 of the next year), UTC ms. */
const knotMs = (year: number, k: number) => (k >= 24 ? Date.UTC(year + 1, 0, 1) : Date.UTC(year, Math.floor(k / 2), k % 2 ? 16 : 1));
const knotName = (k: number) => `${Math.floor(k / 2) + 1}/${k % 2 ? 16 : 1}`;

// ── The two sources ──────────────────────────────────────────

/** Daily prices on one clock: `start` is day 0, `market` the market's index, `total` the 200 most valuable players'
 *  values added up each day (a level, for the report). */
interface Timeline { start: number; days: number; market: Float64Array; total: Float64Array }
const dayAt = (tl: Timeline, ms: number) => Math.round((ms - tl.start) / DAY);
/**
 * The market as an index. Each day the 200 most valuable players a team could hold are followed to the next day (the
 * same players at both ends) and the moves are chained, so a player joining the list, or a rookie class coming in,
 * changes who is followed from then on and never the level. `from`: a player's first day in it (a rookie counts from
 * his class's rookie drafts; before them the picks are what a team holds).
 */
function marketOf(days: number, players: ReadonlyArray<{ values: Float64Array; from: number }>): { market: Float64Array; total: Float64Array } {
  const market = new Float64Array(days), total = new Float64Array(days);
  market[0] = 1;
  const today: Array<[number, number]> = [];
  for (let d = 0; d < days; d++) {
    today.length = 0;
    for (const p of players) {
      const v = p.values[d];
      if (v > 0 && d >= p.from) today.push([v, d + 1 < days ? p.values[d + 1] : NaN]);
    }
    today.sort((x, y) => y[0] - x[0]);
    let sumToday = 0, held = 0, next = 0;
    for (let i = 0; i < Math.min(200, today.length); i++) {
      sumToday += today[i][0];
      // A value of 0 the next day is a player the site dropped: he is followed down. No row at all is the end of
      // the file for him: he can't be followed.
      if (!Number.isNaN(today[i][1])) { held += today[i][0]; next += today[i][1]; }
    }
    total[d] = sumToday;
    if (d + 1 < days) market[d + 1] = market[d] * (held > 0 && next > 0 ? next / held : 1);
  }
  return { market, total };
}

const book = loadPriceBook(YEAR);
const directory = loadPlayers();
interface Pl { name: string; pos: string; born: number; age: number | null; exp: number | null; v: Float64Array; sleeperId: string }
const players: Pl[] = [];
for (const p of book.players) {
  const info = p.sleeperId ? directory[p.sleeperId] : undefined;
  if (!info || !p.sleeperId) continue;
  const born = info.birth_date ? Date.parse(info.birth_date) : NaN;
  players.push({ name: p.name, pos: p.pos, born, age: info.age ?? null, exp: info.years_exp ?? null, v: p.values, sleeperId: p.sleeperId });
}
// The saved directory is this December's: a years_exp of 0 is this year's rookie.
const fcRookie = new Set(players.filter((p) => p.exp === 0).map((p) => p.sleeperId));
const fc: Timeline = { start: book.start, days: book.days, ...marketOf(book.days, book.players.map((p) => ({ values: p.values, from: p.sleeperId && fcRookie.has(p.sleeperId) ? DRAFT_DAY : 0 }))) };
const lastDay = fc.days - 1;
const ktcBook = loadKtcBook();

// KeepTradeCut → FantasyCalc: the players both priced, the same days of 2026.
const byName = new Map<string, (typeof ktcBook.players)[number]>();
for (const p of ktcBook.players) {
  const key = `${nameKey(p.name)}|${p.pos}`;
  const hit = byName.get(key);
  if (!hit || (p.values[p.last] || 0) > (hit.values[hit.last] || 0)) byName.set(key, p);
}
const pairs: Array<[number, number]> = [];
let matched = 0;
for (const p of book.players) {
  const k = byName.get(`${nameKey(p.name)}|${p.pos}`);
  if (!k) continue;
  matched++;
  for (let d = 0; d < fc.days; d += 7) {
    const kd = Math.round((fc.start + d * DAY - KTC_START) / DAY);
    const a = k.values[kd], b = p.values[d];
    if (a > 0 && b > 0) pairs.push([Math.log(a), Math.log(b)]);
  }
}
/** The curve: the middle FantasyCalc value in each of 30 equal slices of KeepTradeCut values, never falling, joined
 *  in straight lines on the log scale and carried past the ends at the end slices' slope. */
const curve: Array<[number, number]> = (() => {
  const sorted = [...pairs].sort((x, y) => x[0] - y[0]);
  const bins = 30, pts: Array<{ x: number; y: number; w: number }> = [];
  for (let b = 0; b < bins; b++) {
    const part = sorted.slice(Math.floor((b * sorted.length) / bins), Math.floor(((b + 1) * sorted.length) / bins));
    if (part.length) pts.push({ x: median(part.map((p) => p[0])), y: median(part.map((p) => p[1])), w: part.length });
  }
  // Pool neighbours that fall.
  for (let i = 1; i < pts.length;) {
    if (pts[i].y < pts[i - 1].y) {
      const a = pts[i - 1], b = pts[i];
      pts.splice(i - 1, 2, { x: (a.x * a.w + b.x * b.w) / (a.w + b.w), y: (a.y * a.w + b.y * b.w) / (a.w + b.w), w: a.w + b.w });
      i = Math.max(1, i - 1);
    } else i++;
  }
  return pts.map((p) => [p.x, p.y]);
})();
function toFc(v: number): number {
  if (!(v > 0)) return v;
  const x = Math.log(v), n = curve.length;
  if (n < 2) return v;
  let i = 1;
  while (i < n - 1 && curve[i][0] < x) i++;
  const [x0, y0] = curve[i - 1], [x1, y1] = curve[i];
  const slope = Math.max(0.25, Math.min(4, (y1 - y0) / Math.max(1e-9, x1 - x0)));
  return Math.exp(y0 + slope * (x - x0));
}
const convError = Math.sqrt(mean(pairs.map(([x, y]) => (Math.log(toFc(Math.exp(x))) - y) ** 2)));

interface KtcPlayer { id: number; name: string; pos: string; born: number | null; draftYear: number | null; values: Float64Array; first: number; last: number }
const ktcPlayers: KtcPlayer[] = ktcBook.players.map((p) => ({ ...p, values: Float64Array.from(p.values, toFc) }));
const ktc: Timeline = {
  start: KTC_START, days: ktcBook.days,
  ...marketOf(ktcBook.days, ktcPlayers.map((p) => ({ values: p.values, from: p.draftYear != null ? Math.round((Date.UTC(p.draftYear, 4, 16) - KTC_START) / DAY) : 0 }))),
};

// KeepTradeCut's picks: a page's own history where the site kept one (the 2025 class on), the archive's dated
// copies for the classes before it.
interface PickLine { season: number; round: number; band: "early" | "mid" | "late"; values: Float64Array; from: "page" | "copies" }
const ktcPicks: PickLine[] = ktcBook.picks.map((p) => ({ season: p.season, round: p.round, band: p.band, values: Float64Array.from(p.values, toFc), from: "page" as const }));
const copiesBySeason = new Map<number, number>();
{
  const dir = path.join(KTC_DIR, "snapshots");
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^\d{8}\.json$/.test(f)).sort() : [];
  const seen = new Map<string, Array<[number, number]>>();
  for (const f of files) {
    const snap = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as KtcSnapshot;
    const d = Math.round((Date.UTC(Number(snap.day.slice(0, 4)), Number(snap.day.slice(4, 6)) - 1, Number(snap.day.slice(6, 8))) - KTC_START) / DAY);
    copiesBySeason.set(Number(snap.day.slice(0, 4)), (copiesBySeason.get(Number(snap.day.slice(0, 4))) ?? 0) + 1);
    for (const [raw, value] of snap.picks) {
      // The site's oldest pages carry a trailing space in a pick's name.
      const name = raw.trim();
      if (!seen.has(name)) seen.set(name, []);
      seen.get(name)!.push([d, value]);
    }
  }
  const ROUNDS: Record<string, number> = { "1st": 1, "2nd": 2, "3rd": 3, "4th": 4 };
  for (const [name, points] of seen) {
    const m = /^(\d{4}) (Early|Mid|Late) (1st|2nd|3rd|4th)$/.exec(name);
    if (!m) continue;
    const season = Number(m[1]), round = ROUNDS[m[3]], band = m[2].toLowerCase() as PickLine["band"];
    if (ktcPicks.some((p) => p.from === "page" && p.season === season && p.round === round && p.band === band)) continue;
    const values = new Float64Array(ktc.days).fill(NaN);
    points.sort((a, b) => a[0] - b[0]);
    for (let i = 0; i < points.length; i++) {
      const [d0, v0] = points[i];
      if (d0 >= 0 && d0 < ktc.days) values[d0] = toFc(v0);
      const next = points[i + 1];
      if (!next || next[0] - d0 > SNAPSHOT_GAP) continue;
      const a = Math.log(toFc(v0)), b = Math.log(toFc(next[1]));
      for (let d = d0 + 1; d < next[0] && d < ktc.days; d++) if (d >= 0) values[d] = Math.exp(a + ((b - a) * (d - d0)) / (next[0] - d0));
    }
    ktcPicks.push({ season, round, band, values, from: "copies" });
  }
}

const out: string[] = ["# Price timing: the fitted numbers", "", `Built ${new Date().toISOString().slice(0, 10)}. 12-team Superflex PPR dynasty prices, every move measured against the market (an asset's price next to the 200 most valuable players' added up).`, "",
  "## The prices", "",
  `- **${YEAR}: FantasyCalc**, January 1 to day ${fc.days} of the year (${book.players.length} players and ${book.picks.length} picks on its list the day it was saved; a player who fell off the list during the year is missing).`,
  `- **2020–2025: KeepTradeCut**, ${ktcBook.players.length.toLocaleString("en-US")} players' daily values from ${new Date(KTC_FIRST).toISOString().slice(0, 10)} on, retired players included, so a fall isn't hidden by who is still listed. Picks: each pick page's own history for the 2025 class on (${ktcPicks.filter((p) => p.from === "page").length} picks), and for the 2021–2024 classes the Internet Archive's dated copies of the site's pages (${[...copiesBySeason].sort((a, b) => a[0] - b[0]).map(([y, n]) => `${y}: ${n}`).join(", ")} copies; two copies up to ${SNAPSHOT_GAP} days apart are joined in a straight line, so a move inside such a stretch is spread evenly over it).`, "",
  `**From KeepTradeCut's scale to FantasyCalc's.** The two price the same players differently (KeepTradeCut tops out at 9,999). ${matched} players are on both lists; their values on the same days of ${YEAR} (${pairs.length.toLocaleString("en-US")} pairs, one a week) give the curve below, and every KeepTradeCut value is read through it. A value lands within ${pct(Math.exp(convError) - 1, 0).replace("+", "")} of FantasyCalc's (one standard deviation). The curve is one season's: that it held in earlier seasons is assumed, and the check further down is how well KeepTradeCut's ${YEAR} pick moves, read through it, match FantasyCalc's own.`, "",
  ...table(["KeepTradeCut", ...[500, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 9900].map(int)], [["Reads as (FantasyCalc)", ...[500, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 9900].map((v) => int(toFc(v)))]]), "",
  `The 200 most valuable players added up on July 1 (a level, to see that the curve lands KeepTradeCut's seasons where FantasyCalc's is): ${[2020, 2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y} ${int(ktc.total[dayAt(ktc, Date.UTC(y, 6, 1))] ?? NaN)}`).join(", ")} on KeepTradeCut read through the curve; FantasyCalc's own on July 1, ${YEAR}: ${int(fc.total[dayAt(fc, Date.UTC(YEAR, 6, 1))])}.`, "",
  "**The market is an index, not that total.** Each day the 200 most valuable players a team could hold are followed to the next day and the moves are chained, with a rookie class counted from its rookie drafts (before them the picks are what a team holds). The plain total jumps whenever players join a list, which reads as every pick falling; stage 27 used the total, so its 2026 numbers move a little here.", ""];

// ── Picks ────────────────────────────────────────────────────

type Steps = Array<number | null>;
const CLASSES: PickClass[] = ["this", "next", "later"];
const GROUPS4: PickGroup[] = ["r1top", "r1", "r2", "r3"];
const draftStep = KNOTS.findLastIndex((d) => d < DRAFT_DAY);
const relAt = (tl: Timeline, v: Float64Array, d: number) => v[d] / tl.market[d];

function stepsOf(tl: Timeline, list: readonly Float64Array[], year: number, until = 23, middle = false, least = 1): Steps {
  const steps: Steps = [];
  for (let k = 0; k < 24; k++) {
    const a = dayAt(tl, knotMs(year, k)), b = dayAt(tl, knotMs(year, k + 1));
    if (k > until || a < 0 || b >= tl.days) { steps.push(null); continue; }
    const xs: number[] = [];
    for (const v of list) if (v[a] > 0 && v[b] > 0 && tl.market[a] > 0 && tl.market[b] > 0) xs.push(Math.log(relAt(tl, v, b) / relAt(tl, v, a)));
    steps.push(xs.length >= least ? (middle ? median(xs) : mean(xs)) : null);
  }
  return steps;
}
type SeasonPicks = Record<PickClass, Record<PickGroup, Steps>>;
const roundOf = (g: PickGroup) => (g === "r3" ? [3, 4] : g === "r2" ? [2] : [1]);
function ktcSeason(year: number): SeasonPicks {
  const lines = (keep: (p: PickLine) => boolean) => ktcPicks.filter(keep).map((p) => p.values);
  const group = (seasons: (s: number) => boolean, g: PickGroup, cls: PickClass): Steps =>
    stepsOf(ktc, lines((p) => seasons(p.season) && roundOf(g).includes(p.round)
      && (cls !== "this" || g === "r2" || g === "r3" || (g === "r1top" ? p.band === "early" : p.band !== "early"))), year, cls === "this" ? draftStep : 23);
  const of = (cls: PickClass, seasons: (s: number) => boolean) => Object.fromEntries(GROUPS4.map((g) => [g, group(seasons, g, cls)])) as Record<PickGroup, Steps>;
  return { this: of("this", (s) => s === year), next: of("next", (s) => s === year + 1), later: of("later", (s) => s >= year + 2) };
}
function fcSeason(): SeasonPicks {
  const slot = (keep: (round: number, slot: number) => boolean): Steps => {
    const keys = [...book.slotPicks.keys()].filter((key) => { const [r, s] = key.split(".").map(Number); return keep(r, s); });
    // The middle slot: a single slot's price jumps on a day with one odd trade.
    return stepsOf(fc, keys.map((key) => book.slotPicks.get(key)!), YEAR, draftStep, true, 3);
  };
  const listed = (season: (s: number) => boolean, rounds: number[]) => stepsOf(fc, book.picks.filter((p) => season(p.season) && rounds.includes(p.round)).map((p) => p.values), YEAR);
  const of = (season: (s: number) => boolean): Record<PickGroup, Steps> => ({ r1top: listed(season, [1]), r1: listed(season, [1]), r2: listed(season, [2]), r3: listed(season, [3, 4]) });
  return {
    this: { r1top: slot((r, s) => r === 1 && s <= 4), r1: slot((r, s) => r === 1 && s > 4), r2: slot((r) => r === 2), r3: slot((r) => r >= 3) },
    next: of((s) => s === YEAR + 1), later: of((s) => s >= YEAR + 2),
  };
}
const pickSeasons: Record<string, SeasonPicks> = {};
pickSeasons[String(YEAR)] = fcSeason();
// The size of a move. Read through the players' curve, KeepTradeCut's pick moves come out bigger than FantasyCalc's
// own for the same picks over the same 60 days of the season both priced: its earlier seasons are counted at the
// ratio of the two typical moves, so a path built from them is on FantasyCalc's scale.
const pickBoth: { fc: number[]; ktc: number[] } = { fc: [], ktc: [] };
{
  const k26 = ktcSeason(YEAR), f26 = pickSeasons[String(YEAR)];
  for (const cls of ["next", "later"] as PickClass[]) for (const g of ["r1", "r2", "r3"] as PickGroup[]) for (let k = 0; k + 3 < 24; k++) {
    let x = 0, y = 0, ok = true;
    for (let j = k; j < k + 4 && ok; j++) { const p = k26[cls][g][j], q = f26[cls][g][j]; if (p == null || q == null) ok = false; else { x += p; y += q; } }
    if (ok) { pickBoth.ktc.push(Math.expm1(x)); pickBoth.fc.push(Math.expm1(y)); }
  }
}
const sizeRatio = (ours: readonly number[], theirs: readonly number[]) => (ours.length > 20 && sd(theirs) > 0 ? Math.max(0.5, Math.min(1.25, sd(ours) / sd(theirs))) : 1);
const PICK_SIZE = sizeRatio(pickBoth.fc, pickBoth.ktc);
for (let y = 2020; y < YEAR; y++) {
  const season = ktcSeason(y);
  for (const cls of CLASSES) for (const g of GROUPS4) season[cls][g] = season[cls][g].map((x) => (x == null ? null : x * PICK_SIZE));
  pickSeasons[String(y)] = season;
}
// A season with nothing in it for a class drops out; KeepTradeCut's first half-year stays out with it.
for (const y of Object.keys(pickSeasons)) {
  if (CLASSES.every((cls) => GROUPS4.every((g) => pickSeasons[y][cls][g].every((s) => s == null)))) delete pickSeasons[y];
}
const pickYears = Object.keys(pickSeasons).map(Number).sort((a, b) => a - b);
const seasonsWith = (cls: PickClass, g: PickGroup, k: number, without?: number) => pickYears.filter((y) => y !== without && pickSeasons[String(y)][cls][g][k] != null);
const avgStep = (cls: PickClass, g: PickGroup, k: number, without?: number): number | null => {
  const ys = seasonsWith(cls, g, k, without);
  return ys.length ? mean(ys.map((y) => pickSeasons[String(y)][cls][g][k]!)) : null;
};
const noData: number[] = [];
const picks = Object.fromEntries(CLASSES.map((cls) => [cls, Object.fromEntries(GROUPS4.map((g) => [g, KNOTS.map((_, k) => {
  const v = avgStep(cls, g, k);
  if (v == null && cls === "next" && g === "r1" && !noData.includes(k)) noData.push(k);
  return round4(v ?? 0);
})]))])) as PriceTimingModel["picks"];

// How much of a measured move came back in a season left out: its own 60 days (four half-month steps) next to the
// other seasons' average over the same steps.
interface PickHeld { cls: PickClass; g: PickGroup; k: number; year: number; said: number; did: number }
const pickHeld: PickHeld[] = [];
for (const cls of CLASSES) for (const g of GROUPS4) {
  if (cls !== "this" && g === "r1top") continue;
  for (const year of pickYears) for (let k = 0; k + 3 < 24; k++) {
    let said = 0, did = 0, ok = true;
    for (let j = k; j < k + 4 && ok; j++) {
      const own = pickSeasons[String(year)][cls][g][j], rest = avgStep(cls, g, j, year);
      if (own == null || rest == null) ok = false; else { did += own; said += rest; }
    }
    if (ok) pickHeld.push({ cls, g, k, year, said: Math.expm1(said), did: Math.expm1(did) });
  }
}
const slopeOf = (list: ReadonlyArray<{ said: number; did: number }>) => sum(list.map((h) => h.said * h.did)) / Math.max(1e-12, sum(list.map((h) => h.said ** 2)));
const pickRead = pickHeld.filter((h) => Math.abs(h.said) >= MIN_READ);
const pickShare = slopeOf(pickRead);
const toShrink = (x: number) => Math.max(0, Math.min(1, Math.round(x * 20) / 20));
/**
 * The weight. Every season left out in turn gives the pooled share; FantasyCalc's one season left out gives the only
 * reading of how far a pattern seen mostly on KeepTradeCut carries to the market the app trades on. Where that one
 * season came back at less than the pool did, the weight sits half way between the two: one season can't overrule
 * the rest, and it is the only one that speaks for FantasyCalc.
 */
const weightOf = (pooled: number, own: number | null) => toShrink(own != null && own < pooled ? (pooled + own) / 2 : pooled);
const pickOwn = pickRead.filter((h) => h.year === YEAR);
const pickOwnShare = pickOwn.length >= 20 ? slopeOf(pickOwn) : null;
const PICK_SHRINK = weightOf(pickShare, pickOwnShare);

// ── Players ──────────────────────────────────────────────────

const shell = { players: { tiers: TIERS, phases: PHASES, phaseNames: PHASE_NAMES, lastStart: YEAR_DAYS, youngAge: YOUNG_AGE, oldAge: OLD_AGE, drift: [], cells: [] as PlayerCell[] }, draftDay: DRAFT_DAY } as unknown as PriceTimingModel;
interface Obs { season: number; player: number; tier: number; group: PlayerGroup; phase: number; r: number; day: number; pos: string; past30: number | null }
const obs: Obs[] = [];
// FantasyCalc's season.
const LAST_START = lastDay - HORIZON;
/** The same player's 60-day move on both sources, by FantasyCalc's price band: [FantasyCalc, KeepTradeCut through the curve]. */
const bothMoves: Array<Array<[number, number]>> = TIERS.map(() => []);
const ktcById = new Map(ktcPlayers.map((p) => [p.id, p]));
players.forEach((p, i) => {
  const twin = byName.get(`${nameKey(p.name)}|${p.pos}`);
  const twinValues = twin ? ktcById.get(twin.id)?.values : undefined;
  for (let t = 0; t <= LAST_START; t += 7) {
    if (!(p.v[t] > 0)) continue;
    if (twinValues && !(p.exp === 0 && t < DRAFT_DAY)) {
      const kd = dayAt(ktc, fc.start + t * DAY), tierHere = tierIndex(p.v[t], shell);
      if (tierHere >= 0 && twinValues[kd] > 0 && twinValues[kd + HORIZON] > 0) {
        bothMoves[tierHere].push([clip(relAt(fc, p.v, t + HORIZON) / relAt(fc, p.v, t) - 1), clip(relAt(ktc, twinValues, kd + HORIZON) / relAt(ktc, twinValues, kd) - 1)]);
      }
    }
    // The saved directory is this December's: a years_exp of 0 is this year's rookie; before his draft he was a
    // prospect, not a player anyone could trade, and is left out.
    if (p.exp === 0 && t < DRAFT_DAY) continue;
    const tier = tierIndex(p.v[t], shell), phase = phaseIndex(t, shell);
    if (tier < 0 || phase < 0) continue;
    const age = Number.isFinite(p.born) ? Math.floor((fc.start + t * DAY - p.born) / (365.25 * DAY)) : p.age;
    const group = playerGroupOf({ pos: p.pos, age, yearsExp: p.exp === 0 ? 0 : 1 }, t, shell);
    obs.push({
      season: YEAR, player: 1_000_000 + i, tier, group, phase, day: t, pos: p.pos, r: clip(relAt(fc, p.v, t + HORIZON) / relAt(fc, p.v, t) - 1),
      past30: t >= 30 && p.v[t - 30] > 0 ? relAt(fc, p.v, t) / relAt(fc, p.v, t - 30) - 1 : null,
    });
  }
});
/** A KeepTradeCut move's size next to FantasyCalc's for the same players and days, by price band (see PICK_SIZE). */
const PLAYER_SIZE = bothMoves.map((list) => sizeRatio(list.map((x) => x[0]), list.map((x) => x[1])));
// KeepTradeCut's seasons, through the last day a 60-day window ends inside the file.
for (const p of ktcPlayers) {
  for (let year = 2020; year < YEAR; year++) {
    const jan1 = dayAt(ktc, Date.UTC(year, 0, 1)), length = dayAt(ktc, Date.UTC(year + 1, 0, 1)) - jan1;
    for (let t = 0; t < length; t += 7) {
      const d = jan1 + t;
      if (ktc.start + d * DAY < KTC_FIRST || d + HORIZON >= ktc.days || !(p.values[d] > 0) || !(ktc.market[d] > 0)) continue;
      // Before his class's rookie drafts a rookie was a prospect.
      if (p.draftYear != null && (year < p.draftYear || (year === p.draftYear && t < DRAFT_DAY))) continue;
      const doy = Math.min(YEAR_DAYS - 1, t);
      const tier = tierIndex(p.values[d], shell), phase = phaseIndex(doy, shell);
      if (tier < 0 || phase < 0) continue;
      const end = p.values[d + HORIZON];
      // A page that ends inside the window is a player the site dropped: read as the floor.
      const r = end > 0 ? clip(PLAYER_SIZE[tier] * (relAt(ktc, p.values, d + HORIZON) / relAt(ktc, p.values, d) - 1)) : p.last < d + HORIZON || end === 0 ? -0.6 : NaN;
      if (Number.isNaN(r)) continue;
      const age = p.born != null ? Math.floor((ktc.start + d * DAY - p.born) / (365.25 * DAY)) : null;
      const group = playerGroupOf({ pos: p.pos, age, yearsExp: p.draftYear === year ? 0 : 1 }, doy, shell);
      obs.push({
        season: year, player: p.id, tier, group, phase, day: doy, pos: p.pos, r,
        past30: d >= 30 && p.values[d - 30] > 0 && ktc.market[d - 30] > 0 ? PLAYER_SIZE[tier] * (relAt(ktc, p.values, d) / relAt(ktc, p.values, d - 30) - 1) : null,
      });
    }
  }
}
const obsYears = [...new Set(obs.map((o) => o.season))].sort((a, b) => a - b);
const GROUPS: PlayerGroup[] = ["rookie", "young", "prime", "old"];

/**
 * A season's mean over every player-week in a cell: a player's weeks in a cell are the same story told several
 * times, so a season counts once, and only with enough players in it.
 */
function seasonMeans(list: readonly Obs[]): Map<number, { m: number; n: number }> {
  const bySeason = new Map<number, { total: number; weeks: number; who: Set<number> }>();
  for (const o of list) {
    let s = bySeason.get(o.season);
    if (!s) { s = { total: 0, weeks: 0, who: new Set() }; bySeason.set(o.season, s); }
    s.total += o.r; s.weeks++; s.who.add(o.player);
  }
  const outMap = new Map<number, { m: number; n: number }>();
  for (const [season, s] of bySeason) if (s.who.size >= MIN_SEASON_PLAYERS) outMap.set(season, { m: s.total / s.weeks, n: s.who.size });
  return outMap;
}
interface Stat { mean: number; se: number; n: number; years: number[]; agree: number; kept: boolean; each: Map<number, { m: number; n: number }> }
function statOf(list: readonly Obs[], minSeasons: number): Stat | null {
  const each = seasonMeans(list);
  if (each.size === 0) return null;
  const years = [...each.keys()].sort((a, b) => a - b);
  const ms = years.map((y) => each.get(y)!.m);
  const m = mean(ms), se = sampleSd(ms) / Math.sqrt(ms.length);
  const agree = ms.filter((x) => Math.sign(x) === Math.sign(m)).length;
  return {
    mean: round4(m), se: Number.isFinite(se) ? round4(se) : 9, n: sum(years.map((y) => each.get(y)!.n)), years, agree, each,
    kept: years.length >= minSeasons && agree >= years.length - 1 && Math.abs(m) >= MIN_MOVE && Math.abs(m) >= MIN_SE * se,
  };
}
type Cell = PlayerCell & { each: Stat["each"] };
function fitCells(list: readonly Obs[], minSeasons = MIN_SEASONS): Cell[] {
  const buckets = new Map<string, Obs[]>();
  for (const o of list) { const key = `${o.tier}|${o.group}|${o.phase}`; if (!buckets.has(key)) buckets.set(key, []); buckets.get(key)!.push(o); }
  const cells: Cell[] = [];
  for (let tier = 0; tier < TIERS.length; tier++) for (const group of GROUPS) for (let phase = 0; phase < PHASES.length; phase++) {
    const s = statOf(buckets.get(`${tier}|${group}|${phase}`) ?? [], minSeasons);
    if (s) cells.push({ tier, group, phase, mean: s.mean, se: s.se, n: s.n, kept: s.kept, years: s.years, agree: s.agree, each: s.each });
  }
  return cells;
}
function fitDrift(list: readonly Obs[], minSeasons = MIN_SEASONS): Array<{ mean: number; se: number; n: number; kept: boolean }> {
  return TIERS.map((_, tier) => {
    const s = statOf(list.filter((o) => o.tier === tier), minSeasons);
    return s ? { mean: s.mean, se: s.se, n: s.n, kept: s.kept } : { mean: 0, se: 9, n: 0, kept: false };
  });
}
const cells = fitCells(obs);
const drift = fitDrift(obs);
const kept = cells.filter((c) => c.kept);

// Each season left out in turn: the cells fitted on the others (one season fewer has to stand behind a cell), then
// read for the season the fit never saw.
interface PlayerHeld { year: number; said: number; did: number; key: string }
const playerHeld: PlayerHeld[] = [];
const heldBySeasonCell: Array<{ year: number; said: number; did: number }> = [];
for (const year of obsYears) {
  const fitted = fitCells(obs.filter((o) => o.season !== year), MIN_SEASONS - 1).filter((c) => c.kept);
  const own = new Map<string, number[]>();
  for (const o of obs) {
    if (o.season !== year) continue;
    const cell = fitted.find((c) => c.tier === o.tier && c.group === o.group && c.phase === o.phase);
    if (!cell) continue;
    const key = `${o.tier}|${o.group}|${o.phase}`;
    playerHeld.push({ year, said: cell.mean, did: o.r, key });
    if (!own.has(key)) own.set(key, []);
    own.get(key)!.push(o.r);
  }
  for (const [key, rs] of own) {
    const [tier, group, phase] = key.split("|");
    const cell = fitted.find((c) => c.tier === Number(tier) && c.group === group && c.phase === Number(phase))!;
    heldBySeasonCell.push({ year, said: cell.mean, did: mean(rs) });
  }
}
const playerShare = slopeOf(playerHeld);
const playerOwn = playerHeld.filter((h) => h.year === YEAR);
const playerOwnShare = playerOwn.length >= 200 ? slopeOf(playerOwn) : null;
const PLAYER_SHRINK = weightOf(playerShare, playerOwnShare);

const model: PriceTimingModel = {
  fitted: new Date().toISOString().slice(0, 10),
  note: `scripts/model/fit-price-timing.ts: FantasyCalc's daily values for ${YEAR}, KeepTradeCut's read on FantasyCalc's scale for the seasons before; every move is against the 200 most valuable players added up`,
  seasons: [...new Set([...pickYears, ...obsYears])].sort((a, b) => a - b), horizon: HORIZON, shrink: PICK_SHRINK, minMove: MIN_READ, window: WINDOW, draftDay: DRAFT_DAY,
  picks,
  pickSeasons: Object.fromEntries(pickYears.map((y) => [String(y), Object.fromEntries(CLASSES.map((cls) => [cls, Object.fromEntries(GROUPS4.map((g) => [g, pickSeasons[String(y)][cls][g].map((s) => (s == null ? null : round4(s)))]))]))])) as PriceTimingModel["pickSeasons"],
  noData,
  players: {
    tiers: TIERS, phases: PHASES, phaseNames: PHASE_NAMES, lastStart: YEAR_DAYS, youngAge: YOUNG_AGE, oldAge: OLD_AGE, shrink: PLAYER_SHRINK, drift,
    cells: cells.map(({ each: _each, ...c }) => c),
  },
};

// ── The report ───────────────────────────────────────────────

const monthCols = KNOTS.map((_, k) => k).filter((k) => k % 2 === 0);
const indexOf = (steps: ReadonlyArray<number | null>, until = 24): Array<number | null> => {
  const idx: Array<number | null> = [100];
  for (let k = 0; k < until; k++) { const last = idx[idx.length - 1]; idx.push(last == null || steps[k] == null ? null : last * Math.exp(steps[k]!)); }
  return idx;
};
const pathRow = (label: string, steps: ReadonlyArray<number | null>, until = 24): Array<string | number> => {
  const idx = indexOf(steps, until);
  return [label, ...[...monthCols, 24].map((k) => (k <= until && idx[k] != null ? idx[k]!.toFixed(0) : "–"))];
};
const seasonsOf = (cls: PickClass, g: PickGroup) => pickYears.filter((y) => pickSeasons[String(y)][cls][g].some((s) => s != null));
out.push("## Picks through the year", "",
  "Price next to the market, January 1 = 100: the average of the seasons on file (each season's own half-month moves averaged, then added up). The last column is the next January 1.", "",
  ...table(["Pick", "Seasons", ...monthCols.map(knotName), "1/1"], [
    ...(["r1", "r2", "r3"] as PickGroup[]).map((g) => [...pathRow(`Next year's ${g === "r1" ? "1st" : g === "r2" ? "2nd" : "3rd–4th"}`, picks.next[g])].flatMap((c, i) => (i === 0 ? [c, seasonsOf("next", g).join(", ")] : [c]))),
    ...(["r1", "r2", "r3"] as PickGroup[]).map((g) => [...pathRow(`Later ${g === "r1" ? "1st" : g === "r2" ? "2nd" : "3rd–4th"}`, picks.later[g])].flatMap((c, i) => (i === 0 ? [c, seasonsOf("later", g).join(", ")] : [c]))),
  ]), "",
  `This year's class before its draft, priced to ${knotName(draftStep + 1)} (the rookie drafts of the leagues the app follows run through May). ${YEAR}: from ${book.slotTrades.toLocaleString("en-US")} one-for-one trades in FantasyCalc's saved files, top third = slots 1–4. Earlier seasons: KeepTradeCut's Early 1st as the top third, its Mid and Late 1sts as the rest.`, "",
  ...table(["Pick", "Seasons", ...monthCols.filter((k) => k <= draftStep + 2).map(knotName)], (["r1top", "r1", "r2", "r3"] as PickGroup[]).map((g) => {
    const row = pathRow(`This year's ${g === "r1top" ? "1st, top third" : g === "r1" ? "1st, the rest" : g === "r2" ? "2nd" : "3rd–4th"}`, picks.this[g], draftStep + 1);
    return [row[0], seasonsOf("this", g).join(", "), ...row.slice(1, monthCols.filter((k) => k <= draftStep + 2).length + 1)];
  })), "");

// Each season's own path, for the two moves stage 27 shipped windows on.
{
  const stretch = (cls: PickClass, g: PickGroup, from: number, to: number, year: number): number | null => {
    let total = 0;
    for (let k = from; k < to; k++) { const s = pickSeasons[String(year)]?.[cls][g][k]; if (s == null) return null; total += s; }
    return Math.expm1(total);
  };
  const rows: Array<[string, PickClass, PickGroup, number, number]> = [
    ["Next year's 1st, 8/1 → 10/16", "next", "r1", 14, 19], ["Next year's 2nd, 8/1 → 10/16", "next", "r2", 14, 19], ["Later 1st, 8/1 → 10/16", "later", "r1", 14, 19],
    ["Next year's 1st, 5/1 → 7/1", "next", "r1", 8, 12], ["Next year's 1st, 1/1 → 5/1", "next", "r1", 0, 8],
    ["This year's 1st top third, 1/1 → 5/16", "this", "r1top", 0, 9], ["This year's 1st rest, 1/1 → 5/16", "this", "r1", 0, 9],
    ["This year's 2nd, 4/1 → 5/16", "this", "r2", 6, 9], ["This year's 3rd–4th, 4/1 → 5/16", "this", "r3", 6, 9],
    ["Next year's 1st, 10/16 → 1/1", "next", "r1", 19, 24], ["Later 1st, 1/1 → 8/1", "later", "r1", 0, 14],
  ];
  out.push("**Season by season.** The same stretch of the year in each season on file, against the market:", "",
    ...table(["Stretch", ...pickYears.map(String), "Average"], rows.map(([label, cls, g, from, to]) => {
      const each = pickYears.map((y) => stretch(cls, g, from, to, y));
      const have = each.filter((x): x is number => x != null);
      return [label, ...each.map((x) => (x == null ? "–" : pct(x, 0))), have.length ? pct(mean(have), 0) : "–"];
    })), "");
}

// The 60-day read on the 1st and 16th of every month, as the app will make it.
const readOn = (season: number, round: number, slot: number | null, k: number) => pickTiming({ season, round, slot, teams: 12 }, knotMs(YEAR + 1, k), model);
const readCell = (offset: number, round: number, slot: number | null, k: number): string => {
  const r = readOn(YEAR + 1 + offset, round, slot, k);
  const mark = r.window === "buy" ? " **B**" : r.window === "sell" ? " **S**" : "";
  return `${r.change === 0 && r.raw !== 0 ? `(${pct(r.raw, 0)})` : pct(r.raw, 0)}${mark}${r.seasons ? ` ${r.seasons.same}/${r.seasons.of}` : ""}`;
};
out.push("## The 60-day read on each date", "",
  `What the app says of a pick on the 1st and the 16th: the average move over the next ${HORIZON} days (a window crossing January 1 reads next year's pick as this year's from there). **B** = a buy window: up ${WINDOW.rise * 100}% or more on average at some point ${WINDOW.lookMin}–${WINDOW.lookMax} days out, and up in at least two of every three seasons on file (the count follows). **S** = a sell window (down ${WINDOW.fall * 100}% or more). In brackets: under ${MIN_READ * 100}% with no window open, so not read.`, "",
  ...table(["From", "This 1st top", "This 1st rest", "This 2nd", "This 3rd–4th", "Next 1st", "Next 2nd", "Next 3rd–4th", "Later 1st", "Later 2nd"],
    KNOTS.map((_, k) => [knotName(k),
      readCell(0, 1, 1, k), readCell(0, 1, 9, k), readCell(0, 2, null, k), readCell(0, 3, null, k),
      readCell(1, 1, null, k), readCell(1, 2, null, k), readCell(1, 3, null, k),
      readCell(2, 1, null, k), readCell(2, 2, null, k)])), "");

// Did a season's move come back?
{
  const by = (label: string, list: PickHeld[]): Array<string | number> => {
    const same = list.filter((h) => Math.sign(h.said) === Math.sign(h.did)).length;
    return [label, list.length, list.length ? pct(slopeOf(list), 0).replace("+", "") : "–", list.length ? `${((100 * same) / list.length).toFixed(0)}%` : "–"];
  };
  out.push("## How much of a measured pick move came back", "",
    `Each season is left out in turn: the other seasons' average move over four half-month steps (about ${HORIZON} days) is what the app would have said, the left-out season's own move is what happened. "Came back" is what happened as a share of what was said (100% = the average move repeats in full; 0% = it says nothing about the next season).`, "",
    ...table(["Reads", "Count", "Came back", "Went the same way"], [
      by("Every read", pickHeld),
      by(`Reads of ${MIN_READ * 100}% or more (the ones the app counts)`, pickRead),
      by(`Reads of ${WINDOW.fall * 100}% or more (window-sized)`, pickHeld.filter((h) => Math.abs(h.said) >= WINDOW.fall)),
      ...CLASSES.map((cls) => by(`… ${cls === "this" ? "this year's class" : cls === "next" ? "next year's class" : "later classes"}, ${MIN_READ * 100}% or more`, pickRead.filter((h) => h.cls === cls))),
      ...pickYears.map((y) => by(`… left out: ${y}, ${MIN_READ * 100}% or more`, pickRead.filter((h) => h.year === y))),
    ]), "",
    `**The weight on a pick's move: ${PICK_SHRINK}** (to the nearest 0.05; stage 27 used 0.5 on one season as a call). The pooled share on the reads the app counts is ${pct(pickShare, 0).replace("+", "")}. ${YEAR} left out is the only reading of how far a pattern seen mostly on KeepTradeCut carries to FantasyCalc, the market the app trades on: ${pickOwnShare == null ? "too few reads to say" : pct(pickOwnShare, 0).replace("+", "")}. ${pickOwnShare != null && pickOwnShare < pickShare ? "That is under the pool, so the weight sits half way between the two: one season can't overrule the rest, and it is the only one that speaks for FantasyCalc." : "That is no lower than the pool, so the pool's share is the weight."} The reads overlap (a start every half month, four steps long) and the seasons are few: the season-by-season rows above show how far one season's share sits from another's.`, "");
}

// The scale check: KeepTradeCut's 2026 moves through the curve next to FantasyCalc's own.
{
  const a = pickBoth.ktc, b = pickBoth.fc;
  out.push("**The scale check.** Is a move on KeepTradeCut, read through the curve, the size of the same move on FantasyCalc? " + `${YEAR} has both. A typical 60-day move against the market (one standard deviation), and how far the two sources agree on which way and how much (correlation; 1 = they move together):`, "",
    ...table(["", "60-day stretches", "FantasyCalc's typical move", "KeepTradeCut's, through the curve", "Correlation", "KeepTradeCut's seasons counted at"], [
      ["Next year's and later picks", a.length, a.length ? pct(sd(b), 1).replace("+", "") : "–", a.length ? pct(sd(a), 1).replace("+", "") : "–", a.length ? corr(a, b).toFixed(2) : "–", `×${PICK_SIZE.toFixed(2)}`],
      ...TIERS.map((from, tier) => {
        const list = bothMoves[tier];
        return [`Players priced ${from.toLocaleString("en-US")}${TIERS[tier + 1] ? `–${TIERS[tier + 1].toLocaleString("en-US")}` : " and up"}`, list.length, list.length ? pct(sd(list.map((x) => x[0])), 1).replace("+", "") : "–", list.length ? pct(sd(list.map((x) => x[1])), 1).replace("+", "") : "–", list.length > 2 ? corr(list.map((x) => x[0]), list.map((x) => x[1])).toFixed(2) : "–", `×${PLAYER_SIZE[tier].toFixed(2)}`];
      }),
    ]), "",
    "The last column is the first typical move over the second: every KeepTradeCut move in the seasons before " + `${YEAR} is counted at it (the tables in this report are after it), so a path built from those seasons is the size FantasyCalc's would have been. The correlation says how much of a stretch's move the two crowds share. They are different markets (KeepTradeCut's is votes, FantasyCalc's is trades), so a pattern seen on one is a pattern on the other only as far as the left-out seasons say.`, "");
}

// Players.
const cellText = (c: Cell | undefined) => (c ? `${c.kept ? "**" : ""}${pct(c.mean)}${c.kept ? "**" : ""} ±${(c.se * 100).toFixed(1)} (${c.agree}/${c.years!.length})` : "–");
out.push("## Players: the 60-day move by price band, group and part of the year", "",
  `A season's number is the mean of every player-week's 60-day move in the cell (each cut off at −60% / +100%; a player the site dropped inside the window counts as −60%), and a season counts with ${MIN_SEASON_PLAYERS}+ players in the cell. Shown: the seasons' average, ± its standard error from season to season, and in brackets how many seasons went the average's way of how many are on file. **Bold** = kept: ${MIN_SEASONS}+ seasons, all but one agreeing, the average ${MIN_SE} standard errors and ${MIN_MOVE * 100}% or more from zero. Young = ${YOUNG_AGE} or younger; old = QB ${OLD_AGE.QB}+, RB ${OLD_AGE.RB}+, WR ${OLD_AGE.WR}+, TE ${OLD_AGE.TE}+; a rookie from ${knotName(draftStep + 1)} of his draft year to its end. Seasons: ${obsYears.join(", ")} (${obs.length.toLocaleString("en-US")} player-weeks; ${YEAR} is FantasyCalc's and stops at windows starting ${new Date(fc.start + LAST_START * DAY).toISOString().slice(5, 10)}).`, "");
for (let tier = 0; tier < TIERS.length; tier++) {
  out.push(`**${TIERS[tier].toLocaleString("en-US")}${TIERS[tier + 1] ? `–${TIERS[tier + 1].toLocaleString("en-US")}` : " and up"}**`, "",
    ...table(["Group", ...PHASE_NAMES], GROUPS.map((g) => [g, ...PHASES.map((_, phase) => cellText(cells.find((c) => c.tier === tier && c.group === g && c.phase === phase)))])), "");
}
out.push(`${kept.length} of ${cells.length} cells kept.`, "",
  ...(kept.length ? table(["Kept cell", "Average", ...obsYears.map(String)], kept.map((c) => [
    `${TIERS[c.tier].toLocaleString("en-US")}${TIERS[c.tier + 1] ? `–${TIERS[c.tier + 1].toLocaleString("en-US")}` : "+"} ${c.group}, ${PHASE_NAMES[c.phase]}`, pct(c.mean),
    ...obsYears.map((y) => (c.each.has(y) ? `${pct(c.each.get(y)!.m, 0)} (${c.each.get(y)!.n})` : "–")),
  ])) : []), "",
  `**A price band's own drift**, every group and part of the year pooled, a season at a time (the same bar). Where no cell is kept, a kept band's drift is the read, but only from ${MIN_READ * 100}% up; it never opens a window and never prints on a card.`, "",
  ...table(["Price band", "Average 60-day move", "± standard error", "Player-seasons", "Kept"],
    drift.map((d, tier) => [`${TIERS[tier].toLocaleString("en-US")}${TIERS[tier + 1] ? `–${TIERS[tier + 1].toLocaleString("en-US")}` : " and up"}`, pct(d.mean), (d.se * 100).toFixed(1), d.n, d.kept ? (Math.abs(d.mean) >= MIN_READ ? "yes" : `passes the bar, under the ${MIN_READ * 100}% floor: not read`) : "no"])), "");
{
  const sameCells = heldBySeasonCell.filter((h) => Math.sign(h.said) === Math.sign(h.did)).length;
  out.push("**Each season left out in turn.** The cells are fitted on the other seasons (a cell then needs " + `${MIN_SEASONS - 1}+ of them) and read for the players of the season the fit never saw: ${playerHeld.length.toLocaleString("en-US")} player-weeks had a cell's read. Their prices moved **${pct(playerShare, 0).replace("+", "")}** of what the cells said; a left-out season's own cell went the read's way in ${sameCells} of ${heldBySeasonCell.length}.`, "",
    ...table(["Season left out", "Cell reads (season × cell)", "Came back", "Went the same way"], obsYears.map((y) => {
      const list = playerHeld.filter((h) => h.year === y), cellsOf = heldBySeasonCell.filter((h) => h.year === y);
      return [y, cellsOf.length, list.length ? pct(slopeOf(list), 0).replace("+", "") : "–", cellsOf.length ? `${cellsOf.filter((h) => Math.sign(h.said) === Math.sign(h.did)).length} of ${cellsOf.length}` : "–"];
    })), "",
    `**The weight on a player cell's move: ${PLAYER_SHRINK}** (to the nearest 0.05; the pooled share ${pct(playerShare, 0).replace("+", "")}, ${YEAR} left out ${playerOwnShare == null ? "too few reads to say" : pct(playerOwnShare, 0).replace("+", "")}, and where FantasyCalc's season is the lower of the two the weight sits half way between, as for picks). Stage 27 kept cells on one season at 0.5; held out by player inside that season they had come back at 47%, which said the cells weren't one player's story, not that the next season would repeat them. This is the second question.`, "");
}

// A sharp move, and what followed (not shipped).
{
  const seasonStart = dayOfYear(9, 8);
  const bins: Array<[string, number, number]> = [["down 20%+", -9, -0.2], ["down 10–20%", -0.2, -0.1], ["down 5–10%", -0.1, -0.05], ["within 5%", -0.05, 0.05], ["up 5–10%", 0.05, 0.1], ["up 10–20%", 0.1, 0.2], ["up 20%+", 0.2, 9]];
  const rows: Array<Array<string | number>> = [];
  for (const [label, keep] of [["January–August", (o: Obs) => o.day < seasonStart], ["In season", (o: Obs) => o.day >= seasonStart]] as Array<[string, (o: Obs) => boolean]>) {
    // Next to the same price band on the same day of the same season, so the band's own drift isn't read as the move's doing.
    const base = new Map<string, number[]>();
    const list = obs.filter((o) => keep(o) && o.past30 != null && o.tier >= 1);
    for (const o of list) { const key = `${o.season}|${o.day}|${o.tier}`; if (!base.has(key)) base.set(key, []); base.get(key)!.push(o.r); }
    rows.push([label, ...bins.map(([, lo, hi]) => {
      const xs = list.filter((o) => o.past30! >= lo && o.past30! < hi);
      const each = obsYears.map((y) => xs.filter((o) => o.season === y)).filter((ys) => ys.length >= 15).map((ys) => mean(ys.map((o) => o.r - mean(base.get(`${o.season}|${o.day}|${o.tier}`)!))));
      return each.length ? `${pct(mean(each))} (${each.filter((x) => Math.sign(x) === Math.sign(mean(each))).length}/${each.length} seasons)` : "–";
    })]);
  }
  out.push("## After a sharp move", "",
    "A player's price move over the last 30 days, and his next 60 days next to the players in his price band on the same day (value 1,000+): the seasons' average, and how many seasons went that way.", "",
    ...table(["When", ...bins.map(([n]) => n)], rows), "",
    "**Not shipped as a window.** A price move by itself doesn't open one; the engine's own spike note (a jump the model hasn't followed) stays as it is.", "");
}

// What a pick turned into (FantasyCalc's season).
{
  const D = fc.days;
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
    `The ${YEAR} class on FantasyCalc: the slot picks' prices added up before the draft, then the rookies ranked in those places by price on May 15 (a stand-in for who went where), followed to September 1 and the last day. Plain prices, not against the market. One class.`, "",
    ...table(["Picks", "Jan 16", "Apr 16", "May 1", "The rookies, May 15", "Sep 1", "Last day", "Last day vs May 1 pick price", "Spread since May 15"], rows), "",
    "Not shipped as a rule: one class, and a rookie's own price is already in the market the engine reads.", "");
}

// Owners and their own picks (V6).
{
  const D = fc.days;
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
          ...marks.map(([, d]) => { const xs = list.map((p) => clip(relAt(fc, p.v, d) / relAt(fc, p.v, 0) - 1)); return `${pct(mean(xs))} ±${((100 * sd(xs)) / Math.sqrt(Math.max(1, xs.length - 1))).toFixed(1)}`; })]);
      }
    }
    out.push("## Ended last season on injured reserve", "",
      `Players on a reserve list in weeks 17–18 of ${YEAR - 1}, by their price on January 1 (FantasyCalc): the move against the market from January 1.`, "",
      ...table(["Price on Jan 1", "Players", ...marks.map(([n]) => `to ${n}`)], rows), "",
      "Not shipped: the groups are small, and in the offseason the app has no list of who ended the year hurt.", "");
  }
}

// Next to the one-season fit it replaces.
{
  const shipped = path.resolve(__dirname, "../../lib/helpers/priceTiming/models/priceTiming.json");
  const keepFile = path.join(BACKTEST_DIR, `price-timing-${YEAR}-one-season.json`);
  if (!fs.existsSync(keepFile) && fs.existsSync(shipped)) {
    const was = JSON.parse(fs.readFileSync(shipped, "utf8")) as PriceTimingModel;
    if (was.seasons.length === 1) { fs.mkdirSync(BACKTEST_DIR, { recursive: true }); fs.writeFileSync(keepFile, JSON.stringify(was)); }
  }
  if (fs.existsSync(keepFile)) {
    const was = JSON.parse(fs.readFileSync(keepFile, "utf8")) as PriceTimingModel;
    const names: Array<[string, number, number]> = [["This 1st, top third", 0, 1], ["This 2nd", 0, 2], ["This 3rd–4th", 0, 3], ["Next 1st", 1, 1], ["Next 2nd", 1, 2], ["Next 3rd–4th", 1, 3], ["Later 1st", 2, 1], ["Later 2nd", 2, 2]];
    const spans = (m: PriceTimingModel, offset: number, round: number): string => {
      const runs: string[] = [];
      let open: { w: string; from: number; peak: number } | null = null;
      for (let d = 0; d < 365; d += 3) {
        const r = pickTiming({ season: YEAR + 1 + offset, round, slot: 1, teams: 12 }, Date.UTC(YEAR + 1, 0, 1) + d * DAY, m);
        if (open && r.window === open.w) { open.peak = Math.abs(r.peak!.change) > Math.abs(open.peak) ? r.peak!.change : open.peak; continue; }
        if (open) { runs.push(`${open.w} ${new Date(Date.UTC(YEAR + 1, 0, 1) + open.from * DAY).toISOString().slice(5, 10)} to ${new Date(Date.UTC(YEAR + 1, 0, 1) + (d - 3) * DAY).toISOString().slice(5, 10)} (${pct(open.peak, 0)})`); open = null; }
        if (r.window) open = { w: r.window, from: d, peak: r.peak!.change };
      }
      if (open) runs.push(`${open.w} from ${new Date(Date.UTC(YEAR + 1, 0, 1) + open.from * DAY).toISOString().slice(5, 10)} (${pct(open.peak, 0)})`);
      return runs.join("; ") || "none";
    };
    out.push("## Next to the one-season fit (stage 27)", "",
      `The windows each fit opens through a year, on the same rules except that this fit also asks for two of every three seasons to agree. Weights: ${was.shrink} on everything then; ${PICK_SHRINK} on picks and ${PLAYER_SHRINK} on player cells now.`, "",
      ...table(["Pick", `One season (${was.seasons.join(", ")})`, `Now (${model.seasons[0]}–${model.seasons[model.seasons.length - 1]})`], names.map(([label, offset, round]) => [label, spans(was, offset, round), spans(model, offset, round)])), "",
      `Player cells kept then: ${was.players.cells.filter((c) => c.kept).map((c) => `${was.players.tiers[c.tier]}+ ${c.group} ${was.players.phaseNames[c.phase]} ${pct(c.mean, 0)}`).join("; ") || "none"}.`,
      `Kept now: ${kept.map((c) => `${TIERS[c.tier]}+ ${c.group} ${PHASE_NAMES[c.phase]} ${pct(c.mean, 0)} (${c.agree}/${c.years!.length})`).join("; ") || "none"}.`, "");
  }
}

out.push("## What ships", "",
  `\`lib/helpers/priceTiming/models/priceTiming.json\`: the average pick paths (24 half-month steps a group) with each season's own path beside them, the ${kept.length} kept player cells, a ${HORIZON}-day look, a pick's move counted at ${PICK_SHRINK} and a player cell's at ${PLAYER_SHRINK} where the app ranks on it, no read for an average move under ${MIN_READ * 100}% with no window open, a buy window at an average +${WINDOW.rise * 100}% and a sell window at −${WINDOW.fall * 100}% inside ${WINDOW.lookMin}–${WINDOW.lookMax} days where at least two of every three seasons on file went that way (and at least ${WINDOW.minSeasons} seasons are on file).`, "");

fs.mkdirSync(BACKTEST_DIR, { recursive: true });
const reportFile = path.join(BACKTEST_DIR, `price-timing-${YEAR}.md`);
fs.writeFileSync(reportFile, out.join("\n"));
console.log(`report → ${reportFile}`);
console.log(`sources: FantasyCalc ${YEAR} (${book.players.length} players), KeepTradeCut ${ktcBook.players.length} players, ${ktcPicks.filter((p) => p.from === "page").length} pick pages, ${ktcPicks.filter((p) => p.from === "copies").length} picks from ${sum([...copiesBySeason.values()])} dated copies; ${matched} players on both, curve error ${pct(Math.exp(convError) - 1, 0)}`);
console.log(`picks: seasons ${pickYears.join(", ")}; came back ${pct(pickShare, 0)} on ${pickRead.length} reads of ${MIN_READ * 100}%+ → weight ${PICK_SHRINK}`);
console.log(`players: seasons ${obsYears.join(", ")}; ${kept.length} of ${cells.length} cells kept; came back ${pct(playerShare, 0)} on ${playerHeld.length} held-out player-weeks → weight ${PLAYER_SHRINK}`);
for (const c of kept) console.log(`  kept: ${TIERS[c.tier]}+ ${c.group} ${PHASE_NAMES[c.phase]}: ${pct(c.mean)} ±${(c.se * 100).toFixed(1)} (${c.agree}/${c.years!.length} seasons)`);
if (!noShip) {
  const file = path.resolve(__dirname, "../../lib/helpers/priceTiming/models/priceTiming.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(model, null, 1)}\n`);
  console.log(`model → ${file}`);
}
