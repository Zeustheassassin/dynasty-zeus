import { describe, it, expect } from "vitest";
import { CHORES, LEAD_DAYS, choreStatus, choresDue, upkeepList, type Chore } from "@/lib/settings/upkeep";

// Site revamp R17: Upkeep's chores through the year.

const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 9).getTime();
const yearly: Chore = { id: "y", title: "Yearly", when: { kind: "yearly", month: 2, day: 20 }, steps: ["x"], source: "s" };
const once: Chore = { id: "o", title: "Once", when: { kind: "once", date: "2027-03-15" }, steps: ["x"], source: "s" };

describe("choreStatus", () => {
  it("shows a yearly chore as later, then soon inside the lead, then due", () => {
    expect(choreStatus(yearly, {}, at(2026, 12, 3)).state).toBe("later");
    const soon = choreStatus(yearly, {}, at(2027, 2, 1));
    expect(soon.state).toBe("soon");
    expect(soon.key).toBe("y:2027");
    const due = choreStatus(yearly, {}, at(2027, 3, 1));
    expect(due.state).toBe("due");
    expect(due.key).toBe("y:2027");
  });

  it("looks at last year's turn until next year's comes inside the lead", () => {
    // Dec 2027: the turn on hand is February 2027's (done or not); February 2028's is over LEAD_DAYS away.
    expect(LEAD_DAYS).toBeLessThan(79);
    expect(choreStatus(yearly, {}, at(2027, 12, 3)).key).toBe("y:2027");
    expect(choreStatus(yearly, {}, at(2027, 12, 3)).state).toBe("due");
  });

  it("never counts a turn due before Upkeep started", () => {
    // Dec 2026: February 2026's turn predates the list, so February 2027's is the one on hand.
    const s = choreStatus(yearly, {}, at(2026, 12, 3));
    expect(s.key).toBe("y:2027");
    expect(s.state).toBe("later");
  });

  it("keeps a done mark per year: done this year shows next year's date", () => {
    const done = { "y:2027": "2027-02-21T15:00:00.000Z" };
    const s = choreStatus(yearly, done, at(2027, 3, 1));
    expect(s.state).toBe("done");
    expect(new Date(s.nextAt!).getFullYear()).toBe(2028);
    // A year on, the 2028 turn is open again.
    expect(choreStatus(yearly, done, at(2028, 2, 25)).state).toBe("due");
  });

  it("handles a one-off chore and a whenever chore", () => {
    expect(choreStatus(once, {}, at(2027, 1, 1)).state).toBe("later");
    expect(choreStatus(once, {}, at(2027, 3, 1)).state).toBe("soon");
    expect(choreStatus(once, {}, at(2027, 3, 16)).state).toBe("due");
    expect(choreStatus(once, { o: "2027-03-16T00:00:00.000Z" }, at(2027, 4, 1)).state).toBe("done");
    const w: Chore = { id: "w", title: "W", when: { kind: "whenever", note: "n" }, steps: [], source: "" };
    expect(choreStatus(w, {}, at(2027, 1, 1)).state).toBe("waiting");
  });
});

describe("upkeepList", () => {
  it("puts due chores first and done ones last, and drops a one-off done long ago", () => {
    const list = upkeepList({ o: "2027-03-16T00:00:00.000Z" }, at(2027, 3, 20), [yearly, once]);
    expect(list.map((s) => s.state)).toEqual(["due", "done"]);
    expect(upkeepList({ o: "2027-03-16T00:00:00.000Z" }, at(2027, 7, 1), [once])).toEqual([]);
  });

  it("has unique ids and counts what is due today", () => {
    const ids = CHORES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    // 12/03/2026: nothing is past due yet (the cache bill is the 17th).
    expect(choresDue({}, at(2026, 12, 3))).toBe(0);
    expect(choresDue({}, at(2026, 12, 18))).toBeGreaterThanOrEqual(1);
  });
});
