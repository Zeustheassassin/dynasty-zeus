"use client";
import Tabs from "./ui/Tabs";
// ============================================================
// Projections Hub — v0 (stage 6 of the 2026-11-29 prediction-model plan):
// the model's shadow run next to the consensus and, after the games, the
// real points. Stage 12: the Lineup Coach, the Overview dot / To-Do and
// Gameday read the consensus or the model (one toggle app-wide, shown here
// too; useLineupProjections); since stage 13 the Simulator follows it too.
// ============================================================
//   Players    the chosen week, scored with the league you pick: model,
//              consensus, RotoWire, ESPN; graded weeks add the real points
//              and the retro model. A row opens the stat lines and why;
//              a WR in a week ahead takes a CB shadow call (stage 7,
//              hooks/useShadowCalls.ts, migration 114).
//   Accuracy   the report card over the graded weeks (live weeks = saved
//              before the games; season so far = the retro model).
//   Face-off   (follow-up F2, 2026-12-04) each finished week in each of the
//              user's leagues: the model's best lineup against the
//              consensus's from the same roster, real points, and every
//              call they split (FaceoffPanel.tsx, hooks/useFaceoff.ts,
//              migration 132).
//   Outliers   (2026-12-09) the players the model and the consensus are
//              furthest apart on: the week picked, the weeks left, and once
//              a week is final who was closer, with the season's tally for
//              the February refit (OutliersPanel.tsx,
//              lib/projections/outliers.ts; no table of its own).
//   Play-callers  who calls each offense's plays this season, for the user
//              to check and correct (stage 8, hooks/usePlayCallers.ts,
//              migration 115); under Players, each offense's weather,
//              starting QB and play-caller as the model read them.
// Stage 14: Rest of season (every game still ahead, the fantasy-playoff
// weeks, schedule strength, finish odds: RestOfSeasonPanel.tsx), Next season
// (per-game line, expected games, the fitted age curves:
// NextSeasonPanel.tsx), both from the cron's morning save (hooks/
// useOutlook.ts, migration 120); and the Reception Perception import
// (ReceptionPerceptionPanel.tsx, migration 119).
// Stage 11 (Hub v1): the user's calls on players (plays / sits, a
// teammate's role, more / less work; hooks/useProjectionCalls.ts, migration
// 118) with badges and the "Yours" line; the player page (his week, season
// graded week by week, role game by game; PlayerPage.tsx); the full report
// card (ranges, tiers, rookies, calibration, your calls); the rules popout
// (every number the model runs on, ModelRulesDialog.tsx).
// Data: hooks/useProjectionsHub.ts (migrations 111–113, written by the
// projection-snapshots and projection-model crons).
// Site revamp R10 (2026-12-03): a tab of Players (components/DataHub.tsx),
// otherwise unchanged; the scoring picker follows the league picked in the
// sidebar (a pick here holds until the sidebar's league changes).
// R16: the new look (the header and the pickers), and the tab is remembered
// for the visit. What each tab does is unchanged (the user, P: "don't want to
// retire anything here").
// ============================================================
import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Button from "./ui/Button";
import { useVisitTab } from "../lib/hooks/useVisitTab";
import { DEFAULT_SCORING } from "../lib/helpers/scoring";
import type { SleeperLeague, SleeperPlayer } from "../lib/types";
import type { DashboardLeagueEntry } from "../lib/types";
import { hubSeason, useProjectionsHub, weekFinished } from "../hooks/useProjectionsHub";
import { useShadowCalls } from "../hooks/useShadowCalls";
import { useProjectionCalls } from "../hooks/useProjectionCalls";
import { hubRanges } from "../lib/projections/hubRows";
import { BROWSER_SIMS, RANGES_MODEL } from "../lib/projections/rangesModel";
import type { Teammate } from "./projectionsHub/PlayerCallControl";
import PlayerPage from "./projectionsHub/PlayerPage";
import PlayersTable from "./projectionsHub/PlayersTable";
import AccuracyPanel from "./projectionsHub/AccuracyPanel";
import PlayCallersPanel from "./projectionsHub/PlayCallersPanel";
import GameContextList from "./projectionsHub/GameContextList";
import ProjectionSourceToggle from "./shared/ProjectionSourceToggle";
import type { LineupProjections } from "../app/hooks/useLineupProjections";
import { useNextSeason, useRestOfSeason } from "../hooks/useOutlook";
import { useFaceoff } from "../hooks/useFaceoff";

// The rules popout reads every shipped model file (~70 KB): loaded only when opened.
const ModelRulesDialog = dynamic(() => import("./projectionsHub/ModelRulesDialog"), { ssr: false });
// Stage 14's tabs, each loaded when first opened (the season simulation, the next-season model's age curves, the CSV parser).
const tabSkeleton = () => <div className="h-64 animate-pulse rounded-[14px] bg-card" />;
const RestOfSeasonPanel = dynamic(() => import("./projectionsHub/RestOfSeasonPanel"), { ssr: false, loading: tabSkeleton });
const NextSeasonPanel = dynamic(() => import("./projectionsHub/NextSeasonPanel"), { ssr: false, loading: tabSkeleton });
const ReceptionPerceptionPanel = dynamic(() => import("./projectionsHub/ReceptionPerceptionPanel"), { ssr: false, loading: tabSkeleton });
const FaceoffPanel = dynamic(() => import("./projectionsHub/FaceoffPanel"), { ssr: false, loading: tabSkeleton });
const OutliersPanel = dynamic(() => import("./projectionsHub/OutliersPanel"), { ssr: false, loading: tabSkeleton });

type HubTab = "PLAYERS" | "ROS" | "NEXT" | "ACCURACY" | "FACEOFF" | "OUTLIERS" | "CALLERS" | "RP";
const TABS: readonly (readonly [HubTab, string])[] = [
  ["PLAYERS", "Players"], ["ROS", "Rest of season"], ["NEXT", "Next season"], ["ACCURACY", "Accuracy"], ["FACEOFF", "Face-off"], ["OUTLIERS", "Outliers"],
  ["CALLERS", "Play-callers"], ["RP", "Reception Perception"],
];
const TAB_IDS: readonly HubTab[] = TABS.map(([id]) => id);
/** Tabs that read the week picked at the top. */
const WEEK_TABS: readonly HubTab[] = ["PLAYERS", "ACCURACY", "OUTLIERS", "CALLERS"];
/** Tabs with one scoring of their own (no scoring picker). */
const FIXED_SCORING_TABS: readonly HubTab[] = ["RP", "CALLERS", "FACEOFF", "OUTLIERS"];
/** The week and scoring pickers: the site's field style. */
const PICKER = "h-11 rounded-[9px] border border-line-strong bg-ground px-2.5 text-[13px] text-ink focus:border-ink-3 focus:outline-none sm:h-8";

interface ProjectionsHubProps {
  leagues: SleeperLeague[];
  allLeagueData: DashboardLeagueEntry[];
  players: Record<string, SleeperPlayer>;
  /** The league picked in the sidebar (null: All leagues): the scoring picker follows it (site revamp R10). */
  selectedLeagueId?: string | null;
  /** His page asked for from his player card ("Projections page"; site revamp R10). */
  pageRequest?: { id: string } | null;
  /** Told once a request is open, so coming back to the hub later doesn't reopen it. */
  onPageRequestTaken?: () => void;
  /** Stage 12: the lineup tools' projections (the same toggle as the Lineup Coach and Gameday). */
  lineupProjections?: LineupProjections;
}

const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "–");
const KIND_LABEL: Record<string, string> = { routine: "morning save", pre_kickoff: "pre-kickoff save", retro: "retro", manual: "run you asked for", calls: "save after a call" };

export default function ProjectionsHub({ leagues, allLeagueData, players, selectedLeagueId = null, pageRequest = null, onPageRequestTaken, lineupProjections }: ProjectionsHubProps) {
  const season = useMemo(() => hubSeason(), []);
  const names = useMemo(() => new Map(Object.entries(players).map(([id, p]) => [id, p.full_name || `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim()])), [players]);
  const { index, indexError, week, setWeek, weekData, loadingWeek, weekError, loadReasons, reload, runNow, runState } = useProjectionsHub(season, names);
  const shadowCalls = useShadowCalls(season, week);
  const shadows = useMemo(() => ({ calls: shadowCalls.calls, missing: shadowCalls.missing, cornersFor: shadowCalls.cornersFor, save: shadowCalls.save, clear: shadowCalls.clear }),
    [shadowCalls.calls, shadowCalls.missing, shadowCalls.cornersFor, shadowCalls.save, shadowCalls.clear]);
  // Remembered for the visit (site revamp R16).
  const [tab, setTab] = useVisitTab<HubTab>({ row: "projections" }, TAB_IDS, "PLAYERS");
  // Read the first time its tab opens, then kept (a tab remembered from earlier in the visit is open from the start).
  const [opened, setOpened] = useState<ReadonlySet<HubTab>>(() => new Set([tab]));
  // The Outliers tab compares the same save with Sleeper's lines over the weeks left.
  const restOfSeason = useRestOfSeason(season, opened.has("ROS") || opened.has("OUTLIERS"));
  const nextSeason = useNextSeason(season, opened.has("NEXT"));
  const faceoff = useFaceoff(season, opened.has("FACEOFF"));
  // The scoring follows the sidebar's league; a pick here is kept until that league changes.
  const followed = selectedLeagueId && leagues.some((l) => l.league_id === selectedLeagueId) ? selectedLeagueId : "default";
  const [scoringPick, setScoringPick] = useState<{ under: string; id: string } | null>(null);
  const scoringId = scoringPick && scoringPick.under === followed ? scoringPick.id : followed;
  const setScoringId = (id: string) => setScoringPick({ under: followed, id });
  const [showOut, setShowOut] = useState(false);
  const [pageFor, setPageFor] = useState<string | null>(pageRequest?.id ?? null);
  // A request that arrives while the hub is open (search, say) opens that page too. One there when the hub opens is
  // taken here too unless the tab is already Players (a tab remembered from earlier in the visit gives way to it).
  const [takenRequest, setTakenRequest] = useState(tab === "PLAYERS" ? pageRequest : null);
  if (pageRequest && pageRequest !== takenRequest) {
    setTakenRequest(pageRequest);
    setTab("PLAYERS");
    setPageFor(pageRequest.id);
  }
  useEffect(() => { if (pageRequest) onPageRequestTaken?.(); }, [pageRequest, onPageRequestTaken]);
  // Every name in the hub opens the player's page (the old profile panel retired in the site revamp's R3).
  const openPage = useCallback((id: string) => { setTab("PLAYERS"); setPageFor(id); }, [setTab]);
  const [rulesOpen, setRulesOpen] = useState(false);
  const playerCalls = useProjectionCalls(season, week);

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
  // The graded weeks whose games are all final: what the Outliers tab grades and tallies.
  const finishedGrades = useMemo(() => (index ? index.grades.filter((g) => weekFinished(index.games, g.week)) : []), [index]);
  const weekNote = (w: number) => {
    if (!index) return "";
    if (index.grades.some((g) => g.week === w) && weekFinished(index.games, w)) {
      return index.runs.some((r) => r.week === w && r.kind !== "retro") ? "graded, live" : "graded";
    }
    return index.runs.some((r) => r.week === w && r.kind !== "retro") ? "model saved" : weekFinished(index.games, w) ? "played" : "";
  };

  const run = weekData?.run ?? null;
  // Who the model has out, each team from its covering save (not the latest save alone: it lists only the games still ahead).
  const ruledOut = useMemo(() => weekData?.ruledOut ?? [], [weekData]);
  const scoringLabel = scoringId === "default" ? "PPR, TE +0.5" : leagues.find((l) => l.league_id === scoringId)?.name ?? "league";
  // Weeks ahead: every game simulated with this scoring (about half a second a week, once per week and scoring).
  const ranges = useMemo(() => (weekData && weekData.mode === "ahead" ? hubRanges(RANGES_MODEL, weekData.players, scoring, BROWSER_SIMS) : null), [weekData, scoring]);
  // Role calls can name a teammate off the week's list (a season-ending injury): his position on his team in Sleeper.
  const rosterOf = useMemo(() => (team: string | null, pos: string, except: string) => (team == null ? [] : Object.entries(players)
    .filter(([id, p]) => id !== except && p.team === team && p.position === pos)
    .map(([id, p]) => ({ sleeperId: id, name: p.full_name || `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || id }))), [players]);
  const callsCtx = useMemo(() => ({ api: playerCalls, ruledOut, latestSaveAt: run?.taken_at ?? null, rosterOf }), [playerCalls, ruledOut, run, rosterOf]);

  // The player page's call control: his id and his teammates at his position (the model's rows and who it has out).
  const pagePlayer = pageFor ? weekData?.players.find((p) => p.sleeperId === pageFor) ?? null : null;
  const pageGsis = pagePlayer?.gsis ?? ruledOut.find((r) => r.sleeperId === pageFor)?.id ?? null;
  const pageTeammates: Teammate[] = pagePlayer ? [
    ...ruledOut.filter((r) => r.team === pagePlayer.team && r.pos === pagePlayer.pos && r.id !== pageGsis).map((r) => ({ gsis: r.id, name: r.name ?? r.id, out: true })),
    ...(weekData?.players ?? []).filter((q) => q.team === pagePlayer.team && q.pos === pagePlayer.pos && q.gsis && q.gsis !== pageGsis && q.lines.model)
      .map((q) => ({ gsis: q.gsis!, name: q.name })),
  ] : [];
  const pageDirectory = pageFor ? players[pageFor] : undefined;

  return (
    <div className="space-y-4">
      <div className="rounded-[14px] border border-line bg-card px-4 py-3.5">
        <div className="flex items-center gap-3">
          <h2 className="text-[16px] font-semibold text-ink">Projections</h2>
          <Button variant="secondary" size="sm" className="ml-auto" onClick={() => setRulesOpen(true)}>Model rules</Button>
        </div>
        <p className="mt-1 text-[13px] text-ink-3">
          The model&apos;s projection for every QB, RB, WR and TE next to the app&apos;s consensus and, after the games, the real points.
          The Lineup Coach, Gameday and the Simulator use the {lineupProjections?.active === "model" ? "model with your calls" : "consensus"}, picked below.
        </p>
        {lineupProjections?.enabled && <div className="mt-2"><ProjectionSourceToggle lp={lineupProjections} /></div>}
      </div>

      {indexError && (
        <div className="flex items-center gap-3 rounded-[14px] border border-bad/50 bg-card px-4 py-2.5 text-[13px] text-ink-2" role="alert">
          Couldn&apos;t read the projections: {indexError}
          <Button variant="secondary" size="sm" onClick={reload}>Try again</Button>
        </div>
      )}
      {index?.migrationMissing && (
        <div className="rounded-[14px] border border-gold/50 bg-card px-4 py-2.5 text-[13px] text-ink-2">
          Migration 113 isn&apos;t applied yet, so the model has saved nothing. Run supabase/migrations/113_projection_model.sql in the Supabase SQL editor; the cron starts saving within the hour.
        </div>
      )}

      <Tabs
        label="Projections"
        active={tab}
        onSelect={(id) => { setTab(id); setPageFor(null); setOpened((s) => (s.has(id) ? s : new Set([...s, id]))); }}
        tabs={TABS.map(([id, text]) => ({ id, label: text }))}
      />
      <div className="flex flex-wrap items-center gap-2">
        {WEEK_TABS.includes(tab) && (
          <select value={week ?? ""} onChange={(e) => setWeek(Number(e.target.value))} aria-label="Week" className={PICKER}>
            {weeks.map((w) => <option key={w} value={w}>Week {w}{weekNote(w) ? ` · ${weekNote(w)}` : ""}</option>)}
          </select>
        )}
        {!FIXED_SCORING_TABS.includes(tab) && (
          <select value={scoringId} onChange={(e) => setScoringId(e.target.value)} aria-label="Scoring" className={`${PICKER} max-w-[16rem]`}>
            <option value="default">PPR, TE +0.5 (default)</option>
            {leagues.map((l) => <option key={l.league_id} value={l.league_id}>{l.name}</option>)}
          </select>
        )}
      </div>

      {tab === "PLAYERS" && pageFor && (
        <PlayerPage season={season} sleeperId={pageFor} scoring={scoring} scoringLabel={scoringLabel} weekData={weekData}
          directory={{ name: names.get(pageFor) ?? pageFor, team: pageDirectory?.team ?? null, pos: pageDirectory?.position ?? null }}
          range={ranges?.get(pageFor) ?? null} loadReasons={loadReasons} shadows={shadows}
          calls={pageGsis && weekData?.mode === "ahead" && pagePlayer ? {
            api: playerCalls, gsis: pageGsis, teammates: pageTeammates, latestSaveAt: run?.taken_at ?? null, roster: rosterOf(pagePlayer.team, pagePlayer.pos, pagePlayer.sleeperId),
          } : undefined}
          onBack={() => setPageFor(null)} />
      )}

      {tab === "PLAYERS" && !pageFor && (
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
                  {Array.isArray(run.inputs.liveReport) && run.inputs.liveReport.length > 0
                    ? ` · ${run.inputs.liveReport.length} game status${run.inputs.liveReport.length === 1 ? "" : "es"} read from ESPN ahead of the injury report` : ""}
                  {weekData.outsideTakenAt ? ` · outside sources saved ${when(weekData.outsideTakenAt)}` : ""}
                </p>
              ) : (
                <p>The model hasn&apos;t saved this week yet{weekData.outsideTakenAt ? `; outside sources saved ${when(weekData.outsideTakenAt)}` : ""}.</p>
              )}
              {weekData.mode === "ahead" && (
                <div className="flex flex-wrap items-center gap-2 pt-1.5">
                  <Button variant="secondary" size="sm" onClick={runNow} disabled={runState.running} aria-busy={runState.running}>
                    {runState.running ? "Running the model…" : "Run the model now"}
                  </Button>
                  <span className={runState.failed ? "text-red-400" : "text-ink-3"} role="status">
                    {runState.running ? "About 20 seconds: it reads who is hurt and who is out right now."
                      : runState.note ?? "It also runs by itself every morning and before each kickoff. Run it after a day's injury news to see it sooner."}
                  </span>
                </div>
              )}
            </div>
          )}
          {weekError && <p className="text-sm text-red-400">Couldn&apos;t read week {week}: {weekError}</p>}
          {loadingWeek && !weekData && <div className="h-64 animate-pulse rounded-[14px] bg-card" />}
          {weekData && (
            <div className={loadingWeek ? "opacity-60 transition-opacity" : ""}>
              <PlayersTable data={weekData} scoring={scoring} myPlayers={myPlayers} onOpenPlayer={openPage} loadReasons={loadReasons} shadows={shadows}
                calls={callsCtx} onOpenPage={setPageFor} ranges={ranges} />
            </div>
          )}
          {weekData?.mode === "ahead" && run && <GameContextList run={run} />}
          {weekData?.mode === "ahead" && ruledOut.length > 0 && (
            <div className="rounded-[14px] border border-line bg-card">
              <button onClick={() => setShowOut((v) => !v)} aria-expanded={showOut} className="w-full px-4 py-2.5 text-left text-[13px] text-ink-2 hover:text-white">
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

      {tab === "ROS" && <RestOfSeasonPanel data={restOfSeason} scoring={scoring} scoringLabel={scoringLabel} myPlayers={myPlayers} onOpenPlayer={openPage} />}
      {tab === "NEXT" && <NextSeasonPanel data={nextSeason} season={season} scoring={scoring} scoringLabel={scoringLabel} myPlayers={myPlayers} onOpenPlayer={openPage} />}
      {tab === "RP" && <ReceptionPerceptionPanel season={season} players={players} onOpenPlayer={openPage} />}
      {tab === "ACCURACY" && index && <AccuracyPanel season={season} grades={index.grades} week={week} />}
      {tab === "FACEOFF" && <FaceoffPanel data={faceoff} selectedLeagueId={selectedLeagueId} onOpenPlayer={openPage} />}
      {tab === "OUTLIERS" && (
        <OutliersPanel season={season} week={week} weekData={weekData} grades={finishedGrades} restOfSeason={restOfSeason} names={names} myPlayers={myPlayers}
          onOpenPlayer={openPage} onPickWeek={setWeek} />
      )}
      {tab === "CALLERS" && <PlayCallersPanel season={season} week={week} />}
      {rulesOpen && <ModelRulesDialog onClose={() => setRulesOpen(false)} />}
    </div>
  );
}
