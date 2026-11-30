// ============================================================
// CB shadows (stage 7 of the 2026-11-29 prediction-model plan): the user's
// weekly call that one corner follows one receiver. PFF's tier has no
// corner-vs-receiver rows (defense/coverage_matchup returned 0 rows for the
// NFL, 11/28), so who shadows whom is the user's call; what the corner is
// worth comes from PFF's per-defender coverage numbers.
// ============================================================
// A corner's profile, from his games this season and last (PFF's defense
// report: coverage snaps, targets, catches and yards allowed):
//   targets per coverage snap, yards per target, catch rate, each one his
//   weighted total pulled toward the league's outside corners by pseudo
//   snaps / targets (SHADOW_PRIOR), then ÷ the league's: 0.80 targets =
//   QBs throw his way 20% less than at an average outside corner.
// With the call, the receiver's outside AND slot tilts (he follows him
// inside) are taken out (the corner replaces his defense's average) and the
// corner's own numbers go on directly: his targets per route × the corner's
// target ratio (the share regression reads targets per route at ~0.7–0.9,
// so his share moves a little less than the ratio; the core split: his
// target estimate × it), yards per target × the corner's yards-per-target
// ratio, catch rate × the corner's catch ratio. There's no data to fit how
// much a shadow moves a line (no corner-vs-receiver rows), so this reads
// the corner's numbers at face value: a judgment call, marked as such in
// the reasons and kept out of the model's own line (the cron saves the line
// with the call apart: "model + your calls" is graded on its own, stage 11).
// Pure.
// ============================================================

import { DEFENSE_STAT_INDEX, type DefenseTilts, type PlayerOverride } from "./defenseLayer";

/** One corner-game from PFF's defense report (the counts the profile reads). */
export interface CornerGame {
  season: number;
  week: number;
  /** snap_counts_coverage, targets, receptions, yards allowed; snap_counts_corner / snap_counts_slot = where he lined up. */
  stats: Record<string, number>;
}

/** The league's outside corners: targets per coverage snap, yards per target, catch rate allowed. */
export interface CornerBaseline {
  tgtPerCov: number;
  ypt: number;
  catch: number;
}

/** Pseudo coverage snaps / targets of the league's outside-corner average mixed into a corner's own; his games' weight
 *  halves every `halfLife` of his games. Judgment calls (nothing to fit them on): ~6 games of coverage snaps, ~30 targets. */
export const SHADOW_PRIOR = { covSnaps: 200, targets: 30, halfLife: 8 } as const;

/** PFF's outside corners 2023–2025 (≥ 2/3 of their alignment snaps outside; .model-data/pff, counted 11/30: 0.138 / 7.78 /
 *  0.620 in 2023, 0.131 / 7.72 / 0.626 in 2024, 0.130 / 7.44 / 0.598 in 2025; 2018–2025 0.137 / 7.81 / 0.618). */
export const DEFAULT_CORNER_BASELINE: CornerBaseline = { tgtPerCov: 0.133, ypt: 7.65, catch: 0.615 };

const n = (s: Record<string, number>, k: string) => (Number.isFinite(s[k]) ? s[k] : 0);

/** An outside corner that game: at least 2/3 of his corner + slot snaps outside. */
export const outsideCornerGame = (g: Pick<CornerGame, "stats">) => {
  const out = n(g.stats, "snap_counts_corner"), slot = n(g.stats, "snap_counts_slot");
  return out + slot > 0 && out >= (2 / 3) * (out + slot);
};

/** The league's outside corners over the given corner-games. */
export function cornerBaseline(games: Iterable<CornerGame>): CornerBaseline {
  let cov = 0, tgt = 0, rec = 0, yd = 0;
  for (const g of games) {
    if (!outsideCornerGame(g)) continue;
    cov += n(g.stats, "snap_counts_coverage");
    tgt += n(g.stats, "targets");
    rec += n(g.stats, "receptions");
    yd += n(g.stats, "yards");
  }
  if (!(cov > 0 && tgt > 0)) return DEFAULT_CORNER_BASELINE;
  return { tgtPerCov: tgt / cov, ypt: yd / tgt, catch: rec / tgt };
}

export interface CornerProfile {
  /** His shrunk rate ÷ the league's (1 = average outside corner). */
  tgt: number;
  ypt: number;
  catch: number;
  /** Weighted coverage snaps and targets behind it. */
  covSnaps: number;
  targets: number;
  games: number;
}

/** A corner's profile before a game (season, week), from his games this season and last. */
export function cornerProfile(games: readonly CornerGame[], season: number, week: number, base: CornerBaseline = DEFAULT_CORNER_BASELINE): CornerProfile {
  const order = season * 100 + week;
  const list = games.filter((g) => g.season * 100 + g.week < order && g.season >= season - 1).sort((a, b) => (b.season * 100 + b.week) - (a.season * 100 + a.week));
  let cov = 0, tgt = 0, rec = 0, yd = 0, w = 0;
  list.forEach((g, ago) => {
    const wt = Math.pow(0.5, ago / SHADOW_PRIOR.halfLife);
    cov += wt * n(g.stats, "snap_counts_coverage");
    tgt += wt * n(g.stats, "targets");
    rec += wt * n(g.stats, "receptions");
    yd += wt * n(g.stats, "yards");
    w += wt;
  });
  const kc = SHADOW_PRIOR.covSnaps, kt = SHADOW_PRIOR.targets;
  const tgtRate = (tgt + kc * base.tgtPerCov) / (cov + kc);
  const ypt = (yd + kt * base.ypt) / (tgt + kt);
  const catchRate = (rec + kt * base.catch) / (tgt + kt);
  return { tgt: tgtRate / base.tgtPerCov, ypt: ypt / base.ypt, catch: catchRate / base.catch, covSnaps: cov, targets: tgt, games: w };
}

/** One call: `cornerId` (PFF) of `defense` follows `receiver` (gsis) this week. */
export interface ShadowCall {
  receiver: string;
  defense: string;
  cornerId: number;
  name: string;
  profile: CornerProfile;
}

/** The receiver's matchup with the corner on him: his defense's outside and slot tilts taken out (1), the corner's
 *  ratios on his targets per route, yards per target and catch rate. */
export function shadowOverride(base: DefenseTilts, call: Pick<ShadowCall, "profile">): PlayerOverride {
  const tilt = Float64Array.from(base.tilt);
  for (const g of ["wide", "slot"] as const) {
    for (const family of ["tgt", "ypt", "catch"] as const) {
      const k = DEFENSE_STAT_INDEX.get(`${family}_${g}`);
      if (k != null) tilt[k] = 1;
    }
  }
  const p = call.profile;
  return { tilts: { defense: base.defense, tilt, games: base.games }, direct: { tprr: p.tgt, ypt: p.ypt, catch: p.catch }, coreTgt: p.tgt };
}

// ── The hub's corner list ────────────────────────────────────

export interface CornerOption {
  pffId: number;
  name: string;
  /** Games and coverage snaps this season (last season's when he has none this season). */
  games: number;
  coverage: number;
  /** Share of his corner + slot snaps outside. */
  outsideShare: number;
  season: number;
  lastWeek: number;
}

export type CornerRow = { pff_player_id: number; name: string | null; position: string | null; season: number; week: number; cov: number | null; corner: number | null; slot: number | null };

/** The Projections Hub's corner list (hooks/useShadowCalls.ts): a defense's corners from PFF rows: this season's (else last season's), most coverage snaps first. */
export function cornerOptions(rows: readonly CornerRow[], season: number, limit = 8): CornerOption[] {
  const isCorner = (r: CornerRow) => /CB$/i.test(r.position ?? "") || (r.corner ?? 0) + (r.slot ?? 0) >= 10;
  const by = new Map<number, Map<number, { name: string; games: number; cov: number; out: number; slot: number; lastWeek: number }>>();
  for (const r of rows) {
    if (!isCorner(r)) continue;
    let seasons = by.get(r.pff_player_id);
    if (!seasons) by.set(r.pff_player_id, (seasons = new Map()));
    const a = seasons.get(r.season) ?? { name: r.name ?? `PFF #${r.pff_player_id}`, games: 0, cov: 0, out: 0, slot: 0, lastWeek: 0 };
    a.games++;
    a.cov += r.cov ?? 0;
    a.out += r.corner ?? 0;
    a.slot += r.slot ?? 0;
    a.lastWeek = Math.max(a.lastWeek, r.week);
    if (r.name) a.name = r.name;
    seasons.set(r.season, a);
  }
  const out: CornerOption[] = [];
  for (const [pffId, seasons] of by) {
    const s = seasons.get(season) ? season : season - 1;
    const a = seasons.get(s);
    if (!a) continue;
    out.push({ pffId, name: a.name, games: a.games, coverage: a.cov, outsideShare: a.out + a.slot > 0 ? a.out / (a.out + a.slot) : 0, season: s, lastWeek: a.lastWeek });
  }
  return out.sort((x, y) => (y.season - x.season) || (y.coverage - x.coverage)).slice(0, limit);
}
