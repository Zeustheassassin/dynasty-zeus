"use client";

import { Fragment, useState } from "react";
import { hubHeaderFocus, type HubHeaderCounts, type HubHeaderYear } from "@/lib/scouting/hubHeaderCounts";

// The colour key, in the order each cell lists its numbers
// (Prospects · Full · Partial · Logged · Games · Snaps).
// Six colours a reader can tell apart (R16: "Games" was violet, which the site's palette had turned the same
// near-white as "Prospects"; Scouting keeps its own hues for exactly this).
const HEADER_KEY = [
  { label: "Prospects", cls: "text-ink", hint: "Prospects in the class" },
  { label: "Full", cls: "text-good", hint: "Fully Charted (the Big Board's full sample)" },
  { label: "Partial", cls: "text-gold", hint: "Partial Chart with at least one hand-charted snap" },
  { label: "Logged", cls: "text-bad", hint: "Partial Chart with logged games but no charted snap yet" },
  { label: "Games", cls: "text-hue-violet", hint: "Games with at least one charted play" },
  { label: "Snaps", cls: "text-ink-3", hint: "Charted snaps" },
] as const;

/** Grid columns per position in the full grid: its label, the six numbers, and a dot between each pair. */
const HEADER_GROUP_COLS = 1 + HEADER_KEY.length * 2 - 1;

/** One cell spelled out, for its tooltip and screen readers. */
function cellTitle(year: number | string, r: HubHeaderCounts): string {
  const games = r.games == null ? "charted games unknown" : `${r.games.toLocaleString()} charted games`;
  return `${year} ${r.pos}: ${r.prospects} prospects · ${r.full} fully charted · ${r.partial} partial · `
    + `${r.logged} logged only · ${games} · ${r.snaps.toLocaleString()} charted snaps`;
}

const values = (r: HubHeaderCounts) => [r.prospects, r.full, r.partial, r.logged, r.games, r.snaps];
const num = (v: number | null) => (v == null ? "—" : v.toLocaleString());

/**
 * "Charting by class": the charting counts per class and position. It follows what the tab in view has picked
 * (the class, and the position on the Prospects list or the Big Board): one class or one position is a table of
 * four-ish lines in a larger type, both is that one cell as six big numbers, and nothing picked is the whole grid.
 * "Every class" opens the whole grid from a focused view, the picked cells lit and the rest dimmed.
 */
export default function ClassCountsPanel({ id, breakdown, year, pos }: {
  id: string;
  breakdown: readonly HubHeaderYear[];
  /** The class picked; null for every class. */
  year: number | null;
  /** The position picked; null for every position. */
  pos: string | null;
}) {
  const [showAll, setShowAll] = useState(false);
  const focus = hubHeaderFocus(breakdown, year, pos);
  const focused = focus.kind !== "all";
  const whole = !focused || showAll;

  return (
    <section id={id} aria-label="Charting by class" className="mt-4 rounded-[14px] border border-line bg-card px-4 py-3">
      <div className="mb-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {focused && <h2 className="text-[13px] font-semibold text-ink">{focus.title}</h2>}
        {whole && (
          <div className="flex flex-wrap gap-x-1.5 text-[12px] font-medium">
            {HEADER_KEY.map((k, i) => (
              <span key={k.label} title={k.hint}>
                {i > 0 && <span className="mr-1.5 text-ink-3">·</span>}
                <span className={k.cls}>{k.label}</span>
              </span>
            ))}
          </div>
        )}
        {focused && (
          <button
            type="button"
            aria-pressed={showAll}
            onClick={() => setShowAll((v) => !v)}
            className="ml-auto text-[12px] font-medium text-ink-3 underline-offset-2 hover:text-ink hover:underline"
          >
            {showAll ? `Just ${focus.title}` : "Every class"}
          </button>
        )}
      </div>

      {whole && <WholeGrid breakdown={breakdown} year={focused ? year : null} pos={focused ? pos : null} />}

      {!whole && focus.kind === "rows" && (
        // One line per position (a class picked) or per class (a position picked), each number under its name.
        <div className="relative overflow-x-auto">
          <table className="w-max min-w-full border-collapse tabular-nums">
            <caption className="sr-only">{focus.title}: charting counts by {focus.by}</caption>
            <thead>
              <tr className="text-[12px] font-medium">
                <th scope="col" className="pb-1 pr-6 text-left font-medium text-ink-3">{focus.by === "position" ? "Pos" : "Class"}</th>
                {HEADER_KEY.map((k) => (
                  <th key={k.label} scope="col" title={k.hint} className={`px-3 pb-1 text-right font-medium sm:px-5 ${k.cls}`}>{k.label}</th>
                ))}
              </tr>
            </thead>
            <tbody className="text-[16px] leading-snug sm:text-[19px]">
              {focus.rows.map(({ label, counts }) => {
                const title = cellTitle(focus.by === "position" ? (year ?? "") : label, counts);
                return (
                  <tr key={label} title={title}>
                    <th scope="row" className="pr-6 text-left font-semibold text-ink">{label}</th>
                    {values(counts).map((v, i) => (
                      <td key={HEADER_KEY[i].label} className={`px-3 text-right sm:px-5 ${HEADER_KEY[i].cls}`}>{num(v)}</td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {!whole && focus.kind === "one" && (
        // One class at one position: six big numbers, each with its name under it.
        <dl className="grid grid-cols-3 gap-x-4 gap-y-3 sm:grid-cols-6" title={cellTitle(year ?? "", focus.counts)}>
          {values(focus.counts).map((v, i) => (
            <div key={HEADER_KEY[i].label} className="flex flex-col-reverse">
              <dt className="mt-1 text-[12px] font-medium text-ink-3" title={HEADER_KEY[i].hint}>{HEADER_KEY[i].label}</dt>
              <dd className={`text-[28px] font-semibold leading-none tabular-nums sm:text-[36px] ${HEADER_KEY[i].cls}`}>{num(v)}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

/** Every class by every position, bare numbers in the key's colours; the cells outside a pick dimmed. Wider than a
 *  phone: it scrolls sideways there (as the tab bar does) instead of widening the page. */
function WholeGrid({ breakdown, year, pos }: { breakdown: readonly HubHeaderYear[]; year: number | null; pos: string | null }) {
  const positions = breakdown[0]?.positions.length ?? 0;
  const dim = (y: number, p: string | null) => (year != null && y !== year) || (pos != null && p != null && p !== pos);
  return (
    // relative: the cells' screen-reader labels are positioned absolutely, and would otherwise escape this box's
    // sideways scroll and widen a phone's page.
    <div className="relative overflow-x-auto">
      {/* Every number in its own column, so each one lines up down the classes: the year, then per position (every
          class lists all four, zeros included) its label and the six numbers with a dot column between each pair. */}
      <div
        className="grid w-max items-baseline gap-y-0.5 text-[12px] tabular-nums"
        style={{ gridTemplateColumns: `repeat(${1 + positions * HEADER_GROUP_COLS}, auto)` }}
      >
        {breakdown.map(({ year: y, positions: cells }) => (
          <Fragment key={y}>
            <span className={`text-left font-semibold text-ink ${dim(y, null) ? "opacity-35" : ""}`}>{y}</span>
            {cells.map((r) => {
              const title = cellTitle(y, r);
              const faded = dim(y, r.pos) ? "opacity-35" : "";
              return (
                <Fragment key={r.pos}>
                  <span className={`pl-6 pr-1.5 text-left font-medium text-ink-2 ${faded}`} title={title}>
                    <span className="sr-only">{title}</span>
                    <span aria-hidden="true">{r.pos}:</span>
                  </span>
                  {values(r).map((v, i) => (
                    <Fragment key={HEADER_KEY[i].label}>
                      {i > 0 && <span aria-hidden="true" title={title} className={`px-1 text-ink-3 ${faded}`}>·</span>}
                      <span aria-hidden="true" title={title} className={`text-right ${HEADER_KEY[i].cls} ${faded}`}>
                        {num(v)}
                      </span>
                    </Fragment>
                  ))}
                </Fragment>
              );
            })}
          </Fragment>
        ))}
      </div>
    </div>
  );
}
