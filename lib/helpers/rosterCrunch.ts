// ============================================================
// Roster Crunch: who has to go once the season ends and the next rookie class arrives. IR players
// come off IR when the year ends, and every pick owned in the next rookie draft adds a player, so
// the count is the whole roster plus those picks, against active spots plus whatever taxi can hold.
//
// Who can sit on taxi next season comes from Sleeper's two taxi settings:
//   - Taxi Squad Years Experience Limit (taxi_years): a player past it must be activated. 0 = No
//     Max, he can stay forever.
//   - Allow Non-Rookies For Taxi (taxi_allow_vets). Off: a player already on taxi can be left there
//     until the limit, but only a rookie can be added, and once he comes off he can't go back.
//     On: anyone inside the limit can go on.
// Sleeper's meaning checked against the settings screen and every taxi squad in a real 36-league
// account (2026-11-03): nobody past the limit was on one.
//
// A free agent has to land on the active roster before moving to taxi, and a team over the limit
// can't add one. So a taxi the roster can't fill on its own costs one extra cut (user, 11/03): one
// open spot is enough, since each rookie moves down and frees it for the next.
//
// The danger list is strictly lowest value first, whole roster, IR and taxi included, and tags
// don't move anyone on or off it (user, 11/03). Values are the league's own, the number the
// Rosters tab shows: a TE premium or 6-point passing TDs can reorder a list. Since 2026-12-07 the
// caller hands them in (./scoringValue.ts leagueValues, the one way a league is priced), where
// this file used to scale the market's value by the flat per-position multipliers: on the 36
// leagues that day the flat list named someone else in 5. Being on it overrides Core and Pricey
// elsewhere: see withDangerTags.
// ============================================================
import { MAX_SUPPORTED_ROUNDS, ownedPicksByRound, pickSeasonWindow, rookieDraftRoundCount } from "./picks";
import { seasonRookieDraft, type LeagueStartupPicks } from "./kickerPicks";
import { isSkillPosition } from "./playerPosition";
import { getRosterSlotSummary, type SlotFill } from "./rosterSlots";
import { CURRENT_YEAR } from "./season";
import type {
  LeagueOverviewEntry,
  SleeperDraft,
  SleeperLeague,
  SleeperPlayer,
  SleeperRoster,
  SleeperTradedPick,
} from "../types";

/** Extra names listed past the must-cut count, so there's a choice of who goes. */
export const DANGER_CUSHION = 2;

export interface DangerPlayer {
  playerId: string;
  /** The league's value for him (leagueValues); 0 = not on FantasyCalc's list at all. */
  value: number;
  /** One of the DANGER_CUSHION extras rather than a must-cut. */
  cushion: boolean;
  where: "ACTIVE" | "IR" | "TAXI";
}

export interface RosterCrunch {
  /** The next rookie draft this league hasn't held. */
  draftSeason: string;
  /** Picks owned in that draft, index 0 = round 1; one entry per round the league drafts. */
  picksByRound: number[];
  picks: number;
  active: SlotFill;
  ir: SlotFill;
  taxi: SlotFill;
  rookiesOnly: boolean;
  /** Sleeper's experience limit in years; 0 = No Max. */
  taxiYearsLimit: number;
  /** Players on taxi now who are past the limit by next season, so they must be activated. */
  taxiAgingOff: string[];
  /** Taxi spots the roster and picks can fill next season without adding a free agent. */
  taxiFillable: number;
  /** Taxi spots left empty after that. */
  taxiShort: number;
  /** The one extra cut for room to bring in a free agent for taxi, when taxi is short and that
   *  spot isn't already open. */
  waiverRoomCut: number;
  /** Roster + picks that have to be cut or traded. */
  mustCut: number;
  /** Next season's open spots after the picks and the waiver-room cut (negative: -mustCut; positive: room left). */
  room: number;
  /** Lowest value first: mustCut names, then the cushion. */
  danger: DangerPlayer[];
}

/** The count without the names: what has to go, and the room left. No values are read. */
export type RosterCrunchCount = Omit<RosterCrunch, "danger">;

type CrunchLeague = Pick<SleeperLeague, "roster_positions" | "settings"> & { season?: string | null };
type CrunchRoster = Pick<SleeperRoster, "roster_id" | "players" | "reserve" | "taxi">;

export function getRosterCrunchCount(
  league: CrunchLeague,
  roster: CrunchRoster,
  rosters: Pick<SleeperRoster, "roster_id">[],
  tradedPicks: SleeperTradedPick[],
  drafts: SleeperDraft[],
  players: Record<string, SleeperPlayer>,
  /** Injected for tests. */
  seasonYear: string = CURRENT_YEAR,
  /** What the league's startups say (lib/helpers/kickerPicks.ts): the next draft is the one after a startup that
   *  took the rookies, and a season of kicker picks counts the kickers' picks. */
  startup?: LeagueStartupPicks | null,
): RosterCrunchCount {
  const draftSeason = pickSeasonWindow(drafts, league.season, startup)[0];
  const live = startup?.live && startup.live.season === draftSeason ? startup.live : null;
  const rounds = live ? Math.min(live.rounds, MAX_SUPPORTED_ROUNDS) : rookieDraftRoundCount(
    seasonRookieDraft(drafts, draftSeason, startup),
    league.settings
  );
  const picksByRound = live
    ? Array.from({ length: rounds }, (_, i) => live.picks.filter((k) => k.round === i + 1 && k.holder === Number(roster.roster_id)).length)
    : ownedPicksByRound(rosters, tradedPicks, draftSeason, rounds, roster.roster_id);
  const picks = picksByRound.reduce((sum, n) => sum + n, 0);

  const { active, ir, taxi } = getRosterSlotSummary(league, roster, players);
  // A kicker that stands for a pick is that pick: he isn't counted as a player beside it.
  const kickerIds = new Set(live?.picks.map((k) => k.playerId) ?? []);
  const allPlayers = (roster.players ?? []).filter((id) => !kickerIds.has(String(id)));
  const taxiSet = new Set(roster.taxi ?? []);

  // Experience in the draft's season. Sleeper moves years_exp up itself between seasons, so this
  // only looks ahead while the draft is still in a later season than the current one.
  const yearsAhead = Math.max(0, Number(draftSeason) - Number(seasonYear));
  const taxiYearsLimit = league.settings?.taxi_years ?? 0;
  const withinLimit = (id: string) =>
    taxiYearsLimit === 0 || (players[id]?.years_exp ?? 0) + yearsAhead <= taxiYearsLimit;

  const taxiAgingOff = (roster.taxi ?? []).filter((id) => !withinLimit(id));
  const taxiStaying = taxi.filled - taxiAgingOff.length;
  const rookiesOnly = league.settings?.taxi_allow_vets !== 1;
  const canMoveDown = rookiesOnly
    ? 0
    : allPlayers.filter((id) => !taxiSet.has(id) && withinLimit(id)).length;

  const taxiFillable = Math.min(taxi.cap, taxiStaying + picks + canMoveDown);
  const taxiShort = taxi.cap - taxiFillable;

  const over = allPlayers.length + picks - active.cap - taxiFillable;
  const mustCut = Math.max(0, over + (taxiShort > 0 ? 1 : 0));
  const waiverRoomCut = taxiShort > 0 && over + 1 > 0 ? 1 : 0;

  return {
    draftSeason, picksByRound, picks,
    active, ir, taxi,
    rookiesOnly, taxiYearsLimit, taxiAgingOff, taxiFillable, taxiShort, waiverRoomCut,
    mustCut, room: -(over + (taxiShort > 0 ? 1 : 0)),
  };
}

/**
 * The count and the danger list. `values`: this league's dynasty values, as leagueValues prices them (the context's
 * leagueAdjustedFcValues for the league on screen). Call hasValues first: on an empty map every player reads 0 and
 * the list would be a roster's alphabetical first names.
 */
export function getRosterCrunch(
  league: CrunchLeague,
  roster: CrunchRoster,
  rosters: Pick<SleeperRoster, "roster_id">[],
  tradedPicks: SleeperTradedPick[],
  drafts: SleeperDraft[],
  players: Record<string, SleeperPlayer>,
  values: Readonly<Record<string, number>>,
  /** Injected for tests. */
  seasonYear: string = CURRENT_YEAR,
  startup?: LeagueStartupPicks | null,
): RosterCrunch {
  const count = getRosterCrunchCount(league, roster, rosters, tradedPicks, drafts, players, seasonYear, startup);
  const taxiSet = new Set(roster.taxi ?? []);
  const reserveSet = new Set(roster.reserve ?? []);
  const valueOf = (id: string) => Math.round(values[id] ?? 0);
  const nameOf = (id: string) => players[id]?.full_name ?? id;
  const danger = (roster.players ?? [])
    .filter((id) => isSkillPosition(players[id]?.position))
    .sort((a, b) => valueOf(a) - valueOf(b) || nameOf(a).localeCompare(nameOf(b)))
    .slice(0, count.mustCut + DANGER_CUSHION)
    .map((id, index): DangerPlayer => ({
      playerId: id,
      value: valueOf(id),
      cushion: index >= count.mustCut,
      where: taxiSet.has(id) ? "TAXI" : reserveSet.has(id) ? "IR" : "ACTIVE",
    }));
  return { ...count, danger };
}

/** False until the market's values are in: before that every player reads 0 (see getRosterCrunch). */
export function hasValues(values: Readonly<Record<string, number>>): boolean {
  for (const id in values) if (values[id] > 0) return true;
  return false;
}

/** One league's danger list as sorted player ids, ordered by id rather than value so a value moving inside the list
 *  doesn't change the result. Empty until the league's values have loaded, without a roster of the user's, or
 *  without the league's pick data. */
export function getDangerIds(
  entry: LeagueOverviewEntry | null | undefined,
  userId: string | null | undefined,
  players: Record<string, SleeperPlayer>,
  values: Readonly<Record<string, number>>
): string[] {
  if (!entry || !userId || !hasValues(values)) return [];
  const roster = entry.rosters.find((r) => r.owner_id === userId);
  if (!roster || !entry.tradedPicks || !entry.drafts) return [];
  const { danger } = getRosterCrunch(entry.league, roster, entry.rosters, entry.tradedPicks, entry.drafts, players, values);
  return danger.map((d) => d.playerId).sort();
}

