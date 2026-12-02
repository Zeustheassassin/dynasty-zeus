"use client";
// ============================================================
// Offers close to the one in the Calculator that pass every cut (stage 26 of
// the 2026-11-30 Trade Finder rework plan): for an offer the user got, the
// counter (9.7, 14.2); for one the user is making that the Finder would leave
// out, what would get it through; for one that passes, other ways to build
// it. Read on a tap (a hundred or so reads of the engine and two small
// generator runs for the one owner), not on every change in the Calculator.
// ============================================================
import { useState } from "react";
import { nearbyOffers, type BoardBaseInput, type NearbyChange, type NearbyOffer, type OfferFrom, type VerdictKind } from "../../lib/helpers/generator/offerCheck";
import type { EngineAsset, TradeInput } from "../../lib/helpers/valueEngine/engine";
import { chancePct } from "./BoardCard";
import { Card } from "../ui/Card";

const num = (x: number): string => Math.round(x).toLocaleString("en-US");
const signedNum = (x: number): string => `${x > 0 ? "+" : x < 0 ? "−" : ""}${num(Math.abs(x))}`;
const signedPct = (x: number): string => `${x > 0.0049 ? "+" : x < -0.0049 ? "−" : ""}${Math.round(Math.abs(x) * 100)}%`;
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

export interface OfferLineProps {
  give: readonly EngineAsset[];
  get: readonly EngineAsset[];
  chance: number;
  /** What it is worth to the user's team, and the user's market edge. */
  gain: number;
  edge: number;
  names: (assets: readonly EngineAsset[], mine: boolean) => string;
  /** A short label over the line ("Fair", "Ask for X too"). */
  label?: string;
  /** A line under the numbers (who pays most: would the Finder's board show it). */
  note?: string;
  onLoad: () => void;
}

/** One offer in a line: both sides, the chance, what it is worth to the user, the market edge, and Load. */
export function OfferLine({ give, get, chance, gain, edge, names, label, note, onLoad }: OfferLineProps) {
  return (
    <li className="rounded-lg border border-slate-700 bg-slate-800/60 px-3 py-2">
      {label && <div className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</div>}
      <div className="text-sm text-slate-100">
        <span className="text-red-300">You give</span> {names(give, true)} <span className="text-emerald-300">· you get</span> {names(get, false)}
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs tabular-nums text-slate-400">
          chance <strong className="text-slate-100">{chancePct(chance)}</strong>
          {" · "}worth <strong className={gain >= 0 ? "text-emerald-400" : "text-red-400"}>{signedNum(gain)}</strong> to you
          {" · "}market {Math.abs(edge) < 0.005 ? "even" : signedPct(edge)}
        </span>
        <button
          type="button"
          onClick={onLoad}
          className="rounded-lg border border-blue-700 px-2.5 py-1 text-xs font-semibold text-blue-300 transition hover:border-blue-500 hover:text-blue-200"
        >
          Load into Calculator
        </button>
      </div>
      {note && <div className={`mt-1 text-[11px] ${note.startsWith("✓") ? "text-emerald-400" : "text-slate-500"}`}>{note}</div>}
    </li>
  );
}

function changeText(change: NearbyChange, name: (a: EngineAsset, mine: boolean) => string): string {
  switch (change.kind) {
    case "add": return change.side === "get" ? `Ask for ${name(change.piece, false)} too` : `Add ${name(change.piece, true)}`;
    case "drop": return change.side === "get" ? `Don’t ask for ${name(change.piece, false)}` : `Leave out ${name(change.piece, true)}`;
    case "swap": return `${name(change.piece, change.side === "give")} instead of ${name(change.out, change.side === "give")}`;
    case "rebuild": return change.keep === "get" ? "Same pieces of his, another package from you" : "Same pieces of yours, another return";
  }
}

interface NearbyOffersProps {
  base: BoardBaseInput;
  trade: TradeInput;
  /** The trade's own signature: a result read for another trade is never shown. */
  signature: string;
  from: OfferFrom;
  kind: VerdictKind;
  oppName: string;
  names: (assets: readonly EngineAsset[], mine: boolean) => string;
  onLoad: (trade: TradeInput) => void;
}

export default function NearbyOffers({ base, trade, signature, from, kind, oppName, names, onLoad }: NearbyOffersProps) {
  const [result, setResult] = useState<{ signature: string; offers: NearbyOffer[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const shown = result && result.signature === signature ? result.offers : null;
  // Accepting as it stands needs no counter; the button stays for a better one.
  const title = from === "them"
    ? (kind === "accept" ? "A better counter" : "Counter")
    : kind === "send" ? "Other ways to build it" : "What would get it through";
  const button = from === "them" ? "Find a counter" : kind === "send" ? "Find other ways" : "Find offers that pass";
  const one = (a: EngineAsset, mine: boolean) => names([a], mine);

  const run = async () => {
    setBusy(signature);
    await tick();
    const offers = nearbyOffers(base, trade);
    setResult({ signature, offers });
    setBusy(null);
  };

  return (
    <Card className="mt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-200">{title}</h3>
        <button
          type="button"
          onClick={run}
          disabled={busy === signature}
          className="rounded-lg border border-blue-700 px-3 py-1.5 text-xs font-semibold text-blue-300 transition hover:border-blue-500 hover:text-blue-200 disabled:opacity-50"
        >
          {busy === signature ? "Reading…" : shown ? "Read again" : button}
        </button>
      </div>
      {!shown && (
        <p className="mt-1 text-xs text-slate-500">
          Offers to {oppName} one piece away from this one (added, left out or swapped) and the Finder’s own offers for the same pieces, kept only when they pass every cut the board uses, best first.
        </p>
      )}
      {shown && shown.length === 0 && (
        <p className="mt-2 text-xs text-slate-400">
          Nothing close to this passes every cut: no single piece added, left out or swapped, and no other package for the same pieces, is worth an offer to both teams at a fair price with a real chance of a yes.
        </p>
      )}
      {shown && shown.length > 0 && (
        <ul className="mt-2 space-y-2">
          {shown.map((n) => (
            <OfferLine
              key={n.key}
              label={changeText(n.change, one)}
              give={n.give} get={n.get}
              chance={n.offer.chance} gain={n.offer.gain.total} edge={n.offer.read.a.market.edge}
              names={names}
              onLoad={() => onLoad(n.trade)}
            />
          ))}
        </ul>
      )}
    </Card>
  );
}
