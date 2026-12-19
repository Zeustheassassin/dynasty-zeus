"use client";
// ============================================================
// Gameday's board tab (site revamp R15b, the R0 Gameday board): the user's matchup in every league on one screen.
//   - five counts: Winning, Close, Losing, Not started, Projected week;
//   - Before the late games: the lineup fixes still open (To-Do's lineup kinds, same rows and Done marks as Home);
//   - one scoreboard, closest games first; a row opens to both starting lineups, and to both benches from there.
//     In the playoffs (2026-12-19) the user's winners-bracket games lead it under their own heading, each named
//     (Semifinal, Championship, 5th place game ...), and all of them show before "Show all".
// The old Gameday Dashboard and League Matchups screens went in R18 (2026-12-03); the benches they held are here, and
// F3 (2026-12-04) brought back one league's every matchup as the League tab (GamedayLeagueTab.tsx).
// Scores come from the cross-league dashboard read (useGamedayDashboard), polled while games are live.
// ============================================================
import React, { useMemo, useState } from "react";
import type { GamedayDashboardEntry, TeamGameState } from "../../lib/types";
import {
  LINEUP_KINDS, splitActionsByState, type ActionItem, type DoneRecord, type TodoSection,
} from "../../lib/helpers/actionQueue";
import type { TodoDoneMark } from "../../app/hooks/useTodoDone";
import {
  anyGameStarted, BOARD_STATE_LABEL, buildGamedayBoard, liveGameCount, type BoardGame, type BoardState,
} from "../../lib/helpers/gamedayBoard";
import type { BracketMatch } from "../../lib/helpers/money/payouts";
import { useRefreshSpot } from "../../lib/RefreshSpotContext";
import TodoRow from "../Home/TodoRow";
import { TrophyIcon } from "../shell/icons";
import LiveStamp from "./LiveStamp";
import { Chevron, CountCard, OpenedMatchup, pts, stillToPlay } from "./parts";

/** Scoreboard rows before "Show all". */
export const BOARD_ROWS = 12;
/** Lineup fixes shown before "N more on To-Do". */
export const BOARD_FIXES = 8;

const STATE_CLASS: Record<BoardState, string> = {
  winning: "font-semibold text-good", won: "font-semibold text-good",
  losing: "font-semibold text-bad", lost: "font-semibold text-bad",
  close: "font-semibold text-ink", tied: "font-semibold text-ink",
  notStarted: "text-ink-3",
};

const winText = (g: BoardGame) => (g.final ? "Final" : g.win != null ? `${Math.round(g.win * 100)}%` : "—");

function ScoreRow({ game, open, onToggle, openPlayer, onOpenLeague }: {
  game: BoardGame;
  open: boolean;
  onToggle: () => void;
  openPlayer: (id: string) => void;
  onOpenLeague: (leagueId: string) => void;
}) {
  const { league, my, opp, state, playoff } = game;
  const stateLabel = BOARD_STATE_LABEL[state];
  // A winners-bracket game's name; the trophy marks the road to the title (a placement game has none).
  const playoffMark = playoff && (
    <span className={`flex min-w-0 items-center gap-1 text-[12px] ${playoff.title ? "font-semibold text-ink-2" : "text-ink-3"}`}>
      {playoff.title && <TrophyIcon size={12} className="shrink-0 text-gold" />}
      <span className="truncate">{playoff.label}</span>
    </span>
  );
  return (
    <div className="border-t border-line">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className={`w-full px-5 text-left text-[13px] hover:bg-raised ${open ? "bg-raised" : ""}`}
      >
        {/* Computer: one line, the R0 columns. */}
        <span className="hidden min-h-[60px] grid-cols-[minmax(160px,1.3fr)_130px_minmax(110px,1fr)_130px_64px_130px_80px_16px] items-center gap-x-3.5 md:grid">
          <span className="min-w-0">
            <span className="block truncate font-semibold">{league.name}</span>
            {playoffMark}
          </span>
          <span className="flex items-baseline gap-2"><span className="font-display text-[26px] font-semibold leading-none tabular-nums">{pts(my.actualPoints)}</span><span className="text-[12px] text-ink-3">proj {my.projectedFinal.toFixed(0)}</span></span>
          <span className="min-w-0 truncate text-ink-2">{opp.ownerName}</span>
          <span className="flex items-baseline gap-2"><span className="font-display text-[26px] font-semibold leading-none tabular-nums">{pts(opp.actualPoints)}</span><span className="text-[12px] text-ink-3">proj {opp.projectedFinal.toFixed(0)}</span></span>
          <span className="font-display text-[22px] font-semibold leading-none tabular-nums">{winText(game)}</span>
          <span className="text-[12px] text-ink-2">{stillToPlay(my)}</span>
          <span className={STATE_CLASS[state]}>{stateLabel}</span>
          <Chevron open={open} />
        </span>
        {/* Phone: two lines. */}
        <span className="flex min-h-[60px] items-center gap-3 py-2.5 md:hidden">
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold">{league.name}</span>
            {playoffMark}
            <span className="block truncate text-[12px] text-ink-3">vs {opp.ownerName} · {stillToPlay(my)}</span>
          </span>
          <span className="text-right">
            <span className="block font-display text-[20px] font-semibold leading-none tabular-nums">{pts(my.actualPoints)}–{pts(opp.actualPoints)}</span>
            <span className="mt-1 block text-[12px]"><span className={STATE_CLASS[state]}>{stateLabel}</span>{!game.final && game.win != null && <span className="text-ink-3"> · {Math.round(game.win * 100)}%</span>}</span>
          </span>
          <Chevron open={open} />
        </span>
      </button>
      {open && (
        // Both benches open under both lineups (the old one-league matchup screen held them until R18).
        <OpenedMatchup titleA="You" a={my} titleB={opp.ownerName} b={opp} openPlayer={openPlayer}>
          <button type="button" onClick={() => onOpenLeague(league.league_id)} className="text-[13px] font-semibold text-ink-2 hover:text-white">
            Every matchup in {league.name} →
          </button>
        </OpenedMatchup>
      )}
    </div>
  );
}

export interface GamedayBoardProps {
  week: number;
  entries: GamedayDashboardEntry[];
  loading: boolean;
  updatedAt: number | null;
  live: boolean;
  onRefresh: () => void;
  scheduleByTeam: Record<string, TeamGameState>;
  /** Each league's Sleeper winners bracket once it is in its playoffs: the user's games there lead the scoreboard. */
  winnersBrackets: Readonly<Record<string, readonly BracketMatch[]>>;
  /** The To-Do list's moves (useAppState's todoItems); the lineup kinds are the fixes. */
  todoItems: readonly ActionItem[];
  todoDone: Record<string, DoneRecord>;
  onMarkDone: (marks: TodoDoneMark[]) => void;
  onUndoDone: (key: string) => void;
  onOpenTodo: (section: TodoSection) => void;
  /** Leagues the user runs (a crown on their fixes). */
  commissionerOf: (leagueId: string) => boolean;
  openPlayer: (id: string) => void;
  /** Gameday's League tab for one league (an opened row's "Every matchup in ..."). */
  onOpenLeague: (leagueId: string) => void;
  now: number;
}

function GamedayBoard({
  week, entries, loading, updatedAt, live, onRefresh, scheduleByTeam, winnersBrackets, todoItems, todoDone, onMarkDone,
  onUndoDone, onOpenTodo, commissionerOf, openPlayer, onOpenLeague, now,
}: GamedayBoardProps) {
  useRefreshSpot({
    id: "gameday-board",
    label: "Re-read your matchup in every league",
    updatedAt,
    busy: loading,
    disabled: !week,
    disabledNote: "No NFL week to read yet",
    onRefresh,
  });

  const board = useMemo(() => buildGamedayBoard(entries, { week, winnersBrackets }), [entries, week, winnersBrackets]);
  // The row the user opened, by league (scores re-sort the rows while games are live).
  const [openId, setOpenId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [ticked, setTicked] = useState<Set<string>>(() => new Set());

  const fixes = useMemo(() => {
    const lineup = todoItems.filter((item) => LINEUP_KINDS.includes(item.kind));
    const { visible, hidden } = splitActionsByState(lineup, todoDone, now);
    return {
      open: visible.map((v) => ({ item: v.item, stillShowing: v.state === "stillShowing" })),
      struck: hidden.filter((item) => ticked.has(item.key)),
    };
  }, [todoItems, todoDone, now, ticked]);

  const toggle = (item: ActionItem, isDone: boolean, stillShowing: boolean) => {
    if (isDone) {
      onUndoDone(item.key);
      setTicked((prev) => { const next = new Set(prev); next.delete(item.key); return next; });
    } else {
      onMarkDone([{ key: item.key, final: stillShowing }]);
      setTicked((prev) => new Set(prev).add(item.key));
    }
  };

  const liveGames = liveGameCount(scheduleByTeam);
  const day = new Date(now).toLocaleString("en-US", { weekday: "long", hour: "numeric", minute: "2-digit" });
  const matchups = board.games.length;
  const { playoffGames } = board;
  const subline = [
    `Week ${week}`,
    day,
    liveGames > 0 ? `${liveGames} game${liveGames === 1 ? "" : "s"} live` : null,
    `${matchups} matchup${matchups === 1 ? "" : "s"}`,
    playoffGames > 0 ? `${playoffGames} in the winners bracket` : null,
  ].filter(Boolean).join(" · ");
  const fixesTitle = anyGameStarted(scheduleByTeam) ? "Before the late games" : "Before kickoff";
  const { counts, projected } = board;
  const record = `${projected.wins}–${projected.losses}${projected.ties > 0 ? `–${projected.ties}` : ""}`;
  // Every winners-bracket game shows without "Show all", however many there are.
  const shownRows = Math.max(BOARD_ROWS, playoffGames);
  const rows = showAll ? board.games : board.games.slice(0, shownRows);
  const groupHead = "flex min-h-[34px] items-center gap-2 border-t border-line bg-raised px-5 text-[12px] font-semibold uppercase tracking-[.06em]";

  if (!week) {
    return (
      <p className="rounded-[14px] border border-line bg-card px-5 py-6 text-[14px] text-ink-3">
        Gameday turns on in the regular season, once Sleeper posts an NFL week.
      </p>
    );
  }

  return (
    <div>
      <p className="flex flex-wrap items-center gap-x-3 text-[14px] text-ink-3">
        <span>{subline}</span>
        <LiveStamp updatedAt={updatedAt} live={live} />
      </p>

      {loading && entries.length === 0 ? (
        <p className="mt-6 rounded-[14px] border border-line bg-card px-5 py-6 text-[14px] text-ink-3">Loading your matchups across every league…</p>
      ) : (
        <>
          <div className="mb-5 mt-6 grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr))]">
            <CountCard label="Winning" value={counts.winning} tone="text-good" />
            <CountCard label="Close" value={counts.close} />
            <CountCard label="Losing" value={counts.losing} tone="text-bad" />
            <CountCard label="Not started" value={counts.notStarted} tone="text-ink-2" />
            <CountCard label="Projected week" value={record} />
          </div>

          {(fixes.open.length > 0 || fixes.struck.length > 0) && (
            <section aria-label={fixesTitle} className="rounded-[14px] border border-line bg-card">
              <div className="flex h-14 items-center gap-2.5 px-5">
                <h2 className="text-[16px] font-semibold">{fixesTitle}</h2>
                <span className={`h-[22px] min-w-[22px] rounded-full px-[7px] text-center font-display text-[14px] font-bold leading-[22px] ${fixes.open.length > 0 ? "bg-gold text-ground" : "bg-selected text-ink-2"}`}>
                  {fixes.open.length}
                </span>
              </div>
              <ul>
                {fixes.open.slice(0, BOARD_FIXES).map(({ item, stillShowing }) => (
                  <TodoRow key={item.key} item={item} isDone={false} stillShowing={stillShowing} now={now}
                    commissioner={commissionerOf(item.leagueId)} onToggle={() => toggle(item, false, stillShowing)} onOpen={() => onOpenTodo("LINEUP")} />
                ))}
                {fixes.struck.map((item) => (
                  <TodoRow key={item.key} item={item} isDone stillShowing={false} now={now}
                    commissioner={commissionerOf(item.leagueId)} onToggle={() => toggle(item, true, false)} onOpen={() => onOpenTodo("LINEUP")} />
                ))}
              </ul>
              {fixes.open.length > BOARD_FIXES && (
                <div className="border-t border-line px-5 py-3">
                  <button type="button" onClick={() => onOpenTodo("LINEUP")} className="text-[13px] font-semibold text-ink-2 hover:text-white">
                    {fixes.open.length - BOARD_FIXES} more on To-Do →
                  </button>
                </div>
              )}
            </section>
          )}

          <section aria-label="Scoreboard" className="mt-5 overflow-hidden rounded-[14px] border border-line bg-card">
            <div className="flex h-14 items-center gap-2.5 px-5">
              <h2 className="text-[16px] font-semibold">Scoreboard</h2>
              <span className="flex-1" />
              <span className="text-[12px] text-ink-3">{playoffGames > 0 ? "Winners bracket first, then the closest" : "Closest games first"}</span>
            </div>
            {board.games.length > 0 && (
              <div className="hidden min-h-[38px] grid-cols-[minmax(160px,1.3fr)_130px_minmax(110px,1fr)_130px_64px_130px_80px_16px] items-center gap-x-3.5 border-t border-line px-5 text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3 md:grid">
                <span>League</span><span>You</span><span>Opponent</span><span>Them</span><span>Win</span><span>Still to play</span><span>Now</span><span />
              </div>
            )}
            {board.games.length === 0 ? (
              <p className="border-t border-line px-5 py-6 text-[14px] text-ink-3">No matchups this week.</p>
            ) : rows.map((game, index) => (
              <React.Fragment key={game.league.league_id}>
                {/* The playoffs: the winners-bracket games under their own heading, every other game under the next. */}
                {playoffGames > 0 && index === 0 && (
                  <h3 className={`${groupHead} text-ink-2`}>
                    <TrophyIcon size={12} className="shrink-0 text-gold" />
                    Winners bracket · {playoffGames} game{playoffGames === 1 ? "" : "s"}
                  </h3>
                )}
                {playoffGames > 0 && index === playoffGames && <h3 className={`${groupHead} text-ink-3`}>Other games</h3>}
                <ScoreRow
                  game={game}
                  open={openId === game.league.league_id}
                  onToggle={() => setOpenId((prev) => (prev === game.league.league_id ? null : game.league.league_id))}
                  openPlayer={openPlayer}
                  onOpenLeague={onOpenLeague}
                />
              </React.Fragment>
            ))}
            {board.games.length > shownRows && (
              <div className="flex justify-center border-t border-line px-5 py-3">
                <button type="button" onClick={() => setShowAll((v) => !v)} className="text-[13px] font-semibold text-ink-2 hover:text-white">
                  {showAll ? (playoffGames > 0 ? "Show fewer" : "Show the closest only") : `Show all ${board.games.length} matchups`}
                </button>
              </div>
            )}
            {(board.byes.length > 0 || board.noMatchup.length > 0 || board.failed.length > 0) && (
              <div className="space-y-1 border-t border-line px-5 py-3 text-[12px] text-ink-3">
                {board.byes.length > 0 && <p>Playoff bye this week: {board.byes.map((l) => l.name).join(", ")}.</p>}
                {board.noMatchup.length > 0 && <p>No matchup this week: {board.noMatchup.map((l) => l.name).join(", ")}.</p>}
                {board.failed.length > 0 && (
                  <p className="text-bad">Couldn&apos;t read {board.failed.map((l) => l.name).join(", ")}. Refresh to try again.</p>
                )}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

export default React.memo(GamedayBoard);
