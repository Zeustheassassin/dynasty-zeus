// ============================================================
// Offline: the KeepTradeCut id of every player and rookie pick KeepTradeCut
// lists today, by Sleeper id, so the app can open KeepTradeCut's own trade
// calculator with an offer filled in (competitor sweep W4, 2026-12-12).
// ============================================================
//   npx jiti scripts/model/build-ktc-ids.ts [--write]
//
// Ids only: no KeepTradeCut value is read into or kept in the app (its terms
// forbid reproducing them). Two sources:
//   * DynastyProcess's id table (db_playerids.csv, weekly), which carries a
//     ktc_id beside sleeper_id for most players but not all (12/12: none for
//     Marvin Harrison Jr., J.J. McCarthy or Josh Downs);
//   * the KeepTradeCut pages fetch-keeptradecut-history.ts saved to
//     .model-data/keeptradecut/ (name, position, birthday, id), matched to the
//     table's Sleeper ids by name and position, the birthday breaking a tie
//     and refusing a pair a day or more apart.
// Kept: the players and picks (Early / Mid / Late, rounds 1–4) on its ranking
// pages when the list was last read (index.json `current`), and any whose
// saved history runs to within LISTED_DAYS of the newest day on file (the
// ranking pages show only the top 500; the calculator holds more). A page a
// --relist didn't read again keeps its old last day, hence the window.
//
// Rerun after fetch-keeptradecut-history.ts --relist (a new class has pages
// from about its NFL draft); the table is lib/helpers/outsideCalcs/ktcIds.json.
// A player missing from it is left out of the link and named beside it.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { PLAYER_IDS_CSV_URL, parseCsv } from "../../lib/nflContracts";
import { loadKtcBook, nameKey, KTC_DIR, KTC_START } from "./ktcData";

const write = process.argv.includes("--write");
const OUT = path.join(process.cwd(), "lib", "helpers", "outsideCalcs", "ktcIds.json");
const DAY = 86_400_000;
const LISTED_DAYS = 60;

interface DpRow { sleeper: string; ktc: number | null; name: string; pos: string; born: number | null }

async function main() {
  const book = loadKtcBook();
  if (book.players.length === 0) throw new Error("No KeepTradeCut pages on file: run fetch-keeptradecut-history.ts first.");
  const lastDay = book.days - 1;
  const asOf = new Date(KTC_START + lastDay * DAY).toISOString().slice(0, 10);
  const indexFile = path.join(KTC_DIR, "index.json");
  const current = new Set<number>(fs.existsSync(indexFile)
    ? (JSON.parse(fs.readFileSync(indexFile, "utf8")) as { entries: { id: number; current?: boolean }[] }).entries.filter((e) => e.current).map((e) => e.id)
    : []);
  const isListed = (k: { id: number; last: number }) => current.has(k.id) || k.last >= lastDay - LISTED_DAYS;
  const listed = book.players.filter(isListed);

  const res = await fetch(PLAYER_IDS_CSV_URL, { headers: { "User-Agent": "id-crosswalk-reader/1.0" } });
  if (!res.ok) throw new Error(`db_playerids.csv answered ${res.status}`);
  const rows = parseCsv(await res.text());
  const head = rows[0] ?? [];
  const col = (k: string) => { const i = head.indexOf(k); if (i < 0) throw new Error(`db_playerids.csv has no ${k}`); return i; };
  const [si, ki, ni, pi, bi] = [col("sleeper_id"), col("ktc_id"), col("name"), col("position"), col("birthdate")];
  const ok = (v: string | undefined): v is string => !!v && v !== "NA";
  const dp: DpRow[] = [];
  for (const r of rows.slice(1)) {
    if (!ok(r[si])) continue;
    const ktc = ok(r[ki]) ? Number(r[ki]) : NaN;
    const born = ok(r[bi]) && /^\d{4}-\d{2}-\d{2}$/.test(r[bi]) ? Date.parse(`${r[bi]}T00:00:00Z`) : NaN;
    dp.push({ sleeper: r[si].trim(), ktc: Number.isInteger(ktc) ? ktc : null, name: r[ni] ?? "", pos: (r[pi] ?? "").trim(), born: Number.isFinite(born) ? born : null });
  }

  const byKtc = new Map<number, DpRow>();
  for (const d of dp) if (d.ktc != null && !byKtc.has(d.ktc)) byKtc.set(d.ktc, d);
  const byName = new Map<string, DpRow[]>();
  for (const d of dp) {
    const key = `${nameKey(d.name)}|${d.pos}`;
    byName.set(key, [...(byName.get(key) ?? []), d]);
  }
  const days = (a: number, b: number) => Math.abs(a - b) / DAY;

  const players: Record<string, number> = {};
  const counts = { table: 0, name: 0, birthday: 0, none: [] as string[], tie: [] as string[], refused: [] as string[] };
  for (const p of listed) {
    const fromTable = byKtc.get(p.id);
    if (fromTable) { players[fromTable.sleeper] = p.id; counts.table++; continue; }
    let found = (byName.get(`${nameKey(p.name)}|${p.pos}`) ?? []).filter((d) => d.ktc == null || d.ktc === p.id);
    if (found.length === 0) { counts.none.push(p.name); continue; }
    if (p.born != null) {
      const near = found.filter((d) => d.born == null || days(d.born, p.born!) < 1.5);
      if (near.length === 0) { counts.refused.push(p.name); continue; }
      if (found.length > 1 && near.filter((d) => d.born != null).length === 1) { found = near.filter((d) => d.born != null); counts.birthday++; }
      else found = near;
    }
    if (found.length !== 1) { counts.tie.push(p.name); continue; }
    if (players[found[0].sleeper] != null) { counts.tie.push(p.name); continue; }
    players[found[0].sleeper] = p.id;
    counts.name++;
  }

  const picks: Record<string, number> = {};
  for (const k of book.picks) if (isListed(k)) picks[`${k.season}-${k.round}-${k.band}`] = k.id;

  console.log(`KeepTradeCut pages to ${asOf}: ${listed.length} players, ${Object.keys(picks).length} picks.`);
  console.log(`  by DynastyProcess's ktc_id ${counts.table}, by name ${counts.name} (${counts.birthday} told apart by birthday)`);
  console.log(`  no Sleeper id ${counts.none.length}: ${counts.none.slice(0, 25).join("; ")}${counts.none.length > 25 ? " …" : ""}`);
  console.log(`  two candidates ${counts.tie.length}: ${counts.tie.join("; ")}`);
  console.log(`  birthday disagrees ${counts.refused.length}: ${counts.refused.join("; ")}`);

  const sorted = Object.fromEntries(Object.entries(players).sort((a, b) => a[1] - b[1]));
  const out = { listedOn: asOf, players: sorted, picks: Object.fromEntries(Object.entries(picks).sort()) };
  if (write) {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify(out, null, 0) + "\n");
    console.log(`Wrote ${path.relative(process.cwd(), OUT)}`);
  } else console.log("Dry run: --write to save.");
}

main().catch((e) => { console.error(e); process.exit(1); });
