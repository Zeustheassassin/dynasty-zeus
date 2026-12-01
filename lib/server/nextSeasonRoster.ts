// ============================================================
// What the projection-model cron knows about next season's rosters (stage 15
// of the 2026-11-29 prediction-model plan): each veteran's team on Sleeper
// now, the contract read on a deal that ends with this season (leaves /
// toss-up / back: lib/contractSituation.ts, the Data Hub's Contracts tab) and
// the user's stays / goes call (nfl_contract_overrides).
// lib/projections/offseason.ts turns them into his team for next season.
// ============================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { overrideFor, type ContractOverrides, type ContractSituationResponse } from "../contractSituation";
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
}

export interface RosterFactsSummary {
  /** Players with a contract read for next season (0 when the situation judges another season). */
  reads: number;
  leaves: number;
  calls: number;
  directory: boolean;
}

/** Pure: the lookup the next-season projection asks for each player (by Sleeper id). */
export function buildRosterFacts(input: RosterFactsInput): { facts: (gsis: string, sleeperId: string | null) => RosterFacts; summary: RosterFactsSummary } {
  const bySleeper = new Map<string, { read: ContractRead | null; call: RosterFacts["call"] }>();
  const summary: RosterFactsSummary = { reads: 0, leaves: 0, calls: 0, directory: input.directory != null };
  const applies = input.situation != null && input.situation.season === input.season + 1;
  if (applies) {
    for (const p of Object.values(input.situation!.players)) {
      if (!p.sleeperId) continue;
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
  return {
    summary,
    facts: (_gsis, sleeperId) => {
      const deal = sleeperId ? bySleeper.get(sleeperId) : undefined;
      const listed = sleeperId && input.directory ? input.directory[sleeperId] : undefined;
      return {
        teamNow: listed === undefined ? undefined : listed.team ?? null,
        read: deal?.read ?? null,
        call: deal?.call ?? null,
        inactive: listed?.active === false,
      };
    },
  };
}

/**
 * Reads the contract situation and the calls. Neither stops the save: with the situation unread no deal is read as
 * ending, with the calls table missing (097 not applied) there are no calls.
 */
export async function loadRosterFacts(
  db: SupabaseClient, season: number, now: Date, directory: RosterFactsInput["directory"],
  loadSituation: (db: SupabaseClient, now: Date) => Promise<ContractSituationResponse> = loadContractSituation
): Promise<ReturnType<typeof buildRosterFacts> & { notes: string[] }> {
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
  return { ...buildRosterFacts({ situation, overrides, directory, season }), notes };
}
