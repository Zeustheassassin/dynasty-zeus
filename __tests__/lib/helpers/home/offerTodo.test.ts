import { describe, it, expect } from "vitest";
import { offerActions, sideText, waitedText } from "@/lib/helpers/home/offerTodo";
import { TODO_SECTION_OF } from "@/lib/helpers/actionQueue";
import type { SleeperLeague, TradeAttempt } from "@/lib/types";

const NOW = Date.parse("2026-12-03T20:00:00Z");
const leagues = [{ league_id: "L1", name: "Gridiron Guild" }] as SleeperLeague[];

function attempt(over: Partial<TradeAttempt> = {}): TradeAttempt {
  return {
    id: "a1", user_id: "u", league_id: "L1", partner_roster_id: 4, partner_name: "stormchaser",
    give_players: [{ player_id: "p1", name: "Tyler Warren", position: "TE", value: 5000 }], give_picks: [],
    receive_players: [{ player_id: "p2", name: "Colston Loveland", position: "TE", value: 4000 }],
    receive_picks: [{ key: "2027-2", label: "a 2027 2nd", value: 900 }],
    source: "CALCULATOR", initiated_by: "THEM", status: "PENDING", counter_details: null,
    attempted_at: new Date(NOW - 26 * 3_600_000).toISOString(), resolved_at: null,
    ...over,
  };
}

describe("offerActions (site revamp R13)", () => {
  it("makes a Trading item of an offer another owner sent that still waits, saying what the app said", () => {
    const [item] = offerActions([attempt({ prediction: { r: 1, v: "x", kind: "counter", gain: 0, bar: 0, edge: 0, line: 0, theirs: 0, chance: 0, trips: [] } })], leagues, NOW);
    expect(item.kind).toBe("offer");
    expect(TODO_SECTION_OF[item.kind]).toBe("TRADING");
    expect(item.title).toBe("stormchaser offers Colston Loveland and a 2027 2nd for Tyler Warren. The app says counter.");
    expect(item.detail).toBe("Offer waiting 1 day");
    expect(item.screen).toBe("TRADE_HISTORY");
    expect(item.leagueName).toBe("Gridiron Guild");
    expect(item.key).toBe("offer:a1");
  });

  it("leaves out the user's own offers, answered ones and offers in a league the user isn't in", () => {
    expect(offerActions([
      attempt({ id: "mine", initiated_by: "ME" }),
      attempt({ id: "done", status: "DECLINED" }),
      attempt({ id: "gone", league_id: "L9" }),
    ], leagues, NOW)).toEqual([]);
  });

  it("an offer logged without a verdict reads plainly", () => {
    expect(offerActions([attempt()], leagues, NOW)[0].title).toBe("stormchaser offers Colston Loveland and a 2027 2nd for Tyler Warren.");
  });
});

describe("the offer's words", () => {
  it("joins a side's pieces", () => {
    expect(sideText([{ name: "A" }], [])).toBe("A");
    expect(sideText([{ name: "A" }, { name: "B" }], [{ label: "a 2028 1st" }])).toBe("A, B and a 2028 1st");
    expect(sideText([], [])).toBe("nothing");
  });
  it("says how long it waited", () => {
    expect(waitedText(20 * 60_000)).toBe("under an hour");
    expect(waitedText(3 * 3_600_000)).toBe("3 hours");
    expect(waitedText(49 * 3_600_000)).toBe("2 days");
  });
});
