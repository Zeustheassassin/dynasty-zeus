// ============================================================
// Three years out, checked on live leagues (stage W6 of the 2026-12-12
// competitor sweep). Nothing is written to the database or to Sleeper.
// ============================================================
//   npx jiti scripts/model/three-years-check.ts <sleeper user id> [--swaps=0,2,5] [--snapshot=file] [--compare=file]
//
// --snapshot writes every team's label, lane, ranks and stands to a file (git-
// ignored under .model-data); --compare reads one written before a change and
// reports what moved (Direction counting the bench, 2026-12-13).
//
// For every dynasty league of the user's, through the app's own path
// (appLeagueDirections, appValueEngine), it holds the three-season numbers
// (lib/helpers/direction/threeYears.ts, lib/helpers/valueEngine/offerYears.ts
// and agePicture.ts) to what they are built from:
//
//   1  the value engine's lineups (the bench counted, picks' adds included)
//      are Direction's team strengths exactly, and its picks' adds are
//      Direction's (since 2026-12-13 Direction counts the bench too)
//   2  with no offer laid over it the table is Direction's own read (rank,
//      title odds, status) for every team in every season, and its window
//      never says other than the team's label
//   3  a roster's age picture fills Direction's starters (the fading share =
//      the old-core share)
//   4  the lean W6 found: how far the engine's lineups sit from Direction's
//      strengths, and how often the two orders rank a team alike (none since
//      Direction counts the bench)
//   5  an offer: the table after it (Direction's own strength on the rosters
//      after, every pick's slot held: offerYears) against the long way round
//      (Direction built again on the rosters after the swap, slots and all),
//      on one-for-one swaps between the user's team and every other team;
//      and how the engine's change (the bench counted) sits beside the
//      table's
//
// then prints the user's three seasons, window and lineup age in every
// league: what W7 and W8 will show. The report also goes to
// .model-data/backtest/three-years-check.md (git-ignored: it names leagues).
// The account's own lane calls and Leaving marks aren't read here.
//
// Reads: the next-season and rest-of-season saves and the shared sim odds
// (psql, read-only, SUPABASE_DB_URL in .env.local), the app's own
// /api/fc-values and /api/players on production, and Sleeper's public API:
// 1 call for the league list + 3 a league (rosters, traded picks, drafts).
// ============================================================
import fs from "node:fs";
import path from "node:path";
import { leagueValues } from "../../lib/helpers/scoringValue";
import { getLeagueNumQbs } from "../../lib/helpers/scoring";
import { buildLeaguePickPool, extendPickRounds, parseFantasyCalcValues } from "../../lib/helpers/picks";
import { isDynastyLeague } from "../../lib/helpers/leagueType";
import { getCurrentNflWeek } from "../../lib/helpers/season";
import { appLeagueDirections, appPicks, type DirectionOutlook, type SimOdds } from "../../lib/helpers/direction/appDirections";
import { DIRECTION_MODEL, directionBetas } from "../../lib/helpers/direction/leagueDirection";
import { contendStatus, projectedTitleShares } from "../../lib/helpers/direction/teamDirection";
import { leagueThreeYears, STAND_LABEL, type TeamThreeYears, type YearRead } from "../../lib/helpers/direction/threeYears";
import { leagueAgePictures } from "../../lib/helpers/valueEngine/agePicture";
import { appValueEngine } from "../../lib/helpers/valueEngine/appEngine";
import { offerYears } from "../../lib/helpers/valueEngine/offerYears";
import { nextRowsFromDb, rosRowFromDb, type OutlookDbRow } from "../../lib/projections/outlook";
import { hubSeason } from "../../lib/projections/hubRows";
import type { SleeperDraft, SleeperLeague, SleeperPlayer, SleeperRoster, SleeperTradedPick } from "../../lib/types";
import { BACKTEST_DIR, dbUrl, queryJson } from "./history";

const SLEEPER = "https://api.sleeper.app/v1";
const PROD = "https://dynasty-zeus.vercel.app";
const EPS = 1e-6;

const args = process.argv.slice(2);
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const sleeperUserId = args.find((a) => !a.startsWith("--"));
if (!sleeperUserId) {
  console.error("usage: npx jiti scripts/model/three-years-check.ts <sleeper user id> [--swaps=0,2,5]");
  process.exit(1);
}
/** Which of each roster's players are swapped, by place in its market order (0 = the most valuable). */
const SNAPSHOT = flag("snapshot"), COMPARE = flag("compare");
interface SnapTeam { league: string; mine: boolean; label: string; lane: string; ranks: number[]; stands: string[]; strength: number[] }
const snap: Record<string, SnapTeam> = {};
const SWAPS = (flag("swaps") ?? "0,2,5").split(",").map(Number).filter((x) => Number.isInteger(x) && x >= 0);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function sleeper<T>(url: string): Promise<T | null> {
  await sleep(120);
  const res = await fetch(`${SLEEPER}${url}`);
  return res.ok ? ((await res.json()) as T) : null;
}
const pct = (hit: number, of: number) => (of ? `${((100 * hit) / of).toFixed(1)}%` : "–");
const one = (x: number) => x.toFixed(1);
const signed = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}`;

async function main() {
  const lines: string[] = [];
  const say = (...text: string[]) => { for (const t of text) { lines.push(t); console.log(t); } };

  // ── The model's saves and the shared odds (read-only) ──
  const url = dbUrl();
  const q = <T,>(sql: string) => queryJson<T>(url, sql);
  const season = hubSeason();
  const runOf = (kind: "next" | "ros") => q<{ season: number; week: number; taken_at: string }>(
    `select coalesce(json_agg(r), '[]') from (select season, week, taken_at from projection_outlook_runs where season in (${kind === "next" ? `${season}, ${season - 1}` : season}) and kind = '${kind}' order by season desc, week desc, taken_at desc limit 1) r`)[0] ?? null;
  const rowsOf = (kind: "next" | "ros", run: { season: number; week: number; taken_at: string }) => q<OutlookDbRow>(
    `select coalesce(json_agg(r), '[]') from (select gsis_id, sleeper_id, name, position, team, data from projection_outlook_rows where season = ${run.season} and week = ${run.week} and kind = '${kind}' and taken_at = '${run.taken_at}' order by gsis_id) r`);
  const nextRun = runOf("next");
  if (!nextRun) throw new Error("no next-season save: every league would read the market stand-in");
  const next = nextRowsFromDb(rowsOf("next", nextRun));
  const rosRun = runOf("ros");
  const ros = rosRun ? rowsOf("ros", rosRun).map(rosRowFromDb) : [];
  const outlook: DirectionOutlook = { ros, next, nextFiledSeason: Number(nextRun.season) };

  // ── FantasyCalc and the player directory, as the app serves them ──
  const fc = async (numQbs: number, dynasty: boolean) => {
    const res = await fetch(`${PROD}/api/fc-values?numQbs=${numQbs}${dynasty ? "" : "&isDynasty=false"}`);
    if (!res.ok) throw new Error(`/api/fc-values ${numQbs} ${dynasty} answered ${res.status}`);
    const data = (await res.json()) as unknown[];
    const vals: Record<string, number> = {};
    for (const e of data as { player?: { sleeperId?: string }; value: number }[]) if (e.player?.sleeperId) vals[String(e.player.sleeperId)] = e.value;
    return { data, vals };
  };
  const directory = (await (await fetch(`${PROD}/api/players`)).json()) as { players: Record<string, SleeperPlayer>; nflState: { week: number; season: string; season_type: string } | null };
  const players = directory.players;
  if (!players || Object.keys(players).length === 0) throw new Error("/api/players came back empty");
  const week = getCurrentNflWeek(directory.nflState);
  const nflSeason = Number(directory.nflState?.season) || new Date().getFullYear();
  const all = (await sleeper<SleeperLeague[]>(`/user/${sleeperUserId}/leagues/nfl/${nflSeason}`)) ?? [];
  const dynastyLeagues = all.filter(isDynastyLeague);
  const fcDynasty = new Map<number, Awaited<ReturnType<typeof fc>>>(), fcRedraft = new Map<number, Awaited<ReturnType<typeof fc>>>();
  for (const n of new Set([...dynastyLeagues.map((l) => getLeagueNumQbs(l)), 2])) { fcDynasty.set(n, await fc(n, true)); fcRedraft.set(n, await fc(n, false)); }
  const pickValues = extendPickRounds(parseFantasyCalcValues(fcDynasty.get(2)!.data).pickValues);

  const inList = dynastyLeagues.map((l) => `'${l.league_id}'`).join(",");
  const history = dynastyLeagues.length ? q<{ league_id: string; roster_id: number; week: number; playoff_odds: number; title_odds: number; avg_finish: number; computed_at: string }>(
    `select coalesce(json_agg(r), '[]') from (select league_id, roster_id, week, playoff_odds, title_odds, avg_finish, computed_at from league_simulation_history where league_id in (${inList}) and season = '${nflSeason}' and week >= ${Math.max(0, week - 1)}) r`) : [];
  // hooks/useLeagueDirections.ts sharedOddsFromRows
  const newest = new Map<string, number>();
  for (const r of history) newest.set(r.league_id, Math.max(newest.get(r.league_id) ?? -1, Number(r.week)));
  const shared: Record<string, SimOdds> = {};
  for (const r of history) {
    if (Number(r.week) !== newest.get(r.league_id)) continue;
    const sim = (shared[r.league_id] ??= { at: 0, odds: new Map(), avgFinish: new Map() });
    sim.odds.set(Number(r.roster_id), { playoff: Number(r.playoff_odds) || 0, title: Number(r.title_odds) || 0 });
    if (Number(r.avg_finish) > 0) sim.avgFinish!.set(Number(r.roster_id), Number(r.avg_finish));
    sim.at = Math.max(sim.at ?? 0, Date.parse(r.computed_at) || 0);
  }

  say("# Three years out, checked on live leagues", "",
    `Run ${new Date().toISOString()}. NFL week ${week} of ${nflSeason}. Next-season save: ${nextRun.season} week ${nextRun.week}, ${next.length} players; rest-of-season rows: ${ros.length}. ${dynastyLeagues.length} dynasty leagues.`, "");

  // ── Tallies ──
  let built = 0, teamsRead = 0, withSim = 0;
  const modes = new Set<string>();
  let rebuildOff = 0, worstRebuild = 0;            // 1
  let tableOff = 0, labelOff = 0;                  // 2
  const labelNotes: string[] = [];
  let ageOff = 0, worstAge = 0;                    // 3
  const lean = [0, 1, 2].map(() => ({ leagues: 0, ratio: 0, spread: 0, teams: 0, same: 0, within1: 0, projected: 0, statusOff: 0 })); // 4
  const windows = new Map<string, number>();
  const stands = [0, 1, 2].map(() => new Map<string, number>());
  // 5: per later season, the table after an offer and "nothing moves" against the long way round.
  const swap = [0, 1, 2].map(() => ({ sides: 0, absChange: 0, absGap: 0, rankSame: 0, rank1: 0, rankStill: 0, standSame: 0, standStill: 0, titleGap: 0, titleStill: 0, moved: 0, movedCaught: 0, engine: 0, table: 0, sameWay: 0, bothMove: 0, benchOnly: 0 }));
  let swaps = 0, laterSame = 0, laterStill = 0, laterSides = 0, nowMoved = 0, nowSides = 0;
  const mine: { league: string; n: number; t: TeamThreeYears; age: string; fading: number; core: number }[] = [];
  let seasons: [number, number, number] = [nflSeason, nflSeason + 1, nflSeason + 2];

  for (const league of dynastyLeagues) {
    const id = String(league.league_id);
    const rosters = (await sleeper<SleeperRoster[]>(`/league/${id}/rosters`)) ?? [];
    const tradedPicks = (await sleeper<SleeperTradedPick[]>(`/league/${id}/traded_picks`)) ?? [];
    const drafts = (await sleeper<SleeperDraft[]>(`/league/${id}/drafts`)) ?? [];
    if (rosters.length < 2) continue;
    const numQbs = getLeagueNumQbs(league);
    // The one way a league is priced (lib/helpers/scoringValue.ts leagueValues).
    const priced = leagueValues({ dynasty: fcDynasty.get(numQbs)!.vals, redraft: fcRedraft.get(numQbs)!.vals, players, league, rosterCount: rosters.length, next });
    const picks = buildLeaguePickPool(rosters, tradedPicks, drafts, "overview", league.season, league.settings?.draft_rounds);
    const sim = shared[id] && rosters.every((r) => shared[id].odds.has(Number(r.roster_id))) ? shared[id] : null;
    const base = {
      league, rosters, picks, players, outlook, week, season: nflSeason, sim,
      dynastyValue: (pid: string) => priced.dynasty[pid] ?? 0, redraftValues: priced.redraft, pickValues,
    };
    const directions = appLeagueDirections(base);
    if (!directions) continue;
    const engine = appValueEngine({ ...base, directions, playoffWeekStart: league.settings?.playoff_week_start });
    if (!engine) continue;
    built++;
    if (sim) withSim++;
    modes.add(`${directions.mode} / ${directions.source}`);
    const ids = rosters.map((r) => Number(r.roster_id));
    const n = ids.length;
    teamsRead += n;
    const table = leagueThreeYears(directions);
    seasons = table.seasons;
    for (const r of rosters) {
      const rid = Number(r.roster_id), d = directions.teams.get(rid)!, t = table.teams.get(rid)!;
      const isMine = String(r.owner_id) === sleeperUserId || (r.co_owners ?? []).map(String).includes(sleeperUserId!);
      snap[`${id}:${rid}`] = { league: league.name, mine: isMine, label: d.label, lane: d.lane, ranks: t.years.map((y) => y.rank), stands: t.years.map((y) => y.stand), strength: t.years.map((y) => y.strength) };
    }
    const pictures = leagueAgePictures(engine, ids);
    const owned = appPicks(picks);

    // ── 1, 2, 3: the identities ──
    let leagueRebuild = 0, leagueAge = 0;
    for (const r of rosters) {
      const rid = Number(r.roster_id);
      const d = directions.teams.get(rid)!, t = table.teams.get(rid)!, p = pictures.get(rid)!;
      const lineup = engine.team(rid)!.lineup;
      for (const k of [0, 1, 2] as const) {
        const fromPicks = owned.filter((pk) => Number(pk.owner_id) === rid).reduce((sum, pk) => sum + engine.pick(pk).adds[k], 0);
        leagueRebuild = Math.max(leagueRebuild, Math.abs(lineup.years[k] - d.years[k].strength), Math.abs(fromPicks - d.years[k].fromPicks));
        const y = d.years[k], mineY = t.years[k];
        const status = k === 0 && d.slim ? "none" : y.status;
        if (mineY.strength !== y.strength || mineY.rank !== y.rank || mineY.title !== y.title || mineY.status !== status) tableOff++;
        // The starters' points can't be over the strength (the bench only adds).
        leagueAge = Math.max(leagueAge, Math.max(0, p.years[k].points - y.fromPlayers));
        stands[k].set(mineY.stand, (stands[k].get(mineY.stand) ?? 0) + 1);
      }
      leagueAge = Math.max(leagueAge, Math.abs(p.fadingShare - d.oldShare));
      windows.set(t.window.kind, (windows.get(t.window.kind) ?? 0) + 1);
      // The window against the label: what each label says about the seasons over the bar.
      const open = t.years.map((y) => y.stand === "shot" || y.stand === "chasing");
      const fits = d.label === "Dynasty" ? open[0] && open[1] && open[2]
        : d.label === "Contender" ? open[0] && open[1]
          : d.label === "Last Run" ? open[0] && !open[1]
            : d.label === "Rising" ? !open[0] && (open[1] || t.years[1].stand === "mix")
              : !open[0] && !open[1];
      if (!fits) { labelOff++; if (labelNotes.length < 8) labelNotes.push(`${league.name} roster ${rid}: ${d.label}, stands ${t.years.map((y) => y.stand).join(" / ")}`); }
    }
    worstRebuild = Math.max(worstRebuild, leagueRebuild);
    worstAge = Math.max(worstAge, leagueAge);
    if (leagueRebuild > EPS) rebuildOff++;
    if (leagueAge > EPS) ageOff++;

    // ── 4: the lean ──
    const rankOf = (v: number[]) => { const o = v.map((x, i) => ({ x, i })).sort((a, b) => b.x - a.x || a.i - b.i); const out: number[] = []; o.forEach((e, r) => { out[e.i] = r + 1; }); return out; };
    for (const k of [0, 1, 2] as const) {
      const D = ids.map((rid) => directions.teams.get(rid)!.years[k].strength), E = ids.map((rid) => engine.team(rid)!.lineup.years[k]);
      const meanD = D.reduce((a, b) => a + b, 0) / n, meanE = E.reduce((a, b) => a + b, 0) / n;
      if (!(meanD > 0)) continue;
      const bench = E.map((e, i) => e - D[i]), meanBench = meanE - meanD;
      const rD = rankOf(D), rE = rankOf(E);
      const t = lean[k];
      t.leagues++; t.ratio += meanE / meanD; t.spread += Math.sqrt(bench.reduce((s, b) => s + (b - meanBench) ** 2, 0) / n);
      ids.forEach((_, i) => { t.teams++; if (rD[i] === rE[i]) t.same++; if (Math.abs(rD[i] - rE[i]) <= 1) t.within1++; });
      // On projected shares: the status each team would have with the league ordered by the engine's lineups.
      if (directions.teams.get(ids[0])!.years[k].titleSource === "projected") {
        const share = projectedTitleShares(E, directionBetas(DIRECTION_MODEL, directions.mode)[k]);
        const favorite = Math.max(...share);
        ids.forEach((rid, i) => { t.projected++; if (contendStatus(share[i], favorite, n) !== directions.teams.get(rid)!.years[k].status) t.statusOff++; });
      }
    }

    // ── The user's team, and 5: swaps with every other team ──
    const myRoster = rosters.find((r) => String(r.owner_id) === sleeperUserId || (r.co_owners ?? []).map(String).includes(sleeperUserId!));
    if (!myRoster) continue;
    const myId = Number(myRoster.roster_id);
    const pic = pictures.get(myId)!;
    mine.push({
      league: league.name, n, t: table.teams.get(myId)!,
      age: pic.years.map((y) => (y.age != null ? `${one(y.age)} (${y.ageRank}/${n})` : "–")).join(" → "), fading: pic.fadingShare, core: pic.core.length,
    });
    const byValue = (r: SleeperRoster) => (r.players ?? []).filter((pid) => engine.player(pid)).sort((a, b) => (priced.dynasty[b] ?? 0) - (priced.dynasty[a] ?? 0) || a.localeCompare(b));
    const myOrder = byValue(myRoster);
    for (const other of rosters) {
      const otherId = Number(other.roster_id);
      if (otherId === myId) continue;
      const theirOrder = byValue(other);
      for (const j of SWAPS) {
        const give = myOrder[j], get = theirOrder[j];
        if (!give || !get) continue;
        const read = engine.readTrade({ a: { rosterId: myId, players: [give], picks: [] }, b: { rosterId: otherId, players: [get], picks: [] } });
        const bridge = read ? offerYears(directions, engine, read) : null;
        if (!read || !bridge) continue;
        // The long way round: Direction built again on the rosters after the swap.
        const after = rosters.map((r) => {
          const rid = Number(r.roster_id);
          if (rid === myId) return { ...r, players: [...(r.players ?? []).filter((pid) => pid !== give), get] };
          if (rid === otherId) return { ...r, players: [...(r.players ?? []).filter((pid) => pid !== get), give] };
          return r;
        });
        const rebuilt = appLeagueDirections({ ...base, rosters: after });
        if (!rebuilt) continue;
        const long = leagueThreeYears(rebuilt);
        swaps++;
        for (const side of [bridge.a, bridge.b]) {
          const truth = long.teams.get(side.rosterId)!;
          // Every season on projected shares at once: the part of the window Direction built again can speak to.
          const later = ([0, 1, 2] as const).filter((k) => truth.years[k].titleSource === "projected");
          laterSides++;
          if (later.every((k) => side.after.years[k].stand === truth.years[k].stand)) laterSame++;
          if (later.every((k) => side.before.years[k].stand === truth.years[k].stand)) laterStill++;
          if (side.before.years[0].titleSource === "sim") { nowSides++; if (side.after.years[0].stand !== side.before.years[0].stand) nowMoved++; }
          for (const k of [0, 1, 2] as const) {
            const b = side.before.years[k], a = side.after.years[k], l = truth.years[k];
            if (l.titleSource === "sim") continue; // the Simulator's odds don't move with the rosters: nothing to hold the guide to here
            const s = swap[k];
            s.sides++;
            s.absChange += Math.abs(l.strength - b.strength);
            s.absGap += Math.abs(a.strength - l.strength);
            if (a.rank === l.rank) s.rankSame++;
            if (Math.abs(a.rank - l.rank) <= 1) s.rank1++;
            if (b.rank === l.rank) s.rankStill++;
            if (a.stand === l.stand) s.standSame++;
            if (b.stand === l.stand) s.standStill++;
            s.titleGap += Math.abs(a.title - l.title);
            s.titleStill += Math.abs(b.title - l.title);
            if (b.stand !== l.stand) { s.moved++; if (a.stand === l.stand) s.movedCaught++; }
            // The engine's change (the bench counted) beside the table's.
            const e = side.change[k], d = side.strength[k];
            s.engine += Math.abs(e); s.table += Math.abs(d);
            if (Math.abs(e) >= 0.05 && Math.abs(d) >= 0.05) { s.bothMove++; if (e > 0 === d > 0) s.sameWay++; }
            else if (Math.abs(e) >= 0.5 && Math.abs(d) < 0.05) s.benchOnly++;
          }
        }
      }
    }
  }

  // ── Report ──
  say(`Built ${built} leagues (${teamsRead} teams; ${[...modes].join(", ")}); the Simulator's odds cover every team in ${withSim}.`, "");

  say("## 1. The engine's lineups are Direction's strengths", "",
    `Each roster's engine lineup (the bench counted, picks' adds included) against Direction's strength, and its picks' adds (\`PickAsset.adds\`) against Direction's from picks, every team in every season: off by more than ${EPS} in **${rebuildOff} of ${built}** leagues (largest gap ${worstRebuild.toExponential(1)} points a week).`, "");

  say("## 2. The table is Direction's own read", "",
    `Strength, rank, title odds and status, every team in every season: **${tableOff} of ${teamsRead * 3}** team-seasons differ. The window against the label (Dynasty: over the bar in all three; Contender: this season and next; Last Run: this one and not next; Rising: not this one, next one or in its mix; Fringe / Rebuilding / Stuck: neither this one nor next): **${labelOff} of ${teamsRead}** teams don't fit.`,
    ...(labelNotes.length ? ["", ...labelNotes.map((l) => `- ${l}`)] : []), "");
  say("| Window | Teams |", "| --- | --- |", ...[...windows].sort((a, b) => b[1] - a[1]).map(([k, v]) => `| ${k} | ${v} (${pct(v, teamsRead)}) |`), "");
  say(`| Stand | ${seasons.join(" | ")} |`, "| --- | --- | --- | --- |",
    ...(["shot", "chasing", "mix", "out"] as const).map((s) => `| ${STAND_LABEL[s]} | ${stands.map((m) => `${m.get(s) ?? 0} (${pct(m.get(s) ?? 0, teamsRead)})`).join(" | ")} |`), "");

  say("## 3. The age picture fills Direction's starters", "",
    `The fading share against Direction's old-core share, and a season's starters' points never over the strength from players: off by more than ${EPS} in **${ageOff} of ${built}** leagues (largest gap ${worstAge.toExponential(1)}).`, "");

  say("## 4. The lean W6 found: the engine's lineups against Direction's strengths (both count the bench since 2026-12-13)", "",
    "| Season | Engine ÷ Direction, league average | Spread of the bench between teams of one league (points a week, one standard deviation) | Same rank in both orders | Within one place | Another status on the engine's order (projected shares) |", "| --- | --- | --- | --- | --- | --- |",
    ...lean.map((t, k) => `| ${seasons[k]} | ${t.leagues ? (t.ratio / t.leagues).toFixed(3) : "–"} | ${t.leagues ? (t.spread / t.leagues).toFixed(2) : "–"} | ${pct(t.same, t.teams)} | ${pct(t.within1, t.teams)} | ${t.projected ? `${pct(t.statusOff, t.projected)} of ${t.projected}` : "on the Simulator's odds"} |`), "");

  say("## 5. An offer: the table after it against Direction built again", "",
    `${swaps} one-for-one swaps: the user's ${SWAPS.map((j) => `#${j + 1}`).join(", ")} most valuable player for each other team's. "After": each team's strength worked out the way Direction works it out, on the roster it would hold, every pick's projected slot held (offerYears). "Long way": Direction built again on the rosters after the swap, which also moves the projected slot of every pick. "Nothing moves": the table before the swap, as if the trade changed nothing. Seasons on the Simulator's odds are left out (the saved odds don't move with the rosters; this season's title odds after come from the engine's title guide, fitted on the Simulator apart: HANDOFF §9).`, "",
    "| Season | Sides | Long way's change in strength (mean size) | After, off the long way (mean size) | Rank after = long way | within one | nothing moves = long way | Stand after = long way | nothing moves | Title share after, off by (points) | nothing moves | Stand changed the long way: after has it |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...swap.map((s, k) => (s.sides ? `| ${seasons[k]} | ${s.sides} | ${(s.absChange / s.sides).toFixed(2)} | ${(s.absGap / s.sides).toFixed(3)} | ${pct(s.rankSame, s.sides)} | ${pct(s.rank1, s.sides)} | ${pct(s.rankStill, s.sides)} | ${pct(s.standSame, s.sides)} | ${pct(s.standStill, s.sides)} | ${(s.titleGap / s.sides).toFixed(3)} | ${(s.titleStill / s.sides).toFixed(2)} | ${s.movedCaught} of ${s.moved} |` : `| ${seasons[k]} | on the Simulator's odds | | | | | | | | | | |`)), "",
    `Every season on projected shares at once (the part of the window the long way can speak to), both teams of every swap: "after" has the stands the long way has for ${pct(laterSame, laterSides)} of ${laterSides} sides; "nothing moves" for ${pct(laterStill, laterSides)}. This season on the Simulator's odds: the engine's title guide moves the team's stand in ${nowMoved} of ${nowSides} sides.`, "",
    "The engine's change (points a week with the bench counted: what a card shows) beside the table's change in strength, the same sides:", "",
    "| Season | Engine's change (mean size) | Table's change (mean size) | Both move: the same way | The engine moves 0.5+ and the table doesn't (a bench piece) |", "| --- | --- | --- | --- | --- |",
    ...swap.map((s, k) => (s.sides ? `| ${seasons[k]} | ${(s.engine / s.sides).toFixed(2)} | ${(s.table / s.sides).toFixed(2)} | ${pct(s.sameWay, s.bothMove)} of ${s.bothMove} | ${s.benchOnly} of ${s.sides} |` : `| ${seasons[k]} | | | | |`)), "");

  say("## The user's three seasons in every league", "",
    "Rank of the league, the stand, and for a season on projected shares the margin to the title bar in points a week of starting lineup (+ over it, − short). Lineup age: the points-weighted age of the best lineup each season, with its place in the league youngest first.", "",
    `| League | Direction | ${seasons.join(" | ")} | Window | Lineup age ${seasons.join(" → ")} | Fading share | Core |`, "| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  const cell = (y: YearRead, n: number) => `${y.rank}/${n} ${STAND_LABEL[y.stand].toLowerCase()}${y.margin != null ? ` (${signed(y.margin)})` : ` (${one(y.title)}%)`}`;
  for (const m of mine.sort((a, b) => a.league.localeCompare(b.league))) {
    say(`| ${m.league} | ${m.t.label} | ${m.t.years.map((y) => cell(y, m.n)).join(" | ")} | ${m.t.window.text} | ${m.age} | ${Math.round(m.fading * 100)}% | ${m.core} |`);
  }
  say("");

  if (COMPARE && fs.existsSync(COMPARE)) {
    const before = JSON.parse(fs.readFileSync(COMPARE, "utf8")) as Record<string, SnapTeam>;
    const keys = Object.keys(snap).filter((k) => before[k]);
    const moved = keys.filter((k) => before[k].label !== snap[k].label);
    const laneMoved = keys.filter((k) => before[k].lane !== snap[k].lane);
    const rankSame = [0, 1, 2].map((y) => keys.filter((k) => before[k].ranks[y] === snap[k].ranks[y]).length);
    const standSame = [0, 1, 2].map((y) => keys.filter((k) => before[k].stands[y] === snap[k].stands[y]).length);
    const ratio = [0, 1, 2].map((y) => { const a = keys.reduce((s, k) => s + snap[k].strength[y], 0), b = keys.reduce((s, k) => s + before[k].strength[y], 0); return b > 0 ? a / b : NaN; });
    const pairs = new Map<string, number>();
    for (const k of moved) { const key = `${before[k].label} → ${snap[k].label}`; pairs.set(key, (pairs.get(key) ?? 0) + 1); }
    say("## Against the snapshot", "",
      `${keys.length} teams in both. Label moved for **${moved.length}** (${pct(moved.length, keys.length)}); lane for ${laneMoved.length} (${pct(laneMoved.length, keys.length)}). Same rank: ${rankSame.map((n, y) => `${seasons[y]} ${pct(n, keys.length)}`).join(", ")}. Same stand: ${standSame.map((n, y) => `${seasons[y]} ${pct(n, keys.length)}`).join(", ")}. Strength now ÷ before, all teams: ${ratio.map((r) => r.toFixed(3)).join(" / ")}.`, "",
      "| Label before → now | Teams |", "| --- | --- |", ...[...pairs].sort((a, b) => b[1] - a[1]).map(([k, v]) => `| ${k} | ${v} |`), "",
      "The user's own teams that moved:", "",
      ...keys.filter((k) => snap[k].mine && (before[k].label !== snap[k].label || before[k].stands.join() !== snap[k].stands.join()))
        .map((k) => `- ${snap[k].league}: ${before[k].label} (${before[k].stands.join(" / ")}) → ${snap[k].label} (${snap[k].stands.join(" / ")})`), "");
  }
  if (SNAPSHOT) { fs.mkdirSync(path.dirname(SNAPSHOT), { recursive: true }); fs.writeFileSync(SNAPSHOT, JSON.stringify(snap)); console.log(`snapshot: ${SNAPSHOT}`); }

  fs.mkdirSync(BACKTEST_DIR, { recursive: true });
  const report = path.join(BACKTEST_DIR, "three-years-check.md");
  fs.writeFileSync(report, lines.join("\n") + "\n");
  console.log(`report: ${report}`);
  if (rebuildOff || tableOff || labelOff || ageOff) { console.error("CHECK: an identity is off (sections 1 to 3)"); process.exit(2); }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
