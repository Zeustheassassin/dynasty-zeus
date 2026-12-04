"use client";
// The Prospect Data sheet's Fill 40s panel: progress while it reads, then
// every change (the ticked ones are saved), each class's sources, and who
// neither source had. State lives in useFortyFill.

import type { FortyChange } from "../../../lib/scouting/fortyFill";
import { buttonClass } from "../../ui/Button";
import { PROJECTED_FROM } from "../../../lib/scouting/fortyFill";
import { STATUS_CLASSES } from "../../../lib/uiTheme";
import type { FortyFillSummary, UseFortyFillReturn } from "./useFortyFill";

const btn = buttonClass("secondary", "sm");

function ChangeRow({ c, on, onToggle }: { c: FortyChange; on: boolean; onToggle: () => void }) {
  const to = c.kind === "combine"
    ? `${c.time.toFixed(2)} combine${c.weight != null ? ` at ${c.weight} lb` : ""}`
    : `~${c.time.toFixed(2)} projected`;
  return (
    <li>
      <label className="flex cursor-pointer items-start gap-2.5 rounded-[7px] px-2 py-1.5 hover:bg-raised">
        <input type="checkbox" checked={on} onChange={onToggle} className="mt-0.5 size-4 accent-gold" />
        <span className="min-w-0 flex-1">
          <span className="font-semibold text-ink">{c.name}</span>{" "}
          <span className="text-ink-3">{c.from}</span>
          <span className="text-ink-3" aria-hidden="true"> → </span>
          <span className="sr-only"> to </span>
          <span className={c.kind === "combine" ? "text-ink" : "text-ink-2"}>{to}</span>
          <span className={`ml-1.5 rounded border px-1 text-[12px] font-semibold ${c.kind === "combine" ? STATUS_CLASSES.good : "border-line-strong text-ink-3"}`}>
            {c.kind === "combine" ? "official" : PROJECTED_FROM}
          </span>
          {c.note && (
            <span className={`ml-1.5 rounded border px-1 text-[12px] font-semibold ${STATUS_CLASSES.warning}`} title="Unticked: check before saving">
              {c.note}
            </span>
          )}
        </span>
      </label>
    </li>
  );
}

function Sources({ s }: { s: FortyFillSummary }) {
  return (
    <div className="space-y-1 text-ink-2">
      {s.years.map((y) => (
        <p key={y.year}>
          <span className="text-ink-2">{y.year}:</span>{" "}
          {y.combineError
            ? <span className="text-bad">combine not read ({y.combineError})</span>
            : y.combine == null ? "the combine isn't out yet (it's in the data by early March of the draft year)" : `combine ${y.combine} matched`}
          {" · "}
          {y.projectedError
            ? <span className="text-bad">{PROJECTED_FROM} not read ({y.projectedError})</span>
            : `${PROJECTED_FROM} ${y.projected} matched`}
        </p>
      ))}
      {s.notFound.length > 0 && (
        <details>
          <summary className="cursor-pointer text-ink-2">
            No 40 from either source ({s.notFound.length}): {PROJECTED_FROM} projects only the players it ranks, and the combine
            has only the invitees who ran. A name spelled differently lands here too. Type a pro-day time in Edit Bio.
          </summary>
          <p className="mt-1 pl-3">{s.notFound.map((p) => `${p.name} (${p.year})`).join(", ")}</p>
        </details>
      )}
      <p className="text-ink-3">
        Official combine times count in the RB speed floor until the class is drafted. Projected times only show (greyed, with ~) until a real 40 is in.
      </p>
    </div>
  );
}

export default function FortyFillPanel({ fill }: { fill: UseFortyFillReturn }) {
  const { phase, progress, changes, selected, summary, error } = fill;
  if (phase === "idle" && !error) return null;

  return (
    <section aria-label="Fill 40s" className="space-y-2.5 border-t border-line bg-ground/60 px-4 py-4 text-[13px] text-ink-2">
      {error && <p className="text-bad" role="alert">{error}</p>}

      {(phase === "reading" || phase === "saving") && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-ink-2" aria-live="polite">
            {phase === "saving" ? "Saving…" : `Reading 40s${progress ? ` for ${progress}` : ""}…`}
          </span>
          {phase === "reading" && <button onClick={fill.cancel} className={btn}>Stop</button>}
        </div>
      )}

      {phase === "review" && summary && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-ink">
              {changes.length > 0
                ? `${changes.length} change${changes.length === 1 ? "" : "s"}. Ticked ones are saved.`
                : "Nothing new: every 40 the sources have is already on file."}
            </span>
            {changes.length > 1 && (
              <>
                <button onClick={() => fill.setAll(true)} className={btn}>Tick all</button>
                <button onClick={() => fill.setAll(false)} className={btn}>Untick all</button>
              </>
            )}
          </div>
          {changes.length > 0 && (
            <ul className="max-h-80 overflow-y-auto rounded-[9px] border border-line bg-card p-1">
              {changes.map((c) => (
                <ChangeRow key={c.key} c={c} on={selected.has(c.key)} onToggle={() => fill.toggle(c.key)} />
              ))}
            </ul>
          )}
          <Sources s={summary} />
          <div className="flex flex-wrap gap-2">
            {changes.length > 0 && (
              <button
                onClick={fill.apply}
                disabled={selected.size === 0}
                className={buttonClass("primary", "sm")}
              >
                Save {selected.size} change{selected.size === 1 ? "" : "s"}
              </button>
            )}
            <button onClick={fill.close} className={btn}>{changes.length > 0 ? "Cancel" : "Close"}</button>
          </div>
        </>
      )}

      {phase === "done" && summary && (
        <>
          <p className="font-semibold text-ink">Saved {summary.saved} change{summary.saved === 1 ? "" : "s"}.</p>
          <button onClick={fill.close} className={btn}>Close</button>
        </>
      )}

      {phase === "idle" && error && <button onClick={fill.close} className={btn}>Dismiss</button>}
    </section>
  );
}
