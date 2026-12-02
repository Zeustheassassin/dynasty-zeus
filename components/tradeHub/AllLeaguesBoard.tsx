"use client";
// ============================================================
// The Finder's All leagues view (stage 28 of the 2026-11-30 Trade Finder
// rework plan): the best offers on every league's board in one list, and a
// player bought or sold wherever an offer for him fits the user's team. The
// boards are built by hooks/useAllLeagueBoards.ts, kept on the device, and
// rebuilt in the background when stale. A row is the offer in short: "Open in
// league" makes that league the selected one and shows the owner's board,
// where the full card is.
// ============================================================
import React, { useMemo, useState } from "react";
import type { LeagueOverviewEntry, SleeperPlayer } from "../../lib/types";
import { usePlayers } from "../../lib/PlayersContext";
import { useValues } from "../../lib/ValuesContext";
import { mergeAllLeagues, ALL_LEAGUES_FRESH_MS, ALL_LEAGUES_PER_LEAGUE, type AllLeagueOffer, type OfferPiece } from "../../lib/helpers/generator/allLeagues";
import { PURPOSE_LABEL } from "../../lib/helpers/generator/tradeBoard";
import type { AllLeagueBoards, PlayerSearch } from "../../hooks/useAllLeagueBoards";
import { Card } from "../ui/Card";
import { chancePct } from "./BoardCard";
import { FinderSearchInput } from "./FinderSearch";
import type { PlayerWithValue } from "./shared";

const signed = (x: number): string => `${x >= 0 ? "+" : "−"}${Math.abs(Math.round(x)).toLocaleString("en-US")}`;
const pieceText = (p: OfferPiece): string => (p.kind === "player" ? `${p.name} (${p.pos}${p.age != null ? ` ${p.age}` : ""}, ${p.market.toLocaleString("en-US")})` : `${p.label} (${p.market.toLocaleString("en-US")})`);
const ago = (ms: number): string => {
  const min = Math.round(ms / 60_000);
  if (min < 2) return "just now";
  if (min < 90) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 36 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
};

function OfferRow({ offer, sent, onSent, onDiscard, onOpen, showLeague = true }: {
  offer: AllLeagueOffer; sent: boolean;
  onSent: (o: AllLeagueOffer) => void; onDiscard: (o: AllLeagueOffer) => void; onOpen: (o: AllLeagueOffer) => void;
  showLeague?: boolean;
}) {
  const oneIn = offer.chance > 0 ? Math.max(1, Math.round(1 / offer.chance)) : null;
  return (
    <li className="rounded-lg border border-slate-700/70 bg-slate-900/60 px-3 py-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 text-[11px] text-slate-400">
          {showLeague && <span className="font-semibold text-slate-200">{offer.leagueName}</span>}
          {showLeague && " · "}to <span className="text-slate-300">{offer.partnerName}</span>
          <span className="text-slate-500"> · {PURPOSE_LABEL[offer.purpose]} · {offer.shape}{offer.longShot ? " · long shot, big gain" : ""}</span>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-sm font-bold tabular-nums text-slate-100">{chancePct(offer.chance)}</div>
          {oneIn && <div className="text-[10px] text-slate-500">1 in {oneIn}</div>}
        </div>
      </div>
      <p className="mt-1 text-xs text-slate-300"><span className="text-slate-500">You give </span>{offer.give.map(pieceText).join(" + ")}</p>
      <p className="text-xs text-slate-300"><span className="text-slate-500">You get </span>{offer.get.map(pieceText).join(" + ")}</p>
      <p className="mt-1 text-[11px] text-slate-500">
        Worth <span className={offer.gain >= 0 ? "text-emerald-300" : "text-red-300"}>{signed(offer.gain)}</span> to your team, {signed(offer.theirs)} to his · market {offer.edge >= 0 ? "you " : "him "}{Math.abs(Math.round(offer.edge * 100))}% ahead
        {Math.abs(offer.timing) >= 25 && <> · {offer.timing > 0 ? "good" : "poor"} timing ({signed(offer.timing)})</>}
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {sent ? (
          <span className="rounded-full border border-emerald-800 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">✓ Logged as sent</span>
        ) : (
          <button onClick={() => onSent(offer)} className="rounded-full bg-emerald-700 px-2.5 py-0.5 text-[11px] font-semibold text-white transition hover:bg-emerald-600">I sent this</button>
        )}
        <button onClick={() => onOpen(offer)} className="rounded-full border border-slate-600 px-2.5 py-0.5 text-[11px] font-semibold text-slate-200 transition hover:border-slate-400">Open in league</button>
        {!sent && <button onClick={() => onDiscard(offer)} className="rounded-full border border-slate-700 px-2.5 py-0.5 text-[11px] text-slate-400 transition hover:border-red-700 hover:text-red-300">Discard</button>}
      </div>
    </li>
  );
}

export interface AllLeaguesBoardProps {
  state: AllLeagueBoards;
  search: PlayerSearch | null;
  setSearch: (s: PlayerSearch | null) => void;
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  userId: string | null;
  onSent: (offer: AllLeagueOffer) => Promise<void>;
  onDiscard: (offer: AllLeagueOffer) => void;
  onOpen: (offer: AllLeagueOffer) => void;
  onOpenLeague: (leagueId: string) => void;
}

function AllLeaguesBoard({ state, search, setSearch, leagueOverviewData, userId, onSent, onDiscard, onOpen, onOpenLeague }: AllLeaguesBoardProps) {
  const players = usePlayers();
  const { rawFcValues } = useValues();
  const [sentKeys, setSentKeys] = useState<Set<string>>(() => new Set());
  const [now] = useState(() => Date.now());
  const rowKey = (o: AllLeagueOffer) => `${o.leagueId}|${o.key}`;

  // Who can be searched for: a player on another owner's roster in any league (buy), one of the user's (sell).
  const { buyable, mine } = useMemo(() => {
    const theirs = new Set<string>(), own = new Set<string>();
    for (const entry of Object.values(leagueOverviewData)) {
      for (const r of entry.rosters ?? []) {
        const isMine = !!userId && (r.owner_id === userId || (r.co_owners ?? []).includes(userId));
        for (const id of r.players ?? []) (isMine ? own : theirs).add(id);
      }
    }
    const list = (ids: Set<string>): PlayerWithValue[] => {
      const out: PlayerWithValue[] = [];
      for (const id of ids) {
        const p = players[id] as SleeperPlayer | undefined;
        const value = rawFcValues[id] ?? 0;
        if (p && value > 0) out.push({ ...p, value });
      }
      return out.sort((a, b) => b.value - a.value);
    };
    return { buyable: list(theirs), mine: list(own) };
  }, [leagueOverviewData, userId, players, rawFcValues]);

  const merged = useMemo(() => mergeAllLeagues(state.boards, { hidden: (o) => !sentKeys.has(rowKey(o)) && state.hidden(o) }), [state, sentKeys]);
  const built = state.boards.filter((b) => !b.closed && !b.unread);
  const closed = state.boards.filter((b) => b.closed !== undefined && b.closed !== null);
  const oldest = state.boards.length ? Math.min(...state.boards.map((b) => b.builtAt)) : null;
  const stale = oldest != null && now - oldest > ALL_LEAGUES_FRESH_MS;
  const searchedName = search ? players[search.playerId]?.full_name ?? search.playerId : null;

  const send = async (o: AllLeagueOffer) => {
    await onSent(o);
    setSentKeys((prev) => new Set(prev).add(rowKey(o)));
  };
  const rowProps = (o: AllLeagueOffer) => ({ offer: o, sent: sentKeys.has(rowKey(o)), onSent: send, onDiscard, onOpen });

  return (
    <div className="space-y-4">
      <Card padding="lg" className="space-y-3">
        <div className="text-[11px] text-slate-400">
          The Finder’s board in each of your {state.leagueCount} leagues, each read for your team there, best offers first (by the chance he says yes and what the trade is worth to you, at most {ALL_LEAGUES_PER_LEAGUE} from one league). Values are each league’s own scoring.
        </div>
        {search ? (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-800 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 text-[10px] uppercase tracking-wider text-slate-500">{search.mode === "buy" ? "Buy, every league" : "Sell, every league"}</span>
              <span className="truncate text-sm font-medium text-white">{searchedName}</span>
            </div>
            <button onClick={() => setSearch(null)} className="shrink-0 text-xs text-slate-500 transition hover:text-red-400">✕ Clear</button>
          </div>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            <FinderSearchInput players={buyable} onSelect={(id) => setSearch({ mode: "buy", playerId: id })} placeholder="Buy a player wherever he fits…" />
            <FinderSearchInput players={mine} onSelect={(id) => setSearch({ mode: "sell", playerId: id })} placeholder="Sell a player of yours everywhere…" />
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>
            {state.waiting ?? (state.boards.length === 0 && !state.progress ? "No board built yet." : oldest != null
              ? `${built.length} board${built.length === 1 ? "" : "s"} kept, the oldest built ${ago(now - oldest)}${stale ? " (being rebuilt)" : ""}.`
              : "")}
          </span>
          {!search && !state.waiting && (
            <button onClick={state.rebuild} disabled={!!state.progress} className="rounded-full border border-slate-600 px-2 py-0.5 text-[10px] font-semibold text-slate-300 transition hover:border-slate-400 hover:text-white disabled:cursor-not-allowed disabled:opacity-50">
              Rebuild all
            </button>
          )}
        </div>
        {state.progress && (
          <div className="flex items-center gap-2" role="status" aria-live="polite">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
              <div className="h-full rounded-full bg-blue-500 transition-all duration-200" style={{ width: `${state.progress.total ? (state.progress.done / state.progress.total) * 100 : 0}%` }} />
            </div>
            <span className="max-w-[55%] truncate whitespace-nowrap text-[10px] text-slate-400">Reading {state.progress.league}… {state.progress.done + 1}/{state.progress.total}</span>
          </div>
        )}
      </Card>

      {search && state.search && (
        <div className="space-y-3">
          {state.search.leagues.length === 0 && state.search.done && (
            <Card><p className="text-sm text-slate-300">{searchedName} is {search.mode === "buy" ? "on no other owner’s roster" : "on none of your rosters"} in your leagues.</p></Card>
          )}
          {state.search.leagues.map((l) => (
            <section key={l.leagueId} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-200">{l.leagueName}</h3>
                <button onClick={() => onOpenLeague(l.leagueId)} className="text-[11px] text-slate-500 transition hover:text-slate-200">Open league →</button>
              </div>
              {l.closed != null ? (
                <p className="text-[11px] text-slate-500">Trading is closed here (deadline week {l.closed}).</p>
              ) : l.offers.length === 0 ? (
                <p className="text-[11px] text-slate-500">No offer {search.mode === "buy" ? "for him" : "with him"} fits your team here at a fair price with a real chance of a yes.</p>
              ) : (
                <ul className="space-y-1.5">{l.offers.map((o) => <OfferRow key={o.key} {...rowProps(o)} showLeague={false} />)}</ul>
              )}
            </section>
          ))}
          {!state.search.done && <p className="text-[11px] text-slate-500">Reading the rest of the leagues he is in…</p>}
        </div>
      )}

      {!search && (
        <>
          {merged.length > 0 && <ul className="space-y-2">{merged.map((o) => <OfferRow key={`${o.leagueId}|${o.key}`} {...rowProps(o)} />)}</ul>}
          {merged.length === 0 && built.length > 0 && !state.progress && (
            <Card><p className="text-sm text-slate-300">No offer passes every cut in any league right now.</p></Card>
          )}
          {state.boards.length > 0 && (
            <details className="group rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2">
              <summary className="flex cursor-pointer select-none list-none items-center gap-1 text-[11px] text-slate-500 transition hover:text-slate-300">
                <span className="inline-block transition-transform group-open:rotate-90">&#9656;</span>
                Every league ({state.boards.length}){closed.length > 0 ? `, ${closed.length} closed for the trade deadline` : ""}
              </summary>
              <ul className="mt-2 space-y-1">
                {state.boards.map((b) => {
                  const live = b.offers.filter((o) => sentKeys.has(rowKey(o)) || !state.hidden(o));
                  return (
                    <li key={b.leagueId} className="flex flex-wrap items-baseline justify-between gap-x-2 text-[11px]">
                      <button onClick={() => onOpenLeague(b.leagueId)} className="truncate text-left text-slate-300 hover:text-white">{b.leagueName}</button>
                      <span className="text-slate-500">
                        {b.closed != null ? `closed (deadline week ${b.closed})`
                          : b.unread ? "couldn’t be read"
                          : `${b.direction ? `${b.direction.label} · ` : ""}${live.length} offer${live.length === 1 ? "" : "s"}${live[0] ? `, best ${chancePct(live[0].chance)}` : ""} · ${ago(now - b.builtAt)}`}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
        </>
      )}
    </div>
  );
}

export default React.memo(AllLeaguesBoard);
