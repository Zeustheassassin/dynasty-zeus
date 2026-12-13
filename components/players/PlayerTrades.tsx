"use client";
// ============================================================
// Trades of this player in your leagues (competitor sweep W5, 2026-12-13): on
// the player card, every completed trade that moved him in the leagues on the
// account, whoever made it, from the trades the league-transactions cron keeps
// (league_transactions_cache; lib/helpers/keptTrades.ts). Each trade: the
// league and day, what each team got (the team that got him first), the
// user's own side marked, each piece at today's value, and his own value that
// day beside today's (the saved history, on the card's scale).
// ============================================================
import { useEffect, useMemo, useState } from "react";
import { fetchKeptTrades } from "../../hooks/leagueTransactionsFetch";
import { usePlayerValueHistory } from "../../hooks/usePlayerValueHistory";
import { useLeagueChainIndex } from "../../hooks/useLeagueChain";
import { currentLeagueId } from "../../lib/leagueChain";
import { usePlayers } from "../../lib/PlayersContext";
import { getStoredPickValue } from "../../lib/helpers";
import { leagueAdjustRatio } from "../../lib/helpers/valueHistory";
import { playerTradeRows, utcDay, valueOnDay, type KeptTradeMe, type PlayerTradeRow, type RosterOwnerOf, type TradeSide } from "../../lib/helpers/keptTrades";
import { logger } from "../../lib/logger";
import type { AnnotatedTransaction } from "../../lib/types";
import { Chip } from "../LeagueHub/page/Bars";

const log = logger("components/players/PlayerTrades");

/** Trades shown before "Show all". */
const TRADES_SHOWN = 4;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayLabel = (ms: number) => {
  const d = new Date(ms);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
};
const num = (v: number) => Math.round(v).toLocaleString("en-US");

function useKeptTrades(uid: string | null) {
  const [got, setGot] = useState<{ uid: string; trades: AnnotatedTransaction[] | null; failed: boolean } | null>(null);
  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    fetchKeptTrades(uid).then(
      (trades) => { if (!cancelled) setGot({ uid, trades, failed: false }); },
      (err) => {
        log.warn("kept trades read failed", { err: String(err) });
        if (!cancelled) setGot({ uid, trades: null, failed: true });
      },
    );
    return () => { cancelled = true; };
  }, [uid]);
  const current = got?.uid === uid ? got : null;
  return { trades: current?.trades ?? null, loading: uid != null && current == null, failed: current?.failed ?? false };
}

export interface PlayerTradesProps {
  playerId: string;
  /** His value on the card (the league's format, or FantasyCalc's own with no league). */
  value: number | null | undefined;
  /** FantasyCalc's own value of him today, the saved history's scale. */
  generic: number | null | undefined;
  /** A player's value on the card's scale today. */
  playerValue: (id: string) => number;
  /** The card's pick values (stored pick values by key). */
  pickValues: Record<string, number>;
  /** The signed-in account (the kept trades are per account). */
  uid: string | null;
  /** The user as the kept trades know him; null before Sleeper is linked. */
  me: KeptTradeMe | null;
  rosterOwnerOf?: RosterOwnerOf;
  /** A current league's name by its id (null when it isn't on the account now). */
  leagueNameOf: (leagueId: string) => string | null;
}

export default function PlayerTrades({ playerId, value, generic, playerValue, pickValues, uid, me, rosterOwnerOf, leagueNameOf }: PlayerTradesProps) {
  const players = usePlayers();
  const chain = useLeagueChainIndex();
  const { trades, loading, failed } = useKeptTrades(uid);
  const [all, setAll] = useState(false);

  const rows = useMemo(
    () => (trades ? playerTradeRows(trades, playerId, me ?? { userId: "", names: [] }, rosterOwnerOf) : []),
    [trades, playerId, me, rosterOwnerOf],
  );
  const keptSince = useMemo(() => {
    let min = Infinity;
    for (const t of trades ?? []) min = Math.min(min, Number(t.status_updated || t.created || Infinity));
    return Number.isFinite(min) ? min : null;
  }, [trades]);

  // His value each trade's day, on the card's scale (as the Value over time line).
  const ids = useMemo(() => (rows.length > 0 ? [playerId] : []), [rows.length, playerId]);
  const { historyByPlayer } = usePlayerValueHistory(ids);
  const history = historyByPlayer[playerId];
  const ratio = value != null && value > 0 && generic != null && generic > 0 ? leagueAdjustRatio(value, generic) : 1;
  const thenOf = (row: PlayerTradeRow): number | null => {
    const v = history ? valueOnDay(history, utcDay(row.at)) : null;
    return v != null ? v * ratio : null;
  };

  if (!uid) return <p className="text-ink-3">Sign in to see the trades kept for your leagues.</p>;
  if (loading) return <p className="text-ink-3">Reading the trades kept for your leagues…</p>;
  if (failed) return <p className="text-ink-3">Couldn&apos;t read the trades kept for your leagues.</p>;
  if (rows.length === 0) {
    return <p className="text-ink-3">No trades of him in your leagues{keptSince ? ` since ${dayLabel(keptSince)}` : ""}.</p>;
  }

  const shown = all ? rows : rows.slice(0, TRADES_SHOWN);
  const yours = rows.filter((r) => r.mine).length;
  const now = value != null && value > 0 ? value : null;

  const piece = (side: TradeSide) => {
    const items: { key: string; label: string; val: number; him?: boolean }[] = [];
    for (const pid of side.players) {
      const p = players[pid];
      const name = p?.full_name || `${p?.first_name ?? ""} ${p?.last_name ?? ""}`.trim() || "Unknown player";
      items.push({ key: pid, label: pid === playerId ? name : `${name}${p?.position ? ` ${p.position}` : ""}`, val: pid === playerId ? 0 : playerValue(pid), him: pid === playerId });
    }
    for (const pk of side.picks) {
      items.push({
        key: `${pk.season}-${pk.round}-${pk.originalRosterId}`,
        label: `${pk.season} ${pk.slot ?? `Rd ${pk.round}`}`,
        val: getStoredPickValue(pickValues, pk.slot ? { ...pk.raw, slot: pk.slot } : pk.raw),
      });
    }
    if (side.faab > 0) items.push({ key: "faab", label: `$${side.faab} FAAB`, val: 0 });
    return items;
  };

  return (
    <>
      <p>
        Traded <span className="text-ink">{rows.length}</span> time{rows.length === 1 ? "" : "s"} in your leagues
        {keptSince ? ` since ${dayLabel(keptSince)}` : ""}{yours > 0 ? <>, <span className="text-ink">{yours}</span> by you</> : ""}.
      </p>
      <ul className="space-y-2">
        {shown.map((row) => {
          const then = thenOf(row);
          const move = then != null && now != null && then > 0 ? (now - then) / then : null;
          const name = leagueNameOf(currentLeagueId(chain, row.leagueId)) ?? row.leagueName;
          return (
            <li key={row.transactionId} className="rounded-lg bg-ground px-2.5 py-2">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="min-w-0 truncate font-semibold text-ink">{name}</span>
                <span className="ml-auto shrink-0 text-[12px] text-ink-3">{dayLabel(row.at)}</span>
              </div>
              <div className="mt-1 space-y-1">
                {row.sides.map((side) => {
                  const items = piece(side);
                  return (
                    <div key={side.rosterId} className="flex flex-wrap items-baseline gap-x-1.5">
                      <span className={`shrink-0 ${side.gotHim ? "text-ink" : "text-ink-2"}`}>{side.team}</span>
                      {side.mine && <Chip tone="good">You</Chip>}
                      <span className="text-ink-3">got</span>
                      {items.length === 0 ? <span className="text-ink-3">nothing</span> : items.map((it, i) => (
                        <span key={it.key} className={it.him ? "font-semibold text-gold" : "text-ink-2"}>
                          {it.label}{it.val > 0 && <span className="ml-1 tabular-nums text-[12px] text-ink-3">{num(it.val)}</span>}{i < items.length - 1 ? "," : ""}
                        </span>
                      ))}
                    </div>
                  );
                })}
              </div>
              {then != null && (
                <p className="mt-1 text-[12px] text-ink-3">
                  His value that day <span className="tabular-nums text-ink-2">{num(then)}</span>
                  {now != null && <>; today <span className="tabular-nums text-ink-2">{num(now)}</span>
                    {move != null && Math.abs(move) >= 0.03 && <span className={`ml-1 font-semibold ${move > 0 ? "text-good" : "text-bad"}`}>{move > 0 ? "▲" : "▼"} {Math.round(Math.abs(move) * 100)}%</span>}</>}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {rows.length > TRADES_SHOWN && (
        <button type="button" onClick={() => setAll((v) => !v)} aria-expanded={all}
          className="h-7 text-[12px] font-semibold text-ink-2 hover:text-white">
          {all ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      )}
      <p className="text-[12px] text-ink-3">Every team&apos;s trades in the leagues on your account, as the app keeps them. Pieces at today&apos;s value; his value that day is FantasyCalc&apos;s, at today&apos;s ratio.</p>
    </>
  );
}
