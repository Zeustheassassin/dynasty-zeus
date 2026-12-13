"use client";
// ============================================================
// Draft → Startup Board: a practice startup (practice draft plan P2, 2026-12-12).
// ============================================================
// The user, 12/12: "add the practice mock drafts idea i love it and it will
// help me see exactlly how the entire system will work and if it works as
// effectivly as a i hope it will".
//
// The pieces of the board a practice adds; the board itself (the three to
// take, tiers, who goes before his next pick, the grid, his team, pick values,
// the Report) runs off the practice as it does off a real startup, through
// hooks/useLeagueStartup.ts. Three pieces here:
//
//   PracticeOffer     "Practice this startup": his seat, rounds and order (a
//                     real startup that hasn't started brings its own), and
//                     how far the other teams stray.
//   PracticeBar       while practicing: where the draft stands, the room's
//                     picks one at a time or up to his next, back to his last
//                     pick, start over (the same room or a new one), end.
//   PracticeRoomRun   the room's picks since his last one, each with his place
//                     on the room's board, and what the board said before them
//                     (the chance each of his best was still there at his pick)
//                     against what happened.
//
// A replay (P5, 2026-12-13): a finished real startup played again with the
// other teams making their real picks. The offer has a second button for it,
// the bar says what he really took at the pick he is on, and the room's run
// marks a pick the room model had to make because the team's player was gone.
// ============================================================
import { useState, type ReactNode } from "react";
import { PRACTICE_VARIANCES, TIGHT_TOP, TIGHT_TOP_REST, type PracticeClock, type PracticeVariance } from "../../lib/helpers/practiceDraft";
import type { RoomBoard } from "../../lib/helpers/startupMarketBoard";
import { Chip } from "../LeagueHub/page/Bars";
import Button from "../ui/Button";
import Segmented from "../ui/Segmented";
import { posColor } from "./shared";

export const VARIANCE_LABEL: Record<PracticeVariance, string> = { tight: "Tighter", real: "Like a real room", loose: "Looser" };

const tightWords = (): string => {
  let from = 1;
  const parts = TIGHT_TOP.map(([through, top]) => { const s = `top ${top} left in rounds ${from}–${through}`; from = through + 1; return s; });
  return `${parts.join(", ")}, ${TIGHT_TOP_REST} after`;
};
export const VARIANCE_WHY: Record<PracticeVariance, string> = {
  real: "As your real rooms drafted: about half the picks land inside your top-N numbers and the rest further down, with a reach now and then (fitted on your past startups).",
  tight: `Your numbers as a hard limit: each pick is one of the ${tightWords()}, and nobody reaches. Players slide less than in real rooms, so waiting looks safer than it is.`,
  loose: "The room's board pulls less and reaches come twice as often. Chosen, not measured.",
};

/** A replay as the bar reads it. */
export interface PracticeBarReplay {
  /** The other teams' picks made so far that were their real ones, and that the room model made (their player was gone). */
  real: number;
  filled: number;
  /** What he really took at the pick he is on (null: he isn't on the clock, or he made no pick there). */
  mine: { name: string; pos: string; gone: boolean } | null;
}

export interface PracticeOfferReal {
  /** His column when Sleeper's order is set (null: not set yet, he picks one). */
  seat: number | null;
  teams: number;
  rounds: number;
  reversalRound: number;
  /** The startup's own pick trades the practice carries. */
  trades: number;
}

/** The league's finished startup, as a replay would play it. */
export interface PracticeOfferReplay {
  /** Its picks, and how many of them were his. */
  picks: number;
  mine: number;
  /** Days since its last pick (null: not known). */
  days: number | null;
}

/** A replay reads today's board: past this many days the offer says how rough that is. */
export const REPLAY_FRESH_DAYS = 21;

export interface PracticeOfferChoice {
  seat: number;
  rounds: number;
  reversalRound: number;
  variance: PracticeVariance;
}

const SELECT_CLASS = "h-11 rounded-[9px] border border-line-strong bg-ground px-2 text-[13px] text-ink sm:h-8";

/** "Practice this startup" and its setup. */
export function PracticeOffer({ real, teams, rounds, kindLabel, why, onStart, roomBoard = "adp", replay = null, onReplay }: {
  /** The league's startup that hasn't started (null: none, he sets one up). */
  real: PracticeOfferReal | null;
  /** The league's size and its roster size in rounds (no real startup). */
  teams: number;
  rounds: number;
  kindLabel: string;
  /** Why a practice can't begin yet (null: it can). */
  why: string | null;
  onStart: (choice: PracticeOfferChoice) => void;
  /** The board the room will draft from (the board's Sleeper ADP switch). */
  roomBoard?: RoomBoard;
  /** The league's startup is finished and he drafted in it: it can be replayed (P5). */
  replay?: PracticeOfferReplay | null;
  onReplay?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const size = real?.teams || teams;
  const [seat, setSeat] = useState(1);
  const [roundsPick, setRounds] = useState<number | null>(null);
  const [reversal, setReversal] = useState<"0" | "3">("0");
  const [variance, setVariance] = useState<PracticeVariance>("real");
  const roundsShown = real?.rounds ?? roundsPick ?? rounds;
  return (
    <section aria-label="Practice draft" className="rounded-[14px] border border-line bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">Practice draft</h3>
          <p className="mt-1 text-[13px] text-ink-2">
            Draft this startup against a room of computer teams, on this board: the three to take, who goes before your next pick, the grid, your
            team and the report all run off it as they would off the real one.
          </p>
        </div>
        {!open && (
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => setOpen(true)} disabled={!!why}>Practice this startup</Button>
            {replay && onReplay && <Button onClick={onReplay} disabled={!!why}>Replay the real startup</Button>}
          </div>
        )}
      </div>
      {why && <p className="mt-2 text-[13px] text-ink-3">{why}</p>}
      {replay && onReplay && !open && !why && (
        <p className="mt-2 text-[13px] text-ink-3">
          Replay: this league&apos;s startup is finished ({replay.picks} picks, {replay.mine} of them yours). The other teams make the picks they
          really made, in their real order, and you draft your seat again; the room model picks for a team only when the player it really took is
          gone. Then &quot;Does the advice win?&quot; drafts your seat three ways against that real room, beside the team you really drafted.
          {replay.days != null && replay.days > REPLAY_FRESH_DAYS
            ? ` It finished ${replay.days} days ago and a replay reads today's board, so the further back the rougher: players are priced as they are now, and in a startup of kicker picks whose rookie draft has since been held the picks are of a class already drafted.`
            : " It reads today's board."}
        </p>
      )}
      {open && !why && (
        <div className="mt-3 space-y-3 text-[13px]">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            {real && real.seat != null ? (
              <span className="text-ink-2">Sleeper&apos;s order is set: you pick <span className="font-semibold text-ink">{real.seat}</span> of {size}.</span>
            ) : (
              <label className="flex items-center gap-2 text-ink-2">
                Your seat
                <select aria-label="Your seat" value={seat} onChange={(e) => setSeat(Number(e.target.value))} className={SELECT_CLASS}>
                  {Array.from({ length: size }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
                </select>
                <span className="text-ink-3">of {size}</span>
              </label>
            )}
            {real ? (
              <span className="text-ink-2">
                {real.rounds} rounds · {real.reversalRound ? `round ${real.reversalRound} reversal` : "snake"}
                {real.trades ? ` · ${real.trades} pick trade${real.trades === 1 ? "" : "s"} as Sleeper has them` : ""}
              </span>
            ) : (
              <>
                <label className="flex items-center gap-2 text-ink-2">
                  Rounds
                  <input aria-label="Rounds" type="number" min={1} max={60} value={roundsShown}
                    onChange={(e) => setRounds(Math.max(1, Math.min(60, Math.round(Number(e.target.value)) || 1)))}
                    className={`${SELECT_CLASS} w-20`} />
                </label>
                <Segmented label="Order" value={reversal} onChange={setReversal}
                  options={[{ id: "0" as const, label: "Snake" }, { id: "3" as const, label: "Third round reversal" }]} />
              </>
            )}
            <span className="text-ink-2">Takes: {kindLabel}</span>
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-ink-2">The other teams</span>
              <Segmented label="How the other teams pick" value={variance} onChange={setVariance}
                options={PRACTICE_VARIANCES.map((v) => ({ id: v, label: VARIANCE_LABEL[v] }))} />
            </div>
            <p className="text-[12px] text-ink-3">{VARIANCE_WHY[variance]}</p>
          </div>
          <p className="text-[12px] text-ink-3">
            A practice lives on this device only: nothing goes to Sleeper or your account, no alert is sent, and it is gone if the site&apos;s data is
            cleared. The other teams draft off the room&apos;s board ({roomBoard === "market" ? "FantasyCalc's order moved by position, Sleeper's ADP being off" : "Sleeper's ADP and FantasyCalc"}), never your blend, each by what it needs, one
            pick at a time by draw, so no two practices go the same way.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => {
              onStart({ seat: real?.seat ?? seat, rounds: roundsShown, reversalRound: real ? real.reversalRound : Number(reversal), variance });
              setOpen(false);
            }}>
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
export function PracticeBar({ clock, teams, rounds, reversalRound, variance, picksMade, myPicksMade, note, onVariance, onRun, onBack, onRestart, onEnd, children, replay = null }: {
  clock: PracticeClock;
  teams: number;
  rounds: number;
  reversalRound: number;
  variance: PracticeVariance;
  picksMade: number;
  myPicksMade: number;
  /** Why his last pick couldn't be made. */
  note: string | null;
  onVariance: (v: PracticeVariance) => void;
  onRun: (to: "one" | "mine" | "end", seat?: "user" | "room") => void;
  onBack: (to: "myLast" | "one") => void;
  onRestart: (newRoom: boolean) => void;
  onEnd: () => void;
  /** P4: Move a pick, under the steps. */
  children?: ReactNode;
  /** P5: the practice is a replay of the real startup. */
  replay?: PracticeBarReplay | null;
}) {
  const roomUp = !clock.done && !clock.mine;
  const status = clock.done
    ? "The practice is done: the Report reads every team's draft."
    : clock.mine
      ? `You're on the clock at ${clock.pick?.slot}: press Draft on a player.`
      : clock.myPicks.length
        ? `Pick ${clock.pick?.slot} is the room's. Your next pick: ${clock.myPicks[0].slot}, in ${clock.myNextIn} pick${clock.myNextIn === 1 ? "" : "s"}.`
        : `Pick ${clock.pick?.slot} is the room's. You have no pick left.`;
  return (
    <section aria-label="Practice controls" className="rounded-[14px] border border-gold/50 bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone="gold">Practice</Chip>
        {replay && <Chip>Replay of the real startup</Chip>}
        <span className="text-[13px] text-ink-2">
          {teams} teams · {rounds} rounds · {reversalRound ? `round ${reversalRound} reversal` : "snake"} · {clock.made} of {clock.total} made
        </span>
        <span className="ml-auto">
          <Segmented label="How the other teams pick" value={variance} onChange={onVariance}
            options={PRACTICE_VARIANCES.map((v) => ({ id: v, label: VARIANCE_LABEL[v] }))} />
        </span>
      </div>
      <p className={`mt-2 text-[13px] ${clock.mine ? "font-semibold text-good" : "text-ink-2"}`}>{status}</p>
      {replay?.mine && clock.mine && (
        <p className="mt-1 text-[13px] text-ink-2">
          In the real draft you took <span className="font-semibold text-ink">{replay.mine.name}</span>{replay.mine.pos ? ` (${replay.mine.pos})` : ""} here
          {replay.mine.gone ? ": gone in this replay." : "."}
        </p>
      )}
      {note && <p role="alert" className="mt-1 text-[13px] text-gold">{note}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant={roomUp ? "primary" : "secondary"} disabled={!roomUp || clock.myPicks.length === 0} onClick={() => onRun("mine")}>To my next pick</Button>
        <Button disabled={!roomUp} onClick={() => onRun("one")}>Next pick</Button>
        <Button disabled={clock.done} onClick={() => onRun("end", "room")}
          title={replay ? "Every team makes its real pick from here, yours too" : "The room makes the rest of the picks, yours too"}>
          {replay ? "Finish as it really went" : "Let the room finish"}
        </Button>
        <Button disabled={myPicksMade === 0} onClick={() => onBack("myLast")} title="Your last pick is on the clock again">Back to my last pick</Button>
        <Button disabled={picksMade === 0} onClick={() => onBack("one")}>Undo one pick</Button>
        <Button disabled={picksMade === 0} onClick={() => onRestart(false)} title="From the first pick with the same room: the same picks of yours get the same room">Start over</Button>
        <Button onClick={() => onRestart(true)}
          title={replay ? "From the first pick; only the picks the room model has to make can differ" : "From the first pick with a new room"}>
          {replay ? "Start over, new draws" : "New room"}
        </Button>
        <Button variant="danger" onClick={onEnd}>End practice</Button>
      </div>
      {children}
      {replay ? (
        <p className="mt-2 text-[12px] text-ink-3">
          A replay: the other teams make the picks they really made in this startup, each by the team that really made it. The room model picks
          for a team only when the player it really took is gone ({replay.filled} of the {replay.real + replay.filled} so far), by the setting
          above. So here &quot;there at your next pick&quot; is set against a real room, on today&apos;s board.
        </p>
      ) : (
        <p className="mt-2 text-[12px] text-ink-3">
          {VARIANCE_WHY[variance]} Changing it moves only the picks still to come. The room is played by the same model that forecasts it, so
          &quot;there at your next pick&quot; comes true here about as often as it says: a practice shows how the board behaves, not whether real
          rooms match it.
        </p>
      )}
    </section>
  );
}

export interface RoomRunPick {
  pickNo: number;
  slot: string;
  team: string;
  name: string;
  pos: string;
  /** His place among those left on the room's board when he went. */
  place: number | null;
  /** Taken past the pick's usual window. */
  far: boolean;
  /** A replay: who the team really took here; he was gone, so the room model chose. */
  instead?: string;
}

export interface BoardSaid {
  /** The pick the board looked to. */
  slot: string;
  /** The room's picks before it were all made. */
  complete: boolean;
  entries: { key: string; name: string; chance: number; gone: { slot: string; team: string } | null }[];
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
const SHOWN = 40;

/** The room's picks since his last one, and what the board said before them. */
export function PracticeRoomRun({ picks, said }: { picks: RoomRunPick[]; said: BoardSaid | null }) {
  if (picks.length === 0 && !said) return null;
  const shown = picks.slice(-SHOWN);
  const expected = said ? said.entries.reduce((s, e) => s + e.chance, 0) : 0;
  const there = said ? said.entries.filter((e) => !e.gone).length : 0;
  return (
    <section aria-label="The room since your last pick" className="rounded-[14px] border border-line bg-card p-4">
      <h3 className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">The room since your last pick</h3>
      {said && said.entries.length > 0 && (
        <div className="mt-2 text-[13px]">
          <p className="text-ink-2">
            Before these picks the board gave each of your best a chance to be there at {said.slot}
            {said.complete
              ? `: it expected ${expected.toFixed(1)} of ${said.entries.length} there, and ${there} ${there === 1 ? "was" : "were"}.`
              : ". The room hasn't reached it yet:"}
          </p>
          <ul className="mt-1 grid gap-x-6 gap-y-0.5 text-[12px] sm:grid-cols-2">
            {said.entries.map((e) => (
              <li key={e.key} className="flex min-w-0 items-baseline gap-2">
                <span className="w-10 shrink-0 text-right tabular-nums text-ink-2">{pct(e.chance)}</span>
                <span className="min-w-0 truncate text-ink">{e.name}</span>
                <span className={`shrink-0 ${e.gone ? "text-bad" : "text-good"}`}>
                  {e.gone ? `gone at ${e.gone.slot} (${e.gone.team})` : said.complete ? "there" : "there so far"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {shown.length > 0 && (
        <ol className="mt-3 space-y-0.5 text-[12px]" aria-label="The room's picks">
          {picks.length > shown.length && <li className="text-ink-3">{picks.length - shown.length} earlier picks not shown</li>}
          {shown.map((p) => (
            <li key={p.pickNo} className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <span className="w-10 shrink-0 font-semibold tabular-nums text-ink">{p.slot}</span>
              <span className="w-28 shrink-0 truncate text-ink-3">{p.team}</span>
              <span className={`w-9 shrink-0 ${posColor[p.pos] || "text-ink-3"}`}>{p.pos}</span>
              <span className="min-w-0 truncate text-ink">{p.name}</span>
              {p.place != null && <span className="text-ink-3">{p.place === 1 ? "best left on the room's board" : `${ordinal(p.place)} left on the room's board`}</span>}
              {p.far && <span className="font-semibold text-gold">a reach</span>}
              {p.instead != null && <span className="text-gold">the room model&apos;s pick: {p.instead} was gone</span>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
