// ============================================================
// The Sunday lineup-holes push, dry run (stage W9 of the 2026-12-12
// competitor sweep). Nothing is sent, nothing is written.
// ============================================================
//   npx jiti scripts/model/lineup-holes-dry-run.ts [sleeper user id]
//
// Runs the cron's own read (lib/server/lineupHoles.ts) for every account with
// a device that turned alerts on (or the one Sleeper user given) and prints,
// league by league, its holes, why it would be left out, and the push it
// would send now, marked new when push_sent doesn't hold every one of its
// holes yet. The cron's `?dry=1` answers the same from the server; this
// needs no cron secret.
//
// Reads: push_subscriptions, user_sleeper_links, user_settings,
// lineup_availability_overrides and push_sent (psql, read-only,
// SUPABASE_DB_URL in .env.local), the app's /api/fc-values on production,
// Sleeper's public API (state, the player map, each account's league list
// and 2 calls a league) and ESPN's scoreboard and injury report. The report
// also goes to .model-data/backtest/lineup-holes-dry-run.md (git-ignored: it
// names leagues).
// ============================================================
import fs from "node:fs";
import path from "node:path";
import { accountLineupHoles, loadLineupHolesWeek, type HolesFetch } from "../../lib/server/lineupHoles";
import { LINEUP_HOLE_KIND } from "../../lib/helpers/lineupHolesPush";
import { normalizeSettings } from "../../lib/settings/appSettings";
import type { LineupAvailabilityOverride } from "../../lib/types";
import { BACKTEST_DIR, dbUrl, queryJson } from "./history";

const PROD = "https://dynasty-zeus.vercel.app";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sleeper: HolesFetch = async <T,>(url: string) => {
  await sleep(120);
  const res = await fetch(url);
  return res.ok ? ((await res.json()) as T) : null;
};
const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;

async function main() {
  const only = process.argv.slice(2).find((a) => !a.startsWith("--"));
  if (only && !/^\d{1,25}$/.test(only)) throw new Error("the argument is a Sleeper user id");
  const url = dbUrl();
  const q = <T,>(sql: string) => queryJson<T>(url, sql);
  const lines: string[] = [];
  const say = (...text: string[]) => { for (const t of text) { lines.push(t); console.log(t); } };

  const accounts = q<{ user_id: string; sleeper_user_id: string; devices: number }>(only
    ? `select coalesce(json_agg(r), '[]') from (select l.user_id, l.sleeper_user_id, (select count(*) from push_subscriptions s where s.user_id = l.user_id) as devices from user_sleeper_links l where l.sleeper_user_id = ${quote(only)}) r`
    : `select coalesce(json_agg(r), '[]') from (select l.user_id, l.sleeper_user_id, count(s.id) as devices from push_subscriptions s join user_sleeper_links l on l.user_id = s.user_id group by l.user_id, l.sleeper_user_id) r`);
  say("# Sunday lineup holes, dry run", "", `Run ${new Date().toISOString()}. ${accounts.length} account(s)${only ? "" : " with a device that turned alerts on"}.`);
  if (!accounts.length) return;

  const read = await loadLineupHolesWeek(sleeper);
  if (!read.ok) { say("", `Nothing read: ${read.why}.`); return; }
  const week = read.week;
  say(`NFL ${week.season} week ${week.week}. ESPN's injury report ${week.injuriesFresh ? `read (${week.injuries.length} rows)` : "UNREAD: Sleeper's statuses only"}; scoreboard ${Object.keys(week.scheduleByTeam).length} teams.`);
  const states = new Map<string, number>();
  for (const g of Object.values(week.scheduleByTeam)) states.set(g.state, (states.get(g.state) ?? 0) + 1);
  say(`Games by team now: ${[...states].map(([s, n]) => `${s} ${n}`).join(", ")}.`, "");

  const fcRes = await fetch(`${PROD}/api/fc-values?numQbs=2&isDynasty=false`);
  const redraft: Record<string, number> = {};
  if (fcRes.ok) {
    for (const e of (await fcRes.json()) as { player?: { sleeperId?: string; position?: string }; value?: number }[]) {
      if (e.player?.sleeperId && typeof e.value === "number" && e.player.position !== "PICK") redraft[String(e.player.sleeperId)] = e.value;
    }
  }

  for (const acct of accounts) {
    say(`## Account ${acct.user_id.slice(0, 8)} (Sleeper ${acct.sleeper_user_id}, ${acct.devices} device(s))`, "");
    const settingsRow = q<{ settings: unknown }>(`select coalesce(json_agg(r), '[]') from (select settings from user_settings where user_id = ${quote(acct.user_id)}) r`)[0];
    const settings = normalizeSettings(settingsRow?.settings ?? null);
    if (settings.todoKindsOff.includes("emptySlot")) { say("Empty starting slots switched off on Settings: no push.", ""); continue; }
    const tanking = new Set(settings.todoTanking?.leagues ?? []);
    say(settings.todoTanking
      ? `Tanking leagues as the To-Do last saved them (${settings.todoTanking.at}): ${settings.todoTanking.leagues.length}.`
      : "No tanking set saved yet (the app saves it once it is opened on this version): no league is left out as tanking.");
    const overrideRows = q<{ player_id: string; availability: LineupAvailabilityOverride }>(
      `select coalesce(json_agg(r), '[]') from (select player_id, availability from lineup_availability_overrides where user_id = ${quote(acct.user_id)} and season = ${Number(week.season)} and week = ${week.week}) r`);
    const overrides: Record<string, LineupAvailabilityOverride> = {};
    for (const r of overrideRows) overrides[String(r.player_id)] = r.availability;
    const held = new Set(q<{ ref: string }>(`select coalesce(json_agg(r), '[]') from (select ref from push_sent where user_id = ${quote(acct.user_id)} and kind = ${quote(LINEUP_HOLE_KIND)}) r`).map((r) => r.ref));
    say(`Out / In calls this week: ${overrideRows.length}. Holes already pushed: ${held.size}.`, "");

    const t0 = Date.now();
    const account = await accountLineupHoles({
      sleeper, week, sleeperUserId: acct.sleeper_user_id, overrides, tanking, scoreFn: (id) => redraft[id] ?? 0, losersBracket: settings,
      archived: new Set(settings.archivedLeagues),
    });
    if (account.listFailed) { say("League list unread."); continue; }
    const withHoles = account.leagues.filter((l) => l.emptySlots.length);
    const wouldSend = withHoles.filter((l) => !l.skip && l.refs.some((r) => !held.has(r)));
    say(`${account.leagues.length} in-season leagues with a team (${account.unread} unread), ${withHoles.length} with a hole, ${wouldSend.length} push(es) now. ${((Date.now() - t0) / 1000).toFixed(1)} s.`, "");
    say("| League | Holes | Left out | Push now |", "|---|---|---|---|");
    for (const l of account.leagues) {
      const isNew = l.refs.some((r) => !held.has(r));
      const push = !l.push ? "" : l.skip ? "(none)" : isNew ? `**${l.push.title}**: ${l.push.body}` : "(already pushed)";
      say(`| ${l.leagueName.replace(/\|/g, "/")} | ${l.emptySlots.length || ""} | ${l.skip ?? ""} | ${push} |`);
    }
    say("");
  }

  fs.mkdirSync(BACKTEST_DIR, { recursive: true });
  const file = path.join(BACKTEST_DIR, "lineup-holes-dry-run.md");
  fs.writeFileSync(file, lines.join("\n") + "\n");
  console.log(`\nWritten to ${file}`);
}

main().catch((err) => { console.error(err); process.exit(1); });
