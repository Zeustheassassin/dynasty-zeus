"use client";
// The line above the RB logger that names the carry the form is marked from (the user, 2026-12-23): its quarter,
// clock, down and distance and yards, so he can see it is the play on his tape, with Skip and Back for when the
// tape and the scorer disagree. Also where the game's play-by-play is turned off, linked, or told who he is.

import { useState } from "react";
import { playLabel, runMarks, runMarksLabel, type PbpQueue } from "../../../lib/scouting/playByPlay";
import { buttonClass } from "../../ui/Button";
import { FIELD_SM, LABEL } from "../shared/look";
import type { PlayByPlayState } from "./usePlayByPlay";

const QUIET = "text-[13px] leading-relaxed text-ink-3";
const SMALL = buttonClass("secondary", "sm");
const TEXT_BUTTON = "text-[12px] font-semibold text-ink-3 underline-offset-2 hover:text-ink hover:underline";

interface Props {
  pbp: PlayByPlayState;
  queue: PbpQueue | null;
  /** The form is on a carry (its marks are the queued run's) or on a route. */
  carryForm: boolean;
  routeForm: boolean;
  /** A play is being edited: the form is that play's, not the queue's. */
  editing: boolean;
  onStep: (by: 1 | -1) => void;
}

// The two pickers are the QB board's too (qb/QbPlayByPlayBar.tsx), so they take only what they use.
export function LinkField({ pbp }: { pbp: Pick<PlayByPlayState, "setLink" | "linked" | "clearLink"> }) {
  const [link, setLink] = useState("");
  const [bad, setBad] = useState(false);
  const use = () => {
    if (pbp.setLink(link)) { setLink(""); setBad(false); }
    else setBad(true);
  };
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="ESPN game link" className={`${FIELD_SM} min-w-[14rem] flex-1`} placeholder="Paste the game's ESPN link"
          value={link} onChange={(e) => { setLink(e.target.value); setBad(false); }}
          onKeyDown={(e) => { if (e.key === "Enter") use(); }} />
        <button type="button" className={SMALL} disabled={!link.trim()} onClick={use}>Use this game</button>
        {pbp.linked && <button type="button" className={TEXT_BUTTON} onClick={pbp.clearLink}>Back to the matched game</button>}
      </div>
      {bad && <p role="alert" className="text-[12px] text-bad">That isn&apos;t an ESPN game link (it ends in gameId/ and a number).</p>}
    </div>
  );
}

interface Pickable { id: string; name: string; jersey: string | null; team: string }
export function AthletePick({ pbp }: { pbp: { athlete: Pickable | null; athletes: readonly Pickable[]; pickAthlete: (id: string) => void } }) {
  return (
    <select aria-label="Which player is he" className={FIELD_SM} value={pbp.athlete?.id ?? ""} onChange={(e) => pbp.pickAthlete(e.target.value)}>
      <option value="">{pbp.athlete ? "Find him by name" : "Pick him…"}</option>
      {pbp.athletes.map((a) => (
        <option key={a.id} value={a.id}>{a.name}{a.jersey ? ` #${a.jersey}` : ""} · {a.team}</option>
      ))}
    </select>
  );
}

export default function PlayByPlayBar({ pbp, queue, carryForm, routeForm, editing, onStep }: Props) {
  const [fixing, setFixing] = useState(false);
  const { status, athlete } = pbp;
  const run = queue?.nextRun ?? null;
  const marks = run ? runMarks(run) : null;
  const listed = pbp.his.filter((p) => p.kind === "run" && !p.noPlay).length;

  return (
    <div className="space-y-2 rounded-[12px] border border-line bg-ground/60 px-3.5 py-3" data-testid="pbp-bar">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className={LABEL}>Play-by-play</span>
        {status === "ready" && athlete && queue && (
          <span className="text-[13px] text-ink-2">
            {athlete.name}{athlete.jersey ? ` #${athlete.jersey}` : ""} · {queue.runTotal} {queue.runTotal === 1 ? "carry" : "carries"}
            {queue.catchTotal > 0 && ` · ${queue.catchTotal} ${queue.catchTotal === 1 ? "catch" : "catches"}`}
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
          <p className={QUIET}>This game isn&apos;t matched to its play-by-play yet (the Games tab&apos;s context refresh matches it). Or paste its ESPN link, and his carries open already marked.</p>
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
          <span className={QUIET}>{pbp.athletes.length === 0 ? "This play-by-play names no ball carrier." : "The play-by-play has no one by his name. Which one is he?"}</span>
          {pbp.athletes.length > 0 && <AthletePick pbp={pbp} />}
        </div>
      )}

      {status === "ready" && queue && (
        <>
          {queue.runTotal === 0 && queue.catchTotal === 0 ? (
            <p className={QUIET}>He has no carry or catch in this play-by-play.</p>
          ) : run && marks ? (
            <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] text-ink">
                  <span className="font-semibold">Next carry, {queue.runNumber} of {queue.runTotal}:</span> {playLabel(run)}
                </div>
                <div className="text-[13px] text-ink-2">
                  {editing ? "After this edit" : carryForm ? "Marked" : "Held for his next carry"}: {runMarksLabel(marks)}{marks.gun ? " · Gun" : ""}
                </div>
              </div>
              <div className="flex gap-1.5">
                <button type="button" className={SMALL} disabled={!queue.prevRun} onClick={() => onStep(-1)} title="The form is one carry ahead of the tape">Back</button>
                <button type="button" className={SMALL} onClick={() => onStep(1)} title="This carry isn't on the tape">Skip</button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <p className={`${QUIET} min-w-0 flex-1`}>
                {queue.runTotal > 0 ? `All ${queue.runTotal} of his carries in the play-by-play are charted.` : "He has no carry in this play-by-play."}
                {queue.extraRuns > 0 && ` You have charted ${queue.extraRuns} more than it lists.`}
              </p>
              {queue.prevRun && <button type="button" className={SMALL} onClick={() => onStep(-1)}>Back</button>}
            </div>
          )}
          {queue.dueCatch && (
            <p className="text-[13px] text-ink-2">
              <span className="font-semibold text-ink">A catch comes first:</span> {playLabel(queue.dueCatch)}.{" "}
              {routeForm && !editing ? "This route starts as Targeted, Caught; change it if this isn't the one." : "Route Run starts as Targeted, Caught."}
            </p>
          )}
          {athlete?.boxCarries != null && athlete.boxCarries !== listed && (
            <p className={QUIET}>The box score gives him {athlete.boxCarries} carries; the play-by-play names him on {listed}.</p>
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
