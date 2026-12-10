"use client";
// ============================================================
// The Calculator's call on a trade that holds startup picks (startup draft
// plan S7, 2026-12-10). The read is lib/helpers/startupPicks.ts startupTrade:
// each startup pick at the player it takes, on the user's board and on the
// market, packages with the best piece counting most. It is not the Finder's
// read (OfferVerdict.tsx): a startup has no rosters, directions or owner
// history for that one to stand on.
// ============================================================
import type { StartupTradeRead, StartupVerdict } from "../../lib/helpers/startupPicks";

const num = (x: number) => Math.round(x).toLocaleString("en-US");
const pct = (x: number) => `${x >= 0 ? "+" : "−"}${Math.round(Math.abs(x) * 100)}%`;

const TONE: Record<StartupVerdict, string> = {
  send: "text-good", accept: "text-good", counter: "text-gold", lowball: "text-gold", behind: "text-bad", decline: "text-bad",
};

interface Props {
  /** Null: the trade has a side with nothing on it yet. */
  read: StartupTradeRead | null;
  oppName: string;
}

export default function StartupTradeCall({ read, oppName }: Props) {
  if (!read) return <p className="text-sm text-ink-2">Put something on both sides to read the trade.</p>;
  const picks = [...read.gives.map((p) => ({ ...p, side: "You give" })), ...read.gets.map((p) => ({ ...p, side: "You get" }))];
  return (
    <div>
      <div className={`text-lg font-semibold ${TONE[read.kind]}`}>{read.headline}</div>
      <p className="mt-1 text-[13px] text-ink-2">{read.summary}</p>
      <dl className="mt-3 grid grid-cols-[1fr_auto_auto] gap-x-4 gap-y-1 text-[13px] tabular-nums">
        <dt className="text-ink-3" />
        <dd className="text-right text-[12px] text-ink-3">Your board</dd>
        <dd className="text-right text-[12px] text-ink-3">Market</dd>
        <dt className="text-ink-3">You give</dt>
        <dd className="text-right text-ink">{num(read.yours.gives)}</dd>
        <dd className="text-right text-ink-2">{num(read.market.gets)}</dd>
        <dt className="text-ink-3">You get</dt>
        <dd className="text-right text-ink">{num(read.yours.gets)}</dd>
        <dd className="text-right text-ink-2">{num(read.market.gives)}</dd>
        {Math.abs(read.yours.shift) >= 1 && (
          <>
            <dt className="text-ink-3">Your other picks</dt>
            <dd className="text-right text-ink">{read.yours.shift >= 0 ? "+" : "−"}{num(Math.abs(read.yours.shift))}</dd>
            <dd />
          </>
        )}
        <dt className="font-semibold text-ink-2">You come out</dt>
        <dd className={`text-right font-semibold ${read.yours.edge >= 0 ? "text-good" : "text-bad"}`}>{pct(read.yours.edge)}</dd>
        <dd className="text-right font-semibold text-ink">{pct(-read.market.edge)}</dd>
      </dl>
      <p className="mt-1 text-[12px] text-ink-3">
        Packages count the best piece in full and each smaller one for less (plain sums: you give {num(read.yours.sumGives)}, get {num(read.yours.sumGets)}).
        {" "}{oppName} is past the lowball line at {Math.round(read.maxBehind * 100)}% behind on the market.
      </p>
      {picks.length > 0 && (
        <ul className="mt-3 space-y-1 border-t border-line pt-2 text-[12px] text-ink-2">
          {picks.map((p) => (
            <li key={`${p.side}-${p.pickNo}`} className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-semibold text-ink">{p.side === "You give" ? "Give" : "Get"} {p.slot}</span>
              <span className="tabular-nums">yours {num(p.yours)} · market {num(p.market)}</span>
              {p.likely.length > 0 && <span className="text-ink-3">likely {p.likely.map((l) => `${l.name} ${Math.round(l.chance * 100)}%`).join(", ")}</span>}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-[12px] text-ink-3">
        A startup pick is worth the player it takes: on your side the best of your board the room is likely to leave, on the market the best
        still there on FantasyCalc&apos;s values. A pick you get is read in the draft you would have after the trade. No chance of a yes is given:
        the Finder&apos;s read needs rosters, and a startup has none yet.
      </p>
    </div>
  );
}
