// ============================================================
// Offline: would the generator still show the offers the user said make no
// sense? (stage A of the 2026-12-04 answers plan, kept for every stage after)
// ============================================================
//   npx jiti scripts/model/finder-feedback-replay.ts [--max-behind 0.1]
//
// Reads the saved answers (.model-data/finder/feedback.jsonl: run
// finder-feedback-report.ts first to refresh it), rebuilds each answered
// offer on its league as the offline data has it today (the same path as
// fit-generator.ts --boards), and reads it twice the generator's way
// (tradeBoard.ts readOffer): with the rules written from the answers off, and
// with the model as shipped. An offer the shipped model cuts and the other
// didn't is one the new rules stop. Written to .model-data/backtest/
// finder-feedback-replay.md (git-ignored: it names leaguemates).
//
// An offer can't be rebuilt when one of its pieces has since changed hands
// (the league files are from the last fetch-finder-data run), and its numbers
// are today's, not the ones the user saw: the report says how many.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { bestPiece, lateForYoung, pastWindow, sellerVetWhy, readOffer, rookieOnlyTaxi, seenEdge, withoutAnswerRules, GENERATOR_MODEL, type BoardInput, type GeneratorModel, type OfferRead } from "../../lib/helpers/generator/tradeBoard";
import { leagueDues } from "../../lib/helpers/generator/leagueDues";
import { type FeedbackRecord } from "../../lib/helpers/generator/noSenseReport";
import { reasonId } from "../../lib/helpers/generator/noSense";
import { pickKeyOf, type EngineAsset, type SideRead, type TradeInput, type ValueEngine } from "../../lib/helpers/valueEngine/engine";
import { VALUE_ENGINE_MODEL } from "../../lib/helpers/valueEngine/model";
import type { FeedbackPiece } from "../../lib/helpers/generator/noSense";
import { loadLeagueMgmt, type LeagueHistory } from "./finderData";
import { loadGeneratorData, type Built } from "./generatorData";
import { BACKTEST_DIR, MODEL_DATA } from "./history";

const file = path.join(MODEL_DATA, "finder", "feedback.jsonl");
if (!fs.existsSync(file)) throw new Error(`${file} missing: run npx jiti scripts/model/finder-feedback-report.ts`);
const rows = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as FeedbackRecord);
console.log(`${rows.length} answers`);

const data = loadGeneratorData();
const { directory, market, leagues, young } = data;
const mgmt = loadLeagueMgmt();
const now = Date.now();
const built = new Map<string, Built | null>();
const buildOf = (lg: LeagueHistory): Built | null => {
  if (!built.has(lg.id)) built.set(lg.id, data.buildAt(lg, now));
  return built.get(lg.id) ?? null;
};

// --max-behind: the shipped model at another lowball line (the "before" keeps the shipped one).
const maxArg = process.argv.indexOf("--max-behind");
const before = withoutAnswerRules(GENERATOR_MODEL);
const after: GeneratorModel = maxArg >= 0 ? { ...GENERATOR_MODEL, maxBehind: Number(process.argv[maxArg + 1]) } : GENERATOR_MODEL;
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const int = (x: number) => Math.round(x).toLocaleString("en-US");

/** The offer at the prices the user saw: the saved pieces (a trend or a pick's slot from today's offline read when
 *  the answer predates saving them), and the edge lines as shipped on them. */
interface Saw { market: number; seen: number; trips: string[] }
interface Row { rec: FeedbackRecord; reasons: string[]; lg: LeagueHistory | null; was: OfferRead | null; now: OfferRead | null; why: string | null; saw: Saw }

/** The edge lines on the saved pieces. `allowed`: how far behind the user may come out (5%, or more for a team pushing
 *  with title odds to gain: read off today's offline read when there is one). */
function sawOf(rec: FeedbackRecord, b: Built | null, allowed: number): Saw {
  const k = b?.engine.k ?? VALUE_ENGINE_MODEL.packageK;
  const asAsset = (p: FeedbackPiece): EngineAsset => {
    if (p.kind === "player") {
      const live = b?.engine.player(p.id) ?? null;
      return { ...(live ?? {}), kind: "player", id: p.id, name: p.name, pos: p.pos ?? live?.pos, age: p.age ?? live?.age ?? null, market: p.market, trend: p.trend !== undefined ? p.trend : live?.trend ?? null } as EngineAsset;
    }
    const pick = b?.picks.find((x) => pickKeyOf(x) === p.id);
    const live = pick && b ? b.engine.pick(pick) : null;
    return { ...(live ?? {}), kind: "pick", key: p.id, season: p.season ?? live?.season, round: p.round ?? live?.round, market: p.market, slot: p.slot != null ? { slot: p.slot, lo: p.slot, hi: p.slot, source: "set" } : live?.slot ?? null } as EngineAsset;
  };
  const gives = rec.offer.give.map(asAsset), gets = rec.offer.get.map(asAsset);
  const teams = b?.rosters.length || 12;
  const edge = (model: GeneratorModel) => seenEdge(gives, gets, model, k, teams);
  const market = edge(withoutAnswerRules(after)), seen = edge(after);
  const trips: string[] = [];
  if (seen > after.maxBehind) trips.push("lowball");
  if (seen < -allowed) trips.push("userBehind");
  if (lateForYoung(gives, gets, after, teams) || lateForYoung(gets, gives, after, teams)) trips.push("lateForYoung");
  // Stage E: the other owner as the answer saved him (likely seller, tanking).
  const him = rec.offer.him;
  if (him && sellerVetWhy(gives, { likely: him.likely ?? "either", tanking: !!him.tanking, tank: false } as SideRead["direction"], after.sellerVet)) trips.push("sellerVet");
  // Stage 0 (0f8a126, the first answers): no pick as the main piece back for a team trying to win, or past a later
  // window. Most of the first answers came before it shipped.
  const me = rec.offer.me, main = bestPiece(gets);
  if (after.window.rule && me && main && pastWindow({ season: rec.offer.season } as ValueEngine, main, me as SideRead["direction"])) trips.push("farPick");
  return { market, seen, trips };
}

const out: Row[] = [];
for (const rec of rows) {
  const reasons = rec.reasons.map(reasonId);
  const lg = leagues.get(rec.league_id) ?? null;
  const b = lg ? buildOf(lg) : null;
  const baseAllowed = after.userBehind.base;
  if (!lg || !b) { out.push({ rec, reasons, lg, was: null, now: null, why: "league not in the offline data", saw: sawOf(rec, b, baseAllowed) }); continue; }
  const [, giveKeys, getKeys] = rec.offer_key.split("|").map((s) => (s ? s.split(",") : []));
  const holder = (id: string) => b.rosters.find((r) => r.players.includes(id))?.roster_id ?? null;
  const pickOf = (key: string) => b.picks.find((p) => `pick:${pickKeyOf(p)}` === key) ?? null;
  // The user's roster: the one holding what the user gives.
  const firstGive = giveKeys[0];
  const me = firstGive.startsWith("pick:") ? (pickOf(firstGive) ? Number(pickOf(firstGive)!.owner_id) : null) : holder(firstGive);
  const side = (keys: string[], rosterId: number) => {
    const players: string[] = [], picks: NonNullable<ReturnType<typeof pickOf>>[] = [];
    for (const key of keys) {
      if (key.startsWith("pick:")) {
        const p = pickOf(key);
        if (!p || Number(p.owner_id) !== rosterId) return null;
        picks.push(p);
      } else {
        if (holder(key) !== rosterId) return null;
        players.push(key);
      }
    }
    return { rosterId, players, picks };
  };
  const partner = rec.partner_roster_id;
  const a = me != null ? side(giveKeys, me) : null, bb = side(getKeys, partner);
  if (me == null || !a || !bb) { out.push({ rec, reasons, lg, was: null, now: null, why: "a piece has changed hands since the league files were fetched", saw: sawOf(rec, b, baseAllowed) }); continue; }
  const trade: TradeInput = { a, b: bb };
  const input = (model: GeneratorModel): BoardInput => ({
    engine: b.engine, myRosterId: me, rosters: b.rosters, picks: b.picks, young, model, taxiRookies: rookieOnlyTaxi(lg.file.league),
    owner: (rosterId) => ({
      deals: 0,
      capableQbs: (b.rosters.find((r) => r.roster_id === rosterId)?.players ?? []).filter((id) => directory[id]?.position === "QB" && market.dyn(id, b.at) >= b.qbCut).length,
    }),
    dues: mgmt.size ? leagueDues(mgmt.get(lg.id) ?? null, model) : { perSeason: model.dues.perDollar * model.dues.amount },
  });
  const now = readOffer(input(after), trade);
  out.push({ rec, reasons, lg, was: readOffer(input(before), trade), now, why: null, saw: sawOf(rec, b, now?.bars.allowedBehind ?? baseAllowed) });
}

/** Stopped on today's offline read: the shipped model cuts it, the model without the answer rules didn't. */
const stopped = (r: Row) => !!r.was && !!r.now && r.was.trips.length === 0 && r.now.trips.length > 0;
const newTrips = (r: Row) => (r.now && r.was ? r.now.trips.filter((t) => !r.was!.trips.includes(t)) : []);
/** Stopped at the prices the user saw: the edge lines as shipped cut the saved offer (it was shown, so before them
 *  it passed). */
const sawStopped = (r: Row) => r.saw.trips.length > 0;
/** A cut on today's read that the model without the answer rules didn't make, whatever else the offer trips (the
 *  offline prices trip other cuts on many offers, so "stopped" alone undercounts what a new rule catches). */
const newCut = (r: Row) => newTrips(r).length > 0;
const either = (r: Row) => sawStopped(r) || newCut(r);
const rebuilt = out.filter((r) => r.was && r.now);
const lines: string[] = [];
lines.push("# Would the generator still show them? The \"Makes no sense\" answers, replayed", "",
  "Two reads of every answered offer:", "",
  "- **At the prices you saw.** The pieces as saved with the answer (each one's price and age; a 30-day trend or a pick's slot from today's offline read where the answer predates saving them), and the two edge lines as shipped (the lowball line and your own line, at owners' prices), plus stage 0's rule (no pick as the main piece back for a team trying to win, or past a later window: farPick), which most of the first answers came before. The offer was on the board, so before those rules it passed them.",
  `- **On today's offline read.** The offer rebuilt on its league as the offline data has it (${out.length - rebuilt.length} could not be: ${[...new Set(out.filter((r) => r.why).map((r) => r.why))].join("; ") || "–"}) and read the generator's way twice, the rules written from the answers off and on. The offline prices are FantasyCalc's plain 12-team Superflex values up to the last fetch, not the app's league-adjusted ones, so many offers trip a cut even before the new rules; those can't speak to them.`, "",
  `**Stopped at the prices you saw: ${out.filter(sawStopped).length} of ${out.length}. A new cut on today's read: ${rebuilt.filter(newCut).length} of ${rebuilt.length} (stopped outright, nothing else tripped before: ${rebuilt.filter(stopped).length}). By either: ${out.filter(either).length} of ${out.length}.**`, "");

const reasonList = [...new Set(out.flatMap((r) => r.reasons))];
const count = (reason: string) => out.filter((r) => r.reasons.includes(reason)).length;
lines.push("| Reason | Answers | Stopped at the prices you saw | A new cut on today's read | By either | Not stopped | The cuts that stop them |", "| --- | --- | --- | --- | --- | --- | --- |");
for (const reason of reasonList.sort((x, y) => count(y) - count(x) || x.localeCompare(y))) {
  const of = out.filter((r) => r.reasons.includes(reason)), ok = of.filter((r) => r.was && r.now);
  const trips = new Map<string, number>();
  for (const r of of) for (const t of new Set([...r.saw.trips.map((x) => `${x} (saw)`), ...newTrips(r)])) trips.set(t, (trips.get(t) ?? 0) + 1);
  lines.push(`| ${reason} | ${of.length} | ${of.filter(sawStopped).length} | ${ok.filter(newCut).length} of ${ok.length} | ${of.filter(either).length} | ${of.length - of.filter(either).length} | ${[...trips].sort((x, y) => y[1] - x[1]).map(([t, n]) => `${t} ${n}`).join(", ") || "–"} |`);
}
lines.push("");

const name = (a: EngineAsset) => (a.kind === "player" ? `${a.name} (${a.pos} ${a.age ?? "?"}, ${int(a.market)}${a.trend != null && Math.abs(a.trend) >= 0.05 ? `, ${a.trend > 0 ? "+" : "−"}${Math.round(Math.abs(a.trend) * 100)}% in 30 days` : ""})` : `${a.season} Rd ${a.round}${a.slot ? ` ~${a.round}.${String(Math.round(a.slot.slot)).padStart(2, "0")}` : ""} (${int(a.market)})`);
const savedName = (p: FeedbackPiece) => (p.kind === "player" ? `${p.name} (${p.pos ?? "?"} ${p.age ?? "?"}, ${int(p.market)})` : `${p.name} (${int(p.market)})`);
const describe = (r: Row): string[] => {
  const d = r.rec.offer.me;
  const head = [
    `- **${r.lg?.file.league.name ?? r.rec.league_id}** (${d?.label ?? "?"}, ${d?.lane ?? "?"}) to ${r.lg?.ownerName(r.rec.partner_roster_id) ?? r.rec.partner_roster_id}: ${r.reasons.join(", ")}`,
    `  - As you saw it: give ${r.rec.offer.give.map(savedName).join(" + ")} for ${r.rec.offer.get.map(savedName).join(" + ")}; market edge ${pct(r.saw.market)} (saved ${pct(r.rec.offer.edge)}), at owners' prices ${pct(r.saw.seen)}: ${r.saw.trips.join(", ") || "passes both edge lines"}`,
  ];
  if (!r.now || !r.was) return [...head, `  - Not rebuilt: ${r.why}`];
  const o = r.now, w = r.was;
  return [...head,
    `  - Today's read: give ${o.read.a.gives.map(name).join(" + ")} for ${o.read.a.gets.map(name).join(" + ")}; market edge ${pct(o.read.a.market.edge)}, at owners' prices ${pct(o.seenEdge)}; worth ${int(w.gain.total)} → ${int(o.gain.total)} to the user (bar ${int(o.bars.gain)}), ${int(w.theirs.total)} → ${int(o.theirs.total)} to him (bar ${int(o.bars.theirs)}); young-player part ${int(w.gain.cornerstone)} → ${int(o.gain.cornerstone)}`,
    `  - Cuts on today's read before: ${w.trips.join(", ") || "none"}; now: ${o.trips.join(", ") || "none"}${o.qbRoom ? `; QB room (capable / starters): you ${o.qbRoom.mineBefore.capable}/${o.qbRoom.mineBefore.starters} → ${o.qbRoom.mineBefore.capable - o.qbRoom.gives.capable + o.qbRoom.gets.capable}/${o.qbRoom.mineBefore.starters - o.qbRoom.gives.starters + o.qbRoom.gets.starters}${o.qbRoom.mine ? ` (${o.qbRoom.mine})` : ""}, him ${o.qbRoom.hisBefore.capable}/${o.qbRoom.hisBefore.starters} → ${o.qbRoom.hisBefore.capable - o.qbRoom.gets.capable + o.qbRoom.gives.capable}/${o.qbRoom.hisBefore.starters - o.qbRoom.gets.starters + o.qbRoom.gives.starters}${o.qbRoom.his ? ` (${o.qbRoom.his})` : ""}` : ""}`,
  ];
};
lines.push("## Stopped (either read)", "", ...out.filter(either).flatMap(describe), "");
lines.push("## Not stopped", "", ...out.filter((r) => !either(r)).flatMap(describe), "");

fs.mkdirSync(BACKTEST_DIR, { recursive: true });
const report = path.join(BACKTEST_DIR, "finder-feedback-replay.md");
fs.writeFileSync(report, lines.join("\n") + "\n");
console.log(`stopped: at the prices seen ${out.filter(sawStopped).length}, a new cut on today's read ${rebuilt.filter(newCut).length}, either ${out.filter(either).length} of ${out.length}`);
console.log(`report: ${report}`);
