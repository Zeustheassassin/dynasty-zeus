// ============================================================
// Payout rules, final standings, winnings and net (site revamp R11). Pure.
// ============================================================
// A league's payout rules are a short list (league_money.payout_rules,
// migration 128): what a finish pays. Four kinds:
//
//   place    a final place from the playoff bracket (1 = champion)
//   points   the most points scored over the regular season
//   record   the best regular-season record (points break a tie)
//   other    anything else (a weekly high score, a side pot): a label and an
//            amount, with no winner the app can work out
//
// Final standings come from Sleeper's winners bracket (a match marked `p`
// decides places p and p + 1) and the season's rosters. A finished season's
// rules and standings give who each payout goes to (a league the user runs)
// and what the user won (suggested; the typed number is what counts, the
// user's follow-up 2).
//
// Net for a league-season = winnings typed − dues, the dues counted when the
// season is marked paid, at the league's dues amount as it stands today (one
// amount per league; a league that changed its dues reads at the new amount).
// ============================================================
import type { SleeperRoster } from "../../types";

export type PayoutKind = "place" | "points" | "record" | "other";

export interface PayoutRule {
  id: string;
  kind: PayoutKind;
  /** kind "place": 1 = champion, 2 = runner-up, … */
  place?: number;
  /** kind "other": what it is for. */
  label?: string;
  amount: number;
}

const KINDS: readonly PayoutKind[] = ["place", "points", "record", "other"];
export const MAX_PAYOUT_PLACE = 8;
export const MAX_PAYOUT_RULES = 24;

/** A dollar amount typed or stored: "$1,250.50" → 1250.5. Null when there is no number in it. */
export function parseMoney(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) && raw >= 0 ? Math.round(raw * 100) / 100 : null;
  const m = String(raw ?? "").replace(/,/g, "").match(/\d+(\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/** "$25" / "$12.50" / "−$40" (a real minus sign, so a loss never reads as a range). */
export function money(n: number): string {
  const abs = Math.abs(n);
  const text = Number.isInteger(abs) ? abs.toLocaleString("en-US") : abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n < 0 ? "−" : ""}$${text}`;
}

/** A signed amount for a net: "+$60" / "−$25" / "$0". */
export function signedMoney(n: number): string {
  return n > 0 ? `+${money(n)}` : money(n);
}

/** The rules as stored, with anything malformed dropped. */
export function cleanPayoutRules(raw: unknown): PayoutRule[] {
  if (!Array.isArray(raw)) return [];
  const out: PayoutRule[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const kind = KINDS.find((k) => k === r.kind);
    const id = typeof r.id === "string" ? r.id.trim().slice(0, 40) : "";
    const amount = parseMoney(r.amount);
    if (!kind || !id || seen.has(id) || amount == null) continue;
    const rule: PayoutRule = { id, kind, amount };
    if (kind === "place") {
      const place = Number(r.place);
      if (!Number.isInteger(place) || place < 1 || place > MAX_PAYOUT_PLACE) continue;
      rule.place = place;
    }
    if (kind === "other") rule.label = typeof r.label === "string" ? r.label.trim().slice(0, 60) : "";
    seen.add(id);
    out.push(rule);
    if (out.length >= MAX_PAYOUT_RULES) break;
  }
  return out;
}

const PLACE_NAMES = ["", "Champion", "Runner-up", "3rd place", "4th place", "5th place", "6th place", "7th place", "8th place"];

export function payoutLabel(rule: PayoutRule): string {
  switch (rule.kind) {
    case "place": return PLACE_NAMES[rule.place ?? 0] ?? `Place ${rule.place}`;
    case "points": return "Most points";
    case "record": return "Best record";
    default: return rule.label?.trim() || "Other";
  }
}

export const payoutTotal = (rules: readonly PayoutRule[]) => Math.round(rules.reduce((sum, r) => sum + r.amount, 0) * 100) / 100;

/** How the rules compare with what a season's dues bring in: "12 teams at $25 bring in $300; the rules pay out $280, $20 less." */
export function potLine(rules: readonly PayoutRule[], teams: number, dues: number | null): string | null {
  if (!rules.length || !(teams > 0) || dues == null || !(dues > 0)) return null;
  const pot = Math.round(teams * dues * 100) / 100;
  const paid = payoutTotal(rules);
  const gap = Math.round((pot - paid) * 100) / 100;
  const head = `${teams} teams at ${money(dues)} bring in ${money(pot)}; the rules pay out ${money(paid)}`;
  return gap === 0 ? `${head}, all of it.` : gap > 0 ? `${head}, ${money(gap)} less.` : `${head}, ${money(-gap)} more.`;
}

// ── Final standings ──────────────────────────────────────────

/** One match of Sleeper's winners bracket (only the fields read here). */
export interface BracketMatch {
  r?: number;
  m?: number;
  /** Winner and loser roster ids, once played. */
  w?: number | null;
  l?: number | null;
  /** The place this match decides (1 = the final, 3 = the third-place game). */
  p?: number | null;
  /** The two teams' roster ids, once known (a first-round match and a bye team from the start). */
  t1?: number | null;
  t2?: number | null;
  /** Where a team comes from when it isn't known yet: the winner (`w`) or loser (`l`) of match `m`. A re-seeded
   *  bracket leaves its second round with neither a team nor a link (lib/helpers/playoffBracket.ts). */
  t1_from?: { w?: number; l?: number } | null;
  t2_from?: { w?: number; l?: number } | null;
}

/** Final place → roster id, from the placement matches that have been played. */
export function bracketPlaces(bracket: readonly BracketMatch[] | null | undefined): Record<number, number> {
  const places: Record<number, number> = {};
  for (const match of bracket ?? []) {
    const p = Number(match?.p);
    const w = Number(match?.w);
    const l = Number(match?.l);
    if (!Number.isInteger(p) || p < 1 || !Number.isInteger(w) || w <= 0) continue;
    places[p] = w;
    if (Number.isInteger(l) && l > 0) places[p + 1] = l;
  }
  return places;
}

export interface SeasonResults {
  /** The final has been played: the season's payouts are settled. */
  complete: boolean;
  /** Final place → roster id. */
  places: Record<number, number>;
  /** Roster with the most regular-season points; null on an exact tie or with no points on record. */
  mostPoints: number | null;
  /** Roster with the best regular-season record, points breaking a tie; null with no games on record. */
  bestRecord: number | null;
}

const pointsFor = (r: Pick<SleeperRoster, "settings">) => Number(r.settings?.fpts ?? 0) + Number(r.settings?.fpts_decimal ?? 0) / 100;

export function seasonResults(
  rosters: readonly Pick<SleeperRoster, "roster_id" | "settings">[],
  bracket: readonly BracketMatch[] | null | undefined,
): SeasonResults {
  const places = bracketPlaces(bracket);
  const byPoints = [...rosters].sort((a, b) => pointsFor(b) - pointsFor(a));
  const top = byPoints[0];
  const mostPoints = top && pointsFor(top) > 0 && (byPoints.length < 2 || pointsFor(byPoints[1]) < pointsFor(top)) ? Number(top.roster_id) : null;
  const winPct = (r: Pick<SleeperRoster, "settings">) => {
    const w = Number(r.settings?.wins ?? 0);
    const l = Number(r.settings?.losses ?? 0);
    const t = Number(r.settings?.ties ?? 0);
    const games = w + l + t;
    return games > 0 ? (w + t / 2) / games : -1;
  };
  const byRecord = [...rosters].sort((a, b) => winPct(b) - winPct(a) || pointsFor(b) - pointsFor(a));
  const best = byRecord[0];
  const bestRecord = best && winPct(best) >= 0 ? Number(best.roster_id) : null;
  return { complete: places[1] != null, places, mostPoints, bestRecord };
}

/** The roster a rule pays, from a finished season's standings; null when the app can't tell. */
export function ruleWinner(rule: PayoutRule, results: SeasonResults | null | undefined): number | null {
  if (!results?.complete) return null;
  switch (rule.kind) {
    case "place": return results.places[rule.place ?? 0] ?? null;
    case "points": return results.mostPoints;
    case "record": return results.bestRecord;
    default: return null;
  }
}

/**
 * What the rules say a roster won in a finished season. Null when the season isn't settled or the league has no
 * rules; "other" rules are left out (nothing says who won them), so the typed number can be higher.
 */
export function suggestedWinnings(rules: readonly PayoutRule[], results: SeasonResults | null | undefined, rosterId: number | null | undefined): number | null {
  if (!rules.length || !results?.complete || rosterId == null) return null;
  let total = 0;
  for (const rule of rules) if (ruleWinner(rule, results) === Number(rosterId)) total += rule.amount;
  return Math.round(total * 100) / 100;
}

// ── Payouts sent (a league the user runs) ────────────────────

/** One rule's payout for a season, as stored: who it went to (an owner's Sleeper id) and whether it was sent. */
export interface PayoutMark { to?: string | null; sent?: boolean }
export type PayoutMarks = Record<string, PayoutMark>;

export function cleanPayoutMarks(raw: unknown): PayoutMarks {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: PayoutMarks = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const v = value as Record<string, unknown>;
    const mark: PayoutMark = {};
    if (typeof v.to === "string" && v.to) mark.to = v.to;
    if (v.sent === true) mark.sent = true;
    if (mark.to || mark.sent) out[id] = mark;
  }
  return out;
}

export interface PayoutLine {
  rule: PayoutRule;
  label: string;
  /** Who it goes to: the commissioner's pick when one is saved, else the standings' answer. Null = not known. */
  to: string | null;
  /** The standings' answer differs from nothing saved: `to` is a suggestion until a mark is saved. */
  suggested: boolean;
  sent: boolean;
}

/** A season's payouts in a league the user runs: one line a rule, with who it goes to and whether it was sent. */
export function payoutLines(
  rules: readonly PayoutRule[],
  marks: PayoutMarks,
  results: SeasonResults | null | undefined,
  /** Roster id → the owner's Sleeper id. */
  ownerOf: (rosterId: number) => string | null,
): PayoutLine[] {
  return rules.map((rule) => {
    const mark = marks[rule.id];
    const winner = ruleWinner(rule, results);
    const fromStandings = winner != null ? ownerOf(winner) : null;
    return { rule, label: payoutLabel(rule), to: mark?.to ?? fromStandings, suggested: !mark?.to && fromStandings != null, sent: mark?.sent === true };
  });
}

// ── Net ──────────────────────────────────────────────────────

export interface MoneyLine {
  leagueId: string;
  season: number;
  /** Dues counted for the season: the league's amount when the season is marked paid, else 0. */
  dues: number;
  /** Winnings typed for the season; null = not entered. */
  winnings: number | null;
}

export interface YearTotal {
  season: number;
  dues: number;
  winnings: number;
  net: number;
  /** Leagues with dues paid or winnings entered that season. */
  leagues: number;
  /** Leagues with dues paid and no winnings entered yet. */
  open: number;
}

/** One league-season's line: null when nothing is on record for it (not paid, nothing won). */
export function moneyLine(leagueId: string, season: number, amount: number | null, paid: boolean, winnings: number | null): MoneyLine | null {
  const dues = paid && amount != null ? amount : 0;
  if (!paid && winnings == null) return null;
  return { leagueId, season, dues, winnings };
}

/** Dues, winnings and net by season, newest first. */
export function yearTotals(lines: readonly MoneyLine[]): YearTotal[] {
  const bySeason = new Map<number, YearTotal>();
  for (const line of lines) {
    const t = bySeason.get(line.season) ?? { season: line.season, dues: 0, winnings: 0, net: 0, leagues: 0, open: 0 };
    t.dues += line.dues;
    t.winnings += line.winnings ?? 0;
    t.leagues += 1;
    if (line.winnings == null) t.open += 1;
    bySeason.set(line.season, t);
  }
  return [...bySeason.values()]
    .map((t) => ({ ...t, dues: Math.round(t.dues * 100) / 100, winnings: Math.round(t.winnings * 100) / 100, net: Math.round((t.winnings - t.dues) * 100) / 100 }))
    .sort((a, b) => b.season - a.season);
}
