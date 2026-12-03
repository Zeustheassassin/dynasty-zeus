import { describe, it, expect } from "vitest";
import { partnerFacts, partnerLine, standingOf } from "@/lib/helpers/generator/partnerFacts";
import { noResponseAt, noResponseDays } from "@/lib/helpers/acceptance/offerLog";

const r = (id: number, wins: number, losses: number, fpts: number) => ({ roster_id: id, settings: { wins, losses, ties: 0, fpts } });

describe("the other owner's spot on an offer card", () => {
  it("ranks by record, then points for", () => {
    const rosters = [r(1, 7, 5, 1500), r(2, 8, 4, 1400), r(3, 7, 5, 1600)];
    expect(standingOf(rosters, 1)).toEqual({ rank: 3, record: "7–5" });
    expect(standingOf(rosters, 3).rank).toBe(2);
  });

  it("has no standing before a game is played", () => {
    expect(standingOf([r(1, 0, 0, 0), r(2, 0, 0, 0)], 1)).toEqual({ rank: null, record: null });
  });

  it("reads the odds from Direction, title odds only when the Simulator ran", () => {
    const dir = { playoffOdds: 71.6, label: "Contender", years: [{ title: 8.24, titleSource: "sim" }] } as never;
    const f = partnerFacts([r(1, 7, 5, 1500), r(2, 8, 4, 1400)], 1, dir);
    expect(partnerLine(f)).toBe("2nd at 7–5 · playoffs 72% · title 8.2%");
    const projected = partnerFacts([r(1, 0, 0, 0)], 1, { playoffOdds: null, label: "Rising", years: [{ title: 5, titleSource: "projected" }] } as never);
    expect(partnerLine(projected)).toBe("");
  });
});

describe("No response", () => {
  it("comes after 2 days in season and 7 out of it, for the user's own pending offers only", () => {
    expect(noResponseDays({ season_type: "regular" })).toBe(2);
    expect(noResponseDays({ season_type: "off" })).toBe(7);
    const sent = "2026-12-01T00:00:00Z";
    expect(noResponseAt({ status: "PENDING", initiated_by: "ME", attempted_at: sent }, 2)).toBe(Date.parse(sent) + 2 * 86_400_000);
    expect(noResponseAt({ status: "PENDING", initiated_by: "THEM", attempted_at: sent }, 2)).toBeNull();
    expect(noResponseAt({ status: "DECLINED", initiated_by: "ME", attempted_at: sent }, 2)).toBeNull();
  });
});
