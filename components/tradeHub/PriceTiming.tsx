"use client";
// ============================================================
// Price timing on the Trade Hub's screens (stages 27 and 27b of the
// 2026-11-30 Trade Finder rework plan): which pieces of an offer sit in a buy
// or a sell window, and the pick-price calendar for the coming year. Every
// read is lib/helpers/priceTiming/priceTiming.ts's: each line says in how
// many of the seasons on file the price went that way. A fit on one season
// is marked as an early read.
// ============================================================
import { useMemo } from "react";
import {
  assetTiming, partOfMonth, pickWindowCalendar, PRICE_TIMING, WINDOW_OVER_PACE, type PriceTimingModel, type TimingRead, type TimingWindow, type WindowRun,
} from "../../lib/helpers/priceTiming/priceTiming";
import type { EngineAsset, ValueEngine } from "../../lib/helpers/valueEngine/engine";

const WINDOW_LABEL: Readonly<Record<TimingWindow, string>> = { buy: "Buy window", sell: "Sell window" };
const pct = (x: number): string => `${x > 0 ? "+" : "−"}${Math.round(Math.abs(x) * 100)}%`;

/** One season of prices can't tell a yearly pattern from that year's news: its reads are marked. */
const earlyRead = (model: PriceTimingModel): boolean => model.seasons.length < 2;
const percent = (x: number): string => `${Math.round(x * 100)}%`;

/** A window helps the user when he buys in a buy window or sells in a sell window. */
const helps = (window: TimingWindow, side: "give" | "get"): boolean => (window === "buy") === (side === "get");

/** A piece's window, as a chip on its row: green when the timing is on the user's side, amber when it isn't. */
export function TimingChip({ asset, side, at, teams, model = PRICE_TIMING }: { asset: EngineAsset; side: "give" | "get"; at: number; teams: number; model?: PriceTimingModel }) {
  const read = assetTiming(asset, at, teams, model);
  if (!read.window || !read.text) return null;
  const good = helps(read.window, side);
  return (
    <span
      className={`shrink-0 rounded-full border px-1.5 py-px text-[12px] font-semibold ${good ? "border-emerald-800 text-emerald-300" : "border-amber-800 text-amber-300"}`}
      title={`${read.text}.${earlyRead(model) ? " An early read from one season of prices." : ""}`}
    >
      {WINDOW_LABEL[read.window]}
    </span>
  );
}

interface TimingLine { key: string; good: boolean; lead: string; text: string }

function linesOf(gives: readonly EngineAsset[], gets: readonly EngineAsset[], at: number, teams: number, nameOf: (asset: EngineAsset, side: "give" | "get") => string, model: PriceTimingModel): TimingLine[] {
  const out: TimingLine[] = [];
  const add = (asset: EngineAsset, side: "give" | "get") => {
    const read: TimingRead = assetTiming(asset, at, teams, model);
    if (!read.window || !read.text) return;
    const good = helps(read.window, side);
    const name = nameOf(asset, side);
    out.push({
      key: `${side}:${asset.kind === "pick" ? asset.key : asset.id}`, good,
      lead: side === "get"
        ? `${good ? "Good timing" : "Poor timing"}: you’d get ${name} in a ${read.window} window.`
        : `${good ? "Good timing" : "Poor timing"}: you’d give ${name} in a ${read.window} window.`,
      text: `${read.text}.`,
    });
  };
  for (const a of gets) add(a, "get");
  for (const a of gives) add(a, "give");
  return out;
}

/** The windows the pieces of an offer sit in, one line each (nothing when none does). */
export function TimingNotes({
  gives, gets, at, teams, nameOf, model = PRICE_TIMING,
}: {
  gives: readonly EngineAsset[]; gets: readonly EngineAsset[]; at: number; teams: number;
  nameOf: (asset: EngineAsset, side: "give" | "get") => string;
  model?: PriceTimingModel;
}) {
  const lines = linesOf(gives, gets, at, teams, nameOf, model).slice(0, 4);
  if (lines.length === 0) return null;
  return (
    <ul className="space-y-0.5">
      {lines.map((l) => (
        <li key={l.key} className="text-[12px] leading-relaxed text-slate-400">
          <span className={l.good ? "font-semibold text-emerald-300" : "font-semibold text-amber-300"}>{l.lead}</span> {l.text}
        </li>
      ))}
    </ul>
  );
}

const span = (run: WindowRun): string => {
  const from = partOfMonth(run.from), to = partOfMonth(run.to);
  return from === to ? from : `${from} to ${to}`;
};

/**
 * The Finder's price-windows strip: the pick-price calendar for the coming year (soonest first, open ones marked),
 * and the user's own players in a window today.
 */
export default function PriceWindows({ at, engine, myPlayerIds, teams, model = PRICE_TIMING }: { at: number; engine: ValueEngine | null; myPlayerIds: readonly string[]; teams: number; model?: PriceTimingModel }) {
  const calendar = useMemo(() => pickWindowCalendar(at, undefined, model), [at, model]);
  const mine = useMemo(() => {
    if (!engine) return [];
    const out: { id: string; name: string; read: TimingRead }[] = [];
    for (const id of myPlayerIds) {
      const asset = engine.player(id);
      if (!asset) continue;
      const read = assetTiming(asset, at, teams, model);
      if (read.window && read.text) out.push({ id, name: asset.name, read });
    }
    return out.sort((a, b) => Math.abs(b.read.raw) - Math.abs(a.read.raw)).slice(0, 6);
  }, [engine, myPlayerIds, at, teams, model]);
  if (calendar.length === 0 && mine.length === 0) return null;
  const open = calendar.filter((r) => r.open).length + mine.length;
  const seasons = model.seasons;
  const early = earlyRead(model);
  const playerShare = model.players.shrink ?? model.shrink;
  return (
    <details className="group rounded-lg border border-slate-700/60 bg-slate-800/40 px-3 py-2">
      <summary className="flex cursor-pointer select-none list-none items-center gap-1 text-[12px] font-semibold text-slate-300">
        <span className="inline-block transition-transform group-open:rotate-90">&#9656;</span>
        Price windows{open > 0 ? ` (${open} open now)` : " (none open today)"}
        <span className="ml-1 rounded-full border border-slate-600 px-1.5 py-px text-[12px] font-semibold uppercase tracking-wide text-slate-400">{early ? "Early read" : `${seasons.length} seasons`}</span>
      </summary>
      <p className="mt-2 text-[12px] text-slate-500">
        When a kind of pick has been cheap or dear against the rest of the market, from daily prices in {early ? seasons.join(", ") : `${seasons[0]}–${seasons[seasons.length - 1]}`}:
        a buy window where the price went on to rise {percent(model.window.rise)} or more within about two months{early ? "" : " on average"}, a sell window where it fell {percent(model.window.fall)} or more{early ? "." : ", and only where it went that way in at least two of every three seasons."}
        {` A pick’s window also has to beat what that kind of pick usually does over the same days by ${percent(WINDOW_OVER_PACE)}: later-round picks rise against the market most of the year, which is no reason to buy them now.`}
        {early
          ? ` One season of prices, so the board counts these moves at ${percent(model.shrink)}.`
          : ` The board counts a pick’s move at ${percent(model.shrink)} and a player’s at ${percent(playerShare)}: the share of an average move that came back in a season left out of the fit.`}
      </p>
      {calendar.length > 0 && (
        <ul className="mt-2 space-y-1">
          {calendar.slice(0, 12).map((r) => (
            <li key={`${r.label}|${r.from}`} className="flex flex-wrap items-baseline gap-x-2 text-[12px]">
              <span className={`shrink-0 font-semibold ${r.window === "buy" ? "text-emerald-300" : "text-amber-300"}`}>{r.window === "buy" ? "Buy" : "Sell"}</span>
              <span className="text-slate-200">{r.label}</span>
              <span className="text-slate-400">{r.open ? `open now, through ${partOfMonth(r.to)}` : span(r)}</span>
              <span className="tabular-nums text-slate-500">{pct(r.peak.change)} by {partOfMonth(r.peak.at)}</span>
            </li>
          ))}
        </ul>
      )}
      {mine.length > 0 && (
        <>
          <div className="mt-2 text-[12px] font-bold uppercase tracking-widest text-slate-500">On your roster today</div>
          <ul className="mt-1 space-y-1">
            {mine.map((m) => (
              <li key={m.id} className="text-[12px] text-slate-400">
                <span className={`font-semibold ${m.read.window === "buy" ? "text-emerald-300" : "text-amber-300"}`}>{m.read.window === "buy" ? "Hold or buy" : "Sell window"}</span>{" "}
                <span className="text-slate-200">{m.name}</span>: {m.read.text}.
              </li>
            ))}
          </ul>
        </>
      )}
    </details>
  );
}
