"use client";
// ============================================================
// Value over time on the player card (competitor sweep W3, 2026-12-12): his
// FantasyCalc value each day it was saved (player_value_history, the daily
// cron), on the card's own scale. The saved value is FantasyCalc's own
// 12-team Superflex number; in a league it is put in that league's format by
// today's ratio of his league value to FantasyCalc's (leagueAdjustRatio), so
// the line ends at the card's Dynasty number and every move keeps its size
// in percent. A last point for today is added before the morning's row is
// saved. Under it: the move over 30 and 90 days, the high and the low.
// ============================================================
import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { TooltipContentProps } from "recharts";
import type { NameType, ValueType } from "recharts/types/component/DefaultTooltipContent";
import { usePlayerValueHistory } from "../../hooks/usePlayerValueHistory";
import { chartSeries, highLow, historySpanDays, isoDaysAgo, leagueAdjustRatio, valueMove, type ChartPoint, type ValueMove } from "../../lib/helpers/valueHistory";
import { CHART_CATEGORICAL, CHART_CHROME, CHART_FONT_STYLE } from "../../lib/chartTheme";
import { chartAxisProps, chartGridProps, chartTickStyle } from "../charts/ChartCard";

const LINE = CHART_CATEGORICAL[0];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string, year = false): string => {
  const [y, m, d] = iso.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}${year ? `, ${y}` : ""}`;
};
const num = (v: number) => Math.round(v).toLocaleString("en-US");

type Span = "1M" | "3M" | "1Y" | "ALL";
const SPANS: readonly { id: Span; label: string; days: number | null }[] = [
  { id: "1M", label: "30 days", days: 30 },
  { id: "3M", label: "90 days", days: 90 },
  { id: "1Y", label: "1 year", days: 365 },
  { id: "ALL", label: "All", days: null },
];

function Tip({ active, payload }: TooltipContentProps<ValueType, NameType>) {
  const p = active ? (payload?.[0]?.payload as ChartPoint | undefined) : undefined;
  if (!p) return null;
  return (
    <div className="rounded-lg px-2.5 py-1.5 text-xs shadow-2xl" style={{ background: CHART_CHROME.tooltipBg, border: `1px solid ${CHART_CHROME.tooltipBorder}`, ...CHART_FONT_STYLE }}>
      <div style={{ color: CHART_CHROME.textSecondary }}>{p.now ? "Now" : day(p.date, true)}</div>
      <div className="font-semibold tabular-nums" style={{ color: CHART_CHROME.textPrimary }}>{num(p.value)}</div>
    </div>
  );
}

function Move({ label, move }: { label: string; move: ValueMove | null }) {
  if (!move) return null;
  const up = move.pct > 0;
  const pct = Math.round(Math.abs(move.pct) * 100);
  return (
    <span title={`${num(move.from)} on ${day(move.fromDate, true)} → ${num(move.to)}${move.toDate ? ` on ${day(move.toDate, true)}` : ""}`}>
      <span className="text-ink-3">{label}</span>{" "}
      <span className={`font-semibold tabular-nums ${move.flat ? "text-ink-2" : up ? "text-good" : "text-bad"}`}>
        {pct === 0 ? "0%" : `${up ? "▲" : "▼"} ${pct}%`}
      </span>
    </span>
  );
}

export default function ValueOverTime({ playerId, value, generic, leagueName }: {
  playerId: string;
  /** His value on the card (the league's format, or FantasyCalc's own with no league). */
  value: number | null | undefined;
  /** FantasyCalc's own value of him today, the saved history's scale. */
  generic: number | null | undefined;
  leagueName: string | null;
}) {
  const ids = useMemo(() => [playerId], [playerId]);
  const { historyByPlayer, loadingHistory, failed } = usePlayerValueHistory(ids);
  const history = useMemo(() => historyByPlayer[playerId] ?? [], [historyByPlayer, playerId]);
  const ratio = value != null && value > 0 && generic != null && generic > 0 ? leagueAdjustRatio(value, generic) : 1;

  const full = useMemo(() => chartSeries(history, { ratio, nowValue: value ?? null }), [history, ratio, value]);
  const spanDays = historySpanDays(full);
  const offered = SPANS.filter((s) => s.days == null || spanDays > s.days);
  const [picked, setPicked] = useState<Span | null>(null);
  const span = picked != null && offered.some((s) => s.id === picked) ? picked : spanDays > 400 ? "1Y" : "ALL";
  const days = SPANS.find((s) => s.id === span)?.days ?? null;
  const points = useMemo(() => (days == null ? full : full.filter((p) => p.date >= isoDaysAgo(days))), [full, days]);
  const hl = highLow(points);
  const m30 = valueMove(full, 30);
  const m90 = valueMove(full, 90);

  if (loadingHistory) return <p className="text-ink-3">Reading his value history…</p>;
  if (failed) return <p className="text-ink-3">Couldn&apos;t read his value history.</p>;
  if (full.length < 2) return <p className="text-ink-3">No saved history for him (FantasyCalc doesn&apos;t list him, or he is new to its list).</p>;

  const first = history[0]?.date;
  return (
    <>
      {offered.length > 1 && (
        <div role="group" aria-label="How far back" className="flex flex-wrap gap-1">
          {offered.map((s) => (
            <button key={s.id} type="button" aria-pressed={span === s.id} onClick={() => setPicked(s.id)}
              className={`h-7 rounded-full border px-2.5 text-[12px] font-medium transition ${span === s.id ? "border-gold text-gold" : "border-line-strong text-ink-2 hover:text-ink"}`}>
              {s.label}
            </button>
          ))}
        </div>
      )}
      <div className="h-[150px]" role="img" aria-label={`His value from ${day(points[0].date, true)} (${num(points[0].value)}) to ${points[points.length - 1].now ? "now" : day(points[points.length - 1].date, true)} (${num(points[points.length - 1].value)})${hl ? `; high ${num(hl.high.value)}, low ${num(hl.low.value)}` : ""}.`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 6, right: 6, left: -6, bottom: 0 }}>
            <CartesianGrid {...chartGridProps} />
            <XAxis dataKey="date" {...chartAxisProps} tick={chartTickStyle} tickFormatter={(d: string) => day(d)} minTickGap={28} />
            <YAxis {...chartAxisProps} tick={chartTickStyle} width={44} domain={["auto", "auto"]}
              tickFormatter={(v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(Math.round(v)))} />
            <Tooltip content={Tip} cursor={{ stroke: CHART_CHROME.axis }} />
            <Line dataKey="value" stroke={LINE} strokeWidth={2} isAnimationActive={false}
              dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: CHART_CHROME.surface, fill: LINE }} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="flex flex-wrap gap-x-3 gap-y-0.5">
        <Move label="30 days" move={m30} />
        <Move label="90 days" move={m90} />
        {hl && <span><span className="text-ink-3">High</span> <span className="tabular-nums text-ink">{num(hl.high.value)}</span> <span className="text-ink-3">{hl.high.now ? "now" : day(hl.high.date)}</span></span>}
        {hl && <span><span className="text-ink-3">Low</span> <span className="tabular-nums text-ink">{num(hl.low.value)}</span> <span className="text-ink-3">{hl.low.now ? "now" : day(hl.low.date)}</span></span>}
      </p>
      <p className="text-[12px] text-ink-3">
        FantasyCalc&apos;s value each day{leagueName ? `, in ${leagueName}'s format at today's ratio` : ""}. Saved daily since {first ? day(first, true) : "—"}.
      </p>
    </>
  );
}
