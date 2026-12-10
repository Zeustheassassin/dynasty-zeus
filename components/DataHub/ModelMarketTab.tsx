"use client";
import { useMemo, useState } from "react";
import { usePlayers } from "../../lib/PlayersContext";
import { useLeague } from "../../lib/LeagueContext";
import { useRememberedState } from "../../lib/hooks/useRememberedState";
import { MODEL_POSITIONS, MODEL_VALUE, useModelMarket, type ValueMode } from "../../hooks/useModelMarket";
import { buySellLists, SHORT_SEASON_GAMES, VALUE_DECAY, type PlayerSeasons, type RankedPlayer } from "../../lib/projections/modelValue";
import type { ModelPosition } from "../../lib/projections/playerLayer";
import { lineupSlotLabel } from "../../lib/helpers/lineup";
import EmptyState from "../ui/EmptyState";
import DataTable, { type Column } from "../ui/DataTable";
import Segmented, { SEARCH_CLASS } from "../ui/Segmented";
import { PlayerPhoto } from "../ui/Media";
import { Chip } from "../LeagueHub/page/Bars";
import type { ShareEntry } from "./dataHubTypes";

// ============================================================
// Players → Model vs Market (stage 17 of the 2026-11-29 prediction-model
// plan; the user's F5 answer, 12/01): the projection model's rank next to
// the market's (FantasyCalc, league-adjusted), dynasty and redraft, for the
// selected league's format; Buy = the model well above the market, Sell =
// the market well above the model (lib/projections/modelValue.ts). Its
// Rankings view is where the retired Rankings tab folded in. Site revamp R10
// (2026-12-03): the shared table and the inputs from hooks/useModelMarket.ts
// (the player card reads the same).
// ============================================================

type View = "RANKINGS" | "BUY" | "SELL";
const PAGE = 150;

interface ModelMarketTabProps {
  /** The user's leagues each player is on (Players' shares). */
  shares: Record<string, ShareEntry>;
  totalLeagues: number;
  /** 0 outside the regular season: next season is the redraft horizon. */
  currentNflWeek: number;
  openPlayer: (id: string) => void;
}

interface Row extends RankedPlayer {
  name: string;
  team: string | null;
  s: PlayerSeasons | undefined;
  mine: number;
}

const fmt = (v: number) => Math.round(v).toLocaleString();
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v)).toLocaleString()}`;
const rankLabel = (overall: number | null, pos: number | null, p: string) => (overall == null ? "—" : `${overall}`) + (pos == null ? "" : ` · ${p}${pos}`);

export default function ModelMarketTab({ shares, totalLeagues, currentNflWeek, openPlayer }: ModelMarketTabProps) {
  const players = usePlayers();
  const { selectedLeague, rosters } = useLeague();
  const { outlook, slots, teams, seasons, seasonsById, result, ranked: rankedBoth } = useModelMarket(selectedLeague, rosters.length, currentNflWeek);

  const [mode, setMode] = useRememberedState<ValueMode>("table:model-market:mode", "dynasty");
  const [view, setView] = useState<View>("RANKINGS");
  const [pos, setPos] = useRememberedState<"ALL" | ModelPosition>("table:model-market:pos", "ALL");
  const [search, setSearch] = useState("");

  const ranked = rankedBoth[mode];
  const lists = useMemo(() => buySellLists(ranked, 60), [ranked]);

  const rows = useMemo((): Row[] => {
    const q = search.trim().toLowerCase();
    const base = view === "BUY" ? lists.buy : view === "SELL" ? lists.sell : ranked;
    return base.flatMap((r) => {
      const s = seasonsById.get(r.id);
      const p = players[r.id];
      const name = p?.full_name ?? s?.name ?? r.id;
      if (pos !== "ALL" && r.pos !== pos) return [];
      if (q && !name.toLowerCase().includes(q)) return [];
      return [{ ...r, name, team: p?.team || s?.team || null, s, mine: shares[r.id]?.count ?? 0 }];
    });
  }, [view, lists, ranked, pos, search, players, seasonsById, shares]);

  const yearsShown = seasons.find((s) => s.seasons.length > 0)?.seasons.length ?? 0;

  const columns = useMemo((): Column<Row>[] => {
    const big = Number.MAX_SAFE_INTEGER;
    return [
      {
        id: "player", label: "Player", align: "left", sortValue: (r) => r.name, firstDir: "asc",
        render: (r) => {
          const short = r.s?.baseGames != null && r.s.baseGames < SHORT_SEASON_GAMES;
          return (
            <span className="flex min-w-0 max-w-[20rem] items-center gap-2">
              <PlayerPhoto playerId={r.id} name={r.name} size={28} />
              <span className="text-[12px] text-ink-3">{r.pos}</span>
              <button type="button" onClick={() => openPlayer(r.id)} className="min-w-0 truncate text-left font-medium text-ink decoration-ink-3 underline-offset-2 hover:underline">{r.name}</button>
              <span className="text-[12px] text-ink-3">{r.team || "FA"}{r.s?.age != null ? ` · ${Math.floor(r.s.age)}` : ""}</span>
              {r.s?.rookie && <Chip>Rookie</Chip>}
              {short && <Chip>{r.s?.lost ? "Lost season" : "Short season"}</Chip>}
            </span>
          );
        },
      },
      {
        id: "modelRank", label: "Model rank", name: "Model rank", align: "left", firstDir: "asc",
        sortValue: (r) => r.modelRank ?? big, render: (r) => <span className="text-ink">{rankLabel(r.modelRank, r.modelPosRank, r.pos)}</span>,
      },
      {
        id: "marketRank", label: "Market rank", name: "Market rank", align: "left", firstDir: "asc",
        sortValue: (r) => r.marketRank ?? big, render: (r) => <span className="text-ink-2">{rankLabel(r.marketRank, r.marketPosRank, r.pos)}</span>,
      },
      {
        id: "model", label: "Model", sortValue: (r) => (r.modelRank == null ? null : r.model),
        note: "Points above a replacement starter, on the market's scale (the same total, shared out by the model).",
        render: (r) => <span className="text-ink">{r.modelRank == null ? "—" : fmt(r.model)}</span>,
      },
      {
        id: "market", label: "Market", sortValue: (r) => (r.market > 0 ? r.market : null),
        note: "FantasyCalc, adjusted to this league.",
        render: (r) => <span className="text-ink-2">{r.market > 0 ? fmt(r.market) : "—"}</span>,
      },
      {
        id: "gap", label: "Gap", sortValue: (r) => (r.modelRank == null ? null : r.gap),
        note: "Model minus market. Plus: the model likes him more than the market does.",
        render: (r) => (
          <span className={r.modelRank == null ? "text-ink-3" : r.gap > 0 ? "text-good" : r.gap < 0 ? "text-bad" : "text-ink-2"}>
            {r.modelRank == null ? "—" : signed(r.gap)}
          </span>
        ),
      },
      {
        id: "ros", label: "ROS", core: currentNflWeek > 0, sortValue: (r) => r.s?.ros ?? null,
        note: "Expected points still to come this season.",
        render: (r) => <span className="text-ink-2">{r.s?.ros != null ? fmt(r.s.ros) : "—"}</span>,
      },
      ...Array.from({ length: yearsShown }, (_, k): Column<Row> => ({
        id: `y${k + 1}`, label: `Y${k + 1}`, core: false, sortValue: (r) => r.s?.seasons[k] ?? null,
        note: k === 0 ? "Next season's expected points (points a game × expected games)." : `Expected points ${k + 1} seasons out.`,
        render: (r) => <span className="text-ink-2">{r.s?.seasons[k] != null ? fmt(r.s.seasons[k]) : "—"}</span>,
      })),
      {
        id: "mine", label: "Yours", sortValue: (r) => r.mine,
        note: `How many of your ${totalLeagues} leagues you have him in.`,
        render: (r) => <span className="text-ink-2">{r.mine > 0 ? r.mine : ""}</span>,
      },
    ];
  }, [openPlayer, currentNflWeek, yearsShown, totalLeagues]);

  if (!selectedLeague) return <EmptyState>Pick a league first (in the sidebar): the values are for its format.</EmptyState>;
  if (outlook.status === "loading" || outlook.status === "off") return <div className="h-64 animate-pulse rounded-[14px] bg-card" />;
  if (outlook.status === "error") return <EmptyState>Couldn&apos;t read the model&apos;s saves. Try again in a minute.</EmptyState>;
  if (!result) return <EmptyState>The model has no rest-of-season or next-season save yet (the projection cron writes one each morning).</EmptyState>;

  const slotText = slots.map((s) => lineupSlotLabel(s)).join(" ");
  const horizonText = result.redraftHorizon === "ros" ? "the rest of this season" : "next season";
  const repl = result.replacement.next;
  const savedAt = outlook.rosRun?.taken_at ?? outlook.nextRun?.taken_at ?? null;

  return (
    <div className="space-y-3">
      <div className="space-y-1 text-[13px] text-ink-2">
        <p>
          The projection model&apos;s value next to the market&apos;s for <strong className="text-ink">{selectedLeague.name}</strong>{" "}
          ({teams} teams · {slotText} · its scoring). Market = FantasyCalc, adjusted to this league. Model = points above a replacement starter
          {mode === "dynasty" ? `: ${horizonText === "the rest of this season" ? "the rest of this season, then " : ""}next season and the 3 after it, each later one × ${VALUE_DECAY}` : ` over ${horizonText}`},
          on the market&apos;s scale (the same total, shared out by the model).
        </p>
        <details className="text-[12px] text-ink-3">
          <summary className="cursor-pointer text-ink-2">How the model value works</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            <li>Each season&apos;s expected points come from the model&apos;s saves{savedAt ? ` (${new Date(savedAt).toLocaleDateString()})` : ""}: the rest-of-season lines with each week&apos;s chance to play, then next season&apos;s points a game × expected games.</li>
            <li>Seasons after next: next season × what players of his position and age went on to score in those seasons next to their next one, 2014–2025, retirements and lost jobs included (e.g. a 27-year-old RB: {(MODEL_VALUE.pos.RB.later.find((l) => l.age === 27)?.k ?? []).join(" / ")}; WR: {(MODEL_VALUE.pos.WR.later.find((l) => l.age === 27)?.k ?? []).join(" / ")}). Rookies&apos; years 2–3 come from the rookie model.</li>
            <li>Replacement = the best player left once every team fills its starting lineup{repl ? ` (next season: QB ${fmt(repl.QB)}, RB ${fmt(repl.RB)}, WR ${fmt(repl.WR)}, TE ${fmt(repl.TE)} points)` : ""}. Points above it are counted with the season&apos;s spread, so a player projected right at replacement keeps some value and the spread widens each season further out.</li>
            <li>Gaps worth listing: at least 500 and 25% of the larger side, a player either side has at 1,000+. Players the model has no line for (prospects, long absences) have a market rank only.</li>
            <li>&quot;Short season&quot;: under {SHORT_SEASON_GAMES} games this season. The model carries part of the missed time into next season&apos;s games, less of it when the games were missed on injured reserve (starters hurt that way came back for about two more games the next season than players who simply didn&apos;t play) and less again for a high pick coming off his rookie year. &quot;Lost season&quot;: a veteran on injured reserve with under 4 games is read from his last season instead, a year on; running backs and receivers who missed a year came back at about three quarters of that line, quarterbacks and tight ends at all of it. A rookie with under 4 games has a line only as an early pick at running back or receiver.</li>
          </ul>
        </details>
      </div>

      {view !== "RANKINGS" && (
        <p className="text-[13px] text-ink-3">
          {view === "BUY"
            ? "The model values these players well above the market: worth asking about. Yours = how many of your leagues you already have him in."
            : "The market values these players well above the model: worth shopping. Yours = how many of your leagues you have him in."}
        </p>
      )}

      <DataTable
        key={view}
        id={view === "RANKINGS" ? "model-market" : `model-market-${view.toLowerCase()}`}
        label="Model vs market"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        defaultSort={view === "RANKINGS" ? { col: "modelRank", dir: "asc" } : null}
        sortedNote={view === "RANKINGS" ? "Sorted by model rank" : "Sorted by gap"}
        pageSize={view === "RANKINGS" ? PAGE : undefined}
        emptyText="No players match."
        toolbar={(
          <>
            <Segmented label="Value" value={mode} onChange={setMode} options={[{ id: "dynasty", label: "Dynasty" }, { id: "redraft", label: "Redraft" }]} />
            <Segmented label="View" value={view} onChange={setView}
              options={[{ id: "RANKINGS", label: "Rankings" }, { id: "BUY", label: `Buy (${lists.buy.length})` }, { id: "SELL", label: `Sell (${lists.sell.length})` }]} />
            <Segmented label="Position" value={pos} onChange={setPos} options={(["ALL", ...MODEL_POSITIONS] as const).map((p) => ({ id: p, label: p === "ALL" ? "All" : p }))} />
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search players" aria-label="Search players" className={SEARCH_CLASS} />
          </>
        )}
      />
    </div>
  );
}
