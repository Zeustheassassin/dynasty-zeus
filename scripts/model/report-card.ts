// ============================================================
// Offline: this season's report card from the saved snapshots (stage 3 of
// the 2026-11-29 prediction-model plan). Grades every outside source the
// app saves, the app's own blend (rebuilt from them) and the last-4
// average on this season's finished weeks.
// ============================================================
//   npx jiti scripts/model/report-card.ts [season=2026] [--depth=RB:96,WR:120]
//
// Reads Supabase read-only through psql (SUPABASE_DB_URL in .env.local,
// never printed; every query inside BEGIN TRANSACTION READ ONLY … ROLLBACK):
//   projection_snapshots / _rows   stage 1's saves → each player's final
//                                  per source (lib/projections/snapshotFinals)
//   nfl_weekly_actuals             Sleeper's real lines (what leagues score)
//   nfl_games                      kickoffs (stage 2)
//   nfl_player_games               last season's games, for the last-4 average
//                                  early in the season
// The model (stage 4 team layer + stage 5 player layer, alone and + Vegas)
// joins from .model-data/backtest/player-layer-<season>.json when
// player-layer-live.ts has written it (the shipped model, never fit on this
// season; it projects the players who suited up).
// Blend = useProjections' consensus with all four sources on
// (lib/projections/blend.ts); weeks saved only after the fact have no
// numberFire (it serves the current week only), so their blend is the other
// three. Points: DEFAULT_SCORING. Writes .model-data/backtest/report-card-
// <season>.json and .md.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { computeLeagueFpts, DEFAULT_SCORING } from "../../lib/helpers/scoring";
import { hasProjectedVolume } from "../../lib/projections/sourceRows";
import { blendSourceProjections, type ProjSourceId } from "../../lib/projections/blend";
import { lastGamesProjector, type PlayedGame } from "../../lib/projections/baselines";
import { finalProjections, type SnapshotMeta, type SnapshotRow } from "../../lib/projections/snapshotFinals";
import {
  buildReportCard, formatReportCard, type GradedSource, type GradeRow, type ProjectionPoint, type ReportCard, type ReportPosition,
} from "../../lib/projections/reportCard";
import { BACKTEST_DIR, dbUrl, depthArg, playerLayerFile, queryJson, reportPosition, writeJson, type PlayerLayerSeasonFile } from "./history";

const [season = 2026] = process.argv.slice(2).filter((a) => /^\d{4}$/.test(a)).map(Number);
const SCORING = DEFAULT_SCORING;
const DEPTH = depthArg(process.argv.slice(2));

interface ActualRow { week: number; sleeper_id: string; position: string; stats: Record<string, number> }
interface GameRow { week: number; away_team: string; home_team: string; kickoff_at: string | null }
interface PastGame { season: number; week: number; sleeper_id: string; offense_snaps: number | null; stats: Record<string, number> }
interface WeekMeta extends SnapshotMeta { week: number }

const SOURCES: Record<string, GradedSource> = {
  sleeper: { id: "sleeper", label: "RotoWire (Sleeper)", missingAsZero: true },
  espn: { id: "espn", label: "ESPN", missingAsZero: false },
  fantasypros: { id: "fantasypros", label: "FantasyPros", missingAsZero: false },
  numberfire: { id: "numberfire", label: "numberFire", missingAsZero: false },
  blend: { id: "blend", label: "App blend", missingAsZero: true },
  last4: { id: "last4", label: "Last-4 average", missingAsZero: true },
  model_alone: { id: "model_alone", label: "Model", missingAsZero: true },
  model_vegas: { id: "model_vegas", label: "Model + Vegas", missingAsZero: true },
  model_vegas_core: { id: "model_vegas_core", label: "M + V, core split", missingAsZero: true },
  model_vegas_nodef: { id: "model_vegas_nodef", label: "M + V, no defense", missingAsZero: true },
  model_vegas_no8: { id: "model_vegas_no8", label: "M + V, no stage 8", missingAsZero: true },
};

const actualPlayed = (stats: Record<string, number>) => (stats.off_snp ?? 0) > 0 || hasProjectedVolume(stats);

async function main() {
  const url = dbUrl();
  const t0 = Date.now();
  const snapshots = queryJson<WeekMeta>(url, `select json_agg(s) from (select id, week, kind, label, taken_at, sources from projection_snapshots where season = ${season}) s`);
  const actuals = queryJson<ActualRow>(url, `select json_agg(a) from (select week, sleeper_id, position, stats from nfl_weekly_actuals where season = ${season}) a`);
  const games = queryJson<GameRow>(url, `select json_agg(g) from (select week, away_team, home_team, kickoff_at from nfl_games where season = ${season}) g`);
  const rookieYear = new Map(queryJson<{ sleeper_id: string; rookie_year: number }>(url,
    `select json_agg(i) from (select sleeper_id, rookie_year from nfl_player_ids where sleeper_id is not null and rookie_year is not null) i`)
    .map((i) => [i.sleeper_id, i.rookie_year]));
  const past = queryJson<PastGame>(url, `select json_agg(p) from (select season, week, sleeper_id, offense_snaps, stats from nfl_player_games where season = ${season - 1} and sleeper_id is not null) p`);

  const actualWeeks = new Set(actuals.map((a) => a.week));
  const snapWeeks = new Set(snapshots.map((s) => s.week));
  const weeks = [...actualWeeks].filter((w) => snapWeeks.has(w)).sort((a, b) => a - b);
  console.log(`${season}: actuals for weeks ${[...actualWeeks].sort((a, b) => a - b).join(",") || "none"}; saves for weeks ${[...snapWeeks].sort((a, b) => a - b).join(",") || "none"} → grading ${weeks.join(",") || "nothing"}`);
  if (weeks.length === 0) return;

  // Last-4: last season's games (nflverse) + this season's (Sleeper's lines).
  const played: PlayedGame[] = past
    .filter((g) => (g.offense_snaps ?? 0) > 0 || Object.keys(g.stats ?? {}).length > 0)
    .map((g) => ({ season: g.season, week: g.week, playerId: g.sleeper_id, stats: g.stats }));
  for (const a of actuals) if (actualPlayed(a.stats)) played.push({ season, week: a.week, playerId: a.sleeper_id, stats: a.stats });
  const last4 = lastGamesProjector(played, 4, 1);
  const modelFile = fs.existsSync(playerLayerFile(season)) ? (JSON.parse(fs.readFileSync(playerLayerFile(season), "utf8")) as PlayerLayerSeasonFile) : null;
  if (!modelFile) console.log(`no ${playerLayerFile(season)}: run npx jiti scripts/model/player-layer-live.ts ${season} to grade the model`);

  const rows: GradeRow[] = [];
  const finalsLog: Record<number, Record<string, { live: number; backfill: number; dropped: number }>> = {};
  for (const week of weeks) {
    const metas = snapshots.filter((s) => s.week === week);
    const ids = metas.map((m) => `'${m.id}'`).join(",");
    const saved = queryJson<SnapshotRow>(url, `select json_agg(r) from (select snapshot_id, source, sleeper_id, name, position, team, fpts, stats from projection_snapshot_rows where snapshot_id in (${ids}) and sleeper_id is not null) r`);
    const kickoff = new Map<string, number>();
    for (const g of games.filter((x) => x.week === week && x.kickoff_at)) {
      kickoff.set(g.away_team, Date.parse(g.kickoff_at!));
      kickoff.set(g.home_team, Date.parse(g.kickoff_at!));
    }
    const finals = finalProjections(metas, saved, (team) => (team ? kickoff.get(team) ?? null : null));
    finalsLog[week] = finals.counts;

    const truth = new Map(actuals.filter((a) => a.week === week && actualPlayed(a.stats)).map((a) => [a.sleeper_id, a]));
    const universe = new Map<string, ReportPosition>();
    for (const [id, a] of truth) {
      const pos = reportPosition(a.position);
      if (pos) universe.set(id, pos);
    }
    for (const bySource of finals.bySource.values()) {
      for (const [id, f] of bySource) {
        const pos = reportPosition(f.row.position);
        if (pos && !universe.has(id)) universe.set(id, pos);
      }
    }

    for (const [id, position] of universe) {
      const proj: Record<string, ProjectionPoint> = {};
      const perSource: Partial<Record<ProjSourceId, { stats: Record<string, number>; fpts: number | null }>> = {};
      for (const source of ["sleeper", "espn", "fantasypros", "numberfire"] as const) {
        const f = finals.bySource.get(source)?.get(id);
        if (!f) continue;
        perSource[source] = { stats: f.row.stats ?? {}, fpts: f.row.fpts };
        // FantasyPros / numberFire are graded on their stat lines, scored like everyone else's.
        proj[source] = { fpts: computeLeagueFpts(f.row.stats ?? {}, SCORING, position), stats: f.row.stats ?? {} };
      }
      const blend = blendSourceProjections(perSource, position, SCORING);
      if (blend) proj.blend = { fpts: blend.fpts, stats: blend.stats ?? {} };
      const l4 = last4(id, season, week);
      if (l4) proj.last4 = { fpts: computeLeagueFpts(l4.stats, SCORING, position), stats: l4.stats };
      for (const variant of ["alone", "vegas", "vegas_core", "vegas_nodef", "vegas_no8"] as const) {
        const m = modelFile?.variants[variant]?.[String(week)]?.[id];
        if (m) proj[`model_${variant}`] = { fpts: computeLeagueFpts(m, SCORING, position), stats: m };
      }
      const t = truth.get(id);
      const ry = rookieYear.get(id);
      rows.push({
        season, week, playerId: id, position, rookie: ry == null ? undefined : ry === season, played: !!t,
        actual: t ? { fpts: computeLeagueFpts(t.stats, SCORING, position), stats: t.stats } : { fpts: 0, stats: {} },
        proj,
      });
    }
  }
  console.log(`${rows.length} rows (${rows.filter((r) => r.played).length} played) · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  for (const [week, c] of Object.entries(finalsLog)) {
    console.log(`  week ${week} finals: ${Object.entries(c).map(([s, n]) => `${s} ${n.live} live / ${n.backfill} backfill / ${n.dropped} dropped`).join(" · ")}`);
  }

  const tables: { title: string; card: ReportCard }[] = [];
  const has = (id: string) => rows.some((r) => r.proj[id] !== undefined);
  // Sources that list everyone (a player missing = projected 0). ESPN lists only its ~600 most-owned, so it
  // goes head to head on the players it lists, like FantasyPros and numberFire.
  const main = ["sleeper", "blend", "last4", "model_alone", "model_vegas", "model_vegas_core", "model_vegas_nodef", "model_vegas_no8"].filter(has).map((id) => SOURCES[id]);
  tables.push({ title: `Main: ${main.map((s) => s.label).join(", ")}`, card: buildReportCard(rows, main, { depth: DEPTH }) });
  for (const partial of ["espn", "fantasypros", "numberfire"].filter(has)) {
    const sources = [SOURCES[partial], ...main];
    tables.push({ title: `${SOURCES[partial].label} head to head, on the players it lists`, card: buildReportCard(rows, sources, { depth: DEPTH }) });
  }

  const text = tables.map((t) => `== ${t.title} ==\n${formatReportCard(t.card)}`).join("\n\n");
  console.log("\n" + text);
  const base = path.join(BACKTEST_DIR, `report-card-${season}`);
  writeJson(`${base}.json`, { builtAt: new Date().toISOString(), season, weeks, scoring: SCORING, finals: finalsLog, tables });
  fs.writeFileSync(`${base}.md`, "```\n" + text + "\n```\n");
  console.log(`\nSaved ${base}.json and .md`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
