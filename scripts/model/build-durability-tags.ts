// ============================================================
// Offline: each player's durability tag for a season (stage 13 of the
// 2026-11-29 prediction-model plan) → lib/projections/models/durability.json.
// ============================================================
//   npx jiti scripts/model/build-durability-tags.ts [season=2026]
//
// The tag the availability fit graded (fit-availability.ts durability):
// the share of his team's games he missed hurt (on the report or IR / PUP
// that week) over the two seasons before, from .model-data/nflverse:
// under 8% durable, under 20% some, else often; fewer than 8 team games →
// no tag. Fixed for the season (the fit's definition), so it's rebuilt once a
// year with the February refit. Keyed by Sleeper id (nflverse's id map), so
// the Simulator reads it in both projection modes: weeklyMissRate × the
// tag's fitted lift (models/availability.json durability.lift).
// Public data (nflverse injury reports and rosters), nothing paid.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { loadPlayerIds } from "./history";
import { durabilityTagFrom, hurtHistory, seasonData } from "./fit-availability";
import type { DurabilityTag } from "../../lib/projections/availability";

const SEASON = Number(process.argv.slice(2).find((a) => /^\d{4}$/.test(a)) ?? 2026);
const OUT = path.resolve(__dirname, "../../lib/projections/models/durability.json");
const CODE: Record<DurabilityTag, "d" | "s" | "o"> = { durable: "d", some: "s", often: "o" };

function main() {
  const seasons = [SEASON - 2, SEASON - 1];
  const history = hurtHistory(seasons.map((s) => seasonData(s)));
  const sleeperOf = new Map<string, string>();
  for (const s of seasons) for (const r of loadPlayerIds(s)) if (r.sleeper_id) sleeperOf.set(r.gsis_id, r.sleeper_id);
  const ids = new Set([...history.keys()].map((k) => k.slice(k.indexOf("|") + 1)));
  const tags: Record<string, "d" | "s" | "o"> = {};
  const counts: Record<string, number> = { durable: 0, some: 0, often: 0, none: 0, noSleeperId: 0 };
  for (const gsis of [...ids].sort()) {
    const tag = durabilityTagFrom(history, SEASON, gsis);
    if (!tag) { counts.none++; continue; }
    const sid = sleeperOf.get(gsis);
    if (!sid) { counts.noSleeperId++; continue; }
    tags[sid] = CODE[tag];
    counts[tag]++;
  }
  const sorted = Object.fromEntries(Object.entries(tags).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  fs.writeFileSync(OUT, JSON.stringify({ season: SEASON, from: seasons, builtAt: new Date().toISOString(), tags: sorted }) + "\n");
  console.log(`Season ${SEASON} from ${seasons.join(" + ")}: ${JSON.stringify(counts)} → ${path.relative(process.cwd(), OUT)} (${(fs.statSync(OUT).size / 1024).toFixed(1)} KB)`);
}

main();
