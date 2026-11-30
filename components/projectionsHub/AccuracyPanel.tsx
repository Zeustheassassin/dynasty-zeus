"use client";
// ============================================================
// How close each source came (Projections Hub v0): the report card
// (lib/projections/reportCard.ts) over the graded weeks the cron built
// (projection_week_grades), PPR with the TE bonus like every report card.
// Season so far grades the retro model (every week has it); live weeks
// add the model as saved before the games, the shadow run's honest number.
// ============================================================
import { useMemo, useState } from "react";
import { REPORT_POSITIONS, type GradeSlice, type ReportCard } from "../../lib/projections/reportCard";
import { accuracyCard, liveGradedWeeks, sourcesInAllWeeks, type WeekGrade } from "../../lib/projections/hubRows";
import { GRADED_SOURCES } from "../../lib/projections/weekFinals";

type Scope = "season" | "live" | "week";
type Pool = "top200" | "all" | "deep";

const MAIN = ["model", "model_alone", "model_retro", "sleeper", "blend"] as const;
const POOL_LABEL: Record<Pool, string> = { top200: "Top 200 a week", all: "Everyone who played", deep: "Past the top 200" };
const fmt = (x: number | null | undefined, d = 2) => (x == null || !Number.isFinite(x) ? "–" : x.toFixed(d));

function slicesFor(card: ReportCard, pool: Pool): Array<{ label: string; slice: GradeSlice }> {
  const group = pool === "all" ? null : pool;
  const pick = (position: string | null) => card.slices.find((s) => s.group === group && s.position === position && !s.tier && !s.cohort && s.season == null);
  return [{ label: "All", slice: pick(null) }, ...REPORT_POSITIONS.map((p) => ({ label: p, slice: pick(p) }))]
    .filter((x): x is { label: string; slice: GradeSlice } => x.slice != null);
}

function CardTable({ card, pool, note }: { card: ReportCard; pool: Pool; note?: string }) {
  const slices = slicesFor(card, pool);
  const all = slices[0]?.slice;
  if (!all) return <p className="text-sm text-slate-500">Nothing graded in this pool yet.</p>;
  const best = (label: string) => {
    const s = slices.find((x) => x.label === label)!.slice;
    return Math.min(...card.sources.map((src) => s.grades[src.id]?.mae ?? Infinity));
  };
  const modelId = card.sources.find((s) => s.id === "model")?.id ?? card.sources.find((s) => s.id === "model_retro")?.id;
  const h2h = all.headToHead.filter((h) => modelId && (h.a === modelId || h.b === modelId) && (h.a === "sleeper" || h.b === "sleeper" || h.a === "blend" || h.b === "blend"));
  const label = (id: string) => card.sources.find((s) => s.id === id)?.label ?? id;

  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-xl border border-slate-800">
        <table className="w-full text-sm">
          <thead className="bg-slate-900/80 text-xs text-slate-400">
            <tr>
              <th className="text-left font-medium px-3 py-2">Source</th>
              {slices.map((s) => <th key={s.label} className="text-right font-medium px-2 py-2" title={`Average miss in points, ${s.slice.n} player-weeks`}>{s.label} MAE</th>)}
              <th className="text-right font-medium px-2 py-2" title="Average projection − real points (> 0 = too high)">Bias</th>
              <th className="text-right font-medium px-2 py-2" title="Real points per projected point (below 1 = too aggressive: big projections come in lower)">Slope</th>
              <th className="text-right font-medium px-2 py-2" title="How well it ordered players within a position each week (Spearman)">Order</th>
            </tr>
          </thead>
          <tbody>
            {card.sources.map((src) => (
              <tr key={src.id} className="border-t border-slate-800">
                <td className={`px-3 py-1.5 ${src.id.startsWith("model") ? "text-sky-300" : "text-slate-200"}`}>{src.label}</td>
                {slices.map((s) => {
                  const g = s.slice.grades[src.id];
                  return (
                    <td key={s.label} className={`text-right px-2 py-1.5 tabular-nums ${g && g.mae === best(s.label) ? "text-emerald-400 font-semibold" : "text-slate-300"}`}>
                      {fmt(g?.mae)}
                    </td>
                  );
                })}
                <td className="text-right px-2 py-1.5 tabular-nums text-slate-300">{fmt(all.grades[src.id]?.bias)}</td>
                <td className="text-right px-2 py-1.5 tabular-nums text-slate-300">{fmt(all.grades[src.id]?.slope)}</td>
                <td className="text-right px-2 py-1.5 tabular-nums text-slate-300">{fmt(all.grades[src.id]?.rankCorr)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500">
        {all.n} player-weeks{slices.length > 1 ? ` (${slices.slice(1).map((s) => `${s.label} ${s.slice.n}`).join(", ")})` : ""}. Green = closest.{note ? ` ${note}` : ""}
      </p>
      {h2h.length > 0 && (
        <ul className="text-xs text-slate-400 space-y-0.5">
          {h2h.map((h) => {
            const modelFirst = h.a === modelId;
            const won = modelFirst ? h.aWon : 1 - h.aWon;
            const other = modelFirst ? h.b : h.a;
            return (
              <li key={`${h.a}|${h.b}`}>
                Start/sit: {label(modelId!)} won <span className={won >= 0.5 ? "text-emerald-400" : "text-red-400"}>{(100 * won).toFixed(1)}%</span> of
                the {h.pairs.toLocaleString()} calls it split with {label(other)} (two players within {card.band} points, ordered differently).
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

interface AccuracyPanelProps {
  season: number;
  grades: readonly WeekGrade[];
  week: number | null;
}

export default function AccuracyPanel({ season, grades, week }: AccuracyPanelProps) {
  const live = useMemo(() => liveGradedWeeks(grades), [grades]);
  const thisWeek = useMemo(() => grades.filter((g) => g.week === week), [grades, week]);
  const [scope, setScope] = useState<Scope>(live.length > 0 ? "live" : "season");
  const [pool, setPool] = useState<Pool>("top200");

  const scoped = scope === "season" ? grades : scope === "live" ? live : thisWeek;
  const main = useMemo(() => {
    const sources = sourcesInAllWeeks(scoped, MAIN);
    return { sources, card: accuracyCard(season, scoped, sources) };
  }, [scoped, season]);
  const espn = useMemo(() => {
    const sources = sourcesInAllWeeks(scoped, ["espn", ...MAIN]);
    return sources.some((s) => s.id === "espn") ? accuracyCard(season, scoped, sources) : null;
  }, [scoped, season]);

  const weeksLabel = (list: readonly WeekGrade[]) => (list.length ? `weeks ${list.map((g) => g.week).join(", ")}` : "none yet");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg overflow-hidden border border-slate-700" role="group" aria-label="Weeks">
          {([["live", `Live weeks (${live.length})`], ["season", `Season so far (${grades.length})`], ["week", week ? `Week ${week}` : "This week"]] as const).map(([id, text]) => (
            <button key={id} onClick={() => setScope(id)} disabled={id === "week" && thisWeek.length === 0}
              className={`px-2.5 py-1 text-xs disabled:opacity-40 ${scope === id ? "bg-slate-700 text-white" : "bg-slate-900 text-slate-400 hover:text-white"}`}>{text}</button>
          ))}
        </div>
        <div className="flex rounded-lg overflow-hidden border border-slate-700" role="group" aria-label="Players">
          {(Object.keys(POOL_LABEL) as Pool[]).map((p) => (
            <button key={p} onClick={() => setPool(p)}
              className={`px-2.5 py-1 text-xs ${pool === p ? "bg-slate-700 text-white" : "bg-slate-900 text-slate-400 hover:text-white"}`}>{POOL_LABEL[p]}</button>
          ))}
        </div>
      </div>

      <p className="text-xs text-slate-500">
        {scope === "live" ? `Weeks the model was saved before the games (${weeksLabel(live)}): the shadow run's honest test.`
          : scope === "season" ? `Every graded week (${weeksLabel(grades)}). The live model has only the weeks since the shadow run began, so the season grades the retro model.`
            : `Week ${week} only.`}
        {" "}Points: PPR, TE +0.5, like every report card (the Players tab scores with the league you pick).
      </p>

      {scope === "live" && live.length === 0 ? (
        <p className="text-sm text-slate-400">No live week graded yet: the first is the week the cron first saved before kickoff, graded the Tuesday after (when Sleeper&apos;s stat lines land).</p>
      ) : main.card ? (
        <>
          <CardTable card={main.card} pool={pool}
            note={main.sources.some((s) => s.id === "model_retro") ? `${GRADED_SOURCES.model_retro.label} = run after the week from the games before it, knowing who played (the backtest's version).` : undefined} />
          {espn && (
            <div className="space-y-1">
              <div className="text-xs font-semibold text-slate-400">ESPN, on the players it lists (~600 most owned)</div>
              <CardTable card={espn} pool={pool} />
            </div>
          )}
        </>
      ) : (
        <p className="text-sm text-slate-400">Nothing graded yet.</p>
      )}
    </div>
  );
}
