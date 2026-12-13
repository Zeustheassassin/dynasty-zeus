"use client";
// ============================================================
// The Trade Calculator. Since stage 26 of the 2026-11-30 Trade Finder rework
// plan it runs on the same engine and the same generator input as the
// Finder (hooks/useBoardBase.ts): packages priced with the best piece counting
// most, a verdict that is the Finder's own read of the offer (would it make
// the board, and if not, why not; for an offer the user got: accept, counter
// or decline), offers close to it that pass, a fair and a strong offer for one
// player of his, and who pays most for one piece of the user's.
//
// Site revamp R9 (2026-12-03, built to the R0 Trade board): it sits beside the
// Finder on one screen, so it is one narrow column: the league and the owner,
// "You give" and "You get" as boxes with a search and the picks as chips to
// tap (the user's T-5: "the slow part is finding the specific pick"), then
// the call. The two charts (give / get bars and the margin gauge) are gone
// (V-14: "the charts have been a large fail"); the numbers are in the call.
// ============================================================
import React, { useCallback, useMemo, useState } from "react";
import { getStoredPickValue } from "../../lib/helpers";
import { pickViaLabel } from "../../lib/helpers/picks";
import type {
  TradeAttempt, TradeAttemptAsset, TradeAttemptPick, SleeperPlayer, AugmentedPick, SleeperUser, FcTrendEntry, LeagueExpiringBlocks,
  LeagueMgmtRow, LeagueSimulation, SleeperLeague,
} from "../../lib/types";
import { useBoardBase, type BoardBaseArgs } from "../../hooks/useBoardBase";
import TradeRead from "./TradeRead";
import AcceptanceCard from "./AcceptanceCard";
import type { UseAcceptance } from "../../hooks/useAcceptance";
import { usePlayers } from "../../lib/PlayersContext";
import { useLeague } from "../../lib/LeagueContext";
import { useValues } from "../../lib/ValuesContext";
import { appPicks } from "../../lib/helpers/direction/appDirections";
import { getSleeperLeagueOrder } from "../../lib/helpers/leagueOrder";
import { pickKeyOf, type EngineAsset, type TradeInput } from "../../lib/helpers/valueEngine/engine";
import { checkOffer, type OfferFrom } from "../../lib/helpers/generator/offerCheck";
import { receivedVerdict } from "../../lib/helpers/generator/offerLoop";
import { calcSendSource, calcTradeSignature } from "../../lib/helpers/generator/suggestedOffer";
import { AskedTap, type AskedTaps } from "./AskedTap";
import type { PlayerStances } from "../../lib/helpers/generator/stances";
import type { OwnerHolds } from "../../lib/helpers/generator/holds";
import OfferVerdict, { OfferFromToggle } from "./OfferVerdict";
import NearbyOffers from "./NearbyOffers";
import TargetSearch, { type CalcTarget } from "./TargetSearch";
import { buildTradeFingerprint, engineAssetNames } from "./shared";
import { Card } from "../ui/Card";
import { ContractChips, TradeContractNote } from "../contracts/ContractSituation";
import { useLeagueStartup } from "../../hooks/useLeagueStartup";
import { usePracticeStartup } from "../../hooks/usePracticeStartup";
import { useDraftNightState } from "../../lib/DraftNightContext";
import type { StartupChartPick } from "../../lib/helpers/startupPicks";
import type { SleeperNFLState } from "../../lib/types";
import StartupTradeCall from "./StartupTradeCall";
import { ValueTrend } from "./ValueTrend";
import { OutsideCalcsBlock, offerPieceOf } from "./OutsideCalcs";
import type { OfferPiece } from "../../lib/helpers/outsideCalcs/outsideCalcs";

const calcPickKey = (p: AugmentedPick) => `${p.season}-${p.round}-${p.roster_id}`;
/** A startup pick on a side of the trade (S7): "startup:28" is the startup's 28th pick. */
const STARTUP_KEY = "startup:";
const startupKey = (pickNo: number) => `${STARTUP_KEY}${pickNo}`;
const startupPickNo = (key: string): number | null => (key.startsWith(STARTUP_KEY) ? Number(key.slice(STARTUP_KEY.length)) : null);
const NO_LEAGUES: readonly SleeperLeague[] = [];
const NO_ATTEMPTS: TradeAttempt[] = [];
const NO_DISCARDS: LeagueExpiringBlocks = {};
const NO_STANCES: PlayerStances = {};
const NO_OWNER: UseAcceptance["owner"] = () => ({ deals: 0, capableQbs: null, dealsKnown: false, wants: null });
const SKILL = ["QB", "RB", "WR", "TE"];
/** Searching every player (to log an old offer with someone who has since moved) needs this many letters. */
const ALL_PLAYER_SEARCH_MIN = 2;
const ORDINAL = ["", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th"];
const num = (x: number) => Math.round(x).toLocaleString("en-US");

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
  openPlayer: (id: string) => void;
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
  /** Each owner's hold on one of his players, league by league (holds.ts): the counters and searches don't ask for it. */
  ownerHolds?: OwnerHolds;
  ownerFacts?: UseAcceptance["owner"];
  /** Who made the offer on screen: the user, or the other owner (the received-offer checker). */
  calcFrom: OfferFrom;
  setCalcFrom: (from: OfferFrom) => void;
  /** The Finder's offer last opened here (suggestedOffer.ts calcTradeSignature), and its setter: sent unchanged, it is
   *  logged as the Finder's (source FINDER), changed it is the user's own (CALCULATOR). */
  calcSuggested?: string | null;
  setCalcSuggested?: (signature: string | null) => void;
  /** The Management Hub's row for the league (dues for traded picks). Undefined: not read. */
  mgmt?: LeagueMgmtRow | null;
  /** The league's activity grade, everything on record: D or F = no dues paid ahead (leagueDues.ts). */
  leagueGrade?: string | null;
  /** His counter being entered (opened from History), and how the note is cleared. */
  counterNote?: string | null;
  onClearCounterNote?: () => void;
  /** "He asked about him" taps on the user's pieces. */
  asks?: AskedTaps;
  /** The league picker (R9): every league, and how another becomes the selected one. Absent: no picker. */
  leagues?: readonly SleeperLeague[];
  onSwitchLeague?: (leagueId: string) => void;
  /** Every roster's Roster Crunch with its weight for the week (rosterCuts.ts leagueCrunch). */
  crunch?: BoardBaseArgs["crunch"];
  /** Sleeper's NFL state: what the league's startup takes before a kicker or rookie goes (S7). */
  nflState?: SleeperNFLState | null;
}

/** One piece on a side of the trade. */
interface Chosen { key: string; name: string; sub: string; value: number; playerId?: string; extra?: React.ReactNode; onRemove: () => void; onOpen?: () => void }
/** One row of a side's search. */
interface Option { key: string; name: string; sub: string; value: number; onAdd: () => void }
/** A pick to tap. */
interface Chip { key: string; label: string; value: number; onAdd: () => void }

/** One side of the trade: what is on it, a search to add to it, and its picks as chips. */
function SideBox({
  label, chosen, search, setSearch, options, placeholder, chips, chipsLabel, empty, startupChips, startupLabel,
}: {
  label: string; chosen: readonly Chosen[]; search: string; setSearch: (s: string) => void;
  options: readonly Option[]; placeholder: string; chips: readonly Chip[]; chipsLabel: string; empty?: string | null;
  /** The side's startup picks still to make, while the league's startup is under way (S7). */
  startupChips?: readonly Chip[]; startupLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const list = open || search.trim() ? options : [];
  return (
    <div className="mt-4">
      <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3">{label}</div>
      <div className="mt-2 space-y-2 rounded-xl border border-line p-3">
        {chosen.map((c) => (
          <div key={c.key} className="flex min-h-[48px] items-center gap-2 rounded-[10px] bg-raised px-3 py-1.5">
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 items-center gap-1.5">
                {c.onOpen
                  ? <button type="button" onClick={c.onOpen} className="truncate text-left text-sm font-semibold text-ink hover:underline">{c.name}</button>
                  : <span className="truncate text-sm font-semibold text-ink">{c.name}</span>}
                {c.playerId && <span className="hidden items-center gap-1 sm:inline-flex"><ContractChips sleeperId={c.playerId} compact /></span>}
              </span>
              <span className="block truncate text-[12px] text-ink-3">{c.sub}</span>
            </span>
            {c.extra}
            <span className="flex shrink-0 flex-col items-end gap-0.5">
              <span className="tabular-nums text-sm text-ink-2">{c.value > 0 ? num(c.value) : "—"}</span>
              {c.playerId && <ValueTrend playerId={c.playerId} name={c.name} />}
            </span>
            <button type="button" onClick={c.onRemove} aria-label={`Remove ${c.name}`} className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink-3 transition hover:bg-selected hover:text-ink">×</button>
          </div>
        ))}
        <label className="flex h-[38px] items-center gap-2 rounded-[9px] border border-dashed border-line-strong px-3 text-sm text-ink-3">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            placeholder={placeholder}
            aria-label={placeholder}
            className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-ink-3"
          />
        </label>
        {list.length > 0 && (
          <ul className="max-h-60 space-y-1 overflow-y-auto pr-1">
            {list.map((o) => (
              <li key={o.key}>
                <button
                  type="button"
                  // Before the search box loses focus, so the list is still there when the click lands.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={o.onAdd}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition hover:bg-raised"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm text-ink">{o.name}</span>
                    {o.sub && <span className="block truncate text-[12px] text-ink-3">{o.sub}</span>}
                  </span>
                  <span className="shrink-0 tabular-nums text-[12px] text-ink-2">{o.value > 0 ? num(o.value) : "—"}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {(open || search.trim()) && list.length === 0 && empty && <p className="px-1 text-[12px] text-ink-3">{empty}</p>}
        {[{ list: startupChips ?? [], title: startupLabel ?? "" }, { list: chips, title: chipsLabel }].map(({ list: group, title }) => group.length > 0 && (
          <div key={title} className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="mr-1 text-[12px] text-ink-3">{title}</span>
            {group.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={c.onAdd}
                title={`Add ${c.label} (${num(c.value)})`}
                className="inline-flex h-7 items-center rounded-full border border-line-strong px-2.5 text-[12px] font-medium text-ink-2 transition hover:border-ink-3 hover:text-ink"
              >
                {c.label}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function TradeCalculator({
  calcOpponentRosterId, setCalcOpponentRosterId,
  calcGive, setCalcGive, calcReceive, setCalcReceive,
  calcGivePicks, setCalcGivePicks, calcReceivePicks, setCalcReceivePicks,
  calcSearchA, setCalcSearchA, calcSearchB, setCalcSearchB,
  calcShowAllPlayers, setCalcShowAllPlayers,
  loadingCalcValues, allPicks, user,
  onMarkAttempted, sessionMarked, onSessionMark,
  openPlayer,
  ignoredOwnerIds, toggleIgnoredOwner, fcTrendData, readAcceptance,
  attempts, discardedTrades, playerStances, ownerHolds, ownerFacts, calcFrom, setCalcFrom, calcSuggested, setCalcSuggested,
  mgmt, leagueGrade, counterNote, onClearCounterNote, asks, leagues, onSwitchLeague, crunch, nflState,
}: TradeCalculatorProps) {
  const players = usePlayers();
  const { selectedLeague, rosters, users } = useLeague();
  const { leagueAdjustedFcValues: calcFcValues, pickFcValues, selectedLeagueDynamicPickValues, previewTradeSimulation } = useValues();
  // The Finder's engine and generator input: one read of a trade on every screen.
  const { engine: valueEngine, input: boardBase, partners: boardPartners, leagueId } = useBoardBase({
    allPicks, fcTrendData, attempts: attempts ?? NO_ATTEMPTS, discardedTrades: discardedTrades ?? NO_DISCARDS,
    playerStances: playerStances ?? NO_STANCES, ownerHolds, ownerFacts: ownerFacts ?? NO_OWNER, ignoredOwnerIds, mgmt, leagueGrade, crunch,
  });
  const pickByKey = useMemo(() => new Map(allPicks.map((p) => [calcPickKey(p), p])), [allPicks]);
  const pickKey = calcPickKey;
  // The league's startup while it isn't finished (S7): its picks are pieces here, valued by the startup pick chart.
  // Practice draft plan P4: a practice startup the app follows (on this device, moved within a day) stands in, as it
  // does on the Startup Board, and a trade of its picks can be made in it (it is never logged).
  const practiceApi = usePracticeStartup(selectedLeague?.league_id ?? null);
  const { practices: practiceNights } = useDraftNightState();
  const followsPractice = practiceNights.some((n) => n.row.kind === "startup" && n.leagueId === String(selectedLeague?.league_id ?? ""));
  const startup = useLeagueStartup({
    user, leagues: leagues ?? NO_LEAGUES, nflState: nflState ?? null, underWayOnly: true, practice: followsPractice ? practiceApi.session : null,
  });
  const [practiceTradeNote, setPracticeTradeNote] = useState<string | null>(null);
  const startupModel = startup.on && startup.order ? startup.pickModel : null;
  const startupPicks = useMemo(() => new Map((startupModel?.picks ?? []).map((p) => [startupKey(p.pickNo), p])), [startupModel]);
  const startupBlend = useMemo(() => new Map((startup.pool?.rows ?? []).filter((r) => r.playerId).map((r) => [r.playerId!, r.blend])), [startup.pool]);
  const startupLabel = (p: StartupChartPick) => `Startup ${p.slot} (#${p.pickNo})`;

  const rosterToUser: Record<number, string> = {};
  rosters.forEach((r) => { rosterToUser[r.roster_id] = r.owner_id; });
  const myRoster = rosters.find((r) => r.owner_id === user?.user_id);
  const opponentRoster = calcOpponentRosterId != null ? rosters.find((r) => r.roster_id === calcOpponentRosterId) ?? null : null;
  const oppName = (opponentRoster && users[opponentRoster.owner_id]) || "them";

  const calcVal = (id: string) => (calcFcValues as Record<string, number>)[id] ?? players[id]?.value ?? 0;
  const pickInsight = (pick: AugmentedPick) => selectedLeagueDynamicPickValues[pickKey(pick)];
  // The engine's price once the league is read (the league's own curve at the pick's projected slot, what the verdict
  // and the saved prediction use); the round's stored value until then.
  const getPickValue = (key: string) => {
    if (startupPickNo(key) != null) return startupPicks.get(key)?.yours ?? 0;
    const pick = pickByKey.get(key);
    if (!pick) return 0;
    if (valueEngine) return Math.round(valueEngine.pick(appPicks([pick])[0]).market);
    return pickInsight(pick)?.expectedValue ?? getStoredPickValue(pickFcValues, pick);
  };
  const nameOfRoster = (rosterId: number) => users[rosterToUser[rosterId]] || `Team ${rosterId}`;
  /** A pick in full: "2027 1.09", "2028 Rd 1 · Predicted Slot 4 (via Sam)"; a kicker pick, "2027 1.04 (K Butker)". */
  const pickLabel = (p: AugmentedPick) => {
    const via = pickViaLabel(p, nameOfRoster);
    if (p.slot && p.slot.includes(".")) return `${p.season} ${p.slot}${via}`;
    const dynamic = pickInsight(p);
    return `${p.season} Rd ${p.round}${dynamic ? ` · Predicted Slot ${dynamic.expectedSlot}` : ""}${via}`;
  };
  /** A pick as a chip: "2027 1.09", "2028 1st", "2028 2nd · Sam's". */
  const pickChip = (p: AugmentedPick) => {
    const base = p.slot && p.slot.includes(".") ? `${p.season} ${p.slot}` : `${p.season} ${ORDINAL[Number(p.round)] ?? `Rd ${p.round}`}`;
    if (p.kicker) return `${base} · K ${p.kicker.name}`;
    return p.roster_id !== p.owner_id ? `${base} · ${nameOfRoster(p.roster_id)}’s` : base;
  };
  const playerSub = (p: SleeperPlayer | undefined) => (p ? [p.position, p.team, p.age ? String(p.age) : null].filter(Boolean).join(" · ") : "");

  // The trade as the engine reads it (a = the user).
  const myRosterId = myRoster ? Number(myRoster.roster_id) : null;
  const inStartup = [...calcGivePicks, ...calcReceivePicks].some((k) => startupPickNo(k) != null);
  const trade = useMemo<TradeInput | null>(() => {
    // A trade that holds a startup pick is read by the startup pick chart, not the Finder's engine.
    if (inStartup) return null;
    if (myRosterId == null || calcOpponentRosterId == null) return null;
    if (calcGive.length + calcGivePicks.length === 0 || calcReceive.length + calcReceivePicks.length === 0) return null;
    const picksOf = (keys: readonly string[]) => keys.flatMap((k) => { const p = pickByKey.get(k); return p ? appPicks([p]) : []; });
    return {
      a: { rosterId: myRosterId, players: calcGive, picks: picksOf(calcGivePicks) },
      b: { rosterId: Number(calcOpponentRosterId), players: calcReceive, picks: picksOf(calcReceivePicks) },
    };
  }, [inStartup, myRosterId, calcOpponentRosterId, calcGive, calcGivePicks, calcReceive, calcReceivePicks, pickByKey]);
  // The startup read (lib/helpers/startupPicks.ts): the startup picks by number; a player at his blend on the user's
  // side and FantasyCalc's league value on the market's, both counted down as depth is; a rookie pick at its own value.
  const startupRead = (() => {
    if (!inStartup || !startupModel) return null;
    if (calcGive.length + calcGivePicks.length === 0 || calcReceive.length + calcReceivePicks.length === 0) return null;
    const nos = (keys: readonly string[]) => keys.flatMap((k) => { const n = startupPickNo(k); return n != null ? [n] : []; });
    const others = (ids: readonly string[], keys: readonly string[]) => [
      ...ids.map((id) => ({ yours: startupModel.playerValue(startupBlend.get(id) ?? calcVal(id)), market: startupModel.playerValue(calcVal(id)) })),
      ...keys.filter((k) => startupPickNo(k) == null).map((k) => ({ yours: getPickValue(k), market: getPickValue(k) })),
    ];
    return startupModel.trade({
      give: nos(calcGivePicks), get: nos(calcReceivePicks),
      giveOther: others(calcGive, calcGivePicks), getOther: others(calcReceive, calcReceivePicks), from: calcFrom,
    });
  })();
  // The offer as FantasyCalc and KeepTradeCut read it (W4): a pick at the engine's slot read, the one the call uses.
  const outsidePieces = useMemo(() => {
    const playerPiece = (id: string): OfferPiece => ({ kind: "player", id, name: players[id]?.full_name || id });
    const pickPiece = (k: string): OfferPiece[] => {
      const p = startupPickNo(k) == null ? pickByKey.get(k) : undefined;
      if (!p) return [];
      const placed = !!p.slot && p.slot.includes(".");
      const name = placed ? `${p.season} ${p.slot}` : `${p.season} ${ORDINAL[Number(p.round)] ?? `Rd ${p.round}`}`;
      if (valueEngine) return [offerPieceOf(valueEngine.pick(appPicks([p])[0]), name)];
      const exact = placed ? Number(p.slot!.split(".")[1]) : null;
      const projected = selectedLeagueDynamicPickValues[calcPickKey(p)]?.expectedSlot ?? null;
      return [{ kind: "pick", season: Number(p.season), round: Number(p.round), slot: exact ?? projected, exact: exact != null, name }];
    };
    return {
      give: [...calcGive.map(playerPiece), ...calcGivePicks.flatMap(pickPiece)],
      get: [...calcReceive.map(playerPiece), ...calcReceivePicks.flatMap(pickPiece)],
    };
  }, [players, pickByKey, valueEngine, selectedLeagueDynamicPickValues, calcGive, calcGivePicks, calcReceive, calcReceivePicks]);
  const tradeSignature = trade ? calcTradeSignature(trade.b.rosterId, [...calcGive, ...calcGivePicks], [...calcReceive, ...calcReceivePicks]) : "";
  // A Finder offer as it was suggested (the board's card, "Other ways to build it", a counter, a target search).
  const sendSource = calcSendSource(calcSuggested, tradeSignature);
  const check = useMemo(() => (boardBase && trade ? checkOffer(boardBase, trade, calcFrom) : null), [boardBase, trade, calcFrom]);

  const ownerName = useCallback((rosterId: number): string => {
    const roster = rosters.find((r) => Number(r.roster_id) === Number(rosterId));
    return (roster && users[roster.owner_id]) || `Team ${rosterId}`;
  }, [rosters, users]);
  const names = useCallback((assets: readonly EngineAsset[], holder: number) => engineAssetNames(assets, holder, ownerName), [ownerName]);

  const clearTrade = () => { setCalcGive([]); setCalcReceive([]); setCalcGivePicks([]); setCalcReceivePicks([]); setCalcSuggested?.(null); onClearCounterNote?.(); };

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
    setCalcSuggested?.(calcTradeSignature(t.b.rosterId, [...t.a.players, ...t.a.picks.map((p) => pickKeyOf(p))], [...t.b.players, ...t.b.picks.map((p) => pickKeyOf(p))]));
    if (typeof document !== "undefined") document.getElementById("calculator")?.scrollIntoView({ behavior: "smooth", block: "start" });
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

  // ── Each side's search ──
  const matches = (name: string | undefined, q: string) => !q || !!name?.toLowerCase().includes(q);
  const rosterOptions = (ids: readonly string[], taken: readonly string[], q: string, add: (id: string) => void): Option[] => ids
    .map((id) => players[id])
    .filter((p): p is SleeperPlayer => !!p && SKILL.includes(p.position) && !taken.includes(p.player_id) && matches(p.full_name, q))
    .map((p) => ({ key: p.player_id, name: p.full_name, sub: playerSub(p), value: calcVal(p.player_id), onAdd: () => add(p.player_id) }));
  const everyoneOptions = (taken: readonly string[], q: string, add: (id: string) => void): Option[] => {
    if (q.length < ALL_PLAYER_SEARCH_MIN) return [];
    return Object.values(players)
      .filter((p): p is SleeperPlayer => !!p && SKILL.includes(p.position) && !taken.includes(p.player_id) && matches(p.full_name, q))
      .sort((a, b) => calcVal(b.player_id) - calcVal(a.player_id))
      .slice(0, 25)
      .map((p) => ({ key: p.player_id, name: p.full_name, sub: playerSub(p), value: calcVal(p.player_id), onAdd: () => add(p.player_id) }));
  };
  const pickOptions = (list: readonly AugmentedPick[], q: string, add: (key: string) => void): Option[] => (q ? list : [])
    .filter((p) => pickLabel(p).toLowerCase().includes(q) || String(p.season).includes(q))
    .map((p) => ({ key: `pick:${pickKey(p)}`, name: pickLabel(p), sub: "Pick", value: getPickValue(pickKey(p)), onAdd: () => add(pickKey(p)) }));
  const byValue = (a: Option, b: Option) => b.value - a.value;
  // The startup's picks still to make that a roster holds, in pick order.
  const startupPicksOf = (rosterId: number | undefined, taken: readonly string[]): StartupChartPick[] => (rosterId == null || !startupModel ? []
    : startupModel.picks.filter((p) => p.holder === Number(rosterId) && !taken.includes(startupKey(p.pickNo))));
  const startupOptions = (list: readonly StartupChartPick[], q: string, add: (key: string) => void): Option[] => (q ? list : [])
    .filter((p) => startupLabel(p).toLowerCase().includes(q) || p.slot.startsWith(q))
    .map((p) => ({ key: startupKey(p.pickNo), name: startupLabel(p), sub: "Startup pick", value: p.yours, onAdd: () => add(startupKey(p.pickNo)) }));
  const startupChipsOf = (list: readonly StartupChartPick[], add: (key: string) => void): Chip[] =>
    list.map((p) => ({ key: startupKey(p.pickNo), label: p.slot, value: p.yours, onAdd: () => add(startupKey(p.pickNo)) }));

  const qA = calcSearchA.trim().toLowerCase(), qB = calcSearchB.trim().toLowerCase();
  const myPicksLeft = allPicks.filter((p) => p.owner_id === myRoster?.roster_id && !calcGivePicks.includes(pickKey(p)));
  const theirPicksLeft = opponentRoster ? allPicks.filter((p) => p.owner_id === opponentRoster.roster_id && !calcReceivePicks.includes(pickKey(p))) : [];
  const addGive = (id: string) => { setCalcGive((prev) => [...prev, id]); setCalcSearchA(""); };
  const addGivePick = (key: string) => { setCalcGivePicks((prev) => [...prev, key]); setCalcSearchA(""); };
  const addGet = (id: string) => { setCalcReceive((prev) => [...prev, id]); setCalcSearchB(""); };
  const addGetPick = (key: string) => { setCalcReceivePicks((prev) => [...prev, key]); setCalcSearchB(""); };
  const myStartupLeft = startupPicksOf(myRoster?.roster_id, calcGivePicks);
  const theirStartupLeft = startupPicksOf(opponentRoster?.roster_id, calcReceivePicks);

  const giveOptions = [
    ...(calcShowAllPlayers ? everyoneOptions(calcGive, qA, addGive) : rosterOptions(myRoster?.players ?? [], calcGive, qA, addGive)),
    ...pickOptions(myPicksLeft, qA, addGivePick),
    ...startupOptions(myStartupLeft, qA, addGivePick),
  ].sort(byValue);
  // With no owner chosen, his side's search runs over every other roster and picks the owner too.
  const getOptions: Option[] = !opponentRoster
    ? (qB ? rosters.filter((r) => r.owner_id !== user?.user_id).flatMap((r) => rosterOptions(r.players ?? [], calcReceive, qB, (id) => {
        setCalcOpponentRosterId(r.roster_id);
        addGet(id);
      }).map((o) => ({ ...o, sub: `${o.sub} · ${users[r.owner_id] || `Team ${r.roster_id}`}` }))) : []).sort(byValue)
    : [
      ...(calcShowAllPlayers ? everyoneOptions(calcReceive, qB, addGet) : rosterOptions(opponentRoster.players ?? [], calcReceive, qB, addGet)),
      ...pickOptions(theirPicksLeft, qB, addGetPick),
      ...startupOptions(theirStartupLeft, qB, addGetPick),
    ].sort(byValue);

  const chipsOf = (list: readonly AugmentedPick[], add: (key: string) => void): Chip[] => list
    .slice()
    .sort((a, b) => Number(a.season) - Number(b.season) || Number(a.round) - Number(b.round) || getPickValue(pickKey(b)) - getPickValue(pickKey(a)))
    .map((p) => ({ key: pickKey(p), label: pickChip(p), value: getPickValue(pickKey(p)), onAdd: () => add(pickKey(p)) }));

  /** The "He asked?" tap on a piece of the user's, once an owner is chosen. */
  const askedTap = (ref: string, name: string) => (opponentRoster && asks
    ? <AskedTap asked={asks.asked(Number(opponentRoster.roster_id), ref)} onToggle={() => asks.toggle(Number(opponentRoster.roster_id), ref)} name={name} oppName={oppName} />
    : null);
  const giveChosen: Chosen[] = [
    ...calcGive.map((id) => ({ key: id, name: players[id]?.full_name ?? id, sub: playerSub(players[id]), value: calcVal(id), playerId: id, onOpen: () => openPlayer(id), extra: askedTap(id, players[id]?.full_name ?? id), onRemove: () => setCalcGive((prev) => prev.filter((x) => x !== id)) })),
    ...calcGivePicks.map((k) => {
      const su = startupPicks.get(k);
      if (startupPickNo(k) != null) return { key: k, name: su ? startupLabel(su) : `Startup pick #${startupPickNo(k)} (made)`, sub: "Your startup pick", value: su?.yours ?? 0, onRemove: () => setCalcGivePicks((prev) => prev.filter((x) => x !== k)) };
      const p = pickByKey.get(k); const label = p ? pickLabel(p) : k;
      return { key: k, name: label, sub: "Your pick", value: getPickValue(k), extra: askedTap(label, label), onRemove: () => setCalcGivePicks((prev) => prev.filter((x) => x !== k)) };
    }),
  ];
  const getChosen: Chosen[] = [
    ...calcReceive.map((id) => ({ key: id, name: players[id]?.full_name ?? id, sub: playerSub(players[id]), value: calcVal(id), playerId: id, onOpen: () => openPlayer(id), onRemove: () => setCalcReceive((prev) => prev.filter((x) => x !== id)) })),
    ...calcReceivePicks.map((k) => {
      const su = startupPicks.get(k);
      if (startupPickNo(k) != null) return { key: k, name: su ? startupLabel(su) : `Startup pick #${startupPickNo(k)} (made)`, sub: `${oppName}’s startup pick`, value: su?.yours ?? 0, onRemove: () => setCalcReceivePicks((prev) => prev.filter((x) => x !== k)) };
      const p = pickByKey.get(k);
      return { key: k, name: p ? pickLabel(p) : k, sub: `${oppName}’s pick`, value: getPickValue(k), onRemove: () => setCalcReceivePicks((prev) => prev.filter((x) => x !== k)) };
    }),
  ];

  // ── Logging the trade on screen ──
  const complete = calcOpponentRosterId != null && giveChosen.length > 0 && getChosen.length > 0 && !!selectedLeague;
  const fingerprint = complete ? buildTradeFingerprint(selectedLeague!.league_id, calcOpponentRosterId!, [...calcGive, ...calcGivePicks], [...calcReceive, ...calcReceivePicks]) : "";
  const payload = (direction: "ME" | "THEM"): Omit<TradeAttempt, "id" | "user_id" | "attempted_at" | "resolved_at"> => ({
    league_id: selectedLeague!.league_id,
    partner_roster_id: calcOpponentRosterId!,
    partner_name: nameOfRoster(calcOpponentRosterId!),
    give_players: calcGive.map((id) => ({ player_id: id, name: players[id]?.full_name || id, position: players[id]?.position || "", value: calcVal(id) } as TradeAttemptAsset)),
    give_picks: calcGivePicks.map((k) => { const p = pickByKey.get(k); return { key: k, label: p ? pickLabel(p) : k, value: getPickValue(k) } as TradeAttemptPick; }),
    receive_players: calcReceive.map((id) => ({ player_id: id, name: players[id]?.full_name || id, position: players[id]?.position || "", value: calcVal(id) } as TradeAttemptAsset)),
    receive_picks: calcReceivePicks.map((k) => { const p = pickByKey.get(k); return { key: k, label: p ? pickLabel(p) : k, value: getPickValue(k) } as TradeAttemptPick; }),
    // An offer the user sends as the Finder suggested it is the Finder's; changed here, or one he got, the Calculator's.
    source: direction === "ME" ? sendSource : "CALCULATOR",
    initiated_by: direction,
    status: "PENDING",
    counter_details: null,
    // An offer the user got keeps what the checker said of it (one he sends gets its chance of a yes from the Trade
    // screen's wrapper).
    ...(direction === "THEM" ? { prediction: receivedVerdict(boardBase && trade ? checkOffer(boardBase, trade, "them") : null) } : {}),
  });
  const [saving, setSaving] = useState<"ME" | "THEM" | null>(null);
  const log = async (direction: "ME" | "THEM") => {
    setSaving(direction);
    try {
      await onMarkAttempted(payload(direction));
      onSessionMark(fingerprint);
      onClearCounterNote?.();
    } finally { setSaving(null); }
  };

  // ── The Simulator preview (players only: picks don't change this season) ──
  const hasPlayerMovement = calcGive.length > 0 || calcReceive.length > 0;
  const simSignature = `${calcOpponentRosterId ?? ""}|${[...calcGive].sort().join(",")}|${[...calcReceive].sort().join(",")}`;
  const [sim, setSim] = useState<{ before: LeagueSimulation; after: LeagueSimulation; signature: string } | null>(null);
  const runSim = () => {
    if (!myRoster || calcOpponentRosterId == null) return;
    // Both runs back to back off the same inputs, so the change is only the trade.
    const before = previewTradeSimulation(myRoster.roster_id, calcOpponentRosterId, [], []);
    const after = previewTradeSimulation(myRoster.roster_id, calcOpponentRosterId, calcGive, calcReceive);
    setSim(before && after ? { before, after, signature: simSignature } : null);
  };
  const simLine = (label: string, before?: number, after?: number, suffix = "%") => {
    if (before == null || after == null) return null;
    const delta = Math.round((after - before) * 10) / 10;
    return (
      <div className="flex justify-between gap-3 border-t border-line py-2 text-[13px]">
        <span className="text-ink-3">{label}</span>
        <span className="tabular-nums text-ink">
          {before}{suffix} → {after}{suffix}{" "}
          <span className={delta > 0 ? "text-good" : delta < 0 ? "text-bad" : "text-ink-3"}>({delta > 0 ? "+" : ""}{delta})</span>
        </span>
      </div>
    );
  };

  const orderedLeagues = useMemo(() => {
    if (!leagues) return [];
    const order = getSleeperLeagueOrder(leagues as SleeperLeague[]);
    return [...leagues].sort((a, b) => (order.get(String(a.league_id)) ?? 0) - (order.get(String(b.league_id)) ?? 0));
  }, [leagues]);

  if (!selectedLeague) {
    return (
      <Card padding="lg">
        <h2 className="text-base font-semibold text-ink">Calculator</h2>
        {orderedLeagues.length > 0 && onSwitchLeague ? (
          <select
            value=""
            onChange={(e) => { if (e.target.value) onSwitchLeague(e.target.value); }}
            aria-label="League"
            className="mt-3 h-[34px] w-full rounded-[9px] border border-line-strong bg-card px-2 text-[13px] font-semibold text-ink"
          >
            <option value="">Pick a league…</option>
            {orderedLeagues.map((l) => <option key={l.league_id} value={l.league_id}>{l.name}</option>)}
          </select>
        ) : <p className="mt-2 text-sm text-ink-3">Pick a league to use the Calculator.</p>}
      </Card>
    );
  }

  const ignored = !!opponentRoster && ignoredOwnerIds.includes(opponentRoster.owner_id);
  const hasPieces = giveChosen.length + getChosen.length > 0;

  return (
    <Card padding="lg" className="@container">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold text-ink">Calculator</h2>
        <span className="text-[12px] text-ink-3">Any offer, yours or theirs{loadingCalcValues ? " · loading values…" : ""}</span>
      </div>

      {/* The league and the owner */}
      <div className="mt-3 flex flex-col gap-2 @sm:flex-row">
        {orderedLeagues.length > 0 && onSwitchLeague && (
          <select
            value={selectedLeague.league_id}
            onChange={(e) => { clearTrade(); setCalcOpponentRosterId(null); onSwitchLeague(e.target.value); }}
            aria-label="League"
            className="h-[34px] min-w-0 flex-1 rounded-[9px] border border-line-strong bg-card px-2 text-[13px] font-semibold text-ink"
          >
            {orderedLeagues.map((l) => <option key={l.league_id} value={l.league_id}>{l.name}</option>)}
          </select>
        )}
        <select
          value={calcOpponentRosterId ?? ""}
          onChange={(e) => {
            setCalcOpponentRosterId(e.target.value ? Number(e.target.value) : null);
            setCalcReceive([]);
            setCalcReceivePicks([]);
            setCalcSearchB("");
          }}
          aria-label="Owner"
          className="h-[34px] min-w-0 flex-1 rounded-[9px] border border-line-strong bg-card px-2 text-[13px] font-semibold text-ink"
        >
          <option value="">Pick an owner…</option>
          {rosters
            .filter((r) => r.owner_id !== user?.user_id)
            .slice()
            .sort((a, b) => (users[a.owner_id] || "").localeCompare(users[b.owner_id] || ""))
            .map((r) => (
              <option key={r.roster_id} value={r.roster_id}>
                {users[r.owner_id] || `Team ${r.roster_id}`}{ignoredOwnerIds.includes(r.owner_id) ? " (ignored)" : ""}
              </option>
            ))}
        </select>
      </div>
      {opponentRoster && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-3">
          {ignored && <span>{oppName} is on your ignore list: left out of the Finder.</span>}
          <button type="button" onClick={() => toggleIgnoredOwner(opponentRoster.owner_id)} className="underline-offset-2 hover:text-ink hover:underline">
            {ignored ? "Stop ignoring" : "Ignore this owner"}
          </button>
        </div>
      )}

      <div className="mt-3"><OfferFromToggle from={calcFrom} onChange={setCalcFrom} /></div>
      {counterNote && <p className="mt-2 rounded-lg border border-gold/30 bg-gold/10 px-3 py-2 text-xs text-ink-2">{counterNote}</p>}

      <SideBox
        label="You give"
        chosen={giveChosen}
        search={calcSearchA}
        setSearch={setCalcSearchA}
        options={giveOptions}
        placeholder={calcShowAllPlayers ? "Search every player" : "Add one of your players or picks"}
        chips={chipsOf(myPicksLeft, addGivePick)}
        chipsLabel="Your picks"
        startupChips={startupChipsOf(myStartupLeft, addGivePick)}
        startupLabel="Your startup picks"
        empty={calcShowAllPlayers && qA.length < ALL_PLAYER_SEARCH_MIN ? "Type two letters to search every player." : "Nothing on your roster by that name."}
      />
      <SideBox
        label="You get"
        chosen={getChosen}
        search={calcSearchB}
        setSearch={setCalcSearchB}
        options={getOptions}
        placeholder={opponentRoster ? (calcShowAllPlayers ? "Search every player" : `Add one of ${oppName}’s players or picks`) : "Search any player in the league"}
        chips={chipsOf(theirPicksLeft, addGetPick)}
        chipsLabel={opponentRoster ? "Their picks" : ""}
        startupChips={startupChipsOf(theirStartupLeft, addGetPick)}
        startupLabel="Their startup picks"
        empty={!opponentRoster ? (qB ? "No one on another roster by that name." : null) : calcShowAllPlayers && qB.length < ALL_PLAYER_SEARCH_MIN ? "Type two letters to search every player." : "Nothing on their roster by that name."}
      />
      <label className="mt-2 flex w-fit cursor-pointer select-none items-center gap-2 text-[12px] text-ink-3">
        <input type="checkbox" checked={calcShowAllPlayers} onChange={(e) => setCalcShowAllPlayers(e.target.checked)} className="rounded border-line-strong bg-raised" />
        Search every player (to log an old offer with someone who has since moved)
      </label>
      <TradeContractNote give={calcGive} receive={calcReceive} />

      {target && myRosterId != null && (
        <div className="mt-4">
          <TargetSearch base={boardBase} partners={boardPartners} target={target} leagueId={leagueId} ownerName={ownerName} names={names} myRosterId={myRosterId} onLoad={loadTrade} />
        </div>
      )}

      {/* The call */}
      {hasPieces && (
        <div className="mt-4 rounded-xl border border-gold/30 bg-gold/10 p-4">
          <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-gold">The call</div>
          <div className="mt-2">
            {inStartup ? <StartupTradeCall read={startupRead} oppName={oppName === "them" ? "He" : oppName} /> : (
              <OfferVerdict
                check={check}
                oppName={(opponentRoster && users[opponentRoster.owner_id]) || "Them"}
                missing={!trade ? "incomplete" : !boardBase ? "waiting" : "unreadable"}
                timing={boardBase?.at != null && trade && myRosterId != null
                  ? { at: boardBase.at, teams: rosters.length, nameOf: (asset, side) => names([asset], side === "give" ? myRosterId : trade.b.rosterId) }
                  : null}
              />
            )}
          </div>
        </div>
      )}

      {hasPieces && !inStartup && <OutsideCalcsBlock give={outsidePieces.give} get={outsidePieces.get} oppName={oppName} />}

      {hasPieces && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {complete && inStartup && <span className="text-[12px] text-ink-3">A trade of startup picks isn&apos;t logged: the offer log feeds the Finder, which reads rosters.</span>}
          {complete && !inStartup && (sessionMarked.has(fingerprint)
            ? <span className="text-[13px] font-semibold text-good">✓ Logged</span>
            : (calcFrom === "them" ? (["THEM", "ME"] as const) : (["ME", "THEM"] as const)).map((d, i) => (
              <button
                key={d}
                type="button"
                disabled={saving != null}
                onClick={() => log(d)}
                className={i === 0
                  ? "h-[34px] rounded-[9px] border border-gold bg-gold px-3.5 text-[13px] font-semibold text-ground transition hover:brightness-110 disabled:opacity-60"
                  : "h-[34px] rounded-[9px] border border-line-strong px-3.5 text-[13px] font-semibold text-ink transition hover:border-ink-3 disabled:opacity-60"}
              >
                {saving === d ? "Saving…" : d === "ME" ? "I sent this" : "They sent this to me"}
              </button>
            )))}
          {complete && !inStartup && !sessionMarked.has(fingerprint) && calcFrom === "me" && calcSuggested && (
            <span
              className="text-[12px] text-ink-3"
              title="The Finder's report card grades the offers it suggested apart from the ones you built or changed in the Calculator."
            >
              {sendSource === "FINDER" ? "The Finder’s offer: logs as the Finder’s" : "Changed from the Finder’s offer: logs as yours"}
            </span>
          )}
          <span className="flex-1" />
          <button type="button" onClick={clearTrade} className="h-[34px] px-2 text-[13px] font-semibold text-ink-3 transition hover:text-ink">Clear</button>
        </div>
      )}

      {check && boardBase && trade && (
        <div className="mt-4">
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
        </div>
      )}

      {/* The rest opens downward */}
      {calcOpponentRosterId != null && hasPlayerMovement && !inStartup && (
        <details className="group mt-4 border-t border-line pt-3">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink">
            <span className="inline-block transition-transform group-open:rotate-90" aria-hidden="true">&#9656;</span>
            Simulator: this season&apos;s odds with the trade
          </summary>
          <div className="mt-2">
            <button type="button" onClick={runSim} className="h-[34px] rounded-[9px] border border-line-strong px-3.5 text-[13px] font-semibold text-ink transition hover:border-ink-3">
              {sim ? "Run again" : "Run the Simulator"}
            </button>
            {sim && myRoster && (
              <div className="mt-2">
                {simLine("Your playoff odds", sim.before.rowByRosterId.get(Number(myRoster.roster_id))?.playoffOdds, sim.after.rowByRosterId.get(Number(myRoster.roster_id))?.playoffOdds)}
                {simLine("Your title odds", sim.before.rowByRosterId.get(Number(myRoster.roster_id))?.titleOdds, sim.after.rowByRosterId.get(Number(myRoster.roster_id))?.titleOdds)}
                {simLine(`${oppName}’s playoff odds`, sim.before.rowByRosterId.get(calcOpponentRosterId)?.playoffOdds, sim.after.rowByRosterId.get(calcOpponentRosterId)?.playoffOdds)}
                {simLine(`${oppName}’s title odds`, sim.before.rowByRosterId.get(calcOpponentRosterId)?.titleOdds, sim.after.rowByRosterId.get(calcOpponentRosterId)?.titleOdds)}
                {sim.signature !== simSignature && <p className="mt-1 text-[12px] text-gold">The trade changed since this ran: run it again.</p>}
              </div>
            )}
            {!sim && <p className="mt-2 text-[12px] text-ink-3">Players only: a pick doesn&apos;t change this season.</p>}
          </div>
        </details>
      )}
      {calcFrom === "me" && calcOpponentRosterId != null && hasPieces && !inStartup && (
        <details className="group mt-3 border-t border-line pt-3">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink">
            <span className="inline-block transition-transform group-open:rotate-90" aria-hidden="true">&#9656;</span>
            Why that chance of a yes
          </summary>
          <div className="mt-2">
            {/* The same values "I sent this" saves with the offer, so the number shown is the number kept. */}
            <AcceptanceCard
              oppName={(opponentRoster && users[opponentRoster.owner_id]) || "the other owner"}
              result={readAcceptance?.(calcOpponentRosterId, {
                give_players: calcGive.map((id) => ({ value: calcVal(id), position: players[id]?.position ?? null, player_id: id, name: players[id]?.full_name ?? null })),
                give_picks: calcGivePicks.map((k) => ({ value: getPickValue(k), key: k })),
                receive_players: calcReceive.map((id) => ({ value: calcVal(id), position: players[id]?.position ?? null, player_id: id, name: players[id]?.full_name ?? null })),
                receive_picks: calcReceivePicks.map((k) => ({ value: getPickValue(k), key: k })),
              }) ?? null}
            />
          </div>
        </details>
      )}
      {calcOpponentRosterId != null && hasPieces && !inStartup && (
        <details className="group mt-3 border-t border-line pt-3">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink">
            <span className="inline-block transition-transform group-open:rotate-90" aria-hidden="true">&#9656;</span>
            Both teams, season by season
          </summary>
          <div className="mt-2">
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
        </details>
      )}

      {startupModel && !startup.practice && (
        <p className="mt-4 text-[12px] text-ink-3">
          This league&apos;s startup is {startup.stage === "live" ? "under way" : "set to start"}: its picks still to make are on both sides above, each at the player
          it is likely to take off your board (Draft → Startup Board → Pick values). A trade that holds one is read on those values, not by the Finder.
        </p>
      )}
      {startupModel && startup.practice && (
        <div className="mt-4 rounded-[12px] border border-gold/40 px-3 py-2 text-[12px] text-ink-3">
          <p>
            <span className="font-semibold text-gold">Practice startup.</span> Its picks still to make are on both sides above, each at the player it is likely to
            take off your board (Draft → Startup Board → Pick values), as in a real one. A trade of them can be made in the practice: the picks change teams there and
            nowhere else (nothing is logged or sent to Sleeper). Only its startup picks move; players and the league&apos;s own picks stay where they are.
          </p>
          {complete && inStartup && calcOpponentRosterId != null && myRosterId != null && (
            <button
              type="button"
              className="mt-2 rounded-full border border-gold/60 px-3 py-1 text-[12px] font-semibold text-gold hover:text-white"
              onClick={() => {
                const moves = [
                  ...calcGivePicks.flatMap((k) => { const n = startupPickNo(k); return n != null ? [{ pickNo: n, toRosterId: Number(calcOpponentRosterId) }] : []; }),
                  ...calcReceivePicks.flatMap((k) => { const n = startupPickNo(k); return n != null ? [{ pickNo: n, toRosterId: myRosterId }] : []; }),
                ];
                const why = practiceApi.movePicks(moves);
                setPracticeTradeNote(why ?? `Done: ${moves.length} pick${moves.length === 1 ? "" : "s"} changed teams in the practice.`);
                if (!why) {
                  setCalcGivePicks((prev) => prev.filter((k) => startupPickNo(k) == null));
                  setCalcReceivePicks((prev) => prev.filter((k) => startupPickNo(k) == null));
                }
              }}
            >
              Make this trade in the practice
            </button>
          )}
          {practiceTradeNote && <p role="status" className="mt-1 text-ink-2">{practiceTradeNote}</p>}
        </div>
      )}
      <p className="mt-4 text-[12px] text-ink-3">
        Values are FantasyCalc&apos;s for {selectedLeague.name}; a pick is priced on the league&apos;s own curve at its projected slot. A package counts its best piece in full and each smaller one for less. The call is the Trade Finder&apos;s own read: what the trade is worth to each team by its direction, a player one of them would have to cut included.
      </p>
    </Card>
  );
}

export default React.memo(TradeCalculator);
