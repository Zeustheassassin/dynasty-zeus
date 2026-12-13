"use client";
// ============================================================
// The value engine's read of the trade in the Calculator (stage 21 of the
// 2026-11-30 Trade Finder rework plan). Both teams, side by side: how far
// apart the packages are on the market (the best piece counting for more),
// the lineup points a week each team gains or gives up this season, next
// season and the one after, what that is worth to a team going its way, the
// model's own value of the players, and what the numbers alone would hide.
// A read, not a verdict: the Calculator's own verdict above is unchanged
// until it moves onto the engine (the rework's stage 26).
// W8 (2026-12-13): under both sides, the offer three years out: each team's
// rank, stand, title odds and window before → after (./OfferYears.tsx).
// ============================================================
import { Card } from "../ui/Card";
import { DirectionBadge } from "../shared/DirectionCard";
import { directionShort } from "../../lib/helpers/direction/teamDirection";
import { tankRaceText } from "../../lib/helpers/generator/tradeGain";
import type { EngineAsset, SideRead, ValueEngine } from "../../lib/helpers/valueEngine/engine";
import type { AugmentedPick } from "../../lib/types";
import { engineOfferYears } from "../../lib/helpers/valueEngine/offerYears";
import { OfferYearsBlock } from "./OfferYears";

interface TradeReadProps {
  engine: ValueEngine | null;
  myRosterId: number | null;
  oppRosterId: number | null;
  give: readonly string[];
  receive: readonly string[];
  givePicks: readonly AugmentedPick[];
  receivePicks: readonly AugmentedPick[];
  oppName: string;
}

const num = (x: number): string => Math.round(x).toLocaleString("en-US");
const signed = (x: number, digits = 1): string => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(digits)}`;
const tone = (x: number, floor = 0.05): string => (x > floor ? "text-emerald-400" : x < -floor ? "text-red-400" : "text-slate-300");
const pctText = (x: number): string => (x >= 10 || x === 0 ? `${Math.round(x)}%` : `${x.toFixed(1)}%`);

function Row({ label, children, title }: { label: string; children: React.ReactNode; title?: string }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-0.5 sm:gap-3 py-1 border-b border-slate-800 last:border-b-0" title={title}>
      <span className="text-xs text-slate-400 sm:shrink-0">{label}</span>
      <span className="text-sm sm:text-right tabular-nums">{children}</span>
    </div>
  );
}

function AssetLine({ asset, side, engine }: { asset: EngineAsset; side: SideRead; engine: ValueEngine }) {
  if (asset.kind === "pick") {
    const slot = asset.slot;
    return (
      <li className="text-xs text-slate-300">
        <span className="font-medium text-slate-100">{asset.season} round {asset.round}</span>
        {slot && <span className="text-slate-400"> · slot {slot.slot.toFixed(1)}{slot.source !== "set" ? ` (${slot.lo}–${slot.hi})` : ""}</span>}
        <span className="text-slate-400"> · market {num(asset.market)}</span>
        {asset.hit != null && asset.hit > 0 && <span className="text-slate-400"> · hit chance {Math.round(asset.hit * 100)}%</span>}
      </li>
    );
  }
  const target = side.direction?.targetYear;
  const chance = target != null && target > engine.season ? engine.startChanceIn(asset.id, target) : null;
  return (
    <li className="text-xs text-slate-300">
      <span className="font-medium text-slate-100">{asset.name}</span>
      <span className="text-slate-400"> · {asset.pos}{asset.age != null ? ` ${asset.age}` : ""} · market {num(asset.market)}</span>
      {asset.model != null && <span className="text-slate-400"> · model {num(asset.model)}</span>}
      {asset.seasonsLeft != null && <span className="text-slate-400"> · {asset.seasonsLeft.toFixed(1)} seasons left as a starter</span>}
      {chance != null && asset.tier != null && <span className="text-slate-400"> · {Math.round(chance * 100)}% a starter in {target}</span>}
      {asset.hit != null && <span className="text-slate-400"> · hit chance {Math.round(asset.hit * 100)}%</span>}
      {asset.flags.map((f) => <span key={f.code} className="block text-amber-300/90 pl-3">{f.text}</span>)}
    </li>
  );
}

function Side({ title, side, engine, you = false }: { title: string; side: SideRead; engine: ValueEngine; you?: boolean }) {
  const d = side.direction;
  const [s0, s1, s2] = engine.seasons;
  const inSeason = side.lineup.ros != null;
  const m = side.market;
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-900/60 p-3">
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <span className="text-sm font-semibold text-slate-100">{title}</span>
        {d && <DirectionBadge direction={d} />}
        {d && <span className="text-[12px] text-slate-400">{directionShort(d)}</span>}
      </div>
      <Row label="Market, best piece weighted" title={`A package is worth less than its pieces added up: the best piece counts in full, each smaller one for less (the formula at which completed trades come out even). Added up plainly: gives ${num(m.sumGives)}, gets ${num(m.sumGets)}.`}>
        gives {num(m.gives)} · gets {num(m.gets)} <span className={tone(m.edge, 0.005)}>({signed(m.edge * 100, 0)}%)</span>
      </Row>
      <Row label={inSeason ? "Lineup points a week, rest of season" : `Lineup points a week, ${s0}`} title="The change in this team's expected lineup points a week, every player's chance to play counted (a bench player is worth the weeks a starter is out).">
        <span className={tone(side.lineup.years[0])}>{signed(side.lineup.years[0])}</span>
        {side.lineup.playoffs != null && <span className="text-slate-400"> · playoff weeks <span className={tone(side.lineup.playoffs)}>{signed(side.lineup.playoffs)}</span></span>}
      </Row>
      <Row label={`${s1} · ${s2}`}>
        <span className={tone(side.lineup.years[1])}>{signed(side.lineup.years[1])}</span>
        <span className="text-slate-500"> · </span>
        <span className={tone(side.lineup.years[2])}>{signed(side.lineup.years[2])}</span>
      </Row>
      <Row label="Weighted for this team's direction" title={d ? `Each season's change × how much that season counts for this team (${d.weights.join(" / ")}%).${d.tank ? " This season's points count against a team better off scoring fewer, as far as they move it toward last place in Max PF and no further." : ""}` : undefined}>
        <span className={tone(side.weighted)}>{signed(side.weighted, 2)}</span>
      </Row>
      {d?.tank && side.race && <p className="mt-1 text-xs text-slate-400">{tankRaceText(side.race, you)}</p>}
      {side.title && (
        <Row label="Title odds this season (a guide)" title="The team's odds moved by its change in lineup points; the Simulator preview is the full answer.">
          {pctText(side.title.before)} → <span className={tone(side.title.after - side.title.before, 0.2)}>{pctText(side.title.after)}</span>
        </Row>
      )}
      <Row label="The model's value of the players" title="Players at the projection model's own value (the market's where it has no line); picks at the market's price.">
        gives {num(side.model.gives)} · gets {num(side.model.gets)} <span className={tone(side.model.edge, 50)}>({side.model.edge >= 0 ? "+" : "−"}{num(Math.abs(side.model.edge))})</span>
      </Row>
      {side.senseless && <p className="mt-2 text-xs text-red-300">Makes no sense for this team: {side.senseless}.</p>}
      {side.flags.length > 0 && (
        <ul className="mt-2 space-y-0.5">
          {side.flags.map((f) => <li key={f.code} className="text-xs text-amber-300/90">{f.text}</li>)}
        </ul>
      )}
      <div className="mt-2 text-[12px] uppercase tracking-wide text-slate-500">Gets</div>
      <ul className="space-y-1">{side.gets.map((a) => <AssetLine key={a.kind === "player" ? a.id : a.key} asset={a} side={side} engine={engine} />)}</ul>
    </div>
  );
}

export default function TradeRead({ engine, myRosterId, oppRosterId, give, receive, givePicks, receivePicks, oppName }: TradeReadProps) {
  if (!engine || myRosterId == null || oppRosterId == null) return null;
  if (give.length + givePicks.length === 0 || receive.length + receivePicks.length === 0) return null;
  const read = engine.readTrade({
    a: { rosterId: Number(myRosterId), players: give, picks: givePicks.map((p) => ({ season: p.season, round: Number(p.round), roster_id: p.roster_id, owner_id: p.owner_id, slot: p.slot ?? null })) },
    b: { rosterId: Number(oppRosterId), players: receive, picks: receivePicks.map((p) => ({ season: p.season, round: Number(p.round), roster_id: p.roster_id, owner_id: p.owner_id, slot: p.slot ?? null })) },
  });
  if (!read) return null;
  const behind = read.a.market.behind;
  // Three years out (W8): where both teams would stand in each season once the trade is made.
  const years = engineOfferYears(engine, read);
  return (
    <Card className="mt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <h3 className="text-base font-semibold text-slate-100">Trade read</h3>
        <span className="text-[12px] text-slate-400">
          The new value engine. {engine.source === "market" ? "The model's saves couldn't be read: market stand-in lines." : "The projection model's lines, the market's prices."}
        </span>
      </div>
      <div className="grid grid-cols-1 @2xl:grid-cols-2 gap-3">
        <Side title="You" side={read.a} engine={engine} you />
        <Side title={oppName} side={read.b} engine={engine} />
      </div>
      {years && <OfferYearsBlock years={years} oppName={oppName} inSeason={read.a.lineup.ros != null} />}
      {behind && read.a.market.evenUp > 0 && (
        <p className="mt-3 text-xs text-slate-400">
          On the market, {behind === "gets" ? `${oppName} is giving the lighter package` : "you are giving the lighter package"}: one more piece worth about {num(read.a.market.evenUp)} from {behind === "gets" ? oppName : "you"} would make it even.
        </p>
      )}
    </Card>
  );
}
