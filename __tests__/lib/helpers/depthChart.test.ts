import { describe, expect, it } from "vitest";
import { nextManUp } from "@/lib/helpers/depthChart";
import type { SleeperPlayer } from "@/lib/types";

const player = (id: string, over: Partial<SleeperPlayer>): SleeperPlayer => ({
  player_id: id, team: "PHI", position: "RB", status: "Active", injury_status: null, ...over,
}) as unknown as SleeperPlayer;

const room = (entries: Record<string, Partial<SleeperPlayer>>): Record<string, SleeperPlayer> =>
  Object.fromEntries(Object.entries(entries).map(([id, over]) => [id, player(id, over)]));

describe("nextManUp", () => {
  it("the starter goes out: his backup moves up", () => {
    const players = room({
      rb1: { depth_chart_order: 1, injury_status: "Out" },
      rb2: { depth_chart_order: 2 },
      rb3: { depth_chart_order: 3 },
    });
    expect(nextManUp(players, "rb1")?.[0]).toBe("rb2");
  });

  it("a backup goes out: the starter ahead of him isn't the opportunity", () => {
    const players = room({
      rb1: { depth_chart_order: 1 },
      rb2: { depth_chart_order: 2, injury_status: "Out" },
      rb3: { depth_chart_order: 3 },
    });
    expect(nextManUp(players, "rb2")?.[0]).toBe("rb3");
  });

  it("skips a backup who's hurt too", () => {
    const players = room({
      rb1: { depth_chart_order: 1, injury_status: "Out" },
      rb2: { depth_chart_order: 2, injury_status: "IR" },
      rb3: { depth_chart_order: 3 },
    });
    expect(nextManUp(players, "rb1")?.[0]).toBe("rb3");
  });

  it("a player Sleeper dropped from the chart leaves the healthy player at the top of it", () => {
    const players = room({
      star: { depth_chart_order: null, injury_status: "IR" },
      rb1: { depth_chart_order: 1 },
      rb2: { depth_chart_order: 2 },
    });
    expect(nextManUp(players, "star")?.[0]).toBe("rb1");
  });

  it("only counts his own team and position", () => {
    const players = room({
      rb1: { depth_chart_order: 1, injury_status: "Out" },
      otherTeam: { depth_chart_order: 2, team: "DAL" },
      otherPos: { depth_chart_order: 2, position: "WR" },
    });
    expect(nextManUp(players, "rb1")).toBeNull();
  });

  it("ignores players who aren't on the chart", () => {
    const players = room({
      rb1: { depth_chart_order: 1, injury_status: "Out" },
      unlisted: { depth_chart_order: null },
    });
    expect(nextManUp(players, "rb1")).toBeNull();
  });

  it("a starting receiver goes out: the next receiver past the other two starters moves up, not the WR2", () => {
    // Sleeper numbers the whole room (Cleveland 2026-12-08: Boston LWR 1, Concepcion SWR 2, Jeudy RWR 3, Bond SWR 4).
    const wr = (order: number, over: Partial<SleeperPlayer> = {}) => ({ position: "WR", team: "CLE", depth_chart_order: order, ...over });
    const players = room({
      boston: wr(1, { injury_status: "Out" }),
      concepcion: wr(2),
      jeudy: wr(3),
      bond: wr(4),
      wallace: wr(5),
    });
    expect(nextManUp(players, "boston")?.[0]).toBe("bond");
    // Jeudy going out with Boston out already: Bond was starting, so Wallace comes in.
    expect(nextManUp(players, "jeudy")?.[0]).toBe("wallace");
    expect(nextManUp(room({ boston: wr(1), concepcion: wr(2), jeudy: wr(3, { injury_status: "Out" }), bond: wr(4) }), "jeudy")?.[0]).toBe("bond");
    // A receiver hurt ahead of him already: the next healthy one past the starters.
    expect(nextManUp(room({
      boston: wr(1, { injury_status: "Out" }), concepcion: wr(2), jeudy: wr(3, { injury_status: "IR" }), bond: wr(4), wallace: wr(5),
    }), "boston")?.[0]).toBe("wallace");
    // With Boston out Bond starts, so Bond going out too brings in Wallace.
    expect(nextManUp(players, "bond")?.[0]).toBe("wallace");
    // A backup receiver going out (the first three healthy): the one behind him.
    expect(nextManUp(room({ boston: wr(1), concepcion: wr(2), jeudy: wr(3), bond: wr(4, { injury_status: "Out" }), wallace: wr(5), corley: wr(6) }), "bond")?.[0]).toBe("wallace");
    // Off the chart once hurt: counted as a starter.
    expect(nextManUp(room({ star: wr(0, { depth_chart_order: null, injury_status: "IR" }), a: wr(1), b: wr(2), c: wr(3), d: wr(4) }), "star")?.[0]).toBe("c");
  });

  it("nothing for an unknown player or one with no team", () => {
    expect(nextManUp({}, "nobody")).toBeNull();
    expect(nextManUp(room({ fa: { team: null } }), "fa")).toBeNull();
  });
});
