// ============================================================
// Offline: the weekly model's rookie factors (stage 16 of the 2026-11-29
// prediction-model plan; lib/projections/rookieWeekly.ts).
// ============================================================
//   npx jiti scripts/model/fit-rookie-weekly.ts [firstTest=2022] [lastTest=2025] [--no-ship] [--variant=vegas_pre]
//
// Reads each test season's live-style lines from
// .model-data/backtest/player-layer-<S>.json (`vegas_pre`: before the
// inactives, the availability model, held-back shares in: what the cron
// saves; written by availability-backtest.ts) and the season's real games.
// For every rookie who played with a line: real and projected points
// (DEFAULT_SCORING) summed by draft band × part of the season. A cell's
// factor = (real + prior) ÷ (projected + prior), the prior FACTOR_PRIOR
// player-games of the cell's average line. QBs taken after round 1 are left
// out of the cells and get no factor.
// Graded leaving each season out: season S's rookies × the factors of the
// other seasons, the lean and the miss before and after, by band × part, by
// position, and over every player (veterans' lines don't change). "Miss" is
// the mean absolute error; the squared miss is what a correction of the
// average should lower (rookie scoring is lopsided: most score under their
// average, so raising a line toward the true average can raise the absolute
// miss a little while the squared one falls).
// Writes lib/projections/models/rookieWeekly.json (every season) unless
// --no-ship, and .model-data/backtest/rookie-weekly-<first>-<last>.md.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { computeLeagueFpts, DEFAULT_SCORING } from "../../lib/helpers/scoring";
import { MODEL_POSITIONS, modelPosition, type ModelPosition } from "../../lib/projections/playerLayer";
import {
  FACTOR_PRIOR, ROOKIE_BANDS, ROOKIE_PHASES, rookieBand, rookieFactorApplies, rookiePhase, rookieWeekFactor, type RookiePhase, type RookieWeeklyModel,
} from "../../lib/projections/rookieWeekly";
import { BACKTEST_DIR, loadPlayerGames, loadPlayerIds, playerLayerFile, type ExtraVariant, type PlayerLayerSeasonFile } from "./history";

const args = process.argv.slice(2);
const [firstTest = 2022, lastTest = 2025] = args.filter((a) => /^\d{4}$/.test(a)).map(Number);
const NO_SHIP = args.includes("--no-ship");
const VARIANT = (args.find((a) => a.startsWith("--variant="))?.slice("--variant=".length) ?? "vegas_pre") as ExtraVariant | "vegas";
const MODEL_FILE = path.resolve(__dirname, "../../lib/projections/models/rookieWeekly.json");

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

interface Row { S: number; week: number; pos: ModelPosition; rookie: boolean; pick: number | null; proj: number; real: number }

function main() {
  const rows: Row[] = [];
  for (let S = firstTest; S <= lastTest; S++) {
    const file = JSON.parse(fs.readFileSync(playerLayerFile(S), "utf8")) as PlayerLayerSeasonFile;
    const lines = file.variants[VARIANT];
    if (!lines) throw new Error(`${playerLayerFile(S)} has no ${VARIANT} lines: run npx jiti scripts/model/availability-backtest.ts ${firstTest} ${lastTest}`);
    const ids = new Map(loadPlayerIds(S).map((i) => [i.gsis_id, i]));
    for (const g of loadPlayerGames(S)) {
      const pos = modelPosition(g.position);
      const id = ids.get(g.gsis_id);
      if (!pos || !g.sleeper_id || !id) continue;
      if (!((g.offense_snaps ?? 0) > 0 || Object.keys(g.stats ?? {}).length > 0)) continue;
      const line = lines[String(g.week)]?.[g.sleeper_id];
      if (!line) continue;
      rows.push({
        S, week: g.week, pos, rookie: id.rookie_year === S, pick: id.draft_number ?? null,
        proj: computeLeagueFpts(line, DEFAULT_SCORING, pos), real: computeLeagueFpts(g.stats ?? {}, DEFAULT_SCORING, pos),
      });
    }
  }
  const rookies = rows.filter((r) => r.rookie);
  console.log(`${rows.length} player-games with a ${VARIANT} line ${firstTest}–${lastTest}, ${rookies.length} of them rookies'`);

  function fit(train: readonly Row[]): RookieWeeklyModel {
    const factor = {} as RookieWeeklyModel["factor"], n = {} as RookieWeeklyModel["n"];
    for (const band of ROOKIE_BANDS) {
      factor[band] = {} as Record<RookiePhase, number>;
      n[band] = {} as Record<RookiePhase, number>;
      for (const phase of ROOKIE_PHASES) {
        const cell = train.filter((r) => rookieFactorApplies(r.pos, r.pick) && rookieBand(r.pick) === band && rookiePhase(r.week) === phase);
        const proj = cell.reduce((s, r) => s + r.proj, 0), real = cell.reduce((s, r) => s + r.real, 0);
        const prior = FACTOR_PRIOR * (cell.length ? proj / cell.length : 0);
        factor[band][phase] = cell.length && proj + prior > 0 ? Math.round(((real + prior) / (proj + prior)) * 1000) / 1000 : 1;
        n[band][phase] = cell.length;
      }
    }
    return { builtAt: new Date().toISOString(), trainedOn: [...new Set(train.map((r) => r.S))].sort(), factor, n };
  }

  // Each season's rookies × the other seasons' factors.
  const after = new Map<Row, number>();
  for (let S = firstTest; S <= lastTest; S++) {
    const model = fit(rookies.filter((r) => r.S !== S));
    for (const r of rookies) if (r.S === S) after.set(r, r.proj * rookieWeekFactor(model, r.pos, r.pick, r.week));
  }
  const adj = (r: Row) => after.get(r) ?? r.proj;

  const out: string[] = [`The weekly model's rookies ${firstTest}–${lastTest} (${VARIANT} lines; DEFAULT_SCORING; each season × the other seasons' factors; a cell's prior = ${FACTOR_PRIOR} player-games)`];
  const cellText = (list: readonly Row[]) => {
    if (list.length < 10) return `n ${list.length}`;
    const lean = (f: (r: Row) => number) => { const v = mean(list.map((r) => f(r) - r.real)); return `${v >= 0 ? "+" : ""}${v.toFixed(2)}`; };
    const miss = (f: (r: Row) => number) => mean(list.map((r) => Math.abs(f(r) - r.real))).toFixed(2);
    const rms = (f: (r: Row) => number) => Math.sqrt(mean(list.map((r) => (f(r) - r.real) ** 2))).toFixed(2);
    return `lean ${lean((r) => r.proj)} → ${lean(adj)} of ${mean(list.map((r) => r.real)).toFixed(1)} · miss ${miss((r) => r.proj)} → ${miss(adj)} · squared miss (root) ${rms((r) => r.proj)} → ${rms(adj)} (n ${list.length})`;
  };
  out.push("", "By draft band and part of the season (projected − real points, before → after):");
  for (const band of ROOKIE_BANDS) {
    out.push(`  ${band}`);
    for (const phase of ROOKIE_PHASES) out.push(`    weeks ${phase.padEnd(4)} ${cellText(rookies.filter((r) => rookieBand(r.pick) === band && rookiePhase(r.week) === phase))}`);
    out.push(`    all        ${cellText(rookies.filter((r) => rookieBand(r.pick) === band))}`);
  }
  out.push("", "By position:");
  for (const P of MODEL_POSITIONS) {
    out.push(`  ${P}  rookies ${cellText(rookies.filter((r) => r.pos === P))}`);
    for (const band of ROOKIE_BANDS) out.push(`      ${band.padEnd(5)} ${cellText(rookies.filter((r) => r.pos === P && rookieBand(r.pick) === band))}`);
  }
  out.push("", "By season:");
  for (let S = firstTest; S <= lastTest; S++) out.push(`  ${S}  rookies ${cellText(rookies.filter((r) => r.S === S))} · first round ${cellText(rookies.filter((r) => r.S === S && rookieBand(r.pick) === "R1"))}`);
  out.push("", `All rookies: ${cellText(rookies)}`, `Every player: ${cellText(rows)}`, `Veterans (unchanged): ${cellText(rows.filter((r) => !r.rookie))}`);

  const shipped = fit(rookies);
  out.push("", "The shipped factors (every season; × a rookie's line), with the rookie player-games behind each:");
  out.push(`  ${"".padEnd(6)} ${ROOKIE_PHASES.map((p) => `weeks ${p}`.padEnd(16)).join("")}`);
  for (const band of ROOKIE_BANDS) out.push(`  ${band.padEnd(6)} ${ROOKIE_PHASES.map((p) => `×${shipped.factor[band][p].toFixed(2)} (n ${shipped.n[band][p]})`.padEnd(16)).join("")}`);

  const text = out.join("\n");
  console.log("\n" + text);
  fs.writeFileSync(path.join(BACKTEST_DIR, `rookie-weekly-${firstTest}-${lastTest}${VARIANT === "vegas_pre" ? "" : `-${VARIANT}`}.md`), "```\n" + text + "\n```\n");
  if (NO_SHIP) { console.log("\n--no-ship: rookieWeekly.json left as it is"); return; }
  fs.writeFileSync(MODEL_FILE, JSON.stringify(shipped) + "\n");
  console.log(`\nSaved ${path.relative(process.cwd(), MODEL_FILE)}`);
}

main();
