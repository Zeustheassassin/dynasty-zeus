// ============================================================
// The Season Simulator in the fantasy playoffs, on real leagues (2026-12-09).
// Nothing is written to the database or to Sleeper.
// ============================================================
//   npx jiti scripts/model/sim-playoffs-check.ts [<sleeper user id>]
//       [--week=<n>] [--leagues=<how many>] [--seed=20261209]
//
//   <sleeper user id>  whose dynasty leagues to read. Left out: the leagues kept
//                      by the last title-guide-measure.ts run
//                      (.model-data/title-guide/observations.json).
//   --week=<n>         read the leagues as if it were week n of this season (15
//                      to 18). Before the real playoffs this is the only way to
//                      see them: today's rosters and records, Sleeper's bracket
//                      as it stands (it is filled in with the seeds of the day
//                      all season), Sleeper's projections for weeks n on.
//
// From a league's first playoff week simulateLeague plays Sleeper's bracket from
// where it stands (lib/helpers/playoffBracket.ts): decided games kept, teams
// knocked out left out, the games left played in their weeks. Before that it
// replayed the whole bracket from the seeding. This runs the server's own
// inputs (runLeagueSims' measure-only hook, as title-guide-measure.ts does) and
// prints, per league:
//   - the bracket as read: round, teams alive, and the title odds with it next
//     to the old reading (no bracket);
//   - the same one round on, the first round's games given to the team with
//     more points on the season (a made-up result while no real one exists),
//     and how much title odds the old reading still gave the teams knocked out;
//   - the trade measurement's exact title odds next to the played-out ones.
// Once the playoffs are real (from 12/15) run it with no --week: the brackets
// then carry real results.
//
// Reads: as title-guide-measure.ts (the model's saves through the app's own
// Supabase client signed in as the visual QA test account, production's
// /api/fc-values and /api/players, Sleeper's public API, ESPN's scoreboard).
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
const args = process.argv.slice(2);
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const sleeperUserId = args.find((a) => !a.startsWith("--"));
const WEEK = flag("week") ? Number(flag("week")) : null;
const leagueCap = Number(flag("leagues") ?? Infinity);
const SEED = Number(flag("seed") ?? 20261209);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // Imported here: lib/supabaseclient reads its env when it loads.
  const { supabase } = await import("../../lib/supabaseclient");
  const { runLeagueSims } = await import("../../lib/server/simRun");
  const { simulateLeague } = await import("../../lib/helpers/simulation");
  const { readBracket, bracketStanding } = await import("../../lib/helpers/playoffBracket");
  const { isDynastyLeague } = await import("../../lib/helpers/leagueType");
  const { getRegularSeasonWeeks } = await import("../../lib/helpers/weeklyProjections");
  type SleeperLeague = import("../../lib/types").SleeperLeague;
  type SleeperNFLState = import("../../lib/types").SleeperNFLState;
  type LeagueSimulation = import("../../lib/types").LeagueSimulation;
  type SimulateLeagueArgs = import("../../lib/helpers/simulation").SimulateLeagueArgs;
  type BracketMatch = import("../../lib/helpers/money/payouts").BracketMatch;

  const email = process.env.TEST_ACCOUNT_EMAIL, password = process.env.TEST_ACCOUNT_PASSWORD;
  if (!email || !password) throw new Error("TEST_ACCOUNT_EMAIL / TEST_ACCOUNT_PASSWORD not in .env.test.local");
  const signIn = await supabase.auth.signInWithPassword({ email, password });
  if (signIn.error) throw new Error(`test account sign-in failed: ${signIn.error.message}`);

  const kept = new Map<string, string | null>();
  const paced = async <T,>(url: string): Promise<T | null> => {
    if (!kept.has(url)) {
      let text: string | null = null;
      for (let attempt = 0; attempt < 4 && text == null; attempt++) {
        await sleep(200);
        try {
          const res = await fetch(url);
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
  if (liveState.season_type !== "regular") throw new Error("not in the NFL's regular season: nothing to check");
  const nflState: SleeperNFLState = WEEK != null ? { ...liveState, week: WEEK } : liveState;
  const week = Number(nflState.week);

  let leagues: SleeperLeague[] = [];
  if (sleeperUserId) {
    leagues = ((await paced<SleeperLeague[]>(`${SLEEPER}/user/${sleeperUserId}/leagues/nfl/${nflState.season}`)) ?? []).filter(isDynastyLeague);
  } else {
    const file = path.join(ROOT, ".model-data", "title-guide", "observations.json");
    if (!fs.existsSync(file)) throw new Error("no Sleeper user id given and no kept title-guide run to take the leagues from");
    const ids = (JSON.parse(fs.readFileSync(file, "utf8")) as { leagues: { id: string }[] }).leagues.map((l) => l.id);
    for (const id of ids.slice(0, leagueCap)) {
      const league = await paced<SleeperLeague>(`${SLEEPER}/league/${id}`);
      if (league) leagues.push(league);
    }
  }
  leagues = leagues.filter((league) => week > getRegularSeasonWeeks(league)).slice(0, leagueCap);
  if (!leagues.length) throw new Error(`no league is in its playoffs in week ${week} (pass --week=15 to read them as if it were)`);

  const inputs = new Map<string, SimulateLeagueArgs>();
  const started = Date.now();
  const report = await runLeagueSims({
    db: supabase, historyDb: null, paced, nflState,
    targets: leagues.map((league) => ({ league, userIds: [] })),
    owners: { userIdBySleeperId: new Map(), leaguesBySleeperId: new Map() },
    stopStartingAt: Date.now() + 60 * 60 * 1000,
    measure: { simSalt: SEED, onLeague: () => {}, onInputs: (leagueId, simArgs) => { inputs.set(leagueId, simArgs); } },
  });
  if (report.accountRowsWritten || report.historyRowsWritten) throw new Error("the run wrote rows: it must not");
  console.log(`week ${week}${WEEK != null ? " (set by --week)" : ""}: ${report.simulated.length} leagues simulated, ${report.failed.length} failed; `
    + `${report.projectionSource} (${report.projectionSourceReason}); ${Math.round((Date.now() - started) / 1000)}s`);

  const pct = (n: number) => n.toFixed(1).padStart(5);
  const title = (sim: LeagueSimulation | null, id: number) => sim?.rowByRosterId.get(id)?.titleOdds ?? 0;
  const timed = <T,>(run: () => T): [T, number] => { const t = Date.now(); const out = run(); return [out, Date.now() - t]; };
  const total = { leagues: 0, noBracket: 0, nowGap: 0, nowTeams: 0, ghost: 0, ghostTeams: 0, exactGap: 0, exactTeams: 0, ms: 0, runs: 0, sumOff: 0, favPlayed: 0, favExact: 0, favs: 0 };

  for (const league of leagues) {
    const simArgs = inputs.get(league.league_id);
    if (!simArgs) { console.log(`\n${league.name}: no inputs (the run failed for it)`); continue; }
    total.leagues++;
    const order = [...simArgs.standings]
      .sort((a, b) => Number(b.wins) - Number(a.wins) || Number(b.fpts) - Number(a.fpts))
      .map((entry) => Number(entry.roster_id));
    const bracket = readBracket(simArgs.winnersBracket, order);
    if (!bracket) { total.noBracket++; console.log(`\n${league.name}: Sleeper's bracket can't be read: the old reading stands`); continue; }
    const standing = bracketStanding(bracket);
    const name = (id: number) => (simArgs.users[simArgs.rosters.find((r) => Number(r.roster_id) === id)?.owner_id ?? ""] ?? `team ${id}`).slice(0, 14).padEnd(14);

    const [now, ms] = timed(() => simulateLeague(simArgs));
    const old = simulateLeague({ ...simArgs, winnersBracket: null });
    const exact = simulateLeague({ ...simArgs, impact: { trials: 100, historyRosters: simArgs.rosters } });
    total.ms += ms; total.runs++;
    total.sumOff = Math.max(total.sumOff, Math.abs(bracket.teams.reduce((sum, id) => sum + title(now, id), 0) - 100));
    console.log(`\n${league.name}: ${bracket.teams.length} teams, round ${standing.round ?? "—"} of ${bracket.rounds}, `
      + `${standing.alive.size} alive${standing.champion != null ? `, champion ${name(standing.champion).trim()}` : ""}; `
      + `${now?.simCount} brackets in ${ms} ms, ${now?.projectionSource}`);
    // The favorite by the exact share: the played-out odds above it mean the played-out games are the less spread out.
    const favorite = [...bracket.teams].sort((a, b) => title(exact, b) - title(exact, a))[0];
    total.favPlayed += title(now, favorite); total.favExact += title(exact, favorite); total.favs++;
    console.log("  seed team            title  old way   exact");
    bracket.teams.forEach((id, seed) => {
      const flagged = !standing.alive.has(id) && title(old, id) > 0 ? "  ← out, the old way still gave it odds" : "";
      console.log(`  ${String(seed + 1).padStart(4)} ${name(id)}  ${pct(title(now, id))}   ${pct(title(old, id))}   ${pct(title(exact, id))}${flagged}`);
      total.nowGap += Math.abs(title(now, id) - title(old, id)); total.nowTeams++;
      total.exactGap += Math.abs(title(now, id) - title(exact, id)); total.exactTeams++;
      if (!standing.alive.has(id)) { total.ghost += title(old, id); total.ghostTeams++; }
    });

    // One round on, when this round has no real results yet: its games to the team with more points on the season.
    const openFirst = bracket.games.filter((game) => game.round === (standing.round ?? 0) && game.title && game.winner == null);
    if (WEEK == null || !openFirst.length || week >= 18) continue;
    const points = new Map(simArgs.standings.map((entry) => [Number(entry.roster_id), Number(entry.fpts) || 0]));
    const madeUp: BracketMatch[] = (simArgs.winnersBracket ?? []).map((match) => {
      if (match.r !== standing.round || match.w != null || match.t1 == null || match.t2 == null) return match;
      const first = (points.get(match.t1) ?? 0) >= (points.get(match.t2) ?? 0);
      return { ...match, w: first ? match.t1 : match.t2, l: first ? match.t2 : match.t1 };
    });
    const nextArgs: SimulateLeagueArgs = { ...simArgs, nflState: { ...nflState, week: week + 1 } as SleeperNFLState, winnersBracket: madeUp };
    const next = simulateLeague(nextArgs);
    const nextOld = simulateLeague({ ...nextArgs, winnersBracket: null });
    const nextBracket = readBracket(madeUp, order);
    if (!nextBracket) continue;
    const nextStanding = bracketStanding(nextBracket);
    console.log(`  a week on (week ${week + 1}), this round given to the team with more points: round ${nextStanding.round ?? "—"}, ${nextStanding.alive.size} alive`);
    nextBracket.teams.forEach((id, seed) => {
      const out = !nextStanding.alive.has(id);
      console.log(`  ${String(seed + 1).padStart(4)} ${name(id)}  ${pct(title(next, id))}   ${pct(title(nextOld, id))}${out ? "   out" : ""}`);
      if (out) { total.ghost += title(nextOld, id); total.ghostTeams++; if (title(next, id) !== 0) throw new Error("a team that is out reads title odds"); }
    });
  }

  console.log(`\n${total.leagues} leagues, ${total.noBracket} with no readable bracket.`);
  if (total.nowTeams) console.log(`Title odds, bracket read against the old way: ${(total.nowGap / total.nowTeams).toFixed(2)} points apart a team on average.`);
  if (total.exactTeams) console.log(`Played out against the trade measurement's exact share: ${(total.exactGap / total.exactTeams).toFixed(2)} points apart a team; `
    + `the favorite reads ${(total.favPlayed / total.favs).toFixed(1)} played out and ${(total.favExact / total.favs).toFixed(1)} exact on average.`);
  if (total.ghostTeams) console.log(`Teams out of the title: ${total.ghostTeams}; the old way still gave them ${(total.ghost / total.ghostTeams).toFixed(1)} points of title odds each on average (${total.ghost.toFixed(0)} in all).`);
  if (total.runs) console.log(`A league's run: ${Math.round(total.ms / total.runs)} ms on average; title odds add up to 100 within ${total.sumOff.toFixed(1)}.`);
}

main().then(() => process.exit(0), (err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
