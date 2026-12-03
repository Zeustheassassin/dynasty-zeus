// ============================================================
// To-Do hub Waiver Watch: per league, the two free agents whose dynasty value
// rose most over the last week next to the user's two lowest-value players, so
// a pickup worth more than the worst player on the roster stands out. Built
// only from data the app already holds (no Sleeper calls):
//   - the 7-day rise from two daily player_value_history snapshots (migration
//     047 — the shared FantasyCalc 2QB value, read by useWeeklyValueRisers);
//   - who's rostered from the League Overview rosters;
//   - current values from players[id].value — the same raw FantasyCalc 2QB
//     number Roster Overview reads, so 1QB leagues read QBs high.
// Stage 17 of the 2026-11-29 prediction-model plan (the user's M8: "value
// first + breakout combo"): the value risers stay first; a riser the model
// also sees breaking out (lib/projections/modelJumps.ts: his weekly line up
// 3+ points and 30% in a few weeks) gets a Breakout badge, and up to
// WAIVER_BREAKOUT_COUNT more free agents the model sees breaking out are
// listed under them (biggest line first), whatever their value did.
// Site revamp R15b (the user's F-7, 12/02: "who only, decided by team
// direction"): each league's list follows the user's Direction there —
// a team pushing gets points now (the model's breakouts), a team building,
// selling or tanking gets young players only, a team retooling gets both
// (waiverFocusOf). And a young player the user's scouting grade likes is
// never offered up as "your lowest" in his first two seasons (the user holds
// RB darts longer than the market says): getDropCandidates' `keep`.
// Pure: the Waiver Watch tab builds and renders it.
// ============================================================
import { isReserveEligible } from "../../components/AlertsPage/alertsPageHelpers";
import { getRosterSlotSummary } from "./rosterSlots";
import { getSleeperLeagueOrder } from "./leagueOrder";
import type { LeagueOverviewEntry, SleeperLeague, SleeperPlayer, SleeperRoster } from "../types";
import type { ModelJump } from "../projections/modelJumps";
import type { TeamDirection } from "./direction/teamDirection";

/** Rising free agents and drop candidates shown per league. */
export const WAIVER_WATCH_COUNT = 2;
/** Free agents the model sees breaking out, listed beside the value risers. */
export const WAIVER_BREAKOUT_COUNT = 2;
/** How far back the rise is measured — the base snapshot is the newest one at least this many
 *  days older than the latest. */
export const WAIVER_RISE_DAYS = 7;

/** Positions FantasyCalc values. K/DEF never go on the drop list (user rule 10/14), and an IDP
 *  player would read as worthless here only because FantasyCalc doesn't price IDP. */
const VALUED_POSITIONS = new Set(["QB", "RB", "WR", "TE"]);

/** What a league's waiver list looks for, from the user's Direction there (R15b). */
export type WaiverFocus = "production" | "youth" | "mix";

export const WAIVER_FOCUS_LABEL: Record<WaiverFocus, string> = {
  production: "Points now",
  youth: "Young players only",
  mix: "Points and youth",
};

/** Pushing: points now. Building, selling or tanking: youth shots only. Retooling, or no Direction read yet: both. */
export function waiverFocusOf(direction: Pick<TeamDirection, "lane" | "tank"> | null | undefined): WaiverFocus {
  if (!direction) return "mix";
  if (direction.tank || direction.lane === "build" || direction.lane === "sell") return "youth";
  return direction.lane === "push" ? "production" : "mix";
}

/** A youth shot: in his first three NFL seasons, or this age or younger. */
export const YOUTH_MAX_YEARS_EXP = 2;
export const YOUTH_MAX_AGE = 24;

export function isYouthShot(player: Pick<SleeperPlayer, "years_exp" | "age"> | null | undefined): boolean {
  if (!player) return false;
  if (player.years_exp != null && player.years_exp <= YOUTH_MAX_YEARS_EXP) return true;
  return player.age != null && player.age <= YOUTH_MAX_AGE;
}

export interface ValueSnapshotRow {
  player_id: string;
  value: number;
}

export interface ValueRiser {
  playerId: string;
  /** Value in the base snapshot (≥ WAIVER_RISE_DAYS older than the latest). */
  from: number;
  /** Value in the latest snapshot. */
  to: number;
  gain: number;
}

/** The ISO date `days` before an ISO date (`YYYY-MM-DD`), in UTC — the snapshot table's dates are
 *  the cron's UTC day. */
export function isoDaysBefore(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/** Every player whose value went up between the two snapshots, biggest raw gain first (ties by
 *  id, so the order is stable). A player missing from the base snapshot is left out: he was below
 *  FantasyCalc's list then, so his starting value — and his gain — is unknown, not zero. */
export function computeValueRisers(latest: ValueSnapshotRow[], base: ValueSnapshotRow[]): ValueRiser[] {
  const baseValue = new Map(base.map((row) => [row.player_id, row.value]));
  const risers: ValueRiser[] = [];
  for (const row of latest) {
    const from = baseValue.get(row.player_id);
    if (from == null) continue;
    const gain = row.value - from;
    if (gain > 0) risers.push({ playerId: row.player_id, from, to: row.value, gain });
  }
  return risers.sort((a, b) => b.gain - a.gain || a.playerId.localeCompare(b.playerId));
}

export interface DropCandidate {
  playerId: string;
  /** players[id].value; 0 = not on FantasyCalc's list at all. */
  value: number;
  /** In an IR slot — on the list only because more IR-eligible players than IR slots. */
  onIr: boolean;
}

/** The roster's lowest-value players, lowest first (ties by name). Leaves out taxi, K/DEF (and
 *  any position FantasyCalc doesn't value) and IR — except: a stale-IR player (Sleeper no longer
 *  lists him as eligible) counts as active, and when the roster's IR-eligible players outnumber
 *  the IR slots the IR players count too, since someone has to give (user rule 10/14:
 *  3 slots + 5 eligible → include IR). Eligibility is Sleeper's own designation via
 *  isReserveEligible, never ESPN's. */
export function getDropCandidates(
  league: Pick<SleeperLeague, "roster_positions" | "settings">,
  roster: Pick<SleeperRoster, "players" | "reserve" | "taxi">,
  players: Record<string, SleeperPlayer>,
  /** Never offered up: the young players the user's scouting grade likes (lib/helpers/likedYoung.ts, R15b). */
  keep?: ReadonlySet<string> | null
): DropCandidate[] {
  const slots = getRosterSlotSummary(league, roster, players);
  const reserveSet = new Set(roster.reserve ?? []);
  const taxiSet = new Set(roster.taxi ?? []);
  const staleIr = new Set(slots.staleIrIds);
  const allPlayers = roster.players ?? [];

  // Taxi players can't be IR'd, so they don't count toward the overflow either.
  const eligibleCount = allPlayers.filter((pid) => {
    const p = players[pid];
    return !taxiSet.has(pid) && !!p && isReserveEligible(p, league.settings);
  }).length;
  const irOverflow = eligibleCount > slots.ir.cap;

  const nameOf = (pid: string) => players[pid]?.full_name ?? pid;
  return allPlayers
    .filter((pid) => {
      if (taxiSet.has(pid) || keep?.has(pid)) return false;
      if (!VALUED_POSITIONS.has(players[pid]?.position ?? "")) return false;
      return !reserveSet.has(pid) || staleIr.has(pid) || irOverflow;
    })
    .map((pid) => ({
      playerId: pid,
      value: players[pid]?.value ?? 0,
      onIr: reserveSet.has(pid) && !staleIr.has(pid),
    }))
    .sort((a, b) => a.value - b.value || nameOf(a.playerId).localeCompare(nameOf(b.playerId)));
}

export interface WaiverRiser extends ValueRiser {
  /** Current value (players[id].value, else the latest snapshot) — what the drop list is
   *  compared against. */
  value: number;
  /** Worth more than the user's lowest-value player in this league. */
  beatsLowest: boolean;
  /** The model sees him breaking out (an up jump), else null. */
  breakout: ModelJump | null;
}

/** A free agent the model sees breaking out (not already a value riser). */
export interface WaiverBreakout {
  playerId: string;
  jump: ModelJump;
  /** players[id].value (0 = not on FantasyCalc's list). */
  value: number;
}

export interface WaiverWatchRow {
  league: SleeperLeague;
  risers: WaiverRiser[];
  lowest: DropCandidate[];
  breakouts: WaiverBreakout[];
  /** What the list looks for here, from the user's Direction (R15b). */
  focus: WaiverFocus;
  /** Best rising free agent's value less the lowest player's, when positive — how much of an
   *  upgrade the pickup is. Null when no riser beats the lowest. */
  upgrade: number | null;
}

export interface WaiverWatchInput {
  leagues: SleeperLeague[];
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  userId: string;
  players: Record<string, SleeperPlayer>;
  /** computeValueRisers' list, biggest gain first. */
  risers: ValueRiser[];
  /** The model's jumps this week by Sleeper id (useModelJumps); null outside the season or before they load. */
  jumps?: ReadonlyMap<string, ModelJump> | null;
  /** League id → what its list looks for (waiverFocusOf the user's Direction there); a league left out is "mix". */
  focus?: Record<string, WaiverFocus> | null;
  /** Young players the user's scouting grade likes: never on "your lowest" (lib/helpers/likedYoung.ts). */
  keep?: ReadonlySet<string> | null;
}

/** The free agents the model sees breaking out in a league: up jumps, nobody in the league rosters, biggest line
 *  first (then biggest rise). */
export function leagueBreakouts(
  jumps: ReadonlyMap<string, ModelJump> | null | undefined, rostered: ReadonlySet<string>, players: Record<string, SleeperPlayer>,
  skip: ReadonlySet<string> = new Set()
): WaiverBreakout[] {
  if (!jumps) return [];
  const out: WaiverBreakout[] = [];
  for (const jump of jumps.values()) {
    if (jump.direction !== "up" || rostered.has(jump.sleeperId) || skip.has(jump.sleeperId) || !players[jump.sleeperId]) continue;
    out.push({ playerId: jump.sleeperId, jump, value: players[jump.sleeperId].value ?? 0 });
  }
  return out.sort((a, b) => b.jump.to - a.jump.to || b.jump.delta - a.jump.delta || a.playerId.localeCompare(b.playerId));
}

/** One row per league the user has a roster in, in the user's Sleeper order (the user's call,
 *  10/14; leagues with an upgrade are highlighted in place rather than moved up). */
export function buildWaiverWatch(input: WaiverWatchInput): WaiverWatchRow[] {
  const { leagues, leagueOverviewData, userId, players, risers, jumps, keep } = input;
  const rows: WaiverWatchRow[] = [];
  for (const league of leagues) {
    const entry = leagueOverviewData[league.league_id];
    const myRoster = entry?.rosters.find((r) => r.owner_id === userId);
    if (!entry || !myRoster) continue;
    // Points now needs the model's read; before it loads (or out of season) the list stays a mix.
    const asked = input.focus?.[league.league_id] ?? "mix";
    const focus: WaiverFocus = asked === "production" && !jumps ? "mix" : asked;
    const fits = (pid: string) => focus !== "youth" || isYouthShot(players[pid]);

    const rostered = new Set<string>();
    for (const r of entry.rosters) {
      for (const pid of [...(r.players ?? []), ...(r.reserve ?? []), ...(r.taxi ?? [])]) rostered.add(pid);
    }

    const lowest = getDropCandidates(league, myRoster, players, keep).slice(0, WAIVER_WATCH_COUNT);
    const floor = lowest[0]?.value;
    const leagueRisers: WaiverRiser[] = [];
    for (const riser of risers) {
      if (leagueRisers.length >= WAIVER_WATCH_COUNT) break;
      // Rostered anywhere in the league (actives, IR or taxi), or not in Sleeper's map to show.
      if (rostered.has(riser.playerId) || !players[riser.playerId] || !fits(riser.playerId)) continue;
      const jump = jumps?.get(riser.playerId);
      const breakout = jump?.direction === "up" ? jump : null;
      // Points now: a value riser shows only when the model also sees him scoring more.
      if (focus === "production" && !breakout) continue;
      const value = players[riser.playerId].value ?? riser.to;
      leagueRisers.push({ ...riser, value, beatsLowest: floor != null && value > floor, breakout });
    }
    // Points now lists one more breakout, since the value risers mostly drop out.
    const breakoutCount = focus === "production" ? WAIVER_BREAKOUT_COUNT + 1 : WAIVER_BREAKOUT_COUNT;
    const breakouts = leagueBreakouts(jumps, rostered, players, new Set(leagueRisers.map((r) => r.playerId)))
      .filter((b) => fits(b.playerId))
      .slice(0, breakoutCount);
    const best = leagueRisers.filter((r) => r.beatsLowest).reduce((max, r) => Math.max(max, r.value), -Infinity);
    rows.push({
      league,
      risers: leagueRisers,
      lowest,
      breakouts,
      focus,
      upgrade: floor != null && best > floor ? best - floor : null,
    });
  }
  const sleeperOrder = getSleeperLeagueOrder(leagues);
  return rows.sort(
    (a, b) => (sleeperOrder.get(a.league.league_id) ?? 0) - (sleeperOrder.get(b.league.league_id) ?? 0)
  );
}
