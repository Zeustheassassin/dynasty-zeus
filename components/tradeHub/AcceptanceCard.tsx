"use client";
// ============================================================
// The chance the other owner says yes to the offer in the Calculator
// (stage 23 of the 2026-11-30 Trade Finder rework plan): the acceptance
// model's number, its range, and what moves it next to a typical offer.
// See lib/helpers/acceptance/acceptanceModel.ts for the fit behind it.
// ============================================================
import { Card } from "../ui/Card";
import { oneIn, ACCEPT_MODEL } from "../../lib/helpers/acceptance/acceptanceModel";
import type { AcceptanceResult } from "../../hooks/useAcceptance";

const pct = (x: number): string => (x < 0.095 ? `${(x * 100).toFixed(1).replace(/\.0$/, "")}%` : `${Math.round(x * 100)}%`);
const times = (x: number): string => `×${x >= 10 ? x.toFixed(0) : x.toFixed(x >= 2 ? 1 : 2).replace(/\.?0+$/, "")}`;

/** Next to a typical offer: clearly better, clearly worse, or about the same. */
function standing(chance: number, base: number): { text: string; tone: string } {
  if (chance >= base * 1.4) return { text: "well above a typical offer of yours", tone: "text-emerald-400" };
  if (chance <= base / 1.6) return { text: "well below a typical offer of yours", tone: "text-red-400" };
  return { text: "about a typical offer of yours", tone: "text-slate-300" };
}

export default function AcceptanceCard({ result, oppName }: { result: AcceptanceResult | null; oppName: string }) {
  if (!result) return null;
  const { read, dealsKnown, lift, chance } = result;
  const where = standing(read.chance, read.base);
  return (
    <Card className="mt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold text-slate-100">Chance {oppName} says yes</h3>
        <span className="text-[12px] text-slate-400">Fitted on your offers and Sleeper’s record of what went through.</span>
      </div>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className={`text-2xl font-bold tabular-nums ${where.tone}`}>{pct(read.chance)}</span>
        <span className="text-sm text-slate-300 tabular-nums">about {oneIn(read.chance)}</span>
        <span className="text-xs text-slate-400 tabular-nums" title="The fit redone on resampled owners, with the share of declined offers that reach your log moved a fifth either way: 8 in 10 of those fits land in this range.">
          range {pct(read.lo)}–{pct(read.hi)}
        </span>
        <span className={`text-xs ${where.tone}`}>{where.text} ({pct(read.base)})</span>
      </div>
      {lift && (
        <p className="mt-2 text-sm text-slate-200">
          <span className="font-semibold text-amber-300">Meets what they said: {lift.fits.join(", ")}.</span>
          {" "}With that, about <span className="font-semibold tabular-nums">{pct(chance)}</span> ({times(lift.lift)}, a set lift until enough answers are in to measure it).
        </p>
      )}
      {read.reasons.length > 0 && (
        <ul className="mt-3 space-y-1">
          {read.reasons.map((r) => (
            <li key={r.feature} className="flex items-baseline justify-between gap-3 text-xs">
              <span className="text-slate-300">{r.text}</span>
              <span className={`shrink-0 tabular-nums font-semibold ${r.factor >= 1 ? "text-emerald-400" : "text-red-400"}`} title="How many times this multiplies the odds of a yes next to a typical offer.">
                {times(r.factor)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-[12px] leading-relaxed text-slate-500">
        What the fit found on your offers ({ACCEPT_MODEL.fitted}): the best single piece and the shape of the offer decide it; the value added up plainly says nothing,
        and neither does how often he trades. The level rests on how many declined offers reach your log, so read it against the typical {pct(read.base)}.
        {!dealsKnown && " Still reading the league’s trades: a past deal with him isn’t counted yet."}
        {" "}Marking “I Sent This” keeps this number with the offer, so the model can be graded on what happens.
      </p>
    </Card>
  );
}
