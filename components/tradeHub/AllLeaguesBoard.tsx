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
import type { NoSenseAnswer, NoSensePlayer } from "../../lib/helpers/generator/noSense";
import NoSensePanel from "./NoSensePanel";
import type { AllLeagueBoards, PlayerSearch } from "../../hooks/useAllLeagueBoards";
import { Card } from "../ui/Card";
import { chancePct } from "./BoardCard";
import { partnerLine } from "../../lib/helpers/generator/partnerFacts";
import { FinderSearchInput } from "./FinderSearch";
import { PaceNote } from "./PaceNote";
import { ValueTrend } from "./ValueTrend";
import type { OwnerOf, SendPace } from "../../lib/helpers/generator/sendPace";
import type { PlayerWithValue } from "./shared";

const signed = (x: number): string => `${x >= 0 ? "+" : "−"}${Math.abs(Math.round(x)).toLocaleString("en-US")}`;
const ago = (ms: number): string => {
  const min = Math.round(ms / 60_000);
  if (min < 2) return "just now";
  if (min < 90) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 36 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
};

function OfferRow({ offer, sent, onSent, onDiscard, onNoSense, onOpen, showLeague = true, pace }: {
  offer: AllLeagueOffer; sent: boolean; pace?: SendPace | null;
  onSent: (o: AllLeagueOffer) => void; onDiscard: (o: AllLeagueOffer) => void; onOpen: (o: AllLeagueOffer) => void;
  onNoSense: (o: AllLeagueOffer, answers: NoSenseAnswer[]) => void;
  showLeague?: boolean;
}) {
  const [why, setWhy] = useState(false);
  const playersOf = (list: readonly OfferPiece[]): NoSensePlayer[] => list.flatMap((p) => (p.kind === "player" ? [{ id: p.id, name: p.name, pos: p.pos }] : []));
  const oneIn = offer.chance > 0 ? Math.max(1, Math.round(1 / offer.chance)) : null;
  const standing = partnerLine(offer.partner);
  const years = ["This season", "Next", "After"];
  const side = (label: string, list: readonly OfferPiece[]) => (
    <div className="min-w-0">
      <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3">{label}</div>
      {list.map((p) => (
        <div key={p.kind === "player" ? p.id : p.key} className="mt-1.5 flex min-h-[44px] items-center gap-2 rounded-[10px] bg-raised px-3 py-1.5">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-semibold text-ink">{p.kind === "player" ? p.name : p.label}</span>
            <span className="block truncate text-[12px] text-ink-3">{p.kind === "player" ? `${p.pos}${p.age != null ? ` · ${p.age}` : ""}` : "Pick"}</span>
          </span>
          <span className="flex shrink-0 flex-col items-end gap-0.5">
            <span className="tabular-nums text-[13px] text-ink-2">{p.market.toLocaleString("en-US")}</span>
            {p.kind === "player" && <ValueTrend playerId={p.id} name={p.name} />}
          </span>
        </div>
      ))}
    </div>
  );
  return (
    <li className="rounded-[14px] border border-line bg-card p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-base font-semibold text-ink">{offer.partnerName}</span>
            {showLeague && <span className="text-[13px] text-ink-3">in {offer.leagueName}</span>}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            {offer.partner?.label && <span className="inline-flex h-6 items-center rounded-full border border-line-strong px-2.5 text-[12px] font-medium text-ink-2">{offer.partner.label}</span>}
            {standing && <span className="text-[12px] tabular-nums text-ink-2">{standing}</span>}
          </div>
          <div className="mt-1.5 text-[12px] text-ink-3">
            {PURPOSE_LABEL[offer.purpose]} · {offer.shape}{offer.longShot ? " · long shot, big gain" : ""}{offer.fits && offer.fits.length > 0 ? ` · meets their ask: ${offer.fits.join(", ")}` : ""}
          </div>
          <PaceNote pace={pace} />
        </div>
        <div className="shrink-0 text-right">
          <div className="font-display text-[34px] font-semibold leading-none tabular-nums text-ink">{chancePct(offer.chance)}</div>
          <div className="mt-1 text-[12px] text-ink-3">says yes{oneIn ? ` · 1 in ${oneIn}` : ""}</div>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        {side("You give", offer.give)}
        {side("You get", offer.get)}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 rounded-[10px] border border-line bg-ground px-3.5 py-2.5 text-[13px]">
        <span><span className="text-ink-3">Worth to you</span> <span className={`font-semibold tabular-nums ${offer.gain >= 0 ? "text-good" : "text-bad"}`}>{signed(offer.gain)}</span></span>
        <span><span className="text-ink-3">Worth to them</span> <span className={`font-semibold tabular-nums ${offer.theirs >= 0 ? "text-good" : "text-bad"}`}>{signed(offer.theirs)}</span></span>
        {offer.mine && (
          <span>
            <span className="text-ink-3">Your lineup points a week</span>{" "}
            {offer.mine.map((v, i) => (
              <span key={i} className="mr-1.5 tabular-nums">
                <span className="text-ink-3">{years[i]}</span>{" "}
                <span className={Math.abs(v) < 0.05 ? "text-ink-2" : v > 0 ? "font-semibold text-good" : "font-semibold text-bad"}>{v > 0 ? "+" : v < 0 ? "−" : ""}{Math.abs(v).toFixed(1)}</span>
              </span>
            ))}
          </span>
        )}
        <span className="text-ink-3">market {offer.edge >= 0 ? "you " : "them "}{Math.abs(Math.round(offer.edge * 100))}% ahead{Math.abs(offer.timing) >= 25 ? ` · ${offer.timing > 0 ? "good" : "poor"} timing (${signed(offer.timing)})` : ""}</span>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {sent ? (
          <span className="inline-flex h-[34px] items-center rounded-[9px] border border-good px-3.5 text-[13px] font-semibold text-good">✓ Logged as sent</span>
        ) : (
          <button type="button" onClick={() => onSent(offer)} className="h-[34px] rounded-[9px] border border-gold bg-gold px-3.5 text-[13px] font-semibold text-ground transition hover:brightness-110">I sent this</button>
        )}
        <button type="button" onClick={() => onOpen(offer)} className="h-[34px] rounded-[9px] border border-line-strong px-3.5 text-[13px] font-semibold text-ink transition hover:border-ink-3">Open in its league</button>
        <span className="flex-1" />
        {!sent && <button type="button" aria-expanded={why} onClick={() => setWhy((v) => !v)} title="Say why this offer is wrong: it leaves the board and your answer is saved" className={`h-[34px] px-2 text-[13px] font-semibold transition ${why ? "text-gold" : "text-ink-3 hover:text-ink"}`}>Makes no sense…</button>}
        {!sent && <button type="button" onClick={() => onDiscard(offer)} className="h-[34px] px-2 text-[13px] font-semibold text-ink-3 transition hover:text-ink">Discard</button>}
      </div>
      {why && !sent && (
        <NoSensePanel
          give={playersOf(offer.give)}
          get={playersOf(offer.get)}
          partnerName={offer.partnerName}
          onCancel={() => setWhy(false)}
          onSave={(answers) => { setWhy(false); onNoSense(offer, answers); }}
        />
      )}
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
  /** Saves why an offer makes no sense and hides it. */
  onNoSense: (offer: AllLeagueOffer, answers: NoSenseAnswer[]) => void;
  onOpen: (offer: AllLeagueOffer) => void;
  onOpenLeague: (leagueId: string) => void;
  /** How many offers the user has sent an owner lately, and who owns a roster (lib/helpers/generator/sendPace.ts): a
   *  row says it, and an owner at a limit has one row in the list across every league. */
  paceOf?: (leagueId: string, rosterId: number) => SendPace;
  ownerOf?: OwnerOf;
}

function AllLeaguesBoard({ state, search, setSearch, leagueOverviewData, userId, onSent, onDiscard, onNoSense, onOpen, onOpenLeague, paceOf, ownerOf }: AllLeaguesBoardProps) {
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

  const merged = useMemo(() => {
    const list = mergeAllLeagues(state.boards, { hidden: (o) => !sentKeys.has(rowKey(o)) && state.hidden(o) });
    if (!paceOf || !ownerOf) return list;
    // An owner at a limit (sendPace.ts) has one row across every league, the best one.
    const seen = new Set<string>();
    return list.filter((o) => {
      if (sentKeys.has(rowKey(o)) || !paceOf(o.leagueId, o.partnerRosterId).limit) return true;
      const who = ownerOf(o.leagueId, o.partnerRosterId) ?? `${o.leagueId}:${o.partnerRosterId}`;
      if (seen.has(who)) return false;
      seen.add(who);
      return true;
    });
  }, [state, sentKeys, paceOf, ownerOf]);
  const built = state.boards.filter((b) => !b.closed && !b.unread);
  const closed = state.boards.filter((b) => b.closed !== undefined && b.closed !== null);
  const oldest = state.boards.length ? Math.min(...state.boards.map((b) => b.builtAt)) : null;
  const stale = oldest != null && now - oldest > ALL_LEAGUES_FRESH_MS;
  const searchedName = search ? players[search.playerId]?.full_name ?? search.playerId : null;

  const send = async (o: AllLeagueOffer) => {
    await onSent(o);
    setSentKeys((prev) => new Set(prev).add(rowKey(o)));
  };
  const rowProps = (o: AllLeagueOffer) => ({ offer: o, sent: sentKeys.has(rowKey(o)), onSent: send, onDiscard, onNoSense, onOpen, pace: paceOf?.(o.leagueId, o.partnerRosterId) ?? null });

  return (
    <div className="space-y-4">
      <Card padding="lg" className="space-y-3">
        <div className="text-[12px] text-slate-400">
          The Finder’s board in each of your {state.leagueCount} leagues, each read for your team there, best offers first (by the chance he says yes and what the trade is worth to you, at most {ALL_LEAGUES_PER_LEAGUE} from one league). Values are each league’s own scoring.
        </div>
        {search ? (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-800 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 text-[12px] uppercase tracking-wider text-slate-500">{search.mode === "buy" ? "Buy, every league" : "Sell, every league"}</span>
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
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-slate-500">
          <span>
            {state.waiting ?? (state.boards.length === 0 && !state.progress ? "No board built yet." : oldest != null
              ? `${built.length} board${built.length === 1 ? "" : "s"} kept, the oldest built ${ago(now - oldest)}${stale ? " (being rebuilt)" : ""}.`
              : "")}
          </span>
          {!search && !state.waiting && (
            <button onClick={state.rebuild} disabled={!!state.progress} className="rounded-full border border-slate-600 px-2 py-0.5 text-[12px] font-semibold text-slate-300 transition hover:border-slate-400 hover:text-white disabled:cursor-not-allowed disabled:opacity-50">
              Rebuild all
            </button>
          )}
        </div>
        {state.progress && (
          <div className="flex items-center gap-2" role="status" aria-live="polite">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
              <div className="h-full rounded-full bg-blue-500 transition-all duration-200" style={{ width: `${state.progress.total ? (state.progress.done / state.progress.total) * 100 : 0}%` }} />
            </div>
            <span className="max-w-[55%] truncate whitespace-nowrap text-[12px] text-slate-400">Reading {state.progress.league}… {state.progress.done + 1}/{state.progress.total}</span>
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
                <button onClick={() => onOpenLeague(l.leagueId)} className="text-[12px] text-slate-500 transition hover:text-slate-200">Open league →</button>
              </div>
              {l.closed != null ? (
                <p className="text-[12px] text-slate-500">Trading is closed here (deadline week {l.closed}).</p>
              ) : l.offers.length === 0 ? (
                <p className="text-[12px] text-slate-500">No offer {search.mode === "buy" ? "for him" : "with him"} fits your team here at a fair price with a real chance of a yes.</p>
              ) : (
                <ul className="space-y-3">{l.offers.map((o) => <OfferRow key={o.key} {...rowProps(o)} showLeague={false} />)}</ul>
              )}
            </section>
          ))}
          {!state.search.done && <p className="text-[12px] text-slate-500">Reading the rest of the leagues he is in…</p>}
        </div>
      )}

      {!search && (
        <>
          {merged.length > 0 && <ul className="space-y-3.5">{merged.map((o) => <OfferRow key={`${o.leagueId}|${o.key}`} {...rowProps(o)} />)}</ul>}
          {merged.length === 0 && built.length > 0 && !state.progress && (
            <Card><p className="text-sm text-slate-300">No offer passes every cut in any league right now.</p></Card>
          )}
          {state.boards.length > 0 && (
            <details className="group rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2">
              <summary className="flex cursor-pointer select-none list-none items-center gap-1 text-[12px] text-slate-500 transition hover:text-slate-300">
                <span className="inline-block transition-transform group-open:rotate-90">&#9656;</span>
                Every league ({state.boards.length}){closed.length > 0 ? `, ${closed.length} closed for the trade deadline` : ""}
              </summary>
              <ul className="mt-2 space-y-1">
                {state.boards.map((b) => {
                  const live = b.offers.filter((o) => sentKeys.has(rowKey(o)) || !state.hidden(o));
                  return (
                    <li key={b.leagueId} className="flex flex-wrap items-baseline justify-between gap-x-2 text-[12px]">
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
