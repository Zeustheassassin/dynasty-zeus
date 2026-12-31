"use client";
// The line above the QB logger that names the play the form is marked from (the user, 2026-12-30): its quarter,
// clock, down and distance and what the scorer wrote, so he can see it is the play on his tape, with Skip and
// Back for when the tape and the scorer disagree. The RB board's bar (rb/PlayByPlayBar.tsx) for a quarterback:
// also where the game's play-by-play is turned off, linked, or told who he is.

import { useState } from "react";
import { qbMarks, qbMarksLabel, qbPlayLabel, type QbPbpQueue } from "../../../lib/scouting/qbPlayByPlay";
import { buttonClass } from "../../ui/Button";
import { AthletePick, LinkField } from "../rb/PlayByPlayBar";
import { LABEL } from "../shared/look";
import type { QbPlayByPlayState } from "./useQbPlayByPlay";

const QUIET = "text-[13px] leading-relaxed text-ink-3";
const SMALL = buttonClass("secondary", "sm");
const TEXT_BUTTON = "text-[12px] font-semibold text-ink-3 underline-offset-2 hover:text-ink hover:underline";

interface Props {
  pbp: QbPlayByPlayState;
  queue: QbPbpQueue | null;
  /** A play is being edited: the form is that play's, not the queue's. */
  editing: boolean;
  onStep: (by: 1 | -1) => void;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export default function QbPlayByPlayBar({ pbp, queue, editing, onStep }: Props) {
  const [fixing, setFixing] = useState(false);
  const { status, athlete, his } = pbp;
  const next = queue?.next ?? null;
  const throws = his.filter((p) => p.kind === "throw"), sacks = his.filter((p) => p.kind === "sack").length, runs = his.filter((p) => p.kind === "run").length;
  const listed = throws.filter((p) => !p.noPlay).length;

  return (
    <div className="space-y-2 rounded-[12px] border border-line bg-ground/60 px-3.5 py-3" data-testid="qb-pbp-bar">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className={LABEL}>Play-by-play</span>
        {status === "ready" && athlete && queue && (
          <span className="text-[13px] text-ink-2">
            {athlete.name}{athlete.jersey ? ` #${athlete.jersey}` : ""} · {count(throws.length, "throw", "throws")}
            {sacks > 0 && ` · ${count(sacks, "sack", "sacks")}`}
            {runs > 0 && ` · ${count(runs, "run", "runs")}`}
            {pbp.title && <span className="text-ink-3"> · {pbp.title}</span>}
          </span>
        )}
        <span className="ml-auto flex items-center gap-3">
          {(status === "ready" || status === "pick") && (
            <button type="button" className={TEXT_BUTTON} aria-expanded={fixing} onClick={() => setFixing(!fixing)}>
              {fixing ? "Done" : "Wrong game or player?"}
            </button>
          )}
          {status !== "none" && (
            <button type="button" className={TEXT_BUTTON} aria-pressed={status !== "off"} onClick={() => pbp.setOn(status === "off")}>
              {status === "off" ? "Turn on" : "Turn off"}
            </button>
          )}
        </span>
      </div>

      {status === "off" && <p className={QUIET}>Pre-marks are off for this game.</p>}
      {status === "loading" && <p className={QUIET}>Reading the game&apos;s play-by-play…</p>}
      {status === "none" && (
        <>
          <p className={QUIET}>This game isn&apos;t matched to its play-by-play yet (the Games tab&apos;s context refresh matches it). Or paste its ESPN link, and his throws open already marked.</p>
          <LinkField pbp={pbp} />
        </>
      )}
      {status === "error" && (
        <>
          <p role="alert" className="text-[13px] text-bad">{pbp.error}</p>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={SMALL} onClick={pbp.retry}>Try again</button>
          </div>
          <LinkField pbp={pbp} />
        </>
      )}
      {status === "pick" && (
        <div className="flex flex-wrap items-center gap-2">
          <span className={QUIET}>{pbp.athletes.length === 0 ? "This play-by-play names no passer." : "The play-by-play has no passer by his name. Which one is he?"}</span>
          {pbp.athletes.length > 0 && <AthletePick pbp={pbp} />}
        </div>
      )}

      {status === "ready" && queue && (
        <>
          {queue.total === 0 ? (
            <p className={QUIET}>He has no throw, sack or run in this play-by-play.</p>
          ) : next ? (
            <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] text-ink">
                  <span className="font-semibold">Next play, {queue.number} of {queue.total}:</span> {qbPlayLabel(next)}
                </div>
                <div className="text-[13px] text-ink-2">
                  {editing ? "After this edit" : "Marked"}: {qbMarksLabel(next)}{qbMarks(next).gun ? " · Gun" : ""}
                </div>
              </div>
              <div className="flex gap-1.5">
                <button type="button" className={SMALL} disabled={!queue.prev} onClick={() => onStep(-1)} title="The form is one play ahead of the tape">Back</button>
                <button type="button" className={SMALL} onClick={() => onStep(1)} title="This play isn't on the tape">Skip</button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <p className={`${QUIET} min-w-0 flex-1`}>
                All {queue.total} of his plays in the play-by-play are charted.
                {queue.extra > 0 && ` You have charted ${queue.extra} more than it lists.`}
              </p>
              {queue.prev && <button type="button" className={SMALL} onClick={() => onStep(-1)}>Back</button>}
            </div>
          )}
          {athlete?.boxAttempts != null && athlete.boxAttempts !== listed && (
            <p className={QUIET}>The box score gives him {athlete.boxAttempts} pass attempts; the play-by-play names him on {listed}.</p>
          )}
        </>
      )}

      {fixing && (status === "ready" || status === "pick") && (
        <div className="space-y-2 border-t border-line pt-2">
          {pbp.athletes.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className={QUIET}>He is</span>
              <AthletePick pbp={pbp} />
            </div>
          )}
          <LinkField pbp={pbp} />
        </div>
      )}
    </div>
  );
}
