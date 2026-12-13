// ============================================================
// All my drafts (stage 5 of the 2026-11-27 positional value plan).
// ============================================================
// The user (H-2, 11/27): about 36 rookie drafts, all slow, many running at
// once, and they want one list for draft week. This file is the pure part:
// which picks the draft has, who holds each one after trades, who is on the
// clock, the user's own picks left, and the order the list shows the drafts
// in. hooks/useMyDrafts.ts fetches the drafts and their picks; the Draft Hub's
// All My Drafts tab (components/draftHub/AllDraftsTab.tsx) shows them.
//
// Who holds a pick: the draft slot (board column) of the pick, then the
// roster in that slot (slot_to_roster_id when the draft carries it, else
// draft_order's user in that slot and that user's roster), then the traded
// picks for the draft's season and round: the league's for a rookie draft,
// the draft's own for a startup (draftTradesSource). Picks already made carry
// the roster that made them.
//
// Startups (startup draft plan S1, 2026-12-09): a draft over
// ROOKIE_DRAFT_MAX_ROUNDS rounds is the league's startup. It is listed too,
// with `kind: "startup"`; what reads a rookie class (draft night's slot
// reads, saved drafts, the Live Draft Board) leaves it out.
// ============================================================

import type { SleeperDraft, SleeperDraftPick, SleeperRoster, SleeperTradedPick } from "../types";
import { isSnakeDraft, ownedPicksByRound } from "./picks";
import { ROOKIE_DRAFT_MAX_ROUNDS } from "./season";
import { normalizeRookieName } from "./formatting";

/** A draft as the list endpoints return it: the order maps can be missing or null there. */
export type ListedDraft = Omit<SleeperDraft, "slot_to_roster_id" | "draft_order" | "settings"> & {
  slot_to_roster_id?: Record<string, number> | null;
  draft_order?: Record<string, number> | null;
  settings?: Partial<SleeperDraft["settings"]> & { reversal_round?: number } | null;
};

/** Sleeper's statuses grouped the way the list reads them. */
export type DraftStage = "pre" | "live" | "done";

export function draftStage(status: string | null | undefined): DraftStage {
  if (status === "complete") return "done";
  if (status === "drafting" || status === "paused") return "live";
  return "pre";
}

export const draftRounds = (d: Pick<ListedDraft, "settings" | "rounds">): number | null => {
  const n = Number(d.settings?.rounds ?? d.rounds);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/** "rookie": ROOKIE_DRAFT_MAX_ROUNDS rounds or fewer. "startup": more (the league's startup; the user's are all
 *  snake, 23 to 34 rounds, often a third-round reversal). */
export type DraftKind = "rookie" | "startup";

/** A draft's kind by its round count; a draft that doesn't say how many rounds counts as a rookie draft. */
export function draftKind(d: Pick<ListedDraft, "settings" | "rounds">): DraftKind {
  const rounds = draftRounds(d);
  return rounds != null && rounds > ROOKIE_DRAFT_MAX_ROUNDS ? "startup" : "rookie";
}

export const isStartupDraft = (d: Pick<ListedDraft, "settings" | "rounds">): boolean => draftKind(d) === "startup";

/** A practice draft's id starts with this (practice draft plan P1-P4): a practice exists only in the browser, and what
 *  saves, alerts or pushes refuses one. Here rather than in practiceDraft.ts, which reads this file. */
export const PRACTICE_PREFIX = "practice-";
export const isPracticeDraftId = (draftId: string | null | undefined): boolean => String(draftId ?? "").startsWith(PRACTICE_PREFIX);

/** A draft in one of the leagues the app lists, rookie draft or startup (S1 let startups in). A draft that doesn't say
 *  how many rounds it has is left out: neither its order nor its kind can be read. */
export function isListedDraft(d: ListedDraft, leagueIds: ReadonlySet<string>): boolean {
  if (!d?.draft_id || !d.league_id || !leagueIds.has(String(d.league_id))) return false;
  return draftRounds(d) != null;
}

/**
 * Where a draft's pick trades are read. "league": the league's traded picks for the draft's season, right for a rookie
 * draft (in a league with a startup and a rookie draft in one season, they are the rookie draft's trades: 47 of 47 on
 * each of the user's three). "draft": the draft's own (`/draft/{id}/traded_picks`), for a startup: checked 12/09 on six
 * of the user's real startups, 27 to 34 rounds with 70 to 105 trades each, the draft's own placed every pick on the
 * roster that made it; the league's did too where the startup was the season's only draft, and placed 254 of 360,
 * 288 of 396 and 248 of 360 where a rookie draft followed (worse than no trades at all).
 */
export const draftTradesSource = (d: Pick<ListedDraft, "settings" | "rounds">): "league" | "draft" =>
  isStartupDraft(d) ? "draft" : "league";

/** The draft slot (board column) that makes the `inRound`-th pick of `round`. Linear: always the
 *  same order. Snake: every other round reversed. Snake with a third-round reversal
 *  (settings.reversal_round = R): from round R on the direction flips once more, so round 3
 *  runs like round 2. */
export function draftSlotFor(
  round: number,
  inRound: number,
  teams: number,
  draft: Partial<Pick<ListedDraft, "type" | "settings" | "metadata">>,
): number {
  if (!isSnakeDraft(draft as Parameters<typeof isSnakeDraft>[0])) return inRound;
  const reversal = Number(draft.settings?.reversal_round) || 0;
  const forward = reversal > 1 && round >= reversal ? round % 2 === 0 : round % 2 === 1;
  return forward ? inRound : teams - inRound + 1;
}

export const ownsRoster = (r: Pick<SleeperRoster, "owner_id" | "co_owners">, userId: string): boolean =>
  String(r.owner_id) === userId || (r.co_owners ?? []).some((id) => String(id) === userId);

/**
 * Draft slot → the roster that slot belongs to. slot_to_roster_id when the draft carries it; else
 * draft_order (user → slot) through each user's roster. A team with no owner has no user in
 * draft_order, so when exactly one slot and one roster are left over they go together.
 */
export function slotRosters(
  draft: Pick<ListedDraft, "slot_to_roster_id" | "draft_order">,
  rosters: readonly Pick<SleeperRoster, "roster_id" | "owner_id" | "co_owners">[],
  teams: number,
): Map<number, number> {
  const out = new Map<number, number>();
  for (const [slot, rid] of Object.entries(draft.slot_to_roster_id ?? {})) {
    const s = Number(slot);
    if (Number.isInteger(s) && s >= 1 && rid != null) out.set(s, Number(rid));
  }
  if (out.size) return out;
  for (const [userId, slot] of Object.entries(draft.draft_order ?? {})) {
    const roster = rosters.find((r) => ownsRoster(r, userId));
    const s = Number(slot);
    if (roster && Number.isInteger(s) && s >= 1) out.set(s, roster.roster_id);
  }
  if (!out.size) return out;
  const usedRosters = new Set(out.values());
  const freeSlots = Array.from({ length: teams }, (_, i) => i + 1).filter((s) => !out.has(s));
  const freeRosters = rosters.filter((r) => !usedRosters.has(r.roster_id));
  if (freeSlots.length === 1 && freeRosters.length === 1) out.set(freeSlots[0], freeRosters[0].roster_id);
  return out;
}

export interface DraftSlotPick {
  pickNo: number;
  round: number;
  /** "2.05": round and place in the round, as the Live Draft Board labels it. */
  slot: string;
  /** The board column making the pick. */
  draftSlot: number;
  /** The roster the pick belonged to before any trade; null when the order doesn't say. */
  originalRosterId: number | null;
  /** The roster holding it now (after the league's traded picks); null when unknown. */
  ownerRosterId: number | null;
}

export const slotLabel = (round: number, inRound: number): string => `${round}.${String(inRound).padStart(2, "0")}`;

/** Every pick of the draft in pick order, with who holds it. */
export function draftPickOrder(
  draft: ListedDraft,
  rosters: readonly Pick<SleeperRoster, "roster_id" | "owner_id" | "co_owners">[],
  tradedPicks: readonly Pick<SleeperTradedPick, "season" | "round" | "roster_id" | "owner_id">[],
): DraftSlotPick[] {
  const teams = Number(draft.settings?.teams) || rosters.length;
  const rounds = draftRounds(draft);
  if (!teams || !rounds) return [];
  const bySlot = slotRosters(draft, rosters, teams);
  const season = String(draft.season);
  const owner = new Map<string, number>();
  for (const tp of tradedPicks) {
    if (String(tp.season) === season) owner.set(`${Number(tp.round)}|${Number(tp.roster_id)}`, Number(tp.owner_id));
  }
  const out: DraftSlotPick[] = [];
  for (let round = 1; round <= rounds; round++) {
    for (let inRound = 1; inRound <= teams; inRound++) {
      const draftSlot = draftSlotFor(round, inRound, teams, draft);
      const originalRosterId = bySlot.get(draftSlot) ?? null;
      const ownerRosterId = originalRosterId == null ? null : owner.get(`${round}|${originalRosterId}`) ?? originalRosterId;
      out.push({ pickNo: (round - 1) * teams + inRound, round, slot: slotLabel(round, inRound), draftSlot, originalRosterId, ownerRosterId });
    }
  }
  return out;
}

/** Drafted players keyed like the live board's: Sleeper id, and `name:` + the normalized name
 *  (from the pick, and from the player map when it has him). */
export function draftedKeys(
  picks: readonly Pick<SleeperDraftPick, "player_id" | "metadata">[],
  fullNameOf: (playerId: string) => string | undefined = () => undefined,
): Set<string> {
  const out = new Set<string>();
  for (const p of picks) {
    if (!p.player_id) continue;
    out.add(String(p.player_id));
    const own = [p.metadata?.first_name, p.metadata?.last_name].filter(Boolean).join(" ");
    for (const name of [own, fullNameOf(String(p.player_id))]) {
      const key = name ? normalizeRookieName(name) : "";
      if (key) out.add(`name:${key}`);
    }
  }
  return out;
}

export type MyDraftGroup = "clock" | "drafting" | "pre" | "done";

export interface MyDraftRow {
  draftId: string;
  leagueId: string;
  leagueName: string;
  /** A rookie draft or the league's startup (draftKind). */
  kind: DraftKind;
  /** Sleeper's status: pre_draft, drafting, paused, complete. */
  status: string;
  group: MyDraftGroup;
  auction: boolean;
  teams: number;
  rounds: number;
  /** Picks made so far. */
  made: number;
  total: number;
  /** The pick on the clock (drafting), or up next (paused, or before the draft once the order is set). */
  current: DraftSlotPick | null;
  /** Who holds `current`: "You", a team name, or null when the order doesn't say. */
  currentTeam: string | null;
  /** When the pick on the clock started (the last pick, or the draft's start); null when not drafting. */
  onClockSince: number | null;
  /** The draft's pick clock, in seconds (Sleeper's settings.pick_timer). */
  pickTimerS: number | null;
  /** The draft order is known (every pick can be given a team). */
  orderKnown: boolean;
  /** The user's picks still to make, in order. */
  mine: DraftSlotPick[];
  /** The user's rosters in the league (owner or co-owner; from draft_order without the rosters). */
  myRosterIds: number[];
  /** Picks until the user's next one (0 = on the clock); null without one. */
  myNextIn: number | null;
  /** How many picks the user holds in each round (index 0 = round 1), from the league's traded
   *  picks: known before the draft order is. Empty without the user's roster. */
  myRoundCounts: number[];
  startTime: number | null;
  /** Drafted players (draftedKeys). */
  drafted: Set<string>;
  /** A practice draft (P4): kept on this device only, never Sleeper's; it has no pick clock. */
  practice: boolean;
}

export interface MyDraftRowInput {
  draft: ListedDraft;
  leagueName: string;
  userId: string;
  rosters: readonly Pick<SleeperRoster, "roster_id" | "owner_id" | "co_owners">[];
  /** Owner user_id → team name (the League Overview's userMap). */
  userMap: Readonly<Record<string, string>>;
  /** The draft's pick trades, from where draftTradesSource says: the league's for a rookie draft, the draft's own for
   *  a startup. */
  tradedPicks: readonly SleeperTradedPick[];
  picks: readonly SleeperDraftPick[];
  fullNameOf?: (playerId: string) => string | undefined;
  /** The draft's kind when the caller knows it (a practice startup of few rounds is still a startup); else by rounds. */
  kind?: DraftKind;
}

/** One draft's row on the list. */
export function myDraftRow(input: MyDraftRowInput): MyDraftRow {
  const { draft, leagueName, userId, rosters, userMap, tradedPicks, picks } = input;
  const stage = draftStage(draft.status);
  const auction = String(draft.type ?? "").toLowerCase() === "auction";
  const order = auction ? [] : draftPickOrder(draft, rosters, tradedPicks);
  const teams = Number(draft.settings?.teams) || rosters.length;
  const rounds = draftRounds(draft) ?? 0;
  const made = picks.filter((p) => p.player_id).length;
  const madeNos = new Set(picks.filter((p) => p.player_id).map((p) => Number(p.pick_no)));
  const ahead = stage === "done" ? [] : order.filter((p) => !madeNos.has(p.pickNo));
  const current = ahead[0] ?? null;

  const myRosterIds = new Set(rosters.filter((r) => ownsRoster(r, userId)).map((r) => r.roster_id));
  // Without the rosters, draft_order still names the user's own slot.
  if (!myRosterIds.size) {
    const slot = Number(draft.draft_order?.[userId]);
    const rid = Number(draft.slot_to_roster_id?.[String(slot)]);
    if (slot && rid) myRosterIds.add(rid);
  }
  const isMine = (p: DraftSlotPick) => p.ownerRosterId != null && myRosterIds.has(p.ownerRosterId);
  const mine = ahead.filter(isMine);
  const myNextIn = mine.length && current ? mine[0].pickNo - current.pickNo : null;

  const teamName = (rid: number | null): string | null => {
    if (rid == null) return null;
    if (myRosterIds.has(rid)) return "You";
    const owner = rosters.find((r) => r.roster_id === rid)?.owner_id;
    return (owner && userMap[owner]) || `Team ${rid}`;
  };

  const orderKnown = order.length > 0 && order.every((p) => p.ownerRosterId != null);
  // Before the draft the first pick only means something once the order is set.
  const shown = stage === "done" || (stage === "pre" && !orderKnown) ? null : current;
  const group: MyDraftGroup =
    stage === "done" ? "done"
      : stage === "pre" ? "pre"
        : draft.status === "drafting" && shown && isMine(shown) ? "clock"
          : "drafting";
  const lastPicked = Number(draft.last_picked) || null;
  const startTime = Number(draft.start_time) || null;
  const myRosterId = [...myRosterIds][0];
  const practice = isPracticeDraftId(draft.draft_id);
  return {
    draftId: String(draft.draft_id),
    leagueId: String(draft.league_id),
    leagueName,
    kind: input.kind ?? draftKind(draft),
    status: String(draft.status ?? ""),
    group,
    auction,
    teams,
    rounds,
    made,
    total: teams * rounds,
    current: shown,
    currentTeam: shown ? teamName(shown.ownerRosterId) : null,
    // A practice has no clock: it waits on him, and its "last pick" time is when it was begun.
    onClockSince: !practice && draft.status === "drafting" && shown ? (made > 0 ? lastPicked : startTime) ?? null : null,
    pickTimerS: Number(draft.settings?.pick_timer) || null,
    orderKnown,
    mine: orderKnown || stage === "live" ? mine : [],
    myRosterIds: [...myRosterIds],
    myNextIn: orderKnown || stage === "live" ? myNextIn : null,
    myRoundCounts: myRosterId != null && rosters.length && rounds
      ? ownedPicksByRound([...rosters], [...tradedPicks], String(draft.season), rounds, myRosterId)
      : [],
    startTime,
    drafted: draftedKeys(picks, input.fullNameOf),
    practice,
  };
}

const GROUP_RANK: Record<MyDraftGroup, number> = { clock: 0, drafting: 1, pre: 2, done: 3 };

/** The list's order: on the clock (longest wait first), then drafting by how soon the user picks
 *  (none last; paused after drafting at the same distance), then not started by start time, then
 *  done. Ties keep the app's league order (`leagueIndex`). */
export function sortMyDrafts(rows: readonly MyDraftRow[], leagueIndex: (leagueId: string) => number): MyDraftRow[] {
  const big = Number.MAX_SAFE_INTEGER;
  const key = (r: MyDraftRow): number[] => {
    if (r.group === "clock") return [r.onClockSince ?? big];
    if (r.group === "drafting") return [r.myNextIn ?? big, r.status === "paused" ? 1 : 0];
    if (r.group === "pre") return [r.startTime ?? big];
    return [];
  };
  return [...rows].sort((a, b) => {
    const g = GROUP_RANK[a.group] - GROUP_RANK[b.group];
    if (g) return g;
    const ka = key(a), kb = key(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
    return leagueIndex(a.leagueId) - leagueIndex(b.leagueId) || a.draftId.localeCompare(b.draftId);
  });
}

/** The draft's room on Sleeper's site. */
export const sleeperDraftUrl = (draftId: string): string => `https://sleeper.com/draft/nfl/${encodeURIComponent(draftId)}`;

/** "45m", "3h 10m", "2d 4h"; under a minute is "<1m". */
export function clockText(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / 60_000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d}d ${h % 24}h` : `${d}d`;
}

/**
 * The first `n` of the board not drafted in this draft: by Sleeper id when the row has one (a
 * pool row's player_id, a board prospect's linked sleeper_id, migration 110), and by name.
 */
export function bestAvailable<T extends { name: string; player_id?: string | null; sleeper_id?: string | null }>(
  board: readonly T[],
  drafted: ReadonlySet<string>,
  n: number,
): T[] {
  const out: T[] = [];
  for (const r of board) {
    if (out.length >= n) break;
    const id = r.player_id ?? r.sleeper_id;
    if (id && drafted.has(String(id))) continue;
    if (r.name && drafted.has(`name:${normalizeRookieName(r.name)}`)) continue;
    out.push(r);
  }
  return out;
}
