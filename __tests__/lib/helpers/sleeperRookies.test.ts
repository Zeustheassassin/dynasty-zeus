import { describe, it, expect } from "vitest";
import { sleeperRookiesFrom } from "@/lib/helpers/sleeperRookies";

// The Sleeper link's list (migration 110): Sleeper's rookies from last year's class on, plus
// first-year players with no class whose ids are as new as the listed rookies'.

const player = (id: string, over: Record<string, unknown> = {}) => ({
  player_id: id, full_name: `Player ${id}`, position: "WR", fantasy_positions: ["WR"], college: "Ohio State",
  birth_date: "2005-01-19", team: null, active: true, years_exp: 0, metadata: { rookie_year: "2027" },
  ...over,
});

describe("sleeperRookiesFrom", () => {
  it("keeps skill-position and fullback rookies from the since year on, slimmed, in id order", () => {
    const raw = {
      "13300": player("13300", { full_name: "Carnell Tate", team: "TEN", metadata: { rookie_year: "2026", genius_id: "x" } }),
      "13290": player("13290", { position: "FB", fantasy_positions: ["RB"], metadata: { rookie_year: "2027" } }),
      "13280": player("13280", { metadata: { rookie_year: "2025" } }),
      "13270": player("13270", { position: "LB", fantasy_positions: ["LB"] }),
    };
    const out = sleeperRookiesFrom(raw, 2026);
    expect(out.map((r) => r.player_id)).toEqual(["13290", "13300"]);
    expect(out[1]).toEqual({
      player_id: "13300", name: "Carnell Tate", position: "WR", fantasy_positions: ["WR"], college: "Ohio State",
      birth_date: "2005-01-19", team: "TEN", active: true, rookie_year: 2026,
    });
    expect(out[0].position).toBe("FB");
  });

  it("reads a two-way player at his fantasy position", () => {
    const raw = { "13301": player("13301", { position: "DB", fantasy_positions: ["DB", "WR"] }) };
    expect(sleeperRookiesFrom(raw, 2026)[0].position).toBe("WR");
  });

  it("keeps a first-year player with no class only when his id is as new as the listed rookies'", () => {
    const listed = Object.fromEntries(Array.from({ length: 40 }, (_, i) => {
      const id = String(13300 + i);
      return [id, player(id)];
    }));
    const raw = {
      ...listed,
      "7": player("7", { full_name: "Kurt Warner", metadata: null, college: "Northern Iowa", active: false }),
      "13271": player("13271", { full_name: "Mark Fletcher", position: "RB", fantasy_positions: ["RB"], metadata: { source_id: "x" }, college: null, active: false }),
      "13400": player("13400", { full_name: "Two Years In", metadata: {}, years_exp: 1 }),
    };
    const out = sleeperRookiesFrom(raw, 2026);
    expect(out.find((r) => r.player_id === "7")).toBeUndefined();
    expect(out.find((r) => r.player_id === "13400")).toBeUndefined();
    // The floor is the 5th percentile of the listed ids (13300..13339 → 13302): 13271 is below it
    // here; an id made after the class's is kept.
    expect(out.find((r) => r.player_id === "13271")).toBeUndefined();
    const later = sleeperRookiesFrom({ ...raw, "13350": player("13350", { full_name: "No Class", metadata: {}, college: "None" }) }, 2026);
    expect(later.find((r) => r.player_id === "13350")).toMatchObject({ rookie_year: null, college: null });
  });

  it("drops placeholders, and blanks a bad birth date and Sleeper's 'None' college", () => {
    const raw = {
      "1": player("1", { full_name: "Player Invalid" }),
      "2": player("2", { full_name: "Duplicate Player" }),
      "3": player("3", { full_name: null, first_name: "Jo", last_name: "Silver", college: "None", birth_date: "2005" }),
    };
    expect(sleeperRookiesFrom(raw, 2026)).toEqual([
      expect.objectContaining({ player_id: "3", name: "Jo Silver", college: null, birth_date: null }),
    ]);
  });

  it("returns nothing for a body that isn't a player map", () => {
    expect(sleeperRookiesFrom(null, 2026)).toEqual([]);
    expect(sleeperRookiesFrom("x", 2026)).toEqual([]);
  });
});
