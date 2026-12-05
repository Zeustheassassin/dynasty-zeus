"use client";
// ============================================================
// Why an offer came back with a no: a tap per piece (stage 25 of the
// 2026-11-30 Trade Finder rework plan; the user's answer on 2.5: "a tap per
// player"). Each tap is saved on the offer's own row, and the Finder's next
// board reads it (lib/helpers/generator/offerMemory.ts): a piece he won't
// sell isn't asked for, a piece of the user's he doesn't want isn't offered
// to him, and after a no over the price only a better offer for the same
// pieces comes back. Each holds 30 days, or until the league's fantasy
// playoffs end if sooner (2026-12-05; lib/helpers/generator/holds.ts).
// ============================================================
import {
  DONT_WANT_DAYS, NO_REASON_DAYS, NO_REASONS, PRICE_DAYS, WONT_SELL_DAYS,
  attemptPieceKeys, encodeDeclineReasons, hasReasons, parseDeclineReasons, type DeclineReasons,
} from "../../lib/helpers/generator/offerMemory";
import type { TradeAttempt } from "../../lib/types";

const chip = (on: boolean): string =>
  `rounded-full border px-2.5 py-1 text-[12px] font-semibold transition ${
    on ? "border-red-600 bg-red-950/40 text-red-200" : "border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200"
  }`;

export default function DeclineReasonTaps({ attempt, onSave }: {
  attempt: TradeAttempt;
  /** Saves the reasons on the row (its status stays Declined). */
  onSave: (encoded: string) => void;
}) {
  const reasons = parseDeclineReasons(attempt.counter_details) ?? NO_REASONS;
  const keys = attemptPieceKeys(attempt);
  const theirs = [...attempt.receive_players.map((p) => p.name), ...attempt.receive_picks.map((p) => p.label)];
  const mine = [...attempt.give_players.map((p) => p.name), ...attempt.give_picks.map((p) => p.label)];
  const toggle = (list: readonly string[], key: string): string[] => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]);
  const save = (next: DeclineReasons) => onSave(encodeDeclineReasons(next));
  return (
    <div className="mb-3 space-y-2 rounded-lg border border-red-900/50 bg-red-950/10 px-3 py-2">
      <div className="text-[12px] text-slate-300">
        Why did he say no? Tap what applies{hasReasons(reasons) ? "" : ` (nothing tapped: this same offer stays off the board for ${NO_REASON_DAYS} days)`}. Every answer holds {NO_REASON_DAYS} days, or until this league’s playoffs end if that comes first. For longer on one of his players, set his hold on that player (on a Finder card or his roster).
      </div>
      <div className="flex flex-wrap gap-1.5">
        {keys.get.map((key, i) => (
          <button
            key={`sell-${key}`} type="button" aria-pressed={reasons.wontSell.includes(key)}
            title={`The Finder won't ask him for this piece for ${WONT_SELL_DAYS} days, or until this league's playoffs end if sooner`}
            onClick={() => save({ ...reasons, wontSell: toggle(reasons.wontSell, key) })}
            className={chip(reasons.wontSell.includes(key))}
          >
            Won’t sell {theirs[i]}
          </button>
        ))}
        {keys.give.map((key, i) => (
          <button
            key={`want-${key}`} type="button" aria-pressed={reasons.dontWant.includes(key)}
            title={`The Finder won't offer him this piece for ${DONT_WANT_DAYS} days, or until this league's playoffs end if sooner`}
            onClick={() => save({ ...reasons, dontWant: toggle(reasons.dontWant, key) })}
            className={chip(reasons.dontWant.includes(key))}
          >
            Doesn’t want {mine[i]}
          </button>
        ))}
        <button
          type="button" aria-pressed={reasons.price}
          title={`For ${PRICE_DAYS} days (or until this league's playoffs end, if sooner) the Finder only comes back for these pieces with a better offer`}
          onClick={() => save({ ...reasons, price: !reasons.price })}
          className={chip(reasons.price)}
        >
          The price
        </button>
      </div>
    </div>
  );
}
