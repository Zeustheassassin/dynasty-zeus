// ============================================================
// Offline: the acceptance fit (stage 23 of the 2026-11-30 Finder rework
// plan). The chance the other owner says yes to an offer of the user's.
//
//   npx jiti scripts/model/fit-acceptance.ts
//
// Needs stage 19's download (fetch-finder-data.ts) and FantasyCalc's history.
// Writes lib/helpers/acceptance/models/acceptance.json and
// .model-data/backtest/acceptance-fit-2026.md (git-ignored: it holds the
// user's offer log).
//
// The rows come from acceptanceData.ts: accepted = Sleeper's record of the
// trades the user proposed, not accepted = the logged offers that got a no, a
// counter or silence. What the script does with them:
//
//   1  the log next to Sleeper's record: what the Trade Log button wrote, how
//      much of what the user sends reaches the log
//   2  the base rate, and how far it moves with the one number the data can't
//      give outright (the share of declined offers that get logged)
//   3  every candidate input by itself (order inside a stretch of the season)
//   4  the fit, held out by owner: which inputs earn a place, which don't
//   5  the weights with their ranges, calibration, checks on rows the fit
//      never saw (April before the trade cache, the offers the user received)
//   6  predictions saved with offers so far, against what happened
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { BACKTEST_DIR } from "./history";
import { FINDER_DIR, SEASON } from "./finderData";
import { buildAcceptanceData, FAR_PICK_SEASONS, type AccRow } from "./acceptanceData";
import { fitLogistic, predictLogistic, type LogisticRow } from "./logisticFit";
import {
  acceptChance, acceptFeatures, oneIn, ACCEPT_FEATURES, type AcceptFacts, type AcceptFeature, type AcceptModel, type AcceptPrediction,
} from "../../lib/helpers/acceptance/acceptanceModel";

const OUT_JSON = path.resolve(__dirname, "../../lib/helpers/acceptance/models/acceptance.json");
const OUT_MD = path.join(BACKTEST_DIR, "acceptance-fit-2026.md");
const DAY = 86_400_000;

/** The package exponent for a yes (the engine's "is it even" exponent is 1.45): the grid below shows why. */
const PACKAGE_K = 3;
const K_GRID = [1, 1.25, 1.45, 2, 3, 5, 50];
/** Ridge strength: the value at which held-out predictions come out neither too bold nor too timid (slope ≈ 1). */
const LAMBDA = 2;
const FOLDS = 6, REPS = 20;
/** Silence counts as three quarters of a no when the weights are fitted (the user's 2.5 answer); in full for the level. */
const SILENT_WEIGHT = 0.75;
const BOOT = 300, SAVED_DRAWS = 120;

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
const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
const table = (headers: string[], rows: Array<Array<string | number>>): string[] => [
  `| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`),
];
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
const hash = (key: string, seed: number) => { let h = 2166136261 ^ seed; for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619); return h >>> 0; };
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gauss = (rand: () => number) => Math.sqrt(-2 * Math.log(Math.max(1e-12, rand()))) * Math.cos(2 * Math.PI * rand());

// ── Rows ─────────────────────────────────────────────────────

const t0 = Date.now();
const data = buildAcceptanceData({ others: true, log: (m) => console.log(m) });
const A = data.audit;
const out: string[] = [];
const say = (...lines: string[]) => { out.push(...lines); };

/** The share of the user's accepted proposals that reached the log (the button or a marked offer): measured. */
const MEASURED_RATE = A.proposedInSpan > 0 ? A.proposedLogged / A.proposedInSpan : NaN;
/** The share of declined or ignored offers that get marked in the app, which nothing on file can measure: the user's
 *  own estimate (2026-12-01: "probably 55%-60%"). The level rests on it; the order of offers doesn't. */
const LOG_RATE = 0.575;
const sentAll = data.rows.filter((r) => r.set === "sent");
/** Accepted after the log's last entry: no declined offer from those days could be on file. */
const afterLog = sentAll.filter((r) => r.y === 1 && r.at > A.logTo + 2 * DAY);
const span = sentAll.filter((r) => !afterLog.includes(r));
const early = data.rows.filter((r) => r.set === "early");
const received = data.rows.filter((r) => r.set === "received");
const others = data.rows.filter((r) => r.set === "others");
const pool = [...span, ...early];

/** A stretch of the season: how much the user logged changed from one to the next, so every comparison is made
 *  inside a stretch and the fit carries a level for each that the shipped model drops. */
const period = (r: AccRow): string => {
  if (r.set === "early") return "April, before the cache";
  const m = r.extra.month;
  return m <= 5 ? "late April – May" : m <= 7 ? "June – July" : m === 8 ? "August" : "September on";
};
const PERIODS = ["April, before the cache", "late April – May", "June – July", "August", "September on"];
const STRATA = ["s1", "s2", "s3", "s4"];
/** In the span every accepted offer is on file and declined ones are logged at about LOG_RATE; before it both
 *  come from the log. Weighted so, the rows stand in for one like-for-like sample of the user's offers. */
const levelWeight = (r: AccRow, rate = LOG_RATE) => (r.set === "sent" && r.y ? rate : 1);
const fitWeight = (r: AccRow) => levelWeight(r) * (r.status === "NO_RESPONSE" ? SILENT_WEIGHT : 1);

// ── Inputs: the model's own, and everything else that was tried ──

type Fn = (r: AccRow) => number;
const featureCache = new Map<AccRow, Record<string, number>>();
const modelX = (r: AccRow): Record<AcceptFeature, number> => {
  let hit = featureCache.get(r);
  if (!hit) { hit = acceptFeatures(r.facts, PACKAGE_K); featureCache.set(r, hit); }
  return hit as Record<AcceptFeature, number>;
};
const netPicks = (r: AccRow) => r.gets.filter((p) => p.pick).length - r.gives.filter((p) => p.pick).length;
const MODEL_FN: Record<string, Fn> = Object.fromEntries(ACCEPT_FEATURES.map((f) => [f, (r: AccRow) => modelX(r)[f]]));
const EXTRA_FN: Record<string, { label: string; fn: Fn; onlyKnown?: Fn }> = {
  tierDown: { label: "He gives more pieces than he gets", fn: (r) => (r.gives.length > r.gets.length ? 1 : 0) },
  size: { label: "Size of the whole trade (log)", fn: (r) => Math.log(Math.max(sum(r.gets.map((p) => p.value)) + sum(r.gives.map((p) => p.value)), 500) / 8000) },
  pieces: { label: "Pieces in the trade", fn: (r) => Math.min(6, r.gets.length + r.gives.length) - 3 },
  noPick: { label: "No pick on either side", fn: (r) => ([...r.gets, ...r.gives].some((p) => p.pick) ? 0 : 1) },
  askOnlyPicks: { label: "Asked for picks only", fn: (r) => (r.gives.every((p) => p.pick) ? 1 : 0) },
  appetite: { label: "The owner's appetite (owner book, log)", fn: (r) => Math.log(Math.max(0.2, Math.min(4, r.extra.appetite))) },
  expected60: { label: "Trades the owner book expects of him in 60 days", fn: (r) => r.extra.expected60 },
  moveChance: {
    label: "Lowest move chance among the players asked for (owner book, logit)",
    fn: (r) => { const c = r.gives.filter((p) => p.chance != null).map((p) => p.chance!); if (!c.length) return 0; const m = Math.max(0.002, Math.min(...c)); return Math.log(m / (1 - m)) + 3.5; },
    onlyKnown: (r) => (r.gives.some((p) => p.chance != null) ? 1 : 0),
  },
  hardAsked: { label: "Asked for a player the owner book calls hard to pry", fn: (r) => (r.extra.hardAsked > 0 ? 1 : 0) },
  rank: {
    label: "Where the best player asked for ranks on his roster (log)",
    fn: (r) => { const rk = r.gives.filter((p) => !p.pick && p.rank).map((p) => p.rank!); return rk.length ? Math.log(Math.min(...rk)) - Math.log(8) : 0; },
    onlyKnown: (r) => (r.gives.some((p) => !p.pick && p.rank) ? 1 : 0),
  },
  top3: { label: "Asked for one of his three most valuable players", fn: (r) => (r.gives.some((p) => !p.pick && p.rank != null && p.rank <= 3) ? 1 : 0) },
  share: { label: "Share of his whole roster's value asked for", fn: (r) => Math.min(0.4, sum(r.gives.map((p) => p.value)) / Math.max(1, r.extra.rosterValue)) - 0.07 },
  oddsHigh: { label: "His playoff odds 60%+ (rows with saved odds)", fn: (r) => (r.extra.playoffOdds >= 0.6 ? 1 : 0), onlyKnown: (r) => (r.extra.playoffOdds >= 0 ? 1 : 0) },
  oddsLow: { label: "His playoff odds under 15% (rows with saved odds)", fn: (r) => (r.extra.playoffOdds >= 0 && r.extra.playoffOdds < 0.15 ? 1 : 0), onlyKnown: (r) => (r.extra.playoffOdds >= 0 ? 1 : 0) },
  strength: { label: "How weak his roster is this season (rank in the league)", fn: (r) => r.extra.strengthRank - 0.5 },
  picksToWeak: {
    label: "Picks flow to the weaker roster (weakest third takes them, strongest third pays them)",
    fn: (r) => (r.extra.strengthRank > 0.66 ? Math.sign(netPicks(r)) : r.extra.strengthRank <= 0.34 ? -Math.sign(netPicks(r)) : 0),
  },
  priorNo: { label: "The user's earlier offers to him that got no yes (log)", fn: (r) => Math.log(1 + Math.min(r.extra.priorNo ?? 0, 6)) },
  farAsk: { label: "He is asked for a pick two or more seasons out", fn: (r) => (r.gives.some((p) => p.far) ? 1 : 0) },
  farAskRule: { label: "… in a league whose \"Picks Traded\" box is ticked (dues paid ahead)", fn: (r) => (r.extra.duesRule === 1 && r.gives.some((p) => p.far) ? 1 : 0) },
  farAskNoRule: { label: "… in a league where it isn't ticked", fn: (r) => (r.extra.duesRule === 0 && r.gives.some((p) => p.far) ? 1 : 0) },
  farAskDues: { label: "… times the league's dues (per $25)", fn: (r) => (r.gives.some((p) => p.far) ? Math.max(0, r.extra.duesAmount) / 25 : 0), onlyKnown: (r) => (r.extra.duesAmount >= 0 ? 1 : 0) },
  farAskMain: { label: "The best piece asked of him is a pick two or more seasons out", fn: (r) => { const top = [...r.gives].sort((a, b) => b.value - a.value)[0]; return top?.far ? 1 : 0; } },
  farGet: { label: "He gets a pick two or more seasons out", fn: (r) => (r.gets.some((p) => p.far) ? 1 : 0) },
  nearAsk: { label: "He is asked for a pick of the next draft or this one", fn: (r) => (r.gives.some((p) => p.pick && !p.far) ? 1 : 0) },
  older: { label: "He gets a player aged 28 or more", fn: (r) => (r.gets.some((p) => !p.pick && (p.age ?? 0) >= 28) ? 1 : 0) },
  wantsMine: { label: "An open ask: he had asked the user for a piece he would get (owner book)", fn: (r) => r.extra.wantsMine ?? 0 },
  movingHis: { label: "An open ask: he had offered the user a player asked of him (owner book)", fn: (r) => r.extra.movingHis ?? 0 },
};
const edgeAt = (k: number): Fn => (r) => acceptFeatures(r.facts, k).edge;
const stratum: Record<string, Fn> = Object.fromEntries(STRATA.map((s, i) => [s, (r: AccRow) => (period(r) === PERIODS[i] ? 5 : 0)]));
const fnOf = (name: string): Fn => MODEL_FN[name] ?? EXTRA_FN[name]?.fn ?? stratum[name] ?? (name.startsWith("edge@") ? edgeAt(Number(name.slice(5))) : () => 0);
const toRow = (r: AccRow, names: readonly string[]): LogisticRow => ({ x: Object.fromEntries(names.map((n) => [n, fnOf(n)(r)])), y: r.y, w: fitWeight(r) });

// ── Order inside a stretch, held-out fits ────────────────────

/** The chance an accepted offer scores above one that wasn't, compared only inside `groupOf`. */
function orderWithin(rows: readonly AccRow[], score: (r: AccRow) => number, groupOf: (r: AccRow) => string = period): number {
  const groups = new Map<string, AccRow[]>();
  for (const r of rows) { const k = groupOf(r); if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(r); }
  let pairs = 0, total = 0;
  for (const g of groups.values()) {
    const p = g.filter((r) => r.y).map(score), n = g.filter((r) => !r.y).map(score);
    const a = auc(p, n);
    if (Number.isFinite(a)) { pairs += p.length * n.length; total += a * p.length * n.length; }
  }
  return pairs ? total / pairs : NaN;
}
function orderRange(rows: readonly AccRow[], score: (r: AccRow) => number, seed = 5): { order: number; lo: number; hi: number } {
  const byOwner = new Map<string, AccRow[]>();
  for (const r of rows) { if (!byOwner.has(r.deciderOwner)) byOwner.set(r.deciderOwner, []); byOwner.get(r.deciderOwner)!.push(r); }
  const keys = [...byOwner.keys()], rand = rng(seed), draws: number[] = [];
  for (let b = 0; b < 300; b++) {
    const sample: AccRow[] = [];
    for (let i = 0; i < keys.length; i++) sample.push(...byOwner.get(keys[Math.floor(rand() * keys.length)])!);
    const a = orderWithin(sample, score);
    if (Number.isFinite(a)) draws.push(a);
  }
  return { order: orderWithin(rows, score), lo: quantile(draws, 0.05), hi: quantile(draws, 0.95) };
}

/** The one level that makes the rows' predicted yeses add up to the real ones (the stretches' own levels dropped). */
function levelFor(rows: readonly AccRow[], lin: (r: AccRow) => number, rate = LOG_RATE): number {
  const target = sum(rows.map((r) => levelWeight(r, rate) * r.y));
  let lo = -12, hi = 6;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const got = sum(rows.map((r) => levelWeight(r, rate) * sigmoid(mid + lin(r))));
    if (got < target) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

interface Held { order: number; logLoss: number; slope: number; pairs: Array<{ r: AccRow; p: number }> }
/** Fitted on five sixths of the owners, read on the sixth, REPS different splits. */
function heldOut(names: readonly string[], rows: readonly AccRow[] = pool, reps = REPS): Held {
  const all = [...STRATA, ...names];
  const orders: number[] = [], losses: number[] = [], slopes: number[] = [];
  let lastPairs: Held["pairs"] = [];
  for (let rep = 0; rep < reps; rep++) {
    const fold = (r: AccRow) => hash(r.deciderOwner, rep + 1) % FOLDS;
    const pairs: Held["pairs"] = [];
    const foldOf = new Map<AccRow, number>();
    let ll = 0, w = 0;
    for (let f = 0; f < FOLDS; f++) {
      const train = rows.filter((r) => fold(r) !== f), test = rows.filter((r) => fold(r) === f);
      const fit = fitLogistic(train.map((r) => toRow(r, all)), all, LAMBDA);
      // The loss is scored with each stretch's own level (what the fit optimizes); the saved pairs carry the single
      // level the shipped model has, for the calibration table.
      const lin = (r: AccRow) => { let z = 0; fit.features.forEach((n, i) => { if (!STRATA.includes(n)) z += fit.coef[i] * fnOf(n)(r); }); return z; };
      const level = levelFor(train, lin);
      for (const r of test) {
        const p = predictLogistic(fit, toRow(r, all).x);
        const q = Math.min(0.995, Math.max(0.005, p));
        ll -= fitWeight(r) * (r.y ? Math.log(q) : Math.log(1 - q)); w += fitWeight(r);
        pairs.push({ r, p: sigmoid(level + lin(r)) });
        foldOf.set(r, f);
      }
    }
    const byRow = new Map(pairs.map((x) => [x.r, x.p]));
    orders.push(orderWithin(rows, (r) => byRow.get(r)!, (r) => `${foldOf.get(r)}|${period(r)}`));
    losses.push(ll / w);
    const cal = fitLogistic(pairs.map((x) => ({ x: { z: Math.log(x.p / (1 - x.p)) }, y: x.r.y, w: levelWeight(x.r) })), ["z"], 1e-6);
    slopes.push(cal.coef[0]);
    lastPairs = pairs;
  }
  return { order: mean(orders), logLoss: mean(losses), slope: mean(slopes), pairs: lastPairs };
}

// ── 1. The log next to Sleeper's record ──────────────────────

const yes = (rows: readonly AccRow[]) => rows.filter((r) => r.y).length;
say(`# The acceptance fit (${new Date().toISOString().slice(0, 10)})`, "",
  "The chance the other owner says yes to an offer of the user's. Answers from Sleeper's record of completed trades (who proposed each), declined offers from the log, every team rebuilt as it stood.", "",
  "## 1. The log next to Sleeper's record", "",
  ...table(["", ""], [
    ["Logged offers", A.offers],
    ["Rows written by the Trade Log's \"Log in Attempted Trades\" button (an accepted Finder offer sent by the user, no answer date)", A.tradeLogRows],
    ["… matched to a completed trade", A.tradeLogMatched],
    ["… where Sleeper says the other owner proposed it", `${A.tradeLogOtherProposed} (${pct(A.tradeLogOtherProposed / Math.max(1, A.tradeLogMatched))})`],
    ["Completed two-team trades with the user on file", `${A.userTrades}: the user proposed ${A.userProposed}, the other owner ${A.otherProposed}`],
    ["The user's accepted proposals inside the log's span", A.proposedInSpan],
    ["… in the log at all (the button or an offer marked accepted)", `${A.proposedLogged} (${pct(MEASURED_RATE)})`],
    ["… marked as an offer from the Calculator or the Finder", A.proposedLoggedAsOffer],
    ["Logged offers that got a no, a counter or silence, same span", `${A.declinedInSpan} (${A.silentInSpan} silence)`],
  ]), "",
  `The button was first used on ${A.tradeLogFirst ? new Date(A.tradeLogFirst).toISOString().slice(0, 10) : "–"} and from then on is how accepted offers were logged (offers marked accepted from the Calculator or the Finder: ${A.markedAcceptedBefore} up to two weeks after that day, ${A.markedAcceptedAfter} in the seven months since). It writes source Finder and "sent by me" for every completed trade, whoever proposed it. So stage 19's "Finder offers accepted 87 of 175" was mostly completed trades, ${pct(A.tradeLogOtherProposed / Math.max(1, A.tradeLogMatched))} of them offers the user said yes to, and the owner signals stage 22 read off the offers (appetite 58.8%, the asked player's move chance 61–63%) leaned on those rows. Everything below is on rows where who proposed is Sleeper's word.`, "",
  "**Rows**", "",
  ...table(["Set", "Accepted", "Not accepted", "Used for"], [
    ["The user's offers, late April on (the trade cache's reach)", yes(span), span.length - yes(span), "the fit"],
    ["The user's offers, April before the cache (answers from the log; the button barely existed)", yes(early), early.length - yes(early), "the fit"],
    [`The user's accepted proposals after the log's last entry`, afterLog.length, 0, "left out: no declined offer from those days can be on file"],
    ["Offers the user received (the user deciding)", yes(received), received.length - yes(received), "a check"],
    ["Completed trades between two other owners", others.length, 0, "a profile: no declined offers exist there"],
  ]), "",
  "Left out while building: " + Object.entries(A.dropped).map(([k, v]) => `${k} (${v})`).join("; ") + ".", "");

// ── 2. The base rate ─────────────────────────────────────────

const spanRate = (rate: number) => A.proposedInSpan / (A.proposedInSpan + A.declinedInSpan / rate);
const poolRate = (rate: number) => sum(pool.map((r) => levelWeight(r, rate) * r.y)) / sum(pool.map((r) => levelWeight(r, rate)));
const BASE = poolRate(LOG_RATE);
say("## 2. How often an offer of the user's is accepted", "",
  `Since late April Sleeper shows ${A.proposedInSpan} accepted proposals; the log holds ${A.declinedInSpan} that weren't. Every accepted one is known; the declined ones only if they were logged, and nothing on file says how many weren't. ${pct(MEASURED_RATE)} of the accepted proposals reached the log; asked what share of declined or ignored offers he marks, the user put it at 55–60%. The model takes ${pct(LOG_RATE, 1)}:`, "",
  ...table(["Share of declined offers that get logged", "Offers sent (estimate)", "Accepted"], [0.45, LOG_RATE, MEASURED_RATE, 0.85, 1].map((r) =>
    [r === LOG_RATE ? `**${pct(r, 1)} (the user's estimate, 55–60%)**` : r === MEASURED_RATE ? `${pct(r)} (the share of accepted offers that reached the log)` : r === 1 ? "100% (the ceiling)" : pct(r),
      Math.round(A.proposedInSpan + A.declinedInSpan / r), r === LOG_RATE ? `**${pct(spanRate(r), 1)}**` : pct(spanRate(r), 1)])), "",
  `April before the cache, from the log alone: ${yes(early)} of ${early.length} (${pct(yes(early) / early.length, 1)}). Both together, the level the model is set to: **${pct(BASE, 1)}, about ${oneIn(BASE)}**. Only offers marked from the Calculator / Finder, ignoring the button: ${A.proposedLoggedAsOffer} of ${A.proposedLoggedAsOffer + A.declinedInSpan} since late April, which undercounts, because accepted offers went through the button instead.`, "");

// ── 3. One input at a time ───────────────────────────────────

{
  const row = (label: string, fn: Fn, known?: Fn, model = false): Array<string | number> => {
    const rows = known ? pool.filter((r) => known(r) > 0) : pool;
    const o = orderRange(rows, fn);
    const mirror = orderWithin(known ? received.filter((r) => known(r) > 0) : received, fn);
    const reading = o.lo > 0.5 ? "more → yes" : o.hi < 0.5 ? "more → no" : "nothing";
    return [model ? `**${label}**` : label, rows.length, pct(o.order, 1), `${pct(o.lo, 0)}–${pct(o.hi, 0)}`, reading, pct(mirror, 1)];
  };
  const MODEL_LABEL: Record<AcceptFeature, string> = {
    edge: `Value edge in his favor, best piece weighted (k = ${PACKAGE_K})`, best: "He gets the best single piece", tierUp: "He gives fewer pieces than he gets (the user trades up)",
    onlyPicks: "All he gets back is picks", ask: "Value of the best piece asked of him", dealt: "He has completed a trade with the user before", qbRoom: "A QB into a room of 3+ capable QBs",
  };
  say("## 3. Each input by itself", "",
    `Order = the chance an accepted offer has more of it than one that wasn't, compared only inside the same stretch of the season (50% = says nothing; under 50% = more of it goes with a no). Range: 90% from resampling owners. ${pool.length} offers (${yes(pool)} accepted). Last column: the same on the ${received.length} offers the user received, the user deciding.`, "",
    ...table(["Input", "Offers", "Order", "Range", "Reading", "The user deciding"], [
      ["Value edge in his favor, plain sum (k = 1)", pool.length, ...(() => { const o = orderRange(pool, edgeAt(1)); return [pct(o.order, 1), `${pct(o.lo, 0)}–${pct(o.hi, 0)}`, o.lo > 0.5 ? "more → yes" : o.hi < 0.5 ? "more → no" : "nothing"]; })(), pct(orderWithin(received, edgeAt(1)), 1)],
      ...ACCEPT_FEATURES.map((f) => row(MODEL_LABEL[f], MODEL_FN[f], undefined, true)),
      ...Object.values(EXTRA_FN).map((e) => row(e.label, e.fn, e.onlyKnown)),
    ]), "", "Bold = in the model.",
    `The two open asks are rare: ${pool.filter((r) => r.extra.wantsMine > 0).length} offers went to an owner who had asked for one of the pieces (${yes(pool.filter((r) => r.extra.wantsMine > 0))} accepted), ${pool.filter((r) => r.extra.movingHis > 0).length} asked for a player he had offered (${yes(pool.filter((r) => r.extra.movingHis > 0))} accepted). Too few to weigh either way.`, "");
}

// ── 4. The fit, held out ─────────────────────────────────────

const MODEL_NAMES: string[] = [...ACCEPT_FEATURES];
const flat = heldOut([]);
const full = heldOut(MODEL_NAMES);
{
  const line = (label: string, h: Held): Array<string | number> => [label, num(h.logLoss, 4), num(h.logLoss - full.logLoss, 4), pct(h.order, 1)];
  say("## 4. The fit, held out by owner", "",
    `Ridge logistic (strength ${LAMBDA}), fitted on five sixths of the owners and read on the sixth, ${REPS} different splits. Log loss: lower is better; the second column is the gap to the model (+ = worse than the model). Order: inside a split and a stretch of the season.`, "",
    "**The package exponent** (edge alone, then with the rest of the model):", "",
    ...table(["k", "Edge alone: log loss", "Order", "In the model: log loss", "Order"], K_GRID.map((k) => {
      const alone = heldOut([`edge@${k}`]), inModel = heldOut([`edge@${k}`, ...MODEL_NAMES.filter((n) => n !== "edge")]);
      return [k === 50 ? "best piece only" : k === PACKAGE_K ? `**${k}**` : k, num(alone.logLoss, 4), pct(alone.order, 1), num(inModel.logLoss, 4), pct(inModel.order, 1)];
    })), "",
    "**The model, and each input's place in it**", "",
    ...table(["Inputs", "Log loss", "Gap to the model", "Order"], [
      line("No inputs (each stretch's own rate)", flat),
      line("**The model**", full),
      ...MODEL_NAMES.map((n) => line(`… without ${n}`, heldOut(MODEL_NAMES.filter((m) => m !== n)))),
    ]), "",
    "**What was offered to it and left out** (the model plus one more input; a gap under about 0.001 either way is noise):", "",
    ...table(["Added input", "Log loss", "Gap to the model", "Order"],
      Object.entries(EXTRA_FN).map(([name, e]) => line(e.label, heldOut([...MODEL_NAMES, name])))), "",
    "The value edge and who gets the best piece carry the same signal (either one alone does the other's work), and the size of the ask adds little once they are in. Both stay: by themselves each tells a yes from a no (section 3), the offers the user received agree, and without the edge a better offer would read no better than a worse one with the same best piece.", "");

  // Stage 27b: is an owner put off by being asked for a pick two or more seasons out (his league's dues for that
  // season have to be paid ahead)? Stage 28a priced it on his side by a call; this is the measurement.
  const farAsk = (r: AccRow) => r.gives.some((p) => p.far), nearAsk = (r: AccRow) => !farAsk(r) && r.gives.some((p) => p.pick);
  const farGet = (r: AccRow) => r.gets.some((p) => p.far);
  const rateOf = (rows: readonly AccRow[]) => sum(rows.map((r) => levelWeight(r) * r.y)) / Math.max(1e-9, sum(rows.map((r) => levelWeight(r))));
  const cut = (label: string, rows: readonly AccRow[]): Array<string | number> => [label, rows.length, yes(rows), rows.length ? pct(rateOf(rows), 1) : "–"];
  const modelSaid = (rows: readonly AccRow[]) => (rows.length ? pct(mean(rows.map((r) => acceptChance(r.facts).chance)), 1) : "–");
  say("**A pick two or more seasons out.** The user rarely trades one: his leagues make an owner pay that season's dues ahead, \"which just isn't worth it to me … It also will deter other owners sometimes.\" Whether it deters the owners he sends offers to:", "",
    ...table(["The user's offers", "Offers", "Accepted (rows)", "Accepted, with the logging correction"], [
      cut("All", pool),
      cut(`Asked him for a pick from ${SEASON + FAR_PICK_SEASONS} or later`, pool.filter(farAsk)),
      cut("… in a league whose Management Hub row has Picks Traded ticked", pool.filter((r) => farAsk(r) && r.extra.duesRule === 1)),
      cut("… where the far pick is the best piece asked for", pool.filter((r) => { const top = [...r.gives].sort((a, b) => b.value - a.value)[0]; return !!top?.far; })),
      cut("Asked him for nearer picks only", pool.filter(nearAsk)),
      cut("Asked him for players only", pool.filter((r) => !r.gives.some((p) => p.pick))),
    ]), "",
    `The shipped model, which has no such input, gave the far-pick offers ${modelSaid(pool.filter(farAsk))} on average: most of the gap to the rest is what it already reads (a far pick is a small ask, and often the only piece). Held out by owner the input adds nothing (the table above), whichever way it is cut. The user deciding: asked for a far pick in ${received.filter(farAsk).length} offers he received (${yes(received.filter(farAsk))} accepted), and handed one in ${received.filter(farGet).length} (${yes(received.filter(farGet))} accepted, ${pct(yes(received.filter(farGet)) / Math.max(1, received.filter(farGet).length))} against ${pct(yes(received) / Math.max(1, received.length))} for all he received). Among other owners' ${others.length.toLocaleString("en-US")} completed trades the side that said yes gave a far pick in ${pct(others.filter(farAsk).length / Math.max(1, others.length), 1)} and the side that proposed gave one in ${pct(others.filter(farGet).length / Math.max(1, others.length), 1)}.`, "",
    "**So no input, and no deterrent to price.** Owners said yes to offers asking for a far pick at least as often as to the rest. The generator's charge on the other owner's side for a far pick (stage 28a counted half his dues) is taken out: generator.json `dues.otherShare` is 0. The user's own side stays as he said it.", "");
}

// ── 5. The shipped fit ───────────────────────────────────────

const ALL = [...STRATA, ...MODEL_NAMES];
function fitOn(rows: readonly AccRow[], rate = LOG_RATE): { intercept: number; coef: number[] } {
  const fit = fitLogistic(rows.map((r) => toRow(r, ALL)), ALL, LAMBDA);
  const coef = MODEL_NAMES.map((n) => fit.coef[fit.features.indexOf(n)]);
  const lin = (r: AccRow) => { let z = 0; MODEL_NAMES.forEach((n, i) => { z += coef[i] * fnOf(n)(r); }); return z; };
  return { intercept: levelFor(rows, lin, rate), coef };
}
const shipped = fitOn(pool);
const typical: Record<string, number> = Object.fromEntries(MODEL_NAMES.map((n) =>
  [n, sum(pool.map((r) => levelWeight(r) * fnOf(n)(r))) / sum(pool.map((r) => levelWeight(r)))]));
const draws: number[][] = [];
{
  const byOwner = new Map<string, AccRow[]>();
  for (const r of pool) { if (!byOwner.has(r.deciderOwner)) byOwner.set(r.deciderOwner, []); byOwner.get(r.deciderOwner)!.push(r); }
  const keys = [...byOwner.keys()], rand = rng(23);
  for (let b = 0; b < BOOT; b++) {
    const sample: AccRow[] = [];
    for (let i = 0; i < keys.length; i++) sample.push(...byOwner.get(keys[Math.floor(rand() * keys.length)])!);
    // The share of declined offers logged isn't known to better than about a fifth either way.
    const rate = Math.max(0.4, Math.min(0.95, LOG_RATE * Math.exp(0.2 * gauss(rand))));
    const f = fitOn(sample, rate);
    draws.push([f.intercept, ...f.coef]);
  }
}
const ROW_COUNTS = { accepted: yes(pool), declined: pool.length - yes(pool), owners: new Set(pool.map((r) => r.deciderOwner)).size };
const modelOut: AcceptModel & Record<string, unknown> = {
  fitted: new Date().toISOString().slice(0, 10),
  note: "scripts/model/fit-acceptance.ts: the chance the other owner says yes, on the user's offers with the answers from Sleeper's record of completed trades",
  k: PACKAGE_K,
  lambda: LAMBDA,
  intercept: +shipped.intercept.toFixed(4),
  coef: Object.fromEntries(MODEL_NAMES.map((n, i) => [n, +shipped.coef[i].toFixed(4)])),
  typical: Object.fromEntries(Object.entries(typical).map(([k, v]) => [k, +v.toFixed(4)])),
  draws: draws.slice(0, SAVED_DRAWS).map((d) => d.map((v) => +v.toFixed(3))),
  base: { rate: +BASE.toFixed(4), lo: +poolRate(0.45).toFixed(4), hi: +poolRate(Math.max(0.7, MEASURED_RATE || 0)).toFixed(4), logRate: +LOG_RATE.toFixed(3) },
  rows: ROW_COUNTS,
  heldOut: { order: +full.order.toFixed(4), logLoss: +full.logLoss.toFixed(4), logLossFlat: +flat.logLoss.toFixed(4), slope: +full.slope.toFixed(3) },
};
const chanceOf = (facts: AcceptFacts) => acceptChance(facts, modelOut).chance;
{
  const LABEL: Record<string, string> = {
    edge: `Value edge in his favor, best piece weighted (per 10% of the bigger package)`, best: "He gets the best single piece", tierUp: "He gives fewer pieces than he gets",
    onlyPicks: "All he gets back is picks", ask: "The best piece asked of him is worth twice as much", dealt: "He has traded with the user before", qbRoom: "A QB into a room of 3+ capable QBs",
  };
  const UNIT: Record<string, number> = { edge: Math.log(1.1), ask: Math.log(2) };
  say("## 5. The weights", "",
    `Fitted on all ${pool.length} offers (${yes(pool)} accepted, ${ROW_COUNTS.owners} owners). A weight is shown as what it does to the odds of a yes (×2 = twice the odds; under 1 = it hurts); the range is 90% from refitting on resampled owners, and one that includes ×1.00 is not established by itself.`, "",
    ...table(["Input", "Odds ×", "Range", "Offers with it"], MODEL_NAMES.map((n, i) => {
      const u = UNIT[n] ?? 1;
      const col = draws.map((d) => Math.exp(d[i + 1] * u));
      const binary = !(n in UNIT);
      return [LABEL[n], `×${num(Math.exp(shipped.coef[i] * u))}`, `×${num(quantile(col, 0.05))} to ×${num(quantile(col, 0.95))}`, binary ? `${pool.filter((r) => fnOf(n)(r) > 0).length} (${yes(pool.filter((r) => fnOf(n)(r) > 0))} accepted)` : "–"];
    })), "");

  // Calibration, held out.
  const pairs = full.pairs;
  const sorted = [...pairs].sort((a, b) => a.p - b.p);
  const rows: Array<Array<string | number>> = [];
  for (let q = 0; q < 5; q++) {
    const part = sorted.slice(Math.floor((q * sorted.length) / 5), Math.floor(((q + 1) * sorted.length) / 5));
    const w = sum(part.map((x) => levelWeight(x.r)));
    rows.push([`${q + 1}`, `${pct(part[0].p, 1)}–${pct(part[part.length - 1].p, 1)}`, pct(sum(part.map((x) => levelWeight(x.r) * x.p)) / w, 1), pct(sum(part.map((x) => levelWeight(x.r) * x.r.y)) / w, 1), `${part.filter((x) => x.r.y).length} / ${part.length}`]);
  }
  say("**Said against happened, held out** (offers in fifths by the chance the model gave them; accepted offers since late April counted at the logged share, as in section 2):", "",
    ...table(["Fifth", "Chance given", "Said", "Happened", "Accepted / offers (rows)"], rows), "",
    `Held-out log loss ${num(full.logLoss, 4)} against ${num(flat.logLoss, 4)} with no inputs; order ${pct(full.order, 1)}; a line through said-against-happened has slope ${num(full.slope)} (1 = neither too bold nor too timid).`, "");

  // Rows the fit never saw.
  const spanOnly = fitOn(span), earlyOnly = fitOn(early);
  const linOf = (f: { coef: number[] }) => (r: AccRow) => { let z = 0; MODEL_NAMES.forEach((n, i) => { z += f.coef[i] * fnOf(n)(r); }); return z; };
  const shippedLin = linOf(shipped);
  say("**On rows a fit never saw**", "",
    ...table(["Check", "Order"], [
      ["Fitted on late April on, read on April before the cache", pct(orderWithin(early, linOf(spanOnly)), 1)],
      ["Fitted on April before the cache, read on late April on", pct(orderWithin(span, linOf(earlyOnly)), 1)],
      ["The shipped fit on the offers the user received (the user deciding; never in a fit)", pct(orderWithin(received, shippedLin), 1)],
    ]), "",
    "The offers the user received come out of the same model in the same order, which is the best sign on hand that it reads owners in general and not one person's habits. The user himself weighs the plain sum (section 3's last column); the owners he sends to don't.", "");

  // What it says.
  const T = (gets: number[], gives: number[], o: { getsPicks?: boolean; deals?: number; qbIn?: boolean; qbs?: number } = {}): AcceptFacts => ({
    gets: gets.map((value, i) => ({ value, pick: !!o.getsPicks, position: o.qbIn && i === 0 ? "QB" : "WR" })),
    gives: gives.map((value) => ({ value, pick: false, position: "RB" })), deals: o.deals ?? 0, capableQbs: o.qbs ?? 2,
  });
  const ex: Array<[string, AcceptFacts]> = [
    ["One for one, 3,000 for his 3,000", T([3000], [3000])],
    ["One for one, 3,300 for his 3,000 (he gets the better piece)", T([3300], [3000])],
    ["One for one, 2,700 for his 3,000", T([2700], [3000])],
    ["Two for one: 2,000 + 1,600 for his 3,000 (the user trades up, +20% summed)", T([2000, 1600], [3000])],
    ["Two for one: 2,600 + 1,600 for his 3,000 (+40% summed)", T([2600, 1600], [3000])],
    ["One for two: 3,300 for his 2,000 + 1,300", T([3300], [2000, 1300])],
    ["Picks for a player: 2 picks at 1,700 for his 3,000", T([1700, 1700], [3000], { getsPicks: true })],
    ["One pick at 3,300 for his 3,000", T([3300], [3000], { getsPicks: true })],
    ["One for one, 7,700 for his 7,000 (asking for a star)", T([7700], [7000])],
    ["One for one, 1,100 for his 1,000", T([1100], [1000])],
    ["One for one, 3,300 for his 3,000, an owner who has traded with the user", T([3300], [3000], { deals: 1 })],
    ["A QB at 3,300 for his 3,000, to a team holding 3 capable QBs", T([3300], [3000], { qbIn: true, qbs: 3 })],
  ];
  const fmtRange = (f: AcceptFacts) => { const r = acceptChance(f, modelOut); return `${pct(r.lo, 0)}–${pct(r.hi, 0)}`; };
  say("**What it says about plain cases** (market values; nothing else special about the offer)", "",
    ...table(["Offer", "Chance", "Range"], ex.map(([label, f]) => [label, pct(chanceOf(f), 0), fmtRange(f)])), "");
  const poolChances = pool.map((r) => chanceOf(r.facts));
  say(`On the user's own logged offers the model's chance runs from ${pct(quantile(poolChances, 0.1), 0)} (10th percentile) through ${pct(quantile(poolChances, 0.5), 0)} (middle) to ${pct(quantile(poolChances, 0.9), 0)} (90th). The offers that were accepted: middle ${pct(quantile(pool.filter((r) => r.y).map((r) => chanceOf(r.facts)), 0.5), 0)}.`, "");
}

// ── Completed trades between other owners: the make-up ───────
{
  const share = (rows: readonly AccRow[], fn: Fn) => pct(rows.filter((r) => fn(r) > 0).length / Math.max(1, rows.length));
  const sets: Array<[string, AccRow[]]> = [
    ["Accepted offers between other owners", others], ["The user's accepted offers", pool.filter((r) => r.y)], ["The user's offers that weren't", pool.filter((r) => !r.y)],
    ["Offers the user accepted", received.filter((r) => r.y)], ["Offers the user declined", received.filter((r) => !r.y)],
  ];
  say("## 6. The make-up of offers, from the side that decides", "",
    "No acceptance rate can be read off other owners' trades (their declined offers aren't anywhere), only what accepted offers look like.", "",
    ...table(["", "Offers", "Gets the best piece", "Gives fewer pieces than he gets", "Gets only picks", "Median edge (k = 3)", "Median edge (plain sum)"],
      sets.map(([label, rows]) => [label, rows.length, share(rows, MODEL_FN.best), share(rows, MODEL_FN.tierUp), share(rows, MODEL_FN.onlyPicks),
        pct(quantile(rows.map((r) => Math.expm1(modelX(r).edge)), 0.5), 0), pct(quantile(rows.map((r) => Math.expm1(edgeAt(1)(r))), 0.5), 0)])), "",
    "Other owners' accepted offers are trade-ups for the proposer three times as often as the user's accepted ones. That doesn't say trade-ups work (nobody knows how many were sent); it says the model's trade-up penalty is measured on the user's offers and may be about how the user builds them.", "");
}

// ── 7. Predictions saved with offers ─────────────────────────
{
  const file = path.join(FINDER_DIR, "attempts.jsonl");
  const saved = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { status: string; initiated_by: string; prediction?: AcceptPrediction | null })
    .filter((o) => o.prediction && typeof o.prediction.p === "number" && o.initiated_by === "ME");
  const answered = saved.filter((o) => o.status !== "PENDING");
  say("## 7. Predictions saved with offers", "");
  if (answered.length === 0) {
    say(`None answered yet (${saved.length} saved). From this stage on every offer marked "I sent this" keeps the chance the model gave it and the inputs behind it (trade_attempts.prediction, migration 122); rerun fetch-finder-data.ts and this script to grade them. About 400 answered offers settle the level to within a couple of points.`, "");
  } else {
    const bands: Array<[number, number]> = [[0, 0.04], [0.04, 0.08], [0.08, 0.15], [0.15, 0.3], [0.3, 1.01]];
    say(`${answered.length} answered (${saved.length} saved).`, "",
      ...table(["Chance given", "Offers", "Said", "Accepted"], bands.map(([lo, hi]) => {
        const part = answered.filter((o) => o.prediction!.p >= lo && o.prediction!.p < hi);
        return [`${pct(lo)}–${pct(Math.min(1, hi))}`, part.length, part.length ? pct(mean(part.map((o) => o.prediction!.p)), 1) : "–", part.length ? `${part.filter((o) => o.status === "ACCEPTED").length} (${pct(part.filter((o) => o.status === "ACCEPTED").length / part.length, 1)})` : "–"];
      })), "");
  }
}

say("## 8. Limits", "",
  `- ${yes(pool)} accepted offers, one season, one sender. The ranges in section 5 are wide for that reason.`,
  `- The level rests on the share of declined offers that get logged: the user's estimate, ${pct(LOG_RATE, 1)} (accepted ones: ${pct(MEASURED_RATE)}, measured). If the true share is lower, every chance here is too high by the same factor; the order of offers doesn't change.`,
  "- A stretch of the season has its own rate in the fit (how much was logged changed month to month), and the shipped model carries one level for the whole year. Whether April before rookie drafts is really a better time to send offers can't be told from one April.",
  "- Market values are FantasyCalc's 12-team Superflex numbers for every league; a pick two classes out is priced by round, next class's by the early / mid / late third its team's roster points to.",
  "- Lineup points, the model's own values and Direction's lanes aren't inputs: they exist only for the last few weeks, so no past offer can be read with them. The generator (stage 24) uses them for the user's side, not for the chance of a yes.",
  "- A declined offer is read as of the day it was logged, sometimes days after it was sent.", "");

fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
// A refit that changes nothing but its date leaves the shipped file alone: the date is the version saved with every
// offer's prediction, and it should move only when the numbers do.
const sameAsShipped = (() => {
  if (!fs.existsSync(OUT_JSON)) return false;
  const strip = (m: Record<string, unknown>) => JSON.stringify({ ...m, fitted: "" });
  try { return strip(JSON.parse(fs.readFileSync(OUT_JSON, "utf8")) as Record<string, unknown>) === strip(JSON.parse(JSON.stringify(modelOut)) as Record<string, unknown>); } catch { return false; }
})();
// One resampled fit a line, so the file stays readable in a diff.
if (!sameAsShipped) {
  fs.writeFileSync(OUT_JSON, JSON.stringify({ ...modelOut, draws: "__DRAWS__" }, null, 2)
    .replace("\"__DRAWS__\"", `[\n${modelOut.draws.map((d) => `    ${JSON.stringify(d)}`).join(",\n")}\n  ]`) + "\n");
}
fs.mkdirSync(BACKTEST_DIR, { recursive: true });
fs.writeFileSync(OUT_MD, out.join("\n") + "\n");
console.log(out.join("\n"));
console.log(`\n${sameAsShipped ? `the fit matches the shipped ${OUT_JSON} (left as it is); wrote` : `wrote ${OUT_JSON} and`} ${OUT_MD} in ${((Date.now() - t0) / 1000).toFixed(1)} s (user ${data.userFound ? "found" : "not found"})`);
