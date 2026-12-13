"use client";
// ============================================================
// One offer on the Trade Finder's board (stage 25 of the 2026-11-30 Trade
// Finder rework plan), phone first. What the user asked a card to carry
// (13.3): the chance the other owner says yes, the market on both sides, the
// lineup points both teams gain or give up, the direction number, and the
// model's value next to the market's. Every number comes from the generator's
// own read (lib/helpers/generator/tradeBoard.ts BoardTrade): the card works
// nothing out except the Simulator preview, which runs on a tap.
// ============================================================
import { useMemo, useState } from "react";
import { usePlayers } from "../../lib/PlayersContext";
import { oneIn } from "../../lib/helpers/acceptance/acceptanceModel";
import { PURPOSE_LABEL, type BoardTrade } from "../../lib/helpers/generator/tradeBoard";
import { tankRaceText, type GainRead } from "../../lib/helpers/generator/tradeGain";
import { activeStance, MY_STANCES, THEIR_STANCES, type PlayerStances, type Stance } from "../../lib/helpers/generator/stances";
import type { EngineAsset, PickAsset, SideRead, ValueEngine } from "../../lib/helpers/valueEngine/engine";
import type { LeagueSimulation } from "../../lib/types";
import { DirectionBadge } from "../shared/DirectionCard";
import { StancePicker } from "../shared/StancePicker";
import { PaceNote } from "./PaceNote";
import type { SendPace } from "../../lib/helpers/generator/sendPace";
import { OwnerHoldPicker } from "../shared/OwnerHoldPicker";
import type { OwnerHold, OwnerHoldEntry } from "../../lib/helpers/generator/holds";
import { ContractChips, TradeContractNote } from "../contracts/ContractSituation";
import { Card } from "../ui/Card";
import { TimingChip, TimingNotes } from "./PriceTiming";
import { SlotChip, SlotNotes } from "./DraftNight";
import { AskedTap } from "./AskedTap";
import { ValueTrend } from "./ValueTrend";
import { FcReadRow, KtcButton, offerPieceOf, useOutsideOffer } from "./OutsideCalcs";
import { OfferRankRow, windowMove } from "./OfferYears";
import { engineOfferYears } from "../../lib/helpers/valueEngine/offerYears";
import { duesPickSeasons, duesSeasons, ownersPricesDiffer, ownPicksTradedThrough, GENERATOR_MODEL, type LeagueDues } from "../../lib/helpers/generator/tradeBoard";
import { duesPicksText, seasonList } from "../../lib/helpers/generator/leagueDues";
import type { NoSenseAnswer, NoSensePlayer } from "../../lib/helpers/generator/noSense";
import NoSensePanel from "./NoSensePanel";
import { PRICE_TIMING } from "../../lib/helpers/priceTiming/priceTiming";
import type { DirectionPick } from "../../lib/helpers/direction/pickSlots";

const num = (x: number): string => Math.round(x).toLocaleString("en-US");
const signedNum = (x: number): string => `${x > 0 ? "+" : x < 0 ? "−" : ""}${num(Math.abs(x))}`;
const signed = (x: number, digits = 1): string => `${x > 0.049 ? "+" : x < -0.049 ? "−" : ""}${Math.abs(x).toFixed(digits)}`;
const tone = (x: number, floor = 0.05): string => (x > floor ? "text-emerald-400" : x < -floor ? "text-red-400" : "text-slate-300");
export const chancePct = (x: number): string => (x < 0.095 ? `${(x * 100).toFixed(1).replace(/\.0$/, "")}%` : `${Math.round(x * 100)}%`);
const oddsPct = (x: number): string => (x >= 10 || x === 0 ? `${Math.round(x)}%` : `${x.toFixed(1)}%`);
const times = (x: number): string => `×${x >= 10 ? x.toFixed(0) : x.toFixed(x >= 2 ? 1 : 2).replace(/\.?0+$/, "")}`;

/** Next to a typical offer of the user's: clearly better, clearly worse, or about the same. */
function chanceTone(chance: number, base: number): string {
  if (chance >= base * 1.4) return "text-emerald-400";
  if (chance <= base / 1.6) return "text-red-400";
  return "text-slate-100";
}

export interface BoardCardProps {
  trade: BoardTrade;
  engine: ValueEngine;
  oppName: string;
  /** His place, record, playoff and title odds in a line ("5th at 7–5 · playoffs 72% · title 8%"; R9). */
  standing?: string;
  /** What he has said he wants or put up (the R8 notes), in a line. */
  wants?: string | null;
  /** How many offers the user has sent him lately, every league they share (lib/helpers/generator/sendPace.ts). */
  pace?: SendPace | null;
  myRosterId: number;
  /** A pick as the league names it ("2027 1.04", "2028 Rd 2 (via Sam)"). */
  pickLabel: (asset: PickAsset, holderRosterId: number) => string;
  stances: PlayerStances;
  onSetStance: (playerId: string, stance: Stance | null) => void;
  /** An owner's hold on one of his players in this league, and the setter (holds.ts; absent: no picker). */
  ownerHoldOf?: (rosterId: number, playerId: string) => OwnerHoldEntry | null;
  onSetOwnerHold?: (rosterId: number, playerId: string, hold: OwnerHold | null) => void;
  onOpenPlayer: (playerId: string) => void;
  onOpenRoster: (rosterId: number) => void;
  onOpenInCalculator: (trade: BoardTrade) => void;
  /** Logs the offer as sent (one tap). */
  onSent: (trade: BoardTrade) => Promise<void>;
  onDiscard: (trade: BoardTrade) => void;
  /** Saves why the offer makes no sense and hides it (the "Makes no sense" menu; absent: no menu). */
  onNoSense?: (trade: BoardTrade, answers: NoSenseAnswer[]) => void;
  /** Already logged as sent from this screen. */
  sent: boolean;
  /** The day the board's prices were read on, and the league's size (price timing). */
  at: number;
  teams: number;
  previewTradeSimulation: (myRosterId: number, opponentRosterId: number, giveIds: string[], receiveIds: string[]) => LeagueSimulation | null;
  /** "He asked about him" on the user's pieces: has this owner asked, and the tap that notes it (absent: no tap). */
  asked?: (ref: string) => boolean;
  onToggleAsked?: (ref: string) => void;
  /** The league's dues for traded picks and its owned picks: the card names the seasons a pick makes the user pay. */
  dues?: LeagueDues | null;
  picks?: readonly DirectionPick[];
}

function PieceRow({
  asset, holderRosterId, mine, pickLabel, stances, onSetStance, ownerHoldOf, onSetOwnerHold, onOpenPlayer, at, teams, asked, onToggleAsked, oppName,
}: {
  asset: EngineAsset; holderRosterId: number; mine: boolean;
  pickLabel: BoardCardProps["pickLabel"]; stances: PlayerStances;
  onSetStance: BoardCardProps["onSetStance"]; onOpenPlayer: BoardCardProps["onOpenPlayer"];
  ownerHoldOf?: BoardCardProps["ownerHoldOf"]; onSetOwnerHold?: BoardCardProps["onSetOwnerHold"];
  at: number; teams: number;
  asked?: BoardCardProps["asked"]; onToggleAsked?: BoardCardProps["onToggleAsked"]; oppName: string;
}) {
  const players = usePlayers();
  const askedTap = (ref: string, name: string) => (mine && asked && onToggleAsked
    ? <AskedTap asked={asked(ref)} onToggle={() => onToggleAsked(ref)} name={name} oppName={oppName} />
    : null);
  const timing = <TimingChip asset={asset} side={mine ? "give" : "get"} at={at} teams={teams} />;
  if (asset.kind === "pick") {
    const slot = asset.slot;
    return (
      <div className="min-w-0 rounded-lg bg-slate-800 px-2 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-xs font-semibold text-white">{pickLabel(asset, holderRosterId)}</span>
          {timing}
          <SlotChip asset={asset} side={mine ? "give" : "get"} />
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-1.5">
          <span className="truncate text-[12px] text-slate-500">
            PICK{slot && slot.source !== "set" ? ` · slot ${Math.round(slot.slot)} (${slot.lo}–${slot.hi})` : ""}
          </span>
          <span className="shrink-0 font-mono text-xs text-slate-400">{num(asset.market)}</span>
        </div>
        {mine && asked && <div className="mt-1 flex">{askedTap(pickLabel(asset, holderRosterId), pickLabel(asset, holderRosterId))}</div>}
      </div>
    );
  }
  const team = players[asset.id]?.team;
  const gap = asset.model != null ? asset.model - asset.market : null;
  return (
    <div className="min-w-0 rounded-lg bg-slate-800 px-2 py-1.5">
      <div className="flex min-w-0 items-center gap-1.5">
        <button onClick={() => onOpenPlayer(asset.id)} className="truncate text-left text-xs font-semibold text-white transition hover:text-blue-400">{asset.name}</button>
        {timing}
        <span className="hidden items-center gap-1 sm:inline-flex"><ContractChips sleeperId={asset.id} /></span>
      </div>
      <div className="mt-0.5 flex items-center justify-between gap-1.5">
        <span className="truncate text-[12px] text-slate-500">{asset.pos}{team ? ` · ${team}` : ""}{asset.age != null ? ` · ${Math.round(asset.age)}` : ""}</span>
        <span className="flex shrink-0 items-center gap-1.5">
          <ValueTrend playerId={asset.id} name={asset.name} />
          <span className="font-mono text-xs text-slate-400">{num(asset.market)}</span>
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5">
        <StancePicker
          entry={activeStance(stances, asset.id)}
          options={mine ? MY_STANCES : THEIR_STANCES}
          onChange={(stance) => onSetStance(asset.id, stance)}
          playerName={asset.name}
        />
        {!mine && onSetOwnerHold && (
          <OwnerHoldPicker
            entry={ownerHoldOf?.(holderRosterId, asset.id) ?? null}
            onChange={(hold) => onSetOwnerHold(holderRosterId, asset.id, hold)}
            playerName={asset.name}
            ownerName={oppName}
            now={at}
          />
        )}
        {askedTap(asset.id, asset.name)}
        {gap != null && Math.abs(gap) >= 100 && (
          <span
            className={`shrink-0 text-[12px] tabular-nums ${gap > 0 ? "text-emerald-400" : "text-red-400"}`}
            title={`The projection model's value of him: ${num(asset.model ?? 0)}, against the market's ${num(asset.market)}.`}
          >
            model {signedNum(gap)}
          </span>
        )}
      </div>
    </div>
  );
}

/** What "owners' prices" means on a card (tradeBoard.ts seenShare). */
const OWNERS_PRICES_TITLE = !ownersPricesDiffer() ? "The edge the lowball line and your own line read: the market's price for every piece, the best piece of each side counting most." : `What owners actually pay, next to the market's price: a player ${GENERATOR_MODEL.youth.maxAge} or younger whose price hasn't fallen ${Math.round(GENERATOR_MODEL.youth.fall * 100)}% in 30 days is held ${GENERATOR_MODEL.youth.premium > 0 ? `${Math.round(GENERATOR_MODEL.youth.premium * 100)}% over it` : "at it (in this year's completed trades owners let young players go at the market's price)"}, and a pick past the first half of the 2nd round under it (${Math.round(GENERATOR_MODEL.latePick.back2 * 100)}% of its price, a 3rd ${Math.round(GENERATOR_MODEL.latePick.third * 100)}%, a 4th or later ${Math.round(GENERATOR_MODEL.latePick.fourth * 100)}%). The lowball line and your own line on what you give up read this edge.`;

const GAIN_PARTS: readonly { key: "later" | "resale" | "fit" | "stance" | "timing" | "slot" | "cornerstone" | "dropCost" | "dues"; label: string; title: string }[] = [
  { key: "later", label: "Value past those seasons", title: "What the pieces are worth after the three seasons, in less out, at the rate this team counts later seasons." },
  { key: "resale", label: "Market edge, at half", title: "The two packages at the market's price, best piece weighted: what the pieces could be turned back into. Counted at half." },
  { key: "fit", label: "Depth that can be traded on", title: "A player the best lineup leaves out still counts for most of his worth. This is the change in that for the whole roster." },
  { key: "stance", label: "Your stance on the players", title: "Want, Avoid, Lower than market and your holds move what a player is worth to you. They never change the other owner's side." },
  { key: "timing", label: "Price timing", title: PRICE_TIMING.seasons.length < 2
    ? "Which way the market's price of each piece moved over the next two months from this point of the year, in one season of prices: what you get less what you give, counted at half (and at half again for a team pushing for this season). An early read."
    : `Which way the market's price of each piece moved over the next two months from this point of the year, on average over ${PRICE_TIMING.seasons.length} seasons of prices: what you get less what you give, counted at the share of an average move that came back in a season left out of the fit (and at half again for a team pushing for this season).` },
  { key: "slot", label: "Your board at the pick", title: "A pick of the class being drafted is worth the player it brings. By your Rookie Big Board against the market's order: who should still be there when the pick comes up, and what your board says he is worth next to what the market's own pick there is. At most 50% over the pick's price and 25% under, what you get less what you give, on your side only." },
  { key: "cornerstone", label: "A young player, read as a pick is", title: `A player ${GENERATOR_MODEL.youth.maxAge} or younger whose price hasn't fallen ${Math.round(GENERATOR_MODEL.youth.fall * 100)}% in 30 days, and a first-round NFL pick in his first two seasons, counts to a team at least as a pick of his price does: his whole value at the rate the team counts later seasons. Plus for the ones the team gets, minus for the ones it gives; and a team that isn't pushing lets a first-round quarterback in his first two seasons go only for a quarter more.` },
  { key: "dropCost", label: "Roster cuts", title: "Room for the players: with no open spot today, the cheapest player it would cut. And the Roster Crunch (next season, IR back and the next draft's picks in): a player taken on makes the cut after the ones already due, one sent out saves the last of them. The crunch counts a quarter in week 1, rising to all of it at the trade deadline and after." },
  { key: "dues", label: "League dues paid ahead", title: "Giving your own pick from more than a year out means paying that season's dues now, and every season before it: a 1st or 2nd in a league you run, a pick of any round in one you don't. A pick you got from another team costs nothing. Counted once a season, on your side only: asked for a pick that far out, other owners have said yes as often as to any other offer." },
];

function GainBreakdown({ title, gain, seasons, tank, race }: { title: string; gain: GainRead; seasons: readonly [number, number, number]; tank: boolean; race?: string | null }) {
  return (
    <div className="min-w-0">
      <div className="mb-1 text-[12px] font-bold uppercase tracking-widest text-slate-500">{title}</div>
      <ul className="space-y-0.5 text-[12px]">
        {gain.seasons.map((v, i) => (
          <li key={seasons[i]} className="flex justify-between gap-2" title={i === 0 && tank ? `This team is better off scoring fewer points this season (the lowest Max PF drafts first), so points now count against it, as far as they move it toward last place and no further.${race ? ` ${race}` : ""}` : "The change in lineup points a week that season, turned into value at the rate this team counts the season."}>
            <span className="text-slate-400">Lineup points, {seasons[i]}</span>
            <span className={`tabular-nums ${tone(v, 20)}`}>{signedNum(v)}</span>
          </li>
        ))}
        {GAIN_PARTS.map(({ key, label, title: hint }) => {
          const v = key === "dropCost" || key === "dues" ? -gain[key] : gain[key];
          if (Math.abs(v) < 1) return null;
          return (
            <li key={key} className="flex justify-between gap-2" title={hint}>
              <span className="text-slate-400">{label}</span>
              <span className={`tabular-nums ${tone(v, 20)}`}>{signedNum(v)}</span>
            </li>
          );
        })}
        <li className="flex justify-between gap-2 border-t border-slate-700 pt-0.5 font-semibold">
          <span className="text-slate-300">Worth</span>
          <span className={`tabular-nums ${tone(gain.total, 20)}`}>{signedNum(gain.total)}</span>
        </li>
      </ul>
    </div>
  );
}

function LineupRow({ label, side }: { label: string; side: SideRead }) {
  const tank = !!side.direction?.tank;
  return (
    <tr>
      <th scope="row" className="max-w-[7rem] truncate py-0.5 pr-2 text-left font-normal text-slate-400">{label}</th>
      {side.lineup.years.map((v, i) => (
        // For a team better off scoring less this season, more points now is the bad direction, for the part of them
        // that still moves its draft slot (the race for the first pick): none of it for a team safely last.
        <td key={i} className={`py-0.5 text-right tabular-nums ${tone(i === 0 && tank ? -(side.race ? side.race.now : v) : v)}`}>{signed(v)}</td>
      ))}
    </tr>
  );
}

export default function BoardCard({
  trade, engine, oppName, standing, wants, pace, myRosterId, pickLabel, stances, onSetStance, ownerHoldOf, onSetOwnerHold, onOpenPlayer, onOpenRoster,
  onOpenInCalculator, onSent, onDiscard, onNoSense, sent, at, teams, previewTradeSimulation, asked, onToggleAsked, dues, picks,
}: BoardCardProps) {
  const [why, setWhy] = useState(false);
  const playersOf = (assets: BoardTrade["give"]): NoSensePlayer[] => assets.flatMap((a) => (a.kind === "player" ? [{ id: a.id, name: a.name, pos: a.pos }] : []));
  const { read, accept } = trade;
  const his = read.b.direction, mine = read.a.direction;
  const [s0, s1, s2] = engine.seasons;
  const inSeason = read.a.lineup.ros != null;
  const market = read.a.market;
  const [sending, setSending] = useState(false);
  const [simPreview, setSimPreview] = useState<{ before: LeagueSimulation; after: LeagueSimulation } | null>(null);
  const givePlayerIds = trade.give.filter((a) => a.kind === "player").map((a) => (a as { id: string }).id);
  const getPlayerIds = trade.get.filter((a) => a.kind === "player").map((a) => (a as { id: string }).id);
  const hasPlayers = givePlayerIds.length + getPlayerIds.length > 0;
  // The offer as FantasyCalc and KeepTradeCut read it (W4): what the other owner sees if he checks it there.
  const outsidePieces = useMemo(() => ({
    give: trade.give.map((a) => offerPieceOf(a, a.kind === "player" ? a.name : pickLabel(a, myRosterId))),
    get: trade.get.map((a) => offerPieceOf(a, a.kind === "player" ? a.name : pickLabel(a, trade.partnerRosterId))),
  }), [trade, pickLabel, myRosterId]);
  const outside = useOutsideOffer(outsidePieces.give, outsidePieces.get);
  // Three years out (W8): the user's rank by season and window, before → after (the League page's table, the trade laid over it).
  const years = useMemo(() => engineOfferYears(engine, read), [engine, read]);
  const myWindow = years ? windowMove(years.a.before, years.a.after) : null;

  const runPreview = () => {
    // Against its own no-trade run with the same dice, so the change is only the trade.
    const before = previewTradeSimulation(myRosterId, trade.partnerRosterId, [], []);
    const after = previewTradeSimulation(myRosterId, trade.partnerRosterId, givePlayerIds, getPlayerIds);
    setSimPreview(before && after ? { before, after } : null);
  };

  // The seasons of dues the user would pay ahead for the picks he gives (the gain already counts them).
  const duesYears = dues && trade.gain.dues > 0
    ? duesSeasons(duesPickSeasons(trade.give, myRosterId, dues.rounds), engine.season + GENERATOR_MODEL.dues.fromYearsOut, ownPicksTradedThrough(picks ?? [], myRosterId, dues.rounds), dues.paid)
    : [];

  const raceMine = tankRaceText(read.a.race, true);
  // What the numbers alone would hide: the engine's notes on the user's side, and on the players coming back.
  const notes: string[] = [
    ...(duesYears.length > 0 ? [`Giving ${duesPicksText(dues)} that far out means paying your ${seasonList(duesYears)} dues now: counted as −${num(trade.gain.dues)}`] : []),
    ...(trade.gain.window > 1 && mine ? [`A pick coming back is one your window has no use for (your team is built for ${mine.targetYear}): counted at ${Math.round(GENERATOR_MODEL.window.share * 100)}% (−${num(trade.gain.window)})`] : []),
    // The race for the first pick, when the trade moves this season's points for a team better off without them (the
    // engine's own flag says it when the trade adds more than the team has room for).
    ...(mine?.tank && raceMine && Math.abs(read.a.now) >= 0.5 && !read.a.flags.some((f) => f.code === "tankPoints") ? [raceMine] : []),
    ...read.a.flags.map((f) => f.text),
    ...trade.get.flatMap((a) => (a.kind === "player" ? a.flags.map((f) => `${a.name}: ${f.text}`) : [])),
  ].slice(0, 4);

  const title = read.a.title;
  const showTitle = !!title && (mine?.lane === "push" || title.before >= 10 || title.after >= 10);
  const targetIndex = mine ? engine.seasons.indexOf(mine.targetYear) : -1;

  const simLine = (label: string, before?: number, after?: number) => {
    if (before == null || after == null) return null;
    const delta = Math.round((after - before) * 10) / 10;
    return (
      <span className="text-[12px] text-slate-400">
        {label}: <span className="font-mono text-slate-200">{before}%→{after}%</span>{" "}
        <span className={tone(delta, 0.05)}>({delta > 0 ? "+" : ""}{delta})</span>
      </span>
    );
  };

  return (
    <Card>
      {/* Who, and the chance he says yes */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <button
              onClick={() => onOpenRoster(trade.partnerRosterId)}
              className="truncate text-sm font-semibold text-blue-300 transition hover:text-blue-200 hover:underline"
            >
              {oppName}
            </button>
            {his && <DirectionBadge direction={his} />}
          </div>
          {standing && <div className="mt-1 text-[12px] text-ink-2 tabular-nums">{standing}</div>}
          {wants && <div className="mt-0.5 text-[12px] text-ink-3">{wants}</div>}
          <PaceNote pace={pace} />
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <span className="rounded-full border border-violet-800 bg-violet-950/30 px-2 py-0.5 text-[12px] font-semibold text-violet-300" title="The biggest part of what this trade is worth to your team.">
              {PURPOSE_LABEL[trade.purpose]}
            </span>
            <span className="rounded-full border border-slate-700 bg-slate-800/40 px-2 py-0.5 text-[12px] font-semibold text-slate-400">{trade.shape}</span>
            {trade.wants && (
              <span className="rounded-full border border-amber-700 bg-amber-950/30 px-2 py-0.5 text-[12px] font-semibold text-amber-300" title={`What they said they want or have put up. It lifts the chance of a yes ×${trade.wants.lift} (a set lift, saved with the offer to be measured); the price and the fairness rules are unchanged.`}>
                Meets their ask: {trade.wants.fits.join(", ")}
              </span>
            )}
            {trade.longShot && (
              <span className="rounded-full border border-amber-800 bg-amber-950/30 px-2 py-0.5 text-[12px] font-semibold text-amber-300" title="Under a typical offer's chance; shown because the gain is among the biggest on the board.">
                Long shot, big gain
              </span>
            )}
          </div>
        </div>
        <div className="shrink-0 text-right" title={`The acceptance model's chance he says yes (range ${chancePct(accept.lo)}–${chancePct(accept.hi)})${trade.wants ? `, lifted from ${chancePct(accept.chance)} for meeting what they asked for` : ""}. A typical offer of yours: ${chancePct(accept.base)}.`}>
          <div className={`text-2xl font-bold leading-none tabular-nums ${chanceTone(trade.chance, accept.base)}`}>{chancePct(trade.chance)}</div>
          <div className="mt-1 text-[12px] text-slate-400 tabular-nums">says yes · {oneIn(trade.chance)}</div>
        </div>
      </div>

      {/* The pieces */}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className="min-w-0">
          <div className="mb-1.5 text-[12px] font-bold uppercase tracking-widest text-red-400">You give</div>
          <div className="space-y-1">
            {trade.give.map((a) => (
              <PieceRow key={a.kind === "pick" ? `pick:${a.key}` : a.id} asset={a} holderRosterId={myRosterId} mine pickLabel={pickLabel} stances={stances} onSetStance={onSetStance} onOpenPlayer={onOpenPlayer} at={at} teams={teams} asked={asked} onToggleAsked={onToggleAsked} oppName={oppName} />
            ))}
          </div>
        </div>
        <div className="min-w-0">
          <div className="mb-1.5 text-[12px] font-bold uppercase tracking-widest text-emerald-400">You get</div>
          <div className="space-y-1">
            {trade.get.map((a) => (
              <PieceRow key={a.kind === "pick" ? `pick:${a.key}` : a.id} asset={a} holderRosterId={trade.partnerRosterId} mine={false} pickLabel={pickLabel} stances={stances} onSetStance={onSetStance} ownerHoldOf={ownerHoldOf} onSetOwnerHold={onSetOwnerHold} onOpenPlayer={onOpenPlayer} at={at} teams={teams} oppName={oppName} />
            ))}
          </div>
        </div>
      </div>
      <TradeContractNote give={givePlayerIds} receive={getPlayerIds} />

      {/* The reads */}
      <div className="mt-3 space-y-2 rounded-lg bg-slate-800/50 px-3 py-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[12px]" title={`A package is worth less than its pieces added up: the best piece counts in full, each smaller one for less. Added up plainly: you give ${num(market.sumGives)}, you get ${num(market.sumGets)}.`}>
          <span className="text-slate-400">Market, best piece weighted</span>
          <span className="tabular-nums text-slate-200">
            give {num(market.gives)} · get {num(market.gets)}{" "}
            <span className={tone(market.edge, 0.005)}>({market.edge > 0 ? "you" : market.edge < 0 ? "him" : "even"}{market.edge !== 0 ? ` +${Math.abs(Math.round(market.edge * 100))}%` : ""})</span>
          </span>
        </div>
        {trade.seenEdge != null && Math.abs(trade.seenEdge - market.edge) >= 0.005 && (
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[12px]" title={OWNERS_PRICES_TITLE}>
            <span className="text-slate-400">At owners’ prices</span>
            <span className={`tabular-nums ${tone(trade.seenEdge, 0.005)}`}>{trade.seenEdge > 0 ? "you" : trade.seenEdge < 0 ? "him" : "even"}{Math.round(trade.seenEdge * 100) !== 0 ? ` +${Math.abs(Math.round(trade.seenEdge * 100))}%` : ""}</span>
          </div>
        )}
        <FcReadRow outside={outside} oppName={oppName} />
        <table className="w-full text-[12px]">
          <thead>
            <tr className="text-slate-500">
              <th scope="col" className="pb-0.5 text-left font-normal">Lineup points a week</th>
              <th scope="col" className="pb-0.5 text-right font-normal">{inSeason ? "Rest of season" : s0}</th>
              <th scope="col" className="pb-0.5 text-right font-normal">{s1}</th>
              <th scope="col" className="pb-0.5 text-right font-normal">{s2}</th>
            </tr>
          </thead>
          <tbody>
            <LineupRow label="You" side={read.a} />
            <LineupRow label={oppName} side={read.b} />
            {years && <OfferRankRow side={years.a} />}
          </tbody>
        </table>
        <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[12px]">
          {showTitle && title && (
            <span className="text-slate-400" title="Your title odds moved by the change in lineup points. A guide: the Simulator preview is the full answer.">
              Title odds <span className="tabular-nums text-slate-200">{oddsPct(title.before)} → </span>
              <span className={`tabular-nums ${tone(title.after - title.before, 0.2)}`}>{oddsPct(title.after)}</span>
            </span>
          )}
          {!showTitle && mine && targetIndex >= 0 && (
            <span className="text-slate-400" title="The season your team is built for, by Direction.">
              Built for {mine.targetYear}{mine.targetOpen ? " or later" : ""}:{" "}
              <span className={`tabular-nums ${tone(read.a.lineup.years[targetIndex])}`}>{signed(read.a.lineup.years[targetIndex])}</span> a week that season
            </span>
          )}
          {myWindow?.moved && years && (
            <span className="text-slate-400" title={`The seasons you'd be in title contention (a title shot or chasing the favorite).\nBefore: ${years.a.before.window.text}\nAfter: ${years.a.after.window.text}`}>
              Your window <span className={`tabular-nums font-semibold ${myWindow.better ? "text-emerald-400" : myWindow.worse ? "text-red-400" : "text-slate-200"}`}>{myWindow.text}</span>
            </span>
          )}
          <span className="text-slate-400" title="Everything the trade is worth to each team on the market's scale: lineup points over three seasons at the team's own weights, value past them, half the market edge, and depth. Open “Why” for the parts.">
            Worth to you <span className={`tabular-nums font-semibold ${tone(trade.gain.total, 20)}`}>{signedNum(trade.gain.total)}</span>
            {" · "}to {oppName} <span className={`tabular-nums font-semibold ${tone(trade.theirs.total, 20)}`}>{signedNum(trade.theirs.total)}</span>
          </span>
          {read.a.model.covered && Math.abs(read.a.model.edge) >= 100 && (
            <span className="text-slate-400" title={`The players at the projection model's own value: you give ${num(read.a.model.gives)}, you get ${num(read.a.model.gets)}. Picks at the market's price.`}>
              Model’s value <span className={`tabular-nums ${tone(read.a.model.edge, 50)}`}>{signedNum(read.a.model.edge)}</span>
            </span>
          )}
        </div>
        {notes.length > 0 && (
          <ul className="space-y-0.5">
            {notes.map((text) => <li key={text} className="text-[12px] text-amber-300/90">{text}</li>)}
          </ul>
        )}
        <TimingNotes
          gives={trade.give} gets={trade.get} at={at} teams={teams}
          nameOf={(a, side) => (a.kind === "player" ? a.name : pickLabel(a, side === "give" ? myRosterId : trade.partnerRosterId))}
        />
        <SlotNotes
          gives={trade.give} gets={trade.get}
          nameOf={(a, side) => (a.kind === "player" ? a.name : pickLabel(a, side === "give" ? myRosterId : trade.partnerRosterId))}
        />
      </div>

      {/* Why */}
      <details className="group mt-2">
        <summary className="flex cursor-pointer select-none list-none items-center gap-1 text-[12px] text-slate-500 transition hover:text-slate-300">
          <span className="inline-block transition-transform group-open:rotate-90">&#9656;</span>
          Why {chancePct(accept.chance)}, and what it is worth
        </summary>
        <div className="mt-2 space-y-3">
          {accept.reasons.length > 0 && (
            <ul className="space-y-1">
              {accept.reasons.map((r) => (
                <li key={r.feature} className="flex items-baseline justify-between gap-3 text-[12px]">
                  <span className="text-slate-300">{r.text}</span>
                  <span className={`shrink-0 font-semibold tabular-nums ${r.factor >= 1 ? "text-emerald-400" : "text-red-400"}`} title="How many times this multiplies the odds of a yes next to a typical offer.">{times(r.factor)}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <GainBreakdown title="To you" gain={trade.gain} seasons={[s0, s1, s2]} tank={!!mine?.tank} race={raceMine} />
            <GainBreakdown title={`To ${oppName}`} gain={trade.theirs} seasons={[s0, s1, s2]} tank={!!his && (his.tank || his.tanking)} race={tankRaceText(read.b.race, false)} />
          </div>
        </div>
      </details>

      {simPreview && (
        <div className="mt-3 flex flex-col gap-1 rounded-lg bg-slate-800/50 px-3 py-2">
          <div className="text-[12px] font-bold uppercase tracking-widest text-slate-500">Simulator preview</div>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {simLine("Your title odds", simPreview.before.rowByRosterId.get(myRosterId)?.titleOdds, simPreview.after.rowByRosterId.get(myRosterId)?.titleOdds)}
            {simLine("Your playoff odds", simPreview.before.rowByRosterId.get(myRosterId)?.playoffOdds, simPreview.after.rowByRosterId.get(myRosterId)?.playoffOdds)}
            {simLine("His playoff odds", simPreview.before.rowByRosterId.get(trade.partnerRosterId)?.playoffOdds, simPreview.after.rowByRosterId.get(trade.partnerRosterId)?.playoffOdds)}
          </div>
        </div>
      )}

      {/* Actions */}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          disabled={sent || sending}
          onClick={async () => { setSending(true); try { await onSent(trade); } finally { setSending(false); } }}
          className={`flex-1 rounded-lg border px-3 py-2 text-xs font-semibold transition ${sent ? "cursor-default border-emerald-700 text-emerald-400" : "border-orange-700 text-orange-300 hover:border-orange-500"}`}
        >
          {sent ? "✓ Logged as sent" : sending ? "Saving…" : "I sent this"}
        </button>
        <button
          onClick={() => onDiscard(trade)}
          title="Hide this offer for two weeks"
          className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-400 transition hover:border-red-500 hover:text-red-400"
        >
          Discard
        </button>
        {onNoSense && !sent && (
          <button
            type="button"
            aria-expanded={why}
            onClick={() => setWhy((v) => !v)}
            title="Say why this offer is wrong: it leaves the board and your answer is saved"
            className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${why ? "border-amber-500 text-amber-300" : "border-slate-700 text-slate-400 hover:border-amber-500 hover:text-amber-300"}`}
          >
            Makes no sense…
          </button>
        )}
        <button
          onClick={() => onOpenInCalculator(trade)}
          className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-400 transition hover:border-blue-500 hover:text-blue-400"
        >
          Calculator
        </button>
        <KtcButton outside={outside} className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-400 transition hover:border-blue-500 hover:text-blue-400" />
        {hasPlayers && (
          <button
            onClick={runPreview}
            className="rounded-lg border border-blue-800 px-3 py-2 text-xs font-semibold text-blue-400 transition hover:border-blue-500 hover:text-blue-300"
          >
            {simPreview ? "Re-run Simulator" : "Simulator"}
          </button>
        )}
      </div>
      {why && onNoSense && (
        <NoSensePanel
          give={playersOf(trade.give)}
          get={playersOf(trade.get)}
          partnerName={oppName}
          onCancel={() => setWhy(false)}
          onSave={(answers) => { setWhy(false); onNoSense(trade, answers); }}
        />
      )}
    </Card>
  );
}
