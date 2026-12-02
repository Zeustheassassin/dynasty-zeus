"use client";
// ============================================================
// The player page (Projections Hub v1, stage 11 of the 2026-11-29
// prediction-model plan): one player's week ahead (every source's line, his
// range, the model's reasons, your call), his season graded week by week
// (the model as saved before the games, else the retro run; the consensus;
// RotoWire; ESPN; real points) with a chart, his role game by game (snaps,
// routes, target and carry shares) next to the role the model projects
// this week, and the calls you made on him.
// ============================================================
import { Bar, CartesianGrid, ComposedChart, Line, Tooltip, XAxis, YAxis } from "recharts";
import { ChartCard, ChartLegend, ChartTooltip, chartAxisProps, chartGridProps, chartTickStyle } from "../charts/ChartCard";
import { CHART_CATEGORICAL, CHART_CHROME } from "../../lib/chartTheme";
import { POS_BADGE } from "../../lib/uiTheme";
import { columnMiss, playerWeekRows, projectedShares, type HubPlayer } from "../../lib/projections/hubRows";
import { isReportPosition, type ReportPosition } from "../../lib/projections/reportCard";
import { callBadge, callFromRow } from "../../lib/projections/playerCalls";
import type { PlayerRange } from "../../lib/projections/gameSim";
import { usePlayerSeason } from "../../hooks/usePlayerSeason";
import type { WeekData } from "../../hooks/useProjectionsHub";
import type { ShadowCallsApi } from "./ShadowCallControl";
import type { ProjectionCallsApi } from "../../hooks/useProjectionCalls";
import PlayerDetail from "./PlayerDetail";
import type { Teammate } from "./PlayerCallControl";

interface Props {
  season: number;
  sleeperId: string;
  /** The Sleeper directory entry (name, team, position) when the hub has no row for him. */
  directory: { name: string; team: string | null; pos: string | null };
  scoring: Record<string, number>;
  scoringLabel: string;
  /** The hub's chosen week (his line there, when he has one). */
  weekData: WeekData | null;
  range: PlayerRange | null;
  loadReasons: (week: number, sleeperId: string) => Promise<{ reasons: string[]; takenAt: string } | null>;
  shadows?: ShadowCallsApi;
  calls?: { api: ProjectionCallsApi; gsis: string; teammates: Teammate[]; latestSaveAt: string | null; roster?: Array<{ sleeperId: string; name: string }> };
  onBack: () => void;
  onOpenProfile: (id: string) => void;
}

const fmt = (x: number | null | undefined, d = 1) => (x == null || !Number.isFinite(x) ? "–" : x.toFixed(d));
const pct = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? "–" : `${Math.round(x * 100)}%`);

const MODEL_COLOR = CHART_CATEGORICAL[0];
const CONSENSUS_COLOR = CHART_CATEGORICAL[1];
const ACTUAL_COLOR = CHART_CHROME.textMuted;

export default function PlayerPage({ season, sleeperId, directory, scoring, scoringLabel, weekData, range, loadReasons, shadows, calls, onBack, onOpenProfile }: Props) {
  const current: HubPlayer | null = weekData?.players.find((p) => p.sleeperId === sleeperId) ?? null;
  const gsis = current?.gsis ?? calls?.gsis ?? null;
  const { data, error, loading } = usePlayerSeason(season, sleeperId, gsis);
  const pos: ReportPosition | null = current?.pos ?? (isReportPosition(directory.pos) ? directory.pos : null);
  const name = current?.name ?? directory.name;

  // A dozen weeks: cheap enough to rebuild on each render.
  const rows = data && pos ? playerWeekRows(data.finalsByWeek, data.actuals, pos, scoring) : [];
  const misses = {
    model: columnMiss(rows, (r) => r.model), blend: columnMiss(rows, (r) => r.points.blend), sleeper: columnMiss(rows, (r) => r.points.sleeper),
  };
  const showYours = rows.some((r) => r.points.model_calls != null && r.points.model_calls !== r.points.model);
  const chartData = rows.map((r) => ({
    week: `Wk ${r.week}`, Actual: r.played ? r.points.actual ?? 0 : null,
    Model: r.model, Consensus: r.points.blend ?? null,
  }));
  const shares = current && weekData?.mode === "ahead" ? projectedShares(weekData.players, current) : null;
  const callByWeek = new Map((data?.calls ?? []).map((c) => [c.week, c]));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={onBack} className="text-xs text-blue-400 hover:text-blue-300">← Back to players</button>
        {pos && <span className={`text-[12px] font-bold px-1.5 py-0.5 rounded ${POS_BADGE[pos] ?? ""}`}>{pos}</span>}
        <h3 className="text-base font-semibold text-white">{name}</h3>
        <span className="text-xs text-slate-400">{current?.team ?? directory.team ?? "FA"}</span>
        <button onClick={() => onOpenProfile(sleeperId)} className="text-xs text-slate-400 hover:text-white underline">Sleeper profile</button>
        <span className="text-xs text-slate-500 ml-auto">Points: {scoringLabel}</span>
      </div>

      {current && weekData && (
        <section aria-label={`Week ${weekData.week}`} className="rounded-xl border border-slate-800 overflow-hidden">
          <div className="px-3 py-2 bg-slate-900/80 text-xs text-slate-300 flex flex-wrap gap-x-4 gap-y-1">
            <span className="font-semibold text-white">Week {weekData.week}{current.opponent ? ` v ${current.opponent}` : ""}</span>
            {current.pPlay != null && current.pPlay < 0.995 && <span>plays {pct(current.pPlay)} of the time like this</span>}
            {shares?.tgt != null && <span>projected target share {pct(shares.tgt)}</span>}
            {shares?.carry != null && <span>projected carry share {pct(shares.carry)}</span>}
            {current.tier != null && <span>depth tier {current.tier === 0 ? "off the chart" : current.tier}</span>}
          </div>
          <PlayerDetail player={current} week={weekData.week} scoring={scoring} loadReasons={loadReasons} range={range}
            shadows={weekData.mode === "ahead" ? shadows : undefined} calls={weekData.mode === "ahead" ? calls : undefined} />
        </section>
      )}

      {error && <p className="text-sm text-red-400">Couldn&apos;t read his season: {error}</p>}
      {loading && !data && <div className="h-48 rounded-2xl bg-slate-800/30 animate-pulse" />}

      {rows.length > 0 && (
        <>
          <ChartCard title={`${name}: projected vs real, ${season}`} height={220}
            subtitle="Bars = his real points (weeks he played). Model = the save before his kickoff where there is one, else the retro run (after the week, from the games before it)."
            legend={<ChartLegend items={[{ label: "Real points", color: ACTUAL_COLOR }, { label: "Model", color: MODEL_COLOR }, { label: "Consensus", color: CONSENSUS_COLOR }]} />}>
            <ComposedChart data={chartData} margin={{ top: 4, right: 8, left: -16, bottom: 0 }}>
              <CartesianGrid {...chartGridProps} />
              <XAxis dataKey="week" {...chartAxisProps} tick={chartTickStyle} />
              <YAxis {...chartAxisProps} tick={chartTickStyle} allowDecimals={false} />
              <Tooltip content={ChartTooltip} cursor={{ fill: CHART_CHROME.border }} />
              <Bar dataKey="Actual" name="Real points" fill={ACTUAL_COLOR} radius={[4, 4, 0, 0]} maxBarSize={28} />
              <Line dataKey="Model" stroke={MODEL_COLOR} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: CHART_CHROME.surface, fill: MODEL_COLOR }} connectNulls />
              <Line dataKey="Consensus" stroke={CONSENSUS_COLOR} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: CHART_CHROME.surface, fill: CONSENSUS_COLOR }} connectNulls />
            </ComposedChart>
          </ChartCard>

          <section aria-label="Season, week by week" className="space-y-1">
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-sm">
                <thead className="bg-slate-900/80 text-xs text-slate-400">
                  <tr>
                    <th className="text-left font-medium px-3 py-2">Week</th>
                    <th className="text-right font-medium px-2 py-2">Real</th>
                    <th className="text-right font-medium px-2 py-2" title="The model's save before his kickoff (live), else the retro run (r)">Model</th>
                    {showYours && <th className="text-right font-medium px-2 py-2" title="The model + your calls">Yours</th>}
                    <th className="text-right font-medium px-2 py-2">Consensus</th>
                    <th className="text-right font-medium px-2 py-2 hidden sm:table-cell">RotoWire</th>
                    <th className="text-right font-medium px-2 py-2 hidden sm:table-cell">ESPN</th>
                    <th className="text-left font-medium px-2 py-2">Your call</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const call = callByWeek.get(r.week);
                    const c = call ? callFromRow(call) : null;
                    const closer = r.played && r.model != null && r.points.blend != null && r.points.actual != null
                      ? Math.abs(r.model - r.points.actual) < Math.abs(r.points.blend - r.points.actual) ? "model" : "consensus" : null;
                    return (
                      <tr key={r.week} className="border-t border-slate-800">
                        <td className="px-3 py-1.5 text-slate-300">{r.week}{r.team ? <span className="text-slate-600 text-xs"> {r.team}</span> : null}</td>
                        <td className="text-right px-2 py-1.5 tabular-nums text-white font-semibold">{r.played ? fmt(r.points.actual) : <span className="text-slate-500 font-normal text-xs">didn&apos;t play</span>}</td>
                        <td className={`text-right px-2 py-1.5 tabular-nums ${closer === "model" ? "text-sky-300 font-semibold" : "text-sky-300/80"}`}>
                          {fmt(r.model)}{r.model != null && !r.live ? <span className="text-slate-500 text-[12px]"> r</span> : null}
                        </td>
                        {showYours && <td className="text-right px-2 py-1.5 tabular-nums text-violet-300">{r.points.model_calls != null && r.points.model_calls !== r.points.model ? fmt(r.points.model_calls) : ""}</td>}
                        <td className={`text-right px-2 py-1.5 tabular-nums ${closer === "consensus" ? "text-slate-100 font-semibold" : "text-slate-400"}`}>{fmt(r.points.blend)}</td>
                        <td className="text-right px-2 py-1.5 tabular-nums text-slate-400 hidden sm:table-cell">{fmt(r.points.sleeper)}</td>
                        <td className="text-right px-2 py-1.5 tabular-nums text-slate-400 hidden sm:table-cell">{fmt(r.points.espn)}</td>
                        <td className="px-2 py-1.5 text-xs text-violet-200" title={call?.note ?? undefined}>{c ? callBadge(c) : ""}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-slate-500">
              Average miss in the weeks he played: model {misses.model ? `${misses.model.mae.toFixed(2)} (${misses.model.n} wks)` : "–"} · consensus{" "}
              {misses.blend ? `${misses.blend.mae.toFixed(2)} (${misses.blend.n})` : "–"} · RotoWire {misses.sleeper ? `${misses.sleeper.mae.toFixed(2)} (${misses.sleeper.n})` : "–"}.
              Bold = closer that week. r = retro (no save before his kickoff that week). One player&apos;s weeks are a small sample: the Accuracy tab grades everyone.
            </p>
          </section>
        </>
      )}
      {data && rows.length === 0 && <p className="text-sm text-slate-500">No graded weeks for him this season yet.</p>}

      {data && data.role.length > 0 && (
        <section aria-label="Role, game by game" className="space-y-1">
          <div className="text-xs font-semibold text-slate-400">Role, game by game</div>
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-xs">
              <thead className="bg-slate-900/80 text-slate-400">
                <tr>
                  <th className="text-left font-medium px-3 py-1.5">Week</th>
                  <th className="text-right font-medium px-2 py-1.5" title="Share of the offense's snaps">Snaps</th>
                  <th className="text-right font-medium px-2 py-1.5" title="PFF routes run ÷ the team's dropbacks">Routes</th>
                  <th className="text-right font-medium px-2 py-1.5" title="His share of the team's targets">Tgt share</th>
                  <th className="text-right font-medium px-2 py-1.5">Targets</th>
                  <th className="text-right font-medium px-2 py-1.5" title="His share of the team's designed runs">Carry share</th>
                  <th className="text-right font-medium px-2 py-1.5" title="Designed runs (scrambles and kneels aside)">Carries</th>
                </tr>
              </thead>
              <tbody>
                {data.role.map((g) => (
                  <tr key={g.week} className="border-t border-slate-800 text-slate-300">
                    <td className="px-3 py-1">{g.week}<span className="text-slate-600"> {g.opponent ? `v ${g.opponent}` : ""}</span></td>
                    <td className="text-right px-2 py-1 tabular-nums">{pct(g.snapPct)}</td>
                    <td className="text-right px-2 py-1 tabular-nums">{pct(g.routeShare)}</td>
                    <td className="text-right px-2 py-1 tabular-nums">{pct(g.tgtShare)}</td>
                    <td className="text-right px-2 py-1 tabular-nums">{g.targets || "–"}</td>
                    <td className="text-right px-2 py-1 tabular-nums">{pct(g.carryShare)}</td>
                    <td className="text-right px-2 py-1 tabular-nums">{g.carries || "–"}</td>
                  </tr>
                ))}
                {shares && (shares.tgt != null || shares.carry != null) && (
                  <tr className="border-t border-slate-700 text-sky-300">
                    <td className="px-3 py-1">Wk {weekData!.week} (model)</td>
                    <td className="text-right px-2 py-1">–</td>
                    <td className="text-right px-2 py-1">–</td>
                    <td className="text-right px-2 py-1 tabular-nums">{pct(shares.tgt)}</td>
                    <td className="text-right px-2 py-1 tabular-nums">{fmt(current?.lines.model?.stats.rec_tgt)}</td>
                    <td className="text-right px-2 py-1 tabular-nums">{pct(shares.carry)}</td>
                    <td className="text-right px-2 py-1 tabular-nums">{fmt(current?.lines.model?.stats.rush_att)}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="text-[12px] text-slate-500">
            The model&apos;s row = his share of what it gives the players it lists for his team this week (× his chance to play); the reasons above say how it got there.
            Routes come from PFF once it has read the game.
          </p>
        </section>
      )}

      {data && data.calls.length > 0 && (
        <section aria-label="Your calls on him" className="space-y-1">
          <div className="text-xs font-semibold text-slate-400">Your calls on him</div>
          <ul className="text-xs text-slate-300 space-y-0.5">
            {data.calls.map((c) => {
              const call = callFromRow(c);
              return <li key={c.week}>Week {c.week}: <span className="text-violet-200">{call ? callBadge(call) : "–"}</span>{c.note ? <span className="text-slate-500"> ({c.note})</span> : null}</li>;
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
