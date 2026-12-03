// ============================================================
// Offline: Grades v2 (stage R7 of the 2026-12-02 site revamp plan).
// Measures every owner and league in the user's leagues the way the app's
// grade reads them (lib/helpers/owners/grades.ts) and sets the cutlines:
//
//   1. month shares   the share of a year's trades / adds in each month, so a
//                     count over any window becomes a yearly rate
//   2. the parts      trades a year, adds a year, lineups set, per team, per
//                     owner (across the user's leagues) and per league
//   3. cutlines       each part's, and the grade's, cut on the real spread
//   4. trade results  completed trades 30+ days old at today's values: the
//                     spread of the edge, and whether an owner's results
//                     repeat (first half of his trades against the second)
//
// Writes lib/helpers/owners/models/grades.json and
// .model-data/backtest/grades-fit-2026.md (git-ignored: it names leaguemates).
//   npx jiti scripts/model/fit-grades.ts [--no-fetch]
// Needs fetch-finder-data.ts's download and FantasyCalc's history. Reads each
// league's weekly matchups and Sleeper's weekly stats (kept under
// .model-data/finder/matchups and weekstats; a finished week never changes).
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { BACKTEST_DIR } from "./history";
import { loadLeagues, loadLeagueMgmt, loadPlayers, loadTransactions, Market, txTime, FINDER_DIR, SEASON } from "./finderData";
import type { LeagueHistory, Tx } from "./finderData";
import { lineupWeekMarks, weekStatReads, type LineupWeekMark, type LineupWeekMatchup } from "../../lib/helpers/owners/lineupMarks";
import { yearShare, gradeRead, partScore, type GradeCuts, type GradeModel, type GradeValues } from "../../lib/helpers/owners/grades";
import { packageValue } from "../../lib/helpers/valueEngine/packageValue";
import { VALUE_ENGINE_MODEL } from "../../lib/helpers/valueEngine/model";
import { fantasySkillPosition } from "../../lib/helpers/playerPosition";

const DAY = 86_400_000;
/** The user's record begins with their account's first cron run. */
const USER_START = Date.UTC(SEASON, 3, 28);
const OUT_JSON = path.resolve(__dirname, "../../lib/helpers/owners/models/grades.json");
const OUT_MD = path.join(BACKTEST_DIR, "grades-fit-2026.md");
const noFetch = process.argv.includes("--no-fetch");

/** The shape the letters are cut to: "not easy to get an A but not impossible, not easy to get an F but not
 *  impossible" (the user, G-8). Shares from the top: A, B, C, D; the rest is F. */
const SHAPE = { a: 0.1, b: 0.24, c: 0.36, d: 0.2 };
const WEIGHTS = { trades: 3, waivers: 1, lineups: 1, answers: 1 };
/** Months with no full record yet (the user's record begins 2026-04-28; only one league has anything earlier):
 *  Dec, Jan, Feb, Mar, Apr. Their daily rates are assumed in monthShare below. REFIT once they are on record
 *  (March 2027 for December to February, May 2027 for the rest). */
const ASSUMED_MONTHS = [11, 0, 1, 2, 3];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sum = (xs: readonly number[]) => xs.reduce((s, v) => s + v, 0);
const mean = (xs: readonly number[]) => (xs.length ? sum(xs) / xs.length : NaN);
const quantile = (xs: readonly number[], p: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const i = p * (s.length - 1), lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
};
const num = (x: number | null | undefined, d = 1) => (x != null && Number.isFinite(x) ? x.toFixed(d) : "–");
const table = (headers: string[], rows: Array<Array<string | number>>): string[] => [
  `| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`),
];
function pearson(a: readonly number[], b: readonly number[]): number {
  const ma = mean(a), mb = mean(b);
  let c = 0, va = 0, vb = 0;
  for (let i = 0; i < a.length; i++) { c += (a[i] - ma) * (b[i] - mb); va += (a[i] - ma) ** 2; vb += (b[i] - mb) ** 2; }
  return va && vb ? c / Math.sqrt(va * vb) : NaN;
}
/** Cutlines at the SHAPE's quantiles of a spread (higher = better). */
function cutsOf(xs: readonly number[], digits: number): GradeCuts {
  const at = (top: number) => Number(quantile(xs, 1 - top).toFixed(digits));
  return { a: at(SHAPE.a), b: at(SHAPE.a + SHAPE.b), c: at(SHAPE.a + SHAPE.b + SHAPE.c), d: at(SHAPE.a + SHAPE.b + SHAPE.c + SHAPE.d) };
}
const letters = (xs: readonly number[], cuts: GradeCuts) => {
  const n = { A: 0, B: 0, C: 0, D: 0, F: 0 };
  for (const x of xs) n[x >= cuts.a ? "A" : x >= cuts.b ? "B" : x >= cuts.c ? "C" : x >= cuts.d ? "D" : "F"]++;
  return `A ${n.A}, B ${n.B}, C ${n.C}, D ${n.D}, F ${n.F}`;
};

async function getJson<T>(url: string): Promise<T | null> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000), headers: { accept: "application/json" } });
      if (res.ok) return (await res.json()) as T;
      if (res.status === 404) return null;
      if (attempt >= 4) throw new Error(`HTTP ${res.status} for ${url}`);
      await sleep(res.status === 429 ? 30_000 : 3_000 * attempt);
    } catch (err) {
      if (attempt >= 4) throw err;
      await sleep(3_000 * attempt);
    }
  }
}
async function cached<T>(dir: string, name: string, url: string): Promise<T | null> {
  const file = path.join(FINDER_DIR, dir, name);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  if (noFetch) return null;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const data = await getJson<T>(url);
  await sleep(220);
  if (data != null) fs.writeFileSync(file, JSON.stringify(data));
  return data;
}

function startupEnd(lg: LeagueHistory): number {
  let end = 0;
  for (const d of lg.file.drafts) {
    if ((d.settings?.rounds ?? 0) <= 6) continue;
    end = Math.max(end, Number(d.last_picked ?? d.start_time ?? 0));
  }
  return end;
}

async function main() {
  const out: string[] = [];
  const say = (...lines: string[]) => { out.push(...lines); };
  // The user: the owner on a roster in the most leagues that have a Management row (those rows are the user's own).
  const everyLeague = loadLeagues();
  const votes = new Map<string, number>();
  for (const id of loadLeagueMgmt().keys()) {
    for (const r of everyLeague.get(id)?.file.rosters ?? []) if (r.owner_id) votes.set(r.owner_id, (votes.get(r.owner_id) ?? 0) + 1);
  }
  const USER = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!USER) throw new Error("couldn't tell which owner is the user (no Management rows on disk?)");
  const leagues = [...everyLeague.values()].filter((lg) => lg.file.rosters.some((r) => r.owner_id === USER || (r.co_owners ?? []).includes(USER)));
  const txByLeague = loadTransactions();
  const directory = loadPlayers();
  const market = new Market();
  let NOW = 0;
  for (const lg of leagues) for (const t of txByLeague.get(lg.id) ?? []) NOW = Math.max(NOW, txTime(t));
  say(`# Grades v2 fit (${new Date(NOW).toISOString().slice(0, 10)})`, "", `${leagues.length} leagues the user is in; record from ${new Date(USER_START).toISOString().slice(0, 10)}.`, "");

  const startOf = (lg: LeagueHistory) => Math.max(USER_START, startupEnd(lg));
  const moves = (lg: LeagueHistory, kind: "trade" | "add", from = startOf(lg)): Tx[] => (txByLeague.get(lg.id) ?? []).filter((t) => {
    const at = txTime(t);
    if (at < from || at > NOW) return false;
    if (kind === "trade") return t.type === "trade";
    return (t.type === "waiver" || t.type === "free_agent") && Object.keys(t.adds ?? {}).length > 0;
  });

  // ── 1. Month shares ──
  const monthShare = (kind: "trade" | "add"): number[] => {
    // Team-sides (a trade counts once per team in it; an add once) a team-day, by calendar month.
    const count = new Array<number>(12).fill(0), teamDays = new Array<number>(12).fill(0);
    for (const lg of leagues) {
      const from = startOf(lg);
      for (let m = 0; m < 12; m++) {
        const lo = Math.max(from, Date.UTC(SEASON, m, 1)), hi = Math.min(NOW, Date.UTC(SEASON, m + 1, 1));
        if (hi > lo) teamDays[m] += ((hi - lo) / DAY) * lg.teams;
      }
      for (const t of moves(lg, kind, from)) count[new Date(txTime(t)).getUTCMonth()] += kind === "trade" ? t.roster_ids.length : 1;
    }
    const rate = count.map((c, m) => (teamDays[m] > 0 && !ASSUMED_MONTHS.includes(m) ? c / teamDays[m] : NaN));
    // Assumed until a full year is on record: December at a share of November (trade deadlines have passed and only
    // playoff teams still add); January to March at the June / July offseason level; April the same for three weeks
    // and May's pace for the week after the NFL draft.
    const off = mean([rate[5], rate[6]]);
    rate[11] = rate[10] * (kind === "trade" ? 0.5 : 0.6);
    rate[0] = off;
    rate[1] = off;
    rate[2] = off;
    rate[3] = 0.75 * off + 0.25 * rate[4];
    const days = rate.map((_, m) => (Date.UTC(SEASON, m + 1, 1) - Date.UTC(SEASON, m, 1)) / DAY);
    const year = sum(rate.map((r, m) => r * days[m]));
    return rate.map((r, m) => Number(((r * days[m]) / year).toFixed(4)));
  };
  const shares = { trades: monthShare("trade"), waivers: monthShare("add") };
  say("## 1. Month shares", "", "The share of a year's activity in each month (December to April are assumed: the user's record begins 2026-04-28).", "",
    ...table(["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], [
      ["Trades", ...shares.trades.map((s) => `${(s * 100).toFixed(1)}%`)],
      ["Adds", ...shares.waivers.map((s) => `${(s * 100).toFixed(1)}%`)],
    ]), "");

  // ── 2. Lineups ──
  const state = await getJson<{ season: string; season_type: string; week: number }>("https://api.sleeper.app/v1/state/nfl");
  const lastWeek = state && Number(state.season) === SEASON && state.season_type === "regular" ? state.week - 1 : 17;
  const positionOf = (id: string) => {
    const p = directory[id];
    if (!p) return /^[A-Z]{2,3}$/.test(id) ? "DEF" : null;
    return fantasySkillPosition(p.position, undefined) || null;
  };
  const marksBy = new Map<string, Array<{ week: number; mark: LineupWeekMark }>>();
  let leagueWeeks = 0;
  for (const lg of leagues) {
    const through = Math.min(lastWeek, Math.max(1, Number(lg.file.league.settings?.playoff_week_start || 15) - 1));
    const taxi = new Map(lg.file.rosters.map((r) => [Number(r.roster_id), new Set(((r as unknown as { taxi?: string[] | null }).taxi ?? []).map(String))]));
    const owner = new Map(lg.file.rosters.map((r) => [Number(r.roster_id), r.owner_id]));
    for (let week = 1; week <= through; week++) {
      const matchups = await cached<LineupWeekMatchup[]>("matchups", `${lg.id}-${week}.json`, `https://api.sleeper.app/v1/league/${lg.id}/matchups/${week}`);
      const stats = await cached<Record<string, { gp?: number; off_snp?: number } | null>>("weekstats", `${SEASON}-${week}.json`, `https://api.sleeper.app/v1/stats/nfl/regular/${SEASON}/${week}`);
      if (!matchups?.length || !stats) continue;
      leagueWeeks++;
      for (const mark of lineupWeekMarks({
        slots: lg.file.league.roster_positions ?? [], matchups, ...weekStatReads(stats, positionOf), positionOf,
        ownerOf: (rid) => owner.get(rid) ?? null, heldOut: (rid) => taxi.get(rid),
      })) {
        const key = `${lg.id}|${mark.r}`;
        if (!marksBy.has(key)) marksBy.set(key, []);
        marksBy.get(key)!.push({ week, mark });
      }
    }
  }

  // ── 3. The parts ──
  interface TeamRead { lg: LeagueHistory; rosterId: number; owner: string | null; trades: number; adds: number; weeks: number; set: number; from: number; dead: number; unset: number }
  const teams: TeamRead[] = [];
  for (const lg of leagues) {
    const trades = moves(lg, "trade"), adds = moves(lg, "add");
    for (const r of lg.file.rosters) {
      const rid = Number(r.roster_id);
      const weeks = marksBy.get(`${lg.id}|${rid}`) ?? [];
      teams.push({
        lg, rosterId: rid, owner: r.owner_id, from: startOf(lg),
        trades: trades.filter((t) => t.roster_ids.map(Number).includes(rid)).length,
        adds: adds.filter((t) => Object.values(t.adds ?? {}).map(Number).includes(rid)).length,
        weeks: weeks.length, set: weeks.filter((w) => w.mark.u === 0).length,
        dead: sum(weeks.map((w) => w.mark.d)), unset: sum(weeks.map((w) => w.mark.u)),
      });
    }
  }
  const rate = (kind: "trades" | "waivers", count: number, from: number) => count / yearShare(shares[kind], from, NOW);
  const others = teams.filter((t) => t.owner && t.owner !== USER);
  const byOwner = new Map<string, TeamRead[]>();
  for (const t of others) { if (!byOwner.has(t.owner!)) byOwner.set(t.owner!, []); byOwner.get(t.owner!)!.push(t); }
  const ownerValues = [...byOwner.entries()].map(([owner, ts]) => ({
    owner, teams: ts.length,
    trades: mean(ts.map((t) => rate("trades", t.trades, t.from))),
    waivers: mean(ts.map((t) => rate("waivers", t.adds, t.from))),
    lineups: sum(ts.map((t) => t.weeks)) >= 4 ? sum(ts.map((t) => t.set)) / sum(ts.map((t) => t.weeks)) : null,
  }));
  const leagueValues = leagues.map((lg) => {
    const ts = teams.filter((t) => t.lg === lg);
    return {
      lg, trades: mean(ts.map((t) => rate("trades", t.trades, t.from))), waivers: mean(ts.map((t) => rate("waivers", t.adds, t.from))),
      lineups: sum(ts.map((t) => t.weeks)) ? sum(ts.map((t) => t.set)) / sum(ts.map((t) => t.weeks)) : null,
      plainTrades: mean(ts.map((t) => t.trades * (365 * DAY) / (NOW - t.from))),
    };
  });
  const spread = (label: string, xs: number[], d = 1) => [label, xs.length, ...[0, 0.1, 0.25, 0.5, 0.75, 0.9, 1].map((p) => num(quantile(xs, p), d))];
  const lineupOwners = ownerValues.map((o) => o.lineups).filter((v): v is number => v != null);
  say("## 2. The spread", "", `${others.length} other teams, ${ownerValues.length} owners (${ownerValues.filter((o) => o.teams > 1).length} in more than one league with the user), ${leagueWeeks} league-weeks of lineups (through Week ${lastWeek}).`, "",
    ...table(["", "n", "min", "p10", "p25", "p50", "p75", "p90", "max"], [
      spread("Owner: trades a year", ownerValues.map((o) => o.trades)),
      spread("Owner: adds a year", ownerValues.map((o) => o.waivers)),
      spread("Owner: lineups set", lineupOwners, 3),
      spread("League: trades a team a year", leagueValues.map((l) => l.trades)),
      spread("League: the same, by plain days (the old read)", leagueValues.map((l) => l.plainTrades)),
      spread("League: adds a team a year", leagueValues.map((l) => l.waivers)),
      spread("League: lineups set", leagueValues.map((l) => l.lineups ?? NaN).filter(Number.isFinite), 3),
    ]), "",
    `Team-weeks: ${sum(others.map((t) => t.weeks))}; with a dead slot the bench could fill ${sum(others.map((t) => t.weeks - t.set))} (${num(100 * sum(others.map((t) => t.weeks - t.set)) / sum(others.map((t) => t.weeks)))}%); dead slots ${sum(others.map((t) => t.dead))}, fixable ${sum(others.map((t) => t.unset))}.`,
    `Owners who set every week: ${lineupOwners.filter((v) => v >= 1).length} of ${lineupOwners.length}; under 90%: ${lineupOwners.filter((v) => v < 0.9).length}; under 75%: ${lineupOwners.filter((v) => v < 0.75).length}.`, "");

  // ── 4. Cutlines ──
  // Lineups pile up at "every week", so quantiles can't cut them: an A is every week set, and each step down is about
  // one more week left alone in a 12-week stretch. Answers have no record yet (counted from 2026-12-01): set by hand.
  const lineupCuts: GradeCuts = { a: 0.99, b: 0.9, c: 0.8, d: 0.65 };
  const answerCuts: GradeCuts = { a: 0.9, b: 0.75, c: 0.55, d: 0.35 };
  // A league's share is an average over a dozen teams, so it never piles up: cut on the spread like the rest.
  const leagueLineupCuts = cutsOf(leagueValues.map((l) => l.lineups ?? NaN).filter(Number.isFinite), 3);
  // The user's own league cutlines (2026-12-02: A 10+, B 7.5, C 5, D 2.5 trades a team a year) were set on the old
  // read, which spread the record's days over a year as if every month were as busy. In true yearly terms the same
  // lines sit lower by the ratio of the two reads (the same for every league with the full record).
  const USER_LEAGUE_CUTS: GradeCuts = { a: 10, b: 7.5, c: 5, d: 2.5 };
  const ratio = quantile(leagueValues.map((l) => l.trades / l.plainTrades).filter(Number.isFinite), 0.5);
  const leagueTradeCuts: GradeCuts = {
    a: Number((USER_LEAGUE_CUTS.a * ratio).toFixed(1)), b: Number((USER_LEAGUE_CUTS.b * ratio).toFixed(1)),
    c: Number((USER_LEAGUE_CUTS.c * ratio).toFixed(1)), d: Number((USER_LEAGUE_CUTS.d * ratio).toFixed(1)),
  };
  const model: GradeModel = {
    fitted: new Date(NOW).toISOString().slice(0, 10),
    weights: WEIGHTS,
    monthShare: shares,
    minDays: 30, minLineupWeeks: 4, minAnswers: 3, answersFrom: "2026-12-01", sixMonthDays: 183, overallDays: 730,
    owner: {
      trades: cutsOf(ownerValues.map((o) => o.trades), 1),
      waivers: cutsOf(ownerValues.map((o) => o.waivers), 0),
      lineups: lineupCuts, answers: answerCuts,
      overall: { a: 4, b: 3, c: 2, d: 1 },
    },
    league: {
      trades: leagueTradeCuts,
      waivers: cutsOf(leagueValues.map((l) => l.waivers), 0),
      lineups: leagueLineupCuts,
      overall: { a: 4, b: 3, c: 2, d: 1 },
    },
    tradeResult: { minDays: 30, cuts: { a: 0.25, b: 0.1, c: -0.1, d: -0.25 } },
  };
  // Zero trades is an F whatever the quantile says (a tie at zero would otherwise make "none" a D).
  model.owner.trades.d = Math.max(model.owner.trades.d, 0.1);
  const ownerScore = (o: (typeof ownerValues)[number]) => gradeRead("owner", o as GradeValues, model)!.score;
  model.owner.overall = cutsOf(ownerValues.map(ownerScore), 2);
  // Leagues keep the user's shape: the same count of each letter his trade cutlines gave, on the fuller score.
  const leagueScore = (l: (typeof leagueValues)[number]) => gradeRead("league", l as GradeValues, model)!.score;
  const tradeOnly = leagueValues.map((l) => partScore(l.plainTrades, USER_LEAGUE_CUTS));
  const scores = leagueValues.map(leagueScore).sort((a, b) => b - a);
  const countAtLeast = (cut: number) => tradeOnly.filter((s) => s >= cut).length;
  const cutAfter = (n: number, fallback: number) => (n <= 0 ? 5 : n >= scores.length ? 0 : Number(((scores[n - 1] + scores[n]) / 2).toFixed(2)) || fallback);
  model.league.overall = { a: cutAfter(countAtLeast(4), 4), b: cutAfter(countAtLeast(3), 3), c: cutAfter(countAtLeast(2), 2), d: cutAfter(countAtLeast(1), 1) };

  say("## 3. Cutlines", "", ...table(["", "A", "B", "C", "D", "letters on the spread"], [
    ["Owner: trades a year", model.owner.trades.a, model.owner.trades.b, model.owner.trades.c, model.owner.trades.d, letters(ownerValues.map((o) => o.trades), model.owner.trades)],
    ["Owner: adds a year", model.owner.waivers.a, model.owner.waivers.b, model.owner.waivers.c, model.owner.waivers.d, letters(ownerValues.map((o) => o.waivers), model.owner.waivers)],
    ["Owner: lineups set", lineupCuts.a, lineupCuts.b, lineupCuts.c, lineupCuts.d, letters(lineupOwners, lineupCuts)],
    ["Owner: the grade (score)", model.owner.overall.a, model.owner.overall.b, model.owner.overall.c, model.owner.overall.d, letters(ownerValues.map(ownerScore), model.owner.overall)],
    ["Owner: the old grade (trades only: 8.5 / 4.3 / 2.8)", 8.5, 4.3, 2.8, ">0", letters(ownerValues.map((o) => o.trades), { a: 8.5, b: 4.3, c: 2.8, d: 0.01 })],
    [`League: trades a team a year (the user's lines × ${num(ratio, 2)})`, leagueTradeCuts.a, leagueTradeCuts.b, leagueTradeCuts.c, leagueTradeCuts.d, letters(leagueValues.map((l) => l.trades), leagueTradeCuts)],
    ["League: the old read (plain days, the user's lines)", 10, 7.5, 5, 2.5, letters(leagueValues.map((l) => l.plainTrades), USER_LEAGUE_CUTS)],
    ["League: adds a team a year", model.league.waivers.a, model.league.waivers.b, model.league.waivers.c, model.league.waivers.d, letters(leagueValues.map((l) => l.waivers), model.league.waivers)],
    ["League: lineups set", leagueLineupCuts.a, leagueLineupCuts.b, leagueLineupCuts.c, leagueLineupCuts.d, letters(leagueValues.map((l) => l.lineups ?? NaN).filter(Number.isFinite), leagueLineupCuts)],
    ["League: the grade (score)", model.league.overall.a, model.league.overall.b, model.league.overall.c, model.league.overall.d, letters(leagueValues.map(leagueScore), model.league.overall)],
  ]), "");

  // How far the fuller grade moves an owner from a trades-only letter.
  const idx = { A: 4, B: 3, C: 2, D: 1, F: 0 } as const;
  let same = 0, one = 0, more = 0;
  for (const o of ownerValues) {
    const full = gradeRead("owner", o as GradeValues, model)!.grade;
    const t = gradeRead("owner", { trades: o.trades }, { ...model, owner: { ...model.owner, overall: { a: 4, b: 3, c: 2, d: 1 } } })!.grade;
    const gap = Math.abs(idx[full] - idx[t]);
    if (gap === 0) same++; else if (gap === 1) one++; else more++;
  }
  say(`Next to a trades-only letter on the same cutlines, the full grade is the same for ${same} owners, one letter away for ${one}, further for ${more}.`, "");
  say("### Leagues", "", ...table(["League", "Trades", "Adds", "Lineups", "Score", "Grade", "Trades only (old)"],
    leagueValues.map((l) => ({ l, r: gradeRead("league", l as GradeValues, model)! })).sort((x, y) => y.r.score - x.r.score).map(({ l, r }) => [
      l.lg.file.league.name, num(l.trades), num(l.waivers, 0), l.lineups == null ? "–" : `${num(l.lineups * 100, 0)}%`, num(r.score, 2), r.grade,
      `${num(l.plainTrades)} ${letters([l.plainTrades], USER_LEAGUE_CUTS).match(/([A-F]) 1/)?.[1] ?? ""}`,
    ])), "");

  // ── 5. Trade results ──
  const k = VALUE_ENGINE_MODEL.packageK;
  const band = (slot: number, n: number) => (slot <= Math.ceil(n / 3) ? "early" : slot <= Math.ceil((2 * n) / 3) ? "mid" : "late") as "early" | "mid" | "late";
  const edges: Array<{ owner: string; at: number; edge: number }> = [];
  for (const lg of leagues) {
    const ownerOf = new Map(lg.file.rosters.map((r) => [Number(r.roster_id), r.owner_id]));
    for (const t of moves(lg, "trade")) {
      const at = txTime(t);
      if (NOW - at < 30 * DAY || t.roster_ids.length !== 2) continue;
      const got = new Map<number, number[]>(t.roster_ids.map((r) => [Number(r), []]));
      for (const [pid, to] of Object.entries(t.adds ?? {})) got.get(Number(to))?.push(market.dyn(pid, NOW));
      for (const p of t.draft_picks ?? []) {
        // A pick already used is priced as the same round of the next class (the trade is judged, not the pick made).
        const season = Number(p.season) <= SEASON ? SEASON + 1 : Number(p.season);
        const slot = Number(String((p as unknown as { slot?: string }).slot ?? "").split(".")[1]);
        got.get(Number(p.owner_id))?.push(market.pick(season, Number(p.round), NOW, Number.isFinite(slot) && slot > 0 ? { band: band(slot, lg.teams) } : {}));
      }
      const [r1, r2] = t.roster_ids.map(Number);
      const v1 = packageValue(got.get(r1) ?? [], k), v2 = packageValue(got.get(r2) ?? [], k);
      const big = Math.max(v1, v2);
      if (big < 500) continue;
      for (const [rid, mine, theirs] of [[r1, v1, v2], [r2, v2, v1]] as const) {
        const owner = ownerOf.get(rid);
        if (owner) edges.push({ owner, at, edge: (mine - theirs) / big });
      }
    }
  }
  const e = edges.map((x) => x.edge);
  const byO = new Map<string, Array<{ at: number; edge: number }>>();
  for (const x of edges) { if (!byO.has(x.owner)) byO.set(x.owner, []); byO.get(x.owner)!.push(x); }
  const halves = [...byO.values()].filter((xs) => xs.length >= 6).map((xs) => {
    const s = [...xs].sort((a, b) => a.at - b.at), mid = Math.floor(s.length / 2);
    return [mean(s.slice(0, mid).map((x) => x.edge)), mean(s.slice(mid).map((x) => x.edge))];
  });
  // Odd-against-even trades: the same question without the calendar in it.
  const oddEven = [...byO.values()].filter((xs) => xs.length >= 6).map((xs) => {
    const s = [...xs].sort((a, b) => a.at - b.at);
    return [mean(s.filter((_, i) => i % 2 === 0).map((x) => x.edge)), mean(s.filter((_, i) => i % 2 === 1).map((x) => x.edge))];
  });
  const winners = e.filter((x) => x > 0);
  model.tradeResult.cuts = {
    a: Number(quantile(winners, 0.6).toFixed(2)), b: Number(quantile(winners, 0.2).toFixed(2)),
    c: -Number(quantile(winners, 0.2).toFixed(2)), d: -Number(quantile(winners, 0.6).toFixed(2)),
  };
  say("## 4. Trade results", "", `${edges.length / 2} two-team trades 30+ days old, at today's values (package value, k = ${k}).`, "",
    ...table(["", "p10", "p25", "p50", "p75", "p90"], [["Edge of the side that came out ahead", ...[0.1, 0.25, 0.5, 0.75, 0.9].map((p) => num(quantile(winners, p), 2))]]), "",
    `Letters by edge: A ${model.tradeResult.cuts.a}+, B ${model.tradeResult.cuts.b}+, C between, D under ${model.tradeResult.cuts.c}, F under ${model.tradeResult.cuts.d}: ${letters(e, model.tradeResult.cuts)}.`,
    `Does it repeat? Owners with 6+ graded trades: ${halves.length}. First half against second half of each owner's trades: r = ${num(pearson(halves.map((h) => h[0]), halves.map((h) => h[1])), 2)}; odd against even: r = ${num(pearson(oddEven.map((h) => h[0]), oddEven.map((h) => h[1])), 2)}.`, "");

  fs.writeFileSync(OUT_JSON, JSON.stringify(model, null, 2) + "\n");
  fs.mkdirSync(path.dirname(OUT_MD), { recursive: true });
  fs.writeFileSync(OUT_MD, out.join("\n") + "\n");
  console.log(out.join("\n"));
}

main().catch((err) => { console.error(err); process.exit(1); });
