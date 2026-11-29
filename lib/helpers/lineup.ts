// ============================================================
// Lineup slot helpers — position eligibility, kickoff-window
// rebalancing, and the shared greedy lineup-optimizer used by both
// the Starters tab ("Lineup Coach") and the League Overview status dot.
// ============================================================
import type { LineupCoachRow, SleeperPlayer } from "../types";

/** Points a suggested lineup change has to be worth before anything flags it: the League
 *  Overview dot stays green below it (projection recompute noise between two close players),
 *  the T/F/S flags need a stake this big, and the To-Do hub hides smaller lineup changes. */
export const LINEUP_DELTA_FLOOR = 0.5;

const hasOwn = (record: object, key: string) => Object.prototype.hasOwnProperty.call(record, key);

/** Who can fill each flex slot, by Sleeper's slot name, narrowest first. Every other slot takes
 *  only its own position. The one list every lineup builder reads (Lineup Coach, Simulator,
 *  Gameday bench regret, Power Rankings, Trade Finder, League Formats). */
export const FLEX_SLOT_POSITIONS: Readonly<Record<string, readonly ("QB" | "RB" | "WR" | "TE")[]>> = {
  REC_FLEX: ["WR", "TE"],  // W/T
  WRRB_FLEX: ["RB", "WR"], // W/R
  FLEX: ["RB", "WR", "TE"],
  SUPER_FLEX: ["QB", "RB", "WR", "TE"],
};

/** True for FLEX, W/T, W/R and SUPER_FLEX. */
export const isFlexSlot = (slot: string): boolean => hasOwn(FLEX_SLOT_POSITIONS, slot);

/** Returns the eligible positions for a given roster slot name. */
export const getLineupSlotEligiblePositions = (slot: string): readonly string[] =>
  isFlexSlot(slot) ? FLEX_SLOT_POSITIONS[slot] : [slot];

const SLOT_LABELS: Readonly<Record<string, string>> = { SUPER_FLEX: "SFLEX", REC_FLEX: "W/T", WRRB_FLEX: "W/R" };

/** A slot's short display name: SFLEX, W/T, W/R; anything else as Sleeper names it. */
export const lineupSlotLabel = (slot: string): string => (hasOwn(SLOT_LABELS, slot) ? SLOT_LABELS[slot] : slot);

/** Returns the human-readable lineup format string for a Sleeper league
 *  (e.g. "QB 1 • RB 2 • WR 3 • W/T 1 • SFLEX 1"). */
export const getLineupSettings = (
  league: { roster_positions?: string[] } | null | undefined
) => {
  const positions = league?.roster_positions || [];
  const counts: Record<string, number> = {};
  positions.forEach((pos: string) => {
    if (pos === "BN" || pos === "IR" || pos === "TAXI") return;
    counts[pos] = (counts[pos] || 0) + 1;
  });
  const order = ["QB", "RB", "WR", "TE", "FLEX", "WRRB_FLEX", "REC_FLEX", "SUPER_FLEX"];
  return order
    .filter((pos) => counts[pos])
    .map((pos) => `${lineupSlotLabel(pos)} ${counts[pos]}`)
    .join(" • ");
};

// Each slot list's "position -> slots it may fill" table. The Simulator reuses the same slot
// arrays thousands of times a run, so it's built once per array.
const slotIndexCache = new WeakMap<readonly string[], Map<string, number[]>>();
const slotIndexesByPosition = (slots: readonly string[]): Map<string, number[]> => {
  let byPosition = slotIndexCache.get(slots);
  if (!byPosition) {
    byPosition = new Map();
    slots.forEach((slot, index) => {
      for (const position of getLineupSlotEligiblePositions(slot)) {
        const list = byPosition!.get(position);
        if (list) list.push(index);
        else byPosition!.set(position, [index]);
      }
    });
    slotIndexCache.set(slots, byPosition);
  }
  return byPosition;
};

/**
 * The best starters for these slots, from candidates listed best first. Returns, for each slot,
 * the index into `candidates` of the player in it, or -1 when no one fits.
 *
 * Exact for any mix of slots. Filling the narrowest slot first only works while every flex holds
 * the next one (TE ⊂ FLEX ⊂ SUPER_FLEX). W/T and W/R overlap without nesting, so it can strand a
 * player: with one WR and one RB left, a WR put in W/R leaves W/T empty. Instead each candidate,
 * best first, is kept whenever everyone kept so far can still be seated, sliding earlier picks
 * between slots to make room. That gives the best lineup for any score that keeps this order.
 * Which slot each player lands in is arbitrary; seatLineup gives a readable layout.
 */
export function pickLineupSlots<T>(
  slots: readonly string[],
  candidates: readonly T[],
  positionOf: (candidate: T) => string
): number[] {
  const byPosition = slotIndexesByPosition(slots);
  const owner: number[] = new Array(slots.length).fill(-1);
  const seenInRound: number[] = new Array(slots.length).fill(-1);
  let round = 0;
  let filled = 0;
  // Seat candidate c, moving others along a chain of slots if needed. Nothing changes on failure.
  const seat = (c: number): boolean => {
    const options = byPosition.get(positionOf(candidates[c])) ?? [];
    for (const s of options) {
      if (owner[s] === -1) { owner[s] = c; return true; }
    }
    for (const s of options) {
      if (seenInRound[s] === round) continue;
      seenInRound[s] = round;
      if (seat(owner[s])) { owner[s] = c; return true; }
    }
    return false;
  };
  for (let c = 0; c < candidates.length && filled < slots.length; c++) {
    if (!byPosition.has(positionOf(candidates[c]))) continue;
    round++;
    if (seat(c)) filled++;
  }
  return owner;
}

/**
 * Seats a chosen set of starters (best first, all of whom fit together) in a fixed, readable way:
 * narrowest slot first, each taking the best remaining starter it can hold while the rest can
 * still be seated. A position's best players sit in its own slots and the flexes get the rest.
 * Returns the starter in each slot, or null.
 */
export function seatLineup<T>(
  slots: readonly string[],
  chosen: readonly T[],
  positionOf: (candidate: T) => string
): (T | null)[] {
  const seated: (T | null)[] = new Array(slots.length).fill(null);
  const order = slots
    .map((slot, index) => ({ index, width: getLineupSlotEligiblePositions(slot).length }))
    .sort((a, b) => a.width - b.width || a.index - b.index)
    .map((entry) => entry.index);
  const openSlots = new Set(order);
  let waiting = [...chosen];
  for (const s of order) {
    openSlots.delete(s);
    const rest = slots.filter((_, index) => openSlots.has(index));
    const eligible = getLineupSlotEligiblePositions(slots[s]);
    const pick = waiting.findIndex((candidate, i) => {
      if (!eligible.includes(positionOf(candidate))) return false;
      const others = waiting.filter((_, j) => j !== i);
      return pickLineupSlots(rest, others, positionOf).filter((owner) => owner >= 0).length === others.length;
    });
    if (pick >= 0) {
      seated[s] = waiting[pick];
      waiting = waiting.filter((_, j) => j !== pick);
    }
  }
  return seated;
}

/** True when a player is tagged Out, IR, or Doubtful — the coach should not
 *  recommend starting them even if a stale projection still ranks them
 *  highly. Deliberately narrower than the injury badges elsewhere in the app
 *  (Questionable/PUP/Suspended players are still recommendable). */
export const isInjuryExcludedFromLineup = (player: SleeperPlayer | null | undefined): boolean => {
  if (!player) return false;
  const s = `${player.injury_status || player.status || ""}`.toLowerCase();
  return /\bout\b|\bir\b|doubtful/.test(s);
};

/** Reorders a lineup so that players with earlier kickoffs move into
 *  locked positional slots from a flex slot (W/T, W/R, FLEX, SUPER_FLEX)
 *  where eligible. No-ops when kickoff data is unavailable. */
export const rebalanceLineupForKickoffWindows = (
  lineup: LineupCoachRow[],
  hasKickoffData: boolean,
  /** Player ids whose game has already started — computeSuggestedLineup has
   *  already pinned these to their exact current slot, so this pass must
   *  never move them (as either the displaced player or the mover). */
  gameStartedPlayerIds: Set<string> = new Set()
) => {
  if (!hasKickoffData) return lineup;

  const nextLineup = [...lineup];
  const getKickoffSortValue = (row: { kickoffAt: number | null }) =>
    row.kickoffAt ?? Number.MAX_SAFE_INTEGER;

  const tryMoveEarlierPlayerIntoLockedSlot = (
    lockedSlot: string,
    flexSlot: string
  ) => {
    const lockedIndexes = nextLineup
      .map((row, index) => ({ row, index }))
      .filter(
        ({ row }) =>
          row.slot === lockedSlot &&
          row.player?.player_id &&
          !gameStartedPlayerIds.has(row.player.player_id)
      );

    lockedIndexes.forEach(({ row: lockedRow, index: lockedIndex }) => {
      // Recomputed fresh on every locked slot, not hoisted above the loop:
      // each swap below changes who currently occupies the FLEX slots, so a
      // stale snapshot would keep re-selecting (and re-clobbering) the same
      // candidate for every locked slot of this position instead of moving
      // on to the next-best one.
      const flexIndexes = nextLineup
        .map((row, index) => ({ row, index }))
        .filter(
          ({ row }) =>
            row.slot === flexSlot &&
            row.player?.player_id &&
            !gameStartedPlayerIds.has(row.player.player_id)
        );

      const swapCandidate = flexIndexes
        .filter(({ row }) => row.player?.position === lockedSlot)
        .sort((a, b) => getKickoffSortValue(a.row) - getKickoffSortValue(b.row))[0];
      if (!swapCandidate) return;

      const lockedKickoff = getKickoffSortValue(lockedRow);
      const flexKickoff   = getKickoffSortValue(swapCandidate.row);
      if (flexKickoff >= lockedKickoff) return;

      nextLineup[lockedIndex]           = { ...swapCandidate.row, slot: lockedSlot };
      nextLineup[swapCandidate.index]   = { ...lockedRow, slot: flexSlot };
    });
  };

  // Narrowest flex first (W/T, W/R, FLEX, SUPER_FLEX). A positional slot only ever holds its own
  // position, so whoever it gives up can always take the flex.
  Object.entries(FLEX_SLOT_POSITIONS).forEach(([flexSlot, positions]) =>
    positions.forEach((slot) => tryMoveEarlierPlayerIntoLockedSlot(slot, flexSlot))
  );

  return nextLineup;
};

export interface SuggestedLineupInput {
  /** League's roster_positions, already filtered of BN/IR/TAXI. */
  rosterPositions: string[];
  starters: string[] | null | undefined;
  playerIds: string[] | null | undefined;
  players: Record<string, SleeperPlayer>;
  /** Score used for the DISPLAYED value and for ranking replacement candidates. */
  scoreFn: (id: string) => number;
  /** Score used to pick the best slot-fill candidate — defaults to scoreFn.
   *  Lets callers rank by a different criterion (e.g. Starters tab's "Lean
   *  Volatile" ceiling toggle) while keeping displayed scores consistent. */
  rankScoreFn?: (id: string) => number;
  kickoffFn?: (id: string) => number | null;
  hasKickoffData: boolean;
  /** Returns true once a player's own game has already started (Live or
   *  Final) — Sleeper locks a roster slot at kickoff, so a player who isn't
   *  already starting can no longer be added to the lineup once this is
   *  true. Callers with access to a real per-team schedule (see
   *  resolveGameState in lib/helpers/gameday.ts) should pass this instead of
   *  relying on `hasKickoffData`/`kickoffFn` alone — projection sources
   *  don't reliably populate per-player kickoff timestamps, so that
   *  fallback is used only when this isn't provided. */
  isLockedFn?: (id: string) => boolean;
  /** Players to treat like an Out tag this week on top of their official
   *  status — the user marked them out, or this week's ESPN note says they're
   *  unlikely to play (see isAvailabilityExcluded in lineupAvailability.ts). */
  isExcludedFn?: (id: string) => boolean;
  /** Players whose team has no game this week (bye). They count as 0, and the coach starts one
   *  only when nobody else on the roster, healthy or not, can fill the slot. */
  isByeFn?: (id: string) => boolean;
  /** Players to hold exactly where they are (their starting slot, or the bench) as if their
   *  game had kicked off, while still scoring them as not yet played. Prices what a lineup
   *  loses if an early game locks with no change made (getEarlyLockStake). */
  holdFn?: (id: string) => boolean;
}

export interface SuggestedLineupSwap {
  slot: string;
  suggested: SleeperPlayer;
  current: SleeperPlayer | null;
  delta: number;
}

export interface SuggestedLineupResult {
  currentStarterRows: LineupCoachRow[];
  lineup: LineupCoachRow[];
  /** Suggested-lineup players who differ from the current starters — empty
   *  means the current lineup already matches the suggestion. */
  swaps: SuggestedLineupSwap[];
  currentLineupScore: number;
  suggestedLineupScore: number;
}

/** Fills every open roster slot with the best still-available eligible
 *  players (pickLineupSlots: exact even with W/T and W/R together), seats
 *  them readably (seatLineup), then diffs the result against the current
 *  starters to report what would change. Pure function — reused by
 *  the Starters tab (StartersTab.tsx) for the currently selected league and
 *  by the League Overview status dot (useAppState.ts) across every league,
 *  so both can never disagree about whether a lineup is already optimal.
 *  `now` defaults to the real clock — overridable so tests can fix "already
 *  started" checks to a known instant. */
export function computeSuggestedLineup(
  input: SuggestedLineupInput,
  now: number = Date.now()
): SuggestedLineupResult {
  const { rosterPositions, starters, playerIds, players, scoreFn, hasKickoffData } = input;
  const rankScoreFn = input.rankScoreFn ?? scoreFn;
  const kickoffFn = input.kickoffFn ?? (() => null);
  const isExcluded = (id: string, p: SleeperPlayer) =>
    isInjuryExcludedFromLineup(p) || (input.isExcludedFn?.(id) ?? false);
  const isBye = (id: string) => input.isByeFn?.(id) ?? false;
  const myPlayerIds = playerIds ?? [];
  const used = new Set<string>();
  const initialLineup: LineupCoachRow[] = [];

  // Whether a player's own NFL game has already started (Live or Final) —
  // shared by the "can't be newly added" bench check below AND the "can't be
  // moved at all" starter check. Prefers the caller's real-schedule-backed
  // isLockedFn; falls back to the kickoff-timestamp heuristic (only reliable
  // when hasKickoffData is true) when no isLockedFn was supplied.
  const hasGameStarted = (id: string) => {
    if (input.isLockedFn) return input.isLockedFn(id);
    if (!hasKickoffData) return false;
    const kickoffAt = kickoffFn(id);
    return kickoffAt != null && now >= kickoffAt;
  };
  // Whether a player can't move: his game has started, or the caller is holding him in place.
  // Scoring below still reads hasGameStarted, so a held player who won't play stays at 0.
  const isFrozen = (id: string) => hasGameStarted(id) || (input.holdFn?.(id) ?? false);

  // What a player is expected to score in THIS lineup. A player the coach
  // treats as out (Out/IR/Doubtful tag, marked out, ESPN "unlikely to play")
  // counts as 0 until his game starts — a projection doesn't zero out when the
  // news breaks, so otherwise benching him reads as a points LOSS and the
  // swap's delta (and the League Overview dot) hides exactly the case that
  // matters. Once his game has started the real result takes over. A player
  // on bye has no game to start, so he stays at 0 all week.
  const expectedScore = (id: string) => {
    const p = players[id];
    if (isBye(id)) return 0;
    return p && isExcluded(id, p) && !hasGameStarted(id) ? 0 : scoreFn(id);
  };

  const currentStarterRows: LineupCoachRow[] = rosterPositions.map((slot, index) => {
    const starterId = String(starters?.[index] || "");
    const starterPlayer = starterId ? players[starterId] : null;
    return {
      slot,
      player: starterPlayer,
      score: starterPlayer ? expectedScore(starterPlayer.player_id) : 0,
      kickoffAt: starterPlayer ? kickoffFn(starterPlayer.player_id) : null,
    };
  });

  const currentStarterIds = new Set(
    currentStarterRows.map((r) => r.player?.player_id).filter((id): id is string => !!id)
  );

  // Sleeper locks a player's roster slot at their own kickoff — once their
  // game has started, they can stay wherever they already are but can't be
  // newly added to the lineup. A bench player whose game is already Live or
  // Final is therefore never a legal swap-in, so exclude them from the fill
  // pool entirely (already-starting players are exempt since keeping them
  // put isn't a move).
  const isLockedOut = (id: string) => !currentStarterIds.has(id) && isFrozen(id);

  // A currently-starting player whose own game has already started is locked
  // to their EXACT current slot for the rest of the week — Sleeper doesn't
  // allow moving anyone out of, into, or within the lineup once their game is
  // live, and the real-world result can't be undone. Pre-assign these by
  // roster-position index before the greedy fill runs, so nothing below (not
  // even a rankScoreFn/injury-driven pick) can bump them to the bench or
  // shuffle their slot. A held starter (holdFn) is pinned the same way.
  const lockedSlotIndexes = new Map<number, SleeperPlayer>();
  currentStarterRows.forEach((row, index) => {
    if (row.player?.player_id && isFrozen(row.player.player_id)) {
      lockedSlotIndexes.set(index, row.player);
    }
  });
  const gameStartedStarterIds = new Set(
    Array.from(lockedSlotIndexes.values()).map((p) => p.player_id)
  );
  // Seed `used` with every locked player BEFORE the fill loop runs. Without
  // this, a locked player is only added to `used` once the loop reaches
  // their own pinned index — but isLockedOut() deliberately exempts
  // already-starting players (so pinning them doesn't fight itself), which
  // meant an EARLIER slot in iteration order could still pick that same
  // player as a fresh candidate (nothing was blocking it yet), and then the
  // loop would ALSO pin them into their real slot when it got there —
  // placing one player into two lineup rows and inflating the suggested
  // score without ever registering as a "swap" (they're already a current
  // starter either way, so the diff against currentStarterIds stays quiet).
  gameStartedStarterIds.forEach((id) => used.add(id));

  // Fill every slot that isn't pinned at once (pickLineupSlots), best first. Don't recommend an
  // Out/IR/Doubtful (or marked-out) player over a healthy one even if a stale projection still
  // ranks him higher, but rather than leave a slot empty, fall back to him when no healthy
  // eligible player exists. A player on bye comes last of all: an injured player might still play.
  const openIndexes = rosterPositions.map((_, index) => index).filter((index) => !lockedSlotIndexes.has(index));
  const openSlots = openIndexes.map((index) => rosterPositions[index]);
  const tier = (id: string, p: SleeperPlayer) => (isBye(id) ? 0 : isExcluded(id, p) ? 1 : 2);
  const candidates = myPlayerIds
    .filter((id) => !used.has(id) && !isLockedOut(id) && !!players[id])
    .map((id) => ({ id, p: players[id], tier: tier(id, players[id]), rank: rankScoreFn(id) }))
    .sort((a, b) => b.tier - a.tier || b.rank - a.rank);
  const positionOf = (c: { p: SleeperPlayer }) => c.p.position;
  const chosen = pickLineupSlots(openSlots, candidates, positionOf)
    .filter((index) => index >= 0)
    .sort((a, b) => a - b)
    .map((index) => candidates[index]);
  const seated = seatLineup(openSlots, chosen, positionOf);
  const seatedAt = new Map(openIndexes.map((rosterIndex, k) => [rosterIndex, seated[k]]));

  rosterPositions.forEach((slot, index) => {
    const lockedPlayer = lockedSlotIndexes.get(index);
    if (lockedPlayer) {
      used.add(lockedPlayer.player_id);
      initialLineup.push({
        slot,
        player: lockedPlayer,
        score: expectedScore(lockedPlayer.player_id),
        kickoffAt: kickoffFn(lockedPlayer.player_id),
      });
      return;
    }
    const best = seatedAt.get(index);
    if (best) {
      used.add(best.id);
      initialLineup.push({ slot, player: best.p, score: expectedScore(best.id), kickoffAt: kickoffFn(best.id) });
    } else {
      initialLineup.push({ slot, player: null, score: 0, kickoffAt: null });
    }
  });

  const lineup = rebalanceLineupForKickoffWindows(initialLineup, hasKickoffData, gameStartedStarterIds);

  const newStarterIds = new Set(
    lineup.map((r) => r.player?.player_id).filter((id): id is string => !!id)
  );

  // Players currently starting who are NOT in the optimized lineup — these go to the bench.
  // Sort lowest-score first so they pair with the cheapest replacements first.
  const benchedPool: SleeperPlayer[] = currentStarterRows
    .map((r) => r.player)
    .filter((p): p is SleeperPlayer => !!p && !newStarterIds.has(p.player_id))
    .sort((a, b) => expectedScore(a.player_id) - expectedScore(b.player_id));

  const swaps: SuggestedLineupSwap[] = lineup
    .map(({ slot, player, score }) => {
      if (!player?.player_id) return null;
      // Skip players who were already starting — their slot may have shifted (e.g.,
      // FLEX 1 → FLEX 2) but that's an internal shuffle, not a real lineup change.
      if (currentStarterIds.has(player.player_id)) return null;

      const eligible = getLineupSlotEligiblePositions(slot);
      let matchIdx = benchedPool.findIndex((p) => eligible.includes(p.position));
      if (matchIdx === -1 && benchedPool.length > 0) matchIdx = 0;
      const replaced = matchIdx >= 0 ? benchedPool.splice(matchIdx, 1)[0] : null;
      const replacedScore = replaced ? expectedScore(replaced.player_id) : 0;
      return { slot, suggested: player, current: replaced, delta: score - replacedScore };
    })
    .filter((s): s is SuggestedLineupSwap => !!s);

  const currentLineupScore = currentStarterRows.reduce((sum, row) => sum + (row.score || 0), 0);
  const suggestedLineupScore = lineup.reduce((sum, row) => sum + (row.score || 0), 0);

  return { currentStarterRows, lineup, swaps, currentLineupScore, suggestedLineupScore };
}

/** An early-game starter sitting in a flex slot who belongs in a positional slot. */
export interface FlexSlotMove {
  player: SleeperPlayer;
  /** The flex slot (FLEX, W/T, W/R or SUPER_FLEX) he starts in now. */
  fromSlot: string;
  /** The positional slot to put him in. */
  toSlot: string;
  /** The starter to trade places with in Sleeper: he holds `toSlot` now, plays later, and takes
   *  the flex. Null when the coach fills the flex another way (from the bench, or a chain of
   *  moves) — the Starters tab's Suggested Lineup shows the full layout. */
  swapWith: SleeperPlayer | null;
}

/** Starters in an early game (`isEarlyFn`, e.g. Thursday night, not yet kicked off) who sit in
 *  a flex slot while the suggested lineup has them in a positional slot and a later-game
 *  starter in that flex. Sleeper locks the flex at his kickoff, so leaving him there throws away
 *  the late swap the flex is for. Reads one coach run as is (rebalanceLineupForKickoffWindows does
 *  the moving; it needs real kickoffs on the rows) — no points change, so no swap or delta. */
export function getFlexSlotMoves(
  result: Pick<SuggestedLineupResult, "currentStarterRows" | "lineup">,
  isEarlyFn: (id: string) => boolean
): FlexSlotMove[] {
  const { currentStarterRows, lineup } = result;
  const moves: FlexSlotMove[] = [];
  currentStarterRows.forEach((row, index) => {
    const player = row.player;
    if (!player || !isFlexSlot(row.slot) || !isEarlyFn(player.player_id)) return;
    const suggestedAt = lineup.findIndex((r) => r.player?.player_id === player.player_id);
    // Benched by the suggestion (a swap of its own), or still in a flex.
    if (suggestedAt < 0 || isFlexSlot(lineup[suggestedAt].slot)) return;
    // Rows line up by roster position, so lineup[index] is who the coach puts in his flex.
    const nextFlex = lineup[index];
    if (!nextFlex?.player || nextFlex.kickoffAt == null || row.kickoffAt == null) return;
    if (nextFlex.kickoffAt <= row.kickoffAt) return;

    // One tap-and-swap in Sleeper when the new flex player is starting now in a slot he can take.
    const partnerRow = currentStarterRows.find((r) => r.player?.player_id === nextFlex.player?.player_id);
    const direct = !!partnerRow && !isFlexSlot(partnerRow.slot)
      && getLineupSlotEligiblePositions(partnerRow.slot).includes(player.position);
    moves.push({
      player,
      fromSlot: row.slot,
      toSlot: direct ? partnerRow.slot : lineup[suggestedAt].slot,
      swapWith: direct ? nextFlex.player : null,
    });
  });
  return moves;
}

export interface EarlyLockStake {
  /** Points the suggested lineup loses if the early game kicks off with no change made. */
  points: number;
  /** Early-game players the suggestion moves: into or out of the lineup, or to another slot. */
  moves: SleeperPlayer[];
}

/** What's riding on an early game (e.g. Thursday night) before it locks: the suggested
 *  lineup's points minus the best lineup still reachable once that game's players are held
 *  where they stand. 0 when the suggestion can wait until after it kicks off. `isEarlyFn`
 *  should be true only for players whose early game hasn't started. */
export function getEarlyLockStake(
  input: SuggestedLineupInput,
  isEarlyFn: (id: string) => boolean,
  now: number = Date.now()
): EarlyLockStake {
  if (!(input.playerIds ?? []).some(isEarlyFn)) return { points: 0, moves: [] };

  const suggested = computeSuggestedLineup(input, now);
  const held = computeSuggestedLineup({ ...input, holdFn: isEarlyFn }, now);

  const slotById = (rows: LineupCoachRow[]) =>
    new Map(rows.flatMap((r) => (r.player ? [[r.player.player_id, r.slot] as const] : [])));
  const before = slotById(suggested.currentStarterRows);
  const after = slotById(suggested.lineup);
  const moves = (input.playerIds ?? [])
    .filter((id) => isEarlyFn(id) && before.get(id) !== after.get(id))
    .map((id) => input.players[id])
    .filter((p): p is SleeperPlayer => !!p);

  return {
    points: Math.max(0, suggested.suggestedLineupScore - held.suggestedLineupScore),
    moves,
  };
}
