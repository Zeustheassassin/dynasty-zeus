// ============================================================
// A league's Sleeper transactions as league_transactions_cache rows —
// SERVER-ONLY.
// ============================================================
// Two writers share this, so a row reads the same whichever wrote it:
//   - the league-transactions cron (app/api/cron/league-transactions), every
//     2 hours: the current legs, the 200 most recently completed per account
//   - the offseason fill (lib/server/offseasonTransactions.ts, 2026-12-19):
//     leg 1 of a league, once, for what the cron's 200-row cap left out
//
// Each completed transaction is stored as Sleeper gave it plus what the feed
// shows without another call: the league's name and id, roster → owner name,
// and each traded pick's slot ("2.05" once this season's draft order is
// known, else the round). Moved out of the cron's route file unchanged.
// ============================================================
import { getDraftRoundSlot } from "@/lib/helpers/picks";
import { CURRENT_YEAR } from "@/lib/helpers/season";
import { SLEEPER_BASE_URL } from "@/lib/constants";
import type { SleeperDraft, SleeperLeague, SleeperRoster, SleeperTradedPick, SleeperTransaction, SleeperUser } from "@/lib/types";

export interface AnnotatedDraftPick extends SleeperTradedPick {
  slot: string;
}

// Shape stored in payload jsonb — matches the AnnotatedTransaction
// shape consumed by the frontend at useAppState.ts (extended via the
// type alias in lib/types.ts). Written verbatim; the frontend casts it
// back on read.
export interface AnnotatedTransactionPayload extends Omit<SleeperTransaction, "draft_picks"> {
  leagueName: string;
  leagueId: string;
  rosterOwnerMap: Record<number, string>;
  draft_picks: AnnotatedDraftPick[];
}

export interface TransactionCacheRow {
  user_id: string;
  transaction_id: string;
  league_id: string;
  created: number;
  payload: AnnotatedTransactionPayload;
  updated_at: string;
}

/** A league's annotated transactions, shared by every user in it. */
export type LeagueTransactionRow = Omit<TransactionCacheRow, "user_id">;

/** A Sleeper read behind the caller's pacer and budget: null when Sleeper fails. */
export type TransactionPacedFetch = <T>(url: string) => Promise<T | null>;

/** Every completed transaction among `txs`, annotated. `nowIso` is each row's updated_at. */
export function annotateLeagueTransactions(
  league: SleeperLeague,
  txs: readonly SleeperTransaction[],
  users: readonly SleeperUser[],
  rosters: readonly SleeperRoster[],
  drafts: readonly SleeperDraft[],
  nowIso: string,
): LeagueTransactionRow[] {
  // Build roster_id → display_name and roster_id → user_id maps,
  // matching the original client logic at useAppState.ts:3092.
  const rosterOwnerMap: Record<number, string> = {};
  const rosterToUser: Record<number, string> = {};
  rosters.forEach((r) => {
    const u = users.find((u) => u.user_id === r.owner_id);
    rosterOwnerMap[r.roster_id] =
      u?.display_name || u?.username || `Team ${r.roster_id}`;
    if (r.owner_id) rosterToUser[r.roster_id] = String(r.owner_id);
  });

  const currentDraft = drafts.find((d) => d.season === CURRENT_YEAR);
  const draftOrder: Record<string, number> =
    currentDraft?.draft_order ?? {};
  const totalTeams = rosters.length;

  // Mirror the client-side filter: skip incomplete and waiver_failed.
  const completed = txs.filter(
    (tx) => tx.status === "complete" && tx.type !== "waiver_failed"
  );

  return completed.map((tx) => {
    const annotatedPicks: AnnotatedDraftPick[] = (tx.draft_picks ?? []).map(
      (pick) => {
        if (pick.season === CURRENT_YEAR && currentDraft) {
          const userId = rosterToUser[pick.roster_id];
          const baseSlot = Number(draftOrder[String(userId)] ?? 0);
          const slot = getDraftRoundSlot(
            currentDraft,
            Number(pick.round),
            baseSlot,
            totalTeams
          );
          return {
            ...pick,
            slot: slot
              ? `${pick.round}.${String(slot).padStart(2, "0")}`
              : `${pick.round}.${String(pick.roster_id).padStart(2, "0")}`,
          };
        }
        return { ...pick, slot: String(pick.round) };
      }
    );

    return {
      transaction_id: tx.transaction_id,
      league_id: league.league_id,
      created: tx.created ?? 0,
      payload: {
        ...tx,
        leagueName: league.name ?? "League",
        leagueId: league.league_id,
        rosterOwnerMap,
        draft_picks: annotatedPicks,
      },
      updated_at: nowIso,
    };
  });
}

/** What one league's rows are built from, as Sleeper answered: a leg (or a list) that failed is null. */
export interface LeagueTransactionReads {
  legs: Array<SleeperTransaction[] | null>;
  users: SleeperUser[] | null;
  rosters: SleeperRoster[] | null;
  drafts: SleeperDraft[] | null;
}

/** One league's transactions (the given legs) + users + rosters + drafts, each read once. */
export async function readLeagueTransactions(league: SleeperLeague, legs: number[], paced: TransactionPacedFetch): Promise<LeagueTransactionReads> {
  const [txArrays, usersData, rostersData, draftsData] = await Promise.all([
    Promise.all(
      legs.map((w) =>
        paced<SleeperTransaction[]>(
          `${SLEEPER_BASE_URL}/league/${league.league_id}/transactions/${w}`
        )
      )
    ),
    paced<SleeperUser[]>(`${SLEEPER_BASE_URL}/league/${league.league_id}/users`),
    paced<SleeperRoster[]>(`${SLEEPER_BASE_URL}/league/${league.league_id}/rosters`),
    paced<SleeperDraft[]>(`${SLEEPER_BASE_URL}/league/${league.league_id}/drafts`),
  ]);
  return {
    legs: txArrays.map((arr) => (Array.isArray(arr) ? arr : null)),
    users: Array.isArray(usersData) ? usersData : null,
    rosters: Array.isArray(rostersData) ? rostersData : null,
    drafts: Array.isArray(draftsData) ? draftsData : null,
  };
}

/**
 * Fetch one league's transactions (the given legs) + users + rosters +
 * drafts and annotate every completed transaction. Done once per league per
 * run, however many registered users share it. A read that failed counts as
 * empty (the cron's rule: the next run reads it again).
 */
export async function fetchLeagueTransactionRows(
  league: SleeperLeague,
  legs: number[],
  paced: TransactionPacedFetch,
  nowIso: string
): Promise<LeagueTransactionRow[]> {
  const read = await readLeagueTransactions(league, legs, paced);
  // A leg is null when safeFetch returned null on failure. Flatten while skipping those.
  const allTxs: SleeperTransaction[] = [];
  for (const arr of read.legs) if (arr) allTxs.push(...arr);
  return annotateLeagueTransactions(league, allTxs, read.users ?? [], read.rosters ?? [], read.drafts ?? [], nowIso);
}
