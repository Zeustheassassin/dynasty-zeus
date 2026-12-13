// ============================================================
// One-off: fill player_value_history's days before its first saved row from
// FantasyCalc's own daily history (competitor sweep W3, 2026-12-12), so the
// player card's Value over time line starts in January, not September.
// ============================================================
//   npx jiti scripts/model/backfill-value-history.ts            (dry run: counts, the check, nothing written)
//   npx jiti scripts/model/backfill-value-history.ts --write    (inserts; never changes or removes a row)
//
// Reads what fetch-fantasycalc-history.ts saved (.model-data/fantasycalc/<year>/,
// 12-team Superflex PPR dynasty: the cron's own format). FantasyCalc's value
// for day D sits closest to the cron's row for day D + 1 (the cron saves at
// 08:00 UTC): on the 397 players both hold from 2026-09-22 to 12-01, players
// worth 1,000+, the median gap is 1.3% a day shifted against 2.6% unshifted,
// under the 2.2% a player's value moves from one day to the next. So each
// day is saved one day on, and only before the table's first row: the
// cron's own rows always win (ON CONFLICT DO NOTHING).
//
// What it can't give: a player who left FantasyCalc's list before the files
// were saved has no history there (only players on the list that day), and
// FantasyCalc's endpoint starts each year on January 1. computed_at is the
// time of the insert, so these rows can be told from the cron's (whose
// computed_at is their own day) with
//   select count(*) from player_value_history where computed_at::date > snapshot_date + 1;
// Writes go through psql with SUPABASE_DB_URL from .env.local (never printed).
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { dbUrl, queryJson, MODEL_DATA } from "./history";

const args = process.argv.slice(2);
const write = args.includes("--write");
const yearArg = args.find((a) => /^--year=\d{4}$/.test(a));
const year = yearArg ? Number(yearArg.slice(7)) : 2026;
const dir = path.join(MODEL_DATA, "fantasycalc", String(year));

interface FcIndex { fetchedAt: string; assets: Array<{ id: number; name: string; pos: string; sleeperId: string | null }> }
interface FcFile { historicalValues?: Array<{ date: string; value: number }> }

const DAY = 86_400_000;
/** FantasyCalc's MM/DD/YYYY, one day on, as YYYY-MM-DD. Null for a date outside the year's files: FantasyCalc's
 *  history holds a few broken ones ("10/03/1970", "06/00/0000": 38 of them on the 2026 files). */
const tableDate = (fc: string): string | null => {
  const [m, d, y] = fc.split("/").map(Number);
  if (y !== year || !(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCMonth() !== m - 1) return null;
  return new Date(t.getTime() + DAY).toISOString().slice(0, 10);
};

function main() {
  const index = JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8")) as FcIndex;
  const url = dbUrl();
  const [live] = queryJson<{ first: string; days: number; rows: number }>(url,
    "select json_agg(t) from (select min(snapshot_date)::text as first, count(distinct snapshot_date)::int as days, count(*)::int as rows from player_value_history) t");
  if (!live?.first) throw new Error("player_value_history is empty: nothing to line up against");
  const saved = new Map<string, Map<string, number>>();
  for (const r of queryJson<{ p: string; d: string; v: number }>(url,
    "select json_agg(json_build_object('p', player_id, 'd', snapshot_date::text, 'v', value)) from player_value_history")) {
    if (!saved.has(r.p)) saved.set(r.p, new Map());
    saved.get(r.p)!.set(r.d, r.v);
  }

  const rows: string[] = [];
  const gaps: number[] = [];
  let players = 0;
  let firstDate = "9999";
  let lastDate = "";
  for (const a of index.assets) {
    if (a.pos === "PICK" || !a.sleeperId) continue;
    const file = path.join(dir, `${a.id}.json`);
    if (!fs.existsSync(file)) continue;
    const hist = (JSON.parse(fs.readFileSync(file, "utf8")) as FcFile).historicalValues ?? [];
    let any = false;
    const seen = new Set<string>();
    for (const h of hist) {
      const d = tableDate(h.date);
      const v = Math.round(h.value);
      if (d == null || !(v > 0) || seen.has(d)) continue;
      seen.add(d);
      const have = saved.get(a.sleeperId)?.get(d);
      if (have != null && have >= 1000) gaps.push(Math.abs(have - v) / have);
      if (d >= live.first) continue;
      rows.push(`${a.sleeperId},${d},${v}`);
      any = true;
      if (d < firstDate) firstDate = d;
      if (d > lastDate) lastDate = d;
    }
    if (any) players++;
  }
  gaps.sort((x, y) => x - y);
  const q = (p: number) => (gaps.length ? `${(gaps[Math.floor(p * (gaps.length - 1))] * 100).toFixed(2)}%` : "—");

  console.log(`FantasyCalc files: ${dir} (saved ${index.fetchedAt})`);
  console.log(`Table now: first row ${live.first}, ${live.days} days, ${live.rows.toLocaleString()} rows`);
  console.log(`Check where both have a day (players worth 1,000+): ${gaps.length.toLocaleString()} pairs, gap median ${q(0.5)}, 90th ${q(0.9)}, 99th ${q(0.99)}`);
  console.log(`To add: ${rows.length.toLocaleString()} rows, ${players} players, ${firstDate} to ${lastDate}`);
  if (!write) { console.log("Dry run: nothing written (--write to insert)."); return; }
  if (!rows.length) { console.log("Nothing to add."); return; }

  const csv = path.join(MODEL_DATA, "backfill-value-history.csv");
  fs.writeFileSync(csv, rows.join("\n") + "\n");
  const sql = [
    "\\set ON_ERROR_STOP 1",
    "begin;",
    "create temp table fc_backfill (player_id text, snapshot_date date, value integer) on commit drop;",
    `\\copy fc_backfill from '${csv.replace(/\\/g, "/")}' csv`,
    "with ins as (insert into public.player_value_history (player_id, snapshot_date, value, computed_at) select player_id, snapshot_date, value, now() from fc_backfill on conflict (player_id, snapshot_date) do nothing returning 1) select count(*) as inserted from ins;",
    "commit;",
  ].join("\n");
  const sqlFile = path.join(MODEL_DATA, "backfill-value-history.sql");
  fs.writeFileSync(sqlFile, sql);
  const res = spawnSync("psql", [url, "-X", "-q", "-At", "-f", sqlFile], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`psql failed: ${(res.stderr || "").replace(url, "<db>").slice(0, 500)}`);
  console.log(`Inserted: ${res.stdout.trim().split("\n").filter(Boolean).pop()}`);
}

main();
