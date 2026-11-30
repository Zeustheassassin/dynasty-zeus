// ============================================================
// Offline: does a defense's tilt by alignment carry over to its next game?
// (stage 7 of the 2026-11-29 prediction-model plan). The team-level check
// before the player layer uses it.
// ============================================================
//   npx jiti scripts/model/defense-signal.ts [firstTest=2022] [lastTest=2025]
//
// For each test season S: the player layer fit on 2018…S−1 (fit-player-
// layer.ts's .model-data/backtest/player-layer-model-<S>.json) gives every
// player-game's estimates before it; each offense team-game becomes a
// defense's game (real vs expected per DEFENSE_STATS); each stat's weights
// are tuned on 2019…S−1 and graded on S: squared error with the tilt vs the
// expected × the league calibration alone. Prints the table and writes
// .model-data/backtest/defense-signal-<first>-<last>.md.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { buildDefenseGames, defenseIndex, DEFENSE_STATS, type DefenseStatParams } from "../../lib/projections/defenseLayer";
import { pffRoleIndex } from "../../lib/projections/pffRoles";
import { buildObservations, estimateRates, type PlayerLayerModel } from "../../lib/projections/playerLayer";
import { BACKTEST_DIR, HISTORY_FROM, loadDepthCharts, loadGames, loadPffRoleRows, loadPlayerGames, pffIdIndex, rollingFolds } from "./history";
import { heldOut, tuneDefenseStat } from "./defenseFit";

const [firstTest = 2022, lastTest = 2025] = process.argv.slice(2).filter((a) => /^\d{4}$/.test(a)).map(Number);

async function main() {
  const t0 = Date.now();
  const seasons: number[] = [];
  for (let s = HISTORY_FROM; s <= lastTest; s++) seasons.push(s);
  const rows = seasons.flatMap(loadPlayerGames);
  const games = seasons.flatMap(loadGames);
  const charts = seasons.flatMap(loadDepthCharts);
  const byPff = pffIdIndex(seasons);
  const pff = pffRoleIndex(seasons.flatMap((s) => loadPffRoleRows(s, byPff)));
  const obs = buildObservations({ rows, charts, games, pff });
  const gameOf = new Map(games.map((g) => [g.game_id, g]));
  const opponentOf = (gameId: string, team: string) => {
    const g = gameOf.get(gameId);
    return g ? (g.home_team === team ? g.away_team : g.away_team === team ? g.home_team : null) : null;
  };
  console.log(`loaded ${rows.length} player-games · ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  const total: Record<string, { sse: number; baseSse: number; n: number }> = {};
  const report: string[] = [`Defense tilt, team level: held-out squared error with the tilt vs expected × league calibration alone (gain = 1 − with ÷ without)`];
  for (const fold of rollingFolds(firstTest, lastTest)) {
    const file = path.join(BACKTEST_DIR, `player-layer-model-${fold.test}.json`);
    const model = JSON.parse(fs.readFileSync(file, "utf8")) as PlayerLayerModel;
    const t1 = Date.now();
    const dg = buildDefenseGames(obs, (o) => estimateRates(model, obs.get(o.gsis), o.pos, { season: o.season, order: o.order, team: o.team, tier: o.tier }),
      opponentOf, { tgt: model.shape.tgt, carry: model.shape.carry }, (o) => o.season <= fold.test, pff.coverage);
    const index = defenseIndex(dg);
    const tune = dg.filter((g) => g.season > HISTORY_FROM && g.season < fold.test);
    const calGames = dg.filter((g) => g.season < fold.test);
    const test = dg.filter((g) => g.season === fold.test);
    const stats: Record<string, DefenseStatParams> = {};
    report.push("", `${fold.test} (tuned on ${HISTORY_FROM + 1}–${fold.test - 1}, ${tune.length} team-games; ${test.length} test) · estimates ${((Date.now() - t1) / 1000).toFixed(1)} s`);
    report.push(`  ${"stat".padEnd(34)}${"half".padStart(6)}${"carry".padStart(7)}${"k".padStart(6)}${"β".padStart(6)}${"cal".padStart(7)}${"in-sample".padStart(11)}${"held-out".padStart(10)}`);
    DEFENSE_STATS.forEach((s, k) => {
      const p = tuneDefenseStat(tune, index, k, calGames);
      stats[s.key] = p;
      const h = heldOut(test, index, { [s.key]: p })[s.key];
      const a = (total[s.key] ??= { sse: 0, baseSse: 0, n: 0 });
      a.sse += h.sse; a.baseSse += h.baseSse; a.n += h.n;
      const gain = (x: number, b: number) => `${(100 * (1 - x / b)).toFixed(2)}%`;
      report.push(`  ${s.label.padEnd(34)}${String(p.halfLife).padStart(6)}${String(p.carry).padStart(7)}${String(p.k).padStart(6)}${String(p.beta).padStart(6)}${p.cal.toFixed(3).padStart(7)}${gain(p.sse, p.baseSse).padStart(11)}${gain(h.sse, h.baseSse).padStart(10)}`);
    });
    console.log(report.slice(-DEFENSE_STATS.length - 2).join("\n"));
  }
  report.push("", `All test seasons: held-out gain`);
  for (const s of DEFENSE_STATS) {
    const a = total[s.key];
    if (a) report.push(`  ${s.label.padEnd(34)}${(100 * (1 - a.sse / a.baseSse)).toFixed(2).padStart(7)}%   (${a.n} team-games)`);
  }
  const text = report.join("\n");
  console.log("\n" + text.split("\n").slice(-DEFENSE_STATS.length - 1).join("\n"));
  fs.writeFileSync(path.join(BACKTEST_DIR, `defense-signal-${firstTest}-${lastTest}.md`), "```\n" + text + "\n```\n");
  console.log(`\n${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
