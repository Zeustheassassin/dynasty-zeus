// ============================================================
// Draft night (stage 29 of the 2026-11-30 Trade Finder rework plan). Pure.
// ============================================================
// The user (7.5): a draft-night mode "sounds awesome", flagged across
// leagues. And on F6 / F7: every rookie draft here is a slow draft, the flag
// can show in several places and most of all when they are on the clock, and
// during a draft a board a few hours old is too old (the player may be gone).
//
// One read per rookie draft the user is in (hooks/useDraftNight.ts feeds it
// from the same Sleeper checks All My Drafts runs, lib/helpers/myDrafts.ts):
//
//   where it stands   the list's own row (on the clock, drafting, not
//                     started, done; the user's picks left)
//   every pick left   what it should bring the user against what it should
//                     bring a manager who drafts off the market's list
//                     (./slotWorth.ts), with the user's likeliest picks
//                     there. Only once the draft order is set, and only when
//                     the draft is of the class the user's board is for.
//
// The trade engine reads a pick's share through `pickShare` (the slot
// premium, on the user's side of a trade only: lib/helpers/generator). The
// banner, the To-Do items and the Alerts read the rows.
// ============================================================

import type { ActionItem } from "../actionQueue";
import type { AlertsCenterItem, RookieBoardPlayer, SleeperDraftPick, SleeperRoster, SleeperTradedPick } from "../../types";
import { normalizeRookieName } from "../formatting";
import { clockText, draftPickOrder, draftStage, type ListedDraft, type MyDraftRow } from "../myDrafts";
import { DRAFT_NIGHT_MODEL, slotWorths, type DraftNightModel, type SlotCandidate, type SlotWorth } from "./slotWorth";

/** A board with fewer ranked prospects than this says too little about a class to price a pick on. */
export const MIN_BOARD_RANKED = 12;

export interface BoardRow {
  name: string;
  position: string;
  sleeper_id?: string | null;
  overall_rank: number | null;
}

const nameKey = (name: string): string => `name:${normalizeRookieName(name)}`;

/**
 * The class as the slot read takes it: every player of the market's list and of the user's board not drafted here
 * yet. `board`: the user's board in this league's order (the ranked prospects count; the unranked below them have no
 * place). `market`: the market's order of the class. `valueAt`: the class's pick value at an overall place.
 */
export function slotCandidates(input: {
  board: readonly BoardRow[];
  market: readonly RookieBoardPlayer[];
  /** Drafted here: Sleeper ids and `name:` + normalized name (myDrafts.ts draftedKeys). */
  drafted: ReadonlySet<string>;
  valueAt: (place: number) => number;
}): SlotCandidate[] {
  const { board, market, drafted, valueAt } = input;
  const byId = new Map<string, number>(), byName = new Map<string, number>();
  market.forEach((r, i) => {
    if (r.player_id && !byId.has(String(r.player_id))) byId.set(String(r.player_id), i + 1);
    const key = r.name ? nameKey(r.name) : "";
    if (key && !byName.has(key)) byName.set(key, i + 1);
  });
  const gone = (id: string | null | undefined, name: string) => (!!id && drafted.has(String(id))) || (!!name && drafted.has(nameKey(name)));
  const out: SlotCandidate[] = [];
  const onBoard = new Set<number>();
  let past = market.length;
  board.filter((p) => p.overall_rank != null).forEach((p, i) => {
    const boardPlace = i + 1;
    const found = (p.sleeper_id ? byId.get(String(p.sleeper_id)) : undefined) ?? byName.get(nameKey(p.name));
    // A prospect the market doesn't list at all sits past its last player.
    const marketPlace = found ?? ++past;
    if (found) onBoard.add(found);
    if (gone(p.sleeper_id, p.name)) return;
    out.push({
      key: p.sleeper_id ? String(p.sleeper_id) : nameKey(p.name), name: p.name, position: p.position,
      worth: valueAt(boardPlace), boardPlace, marketPlace, marketWorth: valueAt(marketPlace),
    });
  });
  market.forEach((r, i) => {
    const marketPlace = i + 1;
    if (onBoard.has(marketPlace) || gone(r.player_id, r.name)) return;
    const worth = valueAt(marketPlace);
    out.push({ key: r.player_id ? String(r.player_id) : nameKey(r.name), name: r.name, position: r.position, worth, boardPlace: null, marketPlace, marketWorth: worth });
  });
  return out;
}

export interface LeagueDraftNight {
  leagueId: string;
  row: MyDraftRow;
  /** Every pick still to make, read for the user, by pick number. Empty when the order isn't set, the draft is of
   *  another class than the board, the board is too thin or the market has no list. */
  reads: ReadonlyMap<number, SlotWorth>;
  /** `${round}|${the roster the pick came from}` → its pick number, for the picks still to make. */
  pickNos: ReadonlyMap<string, number>;
  /** The user's next pick, read (null with no read, or no pick left). */
  next: SlotWorth | null;
  /** The season the draft is for. */
  season: number;
}

export interface LeagueDraftNightInput {
  draft: ListedDraft;
  row: MyDraftRow;
  rosters: readonly Pick<SleeperRoster, "roster_id" | "owner_id" | "co_owners">[];
  tradedPicks: readonly SleeperTradedPick[];
  picks: readonly Pick<SleeperDraftPick, "pick_no" | "player_id">[];
  /** The user's board in this league's order, and the class it is for (null: no board). */
  board: readonly BoardRow[];
  classYear: number | null;
  market: readonly RookieBoardPlayer[];
  valueAt: ((place: number) => number) | null;
  model?: DraftNightModel;
}

const NO_READS: ReadonlyMap<number, SlotWorth> = new Map();

export function leagueDraftNight(input: LeagueDraftNightInput): LeagueDraftNight {
  const { draft, row } = input;
  const season = Number(draft.season);
  const base = { leagueId: row.leagueId, row, season };
  const empty: LeagueDraftNight = { ...base, reads: NO_READS, pickNos: new Map(), next: null };
  if (draftStage(draft.status) === "done" || row.auction || !row.orderKnown) return empty;
  const madeNos = new Set(input.picks.filter((p) => p.player_id).map((p) => Number(p.pick_no)));
  const order = draftPickOrder(draft, input.rosters, input.tradedPicks).filter((p) => !madeNos.has(p.pickNo));
  const pickNos = new Map<string, number>();
  for (const p of order) if (p.originalRosterId != null) pickNos.set(`${p.round}|${p.originalRosterId}`, p.pickNo);
  const ranked = input.board.filter((p) => p.overall_rank != null).length;
  if (!input.valueAt || input.classYear !== season || ranked < MIN_BOARD_RANKED || input.market.length === 0) return { ...empty, pickNos };
  const candidates = slotCandidates({ board: input.board, market: input.market, drafted: row.drafted, valueAt: input.valueAt });
  const mine = new Set(row.mine.map((p) => p.pickNo));
  const reads = slotWorths({ candidates, made: row.made, total: row.total, mine, model: input.model ?? DRAFT_NIGHT_MODEL });
  const next = row.mine.length ? reads.get(row.mine[0].pickNo) ?? null : null;
  return { ...base, reads, pickNos, next };
}

/** A pick as the trade engine names it. */
export interface PickRef { season: number; round: number; rosterId: number }

/** The read for one pick of the draft's class (null: not this draft's, already made, or no read). */
export function pickRead(night: LeagueDraftNight | null | undefined, pick: PickRef): SlotWorth | null {
  if (!night || pick.season !== night.season) return null;
  const no = night.pickNos.get(`${pick.round}|${pick.rosterId}`);
  return no == null ? null : night.reads.get(no) ?? null;
}

/** The slot premium for one pick, as a share of its price (0 = none). */
export const pickShare = (night: LeagueDraftNight | null | undefined, pick: PickRef): number => pickRead(night, pick)?.share ?? 0;

/** The pick was already made in this draft: it can't be traded any more. */
export function pickIsUsed(night: LeagueDraftNight | null | undefined, pick: PickRef): boolean {
  if (!night || pick.season !== night.season || (night.row.group !== "clock" && night.row.group !== "drafting")) return false;
  return night.row.orderKnown && night.row.made > 0 && !night.pickNos.has(`${pick.round}|${pick.rosterId}`);
}

// ── Words ────────────────────────────────────────────────────

const pct = (x: number): string => `${Math.round(100 * Math.abs(x))}%`;

/** "worth 32% more to you than its price" / "worth 18% less to you than its price" / "worth its price to you". */
export function shareText(share: number): string {
  if (share > 0) return `worth ${pct(share)} more to you than its price`;
  if (share < 0) return `worth ${pct(share)} less to you than its price`;
  return "worth about its price to you";
}

/** "Jordan Smith 64% · Tay Brown 22%": who the user should end up with there, likeliest first. */
export function targetsText(read: SlotWorth, limit = 3): string {
  return read.targets.slice(0, limit).map((t) => `${t.name} ${pct(t.take)}`).join(" · ");
}

/** What to do with a pick, in two words (null: nothing to say). */
export function shareCall(read: SlotWorth | null): "Your guy should be there" | "Trade-down spot" | null {
  if (!read || read.share === 0) return null;
  return read.share > 0 ? "Your guy should be there" : "Trade-down spot";
}

// ── To-Do and Alerts ─────────────────────────────────────────

/** A To-Do item for every draft the user is on the clock in (a startup too, with no read): the pick, how long the
 *  clock has run, and the read. A practice draft (P4) says so first. */
export function draftClockActions(nights: readonly LeagueDraftNight[], now: number): ActionItem[] {
  const out: ActionItem[] = [];
  for (const night of nights) {
    const { row } = night;
    if (row.group !== "clock" || !row.current) continue;
    const read = night.reads.get(row.current.pickNo) ?? null;
    const waited = row.onClockSince ? ` · on the clock ${clockText(now - row.onClockSince)}` : "";
    const who = read && read.targets.length ? ` · top of your board there: ${read.targets.slice(0, 3).map((t) => t.name).join(", ")}` : "";
    const call = read && read.share !== 0 ? ` · this pick is ${shareText(read.share)}` : "";
    out.push({
      key: `draftClock:${row.draftId}:${row.current.pickNo}`,
      kind: "draftClock",
      leagueId: row.leagueId, leagueName: row.leagueName, playerIds: [],
      title: `${row.practice ? "Practice: you're" : "You're"} on the clock: pick ${row.current.slot}`,
      detail: `${row.practice ? "Practice " : ""}${row.kind === "startup" ? (row.practice ? "startup" : "Startup draft") : (row.practice ? "rookie draft, on this device only" : "Rookie draft")}${waited}${who}${call}`,
      deadline: null, deadlineLabel: null, expiresAt: null, earlyLockDay: null,
      appTab: "ROSTERS", asOf: null,
    });
  }
  return out;
}

/**
 * Alerts: one for each pick the user is on the clock for, and one for a pick of theirs coming up within
 * `soon` picks that reads well over or under its price (a pick worth trading for, or out of, before it comes up).
 * The ids carry the draft and the pick, so each alerts once.
 */
export function draftNightAlerts(nights: readonly LeagueDraftNight[], now: number, soon = 6): AlertsCenterItem[] {
  const out: AlertsCenterItem[] = [];
  for (const night of nights) {
    const { row } = night;
    if (row.group === "clock" && row.current) {
      const read = night.reads.get(row.current.pickNo) ?? null;
      out.push({
        id: `draft-clock-${row.draftId}-${row.current.pickNo}`,
        category: "league", source: "internal", severity: "high",
        title: `${row.practice ? "Practice: on" : "On"} the clock in ${row.leagueName}: pick ${row.current.slot}`,
        detail: read && read.targets.length
          ? `Top of your board there: ${read.targets.slice(0, 3).map((t) => t.name).join(", ")}.${read.share !== 0 ? ` The pick is ${shareText(read.share)}.` : ""}`
          : `Your ${row.practice ? "practice " : ""}${row.kind === "startup" ? "startup" : "rookie"} draft is waiting on you.`,
        actionable: true, timestamp: row.onClockSince ?? now, leagueId: row.leagueId,
      });
      continue;
    }
    if (row.group !== "drafting" || row.status !== "drafting" || row.myNextIn == null || row.myNextIn > soon || !night.next || night.next.share === 0) continue;
    const pick = row.mine[0];
    out.push({
      id: `draft-slot-${row.draftId}-${pick.pickNo}-${night.next.share > 0 ? "over" : "under"}`,
      category: "league", source: "internal", severity: "medium",
      title: `${row.practice ? "Practice · " : ""}${row.leagueName}: your pick ${pick.slot} is ${night.next.share > 0 ? "a spot to hold or move up to" : "a trade-down spot"}`,
      detail: `In ${row.myNextIn} pick${row.myNextIn === 1 ? "" : "s"}. It is ${shareText(night.next.share)}${night.next.targets.length ? ` (you'd likely take ${targetsText(night.next)})` : ""}. The Trade Finder counts it.`,
      actionable: true, timestamp: Math.floor(now / 86_400_000) * 86_400_000, leagueId: row.leagueId,
    });
  }
  return out;
}
