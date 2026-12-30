// The pieces every position's shared player page is laid out with (/player/{token}; the user's approved mock-ups,
// 2026-12-07): a card, a chart's key, a rate table (one row per split, with the count, share, hits, rate and
// percentile) and a grid (rows against columns, a rate over its count in every box). Every rate carries its count.
import type { ReactNode } from "react";
import { tierOfPctile, type SharedCount } from "../../lib/scouting/sharedPlayer";
import type { RadarTier } from "../../lib/scouting/radarTier";
import { formatRate } from "../scouting/shared/chartChip";
import { BLURB, CARD } from "../scouting/shared/look";

export const DOT: Record<RadarTier, string> = { top: "bg-good", mid: "bg-gold", bot: "bg-bad", none: "bg-slate-500" };
const CELL: Record<RadarTier, string> = { top: "bg-good/20", mid: "bg-gold/20", bot: "bg-bad/20", none: "bg-raised" };
export const TEXT: Record<RadarTier, string> = { top: "text-good", mid: "text-gold", bot: "text-bad", none: "text-ink-3" };

/** 1st, 2nd, 3rd, 4th, 11th ... (overviewStats.ts has the app's; the public page stays clear of the scoring code). */
export function ordinal(n: number): string {
  const t = n % 100;
  if (t >= 11 && t <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

/** "1 route", "52 routes"; "1 carry", "74 carries". */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const share = (n: number, of: number) => formatRate(n, n > 0 ? of : 0);

export function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <div className="font-display text-[32px] font-bold leading-none text-ink">{value}</div>
      <div className="mt-1 text-[12px] text-ink-3">{label}</div>
    </div>
  );
}

export function Card({ title, note, children, className = "" }: { title: string; note: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={`${CARD} min-w-0 px-3 py-4 sm:px-5 sm:py-5 ${className}`}>
      <h2 className="font-display text-[24px] font-bold uppercase leading-none tracking-[.04em] text-ink">{title}</h2>
      <p className={`mt-1.5 ${BLURB}`}>{note}</p>
      {children}
    </section>
  );
}

/** A line of small print under a card's table. */
export function Note({ children }: { children: ReactNode }) {
  return <p className={`mt-3 ${BLURB}`}>{children}</p>;
}

function KeyItem({ swatch, children }: { swatch: ReactNode; children: ReactNode }) {
  return <li className="flex items-center gap-2">{swatch}{children}</li>;
}
const dot = (t: RadarTier) => <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-full ${DOT[t]}`} />;

/** Under a chart coloured by thirds: `pos` is "WR", `thin` what a grey label means ("Under 3 routes"). */
export function ThirdsKey({ pos, thin }: { pos: string; thin: string }) {
  return (
    <ul className="mt-3 flex flex-wrap justify-center gap-x-5 gap-y-2 text-[13px] text-ink-2">
      <KeyItem swatch={dot("top")}>Top third of charted {pos}s</KeyItem>
      <KeyItem swatch={dot("mid")}>Middle third</KeyItem>
      <KeyItem swatch={dot("bot")}>Bottom third</KeyItem>
      <KeyItem swatch={dot("none")}>{thin}</KeyItem>
    </ul>
  );
}

/** Under a share chart: `most` is "Runs it more than most WRs". */
export function ShareKey({ most }: { most: string }) {
  return (
    <ul className="mt-3 flex flex-wrap justify-center gap-x-5 gap-y-2 text-[13px] text-ink-2">
      <KeyItem swatch={<span aria-hidden="true" className="inline-block h-2.5 w-3.5 rounded-[3px] border border-hue-sky bg-hue-sky/20" />}>{most}</KeyItem>
      <KeyItem swatch={<span aria-hidden="true" className="inline-block h-2.5 w-3.5 rounded-[3px] border border-line-strong bg-raised" />}>About typical</KeyItem>
      <KeyItem swatch={<span aria-hidden="true" className="inline-block h-2.5 w-3.5 rounded-[3px] border border-dashed border-line-strong" />}>Less than most</KeyItem>
    </ul>
  );
}

/** Under a grid: `thin` is "Too few routes to compare". */
export function GridKey({ pos, thin }: { pos: string; thin: string }) {
  return (
    <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-[13px] text-ink-2">
      <KeyItem swatch={dot("top")}>Top third of charted {pos}s in that box</KeyItem>
      <KeyItem swatch={dot("mid")}>Middle third</KeyItem>
      <KeyItem swatch={dot("bot")}>Bottom third</KeyItem>
      <KeyItem swatch={<span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-[3px] border border-line-strong bg-raised" />}>{thin}</KeyItem>
    </ul>
  );
}

// ── A rate table ──

export interface RateRow {
  key: string;
  label: string;
  n: number;
  open: number;
  pctile: number | null;
  /** What the share is of, when it isn't the table's total (a row over tagged plays only). */
  of?: number;
}
/** A row, or a line that names the group of rows under it. */
export type RateTableRow = RateRow | { group: string };

/** Where a number ranks: a bar (wider screens) and "62nd"; a dash when it isn't ranked. */
export function Percentile({ p }: { p: number | null }) {
  if (p == null) return <span className="text-ink-3">—</span>;
  return (
    <span className="inline-flex items-center justify-end gap-2.5">
      <span aria-hidden="true" className="hidden h-1.5 w-[72px] overflow-hidden rounded-full bg-raised sm:block">
        <span className={`block h-1.5 ${DOT[tierOfPctile(p)]}`} style={{ width: `${p}%` }} />
      </span>
      <span className="font-semibold text-ink sm:min-w-9">{ordinal(p)}</span>
    </span>
  );
}

/**
 * One row per split: how many, their share, the hits, the rate and where it ranks. `unit` is what one of the count
 * is (["route", "routes"]), `hits` the column of hits ("Open"), `rate` the rate's name with the part a phone drops
 * (["Success", " rate"]). A phone has no room for the count columns: they fold under the row's name and its rate.
 */
export function RateTable({ first, unit, hits, rate, rows, total }: {
  first: string;
  unit: [string, string];
  hits: string;
  rate: [string, string];
  rows: readonly RateTableRow[];
  total: number;
}) {
  const many = unit[1];
  return (
    <div className="relative mt-3 overflow-x-auto">
      <table className="w-full border-collapse whitespace-nowrap text-right text-[15px] tabular-nums text-ink-2 sm:min-w-[560px]">
        <thead>
          <tr className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">
            <th scope="col" className="pb-2.5 pr-3 text-left font-semibold">{first}</th>
            <th scope="col" className="hidden px-3 pb-2.5 font-semibold sm:table-cell">{many}</th>
            <th scope="col" className="hidden px-3 pb-2.5 font-semibold sm:table-cell">% of {many}</th>
            <th scope="col" className="hidden px-3 pb-2.5 font-semibold sm:table-cell">{hits}</th>
            <th scope="col" className="px-2 pb-2.5 font-semibold sm:px-3">{rate[0]}<span className="hidden sm:inline">{rate[1]}</span></th>
            <th scope="col" className="pb-2.5 pl-2 font-semibold sm:pl-3">Percentile</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => ("group" in c ? (
            <tr key={`group:${c.group}`} className="border-t border-line">
              <td colSpan={6} className="whitespace-normal pb-1 pt-3.5 text-left text-[11.5px] font-semibold uppercase tracking-[.1em] text-ink-3">{c.group}</td>
            </tr>
          ) : (
            <tr key={c.key} className="border-t border-line">
              <th scope="row" className="py-3 pr-2 text-left font-semibold text-ink sm:pr-3">
                {c.label}
                <div className="text-[12px] font-normal text-ink-3 sm:hidden">{plural(c.n, unit[0], unit[1])} · {share(c.n, c.of ?? total)}</div>
              </th>
              <td className="hidden px-3 py-3 sm:table-cell">{c.n}</td>
              <td className="hidden px-3 py-3 sm:table-cell">{share(c.n, c.of ?? total)}</td>
              <td className="hidden px-3 py-3 sm:table-cell">{c.n > 0 ? `${c.open} of ${c.n}` : "—"}</td>
              <td className="px-2 py-3 sm:px-3">
                <div className="font-display text-[24px] font-bold leading-none text-ink">{formatRate(c.open, c.n)}</div>
                {c.n > 0 && <div className="mt-1 text-[12px] text-ink-2 sm:hidden">{c.open} of {c.n}</div>}
              </td>
              <td className="py-3 pl-2 text-[14px] sm:pl-3"><Percentile p={c.pctile} /></td>
            </tr>
          )))}
        </tbody>
      </table>
    </div>
  );
}

// ── A grid ──

type Counted = Pick<SharedCount, "n" | "open" | "tier">;

function Box({ c }: { c: Counted }) {
  if (c.n === 0) return <td className="rounded-lg px-3 py-2 text-center text-[15px] text-ink-3 ring-1 ring-inset ring-line">—</td>;
  return (
    <td className={`rounded-lg px-3 py-2 text-center ${CELL[c.tier]}`}>
      <div className="font-display text-[22px] font-bold leading-[1.1] text-ink">{formatRate(c.open, c.n)}</div>
      <div className="text-[12px] text-ink-2">{c.open} of {c.n}</div>
    </td>
  );
}

export interface GridRow {
  key: string;
  title: string;
  sub: string;
  /** The totals row. */
  gold?: boolean;
  cells: readonly Counted[];
}

// The row's name stays in view while a phone scrolls the columns sideways.
const PINNED = "sticky left-0 z-10 bg-card";
/** The narrowest the table gets before it scrolls, by how many columns of boxes it has. */
const GRID_MIN: Record<"three" | "five" | "six", string> = {
  three: "min-w-[440px] sm:min-w-[560px]",
  five: "min-w-[590px] sm:min-w-[700px]",
  six: "min-w-[680px] sm:min-w-[820px]",
};

/** Rows against columns: `first` and each of `cols` is a heading over a line of small print. */
export function Grid({ first, cols, rows, size = "five" }: {
  first: [string, string];
  cols: readonly [string, string][];
  rows: readonly GridRow[];
  size?: "three" | "five" | "six";
}) {
  const head = ([title, sub]: readonly [string, string], left = false) => (
    <th key={title} scope="col" className={`whitespace-nowrap px-1 pb-1.5 font-normal ${left ? `${PINNED} w-[124px] text-left sm:w-auto` : "text-center"}`}>
      <div className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-2">{title}</div>
      <div className="text-[12px] text-ink-3">{sub}</div>
    </th>
  );
  return (
    <div className="relative mt-3 overflow-x-auto">
      <table className={`w-full table-fixed border-separate border-spacing-1.5 ${GRID_MIN[size]}`}>
        <thead>
          <tr>
            {head(first, true)}
            {cols.map((c) => head(c))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row" className={`${PINNED} pr-2 text-left font-normal`}>
                <div className={`font-display text-[20px] font-bold uppercase leading-[1.1] tracking-[.05em] ${row.gold ? "text-gold" : "text-ink"}`}>{row.title}</div>
                <div className="whitespace-nowrap text-[12px] text-ink-3">{row.sub}</div>
              </th>
              {row.cells.map((c, i) => <Box key={i} c={c} />)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Rows with the most first; the given order breaks a tie, so one with none sits last. */
export function byCount<T extends { n: number }>(rows: readonly T[]): T[] {
  return rows.map((row, i) => ({ row, i })).sort((a, b) => b.row.n - a.row.n || a.i - b.i).map(({ row }) => row);
}

// ── Tiles ──

export interface Tile {
  key: string;
  label: string;
  n: number;
  open: number;
  pctile: number | null;
  /** What the count is of: "carries", "routes". */
  of: string;
  /** A count of bad events: the percentile already reads better for fewer. */
  fewerIsBetter?: boolean;
}

/** A row of small tiles: a label, its rate, the count behind it, and where it ranks. */
export function Tiles({ tiles }: { tiles: readonly Tile[] }) {
  return (
    <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {tiles.map((t) => (
        <li key={t.key} className="rounded-[10px] bg-raised px-4 py-3.5">
          <div className="text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">{t.label}</div>
          <div className="mt-1 flex items-baseline gap-2.5">
            <span className="font-display text-[30px] font-bold leading-none text-ink">{formatRate(t.open, t.n)}</span>
            <span className="text-[13px] text-ink-2">{t.open} of {t.n} {t.of}</span>
          </div>
          <div className={`mt-1 text-[13px] ${TEXT[tierOfPctile(t.pctile)]}`}>
            {t.pctile == null ? "Not enough to rank" : `${ordinal(t.pctile)} percentile`}
            {t.pctile != null && t.fewerIsBetter && <span className="text-ink-3"> · fewer is better</span>}
          </div>
        </li>
      ))}
    </ul>
  );
}
