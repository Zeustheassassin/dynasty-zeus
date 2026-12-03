"use client";
import { useRefreshSpot } from "../lib/RefreshSpotContext";
import Tabs from "./ui/Tabs";
import React, { memo, useEffect, useMemo, useState } from "react";
import type { CachedSimRow, CommittedSimsByLeague, LeagueOverviewEntry, SleeperLeague, SleeperPlayer, SleeperUser } from "../lib/types";
import type { TodoView } from "../app/hooks/useHubRouting";
import type { TodoDoneMark } from "../app/hooks/useTodoDone";
import {
  compareActionItems,
  groupActionsByLeague,
  groupActionsByPlayer,
  splitActionsByState,
  type ActionAppTab,
  type ActionItem,
  type ActionKind,
  type DoneRecord,
  type VisibleAction,
} from "../lib/helpers/actionQueue";
import { formatDayTime } from "../lib/helpers/formatting";
import { getMyPlayoffOddsByLeague } from "../lib/helpers/gameday";
import { injuryStatusStyle } from "./AlertsPage/alertsPageHelpers";
import { POS_COLOR, STATUS_CLASSES } from "../lib/uiTheme";
import Button from "./ui/Button";
import EmptyState from "./ui/EmptyState";
import PlayoffOddsBadge from "./ui/PlayoffOddsBadge";
import SleeperLink from "./TodoHub/SleeperLink";
import WaiverWatchTab from "./TodoHub/WaiverWatchTab";
import { useMyLeagueDirections } from "../hooks/useLeagueDirections";
import { useValues } from "../lib/ValuesContext";
import { sellWindowActions } from "../lib/helpers/priceTiming/windowNotices";
import { useDraftNightState } from "../lib/DraftNightContext";
import { draftClockActions } from "../lib/helpers/draftNight/draftNight";

// ============================================================
// To-Do hub: every move the user's leagues need made in Sleeper, in one list
// (lib/helpers/actionQueue.ts builds it in useAppState). By league is the work
// order — earliest deadline first; By player answers "where do I bench him".
// Done marks are this device only and come back flagged if data fetched after
// the click still has the move. Waiver Watch (components/TodoHub/WaiverWatchTab)
// sets each league's rising free agents beside the user's lowest-value players.
// Every league shows the user's playoff odds (League Overview's sims), so a move in
// a league they're tanking can wait.
// ============================================================

interface TodoHubProps {
  user: SleeperUser | null;
  leagues: SleeperLeague[];
  /** Sleeper's raw player map — names, positions and status badges. */
  players: Record<string, SleeperPlayer>;
  /** Every league's rosters — Waiver Watch's free agents and drop list, and the user's roster
   *  for the playoff odds. */
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  /** League Overview's sims — each league's playoff-odds pill (getPlayoffOdds). */
  committedSimsByLeague: CommittedSimsByLeague;
  leagueSimCache: Record<string, Record<number, CachedSimRow>>;
  items: ActionItem[];
  /** Money and commissioner chores (site revamp R11): the user's dues owed, and in a league the user runs who owes
   *  and who left a starter out last week. Listed with the moves; they open the Management screen. */
  moneyItems?: ActionItem[];
  onOpenManagement?: (tab: "MY_MONEY" | "COMMISSIONER", leagueId?: string | null) => void;
  done: Record<string, DoneRecord>;
  onMarkDone: (marks: TodoDoneMark[]) => void;
  onUndoDone: (key: string) => void;
  view: TodoView;
  setView: (view: TodoView) => void;
  /** Player to scroll to in By player (the Injury Report's "See moves"). */
  focusPlayerId: string | null;
  isInSeason: boolean;
  /** This week's lineup status has computed (projections + schedule loaded). */
  lineupReady: boolean;
  overviewLoaded: boolean;
  loadingOverview: boolean;
  updatedAt: number | null;
  refreshing: boolean;
  onRefresh: () => void;
  onOpenInApp: (leagueId: string, tab: ActionAppTab) => void;
}

const VIEWS: { id: TodoView; label: string }[] = [
  { id: "BY_LEAGUE", label: "By league" },
  { id: "BY_PLAYER", label: "By player" },
  { id: "WAIVER_WATCH", label: "Waiver Watch" },
];

const KIND_TAG: Record<ActionKind, { label: string; cls: string }> = {
  lineup: { label: "Lineup", cls: "border-blue-800 bg-blue-950/40 text-blue-300" },
  pivotRisk: { label: "Late risk", cls: STATUS_CLASSES.warning },
  emptySlot: { label: "Empty slot", cls: STATUS_CLASSES.critical },
  overLimit: { label: "Roster", cls: STATUS_CLASSES.critical },
  irStale: { label: "IR", cls: STATUS_CLASSES.critical },
  irEligible: { label: "IR", cls: STATUS_CLASSES.serious },
  pickup: { label: "Pickup", cls: STATUS_CLASSES.good },
  sellWindow: { label: "Sell window", cls: STATUS_CLASSES.warning },
  draftClock: { label: "On the clock", cls: STATUS_CLASSES.good },
  myDues: { label: "Dues", cls: STATUS_CLASSES.critical },
  commDues: { label: "Commissioner", cls: STATUS_CLASSES.warning },
  commLineup: { label: "Commissioner", cls: STATUS_CLASSES.warning },
};

const DAY_LETTER = { Wed: "W", Thu: "T", Fri: "F", Sat: "S" } as const;
const DAY_NAME = { Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday" } as const;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function DeadlineChip({ item, now }: { item: ActionItem; now: number }) {
  if (item.deadline == null) return null;
  // A late-game risk past its last earlier-game swap still matters until inactives.
  const label = now < item.deadline ? `${item.deadlineLabel} ${formatDayTime(item.deadline)}` : `Inactives ${formatDayTime(item.expiresAt)}`;
  return <span className="text-[12px] font-semibold text-slate-300 whitespace-nowrap">{label}</span>;
}

function ActionRow({
  entry, now, leagueLabel, leagueOdds, onMarkDone, actions,
}: {
  entry: VisibleAction;
  now: number;
  /** By player shows which league each move is in, with the user's playoff odds there. */
  leagueLabel?: string;
  leagueOdds?: number | null;
  onMarkDone: TodoHubProps["onMarkDone"];
  actions?: React.ReactNode;
}) {
  const { item, state } = entry;
  const tag = KIND_TAG[item.kind];
  const stillShowing = state === "stillShowing";
  return (
    <li className="flex items-start gap-2 px-3 py-2.5 border-b border-slate-800/70 last:border-0">
      <div className="min-w-0 flex-1 space-y-1">
        {leagueLabel && (
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[12px] font-semibold text-slate-400">{leagueLabel}</span>
            {leagueOdds !== undefined && <PlayoffOddsBadge odds={leagueOdds} className="px-1.5 py-px text-[12px]" />}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          {item.earlyLockDay && (
            <span
              role="img"
              aria-label={`${DAY_NAME[item.earlyLockDay]} game: make this move before kickoff`}
              title={`${DAY_NAME[item.earlyLockDay]} game: make this move before kickoff`}
              className="text-[12px] font-bold leading-none text-sky-400"
            >
              {DAY_LETTER[item.earlyLockDay]}
            </span>
          )}
          <span className={`text-[12px] font-semibold border rounded px-1.5 py-px ${tag.cls}`}>{tag.label}</span>
          <span className="text-sm text-slate-100">{item.title}</span>
          {item.locked && (
            <span
              className="text-[12px] font-semibold border rounded px-1.5 py-px border-slate-600 bg-slate-800/60 text-slate-300 whitespace-nowrap"
              title="His game this week has kicked off, so Sleeper won't let you move him until the week turns over. Until he's off IR, Sleeper blocks your adds and trades in this league."
            >
              Locked until next week
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-[12px] text-slate-400">{item.detail}</span>
          <DeadlineChip item={item} now={now} />
        </div>
        {stillShowing && (
          <div className="text-[12px] font-semibold text-amber-300">
            Still showing in Sleeper — Refresh to re-check, or mark it done again to hide it this week.
          </div>
        )}
        {actions && <div className="flex flex-wrap items-center gap-1.5 pt-0.5">{actions}</div>}
      </div>
      <Button
        variant="secondary"
        size="sm"
        className="shrink-0"
        onClick={() => onMarkDone([{ key: item.key, final: stillShowing }])}
        aria-label={`Done: ${item.title}${leagueLabel ? ` (${leagueLabel})` : ""}`}
      >
        Done
      </Button>
    </li>
  );
}

function TodoHub({
  user,
  leagues,
  players,
  leagueOverviewData,
  committedSimsByLeague,
  leagueSimCache,
  items,
  moneyItems,
  onOpenManagement,
  done,
  onMarkDone,
  onUndoDone,
  view,
  setView,
  focusPlayerId,
  isInSeason,
  lineupReady,
  overviewLoaded,
  loadingOverview,
  updatedAt,
  refreshing,
  onRefresh,
  onOpenInApp,
}: TodoHubProps) {
  // Minute tick: deadlines, expired lineup moves and the "Updated" label move with the clock.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const [showDone, setShowDone] = useState(false);

  // Price windows (Finder rework stage 28): a player of the user's in a sell window, where his team isn't pushing.
  // Built here, where each league's Direction can be read; not part of the stepping bar's leagues needing attention.
  const myRosterIdByLeague = useMemo(() => {
    const map: Record<string, number> = {};
    if (!user) return map;
    for (const [leagueId, entry] of Object.entries(leagueOverviewData)) {
      const mine = entry.rosters?.find((r) => r.owner_id === user.user_id || (r.co_owners ?? []).includes(user.user_id));
      if (mine) map[leagueId] = Number(mine.roster_id);
    }
    return map;
  }, [user, leagueOverviewData]);
  const { byLeague: directions } = useMyLeagueDirections({ leagueOverviewData, myRosterIdByLeague, committedSimsByLeague, leagueSimCache });
  const { rawFcValues } = useValues();
  // Read once a day is plenty: a window moves in half-month steps.
  const windowDay = Math.floor(now / 86_400_000);
  // Draft night (stage 29): a rookie draft the user is on the clock in is a move to make, ahead of the league's others.
  const { clock: draftClock, watch: draftWatch } = useDraftNightState();
  const draftCheckedAt = draftWatch.check?.checkedAt ?? 0;
  const allItems = useMemo(() => {
    if (!user) return items;
    const lanes: Record<string, string> = {};
    for (const [leagueId, d] of Object.entries(directions)) lanes[leagueId] = d.lane;
    const windows = sellWindowActions({
      leagues, leagueOverviewData, userId: user.user_id, players, lanes,
      value: (id) => rawFcValues[id] ?? players[id]?.value ?? 0, at: windowDay * 86_400_000,
    });
    const drafts = draftClockActions(draftClock, draftCheckedAt);
    const money = moneyItems ?? [];
    return windows.length || drafts.length || money.length ? [...items, ...windows, ...drafts, ...money].sort(compareActionItems) : items;
  }, [user, items, moneyItems, directions, leagues, leagueOverviewData, players, rawFcValues, windowDay, draftClock, draftCheckedAt]);

  // Same split the League Hub's stepping bar orders its leagues by (getAttentionLeagues).
  const { visible, hidden } = useMemo(() => splitActionsByState(allItems, done, now), [allItems, done, now]);

  const stateByKey = useMemo(() => new Map(visible.map((v) => [v.item.key, v])), [visible]);
  const leagueGroups = useMemo(
    () => groupActionsByLeague(visible.map((v) => v.item), leagues),
    [visible, leagues]
  );
  const playerGroups = useMemo(
    () => groupActionsByPlayer(visible.map((v) => v.item), players),
    [visible, players]
  );
  const leagueName = useMemo(() => new Map(leagues.map((l) => [l.league_id, l.name])), [leagues]);
  const playoffOdds = useMemo(
    () => (user ? getMyPlayoffOddsByLeague(leagueOverviewData, user.user_id, committedSimsByLeague, leagueSimCache) : {}),
    [user, leagueOverviewData, committedSimsByLeague, leagueSimCache]
  );

  // "See moves" from the Injury Report: bring that player's card into view.
  useEffect(() => {
    if (view !== "BY_PLAYER" || !focusPlayerId) return;
    document.getElementById(`todo-player-${focusPlayerId}`)?.scrollIntoView?.({ block: "start", behavior: "smooth" });
  }, [view, focusPlayerId]);

  // The top bar's refresh (site revamp R2) re-reads everything the list reads.
  useRefreshSpot({
    id: "todo",
    label: "Re-read everything the list reads: this NFL week, every league's rosters, injury designations and news, the game schedule and projections",
    updatedAt,
    busy: refreshing || loadingOverview,
    onRefresh,
  });

  if (!user || leagues.length === 0) {
    return (
      <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
        <EmptyState>Connect a Sleeper account with leagues to see your To-Do list.</EmptyState>
      </div>
    );
  }

  const waiverWatch = view === "WAIVER_WATCH";
  /** Open in app: a money or commissioner chore opens the Management screen on the league; a move opens the league page. */
  const openItem = (item: ActionItem) => {
    if (item.screen && onOpenManagement) onOpenManagement(item.screen, item.leagueId);
    else onOpenInApp(item.leagueId, item.appTab);
  };
  const row = (v: VisibleAction, opts: { leagueLabel?: string; leagueOdds?: number | null; actions?: React.ReactNode } = {}) => (
    <ActionRow key={v.item.key} entry={v} now={now} onMarkDone={onMarkDone} {...opts} />
  );

  return (
    <div className="w-full px-4 py-6 sm:px-6 lg:px-8 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-white">To-Do</h2>
          <p className="text-xs text-slate-400">
            {!overviewLoaded
              ? "Loading your leagues…"
              : waiverWatch
                ? "Each league's rising free agents next to your lowest-value players."
                : visible.length === 0
                  ? "Nothing to do right now."
                  : `${plural(visible.length, "move")} in ${plural(leagueGroups.length, "league")}. Make each one in Sleeper, then mark it done.`}
          </p>
        </div>
      </div>

      <Tabs label="To-Do view" active={view} onSelect={setView} tabs={VIEWS.map((tab) => ({ id: tab.id, label: tab.label }))} />

      {!waiverWatch && !isInSeason && (
        <p className="text-[12px] text-slate-500">Offseason — roster and IR moves only. Lineup moves start in Week 1.</p>
      )}
      {!waiverWatch && isInSeason && overviewLoaded && !lineupReady && (
        <p className="text-[12px] text-slate-500">Loading this week&apos;s projections — lineup moves will appear shortly.</p>
      )}

      {waiverWatch ? (
        <WaiverWatchTab
          isInSeason={isInSeason}
          user={user}
          leagues={leagues}
          players={players}
          leagueOverviewData={leagueOverviewData}
          playoffOdds={playoffOdds}
          overviewLoaded={overviewLoaded}
          onOpenInApp={onOpenInApp}
        />
      ) : !overviewLoaded ? (
        <p className="text-sm text-blue-400">Loading your leagues…</p>
      ) : visible.length === 0 ? (
        <EmptyState>Lineups and rosters look set in every league.</EmptyState>
      ) : view === "BY_LEAGUE" ? (
        <div className="space-y-3">
          {leagueGroups.map((group) => {
            const id = group.league.league_id;
            const groupItems = group.items
              .map((item) => stateByKey.get(item.key))
              .filter((v): v is VisibleAction => !!v);
            return (
              <section key={id} aria-label={group.league.name} className="rounded-xl border border-slate-800 bg-slate-900">
                {/* On a phone the league name gets its own line — sharing one with the buttons cut it
                    to a few letters. */}
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-slate-800 px-3 py-2">
                  <h3 className="min-w-0 basis-full truncate text-sm font-semibold text-slate-100 sm:basis-0 sm:flex-1">
                    {group.league.name}
                  </h3>
                  <div className="mr-auto flex items-center gap-1.5 sm:mr-0">
                    {id in playoffOdds && <PlayoffOddsBadge odds={playoffOdds[id]} />}
                    <span className="text-[12px] text-slate-500">{plural(groupItems.length, "move")}</span>
                  </div>
                  <SleeperLink leagueId={id} />
                  <Button variant="ghost" size="sm" onClick={() => (groupItems.length > 0 && groupItems.every((v) => v.item.screen) ? openItem(groupItems[0].item) : onOpenInApp(id, group.appTab))}>
                    Open in app
                  </Button>
                  {groupItems.length > 1 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onMarkDone(
                        groupItems.map((v) => ({ key: v.item.key, final: v.state === "stillShowing" }))
                      )}
                      aria-label={`All done in ${group.league.name}`}
                    >
                      All done
                    </Button>
                  )}
                </div>
                <ul>{groupItems.map((v) => row(v))}</ul>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="space-y-3">
          {playerGroups.map((group) => {
            const player = group.playerId ? players[group.playerId] : null;
            const focused = !!group.playerId && group.playerId === focusPlayerId;
            const status = player ? injuryStatusStyle(player) : null;
            return (
              <section
                key={group.playerId ?? "league-wide"}
                id={group.playerId ? `todo-player-${group.playerId}` : undefined}
                aria-label={player?.full_name ?? (group.playerId ? group.playerId : "League-wide")}
                className={`scroll-mt-24 rounded-xl border bg-slate-900 ${focused ? "border-blue-500 ring-1 ring-blue-500/50" : "border-slate-800"}`}
              >
                <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 px-3 py-2">
                  {player && (
                    <span className={`text-[12px] font-bold ${POS_COLOR[player.position] ?? "text-slate-400"}`}>{player.position}</span>
                  )}
                  <h3 className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-100">
                    {group.playerId ? player?.full_name ?? group.playerId : "League-wide"}
                    {player && <span className="ml-1.5 text-xs font-normal text-slate-500">{player.team || "FA"}</span>}
                  </h3>
                  {status && status.label !== "Active" && (
                    <span className={`text-[12px] font-semibold border px-2 py-0.5 rounded-lg ${status.cls}`} title={status.title}>
                      {status.label}
                    </span>
                  )}
                  <span className="text-[12px] text-slate-500">{plural(group.items.length, "move")}</span>
                </div>
                <ul>
                  {group.items.map((item) => {
                    const v = stateByKey.get(item.key);
                    if (!v) return null;
                    return row(v, {
                      leagueLabel: leagueName.get(item.leagueId) ?? item.leagueName,
                      leagueOdds: playoffOdds[item.leagueId],
                      actions: (
                        <>
                          <SleeperLink leagueId={item.leagueId} compact />
                          <Button variant="ghost" size="sm" onClick={() => openItem(item)}>
                            Open in app
                          </Button>
                        </>
                      ),
                    });
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      {!waiverWatch && hidden.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-slate-950/40">
          <button
            type="button"
            onClick={() => setShowDone((open) => !open)}
            aria-expanded={showDone}
            className="flex w-full items-center justify-between px-3 py-2 text-left text-xs text-slate-400 hover:text-slate-200"
          >
            <span>Marked done this week ({hidden.length})</span>
            <span aria-hidden="true" className={`transition-transform ${showDone ? "rotate-180" : ""}`}>▼</span>
          </button>
          {showDone && (
            <ul className="border-t border-slate-800">
              {hidden.map((item) => (
                <li key={item.key} className="flex items-center gap-2 px-3 py-2 border-b border-slate-800/70 last:border-0">
                  <div className="min-w-0 flex-1">
                    <div className="text-[12px] text-slate-500 truncate">{leagueName.get(item.leagueId) ?? item.leagueName}</div>
                    <div className="text-xs text-slate-300">{item.title}</div>
                  </div>
                  <Button variant="link" size="none" className="text-xs" onClick={() => onUndoDone(item.key)}>
                    Undo
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export default memo(TodoHub);
