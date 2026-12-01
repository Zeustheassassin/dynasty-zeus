"use client";
import { useMemo, useState } from "react";
import { usePlayers } from "../../lib/PlayersContext";
import { useLeague } from "../../lib/LeagueContext";
import { useValues } from "../../lib/ValuesContext";
import { DEFAULT_SCORING } from "../../lib/helpers/scoring";
import { useModelOutlook } from "../../hooks/useOutlook";
import { hubSeason } from "../../lib/projections/hubRows";
import { modelLineupSlots } from "../../lib/projections/teamOutlook";
import {
  buySellLists, modelValues, playerSeasons, rankModelVsMarket, SHORT_SEASON_GAMES, VALUE_DECAY,
  type ModelValueModel, type PlayerSeasons, type RankedPlayer,
} from "../../lib/projections/modelValue";
import type { ModelPosition } from "../../lib/projections/playerLayer";
import modelValueJson from "../../lib/projections/models/modelValue.json";
import { POS_COLOR, STATUS_CLASSES } from "../../lib/uiTheme";
import { lineupSlotLabel } from "../../lib/helpers/lineup";
import EmptyState from "../ui/EmptyState";
import type { ShareEntry } from "./dataHubTypes";

// ============================================================
// Data Hub → Model vs Market (stage 17 of the 2026-11-29 prediction-model
// plan; the user's F5 answer, 12/01): the projection model's rank next to
// the market's (FantasyCalc, league-adjusted), dynasty and redraft, for the
// selected league's format; Buy = the model well above the market, Sell =
// the market well above the model (lib/projections/modelValue.ts). It takes
// the place of Value Trends' Market Pulse and the old heuristic Buy Low
// views. The Trade Finder doesn't read it yet (its rework, stages 19+).
// ============================================================

const MODEL_VALUE = modelValueJson as unknown as ModelValueModel;
const MODEL_POSITIONS: readonly ModelPosition[] = ["QB", "RB", "WR", "TE"];

type Mode = "dynasty" | "redraft";
type View = "RANKINGS" | "BUY" | "SELL";
type SortKey = "model" | "market" | "gap";
const PAGE = 150;

interface ModelMarketTabProps {
  /** The user's leagues each player is on (Data Hub's shares). */
  shares: Record<string, ShareEntry>;
  totalLeagues: number;
  /** 0 outside the regular season: next season is the redraft horizon. */
  currentNflWeek: number;
  setPlayerProfileId: (id: string | null) => void;
}

const fmt = (v: number) => Math.round(v).toLocaleString();
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v)).toLocaleString()}`;
const rankLabel = (overall: number | null, pos: number | null, p: string) => (overall == null ? "—" : `${overall}`) + (pos == null ? "" : ` · ${p}${pos}`);

export default function ModelMarketTab({ shares, totalLeagues, currentNflWeek, setPlayerProfileId }: ModelMarketTabProps) {
  const players = usePlayers();
  const { selectedLeague, rosters } = useLeague();
  const { leagueAdjustedFcValues, leagueAdjustedRedraftValues } = useValues();
  const outlook = useModelOutlook(hubSeason(), currentNflWeek > 0, true);

  const [mode, setMode] = useState<Mode>("dynasty");
  const [view, setView] = useState<View>("RANKINGS");
  const [pos, setPos] = useState<"ALL" | ModelPosition>("ALL");
  const [sortKey, setSortKey] = useState<SortKey>("model");
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(PAGE);

  const slots = useMemo(() => modelLineupSlots(selectedLeague?.roster_positions), [selectedLeague?.roster_positions]);
  const teams = rosters.length || selectedLeague?.total_rosters || 12;
  const scoring = selectedLeague?.scoring_settings ?? DEFAULT_SCORING;

  const seasons = useMemo((): PlayerSeasons[] => {
    if (outlook.status !== "ready") return [];
    return playerSeasons(outlook.ros, outlook.next, scoring, MODEL_VALUE);
  }, [outlook, scoring]);
  const seasonsById = useMemo(() => new Map(seasons.map((s) => [s.id, s])), [seasons]);

  const result = useMemo(() => {
    if (seasons.length === 0 || slots.length === 0) return null;
    return modelValues({
      players: seasons, slots, teams, marketDynasty: leagueAdjustedFcValues, marketRedraft: leagueAdjustedRedraftValues, model: MODEL_VALUE,
    });
  }, [seasons, slots, teams, leagueAdjustedFcValues, leagueAdjustedRedraftValues]);

  const ranked = useMemo((): RankedPlayer[] => {
    if (!result) return [];
    const model = new Map<string, { pos: ModelPosition; value: number }>();
    for (const [id, v] of result.values) {
      const p = seasonsById.get(id);
      if (p) model.set(id, { pos: p.pos, value: mode === "dynasty" ? v.dynasty : v.redraft });
    }
    const market = mode === "dynasty" ? leagueAdjustedFcValues : leagueAdjustedRedraftValues;
    const marketPos = (id: string): ModelPosition | null => {
      const p = players[id]?.position;
      return p && (MODEL_POSITIONS as readonly string[]).includes(p) ? (p as ModelPosition) : null;
    };
    return rankModelVsMarket(model, market, marketPos);
  }, [result, seasonsById, mode, leagueAdjustedFcValues, leagueAdjustedRedraftValues, players]);

  const lists = useMemo(() => buySellLists(ranked, 60), [ranked]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base = view === "BUY" ? lists.buy : view === "SELL" ? lists.sell : ranked;
    const filtered = base.filter((r) => (pos === "ALL" || r.pos === pos)
      && (!q || (players[r.id]?.full_name ?? seasonsById.get(r.id)?.name ?? "").toLowerCase().includes(q)));
    if (view !== "RANKINGS") return filtered;
    const big = Number.MAX_SAFE_INTEGER;
    return [...filtered].sort((a, b) => sortKey === "gap"
      ? b.gap - a.gap || a.id.localeCompare(b.id)
      : sortKey === "market"
        ? (a.marketRank ?? big) - (b.marketRank ?? big) || (a.modelRank ?? big) - (b.modelRank ?? big)
        : (a.modelRank ?? big) - (b.modelRank ?? big) || (a.marketRank ?? big) - (b.marketRank ?? big));
  }, [view, lists, ranked, pos, search, players, seasonsById, sortKey]);

  if (!selectedLeague) return <EmptyState>Pick a league first: the values are for its format (Rosters &amp; Rules).</EmptyState>;
  if (outlook.status === "loading" || outlook.status === "off") return <div className="h-64 rounded-2xl bg-slate-800/30 animate-pulse" />;
  if (outlook.status === "error") return <EmptyState>Couldn&apos;t read the model&apos;s saves. Try again in a minute.</EmptyState>;
  if (!result) return <EmptyState>The model has no rest-of-season or next-season save yet (the projection cron writes one each morning).</EmptyState>;

  const slotText = slots.map((s) => lineupSlotLabel(s)).join(" ");
  const horizonText = result.redraftHorizon === "ros" ? "the rest of this season" : "next season";
  const repl = result.replacement.next;
  const yearsShown = (seasons.find((s) => s.seasons.length > 0)?.seasons.length ?? 0);
  const yearLabels = Array.from({ length: yearsShown }, (_, k) => `Y${k + 1}`);
  const savedAt = outlook.rosRun?.taken_at ?? outlook.nextRun?.taken_at ?? null;

  const tab = (active: boolean) => `px-3 py-1.5 text-xs font-semibold rounded-lg border transition ${active
    ? "bg-blue-600 border-blue-500 text-white" : "bg-slate-800/60 border-slate-700 text-slate-400 hover:text-white hover:border-slate-500"}`;

  return (
    <div className="space-y-3">
      <div className="space-y-1 text-xs text-slate-400">
        <p>
          The projection model&apos;s value next to the market&apos;s for <strong className="text-slate-200">{selectedLeague.name}</strong>{" "}
          ({teams} teams · {slotText} · its scoring). Market = FantasyCalc, adjusted to this league. Model = points above a replacement starter
          {mode === "dynasty" ? `: ${horizonText === "the rest of this season" ? "the rest of this season, then " : ""}next season and the 3 after it, each later one × ${VALUE_DECAY}` : ` over ${horizonText}`},
          on the market&apos;s scale (the same total, shared out by the model).
        </p>
        <details className="text-[11px] text-slate-500">
          <summary className="cursor-pointer text-slate-400">How the model value works</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            <li>Each season&apos;s expected points come from the model&apos;s saves{savedAt ? ` (${new Date(savedAt).toLocaleDateString()})` : ""}: the rest-of-season lines with each week&apos;s chance to play, then next season&apos;s points a game × expected games.</li>
            <li>Seasons after next: next season × what players of his position and age went on to score in those seasons next to their next one, 2014–2025, retirements and lost jobs included (e.g. a 27-year-old RB: {(MODEL_VALUE.pos.RB.later.find((l) => l.age === 27)?.k ?? []).join(" / ")}; WR: {(MODEL_VALUE.pos.WR.later.find((l) => l.age === 27)?.k ?? []).join(" / ")}). Rookies&apos; years 2–3 come from the rookie model.</li>
            <li>Replacement = the best player left once every team fills its starting lineup{repl ? ` (next season: QB ${fmt(repl.QB)}, RB ${fmt(repl.RB)}, WR ${fmt(repl.WR)}, TE ${fmt(repl.TE)} points)` : ""}. Points above it are counted with the season&apos;s spread, so a player projected right at replacement keeps some value and the spread widens each season further out.</li>
            <li>Gaps worth listing: at least 500 and 25% of the larger side, a player either side has at 1,000+. Players the model has no line for (prospects, long absences) have a market rank only.</li>
            <li>&quot;Short season&quot;: under {SHORT_SEASON_GAMES} games this season. The model carries part of the missed time into next season&apos;s games (players like that have averaged ~7 games the next year), which the market often reads as a one-off.</li>
          </ul>
        </details>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1" role="group" aria-label="Value">
          <button className={tab(mode === "dynasty")} onClick={() => setMode("dynasty")} aria-pressed={mode === "dynasty"}>Dynasty</button>
          <button className={tab(mode === "redraft")} onClick={() => setMode("redraft")} aria-pressed={mode === "redraft"}>Redraft</button>
        </div>
        <div className="flex gap-1" role="group" aria-label="View">
          <button className={tab(view === "RANKINGS")} onClick={() => { setView("RANKINGS"); setShown(PAGE); }} aria-pressed={view === "RANKINGS"}>Rankings</button>
          <button className={tab(view === "BUY")} onClick={() => setView("BUY")} aria-pressed={view === "BUY"}>Buy ({lists.buy.length})</button>
          <button className={tab(view === "SELL")} onClick={() => setView("SELL")} aria-pressed={view === "SELL"}>Sell ({lists.sell.length})</button>
        </div>
        <div className="flex gap-1" role="group" aria-label="Position">
          {(["ALL", ...MODEL_POSITIONS] as const).map((p) => (
            <button key={p} className={tab(pos === p)} onClick={() => setPos(p)} aria-pressed={pos === p}>{p}</button>
          ))}
        </div>
        <input
          type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search players" aria-label="Search players"
          className="min-w-[10rem] flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-500"
        />
      </div>

      {view !== "RANKINGS" && (
        <p className="text-[11px] text-slate-500">
          {view === "BUY"
            ? "The model values these players well above the market: worth asking about. Yours = how many of your leagues you already have him in."
            : "The market values these players well above the model: worth shopping. Yours = how many of your leagues you have him in."}
        </p>
      )}

      {rows.length === 0 ? (
        <EmptyState>No players match.</EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-900/80 text-[10px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-2 py-2 text-left">
                  {view === "RANKINGS" ? <SortButton label="Model" k="model" sortKey={sortKey} setSortKey={setSortKey} /> : "Model"}
                </th>
                <th className="px-2 py-2 text-left">
                  {view === "RANKINGS" ? <SortButton label="Market" k="market" sortKey={sortKey} setSortKey={setSortKey} /> : "Market"}
                </th>
                <th className="px-2 py-2 text-left">Player</th>
                <th className="px-2 py-2 text-right">Model</th>
                <th className="px-2 py-2 text-right">Market</th>
                <th className="px-2 py-2 text-right">
                  {view === "RANKINGS" ? <SortButton label="Gap" k="gap" sortKey={sortKey} setSortKey={setSortKey} /> : "Gap"}
                </th>
                <th className="hidden px-2 py-2 text-right sm:table-cell" title="Expected points still to come this season">ROS</th>
                {yearLabels.map((y, k) => (
                  <th key={y} className="hidden px-2 py-2 text-right md:table-cell" title={k === 0 ? "Next season's expected points" : `${k + 1} seasons out`}>{y}</th>
                ))}
                <th className="hidden px-2 py-2 text-right sm:table-cell" title={`How many of your ${totalLeagues} leagues you have him in`}>Yours</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, view === "RANKINGS" ? shown : rows.length).map((r) => {
                const s = seasonsById.get(r.id);
                const p = players[r.id];
                const name = p?.full_name ?? s?.name ?? r.id;
                const short = s?.baseGames != null && s.baseGames < SHORT_SEASON_GAMES;
                const mine = shares[r.id]?.count ?? 0;
                return (
                  <tr key={r.id} className="border-t border-slate-800/70 hover:bg-slate-900/60">
                    <td className="whitespace-nowrap px-2 py-1.5 font-mono text-slate-200">{rankLabel(r.modelRank, r.modelPosRank, r.pos)}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 font-mono text-slate-400">{rankLabel(r.marketRank, r.marketPosRank, r.pos)}</td>
                    <td className="px-2 py-1.5">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className={`text-[10px] font-bold ${POS_COLOR[r.pos] ?? "text-slate-400"}`}>{r.pos}</span>
                        <button onClick={() => setPlayerProfileId(r.id)} className="truncate text-left text-slate-100 hover:text-blue-400">{name}</button>
                        <span className="text-[10px] text-slate-500">{p?.team || s?.team || "FA"}{s?.age != null ? ` · ${Math.floor(s.age)}` : ""}</span>
                        {s?.rookie && <span className={`rounded border px-1 text-[10px] font-semibold ${STATUS_CLASSES.good}`}>Rookie</span>}
                        {short && (
                          <span className={`rounded border px-1 text-[10px] font-semibold ${STATUS_CLASSES.warning}`}
                            title={`${s?.baseGames} games this season; next season ${s?.nextGames?.toFixed(1)} expected games`}>
                            Short season
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono text-slate-200">{r.modelRank == null ? "—" : fmt(r.model)}</td>
                    <td className="px-2 py-1.5 text-right font-mono text-slate-400">{r.market > 0 ? fmt(r.market) : "—"}</td>
                    <td className={`px-2 py-1.5 text-right font-mono ${r.modelRank == null ? "text-slate-600" : r.gap > 0 ? "text-emerald-400" : r.gap < 0 ? "text-red-400" : "text-slate-400"}`}>
                      {r.modelRank == null ? "—" : signed(r.gap)}
                    </td>
                    <td className="hidden px-2 py-1.5 text-right font-mono text-slate-400 sm:table-cell">{s?.ros != null ? fmt(s.ros) : "—"}</td>
                    {yearLabels.map((y, k) => (
                      <td key={y} className="hidden px-2 py-1.5 text-right font-mono text-slate-400 md:table-cell"
                        title={k === 0 && s?.nextPpg != null ? `${s.nextPpg.toFixed(1)} a game × ${s.nextGames?.toFixed(1)} games` : undefined}>
                        {s?.seasons[k] != null ? fmt(s.seasons[k]) : "—"}
                      </td>
                    ))}
                    <td className="hidden px-2 py-1.5 text-right font-mono text-slate-400 sm:table-cell">{mine > 0 ? mine : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {view === "RANKINGS" && rows.length > shown && (
        <button onClick={() => setShown((n) => n + PAGE)} className="w-full rounded-lg border border-slate-800 py-2 text-xs text-slate-400 hover:text-white">
          Show more ({rows.length - shown} left)
        </button>
      )}
    </div>
  );
}

function SortButton({ label, k, sortKey, setSortKey }: { label: string; k: SortKey; sortKey: SortKey; setSortKey: (k: SortKey) => void }) {
  return (
    <button onClick={() => setSortKey(k)} aria-pressed={sortKey === k} className={`uppercase ${sortKey === k ? "text-blue-400" : "hover:text-white"}`}>
      {label}{sortKey === k ? " ↓" : ""}
    </button>
  );
}
