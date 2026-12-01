// ============================================================
// Offline: the owner profiles through the app's own code (stage 22 of the
// 2026-11-30 Finder rework plan). Builds lib/helpers/owners/ownerBook.ts's
// book on every league the app follows, as it stood on past dates (rosters,
// trades, market values and odds of that day), and checks what it said
// against the next 60 days:
//
//   • hard to pry: did the flagged players stay put?
//   • appetite: did the owners it rated busy trade more?
//   • the user's offers: the record and the asks the log gives
//   • grades and asks today, and how long a book takes to build
//
// Writes .model-data/backtest/owners-measure-2026.md (git-ignored).
//   npx jiti scripts/model/owners-measure.ts
// Needs stage 19's download and FantasyCalc's history.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { BACKTEST_DIR } from "./history";
import { loadLeagues, loadPlayers, loadOddsLookup, loadTransactions, loadOffers, Market, txTime, ageAt, SEASON } from "./finderData";
import type { LeagueHistory, Tx } from "./finderData";
import { buildOwnerBook, type OwnerBookInput, type OwnerLeagueInput, type OwnerTrade, type ActivityGrade } from "../../lib/helpers/owners/ownerBook";
import type { TradeAttempt } from "../../lib/types";

const DAY = 86_400_000;
const OUT_MD = path.join(BACKTEST_DIR, "owners-measure-2026.md");
const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const quantile = (xs: readonly number[], p: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const i = p * (s.length - 1), lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
};
const pct = (x: number, d = 1) => (Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : "–");
const num = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : "–");
const table = (headers: string[], rows: Array<Array<string | number>>): string[] => [
  `| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`),
];

const t0 = Date.now();
const market = new Market();
const directory = loadPlayers();
const leagues = loadLeagues();
const oddsOf = loadOddsLookup();
const offers = loadOffers();
const txByLeague = loadTransactions();
const out: string[] = [];
const say = (...lines: string[]) => { out.push(...lines); };

const allTrades: OwnerTrade[] = [];
let dataEnd = 0;
for (const [id, list] of txByLeague) {
  for (const t of list as Tx[]) {
    dataEnd = Math.max(dataEnd, txTime(t));
    if (t.type !== "trade") continue;
    allTrades.push({
      leagueId: id, at: txTime(t), rosters: (t.roster_ids ?? []).map(Number), adds: t.adds ?? {}, drops: t.drops ?? {},
      picks: (t.draft_picks ?? []).map((p) => ({ ...p, season: String(p.season) })), creator: t.creator ?? null,
    });
  }
}

const startupEnd = (lg: LeagueHistory) => {
  let end = 0;
  for (const d of lg.file.drafts) if ((d.settings?.rounds ?? 0) > 6) end = Math.max(end, Number(d.last_picked ?? d.start_time ?? 0));
  return end;
};

/** The app's league inputs as they stood on a date. */
function leaguesAt(at: number): OwnerLeagueInput[] {
  return [...leagues.values()].map((lg) => {
    const rosters = lg.rostersAt(at);
    return {
      leagueId: lg.id, name: lg.file.league.name, startupEnd: startupEnd(lg),
      rosters: lg.file.rosters.map((r) => ({ rosterId: Number(r.roster_id), ownerId: r.owner_id, coOwners: r.co_owners ?? null, players: [...(rosters.get(Number(r.roster_id)) ?? [])] })),
      names: Object.fromEntries(lg.file.users.map((u) => [u.user_id, u.display_name])),
    };
  });
}
function playersAt(at: number): OwnerBookInput["players"] {
  const outP: OwnerBookInput["players"] = {};
  for (const [id, p] of Object.entries(directory)) outP[id] = { position: p.position, age: ageAt(p, at), years_exp: p.years_exp };
  return outP;
}
function valuesAt(at: number, ids: Iterable<string>): Record<string, number> {
  const v: Record<string, number> = {};
  for (const id of ids) { const x = market.dyn(id, at); if (x > 0) v[id] = x; }
  return v;
}

// The user: the owner whose rosters held what the user offered (as fit-owners.ts).
let userId: string | null = null;
{
  const votes = new Map<string, number>();
  for (const o of offers) {
    const lg = leagues.get(o.league_id);
    if (!lg) continue;
    const rosters = lg.rostersAt(Date.parse(o.attempted_at));
    for (const p of o.give_players) for (const [rid, set] of rosters) {
      if (rid === o.partner_roster_id || !set.has(p.player_id)) continue;
      const owner = lg.ownerId(rid);
      if (owner) votes.set(owner, (votes.get(owner) ?? 0) + 1);
    }
  }
  userId = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}
const attemptsAll: TradeAttempt[] = offers.map((o) => ({
  id: o.id, user_id: "", league_id: o.league_id, partner_roster_id: o.partner_roster_id, partner_name: o.partner_name,
  give_players: o.give_players, give_picks: o.give_picks, receive_players: o.receive_players, receive_picks: o.receive_picks,
  source: o.source as TradeAttempt["source"], initiated_by: o.initiated_by, status: o.status as TradeAttempt["status"],
  counter_details: null, attempted_at: o.attempted_at, resolved_at: null,
}));

say(`# Owner profiles through the app's code (${new Date().toISOString().slice(0, 10)})`, "",
  `${leagues.size} leagues, ${allTrades.length} trades. Each book is built with the rosters, trades (only those before the date), market values and odds of its date.`, "");

// ── Back-check: books on past dates against the next 60 days ─
{
  const dates = [Date.UTC(SEASON, 7, 1), Date.UTC(SEASON, 8, 1), Date.UTC(SEASON, 9, 1)].filter((d) => d + 60 * DAY <= dataEnd);
  let hardN = 0, hardMoved = 0, topN = 0, topMoved = 0;
  const appRows: Array<{ app: number; exp: number; made: number }> = [];
  const buildMs: number[] = [];
  for (const D of dates) {
    const lgs = leaguesAt(D);
    const ids = new Set(lgs.flatMap((l) => l.rosters.flatMap((r) => r.players)));
    const t1 = Date.now();
    const book = buildOwnerBook({
      leagues: lgs, trades: allTrades.filter((t) => t.at < D), now: D, players: playersAt(D), values: valuesAt(D, ids),
      odds: (lid, rid) => oddsOf(lid, rid, D)?.playoff ?? null, myOwnerId: userId,
    });
    buildMs.push(Date.now() - t1);
    const ahead = allTrades.filter((t) => t.at >= D && t.at < D + 60 * DAY);
    for (const team of book.teams()) {
      const left = new Set<string>();
      let made = 0;
      for (const t of ahead) {
        if (t.leagueId !== team.leagueId || !t.rosters.includes(team.rosterId)) continue;
        made++;
        for (const [pid, from] of Object.entries(t.drops)) if (Number(from) === team.rosterId) left.add(pid);
      }
      if (startupEnd(leagues.get(team.leagueId)!) < D - 30 * DAY) appRows.push({ app: team.appetite, exp: team.expected60, made });
      const top = [...team.players.values()].sort((a, b) => b.value - a.value).slice(0, 15);
      for (const m of top) {
        if (m.hard) { hardN++; if (left.has(m.id)) hardMoved++; }
        else { topN++; if (left.has(m.id)) topMoved++; }
      }
    }
  }
  const byApp: Array<Array<string | number>> = [];
  const sorted = [...appRows].sort((a, b) => a.exp - b.exp);
  for (let q = 0; q < 5; q++) {
    const part = sorted.slice(Math.floor((q * sorted.length) / 5), Math.floor(((q + 1) * sorted.length) / 5));
    byApp.push([`${q + 1}`, num(mean(part.map((r) => r.app))), num(mean(part.map((r) => r.exp))), num(mean(part.map((r) => r.made))), pct(mean(part.map((r) => (r.made > 0 ? 1 : 0))))]);
  }
  say("## Back-check (books on Aug 1, Sep 1, Oct 1; the next 60 days)", "",
    `Hard to pry: ${hardN} player-windows, ${pct(hardMoved / hardN)} traded away within 60 days; the rest of each team's top 15: ${topN}, ${pct(topMoved / topN)}. ${num(hardN / (appRows.length || 1), 1)} flagged a team.`, "",
    "Trades expected in 60 days (appetite × the league's pace before the date) by fifths, teams past their startup draft (the later pace of the league is not known on the date, so a league that sped up reads low):", "", ...table(["Fifth", "Appetite", "Expected", "Made", "Made 1+"], byApp), "",
    `A whole book (every league, every player's chance): ${buildMs.map((m) => `${m} ms`).join(", ")}.`, "");
}

// ── Today ────────────────────────────────────────────────────
{
  const now = dataEnd;
  const lgs = leaguesAt(now);
  const ids = new Set(lgs.flatMap((l) => l.rosters.flatMap((r) => r.players)));
  const myLeagues = new Set(lgs.filter((l) => l.rosters.some((r) => r.ownerId === userId)).map((l) => l.leagueId));
  const t1 = Date.now();
  const one = [...myLeagues][0];
  buildOwnerBook({
    leagues: lgs.filter((l) => myLeagues.has(l.leagueId)), trades: allTrades, now, players: playersAt(now), values: valuesAt(now, ids),
    odds: (lid, rid) => oddsOf(lid, rid, now)?.playoff ?? null, attempts: attemptsAll, myOwnerId: userId, detailLeagues: new Set(one ? [one] : []),
  });
  const appMs = Date.now() - t1;
  const book = buildOwnerBook({
    leagues: lgs, trades: allTrades, now, players: playersAt(now), values: valuesAt(now, ids),
    odds: (lid, rid) => oddsOf(lid, rid, now)?.playoff ?? null, attempts: attemptsAll, myOwnerId: userId,
  });
  const grades: Record<string, number> = {};
  const lgGrades: Record<string, number> = {};
  for (const t of book.teams()) grades[t.grade ?? "–"] = (grades[t.grade ?? "–"] ?? 0) + 1;
  for (const l of lgs) { const g = book.league(l.leagueId)?.grade ?? "–"; lgGrades[g] = (lgGrades[g] ?? 0) + 1; }
  const order: Array<ActivityGrade | "–"> = ["A", "B", "C", "D", "F", "–"];
  const teams = book.teams().filter((t) => myLeagues.has(t.leagueId) && !t.mine);
  const hard = teams.map((t) => t.hardToPry.length);
  const asks = teams.flatMap((t) => t.asks);
  const withLog = teams.filter((t) => t.withUser.sent + t.withUser.received > 0);
  say("## Today", "",
    `Team grades: ${order.map((g) => `${g} ${grades[g] ?? 0}`).join(", ")}. League grades: ${order.map((g) => `${g} ${lgGrades[g] ?? 0}`).join(", ")}.`,
    `The user's ${myLeagues.size} leagues, ${teams.length} other teams: hard to pry ${num(mean(hard), 1)} a team (10th ${quantile(hard, 0.1)}, 90th ${quantile(hard, 0.9)}); appetite 10th ${num(quantile(teams.map((t) => t.appetite), 0.1))}, median ${num(quantile(teams.map((t) => t.appetite), 0.5))}, 90th ${num(quantile(teams.map((t) => t.appetite), 0.9))}.`,
    `Open asks from the user's log: ${asks.length} on ${teams.filter((t) => t.asks.length).length} teams (${asks.filter((a) => a.kind === "move").length} players he'll move, ${asks.filter((a) => a.kind === "asked").length} asked about). Teams with logged offers: ${withLog.length}.`,
    `The app's build (the user's leagues, one in full): ${appMs} ms.`, "");
}

fs.mkdirSync(BACKTEST_DIR, { recursive: true });
fs.writeFileSync(OUT_MD, out.join("\n") + "\n");
console.log(out.join("\n"));
console.log(`\nwrote ${OUT_MD} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
