// ============================================================
// The offseason fill — SERVER-ONLY (2026-12-19).
// ============================================================
// The trade results go back to the day a league rolled over into this season
// (lib/helpers/owners/ownerBook.ts resultsFrom). The transactions the app had
// did not: the league-transactions cron writes the 200 most recently completed
// per account a run, so when it first ran in the spring only the newest of the
// offseason were kept. On 2026-12-19 the user's account began 2026-04-25 in
// every league, with leagues rolled over from December 2025 on, and the new
// window showed the same dates as before ("Feels like nothing updated").
//
// Sleeper files a league's whole offseason under leg 1, and still has it. This
// reads leg 1 of a league once and saves every completed transaction the
// account doesn't hold yet: trades, and waiver and free-agent moves too (the
// grade's waiver rate is counted from the first trade on record, so trades
// alone would have read as a quiet spring on the wire).
//
// Rows are the cron's own shape (lib/server/leagueTransactionRows.ts) and are
// written through the caller's session (RLS: their rows). A row already held
// is left as it is. A new row's updated_at is the day the move went through,
// not today, so nothing that reads "rows changed lately" takes an old trade
// for a new one.
//
// A league is done when its leg was read and its rows were saved. The app
// keeps the done list on the device (hooks/useOwnerBook.ts) and stops asking;
// a second device asks once more and adds nothing.
// ============================================================
import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";
import { withConcurrency } from "@/lib/concurrency";
import { annotateLeagueTransactions, readLeagueTransactions, type TransactionCacheRow, type TransactionPacedFetch } from "@/lib/server/leagueTransactionRows";
import type { SleeperLeague } from "@/lib/types";

const log = logger("lib/server/offseasonTransactions");

/** Sleeper files every move made before Week 1 kicks off, from the day the league is made, under this leg. */
export const OFFSEASON_LEG = 1;
const LEAGUE_CONCURRENCY = 3;
const WRITE_CHUNK = 200;

export interface FillOffseasonInput {
  /** The caller's own session. */
  db: SupabaseClient;
  userId: string;
  /** The leagues to fill (the caller's own, from Sleeper). */
  leagues: readonly SleeperLeague[];
  paced: TransactionPacedFetch;
  /** No new league starts after this moment. */
  stopStartingAt: number;
}

export interface FillOffseasonReport {
  /** Leagues whose offseason is now on record. */
  done: string[];
  /** Rows added. */
  added: number;
  /** Leagues not finished this call (out of time, Sleeper failed, or the save failed): ask again. */
  pending: number;
}

export async function fillOffseasonTransactions(input: FillOffseasonInput): Promise<FillOffseasonReport> {
  const { db, userId, leagues, paced } = input;
  const done: string[] = [];
  let added = 0, pending = 0;
  await withConcurrency([...leagues], async (league) => {
    if (Date.now() > input.stopStartingAt) { pending++; return; }
    try {
      const read = await readLeagueTransactions(league, [OFFSEASON_LEG], paced);
      const txs = read.legs[0];
      // Without the leg there is nothing to save; without the rosters and users a row would carry no owner names.
      if (!txs || !read.rosters || !read.users) { pending++; return; }
      const rows: TransactionCacheRow[] = annotateLeagueTransactions(league, txs, read.users, read.rosters, read.drafts ?? [], "")
        .map((row) => ({
          ...row, user_id: userId,
          updated_at: new Date(Number(row.payload.status_updated) || row.created || Date.now()).toISOString(),
        }));
      let failed = false;
      for (let i = 0; i < rows.length; i += WRITE_CHUNK) {
        const { data, error } = await db.from("league_transactions_cache")
          .upsert(rows.slice(i, i + WRITE_CHUNK), { onConflict: "user_id,transaction_id", ignoreDuplicates: true })
          .select("transaction_id");
        if (error) {
          log.warn("offseason rows not saved", { leagueId: league.league_id, err: error.message });
          failed = true;
          break;
        }
        added += Array.isArray(data) ? data.length : 0;
      }
      if (failed) pending++;
      else done.push(String(league.league_id));
    } catch (err) {
      pending++;
      log.warn("offseason fill failed for a league", { leagueId: league.league_id, err: err instanceof Error ? err.message : String(err) });
    }
  }, LEAGUE_CONCURRENCY);
  return { done, added, pending };
}
