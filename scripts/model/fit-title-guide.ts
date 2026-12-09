// ============================================================
// Offline: the title-odds guide's numbers (lib/helpers/valueEngine/
// titleGuide.ts), fitted on the Simulator (2026-12-08).
// ============================================================
//   npx jiti scripts/model/fit-title-guide.ts [--no-ship]
//
// Reads every run scripts/model/title-guide-measure.ts has kept
// (.model-data/title-guide/observations*.json: the season under way, the
// offseason picture, and the Simulator set back to earlier weeks): one-for-one
// swaps between two teams of a league, with the Simulator's title odds,
// playoff odds and lineup strength for both teams before and after.
//
// Fitted on the Simulator's OWN change in lineup points (its `lineupScore`, a
// share of the league's average), so the curve is fitted with nothing else in
// the way: how the engine's change differs from the Simulator's is another
// matter (the measure script's report).
//   kappa    playoff log-odds per share of lineup, `one` × weeks left ^
//            `power`: least squares on the Simulator's playoff odds after
//            the swap, teams not already in or out.
//   bracket  the bracket beta `a` + `b` × ln(1 ÷ bracket chance), and `seed`
//            (what the regular-season weeks left add to the bracket chance
//            itself: a better seed, a bye; × √weeks left): least squares on
//            the Simulator's title odds after the swap, with the kappa
//            above.
// Writes lib/helpers/valueEngine/models/titleGuide.json and a report to
// .model-data/backtest/title-guide-fit.md.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { DIRECTION_MODEL } from "../../lib/helpers/direction/leagueDirection";
import { kappaAt, playoffOddsAfter, titleOddsAfter, type TitleGuideModel, type TitleGuideTeam } from "../../lib/helpers/valueEngine/titleGuide";
import { BACKTEST_DIR, MODEL_DATA } from "./history";

const noShip = process.argv.includes("--no-ship");
const DIR = path.join(MODEL_DATA, "title-guide");
/** The bracket chance is never read under this (a + b × ln(1 ÷ chance) has no end as the chance goes to nothing). */
const FLOOR = 0.02;

interface TeamObs { rosterId: number; mine: boolean; name: string; title: number; playoff: number; bye: number; lineupScore: number; sd: number }
interface SideObs { rosterId: number; title: number; playoff: number; lineupScore: number }
interface LeagueObs { id: string; name: string; teams: TeamObs[]; currentWeek: number; regularSeasonWeeks: number; trades: { a: SideObs; b: SideObs }[] }
interface Kept { at: string; offseason: boolean; rewind?: number | null; trials: number; leagues: LeagueObs[] }

/** One team's side of one swap. */
interface Row {
  run: string; league: LeagueObs; weeks: number; team: TeamObs; side: SideObs;
  /** Both teams' change in lineup points, as shares of the league's average lineup, by roster. */
  shares: Map<number, number>;
}

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : NaN);
const num = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : "–");
const table = (headers: string[], rows: Array<Array<string | number>>): string[] => [
  `| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`),
];
const search = (lo: number, hi: number, loss: (x: number) => number): number => {
  for (let it = 0; it < 45; it++) {
    const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3;
    if (loss(a) < loss(b)) hi = b; else lo = a;
  }
  return (lo + hi) / 2;
};

// ── The kept runs ────────────────────────────────────────────

const files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => /^observations.*\.json$/.test(f)).sort() : [];
if (!files.length) throw new Error(`${DIR}: nothing kept. Run npx jiti scripts/model/title-guide-measure.ts first.`);
const rows: Row[] = [];
const runs: { name: string; at: string; leagues: number; sides: number }[] = [];
for (const f of files) {
  const kept = JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8")) as Kept;
  const name = kept.offseason ? "Before the season" : kept.rewind != null ? `Set back to week ${kept.rewind}` : "The season under way";
  let sides = 0;
  for (const league of kept.leagues) {
    const weeks = league.currentWeek > 0 ? Math.max(0, league.regularSeasonWeeks - league.currentWeek + 1) : league.regularSeasonWeeks;
    const avg = mean(league.teams.map((t) => t.lineupScore).filter((x) => x > 0));
    const byId = new Map(league.teams.map((t) => [t.rosterId, t]));
    for (const trade of league.trades) {
      const shares = new Map<number, number>();
      for (const s of [trade.a, trade.b]) { const t = byId.get(s.rosterId); if (t) shares.set(s.rosterId, (s.lineupScore - t.lineupScore) / avg); }
      for (const side of [trade.a, trade.b]) {
        const team = byId.get(side.rosterId);
        if (!team) continue;
        rows.push({ run: name, league, weeks, team, side, shares });
        sides++;
      }
    }
  }
  runs.push({ name, at: kept.at, leagues: kept.leagues.length, sides });
}
console.log(runs.map((r) => `${r.name}: ${r.leagues} leagues, ${r.sides} sides`).join("; "));

// ── The losses ───────────────────────────────────────────────

const open = (r: Row) => r.team.playoff > 0.5 && r.team.playoff < 99.5;
const playoffLoss = (list: readonly Row[], kappaOf: (r: Row) => number) =>
  list.reduce((s, r) => s + (playoffOddsAfter(r.team.playoff, kappaOf(r) * (r.shares.get(r.side.rosterId) ?? 0)) - r.side.playoff) ** 2, 0);
const teamsOf = (r: Row): TitleGuideTeam[] => r.league.teams.map((t) => {
  const share = r.shares.get(t.rosterId) ?? 0;
  return { id: t.rosterId, title: t.title, playoff: t.playoff, regular: share, bracket: share };
});
const titleLoss = (list: readonly Row[], model: TitleGuideModel) =>
  list.reduce((s, r) => s + ((titleOddsAfter(teamsOf(r), r.weeks, model).get(r.side.rosterId) ?? 0) - r.side.title) ** 2, 0);
/** The guide as it was: one beta for every team. */
const oneBetaLoss = (list: readonly Row[], beta: number) => list.reduce((s, r) => {
  let total = 0, mine = 0, before = 0;
  for (const t of r.league.teams) {
    const v = t.title * Math.exp(beta * (r.shares.get(t.rosterId) ?? 0));
    total += v; before += t.title;
    if (t.rosterId === r.side.rosterId) mine = v;
  }
  return s + ((total > 0 ? (before * mine) / total : 0) - r.side.title) ** 2;
}, 0);
const off = (loss: number, n: number) => num(Math.sqrt(loss / Math.max(1, n)));

// ── kappa ────────────────────────────────────────────────────

const openRows = rows.filter(open);
const weeksSeen = [...new Set(rows.map((r) => r.weeks))].sort((a, b) => a - b);
const kappaByWeeks = weeksSeen.map((w) => {
  const list = openRows.filter((r) => r.weeks === w);
  const kappa = list.length >= 20 ? search(0, 120, (x) => playoffLoss(list, () => x)) : NaN;
  return { w, n: list.length, kappa, at: Number.isFinite(kappa) ? playoffLoss(list, () => kappa) : NaN, none: playoffLoss(list, () => 0) };
});
let kappa = { one: 0, power: 0, loss: Infinity };
for (let power = 0; power <= 1.5001; power += 0.05) {
  const one = search(0, 120, (x) => playoffLoss(openRows, (r) => x * Math.pow(r.weeks, power)));
  const loss = playoffLoss(openRows, (r) => one * Math.pow(r.weeks, power));
  if (loss < kappa.loss) kappa = { one, power, loss };
}
console.log(`kappa: ${num(kappa.one)} × weeks ^ ${num(kappa.power)} (by weeks left: ${kappaByWeeks.map((k) => `${k.w}: ${num(k.kappa, 1)}`).join(", ")})`);

// ── The bracket ──────────────────────────────────────────────

const modelAt = (a: number, b: number, seed = 0): TitleGuideModel => ({ builtAt: "", kappa: { one: kappa.one, power: kappa.power }, bracket: { a, b, floor: FLOOR }, seed });
/** `seeds`: the seeding numbers tried (one of them: the bracket alone at that seeding). */
const fitBracket = (list: readonly Row[], seeds: readonly number[]) => {
  const flat = search(0, 30, (x) => titleLoss(list, modelAt(x, 0)));
  let best = { a: flat, b: 0, seed: 0, loss: titleLoss(list, modelAt(flat, 0)) };
  for (const seed of seeds) {
    for (let b = 0; b <= 5.0001; b += 0.25) {
      const a = search(-10, 30, (x) => titleLoss(list, modelAt(x, b, seed)));
      const loss = titleLoss(list, modelAt(a, b, seed));
      if (loss < best.loss) best = { a, b, seed, loss };
    }
  }
  return { flat, flatLoss: titleLoss(list, modelAt(flat, 0)), ...best };
};
const SEEDS = Array.from({ length: 13 }, (_, i) => i * 0.25);
const noSeed = fitBracket(rows, [0]);
const bracket = fitBracket(rows, SEEDS);
console.log(`bracket beta: ${num(bracket.a)} + ${num(bracket.b)} × ln(1 ÷ chance), seeding ${num(bracket.seed)} × √weeks (without seeding: ${num(noSeed.a)} + ${num(noSeed.b)}; one number: ${num(bracket.flat)})`);

const model: TitleGuideModel = {
  builtAt: new Date().toISOString().slice(0, 10),
  kappa: { one: Math.round(kappa.one * 100) / 100, power: Math.round(kappa.power * 100) / 100 },
  bracket: { a: Math.round(bracket.a * 100) / 100, b: Math.round(bracket.b * 100) / 100, floor: FLOOR },
  seed: bracket.seed,
  notes: {
    runs: runs.map((r) => `${r.name}: ${r.leagues} leagues, ${r.sides} sides (${r.at.slice(0, 10)})`),
    fittedOn: "the Simulator's own change in lineup points (scripts/model/title-guide-measure.ts, fit-title-guide.ts)",
    kappaByWeeksLeft: Object.fromEntries(kappaByWeeks.filter((k) => Number.isFinite(k.kappa)).map((k) => [k.w, Math.round(k.kappa * 10) / 10])),
  },
};

// ── Report ───────────────────────────────────────────────────

const beta0 = DIRECTION_MODEL.beta.now;
const out: string[] = [
  "# The title-odds guide: the fitted numbers", "",
  `Built ${model.builtAt} from ${rows.length} team sides of one-for-one swaps: ${runs.map((r) => `${r.name.toLowerCase()} (${r.leagues} leagues, ${r.sides} sides)`).join("; ")}. Everything is on the Simulator's own change in lineup points.`, "",
  "## Playoff odds", "",
  `kappa = **${model.kappa.one} × (regular-season weeks left) ^ ${model.kappa.power}**: the playoff log-odds a team gains per share of the league's average lineup. Fitted on ${openRows.length} sides of teams not already in or out.`, "",
  ...table(["Regular-season weeks left", "Sides still open", "Its own kappa", "The curve's kappa", "Playoff odds off at its own", "…at the curve's", "…with no change at all"],
    kappaByWeeks.map((k) => {
      const list = openRows.filter((r) => r.weeks === k.w);
      const curve = kappaAt(k.w, model);
      return [k.w, k.n, num(k.kappa, 1), num(curve, 1), off(k.at, k.n), off(playoffLoss(list, () => curve), k.n), off(k.none, k.n)];
    })), "",
  "## The bracket", "",
  `Bracket beta = **${model.bracket.a} + ${model.bracket.b} × ln(1 ÷ the team's bracket chance)** (the chance never read under ${FLOOR * 100}%), on the change in the fantasy-playoff weeks. Seeding = **${model.seed} × √(regular-season weeks left)**, on the change over those weeks: what they add to the bracket chance itself (a better seed, a bye). Without the seeding the bracket beta would be ${num(noSeed.a)} + ${num(noSeed.b)} × ln(1 ÷ chance); as one number ${num(bracket.flat)}.`, "",
  "## Title odds after the swap, off by (points, root mean square)", "",
  ...table(["Run", "Sides", `The guide as it was (one beta ${beta0})`, "One beta at its best for the run", "Two parts, one bracket number", "Two parts, no seeding", "Two parts as fitted", "Two parts, the bracket fitted on this run alone (seeding as fitted)"],
    [...runs.map((r) => r.name), "Every run"].map((name) => {
      const list = name === "Every run" ? rows : rows.filter((r) => r.run === name);
      const best = search(0, 40, (x) => oneBetaLoss(list, x));
      const own = fitBracket(list, [bracket.seed]);
      return [name, list.length, off(oneBetaLoss(list, beta0), list.length), `${off(oneBetaLoss(list, best), list.length)} (beta ${num(best, 1)})`,
        off(titleLoss(list, modelAt(bracket.flat, 0)), list.length), off(titleLoss(list, modelAt(noSeed.a, noSeed.b)), list.length), off(titleLoss(list, model), list.length), `${off(own.loss, list.length)} (${num(own.a)} + ${num(own.b)})`];
    })), "",
  "By where the team stands (every run):", "",
  ...table(["Teams", "Sides", "The guide as it was", "Two parts as fitted", "Mean size of the Simulator's change"],
    ([
      ["Playoff odds under 5%", (r: Row) => r.team.playoff < 5],
      ["Playoff odds 5–50%", (r: Row) => r.team.playoff >= 5 && r.team.playoff < 50],
      ["Playoff odds 50–95%", (r: Row) => r.team.playoff >= 50 && r.team.playoff < 95],
      ["Playoff odds 95%+, bye odds under 50%", (r: Row) => r.team.playoff >= 95 && r.team.bye < 50],
      ["Playoff odds 95%+, bye odds 50%+", (r: Row) => r.team.playoff >= 95 && r.team.bye >= 50],
      ["Title odds 10%+", (r: Row) => r.team.title >= 10],
      ["Title odds 25%+", (r: Row) => r.team.title >= 25],
      ["My teams", (r: Row) => r.team.mine],
    ] as [string, (r: Row) => boolean][]).map(([label, test]) => {
      const list = rows.filter(test);
      return [label, list.length, off(oneBetaLoss(list, beta0), list.length), off(titleLoss(list, model), list.length), num(mean(list.map((r) => Math.abs(r.side.title - r.team.title))))];
    })), "",
];
fs.mkdirSync(BACKTEST_DIR, { recursive: true });
const report = path.join(BACKTEST_DIR, "title-guide-fit.md");
fs.writeFileSync(report, out.join("\n"));
console.log(out.join("\n"));
console.log(`report: ${report}`);

if (!noShip) {
  const file = path.resolve(__dirname, "../../lib/helpers/valueEngine/models/titleGuide.json");
  fs.writeFileSync(file, JSON.stringify(model, null, 2) + "\n");
  console.log(`wrote ${file}`);
}
