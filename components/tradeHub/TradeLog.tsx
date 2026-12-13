"use client";
// ============================================================
// Completed trades, every league (site revamp R9: the Trade screen's History
// tab, the full record). The last 30 days come from Sleeper (pick slots
// resolved); everything older comes from the trades the league-transactions
// cron keeps (since January 2026; his roster in one is read by name, as the
// kept owner map holds names: lib/helpers/keptTrades.ts). Values are today's. Which leagues show is the
// History tab's call (2026-12-06: its two pills, every league or the selected
// one); a trade kept under an earlier season's id counts as its league's.
// ============================================================
import { useRefreshSpot } from "../../lib/RefreshSpotContext";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { getStoredPickValue, formatRelativeDate } from "../../lib/helpers";
import type { TradeAttempt, SleeperUser, SleeperTradedPick, AnnotatedTransaction } from "../../lib/types";
import type { AnnotatedTrade } from "../../hooks/useUserTrades";
import { fetchKeptTrades } from "../../hooks/leagueTransactionsFetch";
import { myRosterInKeptTrade, type KeptTradeMe, type RosterOwnerOf } from "../../lib/helpers/keptTrades";
import { useLeagueChainIndex } from "../../hooks/useLeagueChain";
import { currentLeagueId } from "../../lib/leagueChain";
import { usePlayers } from "../../lib/PlayersContext";
import { useValues } from "../../lib/ValuesContext";
import { logger } from "../../lib/logger";
import { Card } from "../ui/Card";
import ErrorBanner from "../ErrorBanner";

const log = logger("components/tradeHub/TradeLog");
const PAGE = 20;

interface TradeLogProps {
  tradeHubData: AnnotatedTrade[] | null;
  loadingTradeHub: boolean;
  tradeHubError: string | null;
  tradeHubUserId: string | null;
  user: SleeperUser | null;
  loadUserTrades: (ownerId: string, bypass?: boolean) => void;
  onMarkAttempted: (attempt: Omit<TradeAttempt, "id" | "user_id" | "attempted_at" | "resolved_at">) => Promise<void>;
  /** The signed-in account (the kept trades are per account). */
  uid: string | null;
  /** Who holds a roster in a league today (the kept trades name their owners; this is the fallback). */
  rosterOwnerOf: RosterOwnerOf;
  /** The one league to show (the History tab's league pill); null: every league. */
  leagueId: string | null;
}

/** A kept trade in the shape of a fresh one. */
export function fromCache(t: AnnotatedTransaction, me: KeptTradeMe, rosterOwnerOf?: RosterOwnerOf): AnnotatedTrade | null {
  const myRosterId = myRosterInKeptTrade(t, me, rosterOwnerOf);
  if (myRosterId == null) return null;
  // The kept map names each roster's owner (no user ids).
  const rosterToOwner: Record<number, string> = {}, rosterToName: Record<number, string> = {};
  for (const [rid, name] of Object.entries(t.rosterOwnerMap ?? {})) {
    if (name) rosterToName[Number(rid)] = name;
  }
  if (me.userId) rosterToOwner[myRosterId] = me.userId;
  return {
    ...t,
    draft_picks: (t.draft_picks ?? []).map((p) => ({ ...p, resolvedSlot: `${p.season} Rd ${p.round}` })),
    myRosterId, rosterToOwner, rosterToName,
  };
}

function TradeLog({ tradeHubData, loadingTradeHub, tradeHubError, tradeHubUserId, user, loadUserTrades, onMarkAttempted, uid, rosterOwnerOf, leagueId }: TradeLogProps) {
  const players = usePlayers();
  const { leagueAdjustedFcValues: calcFcValues, pickFcValues } = useValues();
  const [logged, setLogged] = useState<Set<string>>(new Set());
  const [kept, setKept] = useState<{ uid: string; trades: AnnotatedTransaction[] } | null>(null);
  const [keptError, setKeptError] = useState<string | null>(null);
  const chain = useLeagueChainIndex();
  // How many trades show: back to one page whenever the league shown changes.
  const [page, setPage] = useState({ leagueId, shown: PAGE });
  const shown = page.leagueId === leagueId ? page.shown : PAGE;

  const me = user?.user_id ?? null;
  const isMyData = tradeHubUserId === me && tradeHubData != null;

  // The last 30 days from Sleeper: once per visit for this account (site revamp R2: no Load buttons).
  const askedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!me || isMyData || loadingTradeHub || askedForRef.current === me) return;
    askedForRef.current = me;
    loadUserTrades(me);
  }, [me, isMyData, loadingTradeHub, loadUserTrades]);

  // Everything older, from the kept trades.
  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    fetchKeptTrades(uid)
      .then((trades) => { if (!cancelled) { setKept({ uid, trades }); setKeptError(null); } })
      .catch((err) => { if (!cancelled) { log.warn("trade history read failed", { err: String(err) }); setKeptError("Couldn’t read your older trades — try again in a minute."); } });
    return () => { cancelled = true; };
  }, [uid]);

  // The top bar's refresh (site revamp R2).
  useRefreshSpot({
    id: "trade-log",
    label: "Bypass the caches and re-read your trades from Sleeper",
    updatedAt: null,
    busy: loadingTradeHub,
    disabled: !me,
    onRefresh: () => { if (me) loadUserTrades(me, true); },
  });

  const trades = useMemo(() => {
    const byId = new Map<string, AnnotatedTrade>();
    for (const t of isMyData ? tradeHubData ?? [] : []) byId.set(String(t.transaction_id), t);
    if (kept && kept.uid === uid && me) {
      const mine: KeptTradeMe = { userId: me, names: [user?.display_name, user?.username] };
      for (const t of kept.trades) {
        if (byId.has(String(t.transaction_id))) continue;
        const shaped = fromCache(t, mine, rosterOwnerOf);
        if (shaped) byId.set(String(t.transaction_id), shaped);
      }
    }
    return [...byId.values()].filter((t) => !leagueId || currentLeagueId(chain, String(t.leagueId)) === leagueId).sort((a, b) => Number(b.status_updated ?? b.created) - Number(a.status_updated ?? a.created));
  }, [isMyData, tradeHubData, kept, uid, me, user?.display_name, user?.username, rosterOwnerOf, leagueId, chain]);

  const val = (pid: string) => (calcFcValues as Record<string, number>)[pid] ?? 0;
  const pickVal = (p: SleeperTradedPick) => {
    const slotPart = p.resolvedSlot?.match(/(\d+\.\d+)$/)?.[1];
    return getStoredPickValue(pickFcValues, slotPart ? { ...p, slot: slotPart } : p);
  };
  const liveReading = !!me && (loadingTradeHub || !isMyData) && !tradeHubError;
  const loading = liveReading || (!kept && !keptError);

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <h2 className="mr-auto text-base font-semibold text-ink">Completed trades <span className="text-sm font-normal text-ink-3">· {trades.length}, values today’s</span></h2>
      </div>
      {loading && <p className="text-sm text-ink-3">{trades.length > 0 ? "Reading the last 30 days from Sleeper…" : "Reading your trades…"}</p>}
      {!loadingTradeHub && tradeHubUserId === me && <ErrorBanner message={tradeHubError} onRetry={() => { if (me) loadUserTrades(me, true); }} />}
      {keptError && <ErrorBanner message={keptError} />}
      {!loading && trades.length === 0 && <Card><p className="text-sm text-ink-3">No completed trades{leagueId ? " in this league" : ""} on record.</p></Card>}

      {trades.slice(0, shown).map((trade, i) => {
        const myRosterId = trade.myRosterId;
        const row = (pid: string) => ({ player_id: pid, name: players[pid]?.full_name || "Unknown", pos: players[pid]?.position || "", val: val(pid) });
        const received = Object.entries(trade.adds || {}).filter(([, rid]) => rid === myRosterId).map(([pid]) => row(pid));
        const given = Object.entries(trade.adds || {}).filter(([pid, rid]) => rid !== myRosterId && (trade.drops ?? {})[pid] === myRosterId).map(([pid]) => row(pid));
        const label = (p: SleeperTradedPick) => p.resolvedSlot ?? `${p.season} Rd ${p.round}`;
        const picksReceived = (trade.draft_picks || []).filter((p) => p.owner_id === myRosterId).map((p) => ({ name: label(p), pos: "PICK", val: pickVal(p) }));
        const picksGiven = (trade.draft_picks || []).filter((p) => p.previous_owner_id === myRosterId).map((p) => ({ name: label(p), pos: "PICK", val: pickVal(p) }));
        const allReceived = [...received, ...picksReceived], allGiven = [...given, ...picksGiven];
        const giveTotal = allGiven.reduce((s, x) => s + x.val, 0), recvTotal = allReceived.reduce((s, x) => s + x.val, 0);
        const net = recvTotal - giveTotal;
        const partners = new Set<number>();
        for (const rid of trade.roster_ids ?? []) if (Number(rid) !== Number(myRosterId)) partners.add(Number(rid));
        const partnerLabel = [...partners].map((rid) => trade.rosterToName?.[rid] ?? null).filter(Boolean).join(", ") || null;
        const txKey = trade.transaction_id ? String(trade.transaction_id) : String(i);
        const side = (title: string, items: { name: string; pos: string; val: number }[]) => (
          <div className="min-w-0">
            <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3">{title}</div>
            <ul className="mt-1 space-y-1">
              {items.map((item, idx) => (
                <li key={`${item.name}-${idx}`} className="flex items-center justify-between gap-2 rounded-lg bg-raised px-2.5 py-1.5 text-[13px]">
                  <span className="truncate text-ink">{item.name} <span className="text-ink-3">{item.pos}</span></span>
                  {item.val > 0 && <span className="shrink-0 tabular-nums text-ink-3">{item.val.toLocaleString()}</span>}
                </li>
              ))}
              {items.length === 0 && <li className="text-[13px] text-ink-3">—</li>}
            </ul>
          </div>
        );
        return (
          <Card key={txKey}>
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="text-sm font-semibold text-ink">{trade.leagueName}</span>
              {partnerLabel && <span className="text-[12px] text-ink-3">with {partnerLabel}</span>}
              <span className="ml-auto flex items-baseline gap-2">
                {giveTotal > 0 && recvTotal > 0 && (
                  <span className={`text-[12px] font-semibold tabular-nums ${Math.abs(net) <= 300 ? "text-ink-2" : net > 0 ? "text-good" : "text-bad"}`} title="Today's values, added up plainly">
                    {Math.abs(net) <= 300 ? "About even today" : net > 0 ? `+${net.toLocaleString()} today` : `−${Math.abs(net).toLocaleString()} today`}
                  </span>
                )}
                <span className="text-[12px] text-ink-3">{formatRelativeDate(Number(trade.status_updated ?? trade.created))}</span>
              </span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              {side("You gave", allGiven)}
              {side("You got", allReceived)}
            </div>
            <div className="mt-3 flex justify-end">
              <button
                type="button"
                disabled={logged.has(txKey)}
                onClick={async () => {
                  await onMarkAttempted({
                    league_id: trade.leagueId,
                    partner_roster_id: [...partners][0] ?? 0,
                    partner_name: partnerLabel || "Unknown",
                    give_players: given.map((g) => ({ player_id: g.player_id, name: g.name, position: g.pos, value: g.val })),
                    give_picks: picksGiven.map((p) => ({ key: p.name, label: p.name, value: p.val })),
                    receive_players: received.map((r) => ({ player_id: r.player_id, name: r.name, position: r.pos, value: r.val })),
                    receive_picks: picksReceived.map((p) => ({ key: p.name, label: p.name, value: p.val })),
                    // A completed trade, not an offer the app saw go out; Sleeper says who proposed it.
                    source: "TRADE_LOG",
                    initiated_by: trade.creator && me && trade.creator !== me ? "THEM" : "ME",
                    status: "ACCEPTED",
                    counter_details: null,
                  });
                  setLogged((prev) => new Set([...prev, txKey]));
                }}
                className={`text-[12px] font-semibold transition ${logged.has(txKey) ? "cursor-default text-good" : "text-ink-3 hover:text-ink"}`}
              >
                {logged.has(txKey) ? "✓ In your offer log" : "Add to your offer log"}
              </button>
            </div>
          </Card>
        );
      })}
      {trades.length > shown && (
        <button type="button" onClick={() => setPage({ leagueId, shown: shown + PAGE })} className="h-[34px] w-full rounded-[9px] border border-line-strong text-[13px] font-semibold text-ink-2 transition hover:border-ink-3 hover:text-ink">
          Show {Math.min(PAGE, trades.length - shown)} more of {trades.length - shown}
        </button>
      )}
    </section>
  );
}

export default React.memo(TradeLog);
