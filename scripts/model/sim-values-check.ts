// ============================================================
// The server sim before and after its values moved to the app's (stage V1 of
// the 2026-12-07 league values alignment plan). Nothing is written to the
// database or to Sleeper.
// ============================================================
//   npx jiti scripts/model/sim-values-check.ts <sleeper user id>
//       [--offseason] [--leagues=<how many>] [--seed=20261207]
//
//   --offseason  run the leagues as the engine runs them outside the regular
//                season (today's rosters, no week played): see below
//
// Until V1 the server's sims (lib/server/simRun.ts: the hourly cron and the
// app's Re-run) scaled the market's values by the flat per-position
// multipliers; since V1 they price a league as the app prices the league on
// screen (lib/helpers/scoringValue.ts leagueValues, player by player from the
// model's next-season save). The sim reads those values in three places: a
// player with no projection or model line gets his strength from them, each
// starter's dynasty ÷ redraft ratio sets how much his team's weeks swing, and
// an offseason rookie is priced by them.
//
// This runs the REAL engine, runLeagueSims, on every dynasty league of the
// user's, three times on the same inputs (every Sleeper and ESPN answer is
// kept and replayed, the clock is held still, the seed is fixed):
//
//   before   the flat multipliers (its `measure.flatValues`: the save is left
//            out of the values, as it was before V1)
//   after    the run as shipped
//   reseed   the run as shipped on another seed: how far odds move between
//            two ordinary runs (the cron draws a fresh seed every time)
//
// and prints, team by team, how far playoff odds, title odds and the average
// finish move from `before` to `after` next to the reseed's noise, then every
// team's Direction (appLeagueDirections, on the app's values) read on each
// run's odds.
//
// When the values count. From the seventh scored week of a season they don't:
// every rostered player with a projection reads it, and a team's spread is
// its own scored weeks' (simulateLeague replaces the value-based formula at
// six). They count in a season's first weeks and outside the season, when the
// spread is the formula's. --offseason measures that: the same leagues with
// the NFL state set to the offseason, so the engine reads every strength from
// the next-season save and no week as played.
//
// It saves nothing: every league is given no account to save to and no
// history client, so runLeagueSims writes no row. Reads: the model's saves
// through the app's own Supabase client signed in as the visual QA test
// account (.env.test.local; the model's tables are readable by signed-in
// users only, and .env.local has no service-role key), the app's own
// /api/fc-values and /api/players on production, Sleeper's public API
// (about 20 calls a league, paced) and ESPN's scoreboard.
// Report: .model-data/backtest/sim-values-check.md (git-ignored).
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
if (!sleeperUserId) {
  console.error("usage: npx jiti scripts/model/sim-values-check.ts <sleeper user id> [--offseason] [--leagues=<how many>] [--seed=20261207]");
  process.exit(1);
}
const leagueCap = Number(flag("leagues") ?? Infinity);
const SEED = Number(flag("seed") ?? 20261207);
const OFFSEASON = args.includes("--offseason");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pp = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}`;

async function main() {
  // Imported here: lib/supabaseclient reads its env when it loads.
  const { supabase } = await import("../../lib/supabaseclient");
  const { runLeagueSims } = await import("../../lib/server/simRun");
  const { loadOutlook } = await import("../../hooks/useOutlook");
  const { leagueValues } = await import("../../lib/helpers/scoringValue");
  const { appLeagueDirections } = await import("../../lib/helpers/direction/appDirections");
  const { buildLeaguePickPool, extendPickRounds, parseFantasyCalcValues } = await import("../../lib/helpers/picks");
  const { getLeagueNumQbs } = await import("../../lib/helpers/scoring");
  const { isDynastyLeague } = await import("../../lib/helpers/leagueType");
  const { getCurrentNflWeek } = await import("../../lib/helpers/season");
  const { nextRowsFromDb, rosRowFromDb } = await import("../../lib/projections/outlook");
  const { hubSeason } = await import("../../lib/projections/hubRows");
  type SleeperLeague = import("../../lib/types").SleeperLeague;
  type SleeperRoster = import("../../lib/types").SleeperRoster;
  type SleeperTradedPick = import("../../lib/types").SleeperTradedPick;
  type SleeperDraft = import("../../lib/types").SleeperDraft;
  type SleeperPlayer = import("../../lib/types").SleeperPlayer;
  type SleeperNFLState = import("../../lib/types").SleeperNFLState;
  type SimulationTeamRow = import("../../lib/types").SimulationTeamRow;
  type SimOdds = import("../../lib/helpers/direction/appDirections").SimOdds;
  type DirectionOutlook = import("../../lib/helpers/direction/appDirections").DirectionOutlook;
  type ValueSource = import("../../lib/helpers/scoringValue").LeagueValues["source"];

  const lines: string[] = [];
  const say = (...text: string[]) => { for (const t of text) { lines.push(t); console.log(t); } };

  // ── Signed in as the test account: the model's tables are readable by signed-in users only ──
  const email = process.env.TEST_ACCOUNT_EMAIL, password = process.env.TEST_ACCOUNT_PASSWORD;
  if (!email || !password) throw new Error("TEST_ACCOUNT_EMAIL / TEST_ACCOUNT_PASSWORD not in .env.test.local");
  const signIn = await supabase.auth.signInWithPassword({ email, password });
  if (signIn.error) throw new Error(`test account sign-in failed: ${signIn.error.message}`);

  // ── Every outside answer kept and replayed, so the three runs read the same world ──
  const kept = new Map<string, string | null>();
  let sleeperCalls = 0;
  const realFetch = globalThis.fetch;
  /** Sleeper, paced (about 300 a minute); null when it fails, as the engine's own fetch answers. */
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
  // The engine reads ESPN's scoreboard with fetch itself: the first answer is kept for the later runs.
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes("espn.com")) return realFetch(input, init);
    if (!kept.has(url)) {
      const res = await realFetch(input, init);
      kept.set(url, res.ok ? await res.text() : null);
    }
    const text = kept.get(url);
    return text == null ? new Response("", { status: 502 }) : new Response(text, { status: 200 });
  }) as typeof fetch;

  const liveState = await paced<SleeperNFLState>(`${SLEEPER}/state/nfl`);
  if (!liveState) throw new Error("Sleeper's NFL state unavailable");
  // --offseason: the engine's own test for "outside the regular season" is the state's season type and week.
  const nflState: SleeperNFLState = OFFSEASON ? { ...liveState, season_type: "off", week: 0 } : liveState;
  const all = (await paced<SleeperLeague[]>(`${SLEEPER}/user/${sleeperUserId}/leagues/nfl/${nflState.season}`)) ?? [];
  const leagues = all.filter(isDynastyLeague).slice(0, leagueCap);
  if (!leagues.length) throw new Error("no dynasty leagues for that Sleeper user");

  // ── The three runs ──
  type Run = Map<string, { rows: readonly SimulationTeamRow[]; source: ValueSource }>;
  // The clock held still: the model's chance to play is read "now", and the three runs must read the same one.
  const realNow = Date.now, heldAt = realNow();
  const runOnce = async (label: string, measure: { simSalt: number; flatValues?: boolean }): Promise<Run> => {
    const out: Run = new Map();
    const started = realNow();
    Date.now = () => heldAt;
    try {
      const report = await runLeagueSims({
        db: supabase, historyDb: null, paced, nflState,
        // No account to save to and no history client: the run writes nothing.
        targets: leagues.map((league) => ({ league, userIds: [] })),
        owners: { userIdBySleeperId: new Map(), leaguesBySleeperId: new Map() },
        stopStartingAt: heldAt + 60 * 60 * 1000,
        measure: { ...measure, onLeague: (leagueId, rows, source) => { out.set(leagueId, { rows, source }); } },
      });
      if (report.accountRowsWritten || report.historyRowsWritten) throw new Error("the run wrote rows: it must not");
      console.log(`${label}: ${report.simulated.length} simulated, ${report.failed.length} failed, ${report.skippedNoValues.length} without values, ${report.pricedFlat.length} priced flat; ${report.projectionSource} (${report.projectionSourceReason}); ${Math.round((realNow() - started) / 1000)}s`);
    } finally {
      Date.now = realNow;
    }
    return out;
  };
  const before = await runOnce("before (flat multipliers)", { simSalt: SEED, flatValues: true });
  const after = await runOnce("after (the league's values)", { simSalt: SEED });
  const reseed = await runOnce("after, another seed", { simSalt: SEED + 1 });

  const week = getCurrentNflWeek(nflState);
  say(`# The server sim on the flat multipliers and on the league's values (V1)${OFFSEASON ? ": as an offseason run" : ""}`, "",
    `Run ${new Date().toISOString()}, ${OFFSEASON ? `the NFL state set to the offseason (really week ${getCurrentNflWeek(liveState)}` : `NFL week ${week}`} of ${nflState.season}${OFFSEASON ? ")" : ""}, seed ${SEED}. ${leagues.length} dynasty leagues, ${sleeperCalls} Sleeper calls. Same inputs for the three runs (every Sleeper and ESPN answer replayed, the clock held).`, "");

  const sources = (run: Run) => { const c: Record<string, number> = {}; for (const r of run.values()) c[r.source] = (c[r.source] ?? 0) + 1; return Object.entries(c).map(([k, n]) => `${n} ${k}`).join(", ") || "none"; };
  say(`Values priced: before ${sources(before)}; after ${sources(after)} ("position" = the flat multipliers, "player" = player by player).`, "");

  // ── Odds, team by team ──
  interface Move { league: string; team: string; playoff: number; title: number; finish: number; wins: number; from: number; to: number }
  const moves = (a: Run, b: Run): Move[] => {
    const out: Move[] = [];
    for (const league of leagues) {
      const x = a.get(league.league_id), y = b.get(league.league_id);
      if (!x || !y) continue;
      for (const r of x.rows) {
        const s = y.rows.find((o) => o.rosterId === r.rosterId);
        if (!s) continue;
        out.push({ league: league.name, team: r.ownerName, playoff: s.playoffOdds - r.playoffOdds, title: s.titleOdds - r.titleOdds, finish: s.avgFinish - r.avgFinish, wins: s.expectedWins - r.expectedWins, from: r.playoffOdds, to: s.playoffOdds });
      }
    }
    return out;
  };
  const summary = (list: Move[], key: "playoff" | "title" | "finish" | "wins") => {
    const abs = list.map((m) => Math.abs(m[key])).sort((p, q) => p - q);
    const at = (q: number) => (abs.length ? abs[Math.min(abs.length - 1, Math.floor(q * abs.length))] : 0);
    return { mean: abs.reduce((s, v) => s + v, 0) / (abs.length || 1), median: at(0.5), p90: at(0.9), max: abs[abs.length - 1] ?? 0, over: (t: number) => abs.filter((v) => v >= t).length };
  };
  const value = moves(before, after), noise = moves(after, reseed);
  const line = (label: string, list: Move[]) => {
    const p = summary(list, "playoff"), t = summary(list, "title"), f = summary(list, "finish"), w = summary(list, "wins");
    return `| ${label} | ${list.length} | ${p.mean.toFixed(2)} / ${p.median.toFixed(1)} / ${p.p90.toFixed(1)} / ${p.max.toFixed(1)} | ${p.over(1)} / ${p.over(2)} / ${p.over(5)} | ${t.mean.toFixed(2)} / ${t.max.toFixed(1)} | ${f.mean.toFixed(3)} / ${f.max.toFixed(2)} | ${w.mean.toFixed(3)} / ${w.max.toFixed(2)} |`;
  };
  say("## Odds, every team", "",
    "Points of playoff and title odds (0 to 100), places of average finish, expected wins. The first row is what V1 changes; the second is two ordinary runs apart (a fresh seed), which is what the saved odds already move by from one run to the next.", "",
    "| Change | Teams | Playoff odds: mean / median / 90th / max | Teams moving 1+ / 2+ / 5+ points | Title odds: mean / max | Average finish: mean / max | Expected wins: mean / max |", "| --- | --- | --- | --- | --- | --- | --- |",
    line("Flat values → the league's values, same seed", value), line("The league's values, one seed → another", noise), "");

  const widest = [...value].sort((a, b) => Math.abs(b.playoff) - Math.abs(a.playoff)).slice(0, 12);
  say("### The widest moves in playoff odds from the values alone", "", "| League | Team | Before | After | Change | Title odds | Average finish |", "| --- | --- | --- | --- | --- | --- | --- |",
    ...widest.map((m) => `| ${m.league} | ${m.team} | ${m.from.toFixed(1)} | ${m.to.toFixed(1)} | ${pp(m.playoff)} | ${pp(m.title)} | ${m.finish >= 0 ? "+" : "−"}${Math.abs(m.finish).toFixed(2)} |`), "");

  // ── Direction, every team, on each run's odds ──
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
    at: heldAt,
    odds: new Map(rows.map((r) => [Number(r.rosterId), { playoff: r.playoffOdds, title: r.titleOdds }])),
    avgFinish: new Map(rows.filter((r) => r.avgFinish > 0).map((r) => [Number(r.rosterId), r.avgFinish])),
  });
  let teams = 0, mine = 0;
  const count = { value: { label: 0, lane: 0, text: 0, mineLabel: 0 }, noise: { label: 0, lane: 0, text: 0, mineLabel: 0 } };
  const changed: string[] = [];
  for (const league of leagues) {
    const id = league.league_id;
    const runs = [before.get(id), after.get(id), reseed.get(id)];
    if (runs.some((r) => !r)) continue;
    const rosters = (await paced<SleeperRoster[]>(`${SLEEPER}/league/${id}/rosters`)) ?? [];
    const tradedPicks = (await paced<SleeperTradedPick[]>(`${SLEEPER}/league/${id}/traded_picks`)) ?? [];
    const drafts = (await paced<SleeperDraft[]>(`${SLEEPER}/league/${id}/drafts`)) ?? [];
    const m = market.get(getLeagueNumQbs(league) === 2 ? 2 : 1)!;
    const priced = leagueValues({ dynasty: m.dynasty, redraft: m.redraft, players, league, rosterCount: rosters.length, next });
    const picks = buildLeaguePickPool(rosters, tradedPicks, drafts, "overview", league.season, league.settings?.draft_rounds);
    const read = (run: { rows: readonly SimulationTeamRow[] }) => appLeagueDirections({
      league, rosters, picks, players, outlook, week, season: Number(nflState.season), sim: oddsOf(run.rows),
      dynastyValue: (pid) => priced.dynasty[pid] ?? 0, redraftValues: priced.redraft, pickValues,
    });
    const [b, a, r] = runs.map((run) => read(run!));
    if (!b || !a || !r) continue;
    const myRosterId = rosters.find((ro) => String(ro.owner_id) === sleeperUserId || (ro.co_owners ?? []).map(String).includes(sleeperUserId!))?.roster_id;
    for (const [rosterId, teamAfter] of a.teams) {
      teams++;
      const isMine = Number(myRosterId) === rosterId;
      if (isMine) mine++;
      const text = (t: typeof teamAfter) => [t.headline, ...t.actions, ...t.why].join(" | ");
      for (const [key, other] of [["value", b.teams.get(rosterId)], ["noise", r.teams.get(rosterId)]] as const) {
        if (!other) continue;
        if (other.label !== teamAfter.label) { count[key].label++; if (isMine) count[key].mineLabel++; }
        if (other.lane !== teamAfter.lane) count[key].lane++;
        if (text(other) !== text(teamAfter)) count[key].text++;
        if (key === "value" && (other.label !== teamAfter.label || other.lane !== teamAfter.lane)) {
          const name = after.get(id)!.rows.find((row) => row.rosterId === rosterId)?.ownerName ?? `Team ${rosterId}`;
          changed.push(`- ${league.name}, ${name}${isMine ? " (mine)" : ""}: ${other.label} / ${other.lane} on the flat run's odds, ${teamAfter.label} / ${teamAfter.lane} on the new run's.`);
        }
      }
    }
  }
  say("## Direction, every team, read on each run's odds", "",
    "The same league values and the same model lines each time (appLeagueDirections as the app calls it); only the saved odds differ.", "",
    "| Change in the odds | Teams | Label differs | Lane differs | Any text differs | My team's label differs |", "| --- | --- | --- | --- | --- | --- |",
    `| Flat values → the league's values, same seed | ${teams} | ${count.value.label} | ${count.value.lane} | ${count.value.text} | ${count.value.mineLabel} of ${mine} |`,
    `| The league's values, one seed → another | ${teams} | ${count.noise.label} | ${count.noise.lane} | ${count.noise.text} | ${count.noise.mineLabel} of ${mine} |`, "",
    "### Where the label or lane changes from the values alone", "", ...(changed.length ? changed : ["Nowhere."]), "");

  await supabase.auth.signOut();
  const dir = path.join(ROOT, ".model-data", "backtest");
  fs.mkdirSync(dir, { recursive: true });
  const report = path.join(dir, OFFSEASON ? "sim-values-check-offseason.md" : "sim-values-check.md");
  fs.writeFileSync(report, lines.join("\n") + "\n");
  console.log(`report: ${report}`);
}

main().then(() => process.exit(0)).catch((err) => {
  console.error(err);
  process.exit(1);
});
