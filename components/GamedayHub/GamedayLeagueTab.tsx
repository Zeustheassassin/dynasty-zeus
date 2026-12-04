"use client";
// ============================================================
// Gameday's League tab (F3, 2026-12-04). The user: "Just show whats happening for the whole league."
// Every matchup in the selected league, in the board's style:
//   - counts: Live, Close, Final, Not started, and the week's high score;
//   - one scoreboard: the user's own game first, then games under way (closest first), not started, finals;
//   - a row opens to both starting lineups, and to both benches from there.
// The league is the selected one (the sidebar, the picker here, or an opened board row's "Every matchup in ..."), so
// it rides in the address. Built from the data the board already fetched (useGamedayDashboard), no calls of its own
// beyond re-reading this league's scores when the tab opens and while a game in it is live.
// ============================================================
import React, { useMemo, useState } from "react";
import type { GamedayDashboardEntry, GamedayTeamView, TeamGameState } from "../../lib/types";
import type { GamedayLeagueView } from "../../lib/helpers/gameday";
import {
  BOARD_STATE_LABEL, buildLeagueBoard, LEAGUE_STATE_LABEL, liveGameCount, type BoardState, type LeagueGame, type LeagueGameState,
} from "../../lib/helpers/gamedayBoard";
import { useRefreshSpot } from "../../lib/RefreshSpotContext";
import LiveStamp from "./LiveStamp";
import { Chevron, CountCard, OpenedMatchup, pts, stillToPlay } from "./parts";

const LEAGUE_STATE_CLASS: Record<LeagueGameState, string> = {
  close: "font-semibold text-ink",
  live: "font-semibold text-ink-2",
  final: "text-ink-3",
  notStarted: "text-ink-3",
};

// The user's own game reads as the board reads it.
const MY_STATE_CLASS: Record<BoardState, string> = {
  winning: "font-semibold text-good", won: "font-semibold text-good",
  losing: "font-semibold text-bad", lost: "font-semibold text-bad",
  close: "font-semibold text-ink", tied: "font-semibold text-ink",
  notStarted: "text-ink-3",
};

const SELECT_CLASS =
  "h-11 max-w-full rounded-[9px] border border-line-strong bg-ground px-2.5 text-[13px] text-ink focus:border-ink-3 focus:outline-none disabled:opacity-60 sm:h-8";

const recordText = (r: { wins: number; losses: number; ties: number } | undefined) =>
  r ? `${r.wins}–${r.losses}${r.ties > 0 ? `–${r.ties}` : ""}` : "";

/** A team's chance as shown on its line: Final rows show none. */
const chanceText = (game: LeagueGame, side: "a" | "b"): string => {
  if (game.final || game.winA == null) return "";
  const p = side === "a" ? game.winA : 1 - game.winA;
  return `${Math.round(p * 100)}%`;
};

/** Who's ahead on the row: the bigger score once anyone has played, the favorite before. Null = level. */
function leaderOf(game: LeagueGame): "a" | "b" | null {
  const { a, b } = game;
  if (game.started) return a.actualPoints > b.actualPoints ? "a" : b.actualPoints > a.actualPoints ? "b" : null;
  if (game.winA != null) return game.winA > 0.5 ? "a" : game.winA < 0.5 ? "b" : null;
  return null;
}

function TeamLine({ game, side, team, record, lead }: {
  game: LeagueGame;
  side: "a" | "b";
  team: GamedayTeamView;
  record: string;
  lead: boolean;
}) {
  const you = game.mine && side === "a";
  return (
    // Phone: name, score, chance (the chance column closes up once the game is final).
    <span className="grid min-h-[30px] grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2.5 md:grid-cols-[minmax(0,1fr)_52px_72px_64px_52px_130px] md:gap-x-3">
      <span className={`flex min-w-0 items-center gap-2 ${lead ? "font-semibold text-ink" : "text-ink-2"}`}>
        <span className="truncate">{team.ownerName}</span>
        {you && <span className="shrink-0 rounded-full bg-selected px-2 text-[11px] font-semibold uppercase leading-5 tracking-[.06em] text-ink-2">You</span>}
      </span>
      <span className="hidden text-[12px] tabular-nums text-ink-3 md:block">{record}</span>
      <span className={`text-right font-display text-[22px] font-semibold leading-none tabular-nums md:text-left ${lead ? "" : "text-ink-2"}`}>{pts(team.actualPoints)}</span>
      <span className="hidden text-[12px] text-ink-3 md:block">proj {team.projectedFinal.toFixed(0)}</span>
      <span className="text-right text-[13px] tabular-nums text-ink-2 md:text-left">{chanceText(game, side)}</span>
      <span className="hidden truncate text-[12px] text-ink-3 md:block">{game.final ? "" : stillToPlay(team)}</span>
    </span>
  );
}

function LeagueRow({ game, records, open, onToggle, openPlayer }: {
  game: LeagueGame;
  records: GamedayLeagueView["records"];
  open: boolean;
  onToggle: () => void;
  openPlayer: (id: string) => void;
}) {
  const lead = leaderOf(game);
  const label = game.myState ? BOARD_STATE_LABEL[game.myState] : LEAGUE_STATE_LABEL[game.state];
  const tone = game.myState ? MY_STATE_CLASS[game.myState] : LEAGUE_STATE_CLASS[game.state];
  return (
    <div className="border-t border-line">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className={`flex w-full items-center gap-2.5 px-4 py-2.5 text-left sm:px-5 md:gap-3.5 text-[13px] hover:bg-raised ${open ? "bg-raised" : ""}`}
      >
        <span className="min-w-0 flex-1">
          <TeamLine game={game} side="a" team={game.a} record={recordText(records[game.a.rosterId])} lead={lead === "a"} />
          <TeamLine game={game} side="b" team={game.b} record={recordText(records[game.b.rosterId])} lead={lead === "b"} />
        </span>
        <span className={`w-[60px] shrink-0 text-right md:w-[90px] md:text-left ${tone}`}>{label}</span>
        <Chevron open={open} />
      </button>
      {open && (
        <OpenedMatchup
          titleA={game.mine ? "You" : game.a.ownerName}
          a={game.a}
          titleB={game.b.ownerName}
          b={game.b}
          openPlayer={openPlayer}
        />
      )}
    </div>
  );
}

export interface GamedayLeagueTabProps {
  week: number;
  /** The board's entries: the leagues on offer in the picker, and why the selected one may have no view. */
  entries: GamedayDashboardEntry[];
  view: GamedayLeagueView | null;
  selectedLeagueId: string | null;
  onSelectLeague: (leagueId: string) => void;
  loading: boolean;
  updatedAt: number | null;
  live: boolean;
  onRefresh: () => void;
  scheduleByTeam: Record<string, TeamGameState>;
  openPlayer: (id: string) => void;
  now: number;
}

function GamedayLeagueTab({
  week, entries, view, selectedLeagueId, onSelectLeague, loading, updatedAt, live, onRefresh, scheduleByTeam, openPlayer, now,
}: GamedayLeagueTabProps) {
  useRefreshSpot({
    id: "gameday-league",
    label: "Re-read the scores in every league",
    updatedAt,
    busy: loading,
    disabled: !week,
    disabledNote: "No NFL week to read yet",
    onRefresh,
  });

  const board = useMemo(
    () => (view ? buildLeagueBoard(view.league, view.matchups, view.myRosterId) : null),
    [view],
  );
  // The row the user opened, by matchup (scores re-sort the rows while games are live); forgotten with the league.
  const [opened, setOpened] = useState<{ leagueId: string; matchupId: number } | null>(null);

  const choices = useMemo(
    () => entries.filter((e) => !e.error).map((e) => e.league).sort((x, y) => x.name.localeCompare(y.name)),
    [entries],
  );
  const selectedEntry = entries.find((e) => e.league.league_id === selectedLeagueId) ?? null;

  if (!week) {
    return (
      <p className="rounded-[14px] border border-line bg-card px-5 py-6 text-[14px] text-ink-3">
        Gameday turns on in the regular season, once Sleeper posts an NFL week.
      </p>
    );
  }

  const liveGames = liveGameCount(scheduleByTeam);
  const day = new Date(now).toLocaleString("en-US", { weekday: "long", hour: "numeric", minute: "2-digit" });
  const games = board?.games ?? [];
  const subline = [
    `Week ${week}`,
    day,
    liveGames > 0 ? `${liveGames} game${liveGames === 1 ? "" : "s"} live` : null,
    board ? `${games.length} matchup${games.length === 1 ? "" : "s"}` : null,
  ].filter(Boolean).join(" · ");

  const picker = choices.length > 0 && (
    <select
      aria-label="League"
      value={selectedLeagueId && choices.some((l) => l.league_id === selectedLeagueId) ? selectedLeagueId : ""}
      onChange={(e) => { if (e.target.value) onSelectLeague(e.target.value); }}
      className={`${SELECT_CLASS} w-full sm:w-72`}
    >
      {!choices.some((l) => l.league_id === selectedLeagueId) && <option value="">Pick a league</option>}
      {choices.map((l) => <option key={l.league_id} value={l.league_id}>{l.name}</option>)}
    </select>
  );

  let empty: string | null = null;
  if (!board) {
    if (loading && entries.length === 0) empty = "Loading every league's matchups…";
    else if (!selectedLeagueId) empty = "Pick a league to see its every matchup.";
    else if (selectedEntry?.error) empty = `Couldn't read ${selectedEntry.league.name}. Refresh to try again.`;
    else if (!selectedEntry) empty = "This league isn't on Gameday this week. Pick another.";
    else empty = `No matchups in ${selectedEntry.league.name} this week.`;
  } else if (games.length === 0) {
    empty = `No matchups in ${view?.league.name ?? "this league"} this week.`;
  }

  const openKey = opened && view && opened.leagueId === view.league.league_id ? opened.matchupId : null;
  const high = board?.high ?? null;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <p className="flex flex-wrap items-center gap-x-3 text-[14px] text-ink-3">
          <span>{subline}</span>
          <LiveStamp updatedAt={updatedAt} live={live} />
        </p>
        {picker}
      </div>

      {empty ? (
        <p className="mt-6 rounded-[14px] border border-line bg-card px-5 py-6 text-[14px] text-ink-3">{empty}</p>
      ) : board && view && (
        <>
          <div className="mb-5 mt-6 grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr))]">
            <CountCard label="Live" value={board.counts.live} />
            <CountCard label="Close" value={board.counts.close} />
            <CountCard label="Final" value={board.counts.final} tone="text-ink-2" />
            <CountCard label="Not started" value={board.counts.notStarted} tone="text-ink-2" />
            <CountCard
              label="High score"
              value={high ? pts(high.points) : "—"}
              note={high ? (high.mine ? `${high.ownerName} (you)` : high.ownerName) : "No points yet"}
            />
          </div>

          <section aria-label={`${view.league.name} scoreboard`} className="overflow-hidden rounded-[14px] border border-line bg-card">
            <div className="flex h-14 items-center gap-2.5 px-5">
              <h2 className="min-w-0 truncate text-[16px] font-semibold">{view.league.name}</h2>
              <span className="flex-1" />
              <span className="hidden text-[12px] text-ink-3 sm:inline">{view.myRosterId != null ? "Your game first, then the closest" : "Closest games first"}</span>
            </div>
            <div className="hidden min-h-[38px] items-center gap-3.5 border-t border-line px-5 text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3 md:flex">
              <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_52px_72px_64px_52px_130px] gap-x-3">
                <span>Team</span><span>Record</span><span>Score</span><span /><span>Win</span><span>Still to play</span>
              </span>
              <span className="w-[90px] shrink-0">Now</span>
              <span className="w-4 shrink-0" />
            </div>
            {games.map((game) => (
              <LeagueRow
                key={game.matchupId}
                game={game}
                records={view.records}
                open={openKey === game.matchupId}
                onToggle={() => setOpened((prev) => (
                  prev && prev.leagueId === view.league.league_id && prev.matchupId === game.matchupId
                    ? null
                    : { leagueId: view.league.league_id, matchupId: game.matchupId }
                ))}
                openPlayer={openPlayer}
              />
            ))}
          </section>
        </>
      )}
    </div>
  );
}

export default React.memo(GamedayLeagueTab);
