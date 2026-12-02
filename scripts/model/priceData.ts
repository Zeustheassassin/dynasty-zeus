// ============================================================
// Offline reader for a year of market prices (stage 27 of the 2026-11-30
// Trade Finder rework plan): FantasyCalc's daily value of every player and
// pick on its list, as fetch-fantasycalc-history.ts saved them, laid out as
// one array a day so price paths can be compared across assets.
//
// Three things the saved files don't hand over directly:
//
//   • the market's level. Every value is read next to the total of the 200
//     most valuable players that day (`market`), so a move is a move against
//     what the asset could be traded for, not the whole list drifting.
//   • this year's rookie picks before their draft. FantasyCalc drops a class
//     from its list once it is drafted, but each player's file keeps up to
//     1,000 of the trades he was in with the value they implied for him, and
//     in a one-for-one trade that value is FantasyCalc's own price that day
//     of the piece on the other side (checked against the listed picks:
//     47,115 one-for-one trades, the same number every time). So a player
//     traded straight up for "2026 Pick 1.06" on March 16 gives that pick's
//     price on March 16.
//   • survivorship. Only assets on the list the day it was saved have a
//     series: a player who fell off it during the year is not here.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { MODEL_DATA } from "./history";

const DAY = 86_400_000;

export type PickBand = "early" | "mid" | "late";
export interface PriceSeries {
  fcId: number;
  name: string;
  /** One value a day from January 1 (NaN before the series starts). */
  values: Float64Array;
}
export interface PlayerSeries extends PriceSeries { pos: string; sleeperId: string | null }
export interface PickSeries extends PriceSeries { season: number; round: number; band: PickBand | null }

export interface PriceBook {
  year: number;
  /** Days covered, from January 1. */
  days: number;
  /** January 1 of the year, UTC. */
  start: number;
  players: PlayerSeries[];
  /** Later classes, as FantasyCalc lists them ("2027 1st", "2027 1st (Early)", …). */
  picks: PickSeries[];
  /** This year's class before its draft, by "round.slot" (12-team slots), from one-for-one trades. NaN on a day with
   *  no trade within SLOT_CARRY days before it. */
  slotPicks: Map<string, Float64Array>;
  /** How many one-for-one trades the slot prices were read from. */
  slotTrades: number;
  /** The 200 most valuable players' values added up, each day. */
  market: Float64Array;
}

/** A slot pick's price carries forward this many days without a new trade. */
const SLOT_CARRY = 10;
const ROUNDS: Record<string, number> = { "1st": 1, "2nd": 2, "3rd": 3, "4th": 4 };

interface FcFile { historicalValues?: Array<{ date: string; value: number }>; impliedValues?: Array<{ date: string; value: number; side1: string; side2: string }> }
interface FcIndex { fetchedAt: string; assets: Array<{ id: number; name: string; pos: string; sleeperId: string | null; value: number }> }

export const yearDir = (year: number): string => path.join(MODEL_DATA, "fantasycalc", String(year));

export function loadPriceBook(year: number): PriceBook {
  const dir = yearDir(year);
  const index = JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8")) as FcIndex;
  const start = Date.UTC(year, 0, 1);
  const dayOf = (date: string): number => {
    const [m, d, y] = date.split("/").map(Number);
    return Math.round((Date.UTC(y, m - 1, d) - start) / DAY);
  };
  const files = new Map<number, FcFile>();
  let days = 0;
  for (const a of index.assets) {
    const file = path.join(dir, `${a.id}.json`);
    if (!fs.existsSync(file)) continue;
    const data = JSON.parse(fs.readFileSync(file, "utf8")) as FcFile;
    files.set(a.id, data);
    for (const h of data.historicalValues ?? []) days = Math.max(days, dayOf(h.date) + 1);
  }
  const series = (rows: Array<{ date: string; value: number }>): Float64Array => {
    const out = new Float64Array(days).fill(NaN);
    for (const r of rows) { const d = dayOf(r.date); if (d >= 0 && d < days) out[d] = r.value; }
    // A day without a row takes the day before's.
    for (let d = 1; d < days; d++) if (Number.isNaN(out[d])) out[d] = out[d - 1];
    return out;
  };

  const players: PlayerSeries[] = [], picks: PickSeries[] = [];
  for (const a of index.assets) {
    const data = files.get(a.id);
    if (!data?.historicalValues?.length) continue;
    const values = series(data.historicalValues);
    if (a.pos === "PICK") {
      const m = /^(\d{4}) (1st|2nd|3rd|4th)(?: \((Early|Mid|Late)\))?$/.exec(a.name);
      if (!m) continue;
      picks.push({ fcId: a.id, name: a.name, values, season: Number(m[1]), round: ROUNDS[m[2]], band: m[3] ? (m[3].toLowerCase() as PickBand) : null });
    } else {
      players.push({ fcId: a.id, name: a.name, values, pos: a.pos, sleeperId: a.sleeperId ? String(a.sleeperId) : null });
    }
  }

  const market = new Float64Array(days);
  for (let d = 0; d < days; d++) {
    const today = players.map((p) => p.values[d]).filter((v) => v > 0).sort((x, y) => y - x);
    let total = 0;
    for (let i = 0; i < Math.min(200, today.length); i++) total += today[i];
    market[d] = total;
  }

  // This year's slot picks, from the one-for-one trades in every player's file.
  const split = (s: string): string[] => s.replace(/<br>/g, " ").split(",").map((x) => x.trim()).filter(Boolean);
  const slotName = new RegExp(`^${year} Pick (\\d+)\\.(\\d+)$`);
  const seen = new Map<string, Map<number, number[]>>();
  let slotTrades = 0;
  for (const p of players) {
    for (const t of files.get(p.fcId)?.impliedValues ?? []) {
      const s1 = split(t.side1), s2 = split(t.side2);
      if (s1.length !== 1 || s2.length !== 1) continue;
      const other = s1[0] === p.name ? s2[0] : s2[0] === p.name ? s1[0] : null;
      const m = other ? slotName.exec(other) : null;
      if (!m || !(t.value > 0)) continue;
      const round = Number(m[1]), slot = Number(m[2]);
      if (round > 4 || slot > 12) continue;
      const d = dayOf(t.date);
      if (d < 0 || d >= days) continue;
      const key = `${round}.${slot}`;
      if (!seen.has(key)) seen.set(key, new Map());
      const byDay = seen.get(key)!;
      if (!byDay.has(d)) byDay.set(d, []);
      byDay.get(d)!.push(t.value);
      slotTrades++;
    }
  }
  const slotPicks = new Map<string, Float64Array>();
  for (const [key, byDay] of seen) {
    const out = new Float64Array(days).fill(NaN);
    let last = -Infinity;
    for (let d = 0; d < days; d++) {
      const list = byDay.get(d);
      if (list) { const s = [...list].sort((x, y) => x - y); out[d] = s[Math.floor(s.length / 2)]; last = d; }
      else if (d - last <= SLOT_CARRY) out[d] = out[d - 1];
    }
    slotPicks.set(key, out);
  }

  return { year, days, start, players, picks, slotPicks, slotTrades, market };
}

/** Day of the year (0 = January 1) of a month and day, in a year that isn't a leap year. */
export function dayOfYear(month: number, day: number): number {
  return Math.round((Date.UTC(2026, month - 1, day) - Date.UTC(2026, 0, 1)) / DAY);
}
