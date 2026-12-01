// ============================================================
// Offline: the Trade Finder measurement report (stage 19 of the 2026-11-30
// Finder rework plan). Nothing here changes the app; it reads what
// fetch-finder-data.ts and fetch-fantasycalc-history.ts saved and writes
// .model-data/backtest/finder-measure-2026.md (git-ignored: it names
// leaguemates).
//
// Corrected 2026-12-01 (stage 23): the offer-log sections first counted the
// completed trades the Trade Log's button wrote as accepted Finder offers
// the user sent (82 of the 87 "accepted Finder offers"; Sleeper says the
// other owner proposed about half of them). Those rows are now left out
// (finderData.ts isTradeLogOffer). For what predicts a yes, read
// fit-acceptance.ts: it takes the answers from Sleeper's own record.
// ============================================================
//   npx jiti scripts/model/finder-measure.ts
//
// What it measures:
//   1. the offer log against outcomes: what predicts a yes, with each team
//      rebuilt as it stood when the offer went out;
//   2. today's Finder acceptance terms on those offers and on every
//      completed league trade (does a term prefer the trade that happened
//      over the same trade reversed?);
//   3. completed trades with values: shapes, how much extra the side
//      giving more pieces pays, who trades what;
//   4. pick prices by month;
//   5. owner habits and whether they hold up over time.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { BACKTEST_DIR } from "./history";
import {
  loadOffers, loadLeagues, loadPlayers, loadOddsLookup, loadTransactions, Market, txTime, ageAt, dayOf, SEASON, isTradeLogOffer,
} from "./finderData";
import type { Offer, LeagueHistory, Tx } from "./finderData";
import { snapshot, dealFeatures, finderTerms, oppDirectionTerms, packageValue, tradesBefore, isVet, isYoung } from "./finderFeatures";
import { isBalanced, FAIR_CAP } from "../../components/tradeHub/FinderScoring";
import { computeStarDiscounts } from "../../components/tradeHub/calculatorUtils";
import type { Asset, Deal, Snap } from "./finderFeatures";
import { fitLogistic, predictLogistic, probabilityScores } from "./logisticFit";
import type { LogisticRow } from "./logisticFit";

const DAY = 86_400_000;
const YEAR0 = Date.UTC(SEASON, 0, 1);

// ── Small statistics ─────────────────────────────────────────

const sum = (xs: readonly number[]) => xs.reduce((s, v) => s + v, 0);
const mean = (xs: readonly number[]) => (xs.length ? sum(xs) / xs.length : NaN);
const quantile = (xs: readonly number[], p: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const i = p * (s.length - 1), lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
};
const median = (xs: readonly number[]) => quantile(xs, 0.5);
const pct = (x: number, d = 0) => (Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : "–");
const num = (x: number, d = 0) => (Number.isFinite(x) ? x.toFixed(d) : "–");

/** Seeded generator, so every run prints the same intervals. */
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

/** Chance a yes scores above a no (ties count half). 0.5 = the number says nothing. */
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
  `| ${headers.join(" | ")} |`,
  `| ${headers.map(() => "---").join(" | ")} |`,
  ...rows.map((r) => `| ${r.join(" | ")} |`),
];

// ── Load ─────────────────────────────────────────────────────

const market = new Market();
const directory = loadPlayers();
const leagues = loadLeagues();
const oddsOf = loadOddsLookup();
const offers = loadOffers();
const txByLeague = loadTransactions();

const tradeTimes = new Map<string, Array<{ at: number; rosters: number[] }>>();
for (const [id, list] of txByLeague) {
  tradeTimes.set(id, list.filter((t) => t.type === "trade").map((t) => ({ at: txTime(t), rosters: (t.roster_ids ?? []).map(Number) })));
}

// This season's rookie picks before the draft: FantasyCalc's own numbers as the app saved them on the offers
// (its list no longer carries those picks, so their history can't be downloaded now).
{
  const points = new Map<string, Array<{ day: number; value: number }>>();
  for (const o of offers) {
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

const out: string[] = [];
const say = (...lines: string[]) => { out.push(...lines); };

// ── 1. Offers, each at the moment before its players moved ───

interface ROffer {
  o: Offer; lg: LeagueHistory; at: number; shiftDays: number; fit: number; me: number;
  deal: Deal; snap: Snap; f: Record<string, number>; terms: Record<string, number>;
  y: 0 | 1; cluster: string; source: "FINDER" | "CALCULATOR";
}

const myRosterByLeague = new Map<string, number>();
{
  const votes = new Map<string, Map<number, number>>();
  for (const o of offers) {
    const lg = leagues.get(o.league_id);
    if (!lg) continue;
    const rosters = lg.rostersAt(Date.parse(o.attempted_at));
    for (const p of o.give_players) {
      for (const [rid, set] of rosters) {
        if (rid === o.partner_roster_id || !set.has(p.player_id)) continue;
        const m = votes.get(o.league_id) ?? new Map<number, number>();
        m.set(rid, (m.get(rid) ?? 0) + 1);
        votes.set(o.league_id, m);
      }
    }
  }
  // The user's Sleeper id is the owner who wins the vote in the most leagues; it settles the close ones.
  const ownerVotes = new Map<string, number>();
  for (const [id, m] of votes) {
    const best = [...m].sort((a, b) => b[1] - a[1])[0];
    const owner = leagues.get(id)!.ownerId(best[0]);
    if (owner) ownerVotes.set(owner, (ownerVotes.get(owner) ?? 0) + 1);
  }
  const userId = [...ownerVotes].sort((a, b) => b[1] - a[1])[0]?.[0];
  for (const o of offers) {
    const lg = leagues.get(o.league_id);
    if (!lg || myRosterByLeague.has(o.league_id)) continue;
    const mine = lg.file.rosters.find((r) => r.owner_id === userId);
    const voted = [...(votes.get(o.league_id) ?? new Map<number, number>())].sort((a, b) => b[1] - a[1])[0]?.[0];
    const rid = mine ? Number(mine.roster_id) : voted;
    if (rid != null) myRosterByLeague.set(o.league_id, rid);
  }
}

function offerAssets(players: Offer["give_players"], picks: Offer["give_picks"], at: number): Asset[] {
  return [
    ...players.map((p): Asset => ({
      kind: "player", id: p.player_id, name: p.name, position: p.position || directory[p.player_id]?.position || "",
      value: Number(p.value) || 0, redraft: market.red(p.player_id, at), age: ageAt(directory[p.player_id], at),
    })),
    ...picks.map((p): Asset => {
      const [season, round] = p.key.split("-").map(Number);
      return { kind: "pick", id: p.key, name: p.label, position: "PICK", value: Number(p.value) || 0, redraft: 0, age: 0, round, season };
    }),
  ];
}

const resolved: ROffer[] = [];
let shifted = 0, unresolved = 0;
for (const o of offers) {
  const lg = leagues.get(o.league_id);
  const me = myRosterByLeague.get(o.league_id);
  if (!lg || me == null) continue;
  const at0 = Date.parse(o.attempted_at);
  const ids = new Set([...o.give_players, ...o.receive_players].map((p) => p.player_id));
  const fitAt = (t: number) => {
    if (ids.size === 0) return 1;
    const rosters = lg.rostersAt(t);
    let ok = 0;
    for (const p of o.receive_players) if (rosters.get(o.partner_roster_id)?.has(p.player_id)) ok++;
    for (const p of o.give_players) if (rosters.get(me)?.has(p.player_id)) ok++;
    return ok / ids.size;
  };
  let best = { t: at0, fit: fitAt(at0) };
  if (best.fit < 1) {
    for (const e of lg.changeTimes(ids, at0 - 240 * DAY, at0)) {
      const fit = fitAt(e - 1000);
      if (fit > best.fit) best = { t: e - 1000, fit };
      if (fit === 1) break;
    }
  }
  if (best.t !== at0) shifted++;
  if (best.fit < 1) unresolved++;
  const at = best.t;
  const mine = offerAssets(o.give_players, o.give_picks, at), theirs = offerAssets(o.receive_players, o.receive_picks, at);
  const fromMe = o.initiated_by === "ME";
  const deal: Deal = fromMe
    ? { leagueId: lg.id, at, decider: o.partner_roster_id, proposer: me, gets: mine, gives: theirs }
    : { leagueId: lg.id, at, decider: me, proposer: o.partner_roster_id, gets: theirs, gives: mine };
  // Still not lined up: the move that explains it isn't in the saved transactions (trades are saved from
  // 2026-03-19). The offer itself says where its players were, so they're put there.
  const place: Array<[string, number]> = best.fit < 1
    ? [...o.receive_players.map((p): [string, number] => [p.player_id, o.partner_roster_id]), ...o.give_players.map((p): [string, number] => [p.player_id, me])]
    : [];
  const snap = snapshot(lg, at, market, directory, oddsOf, place);
  const f = dealFeatures(deal, snap);
  // The other team's trades with everyone but the proposer: an accepted offer logged late can't count as earlier activity.
  f.tradeCount30d = tradesBefore(lg, tradeTimes, deal.decider, at, 30, deal.proposer);
  f.tradeCount180d = tradesBefore(lg, tradeTimes, deal.decider, at, 180, deal.proposer);
  const terms = finderTerms({ deal, snap, tradeCount30d: f.tradeCount30d });
  resolved.push({
    o, lg, at, shiftDays: (at0 - at) / DAY, fit: best.fit, me, deal, snap, f, terms,
    y: o.status === "ACCEPTED" ? 1 : 0,
    cluster: lg.ownerId(o.partner_roster_id) ?? `${lg.id}|${o.partner_roster_id}`,
    source: o.source === "FINDER" ? "FINDER" : "CALCULATOR",
  });
}

const RESOLVED = new Set(["ACCEPTED", "DECLINED", "NO_RESPONSE", "COUNTERED"]);
/** Offers the user sent that got an answer (or silence). */
const sent = resolved.filter((r) => r.o.initiated_by === "ME" && RESOLVED.has(r.o.status) && (r.o.source === "FINDER" || r.o.source === "CALCULATOR") && !isTradeLogOffer(r.o));
/** Offers the user received. */
const received = resolved.filter((r) => r.o.initiated_by === "THEM" && RESOLVED.has(r.o.status));

// History with the same owner before each offer (the log itself, as of that day).
{
  const byPair = new Map<string, ROffer[]>();
  for (const r of resolved) {
    const k = `${r.lg.id}|${r.o.partner_roster_id}`;
    if (!byPair.has(k)) byPair.set(k, []);
    byPair.get(k)!.push(r);
  }
  const byOwner = new Map<string, ROffer[]>();
  for (const r of resolved) { if (!byOwner.has(r.cluster)) byOwner.set(r.cluster, []); byOwner.get(r.cluster)!.push(r); }
  for (const r of resolved) {
    const t = Date.parse(r.o.attempted_at);
    const before = (byPair.get(`${r.lg.id}|${r.o.partner_roster_id}`) ?? []).filter((x) => Date.parse(x.o.attempted_at) < t - 3_600_000);
    const mineBefore = before.filter((x) => x.o.initiated_by === "ME" && RESOLVED.has(x.o.status));
    r.f.priorOffers = mineBefore.length;
    r.f.priorAccepts = mineBefore.filter((x) => x.y === 1).length;
    r.f.priorTheirOffers = before.filter((x) => x.o.initiated_by === "THEM").length;
    const ownerBefore = (byOwner.get(r.cluster) ?? []).filter((x) => Date.parse(x.o.attempted_at) < t - 3_600_000 && x.o.initiated_by === "ME" && RESOLVED.has(x.o.status));
    r.f.ownerPriorOffers = ownerBefore.length;
    r.f.ownerPriorAccepts = ownerBefore.filter((x) => x.y === 1).length;
    // The pipeline's own memory terms, as of that day.
    const recent = before.filter((x) => t - Date.parse(x.o.attempted_at) < 30 * DAY);
    const theirs = recent.filter((x) => x.o.initiated_by === "THEM").length;
    let active = theirs >= 2 ? 5 : theirs === 1 ? 3 : 0;
    if (recent.length >= 3) active += 2;
    if (recent.some((x) => x.o.status === "ACCEPTED")) active += 3;
    if (recent.length >= 2 && recent.every((x) => x.o.status === "DECLINED" || x.o.status === "NO_RESPONSE")) active -= 4;
    r.terms.activeTraderBonus = active;
    let intel = 0;
    const weight = (x: ROffer) => { const age = t - Date.parse(x.o.attempted_at); return age <= 14 * DAY ? 1 : age <= 56 * DAY ? 0.5 : 0; };
    const add = (m: Map<string, number>, id: string, w: number) => m.set(id, (m.get(id) ?? 0) + w);
    const sell = new Map<string, number>(), buy = new Map<string, number>(), shop = new Map<string, number>(), target = new Map<string, number>(),
      declRecv = new Map<string, number>(), declGive = new Map<string, number>();
    for (const x of before) {
      const w = weight(x);
      if (!w) continue;
      if (x.o.initiated_by === "THEM") {
        for (const p of x.o.receive_players) add(sell, p.player_id, w);
        for (const p of x.o.give_players) add(buy, p.player_id, w);
      } else if (x.o.status === "DECLINED" || x.o.status === "NO_RESPONSE") {
        const rw = w * (x.o.status === "DECLINED" ? 1 : 0.5);
        for (const p of x.o.give_players) add(declGive, p.player_id, rw);
        for (const p of x.o.receive_players) add(declRecv, p.player_id, rw);
      } else {
        for (const p of x.o.give_players) add(shop, p.player_id, w);
        for (const p of x.o.receive_players) add(target, p.player_id, w);
      }
    }
    for (const p of r.o.receive_players) {
      intel += 11 * (sell.get(p.player_id) ?? 0) - 6 * (buy.get(p.player_id) ?? 0) + 6 * (target.get(p.player_id) ?? 0)
        - 12 * Math.min(declRecv.get(p.player_id) ?? 0, 1.5);
    }
    for (const p of r.o.give_players) {
      intel += 14 * (buy.get(p.player_id) ?? 0) + 3 * (shop.get(p.player_id) ?? 0) - 8 * Math.min(declGive.get(p.player_id) ?? 0, 1.5);
    }
    r.terms.attemptIntelScore = intel;
    r.f.askedBefore = r.o.receive_players.some((p) => (declRecv.get(p.player_id) ?? 0) > 0) ? 1 : 0;
    r.f.theyOfferedHim = r.o.receive_players.some((p) => (sell.get(p.player_id) ?? 0) > 0) ? 1 : 0;
    r.f.theyAskedForMine = r.o.give_players.some((p) => (buy.get(p.player_id) ?? 0) > 0) ? 1 : 0;
    r.terms.acceptanceReplay = (r.terms.oppDirectionScore ?? 0) + (r.terms.partnerFit ?? 0) + intel + active;
    r.terms.replayTotal = r.terms.acceptanceReplay + (r.terms.formatBonus ?? 0) + (r.terms.starPremium ?? 0)
      + (r.terms.fairnessScore ?? 0) + (r.terms.midValuePenalty ?? 0);
  }
}

// ── Helpers on the sent offers ───────────────────────────────

const SOURCES = ["FINDER", "CALCULATOR"] as const;

/** AUC inside each source, averaged by the number of yes/no pairs (the two sources log yeses at very different rates). */
function stratifiedAuc(rows: readonly ROffer[], value: (r: ROffer) => number, stratum: (r: ROffer) => string = (r) => r.source): number {
  let wsum = 0, total = 0;
  const groups = new Map<string, ROffer[]>();
  for (const r of rows) { const k = stratum(r); if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(r); }
  for (const g of groups.values()) {
    const pos = g.filter((r) => r.y === 1).map(value), neg = g.filter((r) => r.y === 0).map(value);
    const a = auc(pos, neg);
    if (!Number.isFinite(a)) continue;
    wsum += a * pos.length * neg.length;
    total += pos.length * neg.length;
  }
  return total ? wsum / total : NaN;
}

/** The stratified AUC with a 90% interval from resampling whole owners (one owner's offers aren't independent). */
function aucWithInterval(rows: readonly ROffer[], value: (r: ROffer) => number, seed = 7): { auc: number; lo: number; hi: number } {
  const groups = new Map<string, ROffer[]>();
  for (const r of rows) { if (!groups.has(r.cluster)) groups.set(r.cluster, []); groups.get(r.cluster)!.push(r); }
  const keys = [...groups.keys()];
  const rand = rng(seed);
  const draws: number[] = [];
  for (let b = 0; b < 400; b++) {
    const sample: ROffer[] = [];
    for (let i = 0; i < keys.length; i++) sample.push(...groups.get(keys[Math.floor(rand() * keys.length)])!);
    const a = stratifiedAuc(sample, value);
    if (Number.isFinite(a)) draws.push(a);
  }
  return { auc: stratifiedAuc(rows, value), lo: quantile(draws, 0.05), hi: quantile(draws, 0.95) };
}

const rate = (rows: readonly ROffer[]) => `${rows.filter((r) => r.y === 1).length} / ${rows.length}` + (rows.length ? ` (${pct(rows.filter((r) => r.y === 1).length / rows.length)})` : "");

function rateTable(title: string, rows: readonly ROffer[], bucket: (r: ROffer) => string | null, order?: string[]): string[] {
  const keys = new Map<string, ROffer[]>();
  for (const r of rows) { const k = bucket(r); if (k == null) continue; if (!keys.has(k)) keys.set(k, []); keys.get(k)!.push(r); }
  const names = order ? order.filter((k) => keys.has(k)) : [...keys.keys()].sort();
  return ["", `**${title}**`, "", ...table(["", "Finder offers accepted", "Calculator offers accepted"],
    names.map((k) => [k, rate(keys.get(k)!.filter((r) => r.source === "FINDER")), rate(keys.get(k)!.filter((r) => r.source === "CALCULATOR"))]))];
}

// ── Report: the data ─────────────────────────────────────────

say("# Trade Finder measurement (stage 19)", "",
  `Run ${new Date().toISOString().slice(0, 10)}. Offers ${offers[0]?.attempted_at.slice(0, 10)} to ${offers[offers.length - 1]?.attempted_at.slice(0, 10)}.`, "",
  "## 1. What was measured", "");
{
  let undone = 0, mismatches = 0;
  for (const lg of leagues.values()) { undone += lg.undone; mismatches += lg.mismatches; }
  const ratios: number[] = [];
  for (const r of resolved) for (const a of [...r.deal.gets, ...r.deal.gives]) {
    if (a.kind !== "player") continue;
    const fc = market.dyn(a.id, r.at);
    if (fc > 500 && a.value > 500) ratios.push(a.value / fc);
  }
  const withOdds = sent.filter((r) => r.f.hasOdds === 1).length;
  say(...table(["", ""], [
    ["Logged offers", offers.length],
    ["Sent by the user, answered or ignored (Finder + Calculator)", `${sent.length} (${sent.filter((r) => r.y).length} accepted)`],
    ["Received by the user", `${received.length} (${received.filter((r) => r.y).length} accepted)`],
    ["Leagues with a saved state", `${leagues.size} of ${txByLeague.size} (the rest no longer exist on Sleeper)`],
    ["Offers moved back to before their players changed teams (logged after the trade went through)", shifted],
    ["Offers where a player had to be put back by hand (the move isn't in the saved transactions)", `${unresolved} (${pct(unresolved / resolved.length)})`],
    ["Roster undo steps that didn't match", `${mismatches} of ${undone} (${pct(mismatches / Math.max(1, undone), 2)})`],
    ["Saved offer value ÷ FantasyCalc that day (10th / 50th / 90th)", `${num(quantile(ratios, 0.1), 2)} / ${num(quantile(ratios, 0.5), 2)} / ${num(quantile(ratios, 0.9), 2)}`],
    ["Sent offers with saved odds for the other team (history starts 2026-07-28)", `${withOdds} of ${sent.length}`],
  ]));
}

// ── Report: what predicts a yes ──────────────────────────────

say("", "## 2. What predicts a yes (offers the user sent)", "",
  "Finder and Calculator offers are kept apart everywhere: accepted Finder offers were logged far more often than declined ones, so the two can't be pooled.", "");
{
  const base = SOURCES.map((s) => [s === "FINDER" ? "Finder" : "Calculator", rate(sent.filter((r) => r.source === s))]);
  say(...table(["Source", "Accepted"], base));

  const band = (x: number, cuts: number[], labels: string[]) => { for (let i = 0; i < cuts.length; i++) if (x < cuts[i]) return labels[i]; return labels[labels.length - 1]; };
  say(...rateTable("Summed market value, from the other owner's side", sent,
    (r) => band(r.f.gapPct, [-0.15, -0.05, 0.05, 0.15], ["a) they lose 15%+", "b) they lose 5–15%", "c) within 5%", "d) they gain 5–15%", "e) they gain 15%+"])));
  say(...rateTable("Best-piece-weighted value (root sum of squares), from the other owner's side", sent,
    (r) => band(r.f.rssGapPct, [-0.15, -0.05, 0.05, 0.15], ["a) they lose 15%+", "b) they lose 5–15%", "c) within 5%", "d) they gain 5–15%", "e) they gain 15%+"])));
  say(...rateTable("Who gets the best single piece", sent, (r) => (r.f.bestToDecider ? "they get it" : "the user gets it")));
  say(...rateTable("Pieces: what they give vs what they get", sent,
    (r) => (r.f.nGives < r.f.nGets ? "a) they give fewer pieces than they get" : r.f.nGives === r.f.nGets ? "b) same count" : "c) they give more pieces than they get")));
  say(...rateTable("Value of the best piece asked for", sent,
    (r) => band(r.f.topGives, [1500, 3000, 5000, 7000], ["a) under 1,500", "b) 1,500–3,000", "c) 3,000–5,000", "d) 5,000–7,000", "e) 7,000+"])));
  say(...rateTable("Where the best player asked for ranks on their roster (by value that day)", sent,
    (r) => (r.f.askBestRank === 0 ? "f) picks only" : band(r.f.askBestRank, [2, 4, 9, 16], ["a) their #1", "b) their #2–3", "c) their #4–8", "d) their #9–15", "e) #16 or lower"]))));
  say(...rateTable("Share of their whole roster value asked for", sent,
    (r) => band(r.f.askShare, [0.02, 0.05, 0.1, 0.2], ["a) under 2%", "b) 2–5%", "c) 5–10%", "d) 10–20%", "e) 20%+"])));
  say(...rateTable("Asked for a top-8 player aged 24 or younger", sent, (r) => (r.f.askYoungCore ? "yes" : "no")));
  say(...rateTable("Their team that day (today's Direction classes)", sent,
    (r) => (r.snap.teams.get(r.deal.decider)?.cls.isHopeless ? "a) hopeless" : r.snap.teams.get(r.deal.decider)?.cls.isRebuild ? "b) rebuild"
      : r.snap.teams.get(r.deal.decider)?.cls.isElite ? "e) elite" : r.snap.teams.get(r.deal.decider)?.cls.isContender ? "d) contender" : "c) middle")));
  say(...rateTable("Seller teams (hopeless / rebuild): what they were handed", sent.filter((r) => r.f.seller === 1),
    (r) => (r.f.picksGets > 0 && r.f.vetsGets === 0 ? "a) picks, no aging vet" : r.f.vetsGets > 0 && r.f.picksGets === 0 && r.f.youngGets === 0 ? "c) aging vets only" : "b) a mix / young players")));
  say(...rateTable("Seller teams: asked for a young player (insulation age)", sent.filter((r) => r.f.seller === 1), (r) => (r.f.youngGives > 0 ? "yes" : "no")));
  say(...rateTable("Buyer teams (elite / contender): this-season value", sent.filter((r) => r.f.buyer === 1),
    (r) => (r.f.redraftNet > 300 ? "a) they gain this-season value" : r.f.redraftNet < -300 ? "c) they lose this-season value" : "b) about even")));
  say(...rateTable("They receive a 1,500+ player at a position where they rank in the league's bottom 40%", sent, (r) => (r.f.getsAtWeak > 0 ? "yes" : "no")));
  say(...rateTable("They're asked for a 2,000+ player at a position where they rank in the top 30%", sent, (r) => (r.f.givesFromStrong > 0 ? "yes" : "no")));
  say(...rateTable("They'd add a QB while holding 3+ capable QBs (none going back)", sent.filter((r) => r.f.getsQb > r.f.givesQb),
    (r) => (r.f.capableQbs >= 3 ? "3+ already" : "fewer than 3")));
  say(...rateTable("Picks", sent,
    (r) => (r.f.picksGets > 0 && r.f.picksGives === 0 ? "a) they get picks" : r.f.picksGives > 0 && r.f.picksGets === 0 ? "b) they give picks" : r.f.picksGets > 0 ? "c) picks both ways" : "d) no picks")));
  say(...rateTable("Their completed trades in the league over the 180 days before", sent,
    (r) => band(r.f.tradeCount180d, [1, 3, 6], ["a) none", "b) 1–2", "c) 3–5", "d) 6+"])));
  say(...rateTable("The user's earlier offers to this owner in this league", sent,
    (r) => (r.f.priorOffers === 0 ? "a) first offer" : r.f.priorAccepts > 0 ? "b) they'd said yes before" : r.f.priorOffers >= 3 ? "d) 3+ earlier, never a yes" : "c) 1–2 earlier, no yes")));
  say(...rateTable("This owner across every league (earlier offers)", sent,
    (r) => (r.f.ownerPriorOffers === 0 ? "a) first offer anywhere" : r.f.ownerPriorAccepts > 0 ? "b) had said yes somewhere" : r.f.ownerPriorOffers >= 5 ? "d) 5+ earlier, never a yes" : "c) 1–4 earlier, no yes")));
  say(...rateTable("They had offered this player to the user in the last 8 weeks", sent, (r) => (r.f.theyOfferedHim ? "yes" : "no")));
  say(...rateTable("They had asked for one of these players of the user's in the last 8 weeks", sent, (r) => (r.f.theyAskedForMine ? "yes" : "no")));
  say(...rateTable("A piece under 700 in the offer", sent, (r) => (r.f.lowPiece ? "yes" : "no")));
  say(...rateTable("Month", sent, (r) => r.o.attempted_at.slice(0, 7)));

  // A plain fitted model, checked on owners it never saw: how much of a yes each group of facts explains.
  const z = (rows: readonly ROffer[], get: (r: ROffer) => number) => {
    const vals = rows.map(get), m = mean(vals), sd = Math.sqrt(mean(vals.map((v) => (v - m) ** 2))) || 1;
    return (r: ROffer) => (get(r) - m) / sd;
  };
  const feats: Record<string, (r: ROffer) => number> = {
    finder: (r) => (r.source === "FINDER" ? 1 : 0),
    gap: z(sent, (r) => r.f.gapPct),
    rssGap: z(sent, (r) => r.f.rssGapPct),
    best: (r) => r.f.bestToDecider,
    fewer: (r) => (r.f.nGives < r.f.nGets ? 1 : 0),
    more: (r) => (r.f.nGives > r.f.nGets ? 1 : 0),
    topAsk: z(sent, (r) => Math.log(1 + r.f.topGives)),
    picksGets: (r) => (r.f.picksGets > 0 ? 1 : 0),
    askTop3: (r) => (r.f.askBestRank > 0 && r.f.askBestRank <= 3 ? 1 : 0),
    askShare: z(sent, (r) => Math.min(r.f.askShare, 0.4)),
    askYoungCore: (r) => r.f.askYoungCore,
    weak: (r) => (r.f.getsAtWeak > 0 ? 1 : 0),
    trades180: z(sent, (r) => Math.min(r.f.tradeCount180d, 8)),
    priorYes: (r) => (r.f.ownerPriorAccepts > 0 ? 1 : 0),
    priorNo: (r) => (r.f.ownerPriorOffers >= 3 && r.f.ownerPriorAccepts === 0 ? 1 : 0),
    todayAcceptance: z(sent, (r) => r.terms.acceptanceReplay),
    todayTotal: z(sent, (r) => r.terms.replayTotal),
    todayDirection: z(sent, (r) => r.terms.oppDirectionScore),
  };
  const models: Array<[string, string[]]> = [
    ["Source only (the starting line)", ["finder"]],
    ["+ summed value gap", ["finder", "gap"]],
    ["+ best-piece-weighted gap and who gets the best piece", ["finder", "rssGap", "best"]],
    ["+ shape and size of the ask", ["finder", "rssGap", "best", "fewer", "more", "topAsk", "picksGets"]],
    ["+ their roster (rank and share of the ask, need)", ["finder", "rssGap", "best", "fewer", "more", "topAsk", "picksGets", "askTop3", "askShare", "askYoungCore", "weak"]],
    ["+ the owner (activity, earlier answers)", ["finder", "rssGap", "best", "fewer", "more", "topAsk", "picksGets", "askTop3", "askShare", "askYoungCore", "weak", "trades180", "priorYes", "priorNo"]],
    ["Source + today's direction term alone", ["finder", "todayDirection"]],
    ["Source + today's acceptance terms (replayed)", ["finder", "todayAcceptance"]],
    ["Source + today's replayed total", ["finder", "todayTotal"]],
  ];
  const owners = [...new Set(sent.map((r) => r.cluster))].sort();
  const foldOf = new Map(owners.map((k, i) => [k, i % 10]));
  const rowsFor = (names: string[]): Array<LogisticRow & { r: ROffer }> =>
    sent.map((r) => ({ x: Object.fromEntries(names.map((n) => [n, feats[n](r)])), y: r.y, r }));
  const results = models.map(([label, names]) => {
    const rows = rowsFor(names);
    const pairs: Array<{ p: number; y: 0 | 1; r: ROffer }> = [];
    for (let fold = 0; fold < 10; fold++) {
      const train = rows.filter((x) => foldOf.get(x.r.cluster) !== fold), test = rows.filter((x) => foldOf.get(x.r.cluster) === fold);
      const fit = fitLogistic(train, names, 3);
      for (const x of test) pairs.push({ p: predictLogistic(fit, x.x), y: x.y, r: x.r });
    }
    const score = probabilityScores(pairs);
    const byRow = new Map(pairs.map((p) => [p.r, p.p]));
    // Compared only inside one round and one source: each round's model has its own starting level.
    return { label, names, logLoss: score.logLoss, auc: stratifiedAuc(sent, (r) => byRow.get(r) ?? 0, (r) => `${r.source}|${foldOf.get(r.cluster)}`), full: fitLogistic(rows, names, 3) };
  });
  // How steady the fullest model's weights are: refit on resampled owners.
  const weightRange = (() => {
    const names = models[5][1];
    const rows = rowsFor(names);
    const byOwner = new Map<string, typeof rows>();
    for (const x of rows) { if (!byOwner.has(x.r.cluster)) byOwner.set(x.r.cluster, []); byOwner.get(x.r.cluster)!.push(x); }
    const keys = [...byOwner.keys()], rand = rng(11);
    const draws: number[][] = names.map(() => []);
    for (let b = 0; b < 200; b++) {
      const sample: typeof rows = [];
      for (let i = 0; i < keys.length; i++) sample.push(...byOwner.get(keys[Math.floor(rand() * keys.length)])!);
      const fit = fitLogistic(sample, names, 3);
      fit.coef.forEach((c, i) => draws[i].push(c));
    }
    return names.map((_, i) => [quantile(draws[i], 0.05), quantile(draws[i], 0.95)]);
  })();
  say("", "**Fitted on nine tenths of the owners, checked on the tenth (ten rounds)**", "",
    "Log loss: lower is better. Order: the chance an accepted offer was rated above a declined one from the same source (50% = no better than chance).", "",
    ...table(["Facts used", "Log loss", "Order"], results.map((m) => [m.label, num(m.logLoss, 4), pct(m.auc, 1)])));
  const full = results[5];
  const factLabel: Record<string, string> = {
    finder: "Logged from the Finder (logging habit, not a cause)", rssGap: "Best-piece-weighted gap in their favor", best: "They get the best piece",
    fewer: "They give fewer pieces than they get (the user tiers up)", more: "They give more pieces than they get", topAsk: "Size of the best piece asked for",
    picksGets: "They get a pick", askTop3: "Asked for one of their top 3 players", askShare: "Share of their roster asked for",
    askYoungCore: "Asked for a top-8 player aged 24 or younger", weak: "They get help at a weak position", trades180: "Their trades with others, last 180 days",
    priorYes: "This owner has said yes before", priorNo: "3+ earlier offers to this owner, never a yes",
  };
  say("", "**Weights in the fullest model** (per one standard step, or yes vs no; + raises the chance of a yes; the range is 90% from refitting on resampled owners, and a range that crosses 0 is not established)", "",
    ...table(["Fact", "Weight", "90% range"], full.full.features.map((f, i) => [factLabel[f] ?? f, num(full.full.coef[i], 2), `${num(weightRange[i][0], 2)} to ${num(weightRange[i][1], 2)}`])));

  // Which package formula lines up with a yes.
  const kRows = [1, 1.25, 1.5, 2, 3].map((k) => {
    const gap = (r: ROffer) => {
      const a = packageValue(r.deal.gets.map((x) => x.value), k), b = packageValue(r.deal.gives.map((x) => x.value), k);
      return (a - b) / Math.max(a, b, 1);
    };
    const a = aucWithInterval(sent, gap);
    return [k, pct(a.auc, 1), `${pct(a.lo, 1)}–${pct(a.hi, 1)}`];
  });
  say("", "**The value gap in their favor under each package formula, as a predictor of a yes** (package = (Σ valueᵏ)^(1/k); k = 1 is the plain sum; 50% = says nothing)", "",
    ...table(["k", "Order", "90% range"], kRows));

  say(...rateTable("The user tiers up (they give 1 piece, get 2 or more): summed value of what they get ÷ the piece they give", sent.filter((r) => r.f.nGives === 1 && r.f.nGets >= 2 && r.f.sumGives > 0),
    (r) => { const x = r.f.sumGets / r.f.sumGives; return x < 1.1 ? "a) under 1.10" : x < 1.25 ? "b) 1.10–1.25" : x < 1.5 ? "c) 1.25–1.50" : "d) 1.50+"; }));
  say(...rateTable("The user tiers down (they give 2 or more, get 1): summed value of what they give ÷ the piece they get", sent.filter((r) => r.f.nGets === 1 && r.f.nGives >= 2 && r.f.sumGets > 0),
    (r) => { const x = r.f.sumGives / r.f.sumGets; return x < 1.1 ? "a) under 1.10" : x < 1.25 ? "b) 1.10–1.25" : x < 1.5 ? "c) 1.25–1.50" : "d) 1.50+"; }));
}

// ── Report: today's terms on the offers ──────────────────────

say("", "## 3. Today's Finder terms against outcomes", "",
  "Each term is worked out on every sent offer with the teams as they stood that day. Order = the chance an accepted offer scored higher on the term than a declined one from the same source; the range is a 90% interval from resampling owners. A range that includes 50% means the log can't tell the term from noise.", "");
const termRows: Array<{ name: string; label: string; auc: number; lo: number; hi: number; fired: number }> = [];
{
  const terms: Array<[string, string]> = [
    ["oppDirectionScore", "Opponent direction score (the main acceptance term)"],
    ["oppDirection", "… its direction part (picks / youth / vets by class)"],
    ["oppNeed", "… its need part (weak and strong positions)"],
    ["oppQbDemand", "… its Superflex QB demand part"],
    ["oppQbDepth", "… its QB-wouldn't-start penalty"],
    ["partnerFit", "Partner fit (roster overlap, buyer vs seller, recent trades)"],
    ["partnerFitRoster", "… its roster-match part (positions, buyer vs seller, picks to deal)"],
    ["partnerRecentTrades", "… its recent-trades part (their trades with others, last 30 days)"],
    ["attemptIntelScore", "Offer memory (their offers, earlier declines)"],
    ["activeTraderBonus", "Active trader bonus"],
    ["formatBonus", "Format bonus (fewer pieces score higher)"],
    ["starPremium", "Star premium penalty"],
    ["fairnessScore", "Fair-mark score"],
    ["midValuePenalty", "700–1,000 band penalty"],
    ["acceptanceReplay", "Acceptance terms added up"],
    ["replayTotal", "All replayed terms added up"],
  ];
  for (const [name, label] of terms) {
    const a = aucWithInterval(sent, (r) => r.terms[name] ?? 0);
    termRows.push({ name, label, ...a, fired: sent.filter((r) => (r.terms[name] ?? 0) !== 0).length / sent.length });
  }
  const verdict = (t: { lo: number; hi: number }) => (t.lo > 0.5 ? "predicts a yes" : t.hi < 0.5 ? "points the wrong way" : "no signal");
  say(...table(["Term", "Non-zero on", "Order", "90% range", "Reading"],
    termRows.map((t) => [t.label, pct(t.fired), pct(t.auc, 1), `${pct(t.lo, 1)}–${pct(t.hi, 1)}`, verdict(t)])));
  const gates: Array<[string, string]> = [
    ["balanced", "Balance gate (600 / 85%)"],
    ["fairEnough", "Fair cap (8%)"],
    ["oppDirOk", "Opponent direction gate"],
    ["acceptFloorOk", "Acceptance floor (direction score −10 or better)"],
    ["balancerOk", "Anti-padding gate"],
    ["userWindowOk", "No aging vet for a non-contender (user side)"],
  ];
  say("", "**The gates: would today's Finder have shown the offer at all?**", "",
    ...table(["Gate", "Finder: passes", "Finder: fails", "Calculator: passes", "Calculator: fails"],
      gates.map(([name, label]) => [label,
        rate(sent.filter((r) => r.source === "FINDER" && r.terms[name] === 1)), rate(sent.filter((r) => r.source === "FINDER" && r.terms[name] === 0)),
        rate(sent.filter((r) => r.source === "CALCULATOR" && r.terms[name] === 1)), rate(sent.filter((r) => r.source === "CALCULATOR" && r.terms[name] === 0))])));
  const allGates = (r: ROffer) => gates.every(([name]) => r.terms[name] === 1);
  say("", `Offers that pass every gate above: Finder ${rate(sent.filter((r) => r.source === "FINDER" && allGates(r)))}, Calculator ${rate(sent.filter((r) => r.source === "CALCULATOR" && allGates(r)))}. ` +
    `Offers that fail at least one: Finder ${rate(sent.filter((r) => r.source === "FINDER" && !allGates(r)))}, Calculator ${rate(sent.filter((r) => r.source === "CALCULATOR" && !allGates(r)))}.`);
}

// ── Completed league trades ──────────────────────────────────

interface RTrade {
  tx: Tx; lg: LeagueHistory | null; at: number; snap: Snap | null;
  sides: [{ rid: number; gets: Asset[] }, { rid: number; gets: Asset[] }];
  valued: boolean;
}
const trades: RTrade[] = [];
{
  for (const [leagueId, list] of txByLeague) {
    const lg = leagues.get(leagueId) ?? null;
    for (const tx of list) {
      if (tx.type !== "trade" || (tx.roster_ids ?? []).length !== 2) continue;
      const at = txTime(tx) - 1000;
      const [a, b] = tx.roster_ids.map(Number);
      const owned = lg ? lg.picksAt(at) : [];
      const sideAssets = (rid: number): Asset[] => {
        const list: Asset[] = [];
        for (const [pid, to] of Object.entries(tx.adds ?? {})) {
          if (Number(to) !== rid) continue;
          const p = directory[pid];
          list.push({ kind: "player", id: pid, name: p?.full_name ?? pid, position: p?.position ?? "OTHER", value: market.dyn(pid, at), redraft: market.red(pid, at), age: ageAt(p, at) });
        }
        for (const pk of tx.draft_picks ?? []) {
          if (Number(pk.owner_id) !== rid) continue;
          const slotText = owned.find((o) => o.season === String(pk.season) && o.round === pk.round && o.roster_id === pk.roster_id)?.slot;
          const slot = slotText ? Number(slotText.split(".")[1]) : undefined;
          list.push({ kind: "pick", id: `${pk.season}-${pk.round}-${pk.roster_id}`, name: `${pk.season} round ${pk.round}`, position: "PICK",
            value: market.pick(pk.season, pk.round, at, { slot }), redraft: 0, age: 0, round: pk.round, season: Number(pk.season) });
        }
        return list;
      };
      const sides: RTrade["sides"] = [{ rid: a, gets: sideAssets(a) }, { rid: b, gets: sideAssets(b) }];
      if (!sides[0].gets.length || !sides[1].gets.length) continue;
      const all = [...sides[0].gets, ...sides[1].gets];
      trades.push({ tx, lg, at, snap: lg ? snapshot(lg, at, market, directory, oddsOf) : null, sides, valued: all.every((x) => x.value > 0) });
    }
  }
}

say("", "## 4. Completed trades in the leagues the app follows", "");
{
  const valued = trades.filter((t) => t.valued);
  say(`${trades.length} two-team trades with something going each way; ${valued.length} where every piece has a market value that day (the rest include a player off FantasyCalc's list, a 5th-round pick or a kicker / defense).`, "");
  const shapeOf = (t: RTrade) => [t.sides[0].gets.length, t.sides[1].gets.length].sort((x, y) => x - y).join(" for ");
  const shapes = new Map<string, RTrade[]>();
  for (const t of trades) { const k = shapeOf(t); if (!shapes.has(k)) shapes.set(k, []); shapes.get(k)!.push(t); }
  const shapeRows = [...shapes].sort((x, y) => y[1].length - x[1].length).slice(0, 8);
  say(...table(["Shape", "Trades", "Share"], shapeRows.map(([k, v]) => [k, v.length, pct(v.length / trades.length)])));

  // How far apart the two sides of a real trade are, and what today's gates make of it.
  const sized = valued.map((t) => ({ a: t.sides[0].gets.map((x) => x.value), b: t.sides[1].gets.map((x) => x.value) })).filter((x) => sum(x.a) >= 500 && sum(x.b) >= 500);
  const gapOf = (x: { a: number[]; b: number[] }) => Math.abs(sum(x.a) - sum(x.b)) / Math.max(sum(x.a), sum(x.b));
  const gapList = sized.map(gapOf);
  const within = (cut: number) => pct(gapList.filter((g) => g <= cut).length / gapList.length);
  const capOk = (x: { a: number[]; b: number[] }) => {
    const star = computeStarDiscounts(x.a, x.b);
    const g = Math.max(0, sum(x.a) + star.onGive), r = Math.max(0, sum(x.b) + star.onReceive);
    return Math.abs(r - g) / Math.max(g, r, 1) <= FAIR_CAP;
  };
  say("", `**How far apart the two sides are in summed market value** (${sized.length} trades): median ${pct(median(gapList))} of the bigger side (25th ${pct(quantile(gapList, 0.25))}, 75th ${pct(quantile(gapList, 0.75))}). ` +
    `Within 5%: ${within(0.05)}. Within 8%: ${within(0.08)}. Within 15%: ${within(0.15)}. More than 25% apart: ${pct(gapList.filter((g) => g > 0.25).length / gapList.length)}.`,
    "", `Today's Finder would have been allowed to build ${pct(sized.filter((x) => isBalanced(x.a, x.b)).length / sized.length)} of these trades (the balance gate, 600 / 85%), and ${pct(sized.filter((x) => isBalanced(x.a, x.b) && capOk(x)).length / sized.length)} also clear the 8% fair cap.`);

  // How much more the side giving more pieces pays, in summed value.
  const ratioRows: Array<Array<string | number>> = [];
  for (const [label, test] of [["1 for 1", (x: number, y: number) => x === 1 && y === 1], ["1 for 2", (x: number, y: number) => x === 1 && y === 2],
    ["1 for 3+", (x: number, y: number) => x === 1 && y >= 3], ["2 for 2", (x: number, y: number) => x === 2 && y === 2], ["2 for 3+", (x: number, y: number) => x === 2 && y >= 3]] as Array<[string, (x: number, y: number) => boolean]>) {
    const rs: number[] = [], best: number[] = [];
    for (const t of valued) {
      const [few, many] = t.sides[0].gets.length <= t.sides[1].gets.length ? [t.sides[0], t.sides[1]] : [t.sides[1], t.sides[0]];
      if (!test(few.gets.length, many.gets.length)) continue;
      const fewSum = sum(few.gets.map((x) => x.value)), manySum = sum(many.gets.map((x) => x.value));
      if (fewSum < 500 || manySum < 500) continue;
      rs.push(few.gets.length === many.gets.length ? Math.max(fewSum, manySum) / Math.min(fewSum, manySum) : manySum / fewSum);
      best.push(Math.max(...many.gets.map((x) => x.value)) / Math.max(...few.gets.map((x) => x.value)));
    }
    ratioRows.push([label, rs.length, num(quantile(rs, 0.25), 2), num(median(rs), 2), num(quantile(rs, 0.75), 2), num(median(best), 2)]);
  }
  say("", "**Summed value of the bigger package ÷ the smaller one** (for 1 for 1 and 2 for 2: the richer side ÷ the poorer)", "",
    ...table(["Shape", "Trades", "25th", "Median", "75th", "Best piece of the bigger package ÷ best piece of the smaller (median)"], ratioRows));

  // Which package formula makes real trades come out even: (Σ vᵏ)^(1/k).
  const ks = [1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
  const fitK = (pairs: Array<[number[], number[]]>) => ks.map((k) => {
    const errs = pairs.map(([x, y]) => Math.abs(Math.log(packageValue(x, k) / packageValue(y, k))));
    const signed = pairs.filter(([x, y]) => x.length !== y.length).map(([x, y]) => (x.length < y.length ? 1 : -1) * Math.log(packageValue(y, k) / packageValue(x, k)));
    return { k, err: median(errs), lean: median(signed) };
  });
  const leaguePairs = valued.map((t): [number[], number[]] => [t.sides[0].gets.map((x) => x.value), t.sides[1].gets.map((x) => x.value)])
    .filter(([x, y]) => sum(x) >= 500 && sum(y) >= 500);
  const fcPairs: Array<[number[], number[]]> = [];
  const fcShape = new Map<string, number>();
  const fcRatios = new Map<string, number[]>();
  let fcTotal = 0;
  for (const t of market.sampleTrades()) {
    fcTotal++;
    const at = YEAR0 + t.day * DAY;
    const value = (name: string): number | null => {
      const id = market.idForName(name);
      if (!id) return null;
      return id.startsWith("PICK:") ? market.pickByName(name, at) : market.dyn(id, at);
    };
    const x = t.side1.map(value), y = t.side2.map(value);
    const k = [x.length, y.length].sort((p, q) => p - q).join(" for ");
    fcShape.set(k, (fcShape.get(k) ?? 0) + 1);
    if (x.some((v) => v == null || v <= 0) || y.some((v) => v == null || v <= 0)) continue;
    const xs = x as number[], ys = y as number[];
    if (sum(xs) < 500 || sum(ys) < 500) continue;
    fcPairs.push([xs, ys]);
    const [few, many] = xs.length <= ys.length ? [xs, ys] : [ys, xs];
    if (few.length === 1 && many.length >= 2) {
      const key = many.length === 2 ? "1 for 2" : "1 for 3+";
      if (!fcRatios.has(key)) fcRatios.set(key, []);
      fcRatios.get(key)!.push(sum(many) / few[0]);
    }
  }
  say("", `**The same question on FantasyCalc's own sample of trades this year** (${fcTotal.toLocaleString("en-US")} Superflex dynasty trades, ${fcPairs.length.toLocaleString("en-US")} with every piece valued)`, "",
    ...table(["Shape", "Trades", "25th", "Median", "75th"],
      [...fcRatios].map(([k, v]) => [k, v.length.toLocaleString("en-US"), num(quantile(v, 0.25), 2), num(median(v), 2), num(quantile(v, 0.75), 2)])));
  const lk = fitK(leaguePairs), fk = fitK(fcPairs);
  say("", "**Which package formula makes completed trades come out even** — package value = (Σ valueᵏ)^(1/k); k = 1 is the plain sum the Finder uses today, k = 2 is root-sum-of-squares. Miss = the median gap between the two sides (0% = the formula calls the typical trade even). Lean = how much the side with more pieces still overpays under the formula (+) or underpays (−).", "",
    ...table(["k", "League trades: miss", "League trades: lean", "FantasyCalc sample: miss", "FantasyCalc sample: lean"],
      ks.map((k, i) => [k, pct(Math.exp(lk[i].err) - 1, 1), pct(Math.exp(lk[i].lean) - 1, 1), pct(Math.exp(fk[i].err) - 1, 1), pct(Math.exp(fk[i].lean) - 1, 1)])));

  // The same shapes in the user's own offers.
  const offerRows: Array<Array<string | number>> = [];
  for (const [label, test] of [["They give 1, get 2+ (user tiers up)", (r: ROffer) => r.f.nGives === 1 && r.f.nGets >= 2], ["They give 2+, get 1 (user tiers down)", (r: ROffer) => r.f.nGives >= 2 && r.f.nGets === 1]] as Array<[string, (r: ROffer) => boolean]>) {
    for (const y of [1, 0] as const) {
      const g = sent.filter((r) => test(r) && r.y === y && r.f.sumGets > 500 && r.f.sumGives > 500);
      const ratios = g.map((r) => (r.f.nGives === 1 ? r.f.sumGets / r.f.sumGives : r.f.sumGives / r.f.sumGets));
      offerRows.push([label, y ? "accepted" : "not accepted", g.length, num(quantile(ratios, 0.25), 2), num(median(ratios), 2), num(quantile(ratios, 0.75), 2)]);
    }
  }
  say("", "**The user's own offers, same measure** (bigger package ÷ single piece, summed value)", "",
    ...table(["Shape", "Outcome", "Offers", "25th", "Median", "75th"], offerRows));

  // What the package is made of: its best piece next to the single piece it buys.
  const bandOf = (x: number) => (x < 0.5 ? "a) under half" : x < 0.65 ? "b) 50–65%" : x < 0.8 ? "c) 65–80%" : x < 1 ? "d) 80–100%" : "e) worth more than him");
  const real = new Map<string, number>();
  let realN = 0;
  for (const t of valued) {
    const [few, many] = t.sides[0].gets.length <= t.sides[1].gets.length ? [t.sides[0], t.sides[1]] : [t.sides[1], t.sides[0]];
    if (few.gets.length !== 1 || many.gets.length < 2 || few.gets[0].value < 500) continue;
    const k = bandOf(Math.max(...many.gets.map((x) => x.value)) / few.gets[0].value);
    real.set(k, (real.get(k) ?? 0) + 1);
    realN++;
  }
  const ups = sent.filter((r) => r.f.nGives === 1 && r.f.nGets >= 2 && r.f.topGives >= 500);
  const downs = sent.filter((r) => r.f.nGets === 1 && r.f.nGives >= 2 && r.f.topGets >= 500);
  const bandRows = ["a) under half", "b) 50–65%", "c) 65–80%", "d) 80–100%", "e) worth more than him"].map((k) => {
    const u = ups.filter((r) => bandOf(r.f.topGets / r.f.topGives) === k), d = downs.filter((r) => bandOf(r.f.topGives / r.f.topGets) === k);
    return [k, pct((real.get(k) ?? 0) / Math.max(1, realN)), `${pct(u.length / Math.max(1, ups.length))} (${u.filter((r) => r.y).length} / ${u.length} accepted)`,
      `${pct(d.length / Math.max(1, downs.length))} (${d.filter((r) => r.y).length} / ${d.length} accepted)`];
  });
  say("", `**The best piece of the package ÷ the single piece it's traded for** (${realN} completed 1-for-2+ trades; the user's ${ups.length} tier-up and ${downs.length} tier-down offers, Finder and Calculator together)`, "",
    ...table(["Best piece of the package is worth", "Completed trades", "The user tiering up (the user's package)", "The user tiering down (their package)"], bandRows));
}

// Accepted offers across every league: Sleeper records who sent the offer that was accepted.
say("", "### Accepted offers in every league: what the side that said yes got", "",
  "Sleeper saves who sent the offer that went through, so each completed trade has a proposer and a team that said yes. There are no declined offers here, so these are the make-up of deals that close, not acceptance rates.", "");
{
  const rows: Array<{ t: RTrade; yes: RTrade["sides"][number]; prop: RTrade["sides"][number] }> = [];
  for (const t of trades) {
    if (!t.lg || !t.snap) continue;
    const rid = t.lg.rosterOfUser(t.tx.creator);
    const prop = t.sides.find((s) => s.rid === rid);
    const yes = t.sides.find((s) => s.rid !== rid);
    if (rid == null || !prop || !yes) continue;
    rows.push({ t, yes, prop });
  }
  const valuedRows = rows.filter((r) => r.t.valued && sum(r.yes.gets.map((x) => x.value)) >= 500 && sum(r.prop.gets.map((x) => x.value)) >= 500);
  const gapK = (r: (typeof rows)[number], k: number) => {
    const a = packageValue(r.yes.gets.map((x) => x.value), k), b = packageValue(r.prop.gets.map((x) => x.value), k);
    return (a - b) / Math.max(a, b, 1);
  };
  say(`${rows.length} trades with a known proposer (${valuedRows.length} fully valued).`, "",
    ...table(["Package formula", "The team that said yes came out ahead in", "Its median edge", "25th", "75th"],
      [1, 1.5, 2].map((k) => {
        const g = valuedRows.map((r) => gapK(r, k));
        return [k === 1 ? "Plain sum (k = 1)" : k === 1.5 ? "k = 1.5" : "Root sum of squares (k = 2)", pct(g.filter((x) => x > 0).length / g.length), pct(median(g), 1), pct(quantile(g, 0.25), 1), pct(quantile(g, 0.75), 1)];
      })));
  const bestToYes = valuedRows.filter((r) => Math.max(...r.yes.gets.map((x) => x.value)) > Math.max(...r.prop.gets.map((x) => x.value))).length;
  const shape = (r: (typeof rows)[number]) => (r.prop.gets.length > r.yes.gets.length ? "down" : r.prop.gets.length < r.yes.gets.length ? "up" : "same");
  const share = (list: typeof rows, test: (r: (typeof rows)[number]) => boolean) => pct(list.filter(test).length / Math.max(1, list.length));
  const sentShare = (test: (r: ROffer) => boolean) => pct(sent.filter(test).length / sent.length);
  const acceptedSent = sent.filter((r) => r.y === 1);
  const accShare = (test: (r: ROffer) => boolean) => pct(acceptedSent.filter(test).length / Math.max(1, acceptedSent.length));
  const rankOf = (r: (typeof rows)[number]) => {
    const team = r.t.snap!.teams.get(r.yes.rid);
    const ranks = r.prop.gets.filter((x) => x.kind === "player").map((x) => (team?.players.findIndex((p) => p.id === x.id) ?? -1) + 1).filter((x) => x > 0);
    return ranks.length ? Math.min(...ranks) : 0;
  };
  say("", "**The make-up of accepted offers, next to the user's own**", "",
    ...table(["", "Accepted offers, every league", "All offers the user sent", "The user's accepted offers"], [
      ["The team that said yes got the best single piece", pct(bestToYes / valuedRows.length), sentShare((r) => r.f.bestToDecider === 1), accShare((r) => r.f.bestToDecider === 1)],
      ["Proposer tiers up (gives more pieces, gets fewer)", share(rows, (r) => shape(r) === "up"), sentShare((r) => r.f.nGets > r.f.nGives), accShare((r) => r.f.nGets > r.f.nGives)],
      ["Same number of pieces each way", share(rows, (r) => shape(r) === "same"), sentShare((r) => r.f.nGets === r.f.nGives), accShare((r) => r.f.nGets === r.f.nGives)],
      ["Proposer tiers down (gives fewer pieces, gets more)", share(rows, (r) => shape(r) === "down"), sentShare((r) => r.f.nGets < r.f.nGives), accShare((r) => r.f.nGets < r.f.nGives)],
      ["Asked for the other team's #1 player", share(rows, (r) => rankOf(r) === 1), sentShare((r) => r.f.askBestRank === 1), accShare((r) => r.f.askBestRank === 1)],
      ["Asked for a #2–3 player", share(rows, (r) => rankOf(r) === 2 || rankOf(r) === 3), sentShare((r) => r.f.askBestRank === 2 || r.f.askBestRank === 3), accShare((r) => r.f.askBestRank === 2 || r.f.askBestRank === 3)],
      ["Asked for picks only", share(rows, (r) => r.prop.gets.every((x) => x.kind === "pick")), sentShare((r) => r.f.askBestRank === 0), accShare((r) => r.f.askBestRank === 0)],
      ["Offered picks only", share(rows, (r) => r.yes.gets.every((x) => x.kind === "pick")), sentShare((r) => r.deal.gets.every((x) => x.kind === "pick")), accShare((r) => r.deal.gets.every((x) => x.kind === "pick"))],
    ]));
  // The yes side's edge by what was asked of it.
  const edgeRows: Array<Array<string | number>> = [];
  for (const [label, test] of [
    ["Proposer tiers up", (r: (typeof rows)[number]) => shape(r) === "up"], ["Same count", (r: (typeof rows)[number]) => shape(r) === "same"], ["Proposer tiers down", (r: (typeof rows)[number]) => shape(r) === "down"],
    ["Asked for their #1–3 player", (r: (typeof rows)[number]) => rankOf(r) >= 1 && rankOf(r) <= 3], ["Asked for their #4–8", (r: (typeof rows)[number]) => rankOf(r) >= 4 && rankOf(r) <= 8],
    ["Asked for #9 or lower", (r: (typeof rows)[number]) => rankOf(r) >= 9], ["Asked for picks only", (r: (typeof rows)[number]) => rankOf(r) === 0],
  ] as Array<[string, (r: (typeof rows)[number]) => boolean]>) {
    const g = valuedRows.filter(test);
    edgeRows.push([label, g.length, pct(median(g.map((r) => gapK(r, 1))), 1), pct(median(g.map((r) => gapK(r, 1.5))), 1),
      pct(g.filter((r) => Math.max(...r.yes.gets.map((x) => x.value)) > Math.max(...r.prop.gets.map((x) => x.value))).length / Math.max(1, g.length))]);
  }
  say("", "**The edge of the team that said yes, by what the offer asked of it** (median; + = it came out ahead)", "",
    ...table(["Accepted offers where", "Trades", "Edge, plain sum", "Edge, k = 1.5", "It got the best piece"], edgeRows));
}

// Today's direction terms on real trades: the trade that happened vs the same trade reversed.
say("", "### Do today's direction rules know which way real trades go?", "",
  "For each side of each completed trade, a term is worked out twice: on what the team really got and gave, and on the reverse. A term that understands the team should prefer the real trade well over half the time. Ties (the term says nothing either way) are left out and counted.", "");
{
  const withSnap = trades.filter((t) => t.snap);
  // How today's classes split the leagues on three dates.
  {
    const order = ["hopeless", "rebuild", "middle", "contender", "elite"];
    const dates: Array<[string, number]> = [["May 15", Date.UTC(SEASON, 4, 15)], ["Sep 15", Date.UTC(SEASON, 8, 15)], ["Nov 15", Date.UTC(SEASON, 10, 15)]];
    const cols = dates.map(([, at]) => {
      const counts: Record<string, number> = {};
      let n = 0;
      for (const lg of leagues.values()) {
        for (const team of snapshot(lg, at, market, directory, oddsOf).teams.values()) {
          const c = team.cls.isHopeless ? "hopeless" : team.cls.isRebuild ? "rebuild" : team.cls.isElite ? "elite" : team.cls.isContender ? "contender" : "middle";
          counts[c] = (counts[c] ?? 0) + 1;
          n++;
        }
      }
      return order.map((c) => pct((counts[c] ?? 0) / Math.max(1, n)));
    });
    say("**How today's opponent classes split every team** (May has no saved odds, so the class is the Direction label alone)", "",
      ...table(["Class", ...dates.map(([d]) => d)], order.map((c, i) => [c, ...cols.map((col) => col[i])])), "");
  }
  const rows: Array<Array<string | number>> = [];
  const sideDeals: Array<{ t: RTrade; real: Deal; rev: Deal }> = [];
  for (const t of withSnap) {
    for (const [i, j] of [[0, 1], [1, 0]]) {
      const real: Deal = { leagueId: t.lg!.id, at: t.at, decider: t.sides[i].rid, proposer: t.sides[j].rid, gets: t.sides[i].gets, gives: t.sides[j].gets };
      sideDeals.push({ t, real, rev: { ...real, gets: real.gives, gives: real.gets } });
    }
  }
  const classOf = (d: Deal, t: RTrade) => {
    const c = t.snap!.teams.get(d.decider)?.cls;
    return !c ? "none" : c.isHopeless ? "hopeless" : c.isRebuild ? "rebuild" : c.isElite ? "elite" : c.isContender ? "contender" : "middle";
  };
  const test = (label: string, group: typeof sideDeals, key: string) => {
    let win = 0, lose = 0, tie = 0;
    for (const s of group) {
      const a = oppDirectionTerms({ deal: s.real, snap: s.t.snap!, tradeCount30d: 0 })[key] ?? 0;
      const b = oppDirectionTerms({ deal: s.rev, snap: s.t.snap!, tradeCount30d: 0 })[key] ?? 0;
      if (a > b) win++; else if (a < b) lose++; else tie++;
    }
    const n = win + lose;
    // Both sides of one trade are in the group, so the margin counts trades, not team-sides.
    const se = n ? Math.sqrt(0.25 / Math.max(1, n / 2)) : 0;
    rows.push([label, group.length, pct(tie / Math.max(1, group.length)), n ? pct(win / n, 1) : "–", n ? `±${pct(1.645 * se, 1)}` : "–"]);
  };
  test("Opponent direction score, every team", sideDeals, "oppDirectionScore");
  for (const c of ["hopeless", "rebuild", "middle", "contender", "elite"]) {
    test(`… direction part, ${c} teams`, sideDeals.filter((s) => classOf(s.real, s.t) === c), "oppDirection");
  }
  const inSeason = sideDeals.filter((s) => s.t.snap!.teams.get(s.real.decider)?.odds);
  test("… direction part, only trades with saved odds (Aug on)", inSeason, "oppDirection");
  test("… direction part, trades before the odds history", sideDeals.filter((s) => !s.t.snap!.teams.get(s.real.decider)?.odds), "oppDirection");
  test("… need part (weak / strong positions)", sideDeals, "oppNeed");
  test("… Superflex QB demand part", sideDeals, "oppQbDemand");
  test("… QB-wouldn't-start penalty", sideDeals, "oppQbDepth");
  say(...table(["Term", "Team-sides", "No opinion", "Prefers the real trade", "90% margin"], rows));

  // Plain facts about who gets what.
  const facts: Array<Array<string | number>> = [];
  const pickFlow = withSnap.filter((t) => {
    const p0 = t.sides[0].gets.filter((x) => x.kind === "pick").length, p1 = t.sides[1].gets.filter((x) => x.kind === "pick").length;
    return p0 !== p1 && [...t.sides[0].gets, ...t.sides[1].gets].some((x) => x.kind === "player");
  });
  const share = (group: RTrade[], better: (pickSide: number, other: number, t: RTrade) => boolean | null) => {
    let yes = 0, n = 0;
    for (const t of group) {
      const p0 = t.sides[0].gets.filter((x) => x.kind === "pick").length, p1 = t.sides[1].gets.filter((x) => x.kind === "pick").length;
      const [pickSide, other] = p0 > p1 ? [t.sides[0].rid, t.sides[1].rid] : [t.sides[1].rid, t.sides[0].rid];
      const v = better(pickSide, other, t);
      if (v == null) continue;
      n++; if (v) yes++;
    }
    return `${pct(yes / Math.max(1, n))} of ${n}`;
  };
  const teamOf = (t: RTrade, rid: number) => t.snap!.teams.get(rid);
  facts.push(["The side getting more picks is the weaker team this season (this-season value rank)", share(pickFlow, (a, b, t) => {
    const x = teamOf(t, a)?.profile?.redRank, y = teamOf(t, b)?.profile?.redRank; return x == null || y == null || x === y ? null : x > y; })]);
  facts.push(["… has the lower playoff odds (trades with saved odds)", share(pickFlow, (a, b, t) => {
    const x = teamOf(t, a)?.odds?.playoff, y = teamOf(t, b)?.odds?.playoff; return x == null || y == null || Math.abs(x - y) < 5 ? null : x < y; })]);
  facts.push(["… has the lower title odds (trades with saved odds)", share(pickFlow, (a, b, t) => {
    const x = teamOf(t, a)?.odds?.title, y = teamOf(t, b)?.odds?.title; return x == null || y == null || Math.abs(x - y) < 2 ? null : x < y; })]);
  facts.push(["… has the younger top-8 core", share(pickFlow, (a, b, t) => {
    const x = teamOf(t, a)?.profile?.coreAge, y = teamOf(t, b)?.profile?.coreAge; return !x || !y || x === y ? null : x < y; })]);
  facts.push(["… ranks lower on total roster value (players + picks)", share(pickFlow, (a, b, t) => {
    const x = teamOf(t, a)?.profile?.dynRank, y = teamOf(t, b)?.profile?.dynRank; return x == null || y == null || x === y ? null : x > y; })]);
  say("", `**Trades where one side gets more picks than the other and players are involved (${pickFlow.length})**`, "", ...table(["", "Share"], facts));

  // What each class actually receives.
  const classRows: Array<Array<string | number>> = [];
  for (const c of ["hopeless", "rebuild", "middle", "contender", "elite"]) {
    const g = sideDeals.filter((s) => classOf(s.real, s.t) === c);
    const got = g.flatMap((s) => s.real.gets), gave = g.flatMap((s) => s.real.gives);
    const players = (xs: Asset[]) => xs.filter((x) => x.kind === "player" && x.value > 0);
    classRows.push([c, g.length,
      num(mean(g.map((s) => s.real.gets.filter((x) => x.kind === "pick").length - s.real.gives.filter((x) => x.kind === "pick").length)), 2),
      num(mean(g.map((s) => sum(s.real.gets.map((x) => x.redraft)) - sum(s.real.gives.map((x) => x.redraft)))), 0),
      num(mean(players(got).map((x) => x.age).filter((x) => x > 0)), 1), num(mean(players(gave).map((x) => x.age).filter((x) => x > 0)), 1),
      num(mean(g.map((s) => s.real.gets.filter(isVet).length - s.real.gives.filter(isVet).length)), 2),
      num(mean(g.map((s) => s.real.gets.filter(isYoung).length - s.real.gives.filter(isYoung).length)), 2)]);
  }
  say("", "**What each of today's classes really takes in, per trade (net = got − gave)**", "",
    ...table(["Team class that day", "Team-sides", "Net picks", "Net this-season value", "Avg age got", "Avg age gave", "Net aging vets", "Net young players"], classRows));

  // How often an owner trades away a top player.
  const rankCounts = new Map<string, number>();
  let sidesWithPlayer = 0;
  for (const s of sideDeals) {
    const team = s.t.snap!.teams.get(s.real.decider);
    if (!team) continue;
    const ranks = s.real.gives.filter((x) => x.kind === "player").map((x) => team.players.findIndex((p) => p.id === x.id) + 1).filter((r) => r > 0);
    if (!ranks.length) continue;
    sidesWithPlayer++;
    const best = Math.min(...ranks);
    const k = best === 1 ? "a) their #1" : best <= 3 ? "b) their #2–3" : best <= 8 ? "c) their #4–8" : best <= 15 ? "d) their #9–15" : "e) #16 or lower";
    rankCounts.set(k, (rankCounts.get(k) ?? 0) + 1);
  }
  const askCounts = new Map<string, number>();
  const sentWithPlayer = sent.filter((r) => r.f.askBestRank > 0);
  for (const r of sentWithPlayer) {
    const best = r.f.askBestRank;
    const k = best === 1 ? "a) their #1" : best <= 3 ? "b) their #2–3" : best <= 8 ? "c) their #4–8" : best <= 15 ? "d) their #9–15" : "e) #16 or lower";
    askCounts.set(k, (askCounts.get(k) ?? 0) + 1);
  }
  say("", "**The best player a team gave up in a completed trade, by his rank on that roster, next to what the user's offers asked for**", "",
    ...table(["Best player given", "Completed trades (team-sides)", "The user's sent offers"],
      [...rankCounts.keys()].sort().map((k) => [k, pct((rankCounts.get(k) ?? 0) / sidesWithPlayer), pct((askCounts.get(k) ?? 0) / Math.max(1, sentWithPlayer.length))])));

  // QB rooms in real trades.
  let adds = 0, addsFull = 0;
  for (const s of sideDeals) {
    const team = s.t.snap!.teams.get(s.real.decider);
    if (!team || !s.t.snap!.superflex) continue;
    const cut = s.t.snap!.qbCut;
    const qIn = s.real.gets.filter((x) => x.position === "QB" && x.value >= cut).length, qOut = s.real.gives.filter((x) => x.position === "QB").length;
    if (qIn <= qOut) continue;
    adds++;
    if (team.players.filter((p) => p.position === "QB" && p.value >= cut).length >= 3) addsFull++;
  }
  const full = withSnap.filter((t) => t.snap!.superflex).flatMap((t) => [...t.snap!.teams.values()].map((team) => (team.players.filter((p) => p.position === "QB" && p.value >= t.snap!.qbCut).length >= 3 ? 1 : 0)));
  const fullShare = mean(full), addShare = addsFull / Math.max(1, adds);
  say("", `QB rooms (a capable QB = one of the 32 most valuable that day): of ${adds} team-sides that added a capable QB without sending a QB back, ${addsFull} (${pct(addShare)}) already held 3 or more; ${pct(fullShare)} of all teams in those leagues held 3 or more at the time. ` +
    `A team with a full room added a QB ${num((addShare / fullShare) / ((1 - addShare) / (1 - fullShare)), 2)} times as often as a team without one.`);
}

// ── Pick prices by month ─────────────────────────────────────

say("", "## 5. Pick prices by month", "",
  "FantasyCalc's own daily values (12-team Superflex), averaged by month. Index = the average value of the 60 most valuable players that day, to show whether a pick moved or the whole scale did.", "");
{
  const months = Array.from({ length: 11 }, (_, i) => i + 1);
  const dayIn = (m: number, d: number) => Date.UTC(SEASON, m - 1, d);
  const monthly = (fn: (at: number) => number) => months.map((m) => mean([5, 15, 25].map((d) => fn(dayIn(m, d)))));
  const playerIds = market.assets.filter((a) => a.pos !== "PICK" && a.sleeperId).map((a) => String(a.sleeperId));
  const index = monthly((at) => mean(playerIds.map((id) => market.dyn(id, at)).sort((a, b) => b - a).slice(0, 60)));
  const names = ["2027 1st (Early)", "2027 1st (Mid)", "2027 1st (Late)", "2027 1st", "2027 2nd", "2027 3rd", "2028 1st", "2028 2nd", "2029 1st"];
  const head = ["Pick", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Low → high"];
  const rows = names.map((n) => {
    const v = monthly((at) => market.pickByName(n, at) ?? 0);
    const lo = v.indexOf(Math.min(...v)), hi = v.indexOf(Math.max(...v));
    return [n, ...v.map((x) => num(x)), `${head[lo + 1]} → ${head[hi + 1]} (+${pct(v[hi] / v[lo] - 1)})`];
  });
  say(...table(head, [...rows, ["Top-60 player index", ...index.map((x) => num(x)), ""]]));
  say("", "**The same picks as a share of the top-60 index**", "",
    ...table(head.slice(0, 12), names.map((n) => {
      const v = monthly((at) => market.pickByName(n, at) ?? 0);
      return [n, ...v.map((x, i) => pct(x / index[i]))];
    })));

  // This season's rookie picks before the draft, from FantasyCalc's sample: what one pick traded for, one for one.
  const bands = new Map<string, number[]>();
  const realized = new Map<string, number[]>();
  for (const t of market.sampleTrades()) {
    if (t.side1.length !== 1 || t.side2.length !== 1) continue;
    const at = YEAR0 + t.day * DAY, month = new Date(at).getUTCMonth() + 1;
    for (const [a, b] of [[t.side1[0], t.side2[0]], [t.side2[0], t.side1[0]]]) {
      const id = market.idForName(b);
      if (!id) continue;
      const other = id.startsWith("PICK:") ? market.pickByName(b, at) ?? 0 : market.dyn(id, at);
      if (!(other > 0)) continue;
      const m = /^2026 Pick (\d)\.(\d\d)$/.exec(a);
      if (m && Number(m[1]) <= 2) {
        const slot = Number(m[2]);
        const k = `2026 ${m[1] === "1" ? "1st" : "2nd"} ${slot <= 4 ? "early (1–4)" : slot <= 8 ? "mid (5–8)" : "late (9–12)"}|${month}`;
        if (!bands.has(k)) bands.set(k, []);
        bands.get(k)!.push(other);
      }
      if (["2027 1st", "2027 2nd", "2028 1st"].includes(a)) {
        const listed = market.pickByName(a, at) ?? 0;
        if (listed > 0) { const k = `${a}|${month}`; if (!realized.has(k)) realized.set(k, []); realized.get(k)!.push(other / listed); }
      }
    }
  }
  const bandNames = [...new Set([...bands.keys()].map((k) => k.split("|")[0]))].sort();
  say("", "**This year's rookie picks before and after the draft: the median value of the one asset a pick was traded for, one for one** (FantasyCalc's sample; blank = under 15 trades)", "",
    ...table(["Pick", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug"], bandNames.map((n) => [n, ...[1, 2, 3, 4, 5, 6, 7, 8].map((m) => {
      const v = bands.get(`${n}|${m}`) ?? [];
      return v.length >= 15 ? `${num(median(v))} (${v.length})` : "";
    })])));
  say("", "**What a future pick really fetched one for one ÷ its listed value that day** (median; above 1.00 = the pick bought more than its listed price)", "",
    ...table(head.slice(0, 12), ["2027 1st", "2027 2nd", "2028 1st"].map((n) => [n, ...months.map((m) => {
      const v = realized.get(`${n}|${m}`) ?? [];
      return v.length >= 15 ? `${num(median(v), 2)} (${v.length})` : "";
    })])));
}

// ── Owner habits ─────────────────────────────────────────────

say("", "## 6. Owner habits", "");
{
  // From the offers.
  const pairs = new Map<string, ROffer[]>();
  for (const r of sent) { const k = `${r.lg.id}|${r.o.partner_roster_id}`; if (!pairs.has(k)) pairs.set(k, []); pairs.get(k)!.push(r); }
  const big = [...pairs.values()].filter((v) => v.length >= 5);
  const never = big.filter((v) => v.every((r) => r.y === 0)).length;
  const often = big.filter((v) => mean(v.map((r) => r.y)) >= 0.4).length;
  const silent = big.filter((v) => v.filter((r) => r.o.status === "NO_RESPONSE").length / v.length >= 0.6).length;
  say(`Owner-league pairs with 5+ sent offers: ${big.length}. Never accepted: ${never}. Accepted 40%+: ${often}. Silent on 60%+: ${silent}.`, "");
  // Does an owner's past answer predict the next one? Every offer after the first to an owner (any league), by what came before.
  const later = sent.filter((r) => r.f.ownerPriorOffers > 0);
  const yesBefore = later.filter((r) => r.f.ownerPriorAccepts > 0), noBefore = later.filter((r) => r.f.ownerPriorAccepts === 0);
  say(`Does an owner's record hold? Offers to an owner who had already said yes once (any league): Finder ${rate(yesBefore.filter((r) => r.source === "FINDER"))}, Calculator ${rate(yesBefore.filter((r) => r.source === "CALCULATOR"))}. ` +
    `Offers to an owner with earlier offers and no yes: Finder ${rate(noBefore.filter((r) => r.source === "FINDER"))}, Calculator ${rate(noBefore.filter((r) => r.source === "CALCULATOR"))}.`, "");

  // From completed trades: how active each team is, and whether that holds from the first half of the year to the second.
  const mid = Date.UTC(SEASON, 7, 1); // August 1
  const perTeam = new Map<string, { early: number; late: number; picksNet: number; gapSum: number; gapN: number; owner: string | null; fewer: number; n: number; netEarly: number; netLate: number }>();
  for (const t of trades) {
    if (!t.lg) continue;
    for (const [i, j] of [[0, 1], [1, 0]]) {
      const k = `${t.lg.id}|${t.sides[i].rid}`;
      const e = perTeam.get(k) ?? { early: 0, late: 0, picksNet: 0, gapSum: 0, gapN: 0, owner: t.lg.ownerId(t.sides[i].rid), fewer: 0, n: 0, netEarly: 0, netLate: 0 };
      if (t.at < mid) e.early++; else e.late++;
      const net = t.sides[i].gets.filter((x) => x.kind === "pick").length - t.sides[j].gets.filter((x) => x.kind === "pick").length;
      e.picksNet += net;
      if (t.at < mid) e.netEarly += net; else e.netLate += net;
      e.n++;
      if (t.sides[i].gets.length < t.sides[j].gets.length) e.fewer++;
      if (t.valued) {
        const got = sum(t.sides[i].gets.map((x) => x.value)), gave = sum(t.sides[j].gets.map((x) => x.value));
        if (got >= 500 && gave >= 500) { e.gapSum += (got - gave) / Math.max(got, gave); e.gapN++; }
      }
      perTeam.set(k, e);
    }
  }
  let teamCount = 0;
  for (const lg of leagues.values()) teamCount += lg.teams;
  const counts = [...perTeam.values()].map((e) => e.early + e.late);
  const none = teamCount - perTeam.size;
  const bucket = (lo: number, hi: number) => counts.filter((c) => c >= lo && c <= hi).length;
  const totalSides = sum(counts);
  const top = [...counts].sort((a, b) => b - a);
  const topTenth = sum(top.slice(0, Math.round(teamCount * 0.1)));
  say("**Completed trades per team since March**", "",
    ...table(["Trades", "Teams", "Share of teams"], [
      ["0", none, pct(none / teamCount)], ["1–2", bucket(1, 2), pct(bucket(1, 2) / teamCount)], ["3–5", bucket(3, 5), pct(bucket(3, 5) / teamCount)],
      ["6–10", bucket(6, 10), pct(bucket(6, 10) / teamCount)], ["11+", bucket(11, 999), pct(bucket(11, 999) / teamCount)],
    ]),
    "", `The most active tenth of teams made ${pct(topTenth / Math.max(1, totalSides))} of all trade sides.`);
  const all = [...perTeam.values()];
  const withZeros = (pick: (e: (typeof all)[number]) => number) => [...all.map(pick), ...new Array<number>(Math.max(0, none)).fill(0)];
  say("", "**Do habits hold from March–July to August–November?** (rank correlation across teams; 0 = no carry-over, 1 = the same order)", "",
    ...table(["Habit", "Teams", "Correlation"], [
      ["How many trades a team makes", teamCount, num(spearman(withZeros((e) => e.early), withZeros((e) => e.late)), 2)],
      ["Net picks taken in (teams with a trade in both halves)", all.filter((e) => e.early && e.late).length,
        num(spearman(all.filter((e) => e.early && e.late).map((e) => e.netEarly), all.filter((e) => e.early && e.late).map((e) => e.netLate)), 2)],
    ]));
  // Same owner, different leagues.
  const byOwner = new Map<string, number[]>();
  for (const lg of leagues.values()) {
    for (const r of lg.file.rosters) {
      if (!r.owner_id) continue;
      const e = perTeam.get(`${lg.id}|${Number(r.roster_id)}`);
      if (!byOwner.has(r.owner_id)) byOwner.set(r.owner_id, []);
      byOwner.get(r.owner_id)!.push(e ? e.early + e.late : 0);
    }
  }
  const multi = [...byOwner.values()].filter((v) => v.length >= 2);
  const a: number[] = [], b: number[] = [];
  for (const v of multi) { a.push(v[0]); b.push(mean(v.slice(1))); }
  say("", `Same owner in different leagues: ${multi.length} owners are in 2+ of these leagues. Trades in one of their leagues vs their average in the others: rank correlation ${num(spearman(a, b), 2)}.`);
  // Does a team's value record hold?
  const sharp = all.filter((e) => e.gapN >= 4);
  say("", `Value record: ${sharp.length} teams have 4+ fully valued trades. Their average result runs from ${pct(quantile(sharp.map((e) => e.gapSum / e.gapN), 0.1))} (10th percentile) to ${pct(quantile(sharp.map((e) => e.gapSum / e.gapN), 0.9))} (90th), median ${pct(median(sharp.map((e) => e.gapSum / e.gapN)))} of the bigger side.`);
  const shapeOwners = all.filter((e) => e.n >= 4);
  say(`Shape: of ${shapeOwners.length} teams with 4+ trades, ${shapeOwners.filter((e) => e.fewer / e.n >= 0.6).length} took the smaller number of pieces in 60%+ of them (consolidators) and ${shapeOwners.filter((e) => e.fewer / e.n <= 0.15).length} almost never did.`);

  // Offers: did the other owner's league activity predict a yes? Already in section 2's table; the per-owner list, for the user's eyes only.
  const ownerRows = [...pairs.entries()].filter(([, v]) => v.length >= 8).sort((x, y) => y[1].length - x[1].length).slice(0, 25)
    .map(([, v]) => [v[0].o.partner_name, v[0].lg.file.league.name, v.length, v.filter((r) => r.y).length,
      v.filter((r) => r.o.status === "DECLINED").length, v.filter((r) => r.o.status === "NO_RESPONSE").length, v.filter((r) => r.o.status === "COUNTERED").length]);
  say("", "**Owners with 8+ sent offers**", "", ...table(["Owner", "League", "Offers", "Accepted", "Declined", "No reply", "Countered"], ownerRows));
}

// ── Received offers ──────────────────────────────────────────

say("", "## 7. Offers the user received", "");
{
  const acc = received.filter((r) => r.y === 1), dec = received.filter((r) => r.y === 0);
  say(...table(["", "Offers", "Median summed gap for the user", "Median best-piece-weighted gap", "User gets the best piece"], [
    ["Accepted", acc.length, pct(median(acc.map((r) => r.f.gapPct)), 1), pct(median(acc.map((r) => r.f.rssGapPct)), 1), pct(mean(acc.map((r) => r.f.bestToDecider)))],
    ["Declined", dec.length, pct(median(dec.map((r) => r.f.gapPct)), 1), pct(median(dec.map((r) => r.f.rssGapPct)), 1), pct(mean(dec.map((r) => r.f.bestToDecider)))],
  ]));
}

// ── Rules that predict nothing ───────────────────────────────

say("", "## 8. Today's rules, sorted by what the data says", "");
{
  const strong = termRows.filter((t) => t.lo > 0.5), wrong = termRows.filter((t) => t.hi < 0.5), flat = termRows.filter((t) => t.lo <= 0.5 && t.hi >= 0.5);
  say("**Measured on the offer log**", "",
    `- Predict a yes: ${strong.map((t) => t.label).join("; ") || "none"}.`,
    `- Point the wrong way: ${wrong.map((t) => t.label).join("; ") || "none"}.`,
    `- No signal the log can see: ${flat.map((t) => t.label).join("; ") || "none"}.`, "",
    "**Could not be measured** (the inputs for a past date don't exist): injury emergency fills, the cheap-starter QB exemption, handcuff bonus, cross-league habits (repeated players, preferred positions), dispositions and tags, market trend vs the saved snapshot, usage signals, cross-league exposure, sell-high confirmation, standings pressure, season timing, pick slot bonus, the sweetener, the user-side fit terms (lineup safety, starter quality, depth tiers, roster balance, championship bonus, consolidation bonus).");
}

fs.mkdirSync(BACKTEST_DIR, { recursive: true });
const file = path.join(BACKTEST_DIR, "finder-measure-2026.md");
fs.writeFileSync(file, out.join("\n") + "\n");
console.log(out.join("\n"));
console.log(`\nwritten: ${file}`);
