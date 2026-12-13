"use client";
// ============================================================
// An offer, three years out (stage W8 of the 2026-12-12 competitor sweep;
// the user's answer: "the year split on an offer"). Where each team would
// stand in each of the three seasons once the trade is made: its rank in the
// league, its stand (a title shot, chasing, in the mix, out), its title odds
// and its margin to the title bar, before → after, and its window. Every
// number is lib/helpers/valueEngine/offerYears.ts (W6): the League page's
// Three years out table with the two teams' lineups moved by the trade's
// change, every other team held, and every rank and title share read again.
//   OfferYearsBlock  the Calculator's read (both teams, every season)
//   OfferRankRow     one line for a Finder card: the user's rank by season
//                    and the window, when the trade moves them
// ============================================================
import { ordinal } from "../../lib/helpers";
import { STAND_LABEL, marginText, windowShort, type TeamThreeYears, type YearRead, type YearStand } from "../../lib/helpers/direction/threeYears";
import type { OfferSideYears, OfferYears } from "../../lib/helpers/valueEngine/offerYears";

const pct = (x: number): string => (x >= 99.5 ? "99%+" : x > 0 && x < 1 ? "<1%" : `${Math.round(x)}%`);
const STAND_RANK: Readonly<Record<YearStand, number>> = { shot: 3, chasing: 2, mix: 1, out: 0 };
const STAND_TONE: Readonly<Record<YearStand, string>> = { shot: "text-emerald-400", chasing: "text-amber-300", mix: "text-slate-200", out: "text-slate-500" };
/** Better (green), worse (red) or the same (plain). */
const moveTone = (better: boolean, worse: boolean): string => (better ? "text-emerald-400" : worse ? "text-red-400" : "text-slate-300");

/** A window moved by the trade: "2027–28 → 2026–28"; one value when it holds. */
export function windowMove(before: TeamThreeYears, after: TeamThreeYears): { text: string; moved: boolean; better: boolean; worse: boolean } {
  const b = windowShort(before.window), a = windowShort(after.window);
  const nb = before.window.seasons.length, na = after.window.seasons.length;
  const firstB = before.window.seasons[0] ?? Infinity, firstA = after.window.seasons[0] ?? Infinity;
  const better = na > nb || (na === nb && firstA < firstB);
  const worse = na < nb || (na === nb && firstA > firstB);
  return { text: a === b ? a : `${b} → ${a}`, moved: a !== b, better, worse };
}

function SeasonMove({ b, a, n }: { b: YearRead; a: YearRead; n: number }) {
  const rankTone = moveTone(a.rank < b.rank, a.rank > b.rank);
  const standTone = STAND_RANK[a.stand] > STAND_RANK[b.stand] ? "text-emerald-400" : STAND_RANK[a.stand] < STAND_RANK[b.stand] ? "text-red-400" : STAND_TONE[a.stand];
  const titleDelta = a.title - b.title;
  const mb = marginText(b.margin), ma = marginText(a.margin);
  const detail = [
    `Lineup ${b.strength.toFixed(1)} → ${a.strength.toFixed(1)} points a week (the bench counted, picks at their projected slots)`,
    `${ordinal(b.rank)} → ${ordinal(a.rank)} of ${n}`,
    `Title ${pct(b.title)} → ${pct(a.title)} (${a.titleSource === "sim" ? "the Simulator's before, the title guide's after" : "projected"}); the favorite ${pct(a.favoriteTitle)} after`,
    mb != null && ma != null ? `${mb} → ${ma} points a week to the title bar` : null,
  ].filter(Boolean).join("\n");
  return (
    <span className="inline-flex flex-col gap-0.5 leading-tight" title={detail}>
      <span className="tabular-nums">
        {a.rank === b.rank ? <span className="text-slate-200">{ordinal(a.rank)}</span> : <><span className="text-slate-400">{ordinal(b.rank)} → </span><span className={`font-semibold ${rankTone}`}>{ordinal(a.rank)}</span></>}
      </span>
      <span className="text-[11px]">
        {a.stand === b.stand ? <span className={STAND_TONE[a.stand]}>{STAND_LABEL[a.stand]}</span> : <><span className="text-slate-400">{STAND_LABEL[b.stand]} → </span><span className={`font-semibold ${standTone}`}>{STAND_LABEL[a.stand]}</span></>}
      </span>
      <span className="text-[11px] tabular-nums text-slate-400">
        {pct(b.title)} → <span className={moveTone(titleDelta >= 0.5, titleDelta <= -0.5)}>{pct(a.title)}</span>
        {ma != null && <> · <span className={a.margin! >= 0 ? "text-emerald-400/90" : ""}>{ma}</span></>}
      </span>
    </span>
  );
}

function WindowCell({ side }: { side: OfferSideYears }) {
  const w = windowMove(side.before, side.after);
  return (
    <span className="text-xs" title={w.moved ? `Before: ${side.before.window.text}\nAfter: ${side.after.window.text}` : side.after.window.text}>
      <span className={w.moved ? `font-semibold ${moveTone(w.better, w.worse)}` : "text-slate-300"}>{w.text}</span>
    </span>
  );
}

/** The Calculator's read: each season a row, both teams side by side, before → after (narrow enough for its column). */
export function OfferYearsBlock({ years, oppName, inSeason }: { years: OfferYears; oppName: string; inSeason: boolean }) {
  const sides = [years.a, years.b] as const;
  return (
    <div className="mt-4 rounded-lg border border-slate-700 bg-slate-900/60 p-3">
      <h4 className="text-sm font-semibold text-slate-100">Three years out, before → after</h4>
      <p className="mt-0.5 mb-2 text-[12px] text-slate-400">
        Each team&apos;s rank, stand, title odds and margin to the title bar (+ over, − short) once the trade is made, every other team held: the League
        page&apos;s Three years out table with this trade laid over it. Hold on a cell for the lineup.
      </p>
      <table className="w-full table-fixed text-[12px]">
        <thead>
          <tr className="text-slate-500">
            <th scope="col" className="w-[4.5rem] pb-1 text-left font-normal">Season</th>
            <th scope="col" className="pb-1 text-left font-normal">You</th>
            <th scope="col" className="truncate pb-1 text-left font-normal">{oppName}</th>
          </tr>
        </thead>
        <tbody>
          {years.seasons.map((season, k) => (
            <tr key={season} className="border-t border-slate-800 align-top">
              <th scope="row" className="py-1.5 pr-2 text-left text-xs font-normal text-slate-300">{k === 0 && inSeason ? `${season} (rest)` : season}</th>
              {sides.map((side) => (
                <td key={side.rosterId} className="py-1.5 pr-2"><SeasonMove b={side.before.years[k]} a={side.after.years[k]} n={side.after.n} /></td>
              ))}
            </tr>
          ))}
          <tr className="border-t border-slate-800 align-top">
            <th scope="row" className="py-1.5 pr-2 text-left text-xs font-normal text-slate-300" title="The seasons in title contention (a title shot or chasing the favorite).">Window</th>
            {sides.map((side) => <td key={side.rosterId} className="py-1.5 pr-2"><WindowCell side={side} /></td>)}
          </tr>
        </tbody>
      </table>
      <p className="mt-2 text-[12px] text-slate-400">Your window after: <span className="text-slate-200">{years.a.after.window.text}</span></p>
    </div>
  );
}

/**
 * One row of a Finder card's lineup table: the user's rank in each season, before → after, the stand on hover; and
 * the window under it when the trade moves it. Null when the trade moves neither (nothing to say).
 */
export function OfferRankRow({ side }: { side: OfferSideYears }) {
  const moved = side.after.years.some((a, k) => a.rank !== side.before.years[k].rank || a.stand !== side.before.years[k].stand);
  if (!moved) return null;
  return (
    <tr>
      <th scope="row" className="py-0.5 pr-2 text-left font-normal text-slate-400" title="Your lineup's rank in the league that season, before → after the trade (the League page's Three years out table).">Your rank</th>
      {side.after.years.map((a, k) => {
        const b = side.before.years[k];
        const title = `${a.season}: ${ordinal(b.rank)} → ${ordinal(a.rank)} of ${side.after.n}; ${STAND_LABEL[b.stand]}${a.stand !== b.stand ? ` → ${STAND_LABEL[a.stand]}` : ""}; title ${pct(b.title)} → ${pct(a.title)}`;
        const standMoved = a.stand !== b.stand;
        return (
          <td key={a.season} className="py-0.5 text-right tabular-nums" title={title}>
            {a.rank === b.rank
              ? <span className="text-slate-300">{ordinal(a.rank)}</span>
              : <><span className="text-slate-500">{ordinal(b.rank)}→</span><span className={moveTone(a.rank < b.rank, a.rank > b.rank)}>{ordinal(a.rank)}</span></>}
            {standMoved && <span className={`ml-0.5 ${STAND_RANK[a.stand] > STAND_RANK[b.stand] ? "text-emerald-400" : "text-red-400"}`} aria-label={STAND_LABEL[a.stand]}>{STAND_RANK[a.stand] > STAND_RANK[b.stand] ? "▲" : "▼"}</span>}
          </td>
        );
      })}
    </tr>
  );
}
