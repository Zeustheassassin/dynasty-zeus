"use client";
import { useMemo, type ReactNode } from "react";
import StatsTableShell, { StatRow, ColDef, MinFilterDef } from "./StatsTableShell";

/** The column groups the table's Core view shows (site revamp R16); Expanded shows every column. */
const RB_CORE_GROUPS = ["Identity", "Role Fit", "Advanced", "SRAE Breakdown", "Run Splits", "Receiving", "PFF Grades"] as const;
import { computeRBAboveExpected, computeRBRunSliceSRAE } from "../../../lib/scouting/aboveExpected";
import { computeRBRoleFits } from "../../../lib/scouting/roleFitRB";
import type { Prospect, ScoutingGame, RBPlay } from "../../../lib/types";
import { isRBRun } from "../../../lib/scouting/chartedCounts";
import { isCountOnlyRoute } from "../../../lib/scouting/routeVariants";
import { RB_RUN_SPLITS, RB_SPLIT_MIN_CARRIES, rbRunSplitTotals, yardsPerCarry, type RBRunSplitKey } from "../../../lib/scouting/rbCarry";
import { roleFitCols, roleFitRow } from "./roleFitCols";
import { pffCols, pffRow } from "./pffCols";
import { tagCols, tagRow, tagValuesFor } from "./tagCols";
import { sampleGameCounts, sampleGameToProspect } from "../../../lib/scouting/sampleGames";
import { contextCols } from "./contextCols";
import type { TagStatValue } from "../../../lib/scouting/tagStats";
import type { PffTotals } from "../../../lib/pff/totals";

interface Props {
  prospects: Prospect[];
  games: ScoutingGame[];
  rbPlays: RBPlay[];
  loading?: boolean;
  draftYearFilter?: number | null;
  onSelectProspect?: (p: Prospect) => void;
  /** PFF over each prospect's charted games (ScoutingHub). */
  pffTotals?: Map<string, PffTotals>;
  /** Per-prospect game-context fields (contextCols.ts). */
  contextExtras?: Map<string, Record<string, number | null>>;
  /** The start of the table's toolbar (Analysis hands down the class picker). */
  toolbarStart?: ReactNode;
}


// The run splits (rbCarry.ts; the user, 2026-12-30): success rate beside yards per carry for zone, man / gap,
// inside and outside runs, the same numbers as the prospect report and the shared player page. A rate shows from
// 15 carries in the split (the report's bar for ranking it), so a handful of carries can't top the column.
const SPLIT_COL: Record<RBRunSplitKey, { short: string; width: number }> = {
  zone: { short: "Zone", width: 58 }, gap: { short: "Gap", width: 54 }, in: { short: "In", width: 50 }, out: { short: "Out", width: 52 },
};
const RUN_SPLIT_COLS: ColDef[] = [
  ...RB_RUN_SPLITS.map(({ key, what }): ColDef => ({
    key: `sp_${key}_pct`, label: `${SPLIT_COL[key].short}%`, group: "Run Splits", fmt: "pct", colorDir: 1, width: SPLIT_COL[key].width + 4,
    tooltip: `Success rate on ${what}. Min. ${RB_SPLIT_MIN_CARRIES} such carries. Read it beside the yards per carry: high success with middling yards is clearing the bar, lower success with high yards is fewer, bigger runs.`,
    weightBy: `sp_${key}_n`, counts: { hit: `sp_${key}_won`, of: `sp_${key}_n` },
  })),
  ...RB_RUN_SPLITS.map(({ key, what }): ColDef => ({
    key: `sp_${key}_ypc`, label: `${SPLIT_COL[key].short} Y/C`, group: "Run Splits", fmt: "dec1", colorDir: 1, width: SPLIT_COL[key].width + 18,
    tooltip: `Yards per carry on ${what}: each carry's gain from its play-by-play line (a run called back counts for what it gained; a carry with no line is left out). Min. ${RB_SPLIT_MIN_CARRIES} carries with yards.`,
    weightBy: `sp_${key}_yn`,
  })),
  ...RB_RUN_SPLITS.map(({ key, what }): ColDef => ({
    key: `sp_${key}_n`, label: `${SPLIT_COL[key].short}#`, group: "Run Splits", fmt: "count", width: SPLIT_COL[key].width, tooltip: `Carries on ${what}`,
  })),
];

export const RB_STAT_COLS: ColDef[] = [
  // Identity
  { key: "name",    label: "Name",   group: "Identity", fmt: "name",  sticky: true, width: 160 },
  { key: "yr",      label: "Yr",     group: "Identity", fmt: "yr",    width: 46 },
  { key: "g",       label: "G",      group: "Identity", fmt: "count", width: 40 },
  { key: "snaps",   label: "Snaps",  group: "Identity", fmt: "count", width: 52 },
  { key: "runs",    label: "Runs",   group: "Identity", fmt: "count", width: 48 },
  // Role buckets (lib/scouting/roleFitRB.ts)
  ...roleFitCols("RB"),
  // Advanced
  { key: "srae",         label: "SRAE",     group: "Advanced", fmt: "plusMinus", colorDir: 1,  width: 66, tooltip: "Success Rate Above Expected — each run judged against runs like it (formation and loaded box stacked; on tagged runs also hit behind the line, short yardage, 3rd/4th down), so a stuffed run into a loaded box costs less. Runs charted before the tags, with down and distance filled in from the play-by-play: short yardage only. Min. 15 runs. Older seasons count a little less.", leagueOverride: 0 },
  { key: "succ_pct",     label: "Succ%",    group: "Advanced", fmt: "pct",       colorDir: 1,  width: 60, tooltip: "Success rate on all rushing attempts", weightBy: "runs" },
  { key: "stuff_pct",    label: "Stuff%",   group: "Advanced", fmt: "pct",       colorDir: -1, width: 56, tooltip: "Run stuff rate (stopped at or behind LOS). In the AE Score by your table: nothing within 2 points of the average back, a plus under it, a penalty twice as steep over it, read at his sample.", weightBy: "runs" },
  // SRAE by run type (see computeRBRunSliceSRAE). Each run is judged against
  // the league's runs of the same run type, so each column nets to ~0 league-
  // wide. The league row weights each back by his runs in that slice.
  { key: "srae_out",  label: "Outside", group: "SRAE Breakdown", fmt: "plusMinus", colorDir: 1, width: 66, tooltip: "SRAE on outside runs (outside zone + outside man gap), each judged against outside runs like it (formation and loaded box stacked; tagged runs also hit behind the line, short yardage, 3rd/4th down). Min. 10 such runs.", weightBy: "srae_out_n" },
  { key: "srae_in",   label: "Inside",  group: "SRAE Breakdown", fmt: "plusMinus", colorDir: 1, width: 62, tooltip: "SRAE on inside runs (inside zone + inside man gap), each judged against inside runs like it (formation and loaded box stacked; tagged runs also hit behind the line, short yardage, 3rd/4th down). Min. 10 such runs.",    weightBy: "srae_in_n" },
  { key: "srae_zone", label: "Zone",    group: "SRAE Breakdown", fmt: "plusMinus", colorDir: 1, width: 58, tooltip: "SRAE on zone runs (outside + inside zone), each judged against zone runs like it (formation and loaded box stacked; tagged runs also hit behind the line, short yardage, 3rd/4th down). Min. 10 such runs.",             weightBy: "srae_zone_n" },
  { key: "srae_mg",   label: "Man Gap", group: "SRAE Breakdown", fmt: "plusMinus", colorDir: 1, width: 68, tooltip: "SRAE on man gap runs (outside + inside man gap), each judged against man gap runs like it (formation and loaded box stacked; tagged runs also hit behind the line, short yardage, 3rd/4th down). Min. 10 such runs.",  weightBy: "srae_mg_n" },
  ...RUN_SPLIT_COLS,
  // By Run Type
  { key: "oz_pct",   label: "OZ%",  group: "By Run Type", fmt: "pct", colorDir: 1, width: 54, tooltip: "Outside Zone success%", weightBy: "oz_n" },
  { key: "iz_pct",   label: "IZ%",  group: "By Run Type", fmt: "pct", colorDir: 1, width: 52, tooltip: "Inside Zone success%", weightBy: "iz_n" },
  { key: "omg_pct",  label: "OMG%", group: "By Run Type", fmt: "pct", colorDir: 1, width: 56, tooltip: "Outside Man Gap success%", weightBy: "omg_n" },
  { key: "img_pct",  label: "IMG%", group: "By Run Type", fmt: "pct", colorDir: 1, width: 56, tooltip: "Inside Man Gap success%", weightBy: "img_n" },
  { key: "oz_n",     label: "OZ#",  group: "By Run Type", fmt: "count", width: 48 },
  { key: "iz_n",     label: "IZ#",  group: "By Run Type", fmt: "count", width: 46 },
  { key: "omg_n",    label: "OMG#", group: "By Run Type", fmt: "count", width: 52 },
  { key: "img_n",    label: "IMG#", group: "By Run Type", fmt: "count", width: 52 },
  // By Formation
  { key: "gun_succ",  label: "Gun%",    group: "By Formation", fmt: "pct", colorDir: 1, width: 58, weightBy: "gun_n" },
  { key: "pistol_succ",label: "Pistol%",group: "By Formation", fmt: "pct", colorDir: 1, width: 64, weightBy: "pistol_n" },
  { key: "uc_succ",   label: "UC%",     group: "By Formation", fmt: "pct", colorDir: 1, width: 52, tooltip: "Under Center success%", weightBy: "uc_n" },
  { key: "gun_n",     label: "Gun#",    group: "By Formation", fmt: "count", width: 52 },
  { key: "pistol_n",  label: "Pstl#",  group: "By Formation", fmt: "count", width: 52 },
  { key: "uc_n",      label: "UC#",     group: "By Formation", fmt: "count", width: 46 },
  // Box Situations
  { key: "unloaded_succ", label: "Unldd%",  group: "Box Situations", fmt: "pct", colorDir: 1, width: 64, tooltip: "Success% vs unloaded box", weightBy: "unloaded_n" },
  { key: "loaded_succ",   label: "Ldd%",    group: "Box Situations", fmt: "pct", colorDir: 1, width: 56, tooltip: "Success% vs loaded box", weightBy: "loaded_n" },
  { key: "loaded_n",      label: "Ldd#",    group: "Box Situations", fmt: "count", width: 50 },
  // Blocking
  { key: "pb_succ",  label: "PB%",   group: "Blocking", fmt: "pct",   colorDir: 1,  width: 52, tooltip: "Pass Block success%. In the AE Score with run blocks as one Block%, each kind against its own average, through field time.", weightBy: "pb_n" },
  { key: "rb_succ",  label: "RB%",   group: "Blocking", fmt: "pct",   colorDir: 1,  width: 52, tooltip: "Run Block success%. In the AE Score with pass blocks as one Block%, each kind against its own average, through field time.", weightBy: "rb_n" },
  { key: "pb_n",     label: "PB#",   group: "Blocking", fmt: "count",               width: 48, tooltip: "Pass Block attempts" },
  { key: "rb_n",     label: "RB#",   group: "Blocking", fmt: "count",               width: 48, tooltip: "Run Block attempts" },
  { key: "decoy_n",  label: "Decoy", group: "Blocking", fmt: "count",               width: 52, tooltip: "Decoy plays" },
  // Receiving
  { key: "rec_routes",  label: "Routes",  group: "Receiving", fmt: "count", width: 58 },
  { key: "rec_tgts",    label: "Tgts",    group: "Receiving", fmt: "count", width: 48 },
  { key: "rec_tgt_pct", label: "Tgt%",    group: "Receiving", fmt: "pct", colorDir: 1, width: 54, weightBy: "rec_routes" },
  { key: "rec_catch_pct",label: "Catch%", group: "Receiving", fmt: "pct", colorDir: 1, width: 60, weightBy: "rec_tgts" },
  { key: "rec_open_pct", label: "Open%",  group: "Receiving", fmt: "pct", colorDir: 1, width: 58, tooltip: "% of routes where RB was open", weightBy: "rec_routes" },
  { key: "wr_aligned_pct",label: "WR%",  group: "Receiving", fmt: "pct", colorDir: 1, width: 52, tooltip: "% of snaps aligned as WR", weightBy: "raw_snaps" },
  // Raw
  { key: "raw_snaps",      label: "Snaps",    group: "Raw", fmt: "count", width: 52 },
  { key: "raw_runs",       label: "Runs",     group: "Raw", fmt: "count", width: 46 },
  { key: "raw_stuff",      label: "Stuff",    group: "Raw", fmt: "count", width: 46 },
  { key: "raw_tgts",       label: "Tgts",     group: "Raw", fmt: "count", width: 46 },
  { key: "raw_catches",    label: "Catch",    group: "Raw", fmt: "count", width: 50 },
  // The tag-only stats (tagged plays only)
  ...tagCols("RB"),
  // PFF over the charted games
  ...pffCols("RB"),
  // Game context (Stage 5)
  ...contextCols("RB"),
];

function succPct(plays: RBPlay[], filter: (p: RBPlay) => boolean): number | null {
  const sub = plays.filter(filter);
  if (sub.length === 0) return null;
  const known = sub.filter((p) => p.success !== null);
  if (known.length === 0) return null;
  return parseFloat(((known.filter((p) => p.success === true).length / known.length) * 100).toFixed(1));
}

function pct(n: number, d: number): number | null {
  if (d === 0) return null;
  return parseFloat(((n / d) * 100).toFixed(1));
}

// Extracted so the Phase I player-comparison tool can compute the same rows
// for any two RB prospects without duplicating this logic.
export function buildRBStatRows(prospects: Prospect[], games: ScoutingGame[], rbPlays: RBPlay[], pff?: Map<string, PffTotals>, tags?: Map<string, Record<string, TagStatValue>>, extras?: Map<string, Record<string, number | null>>): StatRow[] {
    const sraeMap = computeRBAboveExpected(prospects, games, rbPlays);
    const sliceMap = computeRBRunSliceSRAE(prospects, games, rbPlays);
    const roleFits = computeRBRoleFits(prospects, games, rbPlays, pff);
    // Build game → prospect map
    // His plays and games: his sample games only (sampleGames.ts: an imported
    // game he has set aside is left out).
    const gameToProspect = sampleGameToProspect(games);

    // Group plays by prospect
    const playsByProspect = new Map<string, RBPlay[]>();
    for (const pl of rbPlays) {
      const pid = gameToProspect.get(pl.game_id);
      if (!pid) continue;
      if (!playsByProspect.has(pid)) playsByProspect.set(pid, []);
      playsByProspect.get(pid)!.push(pl);
    }

    // Game count per prospect
    const gamesByProspect = sampleGameCounts(games);

    return prospects
      .filter((p) => p.position === "RB")
      .map((p) => {
        const pPlays = playsByProspect.get(p.id) ?? [];
        // isRBRun is shared with the Big Board's Runs column.
        const runPlays = pPlays.filter(isRBRun);
        // His route count reads every route run; the receiving rates read the graded ones (a count-only sub-route, Love
        // of the Game, is left out of them).
        const allRoutes = pPlays.filter((pl) => pl.run_type === "route");
        const routePlays = allRoutes.filter((pl) => !isCountOnlyRoute(pl));

        const srae = sraeMap.get(p.id) ?? null;
        const slices = sliceMap.get(p.id);

        const splits: Record<string, number | null> = {};
        for (const t of rbRunSplitTotals(runPlays)) {
          const ypc = t.yardCarries >= RB_SPLIT_MIN_CARRIES ? yardsPerCarry(t) : null;
          splits[`sp_${t.key}_pct`] = t.carries >= RB_SPLIT_MIN_CARRIES ? pct(t.won, t.carries) : null;
          splits[`sp_${t.key}_ypc`] = ypc == null ? null : parseFloat(ypc.toFixed(1));
          splits[`sp_${t.key}_n`] = t.carries;
          splits[`sp_${t.key}_won`] = t.won;
          splits[`sp_${t.key}_yn`] = t.yardCarries;
        }

        const oz = runPlays.filter((pl) => pl.run_type === "outside_zone");
        const iz = runPlays.filter((pl) => pl.run_type === "inside_zone");
        const omg = runPlays.filter((pl) => pl.run_type === "outside_man_gap");
        const img = runPlays.filter((pl) => pl.run_type === "inside_man_gap");

        const passBlockPlays = pPlays.filter((pl) => pl.run_type === "pass_block");
        const runBlockPlays  = pPlays.filter((pl) => pl.run_type === "run_block");
        const decoyPlays     = pPlays.filter((pl) => pl.run_type === "decoy");
        const recTgts    = routePlays.filter((pl) => pl.targeted).length;
        const recCatches = routePlays.filter((pl) => pl.targeted && pl.success === true).length;
        const recOpen    = routePlays.filter((pl) => pl.was_open).length;
        const wrAligned  = pPlays.filter((pl) => pl.aligned_as_wr).length;

        return {
          id: p.id,
          name: p.name,
          yr: p.draft_class_year,
          g: gamesByProspect.get(p.id) ?? 0,
          snaps: pPlays.length,
          runs: runPlays.length,
          ...roleFitRow("RB", roleFits.get(p.id)),
          srae,
          succ_pct: succPct(runPlays, () => true),
          stuff_pct: pct(pPlays.filter((pl) => pl.run_stuff).length, runPlays.length),
          // SRAE by run type, with each slice's run count as its league-footer weight
          srae_out:  slices?.outside.ae ?? null, srae_out_n:  slices?.outside.n ?? 0,
          srae_in:   slices?.inside.ae ?? null,  srae_in_n:   slices?.inside.n ?? 0,
          srae_zone: slices?.zone.ae ?? null,    srae_zone_n: slices?.zone.n ?? 0,
          srae_mg:   slices?.man_gap.ae ?? null, srae_mg_n:   slices?.man_gap.n ?? 0,
          // Run splits: success rate, yards per carry and the carries behind them
          ...splits,
          // By run type
          oz_pct:  succPct(oz,  () => true),
          iz_pct:  succPct(iz,  () => true),
          omg_pct: succPct(omg, () => true),
          img_pct: succPct(img, () => true),
          oz_n: oz.length,
          iz_n: iz.length,
          omg_n: omg.length,
          img_n: img.length,
          // By formation
          gun_succ:    succPct(runPlays, (pl) => pl.formation === "gun"),
          pistol_succ: succPct(runPlays, (pl) => pl.formation === "pistol"),
          uc_succ:     succPct(runPlays, (pl) => pl.formation === "under_center"),
          gun_n:    runPlays.filter((pl) => pl.formation === "gun").length,
          pistol_n: runPlays.filter((pl) => pl.formation === "pistol").length,
          uc_n:     runPlays.filter((pl) => pl.formation === "under_center").length,
          // Box
          unloaded_succ: succPct(runPlays, (pl) => !pl.loaded_box),
          loaded_succ:   succPct(runPlays, (pl) => pl.loaded_box),
          loaded_n: runPlays.filter((pl) => pl.loaded_box).length,
          unloaded_n: runPlays.filter((pl) => !pl.loaded_box).length,
          // Blocking
          pb_succ:  succPct(passBlockPlays, () => true),
          rb_succ:  succPct(runBlockPlays,  () => true),
          pb_n:     passBlockPlays.length,
          rb_n:     runBlockPlays.length,
          decoy_n:  decoyPlays.length,
          // Receiving
          rec_routes:    allRoutes.length,
          rec_tgts:      recTgts,
          rec_tgt_pct:   pct(recTgts, routePlays.length),
          rec_catch_pct: pct(recCatches, recTgts),
          rec_open_pct:  pct(recOpen, routePlays.length),
          wr_aligned_pct: pct(wrAligned, pPlays.length),
          // Raw
          raw_snaps:     pPlays.length,
          raw_runs:      runPlays.length,
          raw_stuff:     pPlays.filter((pl) => pl.run_stuff).length,
          raw_tgts:      recTgts,
          raw_catches:   recCatches,
          ...tagRow("RB", tags?.get(p.id)),
          ...pffRow(pff?.get(p.id)),
          ...extras?.get(p.id),
        } satisfies StatRow;
      });
}

// "Min …" boxes beside the search bar — hide prospects below a sample size.
const RB_MIN_FILTERS: MinFilterDef[] = [{ key: "runs", label: "Runs" }];

export default function RBStatsTable({ prospects, games, rbPlays, loading, draftYearFilter, onSelectProspect, pffTotals, contextExtras, toolbarStart }: Props) {
  const prospectMap = useMemo(() => new Map(prospects.map((p) => [p.id, p])), [prospects]);
  const tags = useMemo(() => tagValuesFor({ games, rbPlays }), [games, rbPlays]);
  const rows = useMemo(() => buildRBStatRows(prospects, games, rbPlays, pffTotals, tags, contextExtras), [prospects, games, rbPlays, pffTotals, tags, contextExtras]);

  return (
    <StatsTableShell
      tableId="scouting-rb"
      coreGroups={RB_CORE_GROUPS}
      cols={RB_STAT_COLS}
      rows={rows}
      minFilters={RB_MIN_FILTERS}
      defaultSortKey="srae"
      defaultSortDir="desc"
      loading={loading}
      draftYearFilter={draftYearFilter}
      toolbarStart={toolbarStart}
      onNameClick={onSelectProspect ? (id) => { const p = prospectMap.get(id); if (p) onSelectProspect(p); } : undefined}
    />
  );
}
