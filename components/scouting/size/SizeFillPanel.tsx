"use client";
// The Prospect Data sheet's Measured sizes panel (migration 108): the two
// ways in (the combine from nflverse, or a pasted list), progress, then every
// change (the ticked ones are saved) and what didn't land. A pasted line that
// names its own source and day is read as that; the Source and Date here are
// only for the lines that don't, and the date can stay blank. A pasted combine
// or pro-day line can carry his 40 too, as its own change. State lives in
// useSizeFill; the rules in measuredSize.ts.

import { useMemo, useState } from "react";
import {
  PASTE_SOURCES, missingOfficial, missingOfficialText, sizeSourceInfo, type SizeChange, type SizeProspect,
} from "../../../lib/scouting/measuredSize";
import type { SizeSource } from "../../../lib/types";
import { STATUS_CLASSES } from "../../../lib/uiTheme";
import { buttonClass } from "../../ui/Button";
import { FIELD_SM } from "../shared/look";
import type { SizeFillSummary, UseSizeFillReturn } from "./useSizeFill";

const btn = buttonClass("secondary", "sm");
const go = buttonClass("secondary", "sm");

function ChangeRow({ c, on, onToggle }: { c: SizeChange; on: boolean; onToggle: () => void }) {
  const info = sizeSourceInfo(c.source);
  return (
    <li>
      <label className="flex cursor-pointer items-start gap-2.5 rounded-[7px] px-2 py-1.5 hover:bg-raised">
        <input type="checkbox" checked={on} onChange={onToggle} className="mt-0.5 size-4 accent-gold" />
        <span className="min-w-0 flex-1">
          <span className="font-semibold text-ink">{c.name}</span>{" "}
          <span className="text-ink-3">{c.position}</span>{" "}
          <span className="text-ink-3">{c.from}</span>
          <span className="text-ink-3" aria-hidden="true"> → </span>
          <span className="sr-only"> to </span>
          <span className="text-ink">{c.to}</span>
          <span className={`ml-1.5 rounded border px-1 text-[12px] font-semibold ${STATUS_CLASSES.good}`}>{info?.label ?? c.source}</span>
          {c.note && (
            <span className={`ml-1.5 rounded border px-1 text-[12px] font-semibold ${STATUS_CLASSES.warning}`} title="Check before saving">
              {c.note}
            </span>
          )}
        </span>
      </label>
    </li>
  );
}

function Lines({ label, lines }: { label: string; lines: readonly string[] }) {
  if (lines.length === 0) return null;
  return (
    <details>
      <summary className="cursor-pointer text-ink-2">{label} ({lines.length})</summary>
      <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto pl-3 font-mono text-[12px]">
        {lines.map((l, i) => <li key={i}>{l}</li>)}
      </ul>
    </details>
  );
}

function Summary({ s }: { s: SizeFillSummary }) {
  return (
    <div className="space-y-1 text-ink-2">
      {s.years?.map((y) => (
        <p key={y.year}>
          <span className="text-ink-2">{y.year}:</span>{" "}
          {y.matched == null ? "the combine isn't out yet (it's in the data by early March of the draft year)" : `combine ${y.matched} matched`}
        </p>
      ))}
      {s.pasted && (
        <p>
          {s.pasted.sized} line{s.pasted.sized === 1 ? "" : "s"} with a size or a 40 read. A line that names its own source or date is read as that;
          one that names no source as {sizeSourceInfo(s.pasted.source)?.label}
          {s.pasted.source === "combine" ? "" : s.pasted.measuredOn ? `, ${s.pasted.measuredOn}` : ", dated about when it is held in his class year"}.
        </p>
      )}
      {s.unchanged > 0 && <p>{s.unchanged} already on file with these numbers.</p>}
      {s.notFound && s.notFound.length > 0 && (
        <details>
          <summary className="cursor-pointer text-ink-2">
            Not in the combine data ({s.notFound.length}): not invited, or a name spelled differently. Paste those with the source set to Combine.
          </summary>
          <p className="mt-1 pl-3">{s.notFound.map((n) => `${n.name} (${n.position}, ${n.year})`).join(", ")}</p>
        </details>
      )}
      {s.kept.length > 0 && (
        <details>
          <summary className="cursor-pointer text-ink-2">Kept as they are ({s.kept.length}): the combine, then the latest measurement, outrank the rest</summary>
          <ul className="mt-1 space-y-0.5 pl-3">
            {s.kept.map((k, i) => <li key={`${k.id}.${i}`}><span className="text-ink-2">{k.name}</span>: {k.why}</li>)}
          </ul>
        </details>
      )}
      {s.pasted && (
        <>
          {s.pasted.repeated.length > 0 && (
            <p><span className="text-ink-2">On more than one line, left out:</span> {s.pasted.repeated.map((r) => r.name).join(", ")}</p>
          )}
          <Lines label="Lines that fit two of your prospects, left out" lines={s.pasted.ambiguous} />
          <Lines label="Lines with no date, for a prospect with no draft class: give a date and read again" lines={s.pasted.undated} />
          <Lines label="Lines that matched no one in the classes shown (a skill player, or no position given): check the spelling" lines={s.pasted.unmatched} />
        </>
      )}
      <p className="text-ink-3">
        A measured size replaces the listed one in every score (frame, light-inside, role-fit size, Speed Score without a weigh-in), and Fill from PFF leaves it alone.
        The listed size is kept; the chip after the weight puts it back.
      </p>
    </div>
  );
}

export default function SizeFillPanel({ fill, pool, classes }: {
  fill: UseSizeFillReturn;
  /** Every QB / RB / WR / TE in the classes shown. */
  pool: readonly SizeProspect[];
  /** "2027" or "2026–2029", for the labels. */
  classes: string;
}) {
  const { phase, progress, changes, selected, summary, error } = fill;
  const [text, setText] = useState("");
  const [source, setSource] = useState<SizeSource>("senior_bowl");
  // Blank = each undated line is dated about when its event is held, in his class year.
  const [measuredOn, setMeasuredOn] = useState("");
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const missing = useMemo(() => missingOfficial(pool), [pool]);
  const request = useMemo(() => missingOfficialText(missing), [missing]);
  if (phase === "idle" && !error) return null;
  const copyRequest = async () => {
    try {
      await navigator.clipboard.writeText(request);
      setCopied("yes");
    } catch {
      // The clipboard was refused: the list is in the box below to copy by hand.
      setCopied("no");
    }
  };

  return (
    <section aria-label="Measured sizes" className="space-y-2.5 border-t border-line bg-ground/60 px-4 py-4 text-[13px] text-ink-2">
      {error && <p className="text-bad" role="alert">{error}</p>}

      {phase === "choose" && (
        <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <p className="font-semibold text-ink">The combine</p>
            <p className="text-ink-2">
              Heights (whole inches) and weights from nflverse&apos;s combine data, for every QB, RB, WR and TE in the {classes} class{classes.includes("–") ? "es" : ""} ({pool.length} prospects).
              In the data by early March of the draft year.
            </p>
            <button onClick={() => fill.readCombine(pool)} disabled={pool.length === 0} className={go}>Read the combine</button>
          </div>
          <div className="space-y-1.5">
            <p className="font-semibold text-ink">Paste a list</p>
            <p className="text-ink-2">
              A line that names where it is from (combine, pro day, Senior Bowl, Shrine Bowl, Hula Bowl …) and its date is read as that, so a list from many places needs nothing picked here.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-ink-3">Only for lines that don&apos;t say:</span>
              <label className="flex items-center gap-2 text-ink-2">
                Source
                <select value={source} onChange={(e) => setSource(e.target.value as SizeSource)}
                  className={FIELD_SM}>
                  {PASTE_SOURCES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
              </label>
              {source === "combine" ? (
                <span className="text-ink-3">The combine outranks every other measurement, whenever it was.</span>
              ) : (
                <label className="flex items-center gap-2 text-ink-2">
                  Date (optional)
                  <input type="date" value={measuredOn} onChange={(e) => setMeasuredOn(e.target.value)}
                    className={FIELD_SM} />
                </label>
              )}
            </div>
            {source !== "combine" && (
              <p className="text-ink-3">
                {measuredOn
                  ? `The date goes on undated ${sizeSourceInfo(source)?.label} lines. An undated line from anywhere else is dated about when that event is held in his class year.`
                  : "With no date here, an undated line is dated about when its event is held in his class year (pro days mid-March, the Senior Bowl late January), and the review line says so."}
              </p>
            )}
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} aria-label="Pasted measurements"
              placeholder={"One player per line: name, height, weight (any order, extra columns are fine)\nJordan Doe  RB  Florida  6003  228\nC.J. Roe, WR, Georgia, 5'11 1/4\", 197 lbs, 4.45"}
              className="w-full rounded-[9px] border border-line-strong bg-ground px-3 py-2 font-mono text-[12px] text-ink placeholder:text-ink-3 focus:border-ink-3 focus:outline-none" />
            <p className="text-ink-3">Heights as 6003, 6&apos;0 3/8&quot;, 6-0 3/8 or 72.375; matched by name across every position in the {classes} class{classes.includes("–") ? "es" : ""}.</p>
            <p className="text-ink-3">
              A 40 on a combine or pro-day line is read too, as its own change: from the 40 column when you paste a table with its header row, else the first time from 4.10 to 5.99
              on the line (check that a shuttle isn&apos;t read for a player who didn&apos;t run). A line with only a name and a 40 works.
              A pro day is hand-timed: it is saved as run, and the scores add 0.05. It never replaces a combine time.
            </p>
            <button onClick={() => fill.readPaste(pool, text, source, measuredOn || null)} disabled={!text.trim() || pool.length === 0} className={go}>
              Read the list
            </button>
          </div>
          <div className="space-y-1.5 md:col-span-2">
            <p className="font-semibold text-ink">Who is missing official numbers</p>
            <p className="text-ink-2">
              {missing.length === 0
                ? `Every prospect in the ${classes} class${classes.includes("–") ? "es" : ""} has a measured size and a timed 40.`
                : `${missing.length} of ${pool.length} in the ${classes} class${classes.includes("–") ? "es" : ""}: ${missing.filter((m) => m.size).length} with no measured size (theirs is a listed one), `
                  + `${missing.filter((m) => m.forty).length} with no timed 40 (a projected one doesn't count).`}
            </p>
            {missing.length > 0 && (
              <>
                <p className="text-ink-3">
                  The list is worded as a request for a search or AI tool: it asks for one line a player, in the order the paste above reads, with the source and a link.
                  It takes a size from the combine, a pro day or an all-star game (Senior Bowl, Shrine Bowl, Hula Bowl and the like) and a 40 from the combine or a pro day.
                  Paste the answer above. A line that names its source (and its date) is saved as that: a measured size and a timed 40, never a listed or projected one.
                  A player can have two lines, one an event (his size from an all-star game, his 40 from his pro day).
                  Check each number against its link before saving: a tool can make one up, and every change is listed for you to tick first.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button onClick={copyRequest} className={go}>Copy the list ({missing.length})</button>
                  {copied === "yes" && <span className="text-ink-2" role="status">Copied.</span>}
                  {copied === "no" && <span className="text-ink-2" role="status">Couldn&apos;t reach the clipboard: copy it from the box below.</span>}
                </div>
                <details open={copied === "no" || undefined}>
                  <summary className="cursor-pointer text-ink-2">Show the list</summary>
                  <textarea readOnly value={request} rows={8} aria-label="The request to copy" onFocus={(e) => e.currentTarget.select()}
                    className="mt-1 w-full rounded-[9px] border border-line-strong bg-ground px-3 py-2 font-mono text-[12px] text-ink focus:border-ink-3 focus:outline-none" />
                </details>
              </>
            )}
          </div>
          <div className="md:col-span-2"><button onClick={fill.close} className={btn}>Close</button></div>
        </div>
      )}

      {(phase === "reading" || phase === "saving") && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-ink-2" aria-live="polite">
            {phase === "saving" ? "Saving…" : `Reading the combine${progress ? ` for ${progress}` : ""}…`}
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
                : "Nothing to change."}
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
              {changes.map((c) => <ChangeRow key={c.key} c={c} on={selected.has(c.key)} onToggle={() => fill.toggle(c.key)} />)}
            </ul>
          )}
          <Summary s={summary} />
          <div className="flex flex-wrap gap-2">
            {changes.length > 0 && (
              <button onClick={fill.apply} disabled={selected.size === 0} className={buttonClass("primary", "sm")}>
                Save {selected.size} change{selected.size === 1 ? "" : "s"}
              </button>
            )}
            <button onClick={fill.open} className={btn}>Back</button>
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
