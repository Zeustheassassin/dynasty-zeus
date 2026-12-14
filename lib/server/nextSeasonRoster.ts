// ============================================================
// What the projection-model cron knows about next season's rosters (stage 15
// of the 2026-11-29 prediction-model plan): each veteran's team on Sleeper
// now, the contract read on a deal that ends with this season (leaves /
// toss-up / back: lib/contractSituation.ts, the Data Hub's Contracts tab) and
// the user's stays / goes call (nfl_contract_overrides).
// lib/projections/offseason.ts turns them into his team for next season.
// D3 of the offseason depth chart plan (2026-12-13): the user's depth chart
// (user_depth_charts, migration 142) adds where a leaving player goes, and
// makes a player leave on its own where no stays / goes call can apply (as
// the builder shows it: lib/depthChartBuilder.ts moveState).
// ============================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { overrideFor, type ContractOverrides, type ContractSituationResponse } from "../contractSituation";
import { cleanChart, type DepthChartDoc } from "../depthChartBuilder";
import { openMove } from "../projections/depthChartRead";
import type { ContractRead, RosterFacts } from "../projections/offseason";
import { loadContractSituation } from "./contractSituation";

const isMissingTable = (msg: string) => /does not exist|schema cache|could not find/i.test(msg);

export interface RosterFactsInput {
  /** The contract situation (null = not read: no deal is read as ending). Only used when it judges season + 1. */
  situation: Pick<ContractSituationResponse, "season" | "players"> | null;
  /** Every account's calls (the site has one owner; the first call found for a player wins). */
  overrides: readonly ContractOverrides[];
  /** Sleeper's directory by Sleeper id (null = the read failed: everyone stays where he last played). */
  directory: Readonly<Record<string, { team: string | null; active?: boolean | null }>> | null;
  /** The season just played: the reads and calls used are the ones for season + 1. */
  season: number;
  /** The user's depth chart for season + 1 (null = none saved). */
  chart?: DepthChartDoc | null;
}

export interface RosterFactsSummary {
  /** Players with a contract read for next season (0 when the situation judges another season). */
  reads: number;
  leaves: number;
  calls: number;
  directory: boolean;
  /** Players his depth chart moves (open moves on players Sleeper still has where the move was made). */
  chartMoves: number;
}

/** Pure: the lookup the next-season projection asks for each player (by Sleeper id). */
export function buildRosterFacts(input: RosterFactsInput): { facts: (gsis: string, sleeperId: string | null) => RosterFacts; summary: RosterFactsSummary } {
  const bySleeper = new Map<string, { read: ContractRead | null; call: RosterFacts["call"] }>();
  const summary: RosterFactsSummary = { reads: 0, leaves: 0, calls: 0, directory: input.directory != null, chartMoves: 0 };
  const applies = input.situation != null && input.situation.season === input.season + 1;
  // Players a stays / goes call can apply to (a contract row for season + 1): for them the chart's leaving IS the call.
  const callable = new Set<string>();
  if (applies) {
    for (const p of Object.values(input.situation!.players)) {
      if (!p.sleeperId) continue;
      callable.add(String(p.sleeperId));
      let call: RosterFacts["call"] = null;
      for (const o of input.overrides) {
        call = overrideFor(o, p.otcId, input.season + 1);
        if (call) break;
      }
      const read: ContractRead | null = p.stay ? (p.stay.call === "stays" ? "back" : p.stay.call) : null;
      if (!read && !call) continue;
      bySleeper.set(String(p.sleeperId), { read, call });
      if (read) summary.reads++;
      if (read === "leaves") summary.leaves++;
      if (call) summary.calls++;
    }
  }
  const chart = input.chart ?? null;
  if (chart && input.directory) {
    for (const id of Object.keys(chart.moves)) {
      const listed = input.directory[id];
      if (listed && openMove(chart, id, listed.team ?? null)) summary.chartMoves++;
    }
  }
  return {
    summary,
    facts: (_gsis, sleeperId) => {
      const deal = sleeperId ? bySleeper.get(sleeperId) : undefined;
      const listed = sleeperId && input.directory ? input.directory[sleeperId] : undefined;
      const teamNow = listed === undefined ? undefined : listed.team ?? null;
      let call = deal?.call ?? null;
      let to: string | null | undefined;
      let byChart = false;
      // His chart's move, while it is open (Sleeper hasn't moved him since it was made).
      const move = sleeperId && listed !== undefined ? openMove(chart, sleeperId, teamNow ?? null) : null;
      if (move) {
        if (teamNow === null) to = move.to;
        else if (callable.has(sleeperId!)) { if (call === "goes") to = move.to; }
        else { call = "goes"; to = move.to; byChart = true; }
      }
      return {
        teamNow, read: deal?.read ?? null, call, inactive: listed?.active === false,
        ...(to !== undefined ? { to } : {}), ...(byChart ? { byChart } : {}),
      };
    },
  };
}

/** Saved days read when choosing whose chart the model reads (each account saves at most one row a day). */
const CHART_ROWS = 2000;

/**
 * The depth chart the model reads for `chartSeason` (user_depth_charts, migration 142): the newest day of the account
 * with the most saved days. The app has no owner setting; the user's own chart builds up a day per day he edits it,
 * where a one-off save (the visual-QA account) is a single day, so a stray save can't replace his. When more than one
 * account has a chart, the notes say so. Null with none saved or the table missing (noted).
 */
export async function loadDepthChart(db: SupabaseClient, chartSeason: number): Promise<{ doc: DepthChartDoc | null; day: string | null; notes: string[]; /** The account read (D6 grades its record). */ userId?: string }> {
  const { data, error } = await db.from("user_depth_charts").select("user_id, day, chart").eq("season", chartSeason)
    .order("day", { ascending: false }).limit(CHART_ROWS);
  if (error && isMissingTable(error.message)) return { doc: null, day: null, notes: ["user_depth_charts missing (migration 142): no depth chart read"] };
  if (error) throw new Error(`user_depth_charts read failed: ${error.message}`);
  const rows = (data ?? []) as { user_id: string; day: string; chart: unknown }[];
  if (rows.length === 0) return { doc: null, day: null, notes: [`no depth chart saved for ${chartSeason}`] };
  // Per account: its saved days and its newest row (rows come newest day first).
  const byUser = new Map<string, { days: number; newest: (typeof rows)[number] }>();
  for (const r of rows) {
    const u = byUser.get(r.user_id);
    if (u) u.days++;
    else byUser.set(r.user_id, { days: 1, newest: r });
  }
  const pick = [...byUser.values()].sort((a, b) => b.days - a.days || b.newest.day.localeCompare(a.newest.day))[0];
  const notes = byUser.size > 1 ? [`${byUser.size} accounts have a ${chartSeason} chart: read the one with the most saved days (${pick.days})`] : [];
  return { doc: cleanChart(pick.newest.chart), day: pick.newest.day, notes, userId: pick.newest.user_id };
}

/**
 * Reads the contract situation and the calls. Neither stops the save: with the situation unread no deal is read as
 * ending, with the calls table missing (097 not applied) there are no calls.
 */
export async function loadRosterFacts(
  db: SupabaseClient, season: number, now: Date, directory: RosterFactsInput["directory"],
  loadSituation: (db: SupabaseClient, now: Date) => Promise<ContractSituationResponse> = loadContractSituation,
  chart: DepthChartDoc | null = null
): Promise<ReturnType<typeof buildRosterFacts> & { notes: string[]; /** The situation read (null = not read): the cron reads the coming draft's picks from it (D8c). */ situation: ContractSituationResponse | null }> {
  const notes: string[] = [];
  let situation: ContractSituationResponse | null = null;
  try {
    situation = await loadSituation(db, now);
    if (situation.season !== season + 1) notes.push(`the contract read is for ${situation.season}, not ${season + 1}: Sleeper's teams decide`);
  } catch (err) {
    notes.push(`contract situation not read (${err instanceof Error ? err.message : String(err)}): no deal is read as ending`);
  }
  const { data, error } = await db.from("nfl_contract_overrides").select("overrides");
  if (error && !isMissingTable(error.message)) throw new Error(`nfl_contract_overrides read failed: ${error.message}`);
  if (error) notes.push("nfl_contract_overrides missing: no calls");
  const overrides = ((data ?? []) as { overrides: ContractOverrides | null }[]).map((r) => r.overrides ?? {});
  return { ...buildRosterFacts({ situation, overrides, directory, season, chart }), notes, situation };
}
