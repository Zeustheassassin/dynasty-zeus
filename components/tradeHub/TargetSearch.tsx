"use client";
// ============================================================
// Target mode and who pays most (stage 26 of the 2026-11-30 Trade Finder
// rework plan), in the Calculator. Start a trade with one piece:
//
//   one player of his, nothing of yours   a fair and a strong offer for him
//                                         (9.5: no lowball; both pass every
//                                         cut the board uses)
//   one piece of yours, nothing of his    each owner's biggest return for it
//                                         alone on the market, the owner who
//                                         hands over most first, with the
//                                         chance and a mark where the Finder's
//                                         own board would show it (9.6; the
//                                         market's question since stage 28a)
//
// Built on a tap by the trade generator, owner by owner (hooks/useTradeBoard),
// with no caps on the board so every offer that passes is read.
// ============================================================
import { useMemo, useState } from "react";
import { useTradeBoard } from "../../hooks/useTradeBoard";
import { passesBoard, payModel, targetBlock, targetPair, topCuts, whoPaysMost, wideModel, FAIR_BAND, type BoardBaseInput } from "../../lib/helpers/generator/offerCheck";
import type { BoardInput, BoardTrade } from "../../lib/helpers/generator/tradeBoard";
import type { EngineAsset, TradeInput } from "../../lib/helpers/valueEngine/engine";
import { OfferLine } from "./NearbyOffers";
import { Card } from "../ui/Card";

export type CalcTarget =
  | { kind: "get"; playerId: string; partner: number; name: string }
  | { kind: "give"; key: string; name: string };

/** Owners whose best offer is listed before "show all". */
const FIRST_ROWS = 6;

interface TargetSearchProps {
  base: BoardBaseInput | null;
  /** Every other owner in the league, the ignored ones left out. */
  partners: readonly number[];
  target: CalcTarget;
  leagueId: string;
  ownerName: (rosterId: number) => string;
  /** Pieces in words; `holder` is the roster they sit on. */
  names: (assets: readonly EngineAsset[], holder: number) => string;
  myRosterId: number;
  onLoad: (trade: TradeInput) => void;
}

export default function TargetSearch({ base, partners, target, leagueId, ownerName, names, myRosterId, onLoad }: TargetSearchProps) {
  const signature = target.kind === "get" ? `get|${target.partner}|${target.playerId}` : `give|${target.key}`;
  const [armed, setArmed] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const block = base && target.kind === "get" ? targetBlock(base, target.partner, target.playerId) : null;

  const input = useMemo<BoardInput | null>(() => {
    if (!base || armed !== signature || block) return null;
    return target.kind === "get"
      ? { ...base, model: wideModel(base.model), partners: [target.partner], mustGet: [target.playerId] }
      // Who pays most: the one piece and nothing else, with the bars that are about the user taken off.
      : { ...base, model: payModel(base.model), partners: [...partners], mustGive: [target.key], exactGive: true };
  }, [base, armed, signature, block, target, partners]);
  const { board, progress } = useTradeBoard(input, `${leagueId}|${signature}`);
  const ready = armed === signature && board && !progress ? board : null;

  const line = (t: BoardTrade, label: string, note?: string) => (
    <OfferLine
      key={t.key}
      label={label}
      note={note}
      give={t.give} get={t.get}
      chance={t.chance} gain={t.gain.total} edge={t.read.a.market.edge}
      names={(assets, mine) => names(assets, mine ? myRosterId : t.partnerRosterId)}
      onLoad={() => onLoad(t.input)}
    />
  );

  // What stopped the rest, when few or none passed.
  const cutsNote = ready ? (() => {
    const cuts = topCuts(ready);
    if (cuts.length === 0) return null;
    return (
      <p className="mt-1 text-[12px] text-slate-500">
        Of {ready.stats.considered.toLocaleString()} looked at, the most were left out because they {cuts.map((c) => `${c.text} (${c.count.toLocaleString()})`).join("; ")}.
      </p>
    );
  })() : null;

  const title = target.kind === "get" ? `Offers for ${target.name}` : `Who pays most for ${target.name}`;
  const blurb = target.kind === "get"
    ? `A fair offer (about even on the market, within ${Math.round(FAIR_BAND * 100)}%) and a strong one (the likeliest yes), built for ${ownerName(target.partner)}. Neither is a lowball: both pass every cut the Finder uses.`
    : "The most each owner could hand over for him alone and still have a reason to say yes: not a lowball to him, and worth an offer to his team by his direction. The owner who hands over most on the market is first, with the chance he says yes. ✓ marks an offer the Finder’s own board would show.";

  let body: React.ReactNode = null;
  if (block) {
    body = <p className="mt-2 text-xs text-slate-400">{block}</p>;
  } else if (armed === signature && (!board || progress)) {
    body = (
      <p className="mt-2 text-xs text-slate-400" role="status" aria-live="polite">
        Reading {target.kind === "get" ? ownerName(target.partner) : "the owners"}…{progress ? ` ${progress.done}/${progress.total}` : ""}
      </p>
    );
  } else if (ready && target.kind === "get") {
    const { fair, strong, count } = targetPair(ready);
    body = fair ? (
      <>
        <ul className="mt-2 space-y-2">
          {line(fair, Math.abs(fair.read.a.market.edge) <= FAIR_BAND ? "Fair: about even on the market" : "Fair: the best offer that passes")}
          {strong && line(strong, "Strong: the likeliest yes")}
        </ul>
        <p className="mt-1 text-[12px] text-slate-500">
          {count.toLocaleString()} offer{count === 1 ? "" : "s"} for him passed every cut.{!strong && " No offer with a better chance passes: a bigger one would cost your team more than he is worth to it."}
        </p>
      </>
    ) : (
      <>
        <p className="mt-2 text-xs text-slate-400">
          No offer for {target.name} passes every cut: nothing on your roster makes a trade worth it to both teams at a fair price with a real chance of a yes.
        </p>
        {cutsNote}
      </>
    );
  } else if (ready && target.kind === "give") {
    const rows = whoPaysMost(ready);
    const mark = (t: BoardTrade) => (base && passesBoard(base, t) ? "✓ The Finder would show this one" : "Not on the Finder’s board: check the chance and what it is worth to your team");
    body = rows.length > 0 ? (
      <>
        <ul className="mt-2 space-y-2">{(all ? rows : rows.slice(0, FIRST_ROWS)).map((t) => line(t, `${ownerName(t.partnerRosterId)} hands over ${Math.round(t.read.a.market.gets).toLocaleString("en-US")}`, mark(t)))}</ul>
        {rows.length < 3 && cutsNote}
        {rows.length > FIRST_ROWS && (
          <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-xs text-slate-400 transition hover:text-white">
            {all ? "Show fewer" : `Show all ${rows.length} owners`}
          </button>
        )}
      </>
    ) : (
      <>
        <p className="mt-2 text-xs text-slate-400">No owner has a return for {target.name} alone that isn’t a lowball to him and is worth an offer to his team.</p>
        {cutsNote}
      </>
    );
  }

  return (
    <Card className="mb-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-200">{title}</h3>
        {!block && !ready && (
          <button
            type="button"
            onClick={() => setArmed(signature)}
            disabled={!base || (armed === signature && (!board || !!progress))}
            className="rounded-lg border border-blue-700 px-3 py-1.5 text-xs font-semibold text-blue-300 transition hover:border-blue-500 hover:text-blue-200 disabled:opacity-50"
          >
            {!base ? "Reading the league…" : target.kind === "get" ? "Find a fair and a strong offer" : "Find who pays most"}
          </button>
        )}
      </div>
      {!ready && !block && <p className="mt-1 text-xs text-slate-500">{blurb}</p>}
      {body}
    </Card>
  );
}
