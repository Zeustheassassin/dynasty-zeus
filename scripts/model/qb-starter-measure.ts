// ============================================================
// Offline: who starts at QB (follow-up F1, 2026-12-04). The live run suits up
// one QB per offense and gives him a chance to play; this measures that pick
// and that chance against who really started, 2022–2025, the way the live run
// would have seen each week (availability-backtest.ts's stand-ins: the week's
// roster status for Sleeper, nflverse's final report, the week's chart).
// ============================================================
//   npx jiti scripts/model/qb-starter-measure.ts [firstTest=2022] [lastTest=2025] [--listed=last] [--chart-lead=<days>] [--misses] [--dry]
//
//   --listed=last  each game's QB as nflverse lists him BEFORE the game, stood
//                  in by the team's last starter (the history only keeps who
//                  really started). Without it the week's QBs are blank, as in
//                  availability-backtest.ts. A run that doesn't read the
//                  listing gives the same numbers either way (liveTeamGames
//                  since F1: a check that it still doesn't).
//   --chart-lead   2025 on: each team's chart as ESPN had it this many days
//                  before kickoff (downloads the season's daily snapshots). A
//                  mid-week save reads a chart 3–4 days old; the season files
//                  hold the one at kickoff.
//   --misses       list every team-game the run's QB didn't start
//   --dry          print only (else also .model-data/backtest/qb-starter-<first>-<last>.md)
//
// Read the 2025-on block: the live run reads ESPN's daily charts, which only
// 2025 on has. The older weekly chart files go stale after a QB change (a
// chart QB1 off a missed game and off the report started 12% of the time in
// 2022–2024), so those seasons say little about the live rule.
// What F1 measured (2025, 512 team-games): the run as it was live (listing
// read as the starter, a fill-in's chance read as a backup's) 93.8% right,
// Brier 0.0943; the listing off 97.7%, 0.0412; + a QB always read as a
// starter 97.9%, 0.0390; + the chart's next QB as the fill-in 98.0%, 0.0353.
// With --chart-lead=3: 93.6%, 0.0975 → 97.5%, 0.0466.
//
// Each fold's chance to play is fit on the seasons before it. Graded per
// team-game from week 2 on: was the run's QB (the likelier one) the starter
// (nflverse's listed QB when he threw a pass or took a snap in the game, else
// the QB with the most attempts: the listing is carried forward and sometimes
// never corrected), the Brier score of the chances it gave (a starter it gave
// no row counts as a full miss), and how often the QB started by what the run
// said (its chance vs the real rate), by case:
//   chart QB1                       the chart's first QB is the run's QB
//     … who started the last game
//     … who missed the last game    (back from injury: the "Herbert" case)
//   a fill-in, the last starter     the chart's QB1 is out; the run's QB started the last game
//   a fill-in who played last game  … he came in during it
//   a fill-in who didn't            … the chart's next QB, no snap last game
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { reportCell, type AvailabilityModel } from "../../lib/projections/availability";
import { AVAILABILITY_MODEL } from "../../lib/projections/availabilityModel";
import { liveTeamGames, type DirectoryPlayer, type LiveWeekInput, type ModelContext, type ReportDetail } from "../../lib/projections/modelRun";
import { pffRoleIndex } from "../../lib/projections/pffRoles";
import { buildObservations, depthTierIndex, startingQbs, teamGameKey, teamHistoryIndex, tierKey } from "../../lib/projections/playerLayer";
import { toDepthChartRows, type DepthChartRow } from "../../lib/nflverse/ingest";
import { gamesFromTable, weeklyDepthCharts } from "../../lib/nflverse/weekly";
import { loadNflverseTable, NFLVERSE_FILES } from "../../lib/server/nflverse";
import { BACKTEST_DIR, HISTORY_FROM, loadDepthCharts, loadGames, loadPlayerGames, rollingFolds } from "./history";
import { activeRates, fitPost, fitPre, seasonData, type SeasonData } from "./fit-availability";

const args = process.argv.slice(2);
const [firstTest = 2022, lastTest = 2025] = args.filter((a) => /^\d{4}$/.test(a)).map(Number);
const LISTED_LAST = args.includes("--listed=last");
const DRY = args.includes("--dry");
const MISSES = args.includes("--misses");
/** --chart-lead=<days>: 2025 on, each team's chart as ESPN had it this many days before its kickoff (0 = at kickoff,
 *  what the season files hold). The live run reads the chart of the day it runs: 3–4 days early for a mid-week save. */
const CHART_LEAD = Number(args.find((a) => a.startsWith("--chart-lead="))?.slice("--chart-lead=".length) ?? 0);

/** A 2025+ season's charts from ESPN's daily snapshots, each team's last one CHART_LEAD days before its kickoff. */
async function earlierCharts(season: number): Promise<DepthChartRow[]> {
  const only = new Set([season]);
  const games = gamesFromTable(await loadNflverseTable(NFLVERSE_FILES.schedule()), only).filter((g) => g.gameType === "REG");
  const shifted = games.map((g) => ({ ...g, kickoffAt: g.kickoffAt == null ? null : g.kickoffAt - CHART_LEAD * 86400_000 }));
  return toDepthChartRows(weeklyDepthCharts(await loadNflverseTable(NFLVERSE_FILES.depthCharts(season)), shifted), only);
}

const round4 = (x: number) => Math.round(x * 10000) / 10000;

/** The fold's chance to play (fit on the seasons before); the rest of the model isn't read here. */
function foldAvailability(data: readonly SeasonData[], train: readonly number[]): AvailabilityModel {
  const obs = data.filter((d) => train.includes(d.season)).flatMap((d) => d.obs);
  const pre = fitPre(obs);
  return {
    ...AVAILABILITY_MODEL, trainedOn: [...train],
    pre: { intercept: pre.fit.intercept, features: pre.fit.features, coef: pre.fit.coef }, outRate: round4(pre.outRate), doubtfulRate: round4(pre.doubtfulRate),
    active: activeRates(obs), post: fitPost(obs),
  };
}

const CASES = ["chart QB1 who started the last game", "chart QB1 who missed the last game", "chart QB1, other", "a fill-in, the last starter", "a fill-in who played last game", "a fill-in who didn't"] as const;
type Case = (typeof CASES)[number];
const BANDS: [string, number, number][] = [["under 60%", 0, 0.6], ["60–80%", 0.6, 0.8], ["80–90%", 0.8, 0.9], ["90%+", 0.9, 1.01]];

const ERAS = ["2022–2024 (the older weekly chart files)", "2025 on (ESPN's daily charts)"] as const;
const eraOf = (season: number) => ERAS[season >= 2025 ? 1 : 0];

interface Cell { n: number; started: number; chance: number; otherRow: number; otherStarted: number }
const cell = (): Cell => ({ n: 0, started: 0, chance: 0, otherRow: 0, otherStarted: 0 });

async function main() {
  const t0 = Date.now();
  const seasons: number[] = [];
  for (let s = HISTORY_FROM; s <= lastTest; s++) seasons.push(s);
  const data = seasons.map(seasonData);
  const rows = seasons.flatMap(loadPlayerGames);
  const games = seasons.flatMap(loadGames);
  const charts: DepthChartRow[] = [];
  for (const s of seasons) charts.push(...(CHART_LEAD > 0 && s >= 2025 && s >= firstTest ? await earlierCharts(s) : loadDepthCharts(s)));
  const obs = buildObservations({ rows, charts, games, pff: pffRoleIndex([]) });
  const index = teamHistoryIndex(obs);
  const tiers = depthTierIndex(charts);
  // Who started: nflverse's listed QB when he threw a pass or took a snap in the game, else the QB with the most
  // attempts. The listing alone is carried forward from the game before and is sometimes never corrected (2024
  // Washington weeks 9–13 list Mariota, who didn't throw a pass in them).
  const qbGames = new Map<string, { id: string; att: number; snaps: number }[]>();
  for (const r of rows) {
    if (r.position !== "QB" || !r.team) continue;
    const k = `${r.season}|${r.week}|${r.team}`;
    (qbGames.get(k) ?? qbGames.set(k, []).get(k)!).push({ id: r.gsis_id, att: r.stats?.pass_att ?? 0, snaps: r.offense_snaps ?? 0 });
  }
  const realStarters = new Map<string, string>();
  let relabelled = 0;
  for (const g of games) {
    for (const [team, listed] of [[g.home_team, g.home_qb_gsis], [g.away_team, g.away_qb_gsis]] as const) {
      const played = [...(qbGames.get(`${g.season}|${g.week}|${team}`) ?? [])].sort((a, b) => b.att - a.att || b.snaps - a.snaps);
      const own = played.find((p) => p.id === listed);
      const starter = own && (own.att > 0 || own.snaps > 0) ? own.id : played[0]?.id ?? null;
      if (!starter) continue;
      realStarters.set(teamGameKey(g.game_id, team), starter);
      if (listed && starter !== listed && g.season >= firstTest) relabelled++;
    }
  }
  const sleeperOf = new Map<string, string>(), nameOf = new Map<string, string>(), nflversePos = new Map<string, string>();
  for (const g of rows) {
    if (g.sleeper_id) sleeperOf.set(g.gsis_id, g.sleeper_id);
    if (g.name) nameOf.set(g.gsis_id, g.name);
    nflversePos.set(g.gsis_id, g.position);
  }
  console.log(`history loaded · ${((Date.now() - t0) / 1000).toFixed(1)} s · ${relabelled} games' listed QB didn't play in them (the QB with the most attempts counts as the starter)`);

  const total = { games: 0, right: 0, brier: 0, noRow: 0, twoRows: 0 };
  const byCase = new Map<string, Cell>();
  const caseCell = (key: string) => byCase.get(key) ?? byCase.set(key, cell()).get(key)!;
  /** The chart's QB1 back from a missed game, by what the report said of him. */
  const backBy = new Map<string, Cell>();
  const byBand = new Map<string, Cell>(BANDS.map(([b]) => [b, cell()]));
  const perSeason: string[] = [];
  const misses: string[] = [];

  for (const fold of rollingFolds(firstTest, lastTest)) {
    const S = fold.test;
    const avail = foldAvailability(data, fold.train);
    const d = data.find((x) => x.season === S)!;
    const inSeason = games.filter((g) => g.season === S);
    const weeks = [...new Set(inSeason.map((g) => g.week))].sort((a, b) => a - b);
    const season = { games: 0, right: 0, brier: 0 };
    /** team → its last game's real starter and who played QB in it. */
    const lastGame = new Map<string, { starter: string | null; played: Set<string> }>();
    for (const week of weeks) {
      const weekGames = inSeason.filter((g) => g.week === week);
      // Before the game nobody knows who starts: blank, or (--listed=last) the team's last starter.
      const starters = startingQbs(games.filter((g) => !(g.season === S && g.week === week)));
      if (LISTED_LAST) {
        for (const g of weekGames) for (const team of [g.home_team, g.away_team]) {
          const last = lastGame.get(team)?.starter;
          if (last) starters.set(teamGameKey(g.game_id, team), last);
        }
      }
      const ctx = { season: S, games, obs, index, tiers, starters, sleeperOf, nameOf, nflversePos } as unknown as ModelContext;
      const directory: Record<string, DirectoryPlayer> = {};
      for (const r of d.rosterBy.values()) {
        if (r.week !== week) continue;
        const sid = sleeperOf.get(r.gsis_id);
        if (!sid) continue;
        const onTeam = r.status === "ACT" || r.status === "INA" || r.status === "RES" || r.status === "SUS";
        directory[sid] = { team: onTeam ? r.team : null, injury_status: r.status === "RES" ? "IR" : r.status === "SUS" ? "Sus" : null };
      }
      const report = new Map<string, ReportDetail>();
      const lastReport = new Map<string, string | null>();
      for (const [k, r] of d.injBy) {
        const w = Number(k.split("|")[0]);
        if (w === week) report.set(r.gsis_id, r);
        if (w === week - 1) lastReport.set(r.gsis_id, r.report_status);
      }
      const input: LiveWeekInput = {
        week, games: weekGames.map((g) => ({ gameId: g.game_id, home: g.home_team, away: g.away_team })), directory, report, availability: avail, lastReport,
      };
      const live = week > 1 ? liveTeamGames(ctx, input) : null;

      for (const g of weekGames) {
        for (const team of [g.home_team, g.away_team]) {
          const real = realStarters.get(teamGameKey(g.game_id, team)) ?? null;
          const before = lastGame.get(team);
          if (live && real && before) {
            const tg = live.toProject.find((x) => x.gameId === g.game_id && x.team === team);
            const flips = live.availability!.games.find((x) => x.game === tg)?.flips ?? [];
            const pick = tg?.players.find((p) => p.pos === "QB" && p.tier === 1)?.id ?? null;
            // The other QB of a swap: the one a flip adds (the run's QB at 50%+) or drops.
            const swap = flips.flatMap((f) => [...f.add.map((a) => ({ id: a.id, pos: a.pos })), ...f.drop.map((id) => ({ id, pos: nflversePos.get(id) === "QB" ? "QB" : "" }))])
              .find((x) => x.pos === "QB" && x.id !== pick)?.id ?? null;
            const pOf = (id: string | null) => (id ? live.availability!.players.get(id)?.p ?? 0 : 0);
            const pPick = pOf(pick), pSwap = pOf(swap);
            total.games++; season.games++;
            if (pick === real) { total.right++; season.right++; }
            if (!pick) total.noRow++;
            if (swap) total.twoRows++;
            // Brier over the QBs the run gave a chance, plus the real starter if he got none.
            let brier = 0;
            for (const [id, p] of [[pick, pPick], [swap, pSwap]] as const) if (id) brier += (p - (id === real ? 1 : 0)) ** 2;
            if (real !== pick && real !== swap) brier += 1;
            total.brier += brier; season.brier += brier;

            if (pick) {
              const chart = tiers.get(tierKey(S, week, team));
              const chartOne = chart?.get(pick)?.pos === "QB" && chart.get(pick)!.tier === 1;
              const which: Case = chartOne
                ? before.starter === pick ? "chart QB1 who started the last game" : !before.played.has(pick) ? "chart QB1 who missed the last game" : "chart QB1, other"
                : before.starter === pick ? "a fill-in, the last starter" : before.played.has(pick) ? "a fill-in who played last game" : "a fill-in who didn't";
              const band = BANDS.find(([, lo, hi]) => pPick >= lo && pPick < hi)![0];
              const cells = [caseCell(`all|${which}`), caseCell(`${eraOf(S)}|${which}`), byBand.get(band)!];
              if (which === "chart QB1 who missed the last game") {
                const x = live.availability!.players.get(pick)?.input;
                const key = x ? `${reportCell(x.report, x.practice)} · missed ${x.missed >= 2 ? "2+" : x.missed}` : "no inputs";
                for (const k of [key, `${S >= 2025 ? "2025 on" : "2022–2024"}: ${x && x.report == null && x.practice == null ? "not on the report" : "on the report"}`]) {
                  cells.push(backBy.get(k) ?? backBy.set(k, cell()).get(k)!);
                }
              }
              for (const c of cells) {
                c.n++; c.chance += pPick;
                if (pick === real) c.started++;
                if (swap) { c.otherRow++; if (swap === real) c.otherStarted++; }
              }
              if (pick !== real && MISSES) {
                const order = [...(chart ?? [])].filter(([, c]) => c.pos === "QB").sort((a, b) => a[1].order - b[1].order).map(([id]) => nameOf.get(id) ?? id).join(" > ");
                const out = live.ruledOut.filter((r) => r.team === team && r.pos === "QB" && r.why !== "backup QB").map((r) => `${nameOf.get(r.id) ?? r.id} (${r.why})`).join("; ");
                misses.push(`${S} wk ${week} ${team}: the run ${nameOf.get(pick) ?? pick} ${Math.round(pPick * 100)}% (${which}) · started ${nameOf.get(real) ?? real} · chart ${order || "–"} · last starter ${nameOf.get(before.starter ?? "") ?? "–"}${out ? ` · out: ${out}` : ""}`);
              }
            }
          }
        }
      }
      for (const g of weekGames) {
        for (const team of [g.home_team, g.away_team]) {
          const played = new Set([...(d.playedBy.get(`${week}|${team}`) ?? new Map()).keys()].filter((id) => d.posOf.get(id) === "QB"));
          lastGame.set(team, { starter: realStarters.get(teamGameKey(g.game_id, team)) ?? null, played });
        }
      }
    }
    perSeason.push(`  ${S}: ${season.games} team-games · the run's QB started ${(100 * season.right / season.games).toFixed(1)}% · Brier ${(season.brier / season.games).toFixed(4)}`);
  }

  const pct = (a: number, b: number) => (b > 0 ? `${(100 * a / b).toFixed(1)}%` : "–");
  const line = (label: string, c: Cell) =>
    `  ${label.padEnd(38)} ${String(c.n).padStart(5)}   said ${pct(c.chance, c.n).padStart(6)}   started ${pct(c.started, c.n).padStart(6)}   a second QB row ${String(c.otherRow).padStart(4)} (he started ${pct(c.otherStarted, c.otherRow)})`;
  const out: string[] = [
    `Who starts at QB, ${firstTest}–${lastTest}, team-games from week 2 on (${LISTED_LAST ? "each game's listed QB = the team's last starter" : "the week's listed QBs blank"}${CHART_LEAD > 0 ? `; 2025 on: the chart ${CHART_LEAD} days before kickoff` : ""})`,
    "",
    `  ${total.games} team-games · the run's QB started ${pct(total.right, total.games)} · Brier ${(total.brier / total.games).toFixed(4)} · two QB rows ${total.twoRows} · no QB ${total.noRow}`,
    ...perSeason,
    "",
    "By case (the run's QB: how many, the chance the run gave him, how often he started):",
    ...CASES.map((c) => line(c, caseCell(`all|${c}`))),
    ...ERAS.flatMap((era) => ["", `  ${era}:`, ...CASES.map((c) => line(c, caseCell(`${era}|${c}`)))]),
    "",
    "The chart's QB1 back from a missed game, by his report (status | last practice) and the games he missed:",
    ...[...backBy].sort((a, b) => b[1].n - a[1].n).map(([k, c]) => line(k, c)),
    "",
    "By the chance the run gave its QB:",
    ...BANDS.map(([b]) => line(b, byBand.get(b)!)),
  ];
  console.log("\n" + out.join("\n"));
  if (MISSES) console.log("\nThe run's QB didn't start:\n" + misses.map((m) => `  ${m}`).join("\n"));
  if (DRY) return;
  const file = path.join(BACKTEST_DIR, `qb-starter-${firstTest}-${lastTest}${LISTED_LAST ? "-listed" : ""}${CHART_LEAD > 0 ? `-lead${CHART_LEAD}` : ""}.md`);
  fs.writeFileSync(file, "```\n" + out.join("\n") + "\n```\n");
  console.log(`\nWrote ${path.basename(file)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
