// ============================================================
// Offline reader for KeepTradeCut's daily Superflex values (stage 27b of the
// 2026-11-30 Trade Finder rework plan), as fetch-keeptradecut-history.ts
// saved them: one array a day from January 1, 2020 for every player and pick
// the site has listed since (retired players and the drafted classes' picks
// included, so a fall isn't hidden by who is still on the list).
//
// The values are KeepTradeCut's own scale (0–9,999, from its keep / trade /
// cut votes), not FantasyCalc's, which the app trades on. fit-price-timing.ts
// turns one into the other on the season both sources cover.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { MODEL_DATA } from "./history";
import type { KtcFile } from "./fetch-keeptradecut-history";

const DAY = 86_400_000;
export const KTC_DIR = path.join(MODEL_DATA, "keeptradecut");
/** Day 0 of every series. */
export const KTC_START = Date.UTC(2020, 0, 1);

export type KtcBand = "early" | "mid" | "late";

export interface KtcSeries {
  id: number;
  name: string;
  pos: string;
  /** Birthday, UTC ms (null = not on the page). */
  born: number | null;
  draftYear: number | null;
  /** One value a day from KTC_START: NaN before the first day on file and after the last; a day without a row
   *  inside takes the day before's. 0 = on file, off the site's list that day. */
  values: Float64Array;
  first: number;
  last: number;
}
export interface KtcPick extends KtcSeries { season: number; round: number; band: KtcBand }

export interface KtcBook {
  /** Days covered from KTC_START. */
  days: number;
  players: KtcSeries[];
  picks: KtcPick[];
}

const ROUNDS: Record<string, number> = { "1st": 1, "2nd": 2, "3rd": 3, "4th": 4 };

export const ktcDay = (yymmdd: string): number =>
  Math.round((Date.UTC(2000 + Number(yymmdd.slice(0, 2)), Number(yymmdd.slice(2, 4)) - 1, Number(yymmdd.slice(4, 6))) - KTC_START) / DAY);
/** Day index (from KTC_START) of a calendar date. */
export const ktcDayOf = (year: number, month: number, day: number): number => Math.round((Date.UTC(year, month - 1, day) - KTC_START) / DAY);

export function loadKtcBook(): KtcBook {
  const files = fs.existsSync(KTC_DIR) ? fs.readdirSync(KTC_DIR).filter((f) => /^\d+\.json$/.test(f)) : [];
  const raw = files.map((f) => JSON.parse(fs.readFileSync(path.join(KTC_DIR, f), "utf8")) as KtcFile).filter((j) => j.sf?.length);
  let days = 0;
  for (const j of raw) days = Math.max(days, ktcDay(j.sf[j.sf.length - 1][0]) + 1);
  const players: KtcSeries[] = [], picks: KtcPick[] = [];
  for (const j of raw) {
    const values = new Float64Array(days).fill(NaN);
    let first = Infinity, last = -Infinity;
    for (const [d, v] of j.sf) {
      const i = ktcDay(d);
      if (i < 0 || i >= days) continue;
      values[i] = v;
      if (i < first) first = i;
      if (i > last) last = i;
    }
    if (!Number.isFinite(first)) continue;
    for (let i = first + 1; i <= last; i++) if (Number.isNaN(values[i])) values[i] = values[i - 1];
    const born = j.birthday && Number(j.birthday) > 0 ? Number(j.birthday) * 1000 : null;
    const base: KtcSeries = { id: j.id, name: j.name, pos: j.pos, born, draftYear: j.draftYear && j.draftYear > 1990 ? j.draftYear : null, values, first, last };
    if (j.pos === "RDP") {
      const m = /^(\d{4}) (Early|Mid|Late) (1st|2nd|3rd|4th)$/.exec(j.name);
      if (m) picks.push({ ...base, season: Number(m[1]), band: m[2].toLowerCase() as KtcBand, round: ROUNDS[m[3]] });
    } else if (j.pos === "QB" || j.pos === "RB" || j.pos === "WR" || j.pos === "TE") {
      players.push(base);
    }
  }
  return { days, players, picks };
}

/** "Ja'Marr Chase" and "JaMarr Chase Jr." read the same: letters only, no suffix. */
export function nameKey(name: string): string {
  return name.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "").replace(/[^a-z]/g, "");
}
