"use client";
// ============================================================
// Projections Hub — Rest of season (stage 14 of the 2026-11-29 prediction-
// model plan). The cron's morning save (hooks/useOutlook.ts, migration 120)
// scored with the league picked above: expected games, points per game
// played, the total still to come, the fantasy-playoff weeks, schedule
// strength, the season total with what he has scored, and the finish odds
// (every season simulated in the browser: lib/projections/outlook.ts
// simulateFinish, its spreads fitted on 2022–2025). A row opens his games
// week by week.
// ============================================================
import React, { useEffect, useMemo, useState } from "react";
import { computeLeagueFpts } from "../../lib/helpers/scoring";
import { FINISH_CUTS, PLAYOFF_WEEKS, rosSummary, simulateFinish, type FinishOdds, type RosRow, type RosSummary, type SeasonSimModel } from "../../lib/projections/outlook";
import type { OutlookData } from "../../hooks/useOutlook";
import seasonSimJson from "../../lib/projections/models/seasonSim.json";

const SEASON_SIM = seasonSimJson as unknown as SeasonSimModel;
const POSITIONS = ["ALL", "QB", "RB", "WR", "TE"] as const;
const POS_BADGE: Record<string, string> = {
  QB: "bg-rose-950 text-rose-300", RB: "bg-emerald-950 text-emerald-300", WR: "bg-sky-950 text-sky-300", TE: "bg-amber-950 text-amber-300",
};
const PAGE = 60;

interface Props {
  data: OutlookData<RosRow>;
  scoring: Record<string, number>;
  scoringLabel: string;
  myPlayers: ReadonlySet<string>;
  onOpenPlayer: (id: string) => void;
}

interface Scored { row: RosRow; s: RosSummary; posRank: number }
type SortKey = "name" | "games" | "ppg" | "total" | "playoff" | "sos" | "season" | "finish" | "top12";

const when = (iso: string) => new Date(iso).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const pct = (x: number | undefined) => (x == null ? "–" : x >= 0.995 ? "100%" : x < 0.005 ? "0%" : `${Math.round(x * 100)}%`);

export default function RestOfSeasonPanel({ data, scoring, scoringLabel, myPlayers, onOpenPlayer }: Props) {
  const [pos, setPos] = useState<(typeof POSITIONS)[number]>("ALL");
  const [mineOnly, setMineOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "total", desc: true });
  const [open, setOpen] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);

  const scored = useMemo<Scored[]>(() => {
    const list = data.rows.map((row) => ({ row, s: rosSummary(row, scoring), posRank: 0 }));
    for (const p of ["QB", "RB", "WR", "TE"]) {
      list.filter((x) => x.row.pos === p).sort((a, b) => b.s.total - a.s.total).forEach((x, i) => { x.posRank = i + 1; });
    }
    return list;
  }, [data.rows, scoring]);

  // The finish odds: about half a second, so after the table paints, once per save and scoring.
  const [odds, setOdds] = useState<{ rows: readonly RosRow[]; scoring: Record<string, number>; season: Map<string, FinishOdds>; playoffs: Map<string, FinishOdds> } | null>(null);
  useEffect(() => {
    if (data.rows.length === 0) return;
    const id = setTimeout(() => {
      setOdds({
        rows: data.rows, scoring, season: simulateFinish(data.rows, scoring, SEASON_SIM),
        playoffs: simulateFinish(data.rows, scoring, SEASON_SIM, { weeks: PLAYOFF_WEEKS, sims: 1000 }),
      });
    }, 30);
    return () => clearTimeout(id);
  }, [data.rows, scoring]);
  const ready = odds && odds.rows === data.rows && odds.scoring === scoring ? odds : null;

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const value = (x: Scored): number | string | null => {
      switch (sort.key) {
        case "name": return x.row.name ?? "";
        case "games": return x.s.games;
        case "ppg": return x.s.ppg;
        case "playoff": return x.s.playoffTotal;
        case "sos": return x.s.sos;
        case "season": return x.s.season;
        case "finish": { const o = ready?.season.get(x.row.gsis); return o ? -o.medianRank : null; }
        case "top12": return ready?.season.get(x.row.gsis)?.top[1] ?? null;
        default: return x.s.total;
      }
    };
    return scored
      .filter((x) => (pos === "ALL" || x.row.pos === pos) && (!mineOnly || (x.row.sleeperId != null && myPlayers.has(x.row.sleeperId))) && (!q || (x.row.name ?? "").toLowerCase().includes(q)))
      .sort((a, b) => {
        const va = value(a), vb = value(b);
        if (typeof va === "string" || typeof vb === "string") return String(va ?? "").localeCompare(String(vb ?? "")) * (sort.desc ? -1 : 1);
        if (va == null && vb == null) return b.s.total - a.s.total;
        if (va == null) return 1;
        if (vb == null) return -1;
        return (sort.desc ? vb - va : va - vb) || b.s.total - a.s.total;
      });
  }, [scored, pos, mineOnly, myPlayers, search, sort, ready]);

  if (data.missing) {
    return (
      <div className="rounded-xl border border-amber-900/60 bg-amber-950/30 px-3 py-2 text-sm text-amber-300">
        Migration 120 isn&apos;t applied yet, so nothing is saved. Run supabase/migrations/120_projection_outlook.sql in the Supabase SQL editor; the cron saves the rest of the season on its next morning run.
      </div>
    );
  }
  if (data.error) return <p className="text-sm text-red-400">Couldn&apos;t read the rest-of-season save: {data.error}</p>;
  if (data.loading && data.rows.length === 0) return <div className="h-64 rounded-2xl bg-slate-800/30 animate-pulse" />;
  if (!data.run) return <p className="text-sm text-slate-400">The model hasn&apos;t saved the rest of the season yet. It saves once a morning during the season.</p>;

  const headerClick = (key: SortKey) => setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: key !== "name" }));
  const arrow = (key: SortKey) => (sort.key === key ? (sort.desc ? " ▾" : " ▴") : "");
  const th = (key: SortKey, label: string, title: string, wide = false) => (
    <th title={title} onClick={() => headerClick(key)}
      className={`text-right font-medium px-2 py-2 cursor-pointer select-none whitespace-nowrap ${wide ? "hidden md:table-cell" : ""}`}>{label}{arrow(key)}</th>
  );
  const playoffLabel = `Wks ${PLAYOFF_WEEKS[0]}–${PLAYOFF_WEEKS[PLAYOFF_WEEKS.length - 1]}`;
  const through = data.run.info.through;

  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-400">
        Saved {when(data.run.taken_at)}, as of week {data.run.week} · scoring: {scoringLabel}
        {through != null ? ` · the season so far counts weeks 1–${through}` : ""}. Every game still ahead with its real opponent; each line is given he plays, the totals count
        his chance to play each week.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg overflow-hidden border border-slate-700" role="group" aria-label="Position">
          {POSITIONS.map((p) => (
            <button key={p} onClick={() => { setPos(p); setShown(PAGE); }}
              className={`px-2.5 py-1 text-xs ${pos === p ? "bg-slate-700 text-white" : "bg-slate-900 text-slate-400 hover:text-white"}`}>{p}</button>
          ))}
        </div>
        <input value={search} onChange={(e) => { setSearch(e.target.value); setShown(PAGE); }} placeholder="Search players"
          aria-label="Search players" className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white w-40 focus:outline-none focus:border-blue-500" />
        <label className="flex items-center gap-1.5 text-xs text-slate-400 cursor-pointer">
          <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} className="accent-blue-500" />
          My players
        </label>
        <span className="text-xs text-slate-500 ml-auto">{visible.length} players{ready ? "" : " · simulating the finish odds…"}</span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-800">
        <table className="w-full text-sm">
          <thead className="bg-slate-900/80 text-xs text-slate-400">
            <tr>
              <th className="text-left font-medium px-3 py-2 cursor-pointer select-none" onClick={() => headerClick("name")}>Player{arrow("name")}</th>
              {th("games", "Games", "Expected games still to play: the sum of his chance to play each week")}
              {th("ppg", "Per game", "Points per game he plays the rest of the way")}
              {th("total", "To come", "Expected points still to come: each week's line × his chance to play it")}
              {th("playoff", playoffLabel, `Expected points in the fantasy-playoff weeks (${PLAYOFF_WEEKS.join(", ")})`)}
              {th("sos", "Schedule", "Schedule strength: his expected points ÷ the same against league-average opponents. 1.05 = 5% easier than average. In the backtest the matchup moved the miss by under 1%, so read it as a lean, not a forecast.", true)}
              {th("season", "Season", "What he has scored plus what's still to come", true)}
              {th("finish", "Finish", "His median finish at his position for the season, over the simulated seasons")}
              {th("top12", "Top 12", `The chance he finishes the season in the top 12 at his position (top ${FINISH_CUTS.join(" / ")} in the row's detail)`)}
            </tr>
          </thead>
          <tbody>
            {visible.slice(0, shown).map(({ row, s, posRank }) => {
              const isOpen = open === row.gsis;
              const o = ready?.season.get(row.gsis);
              const po = ready?.playoffs.get(row.gsis);
              const mine = row.sleeperId != null && myPlayers.has(row.sleeperId);
              return (
                <React.Fragment key={row.gsis}>
                  <tr className={`border-t border-slate-800 hover:bg-slate-800/40 cursor-pointer ${isOpen ? "bg-slate-800/40" : ""}`}
                    onClick={() => setOpen(isOpen ? null : row.gsis)} aria-expanded={isOpen}>
                    <td className="px-3 py-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${POS_BADGE[row.pos] ?? ""}`} title={`${row.pos}${posRank} by points still to come`}>{row.pos}{posRank}</span>
                        <button className="text-white hover:underline truncate text-left disabled:no-underline" disabled={!row.sleeperId}
                          onClick={(e) => { e.stopPropagation(); if (row.sleeperId) onOpenPlayer(row.sleeperId); }}>{row.name ?? row.gsis}</button>
                        <span className="text-xs text-slate-500">{row.team ?? "–"}</span>
                        {mine && <span className="text-[10px] text-emerald-400" title="On your roster">●</span>}
                      </div>
                    </td>
                    <td className="text-right px-2 py-1.5 tabular-nums text-slate-300">{s.games.toFixed(1)}</td>
                    <td className="text-right px-2 py-1.5 tabular-nums text-slate-300">{s.games > 0 ? s.ppg.toFixed(1) : "–"}</td>
                    <td className="text-right px-2 py-1.5 tabular-nums text-sky-300 font-semibold">{s.total.toFixed(0)}</td>
                    <td className="text-right px-2 py-1.5 tabular-nums text-slate-300">{s.playoffGames > 0 ? s.playoffTotal.toFixed(0) : "–"}</td>
                    <td className={`text-right px-2 py-1.5 tabular-nums hidden md:table-cell ${s.sos == null ? "text-slate-500" : s.sos >= 1.03 ? "text-emerald-400" : s.sos <= 0.97 ? "text-red-400" : "text-slate-400"}`}>
                      {s.sos == null ? "–" : s.sos.toFixed(2)}
                    </td>
                    <td className="text-right px-2 py-1.5 tabular-nums text-slate-300 hidden md:table-cell">{s.season.toFixed(0)}</td>
                    <td className="text-right px-2 py-1.5 tabular-nums text-slate-300 whitespace-nowrap">{o ? `${row.pos}${o.medianRank}` : "–"}</td>
                    <td className="text-right px-2 py-1.5 tabular-nums text-slate-300">{pct(o?.top[1])}</td>
                  </tr>
                  {isOpen && (
                    <tr>
                      <td colSpan={9} className="px-3 py-3 bg-slate-900/60 border-t border-slate-800">
                        <div className="grid md:grid-cols-2 gap-4 text-xs">
                          <div>
                            <p className="text-slate-400 mb-1">Week by week (his line given he plays)</p>
                            {row.weeks.length === 0 ? <p className="text-slate-500">No game ahead this season.</p> : (
                              <table className="w-full">
                                <tbody>
                                  {row.weeks.map((w) => (
                                    <tr key={w.w} className={PLAYOFF_WEEKS.includes(w.w) ? "text-white" : "text-slate-300"}>
                                      <td className="py-0.5 pr-2 whitespace-nowrap">Week {w.w}</td>
                                      <td className="py-0.5 pr-2 text-slate-400">vs {w.opp ?? "–"}</td>
                                      <td className={`py-0.5 pr-2 text-right tabular-nums ${w.p < 0.5 ? "text-rose-400" : w.p < 0.8 ? "text-amber-400" : "text-slate-400"}`}>plays {Math.round(w.p * 100)}%</td>
                                      <td className="py-0.5 pr-2 text-right tabular-nums font-semibold">{computeLeagueFpts(w.st, scoring, row.pos).toFixed(1)}</td>
                                      <td className="py-0.5 text-right tabular-nums text-slate-500" title="His line ÷ the same line against a league-average opponent">{w.mu == null ? "" : `×${w.mu.toFixed(2)}`}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                          </div>
                          <div className="space-y-1.5 text-slate-300">
                            <p>So far: {s.banked.toFixed(0)} points in {s.bankedGames} game{s.bankedGames === 1 ? "" : "s"}{s.bankedGames > 0 ? ` (${(s.banked / s.bankedGames).toFixed(1)} a game)` : ""}.</p>
                            {o ? (
                              <>
                                <p>Season finish at {row.pos}: median {row.pos}{o.medianRank}; total {o.p20.toFixed(0)} – {o.p80.toFixed(0)} in the middle 60% of simulated seasons (median {o.median.toFixed(0)}).</p>
                                <p>{FINISH_CUTS.map((cut, c) => `top ${cut}: ${pct(o.top[c])}`).join(" · ")}</p>
                              </>
                            ) : ready ? <p className="text-slate-500">Outside the players simulated at {row.pos} (too few expected points to finish in the top 36).</p> : <p className="text-slate-500">Simulating…</p>}
                            {po && <p>{playoffLabel} alone: {FINISH_CUTS.slice(0, 3).map((cut, c) => `top ${cut}: ${pct(po.top[c])}`).join(" · ")}</p>}
                            {s.playoffSos != null && <p>Schedule in weeks {PLAYOFF_WEEKS.join(", ")}: ×{s.playoffSos.toFixed(2)} of a league-average slate.</p>}
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {visible.length > shown && (
        <button onClick={() => setShown((n) => n + PAGE)} className="text-xs text-blue-400 hover:text-blue-300">Show {Math.min(PAGE, visible.length - shown)} more</button>
      )}
      {visible.length === 0 && <p className="text-sm text-slate-500">No players match.</p>}
    </div>
  );
}
