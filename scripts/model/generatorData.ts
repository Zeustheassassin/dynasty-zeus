// ============================================================
// Offline: a league on a date through the app's own path, and the last weeks'
// completed trades read on it (stage 24 of the 2026-11-30 Trade Finder rework
// plan). Shared by fit-generator.ts; the same build as
// value-engine-measure.ts's, kept here so the generator's check has one place
// for it.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { appLeagueDirections, type AppDirectionInput, type SimOdds } from "../../lib/helpers/direction/appDirections";
import type { LeagueDirections } from "../../lib/helpers/direction/leagueDirection";
import type { DirectionPick } from "../../lib/helpers/direction/pickSlots";
import { appValueEngine } from "../../lib/helpers/valueEngine/appEngine";
import type { TradeInput, ValueEngine } from "../../lib/helpers/valueEngine/engine";
import { nextRowsFromDb, rosRowFromDb, type OutlookDbRow } from "../../lib/projections/outlook";
import { loadLeagues, loadOddsLookup, loadPlayers, loadTransactions, Market, SEASON, txTime, type LeagueHistory, type Tx } from "./finderData";
import { MODEL_DATA } from "./history";

const DAY = 86_400_000;

/**
 * Overall NFL draft pick by Sleeper id for the last two classes (what makes a young player a cornerstone to the
 * generator; the app reads nfl_player_ids.draft_number). Offline: last season's nflverse id file carries the Sleeper
 * id and the pick; this season's class has no id file yet, so its picks (nflverse draft_picks.json) are matched to
 * the directory's rookies by name and position.
 */
export function loadDraftPicks(directory: Record<string, { player_id: string; full_name: string; position: string; years_exp: number | null }>): Record<string, number> {
  const out: Record<string, number> = {};
  const read = <T>(file: string): T[] => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) as T[] : []);
  for (const r of read<{ sleeper_id: string | null; rookie_year: number | null; draft_number: number | null }>(path.join(MODEL_DATA, "nflverse", String(SEASON - 1), "ids.json"))) {
    if (r.sleeper_id && r.draft_number && (r.rookie_year ?? 0) >= SEASON - 1) out[String(r.sleeper_id)] = r.draft_number;
  }
  const norm = (s: string) => s.toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, "").replace(/[^a-z]/g, "");
  const rookies = new Map<string, string>();
  for (const p of Object.values(directory)) if (p.years_exp === 0 && p.full_name) rookies.set(`${norm(p.full_name)}|${p.position}`, p.player_id);
  for (const r of read<{ season: number; pick: number; name: string; pos: string }>(path.join(MODEL_DATA, "nflverse", "draft_picks.json"))) {
    if (r.season !== SEASON) continue;
    const id = rookies.get(`${norm(r.name)}|${r.pos}`);
    if (id) out[id] = r.pick;
  }
  return out;
}

export interface Built {
  lg: LeagueHistory;
  at: number;
  directions: LeagueDirections;
  engine: ValueEngine;
  picks: DirectionPick[];
  rosters: Array<{ roster_id: number; players: string[]; settings?: { ppts?: number | null; ppts_decimal?: number | null } | null }>;
  /** The market value of the 32nd most valuable QB that day. */
  qbCut: number;
}

export interface RealTrade {
  b: Built;
  /** The owner who sent the offer that went through (a), and the one who said yes (b). */
  proposer: number;
  decider: number;
  trade: TradeInput;
  key: string;
}

export function loadGeneratorData() {
  const market = new Market();
  const directory = loadPlayers();
  const leagues = loadLeagues();
  const oddsOf = loadOddsLookup();
  const txByLeague = loadTransactions();
  const readSave = (kind: "ros" | "next") => {
    const file = path.join(MODEL_DATA, "direction", `outlook-${kind}.json`);
    if (!fs.existsSync(file)) throw new Error(`${file} missing: run npx jiti scripts/model/fit-direction.ts --force`);
    return JSON.parse(fs.readFileSync(file, "utf8")) as { season: number; week: number; rows: OutlookDbRow[] };
  };
  const rosSave = readSave("ros"), nextSave = readSave("next");
  const outlook = { ros: rosSave.rows.map(rosRowFromDb), next: nextRowsFromDb(nextSave.rows), nextFiledSeason: nextSave.season };
  const players = Object.fromEntries(Object.values(directory).map((p) => [p.player_id, { position: p.position, age: p.age ?? undefined, full_name: p.full_name, years_exp: p.years_exp }])) as unknown as AppDirectionInput["players"];
  /** A first- or second-year player. */
  const young = (id: string) => (directory[id]?.years_exp ?? 9) <= 1;
  const draftPicks = loadDraftPicks(directory);

  /** Saved odds, FantasyCalc's values that day, the model's lines of today. */
  function buildAt(lg: LeagueHistory, at: number): Built | null {
    // Max PF as the league file has it, for the race for the first pick: only for a read at or after the day the
    // file was fetched (an earlier day's Max PF isn't saved, and without it the engine leaves the race unread).
    const current = at >= Date.parse(lg.file.fetchedAt);
    const settingsOf = new Map(lg.file.rosters.map((r) => [Number(r.roster_id), r.settings ?? null]));
    const rosters = [...lg.rostersAt(at)].map(([rid, set]) => ({ roster_id: rid, players: [...set].filter((id) => directory[id]), ...(current ? { settings: settingsOf.get(rid) ?? null } : {}) }));
    if (rosters.length < 8) return null;
    const odds: SimOdds["odds"] = new Map();
    let week = 0;
    for (const r of rosters) {
      const o = oddsOf(lg.id, r.roster_id, at);
      if (!o) continue;
      week = Math.max(week, o.week);
      odds.set(r.roster_id, { playoff: o.playoff, title: o.title });
    }
    const picks = lg.picksAt(at);
    const pickValues: Record<string, number> = {};
    for (const s of [SEASON + 1, SEASON + 2, SEASON + 3]) {
      for (const r of [1, 2, 3, 4]) {
        // FantasyCalc's furthest class is two years out; the app mirrors it one more year.
        const from = Math.min(s, SEASON + 2);
        pickValues[`${s}-${r}`] = market.pick(from, r, at);
        for (const band of ["early", "mid", "late"] as const) {
          const v = market.pick(from, r, at, { band });
          if (v && v !== pickValues[`${s}-${r}`]) pickValues[`${s}-${r}-${band}`] = v;
        }
      }
    }
    const redraftValues: Record<string, number> = {};
    for (const r of rosters) for (const id of r.players) redraftValues[id] = market.red(id, at);
    const input: AppDirectionInput = {
      league: lg.file.league, rosters, picks, players, outlook, week: week || rosSave.week, season: SEASON,
      sim: odds.size === rosters.length ? { odds, at } : null,
      dynastyValue: (id) => market.dyn(id, at), redraftValues, pickValues,
    };
    const directions = appLeagueDirections(input);
    if (!directions) return null;
    // FantasyCalc's 30-day trend as the app reads it: the price that day less the price 30 days before.
    const trend30: Record<string, number> = {};
    for (const r of rosters) for (const id of r.players) { const before = market.dyn(id, at - 30 * DAY); if (before > 0) trend30[id] = market.dyn(id, at) - before; }
    const engine = appValueEngine({ ...input, directions, playoffWeekStart: lg.file.league.settings?.playoff_week_start, draftPicks, trend30 });
    if (!engine) return null;
    return { lg, at, directions, engine, picks: picks.map((p) => ({ ...p, slot: p.slot ?? null })), rosters, qbCut: market.positionCut("QB", 32, at) };
  }

  /** Completed two-team trades of the last `days` with the proposer known, each on the league as it stood. */
  function recentTrades(now: number, days: number): RealTrade[] {
    const out: RealTrade[] = [];
    for (const [leagueId, list] of txByLeague) {
      const lg = leagues.get(leagueId);
      if (!lg) continue;
      for (const tx of list as Tx[]) {
        if (tx.type !== "trade" || (tx.roster_ids ?? []).length !== 2) continue;
        const at = txTime(tx) - 1000;
        if (at < now - days * DAY) continue;
        const proposer = lg.rosterOfUser(tx.creator ?? null);
        const ids = tx.roster_ids.map(Number);
        if (proposer == null || !ids.includes(proposer)) continue;
        const decider = ids.find((r) => r !== proposer)!;
        const built = buildAt(lg, at);
        if (!built) continue;
        const givenBy = (from: number, to: number) => ({
          rosterId: from,
          players: Object.entries(tx.adds ?? {}).filter(([pid, dest]) => Number(dest) === to && directory[pid]).map(([pid]) => pid),
          picks: (tx.draft_picks ?? []).filter((pk) => Number(pk.owner_id) === to)
            .map((pk) => built.picks.find((o) => String(o.season) === String(pk.season) && o.round === pk.round && Number(o.roster_id) === Number(pk.roster_id)))
            .filter((p): p is DirectionPick => !!p),
        });
        const trade = { a: givenBy(proposer, decider), b: givenBy(decider, proposer) };
        if (trade.a.players.length + trade.a.picks.length === 0 || trade.b.players.length + trade.b.picks.length === 0) continue;
        const read = built.engine.readTrade(trade);
        if (!read || read.a.market.gives < 300 || read.b.market.gives < 300) continue;
        out.push({ b: built, proposer, decider, trade, key: `${leagueId}|${tx.transaction_id}` });
      }
    }
    return out;
  }

  return { market, directory, leagues, txByLeague, rosSave, nextSave, young, draftPicks, buildAt, recentTrades };
}
