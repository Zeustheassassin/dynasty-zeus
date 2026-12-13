"use client";
// ============================================================
// Trades in other leagues (competitor sweep W10, 2026-12-13): on the player
// card, under the trades in the user's own leagues, the real trades of him
// in leagues the user isn't in, kept by the network-trades cron from a fixed
// sample of the leaguemates' dynasty superflex / 2QB leagues
// (lib/helpers/networkTrades.ts). Each trade: the day, the league's format,
// what the team that got him gave up (each piece at today's value on the
// card's scale), and his own value that day beside today's. No names: the
// teams and leagues are strangers'.
// ============================================================
import { useEffect, useMemo, useState } from "react";
import { fetchNetworkTrades, NetworkTradesMissing } from "../../hooks/networkTradesFetch";
import { usePlayerValueHistory } from "../../hooks/usePlayerValueHistory";
import { useLeagueChainIndex } from "../../hooks/useLeagueChain";
import { currentLeagueId } from "../../lib/leagueChain";
import { usePlayers } from "../../lib/PlayersContext";
import { getStoredPickValue } from "../../lib/helpers";
import { leagueAdjustRatio } from "../../lib/helpers/valueHistory";
import { utcDay, valueOnDay } from "../../lib/helpers/keptTrades";
import { formatLabel, NETWORK_TRADE_LEAGUES, outsideTradeView, tradesWithin, type NetworkTradeRow, type NetworkTradeSide, type OutsideTradeView } from "../../lib/helpers/networkTrades";
import { logger } from "../../lib/logger";

const log = logger("components/players/OutsideTrades");

const TRADES_SHOWN = 4;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayLabel = (ms: number) => {
  const d = new Date(ms);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
};
const num = (v: number) => Math.round(v).toLocaleString("en-US");
const ordinal = (n: number) => (n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`);

type Read = { playerId: string; rows: NetworkTradeRow[] | null; state: "ok" | "missing" | "failed"; readAt: number };

function useNetworkTrades(playerId: string, signedIn: boolean) {
  const [got, setGot] = useState<Read | null>(null);
  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    fetchNetworkTrades(playerId).then(
      (rows) => { if (!cancelled) setGot({ playerId, rows, state: "ok", readAt: Date.now() }); },
      (err) => {
        if (!(err instanceof NetworkTradesMissing)) log.warn("network trades read failed", { err: String(err) });
        if (!cancelled) setGot({ playerId, rows: null, state: err instanceof NetworkTradesMissing ? "missing" : "failed", readAt: Date.now() });
      },
    );
    return () => { cancelled = true; };
  }, [playerId, signedIn]);
  const current = got?.playerId === playerId ? got : null;
  return { rows: current?.rows ?? null, state: current?.state ?? null, readAt: current?.readAt ?? 0, loading: signedIn && current == null };
}

export interface OutsideTradesProps {
  playerId: string;
  /** His value on the card (the league's format, or FantasyCalc's own with no league). */
  value: number | null | undefined;
  /** FantasyCalc's own value of him today, the saved history's scale. */
  generic: number | null | undefined;
  playerValue: (id: string) => number;
  pickValues: Record<string, number>;
  signedIn: boolean;
  /** A current league's name by its id (null when it isn't on the account): a trade in one of his own leagues is left out here. */
  leagueNameOf: (leagueId: string) => string | null;
  /** The picked league, for "Only {n}-team leagues". */
  league: { name: string; teams: number } | null;
}

export default function OutsideTrades({ playerId, value, generic, playerValue, pickValues, signedIn, leagueNameOf, league }: OutsideTradesProps) {
  const players = usePlayers();
  const chain = useLeagueChainIndex();
  const { rows, state, readAt, loading } = useNetworkTrades(playerId, signedIn);
  const [all, setAll] = useState(false);
  const [sameSize, setSameSize] = useState(false);

  const views = useMemo(() => (rows ?? [])
    .filter((r) => leagueNameOf(currentLeagueId(chain, r.league_id)) == null)
    .map((r) => outsideTradeView(r, playerId))
    .filter((v): v is OutsideTradeView => v != null), [rows, playerId, leagueNameOf, chain]);
  const sizeOn = sameSize && league != null;
  const shownViews = sizeOn ? views.filter((v) => v.format.teams === league.teams) : views;

  const ids = useMemo(() => (views.length > 0 ? [playerId] : []), [views.length, playerId]);
  const { historyByPlayer } = usePlayerValueHistory(ids);
  const history = historyByPlayer[playerId];
  const ratio = value != null && value > 0 && generic != null && generic > 0 ? leagueAdjustRatio(value, generic) : 1;
  const now = value != null && value > 0 ? value : null;

  if (!signedIn) return <p className="text-ink-3">Sign in to see trades of him in other leagues.</p>;
  if (loading) return <p className="text-ink-3">Reading trades in other leagues…</p>;
  if (state === "missing") return <p className="text-ink-3">Trades in other leagues aren&apos;t being kept yet.</p>;
  if (state === "failed") return <p className="text-ink-3">Couldn&apos;t read trades in other leagues.</p>;

  const foot = <p className="text-[12px] text-ink-3">Real trades in {NETWORK_TRADE_LEAGUES.toLocaleString("en-US")} dynasty superflex leagues your leaguemates play in (a fixed sample, read from Sleeper daily){views.length >= 100 ? "; the newest 100" : ""}. Pieces at today&apos;s value; his value that day is FantasyCalc&apos;s, at today&apos;s ratio.</p>;
  if (views.length === 0) return <><p className="text-ink-3">No trades of him kept from other leagues yet.</p>{foot}</>;

  const recent = tradesWithin(views, 30, readAt);
  const list = all ? shownViews : shownViews.slice(0, TRADES_SHOWN);

  const pieces = (side: NetworkTradeSide, skip?: string) => {
    const items: { key: string; label: string; val: number }[] = [];
    for (const pid of side.players) {
      if (pid === skip) continue;
      const p = players[pid];
      const name = p?.full_name || `${p?.first_name ?? ""} ${p?.last_name ?? ""}`.trim() || "Unknown player";
      items.push({ key: pid, label: `${name}${p?.position ? ` ${p.position}` : ""}`, val: playerValue(pid) });
    }
    for (const pk of side.picks) {
      items.push({ key: `${pk.season}-${pk.round}-${pk.from}`, label: `${pk.season} ${ordinal(pk.round)}`, val: getStoredPickValue(pickValues, { season: pk.season, round: pk.round }) });
    }
    if (side.faab > 0) items.push({ key: "faab", label: `$${side.faab} FAAB`, val: 0 });
    return items;
  };
  const line = (items: { key: string; label: string; val: number }[]) => items.length === 0
    ? <span className="text-ink-3">nothing</span>
    : items.map((it, i) => (
      <span key={it.key} className="text-ink-2">
        {it.label}{it.val > 0 && <span className="ml-1 tabular-nums text-[12px] text-ink-3">{num(it.val)}</span>}{i < items.length - 1 ? "," : ""}
      </span>
    ));

  return (
    <>
      <p>
        Traded <span className="text-ink">{views.length}{views.length >= 100 ? "+" : ""}</span> time{views.length === 1 ? "" : "s"} in other leagues
        {recent > 0 ? <>, <span className="text-ink">{recent}</span> in the last 30 days</> : ""}.
      </p>
      {league != null && (
        <label className="flex items-center gap-2 text-[12px] text-ink-2">
          <input type="checkbox" checked={sameSize} onChange={(e) => { setSameSize(e.target.checked); setAll(false); }} />
          Only {league.teams}-team leagues, like {league.name}
        </label>
      )}
      {list.length === 0 ? <p className="text-ink-3">None in {league?.teams}-team leagues.</p> : (
        <ul className="space-y-2">
          {list.map((v) => {
            const then = history ? valueOnDay(history, utcDay(v.at)) : null;
            const thenScaled = then != null ? then * ratio : null;
            const move = thenScaled != null && now != null && thenScaled > 0 ? (now - thenScaled) / thenScaled : null;
            const withHim = pieces(v.got, playerId);
            return (
              <li key={v.id} className="rounded-lg bg-ground px-2.5 py-2">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="min-w-0 truncate text-ink-2">{formatLabel(v.format)}</span>
                  <span className="ml-auto shrink-0 text-[12px] text-ink-3">{dayLabel(v.at)}</span>
                </div>
                <div className="mt-1 space-y-1">
                  <div className="flex flex-wrap items-baseline gap-x-1.5">
                    <span className="shrink-0 text-ink-3">Got him</span>
                    {withHim.length > 0 && <><span className="text-ink-3">and</span>{line(withHim)}</>}
                  </div>
                  {v.others.map((side) => (
                    <div key={side.roster} className="flex flex-wrap items-baseline gap-x-1.5">
                      <span className="shrink-0 text-ink-3">{v.others.length > 1 ? `Team ${side.roster} got` : "For"}</span>
                      {line(pieces(side))}
                    </div>
                  ))}
                </div>
                {thenScaled != null && (
                  <p className="mt-1 text-[12px] text-ink-3">
                    His value that day <span className="tabular-nums text-ink-2">{num(thenScaled)}</span>
                    {now != null && <>; today <span className="tabular-nums text-ink-2">{num(now)}</span>
                      {move != null && Math.abs(move) >= 0.03 && <span className={`ml-1 font-semibold ${move > 0 ? "text-good" : "text-bad"}`}>{move > 0 ? "▲" : "▼"} {Math.round(Math.abs(move) * 100)}%</span>}</>}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {shownViews.length > TRADES_SHOWN && (
        <button type="button" onClick={() => setAll((x) => !x)} aria-expanded={all}
          className="h-7 text-[12px] font-semibold text-ink-2 hover:text-white">
          {all ? "Show fewer" : `Show all ${shownViews.length}`}
        </button>
      )}
      {foot}
    </>
  );
}
