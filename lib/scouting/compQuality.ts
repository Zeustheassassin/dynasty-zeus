// ============================================================
// Player comps: each charted game's "how good" tally (player comps C3,
// 2026-12-11). Pure; client-safe. playerComps.ts has the measures
// (COMP_QUALITY) and the maths; this file reads them off the charting.
// ============================================================
// Two kinds of number, both the app's own:
//
//   "above"  points above what the position's difficulty model expects on
//            the same plays (aboveExpected.ts, aggregateMerge.ts): a
//            receiver's or tight end's routes open, a back's runs succeeding,
//            a QB's throw value, a tight end's blocks won. A game's tally is
//            its plays and their summed residual (actual − expected), so two
//            halves of a prospect's games add up to exactly his number on
//            those games. The model is the one the AE columns use, fit on
//            every charted play (the April import included, as the columns
//            do); only in-app games are then read (compPlayers).
//   "rate"   the charted rates the AE Score counts beside them, with the
//            same rules for what counts (chartedComponents.ts, tagStats.ts):
//            drops, sacks per pressured dropback, pass blocks won, and the
//            per-play tags' missed reads, late throws, better option missed
//            and release against press. A game's tally is its tries and hits.
//
// Nothing here is season-weighted or opponent-adjusted, and a tight end's
// man routes count in full: the comps put two prospects' charted games side
// by side as they were charted. So a number here can differ a little from
// the same-named column, which also reads imported games and weights seasons.
// ============================================================
import type { QBPlay, RBPlay, TEPlay } from "../types";
import { qbThrowResiduals, rbRunResiduals, teBlockResiduals, teRouteResiduals } from "./aboveExpected";
import { parseTagCells, wrGameResiduals, type ProspectGameRouteTagCellsRow, type WRSampleGame } from "./aggregateMerge";
import { QB_CHARTED, RB_CHARTED, WR_CHARTED } from "./chartedComponents";
import { emptyQuality, type CompPosition, type CompSources, type QualityTally } from "./playerComps";

/** What the "how good" tallies read on top of the fingerprint's sources. */
export interface QualitySources extends CompSources {
  /** Every charted game (its era and season place a WR route in the WR model). */
  games: readonly WRSampleGame[];
  /** prospect_game_route_tag_cells (migration 064): a WR game's tagged routes. */
  routeTagCells: readonly ProspectGameRouteTagCellsRow[];
}

type Tallies = Map<string, QualityTally>;

function add(position: CompPosition, out: Tallies, gameId: string, key: string, reps: number, sum: number): void {
  if (!(reps > 0)) return;
  let t = out.get(gameId);
  if (!t) { t = emptyQuality(position); out.set(gameId, t); }
  const cell = t[key];
  if (!cell) return;
  cell[0] += reps;
  cell[1] += sum;
}

const charted = <T>(defs: readonly { key: string; of: (row: T) => { n: number; hits: number } | null }[], key: string) => {
  const def = defs.find((d) => d.key === key);
  if (!def) throw new Error(`compQuality: no charted component ${key}`);
  return def.of;
};
/** A per-play tag as tries and hits: null on a play it doesn't apply to (or charted before the tags). */
const tag = (value: unknown, hit: (v: unknown) => boolean = (v) => v === true) => (value == null ? null : { n: 1, hits: hit(value) ? 1 : 0 });

const INSIDE_RUNS: ReadonlySet<string> = new Set(["inside_zone", "inside_man_gap"]);
const OUTSIDE_RUNS: ReadonlySet<string> = new Set(["outside_zone", "outside_man_gap"]);

function rbQuality(plays: readonly RBPlay[], wants: (key: string) => boolean): Tallies {
  const out: Tallies = new Map();
  const list = plays as RBPlay[];
  // The run-type model is a second fit: only when a slice that reads it is wanted.
  const headline = rbRunResiduals(list), byRunType = wants("srae_in") || wants("srae_out") ? rbRunResiduals(list, true) : new Map<string, number>();
  const passBlock = charted(RB_CHARTED, "ch_rb_pb"), drop = charted(RB_CHARTED, "ch_rb_drop"), open = charted(RB_CHARTED, "ch_rb_open");
  for (const pl of plays) {
    const r = headline.get(pl.id);
    if (r != null) add("RB", out, pl.game_id, "srae", 1, r);
    // Inside and outside against the model that knows the run type, as the SRAE Outside / Inside columns are.
    const rt = byRunType.get(pl.id);
    if (rt != null && INSIDE_RUNS.has(pl.run_type)) add("RB", out, pl.game_id, "srae_in", 1, rt);
    if (rt != null && OUTSIDE_RUNS.has(pl.run_type)) add("RB", out, pl.game_id, "srae_out", 1, rt);
    for (const [key, c] of [["pass_block", passBlock(pl)], ["drop", drop(pl)], ["open", open(pl)], ["missed_read", tag(pl.missed_read)]] as const) {
      if (c) add("RB", out, pl.game_id, key, c.n, c.hits);
    }
  }
  return out;
}

function qbQuality(plays: readonly QBPlay[]): Tallies {
  const out: Tallies = new Map();
  const resid = qbThrowResiduals(plays);
  const sacked = charted(QB_CHARTED, "ch_qb_p2s");
  for (const pl of plays) {
    const r = resid.get(pl.id);
    if (r != null) {
      add("QB", out, pl.game_id, "aae", 1, r);
      const depth = pl.depth_zone?.split("_")[0];
      if (depth === "deep" || depth === "mid" || depth === "short") add("QB", out, pl.game_id, `aae_${depth}`, 1, r);
    }
    for (const [key, c] of [
      ["sacked", sacked(pl)],
      ["late", tag(pl.release_timing, (v) => v === "late")],
      ["better", tag(pl.better_option_missed)],
      ["run_success", tag(pl.run_success)],
    ] as const) {
      if (c) add("QB", out, pl.game_id, key, c.n, c.hits);
    }
  }
  return out;
}

function teQuality(plays: readonly TEPlay[]): Tallies {
  const out: Tallies = new Map();
  const list = plays as TEPlay[];
  const routes = teRouteResiduals(list), blocks = teBlockResiduals(list);
  for (const pl of plays) {
    const r = routes.get(pl.id), b = blocks.get(pl.id);
    if (r != null) add("TE", out, pl.game_id, "saer", 1, r);
    if (b != null) add("TE", out, pl.game_id, "saeb", 1, b);
    const press = tag(pl.press_release, (v) => v === "won");
    if (press) add("TE", out, pl.game_id, "press_win", press.n, press.hits);
  }
  return out;
}

const WR_COVERAGE_KEY: Readonly<Record<string, string>> = { man: "sae_man", zone: "sae_zone", press: "sae_press" };

function wrQuality(src: QualitySources): Tallies {
  const out: Tallies = new Map();
  for (const r of wrGameResiduals([...(src.routeCells ?? [])], src.games, src.routeTagCells)) {
    add("WR", out, r.game_id, "sae", r.n, r.resid);
    if (r.core) add("WR", out, r.game_id, "sae_core", r.n, r.resid);
    const byCoverage = WR_COVERAGE_KEY[r.coverage];
    if (byCoverage) add("WR", out, r.game_id, byCoverage, r.n, r.resid);
  }
  const drop = WR_CHARTED.find((d) => d.key === "ch_wr_drop");
  for (const row of src.routeCounts) {
    const c = drop?.of(row);
    if (c) add("WR", out, row.game_id, "drop", c.den, c.num);
  }
  for (const row of src.routeTagCells) {
    for (const c of parseTagCells(row.cells)) {
      if (c.press_release != null) add("WR", out, row.game_id, "press_win", c.n, c.press_release === "won" ? c.n : 0);
    }
  }
  return out;
}

/**
 * Each charted game's "how good" tally at one position (every game; compPlayers keeps the in-app ones). `only`
 * names the measures a caller will read (the card: the shown ones), so a model no wanted measure needs isn't fit;
 * the rest of a tally then stays empty. Without it every measure is built (the fit).
 */
export function qualityGameTallies(position: CompPosition, src: QualitySources, only?: ReadonlySet<string>): Map<string, QualityTally> {
  const wants = (key: string) => !only || only.has(key);
  switch (position) {
    case "RB": return rbQuality(src.rbPlays, wants);
    case "QB": return qbQuality(src.qbPlays);
    case "TE": return teQuality(src.tePlays);
    case "WR": return wrQuality(src);
  }
}
