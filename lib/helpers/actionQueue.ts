// ============================================================
// To-Do hub action list: every move the user's leagues need made in Sleeper,
// one item per move, built only from data the app already holds (no Sleeper
// calls of its own):
//   - lineup kinds from each league's LeagueLineupStatus — the Lineup Coach run
//     behind the League Overview dot, never a second calculation;
//   - roster kinds from getRosterSlotSummary — Roster Overview's counts over
//     Sleeper's raw player map (never the ESPN-overlaid one);
//   - a pickup (stage 17 of the 2026-11-29 prediction-model plan): the best
//     free agent the model sees breaking out in a league (Waiver Watch's
//     list, lib/helpers/waiverWatch.ts leagueBreakouts), one per league, not
//     in a league where the user's playoff odds are under
//     PICKUP_MIN_PLAYOFF_ODDS (a tanking team wants fewer points: reverse
//     Max PF sets the draft order in the user's leagues).
//   - To-Do follows Direction (site revamp R15a, the user's A-1 and follow-up 1,
//     12/02): in a league where the user's team is tanking (its Direction's
//     `tank`), only a swap that puts a bench player in for a starter who won't
//     play (Out, bye, or an empty slot: LeagueLineupStatus.fillSwaps, a coach
//     run that keeps every starter who plays) and gains at least the setting
//     (TANK_SWAP_MIN_GAIN_DEFAULT; "8pts vs 10pts isn't worth my time") stays.
//     No pickups, no slots to fill by an add, no late risks, no flex moves:
//     "a tanking team with one startable RB is left that way on purpose".
//     IR and roster-limit moves stay (they're about the roster, not points).
//   - Waivers by Direction (site revamp R15b): a team building or selling gets a
//     pickup only for a young player (waiverFocusOf / isYouthShot), and a young
//     player the user's scouting grade likes is never named "your lowest".
// Pure: useAppState builds the list, the To-Do hub renders it. Done marks live
// in localStorage (app/hooks/useTodoDone.ts); getActionState reads them.
// getAttentionLeagues / getStepIndex drive stepping through the leagues with a
// move left (app/hooks/useLeagueStepper.ts) in the hub's own By league order.
// The hub shows one tab per kind of chore (TODO_SECTION_OF, the user's 12/03
// layout); DOT_KINDS are the only kinds that light a league's sidebar dot.
// ============================================================
import { getRosterSlotSummary } from "./rosterSlots";
import { LINEUP_DELTA_FLOOR, lineupSlotLabel as slotLabel } from "./lineup";
import { getEarlyLockDay, isBeforeSundaySlate } from "./gameday";
import { getSleeperLeagueOrder } from "./leagueOrder";
import { getDropCandidates, isYouthShot, leagueBreakouts, type WaiverFocus } from "./waiverWatch";
import { baseWeeksLabel, type ModelJump } from "../projections/modelJumps";
import type {
  EarlyLockDay,
  LeagueLineupStatus,
  LeagueOverviewEntry,
  SleeperLeague,
  SleeperPlayer,
  TeamGameState,
} from "../types";

export type ActionKind =
  | "lineup" | "pivotRisk" | "emptySlot" | "overLimit" | "irStale" | "irEligible" | "pickup" | "sellWindow" | "draftClock"
  /** Money and commissioner chores (site revamp R11, lib/helpers/money/moneyTodo.ts). */
  | "myDues" | "commDues" | "commLineup"
  /** An offer another owner sent that the user logged and hasn't answered (site revamp R13, lib/helpers/home/offerTodo.ts). */
  | "offer";

/** A pickup item only where the user's playoff odds are at least this (%), or never simulated (the user's D8: under
 *  5% any week is a tank lane). */
export const PICKUP_MIN_PLAYOFF_ODDS = 5;

/** In a tanking league, a swap for a starter who won't play shows only when it gains at least this many points
 *  (the user, 12/02: "if its the difference of like 8pts vs 10 pts its not worth my time"). The user changes it on
 *  Settings & Upkeep → Settings or on To-Do's tanking line; saved to the account with the other settings (R17). */
export const TANK_SWAP_MIN_GAIN_DEFAULT = 3;
/** The choices the setting offers. */
export const TANK_SWAP_MIN_GAIN_OPTIONS = [0.5, 2, 3, 5, 8] as const;

/** The League Hub tab "Open in app" lands on. */
export type ActionAppTab = "STARTERS" | "ROSTERS";

export interface ActionItem {
  /** Stable for the same move all week — Done marks are stored against it. */
  key: string;
  kind: ActionKind;
  leagueId: string;
  leagueName: string;
  /** The players the move is about; By player lists the item under each. Empty for a
   *  league-wide item (over the roster limit). */
  playerIds: string[];
  title: string;
  detail: string;
  /** When it has to be done by (ms), or null when there's no clock on it. */
  deadline: number | null;
  /** How to read the deadline: "Locks" (a lineup change), "Swap by" (the last earlier-game
   *  backup's kickoff) or "Inactives" (the inactive call, when no bench player is left). */
  deadlineLabel: "Locks" | "Swap by" | "Inactives" | null;
  /** Past this the move can't be made (a lineup change's kickoff) or stops mattering (the
   *  inactive call) — the hub drops it. Null = it stays until the data changes. */
  expiresAt: number | null;
  /** Wednesday / Thursday / Friday / Saturday — a lineup change the League Overview's W/T/F/S flags price
   *  at LINEUP_DELTA_FLOOR or more, locking at that day's kickoff. */
  earlyLockDay: EarlyLockDay | null;
  /** Can't be made until the week turns over: his game has kicked off, so Sleeper has locked him
   *  (a stale IR player — user, 10/15: listed, marked "locked until next week"). Sorts after the
   *  league's moves that can be made now. */
  locked?: true;
  appTab: ActionAppTab;
  /** A money or commissioner chore opens the Management screen on this tab instead of the league page; an offer
   *  waiting opens the Trade screen's History in its league. */
  screen?: "MY_MONEY" | "COMMISSIONER" | "TRADE_HISTORY";
  /** Earliest moment in Sleeper the data behind the item can reflect; a Done mark is re-checked
   *  only against data newer than the click. */
  asOf: number | null;
}

export interface ActionQueueInput {
  leagues: SleeperLeague[];
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  /** useAppState's leagueLineupStatus — empty in the offseason, so only roster kinds remain. */
  lineupStatus: Record<string, LeagueLineupStatus | null>;
  /** Sleeper user id — whose roster in each league. */
  userId: string;
  /** Sleeper's raw player map: names, and IR eligibility for the roster kinds. */
  players: Record<string, SleeperPlayer>;
  /** The map the Lineup Coach ran on (ESPN's fresher statuses applied) — status words on the
   *  lineup kinds, so they match why the coach flagged them. Defaults to `players`. */
  lineupPlayers?: Record<string, SleeperPlayer>;
  /** This week's NFL scoreboard — a player whose game has kicked off is locked in Sleeper, so
   *  there's no "Move to IR" item for him until the week turns over. */
  scheduleByTeam?: Record<string, TeamGameState>;
  /** The model's jumps this week (useModelJumps) and the user's playoff odds per league (0-100, null = never
   *  simulated): the pickup items. Absent / null outside the season or before the jumps load. */
  pickups?: { jumps: ReadonlyMap<string, ModelJump>; playoffOdds: Record<string, number | null> } | null;
  /** Leagues where the user's team is tanking (its Direction's `tank`, the user's own lane call included): only the
   *  swaps for a starter who won't play, worth `tankSwapMinGain` or more. Absent / empty = every league is played
   *  to win (as while the Direction reads load). */
  tanking?: ReadonlySet<string> | null;
  /** Points a tanking league's swap has to gain (defaults to TANK_SWAP_MIN_GAIN_DEFAULT). */
  tankSwapMinGain?: number;
  /** League id → what a pickup looks for, from the user's Direction there (waiverFocusOf, site revamp R15b): "youth"
   *  only offers a young player. A league left out is "mix". */
  waiverFocus?: Record<string, WaiverFocus> | null;
  /** Young players the user's scouting grade likes (lib/helpers/likedYoung.ts): never named as "your lowest". */
  keepIds?: ReadonlySet<string> | null;
}

export const LINEUP_KINDS: readonly ActionKind[] = ["lineup", "pivotRisk", "emptySlot"];

// ── The To-Do screen's tabs (the user, 12/03) ─────────────────────────────────
// One tab per kind of chore, the moves made on a roster first, then the rest: "Lineup (6) · Late Risks (3) ·
// Trading (4) · Pickups (2) · Commissioner (1) · Money (5)". An empty slot is a lineup problem; IR moves and
// being over the roster limit have their own tab; On the clock shows only while the user is on it.

export const TODO_SECTIONS = [
  "ON_THE_CLOCK", "LINEUP", "LATE_RISK", "IR_ROSTER", "TRADING", "PICKUPS", "COMMISSIONER", "MONEY",
] as const;
export type TodoSection = typeof TODO_SECTIONS[number];

export const TODO_SECTION_OF: Record<ActionKind, TodoSection> = {
  draftClock: "ON_THE_CLOCK",
  lineup: "LINEUP", emptySlot: "LINEUP",
  pivotRisk: "LATE_RISK",
  irStale: "IR_ROSTER", irEligible: "IR_ROSTER", overLimit: "IR_ROSTER",
  offer: "TRADING", sellWindow: "TRADING",
  pickup: "PICKUPS",
  commDues: "COMMISSIONER", commLineup: "COMMISSIONER",
  myDues: "MONEY",
};

/** Each tab's name (the To-Do screen's row, Home's counts). */
export const TODO_SECTION_LABEL: Readonly<Record<TodoSection, string>> = {
  ON_THE_CLOCK: "On the clock", LINEUP: "Lineup", LATE_RISK: "Late Risks", IR_ROSTER: "IR / Roster",
  TRADING: "Trading", PICKUPS: "Pickups", COMMISSIONER: "Commissioner", MONEY: "Money",
};

/** What a move is called on its row (the To-Do screen's tags, Home's Needs doing). */
export const ACTION_KIND_LABEL: Readonly<Record<ActionKind, string>> = {
  lineup: "Lineup", pivotRisk: "Late risk", emptySlot: "Empty slot", overLimit: "Roster", irStale: "IR", irEligible: "IR",
  pickup: "Pickup", sellWindow: "Sell window", offer: "Offer waiting", draftClock: "On the clock",
  myDues: "Dues", commDues: "Commissioner", commLineup: "Commissioner",
};

/** What lights a league's gold dot in the sidebar (the user, 12/03): a lineup to set (a lineup change or a
 *  starting slot to fill) or being on the clock in its rookie draft. Nothing else does: a late risk, an IR
 *  move, dues, a pickup or a chore are found through the To-Do tab counts. */
export const DOT_KINDS: readonly ActionKind[] = ["lineup", "emptySlot", "draftClock"];

/** Leagues whose sidebar dot is lit at `now`: league id → how many dot items are open there (a move past its
 *  kickoff is gone; a Done one is out; a "Still showing" one counts). */
export function dotCountsByLeague(
  items: readonly ActionItem[],
  done: Record<string, DoneRecord>,
  now: number
): Map<string, number> {
  const out = new Map<string, number>();
  const dotItems = items.filter((i) => DOT_KINDS.includes(i.kind));
  for (const { item } of splitActionsByState(dotItems, done, now).visible) out.set(item.leagueId, (out.get(item.leagueId) ?? 0) + 1);
  return out;
}

const KIND_ORDER: Record<ActionKind, number> = {
  lineup: 0, pivotRisk: 1, emptySlot: 2, overLimit: 3, irStale: 4, irEligible: 5, pickup: 6, sellWindow: 7,
  // An offer waiting on the user (R13): ahead of the players to shop on the Trading tab.
  offer: 6.5,
  // On the clock in a rookie draft (draft night, Finder rework stage 29): ahead of everything in its league.
  draftClock: -1,
  // Money and commissioner chores: after everything made in Sleeper.
  myDues: 8, commDues: 9, commLineup: 10,
};

/** A league in Sleeper — opens the league on the web and in the phone app (user-verified 10/14).
 *  Sleeper's public API is read-only, so every To-Do move ends here. */
export const sleeperLeagueUrl = (leagueId: string) => `https://sleeper.com/leagues/${encodeURIComponent(leagueId)}`;

const DAY_NAME: Record<EarlyLockDay, string> = { Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday" };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Every open move across the user's leagues, most urgent first within each league (see
 *  compareActionItems); group with groupActionsByLeague / groupActionsByPlayer. */
export function buildActionQueue(input: ActionQueueInput): ActionItem[] {
  const { leagues, leagueOverviewData, lineupStatus, userId, players } = input;
  const lineupPlayers = input.lineupPlayers ?? players;
  const name = (id: string | null) => {
    if (!id) return "—";
    const p = players[id] ?? lineupPlayers[id];
    return p?.full_name || `${p?.first_name ?? ""} ${p?.last_name ?? ""}`.trim() || id;
  };
  const statusOf = (map: Record<string, SleeperPlayer>, id: string) =>
    map[id]?.injury_status || map[id]?.status || "";

  const items: ActionItem[] = [];
  for (const league of leagues) {
    const leagueId = league.league_id;
    const leagueName = league.name;
    const base = { leagueId, leagueName };
    // A tanking team (R15a): only the swaps for a starter who won't play, big enough to be worth the time.
    const tank = input.tanking?.has(leagueId) ?? false;
    const tankMinGain = input.tankSwapMinGain ?? TANK_SWAP_MIN_GAIN_DEFAULT;

    // ── Lineup kinds: straight off the Lineup Coach's status for this league ──
    const status = lineupStatus[leagueId];
    if (status) {
      // Below the dot's floor the dot is green — same rule here, so a 0.2-point FLEX tweak
      // doesn't sit on the list.
      // A tanking team lists only the fills (a player who plays in for a starter who won't), each worth the setting.
      const swaps = tank ? status.fillSwaps.filter((s) => s.delta >= tankMinGain) : status.delta >= LINEUP_DELTA_FLOOR ? status.swaps : [];
      if (swaps.length > 0) {
        const flaggedDays = new Set(
          status.earlyLocks.filter((e) => e.stake >= LINEUP_DELTA_FLOOR).map((e) => e.day)
        );
        for (const swap of swaps) {
          const day = swap.lockAt != null ? getEarlyLockDay(swap.lockAt) : null;
          items.push({
            ...base,
            key: `lineup:${leagueId}:${swap.inId}:${swap.outId ?? "empty"}`,
            kind: "lineup",
            playerIds: swap.outId ? [swap.inId, swap.outId] : [swap.inId],
            title: swap.outId ? `Start ${name(swap.inId)} over ${name(swap.outId)}` : `Start ${name(swap.inId)}`,
            detail: `${slotLabel(swap.slot)} · +${swap.delta.toFixed(1)} pts`,
            deadline: swap.lockAt,
            deadlineLabel: swap.lockAt != null ? "Locks" : null,
            expiresAt: swap.lockAt,
            earlyLockDay: day && flaggedDays.has(day) ? day : null,
            appTab: "STARTERS",
            asOf: status.asOf,
          });
        }
      }
      // An early-game starter in FLEX: no points in it, so no delta floor — the flex just has to
      // be clear of him before his game locks it (user, 11/12: "Change Cam Skattebo to a RB spot").
      // A tanking team: none of these (flex moves and late risks only protect points; an empty slot needs an add).
      for (const move of tank ? [] : status.flexMoves) {
        const from = slotLabel(move.fromSlot);
        items.push({
          ...base,
          key: `flexMove:${leagueId}:${move.playerId}:${move.toSlot}`,
          kind: "lineup",
          playerIds: move.swapWithId ? [move.playerId, move.swapWithId] : [move.playerId],
          title: `Move ${name(move.playerId)} from ${from} to ${slotLabel(move.toSlot)}`,
          detail: move.swapWithId
            ? `Plays ${DAY_NAME[move.day]} · swap him with ${name(move.swapWithId)} so ${from} holds a later game`
            : `Plays ${DAY_NAME[move.day]} · keep ${from} for a later game`,
          deadline: move.lockAt,
          deadlineLabel: "Locks",
          expiresAt: move.lockAt,
          earlyLockDay: move.day,
          appTab: "STARTERS",
          asOf: status.asOf,
        });
      }
      for (const risk of tank ? [] : status.pivotRisks) {
        const word = statusOf(lineupPlayers, risk.playerId) || "Risky";
        items.push({
          ...base,
          key: `pivotRisk:${leagueId}:${risk.playerId}`,
          kind: "pivotRisk",
          playerIds: [risk.playerId],
          title: `${name(risk.playerId)} could sit with no backup`,
          detail: risk.swapBy != null
            ? `${slotLabel(risk.slot)} · ${word} · start an earlier-game player instead, or add a backup who plays later`
            : `${slotLabel(risk.slot)} · ${word} · every bench option plays before inactives — add a backup who plays later`,
          deadline: risk.swapBy ?? risk.decisionAt,
          deadlineLabel: risk.swapBy != null ? "Swap by" : "Inactives",
          expiresAt: risk.decisionAt,
          earlyLockDay: null,
          appTab: "STARTERS",
          asOf: status.asOf,
        });
      }
      const seenSlots = new Map<string, number>();
      for (const empty of tank ? [] : status.emptySlots) {
        const slotKey = `${empty.slot}:${empty.playerId ?? "none"}`;
        const n = seenSlots.get(slotKey) ?? 0;
        seenSlots.set(slotKey, n + 1);
        const slot = slotLabel(empty.slot);
        items.push({
          ...base,
          key: `emptySlot:${leagueId}:${slotKey}:${n}`,
          kind: "emptySlot",
          playerIds: empty.playerId ? [empty.playerId] : [],
          title: empty.reason === "none"
            ? `No one to start at ${slot}`
            : empty.reason === "bye"
              ? `${name(empty.playerId)} is on bye at ${slot}`
              : `${name(empty.playerId)} won't play at ${slot}`,
          detail: empty.reason === "none"
            ? "No one on the roster fits this slot — add a player"
            : empty.reason === "bye"
              ? "No one else fits this slot — add a player"
              : `${statusOf(lineupPlayers, empty.playerId ?? "") || "Ruled out"} · no one else fits — add a player`,
          deadline: null,
          deadlineLabel: null,
          expiresAt: null,
          earlyLockDay: null,
          appTab: "STARTERS",
          asOf: status.asOf,
        });
      }
    }

    // ── Roster kinds: Roster Overview's counts, in season and out ─────────────
    const entry = leagueOverviewData[leagueId];
    const myRoster = entry?.rosters.find((r) => r.owner_id === userId);
    if (!entry || !myRoster) continue;
    const slots = getRosterSlotSummary(league, myRoster, players, input.scheduleByTeam);
    const asOf = entry.rostersAsOf ?? null;
    const rosterBase = {
      ...base, deadline: null, deadlineLabel: null, expiresAt: null, earlyLockDay: null, appTab: "ROSTERS" as const, asOf,
    };

    const over = slots.active.filled - slots.active.cap;
    if (slots.active.cap > 0 && over > 0) {
      items.push({
        ...rosterBase,
        key: `overLimit:${leagueId}`,
        kind: "overLimit",
        playerIds: [],
        title: `Over the roster limit by ${over}`,
        detail: `${slots.active.filled} / ${slots.active.cap} active · drop someone, or move one to IR or taxi`,
      });
    }
    const activeFull = slots.active.cap > 0 && slots.active.filled >= slots.active.cap;
    const lockedStale = new Set(slots.staleIrLockedIds);
    for (const id of slots.staleIrIds) {
      const word = statusOf(players, id);
      items.push({
        ...rosterBase,
        key: `irStale:${leagueId}:${id}`,
        kind: "irStale",
        playerIds: [id],
        title: `Move ${name(id)} off IR`,
        detail: `Sleeper lists him as ${word || "healthy"}, not IR-eligible here${activeFull ? " · active roster full — drop someone to activate him" : ""}`,
        ...(lockedStale.has(id) ? { locked: true as const } : {}),
      });
    }
    const openIr = slots.ir.cap - slots.ir.filled;
    for (const id of slots.irEligibleIds) {
      items.push({
        ...rosterBase,
        key: `irEligible:${leagueId}:${id}`,
        kind: "irEligible",
        playerIds: [id],
        title: `Move ${name(id)} to IR`,
        detail: `${statusOf(players, id) || "IR-eligible"} · ${plural(openIr, "open IR slot")}`,
      });
    }

    // ── Pickup: the best free agent the model sees breaking out here ──────────
    const pick = input.pickups;
    const odds = pick?.playoffOdds[leagueId];
    if (pick && !tank && (odds == null || odds >= PICKUP_MIN_PLAYOFF_ODDS)) {
      const rostered = new Set<string>();
      for (const r of entry.rosters) for (const pid of [...(r.players ?? []), ...(r.reserve ?? []), ...(r.taxi ?? [])]) rostered.add(pid);
      // A team building, selling or tanking only adds a young player (R15b).
      const youthOnly = input.waiverFocus?.[leagueId] === "youth";
      const best = leagueBreakouts(pick.jumps, rostered, players).find((b) => !youthOnly || isYouthShot(players[b.playerId]));
      if (best) {
        const drop = getDropCandidates(league, myRoster, players, input.keepIds)[0];
        const { jump } = best;
        items.push({
          ...rosterBase,
          key: `pickup:${leagueId}:${best.playerId}`,
          kind: "pickup",
          playerIds: [best.playerId],
          title: `Add ${name(best.playerId)}`,
          detail: `Breaking out: the model's line ${jump.from.toFixed(1)} → ${jump.to.toFixed(1)} a game since ${baseWeeksLabel(jump.baseWeeks)} · free agent here${drop ? ` · your lowest: ${name(drop.playerId)}` : ""}`,
        });
      }
    }
  }
  return items.sort(compareActionItems);
}

/** Earliest deadline first (untimed after), then moves that can be made now before locked ones,
 *  then lineup before roster kinds, then by title. */
export function compareActionItems(a: ActionItem, b: ActionItem): number {
  if (a.deadline !== b.deadline) {
    if (a.deadline == null) return 1;
    if (b.deadline == null) return -1;
    return a.deadline - b.deadline;
  }
  return Number(!!a.locked) - Number(!!b.locked)
    || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]
    || a.title.localeCompare(b.title);
}

// ── Done marks ────────────────────────────────────────────────────────────────

export interface DoneRecord {
  /** When the user marked it done (ms). */
  at: number;
  /** Marked done again after it came back — stays hidden for the rest of the week. */
  final?: boolean;
}

/** open: on the list. done: hidden. stillShowing: marked done, but data fetched after the click
 *  (asOf ≥ the click) still has it — back on the list, flagged. */
export type ActionState = "open" | "done" | "stillShowing";

export function getActionState(item: Pick<ActionItem, "asOf">, record: DoneRecord | undefined): ActionState {
  if (!record) return "open";
  if (record.final) return "done";
  return item.asOf != null && item.asOf >= record.at ? "stillShowing" : "done";
}

export interface VisibleAction {
  item: ActionItem;
  state: ActionState;
}

/** What the hub shows at `now`: `visible` (open or flagged "Still showing") and `hidden` (marked
 *  done). Items past `expiresAt` are in neither — the move can't be made any more. */
export function splitActionsByState(
  items: ActionItem[],
  done: Record<string, DoneRecord>,
  now: number
): { visible: VisibleAction[]; hidden: ActionItem[] } {
  const visible: VisibleAction[] = [];
  const hidden: ActionItem[] = [];
  for (const item of items) {
    if (item.expiresAt != null && now >= item.expiresAt) continue;
    const state = getActionState(item, done[item.key]);
    if (state === "done") hidden.push(item);
    else visible.push({ item, state });
  }
  return { visible, hidden };
}

// ── Views ─────────────────────────────────────────────────────────────────────

export interface LeagueActionGroup {
  league: SleeperLeague;
  items: ActionItem[];
  /** The league's earliest deadline, or null when nothing on it is timed. */
  deadline: number | null;
  /** Where "Open in app" goes: the most urgent item's tab. */
  appTab: ActionAppTab;
}

/** By league: one group per league. Leagues with a move due before Sunday's main slate (Wednesday / Thursday /
 *  Friday / Saturday games, Sunday-morning international games — isBeforeSundaySlate) come first,
 *  earliest deadline first; every other league follows in the user's Sleeper order (the user's
 *  call, 10/14), timed or not. */
export function groupActionsByLeague(items: ActionItem[], leagues: SleeperLeague[]): LeagueActionGroup[] {
  const byLeague = new Map<string, ActionItem[]>();
  for (const item of items) {
    const list = byLeague.get(item.leagueId) ?? [];
    list.push(item);
    byLeague.set(item.leagueId, list);
  }
  const groups: LeagueActionGroup[] = [];
  for (const league of leagues) {
    const list = byLeague.get(league.league_id);
    if (!list?.length) continue;
    const sorted = [...list].sort(compareActionItems);
    groups.push({ league, items: sorted, deadline: sorted[0].deadline, appTab: sorted[0].appTab });
  }
  const sleeperOrder = getSleeperLeagueOrder(leagues);
  const early = (g: LeagueActionGroup) => g.deadline != null && isBeforeSundaySlate(g.deadline);
  return groups.sort((a, b) => {
    const earlyA = early(a);
    if (earlyA !== early(b)) return earlyA ? -1 : 1;
    if (earlyA && a.deadline !== b.deadline) return a.deadline! - b.deadline!;
    return (sleeperOrder.get(a.league.league_id) ?? 0) - (sleeperOrder.get(b.league.league_id) ?? 0);
  });
}

// ── Stepping through leagues (League Hub bar, [ / ], command palette) ─────────

/** One league to step to and the League Hub tab it opens on. */
export interface LeagueStop {
  leagueId: string;
  appTab: ActionAppTab;
}

/** The leagues needing attention at `now` — every league with a move still on the To-Do list, in
 *  By league order (the same split + grouping the hub renders), each with its Open in app tab.
 *  `kinds` keeps only those kinds (a run started from one To-Do tab steps through that tab's leagues). */
export function getAttentionLeagues(
  items: ActionItem[],
  done: Record<string, DoneRecord>,
  leagues: SleeperLeague[],
  now: number,
  kinds?: readonly ActionKind[]
): LeagueStop[] {
  const { visible } = splitActionsByState(kinds ? items.filter((i) => kinds.includes(i.kind)) : items, done, now);
  return groupActionsByLeague(visible.map((v) => v.item), leagues).map((g) => ({
    leagueId: g.league.league_id,
    appTab: g.appTab,
  }));
}

/** A run through the leagues needing attention, fixed when it starts so the order and count don't
 *  shift under the user while projections reload or a roster poll lands. */
export interface LeagueStepSession {
  /** Sleeper user the run belongs to — a different account's run is ignored. */
  userId: string;
  stops: LeagueStop[];
  /** The stop the run last landed on; -1 before the first. */
  cursor: number;
}

/** Index of the stop Prev (-1) / Next (+1) goes to from the selected league: the one before / after
 *  it when it's on the list; off the list, Next goes to the stop after the last one landed on and
 *  Prev back to that stop. Null past either end. */
export function getStepIndex(
  session: Pick<LeagueStepSession, "stops" | "cursor">,
  selectedLeagueId: string | null,
  dir: 1 | -1
): number | null {
  const at = selectedLeagueId ? session.stops.findIndex((s) => s.leagueId === selectedLeagueId) : -1;
  const target = at >= 0 ? at + dir : dir > 0 ? session.cursor + 1 : session.cursor;
  return target >= 0 && target < session.stops.length ? target : null;
}
