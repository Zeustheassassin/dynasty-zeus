"use client";
// ============================================================
// Draft → History → Saved startups (startup draft plan S8, 2026-12-10).
// ============================================================
// Every startup the app saved on its own (hooks/useAutoStartupSnapshots.ts):
// its report on the board as it stood when it was drafted
// (lib/helpers/startupReport.ts), and, a season on, the blend graded against
// the model's side and FantasyCalc's (lib/helpers/startupGrade.ts).
//
// The list is the whole account's, not the selected league's alone: a year on
// the league has a new Sleeper id, and a league since left is not in the app.
// The selected league's startup is the one opened first.
//
// The grade reads two things from today: FantasyCalc's values as the league
// prices them now (the league's own values when the app still lists it, else
// FantasyCalc's plain values, and it says so) and, once the startup's season is
// over, Sleeper's season totals scored in the lineup and scoring saved with the
// startup (one call a season, only when a grade is opened).
// ============================================================
import { useMemo, useState } from "react";
import { useAuth } from "../../lib/AuthContext";
import { useLeague } from "../../lib/LeagueContext";
import { usePlayers } from "../../lib/PlayersContext";
import { useValues } from "../../lib/ValuesContext";
import { currentLeagueId } from "../../lib/leagueChain";
import { STARTUP_MODEL_SHARE } from "../../lib/helpers/startupPool";
import {
  LATER_KEEP, SEASON_SHARE, seasonIsOver, seasonRead, startupGrade,
  type GradedPlayer, type GradedTeam, type GradeSide, type StartupGrade,
} from "../../lib/helpers/startupGrade";
import { startupReport } from "../../lib/helpers/startupReport";
import { snapshotReportInput, startupSnapshotName, type StartupSnapshotData, type StartupSnapshotRow } from "../../lib/helpers/startupSnapshot";
import type { SleeperNFLState } from "../../lib/types";
import { useLeagueChainIndex } from "../../hooks/useLeagueChain";
import { useSavedStartup, useSavedStartupList, useSeasonStats } from "../../hooks/useSavedStartups";
import { Chip } from "../LeagueHub/page/Bars";
import DataTable, { type Column } from "../ui/DataTable";
import EmptyState from "../ui/EmptyState";
import Segmented from "../ui/Segmented";
import { posColor } from "./shared";
import StartupReport from "./StartupReport";

type View = "report" | "grade";

const fmt = (v: number) => Math.round(v).toLocaleString();
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v)).toLocaleString()}`;
const tone = (v: number) => (v > 0 ? "text-good" : v < 0 ? "text-bad" : "text-ink-2");
const dayFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
const day = (iso: string | null | undefined) => (iso ? dayFmt.format(new Date(iso)) : "");
const pct = (v: number) => `${Math.round(v * 100)}%`;

const SIDE_LABEL: Record<GradeSide, string> = { blend: "The blend", model: "Your model", market: "FantasyCalc" };

function MoverList({ title, players, empty }: { title: string; players: GradedPlayer[]; empty: string }) {
  return (
    <section aria-label={title} className="rounded-[14px] border border-line bg-card p-4">
      <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">{title}</h3>
      {players.length === 0 ? <p className="text-[13px] text-ink-3">{empty}</p> : (
        <ul className="space-y-1 text-[13px]">
          {players.map((p) => (
            <li key={p.key} className="flex items-center gap-2">
              <span className={`w-7 shrink-0 text-[12px] ${posColor[p.pos] || "text-ink-3"}`}>{p.pos}</span>
              <span className="min-w-0 truncate font-medium text-ink">{p.name}</span>
              <span className="hidden shrink-0 text-[12px] text-ink-3 sm:inline">
                {p.nearer === "even" ? "" : `${p.nearer === "model" ? "your model" : "FantasyCalc"} nearer`}
              </span>
              <span className="ml-auto shrink-0 tabular-nums text-ink-2">{fmt(p.blend)} → {fmt(p.outcome)}</span>
              <span className={`w-16 shrink-0 text-right tabular-nums ${tone(p.outcome - p.blend)}`}>{signed(p.outcome - p.blend)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The blend against each side, a season on. */
export function StartupGradeView({ grade, saved, teamName, plainValues }: {
  grade: StartupGrade; saved: Pick<StartupSnapshotData, "season" | "modelShare" | "myRosterIds" | "boardAt">;
  teamName: (rosterId: number) => string;
  /** Today's values are FantasyCalc's own, not this league's (the app no longer lists the league). */
  plainValues: boolean;
}) {
  const mine = useMemo(() => new Set(saved.myRosterIds), [saved.myRosterIds]);
  const teamColumns = useMemo((): Column<GradedTeam>[] => [
    {
      id: "team", label: "Team", align: "left", firstDir: "asc", sortValue: (t) => teamName(t.rosterId),
      render: (t) => (
        <span className="flex min-w-0 max-w-[12rem] items-center gap-2 sm:max-w-[18rem]">
          <span className="w-6 shrink-0 text-right text-[12px] text-ink-3">{t.rank}</span>
          <span className="min-w-0 truncate font-medium text-ink">{teamName(t.rosterId)}</span>
          {mine.has(t.rosterId) && <Chip tone="gold">You</Chip>}
        </span>
      ),
    },
    {
      id: "outcome", label: "Turned into", sortValue: (t) => t.outcome,
      note: "What the players the team drafted turned into, added up. Rookie picks taken as kickers are left out: the rookie each became isn't traced.",
      render: (t) => <span className="font-semibold text-ink">{fmt(t.outcome)}</span>,
    },
    {
      id: "then", label: "Blend at the draft", sortValue: (t) => t.then,
      render: (t) => <span className="text-ink-2">{fmt(t.then)}</span>,
    },
    {
      id: "change", label: "Change", sortValue: (t) => t.outcome - t.then,
      render: (t) => <span className={tone(t.outcome - t.then)}>{signed(t.outcome - t.then)}</span>,
    },
    { id: "players", label: "Players", core: false, sortValue: (t) => t.players, render: (t) => <span className="text-ink-2">{t.players}</span> },
  ], [teamName, mine]);

  const season = grade.basis === "season";
  return (
    <div className="space-y-4">
      <p className="text-[13px] text-ink-2">
        {season
          ? `What each player turned into: what he scored in ${saved.season} (points above a replacement starter in this league's lineup and scoring, given ${pct(SEASON_SHARE)} of the board's value) plus ${pct(LATER_KEEP)} of FantasyCalc's value for him today. The number each side had for him on ${day(saved.boardAt)} is read against that.`
          : `The ${saved.season} season isn't over, so this is an early look and not the grade: each side's number on ${day(saved.boardAt)} against FantasyCalc's value today alone. A player's season will count once it has been played.`}
        {plainValues ? " The app no longer lists this league, so today's values are FantasyCalc's own, not priced in its scoring." : ""}
      </p>
      <ol className="grid gap-3 sm:grid-cols-3">
        {(["blend", "model", "market"] as const).map((side) => (
          <li key={side} className="min-w-0 rounded-[14px] border border-line bg-card p-4">
            <div className="flex items-center justify-between gap-2 text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">
              <span>{SIDE_LABEL[side]}</span>
              {grade.best === side && <Chip tone="good">Closest</Chip>}
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-[22px] font-semibold tabular-nums text-ink">{fmt(grade.sides[side].miss)}</span>
              <span className="text-[12px] text-ink-3">off a player</span>
            </div>
            <p className="mt-1 text-[12px] tabular-nums text-ink-2">
              Order agreement {grade.sides[side].rank != null ? grade.sides[side].rank!.toFixed(2) : "—"}
            </p>
          </li>
        ))}
      </ol>
      <p className="text-[13px] text-ink-2">
        {grade.bestShare != null
          ? <>The share of your model that would have been closest: <span className="font-semibold text-ink">{pct(grade.bestShare)}</span>{grade.bestMiss != null ? ` (off ${fmt(grade.bestMiss)} a player)` : ""}. The blend used {pct(saved.modelShare ?? STARTUP_MODEL_SHARE)}. </>
          : null}
        Over {grade.players} players both sides had a number for, your model&apos;s was nearer on {grade.nearer.model} and FantasyCalc&apos;s on {grade.nearer.market}.
        {" "}One startup is one draw of a few hundred players, most of them in every one of your startups that year: read it with the others before changing the share.
      </p>
      <DataTable
        id="startup-grade-teams"
        label="What each team's draft turned into"
        columns={teamColumns}
        rows={grade.teams}
        rowKey={(t) => String(t.rosterId)}
        isMine={(t) => mine.has(t.rosterId)}
        sortedNote="Sorted by what the draft turned into"
        emptyText="No team's players can be read."
      />
      <div className="grid gap-3 md:grid-cols-2">
        <MoverList title="Gained the most on the blend" players={grade.risers} empty="Nobody gained." />
        <MoverList title="Lost the most on the blend" players={grade.fallers} empty="Nobody lost." />
      </div>
    </div>
  );
}

function SavedStartup({ row, data, nflState }: { row: StartupSnapshotRow; data: StartupSnapshotData; nflState: SleeperNFLState | null }) {
  const players = usePlayers();
  const chain = useLeagueChainIndex();
  const { valuesByLeague, rawFcValues } = useValues();
  const [view, setView] = useState<View>("report");

  const report = useMemo(() => startupReport(snapshotReportInput(data)), [data]);
  const names = useMemo(() => new Map(data.teamNames.map((t) => [t.rosterId, t.name])), [data]);
  const teamName = useMemo(() => (rid: number) => names.get(rid) ?? `Team ${rid}`, [names]);

  // Today's values: the league's own when the app still lists it (under this id or its newer season's), else FantasyCalc's plain ones.
  const leagueNow = valuesByLeague[currentLeagueId(chain, data.leagueId)]?.dynasty ?? valuesByLeague[data.leagueId]?.dynasty ?? null;
  const now = leagueNow ?? rawFcValues;
  const over = seasonIsOver(data.season, nflState);
  const season = useSeasonStats(view === "grade" && over ? data.season : null);
  const seasonValues = useMemo(() => (season.stats && season.status === "ready"
    ? seasonRead({ stats: season.stats, posOf: (id) => players[id]?.position, scoring: data.scoring, rosterPositions: data.rosterPositions, teams: data.teams })
    : null), [season, players, data]);
  const grade = useMemo(
    () => (view === "grade" && season.status !== "loading" ? startupGrade({ rows: data.rows, picks: data.picks, modelShare: data.modelShare, now, season: seasonValues }) : null),
    [view, season.status, data, now, seasonValues],
  );

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h3 className="text-[15px] font-semibold text-ink">{startupSnapshotName(data)}</h3>
          <Segmented label="Saved startup view" value={view} onChange={setView}
            options={[{ id: "report" as const, label: "Report" }, { id: "grade" as const, label: "A season on" }]} />
        </div>
        <p className="text-[13px] text-ink-3">
          {data.kind === "kickers" ? "Kicker picks" : "Rookies"} · {data.teams} teams · {data.picks.length} picks
          {data.status === "done" ? (data.finishedAt ? ` · finished ${day(data.finishedAt)}` : "") : " · still under way when last saved"}
          {" · "}board as it stood {day(row.board_at || data.boardAt)}
          {data.sources.modelRunAt ? ` (the model's save of ${day(data.sources.modelRunAt)})` : ""}
        </p>
      </div>
      {view === "report" && <StartupReport report={report} kickers={data.kind === "kickers"} done={data.status === "done"} tableId="saved" />}
      {view === "grade" && (
        season.status === "loading" ? <div role="status" aria-label="Reading the season" className="h-40 animate-pulse rounded-[14px] bg-card" />
          : grade ? (
            <>
              {over && season.status === "failed" && (
                <div role="alert" className="rounded-[14px] border border-gold/50 px-4 py-3 text-[13px] text-gold">
                  The {data.season} season&apos;s totals couldn&apos;t be read from Sleeper, so this is on today&apos;s values alone. Open it again in a minute.
                </div>
              )}
              <StartupGradeView grade={grade} saved={data} teamName={teamName} plainValues={!leagueNow} />
            </>
          ) : (
            <EmptyState>
              {Object.keys(now).length === 0
                ? "Today's values haven't loaded yet. Try again in a moment."
                : "Too few of this board's players have both a model value and a FantasyCalc value to grade."}
            </EmptyState>
          )
      )}
    </div>
  );
}

export default function SavedStartups({ nflState }: { nflState: SleeperNFLState | null }) {
  const { supabaseUser } = useAuth();
  const { selectedLeague } = useLeague();
  const chain = useLeagueChainIndex();
  const userId = supabaseUser?.id ?? null;
  const { rows, status } = useSavedStartupList(userId);
  const [picked, setPicked] = useState<string | null>(null);

  // The selected league's startup first (a saved row carries the league's id of that season).
  const preferred = useMemo(
    () => rows.find((r) => selectedLeague && currentLeagueId(chain, String(r.league_id)) === selectedLeague.league_id) ?? rows[0] ?? null,
    [rows, selectedLeague, chain],
  );
  const active = rows.find((r) => r.id === picked) ?? preferred;
  const opened = useSavedStartup(userId, active?.id ?? null);

  if (!supabaseUser) return <EmptyState>Sign in to see your saved startups.</EmptyState>;
  if (status === "loading") return <div role="status" aria-label="Loading saved startups" className="h-40 animate-pulse rounded-[14px] bg-card" />;
  if (status === "missing") {
    return <EmptyState>Saved startups need migration 137 (supabase/migrations/137_startup_snapshots.sql). Until it runs, no startup is saved.</EmptyState>;
  }
  if (status === "failed") return <EmptyState>Your saved startups couldn&apos;t be read. Try again in a minute.</EmptyState>;
  if (rows.length === 0 || !active) {
    return (
      <EmptyState>
        No startup saved yet. Each startup you are in is saved here on its own the first time the app sees it under way (outside Weeks 1–17):
        the board it was drafted on, then its picks.
      </EmptyState>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Saved startups">
        {rows.map((r) => (
          <button key={r.id} type="button" onClick={() => setPicked(r.id)} aria-pressed={active.id === r.id}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${active.id === r.id ? "bg-selected text-white ring-1 ring-line-strong" : "bg-card text-ink-3 hover:bg-raised hover:text-white"}`}>
            {r.league_name || "League"} {r.season}{r.status === "live" ? " · under way" : ""}
          </button>
        ))}
      </div>
      {opened.status === "loading" ? <div role="status" aria-label="Loading the startup" className="h-64 animate-pulse rounded-[14px] bg-card" />
        : opened.data ? <SavedStartup key={active.id} row={active} data={opened.data} nflState={nflState} />
          : <EmptyState>This saved startup couldn&apos;t be read.</EmptyState>}
    </div>
  );
}
