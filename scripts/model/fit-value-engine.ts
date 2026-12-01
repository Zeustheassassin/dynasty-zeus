// ============================================================
// Offline: the value engine's fitted numbers (stage 21 of the 2026-11-30
// Trade Finder rework plan; lib/helpers/valueEngine/).
// ============================================================
//   npx jiti scripts/model/fit-value-engine.ts [--no-ship]
//
//   packageK    a package is worth (Σ vᵏ)^(1/k). The k at which completed
//               trades come out even: in every two-team trade where the sides
//               hold different numbers of pieces, the bigger package's value ÷
//               the smaller one's; k is where the middle trade reads 1.00.
//               From the trades in the leagues the app follows (stage 19's
//               download, FantasyCalc's value that day) and from FantasyCalc's
//               own sample of trades.
//   startable   the chance a player is a starter k seasons from now, by
//               position, what he is this season (not a starter / a starter /
//               a top-third starter, by points a game over 6+ games) and his
//               age. nflverse 2014-2025, default scoring; a logistic fit per
//               position and k on age, age² and the tier. Their sum is his
//               "seasons left as a starter".
//   classes     every QB / RB / WR / TE pick of the 2021-2026 NFL drafts, for
//               the pick curve the engine builds per league format
//               (lib/helpers/valueEngine/slotCurve.ts).
//   draftOrderFactor  real rookie drafts don't take the class in the model's
//               order: the 2026 class's real rookie drafts (the leagues on
//               file), each player at his average pick, against the k-th best
//               rookie by the model.
// Writes lib/helpers/valueEngine/models/valueEngine.json and a report to
// .model-data/backtest/value-engine-fit-2026.md.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { computeLeagueFpts, DEFAULT_SCORING } from "../../lib/helpers/scoring";
import type { PlayerGameRow } from "../../lib/nflverse/ingest";
import { AGE_MID } from "../../lib/projections/nextSeason";
import { nextRowFromDb, type OutlookDbRow } from "../../lib/projections/outlook";
import { MODEL_POSITIONS, modelPosition, playedGame, type ModelPosition } from "../../lib/projections/playerLayer";
import type { RookieModel } from "../../lib/projections/rookieModel";
import { nextWinNowLines, replacementLevels } from "../../lib/projections/winNow";
import rookiesJson from "../../lib/projections/models/rookies.json";
import type { ValueEngineModel } from "../../lib/helpers/valueEngine/model";
import { packageValue } from "../../lib/helpers/valueEngine/packageValue";
import { classProspects, leagueSlotCurve } from "../../lib/helpers/valueEngine/slotCurve";
import { dayOf, loadLeagues, loadOffers, loadPlayers, loadTransactions, Market, txTime } from "./finderData";
import { BACKTEST_DIR, loadPlayerGames, loadPlayerIds, MODEL_DATA } from "./history";
import { fitLogistic, predictLogistic, type LogisticRow } from "./logisticFit";
import { loadDraftPicks } from "./rookieData";

const args = process.argv.slice(2);
const noShip = args.includes("--no-ship");
const ROOKIES = rookiesJson as unknown as RookieModel;
const DAY = 86_400_000;
const STANDARD_SLOTS = ["QB", "RB", "RB", "WR", "WR", "WR", "TE", "FLEX", "FLEX", "SUPER_FLEX"];
const CLASSES = [2021, 2022, 2023, 2024, 2025, 2026];
/** Picks kept per class (later ones add nothing above replacement in any format). */
const CLASS_LAST_PICK = 180;

const sum = (xs: readonly number[]) => xs.reduce((s, v) => s + v, 0);
const mean = (xs: readonly number[]) => (xs.length ? sum(xs) / xs.length : NaN);
const quantile = (xs: readonly number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))] : NaN; };
const median = (xs: readonly number[]) => quantile(xs, 0.5);
const table = (headers: string[], rows: Array<Array<string | number>>): string[] => [
  `| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`),
];
const out: string[] = ["# The value engine: the fitted numbers", "", `Built ${new Date().toISOString().slice(0, 10)}.`, ""];

// ── packageK ─────────────────────────────────────────────────

const market = new Market();
const directory = loadPlayers();
const leagues = loadLeagues();
const txByLeague = loadTransactions();
{
  // This season's rookie picks before the draft: FantasyCalc's numbers as the app saved them on the user's offers
  // (finder-measure.ts does the same; its list no longer carries those picks).
  const points = new Map<string, Array<{ day: number; value: number }>>();
  for (const o of loadOffers()) {
    for (const p of [...o.give_picks, ...o.receive_picks]) {
      const m = /^2026 (\d)\.(\d\d)/.exec(p.label);
      if (!m || !(p.value > 0)) continue;
      const k = `${m[1]}.${Number(m[2])}`;
      if (!points.has(k)) points.set(k, []);
      points.get(k)!.push({ day: dayOf(Date.parse(o.attempted_at)), value: p.value });
    }
  }
  const roundFallback = [0, 3000, 1500, 1000, 750, 200];
  market.setRookiePickCurve((slot, round, day) => {
    for (const s of [Math.round(slot), Math.round(slot) - 1, Math.round(slot) + 1, Math.round(slot) - 2, Math.round(slot) + 2]) {
      const list = points.get(`${round}.${s}`);
      if (!list?.length) continue;
      const near = list.filter((p) => Math.abs(p.day - day) <= 25);
      return median((near.length ? near : list).map((p) => p.value));
    }
    return roundFallback[round] ?? 0;
  });
}

type Pair = [number[], number[]];
const leaguePairs: Pair[] = [];
for (const [leagueId, list] of txByLeague) {
  const lg = leagues.get(leagueId) ?? null;
  for (const tx of list) {
    if (tx.type !== "trade" || (tx.roster_ids ?? []).length !== 2) continue;
    const at = txTime(tx) - 1000;
    const owned = lg ? lg.picksAt(at) : [];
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
    const [a, b] = tx.roster_ids.map(Number).map(side);
    if (!a.length || !b.length || [...a, ...b].some((v) => !(v > 0)) || sum(a) < 500 || sum(b) < 500) continue;
    leaguePairs.push([a, b]);
  }
}
const fcPairs: Pair[] = [];
{
  const YEAR0 = Date.UTC(2026, 0, 1);
  for (const t of market.sampleTrades()) {
    const at = YEAR0 + t.day * DAY;
    const value = (name: string): number | null => {
      const id = market.idForName(name);
      if (!id) return null;
      return id.startsWith("PICK:") ? market.pickByName(name, at) : market.dyn(id, at);
    };
    const a = t.side1.map(value), b = t.side2.map(value);
    if (!a.length || !b.length || [...a, ...b].some((v) => v == null || !(v > 0))) continue;
    if (sum(a as number[]) < 500 || sum(b as number[]) < 500) continue;
    fcPairs.push([a as number[], b as number[]]);
  }
}
/** The middle uneven trade's bigger package ÷ smaller package, in logs, at k. */
const leanAt = (pairs: readonly Pair[], k: number): number =>
  median(pairs.filter(([x, y]) => x.length !== y.length).map(([x, y]) => (x.length < y.length ? 1 : -1) * Math.log(packageValue(y, k) / packageValue(x, k))));
/** The k where the lean is 0 (the lean falls as k rises). */
const evenK = (pairs: readonly Pair[]): number => {
  let lo = 1, hi = 4;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (leanAt(pairs, mid) > 0) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
};
const shapeOf = ([x, y]: Pair) => { const [f, m] = [Math.min(x.length, y.length), Math.max(x.length, y.length)]; return f === 1 && m === 2 ? "1 for 2" : f === 1 ? "1 for 3+" : f === 2 ? "2 for 3+" : "3+ for more"; };
const unevenLeague = leaguePairs.filter(([x, y]) => x.length !== y.length), unevenFc = fcPairs.filter(([x, y]) => x.length !== y.length);
const kLeague = evenK(leaguePairs), kFc = evenK(fcPairs);
// The leagues the app follows are the user's own market; FantasyCalc's sample is far bigger. Each counts half.
const packageK = Math.round(((kLeague + kFc) / 2) * 20) / 20;
console.log(`packageK: leagues ${kLeague.toFixed(2)} (${unevenLeague.length} uneven trades), FantasyCalc ${kFc.toFixed(2)} (${unevenFc.length}); shipped ${packageK}`);
out.push("## A package's value", "",
  `(Σ vᵏ)^(1/k). The k at which the middle uneven trade comes out even: **${kLeague.toFixed(2)}** in the leagues the app follows (${unevenLeague.length} trades with different piece counts, of ${leaguePairs.length} valued), **${kFc.toFixed(2)}** in FantasyCalc's sample (${unevenFc.length} of ${fcPairs.length}). Shipped: **${packageK}** (the two averaged, to the nearest 0.05).`, "",
  ...table(["Shape", "League trades", "Even at k", "FantasyCalc trades", "Even at k", `Bigger ÷ smaller package at k = ${packageK} (league / FantasyCalc, median)`],
    ["1 for 2", "1 for 3+", "2 for 3+", "3+ for more"].map((shape) => {
      const l = unevenLeague.filter((p) => shapeOf(p) === shape), f = unevenFc.filter((p) => shapeOf(p) === shape);
      return [shape, l.length, l.length >= 20 ? evenK(l).toFixed(2) : "–", f.length, f.length >= 20 ? evenK(f).toFixed(2) : "–",
        `${l.length ? Math.exp(leanAt(l, packageK)).toFixed(2) : "–"} / ${f.length ? Math.exp(leanAt(f, packageK)).toFixed(2) : "–"}`];
    })), "",
  `How far apart the two sides of a completed trade are at k = ${packageK} (the bigger ÷ the smaller, every shape): league median ${median(leaguePairs.map(([x, y]) => Math.exp(Math.abs(Math.log(packageValue(x, packageK) / packageValue(y, packageK)))))).toFixed(2)}, 75th ${quantile(leaguePairs.map(([x, y]) => Math.exp(Math.abs(Math.log(packageValue(x, packageK) / packageValue(y, packageK))))), 0.75).toFixed(2)}, 90th ${quantile(leaguePairs.map(([x, y]) => Math.exp(Math.abs(Math.log(packageValue(x, packageK) / packageValue(y, packageK))))), 0.9).toFixed(2)}.`, "");

// ── startable ────────────────────────────────────────────────

const FIRST = 2014, LAST = 2025;
const STARTABLE_CUT: Record<ModelPosition, number> = { QB: 24, RB: 30, WR: 42, TE: 14 };
const MIN_GAMES = 6;
const MAX_K = 8;
const AGE_FROM = 21, AGE_TO: Record<ModelPosition, number> = { QB: 41, RB: 34, WR: 36, TE: 37 };

interface SeasonLine { ppg: number; games: number; total: number; pos: ModelPosition }
const bySeason = new Map<number, Map<string, SeasonLine>>();
const tierOf = new Map<number, Map<string, 0 | 1 | 2>>();
const birth = new Map<string, string>();
for (let S = FIRST; S <= LAST; S++) {
  if (!fs.existsSync(path.join(MODEL_DATA, "nflverse", String(S), "player_games.json"))) continue;
  for (const i of loadPlayerIds(S)) if (i.birth_date) birth.set(i.gsis_id, i.birth_date);
  const map = new Map<string, SeasonLine>();
  for (const g of loadPlayerGames(S) as PlayerGameRow[]) {
    const pos = modelPosition(g.position);
    if (!pos || !playedGame(g)) continue;
    const cur = map.get(g.gsis_id) ?? { ppg: 0, games: 0, total: 0, pos };
    cur.total += computeLeagueFpts(g.stats ?? {}, DEFAULT_SCORING, pos);
    cur.games += 1;
    map.set(g.gsis_id, cur);
  }
  for (const s of map.values()) s.ppg = s.games ? s.total / s.games : 0;
  bySeason.set(S, map);
  const tiers = new Map<string, 0 | 1 | 2>();
  for (const pos of MODEL_POSITIONS) {
    const ranked = [...map].filter(([, s]) => s.pos === pos && s.games >= MIN_GAMES).sort((a, b) => b[1].ppg - a[1].ppg);
    ranked.slice(0, STARTABLE_CUT[pos]).forEach(([id], i) => tiers.set(id, i < Math.ceil(STARTABLE_CUT[pos] / 3) ? 2 : 1));
  }
  tierOf.set(S, tiers);
}
const seasons = [...bySeason.keys()].sort((a, b) => a - b);
const ageAt = (gsis: string, season: number): number | null => {
  const b = birth.get(gsis);
  return b ? (Date.parse(`${season}-09-01`) - Date.parse(b)) / (365.25 * DAY) : null;
};

const startable = {} as ValueEngineModel["startable"];
out.push("## Seasons left as a starter", "",
  `nflverse ${seasons[0]}–${seasons[seasons.length - 1]}, default scoring. A starter in a season = among the best ${MODEL_POSITIONS.map((p) => `${STARTABLE_CUT[p]} ${p}s`).join(", ")} by points a game (${MIN_GAMES}+ games); the top third of those are the top tier. Everyone with 50+ points and 4+ games in a season is a row. The chance he is a starter k seasons later, by a logistic fit per position and k (age, age², tier).`, "");
for (const pos of MODEL_POSITIONS) {
  const mid = AGE_MID[pos];
  const rowsByK: LogisticRow[][] = Array.from({ length: MAX_K }, () => []);
  let n = 0;
  for (const S of seasons) {
    for (const [gsis, s] of bySeason.get(S)!) {
      if (s.pos !== pos || s.total < 50 || s.games < 4) continue;
      const age = ageAt(gsis, S);
      if (age == null) continue;
      n++;
      const tier = tierOf.get(S)!.get(gsis) ?? 0;
      const a = Math.min(AGE_TO[pos], Math.max(AGE_FROM, age)) - mid;
      for (let k = 1; k <= MAX_K; k++) {
        const later = tierOf.get(S + k);
        if (!later) continue;
        rowsByK[k - 1].push({ x: { a, a2: a * a, starter: tier >= 1 ? 1 : 0, top: tier === 2 ? 1 : 0, topAge: tier === 2 ? a : 0 }, y: later.has(gsis) ? 1 : 0 });
      }
    }
  }
  const fits = rowsByK.map((rows) => fitLogistic(rows, ["a", "a2", "starter", "top", "topAge"], 1));
  const chance: number[][][] = [0, 1, 2].map((tier) => {
    const list: number[][] = [];
    for (let age = AGE_FROM; age <= AGE_TO[pos]; age++) {
      const a = age - mid;
      list.push(fits.map((f) => Math.round(1000 * predictLogistic(f, { a, a2: a * a, starter: tier >= 1 ? 1 : 0, top: tier === 2 ? 1 : 0, topAge: tier === 2 ? a : 0 })) / 1000));
    }
    return list;
  });
  // An older player never has a better chance than a younger one of the same tier once past the position's middle age.
  for (const tier of [0, 1, 2]) {
    for (let k = 0; k < MAX_K; k++) {
      for (let i = 1; i < chance[tier].length; i++) {
        if (AGE_FROM + i > mid && chance[tier][i][k] > chance[tier][i - 1][k]) chance[tier][i][k] = chance[tier][i - 1][k];
      }
    }
  }
  startable[pos] = { ageFrom: AGE_FROM, ageTo: AGE_TO[pos], chance };
  // What happened, raw, next to the fit (k = 1 and 3), starters and top starters together by age band.
  const bands: Array<[number, number]> = [[21, 23], [24, 25], [26, 27], [28, 29], [30, 31], [32, 45]];
  const rawRow = (k: number, tierMin: number) => bands.map(([lo, hi]) => {
    const rows = rowsByK[k - 1].filter((r) => { const age = r.x.a + mid; return age >= lo - 0.5 && age < hi + 0.5 && (tierMin === 1 ? r.x.starter === 1 : r.x.starter === 0); });
    if (rows.length < 15) return "–";
    const fitMean = mean(rows.map((r) => predictLogistic(fits[k - 1], r.x)));
    return `${Math.round(100 * mean(rows.map((r) => r.y)))}% / ${Math.round(100 * fitMean)}% (${rows.length})`;
  });
  const left = (tier: number, age: number) => sum(chance[tier][Math.min(AGE_TO[pos], Math.max(AGE_FROM, age)) - AGE_FROM]).toFixed(1);
  out.push(`### ${pos} (${n} player-seasons)`, "",
    ...table(["Happened / fitted (rows)", ...bands.map(([lo, hi]) => (hi > 40 ? `${lo}+` : `${lo}–${hi}`))], [
      ["Starters: a starter next season", ...rawRow(1, 1)], ["Starters: a starter in 3 seasons", ...rawRow(3, 1)],
      ["Not starters: a starter next season", ...rawRow(1, 0)], ["Not starters: a starter in 3 seasons", ...rawRow(3, 0)],
    ]), "",
    `Seasons left as a starter over the next ${MAX_K} (top starter / starter / not a starter): ${[22, 24, 26, 28, 30, 32, 34].filter((a) => a <= AGE_TO[pos]).map((a) => `age ${a}: ${left(2, a)} / ${left(1, a)} / ${left(0, a)}`).join("; ")}.`, "");
}

// ── classes + the draft-order factor ─────────────────────────

const classes: ValueEngineModel["classes"] = {};
for (const p of loadDraftPicks()) {
  if (!CLASSES.includes(p.season) || p.pick > CLASS_LAST_PICK) continue;
  const pos = modelPosition(p.pos);
  if (!pos) continue;
  (classes[String(p.season)] ??= []).push([pos, p.pick]);
}
for (const list of Object.values(classes)) list.sort((a, b) => a[1] - b[1]);

// Replacement at default scoring in a 12-team Superflex league, from the next-season save stage 20 exported.
const nextFile = path.join(MODEL_DATA, "direction", "outlook-next.json");
if (!fs.existsSync(nextFile)) throw new Error(`${nextFile} missing: run npx jiti scripts/model/fit-direction.ts first`);
const nextSave = JSON.parse(fs.readFileSync(nextFile, "utf8")) as { season: number; week: number; rows: OutlookDbRow[] };
const next = nextSave.rows.map(nextRowFromDb);
const replacement = replacementLevels(nextWinNowLines(next, DEFAULT_SCORING), STANDARD_SLOTS, 12);
const replWeek = Object.fromEntries(MODEL_POSITIONS.map((p) => [p, replacement[p] / 17])) as Record<ModelPosition, number>;

// The newest class's real rookie drafts: each rookie's average pick over the 12-team leagues on file.
const NEWEST = Math.max(...CLASSES);
const pickBySleeper = new Map<string, { pos: ModelPosition; pick: number }>();
{
  // His Sleeper id: through the next-season save's gsis id, else by name and position among Sleeper's first-year players.
  const sleeperByGsis = new Map(nextSave.rows.filter((r) => r.sleeper_id).map((r) => [r.gsis_id, String(r.sleeper_id)]));
  const norm = (name: string | null | undefined) => String(name ?? "").toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, "").replace(/[^a-z]/g, "");
  const byName = new Map<string, string>();
  for (const p of Object.values(directory)) if ((p.years_exp ?? 9) <= 0) byName.set(`${norm(p.full_name)}|${modelPosition(p.position)}`, p.player_id);
  for (const p of loadDraftPicks()) {
    const pos = modelPosition(p.pos);
    if (p.season !== NEWEST || !pos) continue;
    const id = (p.gsis_id && sleeperByGsis.get(p.gsis_id)) || byName.get(`${norm(p.name)}|${pos}`);
    if (id) pickBySleeper.set(id, { pos, pick: p.pick });
  }
}
const taken = new Map<string, number[]>();
let rookieDrafts = 0;
for (const lg of leagues.values()) {
  if (lg.file.league.total_rosters !== 12 || !lg.file.league.roster_positions.includes("SUPER_FLEX")) continue;
  for (const d of lg.file.drafts) {
    if (Number(d.season) !== NEWEST || d.status !== "complete" || (d.settings?.rounds ?? 99) > 6) continue;
    const picks = lg.file.draftPicks[d.draft_id] ?? [];
    if (picks.length < 24) continue;
    rookieDrafts++;
    for (const p of picks) { if (!taken.has(p.player_id)) taken.set(p.player_id, []); taken.get(p.player_id)!.push(p.pick_no); }
  }
}
// A rookie's place = his average pick where taken (not taken in a draft = one past its last pick, 49).
const adp = [...taken].map(([id, list]) => ({ id, adp: (sum(list) + (rookieDrafts - list.length) * 49) / Math.max(1, rookieDrafts), n: list.length }))
  .filter((r) => r.n >= rookieDrafts * 0.25).sort((a, b) => a.adp - b.adp);
const modelOrder = classProspects(classes[String(NEWEST)], ROOKIES, DEFAULT_SCORING, replWeek);
const parOfPick = new Map(modelOrder.map((p) => [`${p.pos}|${p.pick}`, p.total]));
const realTotals = adp.map((r) => { const who = pickBySleeper.get(r.id); return who ? parOfPick.get(`${who.pos}|${who.pick}`) ?? 0 : 0; });
// Compared over bands of picks for the report. One class is too little to ship a factor per band (picks 13–18 alone
// swing with two or three quarterbacks), so one number ships: the first 48 picks together.
const FACTOR_BANDS: Array<[number, number]> = [[1, 3], [4, 6], [7, 12], [13, 18], [19, 24], [25, 36], [37, 48]];
const bandRows: Array<Array<string | number>> = [];
for (const [lo, hi] of FACTOR_BANDS) {
  const real = sum(realTotals.slice(lo - 1, hi)), best = sum(modelOrder.slice(lo - 1, hi).map((p) => p.total));
  const f = best > 0 ? Math.min(1, real / best) : 1;
  bandRows.push([`${lo}–${hi}`, best.toFixed(1), real.toFixed(1), f.toFixed(2)]);
}
const overall = Math.min(1, sum(realTotals.slice(0, 48)) / Math.max(1e-9, sum(modelOrder.slice(0, 48).map((p) => p.total))));
const draftOrderFactor: number[] = [Math.round(overall * 100) / 100];
console.log(`draft order: ${rookieDrafts} rookie drafts, ${adp.length} rookies; real ÷ model order over the first 48 picks ${overall.toFixed(2)}`);

const shipModel = { classes, draftOrderFactor };
const curve = leagueSlotCurve({ model: shipModel, rookies: ROOKIES, scoring: DEFAULT_SCORING, replacementPerWeek: replWeek });
const plain = leagueSlotCurve({ model: shipModel, rookies: ROOKIES, scoring: DEFAULT_SCORING, replacementPerWeek: replWeek, draftOrder: false });
out.push("## Picks", "",
  `Classes on file: ${CLASSES.map((c) => `${c} (${classes[String(c)]?.length ?? 0})`).join(", ")}. Replacement starter, points a week (12-team Superflex, default scoring, next-season save ${nextSave.season} week ${nextSave.week}): ${MODEL_POSITIONS.map((p) => `${p} ${replWeek[p].toFixed(1)}`).join(", ")}.`, "",
  `**Real drafts against the model's order** (${NEWEST} class, ${rookieDrafts} completed 12-team Superflex rookie drafts on file, ${adp.length} rookies taken in a quarter of them or more). Three seasons' points a week above replacement, added over each band of picks:`, "",
  ...table(["Picks", "The k-th best rookies by the model", "The rookies really taken there", "Real ÷ model"], bandRows), "",
  `Over the first 48 picks: **${overall.toFixed(2)}**, shipped as one factor for every pick (one class is too little for a factor per band).`, "",
  ...table(["Overall pick", "1st season", "2nd", "3rd", "Hit chance", "Before the draft-order factor (3 seasons)"],
    [1, 2, 3, 4, 6, 8, 10, 12, 16, 20, 24, 30, 36, 48].map((k) => [k, curve[k - 1].par[0].toFixed(2), curve[k - 1].par[1].toFixed(2), curve[k - 1].par[2].toFixed(2),
      `${Math.round(100 * curve[k - 1].hit)}%`, sum(plain[k - 1].par).toFixed(2)])), "");

// ── Ship ─────────────────────────────────────────────────────

const model: ValueEngineModel = {
  builtAt: new Date().toISOString().slice(0, 10),
  packageK, startable, startableCut: STARTABLE_CUT, classes, draftOrderFactor,
  notes: {
    packageK: { leagues: Math.round(kLeague * 100) / 100, fantasyCalc: Math.round(kFc * 100) / 100, leagueTrades: unevenLeague.length, fantasyCalcTrades: unevenFc.length },
    startable: { seasons: [seasons[0], seasons[seasons.length - 1]], minGames: MIN_GAMES, maxK: MAX_K },
    draftOrder: { classYear: NEWEST, drafts: rookieDrafts, overall: Math.round(overall * 100) / 100 },
  },
};
if (!noShip) {
  const file = path.resolve(__dirname, "../../lib/helpers/valueEngine/models/valueEngine.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(model) + "\n");
  console.log(`wrote ${file} (${Math.round(fs.statSync(file).size / 1024)} KB)`);
}
fs.mkdirSync(BACKTEST_DIR, { recursive: true });
const report = path.join(BACKTEST_DIR, "value-engine-fit-2026.md");
fs.writeFileSync(report, out.join("\n"));
console.log(`report: ${report}`);
