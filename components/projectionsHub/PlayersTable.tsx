"use client";
// ============================================================
// The week's players (Projections Hub v0): the model next to the app's
// consensus, RotoWire and ESPN, and after the games the real points, all
// scored with the chosen league's rules. A row opens the stat lines and the
// model's reasons. Stage 11: the user's calls (a badge on the player, the
// "Yours" column = the model + your calls) and the player page.
// ============================================================
import React, { useMemo, useState } from "react";
import { POS_BADGE } from "../../lib/uiTheme";
import { callsChangedAny, pointsFor, type HubPlayer, type PointColumn } from "../../lib/projections/hubRows";
import { callBadge, callFromRow } from "../../lib/projections/playerCalls";
import type { PlayerCallRow } from "../../lib/projections/playerCalls";
import type { ProjectionCallsApi } from "../../hooks/useProjectionCalls";
import type { Teammate } from "./PlayerCallControl";
import type { PlayerRange } from "../../lib/projections/gameSim";
import type { WeekData } from "../../hooks/useProjectionsHub";
import PlayerDetail from "./PlayerDetail";
import type { ShadowCallsApi } from "./ShadowCallControl";

type SortKey = PointColumn | "diff" | "miss" | "name" | "range";
const POSITIONS = ["ALL", "QB", "RB", "WR", "TE"] as const;
const PAGE = 100;

interface Column {
  key: SortKey;
  label: string;
  title: string;
  /** Hidden on small screens. */
  wide?: boolean;
}

const YOURS: Column = { key: "model_calls", label: "Yours", title: "The model + your calls: the line with your calls where one changed it (the cron saves it beside the model's own and grades it on its own)" };
const AHEAD: Column[] = [
  { key: "model", label: "Model", title: "The model: + Vegas where a line is posted, the model alone otherwise" },
  { key: "range", label: "Bust – Boom", title: "The model's range in this scoring, given he plays: 1 game in 5 lands under the bust line, 1 in 5 over the boom line (1,000 simulated games; teammates and opponents move together). Sorts by the boom line.", wide: true },
  { key: "blend", label: "Consensus", title: "The app's consensus (FantasyPros, numberFire, ESPN, RotoWire blended)" },
  { key: "sleeper", label: "RotoWire", title: "RotoWire's projection on Sleeper", wide: true },
  { key: "espn", label: "ESPN", title: "ESPN's projection", wide: true },
  { key: "diff", label: "Model − Cons.", title: "How far the model is from the consensus" },
];
const FINISHED: Column[] = [
  { key: "actual", label: "Actual", title: "His real points (Sleeper's stat line)" },
  { key: "model", label: "Model", title: "The model's last save before his kickoff" },
  { key: "blend", label: "Consensus", title: "The app's consensus from each source's last save before his kickoff" },
  { key: "sleeper", label: "RotoWire", title: "RotoWire's last save before his kickoff", wide: true },
  { key: "model_retro", label: "Retro", title: "The model run after the week from the games before it, knowing who played (the backtest's version)", wide: true },
  { key: "miss", label: "Closer", title: "Which was closer to his real points: the model (live, else retro) or the consensus" },
];

const fmt = (x: number | null) => (x == null ? "–" : x.toFixed(1));

interface Scored {
  p: HubPlayer;
  model: number | null;
  retro: number | null;
  blend: number | null;
  actual: number | null;
  sleeper: number | null;
  espn: number | null;
  /** Model − consensus. */
  diff: number | null;
  /** |model (live, else retro) − actual|. */
  miss: number | null;
  closer: "model" | "consensus" | "tie" | null;
  /** The model's simulated range in this scoring (weeks ahead). */
  range: PlayerRange | null;
  /** The model + your calls (stage 11; null: no line with calls). */
  yours: number | null;
}

const SORT_VALUE: Record<Exclude<SortKey, "name">, (r: Scored) => number | null> = {
  model: (r) => r.model, model_alone: () => null, model_retro: (r) => r.retro, model_calls: (r) => r.yours, blend: (r) => r.blend, sleeper: (r) => r.sleeper,
  espn: (r) => r.espn, actual: (r) => r.actual, diff: (r) => r.diff, miss: (r) => r.miss, range: (r) => r.range?.p80 ?? null,
};
const kickoffLabel = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }) : "");

interface PlayersTableProps {
  data: WeekData;
  scoring: Record<string, number>;
  myPlayers: ReadonlySet<string>;
  onOpenPlayer: (id: string) => void;
  loadReasons: (week: number, sleeperId: string) => Promise<{ reasons: string[]; takenAt: string } | null>;
  /** The week's CB shadow calls (stage 7), for weeks ahead. */
  shadows?: ShadowCallsApi;
  /** Stage 11: the week's calls on players, who the model has out (for ids and role choices), its latest save. */
  calls?: {
    api: ProjectionCallsApi; ruledOut: ReadonlyArray<{ id: string; team: string; pos: string; name: string | null; sleeperId: string | null }>; latestSaveAt: string | null;
    /** His position on his team in Sleeper's directory (role calls on a teammate off the week's list). */
    rosterOf?: (team: string | null, pos: string, except: string) => Array<{ sleeperId: string; name: string }>;
  };
  /** Stage 11: open a player's page. */
  onOpenPage?: (sleeperId: string) => void;
  /** Weeks ahead: each player's simulated range in this scoring (the hub runs it once for the table and the player page). */
  ranges: ReadonlyMap<string, PlayerRange> | null;
}

export default function PlayersTable({ data, scoring, myPlayers, onOpenPlayer, loadReasons, shadows, calls, onOpenPage, ranges }: PlayersTableProps) {
  const finished = data.mode === "finished";
  // "Yours" shows once a call changed a line (or one is saved for a week ahead).
  const showYours = finished ? callsChangedAny(data.players, scoring) : data.players.some((p) => p.calls) || (calls?.api.calls.size ?? 0) > 0;
  const base = finished ? FINISHED : AHEAD;
  const columns = showYours ? [...base.slice(0, base.findIndex((c) => c.key === "model") + 1), YOURS, ...base.slice(base.findIndex((c) => c.key === "model") + 1)] : base;
  // The week's calls by Sleeper id (a call can be on a player the model has out: his id comes from that list).
  const callBySleeper = useMemo(() => {
    const out = new Map<string, PlayerCallRow>();
    for (const r of calls?.api.calls.values() ?? []) if (r.player_sleeper_id) out.set(r.player_sleeper_id, r);
    return out;
  }, [calls]);
  const gsisOf = (p: HubPlayer) => p.gsis ?? calls?.ruledOut.find((r) => r.sleeperId === p.sleeperId)?.id ?? null;
  const teammatesOf = (p: HubPlayer, gsis: string | null): Teammate[] => {
    const seen = new Set<string>(gsis ? [gsis] : []);
    const out: Teammate[] = [];
    for (const r of calls?.ruledOut ?? []) {
      if (r.team !== p.team || r.pos !== p.pos || seen.has(r.id)) continue;
      seen.add(r.id);
      out.push({ gsis: r.id, name: r.name ?? r.id, out: true });
    }
    for (const q of data.players) {
      if (q.team !== p.team || q.pos !== p.pos || !q.gsis || seen.has(q.gsis) || !q.lines.model) continue;
      seen.add(q.gsis);
      out.push({ gsis: q.gsis, name: q.name });
    }
    return out;
  };
  const [pos, setPos] = useState<(typeof POSITIONS)[number]>("ALL");
  const [search, setSearch] = useState("");
  const [mineOnly, setMineOnly] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean } | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<string | null>(null);

  const scored = useMemo(() => data.players.map((p): Scored => {
    const model = pointsFor(p, "model", scoring);
    const retro = pointsFor(p, "model_retro", scoring);
    const blend = pointsFor(p, "blend", scoring);
    const actual = pointsFor(p, "actual", scoring);
    const mine = model ?? retro;
    const closer = actual == null || mine == null || blend == null ? null
      : Math.abs(mine - actual) < Math.abs(blend - actual) ? "model" : Math.abs(mine - actual) > Math.abs(blend - actual) ? "consensus" : "tie";
    return {
      p, model, retro, blend, actual, closer, range: ranges?.get(p.sleeperId) ?? null, yours: pointsFor(p, "model_calls", scoring),
      sleeper: pointsFor(p, "sleeper", scoring), espn: pointsFor(p, "espn", scoring),
      diff: model != null && blend != null ? Math.round((model - blend) * 10) / 10 : null,
      miss: actual != null && mine != null ? Math.abs(mine - actual) : null,
    };
  }), [data.players, scoring, ranges]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const key = sort?.key ?? (finished ? "actual" : "model");
    const desc = sort?.desc ?? true;
    const value = (r: Scored): number | string | null => (key === "name" ? r.p.name : SORT_VALUE[key](r));
    const fallback = (r: Scored) => r.model ?? r.blend ?? r.sleeper ?? 0;
    return scored
      .filter((r) => (pos === "ALL" || r.p.pos === pos) && (!mineOnly || myPlayers.has(r.p.sleeperId)) && (!q || r.p.name.toLowerCase().includes(q)))
      .filter((r) => finished ? (r.actual ?? 0) !== 0 || (r.model ?? r.retro ?? r.blend ?? 0) > 0 : (r.model ?? 0) > 0 || (r.blend ?? 0) > 0 || (r.sleeper ?? 0) > 0)
      .sort((a, b) => {
        const va = value(a), vb = value(b);
        if (typeof va === "string" || typeof vb === "string") return String(va ?? "").localeCompare(String(vb ?? "")) * (desc ? -1 : 1);
        if (va == null && vb == null) return fallback(b) - fallback(a);
        if (va == null) return 1;
        if (vb == null) return -1;
        return (desc ? vb - va : va - vb) || fallback(b) - fallback(a);
      });
  }, [scored, pos, mineOnly, myPlayers, search, sort, finished]);

  const headerClick = (key: SortKey) => setSort((s) => (s?.key === key ? { key, desc: !s.desc } : { key, desc: key !== "name" && key !== "miss" }));
  const arrow = (key: SortKey) => (sort?.key === key ? (sort.desc ? " ▾" : " ▴") : "");

  return (
    <div className="space-y-3">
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
        <span className="text-xs text-slate-500 ml-auto">{visible.length} players</span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-800">
        <table className="w-full text-sm">
          <thead className="bg-slate-900/80 text-xs text-slate-400">
            <tr>
              <th className="text-left font-medium px-3 py-2 cursor-pointer select-none" onClick={() => headerClick("name")}>Player{arrow("name")}</th>
              <th className="text-left font-medium px-2 py-2 hidden sm:table-cell">Game</th>
              {columns.map((c) => (
                <th key={c.key} title={c.title} onClick={() => headerClick(c.key)}
                  className={`text-right font-medium px-2 py-2 cursor-pointer select-none whitespace-nowrap ${c.wide ? "hidden md:table-cell" : ""}`}>
                  {c.label}{arrow(c.key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.slice(0, shown).map((r) => {
              const isOpen = open === r.p.sleeperId;
              return (
                <React.Fragment key={r.p.sleeperId}>
                  <tr className={`border-t border-slate-800 hover:bg-slate-800/40 cursor-pointer ${isOpen ? "bg-slate-800/40" : ""}`}
                    onClick={() => setOpen(isOpen ? null : r.p.sleeperId)} aria-expanded={isOpen}>
                    <td className="px-3 py-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${POS_BADGE[r.p.pos] ?? ""}`}>{r.p.pos}</span>
                        <button className="text-white hover:underline truncate text-left" onClick={(e) => { e.stopPropagation(); onOpenPlayer(r.p.sleeperId); }}>
                          {r.p.name}
                        </button>
                        {myPlayers.has(r.p.sleeperId) && <span className="text-[10px] text-emerald-400" title="On your roster">●</span>}
                        {(() => {
                          const row = callBySleeper.get(r.p.sleeperId);
                          const call = row ? callFromRow(row) : null;
                          if (call) {
                            return (
                              <span className="text-[10px] font-semibold rounded border border-violet-700 px-1 text-violet-200 whitespace-nowrap"
                                title={`Your call: ${callBadge(call)}${row?.note ? ` (${row.note})` : ""}`}>{callBadge(call)}</span>
                            );
                          }
                          return !finished && r.p.calls?.teammates?.length
                            ? <span className="text-[10px] text-violet-300" title={`His line moves with your calls on ${r.p.calls.teammates.join(", ")} (Yours)`}>◆</span>
                            : null;
                        })()}
                        {!finished && r.p.vegas === false && <span className="text-[10px] text-slate-500" title="No Vegas line posted yet: the model alone">no line</span>}
                        {!finished && r.p.pffBehind && <span className="text-[10px] text-amber-400" title="PFF hasn't read enough of his offense's recent games: targets split without routes run">PFF</span>}
                        {!finished && r.p.pPlay != null && r.p.pPlay < 0.97 && (
                          <span className={`text-[10px] tabular-nums ${r.p.pPlay < 0.5 ? "text-rose-400" : r.p.pPlay < 0.8 ? "text-amber-400" : "text-slate-400"}`}
                            title={`Plays ${Math.round(r.p.pPlay * 100)}% of the time like this (the model's availability: injury report, last practice, injury type, games just missed; after the inactives, the list). His model line is given he plays; expected points = line × chance.`}>
                            {Math.round(r.p.pPlay * 100)}%
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-2 py-1.5 text-xs text-slate-400 hidden sm:table-cell whitespace-nowrap">
                      {r.p.team ?? "FA"}{r.p.opponent ? ` v ${r.p.opponent}` : ""}
                      {!finished && r.p.kickoffAt && <span className="text-slate-600"> · {kickoffLabel(r.p.kickoffAt)}</span>}
                    </td>
                    {columns.map((c) => {
                      if (c.key === "miss") {
                        return (
                          <td key={c.key} className="text-right px-2 py-1.5 text-xs whitespace-nowrap">
                            {r.closer === "model" ? <span className="text-sky-300">Model</span> : r.closer === "consensus" ? <span className="text-slate-400">Cons.</span> : r.closer === "tie" ? "tie" : "–"}
                          </td>
                        );
                      }
                      if (c.key === "range") {
                        return (
                          <td key={c.key} className="text-right px-2 py-1.5 text-xs tabular-nums text-slate-400 whitespace-nowrap hidden md:table-cell"
                            title={r.range ? `Median ${r.range.p50.toFixed(1)} · spike (${r.range.spikeLine.toFixed(1)}+) ${Math.round(r.range.spike * 100)}%${r.range.dud != null && r.range.dudLine != null ? ` · dud (under ${r.range.dudLine.toFixed(1)}) ${Math.round(r.range.dud * 100)}%` : ""}` : undefined}>
                            {r.range ? `${r.range.p20.toFixed(1)} – ${r.range.p80.toFixed(1)}` : "–"}
                          </td>
                        );
                      }
                      const v = SORT_VALUE[c.key as Exclude<SortKey, "name">](r);
                      const tone = c.key === "model" ? "text-sky-300 font-semibold" : c.key === "model_calls" ? "text-violet-300" : c.key === "actual" ? "text-white font-semibold"
                        : c.key === "diff" ? (v == null ? "" : v >= 2 ? "text-emerald-400" : v <= -2 ? "text-red-400" : "text-slate-400") : "text-slate-300";
                      return (
                        <td key={c.key} className={`text-right px-2 py-1.5 tabular-nums ${tone} ${c.wide ? "hidden md:table-cell" : ""}`}>
                          {c.key === "diff" && v != null && v > 0 ? "+" : ""}{fmt(v)}
                        </td>
                      );
                    })}
                  </tr>
                  {isOpen && (
                    <tr>
                      <td colSpan={columns.length + 2} className="p-0">
                        <PlayerDetail player={r.p} week={data.week} scoring={scoring} loadReasons={loadReasons} shadows={finished ? undefined : shadows} range={r.range}
                          calls={!finished && calls ? (() => {
                            const gsis = gsisOf(r.p);
                            return gsis ? { api: calls.api, gsis, teammates: teammatesOf(r.p, gsis), latestSaveAt: calls.latestSaveAt, roster: calls.rosterOf?.(r.p.team, r.p.pos, r.p.sleeperId) } : undefined;
                          })() : undefined}
                          onOpenPage={onOpenPage ? () => onOpenPage(r.p.sleeperId) : undefined} />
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
        <button onClick={() => setShown((n) => n + PAGE)} className="text-xs text-blue-400 hover:text-blue-300">
          Show {Math.min(PAGE, visible.length - shown)} more
        </button>
      )}
      {visible.length === 0 && <p className="text-sm text-slate-500">No players match.</p>}
    </div>
  );
}
