// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { PaceNote } from "@/components/tradeHub/PaceNote";
import { sendPace } from "@/lib/helpers/generator/sendPace";
import type { TradeAttempt } from "@/lib/types";

// The send-pace note on a Finder card and an All leagues row (seen on a phone 2026-12-05): the counts, the limit
// line, and each count kept whole so a narrow column wraps between them.

afterEach(cleanup);
const DAY = 86400000, NOW = Date.parse("2026-12-05T12:00:00Z");
const sent = (daysAgo: number): TradeAttempt => ({
  id: String(daysAgo), user_id: "u", league_id: "L", partner_roster_id: 2, partner_name: "x",
  give_players: [], give_picks: [], receive_players: [], receive_picks: [],
  source: "FINDER", initiated_by: "ME", status: "DECLINED", counter_details: null,
  attempted_at: new Date(NOW - daysAgo * DAY).toISOString(), resolved_at: new Date(NOW - daysAgo * DAY + 3600000).toISOString(),
});
const paceFor = (days: number[]) => sendPace(days.map(sent), () => "owner", NOW)("L", 2);

describe("PaceNote", () => {
  it("shows nothing with no offer sent in 31 days", () => {
    const { container } = render(<PaceNote pace={paceFor([40])} />);
    expect(container.textContent).toBe("");
  });

  it("says how many were sent, each count whole, and the limit line in amber at a limit", () => {
    const { container, rerender } = render(<PaceNote pace={paceFor([1, 10])} />);
    expect(container.textContent).toBe("Sent him 1 this week · 2 in 14 days · 2 in 31 days");
    expect([...container.querySelectorAll(".whitespace-nowrap")].map((s) => s.textContent)).toEqual(["Sent him 1 this week", "2 in 14 days", "2 in 31 days"]);
    expect(container.firstElementChild?.className).not.toContain("amber");
    rerender(<PaceNote pace={paceFor([1, 2, 3])} />);
    expect(container.textContent).toContain("At your limit (3 in 7 days): the Finder shows one offer to him at a time.");
    expect(container.firstElementChild?.className).toContain("text-amber-300");
  });
});
