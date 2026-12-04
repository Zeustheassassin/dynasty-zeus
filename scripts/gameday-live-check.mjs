// A fake live game day for Gameday (F3, 2026-12-04; rewritten for the board from the old gameday-stub-check.mjs,
// which R18 deleted with the screens it drove). Live, close and final states can otherwise only be checked on a game
// day. Drives Gameday in a real browser against a SCRIPTED timeline with no real Sleeper / ESPN traffic: every
// /api/* call and every direct call to Sleeper, FantasyCalc or ESPN is answered here. Only localhost and the
// throwaway Supabase test account (sign-in and its own rows) are actually contacted.
//
// The world: two stub leagues. "Stub League One" has four teams (the user vs Stub Opponent, Xavier vs Yolanda), so
// the League tab has a matchup that isn't the user's; "Stub League Two" has two.
//   stage 1  SF@SEA Q3 4:12 (SF 17-10, SF ball), KC@LV Q2 live; DAL@NYG and BUF@MIA not started; HOU on bye
//   stage 2  SF@SEA Q4 0:45, KC@LV Q4: more points on both sides and in Xavier / Yolanda's game
//   stage 3  SF@SEA and KC@LV Final; BUF@MIA live: the user's game has nobody live, Xavier / Yolanda's does
//   stage 4  every game Final
//
// Checks, through the real hooks, polling and rendering:
//   the board: counts, a win %, the live clock in an opened row, the bye ("Bye"), the benches;
//   "Every matchup in ..." opens the League tab on that league, with tab=league&league=1001 in the address;
//   the League tab: both matchups, the user's first with "You", Live / Close / Final / Not started, the high score;
//   polling with no reload: the clock and the scores move on both tabs, matchup polls send ?bypass=1;
//   stage 3: the League tab's league keeps being polled while only someone else's game in it is live;
//   stage 4: scoreboard and stat polls stop once every game is Final;
//   a phone-width pass of both tabs (screenshots), and no console errors.
//
// Usage (a dev server must be running; the default port is 3000):
//   node --env-file=.env.test.local scripts/gameday-live-check.mjs
//   VISUAL_CHECK_URL=http://localhost:3003 node --env-file=.env.test.local scripts/gameday-live-check.mjs
// About five minutes (it waits for the real poll intervals). Screenshots: .next/visual-check/gameday-live-*.png

import { chromium } from "playwright";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.VISUAL_CHECK_URL || "http://localhost:3000";
const OUT_DIR = path.join(__dirname, "..", ".next", "visual-check");
const EMAIL = process.env.TEST_ACCOUNT_EMAIL;
const PASSWORD = process.env.TEST_ACCOUNT_PASSWORD;
if (!EMAIL || !PASSWORD) {
  console.error("Missing TEST_ACCOUNT_EMAIL/TEST_ACCOUNT_PASSWORD (run with --env-file=.env.test.local).");
  process.exit(1);
}
fs.mkdirSync(OUT_DIR, { recursive: true });

// ── Scripted world ───────────────────────────────────────────────────────
const SEASON = String(new Date().getFullYear() - (new Date().getMonth() < 2 ? 1 : 0));
const WEEK = 3;
const scoring = { pass_yd: 0.04, pass_td: 4, pass_int: -2, rush_yd: 0.1, rush_td: 6, rec: 1, rec_yd: 0.1, rec_td: 6 };
const ROSTER_POSITIONS = ["QB", "RB", "WR", "WR", "TE", "FLEX", ...Array(14).fill("BN"), "TAXI"];

const mkLeague = (id, name, teams) => ({
  league_id: id, name, season: SEASON, season_type: "regular", status: "in_season", sport: "nfl",
  total_rosters: teams, roster_positions: ROSTER_POSITIONS,
  settings: { playoff_week_start: 15, playoff_teams: 4, num_teams: teams, taxi_slots: 2, best_ball: 0 },
  scoring_settings: scoring, avatar: null, draft_id: null, previous_league_id: null,
});
const LEAGUES = [mkLeague("1001", "Stub League One", 4), mkLeague("1002", "Stub League Two", 2)];

const P = (id, name, pos, team, extra = {}) => ({
  player_id: id, full_name: name, first_name: name.split(" ")[0], last_name: name.split(" ")[1] ?? "", position: pos, team,
  age: 26, birth_date: null, years_exp: 4, search_rank: 100, fantasy_positions: [pos], active: true, status: "Active",
  injury_status: null, ...extra,
});
const PLAYERS = Object.fromEntries([
  // the user
  P("q1", "Quinn Mine", "QB", "SF"), P("r1", "Rex Mine", "RB", "SF"), P("w1", "Walt Mine", "WR", "DAL"),
  P("w2", "Wes Mine", "WR", "SEA"), P("t1", "Tim Mine", "TE", "DAL"), P("f1", "Flex Mine", "WR", "HOU"),
  P("bb", "Bench Big", "RB", "SF"),
  // Stub Opponent
  P("q2", "Quincy Opp", "QB", "SEA"), P("r2", "Ray Opp", "RB", "DAL"), P("w4", "Will Opp", "WR", "DAL"),
  P("w5", "Wade Opp", "WR", "SF"), P("t2", "Ted Opp", "TE", "SEA"), P("f2", "Fred Opp", "WR", "NYG"),
  // Xavier (KC / BUF)
  P("q3", "Xander Qb", "QB", "KC"), P("r3", "Xeno Rb", "RB", "KC"), P("w6", "Xavi Wr", "WR", "BUF"),
  P("w7", "Xylo Wr", "WR", "BUF"), P("t3", "Xen Te", "TE", "KC"), P("f3", "Xu Flex", "WR", "BUF"),
  // Yolanda (LV / MIA)
  P("q4", "Yuri Qb", "QB", "LV"), P("r4", "Yan Rb", "RB", "LV"), P("w8", "Yves Wr", "WR", "MIA"),
  P("w9", "Yogi Wr", "WR", "MIA"), P("t4", "Yuki Te", "TE", "LV"), P("f4", "Yul Flex", "WR", "MIA"),
].map((p) => [p.player_id, p]));

const QB = { pass_yd: 265, pass_td: 1.7, pass_int: 0.7, rush_yd: 18, rush_td: 0.2 };
const RB = { rush_yd: 68, rush_td: 0.55, rec: 2.5, rec_yd: 17 };
const WR = { rec: 5.5, rec_yd: 70, rec_td: 0.5 };
const TE = { rec: 4.5, rec_yd: 46, rec_td: 0.35 };
const PROJ = Object.fromEntries(Object.values(PLAYERS).map((p) => [p.player_id, { QB, RB, WR, TE }[p.position]]));

// Official Sleeper points per stage (players_points).
const POINTS = {
  1: { q1: 14.2, r1: 7.4, w2: 6.1, bb: 12.0, q2: 9.8, w5: 4.5, t2: 3.2, q3: 8.0, r3: 5.5, t3: 2.0, q4: 6.4, r4: 9.1, t4: 4.4 },
  2: { q1: 24.0, r1: 15.2, w2: 6.1, bb: 18.0, q2: 12.8, w5: 4.5, t2: 7.2, q3: 19.6, r3: 11.5, t3: 6.0, q4: 14.4, r4: 12.1, t4: 9.4 },
  3: { q1: 26.0, r1: 15.2, w2: 6.1, bb: 18.0, q2: 14.8, w5: 4.5, t2: 7.2, q3: 22.6, r3: 13.5, t3: 6.0, q4: 17.4, r4: 12.1, t4: 9.4,
       w6: 11.3, w7: 4.0, f3: 2.2, w8: 7.5, w9: 15.9, f4: 3.1 },
};
POINTS[4] = { ...POINTS[3], w6: 17.3, w7: 9.0, f3: 8.2, w8: 12.5, w9: 21.9, f4: 6.1, w1: 14.0, t1: 6.5, r2: 11.0, w4: 9.5, f2: 13.0 };
const LIVE_STATS = {
  1: { q1: { pass_yd: 180, pass_td: 1, rush_yd: 30 }, r1: { rush_yd: 54, rec: 2 }, w2: { rec: 3, rec_yd: 31 } },
  2: { q1: { pass_yd: 270, pass_td: 2, rush_yd: 50 }, r1: { rush_yd: 112, rec: 4 }, w2: { rec: 3, rec_yd: 31 } },
};
LIVE_STATS[3] = LIVE_STATS[2];
LIVE_STATS[4] = LIVE_STATS[2];

const STARTERS = {
  1: ["q1", "r1", "w1", "w2", "t1", "f1"],
  2: ["q2", "r2", "w4", "w5", "t2", "f2"],
  3: ["q3", "r3", "w6", "w7", "t3", "f3"],
  4: ["q4", "r4", "w8", "w9", "t4", "f4"],
};
const BENCH = { 1: ["bb"], 2: [], 3: [], 4: [] };
const OWNERS = { 1: "u_me", 2: "u_opp", 3: "u_x", 4: "u_y" };
const users = [
  { user_id: "u_me", username: "stubme", display_name: "Stub Me", avatar: null },
  { user_id: "u_opp", username: "stubopp", display_name: "Stub Opponent", avatar: null },
  { user_id: "u_x", username: "xavier", display_name: "Xavier", avatar: null },
  { user_id: "u_y", username: "yolanda", display_name: "Yolanda", avatar: null },
];

const NOW = Date.now();
const world = { stage: 1, requests: [], externalHits: [] };

const live = (opp, period, clock, score, oppScore, extra = {}) => ({
  kickoffAt: NOW - 3_600_000, state: "Live", opponent: opp, period, clockSeconds: Number(clock.split(":")[0]) * 60 + Number(clock.split(":")[1]),
  clockDisplay: clock, score, oppScore, ...extra,
});
const final = (opp, score, oppScore) => ({ kickoffAt: NOW - 3 * 3_600_000, state: "Final", opponent: opp, score, oppScore });
const later = (opp, ms) => ({ kickoffAt: NOW + ms, state: "Upcoming", opponent: opp });
/** Both sides of one NFL game. */
const game = (out, home, away, make) => { out[home] = make(away, false); out[away] = make(home, true); };

const scoreboard = () => {
  const s = world.stage;
  const out = {};
  // SF @ SEA
  if (s === 1) game(out, "SF", "SEA", (opp, flip) => live(opp, 3, "4:12", flip ? 10 : 17, flip ? 17 : 10, flip ? {} : { hasPossession: true }));
  else if (s === 2) game(out, "SF", "SEA", (opp, flip) => live(opp, 4, "0:45", flip ? 10 : 31, flip ? 31 : 10));
  else game(out, "SF", "SEA", (opp, flip) => final(opp, flip ? 10 : 34, flip ? 34 : 10));
  // KC @ LV
  if (s === 1) game(out, "KC", "LV", (opp, flip) => live(opp, 2, "8:30", flip ? 7 : 10, flip ? 10 : 7));
  else if (s === 2) game(out, "KC", "LV", (opp, flip) => live(opp, 4, "2:10", flip ? 20 : 27, flip ? 27 : 20));
  else game(out, "KC", "LV", (opp, flip) => final(opp, flip ? 20 : 30, flip ? 30 : 20));
  // DAL @ NYG: later in the day until the end
  if (s < 4) game(out, "DAL", "NYG", (opp) => later(opp, 3 * 3_600_000));
  else game(out, "DAL", "NYG", (opp, flip) => final(opp, flip ? 17 : 20, flip ? 20 : 17));
  // BUF @ MIA: live in stage 3
  if (s < 3) game(out, "BUF", "MIA", (opp) => later(opp, 2 * 3_600_000));
  else if (s === 3) game(out, "BUF", "MIA", (opp, flip) => live(opp, 2, "1:55", flip ? 14 : 13, flip ? 13 : 14));
  else game(out, "BUF", "MIA", (opp, flip) => final(opp, flip ? 24 : 27, flip ? 27 : 24));
  // Filler so the scoreboard reads as complete, and HOU is on a real bye.
  for (const [a, b] of [["PHI", "GB"], ["BAL", "CIN"], ["DEN", "LAC"]]) {
    if (s < 4) game(out, a, b, (opp) => later(opp, 5 * 3_600_000));
    else game(out, a, b, (opp, flip) => final(opp, flip ? 10 : 21, flip ? 21 : 10));
  }
  return out;
};

const pointsOf = (ids) => Math.round(ids.reduce((t, id) => t + (POINTS[world.stage][id] ?? 0), 0) * 10) / 10;
const matchupRow = (matchupId, rosterId) => {
  const starters = STARTERS[rosterId];
  const players = [...starters, ...BENCH[rosterId]];
  return {
    matchup_id: matchupId, roster_id: rosterId, points: pointsOf(starters), custom_points: null, starters, players,
    starters_points: starters.map((id) => POINTS[world.stage][id] ?? 0),
    players_points: Object.fromEntries(players.map((id) => [id, POINTS[world.stage][id] ?? 0])),
  };
};
const matchups = (leagueId) => (leagueId === "1001"
  ? [matchupRow(1, 1), matchupRow(1, 2), matchupRow(2, 3), matchupRow(2, 4)]
  : [matchupRow(1, 1), matchupRow(1, 2)]);
const RECORDS = { 1: [2, 0], 2: [1, 1], 3: [1, 1], 4: [0, 2] };
const rosters = (leagueId) => (leagueId === "1001" ? [1, 2, 3, 4] : [1, 2]).map((rid) => ({
  roster_id: rid, owner_id: OWNERS[rid], league_id: leagueId, players: [...STARTERS[rid], ...BENCH[rid]], starters: STARTERS[rid],
  reserve: null, taxi: null, co_owners: null,
  settings: { wins: RECORDS[rid][0], losses: RECORDS[rid][1], ties: 0, fpts: 200, fpts_decimal: 0, fpts_against: 190, fpts_against_decimal: 0 },
}));
const leagueUsers = (leagueId) => (leagueId === "1001" ? users : users.slice(0, 2));
const nflState = {
  week: WEEK, display_week: WEEK, season: SEASON, season_type: "regular", leg: WEEK, league_season: SEASON,
  league_create_season: SEASON, previous_season: String(Number(SEASON) - 1), season_start_date: `${SEASON}-09-10`,
};
const projectionsPayload = Object.entries(PROJ).map(([id, stats]) => ({ player_id: id, player: { position: PLAYERS[id].position }, stats }));

// ── Routing ──────────────────────────────────────────────────────────────
const json = (route, body, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

async function handle(route) {
  const url = new URL(route.request().url());
  const host = url.hostname;
  const p = url.pathname;

  if (host === "localhost" || host === "127.0.0.1") {
    if (!p.startsWith("/api/")) return route.continue();
    world.requests.push({ t: Date.now(), path: p + url.search, stage: world.stage });

    if (p === "/api/players") return json(route, { players: PLAYERS, nflState });
    if (p === "/api/nfl-state") return json(route, nflState);
    if (p === "/api/nfl-scoreboard") return json(route, scoreboard());
    if (p === "/api/stats/sleeper-live") return json(route, LIVE_STATS[world.stage]);
    if (p === "/api/injuries/espn") return json(route, { players: [] });
    if (p.startsWith("/api/projections/")) return json(route, []);
    if (p === "/api/stats/sleeper-weekly") return json(route, {});
    if (p.startsWith("/api/sleeper/user-leagues/")) return json(route, p.includes(`/${SEASON}`) ? LEAGUES : []);
    if (p.startsWith("/api/sleeper/user/")) {
      const key = decodeURIComponent(p.split("/").pop() ?? "");
      return json(route, users.find((u) => u.user_id === key || u.username === key) ?? users[0]);
    }
    const m = p.match(/^\/api\/sleeper\/league\/(\d+)(?:\/(\w[\w-]*)(?:\/(\d+))?)?$/);
    if (m) {
      const [, id, kind] = m;
      const league = LEAGUES.find((l) => l.league_id === id);
      if (!kind) return json(route, league ?? {});
      if (kind === "rosters") return json(route, rosters(id));
      if (kind === "users") return json(route, leagueUsers(id));
      if (kind === "matchups") return json(route, matchups(id));
      return json(route, []); // transactions, traded picks, drafts
    }
    // The automatic sims' catch-up (site revamp R6) reads an object: nothing run, nothing left.
    if (p === "/api/sims/run") return json(route, { simulated: [], notStarted: [] });
    // Any other app route (the Supabase-backed ones and the rest): empty but valid.
    return json(route, []);
  }

  if (host.includes("supabase")) return route.continue(); // the throwaway test account only

  // Everything else is answered here, never sent.
  world.externalHits.push(`${host}${p}`);
  if (host === "api.sleeper.app" && p.includes("/projections/nfl")) return json(route, projectionsPayload);
  return json(route, []);
}

// ── Helpers ──────────────────────────────────────────────────────────────
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (page, name) => page.screenshot({ path: path.join(OUT_DIR, `gameday-live-${name}.png`), fullPage: true });
const params = (page) => new URL(page.url()).searchParams;
const bodyText = (page) => page.locator("main, body").first().innerText();
const scoreboardSection = (page) => page.locator("section[aria-label$='scoreboard'], section[aria-label='Scoreboard']").first();

(async () => {
  const browser = await chromium.launch();
  let page;
  process.on("unhandledRejection", async (err) => {
    console.error("FAILED:", String(err).split(/\r?\n/)[0]);
    try { if (page) await shot(page, "error"); } catch { /* ignore */ }
    process.exit(2);
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
  // The connected Sleeper user, so the connect step (and real Sleeper) is skipped.
  await context.addInitScript(({ user }) => {
    try {
      localStorage.setItem("sleeperUser", JSON.stringify(user));
      localStorage.removeItem("selectedLeague");
    } catch { /* ignore */ }
  }, { user: users[0] });
  await context.route("**/*", handle);

  page = await context.newPage();
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  // A page error says where it was thrown and in which stage, so a failure can be traced without a re-run.
  page.on("pageerror", (e) => {
    const where = (e.stack ?? "").split("\n").slice(1, 4).map((l) => l.trim()).join(" < ");
    errors.push(`${String(e)} [stage ${world.stage}] ${where}`);
  });

  await page.goto(BASE_URL, { waitUntil: "domcontentloaded", timeout: 90000 });
  await sleep(1500);
  const emailInput = page.locator('input[type="email"], input[placeholder="Email" i]');
  if (await emailInput.isVisible().catch(() => false)) {
    await emailInput.fill(EMAIL);
    await page.fill('input[type="password"], input[placeholder="Password" i]', PASSWORD);
    await page.click('button:has-text("Sign In")');
    await sleep(3500);
  }

  // ── Gameday → the board ──
  const nav = page.locator("header nav[aria-label='Main']").getByRole("button", { name: "Gameday", exact: true }).first();
  await nav.waitFor({ timeout: 45000 });
  await nav.click();
  const board = scoreboardSection(page);
  await board.getByText("Stub League One").first().waitFor({ timeout: 60000 });
  await page.waitForFunction(() => /\d+%/.test(document.body.innerText) && /game.? live/.test(document.body.innerText), null, { timeout: 30000 }).catch(() => {});
  await sleep(800);
  await shot(page, "1-board");

  const b1 = await bodyText(page);
  check("Board lists both stub leagues", b1.includes("Stub League One") && b1.includes("Stub League Two"));
  check("Board shows a win chance", /\b\d{1,3}%/.test(b1));
  check("Board shows games live and the Live stamp", /2 games live/.test(b1) && /Live/.test(b1), (b1.match(/Week 3[^\n]*/) ?? [""])[0]);
  check("Address has page=gameday&tab=board", params(page).get("page") === "gameday" && params(page).get("tab") === "board", page.url());

  // Open Stub League One's row: the live clock and the bye.
  await board.getByRole("button", { name: /Stub League One/ }).first().click();
  await sleep(500);
  const opened = await board.innerText();
  check("An opened row shows the live clock (Q3 4:12 · SF 17-10)", /Q3 4:12/.test(opened) && /SF 17-10/.test(opened));
  check("A starter on bye shows Bye", /\bBye\b/.test(opened));
  await board.getByRole("button", { name: "Show the benches" }).first().click();
  check("Show the benches lists the bench (Bench Big)", (await board.innerText()).includes("Bench Big"));
  await shot(page, "2-board-opened");

  // ── "Every matchup in ..." → the League tab ──
  await board.getByRole("button", { name: /Every matchup in Stub League One/ }).first().click();
  await page.getByRole("tab", { name: "League", selected: true }).waitFor({ timeout: 10000 });
  const leagueBoard = scoreboardSection(page);
  await leagueBoard.getByText("Xavier").first().waitFor({ timeout: 20000 });
  await sleep(800);
  await shot(page, "3-league");
  check("League tab is in the address with the league", params(page).get("tab") === "league" && params(page).get("league") === "1001", page.url());
  const l1 = await leagueBoard.innerText();
  check("League tab shows every matchup (the user's and Xavier vs Yolanda)", l1.includes("Stub Opponent") && l1.includes("Xavier") && l1.includes("Yolanda"));
  // The pill is upper case on screen (CSS), and innerText reads it that way.
  check("The user's game is first, marked You", l1.indexOf("Stub Me") < l1.indexOf("Xavier") && /\bYou\b/i.test(l1));
  check("Records show beside the teams", /2–0/.test(l1) && /0–2/.test(l1));
  const lt1 = await bodyText(page);
  check("High score card names the leader (27.7, the user)", /high score\s+27\.7\s+Stub Me \(you\)/i.test(lt1), (lt1.match(/high score[^\n]*\n[^\n]*\n[^\n]*/i) ?? [""])[0].replace(/\n/g, " | "));
  const xavierBefore = (l1.match(/Xavier[\s\S]*?(\d+\.\d)/) ?? [])[1];

  // Open Xavier / Yolanda: their lineups.
  await leagueBoard.getByRole("button", { name: /Xavier/ }).first().click();
  await sleep(400);
  check("Opening another matchup shows both lineups", (await leagueBoard.innerText()).includes("Xander Qb") && (await leagueBoard.innerText()).includes("Yuri Qb"));
  await shot(page, "4-league-opened");

  // ── Stage 2: no reload, polling must pick it up ──
  const before2 = world.requests.length;
  world.stage = 2;
  console.log("\n… stage 2 (Q4 in both live games): waiting ~85s for the polls (scoreboard 30s, matchups 75s) …");
  await sleep(85_000);
  await shot(page, "5-league-stage2");
  const l2 = await leagueBoard.innerText();
  const xavierAfter = (l2.match(/Xavier[\s\S]*?(\d+\.\d)/) ?? [])[1];
  const since2 = world.requests.slice(before2);
  check("League tab's scores moved with no reload (Xavier)", xavierBefore !== xavierAfter && xavierAfter === "37.1", `${xavierBefore} → ${xavierAfter}`);
  check("The opened lineup shows the new clock (Q4 2:10)", /Q4 2:10/.test(l2));
  check("Matchup polls sent ?bypass=1 for the league", since2.some((r) => /\/league\/1001\/matchups\/3\?bypass=1/.test(r.path)));
  check("Scoreboard and stat lines were polled", since2.some((r) => r.path.startsWith("/api/nfl-scoreboard")) && since2.some((r) => r.path.startsWith("/api/stats/sleeper-live")));

  // Back to the board: its counts and scores follow too.
  await page.getByRole("tab", { name: "My matchups" }).click();
  await sleep(1000);
  const b2 = await bodyText(page);
  check("Board shows the user's new score (45.3)", b2.includes("45.3"), (b2.match(/Stub League One[^\n]*\n[^\n]*/) ?? [""])[0]);
  await page.getByRole("tab", { name: "League" }).click();
  await leagueBoard.getByText("Xavier").first().waitFor({ timeout: 10000 });

  // ── Stage 3: the user's game has nobody live, Xavier / Yolanda's does ──
  world.stage = 3;
  console.log("\n… stage 3 (only BUF@MIA live): waiting ~40s for the scoreboard to see it …");
  await sleep(40_000);
  const before3b = world.requests.length;
  console.log("… and ~85s more for a matchup poll of the League tab's league …");
  await sleep(85_000);
  await shot(page, "6-league-stage3");
  const since3 = world.requests.slice(before3b);
  const l3 = await leagueBoard.innerText();
  check("The League tab's league is still polled while only another game in it is live", since3.some((r) => /\/league\/1001\/matchups\/3\?bypass=1/.test(r.path)));
  check("Xavier's score took the BUF points (59.6)", /59\.6/.test(l3), (l3.match(/Xavier[\s\S]{0,40}/) ?? [""])[0].replace(/\n/g, " | "));
  check("Stub League Two (no live game of the user's or the tab's) is not polled", !since3.some((r) => /\/league\/1002\/matchups\/3\?bypass=1/.test(r.path)));

  // ── Stage 4: every game Final; the polls stop ──
  world.stage = 4;
  console.log("\n… stage 4 (every game Final): waiting ~40s for the poll that sees it, then 70s of quiet …");
  await sleep(40_000);
  const quietFrom = world.requests.length;
  await sleep(70_000);
  const quiet = world.requests.slice(quietFrom);
  check("Scoreboard polling stopped once every game was Final", !quiet.some((r) => r.path.startsWith("/api/nfl-scoreboard")), `${quiet.filter((r) => r.path.startsWith("/api/nfl-scoreboard")).length} in the quiet window`);
  check("Live stat polling stopped too", !quiet.some((r) => r.path.startsWith("/api/stats/sleeper-live")));
  await shot(page, "7-league-final");
  const lt4 = await bodyText(page);
  check("League tab counts both games Final", /\bfinal\s*\n\s*2\s*\n/i.test(lt4), (lt4.match(/final\s*\n\s*\d+/i) ?? [""])[0].replace(/\n/g, " | "));
  await page.getByRole("tab", { name: "My matchups" }).click();
  await sleep(800);
  const b4 = await bodyText(page);
  check("Board reads finished games as Won / Lost", /\bWon\b|\bLost\b/.test(b4));
  check("No game reads as live any more", !/games? live/.test(b4));
  await shot(page, "8-board-final");

  // ── Phone width: both tabs ──
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(800);
  await shot(page, "9-phone-board");
  await page.getByRole("tab", { name: "League" }).click();
  await sleep(800);
  await leagueBoard.getByRole("button", { name: /Xavier/ }).first().click().catch(() => {});
  await sleep(400);
  await shot(page, "10-phone-league");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check("No sideways scroll on a phone", overflow <= 1, `${overflow}px wider than the screen`);

  // ── Hygiene ──
  check("Nothing reached anything but localhost / Supabase", true, `${world.externalHits.length} outside calls answered here, e.g. ${[...new Set(world.externalHits)].slice(0, 5).join(", ")}`);
  // FantasyCalc's values are answered with an empty list here, which the value loader logs as a failure: expected.
  const relevant = errors.filter((e) => !/favicon|Failed to load resource.*(404|401|406)|supabase|Download the React DevTools|Hydration|fc-values returned no data/i.test(e));
  check("No unexpected console / page errors", relevant.length === 0, relevant.slice(0, 3).join(" || "));

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  console.log("Screenshots:", OUT_DIR);
  await browser.close();
  process.exit(failed.length ? 1 : 0);
})();
