"use client";
// ============================================================
// Projections Hub — v0 (stage 6 of the 2026-11-29 prediction-model plan):
// the model's shadow run next to the consensus and, after the games, the
// real points. Nothing else in the app reads the model yet: the Lineup
// Coach, Gameday and the Simulator still use the consensus (stage 12 adds
// the toggle once the model has earned it).
// ============================================================
//   Players    the chosen week, scored with the league you pick: model,
//              consensus, RotoWire, ESPN; graded weeks add the real points
//              and the retro model. A row opens the stat lines and why;
//              a WR in a week ahead takes a CB shadow call (stage 7,
//              hooks/useShadowCalls.ts, migration 114).
//   Accuracy   the report card over the graded weeks (live weeks = saved
//              before the games; season so far = the retro model).
//   Play-callers  who calls each offense's plays this season, for the user
//              to check and correct (stage 8, hooks/usePlayCallers.ts,
//              migration 115); under Players, each offense's weather,
//              starting QB and play-caller as the model read them.
// Data: hooks/useProjectionsHub.ts (migrations 111–113, written by the
// projection-snapshots and projection-model crons).
// ============================================================
import { useMemo, useState } from "react";
import { DEFAULT_SCORING } from "../lib/helpers/scoring";
import type { SleeperLeague, SleeperPlayer } from "../lib/types";
import type { DashboardLeagueEntry } from "./Dashboard/TeamSummaryGrid";
import { hubSeason, useProjectionsHub, weekFinished } from "../hooks/useProjectionsHub";
import { useShadowCalls } from "../hooks/useShadowCalls";
import PlayersTable from "./projectionsHub/PlayersTable";
import AccuracyPanel from "./projectionsHub/AccuracyPanel";
import PlayCallersPanel from "./projectionsHub/PlayCallersPanel";
import GameContextList from "./projectionsHub/GameContextList";

interface ProjectionsHubProps {
  leagues: SleeperLeague[];
  allLeagueData: DashboardLeagueEntry[];
  players: Record<string, SleeperPlayer>;
  onOpenPlayer: (id: string) => void;
}

const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "–");
const KIND_LABEL: Record<string, string> = { routine: "morning save", pre_kickoff: "pre-kickoff save", retro: "retro" };

export default function ProjectionsHub({ leagues, allLeagueData, players, onOpenPlayer }: ProjectionsHubProps) {
  const season = useMemo(() => hubSeason(), []);
  const names = useMemo(() => new Map(Object.entries(players).map(([id, p]) => [id, p.full_name || `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim()])), [players]);
  const { index, indexError, week, setWeek, weekData, loadingWeek, weekError, loadReasons, reload } = useProjectionsHub(season, names);
  const shadowCalls = useShadowCalls(season, week);
  const shadows = useMemo(() => ({ calls: shadowCalls.calls, missing: shadowCalls.missing, cornersFor: shadowCalls.cornersFor, save: shadowCalls.save, clear: shadowCalls.clear }),
    [shadowCalls.calls, shadowCalls.missing, shadowCalls.cornersFor, shadowCalls.save, shadowCalls.clear]);
  const [tab, setTab] = useState<"PLAYERS" | "ACCURACY" | "CALLERS">("PLAYERS");
  const [scoringId, setScoringId] = useState("default");
  const [showOut, setShowOut] = useState(false);

  const scoring = scoringId === "default" ? DEFAULT_SCORING : leagues.find((l) => l.league_id === scoringId)?.scoring_settings ?? DEFAULT_SCORING;
  const myPlayers = useMemo(() => {
    const out = new Set<string>();
    for (const e of allLeagueData) {
      if (scoringId !== "default" && e.leagueId !== scoringId) continue;
      for (const id of e.roster?.players ?? []) out.add(id);
    }
    return out;
  }, [allLeagueData, scoringId]);

  const weeks = useMemo(() => [...new Set((index?.games ?? []).map((g) => g.week))].sort((a, b) => a - b), [index]);
  const weekNote = (w: number) => {
    if (!index) return "";
    if (index.grades.some((g) => g.week === w) && weekFinished(index.games, w)) {
      return index.runs.some((r) => r.week === w && r.kind !== "retro") ? "graded, live" : "graded";
    }
    return index.runs.some((r) => r.week === w && r.kind !== "retro") ? "model saved" : weekFinished(index.games, w) ? "played" : "";
  };

  const run = weekData?.run ?? null;
  const ruledOut = run?.inputs.ruledOut ?? [];

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-4">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 px-4 py-3">
        <h2 className="text-lg font-semibold text-white">Projections Hub</h2>
        <p className="text-xs text-slate-400 mt-0.5">
          The model&apos;s shadow run: its projection for every QB, RB, WR and TE next to the app&apos;s consensus and, after the games, the real points.
          The Lineup Coach, Gameday and the Simulator still use the consensus.
        </p>
      </div>

      {indexError && (
        <div className="rounded-xl border border-red-900/60 bg-red-950/30 px-3 py-2 text-sm text-red-300 flex items-center gap-3">
          Couldn&apos;t read the projections: {indexError}
          <button onClick={reload} className="text-xs underline">Try again</button>
        </div>
      )}
      {index?.migrationMissing && (
        <div className="rounded-xl border border-amber-900/60 bg-amber-950/30 px-3 py-2 text-sm text-amber-300">
          Migration 113 isn&apos;t applied yet, so the model has saved nothing. Run supabase/migrations/113_projection_model.sql in the Supabase SQL editor; the cron starts saving within the hour.
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <select value={week ?? ""} onChange={(e) => setWeek(Number(e.target.value))} aria-label="Week"
          className="bg-slate-800 border border-slate-700 text-sm text-white rounded-lg px-2 py-1 focus:outline-none focus:border-blue-500">
          {weeks.map((w) => <option key={w} value={w}>Week {w}{weekNote(w) ? ` · ${weekNote(w)}` : ""}</option>)}
        </select>
        <select value={scoringId} onChange={(e) => setScoringId(e.target.value)} aria-label="Scoring"
          className="bg-slate-800 border border-slate-700 text-sm text-white rounded-lg px-2 py-1 focus:outline-none focus:border-blue-500 max-w-[16rem]">
          <option value="default">PPR, TE +0.5 (default)</option>
          {leagues.map((l) => <option key={l.league_id} value={l.league_id}>{l.name}</option>)}
        </select>
        <div className="flex rounded-lg overflow-hidden border border-slate-700 ml-auto" role="tablist">
          {([["PLAYERS", "Players"], ["ACCURACY", "Accuracy"], ["CALLERS", "Play-callers"]] as const).map(([id, text]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
              className={`px-3 py-1 text-sm ${tab === id ? "bg-slate-700 text-white" : "bg-slate-900 text-slate-400 hover:text-white"}`}>{text}</button>
          ))}
        </div>
      </div>

      {tab === "PLAYERS" && (
        <>
          {weekData && (
            <div className="text-xs text-slate-400 space-y-0.5">
              {weekData.mode === "finished" ? (
                <p>Each source&apos;s last save before each player&apos;s kickoff, next to his real points (Sleeper&apos;s stat line, corrections included).</p>
              ) : run ? (
                <p>
                  Model: {KIND_LABEL[run.kind] ?? run.kind} of {when(run.taken_at)} · {run.inputs.teamGames ?? "–"} offenses
                  {run.inputs.vegasTeams != null ? ` · Vegas line on ${run.inputs.vegasTeams}` : ""}
                  {run.inputs.pffRead != null ? ` · PFF read ${(100 * run.inputs.pffRead).toFixed(0)}% of earlier games` : ""}
                  {run.inputs.pffBehindTeams?.length ? ` · targets split without routes for ${run.inputs.pffBehindTeams.join(", ")}` : ""}
                  {weekData.outsideTakenAt ? ` · outside sources saved ${when(weekData.outsideTakenAt)}` : ""}
                </p>
              ) : (
                <p>The model hasn&apos;t saved this week yet{weekData.outsideTakenAt ? `; outside sources saved ${when(weekData.outsideTakenAt)}` : ""}.</p>
              )}
            </div>
          )}
          {weekError && <p className="text-sm text-red-400">Couldn&apos;t read week {week}: {weekError}</p>}
          {loadingWeek && !weekData && <div className="h-64 rounded-2xl bg-slate-800/30 animate-pulse" />}
          {weekData && (
            <div className={loadingWeek ? "opacity-60 transition-opacity" : ""}>
              <PlayersTable data={weekData} scoring={scoring} myPlayers={myPlayers} onOpenPlayer={onOpenPlayer} loadReasons={loadReasons} shadows={shadows} />
            </div>
          )}
          {weekData?.mode === "ahead" && run && <GameContextList run={run} />}
          {weekData?.mode === "ahead" && ruledOut.length > 0 && (
            <div className="rounded-xl border border-slate-800 bg-slate-900/40">
              <button onClick={() => setShowOut((v) => !v)} aria-expanded={showOut} className="w-full text-left px-3 py-2 text-xs text-slate-300">
                {showOut ? "▾" : "▸"} Not projected to play ({ruledOut.length})
              </button>
              {showOut && (
                <ul className="px-3 pb-3 grid sm:grid-cols-2 gap-x-6 gap-y-0.5 text-xs text-slate-400">
                  {ruledOut.map((r) => <li key={`${r.team}|${r.id}`}>{r.name ?? r.id} <span className="text-slate-600">({r.pos}, {r.team})</span> — {r.why}</li>)}
                </ul>
              )}
            </div>
          )}
        </>
      )}

      {tab === "ACCURACY" && index && <AccuracyPanel season={season} grades={index.grades} week={week} />}
      {tab === "CALLERS" && <PlayCallersPanel season={season} week={week} />}
    </div>
  );
}
