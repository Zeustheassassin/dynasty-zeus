// ============================================================
// The Startup Board's read of the pool (startup draft plan S5, 2026-12-10). Pure.
// ============================================================
// The pool and the blend are S4's (lib/helpers/startupPool.ts). This file adds
// what the board shows on top of them:
//
//   tiers      value brackets counted down from the best blend in the pool:
//              each tier's floor is TIER_STEP (80%) of its ceiling. It is the
//              rule the user set for the Rookie Big Board (11/17: tiers "fill
//              automatically" in brackets from the top score, and "if a tier is
//              skipped then actually skip a tier"), on values instead of
//              scores: his board's 0.25 of Dynasty Score is about x1.28 in pick
//              value on his own Pick Values, i.e. a floor of 78%. The top is
//              the whole pool's, taken rows included, so a tier never moves as
//              the draft goes. A bracket holds its lower edge.
//              Why brackets and not "a break at every big drop": measured
//              12/10 on the live pool (580 rows), a break at each 3% or 4% drop
//              gave tiers of 3, 3, 6 and then 47, 79 and 90 players; the
//              brackets give 5, 6, 14, 17, 19, 17, 21, 23 ... (about a round
//              of a 12-team startup by the fourth).
//   the three  the user, 12/09: "you need to take one of these 3 now because
//              they are the best overall blend". The first three of what can
//              be taken now (startupAvailable), each with how many are left in
//              his tier.
//   the room   Sleeper's ADP less the row's place among the players (ADP
//              counts players only), so a plus says rooms usually take him
//              later than the blend has him. A kicker pick has no ADP; since
//              S6 it has where the user's own past kicker startups took that
//              kicker (startupLive.ts kickerRoom), less its place in the pool.
//              With Sleeper's ADP switched off (2026-12-12) every row reads
//              the room's own board instead: the pick where the room usually
//              takes him (startupPicks.ts roomOrder on the market board), less
//              his place in the pool.
//
// And which of the drafts the app's watch lists is the league's startup.
// ============================================================

import { draftStage, isStartupDraft, type ListedDraft } from "./myDrafts";
import type { KickerRoom } from "./startupLive";
import type { StartupPool, StartupPoolRow } from "./startupPool";

/** A tier's floor as a share of its ceiling. */
export const TIER_STEP = 0.8;
/** How many the board names to take now (the user, 12/09: "one of these 3"). */
export const BEST_NOW = 3;

/**
 * The tier of a value when the best on the board is `top`: 1 from `top` down to 80% of it (the edge included), 2 the
 * next 80%, and so on. Null for a row worth nothing (a pick of a class with no pick values).
 */
export function tierOf(value: number, top: number): number | null {
  if (!(value > 0) || !(top > 0)) return null;
  if (value >= top) return 1;
  return Math.max(1, Math.ceil(Math.log(value / top) / Math.log(TIER_STEP) - 1e-9));
}

/** The whole values a tier holds, lowest and highest (blends are whole numbers). */
export function tierRange(top: number, tier: number): { from: number; to: number } {
  const floor = (k: number) => Math.ceil(top * TIER_STEP ** k - 1e-9);
  return { from: floor(tier), to: tier <= 1 ? Math.round(top) : floor(tier - 1) - 1 };
}

export interface StartupBoardRow extends StartupPoolRow {
  /** His tier (1 = the top bracket); null when he is worth nothing. */
  tier: number | null;
  /** Can be taken now: not taken, and of a kicker startup's picks only the one the next kicker stands for. */
  open: boolean;
  /** His place by blend among the rows that aren't picks (null for a pick). */
  playerRank: number | null;
  /** Sleeper's ADP less `playerRank` (a kicker pick: `usual` less `rank`): plus = rooms usually take him later than
   *  the blend has him. */
  room: number | null;
  /** A kicker pick: where the user's past kicker startups took that kicker (null: none read, or not a pick). */
  usual: KickerRoom | null;
  /** With the ADP off: the pick where the room usually takes him on the market board (null: the ADP is on). */
  roomPick: number | null;
}

export interface StartupBoardTier {
  tier: number;
  from: number;
  to: number;
  /** Rows in the tier, and how many of them can be taken now. */
  total: number;
  left: number;
}

export interface StartupBoardBest {
  row: StartupBoardRow;
  /** Rows of his tier that can be taken now, himself included. */
  leftInTier: number;
}

export interface StartupBoard {
  /** The pool's rows in its order (best blend first), each with its tier. */
  rows: StartupBoardRow[];
  /** The best blend in the pool, taken rows included: where the tiers count down from. */
  top: number;
  /** Every tier that holds a row, best first. An empty bracket is skipped and keeps its number. */
  tiers: StartupBoardTier[];
  /** The first BEST_NOW of what can be taken now. */
  best: StartupBoardBest[];
  /** Rows already taken, and rows that can be taken now. */
  taken: number;
  left: number;
}

/** The board: the pool's rows with their tiers, and the three to take now. `kickerRoomOf`: where rooms usually take
 *  kicker n (S6), for the pick rows. `roomPickOf` (the ADP switched off): the pick where the room usually takes each
 *  row on the market board; the room column then reads it for every row and Sleeper's ADP is not read. */
export function startupBoard(
  pool: Pick<StartupPool, "rows">, bestCount: number = BEST_NOW, kickerRoomOf?: ((n: number) => KickerRoom | null) | null,
  roomPickOf?: ReadonlyMap<string, number> | null,
): StartupBoard {
  const top = pool.rows.reduce((m, r) => Math.max(m, r.blend), 0);
  let players = 0;
  const rows: StartupBoardRow[] = pool.rows.map((r) => {
    const playerRank = r.kind === "pick" ? null : ++players;
    const usual = r.pick && kickerRoomOf ? kickerRoomOf(r.pick.n) : null;
    const roomPick = roomPickOf ? roomPickOf.get(r.key) ?? null : null;
    if (roomPickOf) {
      return { ...r, tier: tierOf(r.blend, top), open: !r.taken && (r.kind !== "pick" || !!r.pick?.next), playerRank, room: roomPick != null ? roomPick - r.rank : null, usual, roomPick };
    }
    return {
      ...r,
      tier: tierOf(r.blend, top),
      open: !r.taken && (r.kind !== "pick" || !!r.pick?.next),
      playerRank,
      room: r.adp != null && playerRank != null ? Math.round(r.adp - playerRank) : usual ? usual.pickNo - r.rank : null,
      usual, roomPick: null,
    };
  });
  const byTier = new Map<number, StartupBoardTier>();
  for (const r of rows) {
    if (r.tier == null) continue;
    let t = byTier.get(r.tier);
    if (!t) byTier.set(r.tier, (t = { tier: r.tier, ...tierRange(top, r.tier), total: 0, left: 0 }));
    t.total++;
    if (r.open) t.left++;
  }
  const open = rows.filter((r) => r.open);
  return {
    rows, top,
    tiers: [...byTier.values()].sort((a, b) => a.tier - b.tier),
    best: open.slice(0, Math.max(0, bestCount)).map((row) => ({ row, leftInTier: row.tier != null ? byTier.get(row.tier)?.left ?? 0 : 0 })),
    taken: rows.filter((r) => r.taken).length,
    left: open.length,
  };
}

/**
 * The league's startup among the drafts the app's watch lists (hooks/useMyDrafts.ts): one not finished when there is
 * one, else the first listed (Sleeper lists a user's drafts newest first). Null when the league has no startup there:
 * the board then shows what a startup held today would see.
 */
export function leagueStartupDraft<D extends Pick<ListedDraft, "league_id" | "status" | "settings" | "rounds">>(
  drafts: readonly D[], leagueId: string | null | undefined,
): D | null {
  if (!leagueId) return null;
  const mine = drafts.filter((d) => String(d.league_id) === String(leagueId) && isStartupDraft(d));
  return mine.find((d) => draftStage(d.status) !== "done") ?? mine[0] ?? null;
}
