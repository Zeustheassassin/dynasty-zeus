// ============================================================
// What a traded pick became (2026-12-19). Pure.
// ============================================================
// The user: "is it possible to grade trades that included draft picks based
// on who was selected at that slot if the draft has already occurred. For
// example if I traded let's say Chubba Hubbard for the 2026 2.10 and I used
// the 2026 2.10 to draft Skyler Bell then the grade would be Chubbas value vs
// Skyler Bell's current value."
//
// A pick whose rookie draft is over counts as the player taken with it, at
// his value today (tradeResults.ts reads `pickPlayer` before the pick's own
// price). The pick is the player whoever made the selection: a pick traded on
// before the draft is the same asset in both trades, so over an owner's
// record the two cancel, and one trade never reads it at two prices.
//
// HOW A PICK IS FOUND: a traded pick names its season, its round and the
// roster it first belonged to. The league's finished rookie draft of that
// season says which roster each board column (draft slot) belongs to
// (myDrafts.ts slotRosters), and each selection names its round and column.
//
// WHICH DRAFTS: the finished rookie-sized draft of a season in the league as
// it is now (the League Overview's `drafts`). A graded trade is never older
// than the league year or six months (ownerBook.ts), so a pick in one that
// has been used was used in this season's draft. Left as a pick, priced as
// before (the same round of the next class): a season with two rookie-sized
// drafts (which one a pick belongs to can't be told), a draft whose order
// can't be read, a draft not read yet, and a pick no player was taken with.
// ============================================================
import type { LeagueOverviewEntry, SleeperDraft, SleeperDraftPick } from "../../types";
import { draftStage, isStartupDraft, slotRosters } from "../myDrafts";
import type { OwnerTrade, OwnerTradePick } from "./ownerBook";

/** One selection, slim enough to keep on the device for good: round, board column, the player taken. */
export type DraftSelection = readonly [round: number, slot: number, playerId: string];

export interface DraftToRead {
  leagueId: string;
  season: string;
  draftId: string;
  /** Board column → the roster the column's picks first belonged to. */
  slotRoster: ReadonlyMap<number, number>;
}

/** The finished rookie drafts a traded pick on hand can have been used in: one per league and season. */
export function draftsToRead(data: Record<string, LeagueOverviewEntry>, trades: readonly Pick<OwnerTrade, "leagueId" | "picks">[]): DraftToRead[] {
  const wanted = new Set<string>();
  for (const t of trades) for (const p of t.picks) wanted.add(`${t.leagueId}|${p.season}`);
  const out: DraftToRead[] = [];
  for (const { league, rosters, drafts } of Object.values(data)) {
    const leagueId = String(league.league_id);
    const bySeason = new Map<string, SleeperDraft[]>();
    for (const d of drafts ?? []) {
      if (!d?.draft_id || isStartupDraft(d) || draftStage(d.status) !== "done") continue;
      const season = String(d.season);
      bySeason.set(season, [...(bySeason.get(season) ?? []), d]);
    }
    for (const [season, list] of bySeason) {
      if (list.length !== 1 || !wanted.has(`${leagueId}|${season}`)) continue;
      const slotRoster = slotRosters(list[0], rosters, rosters.length);
      if (slotRoster.size) out.push({ leagueId, season, draftId: String(list[0].draft_id), slotRoster });
    }
  }
  return out;
}

/** A draft's picks as Sleeper gives them, down to the selections that name a player. */
export function trimSelections(picks: readonly Pick<SleeperDraftPick, "round" | "draft_slot" | "player_id">[] | null | undefined): DraftSelection[] {
  const out: DraftSelection[] = [];
  for (const p of Array.isArray(picks) ? picks : []) {
    const round = Number(p?.round), slot = Number(p?.draft_slot);
    if (p?.player_id && Number.isInteger(round) && round >= 1 && Number.isInteger(slot) && slot >= 1) out.push([round, slot, String(p.player_id)]);
  }
  return out;
}

/** Stored selections read back: anything that isn't a list of [round, column, player] is dropped. */
export function isSelectionList(value: unknown): value is DraftSelection[] {
  return Array.isArray(value) && value.every((s) => Array.isArray(s) && s.length === 3
    && Number.isInteger(s[0]) && Number.isInteger(s[1]) && typeof s[2] === "string" && s[2].length > 0);
}

/** The player taken with a traded pick, or null while it is still a pick (or its draft isn't on hand). */
export function pickPlayerLookup(
  drafts: readonly DraftToRead[],
  selections: ReadonlyMap<string, readonly DraftSelection[]>,
): (pick: Pick<OwnerTradePick, "season" | "round" | "roster_id">, leagueId: string) => string | null {
  const taken = new Map<string, string>();
  for (const d of drafts) {
    for (const [round, slot, playerId] of selections.get(d.draftId) ?? []) {
      const rosterId = d.slotRoster.get(slot);
      if (rosterId != null) taken.set(`${d.leagueId}|${d.season}|${round}|${rosterId}`, playerId);
    }
  }
  return (pick, leagueId) => taken.get(`${leagueId}|${pick.season}|${Number(pick.round)}|${Number(pick.roster_id)}`) ?? null;
}
