import { describe, expect, it } from "vitest";
import { finderReportCard, onTheLog, REPORT_CARD_MIN, SILENT_WEIGHT } from "../../../../lib/helpers/generator/finderReportCard";
import type { TradeAttempt } from "../../../../lib/types";

let n = 0;
function row(over: Partial<TradeAttempt>): TradeAttempt {
  n++;
  return {
    id: `a${n}`, user_id: "u", league_id: "L1", partner_roster_id: 2, partner_name: "Sam",
    give_players: [], give_picks: [], receive_players: [], receive_picks: [],
    source: "FINDER", initiated_by: "ME", status: "DECLINED", counter_details: null,
    attempted_at: "2026-12-01T12:00:00Z", resolved_at: "2026-12-02T12:00:00Z",
    ...over,
  } as TradeAttempt;
}
const sent = (p: number, status: TradeAttempt["status"], source: "FINDER" | "CALCULATOR" = "FINDER") =>
  row({ source, status, prediction: { v: "2026-12-01", p, lo: p / 2, hi: p * 2, x: {} as never, deals: 0, qbs: null } });
const got = (kind: "accept" | "counter" | "decline", status: TradeAttempt["status"]) =>
  row({ initiated_by: "THEM", status, prediction: { r: 1, v: "2026-12-01", kind, gain: 0, bar: 0, edge: 0, line: 0, theirs: 0, chance: 0.1, trips: [] } });

describe("the Finder report card", () => {
  it("puts a chance on the log: every yes is there, only some of the no's", () => {
    expect(onTheLog(0, 0.5)).toBe(0);
    expect(onTheLog(0.1, 1)).toBeCloseTo(0.1, 9);
    expect(onTheLog(0.1, 0.5)).toBeCloseTo(0.1 / (0.1 + 0.45), 9);
  });

  it("counts answered offers with a saved chance, and leaves out the rest", () => {
    const card = finderReportCard([
      sent(0.08, "ACCEPTED"), sent(0.08, "DECLINED"), sent(0.15, "NO_RESPONSE", "CALCULATOR"), sent(0.03, "COUNTERED"), sent(0.1, "PENDING"),
      row({ status: "DECLINED" }), // no chance saved
      row({ source: "TRADE_LOG", status: "ACCEPTED", prediction: { v: "x", p: 0.5, lo: 0, hi: 1, x: {} as never, deals: 0, qbs: null } }),
    ], 0.5);
    expect(card.sent.graded).toHaveLength(4);
    expect(card.sent.pending).toBe(1);
    expect(card.sent.yes).toBe(1);
    expect(card.sent.expected).toBeCloseTo([0.08, 0.08, 0.15, 0.03].reduce((s, p) => s + onTheLog(p, 0.5), 0), 9);
    expect(card.sent.bySource.CALCULATOR).toMatchObject({ graded: 1, yes: 0 });
    expect(card.sent.bands.map((b) => b.offers)).toEqual([1, 2, 1, 0]);
    expect(card.enough).toBe(false);
    expect(card.sent.brier).toBeNull();
    // The yes (0.08) beats the 0.03 no, ties the 0.08 no, loses to the silent 0.15 (part of a no).
    expect(card.sent.order).toBeCloseTo((1 + 0.5 + 0) / (1 + 1 + SILENT_WEIGHT), 9);
  });

  it("counts an offer he saw and never answered as a whole no, not the part of one an unread offer is", () => {
    const seen = finderReportCard([sent(0.08, "ACCEPTED"), sent(0.15, "SEEN_NO_ANSWER")], 0.5);
    expect(seen.sent.graded.map((g) => g.answer)).toEqual(["yes", "no"]);
    // The yes (0.08) loses to the 0.15 no at full weight.
    expect(seen.sent.order).toBe(0);
    const got1 = finderReportCard([got("decline", "SEEN_NO_ANSWER")]);
    expect(got1.received.table.decline.declined).toBe(1);
  });

  it("grades once there are enough answers", () => {
    const rows = Array.from({ length: REPORT_CARD_MIN }, (_, i) => sent(i % 3 === 0 ? 0.3 : 0.05, i % 3 === 0 ? "ACCEPTED" : "DECLINED"));
    const card = finderReportCard(rows, 0.575);
    expect(card.enough).toBe(true);
    expect(card.sent.order).toBe(1);
    expect(card.sent.brier!).toBeLessThan(card.sent.flatBrier!);
  });

  it("sets the app's call on an offer the user got beside his answer", () => {
    const card = finderReportCard([got("accept", "ACCEPTED"), got("decline", "ACCEPTED"), got("decline", "NO_RESPONSE"), got("counter", "PENDING")]);
    expect(card.received).toMatchObject({ graded: 3, pending: 1, agreed: 2 });
    expect(card.received.table.decline).toEqual({ accepted: 1, countered: 0, declined: 1 });
    expect(card.sent.graded).toHaveLength(0);
  });
});
