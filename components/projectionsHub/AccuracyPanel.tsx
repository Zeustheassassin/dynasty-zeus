"use client";
// ============================================================
// How close each source came (Projections Hub; v0 stage 6, the full report
// card stage 11): the report card (lib/projections/reportCard.ts) over the
// graded weeks the cron built (projection_week_grades), PPR with the TE
// bonus like every report card. Season so far grades the retro model
// (every week has it); live weeks add the model as saved before the games,
// the shadow run's honest number.
// Stage 11 adds: tiers and rookies vs veterans, the model's ranges graded
// (under the bust line / over the boom line / under the median; spikes and
// duds said vs happened, from the ranges saved with each line), calibration
// buckets, the week-by-week misses, and "model + your calls" against the
// model on the players a call changed.
// ============================================================
import { useMemo, useState } from "react";
import { REPORT_POSITIONS, tierLabel, type GradeSlice, type ReportCard } from "../../lib/projections/reportCard";
import { accuracyCard, calledGradedWeeks, callsGrade, liveGradedWeeks, sourcesInAllWeeks, weeklyMae, type WeekGrade } from "../../lib/projections/hubRows";
import { GRADED_SOURCES } from "../../lib/projections/weekFinals";

type Scope = "season" | "live" | "week";
type Pool = "top200" | "all" | "deep";
type Split = "tiers" | "cohort";

const MAIN = ["model", "model_calls", "model_alone", "model_retro", "sleeper", "blend"] as const;
const POOL_LABEL: Record<Pool, string> = { top200: "Top 200 a week", all: "Everyone who played", deep: "Past the top 200" };
const fmt = (x: number | null | undefined, d = 2) => (x == null || !Number.isFinite(x) ? "–" : x.toFixed(d));
const pct = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? "–" : `${(100 * x).toFixed(1)}%`);

function slicesFor(card: ReportCard, pool: Pool): Array<{ label: string; slice: GradeSlice }> {
  const group = pool === "all" ? null : pool;
  const pick = (position: string | null) => card.slices.find((s) => s.group === group && s.position === position && !s.tier && !s.cohort && s.season == null);
  return [{ label: "All", slice: pick(null) }, ...REPORT_POSITIONS.map((p) => ({ label: p, slice: pick(p) }))]
    .filter((x): x is { label: string; slice: GradeSlice } => x.slice != null);
}

const sourceTone = (id: string) => (id === "model_calls" ? "text-violet-300" : id.startsWith("model") ? "text-sky-300" : "text-slate-200");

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
                <td className={`px-3 py-1.5 ${sourceTone(src.id)}`}>{src.label}</td>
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

/** Slices as rows (tiers, rookies / veterans), sources as columns: average miss. */
function SliceTable({ card, split }: { card: ReportCard; split: Split }) {
  const rows = split === "tiers"
    ? card.slices.filter((s) => s.tier && s.season == null && !s.cohort).map((s) => ({ label: `${s.position} ${tierLabel(s.tier!)}`, s }))
    : card.slices.filter((s) => s.cohort && s.season == null).map((s) => ({ label: `${s.cohort === "rookies" ? "Rookies" : "Veterans"}${s.position ? `, ${s.position}` : ""} (top 200)`, s }));
  if (rows.length === 0) return <p className="text-xs text-slate-500">{split === "cohort" ? "No rookie flags on these weeks." : "Nothing graded."}</p>;
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-800">
      <table className="w-full text-xs">
        <thead className="bg-slate-900/80 text-slate-400">
          <tr>
            <th className="text-left font-medium px-3 py-1.5">{split === "tiers" ? "Tier (rank by the sources' average projection that week)" : "Group"}</th>
            <th className="text-right font-medium px-2 py-1.5">Player-weeks</th>
            {card.sources.map((s) => <th key={s.id} className="text-right font-medium px-2 py-1.5">{s.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ label, s }) => {
            const best = Math.min(...card.sources.map((src) => s.grades[src.id]?.mae ?? Infinity));
            return (
              <tr key={label} className="border-t border-slate-800">
                <td className="px-3 py-1 text-slate-300">{label}</td>
                <td className="text-right px-2 py-1 tabular-nums text-slate-500">{s.n}</td>
                {card.sources.map((src) => (
                  <td key={src.id} className={`text-right px-2 py-1 tabular-nums ${s.grades[src.id]?.mae === best ? "text-emerald-400 font-semibold" : "text-slate-300"}`}>{fmt(s.grades[src.id]?.mae)}</td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The model's ranges graded by position (the sources with saved ranges). */
function RangeTable({ card, pool }: { card: ReportCard; pool: Pool }) {
  const ranged = card.sources.filter((s) => slicesFor(card, pool)[0]?.slice.grades[s.id]?.range);
  if (ranged.length === 0) return <p className="text-xs text-slate-500">No saved ranges on these weeks yet (they start with the saves after migration 117).</p>;
  const slices = slicesFor(card, pool);
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-800">
      <table className="w-full text-xs">
        <thead className="bg-slate-900/80 text-slate-400">
          <tr>
            <th className="text-left font-medium px-3 py-1.5">Source · players</th>
            <th className="text-right font-medium px-2 py-1.5">Graded</th>
            <th className="text-right font-medium px-2 py-1.5" title="Want 20%">Under bust</th>
            <th className="text-right font-medium px-2 py-1.5" title="Want 50%">Under median</th>
            <th className="text-right font-medium px-2 py-1.5" title="Want 20%">Over boom</th>
            <th className="text-right font-medium px-2 py-1.5" title="Average spike chance said / share that spiked">Spikes said / happened</th>
            <th className="text-right font-medium px-2 py-1.5" title="Average dud chance said / share that dudded (rated when projected 8+)">Duds said / happened</th>
          </tr>
        </thead>
        <tbody>
          {ranged.flatMap((src) => slices.map(({ label, slice }) => {
            const g = slice.grades[src.id];
            if (!g?.range) return null;
            const off = (x: number, want: number) => (Math.abs(x - want) > 0.04 ? "text-amber-300" : "text-slate-200");
            return (
              <tr key={`${src.id}|${label}`} className="border-t border-slate-800">
                <td className={`px-3 py-1 ${sourceTone(src.id)}`}>{src.label} · {label}</td>
                <td className="text-right px-2 py-1 tabular-nums text-slate-500">{g.range.n}</td>
                <td className={`text-right px-2 py-1 tabular-nums ${off(g.range.below, 0.2)}`}>{pct(g.range.below)}</td>
                <td className={`text-right px-2 py-1 tabular-nums ${g.range.belowMedian == null ? "" : off(g.range.belowMedian, 0.5)}`}>{pct(g.range.belowMedian)}</td>
                <td className={`text-right px-2 py-1 tabular-nums ${off(g.range.above, 0.2)}`}>{pct(g.range.above)}</td>
                <td className="text-right px-2 py-1 tabular-nums text-slate-300">{g.spikeDud ? `${pct(g.spikeDud.spikes.said)} / ${pct(g.spikeDud.spikes.happened)}` : "–"}</td>
                <td className="text-right px-2 py-1 tabular-nums text-slate-300">{g.spikeDud?.duds ? `${pct(g.spikeDud.duds.said)} / ${pct(g.spikeDud.duds.happened)}` : "–"}</td>
              </tr>
            );
          }))}
        </tbody>
      </table>
    </div>
  );
}

/** Calibration buckets: average projected vs average real, by projection size (model vs the consensus). */
function CalibrationTable({ card, pool }: { card: ReportCard; pool: Pool }) {
  const all = slicesFor(card, pool)[0]?.slice;
  if (!all) return null;
  const sources = card.sources.filter((s) => s.id === "model" || s.id === "model_retro" || s.id === "blend" || s.id === "sleeper");
  const buckets = [...new Set(sources.flatMap((s) => (all.grades[s.id]?.buckets ?? []).map((b) => b.from)))].sort((a, b) => a - b);
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-800">
      <table className="w-full text-xs">
        <thead className="bg-slate-900/80 text-slate-400">
          <tr>
            <th className="text-left font-medium px-3 py-1.5">Projected</th>
            {sources.map((s) => <th key={s.id} className="text-right font-medium px-2 py-1.5">{s.label}: projected → real (n)</th>)}
          </tr>
        </thead>
        <tbody>
          {buckets.map((from) => (
            <tr key={from} className="border-t border-slate-800">
              <td className="px-3 py-1 text-slate-300">{from}{from >= 24 ? "+" : `–${from + 3}`}</td>
              {sources.map((s) => {
                const b = all.grades[s.id]?.buckets.find((x) => x.from === from);
                const gap = b ? b.meanActual - b.meanProj : 0;
                return (
                  <td key={s.id} className="text-right px-2 py-1 tabular-nums text-slate-300">
                    {b ? <>{b.meanProj.toFixed(1)} → <span className={Math.abs(gap) > 1 ? (gap > 0 ? "text-emerald-400" : "text-rose-300") : ""}>{b.meanActual.toFixed(1)}</span> <span className="text-slate-600">({b.n})</span></> : "–"}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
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
  const [split, setSplit] = useState<Split>("tiers");

  const scoped = scope === "season" ? grades : scope === "live" ? live : thisWeek;
  const withCalls = useMemo(() => calledGradedWeeks(scoped).length > 0, [scoped]);
  const main = useMemo(() => {
    // "Model + your calls" only once a call changed a graded line (else it's the model again).
    const sources = sourcesInAllWeeks(scoped, MAIN.filter((id) => id !== "model_calls" || withCalls));
    return { sources, card: accuracyCard(season, scoped, sources) };
  }, [scoped, season, withCalls]);
  const espn = useMemo(() => {
    const sources = sourcesInAllWeeks(scoped, ["espn", ...MAIN.filter((id) => id !== "model_calls")]);
    return sources.some((s) => s.id === "espn") ? accuracyCard(season, scoped, sources) : null;
  }, [scoped, season]);
  const weekly = useMemo(() => (scope === "week" ? [] : weeklyMae(season, scoped, main.sources)), [scope, season, scoped, main.sources]);
  const calls = useMemo(() => callsGrade(scoped), [scoped]);

  const weeksLabel = (list: readonly WeekGrade[]) => (list.length ? `weeks ${list.map((g) => g.week).join(", ")}` : "none yet");
  const button = (on: boolean) => `px-2.5 py-1 text-xs disabled:opacity-40 ${on ? "bg-slate-700 text-white" : "bg-slate-900 text-slate-400 hover:text-white"}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg overflow-hidden border border-slate-700" role="group" aria-label="Weeks">
          {([["live", `Live weeks (${live.length})`], ["season", `Season so far (${grades.length})`], ["week", week ? `Week ${week}` : "This week"]] as const).map(([id, text]) => (
            <button key={id} onClick={() => setScope(id)} disabled={id === "week" && thisWeek.length === 0} className={button(scope === id)}>{text}</button>
          ))}
        </div>
        <div className="flex rounded-lg overflow-hidden border border-slate-700" role="group" aria-label="Players">
          {(Object.keys(POOL_LABEL) as Pool[]).map((p) => <button key={p} onClick={() => setPool(p)} className={button(pool === p)}>{POOL_LABEL[p]}</button>)}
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

          <section className="space-y-1" aria-label="Ranges">
            <div className="text-xs font-semibold text-slate-400">Ranges: did 1 game in 5 land under the bust line and 1 in 5 over the boom line?</div>
            <RangeTable card={main.card} pool={pool} />
            <p className="text-[11px] text-slate-500">
              Graded from the range saved with each line (default scoring, given he plays; who played only). Amber = more than 4 points off the target share.
              A spike = 1.5× his projection and 15+ points; a dud = under half of it (rated when projected 8+).
            </p>
          </section>

          {calls && (
            <section className="space-y-1" aria-label="Your calls">
              <div className="text-xs font-semibold text-violet-300">Model + your calls</div>
              <p className="text-xs text-slate-300">
                On the {calls.n} player-weeks your calls changed (who played): model alone {fmt(calls.model)} vs with your calls{" "}
                <span className={calls.yours <= calls.model ? "text-emerald-400" : "text-rose-300"}>{fmt(calls.yours)}</span> average miss;
                yours closer {calls.yoursCloser}, the model closer {calls.modelCloser}.
                {calls.plays.right + calls.plays.wrong > 0 ? ` "Plays" calls: ${calls.plays.right} played, ${calls.plays.wrong} didn't.` : ""}
                {calls.sits.right + calls.sits.wrong > 0 ? ` "Sits" calls: ${calls.sits.right} sat, ${calls.sits.wrong} played.` : ""}
              </p>
              <p className="text-[11px] text-slate-500">Teammates a call moved count too (their lines changed). The model&apos;s own line never takes your calls: this is the grade of the calls.</p>
            </section>
          )}

          <section className="space-y-1" aria-label="Splits">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-400">Average miss by</span>
              <div className="flex rounded-lg overflow-hidden border border-slate-700" role="group" aria-label="Split">
                <button onClick={() => setSplit("tiers")} className={button(split === "tiers")}>Depth tier</button>
                <button onClick={() => setSplit("cohort")} className={button(split === "cohort")}>Rookies vs veterans</button>
              </div>
            </div>
            <SliceTable card={main.card} split={split} />
            <p className="text-[11px] text-slate-500">A deep tier&apos;s misses are smaller in points because its players score less: compare sources within a row, not rows.</p>
          </section>

          <section className="space-y-1" aria-label="Calibration">
            <div className="text-xs font-semibold text-slate-400">Calibration: for players projected this much, what did they score?</div>
            <CalibrationTable card={main.card} pool={pool} />
            <p className="text-[11px] text-slate-500">Green = they scored more than projected (too passive there), red = less (too aggressive), past 1 point.</p>
          </section>

          {weekly.length > 1 && (
            <section className="space-y-1" aria-label="Week by week">
              <div className="text-xs font-semibold text-slate-400">Week by week (top 200, average miss)</div>
              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="w-full text-xs">
                  <thead className="bg-slate-900/80 text-slate-400">
                    <tr>
                      <th className="text-left font-medium px-3 py-1.5">Week</th>
                      {main.sources.map((s) => <th key={s.id} className="text-right font-medium px-2 py-1.5">{s.label}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {weekly.map((w) => {
                      const best = Math.min(...main.sources.map((s) => w.mae[s.id] ?? Infinity));
                      return (
                        <tr key={w.week} className="border-t border-slate-800">
                          <td className="px-3 py-1 text-slate-300">{w.week}</td>
                          {main.sources.map((s) => (
                            <td key={s.id} className={`text-right px-2 py-1 tabular-nums ${w.mae[s.id] === best ? "text-emerald-400 font-semibold" : "text-slate-300"}`}>{fmt(w.mae[s.id])}</td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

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
