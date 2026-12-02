"use client";
// ============================================================
// The Trade Calculator. Since stage 26 of the 2026-11-30 Trade Finder rework
// plan it runs on the same engine and the same generator input as the
// Finder (hooks/useBoardBase.ts): packages priced with the best piece counting
// most, a verdict that is the Finder's own read of the offer (would it make
// the board, and if not, why not; for an offer the user got: accept, counter
// or decline), offers close to it that pass, a fair and a strong offer for one
// player of his, and who pays most for one piece of the user's. The old
// verdict (plain sums, star discount, drop cost, a 100-point "even" band) and
// the equalizer are gone.
// ============================================================
import React, { useCallback, useMemo } from "react";
import { getStoredPickValue } from "../../lib/helpers";
import type {
  TradeAttempt, SleeperPlayer, AugmentedPick, SleeperUser, FcTrendEntry, LeagueExpiringBlocks, LeagueMgmtRow,
} from "../../lib/types";
import { useBoardBase } from "../../hooks/useBoardBase";
import TradeRead from "./TradeRead";
import AcceptanceCard from "./AcceptanceCard";
import type { UseAcceptance } from "../../hooks/useAcceptance";
import { usePlayers } from "../../lib/PlayersContext";
import { useLeague } from "../../lib/LeagueContext";
import { useValues } from "../../lib/ValuesContext";
import { appPicks } from "../../lib/helpers/direction/appDirections";
import { pickKeyOf, type EngineAsset, type TradeInput } from "../../lib/helpers/valueEngine/engine";
import { checkOffer, type OfferFrom } from "../../lib/helpers/generator/offerCheck";
import { receivedVerdict } from "../../lib/helpers/generator/offerLoop";
import type { AskedTaps } from "./AskedTap";
import type { PlayerStances } from "../../lib/helpers/generator/stances";
import CalculatorResult, { type CalcTotals } from "./CalculatorResult";
import OfferVerdict from "./OfferVerdict";
import NearbyOffers from "./NearbyOffers";
import TargetSearch, { type CalcTarget } from "./TargetSearch";
import { engineAssetNames } from "./shared";
import { Card } from "../ui/Card";

const calcPickKey = (p: AugmentedPick) => `${p.season}-${p.round}-${p.roster_id}`;
const NO_ATTEMPTS: TradeAttempt[] = [];
const NO_DISCARDS: LeagueExpiringBlocks = {};
const NO_STANCES: PlayerStances = {};
const NO_OWNER: UseAcceptance["owner"] = () => ({ deals: 0, capableQbs: null, dealsKnown: false });

interface TradeCalculatorProps {
  calcOpponentRosterId: number | null;
  setCalcOpponentRosterId: (id: number | null) => void;
  calcGive: string[];
  setCalcGive: React.Dispatch<React.SetStateAction<string[]>>;
  calcReceive: string[];
  setCalcReceive: React.Dispatch<React.SetStateAction<string[]>>;
  calcGivePicks: string[];
  setCalcGivePicks: React.Dispatch<React.SetStateAction<string[]>>;
  calcReceivePicks: string[];
  setCalcReceivePicks: React.Dispatch<React.SetStateAction<string[]>>;
  calcSearchA: string;
  setCalcSearchA: (s: string) => void;
  calcSearchB: string;
  setCalcSearchB: (s: string) => void;
  calcShowAllPlayers: boolean;
  setCalcShowAllPlayers: (v: boolean) => void;
  loadingCalcValues: boolean;
  allPicks: AugmentedPick[];
  user: SleeperUser | null;
  onMarkAttempted: (attempt: Omit<TradeAttempt, "id" | "user_id" | "attempted_at" | "resolved_at">) => Promise<void>;
  sessionMarked: Set<string>;
  onSessionMark: (fingerprint: string) => void;
  setPlayerProfileId: (id: string | null) => void;
  loadUserExposure: (ownerId: string) => void;
  loadUserTrades: (ownerId: string, bypass?: boolean) => void;
  ignoredOwnerIds: string[];
  toggleIgnoredOwner: (ownerId: string) => void;
  /** FantasyCalc's trend rows: the engine's read flags a market spike the model hasn't followed. */
  fcTrendData?: FcTrendEntry[];
  /** The acceptance model for this league (Finder rework stage 23). */
  readAcceptance?: UseAcceptance["read"];
  /** What the generator reads besides the engine (stage 26): the offer log, the board's discards, the user's stances,
   *  and what the acceptance model knows of each owner. */
  attempts?: TradeAttempt[];
  discardedTrades?: LeagueExpiringBlocks;
  playerStances?: PlayerStances;
  ownerFacts?: UseAcceptance["owner"];
  /** Who made the offer on screen: the user, or the other owner (the received-offer checker). */
  calcFrom: OfferFrom;
  setCalcFrom: (from: OfferFrom) => void;
  /** The Management Hub's row for the league (dues for traded picks). Undefined: not read. */
  mgmt?: LeagueMgmtRow | null;
  /** His counter being entered (opened from Attempted Trades), and how the note is cleared. */
  counterNote?: string | null;
  onClearCounterNote?: () => void;
  /** "He asked about him" taps on the user's pieces. */
  asks?: AskedTaps;
}

function TradeCalculator({
  calcOpponentRosterId, setCalcOpponentRosterId,
  calcGive, setCalcGive, calcReceive, setCalcReceive,
  calcGivePicks, setCalcGivePicks, calcReceivePicks, setCalcReceivePicks,
  calcSearchA, setCalcSearchA, calcSearchB, setCalcSearchB,
  calcShowAllPlayers, setCalcShowAllPlayers,
  loadingCalcValues, allPicks, user,
  onMarkAttempted, sessionMarked, onSessionMark,
  setPlayerProfileId, loadUserExposure, loadUserTrades,
  ignoredOwnerIds, toggleIgnoredOwner, fcTrendData, readAcceptance,
  attempts, discardedTrades, playerStances, ownerFacts, calcFrom, setCalcFrom,
  mgmt, counterNote, onClearCounterNote, asks,
}: TradeCalculatorProps) {
  const players = usePlayers();
  const { selectedLeague, rosters, users } = useLeague();
  const { leagueAdjustedFcValues: calcFcValues, pickFcValues, selectedLeagueDynamicPickValues } = useValues();
  // The Finder's engine and generator input: one read of a trade on every screen.
  const { engine: valueEngine, input: boardBase, partners: boardPartners, leagueId } = useBoardBase({
    allPicks, fcTrendData, attempts: attempts ?? NO_ATTEMPTS, discardedTrades: discardedTrades ?? NO_DISCARDS,
    playerStances: playerStances ?? NO_STANCES, ownerFacts: ownerFacts ?? NO_OWNER, ignoredOwnerIds, mgmt,
  });
  const pickByKey = useMemo(() => new Map(allPicks.map((p) => [calcPickKey(p), p])), [allPicks]);

  const rosterToUser: Record<number, string> = {};
  rosters.forEach((r) => { rosterToUser[r.roster_id] = r.owner_id; });

  const myRoster = rosters.find((r) => r.owner_id === user?.user_id);
  const opponentRoster = calcOpponentRosterId != null
    ? rosters.find((r) => r.roster_id === calcOpponentRosterId)
    : null;

  const calcVal = (id: string) =>
    (calcFcValues as Record<string, number>)[id] ?? players[id]?.value ?? 0;

  const myAvailPlayers = (myRoster?.players || [] as string[])
    .map((id: string) => players[id])
    .filter((p): p is SleeperPlayer => !!p && ["QB","RB","WR","TE"].includes(p.position))
    .sort((a, b) => calcVal(b.player_id) - calcVal(a.player_id))
    .filter((p) => !calcGive.includes(p.player_id));

  const theirAvailPlayers = (opponentRoster?.players || [] as string[])
    .map((id: string) => players[id])
    .filter((p): p is SleeperPlayer => !!p && ["QB","RB","WR","TE"].includes(p.position))
    .sort((a, b) => calcVal(b.player_id) - calcVal(a.player_id))
    .filter((p) => !calcReceive.includes(p.player_id));

  const pickKey = calcPickKey;
  const myAvailPicks = allPicks.filter(
    (p) => p.owner_id === myRoster?.roster_id && !calcGivePicks.includes(pickKey(p))
  );
  const theirAvailPicks = allPicks.filter(
    (p) => p.owner_id === opponentRoster?.roster_id && !calcReceivePicks.includes(pickKey(p))
  );
  const pickInsight = (pick: AugmentedPick) => selectedLeagueDynamicPickValues[pickKey(pick)];

  // The engine's price once the league is read (the league's own curve at the pick's projected slot, what the verdict
  // and the saved prediction use); the round's stored value until then.
  const getPickValue = (key: string) => {
    const pick = pickByKey.get(key);
    if (!pick) return 0;
    if (valueEngine) return Math.round(valueEngine.pick(appPicks([pick])[0]).market);
    return pickInsight(pick)?.expectedValue ?? getStoredPickValue(pickFcValues, pick);
  };
  const pickLabel = (p: AugmentedPick) => {
    const origOwnerUserId = rosterToUser[p.roster_id];
    const origName = users[origOwnerUserId] || `Team ${p.roster_id}`;
    const via = p.roster_id !== p.owner_id ? ` (via ${origName})` : "";
    const slotLabel = p.slot && p.slot.includes(".")
      ? `${p.season} ${p.slot}`
      : `${p.season} Rd ${p.round}`;
    if (p.slot && p.slot.includes(".")) return `${slotLabel}${via}`;
    const dynamic = pickInsight(p);
    const suffix = dynamic ? ` · Predicted Slot ${dynamic.expectedSlot}` : "";
    return `${slotLabel}${suffix}${via}`;
  };

  const plainGive =
    calcGive.reduce((s: number, id: string) => s + calcVal(id), 0) +
    calcGivePicks.reduce((s: number, k: string) => s + getPickValue(k), 0);
  const plainReceive =
    calcReceive.reduce((s: number, id: string) => s + calcVal(id), 0) +
    calcReceivePicks.reduce((s: number, k: string) => s + getPickValue(k), 0);

  // The trade as the engine reads it (a = the user).
  const myRosterId = myRoster ? Number(myRoster.roster_id) : null;
  const trade = useMemo<TradeInput | null>(() => {
    if (myRosterId == null || calcOpponentRosterId == null) return null;
    if (calcGive.length + calcGivePicks.length === 0 || calcReceive.length + calcReceivePicks.length === 0) return null;
    const picksOf = (keys: readonly string[]) => keys.flatMap((k) => { const p = pickByKey.get(k); return p ? appPicks([p]) : []; });
    return {
      a: { rosterId: myRosterId, players: calcGive, picks: picksOf(calcGivePicks) },
      b: { rosterId: Number(calcOpponentRosterId), players: calcReceive, picks: picksOf(calcReceivePicks) },
    };
  }, [myRosterId, calcOpponentRosterId, calcGive, calcGivePicks, calcReceive, calcReceivePicks, pickByKey]);
  const tradeSignature = trade
    ? `${trade.b.rosterId}|${[...calcGive, ...calcGivePicks].sort().join(",")}|${[...calcReceive, ...calcReceivePicks].sort().join(",")}`
    : "";
  const check = useMemo(() => (boardBase && trade ? checkOffer(boardBase, trade, calcFrom) : null), [boardBase, trade, calcFrom]);
  const market = check?.offer.read.a.market;
  const totals: CalcTotals = market
    ? { give: market.gives, receive: market.gets, sumGive: market.sumGives, sumReceive: market.sumGets, weighted: true }
    : { give: plainGive, receive: plainReceive, sumGive: plainGive, sumReceive: plainReceive, weighted: false };

  const ownerName = useCallback((rosterId: number): string => {
    const roster = rosters.find((r) => Number(r.roster_id) === Number(rosterId));
    return (roster && users[roster.owner_id]) || `Team ${rosterId}`;
  }, [rosters, users]);
  const names = useCallback((assets: readonly EngineAsset[], holder: number) => engineAssetNames(assets, holder, ownerName), [ownerName]);

  /** An offer from a search, into the Calculator: it is now an offer the user is making. */
  const loadTrade = (t: TradeInput) => {
    setCalcOpponentRosterId(t.b.rosterId);
    setCalcGive([...t.a.players]);
    setCalcReceive([...t.b.players]);
    setCalcGivePicks(t.a.picks.map((p) => pickKeyOf(p)));
    setCalcReceivePicks(t.b.picks.map((p) => pickKeyOf(p)));
    setCalcSearchA("");
    setCalcSearchB("");
    setCalcFrom("me");
    if (typeof document !== "undefined") document.getElementById("calc-summary")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // Target mode: one player of his and nothing of the user's; who pays most: one piece of the user's and nothing of his.
  const target: CalcTarget | null = (() => {
    const giving = calcGive.length + calcGivePicks.length, getting = calcReceive.length + calcReceivePicks.length;
    if (giving === 0 && getting === 1 && calcReceive.length === 1 && opponentRoster?.players?.includes(calcReceive[0])) {
      const id = calcReceive[0];
      return { kind: "get", playerId: id, partner: Number(opponentRoster.roster_id), name: players[id]?.full_name ?? id };
    }
    if (getting === 0 && giving === 1) {
      if (calcGive.length === 1 && myRoster?.players?.includes(calcGive[0])) {
        return { kind: "give", key: calcGive[0], name: players[calcGive[0]]?.full_name ?? calcGive[0] };
      }
      const pick = calcGivePicks.length === 1 ? pickByKey.get(calcGivePicks[0]) : undefined;
      if (pick && Number(pick.owner_id) === myRosterId) return { kind: "give", key: `pick:${calcGivePicks[0]}`, name: pickLabel(pick) };
    }
    return null;
  })();

  const filterPlayers = (list: SleeperPlayer[], search: string) =>
    search.trim().length >= 1
      ? list.filter((p) => p.full_name?.toLowerCase().includes(search.toLowerCase()))
      : list;

  const filterPicks = (list: AugmentedPick[], search: string) => {
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter((p) =>
      pickLabel(p).toLowerCase().includes(q) || String(p.season).includes(q)
    );
  };

  // Historical-logging escape hatch: a player who's since moved teams (or been
  // dropped) no longer shows up on either roster, so the normal roster-scoped
  // pickers can't find them. When calcShowAllPlayers is on, search the entire
  // Sleeper player database instead — gated behind a minimum query length so
  // we never map/sort/render the ~thousands of skill-position entries at once.
  const ALL_PLAYER_SEARCH_MIN = 2;
  const searchAllPlayers = (search: string, excludeIds: string[]): SleeperPlayer[] => {
    const q = search.trim().toLowerCase();
    if (q.length < ALL_PLAYER_SEARCH_MIN) return [];
    const excluded = new Set(excludeIds);
    return Object.values(players)
      .filter((p): p is SleeperPlayer =>
        !!p &&
        ["QB", "RB", "WR", "TE"].includes(p.position) &&
        !excluded.has(p.player_id) &&
        !!p.full_name?.toLowerCase().includes(q)
      )
      .sort((a, b) => calcVal(b.player_id) - calcVal(a.player_id))
      .slice(0, 25);
  };

  const assetRow = (label: string, value: number, onAdd: () => void, playerId?: string, idx = 0) => (
    <div
      key={`${playerId ?? label}-${idx}`}
      className="w-full flex items-center justify-between px-3 py-2 bg-slate-800 hover:bg-slate-700 rounded-lg transition"
    >
      <button onClick={onAdd} className="flex-1 text-sm truncate text-left">{label}</button>
      <div className="flex items-center gap-2 shrink-0 ml-2">
        <span className="text-xs text-blue-300 font-mono">{value > 0 ? value.toLocaleString() : "—"}</span>
        {playerId && (
          <button
            onClick={(e) => { e.stopPropagation(); setPlayerProfileId(playerId); }}
            className="text-slate-600 hover:text-blue-400 text-xs transition"
            title="View profile"
          >ⓘ</button>
        )}
      </div>
    </div>
  );

  if (!selectedLeague) {
    return <p className="text-slate-400 text-sm">Select a league from the dropdown above to use the Trade Calculator.</p>;
  }

  return (
    <div>
      <p className="text-xs text-slate-500 mb-2">
        Powered by FantasyCalc — values calibrated for <strong className="text-slate-300">{selectedLeague.name}</strong>.
        {loadingCalcValues && <span className="ml-2 text-blue-400">Loading values…</span>}
      </p>

      {/* Opponent picker */}
      <div className="mb-6">
        <label className="text-xs text-slate-400 mb-1 block">Trade with</label>
        <div className="flex flex-col md:flex-row gap-3">
          <select
            value={calcOpponentRosterId ?? ""}
            onChange={(e) => {
              setCalcOpponentRosterId(e.target.value ? Number(e.target.value) : null);
              setCalcReceive([]);
              setCalcReceivePicks([]);
              setCalcSearchB("");
            }}
            className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-blue-500 w-full md:w-64"
          >
            <option value="">Select opponent...</option>
            {rosters
              .filter((r) => r.owner_id !== user?.user_id)
              .map((r) => {
                const isIgnored = ignoredOwnerIds.includes(r.owner_id);
                return (
                  <option key={r.roster_id} value={r.roster_id}>
                    {isIgnored ? "🚫 " : ""}{users[r.owner_id] || `Team ${r.roster_id}`}{isIgnored ? " (Ignored)" : ""}
                  </option>
                );
              })}
          </select>

          {opponentRoster && (
            <>
              <button
                onClick={() => loadUserExposure(opponentRoster.owner_id)}
                className="bg-slate-800 border border-slate-700 hover:border-blue-500 text-white rounded-xl px-3 py-2 text-sm font-medium transition whitespace-nowrap"
              >
                Most Owned Players
              </button>

              <button
                onClick={() => loadUserTrades(opponentRoster.owner_id)}
                className="bg-slate-800 border border-slate-700 hover:border-blue-500 text-white rounded-xl px-3 py-2 text-sm font-medium transition whitespace-nowrap"
              >
                Recent Trades
              </button>

              <button
                onClick={() => toggleIgnoredOwner(opponentRoster.owner_id)}
                className={`rounded-xl px-3 py-2 text-sm font-medium border transition whitespace-nowrap ${
                  ignoredOwnerIds.includes(opponentRoster.owner_id)
                    ? "bg-slate-800 border-slate-700 text-slate-500 hover:border-slate-600 hover:text-slate-400"
                    : "bg-slate-800 border-slate-700 text-slate-400 hover:border-slate-600 hover:text-slate-300"
                }`}
              >
                {ignoredOwnerIds.includes(opponentRoster.owner_id) ? "Remove Ignore" : "Ignore Owner"}
              </button>
            </>
          )}
        </div>

        {/* Ignored owner warning banner */}
        {opponentRoster && ignoredOwnerIds.includes(opponentRoster.owner_id) && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-slate-700 bg-slate-800/50 px-3 py-2.5">
            <span className="text-slate-500 text-sm leading-none mt-0.5">🚫</span>
            <div>
              <p className="text-sm font-medium text-slate-400">
                {users[opponentRoster.owner_id] || "This owner"} is on your ignore list
              </p>
              <p className="text-xs text-slate-600 mt-0.5">
                Excluded from Trade Finder and Recommendations. Click &quot;Remove Ignore&quot; above to re-enable.
              </p>
            </div>
          </div>
        )}

        <label className="mt-3 flex items-center gap-2 text-xs text-slate-400 cursor-pointer select-none w-fit">
          <input
            type="checkbox"
            checked={calcShowAllPlayers}
            onChange={(e) => setCalcShowAllPlayers(e.target.checked)}
            className="rounded border-slate-700 bg-slate-800 text-blue-500 focus:ring-blue-500 focus:ring-offset-slate-900"
          />
          Search all players, not just current rosters
          <span className="text-slate-600">— for logging an old offer involving someone who&apos;s since changed teams</span>
        </label>
      </div>

      {/* Asset panels — stacked on phone, side-by-side from md up */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
        {/* Your assets */}
        <Card>
          <div className="text-xs font-bold uppercase tracking-widest text-slate-400 mb-3">
            Your Assets — {user?.user_id ? (users[user.user_id] || "You") : "You"}
          </div>
          <input
            type="text"
            value={calcSearchA}
            onChange={(e) => setCalcSearchA(e.target.value)}
            placeholder={calcShowAllPlayers ? "Search all players by name..." : "Filter players..."}
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-xs mb-3 focus:outline-none focus:border-blue-500"
          />
          <div className="space-y-1 max-h-56 overflow-y-auto pr-1">
            {(() => {
              if (calcShowAllPlayers) {
                if (calcSearchA.trim().length < ALL_PLAYER_SEARCH_MIN) return (
                  <p className="text-xs text-slate-600">Type at least 2 letters to search all players</p>
                );
                const playerResults = searchAllPlayers(calcSearchA, calcGive);
                const pickResults = filterPicks(myAvailPicks, calcSearchA);
                if (playerResults.length === 0 && pickResults.length === 0) return <p className="text-xs text-slate-600">No player or pick found — try a different name</p>;
                const items = [
                  ...playerResults.map((p) => ({
                    label: `${p.full_name} (${p.position}${p.team ? ` · ${p.team}` : ""})`,
                    value: calcVal(p.player_id),
                    playerId: p.player_id as string | undefined,
                    onAdd: () => setCalcGive((prev: string[]) => [...prev, p.player_id]),
                  })),
                  ...pickResults.map((p) => ({
                    label: pickLabel(p),
                    value: getPickValue(pickKey(p)),
                    playerId: undefined as string | undefined,
                    onAdd: () => setCalcGivePicks((prev: string[]) => [...prev, pickKey(p)]),
                  })),
                ].sort((a, b) => b.value - a.value);
                return items.map((item, idx) => assetRow(item.label, item.value, item.onAdd, item.playerId, idx));
              }
              const items = [
                ...filterPlayers(myAvailPlayers, calcSearchA).map((p) => ({
                  label: `${p.full_name} (${p.position} · ${p.team})`,
                  value: calcVal(p.player_id),
                  playerId: p.player_id as string | undefined,
                  onAdd: () => setCalcGive((prev: string[]) => [...prev, p.player_id]),
                })),
                ...filterPicks(myAvailPicks, calcSearchA).map((p) => ({
                  label: pickLabel(p),
                  value: getPickValue(pickKey(p)),
                  playerId: undefined as string | undefined,
                  onAdd: () => setCalcGivePicks((prev: string[]) => [...prev, pickKey(p)]),
                })),
              ].sort((a, b) => b.value - a.value);
              if (items.length === 0) return <p className="text-xs text-slate-600">No assets available</p>;
              return items.map((item, idx) => assetRow(item.label, item.value, item.onAdd, item.playerId, idx));
            })()}
          </div>
        </Card>

        {/* Their assets */}
        <Card>
          <div className="text-xs font-bold uppercase tracking-widest text-slate-400 mb-3">
            {opponentRoster
              ? `${users[opponentRoster.owner_id] || "Opponent"}'s Assets`
              : "Their Assets"}
          </div>
          <input
            type="text"
            value={calcSearchB}
            onChange={(e) => setCalcSearchB(e.target.value)}
            placeholder={
              !opponentRoster ? "Search any player to find their team..."
              : calcShowAllPlayers ? "Search all players by name..."
              : "Filter players..."
            }
            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-xs mb-3 focus:outline-none focus:border-blue-500"
          />
          <div className="space-y-1 max-h-56 overflow-y-auto pr-1">
            {!opponentRoster ? (() => {
              const q = calcSearchB.trim().toLowerCase();
              if (q.length < 1) return (
                <p className="text-xs text-slate-600">Search a player name above or select an opponent from the dropdown</p>
              );
              const allRosterPlayers = rosters
                .filter((r) => r.owner_id !== user?.user_id)
                .flatMap((r) =>
                  (r.players || []).map((id: string) => {
                    const p = players[id];
                    return p ? { ...p, _rosterId: r.roster_id } : null;
                  })
                )
                .filter((p): p is SleeperPlayer & { _rosterId: number } =>
                  !!p &&
                  ["QB","RB","WR","TE"].includes(p.position) &&
                  !!p.full_name?.toLowerCase().includes(q) &&
                  !calcReceive.includes(p.player_id)
                )
                .sort((a, b) => calcVal(b.player_id) - calcVal(a.player_id));
              if (allRosterPlayers.length === 0) return (
                <p className="text-xs text-slate-600">No player found — try a different name (picks aren&apos;t searchable until an opponent is selected)</p>
              );
              return allRosterPlayers.map((p, idx) =>
                assetRow(`${p.full_name} (${p.position} · ${p.team})`, calcVal(p.player_id), () => {
                  setCalcOpponentRosterId(p._rosterId);
                  setCalcReceive((prev) => [...prev, p.player_id]);
                }, p.player_id, idx)
              );
            })() : calcShowAllPlayers ? (() => {
                if (calcSearchB.trim().length < ALL_PLAYER_SEARCH_MIN) return (
                  <p className="text-xs text-slate-600">Type at least 2 letters to search all players</p>
                );
                const playerResults = searchAllPlayers(calcSearchB, calcReceive);
                const pickResults = filterPicks(theirAvailPicks, calcSearchB);
                if (playerResults.length === 0 && pickResults.length === 0) return <p className="text-xs text-slate-600">No player or pick found — try a different name</p>;
                const items = [
                  ...playerResults.map((p) => ({
                    label: `${p.full_name} (${p.position}${p.team ? ` · ${p.team}` : ""})`,
                    value: calcVal(p.player_id),
                    playerId: p.player_id as string | undefined,
                    onAdd: () => setCalcReceive((prev: string[]) => [...prev, p.player_id]),
                  })),
                  ...pickResults.map((p) => ({
                    label: pickLabel(p),
                    value: getPickValue(pickKey(p)),
                    playerId: undefined as string | undefined,
                    onAdd: () => setCalcReceivePicks((prev: string[]) => [...prev, pickKey(p)]),
                  })),
                ].sort((a, b) => b.value - a.value);
                return items.map((item, idx) => assetRow(item.label, item.value, item.onAdd, item.playerId, idx));
              })() : (() => {
                const items = [
                  ...filterPlayers(theirAvailPlayers, calcSearchB).map((p) => ({
                    label: `${p.full_name} (${p.position} · ${p.team})`,
                    value: calcVal(p.player_id),
                    playerId: p.player_id as string | undefined,
                    onAdd: () => setCalcReceive((prev: string[]) => [...prev, p.player_id]),
                  })),
                  ...filterPicks(theirAvailPicks, calcSearchB).map((p) => ({
                    label: pickLabel(p),
                    value: getPickValue(pickKey(p)),
                    playerId: undefined as string | undefined,
                    onAdd: () => setCalcReceivePicks((prev: string[]) => [...prev, pickKey(p)]),
                  })),
                ].sort((a, b) => b.value - a.value);
                if (items.length === 0) return <p className="text-xs text-slate-600">No assets available</p>;
                return items.map((item, idx) => assetRow(item.label, item.value, item.onAdd, item.playerId, idx));
              })()
            }
          </div>
        </Card>
      </div>

      {target && myRosterId != null && (
        <TargetSearch
          base={boardBase}
          partners={boardPartners}
          target={target}
          leagueId={leagueId}
          ownerName={ownerName}
          names={names}
          myRosterId={myRosterId}
          onLoad={loadTrade}
        />
      )}

      <div id="calc-summary" className="scroll-mt-4" />
      <CalculatorResult
        calcGive={calcGive}
        setCalcGive={setCalcGive}
        calcReceive={calcReceive}
        setCalcReceive={setCalcReceive}
        calcGivePicks={calcGivePicks}
        setCalcGivePicks={setCalcGivePicks}
        calcReceivePicks={calcReceivePicks}
        setCalcReceivePicks={setCalcReceivePicks}
        allPicks={allPicks}
        myRoster={myRoster}
        calcOpponentRosterId={calcOpponentRosterId}
        calcVal={calcVal}
        getPickValue={getPickValue}
        pickKey={pickKey}
        pickLabel={pickLabel}
        totals={totals}
        calcFrom={calcFrom}
        setCalcFrom={setCalcFrom}
        verdict={
          <OfferVerdict
            check={check}
            oppName={(opponentRoster && users[opponentRoster.owner_id]) || "Them"}
            missing={!trade ? "incomplete" : !boardBase ? "waiting" : "unreadable"}
            timing={boardBase?.at != null && trade && myRosterId != null
              ? { at: boardBase.at, teams: rosters.length, nameOf: (asset, side) => names([asset], side === "give" ? myRosterId : trade.b.rosterId) }
              : null}
          />
        }
        afterSummary={check && boardBase && trade ? (
          <NearbyOffers
            base={boardBase}
            trade={trade}
            signature={`${tradeSignature}|${calcFrom}`}
            from={calcFrom}
            kind={check.kind}
            oppName={(opponentRoster && users[opponentRoster.owner_id]) || "him"}
            names={(assets, mine) => names(assets, mine ? trade.a.rosterId : trade.b.rosterId)}
            onLoad={loadTrade}
          />
        ) : null}
        onMarkAttempted={onMarkAttempted}
        sessionMarked={sessionMarked}
        onSessionMark={onSessionMark}
        receivedVerdict={() => receivedVerdict(boardBase && trade ? checkOffer(boardBase, trade, "them") : null)}
        counterNote={counterNote}
        onDone={onClearCounterNote}
        asked={asks && calcOpponentRosterId != null ? (ref) => asks.asked(Number(calcOpponentRosterId), ref) : undefined}
        onToggleAsked={asks && calcOpponentRosterId != null ? (ref) => asks.toggle(Number(calcOpponentRosterId), ref) : undefined}
      />

      {/* The same values the "I Sent This" button saves with the offer, so the number shown is the number kept. An
          offer he made has no chance of a yes to read: it is the user's call. */}
      {calcFrom === "me" && <AcceptanceCard
        oppName={(opponentRoster && users[opponentRoster.owner_id]) || "the other owner"}
        result={readAcceptance?.(calcOpponentRosterId, {
          give_players: calcGive.map((id) => ({ value: calcVal(id), position: players[id]?.position ?? null })),
          give_picks: calcGivePicks.map((k) => ({ value: getPickValue(k) })),
          receive_players: calcReceive.map((id) => ({ value: calcVal(id), position: players[id]?.position ?? null })),
          receive_picks: calcReceivePicks.map((k) => ({ value: getPickValue(k) })),
        }) ?? null}
      />}

      <TradeRead
        engine={valueEngine}
        myRosterId={myRoster?.roster_id ?? null}
        oppRosterId={calcOpponentRosterId}
        give={calcGive}
        receive={calcReceive}
        givePicks={allPicks.filter((p) => calcGivePicks.includes(pickKey(p)))}
        receivePicks={allPicks.filter((p) => calcReceivePicks.includes(pickKey(p)))}
        oppName={(opponentRoster && users[opponentRoster.owner_id]) || "Them"}
      />
    </div>
  );
}

export default React.memo(TradeCalculator);
