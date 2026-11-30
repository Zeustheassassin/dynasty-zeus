// ============================================================
// A finished week's finals and graded rows (stage 6 of the 2026-11-29
// prediction-model plan). Pure: saved rows in, table rows out.
// ============================================================
// Finals: every source's last save before each player's kickoff
// (snapshotFinals.ts). The model's saves (projection_model_runs / _rows)
// enter as three more sources:
//   model        the live saves (+ Vegas where a line was posted, else alone)
//   model_alone  the same saves, model-alone lines
//   model_retro  the week projected afterwards from the games before it,
//                with who played known (the backtest's version)
//   model_calls  (stage 11) the live saves with the user's calls: the line
//                with them where a call changed it (projection_model_rows
//                .calls), the model's own line everywhere else, so it grades
//                on the same players as the model
// The model's pre-kickoff saves hold only players whose game hadn't kicked
// off, so a player's final is always a save made before his game.
//
// Graded rows: each player who played or was projected by any source, his
// real points and every source's final points, all with DEFAULT_SCORING (the
// report card's scoring; the hub rescores the finals per league). The app's
// consensus ("blend") is rebuilt from the four outside sources the way
// useProjections builds it (blend.ts). Stage 11: the model's saved ranges
// (bust / median / boom, spike and dud) ride along for the range grade, and
// which calls applied (the "your calls" grade); GRADE_VERSION rebuilds the
// weeks graded before a change to the rows.
// ============================================================

import { computeLeagueFpts, DEFAULT_SCORING } from "../helpers/scoring";
import { blendSourceProjections, type ProjSourceId } from "./blend";
import { isReportPosition, type GradedSource, type GradeRow, type ReportPosition } from "./reportCard";
import { finalProjections, type FinalsResult, type SavedRange, type SnapshotMeta, type SnapshotRow } from "./snapshotFinals";
import { callKinds, type CallsLine } from "./playerCalls";
import { hasProjectedVolume } from "./sourceRows";

export const OUTSIDE_SOURCES = ["sleeper", "espn", "fantasypros", "numberfire"] as const;
export const MODEL_SOURCES = ["model", "model_alone", "model_retro", "model_calls"] as const;
/** The graded rows' layout: a grade built with an older one is rebuilt (2 = stage 11: ranges and calls). */
export const GRADE_VERSION = 2;
export type FinalSource = (typeof OUTSIDE_SOURCES)[number] | (typeof MODEL_SOURCES)[number];

/** How each source is graded (missingAsZero: a player it doesn't list was projected 0). ESPN lists only its
 *  ~600 most-owned, FantasyPros its free top 10, numberFire its own list: they're graded on the players they list. */
export const GRADED_SOURCES: Readonly<Record<FinalSource | "blend", GradedSource>> = {
  model: { id: "model", label: "Model", missingAsZero: true },
  model_alone: { id: "model_alone", label: "Model, no Vegas", missingAsZero: true },
  model_retro: { id: "model_retro", label: "Model (retro)", missingAsZero: true },
  model_calls: { id: "model_calls", label: "Model + your calls", missingAsZero: true },
  sleeper: { id: "sleeper", label: "RotoWire (Sleeper)", missingAsZero: true },
  blend: { id: "blend", label: "App consensus", missingAsZero: true },
  espn: { id: "espn", label: "ESPN", missingAsZero: false },
  fantasypros: { id: "fantasypros", label: "FantasyPros", missingAsZero: false },
  numberfire: { id: "numberfire", label: "numberFire", missingAsZero: false },
};

// ── The model's saves as snapshots ───────────────────────────

export interface ModelRunMeta {
  id: string;
  kind: string;
  label: string;
  taken_at: string;
}

export interface ModelRowLite {
  run_id: string;
  sleeper_id: string | null;
  name: string | null;
  position: string;
  team: string;
  fpts: number | null;
  stats: Record<string, number>;
  stats_alone: Record<string, number> | null;
  /** Stage 7 / 11: the line with the user's calls (absent before migration 114 or with none). */
  calls?: CallsLine | null;
  /** Stage 10: the saved range (absent before migration 117). */
  range?: SavedRange | null;
}

/** The model's runs and rows in snapshotFinals' shapes: live runs carry model + model_alone + model_calls, the retro run
 *  model_retro (as that source's after-the-week save). */
export function modelSnapshots(runs: readonly ModelRunMeta[], rows: readonly ModelRowLite[]): { metas: SnapshotMeta[]; rows: SnapshotRow[] } {
  const kindOf = new Map(runs.map((r) => [r.id, r.kind]));
  const counts = new Map<string, number>();
  for (const r of rows) if (r.sleeper_id) counts.set(r.run_id, (counts.get(r.run_id) ?? 0) + 1);
  const metas = runs.map((r): SnapshotMeta => {
    const n = counts.get(r.id) ?? 0;
    return r.kind === "retro"
      ? { id: r.id, kind: "backfill", label: "backfill:model_retro", taken_at: r.taken_at, sources: { model_retro: n } }
      : { id: r.id, kind: r.kind === "pre_kickoff" ? "pre_kickoff" : "routine", label: r.label, taken_at: r.taken_at, sources: { model: n, model_alone: n, model_calls: n } };
  });
  const out: SnapshotRow[] = [];
  for (const r of rows) {
    if (!r.sleeper_id || !kindOf.has(r.run_id)) continue;
    const base = { snapshot_id: r.run_id, sleeper_id: r.sleeper_id, name: r.name ?? r.sleeper_id, position: r.position, team: r.team };
    if (kindOf.get(r.run_id) === "retro") {
      out.push({ ...base, source: "model_retro", fpts: r.fpts, stats: r.stats, range: r.range ?? null });
      continue;
    }
    out.push({ ...base, source: "model", fpts: r.fpts, stats: r.stats, range: r.range ?? null });
    const alone = r.stats_alone ?? r.stats;
    out.push({ ...base, source: "model_alone", fpts: r.stats_alone ? computeLeagueFpts(alone, DEFAULT_SCORING, r.position) : r.fpts, stats: alone });
    // "Model + your calls": the line with the calls where one changed it, else the model's own.
    out.push(r.calls
      ? { ...base, source: "model_calls", fpts: r.calls.fpts, stats: r.calls.stats ?? {}, kinds: callKinds(r.calls) }
      : { ...base, source: "model_calls", fpts: r.fpts, stats: r.stats });
  }
  return { metas, rows: out };
}

/** Every source's finals for one week: outside saves and the model's together. */
export function weekFinals(
  outside: { metas: readonly SnapshotMeta[]; rows: readonly SnapshotRow[] },
  model: { runs: readonly ModelRunMeta[]; rows: readonly ModelRowLite[] },
  kickoffFor: (team: string | null) => number | null
): FinalsResult {
  const m = modelSnapshots(model.runs, model.rows);
  return finalProjections([...outside.metas, ...m.metas], [...outside.rows, ...m.rows], kickoffFor);
}

export interface FinalTableRow {
  season: number;
  week: number;
  source: string;
  sleeper_id: string;
  name: string | null;
  position: string;
  team: string | null;
  fpts: number | null;
  stats: Record<string, number>;
  final_from: "live" | "backfill" | "retro";
  taken_at: string | null;
}

/** projection_week_finals rows. */
export function finalTableRows(season: number, week: number, finals: FinalsResult): FinalTableRow[] {
  const out: FinalTableRow[] = [];
  for (const [source, byPlayer] of finals.bySource) {
    for (const [id, f] of byPlayer) {
      out.push({
        season, week, source, sleeper_id: id, name: f.row.name ?? null, position: f.row.position, team: f.row.team,
        fpts: f.row.fpts, stats: f.row.stats ?? {}, final_from: source === "model_retro" ? "retro" : f.from, taken_at: f.takenAt,
      });
    }
  }
  return out;
}

// ── Graded rows ──────────────────────────────────────────────

/** One graded player-week, compact (projection_week_grades.rows): real points `a`, finals by source `p`; stage 11:
 *  each model source's saved range `r` ([p20, p50, p80, spike line, spike chance, dud line, dud chance], DEFAULT_SCORING,
 *  given he plays; dud null when not rated) and the calls on his "model + your calls" final `k` (callKinds). */
export interface CompactGradeRow {
  id: string;
  name: string | null;
  pos: ReportPosition;
  rookie?: boolean;
  played: boolean;
  a: number;
  p: Record<string, number>;
  r?: Record<string, CompactRange>;
  k?: string;
}

export type CompactRange = [number, number, number, number, number, number | null, number | null];

const compactRange = (r: SavedRange | null | undefined): CompactRange | null =>
  r && Number.isFinite(r.p20) && Number.isFinite(r.p80)
    ? [r.p20, r.p50, r.p80, r.spikeLine, r.spike, r.dudLine ?? null, r.dud ?? null]
    : null;

export interface ActualLine {
  sleeper_id: string;
  position: string;
  stats: Record<string, number>;
}

/** A real line counts as played with offensive snaps or any volume (report-card.ts). */
export const actualPlayed = (stats: Record<string, number>) => (stats.off_snp ?? 0) > 0 || hasProjectedVolume(stats);

const round2 = (x: number) => Math.round(x * 100) / 100;

/** The players to grade (who played + anyone a source projected), their real points and every source's final. */
export function gradeRows(
  finals: FinalsResult, actuals: readonly ActualLine[], rookieYear: ReadonlyMap<string, number>, season: number
): CompactGradeRow[] {
  const truth = new Map(actuals.filter((a) => actualPlayed(a.stats)).map((a) => [a.sleeper_id, a]));
  const universe = new Map<string, { pos: ReportPosition; name: string | null }>();
  for (const [id, a] of truth) if (isReportPosition(a.position)) universe.set(id, { pos: a.position, name: null });
  for (const bySource of finals.bySource.values()) {
    for (const [id, f] of bySource) {
      const u = universe.get(id);
      if (u) {
        u.name ??= f.row.name ?? null;
        continue;
      }
      if (isReportPosition(f.row.position)) universe.set(id, { pos: f.row.position, name: f.row.name ?? null });
    }
  }

  const out: CompactGradeRow[] = [];
  for (const [id, { pos, name }] of universe) {
    const p: Record<string, number> = {};
    const perSource: Partial<Record<ProjSourceId, { stats: Record<string, number>; fpts: number | null }>> = {};
    for (const source of OUTSIDE_SOURCES) {
      const f = finals.bySource.get(source)?.get(id);
      if (!f) continue;
      perSource[source] = { stats: f.row.stats ?? {}, fpts: f.row.fpts };
      // Every source graded on its stat line, scored the same way (FantasyPros / numberFire too).
      p[source] = round2(computeLeagueFpts(f.row.stats ?? {}, DEFAULT_SCORING, pos));
    }
    const blend = blendSourceProjections(perSource, pos, DEFAULT_SCORING);
    if (blend) p.blend = blend.fpts;
    const ranges: Record<string, CompactRange> = {};
    let kinds = "";
    for (const source of MODEL_SOURCES) {
      const f = finals.bySource.get(source)?.get(id);
      if (!f) continue;
      p[source] = round2(computeLeagueFpts(f.row.stats ?? {}, DEFAULT_SCORING, pos));
      const r = compactRange(f.row.range);
      if (r) ranges[source] = r;
      if (source === "model_calls" && f.row.kinds) kinds = f.row.kinds;
    }
    const t = truth.get(id);
    const ry = rookieYear.get(id);
    out.push({
      id, name, pos, ...(ry == null ? {} : { rookie: ry === season }), played: !!t,
      a: t ? round2(computeLeagueFpts(t.stats, DEFAULT_SCORING, pos)) : 0, p,
      ...(Object.keys(ranges).length ? { r: ranges } : {}), ...(kinds ? { k: kinds } : {}),
    });
  }
  return out.sort((x, y) => y.a - x.a);
}

/** Compact rows back into the report card's rows (points and the model's ranges: no per-stat grades). */
export function toGradeRows(season: number, week: number, rows: readonly CompactGradeRow[]): GradeRow[] {
  return rows.map((r) => ({
    season, week, playerId: r.id, name: r.name, position: r.pos, rookie: r.rookie, played: r.played,
    actual: { fpts: r.a, stats: {} },
    proj: Object.fromEntries(Object.entries(r.p).map(([k, v]) => {
      const rg = r.r?.[k];
      return [k, rg ? { fpts: v, p20: rg[0], p50: rg[1], p80: rg[2], spikeLine: rg[3], spike: rg[4], dudLine: rg[5], dud: rg[6] } : { fpts: v }];
    })),
  }));
}

/** Newest save behind a week's finals (outside or model): when it changes, the finals are rebuilt. */
export function newestSave(takenAt: readonly (string | null | undefined)[]): string | null {
  let best: number | null = null;
  for (const t of takenAt) {
    const ms = t ? Date.parse(t) : NaN;
    if (Number.isFinite(ms) && (best == null || ms > best)) best = ms;
  }
  return best == null ? null : new Date(best).toISOString();
}

/** A week's grade is out of date: never built, newer actuals (stat corrections), or a newer save. */
export function gradeStale(
  grade: { finals_built_at: string | null; actuals_at: string | null; version?: number | null } | undefined, actualsAt: string | null, newest: string | null
): boolean {
  if (!actualsAt) return false;
  if (!grade) return true;
  if ((grade.version ?? 1) < GRADE_VERSION) return true;
  const ms = (s: string | null) => (s ? Date.parse(s) : -Infinity);
  return ms(grade.actuals_at) < ms(actualsAt) || ms(grade.finals_built_at) < ms(newest);
}
