"use client";
// ============================================================
// The one-league page (stage R5 of the 2026-12-02 site revamp plan), built to
// the R0 League board: a header (the league, "You run this league", its
// grade), fact tiles that change with the user's team (L-10), then bars that
// open downward: Outlook, Owners, Rosters, Activity, and Format, bylaws and
// money. What is open rides in the address (lib/leaguePage.ts), so Back and
// Forward walk every drill-down.
//
// It replaces the League screen's one-league tabs: Standings and the Season
// Simulator (Outlook), Rosters & Rules, Opponent Rosters and Suggested
// Starters (Rosters), the Activity Feed (Activity), and the Trade screen's
// Owners tab (Owners).
// ============================================================
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useAuth } from "../../lib/AuthContext";
import { useLeague } from "../../lib/LeagueContext";
import { useMyRoster } from "../../lib/RosterContext";
import { usePlayers } from "../../lib/PlayersContext";
import { useValues } from "../../lib/ValuesContext";
import { gradePartText, useOwnerAsks, useOwnerBook } from "../../hooks/useOwnerBook";
import { getPaymentYears } from "../../lib/constants";
import { getRosterCrunch, type RosterCrunch } from "../../lib/helpers/rosterCrunch";
import { getRosterSlotSummary } from "../../lib/helpers/rosterSlots";
import { ordinal } from "../../lib/helpers";
import { directionShort } from "../../lib/helpers/direction/teamDirection";
import { effectiveLeagueOpen, toggleOpen } from "../../lib/leaguePage";
import { GradePair } from "../ui/GradeBadge";
import { Avatar } from "../ui/Media";
import Note from "../ui/Note";
import { ShareLinkButton } from "../shared/ShareLinkButton";
import { Label, Quiet, Section, SubRow } from "./page/Bars";
import OutlookSection, { OddsRunLine, outlookRows, outlookSummary } from "./page/OutlookSection";
import ThreeYearsTable, { threeYearsSummary, type ThreeYearsTeam } from "./page/ThreeYearsTable";
import AgePicture, { agePictureSummary } from "./page/AgePicture";
import { leagueThreeYears } from "../../lib/helpers/direction/threeYears";
import { simInSeason } from "../../lib/helpers/simSchedule";
import OwnersSection, { ownersSummary, type OwnerLine, type WantsApi } from "./page/OwnersSection";
import { MyTradeRecordFromBook } from "../tradeHub/MyTradeRecord";
import { ownerBookLeagueValues } from "../../lib/helpers/owners/myTradeRecord";
import type { OwnerOffersArgs } from "./page/OwnerOffers";
import { useLeagueWants } from "../../hooks/useLeagueWants";
import { blockUntil } from "../../lib/helpers/owners/ownerWants";
import ActivitySection, { activityFeed, activitySummary } from "./page/ActivitySection";
import FormatSection, { formatSummary, type WhoOwes } from "./page/FormatSection";
import RostersTab, { FreeAgentList, ScoringRules } from "./RostersTab";
import OppRostersTab from "./OppRostersTab";
import StartersTab from "./StartersTab";
import SimulatorTab from "./SimulatorTab";
import type { StandingRow, AnnotatedTransaction } from "./leagueHubTypes";
import type { SimOdds } from "../../lib/helpers/direction/appDirections";
import type { PlayerStances, Stance } from "../../lib/helpers/generator/stances";
import { leagueLastWeek, type OwnerHold, type OwnerHolds } from "../../lib/helpers/generator/holds";
import type { LineupAvailability } from "../../lib/helpers/lineupAvailability";
import type { LineupProjections } from "../../app/hooks/useLineupProjections";
import { DEFAULT_LEAGUE_SETTINGS, type MgmtHubTab, type UseManagementStateReturn } from "../../hooks/useManagementState";
import { duesSummary, pickDuesLines, type PaidBook } from "../../lib/helpers/money/dues";
import { leagueMoneyViews } from "../../lib/helpers/money/view";
import { noPlayoffGameText } from "../../lib/helpers/playoffBracket";
import type {
  LeagueLineupStatus, LeagueMateView, LeagueMgmtData, LeagueOverviewEntry, LeagueSafeLinks,
  ProjectionRow, SimRunState, SimulationTeamRow, SleeperLeague, SleeperNFLState, SleeperPlayer, SleeperTradedPick, SleeperUser,
  TeamGameState, TradeAttempt,
} from "../../lib/types";

export interface LeaguePageProps {
  leagues: SleeperLeague[];
  user: SleeperUser | null;
  standings: StandingRow[];
  picks: SleeperTradedPick[];
  allPicks: SleeperTradedPick[];
  freeAgents: SleeperPlayer[];
  nflState: SleeperNFLState | null;
  scheduleByTeam: Record<string, TeamGameState>;
  lineupAvailability: LineupAvailability;
  lineupProjections: LineupProjections;
  lineupProjectionData: ProjectionRow[];
  leagueLineupStatus: Record<string, LeagueLineupStatus | null>;
  loadingLeagueWeeklyMatchups: boolean;
  onSaveSim: (leagueId: string, rows: SimulationTeamRow[]) => void;
  activityTransactions: AnnotatedTransaction[];
  loadingActivity: boolean;
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  selectedLeagueMateProfilesView: LeagueMateView[];
  allTradeAttempts: TradeAttempt[];
  leagueMgmtData: LeagueMgmtData;
  /** Dues paid, payout rules and winnings (site revamp R11). */
  paidBook: PaidBook;
  payoutRules: UseManagementStateReturn["payoutRules"];
  seasonMoney: UseManagementStateReturn["seasonMoney"];
  leagueBylaws: Record<string, string>;
  leagueSafeLinks: LeagueSafeLinks;
  selectedLeagueOdds: SimOdds | null;
  /** The Re-run on the server going on, or the last one (site revamp R6). */
  simRun: SimRunState | null;
  /** Re-runs one league's sim on the server now. */
  runSimForLeague: (leagueId: string) => void;
  userAvatars: Record<string, string | null>;
  playerStances: PlayerStances;
  onSetPlayerStance: (playerId: string, stance: Stance | null) => void;
  dangerIds: readonly string[];
  loadRoster: (league: SleeperLeague) => void;
  setSelectedLeague: (league: SleeperLeague | null) => void;
  /** What is open (lib/leaguePage.ts); null = the defaults for the time of year. */
  leagueOpen: string[] | null;
  setLeagueOpen: (open: string[] | null) => void;
  openFinderForOwner: (leagueId: string, rosterId: number) => void;
  onOpenManagement?: (tab: MgmtHubTab, leagueId?: string | null) => void;
  /** What the Trade Finder's board is built from, beyond what the page already reads: with all four, an open owner
   *  shows the Finder's best offers for them inline (page/OwnerOffers.tsx). */
  fcTrendData?: OwnerOffersArgs["fcTrendData"];
  discardedTrades?: OwnerOffersArgs["discardedTrades"];
  ignoredOwnerIds?: OwnerOffersArgs["ignoredOwnerIds"];
  onMarkAttempted?: OwnerOffersArgs["onMarkAttempted"];
  /** Each owner's hold on one of his players, league by league, and its setter (lib/helpers/generator/holds.ts):
   *  shown on an owner's roster; the inline offers leave a held player alone. */
  ownerHolds?: OwnerHolds;
  onSetOwnerHold?: (leagueId: string, rosterId: number, playerId: string, hold: OwnerHold | null, lastWeek?: number) => void;
}

const NO_NAMES: Record<string, string> = {};

function Fact({ label, value, sub, note }: { label: string; value: ReactNode; sub?: ReactNode; note?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-[14px] border border-line bg-card px-4 py-3.5">
      <span className="flex items-center gap-1"><Label>{label}</Label>{note}</span>
      <span className="truncate font-display text-[26px] font-semibold leading-none tabular-nums text-ink sm:text-[30px]">{value}</span>
      {sub && <span className="truncate text-[12px] text-ink-3">{sub}</span>}
    </div>
  );
}

const pct = (x: number | null | undefined) => (x == null ? "–" : x >= 99.5 ? "99%+" : x > 0 && x < 1 ? "<1%" : `${Math.round(x)}%`);

export default function LeaguePage(props: LeaguePageProps) {
  const {
    user, standings, picks, allPicks, freeAgents, nflState, scheduleByTeam, lineupAvailability, lineupProjections,
    lineupProjectionData, leagueLineupStatus, loadingLeagueWeeklyMatchups, onSaveSim, activityTransactions,
    loadingActivity, leagueOverviewData, selectedLeagueMateProfilesView, allTradeAttempts, leagueMgmtData,
    paidBook, payoutRules, seasonMoney, leagueBylaws, leagueSafeLinks, selectedLeagueOdds, simRun, runSimForLeague, userAvatars, playerStances, onSetPlayerStance, ownerHolds, onSetOwnerHold,
    dangerIds, loadRoster, setSelectedLeague, leagueOpen, setLeagueOpen, openFinderForOwner, onOpenManagement, leagues,
    fcTrendData, discardedTrades, ignoredOwnerIds, onMarkAttempted,
  } = props;
  const { supabaseUser } = useAuth();
  const { selectedLeague: league, rosters, users } = useLeague();
  const { myRoster } = useMyRoster();
  const players = usePlayers();
  const { rawFcValues, leagueAdjustedFcValues, valuesByLeague, selectedLeagueDirections, selectedLeagueDirection, pickFcValues } = useValues();
  const leagueId = league?.league_id ? String(league.league_id) : null;
  const uid = supabaseUser?.id ?? null;
  const myRosterId = myRoster?.roster_id != null ? Number(myRoster.roster_id) : null;

  const open = useMemo(() => effectiveLeagueOpen(leagueOpen, nflState), [leagueOpen, nflState]);
  const toggle = useCallback((token: string) => setLeagueOpen(toggleOpen(open, token)), [open, setLeagueOpen]);
  // Read once when the page opens, so "2 days ago" doesn't shift on every render.
  const [now] = useState(() => Date.now());

  // ── Owner book: every owner's trades, across the user's leagues ──
  // What the book reads in one league (this league's owners: who is hard to pry, who is likely to move; and how a
  // trade turned out, in the league it was made in) is read on that league's own values, the numbers the rosters
  // under each owner show: this league's are the page's own map, every other league's come from valuesByLeague.
  // What it reads across leagues (the players an owner holds in several) stays on the market's (league values
  // alignment V2, 2026-12-07; the book read the market's for everything until then).
  const asksApi = useOwnerAsks(uid);
  const marketValues = Object.keys(rawFcValues).length ? rawFcValues : leagueAdjustedFcValues;
  const bookLeagueValues = useMemo(() => ownerBookLeagueValues(valuesByLeague, leagueId, leagueAdjustedFcValues), [valuesByLeague, leagueId, leagueAdjustedFcValues]);
  const odds = useCallback((lid: string, rid: number) => (
    lid === leagueId ? selectedLeagueDirections?.teams.get(rid)?.playoffOdds ?? null : null
  ), [leagueId, selectedLeagueDirections]);
  const detail = useMemo(() => (leagueId ? [leagueId] : []), [leagueId]);
  const { book, ready: bookReady, error: bookError } = useOwnerBook({
    uid, leagueOverviewData, players, values: marketValues, leagueValues: bookLeagueValues, myOwnerId: myRoster?.owner_id ?? null,
    attempts: allTradeAttempts, notes: asksApi.notes, odds, detailLeagueIds: detail, pickValues: pickFcValues,
  });

  // What each owner wants and has put up (site revamp R8): the notes below, read the way the Finder reads them.
  const wantsRead = useLeagueWants({ uid, needs: asksApi.needs, block: asksApi.block, asks: asksApi.notes, picks: allPicks });

  const season = Number(league?.season) || new Date().getFullYear();
  const years = useMemo(() => getPaymentYears(), []);
  const mgmt = leagueId ? leagueMgmtData[leagueId] ?? null : null;
  const runs = !!mgmt?.commissioner;
  // This league's money as the Management screen reads it (lib/helpers/money): what every owner has to have paid
  // (the season in play, a year ahead where the league collects one, a season whose pick they traded: a 1st or 2nd
  // in a league the user runs, any round in one they don't) and
  // what is still owed. Read from the selected league's own rosters, with the overview's traded picks.
  const overviewEntry = leagueId ? leagueOverviewData[leagueId] : undefined;
  const money = useMemo(() => {
    if (!league || !leagueId) return null;
    const entry: LeagueOverviewEntry = {
      league, rosters, picks: overviewEntry?.picks ?? [], userMap: users ?? NO_NAMES, tradedPicks: overviewEntry?.tradedPicks,
    };
    return leagueMoneyViews({
      leagues: [league], settings: leagueMgmtData, defaults: DEFAULT_LEAGUE_SETTINGS, paid: paidBook, winnings: seasonMoney,
      leagueOverviewData: { [leagueId]: entry }, window: years, myUserId: user?.user_id ?? null,
    })[0] ?? null;
  }, [league, leagueId, rosters, overviewEntry, users, leagueMgmtData, paidBook, seasonMoney, years, user?.user_id]);
  const duesByRoster = useMemo(() => new Map((money?.owners ?? []).map((o) => [o.rosterId, o])), [money]);
  const playoffTeams = Number(league?.settings?.playoff_teams) || Math.min(Math.ceil(rosters.length / 2), 6);

  // ── Outlook ──
  const outlook = useMemo(() => outlookRows({
    standings, playoffTeams, names: users ?? NO_NAMES, avatars: userAvatars, odds: selectedLeagueOdds,
    directions: selectedLeagueDirections?.teams ?? null, myRosterId,
  }), [standings, playoffTeams, users, userAvatars, selectedLeagueOdds, selectedLeagueDirections, myRosterId]);
  // Three years out (competitor sweep W7): every team's three seasons and window, Direction's own read (the user's
  // lane call and a Leaving mark are already laid over their team in selectedLeagueDirections).
  const threeYears = useMemo(() => (selectedLeagueDirections ? leagueThreeYears(selectedLeagueDirections) : null), [selectedLeagueDirections]);
  const threeYearsTeams = useMemo((): ThreeYearsTeam[] => outlook.rows.map((r) => ({ rosterId: r.rosterId, name: r.name, avatar: r.avatar, mine: r.mine })), [outlook.rows]);

  // ── Owners ──
  const recordOf = useMemo(() => new Map(outlook.rows.map((r) => [r.rosterId, `${r.wins}–${r.losses}${r.ties ? `–${r.ties}` : ""}`])), [outlook.rows]);
  const ownerLines = useMemo((): OwnerLine[] => {
    if (!book || !leagueId) return [];
    const lines: OwnerLine[] = [];
    for (const r of rosters) {
      const team = book.team(leagueId, Number(r.roster_id));
      if (!team || team.mine) continue;
      lines.push({
        team,
        avatar: userAvatars[r.owner_id] ?? null,
        record: recordOf.get(Number(r.roster_id)) ?? "–",
        direction: selectedLeagueDirections?.teams.get(Number(r.roster_id)) ?? null,
        dues: runs && duesByRoster.has(Number(r.roster_id)) ? duesSummary(duesByRoster.get(Number(r.roster_id))!) : null,
        players: (r.players ?? []).map(String),
        ownerId: r.owner_id ?? null,
        picks: allPicks.filter((p) => Number(p.owner_id) === Number(r.roster_id))
          .sort((a, b) => Number(a.season) - Number(b.season) || Number(a.round) - Number(b.round))
          .map((p) => ({
            ref: `pick:${p.season}-${p.round}-${Number(p.roster_id)}`,
            label: p.kicker
              ? `${p.season} ${p.slot} (K ${p.kicker.name})`
              : `${p.season} round ${p.round}${Number(p.roster_id) !== Number(r.roster_id) ? ` (${users?.[String(p.roster_id)] ?? `Team ${p.roster_id}`}'s)` : ""}`,
          })),
        wants: wantsRead.of(Number(r.roster_id))?.team ?? null,
      });
    }
    // Standings order, so the rows read like the league table.
    const place = new Map(outlook.rows.map((r, i) => [r.rosterId, i]));
    return lines.sort((a, b) => (place.get(a.team.rosterId) ?? 99) - (place.get(b.team.rosterId) ?? 99));
  }, [book, leagueId, rosters, userAvatars, recordOf, selectedLeagueDirections, runs, duesByRoster, outlook.rows, allPicks, users, wantsRead]);
  const tradeDeadline = Number(league?.settings?.trade_deadline) || null;
  const wantsApi = useMemo<WantsApi>(() => ({
    setNeed: (rosterId, ownerId, need, on, text = "") => {
      if (!leagueId) return;
      if (on) asksApi.addNeed(leagueId, rosterId, ownerId, need, text);
      else asksApi.removeNeed(leagueId, rosterId, ownerId, need, text);
    },
    setBlock: (rosterId, ownerId, ref, on, note = "", oldNote = null) => {
      if (!leagueId) return;
      if (on) asksApi.setBlock(leagueId, rosterId, ownerId, ref, blockUntil(Date.now(), season, tradeDeadline), note, oldNote);
      else asksApi.removeBlock(leagueId, rosterId, ownerId, ref, note);
    },
  }), [asksApi, leagueId, season, tradeDeadline]);
  const asks = useMemo(() => ({
    add: (rosterId: number, kind: Parameters<typeof asksApi.addAsk>[2], ref: string) => leagueId && asksApi.addAsk(leagueId, rosterId, kind, ref),
    remove: (rosterId: number, kind: Parameters<typeof asksApi.removeAsk>[2], ref: string) => leagueId && asksApi.removeAsk(leagueId, rosterId, kind, ref),
  }), [asksApi, leagueId]);
  const myPlayers = useMemo(() => (myRoster?.players ?? []).map(String), [myRoster]);
  // The Finder's board for one owner, inline on their panel: built from what the Trade screen is handed.
  const offersArgs = useMemo<OwnerOffersArgs | undefined>(() => (
    fcTrendData && discardedTrades && ignoredOwnerIds && onMarkAttempted
      ? {
        allPicks, fcTrendData, attempts: allTradeAttempts, discardedTrades, playerStances, ownerHolds, ignoredOwnerIds, mgmt,
        leagueOverviewData, wantsOf: wantsRead.of, nflState, onMarkAttempted,
      }
      : undefined
  ), [fcTrendData, discardedTrades, ignoredOwnerIds, onMarkAttempted, allPicks, allTradeAttempts, playerStances, ownerHolds, mgmt, leagueOverviewData, wantsRead, nflState]);
  // An owner's hold on one of his players, set from his roster (the league's last week ends a "this season" hold).
  const lastWeek = leagueLastWeek(league);
  const setHold = useMemo(() => (leagueId && onSetOwnerHold
    ? (rosterId: number, playerId: string, hold: OwnerHold | null) => onSetOwnerHold(leagueId, rosterId, playerId, hold, lastWeek)
    : undefined), [leagueId, onSetOwnerHold, lastWeek]);

  // ── Rosters: this league's crunch, the lineup ──
  const entry = leagueId ? leagueOverviewData[leagueId] : undefined;
  const crunch = useMemo((): RosterCrunch | null => {
    if (!league || !myRoster || !entry?.tradedPicks || !entry.drafts) return null;
    try {
      return getRosterCrunch(league, myRoster, rosters, entry.tradedPicks, entry.drafts, players, leagueAdjustedFcValues, undefined, entry.startup);
    } catch {
      return null;
    }
  }, [league, myRoster, rosters, entry, players, leagueAdjustedFcValues]);
  const slots = useMemo(() => (league && myRoster ? getRosterSlotSummary(league, myRoster, players) : null), [league, myRoster, players]);
  const lineup = leagueId ? leagueLineupStatus[leagueId] : null;

  // ── Activity ──
  const nameOf = useCallback((rid: number) => users?.[String(rid)] || `Team ${rid}`, [users]);
  const feed = useMemo(() => (leagueId ? activityFeed({
    transactions: activityTransactions.filter((t) => String(t.leagueId ?? leagueId) === leagueId),
    attempts: allTradeAttempts, leagueId, players, nameOf, myRosterId,
  }) : []), [leagueId, activityTransactions, allTradeAttempts, players, nameOf, myRosterId]);

  // ── Format and money ──
  const whoOwes = useMemo((): WhoOwes[] => {
    if (!runs) return [];
    return (money?.owners ?? []).filter((o) => !o.mine && o.owed.length > 0)
      .map((o) => ({ name: o.name, seasons: o.owed.map((d) => d.season), pickLines: pickDuesLines(o) }));
  }, [runs, money]);
  const paidThrough = useMemo(() => {
    let through: number | null = null;
    for (const y of [...years].sort((a, b) => a - b)) {
      if (money?.paid[y] === true && (through == null ? y <= season : y === through + 1)) through = y;
    }
    return through;
  }, [years, money, season]);
  const myPickLines = useMemo(() => {
    const mine = money?.owners?.find((o) => o.mine);
    return mine ? pickDuesLines(mine) : [];
  }, [money]);
  const leagueSafeRaw = leagueId ? leagueSafeLinks[leagueId]?.[season] ?? "" : "";
  const leagueSafe = /^https?:\/\//i.test(leagueSafeRaw) ? leagueSafeRaw : null;

  if (!league || !leagueId) {
    return <Quiet>Pick a league in the sidebar (on a phone, from the league picker at the top) to open its page.</Quiet>;
  }

  // ── Header facts (L-10): Direction always; in contention: playoff and title odds, core age; out of it: picks,
  //    the roster limit once those picks are made, core age, and who has to move soon ──
  const mine = myRosterId != null ? selectedLeagueDirections?.teams.get(myRosterId) ?? null : null;
  const me = outlook.rows.find((r) => r.mine);
  const place = me ? outlook.rows.indexOf(me) + 1 : null;
  const outOfIt = outlook.outOfIt || !!mine?.tank;
  const coreAges = selectedLeagueMateProfilesView.map((v) => Number(v.directionProfile?.coreAge)).filter((a) => a > 0);
  const avgCore = coreAges.length ? coreAges.reduce((a, b) => a + b, 0) / coreAges.length : null;
  const myCore = Number(selectedLeagueDirection?.coreAge) || null;
  const coreFact = <Fact key="core" label="Core age" value={myCore ? myCore.toFixed(1) : "–"} sub={avgCore ? `League average ${avgCore.toFixed(1)}` : "Your most valuable players"} />;
  const facts: ReactNode[] = [
    <Fact
      key="dir"
      label="Direction"
      value={mine ? mine.label : "–"}
      sub={mine ? directionShort(mine) : "Reads once the values load"}
      note={mine ? <Note label="Why this direction" heading={mine.headline}>{mine.why.join("\n") || mine.headline}</Note> : undefined}
    />,
  ];
  if (!outOfIt) {
    facts.push(
      <Fact key="po" label="Playoffs" value={pct(me?.playoff)} sub={me && place ? `${ordinal(place)}, ${recordOf.get(me.rosterId) ?? ""}` : undefined} />,
      <Fact key="ti" label="Title" value={pct(me?.title)} sub={`of ${rosters.length} teams`} />,
      coreFact,
    );
  } else {
    const nextDraft = crunch ? crunch.picks : picks.length;
    // Who has to go: the crunch's must-cut names (its two spare names left out), else the league's danger list.
    const mustGo = crunch ? crunch.danger.filter((d) => !d.cushion).map((d) => d.playerId) : [...dangerIds];
    facts.push(
      <Fact key="picks" label="Picks owned" value={nextDraft} sub={crunch ? `In the ${crunch.draftSeason} rookie draft` : "Every season"} />,
      <Fact
        key="limit" label="Roster limit" value={crunch ? (crunch.mustCut > 0 ? `${crunch.mustCut} over` : "Room") : "–"}
        sub={crunch ? `Once those picks are made` : "Reads once the rosters load"}
      />,
      coreFact,
      <Fact
        key="move" label="Move soon" value={mustGo.length || "None"}
        sub={mustGo.length ? mustGo.slice(0, 3).map((id) => players[id]?.full_name ?? id).join(", ") : "Nobody has to go"}
      />,
    );
  }

  const leagueActivity = book?.league(leagueId) ?? null;
  const format = [
    `${rosters.length || league.total_rosters} teams`,
    (league.roster_positions ?? []).includes("SUPER_FLEX") ? "Superflex" : null,
    Number(league.scoring_settings?.bonus_rec_te) > 0 ? "TE premium" : null,
    Number(nflState?.week) > 0 && nflState?.season_type === "regular" ? `Week ${nflState?.week}` : null,
    playoffTeams ? `${playoffTeams} make the playoffs` : null,
  ].filter(Boolean).join(" · ");

  const otherOwner = (rid: number) => rosters.find((r) => Number(r.roster_id) === rid)?.owner_id ?? "";

  return (
    <div>
      {/* Header */}
      <div className="flex flex-wrap items-start gap-4">
        <Avatar avatar={league.avatar} name={league.name} size={56} className="rounded-[14px]" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-display text-[30px] font-bold uppercase leading-none tracking-[.02em] text-ink sm:text-[36px]">{league.name}</h1>
            {runs && (
              <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-line-strong px-2.5 text-[12px] font-medium text-ink-2">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" className="text-gold" aria-hidden="true"><path d="M3 7.5l4.8 3.8L12 4l4.2 7.3L21 7.5 19 19H5z" /></svg>
                You run this league
              </span>
            )}
          </div>
          <p className="mt-2 text-[13px] text-ink-3">{format}</p>
        </div>
        <div className="flex items-center gap-3 rounded-[14px] border border-line bg-card px-4 py-3">
          <GradePair grade={leagueActivity?.grade ?? null} recent={leagueActivity?.recentGrade ?? null} title="League grade, overall" />
          <span className="min-w-0">
            <span className="flex items-center gap-1">
              <Label>League grade</Label>
              <Note label="What the league grade is" heading="League grade">How active the league is: trades a team a year (they count most), waiver moves a team a year and the share of weeks lineups were set. The first letter is everything on record, the second the last 6 months.</Note>
            </span>
            <span className="mt-1 block text-[12px] text-ink-2">
              {leagueActivity
                ? leagueActivity.activity.overall.read
                  ? leagueActivity.activity.overall.read.parts.map((p) => gradePartText(p, true)).join(" · ")
                  : `Too little on record to grade · ${leagueActivity.activeTeams} of ${leagueActivity.teams} teams have traded`
                : bookReady ? "Nothing read yet" : "Reading the league's activity…"}
            </span>
          </span>
        </div>
      </div>

      <div className={`mt-5 grid grid-cols-2 gap-3 ${facts.length > 4 ? "lg:grid-cols-5" : "lg:grid-cols-4"}`}>{facts}</div>

      <Section id="outlook" title="Outlook" summary={outlookSummary(outlook.rows, outlook.outOfIt)} open={open.has("outlook")} onToggle={() => toggle("outlook")}>
        <OutlookSection
          rows={outlook.rows}
          outOfIt={outlook.outOfIt}
          playoffTeams={playoffTeams}
          simOpen={open.has("sim")}
          onToggleSim={() => toggle("sim")}
          simSummary="Try it live, see the odds by week"
          yearsRow={(
            <SubRow id="years" title="Three years out" summary={threeYearsSummary(threeYears, myRosterId)} open={open.has("years")} onToggle={() => toggle("years")}>
              {open.has("years") && <ThreeYearsTable table={threeYears} teams={threeYearsTeams} />}
            </SubRow>
          )}
          runLine={(
            <OddsRunLine
              oddsAt={selectedLeagueOdds?.at || null}
              inSeason={simInSeason(nflState)}
              rerunning={!!leagueId && !!simRun?.running && simRun.leagueIds.includes(leagueId)}
              rerunFailed={!!leagueId && !!simRun && !simRun.running && simRun.kind === "league" && simRun.failed.includes(leagueId)}
              onRerun={leagueId ? () => runSimForLeague(leagueId) : null}
            />
          )}
          simulator={open.has("sim") ? (
            <SimulatorTab user={user} loadingLeagueWeeklyMatchups={loadingLeagueWeeklyMatchups} onSaveSim={onSaveSim} lineupProjections={lineupProjections} />
          ) : null}
        />
      </Section>

      <Section id="owners" title="Owners" summary={ownersSummary(ownerLines, runs)} open={open.has("owners")} onToggle={() => toggle("owners")}>
        {bookReady && !bookError && (
          <MyTradeRecordFromBook book={book} leagueOverviewData={leagueOverviewData} leagueId={leagueId || null} className="mx-4 mb-3 mt-1 sm:mx-5" />
        )}
        <OwnersSection
          lines={ownerLines}
          book={book}
          runs={runs}
          players={players}
          values={leagueAdjustedFcValues}
          myPlayers={myPlayers}
          asks={asks}
          wantsApi={wantsApi}
          open={open}
          onToggle={toggle}
          onFindOffers={(rid) => openFinderForOwner(leagueId, rid)}
          offers={offersArgs}
          ready={bookReady}
          error={bookError}
          renderRoster={(rid) => (
            <OppRostersTab
              user={user} allPicks={allPicks} oppRosterOwnerId={otherOwner(rid)} setOppRosterOwnerId={() => {}} playerStances={playerStances} onSetPlayerStance={onSetPlayerStance} embedded
              ownerHolds={leagueId ? ownerHolds?.[leagueId] : undefined} onSetOwnerHold={setHold} now={now}
            />
          )}
        />
      </Section>

      <Section
        id="rosters"
        title="Rosters"
        summary={[
          lineup ? (lineup.noGame ? noPlayoffGameText(lineup.noGame) : lineup.isOptimal ? "Your lineup is the best one this week" : `${lineup.swapCount} lineup change${lineup.swapCount === 1 ? "" : "s"} suggested`) : null,
          slots ? `${slots.active.filled} of ${slots.active.cap} spots used` : null,
          crunch && crunch.mustCut > 0 ? `${crunch.mustCut} to cut or trade by next season` : null,
        ].filter(Boolean).join(" · ")}
        open={open.has("rosters")}
        onToggle={() => toggle("rosters")}
      >
        {/* The roster's cards sit on the ground colour, as an open row's panel does (page/Bars.tsx). */}
        <div className="bg-ground px-3 py-4 sm:px-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 px-1 sm:px-0">
            <span className="text-[13px] text-ink-3">{myRoster?.settings?.team_name ? `${myRoster.settings.team_name}: your` : "Your"} roster and picks. Every other owner&apos;s opens from their row in Owners.</span>
            {myRoster && <ShareLinkButton path={`/roster/${leagueId}/${myRoster.roster_id}`} title={`${league.name} roster`} label="Share roster" />}
          </div>
          <RostersTab
            leagues={leagues}
            user={user}
            picks={picks}
            leagueSearch=""
            setLeagueSearch={() => {}}
            freeAgents={freeAgents}
            setSelectedLeague={setSelectedLeague}
            loadRoster={loadRoster}
            playerStances={playerStances}
            onSetPlayerStance={onSetPlayerStance}
            dangerIds={dangerIds}
            embedded
          />
        </div>
        <div className="border-t border-line">
          <SubRow
            id="starters" title="Suggested Starters"
            summary={lineup ? (lineup.noGame ? noPlayoffGameText(lineup.noGame) : lineup.isOptimal ? "No changes this week" : `${lineup.swapCount} change${lineup.swapCount === 1 ? "" : "s"}, +${lineup.delta.toFixed(1)} points`) : "The Lineup Coach for this week"}
            open={open.has("starters")} onToggle={() => toggle("starters")}
          >
            {open.has("starters") && lineup?.noGame && (
              <p role="status" className="mb-3 rounded-[10px] border border-line bg-raised px-3 py-2 text-[13px] text-ink-2">
                {noPlayoffGameText(lineup.noGame)}. The coach below is only for a look.
              </p>
            )}
            {open.has("starters") && (
              <StartersTab projectionData={lineupProjectionData} nflState={nflState} scheduleByTeam={scheduleByTeam} availability={lineupAvailability} lineupProjections={lineupProjections} />
            )}
          </SubRow>
          <SubRow id="ages" title="Age picture" summary={agePictureSummary(myRosterId != null ? selectedLeagueDirections?.teams.get(myRosterId) : null)} open={open.has("ages")} onToggle={() => toggle("ages")}>
            {open.has("ages") && <AgePicture allPicks={allPicks} fcTrendData={fcTrendData} myRosterId={myRosterId} />}
          </SubRow>
          <SubRow id="free-agents" title="Free agents" summary={freeAgents.length ? `The top ${freeAgents.length} by value for this league's scoring` : "None with a market value"} open={open.has("free-agents")} onToggle={() => toggle("free-agents")}>
            <FreeAgentList freeAgents={freeAgents} values={leagueAdjustedFcValues} />
          </SubRow>
          <SubRow
            id="crunch" title="Roster crunch"
            summary={crunch ? `${crunch.active.filled} of ${crunch.active.cap} active · ${crunch.picks} pick${crunch.picks === 1 ? "" : "s"} in ${crunch.draftSeason} · ${crunch.mustCut > 0 ? `${crunch.mustCut} must be cut or traded` : "room for all of them"}` : "Reads once the rosters load"}
            open={open.has("crunch")} onToggle={() => toggle("crunch")}
          >
            {crunch ? (
              <div className="text-[13px] text-ink-2">
                <p>
                  {crunch.active.filled} active + {crunch.ir.filled} IR + {crunch.taxi.filled} taxi + {crunch.picks} pick{crunch.picks === 1 ? "" : "s"} against room for {crunch.active.cap} active and {crunch.taxiFillable} on taxi next season.
                  {crunch.mustCut > 0 ? ` ${crunch.mustCut} must be cut or traded.` : " Everyone fits."}
                </p>
                {crunch.danger.length > 0 && (
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {crunch.danger.map((d) => (
                      <li key={d.playerId} className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12px] ${d.cushion ? "border-line-strong text-ink-2" : "border-bad/40 text-bad"}`}>
                        {players[d.playerId]?.full_name ?? d.playerId}
                        <span className="text-ink-3">{d.value ? d.value.toLocaleString() : "no value"}{d.where !== "ACTIVE" ? ` · ${d.where === "IR" ? "IR" : "Taxi"}` : ""}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-2 text-[12px] text-ink-3">Red: must go. Grey: the next names if you&apos;d rather keep one of the red ones. Every league at once is on All leagues → Roster Crunch.</p>
              </div>
            ) : <p className="text-[13px] text-ink-3">Reads once every league&apos;s rosters load.</p>}
          </SubRow>
          <SubRow id="scoring" title="Scoring rules" summary="What differs from standard scoring" open={open.has("scoring")} onToggle={() => toggle("scoring")}>
            <ScoringRules scoring={league.scoring_settings} />
          </SubRow>
        </div>
      </Section>

      <Section id="activity" title="Activity" summary={open.has("activity") ? activitySummary(feed, loadingActivity, now) : "Trades, waiver moves and your offers, newest first"} open={open.has("activity")} onToggle={() => toggle("activity")}>
        <ActivitySection items={feed} loading={loadingActivity} now={now} />
      </Section>

      <Section
        id="format"
        title="Format, bylaws and money"
        summary={formatSummary({ amount: mgmt?.amount || null, paidThrough, owed: money?.owed.map((d) => d.season) ?? [], bylaws: !!leagueBylaws[leagueId]?.trim(), runs, owing: whoOwes.length })}
        open={open.has("format")}
        onToggle={() => toggle("format")}
      >
        <FormatSection
          league={league}
          mgmt={mgmt}
          years={years}
          due={money?.due ?? []}
          paid={money?.paid ?? {}}
          myPickLines={myPickLines}
          whoOwes={whoOwes}
          runs={runs}
          bylaws={leagueBylaws[leagueId] ?? ""}
          leagueSafe={leagueSafe}
          payoutRules={payoutRules[leagueId]?.rules ?? []}
          moneyLines={money?.lines ?? []}
          net={money?.net ?? 0}
          onOpenManagement={onOpenManagement ? (tab) => onOpenManagement(tab, leagueId) : undefined}
        />
      </Section>
    </div>
  );
}
