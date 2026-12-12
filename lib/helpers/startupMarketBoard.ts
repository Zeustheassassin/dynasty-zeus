// ============================================================
// The room's board with Sleeper's ADP switched off (2026-12-12). Pure.
// ============================================================
// The user, 12/12: "since there is no true updated sleeper ADP since probably
// August the true value of the players is all screwed until a true sleeper ADP
// starts to come up can we make a toggle that turns it off and follows
// essentially fantasy calcs values? I was also thinking if we could learn from
// the previous drafts by basically saying typical WR7 goes bettween pick A and
// B. WR 14 goes bettween pick C and D etc etc. it should help to hone in a true
// board before sleeper ADP is locked since it usually takes a few weeks to
// give a real ADP. It's always super sloppy till like March".
//
// Two boards the room can be read on (RoomBoard, AppSettings.startupRoomBoard):
//
//   adp      Sleeper's ADP mixed with FantasyCalc's order (startupPicks.ts
//            roomOrder, 70 / 30): the best board there is once the ADP is of
//            this year's drafts, and the one every number was first fitted on.
//   market   FantasyCalc's order alone, moved by what his own past startups
//            say a value site gets wrong for a draft (`shift` below). For the
//            months when Sleeper's list is last summer's or a few early
//            drafts.
//
// What was learned from his past startups, and what was not
// (scripts/model/fit-startup-market-board.ts, models/startupMarketBoard.json;
// 50 Superflex dynasty startups since 2024, each read on the value site of its
// day):
//
//   slots    his idea as said: where the 1st, 2nd, 3rd ... of each position
//            went, the middle startup and the middle half of them. Kept, and
//            shown on the Startup Board to plan by. NOT what the board is built
//            from: a value site's order within a position laid on those slots
//            is further from where rooms took players than the site's own
//            order (it throws away how far apart two players are priced, and
//            how many of a position are worth an early pick changes from year
//            to year). The fit's report has both numbers.
//   shift    what does hold from one season to the next: against a value
//            site's order, rooms take tight ends earlier and receivers later
//            (the first receivers most: in Superflex the quarterbacks go
//            ahead of them). By how much, by where the site has the player.
//            Quarterbacks and backs are left where the site has them: their
//            correction changed sign between seasons and lost on the seasons
//            it wasn't learned from.
//   room     how a room picks off that board: the room model's own numbers
//            (startupRoom.ts) fitted on the same startups played back on it.
//            A room follows it less closely than an ADP of this year's drafts,
//            so the forecast is less sure of itself with the ADP off, as it
//            should be.
//   spread   the same for the plain still-there curve under the pick value
//            chart (startupPicks.ts ROOM_SPREAD is the ADP board's).
// ============================================================

import marketJson from "./models/startupMarketBoard.json";
import type { StartupClass } from "./startupClass";
import { STARTUP_ROOM_MODEL, type RoomPos, type StartupRoomModel } from "./startupRoom";

/** The board the room is read on. */
export type RoomBoard = "adp" | "market";
export const ROOM_BOARDS: readonly RoomBoard[] = ["adp", "market"];
export const isRoomBoard = (x: unknown): x is RoomBoard => x === "adp" || x === "market";

/** One position's move against a value site's order: at ln(the site's place) `at[i]`, rooms take him at the site's
 *  place × e^`by[i]`. A line between the points, level before the first. */
export interface MarketShift { at: number[]; by: number[] }

/** One position's slots: index n − 1 is the nth of the position taken. */
export interface SlotCurve {
  /** The pick, among the players taken, where the middle startup took him. */
  mid: number[];
  /** A quarter of the startups took him before `lo`, a quarter after `hi`. */
  lo: number[];
  hi: number[];
}

export interface MarketBoardModel {
  shift: Partial<Record<RoomPos, MarketShift>>;
  /** Past the last learned point a shift fades to nothing by this place: the drafts say nothing that deep. */
  shiftEnd: number;
  /** How a room picks off the market board (the room model refitted on it). */
  room: StartupRoomModel;
  /** The still-there curve's spread on it (startupPicks.ts stillThere). */
  spread: number;
  /** Where the nth of each position went, by what the startup takes. */
  slots: Record<StartupClass, Record<RoomPos, SlotCurve>>;
  fitted: { at: string; drafts: number; kickers: number; rookies: number };
}

export const MARKET_BOARD = marketJson as unknown as MarketBoardModel;

/** The room model a board is played with. */
export const roomModelFor = (board: RoomBoard | null | undefined, market: MarketBoardModel = MARKET_BOARD): StartupRoomModel =>
  (board === "market" ? market.room : STARTUP_ROOM_MODEL);

/** How far rooms move a player of `pos` from a value site's `place` (1 = first), as a log: his place on the room's
 *  board is place × e^this before the board is put back in order. 0 for a position with no shift. */
export function marketShift(pos: string, place: number, model: Pick<MarketBoardModel, "shift" | "shiftEnd"> = MARKET_BOARD): number {
  const s = model.shift[pos as RoomPos];
  if (!s || s.at.length === 0 || !(place >= 1)) return 0;
  const x = Math.log(place);
  if (x <= s.at[0]) return s.by[0];
  for (let i = 1; i < s.at.length; i++) {
    if (x <= s.at[i]) return s.by[i - 1] + (s.by[i] - s.by[i - 1]) * (x - s.at[i - 1]) / (s.at[i] - s.at[i - 1]);
  }
  const last = s.at.length - 1, end = Math.log(Math.max(1, model.shiftEnd));
  if (!(end > s.at[last])) return s.by[last];
  return x >= end ? 0 : s.by[last] * (end - x) / (end - s.at[last]);
}

/**
 * A value site's order as the room's board with the ADP off: the keys best first. `place` is each player's place in
 * the value order among the players (1 = first). The order within a position never changes.
 */
export function marketBoardOrder(items: readonly { key: string; pos: string; place: number }[], model: Pick<MarketBoardModel, "shift" | "shiftEnd"> = MARKET_BOARD): string[] {
  const sorted = [...items].sort((a, b) => a.place - b.place || a.key.localeCompare(b.key));
  const last: Record<string, number> = {};
  const scored = sorted.map((it) => {
    let score = Math.log(Math.max(1, it.place)) + marketShift(it.pos, it.place, model);
    // A steep stretch of a shift must not put a position's later player ahead of its earlier one.
    if (last[it.pos] != null && score <= last[it.pos]) score = last[it.pos] + 1e-9;
    last[it.pos] = score;
    return { key: it.key, place: it.place, score };
  });
  scored.sort((a, b) => a.score - b.score || a.place - b.place || a.key.localeCompare(b.key));
  return scored.map((x) => x.key);
}

// ── The slots (shown, not read by the board) ─────────────────

/** How many of each position the slots are learned for at most. */
export const SLOT_DEPTH: Readonly<Record<RoomPos, number>> = { QB: 60, RB: 110, WR: 140, TE: 60 };

export const slotCurves = (kind: StartupClass, model: Pick<MarketBoardModel, "slots"> = MARKET_BOARD): Record<RoomPos, SlotCurve> => model.slots[kind];

export interface SlotRead { mid: number; lo: number; hi: number }

/** Where the nth of a position went (n from 1), among the players taken. Null past the ranks learned. */
export function slotOf(curve: SlotCurve | undefined, n: number): SlotRead | null {
  if (!curve || !(n >= 1) || n > curve.mid.length) return null;
  return { mid: curve.mid[n - 1], lo: curve.lo[n - 1], hi: curve.hi[n - 1] };
}

/**
 * A place among the players as a pick of the draft: the rookie picks a kicker stands for take picks of their own
 * (`kickerPicks`: the pick where rooms usually take each kicker, in order), so in a kicker startup the 40th player goes
 * a few picks after pick 40. With no kicker picks the place is the pick.
 */
export function placeToPick(place: number, kickerPicks: readonly number[] = []): number {
  let pick = place;
  for (const at of [...kickerPicks].sort((a, b) => a - b)) { if (at <= pick) pick++; else break; }
  return pick;
}
