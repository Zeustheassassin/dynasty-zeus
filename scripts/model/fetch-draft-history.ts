// ============================================================
// Offline: NFL draft picks and combine measurements for the rookie model's
// fit (stage 16 of the 2026-11-29 prediction-model plan).
// ============================================================
//   npx jiti scripts/model/fetch-draft-history.ts [first=2014]
//
// Writes .model-data/nflverse/draft_picks.json (every QB / RB / FB / WR / TE
// drafted from `first` on: season, round, overall pick, team in Sleeper's
// spelling, gsis and PFR ids, name, position, college, age) and combine.json
// (height, weight, 40, jumps, by PFR id). Free public files (nflverse GitHub
// releases, two small downloads); rerun after each draft. Also prints how
// many QB / RB / WR / TE each round took over the last ten drafts, for the
// mock draft's "usual" line (lib/mockDraft.ts DRAFT_USUAL).
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { loadNflverseTable, NFLVERSE_FILES } from "../../lib/server/nflverse";
import { draftPicksFromTable } from "../../lib/projections/rookieDraft";
import { cellNum, cellStr, columnOrNull } from "../../lib/nflverse/table";

const OUT = path.resolve(__dirname, "../../.model-data/nflverse");
const first = Number(process.argv.slice(2).find((a) => /^\d{4}$/.test(a)) ?? 2014);

export interface CombineRow {
  season: number;
  pfr_id: string | null;
  name: string | null;
  pos: string | null;
  school: string | null;
  /** Inches. */
  ht: number | null;
  wt: number | null;
  forty: number | null;
  vertical: number | null;
  broad: number | null;
}

/** "6-3" → 75. */
const inches = (ht: string | null): number | null => {
  const m = /^(\d)-(\d{1,2})$/.exec(ht ?? "");
  return m ? Number(m[1]) * 12 + Number(m[2]) : null;
};

async function main() {
  const picks = draftPicksFromTable(await loadNflverseTable(NFLVERSE_FILES.draftPicks())).filter((p) => p.season >= first);
  fs.writeFileSync(path.join(OUT, "draft_picks.json"), JSON.stringify(picks));
  const t = await loadNflverseTable(NFLVERSE_FILES.combine());
  const c = Object.fromEntries(["season", "pfr_id", "player_name", "pos", "school", "ht", "wt", "forty", "vertical", "broad_jump"].map((k) => [k, columnOrNull(t, k)]));
  const combine: CombineRow[] = [];
  for (let i = 0; i < t.numRows; i++) {
    const season = cellNum(c.season(i));
    const pos = cellStr(c.pos(i));
    if (season == null || season < first || !pos || !["QB", "RB", "FB", "WR", "TE"].includes(pos)) continue;
    combine.push({
      season, pfr_id: cellStr(c.pfr_id(i)), name: cellStr(c.player_name(i)), pos, school: cellStr(c.school(i)), ht: inches(cellStr(c.ht(i))),
      wt: cellNum(c.wt(i)), forty: cellNum(c.forty(i)), vertical: cellNum(c.vertical(i)), broad: cellNum(c.broad_jump(i)),
    });
  }
  fs.writeFileSync(path.join(OUT, "combine.json"), JSON.stringify(combine));
  const bySeason = new Map<number, number>();
  for (const p of picks) bySeason.set(p.season, (bySeason.get(p.season) ?? 0) + 1);
  console.log(`draft_picks.json: ${picks.length} skill picks ${[...bySeason].sort((a, b) => a[0] - b[0]).map(([s, n]) => `${s} ${n}`).join(" · ")}`);
  console.log(`combine.json: ${combine.length} rows`);

  // QB / RB / WR / TE taken per round over the last ten drafts: lib/mockDraft.ts DRAFT_USUAL (paste it there).
  const last = Math.max(...picks.map((p) => p.season));
  const seasons = Array.from({ length: 10 }, (_, i) => last - 9 + i);
  const row = (inRound: (round: number) => boolean) => `{ ${(["QB", "RB", "WR", "TE"] as const).map((pos) => {
    const counts = seasons.map((s) => picks.filter((p) => p.season === s && p.pos === pos && inRound(p.round)).length);
    return `${pos}: [${(counts.reduce((a, b) => a + b, 0) / counts.length).toFixed(1)}, ${Math.min(...counts)}, ${Math.max(...counts)}]`;
  }).join(", ")} }`;
  console.log(`\nDRAFT_USUAL (${seasons[0]}–${last}):`);
  for (let r = 1; r <= 7; r++) console.log(`  ${r}: ${row((round) => round === r)},`);
  console.log(`  total: ${row(() => true)},`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
