// ============================================================
// Model vs consensus outliers, the season's tally for the February refit
// (2026-12-09). Nothing is written to the database: the graded weeks
// (projection_week_grades) are read from Supabase read-only (psql,
// SUPABASE_DB_URL in .env.local) and tallied by the code the Projections
// Hub's Outliers tab runs (lib/projections/outliers.ts).
//
//   npx jiti scripts/model/outliers-report.ts [--season=2026] [--weeks=13-17] [--list]
//
//   --weeks  only these graded weeks (default: every graded week)
//   --list   also print every graded outlier, the widest gaps first
//
// Prints the live weeks (the model saved before the games: the record) and
// the whole season (the weeks before it went live read on the retro line,
// which knew who played), each by which way the model leaned, for the top
// players and by position, then week by week. Also kept as
// .model-data/backtest/outliers.md.
//
// How to read it at the refit: "landed" is where the real points fell between
// the two lines (0% = on the model's line, 100% = on the consensus's), with
// its standard error. A group that reads "consensus" (20+ graded, two
// standard errors past halfway) is one where the model's level was off: the
// "level" column is the real points ÷ the model's line, the size of a level
// fix in the player layer for that group.
// ============================================================
import fs from "node:fs";
import path from "node:path";
import { outlierGroups, seasonOutliers, tallyOutliers, OUTLIER_GAP, type Outlier, type OutlierTally, type OutlierWeek } from "../../lib/projections/outliers";
import type { WeekGrade } from "../../lib/projections/hubRows";
import { BACKTEST_DIR, dbUrl, queryJson } from "./history";

const args = process.argv.slice(2);
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const season = Number(flag("season") ?? (new Date().getUTCMonth() >= 2 ? new Date().getUTCFullYear() : new Date().getUTCFullYear() - 1));
const [weekFrom, weekTo] = (flag("weeks") ?? "1-18").split("-").map(Number);
const list = args.includes("--list");

const f1 = (x: number) => x.toFixed(1);
const pct = (x: number | null) => (x == null ? "–" : `${Math.round(100 * x)}%`);
const landed = (t: OutlierTally) => (t.toward == null ? "–" : `${pct(t.toward)}${t.towardSe == null ? "" : ` ±${Math.round(100 * t.towardSe)}`}`);
const READ = { model: "model", consensus: "consensus", open: "too few to say" } as const;

function table(head: string[], rows: string[][]): string {
  return [`| ${head.join(" | ")} |`, `|${head.map(() => " --- ").join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
}

const tallyCells = (t: OutlierTally) => [
  String(t.n), `${t.modelCloser}–${t.consensusCloser}${t.ties ? `–${t.ties}` : ""}`, f1(t.modelMiss), f1(t.consensusMiss),
  f1(t.model), f1(t.consensus), f1(t.actual), landed(t), t.model > 0 && t.n ? (t.actual / t.model).toFixed(2) : "–", READ[t.read],
];
const TALLY_HEAD = ["graded", "model–consensus closer", "model miss", "consensus miss", "model line", "consensus line", "real", "landed", "level", "nearer"];

function section(title: string, weeks: readonly OutlierWeek[]): string {
  const rows = weeks.flatMap((w) => w.outliers);
  if (rows.length === 0) return `## ${title}\n\nNo graded outliers.\n`;
  const groups = outlierGroups(rows);
  const out = [
    `## ${title}`, "",
    `${weeks.length} week${weeks.length === 1 ? "" : "s"} (${weeks.map((w) => w.week).join(", ")}), ${rows.length} outliers, ${groups[0].tally.sat} of them didn't play.`, "",
    table(["group", ...TALLY_HEAD], groups.map((g) => [g.label, ...tallyCells(g.tally)])), "",
    table(["week", "line", ...TALLY_HEAD], weeks.map((w) => [String(w.week), w.kind, ...tallyCells(tallyOutliers(w.outliers))])), "",
  ];
  return out.join("\n");
}

function listing(rows: readonly Outlier[]): string {
  const sorted = [...rows].sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap));
  return table(["week", "player", "pos", "top", "model", "consensus", "gap", "real", "closer"], sorted.map((o) => [
    String(o.week), o.name, o.pos, o.top ? "yes" : "", f1(o.model), f1(o.consensus), `${o.gap > 0 ? "+" : ""}${f1(o.gap)}`,
    o.grade?.played ? f1(o.grade.actual) : "didn't play", o.grade?.closer ?? "",
  ]));
}

function main() {
  const grades = queryJson<WeekGrade>(dbUrl(), `select coalesce(json_agg(g order by g.week), '[]') from (select week, rows from projection_week_grades where season = ${season} and week between ${weekFrom} and ${weekTo ?? weekFrom}) g`);
  const weeks = seasonOutliers(grades);
  const live = weeks.filter((w) => w.kind === "live");
  const report = [
    `# Model vs consensus outliers, ${season}`, "",
    `An outlier: both project him and the two lines sit ${OUTLIER_GAP}+ points apart (PPR, TE +0.5). Graded on the players who played. Landed: 0% = the real points on the model's line, 100% = on the consensus's.`, "",
    section("Live weeks (the model saved before the games)", live),
    section("Whole season (retro line before the model went live: it knew who played)", weeks),
    ...(list ? ["## Every graded outlier", "", listing(weeks.flatMap((w) => w.outliers)), ""] : []),
  ].join("\n");
  console.log(report);
  fs.mkdirSync(BACKTEST_DIR, { recursive: true });
  const file = path.join(BACKTEST_DIR, "outliers.md");
  fs.writeFileSync(file, report);
  console.log(`kept as ${file}`);
}

main();
