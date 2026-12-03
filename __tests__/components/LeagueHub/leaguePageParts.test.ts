import { describe, it, expect } from "vitest";
import { activityFeed, activitySummary } from "@/components/LeagueHub/page/ActivitySection";
import { formatLines } from "@/components/LeagueHub/page/FormatSection";
import type { SleeperLeague, SleeperPlayer, TradeAttempt } from "@/lib/types";
import type { AnnotatedTransaction } from "@/components/LeagueHub/leagueHubTypes";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-02T18:00:00Z");
const players = {
  a: { full_name: "Al Able" }, b: { full_name: "Bo Baker" }, c: { full_name: "Cy Cole" },
} as unknown as Record<string, SleeperPlayer>;
const names: Record<number, string> = { 1: "Me", 2: "Bob", 3: "Quinn" };

describe("activityFeed (the League page's one feed)", () => {
  const tx = (o: Partial<AnnotatedTransaction>) => ({ status: "complete", adds: null, drops: null, draft_picks: [], roster_ids: [], leagueId: "L1", ...o }) as AnnotatedTransaction;
  const offer = (o: Partial<TradeAttempt>) => ({
    id: "x", league_id: "L1", partner_roster_id: 2, partner_name: "Bob", give_players: [], give_picks: [], receive_players: [], receive_picks: [],
    source: "FINDER", initiated_by: "ME", status: "PENDING", attempted_at: new Date(NOW - DAY).toISOString(), ...o,
  }) as TradeAttempt;

  it("writes trades, waiver claims and the user's offers as sentences, newest first, skipping logged trades and failures", () => {
    const items = activityFeed({
      transactions: [
        tx({ transaction_id: "t1", type: "trade", created: NOW - 3 * DAY, roster_ids: [1, 2], adds: { a: 1, b: 2 }, draft_picks: [{ season: "2027", round: 2, roster_id: 2, owner_id: 1, previous_owner_id: 2 }] as AnnotatedTransaction["draft_picks"] }),
        tx({ transaction_id: "t2", type: "waiver", created: NOW - 2 * DAY, adds: { c: 3 }, drops: { b: 3 }, settings: { waiver_bid: 14 } }),
        tx({ transaction_id: "t3", type: "waiver", status: "failed", created: NOW, adds: { c: 2 } }),
      ],
      attempts: [
        offer({ id: "o1", give_players: [{ player_id: "a", name: "Al Able", position: "RB", value: 1 }], receive_picks: [{ key: "k", label: "2028 1st", value: 1 }] }),
        offer({ id: "o2", source: "TRADE_LOG" }),
        offer({ id: "o3", league_id: "L9" }),
      ],
      leagueId: "L1", players, nameOf: (r) => names[r], myRosterId: 1,
    });
    expect(items.map((i) => i.kind)).toEqual(["Offer", "Waiver", "Trade"]);
    expect(items[0].text).toBe("You offered Bob Al Able for 2028 1st (waiting)");
    expect(items[1].text).toBe("Quinn added Cy Cole for $14 and dropped Bo Baker");
    expect(items[1].mine).toBe(false);
    expect(items[2].text).toBe("Me got Al Able and a 2027 2nd; Bob got Bo Baker");
    expect(items[2].mine).toBe(true);
    expect(activitySummary(items, false, NOW)).toBe("Last trade 3 days ago · 1 waiver move this week · 1 offer waiting");
  });
});

describe("formatLines", () => {
  it("reads the league's format in plain lines", () => {
    const league = {
      total_rosters: 12, roster_positions: ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "SUPER_FLEX", ...Array(17).fill("BN"), "IR"],
      scoring_settings: { rec: 1, bonus_rec_te: 0.5, pass_td: 6 },
      settings: { taxi_slots: 4, reserve_slots: 3, draft_rounds: 4, playoff_teams: 6, playoff_week_start: 15, waiver_budget: 100, trade_deadline: 11 },
    } as unknown as SleeperLeague;
    const lines = formatLines(league);
    expect(lines[0]).toBe("12 teams, Superflex, full PPR, TE premium +0.5, 6 points a passing touchdown.");
    expect(lines[2]).toBe("25 roster spots (plus 4 taxi, 3 IR).");
    expect(lines[3]).toBe("Rookie draft: 4 rounds · 6 make the playoffs from Week 15 · $100 waiver budget · Trade deadline Week 11");
  });
});

// Site revamp R11: the money part's summary line.
describe("the Format bar's money summary", () => {
  it("writes the dues as dollars and says what the user owes", async () => {
    const { duesText, formatSummary } = await import("@/components/LeagueHub/page/FormatSection");
    expect(duesText("25")).toBe("$25");
    expect(duesText("$12.50")).toBe("$12.50");
    expect(duesText("25 / yr")).toBe("25 / yr");
    expect(duesText("")).toBeNull();
    expect(formatSummary({ amount: "25", paidThrough: 2026, owed: [2027, 2029], bylaws: true, runs: true, owing: 2 }))
      .toBe("$25 a season · you owe 2027 and 2029 · 2 owe · bylaws on file");
    expect(formatSummary({ amount: null, paidThrough: 2027, bylaws: false, runs: false, owing: 0 })).toBe("you're paid through 2027");
    expect(formatSummary({ amount: "20", paidThrough: null, bylaws: false, runs: true, owing: 0 })).toBe("$20 a season · your dues aren't marked paid · nobody owes");
  });
});
