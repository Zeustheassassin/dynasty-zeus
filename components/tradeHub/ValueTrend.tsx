"use client";
// ============================================================
// The small value line on one piece of an offer (competitor sweep W3,
// 2026-12-12): the player's FantasyCalc value over the last 90 days as a
// sparkline, and his move over the last 30 as ▲ / ▼ and a percent. On the
// Calculator's pieces and the Finder's cards (one league's board and All
// leagues). Every piece on screen shares one read (usePlayerValueHistory
// batches a tick's asks). A pick has no saved history, so no line; nor
// does a player FantasyCalc doesn't list. The percent is scale-free, so the
// league's format doesn't enter.
// ============================================================
import { useMemo } from "react";
import { usePlayerValueHistory } from "../../hooks/usePlayerValueHistory";
import { PIECE_LINE_DAYS, valueMove } from "../../lib/helpers/valueHistory";
import { MultiPointSparkline } from "../charts/MultiPointSparkline";
import { CHART_CHROME } from "../../lib/chartTheme";

const SINCE = { sinceDays: PIECE_LINE_DAYS } as const;
const num = (v: number) => Math.round(v).toLocaleString("en-US");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string) => { const [, m, d] = iso.split("-").map(Number); return `${MONTHS[m - 1]} ${d}`; };

export function ValueTrend({ playerId, name }: { playerId: string; name: string }) {
  const ids = useMemo(() => [playerId], [playerId]);
  const { historyByPlayer } = usePlayerValueHistory(ids, SINCE);
  const history = historyByPlayer[playerId];
  const values = useMemo(() => (history ?? []).filter((p) => p.value > 0).map((p) => p.value), [history]);
  const move = history ? valueMove(history, 30) : null;
  if (!move || values.length < 2) return null;
  const pct = Math.round(Math.abs(move.pct) * 100);
  const up = move.pct > 0;
  const text = pct === 0 ? "0%" : `${up ? "▲" : "▼"}${pct}%`;
  const said = `${name}'s FantasyCalc value ${pct === 0 ? "held" : up ? `rose ${pct}%` : `fell ${pct}%`} in 30 days: ${num(move.from)} on ${day(move.fromDate)}, ${num(move.to)} on ${day(move.toDate)}. The line is the last ${PIECE_LINE_DAYS} days.`;
  return (
    <span className="inline-flex shrink-0 items-center gap-1" title={said} aria-label={said} role="img">
      <MultiPointSparkline values={values} width={36} height={12} color={CHART_CHROME.textMuted} />
      <span className={`text-[12px] font-semibold tabular-nums ${move.flat ? "text-ink-3" : up ? "text-good" : "text-bad"}`}>{text}</span>
    </span>
  );
}
