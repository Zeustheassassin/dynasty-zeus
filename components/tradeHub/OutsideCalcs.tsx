"use client";
// ============================================================
// An offer as the other owner sees it (competitor sweep W4, 2026-12-12):
// FantasyCalc's own read of the offer as a line, that line a link into
// FantasyCalc's calculator with the offer in it, and a button that opens
// KeepTradeCut's calculator with it filled in. On the Calculator and the
// Finder's cards. The rules are lib/helpers/outsideCalcs/outsideCalcs.ts.
//
// FantasyCalc's values are the ones the app already loads (12 teams, PPR,
// the league's QB format), before the league's own scoring: what its
// calculator shows a 12-team league; a 10- or 14-team league there moves a
// piece 1–3% (measured 12/12). Its link opens at the league's size.
// ============================================================
import { useEffect, useMemo, useState } from "react";
import { useLeague } from "../../lib/LeagueContext";
import { getFcValuesRaw } from "../../lib/fcValuesStore";
import { leagueFormat } from "../../lib/helpers/leagueFormat";
import {
  fcBook, fcLink, fcOfferRead, ktcLink, KTC_IDS,
  type FcBook, type FcOfferRead, type KtcLink, type OfferFormat, type OfferPiece,
} from "../../lib/helpers/outsideCalcs/outsideCalcs";
import type { EngineAsset } from "../../lib/helpers/valueEngine/engine";
import { logger } from "../../lib/logger";

const log = logger("components/tradeHub/OutsideCalcs");
const num = (x: number): string => Math.round(x).toLocaleString("en-US");

// One book per payload: every card on screen reads the same one.
const books = new WeakMap<object, FcBook>();
function bookOf(raw: unknown[]): FcBook {
  let b = books.get(raw);
  if (!b) { b = fcBook(raw); books.set(raw, b); }
  return b;
}

function useFcBook(numQbs: 1 | 2, on: boolean): FcBook | null {
  const [loaded, setLoaded] = useState<{ numQbs: 1 | 2; book: FcBook } | null>(null);
  useEffect(() => {
    if (!on) return;
    let cancelled = false;
    getFcValuesRaw(numQbs, true).then(
      (raw) => { if (!cancelled) setLoaded({ numQbs, book: bookOf(raw) }); },
      (e: unknown) => { log.warn("FantasyCalc values for the outside read failed", { err: String(e) }); },
    );
    return () => { cancelled = true; };
  }, [numQbs, on]);
  return loaded && loaded.numQbs === numQbs ? loaded.book : null;
}

/** A piece of the Finder's engine as the outside calculators read it. */
export function offerPieceOf(asset: EngineAsset, name: string): OfferPiece {
  if (asset.kind === "player") return { kind: "player", id: asset.id, name };
  return { kind: "pick", season: asset.season, round: asset.round, slot: asset.slot?.slot ?? null, exact: asset.slot?.source === "set", name };
}

export interface OutsideOffer {
  format: OfferFormat;
  fc: FcOfferRead | null;
  fcUrl: string | null;
  ktc: KtcLink;
  /** FantasyCalc's values aren't in yet. */
  loading: boolean;
}

/** Both outside reads of one offer in the selected league (null: no league). */
export function useOutsideOffer(give: readonly OfferPiece[], get: readonly OfferPiece[]): OutsideOffer | null {
  const { selectedLeague } = useLeague();
  const format = useMemo<OfferFormat | null>(() => {
    if (!selectedLeague) return null;
    const f = leagueFormat(selectedLeague);
    return { teams: f.teams || 12, qb: f.qb, ppr: f.ppr, tep: f.tep };
  }, [selectedLeague]);
  const book = useFcBook(format?.qb === "1QB" ? 1 : 2, format != null);
  return useMemo(() => {
    if (!format) return null;
    return {
      format,
      fc: book ? fcOfferRead(give, get, book, format.teams) : null,
      fcUrl: book ? fcLink(give, get, book, format) : null,
      ktc: ktcLink(give, get, format),
      loading: !book,
    };
  }, [format, book, give, get]);
}

const who = (edge: number, them: string) => (Math.round(edge * 100) === 0 ? "even" : `${edge > 0 ? "you" : them} +${Math.abs(Math.round(edge * 100))}%`);
const tone = (edge: number) => (edge > 0.005 ? "text-emerald-400" : edge < -0.005 ? "text-red-400" : "text-slate-300");

/** What the FantasyCalc line's tooltip says: each piece as entered there, the adjustment, what was left out. */
function fcTitle(o: OutsideOffer, oppName: string): string {
  const fc = o.fc;
  if (!fc) return "";
  const side = (label: string, s: FcOfferRead["give"]) => `${label}: ${s.pieces.map((p) => `${p.listedAs} ${num(p.value)}`).join(" + ")}${s.adjustment > 0 ? ` + ${num(s.adjustment)} value adjustment` : ""} = ${num(s.total)}.`;
  return [
    "What FantasyCalc's own trade calculator says, the offer as anyone else would enter it there:",
    side("You give", fc.give),
    side("You get", fc.get),
    "FantasyCalc adds a value adjustment to the side taking fewer pieces (each extra piece at 70% of its value, at most 753). Its values before this league's scoring, at 12 teams and PPR; a pick by where it is projected (Early / Mid / Late), its exact place once the order is set.",
    fc.missing.length > 0 ? `Not on FantasyCalc, left out: ${fc.missing.join(", ")}.` : "",
    o.format.tep > 0 ? "This league has a TE premium: FantasyCalc's line doesn't." : "",
    `Opens FantasyCalc's calculator with the offer in it (${oppName === "him" ? "his" : `${oppName}'s`} side on the right).`,
  ].filter(Boolean).join("\n");
}

function ktcTitle(o: OutsideOffer): string {
  return [
    "Opens KeepTradeCut's trade calculator with the offer in it, on the site's own settings (no TE premium). A pick goes in as Early / Mid / Late by where it is projected (Mid with no projection).",
    o.ktc.left.length > 0 ? `Not in the link (add there if wanted): ${o.ktc.left.join(", ")}.` : "",
    `KeepTradeCut ids as of ${KTC_IDS.listedOn}.`,
  ].filter(Boolean).join("\n");
}

const EXTERNAL = { target: "_blank", rel: "noopener noreferrer" } as const;

/** The Finder card's line, under "Market, best piece weighted". */
export function FcReadRow({ outside, oppName }: { outside: OutsideOffer | null; oppName: string }) {
  if (!outside || !outside.fc || !outside.fcUrl) return null;
  const { fc } = outside;
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[12px]" title={fcTitle(outside, oppName)}>
      <a href={outside.fcUrl} {...EXTERNAL} className="text-slate-400 underline decoration-slate-600 underline-offset-2 transition hover:text-blue-300">
        On FantasyCalc ↗
      </a>
      <span className="tabular-nums text-slate-200">
        give {num(fc.give.total)} · get {num(fc.get.total)} <span className={tone(fc.edge)}>({who(fc.edge, "him")})</span>
        {fc.missing.length > 0 && <span className="text-slate-500"> · {fc.missing.length} not listed</span>}
      </span>
    </div>
  );
}

/** The KeepTradeCut button (the Finder card's actions, the Calculator's block). */
export function KtcButton({ outside, className }: { outside: OutsideOffer | null; className: string }) {
  if (!outside?.ktc.url) return null;
  return (
    <a href={outside.ktc.url} {...EXTERNAL} title={ktcTitle(outside)} className={className}>
      KeepTradeCut ↗{outside.ktc.left.length > 0 ? ` (${outside.ktc.left.length} left out)` : ""}
    </a>
  );
}

/** The Calculator's block: FantasyCalc's line in words, and both calculators a tap away. */
export function OutsideCalcsBlock({ give, get, oppName }: { give: readonly OfferPiece[]; get: readonly OfferPiece[]; oppName: string }) {
  const outside = useOutsideOffer(give, get);
  if (!outside || (give.length === 0 && get.length === 0)) return null;
  const { fc } = outside;
  const button = "inline-flex h-[30px] items-center rounded-[9px] border border-line-strong px-3 text-[12px] font-semibold text-ink-2 transition hover:border-ink-3 hover:text-ink";
  return (
    <div className="mt-4 rounded-xl border border-line px-4 py-3">
      <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3">What {oppName === "them" ? "they" : oppName} would see elsewhere</div>
      {fc ? (
        <p className="mt-1.5 text-[13px] text-ink-2 tabular-nums" title={fcTitle(outside, oppName)}>
          FantasyCalc: you give {num(fc.give.total)}, you get {num(fc.get.total)}{" "}
          <span className={`font-semibold ${tone(fc.edge)}`}>({who(fc.edge, oppName === "them" ? "them" : oppName)})</span>
          {fc.give.adjustment + fc.get.adjustment > 0 && (
            <span className="text-ink-3">, {num(fc.give.adjustment + fc.get.adjustment)} of it its adjustment for taking fewer pieces</span>
          )}
          .
          {fc.missing.length > 0 && <span className="text-ink-3"> Not on FantasyCalc: {fc.missing.join(", ")}.</span>}
        </p>
      ) : (
        <p className="mt-1.5 text-[13px] text-ink-3">
          {outside.loading ? "Reading FantasyCalc…" : "FantasyCalc lists nothing on one side yet."}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {outside.fcUrl && <a href={outside.fcUrl} {...EXTERNAL} title={fc ? fcTitle(outside, oppName) : undefined} className={button}>FantasyCalc ↗</a>}
        <KtcButton outside={outside} className={button} />
      </div>
      {outside.ktc.left.length > 0 && (
        <p className="mt-1.5 text-[12px] text-ink-3">Not in the KeepTradeCut link (add there): {outside.ktc.left.join(", ")}.</p>
      )}
      {outside.format.tep > 0 && <p className="mt-1 text-[12px] text-ink-3">This league has a TE premium; neither calculator opens with one set.</p>}
    </div>
  );
}
