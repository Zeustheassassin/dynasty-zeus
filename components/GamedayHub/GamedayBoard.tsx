"use client";
// ============================================================
// Gameday (site revamp R15b, the R0 Gameday board): the user's matchup in every league on one screen.
//   - five counts: Winning, Close, Losing, Not started, Projected week;
//   - Before the late games: the lineup fixes still open (To-Do's lineup kinds, same rows and Done marks as Home);
//   - one scoreboard, closest games first; a row opens to both starting lineups, and to both benches from there.
// The old Gameday Dashboard and League Matchups screens went in R18 (2026-12-03); the benches they held are here.
// Scores come from the cross-league dashboard read (useGamedayDashboard), polled while games are live.
// ============================================================
import React, { useMemo, useState } from "react";
import type { GamedayDashboardEntry, GamedayLineupRow, GamedayReserveRow, GamedayTeamView, TeamGameState } from "../../lib/types";
import {
  LINEUP_KINDS, splitActionsByState, type ActionItem, type DoneRecord, type TodoSection,
} from "../../lib/helpers/actionQueue";
import type { TodoDoneMark } from "../../app/hooks/useTodoDone";
import {
  anyGameStarted, BOARD_STATE_LABEL, buildGamedayBoard, liveGameCount, starterPhase, type BoardGame, type BoardState,
} from "../../lib/helpers/gamedayBoard";
import { lineupSlotLabel } from "../../lib/helpers/lineup";
import { useRefreshSpot } from "../../lib/RefreshSpotContext";
import TodoRow from "../Home/TodoRow";
import LiveStamp from "./LiveStamp";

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

const pts = (n: number) => n.toFixed(1);

function Chevron({ open }: { open: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" className={`shrink-0 text-ink-3 transition-transform ${open ? "rotate-180" : ""}`}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

function CountCard({ label, value, tone }: { label: string; value: string | number; tone?: string }) {
  return (
    <div className="flex flex-col gap-2.5 rounded-[14px] border border-line bg-card px-[18px] py-4">
      <span className="text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">{label}</span>
      <span className={`font-display text-[38px] font-semibold leading-none tabular-nums ${tone ?? ""}`}>{value}</span>
    </div>
  );
}

/** "2 live · 3 to play", "Done", or "No starters left" style read of the user's side. */
function stillToPlay(team: GamedayTeamView): string {
  const parts: string[] = [];
  if (team.liveStarters > 0) parts.push(`${team.liveStarters} live`);
  if (team.upcomingStarters > 0) parts.push(`${team.upcomingStarters} to play`);
  return parts.length ? parts.join(" · ") : "Done";
}

const winText = (g: BoardGame) => (g.final ? "Final" : g.win != null ? `${Math.round(g.win * 100)}%` : "—");

/** A bench or taxi player: the starters' row, his position where a starter shows his slot. */
function ReserveRows({ label, rows, openPlayer }: { label: string; rows: GamedayReserveRow[]; openPlayer: (id: string) => void }) {
  if (rows.length === 0) return null;
  return (
    <>
      <div className="border-t border-line pb-1.5 pt-3 text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">{label}</div>
      {rows.map((row, i) => {
        const started = row.gameState === "Live" || row.gameState === "Final";
        return (
          <div key={`${label}-${row.playerId || i}`} className="grid grid-cols-[44px_minmax(0,1fr)_52px] items-center gap-x-2.5 border-t border-line py-2 text-[13px] sm:grid-cols-[48px_minmax(0,1fr)_auto_52px]">
            <span className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">{row.player?.position ?? ""}</span>
            <span className="min-w-0">
              {row.player ? (
                <button type="button" onClick={() => openPlayer(row.playerId)} className="block max-w-full truncate text-left text-ink-2 hover:text-white">
                  {row.player.full_name}
                </button>
              ) : (
                <span className="text-ink-3">Unknown player</span>
              )}
              {row.player && (
                <span className={`block truncate text-[12px] sm:hidden ${row.gameState === "Live" ? "font-semibold text-ink" : "text-ink-3"}`}>{starterPhase(row)}</span>
              )}
            </span>
            <span className={`hidden max-w-[150px] truncate text-[12px] sm:block ${row.gameState === "Live" ? "font-semibold text-ink" : "text-ink-3"}`}>
              {row.player ? starterPhase(row) : ""}
            </span>
            <span className="text-right tabular-nums text-ink-2" title={started ? `Projected final ${pts(row.projectedFinal)}` : `Projected ${pts(row.projectedFinal)}`}>
              {started ? pts(row.actualPoints) : <span className="text-ink-3">{row.player && row.gameState !== "No game" ? pts(row.projectedFinal) : "–"}</span>}
            </span>
          </div>
        );
      })}
    </>
  );
}

function LineupCard({ title, team, openPlayer, benches }: { title: string; team: GamedayTeamView; openPlayer: (id: string) => void; benches: boolean }) {
  return (
    <div className="rounded-[14px] border border-line bg-card px-[18px] py-4">
      <div className="mb-2.5 flex items-baseline gap-3">
        <span className="min-w-0 flex-1 truncate font-semibold">{title}</span>
        <span className="font-display text-[22px] font-semibold tabular-nums">{pts(team.actualPoints)}</span>
        <span className="text-[12px] text-ink-3">proj {team.projectedFinal.toFixed(0)}</span>
      </div>
      {team.starterRows.map((row: GamedayLineupRow, i) => {
        const started = row.gameState === "Live" || row.gameState === "Final";
        return (
          <div key={`${row.slot}-${row.playerId || i}`} className="grid grid-cols-[44px_minmax(0,1fr)_52px] items-center gap-x-2.5 border-t border-line py-2 text-[13px] sm:grid-cols-[48px_minmax(0,1fr)_auto_52px]">
            <span className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">{lineupSlotLabel(row.slot)}</span>
            <span className="min-w-0">
              {row.player ? (
                <button type="button" onClick={() => openPlayer(row.playerId)} className="block max-w-full truncate text-left hover:text-white">
                  {row.player.full_name}
                </button>
              ) : (
                <span className="text-ink-3">Empty</span>
              )}
              {/* Phone: the game under the name, so the name keeps its room. */}
              {row.player && (
                <span className={`block truncate text-[12px] sm:hidden ${row.gameState === "Live" ? "font-semibold text-ink" : "text-ink-3"}`}>{starterPhase(row)}</span>
              )}
            </span>
            <span className={`hidden max-w-[150px] truncate text-[12px] sm:block ${row.gameState === "Live" ? "font-semibold text-ink" : "text-ink-3"}`}>
              {row.player ? starterPhase(row) : ""}
            </span>
            <span className="text-right font-semibold tabular-nums" title={started ? `Projected final ${pts(row.projectedFinal)}` : `Projected ${pts(row.projectedFinal)}`}>
              {started ? pts(row.actualPoints) : <span className="font-normal text-ink-3">{row.player && row.gameState !== "No game" ? pts(row.projectedFinal) : "–"}</span>}
            </span>
          </div>
        );
      })}
      {benches && (
        <>
          <ReserveRows label="Bench" rows={team.benchRows} openPlayer={openPlayer} />
          <ReserveRows label="Taxi" rows={team.taxiRows} openPlayer={openPlayer} />
          {team.benchRows.length === 0 && team.taxiRows.length === 0 && (
            <p className="border-t border-line pt-3 text-[12px] text-ink-3">No bench players.</p>
          )}
        </>
      )}
    </div>
  );
}

function ScoreRow({ game, open, onToggle, openPlayer }: {
  game: BoardGame;
  open: boolean;
  onToggle: () => void;
  openPlayer: (id: string) => void;
}) {
  const { league, my, opp, state } = game;
  // Both benches, under both lineups (the old one-league matchup screen held them until R18).
  const [benches, setBenches] = useState(false);
  const stateLabel = BOARD_STATE_LABEL[state];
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
          <span className="min-w-0 truncate font-semibold">{league.name}</span>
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
        <div className="border-t border-line bg-ground p-5">
          <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr))]">
            <LineupCard title="You" team={my} openPlayer={openPlayer} benches={benches} />
            <LineupCard title={opp.ownerName} team={opp} openPlayer={openPlayer} benches={benches} />
          </div>
          <button type="button" aria-expanded={benches} onClick={() => setBenches((v) => !v)} className="mt-3 text-[13px] font-semibold text-ink-2 hover:text-white">
            {benches ? "Hide the benches" : "Show the benches"}
          </button>
        </div>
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
  /** The To-Do list's moves (useAppState's todoItems); the lineup kinds are the fixes. */
  todoItems: readonly ActionItem[];
  todoDone: Record<string, DoneRecord>;
  onMarkDone: (marks: TodoDoneMark[]) => void;
  onUndoDone: (key: string) => void;
  onOpenTodo: (section: TodoSection) => void;
  /** Leagues the user runs (a crown on their fixes). */
  commissionerOf: (leagueId: string) => boolean;
  openPlayer: (id: string) => void;
  now: number;
}

function GamedayBoard({
  week, entries, loading, updatedAt, live, onRefresh, scheduleByTeam, todoItems, todoDone, onMarkDone, onUndoDone,
  onOpenTodo, commissionerOf, openPlayer, now,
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

  const board = useMemo(() => buildGamedayBoard(entries), [entries]);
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
  const subline = [
    `Week ${week}`,
    day,
    liveGames > 0 ? `${liveGames} game${liveGames === 1 ? "" : "s"} live` : null,
    `${matchups} matchup${matchups === 1 ? "" : "s"}`,
  ].filter(Boolean).join(" · ");
  const fixesTitle = anyGameStarted(scheduleByTeam) ? "Before the late games" : "Before kickoff";
  const { counts, projected } = board;
  const record = `${projected.wins}–${projected.losses}${projected.ties > 0 ? `–${projected.ties}` : ""}`;
  const rows = showAll ? board.games : board.games.slice(0, BOARD_ROWS);

  if (!week) {
    return (
      <p className="rounded-[14px] border border-line bg-card px-5 py-6 text-[14px] text-ink-3">
        Gameday turns on in the regular season, once Sleeper posts an NFL week.
      </p>
    );
  }

  return (
    <div>
      <h1 className="font-display text-[36px] font-bold uppercase leading-none tracking-[.02em]">Gameday</h1>
      <p className="mt-2 flex flex-wrap items-center gap-x-3 text-[14px] text-ink-3">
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
              <span className="text-[12px] text-ink-3">Closest games first</span>
            </div>
            {board.games.length > 0 && (
              <div className="hidden min-h-[38px] grid-cols-[minmax(160px,1.3fr)_130px_minmax(110px,1fr)_130px_64px_130px_80px_16px] items-center gap-x-3.5 border-t border-line px-5 text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3 md:grid">
                <span>League</span><span>You</span><span>Opponent</span><span>Them</span><span>Win</span><span>Still to play</span><span>Now</span><span />
              </div>
            )}
            {board.games.length === 0 ? (
              <p className="border-t border-line px-5 py-6 text-[14px] text-ink-3">No matchups this week.</p>
            ) : rows.map((game) => (
              <ScoreRow
                key={game.league.league_id}
                game={game}
                open={openId === game.league.league_id}
                onToggle={() => setOpenId((prev) => (prev === game.league.league_id ? null : game.league.league_id))}
                openPlayer={openPlayer}
              />
            ))}
            {board.games.length > BOARD_ROWS && (
              <div className="flex justify-center border-t border-line px-5 py-3">
                <button type="button" onClick={() => setShowAll((v) => !v)} className="text-[13px] font-semibold text-ink-2 hover:text-white">
                  {showAll ? "Show the closest only" : `Show all ${board.games.length} matchups`}
                </button>
              </div>
            )}
            {(board.noMatchup.length > 0 || board.failed.length > 0) && (
              <div className="space-y-1 border-t border-line px-5 py-3 text-[12px] text-ink-3">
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
