// ============================================================
// Money and commissioner chores on the To-Do list (site revamp R11). Pure.
// ============================================================
// The user (G-7): "To-Do item if someone owes money or didn't set a lineup
// for the week (started Out players, bye-week players)".
//
//   myDues       the user's own dues owed in a league (the season in play, a
//                year ahead where the league collects one, a season whose
//                pick they traded: a 1st or 2nd in a league they run, any
//                round in one they don't): one item a league. Only where the
//                Management screen has the league's dues as more than $0, so a
//                free league or one never filled in doesn't nag.
//   commDues     in a league the user runs: owners who owe, one item a league
//                naming them, with the traded pick behind a far season (the
//                same bar: the league's dues entered and more than $0)
//   commLineup   in a league the user runs, in season: owners who left a
//                starting slot dead last week with a bench player who could
//                have filled it (the lineup marks behind the owner grade,
//                league_lineup_weeks). Last week's only, and only once that
//                week has been read.
//
// None has a deadline or a Sleeper move behind it: Done hides one for the
// week (the offseason counts as one week), and its key changes, bringing it
// back, when another season comes due or another owner's pick trade does.
// ============================================================
import type { ActionItem } from "../actionQueue";
import type { LeagueMgmtData, LeagueOverviewEntry, SleeperLeague } from "../../types";
import type { OwnerLineupWeek } from "../owners/ownerBook";
import { duesAmount } from "../generator/leagueDues";
import { dueReasonText, leagueOwnerDues, pickDuesRounds, seasonWords, type OwnerDues, type PaidBook } from "./dues";
import { money } from "./payouts";

export interface MoneyActionsInput {
  leagues: readonly SleeperLeague[];
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  mgmt: LeagueMgmtData;
  paid: PaidBook;
  /** The seasons the Management screen tracks (getPaymentYears). */
  window: readonly number[];
  myUserId: string;
  lineupWeeks?: readonly OwnerLineupWeek[];
  /** The NFL week in play (0 outside the regular season). */
  nflWeek?: number;
}

const NAMES_SHOWN = 4;

function listNames(parts: string[]): string {
  if (parts.length <= NAMES_SHOWN) return parts.join(" · ");
  return `${parts.slice(0, NAMES_SHOWN).join(" · ")} · and ${parts.length - NAMES_SHOWN} more`;
}

/** "2027" or, where a traded pick is behind a season, "2027, 2029 (traded their 2029 2nd)". */
function owedText(owner: OwnerDues, whose: "their" | "your"): string {
  return owner.owed.map((d) => (d.why.some((w) => w.kind === "pick") ? `${d.season} (${dueReasonText({ ...d, why: d.why.filter((w) => w.kind === "pick") }, whose)})` : String(d.season))).join(", ");
}

export function moneyActions(input: MoneyActionsInput): ActionItem[] {
  const out: ActionItem[] = [];
  for (const league of input.leagues) {
    const leagueId = String(league.league_id);
    const row = input.mgmt[leagueId];
    const entry = input.leagueOverviewData[leagueId];
    if (!row || !entry?.rosters?.length) continue;
    const base = {
      leagueId, leagueName: league.name, playerIds: [] as string[],
      deadline: null, deadlineLabel: null, expiresAt: null, earlyLockDay: null,
      appTab: "ROSTERS" as const, asOf: null,
    };
    const amount = duesAmount(row.amount);
    const owners = leagueOwnerDues({
      leagueSeason: Number(league.season),
      rosters: entry.rosters,
      tradedPicks: entry.tradedPicks,
      names: entry.userMap ?? {},
      rules: { yearInAdvance: row.year_in_advance === true, pickRule: row.picks_traded === true, pickRounds: pickDuesRounds(row.commissioner) },
      paid: input.paid[leagueId],
      window: input.window,
      myUserId: input.myUserId,
    });

    const mine = owners.find((o) => o.mine);
    if (mine?.owed.length && amount != null && amount > 0) {
      const seasons = mine.owed.map((d) => d.season);
      out.push({
        ...base,
        key: `myDues:${leagueId}:${seasons.join("-")}`,
        kind: "myDues",
        screen: "MY_MONEY",
        title: `You owe ${seasonWords(seasons)} dues`,
        detail: `${money(amount)} a season · ${mine.owed.map((d) => `${d.season}: ${dueReasonText(d, "your")}`).join(" · ")} · mark it paid in Management once it is`,
      });
    }

    if (row.commissioner !== true) continue;

    // Dues of $0 (a free league) or not entered yet: nobody is listed as owing.
    const owing = amount == null || amount === 0 ? [] : owners.filter((o) => !o.mine && o.owed.length > 0);
    if (owing.length) {
      const seasons = [...new Set(owing.flatMap((o) => o.owed.map((d) => d.season)))].sort((a, b) => a - b);
      const pickDebtors = owing.filter((o) => o.owed.some((d) => d.why.some((w) => w.kind === "pick"))).map((o) => o.key).sort();
      out.push({
        ...base,
        key: `commDues:${leagueId}:${seasons.join("-")}:${pickDebtors.join(",")}`,
        kind: "commDues",
        screen: "COMMISSIONER",
        title: `${owing.length} owner${owing.length === 1 ? " owes" : "s owe"} dues`,
        detail: listNames(owing.map((o) => `${o.name} ${owedText(o, "their")}`)),
      });
    }

    const lastWeek = (input.nflWeek ?? 0) - 1;
    if (lastWeek >= 1) {
      const week = (input.lineupWeeks ?? []).find((w) => w.leagueId === leagueId && String(w.season) === String(league.season) && w.week === lastWeek);
      const ownerOfRoster = new Map(entry.rosters.map((r) => [Number(r.roster_id), r]));
      const left = (week?.marks ?? []).filter((m) => {
        if (!(m.u > 0)) return false;
        const roster = ownerOfRoster.get(Number(m.r));
        return !(roster && (roster.owner_id === input.myUserId || (roster.co_owners ?? []).includes(input.myUserId)));
      });
      if (left.length) {
        const nameOf = (rosterId: number, ownerId: string | null) =>
          (ownerId && entry.userMap?.[ownerId]) || entry.userMap?.[String(ownerOfRoster.get(rosterId)?.owner_id ?? "")] || `Team ${rosterId}`;
        out.push({
          ...base,
          key: `commLineup:${leagueId}:${league.season}:${lastWeek}`,
          kind: "commLineup",
          screen: "COMMISSIONER",
          title: `Week ${lastWeek}: ${left.length} owner${left.length === 1 ? "" : "s"} left a starter out`,
          detail: `${listNames(left.map((m) => `${nameOf(Number(m.r), m.o)} (${m.u} slot${m.u === 1 ? "" : "s"})`))} · a starting slot empty or holding a player who didn't play, with a bench player who did`,
        });
      }
    }
  }
  return out;
}
