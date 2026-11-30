// Tests for the user's calls on players (prediction model stage 11): reading a saved row as the model's call, the
// codes the graded rows keep, the words on the badges, the signature that triggers a save, and the weeks a call spans.

import { describe, it, expect } from "vitest";
import {
  callBadge, callFromRow, callKinds, callsByPlayer, callsSignature, callText, callWeeks,
} from "@/lib/projections/playerCalls";

const row = (over: Partial<Parameters<typeof callFromRow>[0]> = {}) => ({
  player_gsis: "00-1", play: null, role_of_gsis: null, role_of_name: null, usage: null, ...over,
});

describe("callFromRow", () => {
  it("reads plays / sits, a role and more / less work; a row that calls nothing is no call", () => {
    expect(callFromRow(row({ play: "plays", usage: 1.25 }))).toEqual({ gsis: "00-1", play: "plays", usage: 1.25 });
    expect(callFromRow(row({ role_of_gsis: "00-2", role_of_name: "Michael Wilson" }))).toEqual({ gsis: "00-1", roleOf: { gsis: "00-2", name: "Michael Wilson" } });
    expect(callFromRow(row())).toBeNull();
    expect(callFromRow(row({ play: "maybe", usage: 1 }))).toBeNull();
  });

  it("drops a role and usage when he sits, a role on himself, and keeps usage in bounds", () => {
    expect(callFromRow(row({ play: "sits", role_of_gsis: "00-2", usage: 1.5 }))).toEqual({ gsis: "00-1", play: "sits" });
    expect(callFromRow(row({ role_of_gsis: "00-1" }))).toBeNull();
    expect(callFromRow(row({ usage: 9 }))!.usage).toBe(3);
  });

  it("keys the week's calls by player", () => {
    const map = callsByPlayer([row({ play: "sits" }), row({ player_gsis: "00-3" })]);
    expect([...map.keys()]).toEqual(["00-1"]);
  });
});

describe("what a saved line says", () => {
  it("codes the calls that applied for the graded rows", () => {
    expect(callKinds({ shadow: { cornerId: 1, name: "C" }, role: { gsis: "x", name: null }, usage: 1.5 })).toBe("cru");
    expect(callKinds({ play: "sits" })).toBe("s");
    expect(callKinds({ play: "plays", teammates: ["A"] })).toBe("pt");
    expect(callKinds(null)).toBe("");
  });

  it("puts a call in words for the reasons and the badges", () => {
    expect(callText({ role: { gsis: "x", name: "Michael Wilson" }, usage: 1.25 })).toBe("takes Michael Wilson's role · more work (×1.25)");
    expect(callText({ teammates: ["Harrison Wallace"] })).toBe("your calls on Harrison Wallace");
    expect(callBadge({ gsis: "a", roleOf: { gsis: "x", name: "Michael Wilson" } })).toBe("Wilson's role");
    expect(callBadge({ gsis: "a", play: "sits", usage: 2 })).toBe("sits");
    expect(callBadge({ play: "plays", usage: 0.5 })).toBe("plays · ×0.5");
  });
});

describe("callsSignature", () => {
  it("changes with any call (player or CB shadow) and not with the order rows come back in", () => {
    const a = [{ player_gsis: "1", play: "sits", role_of_gsis: null, usage: null }, { player_gsis: "2", play: null, role_of_gsis: "3", usage: null }];
    const s = [{ receiver_gsis: "9", corner_pff_id: 7, defense: "LV" }];
    expect(callsSignature(a, s)).toBe(callsSignature([...a].reverse(), s));
    expect(callsSignature(a, s)).not.toBe(callsSignature(a, []));
    expect(callsSignature([{ ...a[0], play: "plays" }], s)).not.toBe(callsSignature([a[0]], s));
    expect(callsSignature([], [])).toBe("");
  });
});

describe("callWeeks", () => {
  it("runs from the week through a later one, never past 18 or before the week", () => {
    expect(callWeeks(14, 16)).toEqual([14, 15, 16]);
    expect(callWeeks(17, 25)).toEqual([17, 18]);
    expect(callWeeks(14, 12)).toEqual([14]);
    expect(callWeeks(14, null)).toEqual([14]);
  });
});
