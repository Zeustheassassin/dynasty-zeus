// ============================================================
// Offline: FantasyCalc's daily value history for every player and pick on
// its current list (stage 17 of the 2026-11-29 prediction-model plan; the
// Trade Finder rework's stage 27 reads it for price curves and buy windows).
// ============================================================
//   npx jiti scripts/model/fetch-fantasycalc-history.ts [--force] [--redraft]
//
// FantasyCalc's implied-trades endpoint returns an asset's daily value from
// January 1 of the current year to today, plus the trades behind it. It is
// not known whether earlier years stay available once a year ends, so the
// year is saved before December 31. One call per asset on values/current
// (players and picks, 12-team Superflex PPR dynasty: the app's market
// format), ~1 call a second, into .model-data/fantasycalc/<year>/
// (git-ignored): index.json (the list as of the run) and <fcId>.json (the
// raw response). Resumable: assets already on disk are skipped unless
// --force. --redraft also saves the redraft history (isDynasty=false) as
// <fcId>.redraft.json. Public data, no key, no user data sent.
// ============================================================

import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const force = args.includes("--force");
const redraft = args.includes("--redraft");

const BASE = "https://api.fantasycalc.com";
const FORMAT = "numQbs=2&numTeams=12&ppr=1";
const year = new Date().getUTCFullYear();
const dir = path.join(process.cwd(), ".model-data", "fantasycalc", String(year));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface FcListEntry {
  player: { id: number; name: string; position: string; sleeperId?: string | null };
  value: number;
  redraftValue?: number;
}

async function getJson<T>(url: string): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000), headers: { accept: "application/json" } });
      if (res.ok) return (await res.json()) as T;
      if (attempt >= 4) throw new Error(`HTTP ${res.status} for ${url}`);
    } catch (err) {
      if (attempt >= 4) throw err;
    }
    await sleep(5_000 * attempt);
  }
}

async function main() {
  fs.mkdirSync(dir, { recursive: true });
  const list = await getJson<FcListEntry[]>(`${BASE}/values/current?isDynasty=true&${FORMAT}`);
  fs.writeFileSync(path.join(dir, "index.json"), JSON.stringify({
    fetchedAt: new Date().toISOString(), format: FORMAT,
    assets: list.map((e) => ({ id: e.player.id, name: e.player.name, pos: e.player.position, sleeperId: e.player.sleeperId ?? null, value: e.value, redraftValue: e.redraftValue ?? null })),
  }));
  console.log(`${list.length} assets on the list`);

  let saved = 0, skipped = 0, failed = 0;
  for (const [i, entry] of list.entries()) {
    const id = entry.player.id;
    const kinds: [string, boolean][] = [["", true], ...(redraft ? [[".redraft", false] as [string, boolean]] : [])];
    for (const [suffix, dynasty] of kinds) {
      const file = path.join(dir, `${id}${suffix}.json`);
      if (!force && fs.existsSync(file)) { skipped++; continue; }
      try {
        const data = await getJson<{ historicalValues?: unknown[] }>(`${BASE}/trades/implied/${id}?isDynasty=${dynasty}&${FORMAT}`);
        fs.writeFileSync(file, JSON.stringify({ id, name: entry.player.name, pos: entry.player.position, sleeperId: entry.player.sleeperId ?? null, fetchedAt: new Date().toISOString(), ...data }));
        saved++;
        if ((i + 1) % 25 === 0 || i === list.length - 1) console.log(`${i + 1}/${list.length} ${entry.player.name}: ${data.historicalValues?.length ?? 0} days`);
      } catch (err) {
        failed++;
        console.warn(`${entry.player.name} (${id}) failed:`, String(err));
      }
      await sleep(1_000);
    }
  }
  console.log(`saved ${saved}, already on disk ${skipped}, failed ${failed} → ${dir}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
