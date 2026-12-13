"use client";
// ============================================================
// Draft → Live Draft Board: a practice rookie draft (practice draft plan P3, 2026-12-12).
// ============================================================
// The pieces the board gains for a practice; the board itself (the grid, the
// predictions, Top Available, the slot picker) runs off the practice as it
// does off a real draft (app/hooks/useRookiePractice.ts hands it over).
//
//   the offer     "Practice this rookie draft": the class, the order and where
//                 it came from, his seat when the order isn't Sleeper's, and
//                 how far the other teams stray.
//   the controls  while practicing: where the draft stands, the room's picks
//                 one at a time or up to his next, back to his last pick,
//                 start over (the same room or a new one), end.
//   the run       the room's picks since his last one: where each stood among
//                 those left, the chance the room gave it, what the manager
//                 did in his real drafts, and the board's predicted pick when
//                 it was somebody else.
// ============================================================
import { useState, type ReactNode } from "react";
import type {
  RookiePracticeChoiceInput, RookiePracticeInfo, RookiePracticeOffer, RookiePracticeView, RookieRunPick,
} from "../../app/hooks/useRookiePractice";
import { PRACTICE_VARIANCES, tightTop, type PracticeVariance } from "../../lib/helpers/practiceDraft";
import { ROOKIE_ROOM_MODEL, type RookieDraftType, type RookieOrderSource, type RookiePracticeClock } from "../../lib/helpers/practiceRookie";
import { Chip } from "../LeagueHub/page/Bars";
import Button from "../ui/Button";
import Segmented from "../ui/Segmented";
import { VARIANCE_LABEL } from "./PracticeStartup";
import { PracticeMovePick } from "./PracticeMovePick";
import { posColor } from "./shared";

const fitted = ROOKIE_ROOM_MODEL.fitted;
const FITTED_ON = fitted ? `your ${fitted.drafts} finished ${fitted.season} rookie drafts` : "your finished rookie drafts";

/** What each setting does to a rookie room, in the numbers the check measured (scripts/model/practice-rookie-check.ts). */
export const ROOKIE_VARIANCE_WHY: Record<PracticeVariance, string> = {
  real: `As your real rookie rooms drafted (fitted on ${FITTED_ON}): the best player left goes about 6 times in 10 in round 1, 1 in 4 in round 2 and 1 in 5 after, and picks stray further down the list the deeper the draft goes.`,
  tight: `Your numbers as a hard limit: each pick is one of the top ${tightTop(1)} left in rounds 1–3 and the top ${tightTop(4)} in rounds 4–6. After round 1 the best left goes nearly twice as often as in your real rooms and players slide a third as far, so waiting looks safer than it is.`,
  loose: "The market pulls less: the best left goes about two thirds as often and players slide about half again as far. Chosen, not measured.",
};

const ORDER_WORDS: Record<RookieOrderSource, string> = {
  set: "Sleeper's order is set",
  projected: "Sleeper hasn't set the order, so it is the app's projected order (each team's likeliest finish in the Simulator, worst first)",
  standings: "Sleeper hasn't set the order and the Simulator has no read, so it is the standings as they are (worst record first)",
  kickers: "The order is the league's kicker picks",
};
const TYPE_LABEL: Record<RookieDraftType, string> = { linear: "Linear", snake: "Snake" };

const SELECT_CLASS = "h-11 rounded-[9px] border border-line-strong bg-ground px-2 text-[13px] text-ink sm:h-8";
const pct = (x: number) => (x < 0.005 ? "under 1%" : `${Math.round(x * 100)}%`);
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;

/** What the room drafts off, in a sentence. */
function marketWords(offer: RookiePracticeOffer): string {
  const { read, valued, consensus } = offer.market;
  const cls = offer.season ?? "this";
  if (consensus) return `The room drafts off your network consensus for the ${cls} class, then FantasyCalc's values and Sleeper's ADP for anyone it doesn't list.`;
  if (valued === 0) {
    return `Neither FantasyCalc nor Sleeper lists the ${cls} class yet, so the room drafts off the consensus big board (${read} of your prospects are on it). That is NFL draft stock, not fantasy value: it doesn't weigh positions the way a Superflex room does (running backs sit lower on it than rooms take them), until FantasyCalc values the class.`;
  }
  const rest = read - valued;
  return `The room drafts off FantasyCalc's rookie values and Sleeper's ADP (${valued} of the ${cls} class)${rest > 0 ? `; ${rest} more they don't list yet stand at their consensus big board place` : ""}.`;
}

/** "Practice this rookie draft" and its setup. */
export function RookiePracticeOfferCard({ offer, onStart }: { offer: RookiePracticeOffer; onStart: (choice: RookiePracticeChoiceInput) => void }) {
  const [open, setOpen] = useState(false);
  const plan = offer.plan;
  const [seat, setSeat] = useState<number | null>(null);
  const [type, setType] = useState<RookieDraftType | null>(null);
  const [variance, setVariance] = useState<PracticeVariance>("real");
  const movable = !!plan && plan.orderSource !== "set" && plan.orderSource !== "kickers";
  const seatShown = seat ?? plan?.mySeat ?? 1;
  const typeShown = type ?? plan?.type ?? "linear";
  // Nothing to practice (the class's draft is done, or the board is on another class): one quiet line, no button.
  if (!plan) {
    return offer.why ? <p role="note" aria-label="Practice draft" className="mb-4 text-left text-[12px] text-ink-3">Practice draft: {offer.why}</p> : null;
  }
  return (
    <section aria-label="Practice draft" className="mb-4 rounded-[14px] border border-line bg-card p-4 text-left">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">Practice draft</h3>
          <p className="mt-1 text-[13px] text-ink-2">
            Draft this league&apos;s {offer.season ? `${offer.season} ` : ""}rookie draft against a room of computer teams, on this board: its real
            picks and who holds them, the predictions, Top Available and your slots all run off it as they would off the real one.
          </p>
        </div>
        {!open && <Button variant="primary" onClick={() => setOpen(true)} disabled={!!offer.why}>Practice this rookie draft</Button>}
      </div>
      {offer.why && <p className="mt-2 text-[13px] text-ink-3">{offer.why}</p>}
      {open && !offer.why && (
        <div className="mt-3 space-y-3 text-[13px]">
          <p className="text-ink-2">
            {plan.teams} teams · {plan.rounds} rounds · you hold {offer.myPicks} of the {offer.picks} picks. {ORDER_WORDS[plan.orderSource]}
            {plan.orderSource === "set" && plan.mySeat ? `: your own first-round pick is ${plan.mySeat} of ${plan.teams}.` : "."}
            {Object.keys(plan.owners).length > 0 ? ` ${Object.keys(plan.owners).length} pick${Object.keys(plan.owners).length === 1 ? " has" : "s have"} changed hands and go to whoever holds them.` : ""}
          </p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            {movable && (
              <label className="flex items-center gap-2 text-ink-2">
                Your own picks&apos; place
                <select aria-label="Your place in the order" value={seatShown} onChange={(e) => setSeat(Number(e.target.value))} className={SELECT_CLASS}>
                  {Array.from({ length: plan.teams }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
                </select>
                <span className="text-ink-3">of {plan.teams} (the others keep their order)</span>
              </label>
            )}
            {plan.typeSet ? (
              <span className="text-ink-2">{TYPE_LABEL[plan.type]} draft</span>
            ) : (
              <Segmented label="Draft type" value={typeShown} onChange={setType}
                options={[{ id: "linear" as const, label: "Linear" }, { id: "snake" as const, label: "Snake" }]} />
            )}
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-ink-2">The other teams</span>
              <Segmented label="How the other teams pick" value={variance} onChange={setVariance}
                options={PRACTICE_VARIANCES.map((v) => ({ id: v, label: VARIANCE_LABEL[v] }))} />
            </div>
            <p className="text-[12px] text-ink-3">{ROOKIE_VARIANCE_WHY[variance]}</p>
          </div>
          <p className="text-[12px] text-ink-3">
            {marketWords(offer)} Never your board. Each team picks by draw, one pick at a time, and a manager who took a player in his real
            rookie drafts of the class is likelier to take him here, so no two practices go the same way. A practice lives on this device only:
            nothing goes to Sleeper or your account, no alert is sent, your saved slot picks are left alone, and it is gone if the site&apos;s
            data is cleared.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => { onStart({ seat: movable ? seatShown : null, type: typeShown, variance }); setOpen(false); }}>
              Start the practice
            </Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </div>
      )}
    </section>
  );
}

/** While practicing: where it stands and the steps. */
export function RookiePracticeBar({ info, clock, note, onVariance, onRun, onBack, onRestart, onEnd, children }: {
  info: RookiePracticeInfo;
  clock: RookiePracticeClock;
  note: string | null;
  onVariance: (v: PracticeVariance) => void;
  onRun: (to: "one" | "mine" | "end", seat?: "user" | "room") => void;
  onBack: (to: "myLast" | "one") => void;
  onRestart: (newRoom: boolean) => void;
  onEnd: () => void;
  /** P4: Move a pick, under the steps. */
  children?: ReactNode;
}) {
  const roomUp = !clock.done && !clock.mine;
  const status = clock.done
    ? "The practice is done: the grid below is how it went."
    : clock.mine
      ? `You're on the clock at ${clock.pick?.slot}: press Draft on a player below, or click your slot to search.`
      : clock.myPicks.length
        ? `Pick ${clock.pick?.slot} is the room's. Your next pick: ${clock.myPicks[0].slot}, in ${clock.myNextIn} pick${clock.myNextIn === 1 ? "" : "s"}.`
        : `Pick ${clock.pick?.slot} is the room's. You have no pick left.`;
  return (
    <section aria-label="Practice controls" className="mb-4 rounded-[14px] border border-gold/50 bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone="gold">Practice</Chip>
        <span className="text-[13px] text-ink-2">
          {info.season} rookie draft · {info.teams} teams · {info.rounds} rounds · {TYPE_LABEL[info.type].toLowerCase()} · {clock.made} of {clock.total} made
        </span>
        <span className="ml-auto">
          <Segmented label="How the other teams pick" value={info.variance} onChange={onVariance}
            options={PRACTICE_VARIANCES.map((v) => ({ id: v, label: VARIANCE_LABEL[v] }))} />
        </span>
      </div>
      <p className={`mt-2 text-[13px] ${clock.mine ? "font-semibold text-good" : "text-ink-2"}`}>{status}</p>
      {note && <p role="alert" className="mt-1 text-[13px] text-gold">{note}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant={roomUp ? "primary" : "secondary"} disabled={!roomUp || clock.myPicks.length === 0} onClick={() => onRun("mine")}>To my next pick</Button>
        <Button disabled={!roomUp} onClick={() => onRun("one")}>Next pick</Button>
        <Button disabled={clock.done} onClick={() => onRun("end", "room")} title="The room makes the rest of the picks, yours too">Let the room finish</Button>
        <Button disabled={info.myPicksMade === 0} onClick={() => onBack("myLast")} title="Your last pick is on the clock again">Back to my last pick</Button>
        <Button disabled={info.picksMade === 0} onClick={() => onBack("one")}>Undo one pick</Button>
        <Button disabled={info.picksMade === 0} onClick={() => onRestart(false)} title="From the first pick with the same room: the same picks of yours get the same room">Start over</Button>
        <Button onClick={() => onRestart(true)} title="From the first pick with a new room">New room</Button>
        <Button variant="danger" onClick={onEnd}>End practice</Button>
      </div>
      {children}
      <p className="mt-2 text-[12px] text-ink-3">
        {ROOKIE_VARIANCE_WHY[info.variance]} Changing it moves only the picks still to come.{" "}
        {info.managersRead > 0
          ? `${info.managersRead} of the other managers have a real rookie draft of this class read: their own guys go to them more often.`
          : "None of the other managers has a real rookie draft of this class to read yet, so every team drafts off the market alone."}
      </p>
    </section>
  );
}

const SHOWN = 40;

/** The room's picks since his last one. */
export function RookiePracticeRun({ picks, info }: { picks: RookieRunPick[]; info: RookiePracticeInfo }) {
  if (picks.length === 0) return null;
  const shown = picks.slice(-SHOWN);
  return (
    <section aria-label="The room since your last pick" className="mb-4 rounded-[14px] border border-line bg-card p-4">
      <h3 className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">The room since your last pick</h3>
      {info.roomPicks > 0 && (
        <p className="mt-1 text-[13px] text-ink-2">
          The board&apos;s predicted pick (the italic name in a slot) went at {info.boardHits} of the room&apos;s {info.roomPicks} pick{info.roomPicks === 1 ? "" : "s"} so
          far in this practice. In your real rookie drafts it went about 6 times in 10 in round 1 and 1 in 4 after: a slot&apos;s prediction is
          the likeliest name, not a promise.
        </p>
      )}
      <ol className="mt-2 space-y-0.5 text-[12px]" aria-label="The room's picks">
        {picks.length > shown.length && <li className="text-ink-3">{picks.length - shown.length} earlier picks not shown</li>}
        {shown.map((p) => (
          <li key={p.pickNo} className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <span className="w-10 shrink-0 font-semibold tabular-nums text-ink">{p.slot}</span>
            <span className="w-28 shrink-0 truncate text-ink-3">{p.team}</span>
            <span className={`w-9 shrink-0 ${posColor[p.pos] || "text-ink-3"}`}>{p.pos}</span>
            <span className="min-w-0 truncate text-ink">{p.name}</span>
            <span className="text-ink-3">
              {p.place === 1 ? "best left on the market" : `${ordinal(p.place)} left on the market`}
              {p.chance != null ? ` · the room gave it ${pct(p.chance)}` : ""}
            </span>
            {p.took && p.took.took > 0 && (
              <span className="font-semibold text-amber-400" title="He took him in that many of his other rookie drafts of the class">{p.took.took}/{p.took.of} elsewhere</span>
            )}
            {p.boardSaid && <span className="text-ink-3">board said {p.boardSaid}</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Everything a practice adds above the Live Draft Board: the offer, or the controls and the room's run. */
export function RookiePracticePanel({ practice }: { practice: RookiePracticeView }) {
  if (!practice.ready) return null;
  if (practice.board && practice.info) {
    return (
      <>
        <RookiePracticeBar info={practice.info} clock={practice.board.clock} note={practice.note} onVariance={practice.setVariance}
          onRun={practice.runRoom} onBack={practice.back} onRestart={practice.restart} onEnd={practice.end}>
          {practice.moves && (
            <PracticeMovePick picks={practice.moves.picks} teams={practice.moves.teams} moved={practice.moves.moved}
              teamName={practice.moves.teamName} onMove={practice.movePick} />
          )}
        </RookiePracticeBar>
        <RookiePracticeRun picks={practice.run} info={practice.info} />
      </>
    );
  }
  if (practice.setAside) {
    return (
      <section aria-label="Practice draft" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-line bg-card p-4 text-left">
        <p className="min-w-0 text-[13px] text-ink-2">{practice.setAside}</p>
        <Button variant="danger" onClick={practice.end}>End the practice</Button>
      </section>
    );
  }
  return practice.offer ? <RookiePracticeOfferCard offer={practice.offer} onStart={practice.begin} /> : null;
}
