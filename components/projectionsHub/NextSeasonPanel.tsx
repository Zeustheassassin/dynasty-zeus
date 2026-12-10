"use client";
// ============================================================
// Projections Hub — Next season (stage 14 of the 2026-11-29 prediction-
// model plan). The cron's morning save (hooks/useOutlook.ts, migration 120):
// every veteran with 4+ games this season, his per-game line and expected
// games for next season (lib/projections/nextSeason.ts), scored with the
// league picked above. A row opens the reasons and the stat line; the fitted
// age curves sit under the table. Stage 16: once a class's draft is in, its
// rookies ride the same save (lib/projections/rookieClass.ts), tagged with
// their pick; before the draft the class is on the Draft Hub's board (Proj).
// ============================================================
import React, { useMemo, useState } from "react";
import { nextSeasonSummary, type NextSeasonRow, type NextSeasonSummary } from "../../lib/projections/outlook";
import { AGE_MID, type NextSeasonModel } from "../../lib/projections/nextSeason";
import type { RosterStatus } from "../../lib/projections/offseason";
import type { OutlookData } from "../../hooks/useOutlook";
import nextSeasonJson from "../../lib/projections/models/nextSeason.json";

const MODEL = nextSeasonJson as unknown as NextSeasonModel;
const POSITIONS = ["ALL", "QB", "RB", "WR", "TE"] as const;
/** Stage 15: how his team for next season was read (nothing shown for a player still with his team, under contract). */
const ROSTER_TAG: Partial<Record<RosterStatus, { label: string; cls: string; title: (from: string | null) => string }>> = {
  moved: { label: "New team", cls: "border-sky-700 text-sky-300", title: (from) => `Changed teams${from ? ` (was ${from})` : ""}` },
  expiring: { label: "Deal up", cls: "border-amber-700 text-amber-300", title: (from) => `His deal ended and the Contracts tab reads him as leaving${from ? ` ${from}` : ""}: a new team's line until he re-signs` },
  freeAgent: { label: "Free agent", cls: "border-amber-700 text-amber-300", title: (from) => `On no team now${from ? ` (last with ${from})` : ""}: a new team's line until he signs` },
  goes: { label: "Your call: goes", cls: "border-rose-700 text-rose-300", title: (from) => `Your call on the Contracts tab: he leaves${from ? ` ${from}` : ""}` },
  stays: { label: "Your call: stays", cls: "border-emerald-700 text-emerald-300", title: () => "His deal ends with the season; your call on the Contracts tab: he stays" },
};
const POS_BADGE: Record<string, string> = {
  QB: "bg-rose-950 text-rose-300", RB: "bg-emerald-950 text-emerald-300", WR: "bg-sky-950 text-sky-300", TE: "bg-amber-950 text-amber-300",
};
const PAGE = 60;
/** The stats a row's detail lists, in order. */
const STAT_LABEL: [string, string][] = [
  ["pass_att", "pass att"], ["pass_cmp", "comp"], ["pass_yd", "pass yds"], ["pass_td", "pass TD"], ["pass_int", "INT"],
  ["rush_att", "carries"], ["rush_yd", "rush yds"], ["rush_td", "rush TD"], ["rec_tgt", "targets"], ["rec", "catches"], ["rec_yd", "rec yds"], ["rec_td", "rec TD"],
];

interface Props {
  data: OutlookData<NextSeasonRow>;
  season: number;
  scoring: Record<string, number>;
  scoringLabel: string;
  myPlayers: ReadonlySet<string>;
  onOpenPlayer: (id: string) => void;
}

interface Scored { row: NextSeasonRow; s: NextSeasonSummary; posRank: number }
type SortKey = "name" | "age" | "base" | "ppg" | "games" | "total" | "change";

const when = (iso: string) => new Date(iso).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export default function NextSeasonPanel({ data, season, scoring, scoringLabel, myPlayers, onOpenPlayer }: Props) {
  const [pos, setPos] = useState<(typeof POSITIONS)[number]>("ALL");
  const [mineOnly, setMineOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "total", desc: true });
  const [open, setOpen] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [showCurves, setShowCurves] = useState(false);
  const [rookiesOnly, setRookiesOnly] = useState(false);
  const rookieCount = useMemo(() => data.rows.filter((r) => r.rookie).length, [data.rows]);

  const scored = useMemo<Scored[]>(() => {
    const list = data.rows.map((row) => ({ row, s: nextSeasonSummary(row, scoring), posRank: 0 }));
    for (const p of ["QB", "RB", "WR", "TE"]) {
      list.filter((x) => x.row.pos === p).sort((a, b) => b.s.total - a.s.total).forEach((x, i) => { x.posRank = i + 1; });
    }
    return list;
  }, [data.rows, scoring]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const value = (x: Scored): number | string | null => {
      switch (sort.key) {
        case "name": return x.row.name ?? "";
        case "age": return x.row.age;
        case "base": return x.row.rookie ? null : x.s.basePpg;
        case "ppg": return x.s.ppg;
        case "games": return x.s.games;
        case "change": return x.row.rookie || x.row.lost ? null : x.s.ppg - x.s.basePpg;
        default: return x.s.total;
      }
    };
    return scored
      .filter((x) => (pos === "ALL" || x.row.pos === pos) && (!rookiesOnly || !!x.row.rookie) && (!mineOnly || (x.row.sleeperId != null && myPlayers.has(x.row.sleeperId))) && (!q || (x.row.name ?? "").toLowerCase().includes(q)))
      .sort((a, b) => {
        const va = value(a), vb = value(b);
        if (typeof va === "string" || typeof vb === "string") return String(va ?? "").localeCompare(String(vb ?? "")) * (sort.desc ? -1 : 1);
        if (va == null && vb == null) return b.s.total - a.s.total;
        if (va == null) return 1;
        if (vb == null) return -1;
        return (sort.desc ? vb - va : va - vb) || b.s.total - a.s.total;
      });
  }, [scored, pos, mineOnly, rookiesOnly, myPlayers, search, sort]);

  if (data.missing) {
    return (
      <div className="rounded-xl border border-amber-900/60 bg-amber-950/30 px-3 py-2 text-sm text-amber-300">
        Migration 120 isn&apos;t applied yet, so nothing is saved. Run supabase/migrations/120_projection_outlook.sql in the Supabase SQL editor; the cron saves next season on its next morning run.
      </div>
    );
  }
  if (data.error) return <p className="text-sm text-red-400">Couldn&apos;t read the next-season save: {data.error}</p>;
  if (data.loading && data.rows.length === 0) return <div className="h-64 rounded-2xl bg-slate-800/30 animate-pulse" />;
  if (!data.run) return <p className="text-sm text-slate-400">The model hasn&apos;t saved next season yet. It saves once a morning during the season.</p>;

  const headerClick = (key: SortKey) => setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: key !== "name" && key !== "age" }));
  const arrow = (key: SortKey) => (sort.key === key ? (sort.desc ? " ▾" : " ▴") : "");
  const th = (key: SortKey, label: string, title: string, wide = false) => (
    <th title={title} onClick={() => headerClick(key)}
      className={`text-right font-medium px-2 py-2 cursor-pointer select-none whitespace-nowrap ${wide ? "hidden md:table-cell" : ""}`}>{label}{arrow(key)}</th>
  );
  const through = data.run.info.through;
  // The save is filed under the season just played (stage 15: from March the hub's season is the new one).
  const baseSeason = data.run.season ?? season;
  const rosterInfo = data.run.info.roster as { assumeGone?: boolean; leaves?: number; calls?: number } | undefined;

  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-400">
        {baseSeason + 1}, saved {when(data.run.taken_at)}{through != null ? ` from weeks 1–${through} of ${baseSeason}` : ""} · scoring: {scoringLabel}. Veterans with 4+ games in {baseSeason} (one on injured reserve with fewer is read from {baseSeason - 1}, marked Lost season), on the team
        Sleeper has them on today: both seasons&apos; per-game numbers, his late-season role, his age next September, and the work that opened up or closed around him
        (players who left his team, veterans who arrived). {rosterInfo?.assumeGone
          ? "A deal that ended with the season and that the Contracts tab reads as leaving counts as gone until he re-signs; your stays / goes calls win."
          : "Deals that end with the season count as gone only after the Super Bowl (the Contracts tab's leaves read; your stays / goes calls already count)."}{" "}
        {rookieCount > 0
          ? `The ${baseSeason + 1} rookies are in (${rookieCount}): each one's line comes from his draft pick and the room he joined (rookies drafted where he was since 2015, the newest classes counting most), with a range, a hit chance and years 2–3 in his row.`
          : `The ${baseSeason + 1} rookies join once their draft is in. Until then the Draft Hub's board shows each prospect's projected rookie season (Proj), from his place on the consensus big board.`}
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
        {rookieCount > 0 && (
          <label className="flex items-center gap-1.5 text-xs text-slate-400 cursor-pointer">
            <input type="checkbox" checked={rookiesOnly} onChange={(e) => { setRookiesOnly(e.target.checked); setShown(PAGE); }} className="accent-blue-500" />
            Rookies
          </label>
        )}
        <span className="text-xs text-slate-500 ml-auto">{visible.length} players</span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-800">
        <table className="w-full text-sm">
          <thead className="bg-slate-900/80 text-xs text-slate-400">
            <tr>
              <th className="text-left font-medium px-3 py-2 cursor-pointer select-none" onClick={() => headerClick("name")}>Player{arrow("name")}</th>
              {th("age", "Age", `His age on September 1, ${season + 1}`)}
              {th("base", "This season", "Points per game this season, and the games behind it", true)}
              {th("ppg", "Per game", "Projected points per game played next season")}
              {th("change", "Change", "Next season's points per game minus this season's")}
              {th("games", "Games", "Expected games of 17: this season's games, how good he is (better players keep their jobs), his age")}
              {th("total", "Total", "Points per game × expected games")}
            </tr>
          </thead>
          <tbody>
            {visible.slice(0, shown).map(({ row, s, posRank }) => {
              const isOpen = open === row.gsis;
              const change = s.ppg - s.basePpg;
              // Nothing to compare a line with: a rookie has no season, and a lost one is a handful of games or none.
              const noChange = !!row.rookie || !!row.lost;
              return (
                <React.Fragment key={row.gsis}>
                  <tr className={`border-t border-slate-800 hover:bg-slate-800/40 cursor-pointer ${isOpen ? "bg-slate-800/40" : ""}`}
                    onClick={() => setOpen(isOpen ? null : row.gsis)} aria-expanded={isOpen}>
                    <td className="px-3 py-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`text-[12px] font-bold px-1.5 py-0.5 rounded ${POS_BADGE[row.pos] ?? ""}`} title={`${row.pos}${posRank} by projected total`}>{row.pos}{posRank}</span>
                        <button className="text-white hover:underline truncate text-left disabled:no-underline" disabled={!row.sleeperId}
                          onClick={(e) => { e.stopPropagation(); if (row.sleeperId) onOpenPlayer(row.sleeperId); }}>{row.name ?? row.gsis}</button>
                        <span className="text-xs text-slate-500">{row.team ?? "FA"}</span>
                        {row.status && ROSTER_TAG[row.status] && (
                          <span className={`text-[12px] px-1.5 py-0.5 rounded border ${ROSTER_TAG[row.status]!.cls}`} title={ROSTER_TAG[row.status]!.title(row.from ?? null)}>{ROSTER_TAG[row.status]!.label}</span>
                        )}
                        {row.rookie && (
                          <span className="text-[12px] px-1.5 py-0.5 rounded border border-violet-700 text-violet-300 whitespace-nowrap"
                            title={`${row.rookie.classYear} rookie: ${row.rookie.pick == null ? "undrafted" : `${row.rookie.projected ? "projected " : ""}pick ${row.rookie.pick}`}. Hit chance ${(100 * row.rookie.hit).toFixed(0)}% (a top-${row.rookie.hitCut} ${row.pos} season within three years).`}>
                            Rookie · {row.rookie.pick == null ? "UDFA" : `${row.rookie.projected ? "proj " : ""}#${row.rookie.pick}`}
                          </span>
                        )}
                        {row.lost && (
                          <span className="text-[12px] px-1.5 py-0.5 rounded border border-amber-700 text-amber-300 whitespace-nowrap"
                            title={`On injured reserve with ${row.baseGames === 0 ? "no game" : `${row.baseGames} game${row.baseGames === 1 ? "" : "s"}`} this season: his line is read from last season${row.prev ? ` (${row.prev.ppg.toFixed(1)} a game over ${row.prev.games} games, default scoring)` : ""}, a year on.`}>
                            Lost season
                          </span>
                        )}
                        {row.sleeperId != null && myPlayers.has(row.sleeperId) && <span className="text-[12px] text-emerald-400" title="On your roster">●</span>}
                      </div>
                    </td>
                    <td className="text-right px-2 py-1.5 tabular-nums text-slate-400">{row.age == null ? "–" : Math.round(row.age)}</td>
                    <td className="text-right px-2 py-1.5 tabular-nums text-slate-400 hidden md:table-cell whitespace-nowrap">{row.rookie ? "–" : <>{s.basePpg.toFixed(1)} <span className="text-slate-600">· {row.baseGames} g</span></>}</td>
                    <td className="text-right px-2 py-1.5 tabular-nums text-sky-300 font-semibold">{s.ppg.toFixed(1)}</td>
                    <td className={`text-right px-2 py-1.5 tabular-nums ${noChange ? "text-slate-600" : change >= 1 ? "text-emerald-400" : change <= -1 ? "text-red-400" : "text-slate-400"}`}>{noChange ? "–" : `${change > 0 ? "+" : ""}${change.toFixed(1)}`}</td>
                    <td className="text-right px-2 py-1.5 tabular-nums text-slate-300">{s.games.toFixed(1)}</td>
                    <td className="text-right px-2 py-1.5 tabular-nums text-slate-300">{s.total.toFixed(0)}</td>
                  </tr>
                  {isOpen && (
                    <tr>
                      <td colSpan={7} className="px-3 py-3 bg-slate-900/60 border-t border-slate-800 text-xs">
                        <ul className="list-disc list-inside space-y-0.5 text-slate-300">
                          {row.why.map((line, i) => <li key={i}>{line}</li>)}
                        </ul>
                        <p className="mt-2 text-slate-400">
                          Per game next season:{" "}
                          {STAT_LABEL.filter(([k]) => (row.st[k] ?? 0) >= 0.05).map(([k, label]) => `${row.st[k].toFixed(k.endsWith("_td") || k === "pass_int" ? 2 : 1)} ${label}`).join(" · ")}
                        </p>
                        {row.rookie ? (
                          <p className="text-slate-500">
                            With this scoring: {(s.ppg * row.rookie.range[0]).toFixed(1)} to {(s.ppg * row.rookie.range[2]).toFixed(1)} points a game (bust to boom) ·{" "}
                            {row.rookie.later.map((l, i) => `year ${i + 2}: ${(s.ppg * l.mult).toFixed(1)} a game over ${l.games.toFixed(1)} games`).join(" · ")} (rookies taken where he was, from the pick alone)
                          </p>
                        ) : row.lost && row.baseGames === 0 ? null : (
                          <p className="text-slate-500">
                            This season:{" "}
                            {STAT_LABEL.filter(([k]) => (row.base[k] ?? 0) >= 0.05).map(([k, label]) => `${row.base[k].toFixed(k.endsWith("_td") || k === "pass_int" ? 2 : 1)} ${label}`).join(" · ")}
                          </p>
                        )}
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

      <div className="rounded-xl border border-slate-800 bg-slate-900/40">
        <button onClick={() => setShowCurves((v) => !v)} aria-expanded={showCurves} className="w-full text-left px-3 py-2 text-xs text-slate-300">
          {showCurves ? "▾" : "▸"} The fitted age curves
        </button>
        {showCurves && (
          <div className="px-3 pb-3 text-xs text-slate-400 space-y-2">
            <p>
              What the same season is worth next year at each age, next to a player at the position&apos;s middle age ({(["QB", "RB", "WR", "TE"] as const).map((p) => `${p} ${AGE_MID[p]}`).join(", ")}).
              Fitted on every veteran season pair {MODEL.trainedOn[0] - 1}–{MODEL.trainedOn[MODEL.trainedOn.length - 1]}; a young player&apos;s line grows, an older one&apos;s shrinks.
            </p>
            <div className="overflow-x-auto">
              <table className="text-xs tabular-nums">
                <thead>
                  <tr className="text-slate-500">
                    <th className="text-left font-medium pr-3 py-1">Age</th>
                    {MODEL.pos.QB.curve.map((c) => <th key={c.age} className="font-medium px-1.5 py-1 text-right">{c.age}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {(["QB", "RB", "WR", "TE"] as const).map((p) => (
                    <tr key={p} className="text-slate-300">
                      <td className="pr-3 py-0.5 text-slate-400">{p}</td>
                      {MODEL.pos.QB.curve.map((c) => {
                        const at = MODEL.pos[p].curve.find((x) => x.age === c.age);
                        return <td key={c.age} className={`px-1.5 py-0.5 text-right ${!at ? "text-slate-700" : at.mult >= 1.03 ? "text-emerald-400" : at.mult <= 0.97 ? "text-red-400" : ""}`}>{at ? at.mult.toFixed(2) : "–"}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
