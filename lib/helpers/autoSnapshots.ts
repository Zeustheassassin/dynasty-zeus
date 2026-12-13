// ============================================================
// Snapshots saved on their own (stage R14a of the 2026-12-02 site revamp plan)
// ============================================================
// The user (DR-6): auto-save the board and draft snapshots. Until R14a both
// were saved only by hand (Save Board on the Rookie Big Board, Save Snapshot
// on the Live Draft Board), so a draft nobody remembered to save was lost
// once Sleeper's live view moved on. hooks/useAutoDraftSnapshots.ts writes
// them; this file is the pure part.
//
//   A league's rookie draft   saved once, when the app-wide draft watch
//                             (hooks/useMyDrafts.ts, outside Weeks 1–17) sees
//                             it finished, into league_draft_snapshots, the
//                             same shape the Live Draft Board's Save Snapshot
//                             writes. Known by its draft id (new rows carry
//                             it) or its league chain and season (older rows),
//                             so a draft saved by hand isn't saved twice.
//   The board                 two named rows a class, rewritten at most once a
//                             day: "before the NFL draft" until the draft's
//                             last pick, then "after the NFL draft" until
//                             every rookie draft of the class is done. Each
//                             stops on its own, so what's left is the board as
//                             it stood at those two moments.
// ============================================================

import type { LeagueDraftSnapshotData, LeagueDraftSnapshotPick, SleeperDraftPick, SleeperRoster } from "../types";
import { draftRounds, draftStage, isPracticeDraftId, isStartupDraft, slotLabel, type ListedDraft } from "./myDrafts";

/** A board with fewer ranked prospects than this isn't saved (draft night reads it the same way: MIN_BOARD_RANKED). */
export const AUTO_BOARD_MIN_RANKED = 12;

// ── League drafts ───────────────────────────────────────────

/** What a saved league draft row says about which draft it is (league_draft_snapshots.snapshot_data). */
export interface SavedDraftRef {
  name: string;
  leagueId: string | null;
  season: string | null;
  draftId: string | null;
}

/** The keys a saved draft answers to: its draft id, and its league chain + season. */
export function savedDraftKeys(rows: readonly SavedDraftRef[], chainOf: (leagueId: string) => string): Set<string> {
  const out = new Set<string>();
  for (const r of rows) {
    if (r.draftId) out.add(`draft:${r.draftId}`);
    if (r.leagueId && r.season) out.add(`league:${chainOf(String(r.leagueId))}|${r.season}`);
  }
  return out;
}

export const draftKey = (draftId: string): string => `draft:${draftId}`;
export const leagueSeasonKey = (chainId: string, season: string): string => `league:${chainId}|${season}`;

/** Whether this finished draft is saved already (by its id, or as its league's draft of that season). */
export function isDraftSaved(draft: Pick<ListedDraft, "draft_id" | "league_id" | "season">, saved: ReadonlySet<string>, chainOf: (leagueId: string) => string): boolean {
  return saved.has(draftKey(String(draft.draft_id))) || saved.has(leagueSeasonKey(chainOf(String(draft.league_id)), String(draft.season)));
}

/** `base`, or `base (2)`, `base (3)`… the first one not taken. */
export function uniqueName(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const name = `${base} (${n})`;
    if (!taken.has(name)) return name;
  }
}

export const autoDraftName = (leagueName: string, season: string): string => `${leagueName || "League"} ${season} rookie draft`;

export interface LeagueDraftSnapshotInput {
  draft: ListedDraft;
  picks: readonly SleeperDraftPick[];
  rosters: readonly Pick<SleeperRoster, "roster_id" | "owner_id">[];
  /** Owner user_id → team name (the League Overview's userMap). */
  userMap: Readonly<Record<string, string>>;
  leagueName: string;
  /** The player's place in the market's order of the class when saved; 0 when it doesn't list him. */
  poolRankOf: (playerId: string, name: string) => number;
  /** The player map's entry, for his name, position and team. */
  playerOf: (playerId: string) => { full_name?: string; position?: string; team?: string | null } | undefined;
}

/**
 * A finished draft as the Live Draft Board's Save Snapshot stores it (lib/types.ts LeagueDraftSnapshotData), plus its
 * draft id. The columns are the draft's slots and their managers: draft_order (user → slot), else slot_to_roster_id
 * through the rosters' owners.
 */
export function leagueDraftSnapshotData(input: LeagueDraftSnapshotInput): LeagueDraftSnapshotData {
  const { draft, picks, rosters, userMap, leagueName, poolRankOf, playerOf } = input;
  const numTeams = Number(draft.settings?.teams) || rosters.length || 12;
  const numRounds = draftRounds(draft) ?? 4;
  const userBySlot = new Map<number, string>();
  for (const [userId, slot] of Object.entries(draft.draft_order ?? {})) {
    const s = Number(slot);
    if (Number.isInteger(s) && s >= 1) userBySlot.set(s, userId);
  }
  if (!userBySlot.size) {
    for (const [slot, rid] of Object.entries(draft.slot_to_roster_id ?? {})) {
      const owner = rosters.find((r) => r.roster_id === Number(rid))?.owner_id;
      if (owner) userBySlot.set(Number(slot), String(owner));
    }
  }
  const headers = Array.from({ length: numTeams }, (_, i) => i + 1).map((slot) => {
    const userId = userBySlot.get(slot) ?? null;
    return { slot, userId, username: (userId && userMap[userId]) || `Team ${slot}` };
  });
  const out: LeagueDraftSnapshotPick[] = picks
    .filter((dp) => dp.pick_no && dp.player_id)
    .map((dp) => {
      const id = String(dp.player_id);
      const p = playerOf(id);
      const own = [dp.metadata?.first_name, dp.metadata?.last_name].filter(Boolean).join(" ");
      const name = p?.full_name || own;
      const round = Number(dp.round) || Math.ceil(Number(dp.pick_no) / numTeams);
      const slotInRound = ((Number(dp.pick_no) - 1) % numTeams) + 1;
      return {
        slot: slotLabel(round, slotInRound),
        pickNo: Number(dp.pick_no),
        round,
        slotInRound,
        playerId: id,
        name,
        position: p?.position || dp.metadata?.position || "",
        team: p?.team || dp.metadata?.team || "",
        drafterUserId: dp.picked_by || null,
        drafterName: (dp.picked_by && userMap[dp.picked_by]) || "",
        poolRank: poolRankOf(id, name),
      };
    })
    .sort((a, b) => a.pickNo - b.pickNo);
  return {
    leagueName,
    leagueId: draft.league_id ? String(draft.league_id) : null,
    season: String(draft.season),
    numTeams,
    numRounds,
    headers,
    picks: out,
    draftId: String(draft.draft_id),
    auto: true,
  };
}

/** The rookie drafts to save now: finished, with their picks read, not saved yet, and not tried already this visit. A
 *  startup (the watch lists those too since startup draft plan S1) is not a rookie draft and is never saved here. */
export function draftsToSave(
  drafts: readonly ListedDraft[],
  pickCount: (draftId: string) => number,
  saved: ReadonlySet<string>,
  tried: ReadonlySet<string>,
  chainOf: (leagueId: string) => string,
): ListedDraft[] {
  return drafts.filter((d) =>
    !isStartupDraft(d)
    // A practice rookie draft (P4) lives in the browser only: never saved.
    && !isPracticeDraftId(d.draft_id)
    && draftStage(d.status) === "done"
    && pickCount(String(d.draft_id)) > 0
    && !tried.has(String(d.draft_id))
    && !isDraftSaved(d, saved, chainOf));
}

// ── The board ───────────────────────────────────────────────

export type BoardPhase = "before" | "after";

export const autoBoardName = (classYear: number, phase: BoardPhase): string =>
  `${classYear} board, ${phase === "before" ? "before" : "after"} the NFL draft`;

const sameDay = (a: Date, b: Date): boolean =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * The board snapshot to write now, or null. Never in Weeks 1–17 (`dormant`) or with a board under
 * AUTO_BOARD_MIN_RANKED ranked prospects. Before the class's NFL draft is over: "before the NFL draft"; after it:
 * "after the NFL draft", until every rookie draft of the class the user is in is done (`classDrafts`: the watch's
 * drafts of that season). Each is rewritten at most once a calendar day (`savedAt`: when each name was last saved).
 */
export function boardSnapshotDue(input: {
  classYear: number | null;
  ranked: number;
  dormant: boolean;
  nflDraftOver: boolean;
  classDrafts: readonly Pick<ListedDraft, "status">[];
  savedAt: ReadonlyMap<string, string>;
  now: Date;
}): { name: string; phase: BoardPhase } | null {
  const { classYear, ranked, dormant, classDrafts, savedAt, now } = input;
  if (classYear == null || dormant || ranked < AUTO_BOARD_MIN_RANKED) return null;
  const phase: BoardPhase = input.nflDraftOver ? "after" : "before";
  if (phase === "after" && classDrafts.length > 0 && classDrafts.every((d) => draftStage(d.status) === "done")) return null;
  const name = autoBoardName(classYear, phase);
  const last = savedAt.get(name);
  if (last && sameDay(new Date(last), now)) return null;
  return { name, phase };
}
