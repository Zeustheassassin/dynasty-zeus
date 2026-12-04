// ============================================================
// The Finder report card (stage 28 of the 2026-11-30 Trade Finder rework
// plan): how the chances the app saved with each offer came out, and how its
// calls on offers the user got compare with what he did. Pure; read from the
// offer log (trade_attempts), every league.
//
//   Offers the user sent. Every offer marked sent from the Finder or the
//   Calculator since 2026-12-01 keeps the acceptance model's chance
//   (`prediction.p`). The chance is for any offer he sends, and the user logs
//   only about `logRate` of the ones that come back no (his estimate,
//   57.5%; every yes is on file through Sleeper's record), so on the log a
//   yes comes more often than the chance says: p / (p + (1 − p) × logRate).
//   That is what the log is graded against. An offer with no answer counts
//   as a no at `SILENT_WEIGHT` (the fit's rule: he said no reply is "0.75 of
//   a decline").
//
//   Offers he got. The Calculator's call (accept / counter / decline) is
//   saved with an offer logged as received (`prediction.r`). The grade is how
//   often his answer went the app's way: he is the judge of his own team.
// ============================================================

import type { TradeAttempt } from "../../types";
import { ACCEPT_MODEL } from "../acceptance/acceptanceModel";
import { isTradeLogRow } from "../acceptance/offerLog";
import { isReceivedVerdict } from "./offerLoop";

/** No answer counts as this much of a no (fit-acceptance.ts SILENT_WEIGHT). */
export const SILENT_WEIGHT = 0.75;
/** Fewer answered offers than this: counts only, no grade (a band of chances needs about this many to say much). */
export const REPORT_CARD_MIN = 30;
/** The bands of chance the calibration table reads (as the card showed it, before the log adjustment). */
export const CHANCE_BANDS: readonly [number, number][] = [[0, 0.05], [0.05, 0.1], [0.1, 0.2], [0.2, 1.01]];

export type SentAnswer = "yes" | "no" | "silent";

export interface GradedOffer {
  id: string;
  leagueId: string;
  source: "FINDER" | "CALCULATOR";
  /** The chance shown, and the chance of a yes on the log. */
  p: number;
  pLog: number;
  answer: SentAnswer;
  at: string;
}

export interface BandRow { from: number; to: number; offers: number; yes: number; expected: number }

export interface SentGrade {
  /** Answered offers with a saved chance, and offers still out. */
  graded: GradedOffer[];
  pending: number;
  yes: number;
  /** Yeses the saved chances expected on the log. */
  expected: number;
  /** Mean squared error of the chance (on the log) against the answers, and the same for one flat chance (the
   *  log's own yes rate): under it = the chances sort offers better than a flat guess. Null under REPORT_CARD_MIN. */
  brier: number | null;
  flatBrier: number | null;
  /** The share of (yes, no) pairs where the yes had the higher chance (0.5 = no better than a coin). Null without both. */
  order: number | null;
  bands: BandRow[];
  bySource: Record<"FINDER" | "CALCULATOR", { graded: number; yes: number; expected: number }>;
}

export type VerdictKind = "accept" | "counter" | "decline";
export type ReceivedAnswer = "accepted" | "countered" | "declined";

export interface ReceivedGrade {
  graded: number;
  pending: number;
  /** He answered the way the app called it. */
  agreed: number;
  /** App's call → his answer → offers. */
  table: Record<VerdictKind, Record<ReceivedAnswer, number>>;
}

export interface FinderReportCard {
  sent: SentGrade;
  received: ReceivedGrade;
  /** Enough answered offers sent for a grade. */
  enough: boolean;
}

// An offer he saw and never answered is a whole no (the user, 2026-12-04), not the part of one an unread offer is.
const sentAnswer = (status: TradeAttempt["status"]): SentAnswer | null =>
  status === "ACCEPTED" ? "yes" : status === "DECLINED" || status === "COUNTERED" || status === "SEEN_NO_ANSWER" ? "no" : status === "NO_RESPONSE" ? "silent" : null;
const receivedAnswer = (status: TradeAttempt["status"]): ReceivedAnswer | null =>
  status === "ACCEPTED" ? "accepted" : status === "COUNTERED" ? "countered" : status === "DECLINED" || status === "NO_RESPONSE" || status === "SEEN_NO_ANSWER" ? "declined" : null;
const AGREES: Record<VerdictKind, ReceivedAnswer> = { accept: "accepted", counter: "countered", decline: "declined" };

/** The chance of a yes on the log, when only `logRate` of the no's are logged and every yes is. */
export const onTheLog = (p: number, logRate: number): number => (p <= 0 ? 0 : p / (p + (1 - p) * logRate));

export function finderReportCard(attempts: readonly TradeAttempt[], logRate: number = ACCEPT_MODEL.base.logRate ?? 0.575): FinderReportCard {
  const graded: GradedOffer[] = [];
  let pending = 0;
  const table: ReceivedGrade["table"] = {
    accept: { accepted: 0, countered: 0, declined: 0 }, counter: { accepted: 0, countered: 0, declined: 0 }, decline: { accepted: 0, countered: 0, declined: 0 },
  };
  let rGraded = 0, rPending = 0, agreed = 0;

  for (const a of attempts) {
    const pred = a.prediction;
    if (!pred) continue;
    if (isReceivedVerdict(pred)) {
      if (a.initiated_by !== "THEM") continue;
      const answer = receivedAnswer(a.status);
      if (!answer) { rPending++; continue; }
      const kind = pred.kind as VerdictKind;
      if (!table[kind]) continue;
      table[kind][answer]++;
      rGraded++;
      if (AGREES[kind] === answer) agreed++;
      continue;
    }
    if (a.initiated_by !== "ME" || isTradeLogRow(a)) continue;
    if (a.source !== "FINDER" && a.source !== "CALCULATOR") continue;
    const p = Number((pred as { p?: unknown }).p);
    if (!Number.isFinite(p)) continue;
    const answer = sentAnswer(a.status);
    if (!answer) { pending++; continue; }
    graded.push({ id: a.id, leagueId: String(a.league_id), source: a.source, p, pLog: onTheLog(p, logRate), answer, at: a.resolved_at ?? a.attempted_at });
  }

  // A silent offer is SILENT_WEIGHT of a no and (1 − SILENT_WEIGHT) of nothing.
  const weight = (g: GradedOffer) => (g.answer === "silent" ? SILENT_WEIGHT : 1);
  const y = (g: GradedOffer) => (g.answer === "yes" ? 1 : 0);
  const yes = graded.filter((g) => g.answer === "yes").length;
  const expected = graded.reduce((s, g) => s + g.pLog, 0);
  const enough = graded.length >= REPORT_CARD_MIN;

  let brier: number | null = null, flatBrier: number | null = null;
  if (enough) {
    const w = graded.reduce((s, g) => s + weight(g), 0);
    const flat = graded.reduce((s, g) => s + weight(g) * y(g), 0) / w;
    brier = graded.reduce((s, g) => s + weight(g) * (g.pLog - y(g)) ** 2, 0) / w;
    flatBrier = graded.reduce((s, g) => s + weight(g) * (flat - y(g)) ** 2, 0) / w;
  }

  const yeses = graded.filter((g) => g.answer === "yes"), nos = graded.filter((g) => g.answer !== "yes");
  let order: number | null = null;
  if (yeses.length && nos.length) {
    let num = 0, den = 0;
    for (const a of yeses) for (const b of nos) {
      const w = weight(b);
      den += w;
      num += w * (a.p > b.p ? 1 : a.p === b.p ? 0.5 : 0);
    }
    order = num / den;
  }

  const bands = CHANCE_BANDS.map(([from, to]) => {
    const inside = graded.filter((g) => g.p >= from && g.p < to);
    return { from, to, offers: inside.length, yes: inside.filter((g) => g.answer === "yes").length, expected: inside.reduce((s, g) => s + g.pLog, 0) };
  });
  const bySource = { FINDER: { graded: 0, yes: 0, expected: 0 }, CALCULATOR: { graded: 0, yes: 0, expected: 0 } };
  for (const g of graded) {
    const s = bySource[g.source];
    s.graded++;
    s.yes += y(g);
    s.expected += g.pLog;
  }

  return {
    sent: { graded, pending, yes, expected, brier, flatBrier, order, bands, bySource },
    received: { graded: rGraded, pending: rPending, agreed, table },
    enough,
  };
}
