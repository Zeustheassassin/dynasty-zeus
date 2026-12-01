// ============================================================
// Offline: the rebuilt Direction against the leagues and trades stage 19
// downloaded (stage 20 of the 2026-11-30 Trade Finder rework plan).
// ============================================================
//   npx jiti scripts/model/direction-measure.ts
//
// Needs .model-data/finder (fetch-finder-data.ts) and the model's saves in
// .model-data/direction (fit-direction.ts). Writes
// .model-data/backtest/direction-measure-2026.md (git-ignored: it names the
// user's leagues).
//   today      every league with saved odds for all its teams, read with the
//              model's lines: how the labels and lanes split the teams, next
//              to the old classes; the same teams read from the market
//              stand-in (how far the fallback is from the model)
//   history    Sep 15 / Oct 15 / Nov 15 from the market stand-in and that
//              week's saved odds (the model has no saves for past dates)
//   trades     completed trades where one side took more picks: was that
//              side the one Direction calls the seller?
//   stability  how often a team's label changes from one saved week to the
//              next, next to the old labels
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { DEFAULT_SCORING } from "../../lib/helpers/scoring";
import { marketHorizons, modelHorizons, type Horizons } from "../../lib/helpers/direction/horizons";
import { buildLeagueDirections, type LeagueDirections } from "../../lib/helpers/direction/leagueDirection";
import { DIRECTION_LABELS, directionText, type TeamDirection } from "../../lib/helpers/direction/teamDirection";
import type { ModelValueModel } from "../../lib/projections/modelValue";
import { nextRowFromDb, rosRowFromDb, type NextSeasonRow, type OutlookDbRow, type RosRow } from "../../lib/projections/outlook";
import { modelLineupSlots } from "../../lib/projections/teamOutlook";
import modelValueJson from "../../lib/projections/models/modelValue.json";
import {
  ageAt, loadLeagues, loadOddsLookup, loadOffers, loadPlayers, loadTransactions, Market, SEASON, txTime, type LeagueHistory,
} from "./finderData";
import { snapshot } from "./finderFeatures";
import { BACKTEST_DIR, MODEL_DATA } from "./history";

const DAY = 86_400_000;
const SEASON_START = Date.UTC(SEASON, 8, 3);
const MODEL_VALUE = modelValueJson as unknown as ModelValueModel;

const pct = (x: number, d = 0) => (Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : "–");
const table = (headers: string[], rows: Array<Array<string | number>>): string[] => [
  `| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`),
];
const quantile = (xs: readonly number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))] : NaN; };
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
const ros: RosRow[] = rosSave.rows.map(rosRowFromDb);
const next: NextSeasonRow[] = nextSave.rows.map(nextRowFromDb);

/** A league's Direction on a date. `source`: the model's lines (today only) or the market stand-in. */
function directionsAt(lg: LeagueHistory, at: number, source: "model" | "market", smooth = false): LeagueDirections | null {
  const rosterSets = lg.rostersAt(at);
  const rosters = [...rosterSets].map(([rid, set]) => ({ roster_id: rid, players: [...set].filter((id) => directory[id]) }));
  if (rosters.length < 8) return null;
  const slots = modelLineupSlots(lg.file.league.roster_positions);
  const odds = new Map<number, { playoff: number; title: number }>();
  let week = 0;
  for (const r of rosters) {
    const o = oddsOf(lg.id, r.roster_id, at);
    if (!o) continue;
    week = Math.max(week, o.week);
    // `smooth`: this week's saved odds averaged with the week before's (the test for whether that calms the labels).
    const before = smooth ? oddsOf(lg.id, r.roster_id, at - 7 * DAY) : null;
    odds.set(r.roster_id, before && before.week !== o.week ? { playoff: o.playoff, title: (o.title + before.title) / 2 } : { playoff: o.playoff, title: o.title });
  }
  let horizons: Horizons | null;
  if (source === "model") {
    horizons = modelHorizons({ ros, next, nextSeason: nextSave.season + 1, scoring: { ...DEFAULT_SCORING, ...(lg.file.league.scoring_settings ?? {}) }, model: MODEL_VALUE });
  } else {
    const redraft: Record<string, number> = {};
    for (const r of rosters) for (const id of r.players) redraft[id] = market.red(id, at);
    horizons = marketHorizons({
      playerIds: rosters.flatMap((r) => r.players), positionOf: (id) => directory[id]?.position, ageOf: (id) => ageAt(directory[id], at),
      redraft, dynasty: (id) => market.dyn(id, at), season: SEASON, mode: at >= SEASON_START ? "ros" : "next",
    });
  }
  if (!horizons) return null;
  return buildLeagueDirections({
    rosters, picks: lg.picksAt(at), slots, horizons, week,
    odds: odds.size === rosters.length ? odds : null,
    marketValue: (id) => market.dyn(id, at),
    pickValue: (p) => market.pick(p.season, p.round, at, { slot: p.slot ? Number(String(p.slot).split(".")[1]) : undefined }),
    nameOf: (id) => directory[id]?.full_name ?? id,
  });
}

const hasOdds = (lg: LeagueHistory, at: number) => lg.file.rosters.every((r) => oddsOf(lg.id, Number(r.roster_id), at) != null);
const tally = <T extends string>(items: readonly T[], order: readonly T[]) => order.map((k) => items.filter((x) => x === k).length);

// The user's rosters (stage 19's vote: the owner who gives players in the logged offers).
const myRosterByLeague = new Map<string, number>();
{
  const ownerVotes = new Map<string, number>();
  for (const o of loadOffers()) {
    const lg = leagues.get(o.league_id);
    if (!lg || o.initiated_by !== "ME") continue;
    const rosters = lg.rostersAt(Date.parse(o.attempted_at));
    for (const p of o.give_players) {
      for (const [rid, set] of rosters) {
        if (rid === o.partner_roster_id || !set.has(p.player_id)) continue;
        const owner = lg.ownerId(rid);
        if (owner) ownerVotes.set(owner, (ownerVotes.get(owner) ?? 0) + 1);
      }
    }
  }
  const userId = [...ownerVotes].sort((a, b) => b[1] - a[1])[0]?.[0];
  for (const lg of leagues.values()) {
    const rid = lg.rosterOfUser(userId);
    if (rid != null) myRosterByLeague.set(lg.id, rid);
  }
}

// ── 1. Today ─────────────────────────────────────────────────

const now = Date.now();
say("# Direction, rebuilt: the check before it ships", "",
  `Built ${new Date(now).toISOString().slice(0, 10)}. The model's saves: rest of season ${rosSave.season} week ${rosSave.week}, next season filed under ${nextSave.season}.`, "");
{
  const today: Array<{ lg: LeagueHistory; model: LeagueDirections; mkt: LeagueDirections | null }> = [];
  for (const lg of leagues.values()) {
    if (!hasOdds(lg, now)) continue;
    const model = directionsAt(lg, now, "model");
    if (model) today.push({ lg, model, mkt: directionsAt(lg, now, "market") });
  }
  const teams = today.flatMap((t) => [...t.model.teams.values()]);
  say("## 1. Today, on the model's lines", "", `${today.length} leagues with saved odds for every team, ${teams.length} teams.`, "");
  const counts = tally(teams.map((t) => t.label), DIRECTION_LABELS);
  say(...table(["Label", "Teams", "Share", "…of them chasing", "…read as tanking", "Median title odds", "Median playoff odds", "Median old share"],
    DIRECTION_LABELS.map((label, i) => {
      const of = teams.filter((t) => t.label === label);
      return [label, counts[i], pct(counts[i] / teams.length), of.filter((t) => t.chasing).length, of.filter((t) => t.tanking).length,
        `${quantile(of.map((t) => t.years[0].title), 0.5).toFixed(1)}%`, `${quantile(of.map((t) => t.playoffOdds ?? 0), 0.5).toFixed(0)}%`, pct(quantile(of.map((t) => t.oldShare), 0.5))];
    })), "");
  const lanes = ["push", "retool", "build", "sell"] as const;
  say(`Lanes: ${lanes.map((l) => `${l} ${pct(teams.filter((t) => t.lane === l).length / teams.length)}`).join(", ")}. Slim playoff odds this week: ${pct(teams.filter((t) => t.slim).length / teams.length)}. Old core (40%+ of lineup points fading): ${pct(teams.filter((t) => t.oldCore).length / teams.length)}; old share 25th / 50th / 75th: ${[0.25, 0.5, 0.75].map((q) => pct(quantile(teams.map((t) => t.oldShare), q))).join(" / ")}.`, "");
  const perLeague = (test: (t: TeamDirection) => boolean) => {
    const ns = today.map((t) => [...t.model.teams.values()].filter(test).length);
    return `median ${quantile(ns, 0.5)}, range ${Math.min(...ns)}–${Math.max(...ns)}, none in ${ns.filter((x) => x === 0).length} leagues`;
  };
  say(...table(["Per league", "Teams"], [
    ["A real title shot this season (not slim)", perLeague((t) => !t.slim && t.years[0].status === "real")],
    ["Chasing this season", perLeague((t) => t.chasing)],
    ["Over the bar next season (real or chasing)", perLeague((t) => t.years[1].status !== "none")],
    ["Over the bar the season after", perLeague((t) => t.years[2].status !== "none")],
    ["Sell lane", perLeague((t) => t.lane === "sell")],
  ]), "");
  // Next to the old classes.
  const oldClass = (lg: LeagueHistory) => {
    const snap = snapshot(lg, now, market, directory, oddsOf);
    return (rid: number) => {
      const c = snap.teams.get(rid)?.cls;
      return !c ? "?" : c.isHopeless ? "hopeless" : c.isRebuild ? "rebuild" : c.isElite ? "elite" : c.isContender ? "contender" : "middle";
    };
  };
  const cross = new Map<string, number>();
  const olds = ["elite", "contender", "middle", "rebuild", "hopeless"];
  for (const t of today) {
    const cls = oldClass(t.lg);
    for (const d of t.model.teams.values()) { const k = `${cls(d.rosterId)}|${d.label}`; cross.set(k, (cross.get(k) ?? 0) + 1); }
  }
  say("**The old class each team has today (rows) against its new label (columns)**", "",
    ...table(["Old class", ...DIRECTION_LABELS, "Teams"], olds.map((o) => {
      const row = DIRECTION_LABELS.map((l) => cross.get(`${o}|${l}`) ?? 0);
      return [o, ...row, row.reduce((s, v) => s + v, 0)];
    })), "");
  // The market stand-in against the model.
  let same = 0, sameLane = 0, both = 0;
  for (const t of today) {
    if (!t.mkt) continue;
    for (const d of t.model.teams.values()) {
      const m = t.mkt.teams.get(d.rosterId);
      if (!m) continue;
      both++; if (m.label === d.label) same++; if (m.lane === d.lane) sameLane++;
    }
  }
  say(`**The market stand-in** (no model save readable): the same label as the model for ${pct(same / Math.max(1, both))} of teams, the same lane for ${pct(sameLane / Math.max(1, both))}.`, "");

  // The user's teams.
  const mine = today.filter((t) => myRosterByLeague.has(t.lg.id)).map((t) => ({ lg: t.lg, d: t.model.teams.get(myRosterByLeague.get(t.lg.id)!)! })).filter((x) => x.d);
  mine.sort((a, b) => DIRECTION_LABELS.indexOf(a.d.label) - DIRECTION_LABELS.indexOf(b.d.label) || b.d.years[0].title - a.d.years[0].title);
  say(`## 2. The user's teams today (${mine.length})`, "",
    `Labels: ${DIRECTION_LABELS.map((l) => `${l} ${mine.filter((m) => m.d.label === l).length}`).join(", ")}; chasing ${mine.filter((m) => m.d.chasing).length}.`, "",
    ...table(["League", "Label", "Lane", "Title (favorite)", "Playoffs", "Rank now / next / after", "Next-season share", "Old share", "Picks add by year 3", "Target"],
      mine.map(({ lg, d }) => [lg.file.league.name, directionText(d), `${d.lane}${d.tank ? " (tank)" : ""}`, `${d.years[0].title.toFixed(1)}% (${d.years[0].favoriteTitle.toFixed(0)}%)`,
        `${(d.playoffOdds ?? 0).toFixed(0)}%`, d.years.map((y) => y.rank).join(" / "), `${d.years[1].title.toFixed(1)}%`, pct(d.oldShare), d.years[2].fromPicks.toFixed(1), `${d.targetYear}${d.targetOpen ? "+" : ""}`])), "");
}

// ── 3. History, from the market stand-in ─────────────────────

say("## 3. Earlier dates, from the market stand-in and that week's saved odds", "");
{
  const dates: Array<[string, number]> = [["Sep 15", Date.UTC(SEASON, 8, 15)], ["Oct 15", Date.UTC(SEASON, 9, 15)], ["Nov 15", Date.UTC(SEASON, 10, 15)]];
  const cols = dates.map(([, at]) => {
    const labels: string[] = [];
    for (const lg of leagues.values()) {
      if (!hasOdds(lg, at)) continue;
      const d = directionsAt(lg, at, "market");
      if (d) for (const t of d.teams.values()) labels.push(t.label);
    }
    return labels;
  });
  say(...table(["Label", ...dates.map(([name], i) => `${name} (${cols[i].length} teams)`)],
    DIRECTION_LABELS.map((label) => [label, ...cols.map((c) => pct(c.filter((x) => x === label).length / Math.max(1, c.length)))])), "");
}

// ── 4. Trades ────────────────────────────────────────────────

say("## 4. Completed trades where one side took more picks", "");
{
  interface Flow { pick: TeamDirection; other: TeamDirection; pickOdds: number; otherOdds: number; oldPick: number; oldOther: number }
  const flows: Flow[] = [];
  const oldRank = (c: { isHopeless: boolean; isRebuild: boolean; isElite: boolean; isContender: boolean } | undefined) =>
    !c ? NaN : c.isHopeless ? 0 : c.isRebuild ? 1 : c.isElite ? 4 : c.isContender ? 3 : 2;
  for (const [leagueId, list] of txByLeague) {
    const lg = leagues.get(leagueId);
    if (!lg) continue;
    for (const tx of list) {
      if (tx.type !== "trade" || (tx.roster_ids ?? []).length !== 2) continue;
      const at = txTime(tx) - 1000;
      const [a, b] = tx.roster_ids.map(Number);
      const picksTo = (rid: number) => (tx.draft_picks ?? []).filter((p) => Number(p.owner_id) === rid).length;
      const anyPlayer = Object.keys(tx.adds ?? {}).length > 0;
      if (picksTo(a) === picksTo(b) || !anyPlayer || !hasOdds(lg, at)) continue;
      const d = directionsAt(lg, at, "market");
      const snap = snapshot(lg, at, market, directory, oddsOf);
      const [pickSide, other] = picksTo(a) > picksTo(b) ? [a, b] : [b, a];
      const dp = d?.teams.get(pickSide), dother = d?.teams.get(other);
      if (!dp || !dother) continue;
      flows.push({ pick: dp, other: dother, pickOdds: dp.playoffOdds ?? NaN, otherOdds: dother.playoffOdds ?? NaN, oldPick: oldRank(snap.teams.get(pickSide)?.cls), oldOther: oldRank(snap.teams.get(other)?.cls) });
    }
  }
  const share = (test: (f: Flow) => boolean | null) => {
    let yes = 0, n = 0;
    for (const f of flows) { const v = test(f); if (v == null) continue; n++; if (v) yes++; }
    return [`${pct(yes / Math.max(1, n))}`, n, pct(1 - n / Math.max(1, flows.length))];
  };
  const laneRank = { sell: 0, build: 1, retool: 2, push: 3 } as const;
  say(`${flows.length} trades with players involved, one side taking more picks, and saved odds for the league that week (the market stand-in for the lines).`, "",
    ...table(["The side taking more picks…", "Share", "Trades with an opinion", "No opinion"], [
      ["has the lower playoff odds (5+ points apart)", ...share((f) => (Math.abs(f.pickOdds - f.otherOdds) < 5 ? null : f.pickOdds < f.otherOdds))],
      ["NEW: counts this season less (the lower first-season weight)", ...share((f) => (f.pick.weights[0] === f.other.weights[0] ? null : f.pick.weights[0] < f.other.weights[0]))],
      ["NEW: is in the more selling lane (sell < build < retool < push)", ...share((f) => (laneRank[f.pick.lane] === laneRank[f.other.lane] ? null : laneRank[f.pick.lane] < laneRank[f.other.lane]))],
      ["OLD: is in the more selling class (hopeless < rebuild < middle < contender < elite)", ...share((f) => (!Number.isFinite(f.oldPick) || !Number.isFinite(f.oldOther) || f.oldPick === f.oldOther ? null : f.oldPick < f.oldOther))],
    ]), "");
  // By the pick-taker's label: how often each label is the one taking picks when it trades with another lane.
  const rows = DIRECTION_LABELS.map((label) => {
    const asPick = flows.filter((f) => f.pick.label === label).length, asOther = flows.filter((f) => f.other.label === label).length;
    return [label, asPick + asOther, pct(asPick / Math.max(1, asPick + asOther))];
  });
  say("**How often a team with each label was the side taking the picks**", "", ...table(["Label", "Trade sides", "Took the picks"], rows), "");
  // The same by playoff odds that week: what the owner-behavior read (TeamDirection.likely) is cut from.
  const bands: Array<[number, number]> = [[0, 5], [5, 15], [15, 35], [35, 60], [60, 85], [85, 101]];
  say("**…and by the team's playoff odds that week**", "", ...table(["Playoff odds", "Trade sides", "Took the picks"], bands.map(([lo, hi]) => {
    const asPick = flows.filter((f) => f.pickOdds >= lo && f.pickOdds < hi).length, asOther = flows.filter((f) => f.otherOdds >= lo && f.otherOdds < hi).length;
    return [`${lo}–${Math.min(hi, 100)}%`, asPick + asOther, pct(asPick / Math.max(1, asPick + asOther))];
  })), "");
  const likelyRank = { seller: 0, either: 1, buyer: 2 } as const;
  say(...table(["The side taking more picks…", "Share", "Trades with an opinion", "No opinion"], [
    ["NEW: is the likelier seller (TeamDirection.likely: seller < either < buyer)", ...share((f) => (likelyRank[f.pick.likely] === likelyRank[f.other.likely] ? null : likelyRank[f.pick.likely] < likelyRank[f.other.likely]))],
  ]), "");
}

// ── 5. Stability ─────────────────────────────────────────────

say("## 5. How often a label changes from one saved week to the next", "");
{
  let smoothPairs = 0, smoothLane = 0, smoothLabel = 0;
  let pairs = 0, newFlips = 0, laneFlips = 0, oldFlips = 0, likelyFlips = 0, laneBack = 0, laneFlipsSeen = 0;
  const lanePairs = new Map<string, number>();
  const weeks: number[] = [];
  for (let at = Date.UTC(SEASON, 8, 12); at <= now; at += 7 * DAY) weeks.push(at);
  const sampleLeagues = [...leagues.values()].filter((_, i) => i % 2 === 0);
  for (const lg of sampleLeagues) {
    let prev: { d: LeagueDirections; old: Map<number, string> } | null = null;
    let prev2: LeagueDirections | null = null;
    let prevSmooth: LeagueDirections | null = null;
    for (const at of weeks) {
      if (!hasOdds(lg, at)) { prev = null; prev2 = null; continue; }
      const d = directionsAt(lg, at, "market");
      if (!d) { prev = null; prev2 = null; continue; }
      const snap = snapshot(lg, at, market, directory, oddsOf);
      const old = new Map([...snap.teams].map(([rid, t]) => [rid, t.bucket]));
      const sm = directionsAt(lg, at, "market", true);
      if (sm && prevSmooth) for (const [rid, t] of sm.teams) {
        const b = prevSmooth.teams.get(rid);
        if (!b) continue;
        smoothPairs++; if (b.lane !== t.lane) smoothLane++; if (b.label !== t.label) smoothLabel++;
      }
      prevSmooth = sm;
      if (prev) {
        for (const [rid, t] of d.teams) {
          const before = prev.d.teams.get(rid);
          if (!before) continue;
          pairs++;
          if (before.label !== t.label) newFlips++;
          if (before.lane !== t.lane) { laneFlips++; const k = [before.lane, t.lane].sort().join(" ↔ "); lanePairs.set(k, (lanePairs.get(k) ?? 0) + 1); }
          if (before.likely !== t.likely) likelyFlips++;
          const twoBack = prev2?.teams.get(rid);
          if (twoBack && twoBack.lane !== before.lane) { laneFlipsSeen++; if (t.lane === twoBack.lane) laneBack++; }
          if (prev.old.get(rid) !== old.get(rid)) oldFlips++;
        }
      }
      prev2 = prev?.d ?? null;
      prev = { d, old };
    }
  }
  say(`${pairs} team-weeks (every second league, weekly from September 12): the new label changed in ${pct(newFlips / Math.max(1, pairs), 1)}, the new lane in ${pct(laneFlips / Math.max(1, pairs), 1)}, the old adjusted bucket in ${pct(oldFlips / Math.max(1, pairs), 1)}, the owner-behavior read in ${pct(likelyFlips / Math.max(1, pairs), 1)}.`, "",
    `With title odds averaged over two saved weeks: label ${pct(smoothLabel / Math.max(1, smoothPairs), 1)}, lane ${pct(smoothLane / Math.max(1, smoothPairs), 1)} (${smoothPairs} team-weeks).`, "",
    `Of ${laneFlipsSeen} lane changes with a week after them, ${pct(laneBack / Math.max(1, laneFlipsSeen))} went straight back the next week.`, "",
    ...table(["Lane change between", "Times"], [...lanePairs].sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v])), "");
}

const file = path.join(BACKTEST_DIR, "direction-measure-2026.md");
fs.writeFileSync(file, out.join("\n"));
console.log(`report: ${file}`);
