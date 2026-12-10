// ============================================================
// One league's player values, source by source (stage V0 of the 2026-12-07
// league values alignment plan). Nothing is written to the database or to
// Sleeper: it measures how far each screen's values sit from the app's own.
// ============================================================
//   npx jiti scripts/model/league-values-check.ts <sleeper user id>
//       [--leagues=<id or part of a name>,…] [--rows=14] [--also=Stroud,McBride]
//       [--directions=<file>]
//
//   --leagues  the leagues to print player by player (default: the three below)
//   --rows     how many of the user's players to list in each
//   --also     players to add to every table, by part of their name
//   --directions  write every league's Direction for the user's team, as the
//              shipped code reads it, to this file as JSON (to hold beside
//              what a browser shows; it names leagues, so keep it out of git)
//
// Since 2026-12-05 the selected league's values are read player by player
// from the model's next-season lines (lib/helpers/scoringValue.ts
// leagueValues). Other screens kept what they had. For every dynasty league
// of the user's this builds, from live data:
//
//   raw      FantasyCalc's values as fetched. Until stage V2 (2026-12-07)
//            another owner's roster on the League page (OppRostersTab read
//            players[id].value) and the owner book
//   flat     the per-position multipliers (lib/helpers/scoring.ts). Until
//            stage V3 (2026-12-07) the share page; until V1 also User Scout,
//            the Danger list and the server sim. Today only leagueValues'
//            fallback when it has no lines
//   share    the share page through buildPublicRoster itself, every team in
//            every league, with the model's lines (what /api/next-season-lines
//            serves it since V3) and without them (the page before V3)
//   app      leagueValues(), the one way a league is priced since V1: the
//            league on screen, the Finder's all-leagues board, User Scout,
//            the Danger list (through getRosterCrunch itself) and the server
//            sim (its before / after: scripts/model/sim-values-check.ts)
//   other    another league's `app` values laid over this league: what the
//            All leagues table and every league's Direction read until V2
//            (the context held only the selected league's values)
//
// The last part (V2) goes through the shipped code: everyLeagueValues and
// myDirectionsByLeague for every league, another owner's roster before and
// after, and the owner book (buildOwnerBook on the account's cached trades)
// on the market's values against each league's own.
//
// and prints how far each sits from `app`, then three leagues player by
// player (the largest TE premium, the plainest scoring, and one the model
// can't price player by player if there is one). The report also goes to
// .model-data/backtest/league-values-check.md (git-ignored: it names leagues).
//
// Reads: the next-season and rest-of-season saves, the shared sim odds and
// the account's cached trades (psql, read-only, SUPABASE_DB_URL in
// .env.local), the app's own
// /api/fc-values and /api/players on production, and Sleeper's public API:
// 1 call for the league list + 3 a league (rosters, traded picks, drafts).
// ============================================================
import fs from "node:fs";
import path from "node:path";
import { everyLeagueValues, leagueValues, type LeagueValues } from "../../lib/helpers/scoringValue";
import { applyScoringMultipliers, computeScoringMultipliers, getLeagueNumQbs, DEFAULT_SCORING } from "../../lib/helpers/scoring";
import { buildPublicRoster } from "../../lib/helpers/publicRoster";
import { getRosterCrunch } from "../../lib/helpers/rosterCrunch";
import { buildLeaguePickPool, extendPickRounds, parseFantasyCalcValues } from "../../lib/helpers/picks";
import { isSkillPosition } from "../../lib/helpers/playerPosition";
import { isDynastyLeague } from "../../lib/helpers/leagueType";
import { getCurrentNflWeek } from "../../lib/helpers/season";
import { getLeaguePositionalBaseline, getRosterPositionalStrength } from "../../lib/helpers/direction/baseline";
import { getRosterDirectionProfile } from "../../lib/helpers/direction/roster";
import { appLeagueDirections, type DirectionOutlook, type SimOdds } from "../../lib/helpers/direction/appDirections";
import { modelLineupSlots } from "../../lib/projections/teamOutlook";
import { nextRowsFromDb, rosRowFromDb, type OutlookDbRow } from "../../lib/projections/outlook";
import { hubSeason } from "../../lib/projections/hubRows";
import { myDirectionsByLeague } from "../../lib/helpers/direction/myDirections";
import { buildOwnerBook, type OwnerBook } from "../../lib/helpers/owners/ownerBook";
import { overviewLeagues, ownerTradesSince, pickValueToday } from "../../lib/helpers/owners/ownerBookInput";
import { ownerTradesFromRows, type OwnerMoveRow } from "../../lib/helpers/owners/ownerMoves";
import type { AugmentedPick, LeagueOverviewEntry, SleeperDraft, SleeperLeague, SleeperPlayer, SleeperRoster, SleeperTradedPick } from "../../lib/types";
import { BACKTEST_DIR, dbUrl, queryJson } from "./history";

const SLEEPER = "https://api.sleeper.app/v1";
const PROD = "https://dynasty-zeus.vercel.app";
const POSITIONS = ["QB", "RB", "WR", "TE"];

const args = process.argv.slice(2);
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const sleeperUserId = args.find((a) => !a.startsWith("--"));
if (!sleeperUserId) {
  console.error("usage: npx jiti scripts/model/league-values-check.ts <sleeper user id> [--leagues=<id or name>,…] [--rows=14] [--also=Stroud,McBride]");
  process.exit(1);
}
const pinned = (flag("leagues") ?? "").split(",").filter(Boolean);
const rowCount = Number(flag("rows") ?? 14);
const directionsOut = flag("directions");
const also = (flag("also") ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

type Vals = Readonly<Record<string, number>>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function sleeper<T>(url: string): Promise<T | null> {
  await sleep(120);
  const res = await fetch(`${SLEEPER}${url}`);
  return res.ok ? ((await res.json()) as T) : null;
}
const int = (x: number) => Math.round(x).toLocaleString("en-US");
const pct = (x: number) => `${x >= 0 ? "+" : "−"}${(Math.abs(x) * 100).toFixed(1)}%`;

interface Lg {
  league: SleeperLeague;
  id: string;
  rosters: SleeperRoster[];
  tradedPicks: SleeperTradedPick[];
  drafts: SleeperDraft[];
  /** The All leagues table's pick pool (useLeagueOverview). */
  picks: AugmentedPick[];
  myRoster: SleeperRoster | null;
  numQbs: number;
  raw: Vals;
  rawRedraft: Vals;
  flat: Vals;
  app: LeagueValues;
  /** Rostered QB / RB / WR / TE the market prices. */
  rostered: string[];
}

/** How far `screen` sits from `app` over these players: (screen − app) ÷ app. */
function gap(ids: readonly string[], screen: Vals, app: Vals) {
  const rows = ids.filter((id) => (app[id] ?? 0) > 0).map((id) => ({ id, d: ((screen[id] ?? 0) - app[id]) / app[id] }));
  const abs = rows.map((r) => Math.abs(r.d)).sort((a, b) => a - b);
  const at = (q: number) => (abs.length ? abs[Math.min(abs.length - 1, Math.floor(q * abs.length))] : 0);
  const worst = rows.reduce<{ id: string; d: number } | null>((m, r) => (!m || Math.abs(r.d) > Math.abs(m.d) ? r : m), null);
  return { n: rows.length, differ: rows.filter((r) => Math.round(screen[r.id] ?? 0) !== Math.round(app[r.id])).length, median: at(0.5), p90: at(0.9), worst };
}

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
  if (!nextRun) throw new Error("no next-season save: every league would read the flat multipliers");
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
    // hooks/useCalcValues.ts parseFcValues
    for (const e of data as { player?: { sleeperId?: string }; value: number }[]) if (e.player?.sleeperId) vals[String(e.player.sleeperId)] = e.value;
    return { data, vals, fetchedAt: res.headers.get("x-fc-fetched-at") };
  };
  const directory = (await (await fetch(`${PROD}/api/players`)).json()) as { players: Record<string, SleeperPlayer>; nflState: { week: number; season: string; season_type: string } | null };
  const players = directory.players;
  if (!players || Object.keys(players).length === 0) throw new Error("/api/players came back empty");
  const week = getCurrentNflWeek(directory.nflState);
  const nflSeason = Number(directory.nflState?.season) || new Date().getFullYear();

  const all = (await sleeper<SleeperLeague[]>(`/user/${sleeperUserId}/leagues/nfl/${nflSeason}`)) ?? [];
  const dynastyLeagues = all.filter(isDynastyLeague);
  const formats = [...new Set(dynastyLeagues.map((l) => getLeagueNumQbs(l)))];
  const fcDynasty = new Map<number, Awaited<ReturnType<typeof fc>>>(), fcRedraft = new Map<number, Awaited<ReturnType<typeof fc>>>();
  for (const n of new Set([...formats, 2])) { fcDynasty.set(n, await fc(n, true)); fcRedraft.set(n, await fc(n, false)); }
  const pickValues = extendPickRounds(parseFantasyCalcValues(fcDynasty.get(2)!.data).pickValues);
  // The player map with the market's value on it (lib/helpers/picks.ts): what p.value reads on a roster screen.
  const valued = new Map<number, Record<string, SleeperPlayer>>();
  for (const [n, f] of fcDynasty) valued.set(n, Object.fromEntries(Object.entries(players).map(([id, p]) => [id, { ...p, value: f.vals[id] }])) as Record<string, SleeperPlayer>);

  say("# League values, source by source", "",
    `Run ${new Date().toISOString()}. Next-season save: ${nextRun.season} week ${nextRun.week}, ${nextRun.taken_at}, ${next.length} players. FantasyCalc (2 QB dynasty) fetched ${fcDynasty.get(2)!.fetchedAt ?? "?"}. NFL week ${week}. ${dynastyLeagues.length} dynasty leagues, QB formats ${formats.join(" / ")}.`, "");

  // ── Every league, every source ──
  const leagues: Lg[] = [];
  for (const league of dynastyLeagues) {
    const id = String(league.league_id);
    const rosters = (await sleeper<SleeperRoster[]>(`/league/${id}/rosters`)) ?? [];
    const tradedPicks = (await sleeper<SleeperTradedPick[]>(`/league/${id}/traded_picks`)) ?? [];
    const drafts = (await sleeper<SleeperDraft[]>(`/league/${id}/drafts`)) ?? [];
    if (rosters.length < 2) continue;
    const numQbs = getLeagueNumQbs(league);
    const raw = fcDynasty.get(numQbs)!.vals, rawRedraft = fcRedraft.get(numQbs)!.vals;
    const scoring = league.scoring_settings;
    const myRoster = rosters.find((r) => String(r.owner_id) === sleeperUserId || (r.co_owners ?? []).map(String).includes(sleeperUserId!)) ?? null;
    leagues.push({
      league, id, rosters, tradedPicks, drafts, myRoster, numQbs, raw, rawRedraft,
      picks: buildLeaguePickPool(rosters, tradedPicks, drafts, "overview", league.season, league.settings?.draft_rounds),
      flat: applyScoringMultipliers(raw as Record<string, number>, computeScoringMultipliers(scoring ?? DEFAULT_SCORING), players),
      // The one call every caller makes (useAppState, allLeagues.ts, useSpyState, RosterCrunchTab, simRun.ts).
      app: leagueValues({ dynasty: raw, redraft: rawRedraft, players, league, rosterCount: rosters.length, next }),
      rostered: [...new Set(rosters.flatMap((r) => r.players ?? []))].filter((pid) => isSkillPosition(players[pid]?.position) && (raw[pid] ?? 0) > 0),
    });
  }

  const roomRanks = (lg: Lg, valueOf: (id: string) => number) => {
    const baseline = getLeaguePositionalBaseline({ rosters: lg.rosters, players, dynastyValueForPlayer: valueOf, positions: POSITIONS });
    return new Map(lg.rosters.map((r) => [Number(r.roster_id), new Map(getRosterPositionalStrength(Number(r.roster_id), baseline).map((s) => [s.pos, s.rank]))]));
  };
  const ranksMoved = (lg: Lg, screen: Vals) => {
    const a = roomRanks(lg, (id) => screen[id] ?? 0), b = roomRanks(lg, (id) => lg.app.dynasty[id] ?? 0);
    let moved = 0;
    for (const [rid, byPos] of a) for (const [pos, rank] of byPos) if (b.get(rid)?.get(pos) !== rank) moved++;
    return moved;
  };
  /** The Danger list as shipped (through getRosterCrunch, on the league's values since V1), the list as it was
   *  before V1 (the flat multipliers), and an independent sort on the app's values to hold the shipped one against. */
  const danger = (lg: Lg) => {
    if (!lg.myRoster) return null;
    const crunch = getRosterCrunch(lg.league, lg.myRoster, lg.rosters, lg.tradedPicks, lg.drafts, valued.get(lg.numQbs)!, lg.app.dynasty);
    const shipped = crunch.danger.map((d) => d.playerId);
    const nameOf = (id: string) => players[id]?.full_name ?? id;
    const order = (v: (id: string) => number) => (lg.myRoster!.players ?? []).filter((id) => isSkillPosition(players[id]?.position))
      .sort((a, b) => v(a) - v(b) || nameOf(a).localeCompare(nameOf(b))).slice(0, shipped.length);
    const onFlat = order((id) => lg.flat[id] ?? 0), onApp = order((id) => lg.app.dynasty[id] ?? 0);
    const onAppValues = shipped.join() === onApp.join() && crunch.danger.every((d) => d.value === (lg.app.dynasty[d.playerId] ?? 0));
    return { shipped, onFlat, mustCut: crunch.mustCut, onAppValues };
  };

  const nonBaseline = (s: Record<string, number> | null | undefined) => {
    if (!s) return "no scoring";
    const part = (k: string, base: number, label: string) => ((s[k] ?? 0) !== base ? `${label} ${s[k] ?? 0}` : "");
    return [part("rec", 1, "rec"), part("bonus_rec_te", 0, "TE+"), part("bonus_rec_rb", 0, "RB+"), part("bonus_rec_wr", 0, "WR+"), (s.pass_td ?? 4) !== 4 ? `pass TD ${s.pass_td}` : "",
      part("rush_att", 0, "carry"), part("pass_cmp", 0, "cmp"), part("rush_fd", 0, "rush 1D"), part("rec_fd", 0, "rec 1D"), (s.pass_int ?? -1) !== -1 ? `INT ${s.pass_int}` : "",
      (s.pass_yd ?? 0.04) !== 0.04 ? `pass yd ${s.pass_yd}` : ""].filter(Boolean).join(", ") || "baseline";
  };
  const name = (id: string) => players[id]?.full_name ?? id;

  say("## Every league: how far each source sits from the app's values", "",
    "Over every rostered QB / RB / WR / TE the market prices. `flat` and `raw` columns: median and largest gap to the app's value. Room ranks: how many of the league's position-room ranks (teams × 4) differ from the app's. Danger: names the flat multipliers put on the user's Danger list (the list before V1) that the list, now on the league's values, doesn't carry.", "",
    "| League | Teams | Scoring vs baseline | Source | flat: median / max | raw: median / max | Room ranks moved: flat / raw | Danger names the flat list had and today's doesn't |", "| --- | --- | --- | --- | --- | --- | --- | --- |");
  const perLeague = new Map<string, { flat: ReturnType<typeof gap>; raw: ReturnType<typeof gap> }>();
  let dangerLeagues = 0, dangerChanged = 0, notOnAppValues = 0;
  for (const lg of leagues) {
    const flat = gap(lg.rostered, lg.flat, lg.app.dynasty), raw = gap(lg.rostered, lg.raw, lg.app.dynasty);
    perLeague.set(lg.id, { flat, raw });
    const worst = (g: ReturnType<typeof gap>) => (g.worst ? `${pct(g.worst.d)} ${name(g.worst.id)}` : "–");
    const d = danger(lg);
    const off = d ? d.onFlat.filter((id) => !d.shipped.includes(id)) : [];
    if (d && d.shipped.length) { dangerLeagues++; if (off.length) dangerChanged++; if (!d.onAppValues) notOnAppValues++; }
    const teams = Number(lg.league.total_rosters) === lg.rosters.length ? String(lg.rosters.length) : `${lg.rosters.length} (total_rosters ${lg.league.total_rosters})`;
    say(`| ${lg.league.name} | ${teams} | ${nonBaseline(lg.league.scoring_settings)} | ${lg.app.source} | ${(flat.median * 100).toFixed(1)}% / ${worst(flat)} | ${(raw.median * 100).toFixed(1)}% / ${worst(raw)} | ${ranksMoved(lg, lg.flat)} / ${ranksMoved(lg, lg.raw)} of ${lg.rosters.length * 4} | ${d ? (d.shipped.length ? `${off.length} of ${d.shipped.length}` : "none listed") : "not my league"} |`);
  }
  const bySource = (s: string) => leagues.filter((l) => l.app.source === s).length;
  say("", `Sources: ${bySource("player")} player by player, ${bySource("position")} flat (the model can't fill the format), ${bySource("raw")} raw (no scoring). Danger list: in ${dangerChanged} of ${dangerLeagues} leagues with a list the flat multipliers named someone today's list doesn't; the shipped list (getRosterCrunch) is the app's values, name for name and number for number, in ${dangerLeagues - notOnAppValues} of ${dangerLeagues}${notOnAppValues ? " (CHECK the ones that aren't)" : ""}.`, "");

  // ── The three leagues, player by player ──
  const te = (l: Lg) => Number(l.league.scoring_settings?.bonus_rec_te) || 0;
  const mine = leagues.filter((l) => l.myRoster);
  let chosen: Lg[];
  let why: string[];
  if (pinned.length) {
    chosen = pinned.map((key) => leagues.find((l) => l.id === key) ?? leagues.find((l) => l.league.name.toLowerCase().includes(key.toLowerCase()))).filter((l): l is Lg => !!l);
    why = chosen.map(() => "pinned");
  } else {
    const tep = [...mine].sort((a, b) => te(b) - te(a))[0];
    const plain = [...mine].filter((l) => l !== tep && l.app.source === "player").sort((a, b) => perLeague.get(a.id)!.raw.median - perLeague.get(b.id)!.raw.median)[0];
    const fallback = mine.find((l) => l.app.source !== "player" && l !== tep && l !== plain);
    const widest = [...mine].filter((l) => l !== tep && l !== plain).sort((a, b) => perLeague.get(b.id)!.flat.median - perLeague.get(a.id)!.flat.median)[0];
    chosen = [tep, plain, fallback ?? widest].filter((l): l is Lg => !!l);
    why = [`the largest TE premium (${te(tep)})`, "the plainest scoring (the app's values nearest the market's)",
      fallback ? `the model can't price it player by player (source: ${fallback.app.source})` : "no league falls back to the flat multipliers, so: the widest gap between flat and the app"];
  }

  chosen.forEach((lg, i) => {
    const others = chosen.filter((o) => o !== lg);
    say(`## ${lg.league.name} (${lg.id}): ${why[i]}`, "",
      `${lg.rosters.length} teams, ${nonBaseline(lg.league.scoring_settings)}; lineup ${modelLineupSlots(lg.league.roster_positions).join(" ")}; values source: ${lg.app.source}.`, "");
    // The share page through its own code, for the user's team.
    if (lg.myRoster) {
      const view = buildPublicRoster({ league: lg.league, rosters: lg.rosters, users: [], tradedPicks: lg.tradedPicks, drafts: lg.drafts, players, fcValues: lg.raw as Record<string, number>, next, rosterId: Number(lg.myRoster.roster_id) });
      const shown = (view?.columns ?? []).flatMap((c) => c.players);
      const appRank = roomRanks(lg, (id) => lg.app.dynasty[id] ?? 0).get(Number(lg.myRoster.roster_id));
      const rawRank = roomRanks(lg, (id) => lg.raw[id] ?? 0).get(Number(lg.myRoster.roster_id));
      const differ = shown.filter((p) => p.value !== (lg.app.dynasty[p.id] ?? 0));
      const far = differ.reduce<{ name: string; share: number; app: number } | null>((m, p) => {
        const app = lg.app.dynasty[p.id] ?? 0;
        return !m || Math.abs(p.value - app) > Math.abs(m.share - m.app) ? { name: p.name, share: p.value, app } : m;
      }, null);
      say(`Share page (buildPublicRoster) for my team: ${differ.length} of ${shown.length} players show a value other than the app's${far ? `; farthest ${far.name} ${int(far.share)} on the link, ${int(far.app)} in the app` : ""}. Priced: ${view?.valueSource ?? "–"} (before V3 the flat multipliers: ${shown.filter((p) => (lg.flat[p.id] ?? 0) !== (lg.app.dynasty[p.id] ?? 0)).length} of ${shown.length} of these showed another number).`,
        `Room ranks for my team, share page / another owner's roster screen (raw) / app: ${(view?.columns ?? []).map((c) => `${c.pos} ${c.rank} / ${rawRank?.get(c.pos)} / ${appRank?.get(c.pos)}`).join(", ")}.`, "");
    }
    const d = danger(lg);
    if (d && d.shipped.length) {
      say(`Danger list (must cut ${d.mustCut}, then 2 more), as shipped (the league's values): ${d.shipped.map(name).join(", ")}.`,
        `Before V1 (the flat multipliers): ${d.onFlat.map(name).join(", ")}.`, "");
    }
    const roster = (lg.myRoster?.players ?? []).filter((id) => isSkillPosition(players[id]?.position) && (lg.raw[id] ?? 0) > 0)
      .sort((a, b) => (lg.app.dynasty[b] ?? 0) - (lg.app.dynasty[a] ?? 0)).slice(0, rowCount);
    const movers = lg.rostered.filter((id) => (lg.raw[id] ?? 0) >= 1500 && !roster.includes(id))
      .sort((a, b) => Math.abs((lg.flat[b] ?? 0) - lg.app.dynasty[b]) / lg.app.dynasty[b] - Math.abs((lg.flat[a] ?? 0) - lg.app.dynasty[a]) / lg.app.dynasty[a]).slice(0, 6);
    say(`| Player | Pos | Raw | Flat | App | Flat vs app | Raw vs app | ${others.map((o) => `With "${o.league.name}" selected`).join(" | ")} |`, `| --- | --- | --- | --- | --- | --- | --- | ${others.map(() => "---").join(" | ")} |`);
    const row = (id: string) => {
      const app = lg.app.dynasty[id] ?? 0, flat = lg.flat[id] ?? 0, raw = lg.raw[id] ?? 0;
      return `| ${name(id)} | ${players[id]?.position} | ${int(raw)} | ${int(flat)} | ${int(app)} | ${app ? pct((flat - app) / app) : "–"} | ${app ? pct((raw - app) / app) : "–"} | ${others.map((o) => { const v = o.app.dynasty[id] ?? 0; return `${int(v)} (${app ? pct((v - app) / app) : "–"})`; }).join(" | ")} |`;
    };
    for (const id of roster) say(row(id));
    say(`| *the league's widest flat-to-app gaps (market 1,500+)* | | | | | | | ${others.map(() => "").join(" | ")} |`);
    for (const id of movers) say(row(id));
    const named = Object.keys(lg.raw).filter((id) => !roster.includes(id) && !movers.includes(id) && also.some((part) => (players[id]?.full_name ?? "").toLowerCase().includes(part)));
    if (named.length) say(`| *asked for (--also)* | | | | | | | ${others.map(() => "").join(" | ")} |`, ...named.map(row));
    say("");
  });

  // ── V3: the share page, every team in every league ──
  // buildPublicRoster for every roster, with the lines the page now reads and without them (the page before V3, and
  // today's page when the lines can't be read), against the app's values and the room ranks worked out on them.
  {
    const tally = () => ({ players: 0, differ: 0, rooms: 0, ranks: 0, totals: 0, leagues: 0, far: null as { name: string; league: string; share: number; app: number } | null });
    const now = tally(), before = tally();
    let teams = 0, notPlayer = 0;
    for (const lg of leagues) {
      const appRanks = roomRanks(lg, (id) => lg.app.dynasty[id] ?? 0);
      const hit = { now: false, before: false };
      for (const r of lg.rosters) {
        teams++;
        const rosterId = Number(r.roster_id);
        const build = (lines: typeof next | null) => buildPublicRoster({ league: lg.league, rosters: lg.rosters, users: [], tradedPicks: lg.tradedPicks, drafts: lg.drafts, players, fcValues: lg.raw as Record<string, number>, next: lines, rosterId });
        const views = [[build(next), now, "now"], [build(null), before, "before"]] as const;
        if (views[0][0]?.valueSource !== "player") notPlayer++;
        for (const [view, t, key] of views) {
          for (const c of view?.columns ?? []) {
            t.rooms++;
            if (c.rank !== appRanks.get(rosterId)?.get(c.pos)) { t.ranks++; hit[key] = true; }
            if (c.totalValue !== c.players.reduce((sum, p) => sum + (lg.app.dynasty[p.id] ?? 0), 0)) t.totals++;
            for (const p of c.players) {
              t.players++;
              const app = lg.app.dynasty[p.id] ?? 0;
              if (p.value === app) continue;
              t.differ++; hit[key] = true;
              if (!t.far || Math.abs(p.value - app) > Math.abs(t.far.share - t.far.app)) t.far = { name: p.name, league: lg.league.name, share: p.value, app };
            }
          }
        }
      }
      if (hit.now) now.leagues++;
      if (hit.before) before.leagues++;
    }
    const line = (label: string, t: ReturnType<typeof tally>) => `| ${label} | ${int(t.differ)} of ${int(t.players)} | ${int(t.ranks)} of ${int(t.rooms)} | ${int(t.totals)} of ${int(t.rooms)} | ${t.leagues} of ${leagues.length} | ${t.far ? `${t.far.name} in ${t.far.league}: ${int(t.far.share)} on the link, ${int(t.far.app)} in the app` : "–"} |`;
    say("## V3: the share page against the app, every team in every league", "",
      `buildPublicRoster for all ${int(teams)} teams of ${leagues.length} leagues: each player's value, each room's total and each room's rank against the app's values for the league (leagueValues, the League page's) and the room ranks worked out on them. "With the lines" is the page since V3 (it reads the model's next-season lines from /api/next-season-lines); "without" is the page before V3, and today's page when the lines can't be read.`, "",
      "| The share page | Players at another value than the app's | Room ranks other than the app's | Room totals other than the app's | Leagues with any difference | Farthest |", "| --- | --- | --- | --- | --- | --- |",
      line("With the lines (V3)", now), line("Without (before V3)", before), "",
      `Teams the page priced player by player with the lines: ${int(teams - notPlayer)} of ${int(teams)}.`, "");
  }

  // ── D: the selected league's values read for every league ──
  const inList = leagues.map((l) => `'${l.id}'`).join(",");
  const history = leagues.length ? q<{ league_id: string; roster_id: number; week: number; playoff_odds: number; title_odds: number; avg_finish: number; computed_at: string }>(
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
  /** The user's team in a league on a given set of values: the All leagues table's profile (OverviewTab) and the
   *  rebuilt Direction (myDirectionsByLeague, before the user's own lane call, which is laid over either way). */
  const read = (lg: Lg, dynasty: Vals, redraft: Vals) => {
    const rosterId = Number(lg.myRoster!.roster_id);
    const valuedPlayers = valued.get(lg.numQbs)!;
    const dynastyValue = (id: string) => dynasty[id] ?? valuedPlayers[id]?.value ?? 0;
    const profile = getRosterDirectionProfile({ rosterId, rosters: lg.rosters, ownedPicks: lg.picks, players: valuedPlayers, pickValues, redraftValues: redraft as Record<string, number>, dynastyValueForPlayer: dynastyValue });
    const sim = shared[lg.id] && lg.rosters.every((r) => shared[lg.id].odds.has(Number(r.roster_id))) ? shared[lg.id] : null;
    const team = appLeagueDirections({ league: lg.league, rosters: lg.rosters, picks: lg.picks, players: valuedPlayers, outlook, week, season: nflSeason, sim, dynastyValue, redraftValues: redraft, pickValues })?.teams.get(rosterId) ?? null;
    return {
      table: profile ? `${profile.bucket}, dynasty ${profile.dynRank}, redraft ${profile.redRank}, rooms ${profile.positionRanks.map((p) => `${p.pos} ${p.rank}`).join(" ")}` : "–",
      bucket: profile?.bucket ?? "–", dynRank: profile?.dynRank ?? 0, redRank: profile?.redRank ?? 0,
      direction: team ? `${team.label} / ${team.lane}` : "–", marketRank: team?.marketRank ?? 0,
      text: team ? [team.headline, ...team.actions, ...team.why].join(" | ") : "–", hasSim: !!sim,
    };
  };
  say("## D: one league's values read for every league", "",
    "The All leagues table (OverviewTab) and every league's Direction (useMyLeagueDirections: Home's league tiles, the table's Direction, the To-Do list and its rules) take `leagueAdjustedFcValues` from the context, which holds the SELECTED league's values. Below: the user's team in every other league, read on that league's own values against the selected league's, for each of the leagues above as the selected one and for no league selected (raw).", "",
    "Two reads. The old profile (getRosterDirectionProfile: bucket, dynasty and redraft rank, room ranks): the All leagues table builds it for every league but shows only its standings and max-PF ranks, which no value moves, and sorts ties by its dynasty rank. The rebuilt Direction (appLeagueDirections): its label and lane are what the screens show; the market rank is inside its \"why\" text.", "",
    "| Selected league | Leagues read | Old profile differs (any field) | Bucket | Dynasty rank (the table's last sort tiebreak) | Redraft rank | Direction label or lane differs | Direction's text differs | Market rank differs |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  const own = new Map(mine.map((lg) => [lg.id, read(lg, lg.app.dynasty, lg.app.redraft)]));
  const detail: string[] = [];
  const selections: Array<{ label: string; of: (lg: Lg) => { dynasty: Vals; redraft: Vals } | null }> = [
    ...chosen.map((sel) => ({ label: sel.league.name, of: (lg: Lg) => (lg === sel ? null : { dynasty: sel.app.dynasty, redraft: sel.app.redraft }) })),
    { label: "(none: raw)", of: () => ({ dynasty: fcDynasty.get(2)!.vals, redraft: fcRedraft.get(2)!.vals }) },
  ];
  for (const sel of selections) {
    let n = 0, table = 0, bucket = 0, dyn = 0, red = 0, dir = 0, text = 0, market = 0;
    for (const lg of mine) {
      const used = sel.of(lg);
      if (!used) continue;
      const a = own.get(lg.id)!, b = read(lg, used.dynasty, used.redraft);
      n++;
      if (a.table !== b.table) table++;
      if (a.bucket !== b.bucket) bucket++;
      if (a.dynRank !== b.dynRank) dyn++;
      if (a.redRank !== b.redRank) red++;
      if (a.direction !== b.direction) dir++;
      if (a.text !== b.text) text++;
      if (a.marketRank !== b.marketRank) market++;
      if (a.bucket !== b.bucket || a.direction !== b.direction) detail.push(`- Selected **${sel.label}**, reading **${lg.league.name}**: own values ${a.table}; Direction ${a.direction}. Selected league's values ${b.table}; Direction ${b.direction}.`);
    }
    say(`| ${sel.label} | ${n} | ${table} | ${bucket} | ${dyn} | ${red} | ${dir} | ${text} | ${market} |`);
  }
  say("", `Shared sim odds covered every roster in ${[...own.values()].filter((o) => o.hasSim).length} of ${own.size} leagues (the rest read on lineup strength alone, as the app does without a saved run).`,
    "", "### Where the old profile's bucket or the Direction's label or lane changes", "", ...(detail.length ? detail : ["None."]), "");

  // ── V2 (2026-12-07): the shipped code, each league on its own values ──
  say("## V2: each league on its own values, through the shipped code", "");

  // Every league priced at once, as useAppState does for ValuesContext's valuesByLeague: from one QB format's maps.
  const market2 = fcDynasty.get(2)!.vals, redraft2 = fcRedraft.get(2)!.vals;
  const overviewData = Object.fromEntries(leagues.map((lg) => [lg.id, { league: lg.league, rosters: lg.rosters, picks: lg.picks, userMap: {}, tradedPicks: lg.tradedPicks, drafts: lg.drafts }])) as unknown as Record<string, LeagueOverviewEntry>;
  const byLeague = everyLeagueValues({ dynasty: market2, redraft: redraft2, players, leagues: overviewData, next });
  const sameAsApp = leagues.filter((lg) => lg.rostered.every((id) => byLeague[lg.id].dynasty[id] === lg.app.dynasty[id] && (byLeague[lg.id].redraft[id] ?? 0) === (lg.app.redraft[id] ?? 0)));
  const otherFormat = leagues.filter((lg) => lg.numQbs !== 2);
  say(`**valuesByLeague** (everyLeagueValues): a league's values there equal the league's own page (\`app\`) for every rostered player in ${sameAsApp.length} of ${leagues.length} leagues. Leagues on another QB format than the maps it is priced from: ${otherFormat.length}${otherFormat.length ? ` (${otherFormat.map((l) => l.league.name).join(", ")}: they are priced from the selected league's format, as on the Finder's all-leagues board)` : ""}.`, "");

  // Every league's Direction through myDirectionsByLeague itself (Home's tiles, the All leagues table, To-Do).
  const myRosterIdByLeague = Object.fromEntries(mine.map((lg) => [lg.id, Number(lg.myRoster!.roster_id)]));
  const shipped = myDirectionsByLeague({
    leagueOverviewData: overviewData, myRosterIdByLeague, committedSimsByLeague: {}, leagueSimCache: {}, shared, outlook, week, season: nflSeason,
    players: valued.get(2)!, pickFcValues: pickValues, valuesByLeague: byLeague, directionLanes: {},
  });
  // --directions: the same reads whole (label, lane, ranks, every line of the text), to diff against the titles of
  // the All leagues table in a browser.
  if (directionsOut) fs.writeFileSync(directionsOut, JSON.stringify(Object.fromEntries(mine.map((lg) => [lg.id, { league: lg.league.name, ...shipped[lg.id] }]))));
  let dirSame = 0, dirRead = 0;
  const dirOff: string[] = [];
  for (const lg of mine) {
    const team = shipped[lg.id];
    if (!team) continue;
    dirRead++;
    const a = own.get(lg.id)!;
    const text = [team.headline, ...team.actions, ...team.why].join(" | ");
    if (`${team.label} / ${team.lane}` === a.direction && text === a.text && team.marketRank === a.marketRank) dirSame++;
    else dirOff.push(lg.league.name);
  }
  say(`**Every league's Direction** (myDirectionsByLeague, handed valuesByLeague): the user's team reads as it does on the league's own values (label, lane, market rank and every line of its text) in ${dirSame} of ${dirRead} leagues${dirOff.length ? ` (CHECK: ${dirOff.join(", ")})` : ""}. What it read before, with one league's values laid over the rest, is the table above.`, "");

  // What the All leagues table and Home's tiles should show for each league, to hold beside a browser. The app also
  // reads the account's own saved runs and lane calls, which this script doesn't have (shared odds only).
  say("| League | Direction | Lane | Market rank | Rank two seasons out | Playoff odds read |", "| --- | --- | --- | --- | --- | --- |");
  for (const lg of mine) {
    const team = shipped[lg.id];
    if (team) say(`| ${lg.league.name} | ${team.label} | ${team.lane} | ${team.marketRank} | ${team.years[2].rank} | ${team.playoffOdds == null ? "none" : `${team.playoffOdds.toFixed(1)}%`} |`);
  }
  say("");

  // Another owner's roster (OppRostersTab): the number beside each player, the order inside a room, each room's rank.
  let shownPlayers = 0, numberMoved = 0, roomsRead = 0, roomOrderMoved = 0, roomRankMoved = 0, leaguesMoved = 0;
  let farthest: { name: string; league: string; raw: number; app: number } | null = null;
  for (const lg of leagues) {
    const myId = lg.myRoster ? Number(lg.myRoster.roster_id) : null;
    const before = roomRanks(lg, (id) => lg.raw[id] ?? 0), after = roomRanks(lg, (id) => lg.app.dynasty[id] ?? 0);
    let moved = false;
    for (const r of lg.rosters) {
      if (Number(r.roster_id) === myId) continue;
      for (const pos of POSITIONS) {
        const room = (r.players ?? []).filter((id) => players[id]?.position === pos && (lg.raw[id] ?? 0) > 0);
        if (!room.length) continue;
        roomsRead++;
        const order = (v: Vals) => [...room].sort((a, b) => (v[b] ?? 0) - (v[a] ?? 0) || a.localeCompare(b)).join();
        if (order(lg.raw) !== order(lg.app.dynasty)) { roomOrderMoved++; moved = true; }
        if (before.get(Number(r.roster_id))?.get(pos) !== after.get(Number(r.roster_id))?.get(pos)) { roomRankMoved++; moved = true; }
        for (const id of room) {
          shownPlayers++;
          const raw = lg.raw[id] ?? 0, app = lg.app.dynasty[id] ?? 0;
          if (Math.round(raw) !== Math.round(app)) { numberMoved++; moved = true; }
          if (!farthest || Math.abs(app - raw) > Math.abs(farthest.app - farthest.raw)) farthest = { name: name(id), league: lg.league.name, raw, app };
        }
      }
    }
    if (moved) leaguesMoved++;
  }
  say(`**Another owner's roster** (the market's value before, the league's now), every other team in every league: ${int(numberMoved)} of ${int(shownPlayers)} players show another number; the order inside a room changes in ${int(roomOrderMoved)} of ${int(roomsRead)} rooms and the room's rank in ${int(roomRankMoved)}; something changes in ${leaguesMoved} of ${leagues.length} leagues${farthest ? `. Farthest: ${farthest.name} in ${farthest.league}, ${int(farthest.raw)} before, ${int(farthest.app)} now` : ""}.`, "");

  // The owner book: the account's cached trades, on the market's values for everything against each league's own.
  // More than one account can be linked to a Sleeper id (the visual QA account is linked to the user's): the one
  // with the most cached trades is read, so two runs read the same account.
  const link = q<{ user_id: string }>(`select coalesce(json_agg(r), '[]') from (select l.user_id from user_sleeper_links l where l.sleeper_user_id = '${sleeperUserId!.replace(/[^0-9A-Za-z_]/g, "")}' order by (select count(*) from league_transactions_cache c where c.user_id = l.user_id and c.payload->>'type' = 'trade') desc, l.user_id limit 1) r`)[0];
  if (!link || !mine.length) {
    say("**The owner book**: no account linked to this Sleeper id (or no league of the user's): not measured.", "");
  } else {
    const now = Date.now();
    const rows = q<OwnerMoveRow>(`select coalesce(json_agg(r), '[]') from (select transaction_id, league_id, created, payload->'status_updated' as updated, payload->'roster_ids' as rosters, payload->'adds' as adds, payload->'drops' as drops, payload->'draft_picks' as picks, payload->>'creator' as creator, payload->>'status' as status, payload->>'type' as type from league_transactions_cache where user_id = '${link.user_id}' and payload->>'type' = 'trade' and league_id in (${inList}) and created >= ${ownerTradesSince(now)} order by transaction_id) r`);
    const trades = ownerTradesFromRows(rows);
    const bookLeagues = overviewLeagues(overviewData);
    const teamsOf = new Map(bookLeagues.map((l) => [l.leagueId, l.rosters.length]));
    const odds = (leagueId: string, rosterId: number) => shared[leagueId]?.odds.get(rosterId)?.playoff ?? null;
    const base = {
      leagues: bookLeagues, trades, now, players: valued.get(2)!, values: market2 as Record<string, number>, odds, myOwnerId: sleeperUserId,
      detailLeagues: new Set(mine.map((l) => l.id)),
      pickValue: (pick: Parameters<typeof pickValueToday>[1], leagueId: string) => pickValueToday(pickValues, pick, teamsOf.get(leagueId) ?? 12),
    };
    const onMarket = buildOwnerBook(base);
    const onLeague = buildOwnerBook({ ...base, leagueValues: Object.fromEntries(leagues.map((lg) => [lg.id, byLeague[lg.id].dynasty])) });
    // The Owners panel's own lists (page/OwnersSection.tsx): hard to pry (its first six), most likely to move (the
    // five likeliest of the twenty most valuable that aren't hard to pry).
    const lists = (book: OwnerBook, leagueId: string, rosterId: number) => {
      const team = book.team(leagueId, rosterId)!;
      const likely = [...team.players.values()].filter((m) => !m.hard).sort((a, b) => b.value - a.value).slice(0, 20).sort((a, b) => b.chance - a.chance).slice(0, 5);
      return { team, hard: team.hardToPry.slice(0, 6).map((m) => m.id), likely: likely.map((m) => m.id) };
    };
    let teams = 0, hardSame = 0, hardNames = 0, hardNamesMoved = 0, likelySame = 0, likelyNames = 0, likelyNamesMoved = 0, chances = 0, chanceSum = 0, chanceMax = 0;
    let sides = 0, letterMoved = 0, bandMoved = 0;
    const band = (g: string) => (g === "A" || g === "B" ? "ahead" : g === "C" ? "even" : "behind");
    for (const lg of mine) {
      for (const r of lg.rosters) {
        const rid = Number(r.roster_id);
        const a = lists(onMarket, lg.id, rid), b = lists(onLeague, lg.id, rid);
        if (!a.team.mine) {
          teams++;
          if (a.hard.join() === b.hard.join()) hardSame++;
          hardNames += b.hard.length; hardNamesMoved += b.hard.filter((id) => !a.hard.includes(id)).length;
          if (a.likely.join() === b.likely.join()) likelySame++;
          likelyNames += b.likely.length; likelyNamesMoved += b.likely.filter((id) => !a.likely.includes(id)).length;
          for (const [id, m] of b.team.players) {
            const before = a.team.players.get(id);
            if (!before) continue;
            const d = Math.abs(m.chance - before.chance) * 100;
            chances++; chanceSum += d; chanceMax = Math.max(chanceMax, d);
          }
        }
        const after = new Map(b.team.results.trades.map((t) => [`${t.at}|${t.otherRosterId}`, t.grade]));
        for (const t of a.team.results.trades) {
          const g = after.get(`${t.at}|${t.otherRosterId}`);
          if (!g) continue;
          sides++;
          if (g !== t.grade) letterMoved++;
          if (band(g) !== band(t.grade)) bandMoved++;
        }
      }
    }
    say(`**The owner book** (buildOwnerBook on ${int(trades.length)} cached trades in this season's leagues; a trade kept under a league's earlier season id is left out here, the same on both sides), every league of the user's read as the league on screen, the market's values against each league's own:`,
      `- Hard to pry (the panel's six names): the same list for ${hardSame} of ${teams} other owners' teams; ${hardNamesMoved} of ${hardNames} names are new.`,
      `- Most likely to move (the panel's five): the same list, in the same order, for ${likelySame} of ${teams} teams; ${likelyNamesMoved} of ${likelyNames} names are new.`,
      `- A player's chance to move in 60 days: ${chances ? (chanceSum / chances).toFixed(2) : "0"} points different on average, ${chanceMax.toFixed(1)} at most, over ${int(chances)} players.`,
      `- How a trade turned out: ${letterMoved} of ${sides} graded sides change letter, ${bandMoved} change between ahead, even and behind.`, "");
  }

  fs.mkdirSync(BACKTEST_DIR, { recursive: true });
  const report = path.join(BACKTEST_DIR, "league-values-check.md");
  fs.writeFileSync(report, lines.join("\n") + "\n");
  console.log(`report: ${report}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
