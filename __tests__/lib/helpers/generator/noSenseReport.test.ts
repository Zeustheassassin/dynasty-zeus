// The review of the "Makes no sense" answers (2026-12-04): what the flagged offers had in common, by reason, set
// beside the generator's check each reason is about.
import { describe, it, expect } from "vitest";
import { NO_SENSE_REASONS, reasonId, type FeedbackSnapshot, type NoSenseAnswer } from "@/lib/helpers/generator/noSense";
import { feedbackReport, reasonFacts, REASON_POINTS_AT, type FeedbackRecord } from "@/lib/helpers/generator/noSenseReport";

const offer = (over: Partial<FeedbackSnapshot> = {}): FeedbackSnapshot => ({
  v: 1, from: "league", model: "2026-12-01", season: 2026, leagueName: "Dynasty 26", partnerName: "Sam",
  me: { label: "Rising", lane: "build", targetYear: 2027, targetOpen: false, tank: false, byHand: true },
  him: { label: "Fringe", likely: "buyer", tanking: false },
  give: [{ kind: "player", id: "p1", name: "Al Vet", pos: "WR", age: 28, market: 3454 }],
  get: [{ kind: "pick", id: "2028-1-4", name: "2028 Rd 1", market: 2282, season: 2028, round: 1 }, { kind: "pick", id: "2029-1-4", name: "2029 Rd 1", market: 2200, season: 2029, round: 1 }],
  chance: 0.154, edge: 0.062, shape: "1 for 2", purpose: "later", longShot: false, gain: 2367, theirs: 379,
  parts: { now: -447, next: -369, after: 390, later: 4166, resale: 113, fit: -1486, stance: 0, timing: 0, cornerstone: 0, slot: 0, dues: 0, window: 0, dropCost: 0 },
  ...over,
});
const row = (reasons: NoSenseAnswer[], over: Partial<FeedbackSnapshot> = {}, at = "2026-12-04T20:00:00Z", league = "L1"): FeedbackRecord =>
  ({ league_id: league, partner_roster_id: 4, offer_key: `k${Math.random()}`, reasons, offer: offer(over), created_at: at });

describe("the review of the answers", () => {
  it("has a check and a place to look for every reason on the menu", () => {
    for (const r of NO_SENSE_REASONS) expect(REASON_POINTS_AT[reasonId(r)], reasonId(r)).toBeTruthy();
    expect(Object.keys(REASON_POINTS_AT).sort()).toEqual(NO_SENSE_REASONS.map(reasonId).sort());
    // Where the generator has no such check, it says so.
    expect(REASON_POINTS_AT["me.ownHisFirst"].look).toBeNull();
    expect(REASON_POINTS_AT["me.farPicks"].look).toContain("window");
  });

  it("says what the offers flagged for a reason had in common", () => {
    const rows = [
      row([{ side: "me", code: "farPicks" }, { side: "me", code: "fitsTimeline", players: ["p1"] }]),
      row([{ side: "me", code: "farPicks" }], { gain: 1000, chance: 0.1, edge: 0, me: { label: "Rebuilding", lane: "sell", targetYear: 2028 }, give: [{ kind: "pick", id: "2027-3-3", name: "2027 Rd 3", market: 700, season: 2027, round: 3 }], get: [{ kind: "pick", id: "2029-3-4", name: "2029 Rd 3", market: 650, season: 2029, round: 3 }] }),
      row([{ side: "me", code: "pushWeak", pos: ["QB", "RB"] }], { me: { label: "Contender", lane: "push", targetYear: 2026 }, get: [{ kind: "player", id: "p9", name: "Zed Back", pos: "RB", age: 24, market: 3000 }] }),
    ];
    const far = reasonFacts("me.farPicks", rows);
    expect(far).toMatchObject({ answers: 2, pickIsBest: 2, pickPastTarget: 2, pickGiven: 1, gain: 1000, chance: 0.1, lanes: "build for 2027 1, sell for 2028 1" });
    expect(reasonFacts("me.fitsTimeline", rows).players).toBe("Al Vet (WR 28) 1");
    const weak = reasonFacts("me.pushWeak", rows);
    expect(weak).toMatchObject({ answers: 1, positions: "QB 1, RB 1", pickIsBest: 0, pickPastTarget: 0, lanes: "push for 2026 1" });
    expect(reasonFacts("them.overpay", rows).answers).toBe(0);
  });

  it("prints the reasons most picked first, each with its check, its numbers and the offers", () => {
    const rows = [
      row([{ side: "me", code: "farPicks" }, { side: "me", code: "timeline" }], {}, "2026-12-04T20:00:00Z", "L1"),
      row([{ side: "me", code: "farPicks" }], { from: "all", parts: undefined }, "2026-12-05T20:00:00Z", "L2"),
      row([{ side: "me", code: "ownHisFirst" }], {}, "2026-12-06T20:00:00Z", "L2"),
    ];
    const text = feedbackReport(rows, { examples: 1 }).join("\n");
    expect(text).toContain("3 offers answered in 2 leagues, 2026-12-04 to 2026-12-06; 4 reasons picked (1 offers had more than one).");
    expect(text).toContain("From a league's own board: 2; from the All leagues list (the offer in short, no parts of the gain): 1.");
    expect(text.indexOf("me.farPicks: Picks years down the road")).toBeLessThan(text.indexOf("me.ownHisFirst: I own his first-round pick"));
    expect(text).toContain("| me.farPicks: Picks years down the road don’t make sense | 2 | 67% | Picks past the window |");
    expect(text).toContain("**none: a rule to write**");
    expect(text).toContain("Picked together: me.farPicks + me.timeline 1.");
    expect(text).toContain("## me.farPicks: Picks years down the road don’t make sense (2)");
    expect(text).toContain("A pick is the best piece coming back in 2; a pick coming back drafts after the season the team is built for in 2; a pick is given in 0.");
    // One offer under each reason, the newest; the full card's parts when it has them.
    expect(text).toContain("**Dynasty 26** (Rising, build (set by hand), built for 2027) to Sam (Fringe, likely buyer), 2026-12-05");
    expect(text).toContain("Give Al Vet (WR 28, 3,454) for 2028 Rd 1 (2,282) + 2029 Rd 1 (2,200)");
    expect(text).toContain("later +4,166");
    expect(text).toContain("Also picked: me.farPicks");
    expect(feedbackReport([])).toEqual(["# The Finder's \"Makes no sense\" answers", "", "No answers saved yet."]);
  });
});
