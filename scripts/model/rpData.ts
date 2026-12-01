// ============================================================
// Offline: the user's Reception Perception CSVs for the fits (stage 14).
// The files are paid data and stay outside the repo; where they are is in
// .model-data/config.json (git-ignored), key "receptionPerceptionDir":
//   { "receptionPerceptionDir": "C:\\…\\Reception Perception CSV" }
// or pass --rp-dir=<folder>. Every .csv in the folder is read; the parser
// (lib/projections/receptionPerception.ts) tells the seven files apart by
// their headers, so a re-download with new file names still loads.
// ============================================================
//   npx jiti scripts/model/rpData.ts            prints what the folder holds
// ============================================================

import fs from "node:fs";
import path from "node:path";
import {
  matchRpPlayers, parseRpFiles, rpRole, rpRoleLabel, rpRoleScale, rpUsable, RP_FILE_LABEL, type RpCandidate, type RpParseResult, type RpSeason,
} from "../../lib/projections/receptionPerception";
import { HISTORY_FROM, loadPlayerGames, loadPlayerIds, MODEL_DATA } from "./history";

export const MODEL_CONFIG = path.join(MODEL_DATA, "config.json");

/** The folder with the CSVs: --rp-dir=…, else .model-data/config.json. Null when neither names one that exists. */
export function rpDir(args: readonly string[] = process.argv.slice(2)): string | null {
  const arg = args.find((a) => a.startsWith("--rp-dir="));
  let dir = arg ? arg.slice("--rp-dir=".length) : null;
  if (!dir && fs.existsSync(MODEL_CONFIG)) {
    try {
      dir = (JSON.parse(fs.readFileSync(MODEL_CONFIG, "utf8")) as { receptionPerceptionDir?: string }).receptionPerceptionDir ?? null;
    } catch { dir = null; }
  }
  return dir && fs.existsSync(dir) ? dir : null;
}

/** Every CSV in the folder, parsed (null: no folder configured). */
export function loadRp(args: readonly string[] = process.argv.slice(2)): (RpParseResult & { dir: string }) | null {
  const dir = rpDir(args);
  if (!dir) return null;
  const inputs = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith(".csv")).sort()
    .map((f) => ({ name: f, text: fs.readFileSync(path.join(dir, f), "utf8") }));
  return { ...parseRpFiles(inputs), dir };
}

/** nflverse players a row may be: everyone on a roster in the offline history, with the seasons he was. */
export function rpCandidates(firstSeason: number, lastSeason: number): RpCandidate[] {
  const out = new Map<string, { id: string; name: string; position: string | null; seasons: Set<number>; targets: Map<number, number> }>();
  for (let s = Math.max(HISTORY_FROM, firstSeason); s <= lastSeason; s++) {
    for (const p of loadPlayerIds(s)) {
      if (!p.name) continue;
      const c = out.get(p.gsis_id) ?? out.set(p.gsis_id, { id: p.gsis_id, name: p.name, position: p.position, seasons: new Set(), targets: new Map() }).get(p.gsis_id)!;
      c.seasons.add(s);
      if (p.position === "WR") c.position = "WR";
    }
    // Targets by season: two players with one name (the two Michael Thomases) are told apart by who had the volume.
    for (const g of loadPlayerGames(s)) {
      const c = out.get(g.gsis_id);
      if (c && g.stats?.rec_tgt) c.targets.set(s, (c.targets.get(s) ?? 0) + g.stats.rec_tgt);
    }
  }
  return [...out.values()];
}

/** The usable rows of the seasons the history covers, each with his gsis id (rows nobody matches are left out). */
export function rpByPlayer(rp: RpParseResult, firstSeason: number, lastSeason: number): { rows: (RpSeason & { gsis: string })[]; unmatched: RpSeason[] } {
  const inRange = rpUsable(rp.seasons).filter((s) => s.season >= Math.max(HISTORY_FROM, firstSeason) && s.season <= lastSeason);
  const { ids, unmatched } = matchRpPlayers(inRange, rpCandidates(firstSeason, lastSeason));
  return { rows: inRange.flatMap((s) => { const gsis = ids.get(`${s.key}|${s.season}`); return gsis ? [{ ...s, gsis }] : []; }), unmatched };
}

if (/rpData\.ts$/.test(process.argv[1] ?? "")) {
  const rp = loadRp();
  if (!rp) {
    console.log(`No Reception Perception folder: put {"receptionPerceptionDir": "<folder>"} in ${MODEL_CONFIG} or pass --rp-dir=<folder>`);
    process.exit(1);
  }
  console.log(`Folder: ${rp.dir}`);
  for (const [kind, f] of Object.entries(rp.files)) console.log(`  ${RP_FILE_LABEL[kind as keyof typeof RP_FILE_LABEL].padEnd(28)} ${String(f!.rows).padStart(4)} rows  (${f!.name})`);
  if (rp.missing.length) console.log(`  missing: ${rp.missing.map((k) => RP_FILE_LABEL[k]).join(", ")}`);
  for (const i of rp.issues) console.log(`  ! ${i}`);
  const seasons = [...new Set(rp.seasons.map((s) => s.season))].sort((a, b) => a - b);
  console.log(`${rp.seasons.length} player-seasons, ${new Set(rp.seasons.map((s) => s.key)).size} players, ${seasons[0]}–${seasons[seasons.length - 1]}`);
  console.log(`  partial seasons (*): ${rp.seasons.filter((s) => s.partial).length} · carrying a profile link: ${rp.seasons.filter((s) => s.url).length}`);
  const copies = rp.seasons.filter((s) => Object.keys(s.copied).length > 0);
  console.log(`  seasons with copied tables (repeating one of his earlier seasons): ${copies.length}${copies.length ? ` — ${copies.map((s) => `${s.name} ${s.season} (${Object.entries(s.copied).map(([k, y]) => `${k}=${y}`).join(", ")})`).join("; ")}` : ""}`);
  const incomplete = rp.seasons.filter((s) => !(s.alignment && s.routePct && s.routeSuccess && s.coverage && s.target && s.contested && s.tackle));
  if (incomplete.length) console.log(`  incomplete seasons (a table missing): ${incomplete.map((s) => `${s.name} ${s.season}`).join(", ")}`);
  const usable = rpUsable(rp.seasons);
  const scale = rpRoleScale(usable);
  console.log(`  on the line: ${(100 * scale.outsideOnLine).toFixed(0)}% of outside snaps, ${(100 * scale.insideOnLine).toFixed(0)}% of slot snaps (league); ${scale.rates.length} outside receivers on the X / Z scale`);
  const roles = new Map<string, number>();
  for (const s of usable) { const k = s.alignment ? rpRoleLabel(rpRole(s.alignment, scale)) : "no alignment"; roles.set(k, (roles.get(k) ?? 0) + 1); }
  console.log(`  roles: ${[...roles].sort((x, y) => y[1] - x[1]).map(([k, n]) => `${k} ${n}`).join(" · ")}`);
  const latest = seasons[seasons.length - 1];
  const show = usable.filter((s) => s.season === latest && s.alignment).map((s) => ({ s, r: rpRole(s.alignment, scale)! })).sort((x, y) => (y.r.onLinePct ?? 0) - (x.r.onLinePct ?? 0));
  console.log(`  ${latest}: ${show.map(({ s, r }) => `${s.name} ${rpRoleLabel(r)}`).join(", ")}`);
  const last = seasons[seasons.length - 1];
  const { rows, unmatched } = rpByPlayer(rp, HISTORY_FROM, Math.min(last, 2025));
  console.log(`  ${HISTORY_FROM}–${Math.min(last, 2025)}: ${rows.length} rows matched to nflverse players, ${unmatched.length} not${unmatched.length ? ` (${unmatched.map((s) => `${s.name} ${s.season}`).join(", ")})` : ""}`);
}
