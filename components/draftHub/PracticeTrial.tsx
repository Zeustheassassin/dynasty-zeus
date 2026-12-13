"use client";
// ============================================================
// Draft → Startup Board: does the advice win? (practice draft plan P5, 2026-12-13).
// ============================================================
// The plan's P5: "The board drafts his seat about 200 times three ways (its
// 'take now' advice, the top of the blend, the market's order) and the teams
// are compared". Under the practice controls: how many rooms, Run, and the
// three teams side by side as the Report reads a team (what it took on the
// blend, its starting lineup, the slots left open, FantasyCalc's value, its
// place among the teams, what it is made of). In a replay of a real startup
// the other teams make their real picks, and the team he really drafted is a
// fourth line.
//
// The engine is lib/helpers/practiceTrial.ts; hooks/usePracticeTrial.ts runs
// it a slice at a time. Nothing is saved and his own practice is not touched.
// ============================================================
import { useState } from "react";
import { trialClear, trialSummary, type SeatRule, type TrialLine, type TrialPaired, type TrialTeam } from "../../lib/helpers/practiceTrial";
import type { PracticeTrialRun } from "../../hooks/usePracticeTrial";
import Button from "../ui/Button";
import Segmented from "../ui/Segmented";

export const TRIAL_ROOMS = [20, 50, 100, 200] as const;
/** A replay differs between plays only in the picks the room model has to make, so a few are enough. */
export const TRIAL_REPLAYS = [3, 10, 20] as const;

const RULE_LABEL: Record<SeatRule, string> = {
  advice: "The first card, every pick", blend: "The top of your blend, every pick", market: "FantasyCalc's order, every pick", room: "The room's own board, every pick",
  wait: "The first card with need off, every pick", noqb: "The first card without your QB room, every pick",
};

const whole = (x: number) => Math.round(x).toLocaleString("en-US");
const one = (x: number) => x.toFixed(1);
const signed = (x: number) => `${x >= 0 ? "+" : "−"}${whole(Math.abs(x))}`;
const pct = (x: number) => `${Math.round(100 * x)}%`;
const share = (diff: number, base: number) => (base > 0 ? ` (${diff >= 0 ? "+" : "−"}${Math.abs(100 * diff / base).toFixed(1)}%)` : "");

/** "+1,240 (+2.1%), ahead in 41 of 50 rooms", and whether that stands clear of chance. */
function Versus({ what, p, base, rooms }: { what: string; p: TrialPaired; base: number; rooms: number }) {
  const ahead = Math.round(p.better * rooms);
  return (
    <li>
      <span className="text-ink">{what}:</span>{" "}
      <span className={`font-semibold tabular-nums ${!trialClear(p) ? "text-ink-2" : p.diff > 0 ? "text-good" : "text-bad"}`}>{signed(p.diff)}{share(p.diff, base)}</span>{" "}
      on average, ahead in {ahead} of {rooms}.
      {!trialClear(p) && <span className="text-ink-3"> No more than chance gives over this many{p.se != null ? ` (±${whole(2 * p.se)})` : ""}.</span>}
    </li>
  );
}

function TeamRow({ label, t, note }: { label: string; t: Pick<TrialLine, "blend" | "starters" | "open" | "market" | "counts" | "rookiePicks"> & { place: number }; note?: string }) {
  const cell = "px-3 py-1.5 text-right text-ink-2";
  return (
    <tr className="border-t border-line">
      <th scope="row" className="py-1.5 pr-4 text-left font-medium text-ink">{label}{note ? <span className="font-normal text-ink-3"> {note}</span> : null}</th>
      <td className={`${cell} font-semibold text-ink`}>{whole(t.starters)}</td>
      <td className={cell}>{t.open.toFixed(2)}</td>
      <td className={cell}>{whole(t.blend)}</td>
      <td className={cell}>{whole(t.market)}</td>
      <td className={cell}>{one(t.place)}</td>
      <td className={cell}>{one(t.counts.QB)}</td>
      <td className={cell}>{one(t.counts.RB)}</td>
      <td className={cell}>{one(t.counts.WR)}</td>
      <td className={cell}>{one(t.counts.TE)}</td>
      <td className={cell}>{one(t.rookiePicks)}</td>
    </tr>
  );
}

const realRow = (t: TrialTeam) => ({ ...t, place: t.place.blend });

export function PracticeTrial({ replay, replayDays, kickers, run, why, onStart, onStop }: {
  /** The practice is a replay of the league's real startup. */
  replay: boolean;
  /** Days since that startup's last pick (null: not known, or not a replay). */
  replayDays: number | null;
  /** The startup takes kickers as rookie picks. */
  kickers: boolean;
  /** This practice's trial (null: none run yet). */
  run: PracticeTrialRun | null;
  /** Why a trial can't be run now (null: it can). */
  why: string | null;
  onStart: (rooms: number) => void;
  onStop: () => void;
}) {
  const options: readonly number[] = replay ? TRIAL_REPLAYS : TRIAL_ROOMS;
  const [pick, setPick] = useState<number | null>(null);
  const rooms = pick != null && options.includes(pick) ? pick : replay ? TRIAL_REPLAYS[0] : TRIAL_ROOMS[1];
  const running = run?.status === "running";
  const lines = run && run.rooms.length > 0 ? trialSummary(run.rooms, run.rules) : [];
  const advice = lines.find((l) => l.rule === "advice");
  const blend = lines.find((l) => l.rule === "blend");
  const played = run?.rooms.length ?? 0;
  const offs = (run?.rooms ?? []).map((r) => r.off).filter((x): x is number => x != null);
  const off = offs.length ? offs.reduce((a, b) => a + b, 0) / offs.length : null;
  const filled = played > 0 ? (run?.rooms ?? []).reduce((s, r) => s + r.filled, 0) / played : 0;
  const left = running && run && run.done > 0 ? Math.round(((run.ms / run.done) * (run.of - run.done)) / 1000) : null;
  const unit = replay ? "play" : "room";

  return (
    <section aria-label="Does the advice win" className="rounded-[14px] border border-line bg-card p-4">
      <h3 className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">Does the advice win?</h3>
      <p className="mt-1 text-[13px] text-ink-2">
        {replay
          ? <>Plays this startup again from its first pick against the picks the other teams really made, with your seat drafted three ways: the
            first card (Take now) at every pick, the top of your blend at every pick, and FantasyCalc&apos;s order at every pick. The room model
            picks for a team only when the player it really took is gone. Beside them: the team you really drafted.</>
          : <>Plays this draft from its first pick in new rooms with nobody at the board, your seat drafted three ways in each: the first card
            (Take now) at every pick, the top of your blend at every pick, and FantasyCalc&apos;s order at every pick. The three face the same
            room. Your own practice is not touched.</>}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Segmented label={replay ? "Plays" : "Rooms"} value={String(rooms)} onChange={(id) => setPick(Number(id))}
          options={options.map((n) => ({ id: String(n), label: `${n} ${unit}s` }))} />
        {running
          ? <Button variant="danger" onClick={onStop}>Stop</Button>
          : <Button variant="primary" disabled={!!why} onClick={() => onStart(rooms)}>{run ? "Run again" : "Run it"}</Button>}
        {run && (
          <span role="status" className="text-[13px] text-ink-2">
            {running
              ? `${unit === "play" ? "Play" : "Room"} ${Math.min(run.of, run.done + 1)} of ${run.of}${left != null ? ` · about ${left >= 90 ? `${Math.round(left / 60)} minutes` : `${Math.max(1, left)} seconds`} left` : ""}`
              : run.status === "stopped" ? `Stopped after ${run.done} of ${run.of}.` : `${run.done} ${unit}s played in ${Math.max(1, Math.round(run.ms / 1000))} seconds.`}
          </span>
        )}
      </div>
      {why && !running && <p className="mt-2 text-[13px] text-ink-3">{why}</p>}
      {!run && !why && (
        <p className="mt-2 text-[12px] text-ink-3">
          {replay ? "A play takes a few seconds." : "A room takes about three seconds in a 12-team league: 20 rooms a minute, 50 two or three, 200 about ten."} It
          runs in this tab while the tab is in front; leaving the Startup Board stops it.
        </p>
      )}

      {lines.length > 0 && (
        <>
          <div className="mt-3 overflow-x-auto">
            <table aria-label="Your team, by how your seat was drafted" className="border-collapse text-[12px] tabular-nums">
              <thead>
                <tr className="text-left text-ink-3">
                  <th scope="col" className="py-1 pr-4 font-semibold">Your seat drafted by</th>
                  <th scope="col" className="px-3 py-1 text-right font-semibold" title="Your best lineup in the league's starting slots, on the blend">Starting lineup</th>
                  <th scope="col" className="px-3 py-1 text-right font-semibold" title="Starting slots with nobody to fill them">Slots open</th>
                  <th scope="col" className="px-3 py-1 text-right font-semibold" title="Everything the team took, on the blend">All picks</th>
                  <th scope="col" className="px-3 py-1 text-right font-semibold" title="Everything the team took, on FantasyCalc's value as this league prices it">FantasyCalc</th>
                  <th scope="col" className="px-3 py-1 text-right font-semibold" title="Its place among the teams by what it took on the blend (1 = most)">Place</th>
                  <th scope="col" className="px-3 py-1 text-right font-semibold">QB</th>
                  <th scope="col" className="px-3 py-1 text-right font-semibold">RB</th>
                  <th scope="col" className="px-3 py-1 text-right font-semibold">WR</th>
                  <th scope="col" className="px-3 py-1 text-right font-semibold">TE</th>
                  <th scope="col" className="px-3 py-1 text-right font-semibold">{kickers ? "Rookie picks" : "Picks"}</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => <TeamRow key={l.rule} label={RULE_LABEL[l.rule]} t={{ ...l, place: l.place.blend }} />)}
                {run?.real && <TeamRow label="As you really drafted" t={realRow(run.real)} />}
              </tbody>
            </table>
          </div>
          <p className="mt-1 text-[12px] text-ink-3">
            Averages over {played} {unit}{played === 1 ? "" : "s"}{running ? " so far" : ""}. Values are the blend&apos;s unless the column says FantasyCalc.
          </p>

          {advice?.vs && blend && (
            <div className="mt-3 text-[13px] text-ink-2">
              <p className="text-ink">The first card against the top of your blend, {unit} by {unit}:</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                <Versus what="Starting lineup" p={advice.vs.starters} base={blend.starters} rooms={played} />
                <Versus what="All picks together" p={advice.vs.blend} base={blend.blend} rooms={played} />
              </ul>
              {off != null && (
                <p className="mt-1">
                  The first card was somebody other than the top of your blend at {pct(off)} of your picks: a player the room was about to take ahead
                  of one it leaves, or a position your team was short at.
                </p>
              )}
            </div>
          )}
          {replay && (
            <p className="mt-2 text-[13px] text-ink-2">
              The room model made {one(filled)} of the other teams&apos; picks a play; the rest were their real picks.
              {replayDays != null && replayDays > 14
                ? ` Read on today's board: this startup finished ${replayDays} days ago and values have moved since, so "as you really drafted" is judged on what the players are worth now, not on the day.`
                : " Read on today's board."}
            </p>
          )}
          <p className="mt-2 text-[12px] text-ink-3">
            {replay
              ? "These are the real room's picks, so this is a test of the plan against a real room."
              : "The other teams here are played by the model the first card forecasts with, so this is the most the plan can be worth: a real room strays from the forecast."}
            {" "}Every number is your board&apos;s own: it says which way of drafting gets more of what the blend likes, not whether the blend is right
            (that is the grade a season on, Draft → History → Saved startups). What to expect: the first card ends a little behind on all picks
            together and ahead on the starting lineup, because it counts what your team is short of (your QB room too) and the top of the blend never does. On 50
            past startups replayed on the market&apos;s values of the day (December 2026) that was about 1.5% behind and 2% ahead, with two
            established QBs by the end of round 5 in 93% of them.
          </p>
        </>
      )}
    </section>
  );
}
