// How often the user has sent offers to one owner (the user, 2026-12-05): 7 / 14 / 31 days, limits 3 / 5 / 10.

import { describe, it, expect } from "vitest";
import { countsAsSent, limitText, paceText, sendPace, AT_LIMIT_OFFERS, SEND_LIMITS } from "@/lib/helpers/generator/sendPace";
import type { TradeAttempt } from "@/lib/types";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-05T12:00:00Z");
let seq = 0;
const sent = (daysAgo: number, over: Partial<TradeAttempt> = {}): TradeAttempt => ({
  id: `a${++seq}`, user_id: "u", league_id: "L1", partner_roster_id: 4, partner_name: "Sam",
  give_players: [], give_picks: [], receive_players: [], receive_picks: [],
  source: "FINDER", initiated_by: "ME", status: "DECLINED", counter_details: null,
  attempted_at: new Date(NOW - daysAgo * DAY).toISOString(), resolved_at: new Date(NOW - daysAgo * DAY + 3600_000).toISOString(),
  ...over,
});
// Sam owns roster 4 in L1 and roster 7 in L2; roster 5 in L1 has no known owner.
const ownerOf = (leagueId: string, rosterId: number) => (leagueId === "L1" && rosterId === 4) || (leagueId === "L2" && rosterId === 7) ? "sam" : null;

describe("offers sent to one owner", () => {
  it("has the user's limits: 3 in 7 days, 5 in 14, 10 in 31, and one offer on the board at a limit", () => {
    expect(SEND_LIMITS).toEqual([{ days: 7, max: 3 }, { days: 14, max: 5 }, { days: 31, max: 10 }]);
    expect(AT_LIMIT_OFFERS).toBe(1);
  });
  it("counts the user's sent offers only: not his, not completed trades logged later, not the old Never Accept rows", () => {
    expect(countsAsSent(sent(1))).toBe(true);
    expect(countsAsSent(sent(1, { source: "CALCULATOR", status: "PENDING" }))).toBe(true);
    expect(countsAsSent(sent(1, { initiated_by: "THEM" }))).toBe(false);
    expect(countsAsSent(sent(1, { source: "TRADE_LOG" }))).toBe(false);
    expect(countsAsSent(sent(1, { source: "PREDICTED_DECLINE" }))).toBe(false);
    expect(countsAsSent(sent(1, { status: "ACCEPTED", resolved_at: null }))).toBe(false);
  });
  it("counts the owner across every league the two share, in each window", () => {
    const pace = sendPace([sent(1), sent(3), sent(9, { league_id: "L2", partner_roster_id: 7 }), sent(20), sent(40), sent(2, { partner_roster_id: 6 })], ownerOf, NOW);
    expect(pace("L1", 4).counts.map((c) => c.sent)).toEqual([2, 3, 4]);
    expect(pace("L2", 7).counts.map((c) => c.sent)).toEqual([2, 3, 4]);
    expect(pace("L1", 4).limit).toBeNull();
    // An owner not known counts by his roster alone.
    expect(pace("L1", 6).counts.map((c) => c.sent)).toEqual([1, 1, 1]);
    expect(pace("L1", 5).counts.map((c) => c.sent)).toEqual([0, 0, 0]);
  });
  it("is at a limit from the third offer in a week, the fifth in two, or the tenth in a month", () => {
    expect(sendPace([sent(1), sent(2), sent(6)], ownerOf, NOW)("L1", 4).limit).toEqual({ days: 7, max: 3 });
    expect(sendPace([sent(1), sent(8), sent(9), sent(10), sent(13)], ownerOf, NOW)("L1", 4).limit).toEqual({ days: 14, max: 5 });
    expect(sendPace(Array.from({ length: 10 }, (_, i) => sent(15 + i)), ownerOf, NOW)("L1", 4).limit).toEqual({ days: 31, max: 10 });
    expect(sendPace(Array.from({ length: 9 }, (_, i) => sent(15 + i)), ownerOf, NOW)("L1", 4).limit).toBeNull();
    // An offer sent since the screen opened counts as today.
    expect(sendPace([sent(-0.01)], ownerOf, NOW)("L1", 4).counts[0].sent).toBe(1);
  });
  it("says it in a line", () => {
    const pace = sendPace([sent(1), sent(2), sent(6)], ownerOf, NOW)("L1", 4);
    expect(paceText(pace)).toBe("3 this week · 3 in 14 days · 3 in 31 days");
    expect(limitText(pace)).toBe("At your limit (3 in 7 days): the Finder shows one offer to him at a time.");
    expect(paceText(sendPace([], ownerOf, NOW)("L1", 4))).toBeNull();
    expect(limitText(sendPace([sent(1)], ownerOf, NOW)("L1", 4))).toBeNull();
  });
});
