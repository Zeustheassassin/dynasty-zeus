// ============================================================
// Offline: the rolling backtest (stage 3 of the 2026-11-29 prediction-
// model plan). Grades every candidate projection on 2022–2025, week by
// week, each test season predicted only from what a fit could have known.
// ============================================================
//   npx jiti scripts/model/backtest.ts [firstTest=2022] [lastTest=2025] [--depth=RB:96,WR:120]
//
// Folds: rolling origin (history.ts rollingFolds). For test season S a
// candidate's fit may read 2018 … S−1 and, inside S, only the weeks before
// the one it projects. Candidates today:
//   RotoWire   Sleeper's archive (fetch-rotowire-history.ts): the industry
//              benchmark, its final pre-game numbers
//   last-4     the naive benchmark (lib/projections/baselines.ts)
//   model      the projection model (stage 4 team layer + stage 5 player
//              layer), alone and + Vegas, from fit-player-layer.ts's season
//              files (each season projected by a fit on the seasons before
//              it); left out when a season's file is missing
//
// Truth: nflverse's stat lines (.model-data/nflverse, in Sleeper keys; scored
// the same as Sleeper's own lines: 318 of 318 players in 2023 week 7 matched
// to the hundredth). Points: DEFAULT_SCORING (full PPR, 4-pt passing TDs,
// +0.5 per TE catch: the user's pinned home scoring). Report card rules:
// lib/projections/reportCard.ts.
//
// Writes .model-data/backtest/backtest-<first>-<last>.json (the whole card)
// and .md (the tables), and prints the tables.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { computeLeagueFpts, DEFAULT_SCORING } from "../../lib/helpers/scoring";
import { lastGamesProjector, type PlayedGame } from "../../lib/projections/baselines";
import {
  buildReportCard, formatReportCard, type GradedSource, type GradeRow, type ProjectionPoint, type ReportPosition,
} from "../../lib/projections/reportCard";
import {
  BACKTEST_DIR, depthArg, type ExtraVariant, loadGames, loadPlayerGames, loadPlayerIds, loadRotowire, playedGame, playerLayerFile, reportPosition, rollingFolds, writeJson,
  type Fold, type PlayerLayerSeasonFile,
} from "./history";

const [firstTest = 2022, lastTest = 2025] = process.argv.slice(2).filter((a) => /^\d{4}$/.test(a)).map(Number);
const DEPTH = depthArg(process.argv.slice(2));

const SCORING = DEFAULT_SCORING;

/** A candidate: who it is, and its projector for one fold. */
interface Candidate {
  source: GradedSource;
  prepare(fold: Fold): (week: number, playerId: string, position: ReportPosition) => Record<string, number> | null;
}

/** The model's season file, read once. */
const modelSeasons = new Map<number, PlayerLayerSeasonFile | null>();
function modelSeason(season: number): PlayerLayerSeasonFile | null {
  if (!modelSeasons.has(season)) {
    const file = playerLayerFile(season);
    modelSeasons.set(season, fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as PlayerLayerSeasonFile) : null);
  }
  return modelSeasons.get(season)!;
}

const modelCandidate = (variant: "alone" | "vegas" | ExtraVariant, label: string): Candidate => ({
  source: { id: `model_${variant}`, label, missingAsZero: true },
  prepare(fold) {
    const weeks = modelSeason(fold.test)?.variants[variant];
    return (week, id) => weeks?.[String(week)]?.[id] ?? null;
  },
});

const CANDIDATES: Candidate[] = [
  {
    source: { id: "rotowire", label: "RotoWire", missingAsZero: true },
    prepare(fold) {
      const rw = loadRotowire(fold.test);
      const byWeek = new Map(Object.entries(rw.weeks).map(([w, rows]) => [Number(w), new Map(rows.map((r) => [r.id, r.stats]))]));
      return (week, id) => byWeek.get(week)?.get(id) ?? null;
    },
  },
  {
    source: { id: "last4", label: "Last-4 average", missingAsZero: true },
    prepare(fold) {
      const games: PlayedGame[] = [];
      for (const season of [fold.test - 1, fold.test]) {
        for (const g of loadPlayerGames(season)) {
          if (g.sleeper_id && playedGame(g)) games.push({ season, week: g.week, playerId: g.sleeper_id, stats: g.stats });
        }
      }
      const project = lastGamesProjector(games, 4, 1);
      return (week, id) => project(id, fold.test, week)?.stats ?? null;
    },
  },
  modelCandidate("alone", "Model"),
  modelCandidate("vegas", "Model + Vegas"),
  // Written only while the share regression is judged (fit-player-layer.ts --core-too).
  modelCandidate("vegas_core", "M + V, core split"),
  // The same fit without the defense layer (stage 7): what the defense has to beat.
  modelCandidate("vegas_nodef", "M + V, no defense"),
  // The same player layer on the team layer without the stage-8 context (weather, QB profile, play-caller).
  modelCandidate("vegas_no8", "M + V, no stage 8"),
  // Stage 9 (availability-backtest.ts): who suits up the way the live run decides it.
  modelCandidate("vegas_pre_rule", "M + V, pre, old rule"),
  modelCandidate("vegas_pre", "M + V, pre-inactives"),
  modelCandidate("vegas_post", "M + V, post-inactives"),
  // Stage 10b: the same two with nothing held back for players the live list misses.
  modelCandidate("vegas_pre_raw", "M + V, pre, none held"),
  modelCandidate("vegas_post_raw", "M + V, post, none held"),
  modelCandidate("vegas_usage", "M + V + usage"),
];

interface Truth {
  name: string | null;
  position: ReportPosition;
  stats: Record<string, number>;
}

function gradeRowsForFold(fold: Fold, candidates: readonly Candidate[]): { rows: GradeRow[]; noSleeperId: number } {
  const season = fold.test;
  const weeks = [...new Set(loadGames(season).map((g) => g.week))].sort((a, b) => a - b);
  const rw = loadRotowire(season);

  // Sleeper's fantasy position for everyone RotoWire listed (TE bonus, Taysom Hill), else nflverse's.
  const sleeperPos = new Map<string, string>();
  for (const rows of Object.values(rw.weeks)) for (const r of rows) sleeperPos.set(r.id, r.pos);

  const truth = new Map<string, Truth>(); // `${week}|${id}`
  let noSleeperId = 0;
  for (const g of loadPlayerGames(season)) {
    if (!playedGame(g)) continue;
    if (!g.sleeper_id) {
      noSleeperId++;
      continue;
    }
    const position = reportPosition(sleeperPos.get(g.sleeper_id) ?? g.position);
    if (!position) continue;
    truth.set(`${g.week}|${g.sleeper_id}`, { name: g.name, position, stats: g.stats });
  }

  // Rookie = his first NFL season (nflverse rosters' rookie_year).
  const rookieYear = new Map(loadPlayerIds(season).filter((p) => p.sleeper_id && p.rookie_year != null).map((p) => [p.sleeper_id!, p.rookie_year!]));

  const projectors = candidates.map((c) => ({ id: c.source.id, project: c.prepare(fold) }));
  const rows: GradeRow[] = [];
  for (const week of weeks) {
    // Everyone who played, and everyone RotoWire projected (a projected player who sat).
    const ids = new Map<string, ReportPosition>();
    for (const [key, t] of truth) {
      const [w, id] = key.split("|");
      if (Number(w) === week) ids.set(id, t.position);
    }
    for (const r of rw.weeks[String(week)] ?? []) {
      const pos = reportPosition(r.pos);
      if (pos && !ids.has(r.id)) ids.set(r.id, pos);
    }
    for (const [id, position] of ids) {
      const t = truth.get(`${week}|${id}`);
      const proj: Record<string, ProjectionPoint> = {};
      for (const p of projectors) {
        const stats = p.project(week, id, position);
        if (stats) proj[p.id] = { fpts: computeLeagueFpts(stats, SCORING, position), stats };
      }
      const ry = rookieYear.get(id);
      rows.push({
        season, week, playerId: id, name: t?.name ?? null, position, rookie: ry == null ? undefined : ry === season, played: !!t,
        actual: t ? { fpts: computeLeagueFpts(t.stats, SCORING, position), stats: t.stats } : { fpts: 0, stats: {} },
        proj,
      });
    }
  }
  return { rows, noSleeperId };
}

async function main() {
  const folds = rollingFolds(firstTest, lastTest);
  const all: GradeRow[] = [];
  for (const fold of folds) {
    const t0 = Date.now();
    const { rows, noSleeperId } = gradeRowsForFold(fold, CANDIDATES);
    all.push(...rows);
    console.log(`${fold.test}: ${rows.length} rows (${rows.filter((r) => r.played).length} played; ${noSleeperId} played games without a Sleeper id skipped) · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }
  // A model variant with no season file for any fold sits out (run fit-player-layer.ts first).
  const sources = CANDIDATES.map((c) => c.source).filter((s) => {
    if (!s.id.startsWith("model_")) return true;
    const variant = s.id.slice("model_".length) as keyof PlayerLayerSeasonFile["variants"];
    return folds.some((f) => modelSeason(f.test)?.variants[variant]);
  });
  const card = buildReportCard(all, sources, { depth: DEPTH });
  const text = formatReportCard(card);
  console.log("\n" + text);
  const base = path.join(BACKTEST_DIR, `backtest-${firstTest}-${lastTest}`);
  writeJson(`${base}.json`, { builtAt: new Date().toISOString(), folds, scoring: SCORING, card });
  fs.writeFileSync(`${base}.md`, "```\n" + text + "\n```\n");
  console.log(`\nSaved ${base}.json and .md`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
