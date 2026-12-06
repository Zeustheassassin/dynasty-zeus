// ============================================================
// Offline: the trade generator against what really happened (stage 24 of the
// 2026-11-30 Trade Finder rework plan).
// ============================================================
//   npx jiti scripts/model/fit-generator.ts [--quick] [--boards] [--before] [--max-behind 0.1]
//
// Reads what stages 19–21 saved (.model-data/finder, .model-data/direction,
// FantasyCalc's history) and builds every league through the app's own path
// (appLeagueDirections → appValueEngine → lib/helpers/generator).
//   1  the gain measure on the last weeks' completed trades: does a trade two
//      owners agreed to read as a gain for both, by how owners in their spot
//      trade? (the market's plain sum can't: one side's gain is the other's
//      loss)
//   2  the lowball cut: how far behind on the market an owner who said yes
//      came out, on every accepted offer this season
//   3  could the generator have built the trades that happened, and where
//      does it rank them among everything it built for the same two teams
//   4  the user's leagues today: every board, its size, its shapes, its
//      chances, and how long it takes
// Writes lib/helpers/generator/models/generator.json (the date; `maxBehind`
// was the one measured cut until stage C of the 2026-12-04 answers plan made
// it a call at owners' prices, so section 2 reports it and leaves it) and .model-data/backtest/generator-fit-2026.md (git-ignored:
// it names leaguemates and prints the user's boards).
// --quick skips section 2's read of every completed trade this season
// (about two minutes) and leaves generator.json alone. --boards also skips
// section 3 (several minutes) and writes generator-boards-2026.md instead:
// the user's boards after a change to a cut, in under a minute. --before
// (with --boards) reads them with the rules written from the "Makes no sense"
// answers off (tradeBoard.ts withoutAnswerRules) and writes
// generator-boards-2026-before.md: the two side by side are the before and
// after of a stage of the 2026-12-04 answers plan. --max-behind (with
// --boards) reads them at another lowball line and writes
// generator-boards-2026-mb<percent>.md. --off posNeed,sellerVet (with
// --boards) turns only those rules off: one stage's before, written to
// generator-boards-2026-off-<names>.md.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { ACCEPT_MODEL, packageAt } from "../../lib/helpers/acceptance/acceptanceModel";
import {
  buildTradeBoard, pieceKey, readOffer, rookieOnlyTaxi, tradeFingerprint, tradeLook, withoutAnswerRules, GENERATOR_MODEL, PURPOSE_LABEL,
  type BoardInput, type BoardOwner, type BoardTrade, type GeneratorModel,
} from "../../lib/helpers/generator/tradeBoard";
import { gainContext, isCornerstone, otherProfile, sideGain, tankRaceText, timeProfile, NEUTRAL_WEIGHTS, type TimeProfile } from "../../lib/helpers/generator/tradeGain";
import { lateVetWhy, tradeFit, LATE_AGE } from "../../lib/helpers/generator/tradeBoard";
import type { EngineAsset, SideRead, TradeInput, ValueEngine } from "../../lib/helpers/valueEngine/engine";
import { VALUE_ENGINE_MODEL } from "../../lib/helpers/valueEngine/model";
import { buildAcceptanceData } from "./acceptanceData";
import { loadLeagueMgmt, loadOffers, txTime, type LeagueHistory, type Tx } from "./finderData";
import { applyLeaving, isLeaving } from "../../lib/helpers/direction/teamDirection";
import { leagueDues } from "../../lib/helpers/generator/leagueDues";
import { PRICE_TIMING } from "../../lib/helpers/priceTiming/priceTiming";
import { loadGeneratorData, type Built } from "./generatorData";
import { BACKTEST_DIR } from "./history";

const BOARDS_ONLY = process.argv.includes("--boards");
const BEFORE = BOARDS_ONLY && process.argv.includes("--before");
const MAX_BEHIND = BOARDS_ONLY && process.argv.includes("--max-behind") ? Number(process.argv[process.argv.indexOf("--max-behind") + 1]) : null;
const QUICK = BOARDS_ONLY || process.argv.includes("--quick");
const RECENT_DAYS = 35;
/** The lowball cut sits at this percentile of the accepting owner's market edge over every accepted offer. */
const LOWBALL_QUANTILE = 0.25;
const MODEL_FILE = path.join(process.cwd(), "lib", "helpers", "generator", "models", "generator.json");
const quantile = (xs: readonly number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))] : NaN; };
const median = (xs: readonly number[]) => quantile(xs, 0.5);
const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : NaN);
const pct = (x: number, d = 0) => (Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : "–");
const num = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : "–");
const int = (x: number) => (Number.isFinite(x) ? Math.round(x).toLocaleString("en-US") : "–");
const signed = (x: number) => `${x >= 0 ? "+" : "−"}${int(Math.abs(x))}`;
const share = (n: number, of: number) => `${n} of ${of} (${pct(n / Math.max(1, of))})`;
const table = (headers: string[], rows: Array<Array<string | number>>): string[] => [
  `| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`),
];
const out: string[] = [];
const say = (...lines: string[]) => { out.push(...lines); };

const data = loadGeneratorData();
const { market, directory, leagues, txByLeague, young } = data;
const offers = loadOffers();

// ── The user, and who has traded with whom ───────────────────

let userId: string | null = null;
{
  const votes = new Map<string, number>();
  for (const o of offers) {
    const lg = leagues.get(o.league_id);
    if (!lg) continue;
    for (const r of lg.file.rosters) {
      if (Number(r.roster_id) === o.partner_roster_id || !r.owner_id) continue;
      const held = new Set(r.players ?? []);
      const n = o.give_players.filter((p) => held.has(p.player_id)).length;
      if (n) votes.set(r.owner_id, (votes.get(r.owner_id) ?? 0) + n);
    }
  }
  userId = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}
const startupEnd = (lg: LeagueHistory) => {
  let end = 0;
  for (const d of lg.file.drafts) if ((d.settings?.rounds ?? 0) > 6) end = Math.max(end, Number(d.last_picked ?? d.start_time ?? 0));
  return end;
};
/** Every completed two-owner trade, by the pair of owners: the trades between two owners before a moment. */
const pairTrades = new Map<string, number[]>();
for (const [id, list] of txByLeague) {
  const lg = leagues.get(id);
  if (!lg) continue;
  const cut = startupEnd(lg);
  for (const t of list as Tx[]) {
    if (t.type !== "trade" || (t.roster_ids ?? []).length !== 2 || txTime(t) <= cut) continue;
    const [a, b] = t.roster_ids.map((r) => lg.ownerId(Number(r)));
    if (!a || !b) continue;
    const key = [a, b].sort().join("|");
    if (!pairTrades.has(key)) pairTrades.set(key, []);
    pairTrades.get(key)!.push(txTime(t));
  }
}
const dealsBetween = (a: string | null, b: string | null, before: number): number =>
  a && b ? (pairTrades.get([a, b].sort().join("|")) ?? []).filter((t) => t < before).length : 0;

function boardInput(b: Built, myRosterId: number, extra: Partial<BoardInput> = {}): BoardInput {
  const mine = b.lg.ownerId(myRosterId);
  const owner = (rosterId: number): BoardOwner => ({
    deals: dealsBetween(mine, b.lg.ownerId(rosterId), b.at),
    capableQbs: (b.rosters.find((r) => r.roster_id === rosterId)?.players ?? []).filter((id) => directory[id]?.position === "QB" && market.dyn(id, b.at) >= b.qbCut).length,
  });
  return { engine: b.engine, myRosterId, rosters: b.rosters, picks: b.picks, owner, young, taxiRookies: rookieOnlyTaxi(b.lg.file.league), ...extra };
}

const now = Date.now();
say("# The trade generator: the check against what really happened", "",
  `Built ${new Date(now).toISOString().slice(0, 10)}. The model's saves: rest of season ${data.rosSave.season} week ${data.rosSave.week}, next season filed under ${data.nextSave.season}. Market: FantasyCalc's 12-team Superflex values for every league (the app adjusts them per league; this check can't). Acceptance model fitted ${ACCEPT_MODEL.fitted}; a typical offer's chance ${pct(ACCEPT_MODEL.base.rate, 1)}.`, "");

const reals = data.recentTrades(now, RECENT_DAYS);
console.log(`${reals.length} completed trades of the last ${RECENT_DAYS} days read`);
const model: GeneratorModel = BEFORE ? withoutAnswerRules(GENERATOR_MODEL) : { ...GENERATOR_MODEL };
if (MAX_BEHIND != null && Number.isFinite(MAX_BEHIND)) model.maxBehind = MAX_BEHIND;
// --off posNeed,sellerVet (with --boards): those rules off, the rest as shipped: one stage's before.
const OFF = process.argv.includes("--off") ? process.argv[process.argv.indexOf("--off") + 1].split(",").filter(Boolean) : [];
for (const name of OFF) {
  const rule = (model as unknown as Record<string, unknown>)[name];
  if (rule && typeof rule === "object" && "rule" in rule) (model as unknown as Record<string, unknown>)[name] = { ...rule, rule: false };
  else throw new Error(`--off ${name}: not a rule of generator.json`);
}

// ── 1. The gain measure ──────────────────────────────────────

const ctxOf = new Map<ValueEngine, ReturnType<typeof gainContext>>();
const ctxFor = (engine: ValueEngine) => { let c = ctxOf.get(engine); if (!c) { c = gainContext(engine, { young }); ctxOf.set(engine, c); } return c; };
interface SideRow { likely: string; proposer: boolean; big: number; plain: number; lineupOnly: number; noFloor: number; full: number; flat: number; noTank: number; laneFull: number; senseless: boolean }
const sideRows: SideRow[] = [];
const pairRows: Array<{ a: SideRow; b: SideRow }> = [];
{
  const neutral: TimeProfile = timeProfile(NEUTRAL_WEIGHTS, false);
  for (const r of reals) {
    const read = r.b.engine.readTrade(r.trade)!;
    const ctx = ctxFor(r.b.engine);
    // Both sides under one way of reading a team: the gain with the resale floor's part worked out for that reading.
    const under = (profileOf: (side: SideRead) => TimeProfile): [number, number] => {
      const pa = profileOf(read.a), pb = profileOf(read.b);
      const fit = tradeFit(r.b.engine, ctx, r.trade, pa, pb, model.floorShare);
      return [sideGain(read.a, pa, ctx, { fit: fit.a }).total, sideGain(read.b, pb, ctx, { fit: fit.b }).total];
    };
    const full = under((s) => otherProfile(s.direction)), flat = under((s) => otherProfile(s.direction, 0)), noTank = under(() => neutral);
    const lane = under((s) => timeProfile(s.direction?.weights ?? NEUTRAL_WEIGHTS, !!s.direction?.tank));
    const row = (side: SideRead, proposer: boolean): SideRow => {
      const d = side.direction, i = proposer ? 0 : 1;
      const g = sideGain(side, otherProfile(d), ctx);
      return {
        likely: d?.tanking ? "seller" : d?.likely ?? "either", proposer, big: Math.max(side.market.gives, side.market.gets),
        plain: side.market.sumGets - side.market.sumGives, lineupOnly: g.lineup, noFloor: g.total, full: full[i],
        flat: flat[i], noTank: noTank[i], laneFull: lane[i], senseless: !!side.senseless,
      };
    };
    const a = row(read.a, true), b = row(read.b, false);
    sideRows.push(a, b); pairRows.push({ a, b });
  }
  const measure = (label: string, f: (s: SideRow) => number) => {
    const both = pairRows.filter((p) => f(p.a) > 0 && f(p.b) > 0).length, neither = pairRows.filter((p) => f(p.a) <= 0 && f(p.b) <= 0).length;
    return [label, pct(sideRows.filter((s) => f(s) > 0).length / Math.max(1, sideRows.length)), pct(both / Math.max(1, pairRows.length)), pct(neither / Math.max(1, pairRows.length)),
      int(median(sideRows.map(f))), int(median(pairRows.map((p) => f(p.a) + f(p.b))))];
  };
  say(`## 1. The gain measure on ${reals.length} completed trades (the last ${RECENT_DAYS} days)`, "",
    "Two owners agreed to each of these, so a measure of what a trade is worth to a team should read more of them as a gain for both than chance would. Rosters, picks, odds and market values as they stood; the model's lines are today's. Each side is read the way owners in its spot trade (a likely buyer or seller by playoff odds), except where a row says otherwise.", "",
    ...table(["Measure", "Sides with a gain", "Both sides gain", "Neither", "Middle side", "Middle trade, both sides added"], [
      measure("The market's plain sum (one side's gain is the other's loss)", (s) => s.plain),
      measure("Lineup points only, at the team's weights", (s) => s.lineupOnly),
      measure("Lineup + value past the three seasons + half the market's package edge", (s) => s.noFloor),
      measure(`**The gain as built** (the row above, with a season of a player left outside the best lineup counted at ${pct(model.floorShare)} of its worth)`, (s) => s.full),
      measure("… every team at the neutral weights, a seller's points this season still counted against it", (s) => s.flat),
      measure("… every team neutral and no tank read at all", (s) => s.noTank),
      measure("… at Direction's lane weights (the user's own rule)", (s) => s.laneFull),
    ]), "");
  const by = (["buyer", "either", "seller"] as const).map((likely) => {
    const of = sideRows.filter((s) => s.likely === likely);
    return [likely, of.length, pct(of.filter((s) => s.full > 0).length / Math.max(1, of.length)), int(median(of.map((s) => s.full))), pct(median(of.map((s) => s.full / Math.max(1, s.big))), 1)];
  });
  say("By how an owner in that spot trades:", "", ...table(["Likely", "Sides", "Read as a gain", "Middle gain", "… as a share of the bigger package"], by), "");
  const prop = sideRows.filter((s) => s.proposer), dec = sideRows.filter((s) => !s.proposer);
  const decShare = dec.map((s) => s.full / Math.max(1, s.big));
  say(`The owner who proposed: a gain in ${pct(prop.filter((s) => s.full > 0).length / Math.max(1, prop.length))}, middle ${int(median(prop.map((s) => s.full)))}. The owner who said yes: ${pct(dec.filter((s) => s.full > 0).length / Math.max(1, dec.length))}, middle ${int(median(dec.map((s) => s.full)))}. Senseless by the engine: ${share(sideRows.filter((s) => s.senseless).length, sideRows.length)} sides.`, "",
    `**The floor on his side.** What a trade he said yes to was worth to his team, as a share of the bigger package: 10th percentile ${pct(quantile(decShare, 0.1), 1)}, 25th ${pct(quantile(decShare, 0.25), 1)}, middle ${pct(median(decShare), 1)}. The measure misses the reason for about four accepted trades in ten, so no floor read off these would protect anything. The generator asks for a trade worth at least ${pct(model.theirFloorShare)} of the bigger package to him (the same bar as for the user): ${share(decShare.filter((x) => x >= model.theirFloorShare).length, decShare.length)} of these owners cleared it.`, "");
}

// ── 2. The lowball cut ───────────────────────────────────────

if (!QUICK) {
  const acc = buildAcceptanceData({ others: true, log: (m) => console.log(m) });
  const k = VALUE_ENGINE_MODEL.packageK;
  const edgeOf = (r: (typeof acc.rows)[number]) => {
    const gets = packageAt(r.facts.gets.map((p) => p.value), k), gives = packageAt(r.facts.gives.map((p) => p.value), k);
    return (gets - gives) / Math.max(gets, gives, 1);
  };
  const yes = acc.rows.filter((r) => r.y === 1);
  const others = yes.filter((r) => r.set === "others").map(edgeOf), sent = yes.filter((r) => r.set === "sent" || r.set === "early").map(edgeOf);
  const received = yes.filter((r) => r.set === "received").map(edgeOf);
  const all = yes.map(edgeOf);
  const noRows = acc.rows.filter((r) => r.y === 0 && (r.set === "sent" || r.set === "early"));
  const everySent = acc.rows.filter((r) => r.set === "sent" || r.set === "early").map(edgeOf);
  const line = (label: string, xs: number[]) => [label, xs.length, pct(quantile(xs, 0.05), 1), pct(quantile(xs, 0.1), 1), pct(quantile(xs, 0.25), 1), pct(median(xs), 1), pct(quantile(xs, 0.75), 1), pct(quantile(xs, 0.9), 1)];
  // Measured, not shipped: since stage C of the 2026-12-04 answers plan the line is a call read at owners' prices
  // (tradeBoard.ts seenEdge), and this measure is on the market's (the accepted offers carry no ages or pick slots).
  const measured = Math.max(0.08, Math.min(0.3, Math.round(-quantile(all, LOWBALL_QUANTILE) * 100) / 100));
  say("## 2. The lowball cut", "",
    `How far behind on the market the owner who said yes came out (his package ÷ what he gave, best piece weighted at the even exponent ${k}; + = he came out ahead), on every completed trade this season with the proposer known, and the same on every offer the user sent, accepted or not (the offers the acceptance model was fitted on: outside their range its chance is a guess):`, "",
    ...table(["Offers", "Count", "5th", "10th", "25th", "Middle", "75th", "90th"], [
      line("Accepted, between two other owners", others), line("Accepted, the user's", sent), line("Accepted, sent to the user", received), line("Accepted, all", all),
      line("Everything the user sent", everySent),
    ]), "",
    `Three accepted offers in four left the owner who said yes better off than **${pct(measured)}** behind on the market (the 25th percentile of all accepted offers; the line was set here until 2026-12-05). The generator now never asks an owner to come out more than **${pct(model.maxBehind)}** behind **at owners' prices** (young players over the market, late picks under it): stage C of the 2026-12-04 answers plan, a call from the user's answers ("they're giving up way too much" on offers 5% to 13% in the user's favour), not this measure. Of the user's ${noRows.length} offers that got no yes, ${share(noRows.filter((r) => edgeOf(r) < -model.maxBehind).length, noRows.length)} asked for more than that; of the ${sent.length} accepted, ${sent.filter((e) => e < -model.maxBehind).length}. Inside the wall, his side still has to be worth ${pct(model.theirFloorShare)} of the bigger package to his team with half of any market shortfall counted against it.`, "");
} else {
  say("## 2. The lowball cut", "", `(--quick: left at ${pct(model.maxBehind)}.)`, "");
}

// ── 3. Could it have built the trades that happened? ─────────

if (!BOARDS_ONLY) {
  // Everything the generator would read for one pair of teams, not a board's worth; the user's own two rules (how
  // far behind on the market the user will come out, no aging starter for a team not pushing) are off, because
  // these are other owners' trades.
  const wide: GeneratorModel = {
    ...model, perPartner: 800, perAsk: 800, caps: { partner: 9999, asked: 9999, given: 9999, sameAsk: 9999 }, limit: 9999, pool: 0, topGainShare: 1,
    userBehind: { base: model.maxBehind, perTitlePoint: 0, cap: model.maxBehind }, lateVetRule: false, cornerstonePremium: 0, window: { rule: false, share: 1 },
    // Every piece of both rosters in the pools and no padding rule: real trades carry throw-ins the board never offers.
    pairPool: { give: 40, ask: 40 }, triplePool: 14, padShare: 0,
  };
  let built = 0, shapeOut = 0, smallOut = 0;
  const trips = new Map<string, number>();
  const ranks: number[] = [], byGain: number[] = [], byChance: number[] = [], byProduct: number[] = [], counts: number[] = [];
  const top = { 1: 0, 3: 0, 10: 0 } as Record<number, number>;
  const fits = reals.filter((r) => {
    const na = r.trade.a.players.length + r.trade.a.picks.length, nb = r.trade.b.players.length + r.trade.b.picks.length;
    if (na > 3 || nb > 2) { shapeOut++; return false; }
    return true;
  });
  let done = 0;
  for (const r of fits) {
    const engine = r.b.engine;
    const assets = (side: TradeInput["a"]): EngineAsset[] => [...side.players.map((id) => engine.player(id)).filter((a): a is NonNullable<typeof a> => !!a), ...side.picks.map((p) => engine.pick(p))];
    const give = assets(r.trade.a), get = assets(r.trade.b);
    if ([...give, ...get].some((a) => a.market < model.minPiece) || Math.max(r.b.engine.readTrade(r.trade)!.a.market.gives, r.b.engine.readTrade(r.trade)!.a.market.gets) < model.minPackage || give.length !== r.trade.a.players.length + r.trade.a.picks.length || get.length !== r.trade.b.players.length + r.trade.b.picks.length) { smallOut++; continue; }
    const profile = otherProfile(engine.team(r.proposer)?.direction ?? null);
    const key = tradeFingerprint(r.decider, give.map(pieceKey), get.map(pieceKey));
    const input = boardInput(r.b, r.proposer, { partners: [r.decider], model: wide, profile, probe: key });
    const board = buildTradeBoard(input);
    const list = board.trades;
    // A pick swapped for its twin (same class, round and projected slot) is the same offer to the eye.
    const look = tradeLook(r.decider, give, get);
    const at = list.findIndex((t) => t.key === key || tradeLook(t.partnerRosterId, t.give, t.get) === look);
    if (++done % 40 === 0) console.log(`  ${done} of ${fits.length} pairs generated`);
    if (at < 0) {
      const offer = readOffer(input, r.trade);
      const why = offer && offer.trips.length ? offer.trips : ([`passes every cut in full; first pass: ${board.probe ?? "?"}`] as const);
      for (const w of why) trips.set(w, (trips.get(w) ?? 0) + 1);
      continue;
    }
    built++;
    counts.push(list.length);
    const found = list[at].key;
    const pctRank = (order: BoardTrade[]) => 1 - order.findIndex((t) => t.key === found) / Math.max(1, order.length - 1);
    ranks.push(pctRank(list));
    byGain.push(pctRank([...list].sort((x, y) => y.gain.total - x.gain.total)));
    byChance.push(pctRank([...list].sort((x, y) => y.chance - x.chance)));
    byProduct.push(pctRank([...list].sort((x, y) => y.chance * y.gain.total - x.chance * x.gain.total)));
    for (const n of [1, 3, 10]) if (at < n) top[n]++;
  }
  const tried = fits.length - smallOut;
  say("## 3. Could the generator have built the trades that happened?", "",
    `Each trade is handed to the generator as if the owner who proposed it were the user: his team against the one team he traded with, read the way owners in his spot trade, no board caps, every piece of both rosters in play, the user's own two rules off. ${reals.length} trades; ${shapeOut} are bigger than the shapes it builds (up to three pieces for two) and ${smallOut} carry a piece under ${model.minPiece}, are worth under ${int(model.minPackage)} on their bigger side, or hold a piece the model can't place, which leaves ${tried}.`, "",
    `**Built: ${share(built, tried)}.** A pair of teams gets a middle ${int(median(counts))} offers that pass every cut.`, "",
    ...table(["Where the real trade ranks among them (100% = first, 50% = no better than chance)", "Middle", "25th percentile", "Mean"], [
      [`**Chance${model.chancePower === 1 ? "" : `^${model.chancePower}`} × gain (the board's order)**`, pct(median(ranks)), pct(quantile(ranks, 0.25)), pct(mean(ranks))],
      ["Chance × gain (the plan's first call)", pct(median(byProduct)), pct(quantile(byProduct, 0.25)), pct(mean(byProduct))],
      ["Gain alone", pct(median(byGain)), pct(quantile(byGain, 0.25)), pct(mean(byGain))],
      ["Chance alone", pct(median(byChance)), pct(quantile(byChance, 0.25)), pct(mean(byChance))],
    ]), "",
    `The real trade was the pair's first offer in ${share(top[1], built)}, in the first three in ${share(top[3], built)}, in the first ten in ${share(top[10], built)}.`, "",
    "**Why the rest weren't built** (a trade can trip more than one cut):", "",
    ...table(["Cut", "Trades"], [...trips].sort((a, b) => b[1] - a[1]).map(([why, n]) => [why, n])), "");
}

// ── 4. The user's leagues today ──────────────────────────────

// League dues paid ahead (stage 28a), read as the app reads them: each league's own dues, paid seasons and rule from
// the user's Management Hub rows (fetch-finder-data.ts saves them since stage 27b). Without the file, every league
// is read at the model's own dues with no season marked paid.
const mgmtRows = loadLeagueMgmt();
// A league the user marked Leaving: only the season in play counts (applyLeaving), as the app reads it. --stay reads
// every league as one the user stays in (the before of that rule).
const STAY = process.argv.includes("--stay");
const builtFor = (lg: LeagueHistory, rid: number): Built | null => {
  const b = data.buildAt(lg, now);
  const mine = b?.directions.teams.get(rid);
  if (b && mine && !STAY && isLeaving((mgmtRows.get(lg.id) as { commitment_status?: string } | undefined)?.commitment_status)) b.directions.teams.set(rid, applyLeaving(mine));
  return b;
};
const duesFor = (leagueId: string, m: GeneratorModel = model): BoardInput["dues"] =>
  (mgmtRows.size ? leagueDues(mgmtRows.get(leagueId) ?? null, m) : { perSeason: m.dues.perDollar * m.dues.amount });

{
  const rows: Array<Array<string | number>> = [];
  const boards: string[] = [];
  const all: BoardTrade[] = [];
  const times: number[] = [];
  const shapes = new Map<string, number>(), purposes = new Map<string, number>();
  const name = (a: EngineAsset) => (a.kind === "player" ? `${a.name} (${a.pos}${a.age != null ? ` ${a.age}` : ""}, ${int(a.market)})` : `${a.season} round ${a.round}${a.slot ? ` ~${a.round}.${String(Math.round(a.slot.slot)).padStart(2, "0")}` : ""} (${int(a.market)})`);
  const mine = [...leagues.values()].map((lg) => ({ lg, rid: lg.rosterOfUser(userId) })).filter((x): x is { lg: LeagueHistory; rid: number } => x.rid != null)
    .sort((a, b) => a.lg.file.league.name.localeCompare(b.lg.file.league.name));
  for (const { lg, rid } of mine) {
    const b = builtFor(lg, rid);
    if (!b) continue;
    const t0 = performance.now();
    const board = buildTradeBoard(boardInput(b, rid, { model, dues: duesFor(lg.id) }));
    const ms = performance.now() - t0;
    times.push(ms);
    all.push(...board.trades);
    for (const t of board.trades) { shapes.set(t.shape, (shapes.get(t.shape) ?? 0) + 1); purposes.set(t.purpose, (purposes.get(t.purpose) ?? 0) + 1); }
    const d = b.engine.team(rid)?.direction;
    rows.push([lg.file.league.name, d ? `${d.label} / ${d.lane}` : "–", board.trades.length, board.stats.passed, int(board.stats.considered), board.stats.read,
      board.trades.length ? pct(median(board.trades.map((t) => t.chance)), 1) : "–", board.trades.length ? int(median(board.trades.map((t) => t.gain.total))) : "–", int(ms)]);
    boards.push(`### ${lg.file.league.name} (${d ? `${d.label}, ${d.lane}${d.tank ? ", tanking" : ""}, built for ${d.targetYear}${d.targetOpen ? " or later" : ""}${d.leaving ? `, leaving${d.slim ? " and the season is over: no board" : ""}` : ""}` : "no Direction"}${rookieOnlyTaxi(lg.file.league) ? ", rookie-only taxi" : ""})`, "",
      `Cut on the way: ${Object.entries(board.stats.rejected).map(([w, n]) => `${w} ${int(n ?? 0)}`).join(", ")}.`, "");
    // The race for the first pick, for a team this season's points count against (the same for every offer).
    const myRace = d?.tank ? board.trades[0]?.read.a.race ?? null : null;
    if (myRace) boards.push(`The race for the first pick: ${tankRaceText({ ...myRace, now: 0 }, true)}`, "");
    board.trades.forEach((t, i) => {
      const od = b.engine.team(t.partnerRosterId)?.direction;
      boards.push(`${i + 1}. **To ${lg.ownerName(t.partnerRosterId)}** (${od ? `${od.label}, likely ${od.tanking ? "seller" : od.likely}` : "?"}) · ${t.shape} · ${PURPOSE_LABEL[t.purpose]} · chance ${pct(t.chance, 1)}${t.longShot ? " (long shot)" : ""}`,
        `   - You give: ${t.give.map(name).join(" + ")}`,
        `   - You get: ${t.get.map(name).join(" + ")}`,
        `   - Worth to you ${signed(t.gain.total)} (lineup ${signed(t.gain.seasons[0])} / ${signed(t.gain.seasons[1])} / ${signed(t.gain.seasons[2])}, later ${signed(t.gain.later)}, floor ${signed(t.gain.fit)}, market ${signed(t.gain.resale)}${Math.abs(t.gain.cornerstone) >= 1 ? `, cornerstone ${signed(t.gain.cornerstone)}` : ""}${t.gain.window >= 1 ? `, past-window picks −${int(t.gain.window)}` : ""}); to him ${signed(t.theirs.total)} (lineup ${signed(t.theirs.lineup)}, later ${signed(t.theirs.later)}, floor ${signed(t.theirs.fit)}, market ${signed(t.theirs.resale)}${Math.abs(t.theirs.cornerstone) >= 1 ? `, cornerstone ${signed(t.theirs.cornerstone)}` : ""}). Market: you ${pct(t.read.a.market.edge, 1)}${Math.abs(t.seenEdge - t.read.a.market.edge) >= 0.005 ? `, at owners' prices ${pct(t.seenEdge, 1)}` : ""}. Lineup points a week: you ${num(t.read.a.now)} now${d?.tank && t.read.a.race ? ` (${num(t.read.a.race.now)} of it moves your draft slot)` : ""}, ${num(t.read.a.lineup.years[1])} next, ${num(t.read.a.lineup.years[2])} after; him ${num(t.read.b.now)} / ${num(t.read.b.lineup.years[1])} / ${num(t.read.b.lineup.years[2])}.`,
        `   - Why he might: ${t.accept.reasons.slice(0, 3).map((r) => `${r.text} (×${r.factor.toFixed(2)})`).join("; ") || "nothing stands out"}`);
    });
    boards.push("");
  }
  say("## 4. The user's leagues today", "",
    `${rows.length} leagues. Boards hold up to ${model.limit}. Time on this machine: median ${int(median(times))} ms a league, 90th percentile ${int(quantile(times, 0.9))} ms.`, "",
    ...table(["League", "Direction", "On the board", "Passed every cut", "Pairings looked at", "Read in full", "Middle chance", "Middle gain", "ms"], rows), "",
    `**Every offer on every board** (${all.length}): chance 10th ${pct(quantile(all.map((t) => t.chance), 0.1), 1)}, middle ${pct(median(all.map((t) => t.chance)), 1)}, 90th ${pct(quantile(all.map((t) => t.chance), 0.9), 1)}; long shots ${share(all.filter((t) => t.longShot).length, all.length)}; he gets the best piece in ${pct(all.filter((t) => t.accept.features.best === 1).length / Math.max(1, all.length))}; the user trades up in ${pct(all.filter((t) => t.accept.features.tierUp === 1).length / Math.max(1, all.length))}; the user's market edge 10th ${pct(quantile(all.map((t) => t.read.a.market.edge), 0.1), 1)}, middle ${pct(median(all.map((t) => t.read.a.market.edge)), 1)}, 90th ${pct(quantile(all.map((t) => t.read.a.market.edge), 0.9), 1)}.`, "",
    ...table(["Shape (you give for you get)", "Offers"], [...shapes].sort((a, b) => b[1] - a[1]).map(([s, n]) => [s, n])), "",
    ...table(["What the offer is for", "Offers"], [...purposes].sort((a, b) => b[1] - a[1]).map(([s, n]) => [PURPOSE_LABEL[s as keyof typeof PURPOSE_LABEL], n])), "",
    "## 5. The boards", "", ...boards);

  // Price timing (stage 27): the same boards with a date given, so the coming price moves count on the user's side.
  // "As if" dates read today's rosters and prices on another day of the year: how far the calendar alone moves a board.
  const dates: Array<[string, number]> = [["Today", now], ["As if May 1", Date.UTC(2026, 4, 1)], ["As if July 20", Date.UTC(2026, 6, 20)], ["As if August 20", Date.UTC(2026, 7, 20)]];
  const timingRows: Array<Array<string | number>> = [];
  const picksIn = (list: readonly BoardTrade[]) => list.filter((t) => t.get.some((a) => a.kind === "pick")).length;
  const picksOut = (list: readonly BoardTrade[]) => list.filter((t) => t.give.some((a) => a.kind === "pick")).length;
  const plain: BoardTrade[][] = [];
  const builds = mine.map(({ lg, rid }) => ({ lg, rid, b: builtFor(lg, rid) })).filter((x): x is { lg: LeagueHistory; rid: number; b: Built } => !!x.b);
  for (const { lg, rid, b } of builds) plain.push(buildTradeBoard(boardInput(b, rid, { model, dues: duesFor(lg.id) })).trades);
  const flat = plain.flat();
  timingRows.push(["No date (no timing)", flat.length, "–", "–", "–", picksIn(flat), picksOut(flat)]);
  for (const [label, at] of dates) {
    const dated: BoardTrade[] = [];
    let same = 0;
    builds.forEach(({ lg, rid, b }, i) => {
      const trades = buildTradeBoard(boardInput(b, rid, { model, at, dues: duesFor(lg.id) })).trades;
      const keys = new Set(plain[i].map((t) => t.key));
      same += trades.filter((t) => keys.has(t.key)).length;
      dated.push(...trades);
    });
    const share = dated.map((t) => Math.abs(t.gain.timing) / Math.max(1, Math.abs(t.gain.total)));
    timingRows.push([label, dated.length, `${same} (${pct(same / Math.max(1, flat.length))})`, int(median(dated.map((t) => t.gain.timing))),
      `${int(quantile(dated.map((t) => t.gain.timing), 0.1))} to ${int(quantile(dated.map((t) => t.gain.timing), 0.9))}; ${pct(dated.filter((_, i) => share[i] >= 0.1).length / Math.max(1, dated.length))} of offers`,
      picksIn(dated), picksOut(dated)]);
  }
  // Stage 28a: the aging-veteran lines and the young cornerstones, on the same boards.
  {
    const laterBuilt = builds.filter(({ rid, b }) => { const d = b.engine.team(rid)?.direction; return !!d && d.lane !== "push" && d.targetYear > b.engine.season; });
    // Who the lines keep off a team built for a later season: every other roster's players worth a piece, by reason.
    const out28 = new Map<string, { why: string; pos: string; age: number | null; leagues: number; market: number }>();
    for (const { rid, b } of laterBuilt) {
      const d = b.engine.team(rid)!.direction;
      for (const r of b.rosters) {
        if (r.roster_id === rid) continue;
        for (const id of r.players) {
          const a = b.engine.player(id);
          if (!a || a.market < model.minPiece) continue;
          const why = lateVetWhy(b.engine, a, d);
          if (!why) continue;
          const hit = out28.get(a.name) ?? { why, pos: a.pos, age: a.age, leagues: 0, market: a.market };
          hit.leagues++;
          out28.set(a.name, hit);
        }
      }
    }
    const byWhy = (why: string) => [...out28].filter(([, v]) => v.why === why).sort((x, y) => y[1].market - x[1].market);
    const names = (list: Array<[string, { pos: string; age: number | null; market: number }]>, n = 14) =>
      list.slice(0, n).map(([nm, v]) => `${nm} (${v.pos} ${v.age ?? "?"}, ${int(v.market)})`).join(", ") + (list.length > n ? `, and ${list.length - n} more` : "");
    const got = laterBuilt.flatMap((x) => plain[builds.indexOf(x)] ?? []);
    const gotPlayers = got.flatMap((t) => t.get.filter((a): a is Extract<EngineAsset, { kind: "player" }> => a.kind === "player"));
    const oldest = (pos: string) => gotPlayers.filter((a) => a.pos === pos).reduce((m, a) => Math.max(m, a.age ?? 0), 0);
    // Cornerstones: who they are, where the user holds them, and the offers that move one.
    const stones = new Map<string, { pos: string; pick: number; mine: number; market: number }>();
    for (const { rid, b } of builds) {
      for (const r of b.rosters) for (const id of r.players) {
        const a = b.engine.player(id);
        if (!a || !isCornerstone(a)) continue;
        const hit = stones.get(a.name) ?? { pos: a.pos, pick: a.draftPick ?? 0, mine: 0, market: a.market };
        if (r.roster_id === rid) hit.mine++;
        stones.set(a.name, hit);
      }
    }
    const giving = flat.filter((t) => t.give.some(isCornerstone)), getting = flat.filter((t) => t.get.some(isCornerstone));
    const givingQb = giving.filter((t) => t.give.some((a) => isCornerstone(a) && a.pos === "QB"));
    const lineOf = (t: BoardTrade) => `${t.give.map(name).join(" + ")} → ${t.get.map(name).join(" + ")} · worth ${signed(t.gain.total)} (cornerstone ${signed(t.gain.cornerstone)}), market ${pct(t.read.a.market.edge, 1)}, chance ${pct(t.chance, 1)}`;
    say("## 7. Older players and young cornerstones (stage 28a)", "",
      `**Older players.** ${laterBuilt.length} of the user's ${builds.length} teams are built for a later season. For them a player at or past his position's age line is out, starter or not (QB ${LATE_AGE.QB}, RB ${LATE_AGE.RB}, WR ${LATE_AGE.WR}, TE ${LATE_AGE.TE}); a younger starter is out under a ${pct(0.4)} chance of still starting in the team's season; a player who doesn't start is out when even a starter of his age would be under it. Players worth a piece on the other rosters of those leagues that the rule keeps out:`, "",
      ...table(["Why", "Players", "Who (most valuable first)"], [
        ...["QB", "RB", "WR", "TE"].map((pos) => { const list = byWhy("age").filter(([, v]) => v.pos === pos); return [`${pos} aged ${LATE_AGE[pos]}+`, list.length, names(list)]; }),
        ["A starter unlikely to still start", byWhy("starter").length, names(byWhy("starter"))],
        ["Not a starter, and too old to become one", byWhy("backup").length, names(byWhy("backup"))],
      ]), "",
      `On those teams' boards (${got.length} offers) the oldest player coming back is: QB ${oldest("QB")}, RB ${oldest("RB")}, WR ${oldest("WR")}, TE ${oldest("TE")}.`, "",
      `**Young cornerstones** (first or second NFL season, taken in the first round): ${stones.size} players in the user's leagues.`, "",
      ...table(["Player", "Pos", "NFL pick", "Market", "On the user's roster in"], [...stones].sort((x, y) => y[1].market - x[1].market).map(([nm, v]) => [nm, v.pos, v.pick, int(v.market), v.mine || "–"])), "",
      `Offers on the boards that give one: ${giving.length} of ${flat.length} (a quarterback in ${givingQb.length}); that bring one back: ${getting.length}.`, "",
      ...giving.slice(0, 40).map((t) => `- ${lineOf(t)}`), "");

    // League dues paid ahead: the same boards with no dues read, next to the boards above.
    const far = (season: number, b: Built) => season >= b.engine.season + model.dues.fromYearsOut;
    const count = (boards: BoardTrade[][]) => {
      let giveFar = 0, askFar = 0, n = 0;
      boards.forEach((trades, i) => {
        const b = builds[i].b;
        for (const t of trades) {
          n++;
          if (t.give.some((a) => a.kind === "pick" && far(a.season, b))) giveFar++;
          if (t.get.some((a) => a.kind === "pick" && far(a.season, b))) askFar++;
        }
      });
      return { n, giveFar, askFar };
    };
    const noDues = builds.map(({ rid, b }) => buildTradeBoard(boardInput(b, rid, { model })).trades);
    // Stage 28a also charged the other owner half his dues for a far pick asked of him. Stage 27b measured that on
    // the user's own offers (fit-acceptance.ts) and took it out: the same boards with it, for the size of the change.
    const halfModel: GeneratorModel = { ...model, dues: { ...model.dues, otherShare: 0.5 } };
    const withHis = builds.map(({ lg, rid, b }) => buildTradeBoard(boardInput(b, rid, { model: halfModel, dues: duesFor(lg.id, halfModel) })).trades);
    const before = count(noDues), after = count(plain), half = count(withHis);
    const sameAs = (other: BoardTrade[][]) => { let n = 0; plain.forEach((trades, i) => { const keys = new Set(other[i].map((t) => t.key)); n += trades.filter((t) => keys.has(t.key)).length; }); return n; };
    const ruled = builds.filter(({ lg }) => duesFor(lg.id) != null);
    const amounts = ruled.map(({ lg }) => (mgmtRows.get(lg.id)?.amount ? `$${String(mgmtRows.get(lg.id)!.amount).replace(/[^0-9.]/g, "")}` : `$${model.dues.amount} (assumed)`));
    const tally = new Map<string, number>();
    for (const x of amounts) tally.set(x, (tally.get(x) ?? 0) + 1);
    say(`**League dues paid ahead.** A pick ${model.dues.fromYearsOut} or more seasons out costs the user the dues of every season he would pay ahead, once a season, at ${model.dues.perDollar} of value a dollar. ${mgmtRows.size ? `Read from the user's Management Hub rows as the app reads them: ${ruled.length} of ${builds.length} leagues have the rule (${[...tally].sort((x, y) => y[1] - x[1]).map(([k, n]) => `${n} at ${k}`).join(", ")}), and a season marked paid costs nothing.` : `No Management Hub rows on file: every league at $${model.dues.amount}, no season marked paid.`} The other owner's side: ${model.dues.otherShare > 0 ? `at ${pct(model.dues.otherShare)}` : "not charged (stage 27b: owners said yes to offers asking for a far pick at least as often as to the rest)"}.`, "",
      ...table(["Boards", "Offers", "Give a pick that far out", "Ask for one", "Offers also on the shipped boards"], [
        ["No dues read", before.n, before.giveFar, before.askFar, sameAs(noDues)],
        ["Dues on the user's side only (shipped)", after.n, after.giveFar, after.askFar, "–"],
        ["… and the other owner's at half (stage 28a)", half.n, half.giveFar, half.askFar, sameAs(withHis)],
      ]), "");
  }

  say("## 6. Price timing on the boards (stages 27 and 27b)", "",
    `The same leagues with the date given to the generator: the coming two months' price moves of what the user gets, less what he gives, a pick's move counted at ${pct(PRICE_TIMING.shrink)} of the measured one and a player's at ${pct(PRICE_TIMING.players.shrink ?? PRICE_TIMING.shrink)} (and at half again for a team pushing for this season).`, "",
    ...table(["Board read on", "Offers", "Also on the board with no date", "Middle timing part", "Timing part, 10th to 90th; offers where it is 10%+ of the gain", "Offers that bring a pick in", "Offers that send a pick out"], timingRows), "");
}

if (!QUICK) {
  fs.writeFileSync(MODEL_FILE, `${JSON.stringify({ ...model, fitted: new Date(now).toISOString().slice(0, 10) }, null, 2)}\n`);
  console.log(`model: ${MODEL_FILE}`);
}
fs.mkdirSync(BACKTEST_DIR, { recursive: true });
const report = path.join(BACKTEST_DIR, BOARDS_ONLY
  ? (BEFORE ? "generator-boards-2026-before.md" : OFF.length > 0 ? `generator-boards-2026-off-${OFF.join("-")}.md` : MAX_BEHIND != null ? `generator-boards-2026-mb${Math.round(MAX_BEHIND * 100)}.md` : "generator-boards-2026.md")
  : "generator-fit-2026.md");
fs.writeFileSync(report, out.join("\n"));
console.log(`report: ${report}`);
