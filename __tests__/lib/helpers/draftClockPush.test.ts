import { describe, expect, it } from "vitest";
import { DRAFT_ALERT_URL, clockLeftMs, draftClockPushes } from "../../../lib/helpers/draftClockPush";
import type { MyDraftRow } from "../../../lib/helpers/myDrafts";

const HOUR = 60 * 60 * 1000;
const now = Date.UTC(2027, 4, 2, 18);

const row = (over: Partial<MyDraftRow> = {}): MyDraftRow => ({
  draftId: "d1", leagueId: "L1", leagueName: "Dynasty Bros", kind: "rookie", status: "drafting", group: "clock", auction: false,
  teams: 12, rounds: 4, made: 4, total: 48,
  current: { pickNo: 5, round: 1, slot: "1.05", draftSlot: 5, originalRosterId: 3, ownerRosterId: 3 },
  currentTeam: "You", onClockSince: now - HOUR, pickTimerS: 8 * 3600, orderKnown: true,
  mine: [{ pickNo: 5, round: 1, slot: "1.05", draftSlot: 5, originalRosterId: 3, ownerRosterId: 3 }], myRosterIds: [3],
  myNextIn: 0, myRoundCounts: [1, 1, 1, 1], startTime: null, drafted: new Set(), practice: false,
  ...over,
});

describe("draftClockPushes", () => {
  it("alerts once per pick when the user is on the clock", () => {
    const out = draftClockPushes(row(), now);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      kind: "draft_clock", ref: "d1:5", tag: "clock-d1", url: DRAFT_ALERT_URL,
      title: "On the clock: Dynasty Bros", body: "Pick 1.05 · 7h left",
    });
  });

  it("a startup's pick says it is one (startup draft plan S1)", () => {
    const mine = [1, 2, 3, 4, 5, 6].map((n) => ({ pickNo: n * 12 - 7, round: n, slot: `${n}.05`, draftSlot: 5, originalRosterId: 3, ownerRosterId: 3 }));
    const out = draftClockPushes(row({ kind: "startup", rounds: 30, total: 360, current: mine[0], mine }), now);
    expect(out[0]).toMatchObject({ kind: "draft_clock", title: "On the clock: Dynasty Bros", body: "Startup pick 1.05 · 7h left (6 picks left in this draft)" });
  });

  it("says nothing when someone else is on the clock", () => {
    expect(draftClockPushes(row({ group: "drafting" }), now)).toEqual([]);
    expect(draftClockPushes(row({ current: null }), now)).toEqual([]);
  });

  it("counts the user's picks left in the draft", () => {
    const mine = [1, 2, 3].map((n) => ({ pickNo: n * 5, round: n, slot: `${n}.05`, draftSlot: 5, originalRosterId: 3, ownerRosterId: 3 }));
    expect(draftClockPushes(row({ mine }), now)[0].body).toBe("Pick 1.05 · 7h left (3 picks left in this draft)");
  });

  it("adds the under-an-hour reminder on a long clock only", () => {
    const late = row({ onClockSince: now - 7.5 * HOUR });
    const out = draftClockPushes(late, now);
    expect(out.map((p) => p.kind)).toEqual(["draft_clock", "draft_clock_late"]);
    expect(out[1]).toMatchObject({ ref: "d1:5", tag: "clock-d1", body: "Pick 1.05 · 30m left before the clock runs out" });
    // A 2-hour clock has no time for two alerts.
    expect(draftClockPushes(row({ pickTimerS: 2 * 3600, onClockSince: now - 1.5 * HOUR }), now).map((p) => p.kind)).toEqual(["draft_clock"]);
    // Run out: no time left to show, no reminder.
    expect(draftClockPushes(row({ onClockSince: now - 9 * HOUR }), now).map((p) => p.body)).toEqual(["Pick 1.05"]);
  });

  it("reads the time left only when the draft says", () => {
    expect(clockLeftMs({ onClockSince: null, pickTimerS: 3600 }, now)).toBeNull();
    expect(clockLeftMs({ onClockSince: now, pickTimerS: null }, now)).toBeNull();
    expect(clockLeftMs({ onClockSince: now - HOUR, pickTimerS: 2 * 3600 }, now)).toBe(HOUR);
  });
});
