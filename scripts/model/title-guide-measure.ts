// ============================================================
// The trade card's title-odds guide next to the Simulator (2026-12-08).
// Nothing is written to the database or to Sleeper.
// ============================================================
//   npx jiti scripts/model/title-guide-measure.ts <sleeper user id>
//       [--offseason | --week=<n> | --model] [--leagues=<how many>]
//       [--trades=<per league>] [--trials=600] [--seed=20261208] [--report]
//
//   --offseason  the leagues as the engine reads them outside the regular
//                season (today's rosters, no week played)
//   --week=<n>   the Simulator alone, set back to an earlier week of this
//                season: the real records and scores through week n − 1,
//                today's rosters, Sleeper's projections for weeks n on (the
//                consensus; no scoreboard). A made-up state, but a real
//                mid-season one in what counts here: how spread out the
//                records are with that many weeks left. The engine isn't
//                read (its rest-of-season lines are this week's), so only
//                the report's last part (the curve on the Simulator's own
//                change) is filled.
//   --model      the Simulator on the projection model's lines whatever the
//                switch rule says (what a device set to Model previews): the
//                engine and the Simulator then read the same lines, so what
//                is left between them is not the projections. Kept apart
//                (sim-on-model.json, not read by fit-title-guide.ts).
//   --report     no run: read the kept observations again and rewrite the
//                report
//
// The user, 12/08, on a Finder card that read "Title odds 18% → 35%" over a
// Simulator preview of 25.7% → 27.9%: "Why is the simulator showing different
// results". The card's line is the value engine's guide (engine.ts readTrade):
// each team's saved title odds × e^(beta × its change in lineup points ÷ the
// league's average lineup), the league made to add up again, with one beta
// (direction.json `beta.now`, fitted on whole seasons before a game is
// played). The generator also reads it: a pushing team may pay
// `userBehind.perTitlePoint` more over the market for every point of title
// odds the guide says a trade adds (tradeBoard.ts).
//
// This runs the REAL Simulator (runLeagueSims' own inputs for every dynasty
// league of the user's, then simulateLeague in its trade-measuring mode, the
// card's Simulator preview) and the REAL value engine (appLeagueDirections +
// appValueEngine, as the app builds them) on the same one-for-one player
// swaps between two teams of a league, and keeps, for both teams of every
// swap:
//   - the guide's title odds before and after (Direction reads the measuring
//     run's own no-trade odds, so "before" is the same number on both sides
//     and only the change is compared);
//   - the Simulator's title and playoff odds before and after;
//   - the change in lineup points as each reads it: the engine's (expected
//     lineup over the weeks left, chance to play counted) and the
//     Simulator's (its best lineup's strength, `lineupScore`);
//   - since 2026-12-09 (the refit after the bye-week fix), the same change in
//     the two parts of what is left of the season, as each reads it: the
//     regular-season weeks left and the playoff rounds. The Simulator's are
//     simulateLeague's `fielded` (what the team is expected to field a week,
//     whoever is out that week left out); the engine's are its `regular` and
//     `playoffs`. `lineupScore` is the full lineup, so it is neither for a
//     player who plays only some of the weeks: one on bye in the last
//     regular-season week moves the bracket and not this week's game.
//     fit-title-guide.ts reads the Simulator's two.
// So the gap can be split: how much is the curve (beta), how much is the two
// reading a different change in lineup points.
//
// Reads: as sim-values-check.ts (the model's saves through the app's own
// Supabase client signed in as the visual QA test account, production's
// /api/fc-values and /api/players, Sleeper's public API, ESPN's scoreboard).
// Kept: .model-data/title-guide/observations[-offseason].json.
// Report: .model-data/backtest/title-guide-measure[-offseason | -week<n> | -sim-model].md.
// ============================================================
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = path.resolve(__dirname, "../..");

// lib/server imports through the "@/…" alias, which jiti reads from JITI_ALIAS when it starts.
if (!process.env.JITI_ALIAS) {
  const again = spawnSync(process.execPath, [path.join(ROOT, "node_modules/jiti/lib/jiti-cli.mjs"), __filename, ...process.argv.slice(2)],
    { stdio: "inherit", env: { ...process.env, JITI_ALIAS: JSON.stringify({ "@": ROOT }) } });
  process.exit(again.status ?? 1);
}

/** KEY=value lines of an env file into process.env (never printed). */
function loadEnv(name: string) {
  const file = path.join(ROOT, name);
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (m && process.env[m[1]] == null) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
}
loadEnv(".env.local");
loadEnv(".env.test.local");

const SLEEPER = "https://api.sleeper.app/v1";
const PROD = "https://dynasty-zeus.vercel.app";
const args = process.argv.slice(2);
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const sleeperUserId = args.find((a) => !a.startsWith("--"));
const OFFSEASON = args.includes("--offseason");
const REWIND = flag("week") ? Number(flag("week")) : null;
/** The Simulator on the model's lines, whatever the switch rule says (in season only). */
const SIM_MODEL = args.includes("--model");
if (SIM_MODEL && (OFFSEASON || REWIND != null)) { console.error("--model is for the season under way: not with --offseason or --week"); process.exit(1); }
const TAG = OFFSEASON ? "-offseason" : REWIND != null ? `-week${REWIND}` : SIM_MODEL ? "-sim-model" : "";
const REPORT_ONLY = args.includes("--report");
if (!sleeperUserId && !REPORT_ONLY) {
  console.error("usage: npx jiti scripts/model/title-guide-measure.ts <sleeper user id> [--offseason | --week=<n> | --model] [--leagues=<how many>] [--trades=<per league>] [--trials=600] [--seed=20261208] [--report]");
  process.exit(1);
}
const leagueCap = Number(flag("leagues") ?? Infinity);
const SEED = Number(flag("seed") ?? 20261208);
const TRIALS = Number(flag("trials") ?? 600);
const TRADES = flag("trades") ? Number(flag("trades")) : null;
/** A player worth swapping: this many expected points a week or more this season, by the engine. */
const MIN_POINTS = 3;
const TOP_PLAYERS = 12;

const KEPT_DIR = path.join(ROOT, ".model-data", "title-guide");
// --model is kept under a name fit-title-guide.ts doesn't read (it fits on every observations*.json).
const KEPT = path.join(KEPT_DIR, SIM_MODEL ? "sim-on-model.json" : `observations${TAG}.json`);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ── What is kept ─────────────────────────────────────────────

interface TeamObs {
  rosterId: number; mine: boolean; name: string;
  wins: number; losses: number;
  /** The measuring run's no-trade odds and strength. */
  title: number; playoff: number; bye: number; lineupScore: number; sd: number;
  /** The Simulator's expected points a week before any injury roll (simulateLeague's `fielded`): over the
   *  regular-season weeks left (null with none left), and in the playoff rounds. */
  simRegular: number | null; simBracket: number;
  /** A normal run's title odds on the same inputs (250 seasons, one bracket played a season): what a saved run reads. */
  savedTitle: number;
  /** The engine's expected lineup this season, points a week. */
  engineLineup: number;
}
interface SideObs {
  rosterId: number;
  /** The engine: the change in lineup points this season (the guide's own input), over the weeks left, in the
   *  fantasy-playoff weeks alone, and the guide's title odds. */
  shift: number; ros: number | null; playoffs: number | null; guideBefore: number | null; guideAfter: number | null;
  /** The engine's change over the regular-season weeks left alone (null out of season, or with none left). */
  regular: number | null;
  /** The Simulator with the trade. */
  title: number; playoff: number; lineupScore: number; sd: number;
  /** What it fields with the trade (see TeamObs). */
  simRegular: number | null; simBracket: number;
}
interface TradeObs { give: string; get: string; giveName: string; getName: string; a: SideObs; b: SideObs }
interface LeagueObs {
  id: string; name: string; teams: TeamObs[];
  currentWeek: number; regularSeasonWeeks: number; playoffTeams: number; byeTeams: number;
  mode: "ros" | "next"; source: "model" | "market"; projection: string;
  trades: TradeObs[];
}
interface Kept { at: string; offseason: boolean; rewind?: number | null; seed: number; trials: number; beta: number; leagues: LeagueObs[] }

// ── The run ──────────────────────────────────────────────────

async function collect(): Promise<Kept> {
  // Imported here: lib/supabaseclient reads its env when it loads.
  const { supabase } = await import("../../lib/supabaseclient");
  const { runLeagueSims } = await import("../../lib/server/simRun");
  const { simulateLeague, buildRostersWithTrade } = await import("../../lib/helpers/simulation");
  const { loadOutlook } = await import("../../hooks/useOutlook");
  const { leagueValues } = await import("../../lib/helpers/scoringValue");
  const { appLeagueDirections } = await import("../../lib/helpers/direction/appDirections");
  const { appValueEngine } = await import("../../lib/helpers/valueEngine/appEngine");
  const { DIRECTION_MODEL } = await import("../../lib/helpers/direction/leagueDirection");
  const { buildLeaguePickPool, extendPickRounds, parseFantasyCalcValues } = await import("../../lib/helpers/picks");
  const { getLeagueNumQbs, DEFAULT_SCORING } = await import("../../lib/helpers/scoring");
  const { isDynastyLeague } = await import("../../lib/helpers/leagueType");
  const { getCurrentNflWeek } = await import("../../lib/helpers/season");
  const { nextRowsFromDb, rosRowFromDb } = await import("../../lib/projections/outlook");
  const { hubSeason } = await import("../../lib/projections/hubRows");
  const { createSeededRandom } = await import("../../lib/helpers/math");
  type SleeperLeague = import("../../lib/types").SleeperLeague;
  type SleeperTradedPick = import("../../lib/types").SleeperTradedPick;
  type SleeperDraft = import("../../lib/types").SleeperDraft;
  type SleeperPlayer = import("../../lib/types").SleeperPlayer;
  type SleeperNFLState = import("../../lib/types").SleeperNFLState;
  type SimulationTeamRow = import("../../lib/types").SimulationTeamRow;
  type SimulateLeagueArgs = import("../../lib/helpers/simulation").SimulateLeagueArgs;
  type SimOdds = import("../../lib/helpers/direction/appDirections").SimOdds;
  type DirectionOutlook = import("../../lib/helpers/direction/appDirections").DirectionOutlook;

  // ── Signed in as the test account: the model's tables are readable by signed-in users only ──
  const email = process.env.TEST_ACCOUNT_EMAIL, password = process.env.TEST_ACCOUNT_PASSWORD;
  if (!email || !password) throw new Error("TEST_ACCOUNT_EMAIL / TEST_ACCOUNT_PASSWORD not in .env.test.local");
  const signIn = await supabase.auth.signInWithPassword({ email, password });
  if (signIn.error) throw new Error(`test account sign-in failed: ${signIn.error.message}`);

  // ── Every outside answer kept and replayed ──
  const kept = new Map<string, string | null>();
  let sleeperCalls = 0;
  const realFetch = globalThis.fetch;
  const paced = async <T,>(url: string): Promise<T | null> => {
    if (!kept.has(url)) {
      let text: string | null = null;
      for (let attempt = 0; attempt < 4 && text == null; attempt++) {
        await sleep(200);
        sleeperCalls++;
        try {
          const res = await realFetch(url);
          if (res.status === 429) { await sleep(5000); continue; }
          if (!res.ok) break;
          text = await res.text();
        } catch { await sleep(1000); }
      }
      kept.set(url, text);
    }
    const text = kept.get(url);
    return text == null ? null : (JSON.parse(text) as T);
  };

  const liveState = await paced<SleeperNFLState>(`${SLEEPER}/state/nfl`);
  if (!liveState) throw new Error("Sleeper's NFL state unavailable");
  const nflState: SleeperNFLState = OFFSEASON ? { ...liveState, season_type: "off", week: 0 } : REWIND != null ? { ...liveState, week: REWIND } : liveState;
  if (REWIND != null && !(liveState.season_type === "regular" && REWIND >= 1 && REWIND < Number(liveState.week))) throw new Error("--week must be an earlier week of the season under way");
  const all = (await paced<SleeperLeague[]>(`${SLEEPER}/user/${sleeperUserId}/leagues/nfl/${nflState.season}`)) ?? [];
  const leagues = all.filter(isDynastyLeague).slice(0, leagueCap);
  if (!leagues.length) throw new Error("no dynasty leagues for that Sleeper user");

  // ── One real run: every league's own Simulator input, and a normal run's odds ──
  const inputs = new Map<string, SimulateLeagueArgs>();
  const savedRows = new Map<string, readonly SimulationTeamRow[]>();
  const started = Date.now();
  const report = await runLeagueSims({
    db: supabase, historyDb: null, paced, nflState,
    // No account to save to and no history client: the run writes nothing.
    targets: leagues.map((league) => ({ league, userIds: [] })),
    owners: { userIdBySleeperId: new Map(), leaguesBySleeperId: new Map() },
    stopStartingAt: Date.now() + 60 * 60 * 1000,
    measure: {
      simSalt: SEED,
      onLeague: (leagueId, rows) => { savedRows.set(leagueId, rows); },
      onInputs: (leagueId, simArgs) => { inputs.set(leagueId, simArgs); },
    },
  });
  if (report.accountRowsWritten || report.historyRowsWritten) throw new Error("the run wrote rows: it must not");
  // --model: every league's Simulator on the model's lines, as a device set to Model reads them.
  let forced: import("../../lib/projections/simModel").SimModel | null = null;
  if (SIM_MODEL) {
    const { loadSimModelData } = await import("../../lib/projections/simModelData");
    const { SimModel } = await import("../../lib/projections/simModel");
    const data = await loadSimModelData(supabase, Number(nflState.season), getCurrentNflWeek(nflState));
    if (!data) throw new Error("--model: no model save in the Simulator's window");
    forced = new SimModel(data, { chanceAt: Date.now() });
  }
  const projection = forced
    ? `model (--model: ${forced.size} players with a line${forced.rosSize ? `, rest-of-season lines for ${forced.rosSize}` : ""}; the saved run: ${report.projectionSource})`
    : `${report.projectionSource} (${report.projectionSourceReason})`;
  console.log(`the run: ${report.simulated.length} simulated, ${report.failed.length} failed; ${projection}; ${Math.round((Date.now() - started) / 1000)}s, ${sleeperCalls} Sleeper calls`);

  // ── What Direction and the engine read, as the app reads it ──
  const week = getCurrentNflWeek(nflState);
  const season = hubSeason();
  const [nextRead, rosRead] = await Promise.all([loadOutlook(season, "next"), week > 0 ? loadOutlook(season, "ros") : Promise.resolve(null)]);
  const next = nextRowsFromDb(nextRead.rows);
  if (!next.length) throw new Error("no next-season save read: is the test account signed in?");
  const outlook: DirectionOutlook = { ros: (rosRead?.rows ?? []).map(rosRowFromDb), next, nextFiledSeason: nextRead.run?.season ?? null };
  const fc = async (numQbs: number, dynasty: boolean) => {
    const res = await realFetch(`${PROD}/api/fc-values?numQbs=${numQbs}${dynasty ? "" : "&isDynasty=false"}`);
    if (!res.ok) throw new Error(`/api/fc-values ${numQbs} ${dynasty} answered ${res.status}`);
    const data = (await res.json()) as { player?: { sleeperId?: string }; value: number }[];
    const vals: Record<string, number> = {};
    for (const e of data) if (e.player?.sleeperId) vals[String(e.player.sleeperId)] = e.value;
    return { data, vals };
  };
  const players = ((await (await realFetch(`${PROD}/api/players`)).json()) as { players: Record<string, SleeperPlayer> }).players;
  const formats = [...new Set(leagues.map((l) => (getLeagueNumQbs(l) === 2 ? 2 : 1)))];
  const market = new Map<number, { dynasty: Record<string, number>; redraft: Record<string, number> }>();
  for (const n of formats) market.set(n, { dynasty: (await fc(n, true)).vals, redraft: (await fc(n, false)).vals });
  const pickValues = extendPickRounds(parseFantasyCalcValues((await fc(2, true)).data).pickValues);

  const oddsOf = (rows: readonly SimulationTeamRow[]): SimOdds => ({
    at: Date.now(),
    odds: new Map(rows.map((r) => [Number(r.rosterId), { playoff: r.playoffOdds, title: r.titleOdds }])),
    avgFinish: new Map(rows.filter((r) => r.avgFinish > 0).map((r) => [Number(r.rosterId), r.avgFinish])),
  });

  /** --week: the league as it stood before week REWIND was played. Records and points for from the weeks before it
   *  (a win over the week's median too, where the league plays one), on the consensus, with no scoreboard. */
  const setBack = (a: SimulateLeagueArgs): SimulateLeagueArgs => {
    if (REWIND == null || !a.selectedLeague) return a;
    const history = a.leagueWeeklyMatchups[a.selectedLeague.league_id] ?? [];
    const median = Number(a.selectedLeague.settings?.league_average_match || 0) === 1;
    const rec = new Map<number, { wins: number; losses: number; ties: number; fpts: number }>();
    const of = (rosterId: number) => rec.get(rosterId) ?? rec.set(rosterId, { wins: 0, losses: 0, ties: 0, fpts: 0 }).get(rosterId)!;
    for (const w of history) {
      if (w.week >= REWIND) continue;
      const entries = (w.matchups ?? []).filter((e) => e?.roster_id);
      const games = new Map<number, typeof entries>();
      for (const e of entries) {
        of(Number(e.roster_id)).fpts += Number(e.points || 0);
        if (e.matchup_id) (games.get(Number(e.matchup_id)) ?? games.set(Number(e.matchup_id), []).get(Number(e.matchup_id))!).push(e);
      }
      for (const pair of games.values()) {
        if (pair.length !== 2) continue;
        const [x, y] = pair, px = Number(x.points || 0), py = Number(y.points || 0);
        if (px === py) { of(Number(x.roster_id)).ties++; of(Number(y.roster_id)).ties++; continue; }
        of(Number(px > py ? x.roster_id : y.roster_id)).wins++;
        of(Number(px > py ? y.roster_id : x.roster_id)).losses++;
      }
      if (median && entries.length > 1) {
        const sorted = entries.map((e) => Number(e.points || 0)).sort((p, q) => p - q);
        const mid = Math.floor(sorted.length / 2);
        const line = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
        for (const e of entries) { if (Number(e.points || 0) > line) of(Number(e.roster_id)).wins++; else of(Number(e.roster_id)).losses++; }
      }
    }
    return {
      ...a,
      model: null,
      currentWeekGames: null,
      leagueWeeklyMatchups: { [a.selectedLeague.league_id]: history.map((w) => (w.week < REWIND ? w : { week: w.week, matchups: (w.matchups ?? []).map((e) => ({ ...e, points: 0 })) })) },
      standings: a.standings.map((s) => { const r = of(Number(s.roster_id)); return { ...s, wins: r.wins, losses: r.losses, ties: r.ties, fpts: r.fpts, max_pf: r.fpts }; }),
      rosters: a.rosters.map((r) => { const x = of(Number(r.roster_id)); return { ...r, settings: { ...r.settings, wins: x.wins, losses: x.losses, ties: x.ties, fpts: Math.floor(x.fpts), fpts_decimal: 0, ppts: Math.floor(x.fpts), ppts_decimal: 0 } }; }),
    } as SimulateLeagueArgs;
  };

  const out: LeagueObs[] = [];
  for (const league of leagues) {
    const id = league.league_id;
    const rawArgs = inputs.get(id), saved = savedRows.get(id);
    if (!rawArgs || !saved) { console.log(`${league.name}: not simulated, left out`); continue; }
    const simArgs = setBack(forced ? { ...rawArgs, model: forced.forLeague(league.scoring_settings ?? DEFAULT_SCORING) } : rawArgs);
    const t0 = Date.now();
    const rosters = simArgs.rosters;
    const impact = { trials: TRIALS, historyRosters: rosters };
    // The card's Simulator preview: the league as it stands, in the trade-measuring mode.
    const base = simulateLeague({ ...simArgs, impact });
    if (!base) continue;
    if (!base.fielded) throw new Error("the measuring run kept no `fielded` read");
    const tradedPicks = (await paced<SleeperTradedPick[]>(`${SLEEPER}/league/${id}/traded_picks`)) ?? [];
    const drafts = (await paced<SleeperDraft[]>(`${SLEEPER}/league/${id}/drafts`)) ?? [];
    const m = market.get(getLeagueNumQbs(league) === 2 ? 2 : 1)!;
    const priced = leagueValues({ dynasty: m.dynasty, redraft: m.redraft, players, league, rosterCount: rosters.length, next });
    const picks = buildLeaguePickPool(rosters, tradedPicks, drafts, "overview", league.season, league.settings?.draft_rounds);
    const dirInput = {
      league, rosters, picks, players, outlook, week, season: Number(nflState.season), sim: oddsOf(base.rows),
      dynastyValue: (pid: string) => priced.dynasty[pid] ?? 0, redraftValues: priced.redraft, pickValues,
    };
    // --week: the Simulator alone (the engine's rest-of-season lines are this week's, not that week's).
    const directions = REWIND != null ? null : appLeagueDirections(dirInput);
    const engine = directions ? appValueEngine({ ...dirInput, directions, playoffWeekStart: league.settings?.playoff_week_start }) : null;
    if (REWIND == null && (!directions || !engine)) { console.log(`${league.name}: no Direction or engine, left out`); continue; }

    const myRosterId = Number(rosters.find((ro) => String(ro.owner_id) === sleeperUserId || (ro.co_owners ?? []).map(String).includes(sleeperUserId!))?.roster_id ?? -1);
    const teams: TeamObs[] = base.rows.map((r) => ({
      rosterId: r.rosterId, mine: r.rosterId === myRosterId, name: r.ownerName, wins: r.actualWins, losses: r.actualLosses,
      title: r.titleOdds, playoff: r.playoffOdds, bye: r.byeOdds ?? 0, lineupScore: r.lineupScore, sd: r.weeklyStdDev,
      simRegular: base.fielded!.get(r.rosterId)?.regular ?? null, simBracket: base.fielded!.get(r.rosterId)?.bracket ?? r.lineupScore,
      savedTitle: REWIND != null ? NaN : saved.find((s) => s.rosterId === r.rosterId)?.titleOdds ?? NaN,
      engineLineup: engine?.team(r.rosterId)?.lineup.years[0] ?? 0,
    }));

    // One-for-one swaps: every team gives twice or more, to a team drawn at random; the players drawn from each
    // team's best by the engine's points a week this season (--week: by the market's redraft value).
    const rng = createSeededRandom(SEED + [...id].reduce((s, c) => s + c.charCodeAt(0), 0));
    const ids = rosters.map((r) => Number(r.roster_id));
    const best = new Map<number, string[]>(rosters.map((r) => [Number(r.roster_id), (r.players ?? [])
      .map((pid) => ({ pid, pts: engine ? engine.player(pid)?.perWeek[0] ?? 0 : (priced.redraft[pid] ?? 0) / 250 }))
      .filter((x) => x.pts >= MIN_POINTS).sort((x, y) => y.pts - x.pts).slice(0, TOP_PLAYERS).map((x) => x.pid)]));
    const count = TRADES ?? ids.length * 2;
    const seen = new Set<string>();
    const trades: TradeObs[] = [];
    for (let t = 0, tries = 0; trades.length < count && tries < count * 5; t++, tries++) {
      const a = ids[t % ids.length];
      const others = ids.filter((x) => x !== a);
      const b = others[Math.floor(rng() * others.length)];
      const mine = best.get(a) ?? [], his = best.get(b) ?? [];
      if (!mine.length || !his.length) continue;
      const give = mine[Math.floor(rng() * mine.length)], get = his[Math.floor(rng() * his.length)];
      const key = [give, get].sort().join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      const read = engine ? engine.readTrade({ a: { rosterId: a, players: [give], picks: [] }, b: { rosterId: b, players: [get], picks: [] } }) : null;
      const after = simulateLeague({ ...simArgs, rosters: buildRostersWithTrade(rosters, a, b, [give], [get]), impact });
      if ((engine && !read) || !after) continue;
      const side = (rosterId: number, r: NonNullable<typeof read>["a"] | null): SideObs => {
        const row = after.rowByRosterId.get(rosterId)!;
        return {
          rosterId, shift: r?.lineup.years[0] ?? 0, ros: r?.lineup.ros ?? null, playoffs: r?.lineup.playoffs ?? null,
          guideBefore: r?.title?.before ?? null, guideAfter: r?.title?.after ?? null, regular: r?.lineup.regular ?? null,
          title: row.titleOdds, playoff: row.playoffOdds, lineupScore: row.lineupScore, sd: row.weeklyStdDev,
          simRegular: after.fielded?.get(rosterId)?.regular ?? null, simBracket: after.fielded?.get(rosterId)?.bracket ?? row.lineupScore,
        };
      };
      trades.push({ give, get, giveName: players[give]?.full_name ?? give, getName: players[get]?.full_name ?? get, a: side(a, read?.a ?? null), b: side(b, read?.b ?? null) });
    }
    out.push({
      id, name: league.name, teams, currentWeek: base.currentWeek, regularSeasonWeeks: base.regularSeasonWeeks,
      playoffTeams: base.playoffTeams, byeTeams: base.byeTeams, mode: directions?.mode ?? "ros", source: directions?.source ?? "model",
      projection: REWIND != null ? "consensus (set back)" : projection, trades,
    });
    console.log(`${league.name}: ${trades.length} swaps, ${Math.round((Date.now() - t0) / 1000)}s`);
  }
  await supabase.auth.signOut();
  const keptOut: Kept = { at: new Date().toISOString(), offseason: OFFSEASON, rewind: REWIND, seed: SEED, trials: TRIALS, beta: DIRECTION_MODEL.beta.now, leagues: out };
  fs.mkdirSync(KEPT_DIR, { recursive: true });
  fs.writeFileSync(KEPT, JSON.stringify(keptOut));
  console.log(`kept: ${KEPT}`);
  return keptOut;
}

// ── The report ───────────────────────────────────────────────

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : NaN);
const quantile = (xs: readonly number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))] : NaN; };
const num = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : "–");
const signed = (x: number, d = 1) => (Number.isFinite(x) ? `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(d)}` : "–");
const table = (headers: string[], rows: Array<Array<string | number>>): string[] => [
  `| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`),
];
/** Least-squares slope through the origin, and the correlation. */
function fitLine(xs: readonly number[], ys: readonly number[]): { slope: number; r: number } {
  let xx = 0, xy = 0;
  for (let i = 0; i < xs.length; i++) { xx += xs[i] * xs[i]; xy += xs[i] * ys[i]; }
  const mx = mean(xs), my = mean(ys);
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < xs.length; i++) { sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); }
  return { slope: xx > 0 ? xy / xx : NaN, r: sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : NaN };
}

/** One team's side of one swap, with what the league looked like. */
interface Row {
  league: LeagueObs; team: TeamObs; side: SideObs; other: SideObs; trade: TradeObs;
  /** The Simulator's change in title odds, and the guide's (points). */
  simMove: number; guideMove: number;
  /** The change in lineup points as a share of the league's average lineup: the engine's and the Simulator's. */
  engineShare: number; simShare: number;
}

/** The guide's formula at another beta, on the changes given (shares of the league's average lineup). */
function guideAt(league: LeagueObs, beta: number, shares: ReadonlyMap<number, number>, rosterId: number): number {
  let total = 0, mine = 0;
  for (const t of league.teams) {
    const v = t.title * Math.exp(beta * (shares.get(t.rosterId) ?? 0));
    total += v;
    if (t.rosterId === rosterId) mine = v;
  }
  return total > 0 ? (100 * mine) / total : 0;
}

/** The Simulator's change in what a team fields: over the regular-season weeks left (nothing with none left), and
 *  in the playoff rounds. */
const simRegularChange = (s: SideObs, t: TeamObs): number => (s.simRegular != null && t.simRegular != null ? s.simRegular - t.simRegular : 0);
const simBracketChange = (s: SideObs, t: TeamObs): number => s.simBracket - t.simBracket;
/** The engine's, as its title guide reads them (engine.ts year0Split): with no weeks in its lines the season's one
 *  change stands for both. */
const engineRegularChange = (s: SideObs): number => s.regular ?? (s.ros != null ? 0 : s.shift);
const engineBracketChange = (s: SideObs): number => s.playoffs ?? s.shift;

function writeReport(kept: Kept) {
  if (kept.leagues.some((l) => l.teams.some((t) => t.simBracket == null))) throw new Error("kept before the two parts were (2026-12-09): run it again");
  const lines: string[] = [];
  const say = (...text: string[]) => { for (const t of text) lines.push(t); };
  /** The parts that read the engine: left out of a --week report. */
  const sayE = (...text: string[]) => { if (kept.rewind == null) say(...text); };
  const rows: Row[] = [];
  // --week: the Simulator alone, so only the curve on its own change is reported.
  const simOnly = kept.rewind != null;
  for (const league of kept.leagues) {
    const engineMean = mean(league.teams.map((t) => t.engineLineup).filter((x) => x > 0));
    const simMean = mean(league.teams.map((t) => t.lineupScore).filter((x) => x > 0));
    for (const trade of league.trades) {
      for (const [side, other] of [[trade.a, trade.b], [trade.b, trade.a]] as const) {
        const team = league.teams.find((t) => t.rosterId === side.rosterId);
        if (!team || (!simOnly && (side.guideBefore == null || side.guideAfter == null))) continue;
        rows.push({
          league, team, side, other, trade,
          simMove: side.title - team.title, guideMove: (side.guideAfter ?? 0) - (side.guideBefore ?? 0),
          engineShare: side.shift / engineMean, simShare: (side.lineupScore - team.lineupScore) / simMean,
        });
      }
    }
  }
  const first = kept.leagues[0];
  say(`# The card's title-odds guide next to the Simulator${kept.offseason ? ": as an offseason run" : simOnly ? `: the Simulator set back to week ${kept.rewind}` : ""}`, "",
    `Run ${kept.at}: ${kept.leagues.length} leagues, ${kept.leagues.reduce((s, l) => s + l.trades.length, 0)} one-for-one swaps, ${rows.length} team sides. ${first ? `Week ${first.currentWeek}, Direction's lines "${first.mode}" from the ${first.source}; the Simulator's projections: ${first.projection}.` : ""} ${kept.trials} seasons a measurement, seed ${kept.seed}. The guide's beta: ${kept.beta}.`, "");

  // ── 1. The starting point ──
  const starts = kept.leagues.flatMap((l) => l.teams.filter((t) => Number.isFinite(t.savedTitle)).map((t) => Math.abs(t.savedTitle - t.title)));
  sayE("## Where the two start from", "",
    `The card's first number is the last saved run's title odds; the preview's is a fresh measuring run's. On the same inputs, a normal run (one bracket played a season) against the measuring run (every bracket worked out exactly): ${starts.length} teams, apart by ${num(mean(starts), 2)} points on average, ${num(quantile(starts, 0.9))} at the 90th percentile, ${num(Math.max(...starts))} at most. A saved run that is days old is further off than that.`, "");

  // ── 2. The change: guide against Simulator ──
  const moved = rows.filter((r) => Math.abs(r.guideMove) >= 0.5 || Math.abs(r.simMove) >= 0.5);
  const all = fitLine(rows.map((r) => r.guideMove), rows.map((r) => r.simMove));
  sayE("## The change in title odds: the guide against the Simulator", "",
    `Every side: the Simulator moves ${num(all.slope, 2)} points for each point the guide says (line through zero; correlation ${num(all.r, 2)}). Mean size of the guide's change ${num(mean(rows.map((r) => Math.abs(r.guideMove))), 2)} points, of the Simulator's ${num(mean(rows.map((r) => Math.abs(r.simMove))), 2)}; the guide is off by ${num(mean(rows.map((r) => Math.abs(r.guideMove - r.simMove))), 2)} on average. ${moved.length} sides move half a point or more on either.`, "");
  const guideBands: [string, (r: Row) => boolean][] = [
    ["−5 or more", (r) => r.guideMove <= -5], ["−5 to −2", (r) => r.guideMove > -5 && r.guideMove <= -2], ["−2 to −0.5", (r) => r.guideMove > -2 && r.guideMove <= -0.5],
    ["within 0.5", (r) => Math.abs(r.guideMove) < 0.5],
    ["+0.5 to +2", (r) => r.guideMove >= 0.5 && r.guideMove < 2], ["+2 to +5", (r) => r.guideMove >= 2 && r.guideMove < 5], ["+5 to +10", (r) => r.guideMove >= 5 && r.guideMove < 10], ["+10 or more", (r) => r.guideMove >= 10],
  ];
  sayE(...table(["The guide's change (points)", "Sides", "Its average", "The Simulator's average", "Simulator: 10th / 90th"],
    guideBands.map(([label, test]) => {
      const list = rows.filter(test);
      return [label, list.length, signed(mean(list.map((r) => r.guideMove)), 2), signed(mean(list.map((r) => r.simMove)), 2), `${signed(quantile(list.map((r) => r.simMove), 0.1))} / ${signed(quantile(list.map((r) => r.simMove), 0.9))}`];
    })), "");

  // ── 3. The change in lineup points: the engine against the Simulator ──
  const pts = fitLine(rows.map((r) => r.side.shift), rows.map((r) => r.side.lineupScore - r.team.lineupScore));
  const big = rows.filter((r) => Math.abs(r.side.shift) >= 2 || Math.abs(r.side.lineupScore - r.team.lineupScore) >= 2);
  const opposite = big.filter((r) => r.side.shift * (r.side.lineupScore - r.team.lineupScore) < 0);
  sayE("## The change in lineup points: the engine against the Simulator", "",
    "The engine: the team's expected lineup over the weeks left of the season, each player's chance to play counted (the card's \"Lineup points a week\"). The Simulator: the strength of its best lineup (`lineupScore`), which its playoff games are drawn around.", "",
    `Every side: the Simulator's change is ${num(pts.slope, 2)} points for each point of the engine's (correlation ${num(pts.r, 2)}). Mean size: the engine's ${num(mean(rows.map((r) => Math.abs(r.side.shift))), 2)}, the Simulator's ${num(mean(rows.map((r) => Math.abs(r.side.lineupScore - r.team.lineupScore))), 2)}; apart by ${num(mean(rows.map((r) => Math.abs(r.side.shift - (r.side.lineupScore - r.team.lineupScore)))), 2)} on average. Of the ${big.length} sides where either reads 2+ points, ${opposite.length} have the two pointing opposite ways.`, "");
  // The two parts, each against its own: the weeks the playoff odds are decided in, and the rounds.
  const partLine = (label: string, list: readonly Row[], engine: (r: Row) => number, sim: (r: Row) => number): string => {
    if (list.length < 8) return `${label}: too few sides (${list.length}).`;
    const fit = fitLine(list.map(engine), list.map(sim));
    const wide = list.filter((r) => Math.abs(engine(r)) >= 2 || Math.abs(sim(r)) >= 2);
    return `${label} (${list.length} sides): the Simulator's change is ${num(fit.slope, 2)} points for each point of the engine's (correlation ${num(fit.r, 2)}); mean size ${num(mean(list.map((r) => Math.abs(engine(r)))), 2)} against ${num(mean(list.map((r) => Math.abs(sim(r)))), 2)}, apart by ${num(mean(list.map((r) => Math.abs(engine(r) - sim(r)))), 2)} on average; of the ${wide.length} sides where either reads 2+ points, ${wide.filter((r) => engine(r) * sim(r) < 0).length} point opposite ways.`;
  };
  sayE("The same in the two parts of what is left of the season (the engine's `regular` and `playoffs`; the Simulator's expected lineup those weeks, whoever is out that week left out):", "",
    `- ${partLine("The regular-season weeks left", rows.filter((r) => r.side.regular != null && r.team.simRegular != null), (r) => r.side.regular!, (r) => simRegularChange(r.side, r.team))}`,
    `- ${partLine("The playoff rounds", rows.filter((r) => r.side.playoffs != null), (r) => r.side.playoffs!, (r) => simBracketChange(r.side, r.team))}`, "");
  const apart = rows.filter((r) => r.team.simRegular != null && Math.abs(simRegularChange(r.side, r.team) - simBracketChange(r.side, r.team)) >= 1);
  say(`The Simulator's two parts differ by a point a week or more on ${apart.length} of ${rows.length} sides (a player who plays only some of the weeks left: on bye, hurt, back for the playoffs).`, "");
  const league0 = kept.leagues.map((l) => mean(l.teams.map((t) => t.lineupScore)) / mean(l.teams.map((t) => t.engineLineup).filter((x) => x > 0)));
  const cv = kept.leagues.flatMap((l) => l.teams.map((t) => t.sd / t.lineupScore)).filter(Number.isFinite);
  sayE(`The league's average lineup: the Simulator's is ${num(mean(league0), 2)}× the engine's on average. A team's weekly spread in the Simulator: ${num(100 * mean(cv))}% of its lineup (10th ${num(100 * quantile(cv, 0.1))}%, 90th ${num(100 * quantile(cv, 0.9))}%).`, "");

  // ── 4. The curve alone: beta on the Simulator's own change in lineup points ──
  const sse = (list: readonly Row[], beta: number, share: (r: Row, s: SideObs, t: TeamObs) => number): number => {
    let total = 0;
    for (const r of list) {
      const shares = new Map<number, number>([
        [r.side.rosterId, share(r, r.side, r.team)],
        [r.other.rosterId, share(r, r.other, r.league.teams.find((t) => t.rosterId === r.other.rosterId)!)],
      ]);
      total += (guideAt(r.league, beta, shares, r.side.rosterId) - r.side.title) ** 2;
    }
    return total;
  };
  const bestBeta = (list: readonly Row[], share: (r: Row, s: SideObs, t: TeamObs) => number): number => {
    let lo = 0, hi = 40;
    for (let it = 0; it < 50; it++) {
      const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3;
      if (sse(list, a, share) < sse(list, b, share)) hi = b; else lo = a;
    }
    return (lo + hi) / 2;
  };
  const simMeanOf = new Map(kept.leagues.map((l) => [l.id, mean(l.teams.map((t) => t.lineupScore).filter((x) => x > 0))]));
  const engineMeanOf = new Map(kept.leagues.map((l) => [l.id, mean(l.teams.map((t) => t.engineLineup).filter((x) => x > 0))]));
  const simShareOf = (r: Row, s: SideObs, t: TeamObs) => (s.lineupScore - t.lineupScore) / simMeanOf.get(r.league.id)!;
  const engineShareOf = (r: Row, s: SideObs) => s.shift / engineMeanOf.get(r.league.id)!;
  const rmse = (list: readonly Row[], beta: number, share: (r: Row, s: SideObs, t: TeamObs) => number) => Math.sqrt(sse(list, beta, share) / Math.max(1, list.length));
  const states: [string, (r: Row) => boolean][] = [
    ["Every side", () => true],
    ["Playoff odds under 5%", (r) => r.team.playoff < 5],
    ["Playoff odds 5–50%", (r) => r.team.playoff >= 5 && r.team.playoff < 50],
    ["Playoff odds 50–95%", (r) => r.team.playoff >= 50 && r.team.playoff < 95],
    ["Playoff odds 95%+, bye under 50%", (r) => r.team.playoff >= 95 && r.team.bye < 50],
    ["Playoff odds 95%+, bye 50%+", (r) => r.team.playoff >= 95 && r.team.bye >= 50],
    ["Title odds 10%+", (r) => r.team.title >= 10],
    ["My teams", (r) => r.team.mine],
  ];
  sayE("## The curve alone", "",
    "The guide's own formula (each team's title odds × e^(beta × its change ÷ the league's average lineup), made to add up again), with beta chosen to land nearest the Simulator's title odds after the swap. First on the Simulator's own change in lineup points (the curve with nothing else in the way), then on the engine's (what the card has to work with).", "",
    ...table(["Teams", "Sides", `Off at beta ${kept.beta}, Simulator's change`, "Best beta", "Off at it", `Off at beta ${kept.beta}, engine's change`, "Best beta", "Off at it"],
      states.map(([label, test]) => {
        const list = rows.filter(test);
        if (list.length < 8) return [label, list.length, "–", "–", "–", "–", "–", "–"];
        const bs = bestBeta(list, simShareOf), be = bestBeta(list, engineShareOf);
        return [label, list.length, num(rmse(list, kept.beta, simShareOf), 2), num(bs, 1), num(rmse(list, bs, simShareOf), 2), num(rmse(list, kept.beta, engineShareOf), 2), num(be, 1), num(rmse(list, be, engineShareOf), 2)];
      })), "",
    "\"Off\" is the root-mean-square gap to the Simulator's title odds after the swap, in points.", "");

  // ── 5. Two parts: making the playoffs, then winning the bracket ──
  // Title odds = playoff odds × the chance of winning the bracket once in. A change in lineup points (a share of the
  // league's average lineup) moves the first on the log-odds scale by kappa × the share (nothing for a team that is
  // in or out already), and the second by e^(bracket beta × the share), where the bracket beta may lean on how
  // likely the team already is to win it: a + b × ln(1 ÷ bracket chance). Fitted on the Simulator's own change in
  // lineup points: kappa on its playoff odds after the swap, then the bracket's numbers on its title odds.
  type ShareOf = (r: Row, s: SideObs, t: TeamObs) => number;
  /** The change that moves the playoff odds (the regular-season weeks left) and the one that moves the bracket. */
  interface Split { regular: ShareOf; bracket: ShareOf }
  const logit = (q: number) => Math.log(q / (1 - q));
  const playoffAt = (q100: number, kappa: number, share: number): number => {
    const q = q100 / 100;
    if (q <= 0.0005 || q >= 0.9995) return q100;
    return 100 / (1 + Math.exp(-(logit(q) + kappa * share)));
  };
  const twoPart = (league: LeagueObs, a: number, b: number, kappa: number, shares: ReadonlyMap<number, { regular: number; bracket: number }>, rosterId: number): number => {
    let total = 0, mine = 0;
    for (const t of league.teams) {
      let v = 0;
      if (t.playoff > 0 && t.title > 0) {
        const share = shares.get(t.rosterId) ?? { regular: 0, bracket: 0 };
        const bracket = Math.min(1, t.title / t.playoff);
        v = playoffAt(t.playoff, kappa, share.regular) * bracket * Math.exp((a + b * Math.log(1 / bracket)) * share.bracket);
      }
      total += v;
      if (t.rosterId === rosterId) mine = v;
    }
    return total > 0 ? (100 * mine) / total : 0;
  };
  const sharesOf = (r: Row, split: Split) => {
    const otherTeam = r.league.teams.find((t) => t.rosterId === r.other.rosterId)!;
    return new Map<number, { regular: number; bracket: number }>([
      [r.side.rosterId, { regular: split.regular(r, r.side, r.team), bracket: split.bracket(r, r.side, r.team) }],
      [r.other.rosterId, { regular: split.regular(r, r.other, otherTeam), bracket: split.bracket(r, r.other, otherTeam) }],
    ]);
  };
  const search = (lo: number, hi: number, loss: (x: number) => number): number => {
    for (let it = 0; it < 40; it++) {
      const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3;
      if (loss(a) < loss(b)) hi = b; else lo = a;
    }
    return (lo + hi) / 2;
  };
  const open = (r: Row) => r.team.playoff > 0.5 && r.team.playoff < 99.5;
  const kappaLoss = (list: readonly Row[], kappa: number, split: Split) =>
    list.reduce((sum, r) => sum + (playoffAt(r.team.playoff, kappa, split.regular(r, r.side, r.team)) - r.side.playoff) ** 2, 0);
  const titleLoss = (list: readonly Row[], a: number, b: number, kappa: number, split: Split) =>
    list.reduce((sum, r) => sum + (twoPart(r.league, a, b, kappa, sharesOf(r, split), r.side.rosterId) - r.side.title) ** 2, 0);
  const simSplit: Split = {
    regular: (r, s, t) => simRegularChange(s, t) / simMeanOf.get(r.league.id)!,
    bracket: (r, s, t) => simBracketChange(s, t) / simMeanOf.get(r.league.id)!,
  };
  const engineSplit: Split = {
    regular: (r, s) => engineRegularChange(s) / engineMeanOf.get(r.league.id)!,
    bracket: (r, s) => engineBracketChange(s) / engineMeanOf.get(r.league.id)!,
  };
  const off = (loss: number, n: number) => num(Math.sqrt(loss / Math.max(1, n)), 2);
  /** kappa, then the bracket's numbers: one beta (b = 0), or a + b × ln(1 ÷ bracket chance). */
  const fitTwoPart = (list: readonly Row[], share: Split) => {
    const openList = list.filter(open);
    const kappa = openList.length >= 8 ? search(0, 80, (x) => kappaLoss(openList, x, share)) : 0;
    const flat = search(0, 30, (x) => titleLoss(list, x, 0, kappa, share));
    let best = { a: flat, b: 0, loss: titleLoss(list, flat, 0, kappa, share) };
    for (let b = 0.5; b <= 6; b += 0.5) {
      const a = search(-5, 25, (x) => titleLoss(list, x, b, kappa, share));
      const loss = titleLoss(list, a, b, kappa, share);
      if (loss < best.loss) best = { a, b, loss };
    }
    return { kappa, openList, flat, flatLoss: titleLoss(list, flat, 0, kappa, share), lean: best };
  };
  const weeksLeft = (l: LeagueObs) => (l.currentWeek > 0 ? Math.max(0, l.regularSeasonWeeks - l.currentWeek + 1) : l.regularSeasonWeeks);
  const byWeeks = [...new Set(kept.leagues.map(weeksLeft))].sort((a, b) => a - b);
  const groups: [string, (r: Row) => boolean][] = [["Every league", () => true], ...(byWeeks.length > 1 ? byWeeks.map((w): [string, (r: Row) => boolean] => [`${w} regular-season week${w === 1 ? "" : "s"} left`, (r) => weeksLeft(r.league) === w]) : [])];
  say("## Two parts: making the playoffs, then winning the bracket", "",
    `Title odds = playoff odds × the chance of winning the bracket once in. The change in lineup points (a share of the league's average lineup) moves the first on the log-odds scale by kappa × the share, and the second by e^(bracket beta × the share). Fitted on the Simulator's own change, each part on its own weeks (the regular-season weeks left for the playoff odds, the rounds for the bracket): kappa on its playoff odds after the swap (teams not already in or out), then the bracket beta on its title odds, as one number and as a + b × ln(1 ÷ the team's bracket chance). Regular-season weeks left: ${byWeeks.join(", ")}.`, "",
    ...table(["Leagues", "Sides", "Still open", "kappa", "Playoff odds off at it", "…with no change", "Bracket beta", "Title off", "a + b × ln(1 ÷ bracket)", "Title off", `Title off: one beta ${kept.beta}`, "…best one beta"],
      groups.map(([label, test]) => {
        const list = rows.filter(test);
        if (list.length < 8) return [label, list.length, "–", "–", "–", "–", "–", "–", "–", "–", "–", "–"];
        const f = fitTwoPart(list, simSplit);
        const bs = bestBeta(list, simShareOf);
        return [label, list.length, f.openList.length, num(f.kappa, 1),
          f.openList.length ? off(kappaLoss(f.openList, f.kappa, simSplit), f.openList.length) : "–",
          f.openList.length ? off(kappaLoss(f.openList, 0, simSplit), f.openList.length) : "–",
          num(f.flat, 2), off(f.flatLoss, list.length), `${num(f.lean.a, 2)} + ${num(f.lean.b, 1)}`, off(f.lean.loss, list.length),
          num(rmse(list, kept.beta, simShareOf), 2), `${num(rmse(list, bs, simShareOf), 2)} (beta ${num(bs, 1)})`];
      })), "");
  {
    const f = fitTwoPart(rows, simSplit);
    const be = bestBeta(rows, engineShareOf);
    sayE(`On the engine's change in lineup points (its own two parts), with the numbers fitted above (kappa ${num(f.kappa, 1)}): title odds off by ${off(titleLoss(rows, f.flat, 0, f.kappa, engineSplit), rows.length)} with the one bracket beta, ${off(titleLoss(rows, f.lean.a, f.lean.b, f.kappa, engineSplit), rows.length)} with the leaning one; the guide as shipped ${num(rmse(rows, kept.beta, engineShareOf), 2)}; one beta at its best (${num(be, 1)}) ${num(rmse(rows, be, engineShareOf), 2)}.`, "");
    const ratio = (r: Row) => (r.team.playoff > 0 ? r.team.title / r.team.playoff : 0);
    const bands: [string, (r: Row) => boolean][] = [
      ["Bracket chance under 10%", (r) => ratio(r) < 0.1], ["10–15%", (r) => ratio(r) >= 0.1 && ratio(r) < 0.15],
      ["15–25%", (r) => ratio(r) >= 0.15 && ratio(r) < 0.25], ["25–40%", (r) => ratio(r) >= 0.25 && ratio(r) < 0.4], ["40%+", (r) => ratio(r) >= 0.4],
    ];
    say("The bracket beta by the team's chance of winning the bracket once in (playoff odds 50%+, the kappa above):", "",
      ...table(["Teams", "Sides", "Mean bracket chance", "Its own bracket beta", "Title off at it", "Off at the one beta", "Off at the leaning one"],
        bands.map(([label, test]) => {
          const list = rows.filter((r) => r.team.playoff >= 50 && test(r));
          if (list.length < 8) return [label, list.length, "–", "–", "–", "–", "–"];
          const own = search(0, 30, (x) => titleLoss(list, x, 0, f.kappa, simSplit));
          return [label, list.length, `${num(100 * mean(list.map(ratio)))}%`, num(own, 2), off(titleLoss(list, own, 0, f.kappa, simSplit), list.length),
            off(titleLoss(list, f.flat, 0, f.kappa, simSplit), list.length), off(titleLoss(list, f.lean.a, f.lean.b, f.kappa, simSplit), list.length)];
        })), "");
    const oddsBands: [string, (r: Row) => boolean][] = [
      ["Playoff odds under 5%", (r) => r.team.playoff < 5], ["5–50%", (r) => r.team.playoff >= 5 && r.team.playoff < 50],
      ["50–95%", (r) => r.team.playoff >= 50 && r.team.playoff < 95], ["95%+", (r) => r.team.playoff >= 95],
    ];
    say("By playoff odds, title odds off (points):", "",
      ...table(["Teams", "Sides", `One beta ${kept.beta}`, "Best one beta", "Two parts, one bracket beta", "Two parts, leaning"],
        oddsBands.map(([label, test]) => {
          const list = rows.filter(test);
          const bs = bestBeta(rows, simShareOf);
          return [label, list.length, num(rmse(list, kept.beta, simShareOf), 2), num(rmse(list, bs, simShareOf), 2),
            off(titleLoss(list, f.flat, 0, f.kappa, simSplit), list.length), off(titleLoss(list, f.lean.a, f.lean.b, f.kappa, simSplit), list.length)];
        })), "");
  }

  // ── 6. The widest misses ──
  const worst = [...rows].sort((a, b) => Math.abs(b.guideMove - b.simMove) - Math.abs(a.guideMove - a.simMove)).slice(0, 15);
  sayE("## The widest misses", "",
    ...table(["League", "Team", "Gives → gets", "Title before", "Guide", "Simulator", "Lineup: engine", "Lineup: Simulator", "Playoff odds"],
      worst.map((r) => {
        const gives = r.side === r.trade.a ? r.trade.giveName : r.trade.getName, gets = r.side === r.trade.a ? r.trade.getName : r.trade.giveName;
        return [r.league.name, `${r.team.name}${r.team.mine ? " (mine)" : ""}`, `${gives} → ${gets}`, num(r.team.title), signed(r.guideMove), signed(r.simMove), signed(r.side.shift), signed(r.side.lineupScore - r.team.lineupScore), num(r.team.playoff, 0)];
      })), "");

  const dir = path.join(ROOT, ".model-data", "backtest");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `title-guide-measure${TAG}.md`);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  console.log(lines.join("\n"));
  console.log(`report: ${file}`);
}

async function main() {
  const kept = REPORT_ONLY ? (JSON.parse(fs.readFileSync(KEPT, "utf8")) as Kept) : await collect();
  writeReport(kept);
}

main().then(() => process.exit(0)).catch((err) => {
  console.error(err);
  process.exit(1);
});
