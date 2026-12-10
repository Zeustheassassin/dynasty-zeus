// ============================================================
// The startup pool on live data (startup draft plan S4, 2026-12-10). Nothing
// is written to the database or to Sleeper: it builds the pool the Startup
// Board will list, through the shipped code (lib/helpers/startupPool.ts), for
// one or more leagues, and measures what the blend's two rules do.
// ============================================================
//   npx jiti scripts/model/startup-pool-check.ts [league id …] [--rows=72] [--taken=0]
//
//   league id  Sleeper league ids (default: two of the user's kicker-startup
//              leagues, Dyenasty 2.0 and The Colosseum)
//   --rows     how many of the pool's rows to print for each league
//   --taken    kickers already taken (the picks before it are marked gone)
//
// For each league, as a startup held today would see it:
//   1. the pool as a kicker startup: veterans on the blend, every rookie pick
//      at the user's Pick Values, Sleeper's ADP beside each
//   2. where each rookie pick sits in it, next to where the kicker went in
//      three of the user's real kicker startups (2025 and 2026)
//   3. the players with no model line: their blend on their peers (the rule
//      shipped) against the market's value alone, and the places it moves
//   4. the model ÷ the market by price band and position: where the blend
//      leans on which side
//   5. the positions by band of the blend's order against the market's
//   6. the blend against Sleeper's ADP: who the room takes later and earlier
//   7. the same pool as a startup that takes the class: the user's board (in
//      its own order here: the league's order needs the NFL seasons the app
//      loads) at the Pick Values of each place
// The report also goes to .model-data/backtest/startup-pool-check.md
// (git-ignored: it names leagues).
//
// Reads: the model's saves, the account's Pick Values and draft board (psql,
// read-only, SUPABASE_DB_URL in .env.local), the app's own /api/fc-values and
// /api/players on production, and Sleeper's public API: 1 call a league plus
// the ADP list once.
// ============================================================
import fs from "node:fs";
import path from "node:path";
import { leagueValues } from "../../lib/helpers/scoringValue";
import { getLeagueNumQbs } from "../../lib/helpers/scoring";
import { applyPickValueOverrides, cleanPickValueOverrides, parseFantasyCalcValues } from "../../lib/helpers/picks";
import { pickValueCurve } from "../../lib/helpers/leagueBoard";
import { fcClassRookies, sortDraftBoard, type DraftBoardProspect } from "../../lib/helpers/draftBoard";
import { ROOKIE_ADP_QUERY, sleeperClassRookies } from "../../lib/helpers/rookiePool";
import {
  buildStartupPool, sleeperAdpMap, startupAdpKey, startupAvailable, startupBoardRookies, startupModelValues,
  POOL_POSITIONS, STARTUP_MODEL_SHARE, type StartupPool, type StartupPoolRow,
} from "../../lib/helpers/startupPool";
import { modelLineupSlots } from "../../lib/projections/teamOutlook";
import { nextRowsFromDb, type OutlookDbRow } from "../../lib/projections/outlook";
import { hubSeason } from "../../lib/projections/hubRows";
import { SLEEPER_PROJECTIONS_BASE } from "../../lib/constants";
import type { SleeperLeague, SleeperPlayer } from "../../lib/types";
import { BACKTEST_DIR, dbUrl, queryJson } from "./history";

const SLEEPER = "https://api.sleeper.app/v1";
const PROD = "https://dynasty-zeus.vercel.app";

const args = process.argv.slice(2);
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const leagueIds = args.filter((a) => !a.startsWith("--"));
if (leagueIds.length === 0) leagueIds.push("1332557011031707648", "1313245343223128064");
const rowCount = Number(flag("rows") ?? 72);
const takenKickers = Number(flag("taken") ?? 0);

/** The startup pick at which kicker N went in three of the user's kicker startups (30, 33 and 30 rounds, 12 teams;
 *  __tests__/fixtures/startup-kickers-2026-12-10.json, read 12/10). */
const KICKER_WENT: Record<number, number[]> = {
  1: [14, 19, 28], 2: [49, 59, 33], 3: [58, 60, 39], 6: [75, 82, 59], 12: [99, 101, 96], 13: [111, 133, 109],
  24: [181, 196, 158], 25: [185, 206, 179], 36: [267, 278, 240], 37: [272, 280, 243], 48: [306, 354, 288],
};

const int = (x: number) => Math.round(x).toLocaleString("en-US");
const med = (xs: readonly number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };

async function main() {
  const lines: string[] = [];
  const say = (...text: string[]) => { for (const t of text) { lines.push(t); console.log(t); } };

  // ── The model's next-season save, the account's Pick Values and board (read-only) ──
  const url = dbUrl();
  const q = <T,>(sql: string) => queryJson<T>(url, sql);
  const season = hubSeason();
  const nextRun = q<{ season: number; week: number; taken_at: string }>(
    `select coalesce(json_agg(r), '[]') from (select season, week, taken_at from projection_outlook_runs where season in (${season}, ${season - 1}) and kind = 'next' order by season desc, week desc, taken_at desc limit 1) r`)[0];
  if (!nextRun) throw new Error("no next-season save: the pool would have no model side");
  const next = nextRowsFromDb(q<OutlookDbRow>(
    `select coalesce(json_agg(r), '[]') from (select gsis_id, sleeper_id, name, position, team, data from projection_outlook_rows where season = ${nextRun.season} and week = ${nextRun.week} and kind = 'next' and taken_at = '${nextRun.taken_at}' order by gsis_id) r`));
  // The account with the most pick values set (the visual QA account has none).
  const overrides = q<{ overrides: unknown }>(`select coalesce(json_agg(r), '[]') from (select overrides from pick_value_overrides) r`)
    .map((r) => cleanPickValueOverrides(r.overrides)).sort((a, b) => Object.keys(b).length - Object.keys(a).length)[0] ?? {};

  const directory = (await (await fetch(`${PROD}/api/players`)).json()) as { players: Record<string, SleeperPlayer> };
  const players = directory.players;
  if (!players || Object.keys(players).length === 0) throw new Error("/api/players came back empty");

  say("# The startup pool on live data", "",
    `Run ${new Date().toISOString()}. Next-season save: ${nextRun.season} week ${nextRun.week}, ${nextRun.taken_at}, ${next.length} players. The model's share of a veteran's blend: ${STARTUP_MODEL_SHARE}. Pick Values set by the user: ${Object.keys(overrides).length} keys.`, "");

  for (const leagueId of leagueIds) {
    const league = (await (await fetch(`${SLEEPER}/league/${leagueId}`)).json()) as SleeperLeague | null;
    if (!league?.league_id) { say(`## ${leagueId}: Sleeper has no such league`, ""); continue; }
    const numQbs = getLeagueNumQbs(league);
    const fcData = async (dynasty: boolean) => {
      const res = await fetch(`${PROD}/api/fc-values?numQbs=${numQbs}${dynasty ? "" : "&isDynasty=false"}`);
      if (!res.ok) throw new Error(`/api/fc-values answered ${res.status}`);
      return (await res.json()) as { player?: { sleeperId?: string; position?: string }; value: number }[];
    };
    // hooks/useCalcValues.ts parseFcValues
    const toVals = (data: Awaited<ReturnType<typeof fcData>>) => { const v: Record<string, number> = {}; for (const e of data) if (e.player?.sleeperId && e.player.position !== "PICK") v[String(e.player.sleeperId)] = e.value; return v; };
    const fcRaw = await fcData(true);
    const raw = toVals(fcRaw), rawRedraft = toVals(await fcData(false));
    const marketPicks = parseFantasyCalcValues(fcRaw).pickValues;
    const pickValues = applyPickValueOverrides(marketPicks, overrides);
    const teams = Number(league.total_rosters) || 12;
    const lv = leagueValues({ dynasty: raw, redraft: rawRedraft, players, league, rosterCount: teams, next });
    const model = startupModelValues({ ros: [], next, league, teams, marketDynasty: lv.dynasty, marketRedraft: lv.redraft });
    // A startup held today is of the class after the season in play (a January startup's season is the new year).
    const cls = String(season + 1);
    const adpEntries = (await (await fetch(`${SLEEPER_PROJECTIONS_BASE}/${cls}${ROOKIE_ADP_QUERY}`)).json()) as unknown[];
    const adpKey = startupAdpKey(league);
    const adp = sleeperAdpMap(Array.isArray(adpEntries) ? adpEntries : [], adpKey);
    const classRookies = [
      ...sleeperClassRookies(Array.isArray(adpEntries) ? adpEntries : [], Number(cls)).map((r) => ({ playerId: r.player_id, name: r.name })),
      ...fcClassRookies(fcRaw, Number(cls)).filter((r) => r.sleeperId).map((r) => ({ playerId: r.sleeperId!, name: r.name })),
    ];
    const rounds = Number(league.settings?.draft_rounds) || 4;
    const picks = { season: cls, teams, rounds, taken: takenKickers, values: pickValues, marketValues: marketPicks };
    const pool = buildStartupPool({ kind: "kickers", players, market: lv.dynasty, model, adp, classRookies, picks });
    const sc = league.scoring_settings ?? {};

    say(`## ${league.name} (${leagueId})`, "",
      `${teams} teams; lineup ${modelLineupSlots(league.roster_positions).join(" ")}; a catch ${sc.rec ?? 0}, TE premium ${sc.bonus_rec_te ?? 0}, passing TD ${sc.pass_td ?? 4}; values priced: ${lv.source}. Rookie picks: class ${cls}, ${rounds} rounds. Sleeper's ADP: ${adpKey} of ${cls}, ${adp.size} players.`,
      `Pool: ${pool.rows.length} rows. Blend on both sides ${pool.counts.both}; on peers (no model line) ${pool.counts.peers}; the model alone (FantasyCalc doesn't list him) ${pool.counts.model}; picks ${pool.counts.picks}; the class's prospects left out ${pool.counts.heldOut}${pool.picksUnpriced ? "; THE CLASS HAS NO PICK VALUES" : ""}.`, "");

    // 1. The pool.
    const showRow = (r: StartupPoolRow) => `| ${r.rank} | ${r.name} | ${r.pos}${r.posRank} | ${r.age ?? ""} | ${int(r.market)}${r.marketRank ? ` (${r.marketRank})` : ""} | ${r.kind === "pick" ? `yours ${int(r.own ?? 0)}` : r.model == null ? "no line" : `${int(r.model)} (${r.modelRank})`} | ${int(r.blend)} | ${r.basis} | ${r.adp ?? ""} |`;
    say(`### The pool's first ${rowCount} (a kicker startup, ${takenKickers} kickers taken)`, "",
      "| # | Name | Pos | Age | FantasyCalc, the league's (rank) | Model (rank) | Blend | On | Sleeper ADP |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      ...pool.rows.slice(0, rowCount).map(showRow), "",
      `Best three to take now: ${startupAvailable(pool).slice(0, 3).map((r) => `${r.name} (${int(r.blend)})`).join(", ")}.`, "");

    // 2. Where each pick sits.
    const byKey = new Map(pool.rows.map((r) => [r.key, r]));
    say("### Where the rookie picks sit", "",
      "| Pick | Your Pick Values | FantasyCalc's price | Place in the pool | Where kicker N went in three real kicker startups |", "| --- | --- | --- | --- | --- |");
    for (const n of Object.keys(KICKER_WENT).map(Number)) {
      const round = Math.ceil(n / teams), inRound = n - (round - 1) * teams;
      const row = byKey.get(`pick:${round}.${String(inRound).padStart(2, "0")}`);
      if (row) say(`| ${row.pick!.slot} | ${int(row.own ?? 0)} | ${int(row.market)} | ${row.rank} | ${KICKER_WENT[n].join(", ")} |`);
    }
    say("");

    // 3. No model line: on peers (shipped) against the market alone.
    const alone = buildStartupPool({ kind: "kickers", players, market: lv.dynasty, model, adp, classRookies, picks });
    for (const r of alone.rows) if (r.basis === "peers") r.blend = r.market;
    const aloneOrder = [...alone.rows].sort((a, b) => b.blend - a.blend);
    const aloneRank = new Map(aloneOrder.map((r, i) => [r.key, i + 1]));
    const peers = pool.rows.filter((r) => r.basis === "peers");
    const moves = peers.map((r) => ({ r, was: aloneRank.get(r.key)!, d: r.rank - aloneRank.get(r.key)! }));
    const band = (lo: number, hi: number) => moves.filter((m) => m.r.market >= lo && m.r.market < hi);
    say("### No model line: read on his peers (shipped) against the market's value alone", "",
      `${peers.length} players. Places moved (+ = later on the shipped rule): market 2,500 and up ${band(2500, 1e9).map((m) => m.d).join(", ") || "none"}; 1,000 to 2,500 middle ${med(band(1000, 2500).map((m) => m.d))} (${band(1000, 2500).length}); under 1,000 middle ${med(band(0, 1000).map((m) => m.d))} (${band(0, 1000).length}).`, "",
      "| Name | Pos | Market | Blend on peers | Place | Place on the market alone |", "| --- | --- | --- | --- | --- | --- |",
      ...moves.slice(0, 18).map((m) => `| ${m.r.name} | ${m.r.pos} | ${int(m.r.market)} | ${int(m.r.blend)} | ${m.r.rank} | ${m.was} |`), "");

    // 4. The model ÷ the market by price band and position.
    const both = pool.rows.filter((r) => r.basis === "both");
    say("### The model ÷ the market, by the market's price and position (middle ratio, players both sides know)", "",
      "| Market value | QB | RB | WR | TE | All |", "| --- | --- | --- | --- | --- | --- |");
    for (const [lo, hi] of [[6000, 1e9], [4000, 6000], [2500, 4000], [1500, 2500], [1000, 1500], [600, 1000], [300, 600], [1, 300]]) {
      const inBand = both.filter((r) => r.market >= lo && r.market < hi);
      const cell = (pos?: string) => { const b = inBand.filter((r) => !pos || r.pos === pos); return b.length ? `${med(b.map((r) => r.model! / r.market)).toFixed(2)} (${b.length})` : "–"; };
      say(`| ${int(lo)}${hi > 1e8 ? "+" : ` to ${int(hi)}`} | ${cell("QB")} | ${cell("RB")} | ${cell("WR")} | ${cell("TE")} | ${cell()} |`);
    }
    const total = (pos: string, key: "market" | "model") => both.filter((r) => r.pos === pos).reduce((s, r) => s + (r[key] ?? 0), 0);
    say("", `Totals over the players both sides know (market / model): ${POOL_POSITIONS.map((pos) => `${pos} ${int(total(pos, "market"))} / ${int(total(pos, "model"))}`).join("; ")}.`, "");

    // 5. Positions by band of each order.
    const playersOnly = pool.rows.filter((r) => r.kind === "player");
    const orderBy = (key: (r: StartupPoolRow) => number) => [...playersOnly].sort((a, b) => key(b) - key(a));
    const mix = (order: StartupPoolRow[], a: number, b: number) => POOL_POSITIONS.map((pos) => order.slice(a, b).filter((r) => r.pos === pos).length).join(" / ");
    const byBlend = orderBy((r) => r.blend), byMarket = orderBy((r) => r.market), byModel = orderBy((r) => r.model ?? 0);
    say("### QB / RB / WR / TE among the veterans, by band of each order", "",
      "| Veterans | By the blend | By FantasyCalc | By the model |", "| --- | --- | --- | --- |",
      ...[[0, 24], [24, 72], [72, 144], [144, 240], [240, 312]].map(([a, b]) => `| ${a + 1} to ${b} | ${mix(byBlend, a, b)} | ${mix(byMarket, a, b)} | ${mix(byModel, a, b)} |`), "");

    // 6. The blend against Sleeper's ADP.
    const withAdp = byBlend.map((r, i) => ({ r, place: i + 1 })).filter((x) => x.r.adp != null && x.place <= 150);
    const later = [...withAdp].sort((a, b) => (b.r.adp! - b.place) - (a.r.adp! - a.place)).slice(0, 10);
    const earlier = [...withAdp].sort((a, b) => (a.r.adp! - a.place) - (b.r.adp! - b.place)).slice(0, 10);
    const fmt = (x: { r: StartupPoolRow; place: number }) => `${x.r.name} ${x.r.pos} (blend ${x.place}, ADP ${x.r.adp})`;
    say("### The blend's first 150 veterans against Sleeper's ADP", "",
      `With an ADP: ${withAdp.length} of 150. The room takes later than the blend has him: ${later.map(fmt).join("; ")}.`, "",
      `The room takes earlier: ${earlier.map(fmt).join("; ")}.`, "");

    // 7. A startup that takes the class: the user's board at the Pick Values of each place.
    const boardRows = q<DraftBoardProspect>(
      `select coalesce(json_agg(r), '[]') from (select id, name, position, school, draft_class_year, overall_rank, draft_round, draft_pick, draft_team, sleeper_id, consensus_rank, consensus_class from prospects where draft_class_year = ${Number(cls)} and position in ('QB','RB','WR','TE') and user_id = (select user_id from prospects where draft_class_year = ${Number(cls)} and overall_rank is not null group by user_id order by count(*) desc limit 1)) r`);
    const curve = pickValueCurve(pickValues, Number(cls));
    const rookies = startupBoardRookies(sortDraftBoard(boardRows), null, curve);
    const asRookies: StartupPool = buildStartupPool({ kind: "rookies", players, market: lv.dynasty, model, adp, classRookies, rookies });
    const firstRookies = asRookies.rows.filter((r) => r.kind === "rookie").slice(0, 12);
    say(`### The same pool as a startup that takes the ${cls} class (the board in its own order)`, "",
      `Board rookies ranked: ${rookies.length}${curve ? "" : " (no pick values for the class: none can be valued)"}; in the pool ${asRookies.counts.rookies}; with a Sleeper id ${asRookies.rows.filter((r) => r.kind === "rookie" && r.playerId).length}.`, "",
      "| Board place | Position | Pick Values there | Place in the pool | FantasyCalc's value |", "| --- | --- | --- | --- | --- |",
      // Names of prospects are the user's scouting: the report keeps the place and the position.
      ...firstRookies.map((r) => `| ${r.board!.place} | ${r.pos} | ${int(r.blend)} | ${r.rank} | ${r.market ? int(r.market) : "–"} |`), "");
  }

  fs.mkdirSync(BACKTEST_DIR, { recursive: true });
  const report = path.join(BACKTEST_DIR, "startup-pool-check.md");
  fs.writeFileSync(report, lines.join("\n") + "\n");
  console.log(`report: ${report}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
