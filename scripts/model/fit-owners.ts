// ============================================================
// Offline: owner profiles (stage 22 of the 2026-11-30 Finder rework plan).
// Fits and checks what the app's owner profiles say about the other owner,
// on every league the app follows, rebuilt as it stood on past dates:
//
//   1. appetite     how often an owner trades next to the other owners in his
//                   leagues, from his own trades here, in his other leagues,
//                   and the league's pace (Poisson, the league's pace as the
//                   exposure: the answer is "x times a typical owner")
//   2. move chance  the chance a rostered player leaves his team in a trade
//                   within 60 days (logistic on value, his place on the
//                   roster, age, how he got there, whether the owner holds
//                   him in other leagues, the owner's appetite, the team's
//                   odds): "hard to pry" = the owner's valuable players with
//                   the lowest chance
//   3. their guys   do owners trade for players they already hold elsewhere?
//   4. the offers   does any of it tell a yes from a no on the user's offers?
//   5. asks         a player an owner offered: does he move soon after?
//                   A position an owner asked for: does he trade for one?
//   6. behavior     does how an owner has traded lately say who takes the
//                   picks, beyond the odds?
//   7. grades       how many trades a season makes an owner / a league busy
//
// Writes lib/helpers/owners/models/owners.json and
// .model-data/backtest/owners-fit-2026.md (git-ignored: it names leaguemates).
//   npx jiti scripts/model/fit-owners.ts
// Needs stage 19's download (fetch-finder-data.ts) and FantasyCalc's history.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { BACKTEST_DIR } from "./history";
import { loadLeagues, loadPlayers, loadOddsLookup, loadTransactions, loadOffers, Market, txTime, ageAt, SEASON, isTradeLogOffer } from "./finderData";
import type { LeagueHistory, Tx, TxPick, Offer } from "./finderData";
import { fitLogistic, predictLogistic, probabilityScores } from "./logisticFit";
import type { LogisticRow } from "./logisticFit";
import { fitGlmRidge } from "./glmFit";
import { predictLinear } from "../../lib/projections/linearModel";
import { appetiteFeatures, moveFeatures, relativeMoveFrom, FADE_AGE, APPETITE_FEATURES, TEAM_FEATURES } from "../../lib/helpers/owners/ownerModel";
import type { MoveInput } from "../../lib/helpers/owners/ownerModel";

const DAY = 86_400_000;
const WINDOW = 60;
const CACHE_START = Date.UTC(SEASON, 2, 19);
const OUT_JSON = path.resolve(__dirname, "../../lib/helpers/owners/models/owners.json");
const OUT_MD = path.join(BACKTEST_DIR, "owners-fit-2026.md");

// ── Small statistics ─────────────────────────────────────────

const sum = (xs: readonly number[]) => xs.reduce((s, v) => s + v, 0);
const mean = (xs: readonly number[]) => (xs.length ? sum(xs) / xs.length : NaN);
const quantile = (xs: readonly number[], p: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const i = p * (s.length - 1), lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
};
const pct = (x: number, d = 0) => (Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : "–");
const num = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : "–");
function auc(pos: readonly number[], neg: readonly number[]): number {
  if (!pos.length || !neg.length) return NaN;
  const all = [...pos.map((v) => ({ v, y: 1 })), ...neg.map((v) => ({ v, y: 0 }))].sort((a, b) => a.v - b.v);
  let i = 0, rankSum = 0;
  while (i < all.length) {
    let j = i;
    while (j < all.length && all[j].v === all[i].v) j++;
    const r = (i + j + 1) / 2;
    for (let k = i; k < j; k++) if (all[k].y) rankSum += r;
    i = j;
  }
  return (rankSum - (pos.length * (pos.length + 1)) / 2) / (pos.length * neg.length);
}
function spearman(a: readonly number[], b: readonly number[]): number {
  const rank = (xs: readonly number[]) => {
    const order = xs.map((v, i) => ({ v, i })).sort((x, y) => x.v - y.v);
    const r = new Array<number>(xs.length);
    let i = 0;
    while (i < order.length) {
      let j = i;
      while (j < order.length && order[j].v === order[i].v) j++;
      for (let k = i; k < j; k++) r[order[k].i] = (i + j + 1) / 2;
      i = j;
    }
    return r;
  };
  const ra = rank(a), rb = rank(b), ma = mean(ra), mb = mean(rb);
  let c = 0, va = 0, vb = 0;
  for (let i = 0; i < ra.length; i++) { c += (ra[i] - ma) * (rb[i] - mb); va += (ra[i] - ma) ** 2; vb += (rb[i] - mb) ** 2; }
  return va && vb ? c / Math.sqrt(va * vb) : NaN;
}
const table = (headers: string[], rows: Array<Array<string | number>>): string[] => [
  `| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`),
];
/** Stable fold for a key (league or owner). */
const foldOf = (key: string, k = 5) => {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return (h >>> 0) % k;
};

// ── Load ─────────────────────────────────────────────────────

const t0 = Date.now();
const market = new Market();
const directory = loadPlayers();
const leagues = loadLeagues();
const oddsOf = loadOddsLookup();
const offers = loadOffers();
const txByLeague = loadTransactions();
const out: string[] = [];
const say = (...lines: string[]) => { out.push(...lines); };

interface Trade { lg: string; at: number; rosters: number[]; adds: Array<[string, number]>; drops: Array<[string, number]>; picks: TxPick[]; creator: string | null; id: string }

/** The end of a league's startup draft (trades during it are draft-slot swaps, not an owner's habits). */
function startupEnd(lg: LeagueHistory): number {
  let end = 0;
  for (const d of lg.file.drafts) {
    if ((d.settings?.rounds ?? 0) <= 6) continue;
    end = Math.max(end, Number(d.last_picked ?? d.start_time ?? 0));
  }
  return end;
}

const trades = new Map<string, Trade[]>();
let dataEnd = 0;
for (const [id, list] of txByLeague) {
  const lg = leagues.get(id);
  if (!lg) continue;
  const cut = startupEnd(lg);
  const keep: Trade[] = [];
  for (const t of list as Tx[]) {
    dataEnd = Math.max(dataEnd, txTime(t));
    if (t.type !== "trade") continue;
    const at = txTime(t);
    if (at <= cut) continue;
    keep.push({
      lg: id, at, rosters: (t.roster_ids ?? []).map(Number), id: t.transaction_id, creator: t.creator ?? null,
      adds: Object.entries(t.adds ?? {}).map(([p, r]) => [p, Number(r)]),
      drops: Object.entries(t.drops ?? {}).map(([p, r]) => [p, Number(r)]),
      picks: t.draft_picks ?? [],
    });
  }
  trades.set(id, keep);
}
const allTrades = [...trades.values()].flat();

/** Owner (Sleeper user id) → their rosters in the leagues on hand. */
const ownerTeams = new Map<string, Array<{ lg: string; rid: number }>>();
for (const lg of leagues.values()) {
  for (const r of lg.file.rosters) {
    if (!r.owner_id) continue;
    if (!ownerTeams.has(r.owner_id)) ownerTeams.set(r.owner_id, []);
    ownerTeams.get(r.owner_id)!.push({ lg: lg.id, rid: Number(r.roster_id) });
  }
}

const rosterCache = new Map<string, Map<number, Set<string>>>();
function rostersOn(lgId: string, at: number): Map<number, Set<string>> {
  const day = Math.floor(at / DAY);
  const key = `${lgId}|${day}`;
  let hit = rosterCache.get(key);
  if (!hit) { hit = leagues.get(lgId)!.rostersAt(day * DAY + DAY - 1); rosterCache.set(key, hit); }
  return hit;
}

/** Trades a roster made in [from, to). */
const tradesIn = (lgId: string, rid: number, from: number, to: number) =>
  (trades.get(lgId) ?? []).filter((t) => t.at >= from && t.at < to && t.rosters.includes(rid)).length;
/** The league's trade sides per team per 60 days in [from, to). */
function leaguePace(lgId: string, from: number, to: number): number {
  const lg = leagues.get(lgId)!;
  const start = Math.max(from, CACHE_START, startupEnd(lg));
  if (to - start < 14 * DAY) return NaN;
  const sides = sum((trades.get(lgId) ?? []).filter((t) => t.at >= start && t.at < to).map((t) => t.rosters.length));
  return (sides / lg.teams) / ((to - start) / DAY / WINDOW);
}
/** A roster's trades per 60 days in [from, to) (NaN when the window is too short). */
function ownPace(lgId: string, rid: number, from: number, to: number): number {
  const lg = leagues.get(lgId)!;
  const start = Math.max(from, CACHE_START, startupEnd(lg));
  if (to - start < 14 * DAY) return NaN;
  return tradesIn(lgId, rid, start, to) / ((to - start) / DAY / WINDOW);
}
/** The same owner's pace in his other leagues on hand. */
function otherPace(owner: string | null, lgId: string, from: number, to: number): { pace: number; n: number } {
  if (!owner) return { pace: NaN, n: 0 };
  const paces = (ownerTeams.get(owner) ?? []).filter((t) => t.lg !== lgId).map((t) => ownPace(t.lg, t.rid, from, to)).filter(Number.isFinite);
  return { pace: paces.length ? mean(paces) : NaN, n: paces.length };
}

say(`# Owner profiles: fit and check (${new Date().toISOString().slice(0, 10)})`, "",
  `${leagues.size} leagues, ${allTrades.length} completed trades after each league's startup draft (cached from ${new Date(CACHE_START).toISOString().slice(0, 10)}), ${ownerTeams.size} owners. Data ends ${new Date(dataEnd).toISOString().slice(0, 10)}.`, "");

// ── 1. Appetite ──────────────────────────────────────────────

const CUTOFFS = [Date.UTC(SEASON, 5, 1), Date.UTC(SEASON, 6, 1), Date.UTC(SEASON, 7, 1), Date.UTC(SEASON, 8, 1), Date.UTC(SEASON, 8, 20), Date.UTC(SEASON, 9, 1)]
  .filter((d) => d + WINDOW * DAY <= dataEnd + DAY);
const LOOKBACK = 180;

interface ARow { lg: string; rid: number; owner: string; D: number; y: number; exposure: number; x: number[]; own: number; other: number; nOther: number }
const aRows: ARow[] = [];
for (const D of CUTOFFS) {
  for (const lg of leagues.values()) {
    const paceAhead = leaguePace(lg.id, D, D + WINDOW * DAY);
    const paceBefore = leaguePace(lg.id, D - LOOKBACK * DAY, D);
    if (!Number.isFinite(paceAhead) || !Number.isFinite(paceBefore) || startupEnd(lg) > D - 30 * DAY) continue;
    for (const r of lg.file.rosters) {
      const rid = Number(r.roster_id), owner = r.owner_id ?? "";
      const own = ownPace(lg.id, rid, D - LOOKBACK * DAY, D);
      const recent = ownPace(lg.id, rid, D - WINDOW * DAY, D);
      const other = otherPace(owner, lg.id, D - LOOKBACK * DAY, D);
      if (!Number.isFinite(own)) continue;
      aRows.push({
        lg: lg.id, rid, owner, D, y: tradesIn(lg.id, rid, D, D + WINDOW * DAY), exposure: paceAhead, own, other: other.pace, nOther: other.n,
        x: appetiteFeatures({ ownPace: own, recentPace: Number.isFinite(recent) ? recent : own, otherPace: other.pace, otherLeagues: other.n, leaguePace: paceBefore }),
      });
    }
  }
}

function fitAppetite(rows: readonly ARow[]) {
  return fitGlmRidge(APPETITE_FEATURES, rows.map((r) => r.x), rows.map((r) => r.y / Math.max(r.exposure, 1e-3)), 4, "log", rows.map((r) => Math.max(r.exposure, 1e-3)));
}
/** Poisson deviance per row. */
const pDev = (y: number, mu: number) => 2 * ((y > 0 ? y * Math.log(y / mu) : 0) - (y - mu));
{
  // Held out by owner (an owner's teams move together), 5 folds.
  const preds = new Map<ARow, number>();
  for (let f = 0; f < 5; f++) {
    const train = aRows.filter((r) => foldOf(r.owner) !== f), test = aRows.filter((r) => foldOf(r.owner) === f);
    const m = fitAppetite(train);
    for (const r of test) preds.set(r, Math.exp(predictLinear(m, r.x)) * r.exposure);
  }
  const devModel = mean(aRows.map((r) => pDev(r.y, preds.get(r)!)));
  const devLeague = mean(aRows.map((r) => pDev(r.y, r.exposure)));
  const devOwn = mean(aRows.map((r) => pDev(r.y, Math.max(0.02, r.own))));
  const rho = spearman(aRows.map((r) => preds.get(r)!), aRows.map((r) => r.y));
  const groups = new Map<string, ARow[]>();
  for (const r of aRows) { const k = `${r.lg}|${r.D}`; if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(r); }
  const within: number[] = [], withinOwn: number[] = [];
  for (const g of groups.values()) {
    if (g.every((r) => r.y === g[0].y)) continue;
    const a = spearman(g.map((r) => preds.get(r)!), g.map((r) => r.y)), b = spearman(g.map((r) => r.own), g.map((r) => r.y));
    if (Number.isFinite(a)) within.push(a);
    if (Number.isFinite(b)) withinOwn.push(b);
  }
  const mult = aRows.filter((r) => r.exposure > 0.05).map((r) => preds.get(r)! / r.exposure);
  const rhoOwn = spearman(aRows.map((r) => r.own), aRows.map((r) => r.y));
  // Calibration by fifths of the prediction.
  const byFifth: Array<Array<string | number>> = [];
  const sorted = [...aRows].sort((a, b) => preds.get(a)! - preds.get(b)!);
  for (let q = 0; q < 5; q++) {
    const part = sorted.slice(Math.floor((q * sorted.length) / 5), Math.floor(((q + 1) * sorted.length) / 5));
    byFifth.push([`${q + 1}`, num(mean(part.map((r) => preds.get(r)! / r.exposure))), num(mean(part.map((r) => preds.get(r)!))), num(mean(part.map((r) => r.y))), pct(mean(part.map((r) => (r.y > 0 ? 1 : 0))))]);
  }
  say("## 1. Appetite: how often an owner trades next to a typical owner", "",
    `${aRows.length} team-windows (cutoffs ${CUTOFFS.map((d) => new Date(d).toISOString().slice(5, 10)).join(", ")}; the next ${WINDOW} days; his trades in the ${LOOKBACK} days before, here and in his other leagues). Held out by owner, five ways.`, "",
    ...table(["Prediction", "Poisson deviance a team", "Rank agreement with trades made"], [
      ["The league's pace for everyone", num(devLeague, 3), "–"],
      ["His own pace here, as is", num(devOwn, 3), num(rhoOwn, 3)],
      ["The fit", num(devModel, 3), num(rho, 3)],
    ]), "", `Inside one league and window (who in the league trades more), rank agreement: the fit ${num(mean(within), 3)}, his own pace ${num(mean(withinOwn), 3)} (${within.length} league-windows). The multiplier: 10th ${num(quantile(mult, 0.1))}, 50th ${num(quantile(mult, 0.5))}, 90th ${num(quantile(mult, 0.9))}, 99th ${num(quantile(mult, 0.99))}.`, "", "By fifths of the fit (held out):", "",
    ...table(["Fifth", "x a typical owner", "Trades expected", "Trades made", "Made 1+"], byFifth), "");
}
{
  const variants: Array<[string, number[]]> = [["own + league", [0, 4]], ["+ recent", [0, 1, 4]], ["+ other leagues (the fit)", [0, 1, 2, 3, 4]], ["own + other leagues + league", [0, 2, 3, 4]]];
  const rowsOut: Array<Array<string | number>> = [];
  for (const [label, cols] of variants) {
    const preds = new Map<ARow, number>();
    for (let f = 0; f < 5; f++) {
      const train = aRows.filter((r) => foldOf(r.owner) !== f), test = aRows.filter((r) => foldOf(r.owner) === f);
      const names = cols.map((c) => APPETITE_FEATURES[c]);
      const m = fitGlmRidge(names, train.map((r) => cols.map((c) => r.x[c])), train.map((r) => r.y / Math.max(r.exposure, 1e-3)), 4, "log", train.map((r) => Math.max(r.exposure, 1e-3)));
      for (const r of test) preds.set(r, Math.exp(predictLinear(m, cols.map((c) => r.x[c]))) * r.exposure);
    }
    const groups = new Map<string, ARow[]>();
    for (const r of aRows) { const k = `${r.lg}|${r.D}`; if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(r); }
    const within: number[] = [];
    for (const g of groups.values()) { if (g.every((r) => r.y === g[0].y)) continue; const a = spearman(g.map((r) => preds.get(r)!), g.map((r) => r.y)); if (Number.isFinite(a)) within.push(a); }
    // Owners with another league on hand only: does the other leagues' pace order them better?
    const multi = aRows.filter((r) => r.nOther > 0);
    rowsOut.push([label, num(mean(aRows.map((r) => pDev(r.y, preds.get(r)!))), 4), num(mean(multi.map((r) => pDev(r.y, preds.get(r)!))), 4), num(mean(within), 3)]);
  }
  say("Which inputs earn their place (held out by owner):", "", ...table(["Inputs", "Deviance a team", "Owners with other leagues", "Rank inside a league"], rowsOut), "");
}
const appetiteModel = fitAppetite(aRows);
say("Fitted (all rows): " + APPETITE_FEATURES.map((f, j) => `${f} ${num(appetiteModel.beta[j] / (appetiteModel.sds[j] || 1), 3)}`).join(", ") + `, intercept ${num(appetiteModel.intercept, 3)} (per unit of each feature).`, "");
const appetiteAt = (lgId: string, rid: number, owner: string | null, at: number): number => {
  const own = ownPace(lgId, rid, at - LOOKBACK * DAY, at);
  const recent = ownPace(lgId, rid, at - WINDOW * DAY, at);
  const other = otherPace(owner, lgId, at - LOOKBACK * DAY, at);
  const pace = leaguePace(lgId, at - LOOKBACK * DAY, at);
  if (!Number.isFinite(own)) return 1;
  return Math.exp(predictLinear(appetiteModel, appetiteFeatures({
    ownPace: own, recentPace: Number.isFinite(recent) ? recent : own, otherPace: other.pace, otherLeagues: other.n, leaguePace: Number.isFinite(pace) ? pace : 1,
  })));
};

// ── 2. Move chance ───────────────────────────────────────────

/** How a player arrived on a roster as of a date: by trade, and when. */
function arrivedByTrade(lgId: string, rid: number, pid: string, at: number): number | null {
  let last: number | null = null;
  for (const t of trades.get(lgId) ?? []) {
    if (t.at >= at) break;
    if (t.adds.some(([p, r]) => p === pid && r === rid)) last = t.at;
  }
  return last;
}
const draftedBy = new Map<string, Map<string, number>>();
for (const lg of leagues.values()) {
  const m = new Map<string, number>();
  for (const d of lg.file.drafts) {
    if ((d.settings?.rounds ?? 99) > 6 || String(d.season) !== String(SEASON)) continue;
    for (const p of lg.file.draftPicks[d.draft_id] ?? []) if (p.roster_id != null && p.player_id) m.set(String(p.player_id), Number(p.roster_id));
  }
  draftedBy.set(lg.id, m);
}
/** How many of the owner's other leagues have him on the owner's roster that day. */
function heldElsewhere(owner: string | null, lgId: string, pid: string, at: number): { held: number; of: number } {
  if (!owner) return { held: 0, of: 0 };
  let held = 0, of = 0;
  for (const t of ownerTeams.get(owner) ?? []) {
    if (t.lg === lgId) continue;
    of++;
    if (rostersOn(t.lg, at).get(t.rid)?.has(pid)) held++;
  }
  return { held, of };
}

interface MRow { lg: string; owner: string; D: number; pid: string; value: number; y: 0 | 1; input: MoveInput; x: Record<string, number> }
const MIN_VALUE = 300;
function moveInputs(lg: LeagueHistory, rid: number, at: number, appetite: number): Array<{ pid: string; value: number; input: MoveInput }> {
  const roster = rostersOn(lg.id, at).get(rid);
  if (!roster) return [];
  const owner = lg.ownerId(rid);
  const valued = [...roster].map((pid) => ({ pid, value: market.dyn(pid, at) })).filter((p) => p.value > 0).sort((a, b) => b.value - a.value);
  const top = valued[0]?.value ?? 1;
  const odds = oddsOf(lg.id, rid, at);
  const lpRaw = leaguePace(lg.id, at - LOOKBACK * DAY, at);
  const lpBefore = Number.isFinite(lpRaw) ? lpRaw : 1;
  const outList: Array<{ pid: string; value: number; input: MoveInput }> = [];
  valued.forEach((p, i) => {
    if (p.value < MIN_VALUE) return;
    const d = directory[p.pid];
    const pos = d?.position ?? "";
    if (!(pos in FADE_AGE)) return;
    const arrived = arrivedByTrade(lg.id, rid, p.pid, at);
    const elsewhere = heldElsewhere(owner, lg.id, p.pid, at);
    const drafted = draftedBy.get(lg.id)?.get(p.pid) === rid && (lg.rookieDraftEnd ?? Infinity) < at;
    outList.push({
      pid: p.pid, value: p.value,
      input: {
        value: p.value, rank: i + 1, topValue: top, position: pos, age: ageAt(d, at), yearsExp: Number(d?.years_exp ?? 0),
        daysSinceTradedFor: arrived == null ? null : (at - arrived) / DAY, draftedHere: drafted,
        heldElsewhere: elsewhere.held, otherLeagues: elsewhere.of, appetite,
        playoffOdds: odds ? odds.playoff / 100 : null, leaguePace: lpBefore,
      },
    });
  });
  return outList;
}

const mRows: MRow[] = [];
const MOVE_CUTOFFS = CUTOFFS;
for (const D of MOVE_CUTOFFS) {
  for (const lg of leagues.values()) {
    if (startupEnd(lg) > D - 30 * DAY) continue;
    const after = (trades.get(lg.id) ?? []).filter((t) => t.at >= D && t.at < D + WINDOW * DAY);
    for (const r of lg.file.rosters) {
      const rid = Number(r.roster_id);
      const app = appetiteAt(lg.id, rid, r.owner_id, D);
      const left = new Set<string>();
      for (const t of after) for (const [p, from] of t.drops) if (from === rid) left.add(p);
      for (const p of moveInputs(lg, rid, D, app)) {
        mRows.push({ lg: lg.id, owner: r.owner_id ?? "", D, pid: p.pid, value: p.value, y: left.has(p.pid) ? 1 : 0, input: p.input, x: moveFeatures(p.input) });
      }
    }
  }
}
const MOVE_LAMBDA = 8;
const moveNames = [...new Set(mRows.flatMap((r) => Object.keys(r.x)))].sort();
const toRows = (rows: readonly MRow[]): LogisticRow[] => rows.map((r) => ({ x: r.x, y: r.y }));
const valueOnly = (r: MRow): Record<string, number> => ({ lv: r.x.lv ?? 0, lv2: r.x.lv2 ?? 0 });
const movePred = new Map<MRow, number>(), movePredValue = new Map<MRow, number>();
/** The team-level features' averages over the rows (the "typical team" a player's chance is set against). */
const teamMeansOf = (rows: readonly MRow[]) => Object.fromEntries(TEAM_FEATURES.map((k) => [k, mean(rows.map((r) => r.x[k] ?? 0))]));
const coefMap = (m: { features: string[]; coef: number[] }) => Object.fromEntries(m.features.map((f, j) => [f, m.coef[j]]));
const foldFits: Array<{ coef: Record<string, number>; means: Record<string, number>; m: ReturnType<typeof fitLogistic>; mv: ReturnType<typeof fitLogistic> }> = [];
for (let f = 0; f < 5; f++) {
  const train = mRows.filter((r) => foldOf(r.lg) !== f), test = mRows.filter((r) => foldOf(r.lg) === f);
  const m = fitLogistic(toRows(train), moveNames, MOVE_LAMBDA);
  const mv = fitLogistic(train.map((r) => ({ x: valueOnly(r), y: r.y })), ["lv", "lv2"], MOVE_LAMBDA);
  foldFits.push({ coef: coefMap(m), means: teamMeansOf(train), m, mv });
  for (const r of test) { movePred.set(r, predictLogistic(m, r.x)); movePredValue.set(r, predictLogistic(mv, valueOnly(r))); }
}
/** Held out: his chance next to a same-value player's on the same team (ownerModel.ts relativeMoveFrom). */
const relHeld = (r: MRow) => { const ff = foldFits[foldOf(r.lg)]; return relativeMoveFrom(r.x, movePred.get(r)!, movePredValue.get(r)!, ff.coef, ff.means); };
const moveModel = fitLogistic(toRows(mRows), moveNames, MOVE_LAMBDA);
const moveValueModel = fitLogistic(mRows.map((r) => ({ x: valueOnly(r), y: r.y })), ["lv", "lv2"], MOVE_LAMBDA);
/** Hard to pry: under this share of a same-value player's chance, among a team's top HARD_TOP by value. */
const HARD_REL = 0.6, HARD_TOP = 15;
let askMoveLift = 1;
{
  const pos = mRows.filter((r) => r.y), neg = mRows.filter((r) => !r.y);
  const s = probabilityScores(mRows.map((r) => ({ p: movePred.get(r)!, y: r.y })));
  const sv = probabilityScores(mRows.map((r) => ({ p: movePredValue.get(r)!, y: r.y })));
  const base = mean(mRows.map((r) => r.y));
  const s0 = probabilityScores(mRows.map((r) => ({ p: base, y: r.y })));
  const calib: Array<Array<string | number>> = [];
  const sorted = [...mRows].sort((a, b) => movePred.get(a)! - movePred.get(b)!);
  for (let q = 0; q < 10; q++) {
    const part = sorted.slice(Math.floor((q * sorted.length) / 10), Math.floor(((q + 1) * sorted.length) / 10));
    calib.push([`${q + 1}`, pct(mean(part.map((r) => movePred.get(r)!)), 1), pct(mean(part.map((r) => r.y)), 1), part.length]);
  }
  // One feature at a time: the fit without it (held out), to show what each part carries.
  say("## 2. Move chance: does a player leave his team in a trade within 60 days?", "",
    `${mRows.length} player-windows (players worth ${MIN_VALUE}+ on the market that day), ${pos.length} moved (${pct(base, 1)}). Held out by league, five ways.`, "",
    ...table(["Prediction", "Log loss", "Order (AUC)"], [
      ["Everyone the same", num(s0.logLoss, 4), "50%"],
      ["Market value alone", num(sv.logLoss, 4), pct(auc(pos.map((r) => movePredValue.get(r)!), neg.map((r) => movePredValue.get(r)!)), 1)],
      ["The fit", num(s.logLoss, 4), pct(auc(pos.map((r) => movePred.get(r)!), neg.map((r) => movePred.get(r)!)), 1)],
    ]), "", "By tenths of the fit (held out):", "", ...table(["Tenth", "Said", "Moved", "Rows"], calib), "",
    "Fitted coefficients (all rows; log odds per unit):", "",
    ...table(["Feature", "Coef", "Rows where set"], moveModel.features.map((f, j) => [f, num(moveModel.coef[j], 3), mRows.filter((r) => r.x[f]).length])), "");

  // Hard to pry: each roster's valuable players with the lowest chance next to a player of the same value.
  const byTeam = new Map<string, MRow[]>();
  for (const r of mRows) { const k = `${r.lg}|${r.owner}|${r.D}`; if (!byTeam.has(k)) byTeam.set(k, []); byTeam.get(k)!.push(r); }
  const rel = relHeld;
  const hold: Array<Array<string | number>> = [];
  for (const cut of [0.5, HARD_REL, 0.7]) {
    const flagged: MRow[] = [], others: MRow[] = [];
    for (const list of byTeam.values()) {
      const top = [...list].sort((a, b) => b.value - a.value).slice(0, HARD_TOP);
      for (const r of top) (rel(r) < cut ? flagged : others).push(r);
    }
    const perTeam = flagged.length / byTeam.size;
    hold.push([`under ${cut} x`, num(perTeam, 1), pct(mean(flagged.map((r) => r.y)), 1), pct(mean(others.map((r) => r.y)), 1)]);
  }
  say("Hard to pry: a team's top 15 by value whose chance is under a share of a same-value player's (held out):", "",
    ...table(["Cut", "Players a team", "Moved (flagged)", "Moved (rest of top 15)"], hold), "");
}

// ── 3. Their guys ────────────────────────────────────────────
{
  let acq = 0, acqHeld = 0, baseN = 0, baseHeld = 0, sold = 0, soldHeld = 0;
  for (const t of allTrades) {
    const lg = leagues.get(t.lg)!;
    const before = rostersOn(t.lg, t.at - DAY);
    for (const rid of t.rosters) {
      const owner = lg.ownerId(rid);
      if (!owner || (ownerTeams.get(owner)?.length ?? 0) < 2) continue;
      const gets = t.adds.filter(([, r]) => r === rid).map(([p]) => p).filter((p) => market.dyn(p, t.at) >= MIN_VALUE);
      for (const p of gets) { acq++; if (heldElsewhere(owner, t.lg, p, t.at - DAY).held > 0) acqHeld++; }
      const gives = t.drops.filter(([, r]) => r === rid).map(([p]) => p).filter((p) => market.dyn(p, t.at) >= MIN_VALUE);
      for (const p of gives) { sold++; if (heldElsewhere(owner, t.lg, p, t.at - DAY).held > 0) soldHeld++; }
      // What he could have traded for: everyone on the other teams worth MIN_VALUE+.
      for (const [other, set] of before) {
        if (other === rid) continue;
        for (const p of set) {
          if (market.dyn(p, t.at) < MIN_VALUE) continue;
          baseN++;
          if (heldElsewhere(owner, t.lg, p, t.at - DAY).held > 0) baseHeld++;
        }
      }
    }
  }
  const ownRows = mRows.filter((r) => r.input.otherLeagues > 0);
  const heldRate = mean(ownRows.filter((r) => r.input.heldElsewhere > 0).map((r) => r.y));
  const notRate = mean(ownRows.filter((r) => r.input.heldElsewhere === 0).map((r) => r.y));
  say("## 3. Their guys: players an owner already holds in another league", "",
    `Owners with 2+ leagues on hand. Players they traded for: ${acq}, held elsewhere ${pct(acqHeld / acq, 1)}; every player worth ${MIN_VALUE}+ on the other teams at the time: ${pct(baseHeld / baseN, 1)} → **${num((acqHeld / acq) / (baseHeld / baseN), 2)}x as likely** to be one he holds elsewhere.`,
    `Players they traded away: held elsewhere ${pct(soldHeld / sold, 1)}. On his own roster, a player he holds elsewhere moved within 60 days ${pct(heldRate, 1)} vs ${pct(notRate, 1)} for the rest (before value and the rest of the fit).`, "");
}

// ── 4. The user's offers ─────────────────────────────────────

// The user's roster per league: the owner whose rosters held the players the user offered, by vote (as finder-measure).
const myRid = new Map<string, number>();
let userId: string | null = null;
{
  const votes = new Map<string, number>();
  for (const o of offers) {
    const lg = leagues.get(o.league_id);
    if (!lg) continue;
    const rosters = rostersOn(lg.id, Date.parse(o.attempted_at));
    for (const p of o.give_players) for (const [rid, set] of rosters) {
      if (rid === o.partner_roster_id || !set.has(p.player_id)) continue;
      const owner = lg.ownerId(rid);
      if (owner) votes.set(owner, (votes.get(owner) ?? 0) + 1);
    }
  }
  userId = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  for (const lg of leagues.values()) { const r = lg.rosterOfUser(userId); if (r != null) myRid.set(lg.id, r); }
}
const RESOLVED = new Set(["ACCEPTED", "DECLINED", "NO_RESPONSE", "COUNTERED"]);
interface OffRow { o: Offer; at: number; source: string; y: 0 | 1; f: Record<string, number> }
const offRows: OffRow[] = [];
{
  // Move model held out by league, refit per fold once.
  const foldModels = foldFits.map((ff) => ff.m);
  const valueModels = foldFits.map((ff) => ff.mv);
  for (const o of offers) {
    // Not the completed trades the Trade Log's button wrote as accepted Finder offers (stage 23's finding).
    if (o.initiated_by !== "ME" || !RESOLVED.has(o.status) || (o.source !== "FINDER" && o.source !== "CALCULATOR") || isTradeLogOffer(o)) continue;
    const lg = leagues.get(o.league_id);
    const me = myRid.get(o.league_id);
    if (!lg || me == null) continue;
    // The moment before its players moved (an accepted offer is often logged after the trade).
    const at0 = Date.parse(o.attempted_at);
    const ids = new Set(o.receive_players.map((p) => p.player_id));
    let at = at0;
    const onTheirs = (t: number) => o.receive_players.filter((p) => rostersOn(lg.id, t).get(o.partner_roster_id)?.has(p.player_id)).length;
    if (onTheirs(at0) < ids.size) {
      for (const e of lg.changeTimes(ids, at0 - 120 * DAY, at0)) { if (onTheirs(e - 1000) === ids.size) { at = e - 1000; break; } }
    }
    const app = appetiteAt(lg.id, o.partner_roster_id, lg.ownerId(o.partner_roster_id), at);
    const inputs = new Map(moveInputs(lg, o.partner_roster_id, at, app).map((p) => [p.pid, p]));
    const model = foldModels[foldOf(lg.id)];
    const asked = o.receive_players.map((p) => inputs.get(p.player_id)).filter((p): p is NonNullable<typeof p> => !!p);
    const chances = asked.map((p) => predictLogistic(model, moveFeatures(p.input)));
    const best = asked.length ? asked.reduce((a, b) => (b.value > a.value ? b : a)) : null;
    const f: Record<string, number> = {
      appetite: app,
      askedMin: chances.length ? Math.min(...chances) : NaN,
      askedBest: best ? predictLogistic(model, moveFeatures(best.input)) : NaN,
      askedRank: best ? -best.input.rank : NaN,
      askedRel: best ? (() => { const x = moveFeatures(best.input), ff = foldFits[foldOf(lg.id)]; return relativeMoveFrom(x, predictLogistic(model, x), predictLogistic(valueModels[foldOf(lg.id)], { lv: x.lv, lv2: x.lv2 }), ff.coef, ff.means); })() : NaN,
      askedValue: best ? best.value : NaN,
      askedHeldElsewhere: asked.some((p) => p.input.heldElsewhere > 0) ? 1 : 0,
      askedTradedFor: asked.some((p) => p.input.daysSinceTradedFor != null && p.input.daysSinceTradedFor < 120) ? 1 : 0,
      tradesHere180: tradesIn(lg.id, o.partner_roster_id, at - 180 * DAY, at),
    };
    offRows.push({ o, at, source: o.source, y: o.status === "ACCEPTED" ? 1 : 0, f });
  }
  const stratAuc = (key: string, sign = 1): string => {
    let w = 0, tot = 0;
    for (const s of ["FINDER", "CALCULATOR"]) {
      const rows = offRows.filter((r) => r.source === s && Number.isFinite(r.f[key]));
      const p = rows.filter((r) => r.y).map((r) => sign * r.f[key]), n = rows.filter((r) => !r.y).map((r) => sign * r.f[key]);
      const a = auc(p, n);
      if (Number.isFinite(a)) { w += p.length * n.length; tot += a * p.length * n.length; }
    }
    return pct(tot / w, 1);
  };
  const tableRows: Array<Array<string | number>> = [
    ["The other owner's appetite (fit)", stratAuc("appetite")],
    ["His trades here in the 180 days before", stratAuc("tradesHere180")],
    ["Move chance of the player asked for, lowest", stratAuc("askedMin")],
    ["Move chance of the best player asked for", stratAuc("askedBest")],
    ["The best player asked for is deeper on his roster", stratAuc("askedRank", -1)],
    ["His move chance next to a same-value player's (best asked)", stratAuc("askedRel")],
    ["Market value of the best player asked for (lower)", stratAuc("askedValue", -1)],
    ["Asked for one he holds in another league", stratAuc("askedHeldElsewhere", -1)],
    ["Asked for one he traded for in the last 120 days", stratAuc("askedTradedFor")],
  ];
  const withBoth = offRows.filter((r) => Number.isFinite(r.f.askedRel) && Number.isFinite(r.f.askedValue));
  const vcut = [quantile(withBoth.map((r) => r.f.askedValue), 1 / 3), quantile(withBoth.map((r) => r.f.askedValue), 2 / 3)];
  const third = (r: OffRow) => (r.f.askedValue < vcut[0] ? 0 : r.f.askedValue < vcut[1] ? 1 : 2);
  let wsum = 0, tot = 0;
  for (const s of ["FINDER", "CALCULATOR"]) for (const t of [0, 1, 2]) {
    const rows = withBoth.filter((r) => r.source === s && third(r) === t);
    const a = auc(rows.filter((r) => r.y).map((r) => r.f.askedRel), rows.filter((r) => !r.y).map((r) => r.f.askedRel));
    const w = rows.filter((r) => r.y).length * rows.filter((r) => !r.y).length;
    if (Number.isFinite(a)) { wsum += w; tot += a * w; }
  }
  tableRows.push(["Move chance next to a same-value player's, inside thirds of value", pct(tot / wsum, 1)]);
  const yes = offRows.filter((r) => r.y).length;
  say("## 4. The user's offers: does the owner read tell a yes from a no?", "",
    `${offRows.length} offers the user sent with an answer (${yes} accepted). Order = the chance an accepted offer scores above a declined one from the same source (Finder or Calculator); 50% = nothing. The move model is held out by league.`, "",
    ...table(["Number", "Order"], tableRows), "");
  // Asked-for move chance in bands.
  const bands: Array<Array<string | number>> = [];
  const withChance = offRows.filter((r) => Number.isFinite(r.f.askedBest));
  const cuts = [0, 0.03, 0.06, 0.1, 1];
  for (let i = 0; i < cuts.length - 1; i++) {
    const part = withChance.filter((r) => r.f.askedBest >= cuts[i] && r.f.askedBest < cuts[i + 1]);
    const fin = part.filter((r) => r.source === "FINDER"), calc = part.filter((r) => r.source === "CALCULATOR");
    bands.push([`${pct(cuts[i])}–${pct(cuts[i + 1])}`, `${fin.filter((r) => r.y).length} / ${fin.length}`, `${calc.filter((r) => r.y).length} / ${calc.length}`]);
  }
  say("The best player asked for, by his move chance:", "", ...table(["Move chance", "Finder yes", "Calculator yes"], bands), "");
}

// ── 5. Asks ──────────────────────────────────────────────────
{
  const RECEIVED = offers.filter((o) => o.initiated_by === "THEM");
  let offeredN = 0, offeredMoved = 0, offeredExpected = 0;
  let askN = 0, askHit = 0, askBase = 0;
  const posOf = (pid: string) => directory[pid]?.position ?? "";
  for (const o of RECEIVED) {
    const lg = leagues.get(o.league_id);
    if (!lg) continue;
    const at = Date.parse(o.attempted_at);
    const rid = o.partner_roster_id;
    const app = appetiteAt(lg.id, rid, lg.ownerId(rid), at);
    const inputs = new Map(moveInputs(lg, rid, at, app).map((p) => [p.pid, p]));
    // Players he offered (the user would receive them): did they leave his roster within 60 days, in any trade?
    for (const p of o.receive_players) {
      const inp = inputs.get(p.player_id);
      if (!inp) continue;
      offeredN++;
      offeredExpected += predictLogistic(moveModel, moveFeatures(inp.input));
      const moved = (trades.get(lg.id) ?? []).some((t) => t.at > at && t.at < at + 60 * DAY && t.drops.some(([pid, r]) => pid === p.player_id && r === rid));
      if (moved) offeredMoved++;
    }
    // Positions he asked for: did he trade for one (with anyone) within 45 days?
    const wanted = new Set(o.give_players.map((p) => p.position || posOf(p.player_id)).filter((x) => x in FADE_AGE));
    for (const pos of wanted) {
      askN++;
      const got = (from: number, to: number) => (trades.get(lg.id) ?? []).some((t) => t.at > from && t.at < to && t.adds.some(([pid, r]) => r === rid && posOf(pid) === pos));
      if (got(at, at + 45 * DAY)) askHit++;
      // The same owner's base rate: any 45-day window in the season (the one before the ask, where there is one).
      if (got(at - 45 * DAY, at)) askBase++;
    }
  }
  askMoveLift = Number((offeredMoved / offeredExpected).toFixed(2));
  say("## 5. Asks: what a received offer says about the owner who sent it", "",
    `Players an owner offered the user: ${offeredN}; ${offeredMoved} (${pct(offeredMoved / offeredN, 1)}) left his roster in a trade within 60 days, against ${num(offeredExpected, 1)} (${pct(offeredExpected / offeredN, 1)}) the move model expects for those players → **${num(offeredMoved / offeredExpected, 1)}x**.`,
    `Positions an owner asked the user for: ${askN}; he traded for one within 45 days in ${askHit} (${pct(askHit / askN, 1)}), against ${askBase} (${pct(askBase / askN, 1)}) in the 45 days before the ask.`, "");
}

// ── 6. Behavior: who takes the picks ─────────────────────────
{
  /** Net picks a roster took in its trades in [from, to). */
  const netPicks = (lgId: string, rid: number, from: number, to: number) => {
    let n = 0;
    for (const t of trades.get(lgId) ?? []) {
      if (t.at < from || t.at >= to || !t.rosters.includes(rid)) continue;
      for (const p of t.picks) { if (Number(p.owner_id) === rid) n++; if (Number(p.previous_owner_id) === rid) n--; }
    }
    return n;
  };
  let disagree = 0, disagreeOdds = 0;
  let nBoth = 0, oddsRight = 0, behRight = 0, behSaid = 0, bothAgree = 0, agreeRight = 0, midN = 0, midOdds = 0, midBeh = 0, midBehSaid = 0;
  let nAll = 0, behAllSaid = 0, behAllRight = 0;
  for (const t of allTrades) {
    if (t.rosters.length !== 2) continue;
    const [a, b] = t.rosters;
    const takes = (rid: number) => t.picks.filter((p) => Number(p.owner_id) === rid).length - t.picks.filter((p) => Number(p.previous_owner_id) === rid).length;
    const ta = takes(a);
    if (ta === 0) continue;
    const taker = ta > 0 ? a : b, giver = taker === a ? b : a;
    const behT = netPicks(t.lg, taker, t.at - 120 * DAY, t.at - 1), behG = netPicks(t.lg, giver, t.at - 120 * DAY, t.at - 1);
    nAll++;
    if (behT !== behG) { behAllSaid++; if (behT > behG) behAllRight++; }
    const oa = oddsOf(t.lg, taker, t.at - 1), ob = oddsOf(t.lg, giver, t.at - 1);
    if (!oa || !ob || oa.playoff === ob.playoff) continue;
    nBoth++;
    const oRight = oa.playoff < ob.playoff;
    if (oRight) oddsRight++;
    if (behT !== behG) {
      behSaid++;
      const bRight = behT > behG;
      if (bRight) behRight++;
      if (bRight === oRight) { bothAgree++; if (oRight) agreeRight++; } else { disagree++; if (oRight) disagreeOdds++; }
    }
    // The middle: both teams between 15% and 60% playoff odds (where `likely` says "either").
    if (oa.playoff >= 15 && oa.playoff < 60 && ob.playoff >= 15 && ob.playoff < 60) {
      midN++;
      if (oRight) midOdds++;
      if (behT !== behG) { midBehSaid++; if (behT > behG) midBeh++; }
    }
  }
  say("## 6. Behavior: does how an owner traded lately say who takes the picks?", "",
    `Two-team trades where picks went one way on net: ${nAll}. The side that took more picks in its own trades of the 120 days before took the picks in ${pct(behAllRight / behAllSaid, 1)} (an opinion on ${pct(behAllSaid / nAll)} of trades).`,
    `With odds for both (${nBoth}): lower playoff odds took the picks ${pct(oddsRight / nBoth, 1)}; past behavior ${pct(behRight / behSaid, 1)} (opinion on ${pct(behSaid / nBoth)}); when both agree ${pct(agreeRight / bothAgree, 1)} of ${bothAgree}; when they disagree (${disagree}) the odds were right ${pct(disagreeOdds / disagree, 1)}.`,
    `Both teams in the middle (15–60% playoff odds, \`likely\` = either): ${midN} trades; lower odds ${pct(midOdds / midN, 1)}, past behavior ${pct(midBeh / Math.max(1, midBehSaid), 1)} (opinion on ${midBehSaid}).`, "");
}

// ── 7. Activity grades ───────────────────────────────────────
const gradeCuts: Record<string, number> = {};
{
  // A team's trades a season: its pace per 60 days since the cache (or its startup draft) × 365 / 60, scaled to a full year.
  const end = dataEnd;
  const paces: number[] = [], leaguePaces: number[] = [];
  for (const lg of leagues.values()) {
    const lp = leaguePace(lg.id, CACHE_START, end);
    if (!Number.isFinite(lp) || end - Math.max(CACHE_START, startupEnd(lg)) < 120 * DAY) continue;
    leaguePaces.push(lp * (365 / WINDOW));
    for (const r of lg.file.rosters) paces.push(ownPace(lg.id, Number(r.roster_id), CACHE_START, end) * (365 / WINDOW));
  }
  const qs = [0.1, 0.25, 0.42, 0.5, 0.6, 0.75, 0.9];
  say("## 7. Activity grades", "",
    `Trades a year (pace since March or the startup draft), ${paces.length} teams: ` + qs.map((q) => `${pct(q)} ${num(quantile(paces, q), 1)}`).join(", ") + `; none: ${pct(mean(paces.map((p) => (p === 0 ? 1 : 0))), 1)}.`,
    `Leagues (trades a team a year), ${leaguePaces.length}: ` + qs.map((q) => `${pct(q)} ${num(quantile(leaguePaces, q), 1)}`).join(", ") + ".", "");
  // Owners: A = the busiest tenth, B = the next 20%, C = trades at all up to the middle of the rest, D = a trade or two, F = none.
  // At this season's length one trade is about the middle owner's pace, so C starts a little above it (two trades)
  // and D is one trade: A the busiest tenth, B the busiest quarter.
  gradeCuts.ownerA = Number(quantile(paces, 0.9).toFixed(1));
  gradeCuts.ownerB = Number(quantile(paces, 0.75).toFixed(1));
  gradeCuts.ownerC = Number(quantile(paces, 0.6).toFixed(1));
  gradeCuts.leagueA = Number(quantile(leaguePaces, 0.8).toFixed(2));
  gradeCuts.leagueB = Number(quantile(leaguePaces, 0.55).toFixed(2));
  gradeCuts.leagueC = Number(quantile(leaguePaces, 0.3).toFixed(2));
  gradeCuts.leagueD = Number(quantile(leaguePaces, 0.1).toFixed(2));
  say(`Cuts: owners A ${gradeCuts.ownerA}+, B ${gradeCuts.ownerB}+, C ${gradeCuts.ownerC}+, D above 0, F none; leagues A ${gradeCuts.leagueA}+, B ${gradeCuts.leagueB}+, C ${gradeCuts.leagueC}+, D ${gradeCuts.leagueD}+, F below.`, "");
}

// ── Write ────────────────────────────────────────────────────

const json = {
  fitted: new Date().toISOString().slice(0, 10),
  note: "scripts/model/fit-owners.ts: appetite (Poisson on the league's pace) and the 60-day move chance (logistic), on the leagues the app follows",
  windowDays: WINDOW,
  lookbackDays: LOOKBACK,
  appetite: {
    features: appetiteModel.features, means: appetiteModel.means.map((v) => +v.toFixed(5)), sds: appetiteModel.sds.map((v) => +v.toFixed(5)),
    beta: appetiteModel.beta.map((v) => +v.toFixed(5)), intercept: +appetiteModel.intercept.toFixed(5),
  },
  move: {
    intercept: +moveModel.intercept.toFixed(5), coef: Object.fromEntries(moveModel.features.map((f, j) => [f, +moveModel.coef[j].toFixed(5)])),
    teamMeans: Object.fromEntries(Object.entries(teamMeansOf(mRows)).map(([k, v]) => [k, +v.toFixed(5)])),
  },
  moveValueOnly: { intercept: +moveValueModel.intercept.toFixed(5), coef: Object.fromEntries(moveValueModel.features.map((f, j) => [f, +moveValueModel.coef[j].toFixed(5)])) },
  hard: { rel: HARD_REL, top: HARD_TOP, minValue: MIN_VALUE },
  asks: { moveLift: askMoveLift, moveDays: 60, positionDays: 45 },
  grades: gradeCuts,
};
fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
fs.writeFileSync(OUT_JSON, JSON.stringify(json, null, 2) + "\n");
fs.mkdirSync(BACKTEST_DIR, { recursive: true });
fs.writeFileSync(OUT_MD, out.join("\n") + "\n");
console.log(out.join("\n"));
console.log(`\nwrote ${OUT_JSON} and ${OUT_MD} in ${((Date.now() - t0) / 1000).toFixed(1)} s (user ${userId ? "found" : "not found"})`);
