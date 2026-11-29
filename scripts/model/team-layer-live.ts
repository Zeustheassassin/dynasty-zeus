// ============================================================
// Offline: the shipped team layer (lib/projections/models/teamLayer.json,
// fit on 2018–2025) on this season, which it has never seen (stage 4 of the
// 2026-11-29 prediction-model plan).
// ============================================================
//   npx jiti scripts/model/team-layer-live.ts [season=2026]
//
// Reads nfl_games and nfl_team_games for the season and the one before from
// Supabase, read-only (history.ts queryJson). Grades every played week the
// way fit-team-layer.ts grades its folds (last-4, model alone, + Vegas, Vegas
// alone for points), then prints the next week's projections: the team
// numbers the player layer (stage 5) will split.
// Note: a played week's line is nflverse's last one (≈ closing), so "+ Vegas"
// here is the closing-line version; a live week reads the line as it stands.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import type { GameRow, TeamGameRow } from "../../lib/nflverse/ingest";
import { pointAccuracy } from "../../lib/projections/reportCard";
import {
  lastGamesTeamMean, projectTeamGames, TEAM_TARGETS, teamGames, vegasView, type TeamLayerModel,
} from "../../lib/projections/teamLayer";
import { BACKTEST_DIR, dbUrl, queryJson } from "./history";

const [season = 2026] = process.argv.slice(2).filter((a) => /^\d{4}$/.test(a)).map(Number);
const MODEL_FILE = path.resolve(__dirname, "../../lib/projections/models/teamLayer.json");
const fmt = (x: number | null, d = 2) => (x == null || !Number.isFinite(x) ? "–" : x.toFixed(d));

async function main() {
  const model = JSON.parse(fs.readFileSync(MODEL_FILE, "utf8")) as TeamLayerModel;
  const url = dbUrl();
  const games = queryJson<GameRow>(url, `select json_agg(g) from (select * from nfl_games where season in (${season - 1}, ${season})) g`);
  const rows = queryJson<TeamGameRow>(url, `select json_agg(t) from (select game_id, team, season, week, opponent, is_home, points_for, points_against, box, pbp from nfl_team_games where season in (${season - 1}, ${season})) t`);
  const tgs = teamGames(games, rows);
  const playedThisSeason = tgs.filter((g) => g.season === season && g.row);
  const weeksPlayed = [...new Set(playedThisSeason.map((g) => g.week))].sort((a, b) => a - b);
  const nextWeek = Math.min(...tgs.filter((g) => g.season === season && !g.row).map((g) => g.week));
  console.log(`${season}: ${playedThisSeason.length} team-games played (weeks ${weeksPlayed[0]}–${weeksPlayed[weeksPlayed.length - 1]}); next week ${Number.isFinite(nextWeek) ? nextWeek : "none"}`);

  const alone = new Map(projectTeamGames(model, games, rows, (g) => g.season === season, false).map((p) => [`${p.gameId}|${p.team}`, p]));
  const vegas = new Map(projectTeamGames(model, games, rows, (g) => g.season === season, true).map((p) => [`${p.gameId}|${p.team}`, p]));

  const out: string[] = [`Team layer on ${season} weeks ${weeksPlayed[0]}–${weeksPlayed[weeksPlayed.length - 1]} (model fit on ${model.trainedOn[0]}–${model.trainedOn[model.trainedOn.length - 1]}, never saw ${season})`];
  out.push(`  ${"".padEnd(28)}${"last-4".padStart(9)}${"alone".padStart(9)}${"+ Vegas".padStart(9)}${"Vegas".padStart(9)}   (MAE per team-game)`);
  for (const t of TEAM_TARGETS) {
    const l4 = lastGamesTeamMean(tgs, t);
    const keyed = playedThisSeason
      .map((g) => ({ g, k: `${g.gameId}|${g.team}`, a: t.get(g.row!) }))
      .filter((x) => l4.get(x.k) != null && alone.get(x.k)?.values[t.key] != null && vegas.get(x.k)?.values[t.key] != null);
    const mae = (f: (x: (typeof keyed)[number]) => number) => pointAccuracy(keyed.map((x) => ({ p: f(x), a: x.a }))).mae;
    const implied = t.key === "points" ? mae((x) => vegasView(x.g)?.teamTotal ?? NaN) : null;
    out.push(`  ${`${t.label} (${keyed.length})`.padEnd(28)}${fmt(mae((x) => l4.get(x.k)!)).padStart(9)}${fmt(mae((x) => alone.get(x.k)!.values[t.key])).padStart(9)}${fmt(mae((x) => vegas.get(x.k)!.values[t.key])).padStart(9)}${(implied == null ? "" : fmt(implied)).padStart(9)}`);
  }

  if (Number.isFinite(nextWeek)) {
    out.push("");
    out.push(`Week ${nextWeek} games not played yet (+ Vegas where the line is up, else the model alone):`);
    out.push(`  ${"team".padEnd(10)}${"dropbacks".padStart(10)}${"runs".padStart(7)}${"points".padStart(8)}${"pass yd".padStart(9)}${"rush yd".padStart(9)}${"pass TD".padStart(9)}${"rush TD".padStart(9)}   Vegas total`);
    const next = tgs.filter((g) => g.season === season && g.week === nextWeek && !g.row);
    next.sort((a, b) => (vegas.get(`${b.gameId}|${b.team}`)?.values.points ?? 0) - (vegas.get(`${a.gameId}|${a.team}`)?.values.points ?? 0));
    for (const g of next) {
      const k = `${g.gameId}|${g.team}`;
      const a = alone.get(k)?.values ?? {};
      const v = vegas.get(k);
      const pick = v?.variant === "vegas" ? v.values : a;
      out.push(`  ${`${g.team} ${g.home === 1 ? "v" : g.home === -1 ? "@" : "vs"} ${g.opponent}`.padEnd(10)}${fmt(pick.dropbacks, 1).padStart(10)}${fmt(pick.designed_rushes, 1).padStart(7)}${fmt(pick.points, 1).padStart(8)}${fmt(pick.pass_yd, 0).padStart(9)}${fmt(pick.rush_yd, 0).padStart(9)}${fmt(pick.pass_td, 2).padStart(9)}${fmt(pick.rush_td, 2).padStart(9)}   ${v?.variant === "vegas" ? fmt(vegasView(g)!.teamTotal, 1) : "no line"}`);
    }
  }
  const text = out.join("\n");
  console.log("\n" + text);
  fs.writeFileSync(path.join(BACKTEST_DIR, `team-layer-live-${season}.md`), "```\n" + text + "\n```\n");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
