"use client";
// ============================================================
// The Trade Finder (stage 25 of the 2026-11-30 Trade Finder rework plan):
// the screen on the trade generator (lib/helpers/generator/tradeBoard.ts).
// It replaced the old Finder in one go: no format loops, no scoring terms,
// no modes (Tank, Contend, Draft Capital, Trade Shape, the impact sorts), no
// per-league tags, no Never Accept, no personal-rankings signal, no
// Simulator vetting of the board, no shuffle on Refresh.
//
// One list of up to 12 offers, best first by chance² × what the trade is
// worth to the user's team, the same list every time until something it is
// built from changes. What the user can steer:
//
//   • the lane (Direction's card: the app's read, or the user's for 30 days)
//   • one owner, a player of the user's every offer gives, a player every
//     offer asks for
//   • a stance on any player, in every league (Want / Avoid / Selling / Keep:
//     a price, not a wall; lib/helpers/generator/stances.ts)
//   • "I sent this" (one tap: the offer is logged with the model's chance)
//     and Discard (14 days)
//
// What the offer log holds back comes from offerMemory.ts: offers still
// out, offers answered lately, pieces an owner said he won't sell or doesn't
// want, and anything but a better offer after a no over the price.
//
// The board is quiet after a league's trade deadline until week 17 ends
// (the user's answer on 10.4).
// ============================================================
import React, { useCallback, useMemo, useState } from "react";
import type {
  AugmentedPick, FcTrendEntry, LeagueExpiringBlocks, SleeperPlayer, SleeperUser, TradeAttempt, TradeAttemptAsset, TradeAttemptPick,
} from "../../lib/types";
import { usePlayers } from "../../lib/PlayersContext";
import { useLeague } from "../../lib/LeagueContext";
import { useMyRoster } from "../../lib/RosterContext";
import { useValues } from "../../lib/ValuesContext";
import { useValueEngine } from "../../hooks/useValueEngine";
import { useTradeBoard } from "../../hooks/useTradeBoard";
import type { UseAcceptance } from "../../hooks/useAcceptance";
import { appPicks } from "../../lib/helpers/direction/appDirections";
import { getRosterSlotSummary } from "../../lib/helpers/rosterSlots";
import { YOUNG_YEARS, type PickAsset } from "../../lib/helpers/valueEngine/engine";
import { offerMemory } from "../../lib/helpers/generator/offerMemory";
import {
  activeStance, stanceDaysLeft, stanceShift, STANCE_LABEL, type PlayerStances, type Stance,
} from "../../lib/helpers/generator/stances";
import { GENERATOR_MODEL, type BoardInput, type BoardTrade, type RejectReason } from "../../lib/helpers/generator/tradeBoard";
import { tradeWindow } from "../../lib/helpers/generator/tradeWindow";
import { DirectionCard } from "../shared/DirectionCard";
import { Card } from "../ui/Card";
import BoardCard, { chancePct } from "./BoardCard";
import { FinderSearchInput } from "./FinderSearch";
import type { PlayerWithValue } from "./shared";

type TradeHubSection = "CALCULATOR" | "FINDER" | "TRADE_LOG" | "ATTEMPTS" | "OWNERS";

interface TradeFinderProps {
  allPicks: AugmentedPick[];
  user: SleeperUser | null;
  loadingCalcValues: boolean;
  fcTrendData: FcTrendEntry[];
  nflState?: { week: number; season_type: string; season: string; display_week?: number } | null;
  ignoredOwnerIds: string[];
  /** The offer log (every league's rows may be in it). */
  attempts: TradeAttempt[];
  /** Offers discarded on the board: leagueId → the offer's key → when it stops applying. */
  discardedTrades: LeagueExpiringBlocks;
  discardFinderTrade: (leagueId: string, fingerprint: string) => void;
  /** The user's stance on players, every league. */
  playerStances: PlayerStances;
  onSetPlayerStance: (playerId: string, stance: Stance | null) => void;
  /** What the acceptance model knows of an owner (hooks/useAcceptance.ts): the same facts the saved prediction uses. */
  ownerFacts: UseAcceptance["owner"];
  onMarkAttempted: (attempt: Omit<TradeAttempt, "id" | "user_id" | "attempted_at" | "resolved_at">) => Promise<void>;
  onRefreshDirection: () => void;
  /** "Update league" in progress: fresh rosters from Sleeper, then this league's sim. */
  leagueUpdating: boolean;
  /** One owner only (null: every owner). */
  finderTargetOppRosterId: number | null;
  setFinderTargetOppRosterId: (id: number | null) => void;
  /** A player of the user's every offer gives. */
  finderPinnedPlayerId: string | null;
  setFinderPinnedPlayerId: (id: string | null) => void;
  /** A player every offer asks for. */
  finderTargetPlayerId: string | null;
  setFinderTargetPlayerId: (id: string | null) => void;
  setPlayerProfileId: (id: string | null) => void;
  setViewRosterRosterId: (id: number | null) => void;
  setTradeHubSection: (section: TradeHubSection) => void;
  setCalcOpponentRosterId: (id: number | null) => void;
  setCalcGive: React.Dispatch<React.SetStateAction<string[]>>;
  setCalcReceive: React.Dispatch<React.SetStateAction<string[]>>;
  setCalcGivePicks: React.Dispatch<React.SetStateAction<string[]>>;
  setCalcReceivePicks: React.Dispatch<React.SetStateAction<string[]>>;
  setCalcSearchA: (s: string) => void;
  setCalcSearchB: (s: string) => void;
}

const NO_BLOCKS: Record<string, string> = {};

/** Why offers were left off, in the user's words, most common first (the generator's own cut names). */
const CUT_TEXT: Readonly<Record<RejectReason, string>> = {
  lowball: "would have read as a lowball to him",
  userBehind: "left you too far behind on the market",
  chance: "had too small a chance of a yes",
  gain: "weren't worth an offer to your team",
  theirGain: "weren't worth an offer to his team",
  senseless: "made no sense for his direction",
  lateVet: "brought back an aging starter your team isn't built for",
  longShot: "were long shots without a big enough gain",
  skipped: "are already out, were answered lately, or were discarded",
  unread: "passed the first look but weren't among the best for that owner",
  small: "were too small to be worth an offer",
  priced: "weren't a better offer after he said no over the price",
};

function TradeFinder({
  allPicks, user, loadingCalcValues, fcTrendData, nflState, ignoredOwnerIds,
  attempts, discardedTrades, discardFinderTrade, playerStances, onSetPlayerStance, ownerFacts,
  onMarkAttempted, onRefreshDirection, leagueUpdating,
  finderTargetOppRosterId, setFinderTargetOppRosterId, finderPinnedPlayerId, setFinderPinnedPlayerId,
  finderTargetPlayerId, setFinderTargetPlayerId,
  setPlayerProfileId, setViewRosterRosterId, setTradeHubSection,
  setCalcOpponentRosterId, setCalcGive, setCalcReceive, setCalcGivePicks, setCalcReceivePicks, setCalcSearchA, setCalcSearchB,
}: TradeFinderProps) {
  const players = usePlayers();
  const { selectedLeague, rosters, users } = useLeague();
  const { myRoster } = useMyRoster();
  const { selectedLeagueDirections, setDirectionLane, previewTradeSimulation } = useValues();
  const engine = useValueEngine(allPicks, fcTrendData);
  const leagueId = selectedLeague?.league_id ? String(selectedLeague.league_id) : "";
  const myRosterId = myRoster ? Number(myRoster.roster_id) : null;
  // The timers run in days: the clock is read once when the screen opens.
  const [now] = useState(() => Date.now());
  // Offers logged from this screen since it opened, with their league: the strip shows this league's.
  const [sentLog, setSentLog] = useState<{ leagueId: string; key: string; text: string }[]>([]);

  const tradeWin = useMemo(() => tradeWindow(selectedLeague, nflState), [selectedLeague, nflState]);
  const ownerName = useCallback((rosterId: number): string => {
    const roster = rosters.find((r) => Number(r.roster_id) === Number(rosterId));
    return (roster && users[roster.owner_id]) || `Team ${rosterId}`;
  }, [rosters, users]);

  const ignoredInLeague = useMemo(
    () => rosters.filter((r) => ignoredOwnerIds.includes(r.owner_id) && Number(r.roster_id) !== myRosterId),
    [rosters, ignoredOwnerIds, myRosterId]
  );

  // What the offer log holds back (offers out, answers on their timers, discards).
  const memory = useMemo(
    () => offerMemory({ leagueId, attempts, discards: discardedTrades[leagueId] ?? NO_BLOCKS, k: engine?.k ?? 1.45, now }),
    [leagueId, attempts, discardedTrades, engine?.k, now]
  );

  const input = useMemo<BoardInput | null>(() => {
    if (!engine || !selectedLeague || myRosterId == null || !tradeWin.open) return null;
    const mine = new Set(myRoster?.players ?? []);
    const open = new Map<number, number>();
    for (const r of rosters) {
      const { active } = getRosterSlotSummary(selectedLeague, r, players);
      open.set(Number(r.roster_id), Math.max(0, active.cap - active.filled));
    }
    const ignored = new Set(ignoredInLeague.map((r) => Number(r.roster_id)));
    const partners = rosters.map((r) => Number(r.roster_id)).filter((id) =>
      id !== myRosterId && !ignored.has(id) && (finderTargetOppRosterId == null || id === finderTargetOppRosterId));
    return {
      engine, myRosterId, rosters, picks: appPicks(allPicks),
      owner: (rosterId) => { const o = ownerFacts(rosterId); return { deals: o.deals, capableQbs: o.capableQbs }; },
      young: (id) => (players[id]?.years_exp ?? 99) <= YOUNG_YEARS,
      openSpots: (rosterId) => open.get(rosterId) ?? null,
      shift: stanceShift(playerStances, mine, now),
      skip: memory.skip, avoid: memory.avoid, avoidGive: memory.avoidGive, priced: memory.priced,
      partners,
      mustGive: finderPinnedPlayerId && mine.has(finderPinnedPlayerId) ? [finderPinnedPlayerId] : undefined,
      mustGet: finderTargetPlayerId && !mine.has(finderTargetPlayerId) ? [finderTargetPlayerId] : undefined,
    };
  }, [
    engine, selectedLeague, myRosterId, myRoster, tradeWin.open, rosters, players, allPicks, ownerFacts, playerStances, now, memory,
    ignoredInLeague, finderTargetOppRosterId, finderPinnedPlayerId, finderTargetPlayerId,
  ]);

  const { board, progress, ms } = useTradeBoard(input, leagueId);

  // The searches' lists: the user's players, and the other rosters' (one owner's when one is chosen).
  const withValue = useCallback((ids: readonly string[]): PlayerWithValue[] => {
    const out: PlayerWithValue[] = [];
    for (const id of ids) {
      const p = players[id] as SleeperPlayer | undefined;
      const asset = engine?.player(id);
      if (p && asset && asset.market > 0) out.push({ ...p, value: Math.round(asset.market) });
    }
    return out.sort((a, b) => b.value - a.value);
  }, [players, engine]);
  const myPlayers = useMemo(() => withValue(myRoster?.players ?? []), [withValue, myRoster]);
  const theirPlayers = useMemo(
    () => withValue(rosters.filter((r) => Number(r.roster_id) !== myRosterId && (finderTargetOppRosterId == null || Number(r.roster_id) === finderTargetOppRosterId)).flatMap((r) => r.players ?? [])),
    [withValue, rosters, myRosterId, finderTargetOppRosterId]
  );

  const stanceList = useMemo(() => {
    const out: { id: string; name: string; stance: Stance; days: number | null }[] = [];
    for (const id of Object.keys(playerStances)) {
      const entry = activeStance(playerStances, id, now);
      if (entry) out.push({ id, name: players[id]?.full_name ?? id, stance: entry.stance, days: stanceDaysLeft(entry, now) });
    }
    return out.sort((a, b) => a.stance.localeCompare(b.stance) || a.name.localeCompare(b.name));
  }, [playerStances, players, now]);

  const pickLabel = useCallback((asset: PickAsset, holderRosterId: number): string => {
    const slot = asset.slot;
    const base = slot && slot.source === "set"
      ? `${asset.season} ${asset.round}.${String(Math.round(slot.slot)).padStart(2, "0")}`
      : `${asset.season} Rd ${asset.round}`;
    return Number(asset.rosterId) !== Number(holderRosterId) ? `${base} (via ${ownerName(asset.rosterId)})` : base;
  }, [ownerName]);

  if (!selectedLeague) return <p className="text-sm text-slate-400">Select a league from the dropdown above to use the Trade Finder.</p>;
  if (loadingCalcValues) return <p className="text-sm text-blue-400">Loading player values…</p>;

  const myDirection = myRosterId != null ? selectedLeagueDirections?.teams.get(myRosterId) ?? null : null;
  const pinnedGive = finderPinnedPlayerId ? myPlayers.find((p) => p.player_id === finderPinnedPlayerId) ?? null : null;
  const pinnedGet = finderTargetPlayerId ? theirPlayers.find((p) => p.player_id === finderTargetPlayerId) ?? null : null;
  // An offer logged or discarded a moment ago leaves at once; the board behind it is rebuilt in the background.
  const sentHere = sentLog.filter((s) => s.leagueId === leagueId);
  const sentKeys = new Set(sentHere.map((s) => s.key));
  const shown = (board?.trades ?? []).filter((t) => sentKeys.has(t.key) || !memory.skip.has(t.key));

  const toAttempt = (trade: BoardTrade): Omit<TradeAttempt, "id" | "user_id" | "attempted_at" | "resolved_at"> => {
    // The engine's own prices: the saved prediction is then the chance on the card (HANDOFF §23, stage 24).
    const playersOf = (assets: BoardTrade["give"]): TradeAttemptAsset[] => assets.flatMap((a) =>
      a.kind === "player" ? [{ player_id: a.id, name: a.name, position: a.pos, value: Math.round(a.market) }] : []);
    const picksOf = (assets: BoardTrade["give"], holder: number): TradeAttemptPick[] => assets.flatMap((a) =>
      a.kind === "pick" ? [{ key: a.key, label: pickLabel(a, holder), value: Math.round(a.market) }] : []);
    return {
      league_id: leagueId,
      partner_roster_id: trade.partnerRosterId,
      partner_name: ownerName(trade.partnerRosterId),
      give_players: playersOf(trade.give), give_picks: picksOf(trade.give, myRosterId ?? 0),
      receive_players: playersOf(trade.get), receive_picks: picksOf(trade.get, trade.partnerRosterId),
      source: "FINDER", initiated_by: "ME", status: "PENDING", counter_details: null,
    };
  };

  const openInCalculator = (trade: BoardTrade) => {
    setCalcOpponentRosterId(trade.partnerRosterId);
    setCalcGive(trade.input.a.players.slice());
    setCalcReceive(trade.input.b.players.slice());
    setCalcGivePicks(trade.give.flatMap((a) => (a.kind === "pick" ? [a.key] : [])));
    setCalcReceivePicks(trade.get.flatMap((a) => (a.kind === "pick" ? [a.key] : [])));
    setCalcSearchA("");
    setCalcSearchB("");
    setTradeHubSection("CALCULATOR");
  };

  const cuts = board
    ? (Object.entries(board.stats.rejected) as [RejectReason, number][]).filter(([why, n]) => n > 0 && why !== "unread").sort((a, b) => b[1] - a[1])
    : [];
  const held = memory.counts.wontSell + memory.counts.dontWant + memory.counts.priced;

  return (
    <div className="space-y-4">
      <Card padding="lg" className="space-y-3">
        {/* Direction: what the board is built for */}
        <div className="flex items-center justify-between gap-2">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">What the board is built for</div>
          <button
            type="button"
            onClick={onRefreshDirection}
            disabled={leagueUpdating}
            title="Pull this league's rosters fresh from Sleeper, re-run its season sim, and rebuild the board"
            className="rounded-full border border-slate-600 px-2 py-0.5 text-[10px] font-semibold text-slate-300 transition hover:border-slate-400 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {leagueUpdating ? "Updating…" : "Update league"}
          </button>
        </div>
        {myDirection ? (
          <DirectionCard
            direction={myDirection}
            source={selectedLeagueDirections?.source}
            title="Your team"
            onChooseLane={leagueId ? (lane) => setDirectionLane(leagueId, lane) : undefined}
          />
        ) : (
          <p className="text-sm text-slate-400">Reading your team’s direction…</p>
        )}

        {/* One owner, a player to move, a player to get */}
        <select
          value={finderTargetOppRosterId ?? ""}
          onChange={(e) => { setFinderTargetOppRosterId(e.target.value ? Number(e.target.value) : null); setFinderTargetPlayerId(null); }}
          aria-label="Trade with"
          className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
        >
          <option value="">Trade with any owner…</option>
          {rosters
            .filter((r) => Number(r.roster_id) !== myRosterId && r.owner_id !== user?.user_id)
            .slice()
            .sort((a, b) => ownerName(a.roster_id).localeCompare(ownerName(b.roster_id)))
            .map((r) => <option key={r.roster_id} value={r.roster_id}>{ownerName(r.roster_id)}</option>)}
        </select>
        {pinnedGive ? (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-800 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 text-[10px] uppercase tracking-wider text-slate-500">Every offer gives</span>
              <span className="truncate text-sm font-medium text-white">{pinnedGive.full_name}</span>
            </div>
            <button onClick={() => setFinderPinnedPlayerId(null)} className="shrink-0 text-xs text-slate-500 transition hover:text-red-400">✕ Clear</button>
          </div>
        ) : (
          <FinderSearchInput players={myPlayers} onSelect={setFinderPinnedPlayerId} placeholder="A player of yours every offer should give…" />
        )}
        {pinnedGet ? (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-800 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 text-[10px] uppercase tracking-wider text-slate-500">Every offer asks for</span>
              <span className="truncate text-sm font-medium text-white">{pinnedGet.full_name}</span>
            </div>
            <button onClick={() => setFinderTargetPlayerId(null)} className="shrink-0 text-xs text-slate-500 transition hover:text-red-400">✕ Clear</button>
          </div>
        ) : (
          <FinderSearchInput
            key={`get-${finderTargetOppRosterId ?? "all"}`}
            players={theirPlayers}
            onSelect={setFinderTargetPlayerId}
            placeholder={finderTargetOppRosterId ? "A player of his every offer should ask for…" : "A player in the league every offer should ask for…"}
          />
        )}

        {/* The user's stances, every league */}
        {stanceList.length > 0 && (
          <details className="group rounded-lg border border-slate-700/60 bg-slate-800/40 px-3 py-2">
            <summary className="flex cursor-pointer select-none list-none items-center gap-1 text-[11px] font-semibold text-slate-300">
              <span className="inline-block transition-transform group-open:rotate-90">&#9656;</span>
              Your stances on players ({stanceList.length}), every league
            </summary>
            <p className="mt-2 text-[11px] text-slate-500">
              A stance moves what a player is worth to you on the board; it never hides him. Set one on any card or roster row. Avoid runs out by itself.
            </p>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {stanceList.map((s) => (
                <li key={s.id}>
                  <button
                    onClick={() => onSetPlayerStance(s.id, null)}
                    title="Take this stance off"
                    className="flex items-center gap-1 rounded-full border border-slate-600 bg-slate-900/60 px-2 py-0.5 text-[11px] text-slate-200 transition hover:border-red-600 hover:text-red-300"
                  >
                    <span className="font-semibold">{STANCE_LABEL[s.stance]}</span> {s.name}{s.days != null ? ` · ${s.days}d` : ""} <span aria-hidden="true">✕</span>
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>

      {!tradeWin.open && (
        <Card>
          <p className="text-sm text-slate-200">
            Trading is closed in <strong className="text-slate-100">{selectedLeague.name}</strong>: its deadline was week {tradeWin.deadline}.
          </p>
          <p className="mt-1 text-xs text-slate-400">The board comes back when week 17 is over.</p>
        </Card>
      )}

      {tradeWin.open && !engine && (
        <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
          <p className="text-sm text-slate-400">Reading the league…</p>
          <p className="text-xs text-slate-600">Every team’s lineup, direction and picks, on the projection model’s lines</p>
        </div>
      )}

      {tradeWin.open && engine && (
        <>
          {engine.source === "market" && (
            <p className="rounded-lg border border-amber-800 bg-amber-950/20 px-3 py-2 text-xs text-amber-200">
              The projection model’s saves couldn’t be read, so this board runs on the market’s prices alone. Treat it as rough.
            </p>
          )}
          {ignoredInLeague.length > 0 && (
            <p className="rounded-lg border border-slate-700 bg-slate-800/40 px-3 py-2 text-xs text-slate-400">
              {ignoredInLeague.length === 1
                ? <><strong className="text-slate-300">{ownerName(ignoredInLeague[0].roster_id)}</strong> is on your ignore list and left out.</>
                : <><strong className="text-slate-300">{ignoredInLeague.length} owners</strong> on your ignore list are left out.</>}
            </p>
          )}

          {/* Where the board stands */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <span>
                {board
                  ? <><strong className="text-slate-200">{shown.length}</strong> offer{shown.length === 1 ? "" : "s"} in <strong className="text-slate-200">{selectedLeague.name}</strong>, best first</>
                  : <>Building the board for <strong className="text-slate-200">{selectedLeague.name}</strong>…</>}
                {board && ms != null && !progress && <span className="text-slate-600"> · built in {(ms / 1000).toFixed(1)} s</span>}
              </span>
              {memory.counts.out > 0 && (
                <button onClick={() => setTradeHubSection("ATTEMPTS")} className="rounded-full border border-orange-800 px-2 py-0.5 text-[11px] font-semibold text-orange-300 transition hover:border-orange-500">
                  {memory.counts.out} offer{memory.counts.out === 1 ? "" : "s"} out · mark the answers
                </button>
              )}
            </div>
            {progress && (
              <div className="flex items-center gap-2" role="status" aria-live="polite">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                  <div className="h-full rounded-full bg-blue-500 transition-all duration-200" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
                </div>
                <span className="whitespace-nowrap text-[10px] text-slate-400">Reading owners… {progress.done}/{progress.total}</span>
              </div>
            )}
            {board && (
              <p className="text-[11px] text-slate-500">
                Each offer is one the model reads as good for both teams at a fair price, with the chance he says yes (a typical offer of yours: {chancePct(board.typicalChance)}). It is not a list of the trades most likely to happen.
                {held + memory.counts.quiet + memory.counts.discarded > 0 && (
                  <> Held back by your log: {[
                    memory.counts.wontSell > 0 ? `${memory.counts.wontSell} piece${memory.counts.wontSell === 1 ? "" : "s"} an owner won’t sell` : null,
                    memory.counts.dontWant > 0 ? `${memory.counts.dontWant} of yours an owner doesn’t want` : null,
                    memory.counts.priced > 0 ? `${memory.counts.priced} ask${memory.counts.priced === 1 ? "" : "s"} waiting on a better offer` : null,
                    memory.counts.quiet > 0 ? `${memory.counts.quiet} offer${memory.counts.quiet === 1 ? "" : "s"} answered in the last 30 days` : null,
                    memory.counts.discarded > 0 ? `${memory.counts.discarded} discarded` : null,
                  ].filter(Boolean).join(", ")}.</>
                )}
              </p>
            )}
          </div>

          {sentHere.length > 0 && (
            <ul className="space-y-1 rounded-lg border border-emerald-900 bg-emerald-950/20 px-3 py-2">
              {sentHere.map((s) => <li key={s.key} className="text-xs text-emerald-200">✓ {s.text}</li>)}
              <li className="text-[11px] text-slate-400">
                Logged with the model’s chance. Mark the answer in{" "}
                <button onClick={() => setTradeHubSection("ATTEMPTS")} className="font-semibold text-orange-300 underline-offset-2 hover:underline">Attempted Trades</button>
                {" "}when it comes: a tap on why he said no keeps the next board from asking again.
              </li>
            </ul>
          )}

          {board && shown.length === 0 && !progress && (
            <Card>
              <p className="text-sm text-slate-200">
                No offer passes every cut{pinnedGive ? ` that gives ${pinnedGive.full_name}` : ""}{pinnedGet ? ` that asks for ${pinnedGet.full_name}` : ""}{finderTargetOppRosterId != null ? ` with ${ownerName(finderTargetOppRosterId)}` : ""}.
              </p>
              <p className="mt-1 text-xs text-slate-400">
                The board only shows a trade the model reads as worth an offer to both teams, at a price that isn’t a lowball, with a real chance of a yes.
                {(pinnedGive || pinnedGet || finderTargetOppRosterId != null) && " Clearing the owner or a player above widens the search."}
              </p>
            </Card>
          )}

          {myRosterId != null && shown.map((trade) => (
            <BoardCard
              key={trade.key}
              trade={trade}
              engine={engine}
              oppName={ownerName(trade.partnerRosterId)}
              myRosterId={myRosterId}
              pickLabel={pickLabel}
              stances={playerStances}
              onSetStance={onSetPlayerStance}
              onOpenPlayer={setPlayerProfileId}
              onOpenRoster={setViewRosterRosterId}
              onOpenInCalculator={openInCalculator}
              sent={sentKeys.has(trade.key)}
              onSent={async (t) => {
                await onMarkAttempted(toAttempt(t));
                const names = (assets: BoardTrade["give"], holder: number) => assets.map((a) => (a.kind === "player" ? a.name : pickLabel(a, holder))).join(" + ");
                setSentLog((prev) => (prev.some((s) => s.key === t.key && s.leagueId === leagueId) ? prev : [...prev, {
                  leagueId,
                  key: t.key,
                  text: `Sent to ${ownerName(t.partnerRosterId)}: ${names(t.give, myRosterId)} for ${names(t.get, t.partnerRosterId)}`,
                }]));
              }}
              onDiscard={(t) => discardFinderTrade(leagueId, t.key)}
              previewTradeSimulation={previewTradeSimulation}
            />
          ))}

          {board && (
            <details className="group rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2">
              <summary className="flex cursor-pointer select-none list-none items-center gap-1 text-[11px] text-slate-500 transition hover:text-slate-300">
                <span className="inline-block transition-transform group-open:rotate-90">&#9656;</span>
                What was looked at
              </summary>
              <p className="mt-2 text-[11px] text-slate-400">
                {board.stats.considered.toLocaleString()} pairings with {board.stats.partners} owner{board.stats.partners === 1 ? "" : "s"}, {board.stats.read.toLocaleString()} read in full,{" "}
                {board.stats.passed.toLocaleString()} passed every cut. At most {GENERATOR_MODEL.caps.partner} offers to one owner, {GENERATOR_MODEL.caps.asked} asking him for the same piece, {GENERATOR_MODEL.caps.given} giving the same piece of yours.
              </p>
              {cuts.length > 0 && (
                <ul className="mt-1 space-y-0.5 text-[11px] text-slate-500">
                  {cuts.map(([why, n]) => <li key={why}><span className="tabular-nums text-slate-400">{n.toLocaleString()}</span> {CUT_TEXT[why]}</li>)}
                </ul>
              )}
              <p className="mt-1 text-[11px] text-slate-600">
                A piece under {GENERATOR_MODEL.minPiece.toLocaleString()} in value is never offered or asked for, and a trade whose bigger side is under {GENERATOR_MODEL.minPackage.toLocaleString()} is left out.
                {myDirection && myDirection.lane !== "push" && " Your team isn’t pushing for this season, so a starter unlikely to still be one in the season it is built for is never asked for."}
              </p>
            </details>
          )}
        </>
      )}
    </div>
  );
}

export default React.memo(TradeFinder);
