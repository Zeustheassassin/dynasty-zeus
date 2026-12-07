// What the offer log tells the Finder's board to leave alone (Finder rework stage 25): offers still out, answers on
// their timers by the reason tapped, discards; the reasons saved on the offer's own row; the user's stances on
// players as a price; and when a league is closed for trades.

import { describe, it, expect } from "vitest";
import {
  attemptFingerprint, attemptPieceKeys, encodeDeclineReasons, hasReasons, offerMemory, parseDeclineReasons,
  NO_REASON_DAYS, NO_REASONS, TWEAK_DAYS, WONT_SELL_DAYS,
} from "@/lib/helpers/generator/offerMemory";
import {
  activeStance, stanceDaysLeft, stanceKind, stanceOfKind, stanceShift, stanceUntil, AVOID_DAYS, STANCE_NO_END, STANCE_SHIFT,
  type PlayerStances,
} from "@/lib/helpers/generator/stances";
import { tradeFingerprint } from "@/lib/helpers/generator/tradeBoard";
import { tradeWindow } from "@/lib/helpers/generator/tradeWindow";
import { packageAt } from "@/lib/helpers/acceptance/acceptanceModel";
import type { EngineAsset } from "@/lib/helpers/valueEngine/engine";
import type { TradeAttempt } from "@/lib/types";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-01T12:00:00Z");
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();

let seq = 0;
function attempt(over: Partial<TradeAttempt> = {}): TradeAttempt {
  return {
    id: `a${++seq}`, user_id: "u1", league_id: "L1", partner_roster_id: 4, partner_name: "Sam",
    give_players: [{ player_id: "mine1", name: "Mine One", position: "WR", value: 3000 }],
    give_picks: [{ key: "2027-2-3", label: "2027 Rd 2", value: 1200 }],
    receive_players: [{ player_id: "his1", name: "His One", position: "RB", value: 4000 }],
    receive_picks: [],
    source: "FINDER", initiated_by: "ME", status: "DECLINED", counter_details: null,
    attempted_at: ago(5), resolved_at: ago(3),
    ...over,
  };
}
const memory = (attempts: TradeAttempt[], discards: Record<string, string> = {}) => offerMemory({ leagueId: "L1", attempts, discards, k: 1.45, now: NOW });

describe("a logged offer as the board names it", () => {
  it("keys players by id and picks as pick:<season>-<round>-<roster>, and matches the board's own key", () => {
    const a = attempt();
    expect(attemptPieceKeys(a)).toEqual({ give: ["mine1", "pick:2027-2-3"], get: ["his1"] });
    expect(attemptFingerprint(a)).toBe(tradeFingerprint(4, ["pick:2027-2-3", "mine1"], ["his1"]));
  });
});

describe("the reasons saved on a declined offer", () => {
  it("round-trips, sorted, and reads nothing from other text in the column", () => {
    const encoded = encodeDeclineReasons({ v: 1, wontSell: ["b", "a"], dontWant: ["x"], price: true });
    expect(parseDeclineReasons(encoded)).toEqual({ v: 1, wontSell: ["a", "b"], dontWant: ["x"], price: true });
    expect(parseDeclineReasons(null)).toBeNull();
    expect(parseDeclineReasons("He wanted a first")).toBeNull();
    // The old Never Accept tags.
    expect(parseDeclineReasons(JSON.stringify({ reason: "no", tags: { scope: "this_opponent" } }))).toBeNull();
    expect(parseDeclineReasons("{broken")).toBeNull();
    expect(hasReasons(NO_REASONS)).toBe(false);
    expect(hasReasons({ ...NO_REASONS, price: true })).toBe(true);
  });
});

describe("offerMemory", () => {
  it("never shows an offer that is still out, whoever sent it, and counts the user's own as out", () => {
    const mine = attempt({ status: "PENDING", resolved_at: null });
    const his = attempt({ status: "PENDING", resolved_at: null, initiated_by: "THEM", partner_roster_id: 5 });
    const m = memory([mine, his]);
    expect(m.skip.has(attemptFingerprint(mine))).toBe(true);
    expect(m.skip.has(attemptFingerprint(his))).toBe(true);
    expect(m.counts.out).toBe(1);
  });
  it("keeps an offer answered with no reason, no answer or a counter off the board for 30 days", () => {
    for (const status of ["DECLINED", "NO_RESPONSE", "SEEN_NO_ANSWER", "COUNTERED"] as const) {
      const fresh = attempt({ status, resolved_at: ago(NO_REASON_DAYS - 1) });
      const old = attempt({ status, resolved_at: ago(NO_REASON_DAYS + 1), partner_roster_id: 6 });
      const m = memory([fresh, old]);
      expect(m.skip.has(attemptFingerprint(fresh))).toBe(true);
      expect(m.skip.has(attemptFingerprint(old))).toBe(false);
      expect(m.counts.quiet).toBe(1);
    }
  });
  it("after a no or no answer to an offer with picks in it, holds back the same offer with picks no better for 30 days", () => {
    // The offer: mine1 and a 2027 2nd for his1, answered three days ago.
    const at = NOW - 3 * DAY;
    for (const status of ["DECLINED", "NO_RESPONSE", "SEEN_NO_ANSWER"] as const) {
      const m = memory([attempt({ status })]);
      expect(m.tweak(4, ["mine1", "pick:2027-2-3"], ["his1"])).toBe(at);
      // Another 2nd, a 3rd, the pick left out: no better.
      expect(m.tweak(4, ["mine1", "pick:2028-2-9"], ["his1"])).toBe(at);
      expect(m.tweak(4, ["pick:2029-3-3", "mine1"], ["his1"])).toBe(at);
      expect(m.tweak(4, ["mine1"], ["his1"])).toBe(at);
      // A 1st, one more pick, another player, more asked for, another owner: a new offer.
      expect(m.tweak(4, ["mine1", "pick:2028-1-3"], ["his1"])).toBeNull();
      expect(m.tweak(4, ["mine1", "pick:2028-2-3", "pick:2029-3-3"], ["his1"])).toBeNull();
      expect(m.tweak(4, ["mine2", "pick:2028-2-3"], ["his1"])).toBeNull();
      expect(m.tweak(4, ["mine1", "pick:2028-2-3"], ["his1", "his2"])).toBeNull();
      expect(m.tweak(5, ["mine1", "pick:2028-2-3"], ["his1"])).toBeNull();
      expect(m.counts.tweaks).toBe(1);
    }
    // A counter is still being talked over; an offer with no picks in it is the plain no-reason rule's; after 30 days it is over.
    expect(memory([attempt({ status: "COUNTERED" })]).tweak(4, ["mine1", "pick:2028-2-3"], ["his1"])).toBeNull();
    expect(memory([attempt({ give_picks: [] })]).tweak(4, ["mine1"], ["his1"])).toBeNull();
    expect(memory([attempt({ resolved_at: ago(TWEAK_DAYS + 1) })]).tweak(4, ["mine1", "pick:2028-2-3"], ["his1"])).toBeNull();
    expect(memory([attempt({ resolved_at: ago(TWEAK_DAYS - 1) })]).tweak(4, ["mine1", "pick:2028-2-3"], ["his1"])).not.toBeNull();
    // A reason tapped doesn't change it.
    expect(memory([attempt({ counter_details: encodeDeclineReasons({ ...NO_REASONS, price: true }) })]).tweak(4, ["mine1", "pick:2029-2-3"], ["his1"])).toBe(at);
    // Two picks turned down (a 1st and a 3rd): round for round no earlier.
    const two = memory([attempt({ give_picks: [{ key: "2027-1-3", label: "2027 Rd 1", value: 3000 }, { key: "2027-3-3", label: "2027 Rd 3", value: 500 }] })]);
    expect(two.tweak(4, ["mine1", "pick:2028-1-3", "pick:2028-3-3"], ["his1"])).toBe(at);
    expect(two.tweak(4, ["mine1", "pick:2028-2-3"], ["his1"])).toBe(at);
    expect(two.tweak(4, ["mine1", "pick:2028-2-3", "pick:2028-2-5"], ["his1"])).toBeNull();
  });
  it("holds back the piece he won't sell and the piece of the user's he doesn't want, for that owner only, 30 days", () => {
    const reasons = encodeDeclineReasons({ v: 1, wontSell: ["his1"], dontWant: ["pick:2027-2-3"], price: false });
    const m = memory([attempt({ counter_details: reasons })]);
    expect(m.avoid(4, "his1")).toBe(true);
    expect(m.avoid(5, "his1")).toBe(false);
    expect(m.avoidGive(4, "pick:2027-2-3")).toBe(true);
    expect(m.avoidGive(4, "mine1")).toBe(false);
    expect(m.counts).toMatchObject({ wontSell: 1, dontWant: 1, priced: 0, quiet: 0 });
    // The offer itself isn't keyed: one of its pieces is already held back.
    expect(m.skip.size).toBe(0);
    const late = memory([attempt({ counter_details: reasons, resolved_at: ago(WONT_SELL_DAYS + 1) })]);
    expect(late.avoid(4, "his1")).toBe(false);
    expect(late.avoidGive(4, "pick:2027-2-3")).toBe(false);
  });
  it("after a no over the price, remembers the package he turned down for exactly those pieces", () => {
    const a = attempt({ counter_details: encodeDeclineReasons({ ...NO_REASONS, price: true }) });
    const m = memory([a]);
    expect(m.priced(4, ["his1"])).toBeCloseTo(packageAt([3000, 1200], 1.45), 6);
    expect(m.priced(4, ["his1", "his2"])).toBeNull();
    expect(m.priced(5, ["his1"])).toBeNull();
    expect(m.skip.has(attemptFingerprint(a))).toBe(true);
    // Two declines for the same pieces: the bigger package is the one to beat.
    const bigger = attempt({ counter_details: encodeDeclineReasons({ ...NO_REASONS, price: true }), give_players: [{ player_id: "mine2", name: "Mine Two", position: "WR", value: 5000 }], give_picks: [] });
    expect(memory([a, bigger]).priced(4, ["his1"])).toBeCloseTo(5000, 6);
  });
  it("reads only this league, only the user's own answered offers, and never an accepted one or an old Never Accept row", () => {
    const m = memory([
      attempt({ league_id: "L2" }),
      attempt({ status: "ACCEPTED" }),
      attempt({ initiated_by: "THEM" }),
      attempt({ source: "PREDICTED_DECLINE" }),
    ]);
    expect(m.skip.size).toBe(0);
    expect(m.counts.quiet).toBe(0);
  });
  it("keeps a discarded offer off the board until its timer runs out", () => {
    const m = memory([], { "4|a|b": new Date(NOW + DAY).toISOString(), "4|c|d": new Date(NOW - DAY).toISOString() });
    expect(m.skip.has("4|a|b")).toBe(true);
    expect(m.skip.has("4|c|d")).toBe(false);
    expect(m.counts.discarded).toBe(1);
  });
});

describe("the user's stance on a player", () => {
  const player = (id: string): EngineAsset => ({ kind: "player", id } as unknown as EngineAsset);
  const pick = { kind: "pick", key: "2027-1-4" } as unknown as EngineAsset;
  const stances: PlayerStances = {
    w: { stance: "want", until: STANCE_NO_END }, a: { stance: "avoid", until: new Date(NOW + 10 * DAY).toISOString() },
    l: { stance: "low", until: STANCE_NO_END }, h: { stance: "holdseason", until: STANCE_NO_END },
    old: { stance: "avoid", until: new Date(NOW - DAY).toISOString() },
  };
  it("is a price: Want, Avoid and Lower than market everywhere, a hold only on the user's own roster", () => {
    const shift = stanceShift(stances, new Set(["h"]), NOW)!;
    expect(shift(player("w"))).toBe(STANCE_SHIFT.want);
    expect(shift(player("a"))).toBe(STANCE_SHIFT.avoid);
    expect(shift(player("l"))).toBe(STANCE_SHIFT.low);
    expect(shift(player("h"))).toBe(STANCE_SHIFT.holdseason);
    expect(shift(player("nobody"))).toBe(1);
    expect(shift(pick)).toBe(1);
    // The same players on another roster: a hold says nothing.
    const elsewhere = stanceShift(stances, new Set(), NOW)!;
    expect(elsewhere(player("h"))).toBe(1);
    expect(elsewhere(player("l"))).toBe(STANCE_SHIFT.low);
    expect(elsewhere(player("w"))).toBe(STANCE_SHIFT.want);
  });
  it("runs out: an Avoid past its date is no stance, and with none left the board is handed nothing", () => {
    expect(activeStance(stances, "old", NOW)).toBeNull();
    expect(activeStance(stances, "a", NOW)?.stance).toBe("avoid");
    expect(stanceShift(stances, new Set(), NOW)!(player("old"))).toBe(1);
    expect(stanceShift({ old: stances.old }, new Set(), NOW)).toBeUndefined();
    expect(stanceShift(null, new Set(), NOW)).toBeUndefined();
  });
  it("gives Avoid an end and the others none", () => {
    expect(Date.parse(stanceUntil("avoid", NOW)) - NOW).toBe(AVOID_DAYS * DAY);
    expect(stanceUntil("want", NOW)).toBe(STANCE_NO_END);
    expect(stanceDaysLeft(stances.a, NOW)).toBe(10);
    expect(stanceDaysLeft(stances.w, NOW)).toBeNull();
    // The account's copy of "no end" comes back from the database written another way: still no end, not 26,000 days.
    expect(stanceDaysLeft({ stance: "want", until: "2099-12-31T00:00:00+00:00" }, NOW)).toBeNull();
    expect(stanceDaysLeft({ stance: "avoid", until: new Date(NOW + 10 * DAY).toISOString().replace(".000Z", "+00:00") }, NOW)).toBe(10);
  });
  it("is saved under a kind of its own", () => {
    for (const s of ["want", "avoid", "low", "hold30"] as const) expect(stanceOfKind(stanceKind(s))).toBe(s);
    expect(stanceKind("want")).toBe("STANCE_WANT");
    expect(stanceOfKind("TRADE_DISCARD")).toBeNull();
    expect(stanceOfKind("STANCE_OTHER")).toBeNull();
  });
});

describe("tradeWindow", () => {
  const league = (deadline: number | undefined, season = "2026") => ({ season, settings: { trade_deadline: deadline } });
  const week = (w: number, season_type = "regular", season = "2026") => ({ week: w, season_type, season });
  it("is closed from the week after the deadline through week 17", () => {
    expect(tradeWindow(league(11), week(11))).toEqual({ open: true, deadline: 11 });
    expect(tradeWindow(league(11), week(12)).open).toBe(false);
    expect(tradeWindow(league(11), week(17)).open).toBe(false);
    expect(tradeWindow(league(11), week(18)).open).toBe(true);
  });
  it("is open with no deadline, out of the regular season, or for a league in another season", () => {
    expect(tradeWindow(league(99), week(14))).toEqual({ open: true, deadline: null });
    expect(tradeWindow(league(undefined), week(14)).open).toBe(true);
    expect(tradeWindow(league(11), week(2, "post")).open).toBe(true);
    expect(tradeWindow(league(11, "2027"), week(14)).open).toBe(true);
    expect(tradeWindow(league(11), null).open).toBe(true);
    expect(tradeWindow(null, week(14)).open).toBe(true);
  });
});
