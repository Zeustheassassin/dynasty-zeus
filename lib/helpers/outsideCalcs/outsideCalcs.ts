// ============================================================
// An offer as the other owner sees it (competitor sweep W4, 2026-12-12).
// Pure.
// ============================================================
// The user opens KeepTradeCut and FantasyCalc "just to see what other people
// would be looking at if i made the offer". Two things here:
//
// 1. FantasyCalc's own read of an offer: each piece at the value FantasyCalc
//    lists (no league scoring, no pick curve of the user's), added up as
//    FantasyCalc's calculator adds them. Read from its page's code on
//    2026-12-12 (fantasycalc.com/trade-calculator, the dynasty branch of
//    getValueAdjustment): a side with fewer pieces gets a "value adjustment"
//    of, for each piece the other side has beyond its count, that side's
//    lowest-valued pieces at min(value × 0.6982, 753 + i × 0.23), each
//    rounded down (i = 0, 1, … from the lowest). Equal counts, or an empty
//    side, get none.
// 2. Links that open FantasyCalc's and KeepTradeCut's calculators with the
//    offer filled in (KeepTradeCut has no feed and its terms forbid
//    reproducing its values, so it is a link only):
//      fantasycalc.com/trade-calculator?side1=<fc ids>&side2=…&type=Dynasty&qbs=2&ppr=1&teams=12
//      keeptradecut.com/trade-calculator?var=5&pickVal=0&teamOne=<ktc ids, |>&teamTwo=…&format=2&isStartup=0&tep=0
//    KeepTradeCut takes at most 12 pieces in all; its picks are Early / Mid /
//    Late of rounds 1–4 of the classes it lists (ktcIds.json).
//
// A pick goes in as the other owner would most likely enter it: its exact
// place once the draft order is set (FantasyCalc's "2027 Pick 1.04" when it
// lists one), else the third of the round the app projects it in (Early /
// Mid / Late, by the league's size), else the round. KeepTradeCut has no
// plain round: a pick with no slot goes in as Mid.
// ============================================================

import ktcIds from "./ktcIds.json";
import { pickBandForSlot } from "../picks";
import type { QbFormat } from "../leagueFormat";

export type OfferPiece =
  | { kind: "player"; id: string; name: string }
  | {
      kind: "pick";
      season: number;
      round: number;
      /** Its place in the round: exact once the order is set, else the app's projection (null: none). */
      slot: number | null;
      /** True when the place is the real one (the draft order is set). */
      exact: boolean;
      /** How the app names it, for the notes. */
      name: string;
    };

export interface OfferFormat {
  teams: number;
  qb: QbFormat;
  /** Points per reception. */
  ppr: number;
  /** TE premium: points per TE reception on top of PPR. */
  tep: number;
}

// ── FantasyCalc ──────────────────────────────────────────────────────────────

export interface FcListing { fcId: number; value: number; name: string }
export interface FcBook {
  /** By Sleeper id. */
  players: ReadonlyMap<string, FcListing>;
  /** "2027-1" (the round), "2027-1-early" (a third), "2027-1.04" (a place). */
  picks: ReadonlyMap<string, FcListing>;
}

interface RawFc { player?: { id?: unknown; name?: unknown; position?: unknown; sleeperId?: unknown }; value?: unknown }

/** FantasyCalc's raw /values/current payload as listings by Sleeper id and pick key. */
export function fcBook(raw: readonly unknown[]): FcBook {
  const players = new Map<string, FcListing>(), picks = new Map<string, FcListing>();
  for (const e of raw as RawFc[]) {
    const p = e?.player, value = e?.value, fcId = p?.id;
    if (typeof value !== "number" || !(value > 0) || typeof fcId !== "number") continue;
    const name = typeof p?.name === "string" ? p.name : "";
    const listing = { fcId, value, name };
    if (p?.position === "PICK") {
      const place = name.match(/^(\d{4}) Pick (\d+)\.(\d{1,2})$/);
      const third = name.match(/^(\d{4})\s+(\d+)(?:st|nd|rd|th)\s+\((Early|Mid|Late)\)$/);
      const round = name.match(/^(\d{4})\s+(\d+)(?:st|nd|rd|th)$/);
      const key = place ? `${place[1]}-${place[2]}.${place[3].padStart(2, "0")}`
        : third ? `${third[1]}-${third[2]}-${third[3].toLowerCase()}`
        : round ? `${round[1]}-${round[2]}` : null;
      if (key && !picks.has(key)) picks.set(key, listing);
    } else if (p?.sleeperId != null && p.sleeperId !== "") {
      const id = String(p.sleeperId);
      if (!players.has(id)) players.set(id, listing);
    }
  }
  return { players, picks };
}

const placeOf = (slot: number, teams: number) => Math.min(Math.max(1, Math.round(slot)), Math.max(1, teams));

/** The listing a piece goes in as on FantasyCalc, or null when it lists nothing for it. */
export function fcListingOf(book: FcBook, piece: OfferPiece, teams: number): FcListing | null {
  if (piece.kind === "player") return book.players.get(piece.id) ?? null;
  const { season, round } = piece;
  if (piece.slot != null && teams > 0) {
    const place = placeOf(piece.slot, teams);
    if (piece.exact) {
      const exact = book.picks.get(`${season}-${round}.${String(place).padStart(2, "0")}`);
      if (exact) return exact;
    }
    const third = book.picks.get(`${season}-${round}-${pickBandForSlot(place, teams)}`);
    if (third) return third;
  }
  return book.picks.get(`${season}-${round}`) ?? null;
}

/** FantasyCalc's dynasty value adjustment (see the header): what each side gets added. */
export const FC_ADJUSTMENT = { share: 0.6982, cap: 753, step: 0.23 } as const;
export function fcAdjustment(side1: readonly number[], side2: readonly number[]): { side1: number; side2: number } {
  if (side1.length === side2.length || side1.length === 0 || side2.length === 0) return { side1: 0, side2: 0 };
  const extra = (more: readonly number[], n: number) => [...more].sort((a, b) => a - b).slice(0, n)
    .reduce((s, v, i) => s + Math.floor(Math.min(v * FC_ADJUSTMENT.share, FC_ADJUSTMENT.cap + i * FC_ADJUSTMENT.step)), 0);
  return side1.length < side2.length
    ? { side1: extra(side2, side2.length - side1.length), side2: 0 }
    : { side1: 0, side2: extra(side1, side1.length - side2.length) };
}

export interface FcSide {
  /** Each piece FantasyCalc lists, as it lists it. */
  pieces: { name: string; listedAs: string; value: number }[];
  sum: number;
  adjustment: number;
  total: number;
}
export interface FcOfferRead {
  give: FcSide;
  get: FcSide;
  /** (get − give) ÷ the bigger total: + = the user comes out ahead on FantasyCalc. */
  edge: number;
  /** Pieces FantasyCalc doesn't list (left out of the read and of its link). */
  missing: string[];
}

/** The offer as FantasyCalc's calculator adds it up; null when either side has nothing FantasyCalc lists. */
export function fcOfferRead(give: readonly OfferPiece[], get: readonly OfferPiece[], book: FcBook, teams: number): FcOfferRead | null {
  const missing: string[] = [];
  const listed = (pieces: readonly OfferPiece[]) => pieces.flatMap((piece) => {
    const l = fcListingOf(book, piece, teams);
    if (!l) { missing.push(piece.name); return []; }
    return [{ name: piece.name, listedAs: l.name, value: l.value }];
  });
  const g = listed(give), r = listed(get);
  if (g.length === 0 || r.length === 0) return null;
  const adj = fcAdjustment(g.map((p) => p.value), r.map((p) => p.value));
  const side = (pieces: FcSide["pieces"], adjustment: number): FcSide => {
    const sum = pieces.reduce((s, p) => s + p.value, 0);
    return { pieces, sum, adjustment, total: sum + adjustment };
  };
  const a = side(g, adj.side1), b = side(r, adj.side2);
  const big = Math.max(a.total, b.total);
  return { give: a, get: b, edge: big > 0 ? (b.total - a.total) / big : 0, missing };
}

const FC_TEAMS = new Set([8, 10, 12, 14]);
/** FantasyCalc's PPR choices: 0, .5, 1 (the nearest). */
const fcPpr = (ppr: number) => (ppr >= 0.75 ? "1" : ppr >= 0.25 ? ".5" : "0");
const qbs = (qb: QbFormat) => (qb === "1QB" ? 1 : 2);

/** FantasyCalc's calculator with the offer in it (side 1 = what the user gives). Null when no piece is listed. */
export function fcLink(give: readonly OfferPiece[], get: readonly OfferPiece[], book: FcBook, format: OfferFormat): string | null {
  const ids = (pieces: readonly OfferPiece[]) => pieces.flatMap((p) => { const l = fcListingOf(book, p, format.teams); return l ? [l.fcId] : []; }).join(",");
  const side1 = ids(give), side2 = ids(get);
  if (!side1 && !side2) return null;
  const q = new URLSearchParams();
  if (side1) q.set("side1", side1);
  if (side2) q.set("side2", side2);
  q.set("type", "Dynasty");
  q.set("qbs", String(qbs(format.qb)));
  q.set("ppr", fcPpr(format.ppr));
  if (FC_TEAMS.has(format.teams)) q.set("teams", String(format.teams));
  return `https://fantasycalc.com/trade-calculator?${q.toString()}`;
}

// ── KeepTradeCut ─────────────────────────────────────────────────────────────

export interface KtcIds { listedOn: string; players: Record<string, number>; picks: Record<string, number> }
export const KTC_IDS: KtcIds = ktcIds as KtcIds;
/** KeepTradeCut's calculator holds at most this many pieces, both sides together. */
export const KTC_MAX_PIECES = 12;

/** A piece's KeepTradeCut id, or null when it has none (a pick past round 4 or of a class it doesn't list). */
export function ktcIdOf(piece: OfferPiece, teams: number, ids: KtcIds = KTC_IDS): number | null {
  if (piece.kind === "player") return ids.players[piece.id] ?? null;
  const third = piece.slot != null && teams > 0 ? pickBandForSlot(placeOf(piece.slot, teams), teams) : "mid";
  return ids.picks[`${piece.season}-${piece.round}-${third}`] ?? null;
}

export interface KtcLink {
  /** Null when no piece has an id. */
  url: string | null;
  /** Pieces left out: no id, or past the 12 KeepTradeCut takes. */
  left: string[];
}

/** KeepTradeCut's calculator with the offer in it (team one = what the user gives). The site's own value settings
 *  (its defaults) and no TE premium. */
export function ktcLink(give: readonly OfferPiece[], get: readonly OfferPiece[], format: OfferFormat, ids: KtcIds = KTC_IDS): KtcLink {
  const left: string[] = [];
  let room = KTC_MAX_PIECES;
  const side = (pieces: readonly OfferPiece[]) => {
    const seen = new Set<number>();
    const out: number[] = [];
    for (const p of pieces) {
      const id = ktcIdOf(p, format.teams, ids);
      // The same player twice is one piece there; two picks of one third are two.
      if (id == null || (p.kind === "player" && seen.has(id))) { left.push(p.name); continue; }
      if (room === 0) { left.push(p.name); continue; }
      seen.add(id);
      out.push(id);
      room--;
    }
    return out.join("|");
  };
  // Past 12 pieces the user's side fills first, as it reads.
  const teamOne = side(give), teamTwo = side(get);
  if (!teamOne && !teamTwo) return { url: null, left };
  const format2 = format.qb === "1QB" ? 1 : 2;
  const url = `https://keeptradecut.com/trade-calculator?var=5&pickVal=0&teamOne=${teamOne}&teamTwo=${teamTwo}&format=${format2}&isStartup=0&tep=0`;
  return { url, left };
}
