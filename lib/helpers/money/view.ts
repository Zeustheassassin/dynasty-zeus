// ============================================================
// The Management screen's read of each league's money (site revamp R11). Pure.
// ============================================================
// One view a league, built from what the app already holds: the league's saved
// switches, the paid book, every team's rosters and traded picks (the league
// overview), winnings typed so far. My money lists every league; Commissioner
// the ones the user runs.
//
// A league archived in Sleeper (2026-12-19; lib/leagueArchive.ts) is one the
// user has left: "if i archived it already i am out of contention and wont win
// any money and also wont pay in any money". Its view (`archived`) has nothing
// due and nothing owed, and a season it was paid for, from the season it was
// archived in on, reads as $0 won instead of "not entered". What was marked
// paid or typed as won is still there: the money was spent, so it stays in
// the season totals.
// ============================================================
import type { LeagueOverviewEntry, SleeperLeague } from "../../types";
import { duesAmount } from "../generator/leagueDues";
import { getSleeperLeagueOrder } from "../leagueOrder";
import { SELF_OWNER, dueSeasons, leagueOwnerDues, owedSeasons, pickDuesRounds, type DueSeason, type OwnerDues, type PaidBook } from "./dues";
import { moneyLine, type MoneyLine } from "./payouts";

/** A league's saved switches, as the views read them (hooks/useManagementState.ts LeagueSettings). */
export interface MoneySettings {
  commissioner: boolean;
  year_in_advance: boolean;
  picks_traded: boolean;
  offseason_budget: boolean;
  amount: string;
  commitment_status: string;
}

export interface LeagueMoneyView {
  league: SleeperLeague;
  leagueId: string;
  season: number;
  /** The saved switches, or the defaults for a league never saved. */
  settings: MoneySettings;
  /** The league has a saved row. */
  saved: boolean;
  /** The dues in dollars; null when the cell holds no number. */
  amount: number | null;
  runs: boolean;
  /** Every team's dues; null until the league's rosters have loaded. */
  owners: OwnerDues[] | null;
  /** The user's own dues: what is due, what is owed. Read without the rosters too (less a traded pick's season).
   *  Empty where the league's dues are $0 or not entered. */
  due: DueSeason[];
  owed: DueSeason[];
  /** The user's own paid seasons (every season on record, not just the tracked four). */
  paid: Record<number, boolean>;
  /** Winnings typed, by season. */
  winnings: Record<number, number | null>;
  /** Winnings less dues over every season on record. */
  net: number;
  /** Seasons with dues paid or winnings entered. */
  lines: MoneyLine[];
  /** Archived in Sleeper: left, so nothing is due or owed; what is on record still counts. */
  archived: boolean;
}

export interface LeagueMoneyInput {
  leagues: readonly SleeperLeague[];
  /** Saved rows by league (their paid_<year> keys are not read here). */
  settings: Record<string, Partial<MoneySettings> | undefined>;
  defaults: MoneySettings;
  paid: PaidBook;
  winnings: Record<string, Record<number, { winnings: number | null }> | undefined>;
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  window: readonly number[];
  myUserId: string | null | undefined;
  /** These leagues are archived in Sleeper (left): nothing due or owed, a paid season from now on won $0. */
  archived?: boolean;
}

export function leagueMoneyViews(input: LeagueMoneyInput): LeagueMoneyView[] {
  const archived = input.archived === true;
  const order = getSleeperLeagueOrder([...input.leagues]);
  return [...input.leagues]
    .sort((a, b) => (order.get(a.league_id) ?? 0) - (order.get(b.league_id) ?? 0))
    .map((league) => {
      const leagueId = String(league.league_id);
      const row = input.settings[leagueId];
      const settings: MoneySettings = {
        commissioner: row?.commissioner ?? input.defaults.commissioner,
        year_in_advance: row?.year_in_advance ?? input.defaults.year_in_advance,
        picks_traded: row?.picks_traded ?? input.defaults.picks_traded,
        offseason_budget: row?.offseason_budget ?? input.defaults.offseason_budget,
        amount: row?.amount ?? input.defaults.amount,
        commitment_status: row?.commitment_status ?? input.defaults.commitment_status,
      };
      const season = Number(league.season);
      // A league the user doesn't run makes an owner pay for a traded pick of any round; their own, for a 1st or 2nd.
      const rules = { yearInAdvance: settings.year_in_advance, pickRule: settings.picks_traded, pickRounds: pickDuesRounds(settings.commissioner) };
      const entry = input.leagueOverviewData[leagueId];
      const leaguePaid = input.paid[leagueId];
      const allOwners = entry?.rosters?.length
        ? leagueOwnerDues({
            leagueSeason: season, rosters: entry.rosters, tradedPicks: entry.tradedPicks, names: entry.userMap ?? {},
            rules, paid: leaguePaid, window: input.window, myUserId: input.myUserId,
          })
        : null;
      const amount = duesAmount(settings.amount);
      // Nothing is owed where the dues are $0 (a free league) or not entered yet (a league never filled in: its
      // row says "Dues not entered" and nothing reads as owed until they are). The To-Do list follows the same rule.
      // Nor in a league archived in Sleeper: he has left it.
      const free = amount == null || amount === 0 || archived;
      const owners = free ? allOwners?.map((o) => ({ ...o, due: [], owed: [] })) ?? null : allOwners;
      const mine = owners?.find((o) => o.mine) ?? null;
      const paid = leaguePaid?.[SELF_OWNER] ?? {};
      // Without the rosters (still loading, or the user's team not found) the season in play and the year ahead
      // are still known; a traded pick's season joins once the rosters are in.
      const due = free ? [] : mine?.due ?? dueSeasons({ leagueSeason: season, rules, window: input.window });
      const wins: Record<number, number | null> = {};
      for (const [s, v] of Object.entries(input.winnings[leagueId] ?? {})) wins[Number(s)] = v.winnings;
      const seasons = new Set<number>([...Object.keys(paid).map(Number), ...Object.keys(wins).map(Number)]);
      const lines: MoneyLine[] = [];
      for (const s of [...seasons].sort((a, b) => b - a)) {
        // A league he has left wins nothing more: a season paid for there reads as $0 won, not as "not entered".
        const won = wins[s] ?? (archived && paid[s] === true && s >= season ? 0 : null);
        const line = moneyLine(leagueId, s, amount, paid[s] === true, won);
        if (line) lines.push(line);
      }
      const net = Math.round(lines.reduce((sum, l) => sum + (l.winnings ?? 0) - l.dues, 0) * 100) / 100;
      return {
        league, leagueId, season, settings, saved: !!row, amount, runs: settings.commissioner,
        owners, due, owed: owedSeasons(due, paid), paid, winnings: wins, net, lines, archived,
      };
    });
}

/** What the user owes across every league: seasons and dollars. */
export function owedTotals(views: readonly LeagueMoneyView[]): { leagues: number; seasons: number; dollars: number } {
  let leagues = 0;
  let seasons = 0;
  let dollars = 0;
  for (const v of views) {
    if (!v.owed.length || v.amount == null) continue;
    leagues += 1;
    seasons += v.owed.length;
    dollars += v.amount * v.owed.length;
  }
  return { leagues, seasons, dollars: Math.round(dollars * 100) / 100 };
}

/** The seasons a league's winnings table lists, newest first: every season of the league the app knows, to `max`. */
export function winningsSeasons(leagueSeason: number, chainLength: number, recorded: readonly number[], max = 8): number[] {
  const out = new Set<number>();
  for (let i = 0; i < Math.max(1, chainLength); i++) out.add(leagueSeason - i);
  for (const s of recorded) if (s <= leagueSeason) out.add(s);
  return [...out].filter((s) => Number.isInteger(s)).sort((a, b) => b - a).slice(0, max);
}
