"use client";
// ============================================================
// The Calculator's verdict on the engine (stage 26 of the 2026-11-30 Trade
// Finder rework plan). Who made the offer decides the question:
//
//   an offer the user is making   would the Finder show it? If not, every
//                                 cut it trips, with its numbers (the why-not
//                                 tool)
//   an offer the user got         accept, counter or decline (the
//                                 received-offer checker), judged on what it
//                                 does for the user's team only
//
// Every number is the generator's own read (lib/helpers/generator/offerCheck.ts).
// ============================================================
import { chancePct } from "./BoardCard";
import { TimingNotes } from "./PriceTiming";
import { SlotNotes } from "./DraftNight";
import type { OfferCheck, OfferFrom, VerdictKind } from "../../lib/helpers/generator/offerCheck";
import type { EngineAsset } from "../../lib/helpers/valueEngine/engine";

const num = (x: number): string => Math.round(x).toLocaleString("en-US");
const signedNum = (x: number): string => `${x > 0 ? "+" : x < 0 ? "−" : ""}${num(Math.abs(x))}`;
const tone = (x: number, floor = 0): string => (x > floor ? "text-emerald-400" : x < -floor ? "text-red-400" : "text-slate-300");

const KIND_TONE: Readonly<Record<VerdictKind, string>> = {
  send: "text-emerald-400", accept: "text-emerald-400",
  longShot: "text-amber-300", counter: "text-amber-300",
  dont: "text-red-400", decline: "text-red-400",
};

/** "An offer I'm making" | "An offer I got": the question the verdict answers. */
export function OfferFromToggle({ from, onChange }: { from: OfferFrom; onChange: (from: OfferFrom) => void }) {
  const option = (value: OfferFrom, label: string) => (
    <button
      type="button"
      onClick={() => onChange(value)}
      aria-pressed={from === value}
      className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${from === value ? "bg-slate-600 text-white" : "text-slate-400 hover:text-slate-200"}`}
    >
      {label}
    </button>
  );
  return (
    <div role="group" aria-label="Who made the offer" className="inline-flex rounded-lg border border-slate-700 bg-slate-800/70 p-0.5">
      {option("me", "An offer I’m making")}
      {option("them", "An offer I got")}
    </div>
  );
}

/** Why there is no verdict yet: a side is empty, the league is still being read, or the engine can't read the trade. */
export type NoVerdict = "incomplete" | "waiting" | "unreadable";

const NO_VERDICT_TEXT: Readonly<Record<NoVerdict, string>> = {
  incomplete: "Add a piece to each side (and pick who it’s with) for the verdict.",
  waiting: "Reading the league for the verdict…",
  unreadable: "The engine can’t read this trade (a piece isn’t on either roster): the verdict needs both teams’ players.",
};

export default function OfferVerdict({
  check, oppName, missing, timing,
}: {
  check: OfferCheck | null; oppName: string; missing: NoVerdict;
  /** The day prices are read on, the league's size and how a piece is named: with it, the pieces in a buy or a sell
   *  window are listed (price timing). */
  timing?: { at: number; teams: number; nameOf: (asset: EngineAsset, side: "give" | "get") => string } | null;
}) {
  if (!check) return <p className="text-sm text-slate-400">{NO_VERDICT_TEXT[missing]}</p>;
  const { offer, from } = check;
  const market = offer.read.a.market;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className={`text-xl font-black ${KIND_TONE[check.kind]}`}>{check.headline}</span>
        <span className="text-sm text-slate-300">{check.summary}</span>
      </div>
      {check.why.length > 0 && (
        <ul className="space-y-1">
          {check.why.map((w) => <li key={w.code} className="text-xs leading-relaxed text-slate-300">• {w.text}</li>)}
        </ul>
      )}
      {check.caution && <p className="text-xs text-amber-300">{check.caution}</p>}
      {timing && <TimingNotes gives={offer.read.a.gives} gets={offer.read.a.gets} at={timing.at} teams={timing.teams} nameOf={timing.nameOf} />}
      {timing && <SlotNotes gives={offer.read.a.gives} gets={offer.read.a.gets} nameOf={timing.nameOf} />}
      {check.held && from === "me" && (
        <p className="text-xs text-slate-400">This exact offer is already out, was answered lately, or was discarded on the board.</p>
      )}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs @md:grid-cols-4">
        <div>
          <dt className="text-slate-500">On the market</dt>
          <dd className={`tabular-nums font-semibold ${tone(market.edge, 0.005)}`} title={`Best piece weighted. Added up plainly: you give ${num(market.sumGives)}, you get ${num(market.sumGets)}.`}>
            {Math.abs(market.edge) < 0.005 ? "Even" : `You’re ${Math.round(Math.abs(market.edge) * 100)}% ${market.edge > 0 ? "ahead" : "behind"}`}
          </dd>
        </div>
        <div>
          <dt className="text-slate-500">Worth to your team</dt>
          <dd className={`tabular-nums font-semibold ${tone(offer.gain.total)}`} title="Lineup points over three seasons at your team's Direction weights, value past them, half the market edge, what spare players count for, price timing, your board at a pick of the class being drafted, a young cornerstone read as a pick is, and league dues you would pay ahead for your own pick more than a year out (a 1st or 2nd in a league you run, any round in one you don't).">
            {signedNum(offer.gain.total)}
          </dd>
        </div>
        <div>
          <dt className="truncate text-slate-500">Worth to {oppName}</dt>
          <dd className={`tabular-nums font-semibold ${tone(offer.theirs.total)}`} title="Read the way owners in his spot trade (playoff odds), not by his label.">
            {signedNum(offer.theirs.total)}
          </dd>
        </div>
        {from === "me" && (
          <div>
            <dt className="text-slate-500">Chance of a yes</dt>
            <dd className="tabular-nums font-semibold text-slate-100">{chancePct(offer.chance)}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}
