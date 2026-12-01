// ============================================================
// Offline: the value engine run over the real leagues before anything is
// built on it (stage 21 of the 2026-11-30 Trade Finder rework plan).
// ============================================================
//   npx jiti scripts/model/value-engine-measure.ts
//
// Reads what stages 19 and 20 saved (.model-data/finder, .model-data/direction:
// the leagues, their transactions, saved odds, FantasyCalc's daily values and
// the model's two newest saves) and builds every league's Direction and engine
// through the app's own path (appLeagueDirections, appValueEngine).
//   1  today: lineups with availability next to Direction's plain strength
//   2  the assets: how often each flag fires, who it fires on, seasons left
//   3  picks: the model's value of a pick next to the market's, by class
//   4  the last weeks' completed trades read by the engine (rosters as they
//      stood, today's model lines): who gains what, how far apart the
//      packages are, how often a real trade trips a flag
//   5  speed
// Writes .model-data/backtest/value-engine-measure-2026.md (git-ignored: it
// names leaguemates' teams' players and the leagues' trades).
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { appLeagueDirections, type AppDirectionInput, type SimOdds } from "../../lib/helpers/direction/appDirections";
import type { LeagueDirections } from "../../lib/helpers/direction/leagueDirection";
import type { DirectionPick } from "../../lib/helpers/direction/pickSlots";
import { appValueEngine } from "../../lib/helpers/valueEngine/appEngine";
import type { PlayerAsset, TradeRead, ValueEngine } from "../../lib/helpers/valueEngine/engine";
import { nextRowFromDb, rosRowFromDb, type OutlookDbRow } from "../../lib/projections/outlook";
import { ageAt, loadLeagues, loadOddsLookup, loadPlayers, loadTransactions, Market, SEASON, txTime, type LeagueHistory } from "./finderData";
import { BACKTEST_DIR, MODEL_DATA } from "./history";

const DAY = 86_400_000;
const RECENT_DAYS = 35;
const sum = (xs: readonly number[]) => xs.reduce((s, v) => s + v, 0);
const quantile = (xs: readonly number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))] : NaN; };
const median = (xs: readonly number[]) => quantile(xs, 0.5);
const pct = (x: number, d = 0) => (Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : "–");
const num = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : "–");
const table = (headers: string[], rows: Array<Array<string | number>>): string[] => [
  `| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`),
];
const out: string[] = [];
const say = (...lines: string[]) => { out.push(...lines); };

const market = new Market();
const directory = loadPlayers();
const leagues = loadLeagues();
const oddsOf = loadOddsLookup();
const txByLeague = loadTransactions();
const readSave = (kind: "ros" | "next") => {
  const file = path.join(MODEL_DATA, "direction", `outlook-${kind}.json`);
  if (!fs.existsSync(file)) throw new Error(`${file} missing: run npx jiti scripts/model/fit-direction.ts`);
  return JSON.parse(fs.readFileSync(file, "utf8")) as { season: number; week: number; rows: OutlookDbRow[] };
};
const rosSave = readSave("ros"), nextSave = readSave("next");
const outlook = { ros: rosSave.rows.map(rosRowFromDb), next: nextSave.rows.map(nextRowFromDb), nextFiledSeason: nextSave.season };
const players = Object.fromEntries(Object.values(directory).map((p) => [p.player_id, { position: p.position, age: p.age ?? undefined, full_name: p.full_name, years_exp: p.years_exp }])) as unknown as AppDirectionInput["players"];

interface Built { lg: LeagueHistory; at: number; directions: LeagueDirections; engine: ValueEngine; picks: DirectionPick[]; ms: number }

/** A league on a date, through the app's own path: saved odds, FantasyCalc's values that day, the model's lines of today. */
function buildAt(lg: LeagueHistory, at: number): Built | null {
  const rosterSets = lg.rostersAt(at);
  const rosters = [...rosterSets].map(([rid, set]) => ({ roster_id: rid, players: [...set].filter((id) => directory[id]) }));
  if (rosters.length < 8) return null;
  const odds: SimOdds["odds"] = new Map();
  let week = 0;
  for (const r of rosters) {
    const o = oddsOf(lg.id, r.roster_id, at);
    if (!o) continue;
    week = Math.max(week, o.week);
    odds.set(r.roster_id, { playoff: o.playoff, title: o.title });
  }
  const picks = lg.picksAt(at);
  const pickValues: Record<string, number> = {};
  for (const s of [SEASON + 1, SEASON + 2, SEASON + 3]) {
    for (const r of [1, 2, 3, 4]) {
      // FantasyCalc's furthest class is two years out; the app mirrors it one more year.
      const from = Math.min(s, SEASON + 2);
      pickValues[`${s}-${r}`] = market.pick(from, r, at);
      for (const band of ["early", "mid", "late"] as const) {
        const v = market.pick(from, r, at, { band });
        if (v && v !== pickValues[`${s}-${r}`]) pickValues[`${s}-${r}-${band}`] = v;
      }
    }
  }
  const redraftValues: Record<string, number> = {};
  for (const r of rosters) for (const id of r.players) redraftValues[id] = market.red(id, at);
  const input: AppDirectionInput = {
    league: lg.file.league, rosters, picks, players, outlook, week: week || rosSave.week, season: SEASON,
    sim: odds.size === rosters.length ? { odds, at } : null,
    dynastyValue: (id) => market.dyn(id, at), redraftValues, pickValues,
  };
  const directions = appLeagueDirections(input);
  if (!directions) return null;
  const t0 = performance.now();
  const engine = appValueEngine({ ...input, directions, playoffWeekStart: lg.file.league.settings?.playoff_week_start });
  if (!engine) return null;
  // Force every team's lineup so the build's cost is counted here.
  for (const r of rosters) engine.team(Number(r.roster_id));
  return { lg, at, directions, engine, picks: picks.map((p) => ({ ...p, slot: p.slot ?? null })), ms: performance.now() - t0 };
}

const now = Date.now();
say("# The value engine: the check before anything is built on it", "",
  `Built ${new Date(now).toISOString().slice(0, 10)}. The model's saves: rest of season ${rosSave.season} week ${rosSave.week}, next season filed under ${nextSave.season}. Market: FantasyCalc's 12-team Superflex values for every league (the app adjusts them per league; this check can't).`, "");

// ── 1. Today ─────────────────────────────────────────────────

const today: Built[] = [];
for (const lg of leagues.values()) { const b = buildAt(lg, now); if (b) today.push(b); }
console.log(`${today.length} leagues built`);
{
  const ratios: number[] = [], depth: number[] = [];
  for (const b of today) {
    for (const [rid, d] of b.directions.teams) {
      const t = b.engine.team(rid);
      if (!t || !(d.years[0].strength > 0)) continue;
      ratios.push(t.lineup.years[0] / d.years[0].strength);
      depth.push(t.lineup.years[1] / Math.max(1e-9, d.years[1].strength));
    }
  }
  say("## 1. Today", "", `${today.length} leagues, ${ratios.length} teams, all on the model's lines (${today.filter((b) => b.engine.source === "model").length} of ${today.length}).`, "",
    `**Lineup points with availability ÷ Direction's plain lineup strength** (the same players; the engine seats a bench player in the weeks a starter is out). This season's rest: median ${num(median(ratios), 3)} (10th ${num(quantile(ratios, 0.1), 3)}, 90th ${num(quantile(ratios, 0.9), 3)}). Next season: median ${num(median(depth), 3)} (10th ${num(quantile(depth, 0.1), 3)}, 90th ${num(quantile(depth, 0.9), 3)}).`, "");
}

// ── 2. Assets ────────────────────────────────────────────────

{
  const seen = new Map<string, PlayerAsset>();
  const standard = today.find((b) => b.lg.file.league.total_rosters === 12) ?? today[0];
  for (const b of today) {
    if (b !== standard) continue;
    for (const r of b.lg.file.rosters) for (const id of r.players ?? []) { const a = b.engine.player(String(id)); if (a) seen.set(a.id, a); }
  }
  const priced = [...seen.values()].filter((a) => a.market >= 1000);
  const codes = ["empty", "spike", "fading", "short", "contract", "noLine"] as const;
  say("## 2. The assets (one 12-team league's rostered players)", "",
    `${seen.size} rostered players with a position the model covers; ${priced.length} priced at 1,000 or more. Of those:`, "",
    ...table(["Flag", "Players", "Share", "Who (most valuable first)"], codes.map((code) => {
      const who = priced.filter((a) => a.flags.some((f) => f.code === code)).sort((x, y) => y.market - x.market);
      return [code, who.length, pct(who.length / Math.max(1, priced.length)), who.slice(0, 10).map((a) => `${a.name} (${Math.round(a.market)}${a.model != null ? ` / ${a.model}` : ""})`).join(", ")];
    })), "",
    "**Seasons left as a starter** (the most valuable players at each position):", "",
    ...table(["Position", "Players: age, tier, seasons left"], (["QB", "RB", "WR", "TE"] as const).map((pos) =>
      [pos, priced.filter((a) => a.pos === pos && a.seasonsLeft != null).sort((x, y) => y.market - x.market).slice(0, 12)
        .map((a) => `${a.name} ${a.age ?? "?"}, ${a.tier === 2 ? "top" : a.tier === 1 ? "starter" : "bench"}, ${num(a.seasonsLeft ?? 0)}`).join("; ")])), "",
    "**Model value ÷ market value**, players priced at 1,000 or more with a model line: " +
      (["QB", "RB", "WR", "TE"] as const).map((pos) => { const xs = priced.filter((a) => a.pos === pos && a.model != null).map((a) => a.model! / a.market); return `${pos} median ${num(median(xs), 2)} (${xs.length})`; }).join(", ") + ".", "");
}

// ── 3. Picks ─────────────────────────────────────────────────

{
  const rows: Array<Array<string | number>> = [];
  const classes = [SEASON + 1, SEASON + 2, SEASON + 3];
  for (const season of classes) {
    for (const round of [1, 2, 3]) {
      const assets = today.filter((b) => b.lg.file.league.total_rosters === 12).flatMap((b) => b.picks.filter((p) => Number(p.season) === season && p.round === round).map((p) => b.engine.pick(p)));
      const withModel = assets.filter((a) => a.model != null && a.market > 0);
      if (assets.length === 0) continue;
      const band = (lo: number, hi: number) => {
        const xs = withModel.filter((a) => a.slot && a.slot.slot >= lo && a.slot.slot < hi);
        return xs.length ? `${Math.round(median(xs.map((a) => a.market)))} / ${Math.round(median(xs.map((a) => a.model!)))}` : "–";
      };
      rows.push([`${season} round ${round}`, assets.length, band(1, 4.5), band(4.5, 8.5), band(8.5, 13),
        num(sum(withModel.map((a) => a.model!)) / Math.max(1, sum(withModel.map((a) => a.market))), 2),
        round === 1 ? pct(median(withModel.map((a) => a.hit ?? 0))) : "–",
        num(median(assets.filter((a) => a.slot).map((a) => (a.slot!.hi - a.slot!.lo))), 0)]);
    }
  }
  say("## 3. Picks (12-team leagues)", "",
    "Market / model value by where the pick projects to land (median), every pick's model value added up ÷ its market value, the middle pick's hit chance, and how wide the slot range is (10th to 90th percentile, in slots).", "",
    ...table(["Class and round", "Picks", "Projected 1–4", "5–8", "9–12", "Model ÷ market, summed", "Hit chance (middle pick)", "Slot range"], rows), "");
}

// ── 4. The last weeks' completed trades ──────────────────────

{
  interface Row { read: TradeRead; pieces: number; picksA: number; picksB: number }
  const rows: Row[] = [];
  const cache = new Map<string, Built | null>();
  let seenTrades = 0, ms = 0, reads = 0;
  for (const [leagueId, list] of txByLeague) {
    const lg = leagues.get(leagueId);
    if (!lg) continue;
    for (const tx of list) {
      if (tx.type !== "trade" || (tx.roster_ids ?? []).length !== 2) continue;
      const at = txTime(tx) - 1000;
      if (at < now - RECENT_DAYS * DAY) continue;
      seenTrades++;
      const key = `${leagueId}|${at}`;
      const built = cache.get(key) ?? buildAt(lg, at);
      cache.set(key, built);
      if (!built) continue;
      const [a, b] = tx.roster_ids.map(Number);
      const owned = built.picks;
      // What each side gives = what the other side ends up with.
      const givenBy = (from: number, to: number) => ({
        rosterId: from,
        players: Object.entries(tx.adds ?? {}).filter(([pid, dest]) => Number(dest) === to && directory[pid]).map(([pid]) => pid),
        picks: (tx.draft_picks ?? []).filter((pk) => Number(pk.owner_id) === to)
          .map((pk) => owned.find((o) => String(o.season) === String(pk.season) && o.round === pk.round && Number(o.roster_id) === Number(pk.roster_id)))
          .filter((p): p is DirectionPick => !!p),
      });
      const tradeIn = { a: givenBy(a, b), b: givenBy(b, a) };
      if (tradeIn.a.players.length + tradeIn.a.picks.length === 0 || tradeIn.b.players.length + tradeIn.b.picks.length === 0) continue;
      const t0 = performance.now();
      const read = built.engine.readTrade(tradeIn);
      ms += performance.now() - t0; reads++;
      if (!read || read.a.market.gives < 300 || read.b.market.gives < 300) continue;
      rows.push({ read, pieces: read.a.gives.length + read.b.gives.length, picksA: tradeIn.a.picks.length, picksB: tradeIn.b.picks.length });
    }
  }
  const sides = rows.flatMap((r) => [r.read.a, r.read.b]);
  const both = rows.filter((r) => r.read.a.weighted > 0.05 && r.read.b.weighted > 0.05).length;
  const one = rows.filter((r) => (r.read.a.weighted > 0.05) !== (r.read.b.weighted > 0.05)).length;
  const neither = rows.length - both - one;
  say(`## 4. Completed trades of the last ${RECENT_DAYS} days`, "",
    `${seenTrades} two-team trades in the leagues on file since ${new Date(now - RECENT_DAYS * DAY).toISOString().slice(0, 10)}; ${rows.length} read (rosters, picks, odds and market values as they stood just before the trade; the model's lines are today's, which is why only recent trades are read). ${reads ? num(ms / reads, 2) : "–"} ms a read.`, "",
    `**Direction-weighted lineup points** (each season's change × how much that season counts for the team; a tanking team's points this season count against it): both teams gained in ${pct(both / Math.max(1, rows.length))}, one in ${pct(one / Math.max(1, rows.length))}, neither in ${pct(neither / Math.max(1, rows.length))}. A side's change: 25th ${num(quantile(sides.map((s) => s.weighted), 0.25), 2)}, median ${num(median(sides.map((s) => s.weighted)), 2)}, 75th ${num(quantile(sides.map((s) => s.weighted), 0.75), 2)} points a week.`, "");
  const byLane = (["push", "retool", "build", "sell"] as const).map((lane) => {
    const of = sides.filter((s) => s.direction?.lane === lane);
    return [lane, of.length, num(median(of.map((s) => s.lineup.years[0])), 2), num(median(of.map((s) => s.lineup.years[1])), 2), num(median(of.map((s) => s.lineup.years[2])), 2),
      num(median(of.map((s) => s.weighted)), 2), pct(of.filter((s) => s.weighted > 0.05).length / Math.max(1, of.length)),
      pct(of.filter((s) => s.gets.filter((x) => x.kind === "pick").length > s.gives.filter((x) => x.kind === "pick").length).length / Math.max(1, of.length))];
  });
  say("By the lane of the team (median change in lineup points a week, this season / next / the one after):", "",
    ...table(["Lane", "Sides", "This season", "Next", "After", "Weighted", "Weighted gain", "Took more picks"], byLane), "");
  const byLikely = (["buyer", "either", "seller"] as const).map((likely) => {
    const of = sides.filter((s) => s.direction?.likely === likely);
    return [likely, of.length, num(median(of.map((s) => s.lineup.years[0])), 2), num(median(of.map((s) => s.lineup.years[2])), 2),
      pct(of.filter((s) => s.lineup.years[0] > 0.05).length / Math.max(1, of.length)), pct(of.filter((s) => s.lineup.years[0] < -0.05).length / Math.max(1, of.length))];
  });
  say("By how an owner in that spot has traded (`likely`, from playoff odds):", "",
    ...table(["Likely", "Sides", "This season (median)", "Two seasons out (median)", "Gained points this season", "Gave points this season"], byLikely), "");
  const edges = rows.map((r) => Math.abs(r.read.a.market.edge));
  const plain = rows.map((r) => Math.abs(r.read.a.market.sumGets - r.read.a.market.sumGives) / Math.max(r.read.a.market.sumGets, r.read.a.market.sumGives, 1));
  say(`**How far apart the packages are**: best-piece weighted (k = ${rows[0]?.read.k ?? "–"}) median ${pct(median(edges))} of the bigger one (75th ${pct(quantile(edges, 0.75))}); plain sums median ${pct(median(plain))} (75th ${pct(quantile(plain, 0.75))}).`, "",
    `**The model's view**: the side the model favors gained a median ${Math.round(median(rows.map((r) => Math.abs(r.read.a.model.edge))))} in model value (market scale); every piece had a model value in ${pct(rows.filter((r) => r.read.a.model.covered).length / Math.max(1, rows.length))} of trades.`, "");
  const flagRows = (["tankPoints", "mainEmpty", "mainLate", "roster", "noLine"] as const).map((code) => {
    const n = sides.filter((s) => s.flags.some((f) => f.code === code)).length;
    return [code, n, pct(n / Math.max(1, sides.length))];
  });
  const senseless = sides.filter((s) => s.senseless);
  say("**Flags on real, accepted trades** (a flag that fires on many of these is a rule real owners don't follow):", "",
    ...table(["Flag", "Sides", "Share"], flagRows), "",
    `"Makes no sense for this team" (the only never-show): ${senseless.length} of ${sides.length} sides (${pct(senseless.length / Math.max(1, sides.length))}).`,
    ...senseless.slice(0, 12).map((s) => `- ${s.direction?.label ?? "?"} (${s.direction?.lane ?? "?"}): ${s.senseless}`), "");
  const titles = sides.filter((s) => s.title).map((s) => s.title!.after - s.title!.before);
  say(`**Title odds this season (the guide)**: a side's change, 10th ${num(quantile(titles, 0.1), 2)}, median ${num(median(titles), 2)}, 90th ${num(quantile(titles, 0.9), 2)} points; moved a point or more on ${pct(titles.filter((t) => Math.abs(t) >= 1).length / Math.max(1, titles.length))} of sides.`, "");
}

// ── 5. Speed ─────────────────────────────────────────────────

{
  const build = today.map((b) => b.ms);
  // One team's possible one-for-one swaps with every other team's top players: what a generator would ask.
  const b = today.find((x) => x.lg.file.league.total_rosters === 12) ?? today[0];
  let reads = 0;
  const t0 = performance.now();
  if (b) {
    const ids = b.lg.file.rosters.map((r) => ({ id: Number(r.roster_id), players: (r.players ?? []).map(String).filter((id) => b.engine.player(id)).sort((x, y) => (b.engine.player(y)?.market ?? 0) - (b.engine.player(x)?.market ?? 0)).slice(0, 10) }));
    const me = ids[0];
    for (const other of ids.slice(1)) for (const mine of me.players) for (const theirs of other.players) {
      b.engine.readTrade({ a: { rosterId: me.id, players: [mine], picks: [] }, b: { rosterId: other.id, players: [theirs], picks: [] } });
      reads++;
    }
  }
  const took = performance.now() - t0;
  say("## 5. Speed (this machine)", "",
    `Building a league's engine with every team's lineup: median ${num(median(build), 0)} ms (90th ${num(quantile(build, 0.9), 0)}). ${reads} one-for-one trades read for one team against the league: ${num(took, 0)} ms, ${num(took / Math.max(1, reads), 2)} ms each.`, "");
}

fs.mkdirSync(BACKTEST_DIR, { recursive: true });
const report = path.join(BACKTEST_DIR, "value-engine-measure-2026.md");
fs.writeFileSync(report, out.join("\n"));
console.log(`report: ${report}`);
void ageAt;
